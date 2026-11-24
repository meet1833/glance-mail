// Vincent backend: G2 mic audio in, live transcript + short Gemini answer out.
//
// Client protocol (one WebSocket per glasses session):
//   client -> server  JSON {t:'start'}            push-to-talk pressed
//                     binary                       PCM s16le 16 kHz mono chunks
//                     JSON {t:'end'}               push-to-talk released
//                     JSON {t:'ask', text}         typed question (companion UI / tests)
//                     JSON {t:'input', action}     click | up | down | back  (inbox view)
//                     JSON {t:'open', view}        'inbox' | 'assistant'  (contextual menu)
//   server -> client  {t:'ready'}
//                     {t:'interim', text}          live partial transcript
//                     {t:'heard', text}            final transcript of the turn
//                     {t:'answer', text, done}     streamed answer (text = full answer so far)
//                     {t:'screen', title, body, options, sel}   server-driven inbox screen
//                     {t:'view', view}             'assistant' | 'inbox'
//                     {t:'error', message}
import 'dotenv/config'
import { WebSocketServer } from 'ws'
import { GoogleGenAI, Modality } from '@google/genai'
import { Inbox } from './inbox.mjs'
import { google } from './google.mjs'

const PORT = Number(process.env.PORT || 8790)
const KEY = process.env.GEMINI_API_KEY
const TOKEN = process.env.VINCENT_TOKEN || ''
const STT_MODEL = process.env.STT_MODEL || 'gemini-3.5-transcribe-live'
const FAST_MODEL = process.env.FAST_MODEL || 'gemini-3.5-flash-lite'

if (!KEY) {
  console.error('GEMINI_API_KEY missing - put it in server/.env')
  process.exit(1)
}

const ai = new GoogleGenAI({ apiKey: KEY, httpOptions: { apiVersion: 'v1beta' } })

const PERSONA = `You are Vincent, a calm, sharp personal assistant whose replies appear on a tiny
monochrome display inside smart glasses (about 6 short lines). Rules:
- Answer in at most 25 words. One idea. No lists, no markdown, no emoji.
- Lead with the answer itself, never with filler like "Sure" or "Great question".
- If you need a choice from the user, end with up to two options like "> Yes  > No".
- The user may speak English, Hindi or Gujarati; reply in the language they used.`

const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)

const wss = new WebSocketServer({ port: PORT })
log(`Vincent backend on ws://localhost:${PORT}  stt=${STT_MODEL} fast=${FAST_MODEL}`)

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x')
  if (TOKEN && url.searchParams.get('t') !== TOKEN) {
    ws.close(4001, 'bad token')
    return
  }
  log('client connected')
  const send = obj => ws.readyState === ws.OPEN && ws.send(JSON.stringify(obj))

  const history = [] // [{role, parts:[{text}]}], last few turns only
  let live = null // Gemini Live transcription session
  let liveOpening = null
  let turn = null // { finals: [], interim: '', ended: false, resolve }
  let view = 'assistant' // 'assistant' | 'inbox'
  let inbox = null
  let busy = Promise.resolve() // serialize inbox actions

  function setView(v) {
    view = v
    send({ t: 'view', view: v })
  }

  // Run an inbox action; any 'close' result returns to the assistant.
  function inboxDo(fn) {
    busy = busy.then(async () => {
      try {
        const r = await fn()
        if (r === 'close') {
          inbox = null
          setView('assistant')
        }
      } catch (err) {
        log('inbox error', err.message)
        send({ t: 'screen', title: 'INBOX', body: `Couldn't do that: ${err.message.slice(0, 120)}`, options: ['Close'], sel: 0 })
        inbox = null
        view = 'inbox-error'
      }
    })
    return busy
  }

  function openInbox() {
    if (!google()) {
      send({ t: 'answer', text: 'Gmail isn’t connected yet. Run the Google sign-in on the Mac first.', done: true })
      return
    }
    setView('inbox')
    inbox = new Inbox(ai, FAST_MODEL, screen => send({ t: 'screen', ...screen }))
    return inboxDo(() => inbox.open())
  }

  const WANTS_INBOX = /\b(e-?mails?|inbox|gmail|mails?)\b|ईमेल|इनबॉक्स|मेल/i

  async function route(text) {
    if (view === 'inbox' && inbox) return inboxDo(() => inbox.voice(text))
    if (WANTS_INBOX.test(text) && text.split(/\s+/).length <= 8) return openInbox()
    return answer(text)
  }

  async function openLive() {
    if (live) return live
    if (liveOpening) return liveOpening
    const t0 = Date.now()
    liveOpening = ai.live
      .connect({
        model: STT_MODEL,
        config: {
          responseModalities: [Modality.TEXT],
          // Push-to-talk: we mark turn boundaries ourselves.
          realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
          inputAudioTranscription: { languageCodes: [] },
        },
        callbacks: {
          onmessage: msg => {
            const sc = msg.serverContent
            if (!sc || !turn) return
            if (sc.interimInputTranscription?.text) {
              turn.interim = sc.interimInputTranscription.text
              send({ t: 'interim', text: (turn.finals.join(' ') + ' ' + turn.interim).trim() })
            }
            if (sc.inputTranscription?.text) {
              turn.finals.push(sc.inputTranscription.text.trim())
              turn.interim = ''
              send({ t: 'interim', text: turn.finals.join(' ') })
            }
            if ((sc.turnComplete || sc.generationComplete) && turn.ended) turn.resolve?.()
          },
          onerror: e => log('live error', e?.message),
          onclose: e => {
            log('live closed', e?.reason || '')
            live = null
            turn?.resolve?.()
          },
        },
      })
      .then(s => {
        log(`live open in ${Date.now() - t0} ms`)
        live = s
        liveOpening = null
        return s
      })
      .catch(err => {
        liveOpening = null
        throw err
      })
    return liveOpening
  }

  // Open the transcription session early so the first press has no wait.
  openLive().then(() => send({ t: 'ready' }), err => send({ t: 'error', message: 'speech: ' + err.message }))

  async function startTurn() {
    turn = { finals: [], interim: '', ended: false, resolve: null, chunks: 0, t0: Date.now() }
    try {
      const s = await openLive()
      s.sendRealtimeInput({ activityStart: {} })
    } catch (err) {
      send({ t: 'error', message: 'speech: ' + err.message })
    }
  }

  async function endTurn() {
    if (!turn) return
    const cur = turn
    cur.ended = true
    const done = new Promise(r => (cur.resolve = r))
    // activityEnd with no audio makes the Live session fail; skip it then.
    if (cur.chunks > 0) {
      try {
        live?.sendRealtimeInput({ activityEnd: {} })
      } catch {}
    } else cur.resolve()
    // Don't wait forever for the final: fall back to what we have.
    await Promise.race([done, new Promise(r => setTimeout(r, 2500))])
    const text = (cur.finals.join(' ') + ' ' + cur.interim).trim()
    log(`heard (${cur.chunks} chunks, ${Date.now() - cur.t0} ms): ${text || '<nothing>'}`)
    if (turn === cur) turn = null
    if (!text) {
      send({ t: 'heard', text: '' })
      return
    }
    send({ t: 'heard', text })
    await route(text)
  }

  async function answer(text) {
    history.push({ role: 'user', parts: [{ text }] })
    while (history.length > 8) history.shift()
    const t0 = Date.now()
    let full = ''
    let first = 0
    try {
      const stream = await ai.models.generateContentStream({
        model: FAST_MODEL,
        contents: history,
        config: { systemInstruction: PERSONA, maxOutputTokens: 160, temperature: 0.4 },
      })
      for await (const chunk of stream) {
        const delta = chunk.text || ''
        if (!delta) continue
        if (!first) first = Date.now() - t0
        full += delta
        send({ t: 'answer', text: full, done: false })
      }
      full = full.trim()
      send({ t: 'answer', text: full, done: true })
      history.push({ role: 'model', parts: [{ text: full }] })
      log(`answer first-token ${first} ms, total ${Date.now() - t0} ms: ${full}`)
    } catch (err) {
      history.pop()
      log('answer error', err.message)
      send({ t: 'error', message: 'answer: ' + err.message })
    }
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      if (!turn || turn.ended || !live) return
      turn.chunks++
      live.sendRealtimeInput({
        audio: { data: Buffer.from(data).toString('base64'), mimeType: 'audio/pcm;rate=16000' },
      })
      return
    }
    let msg
    try {
      msg = JSON.parse(data.toString())
    } catch {
      return
    }
    if (msg.t === 'start') startTurn()
    else if (msg.t === 'end') endTurn()
    else if (msg.t === 'ask' && msg.text) route(String(msg.text))
    else if (msg.t === 'open') msg.view === 'inbox' ? openInbox() : (inbox = null, setView('assistant'))
    else if (msg.t === 'input') {
      if (view === 'inbox-error' || (msg.action === 'back' && view !== 'assistant')) {
        inbox = null
        setView('assistant')
      } else if (view === 'inbox' && inbox) inboxDo(() => inbox.input(msg.action))
    }
  })

  ws.on('close', () => {
    log('client gone')
    try {
      live?.close()
    } catch {}
    live = null
  })
})
