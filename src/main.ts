import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
  MenuContainerProperty,
  MenuItemProperty,
} from '@evenrealities/even_hub_sdk'
import { greeting } from './vision'
const HELLO = greeting() // a new line each time the app opens
import { connectLink, type ServerMsg } from './link'
import { mountUi, setStatus, setHeard, setAnswer, onAsk, onMic, setMic } from './ui'

// ── Glasses layout: header / body / footer, all updated in place ─────────
// Body is the event-capture container (one per page).
const HEADER = { id: 1, name: 'header' }
const BODY = { id: 2, name: 'body' }
const FOOTER = { id: 3, name: 'footer' }

const MENU_INBOX = 1
const MENU_ASSISTANT = 2

const WS_URL = (import.meta.env.VITE_GLANCE_WS as string) || 'ws://localhost:8790'

mountUi()
const bridge = await waitForEvenAppBridge()

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: 3,
    textObject: [
      new TextContainerProperty({
        xPosition: 0, yPosition: 0, width: 576, height: 40,
        borderWidth: 0, borderColor: 5, paddingLength: 6,
        containerID: HEADER.id, containerName: HEADER.name,
        content: 'GLANCE MAIL', textColor: 2, isEventCapture: 0,
      }),
      new TextContainerProperty({
        xPosition: 0, yPosition: 40, width: 576, height: 208,
        borderWidth: 0, borderColor: 5, paddingLength: 6,
        containerID: BODY.id, containerName: BODY.name,
        content: 'Connecting…', textColor: 4, isEventCapture: 1,
      }),
      new TextContainerProperty({
        xPosition: 0, yPosition: 248, width: 576, height: 40,
        borderWidth: 0, borderColor: 5, paddingLength: 6,
        containerID: FOOTER.id, containerName: FOOTER.name,
        content: '', textColor: 2, isEventCapture: 0,
      }),
    ],
    menuObject: new MenuContainerProperty({
      menuItems: [
        new MenuItemProperty({ itemName: 'Inbox', itemID: MENU_INBOX }),
        new MenuItemProperty({ itemName: 'Ask Glance', itemID: MENU_ASSISTANT }),
      ],
    }),
  }),
)
if (created !== 0) setStatus('error', `Glasses page failed (${created})`)

// ── Coalesced, flicker-free text writes (BLE can't take per-token writes) ─
const pending = new Map<number, { name: string; content: string }>()
const shown = new Map<number, string>()
let flushTimer: number | null = null
let flushing = false
function show(c: { id: number; name: string }, content: string) {
  pending.set(c.id, { name: c.name, content })
  if (flushTimer === null) flushTimer = window.setTimeout(flush, 120)
}
async function flush() {
  flushTimer = null
  if (flushing) {
    flushTimer = window.setTimeout(flush, 60)
    return
  }
  flushing = true
  try {
    for (const [id, { name, content }] of [...pending]) {
      pending.delete(id)
      if (shown.get(id) === content) continue
      shown.set(id, content)
      await bridge.textContainerUpgrade(
        new TextContainerUpgrade({ containerID: id, containerName: name, content }),
      )
    }
  } finally {
    flushing = false
  }
}

const clock = () => new Date().toTimeString().slice(0, 5)
let view: 'assistant' | 'inbox' = 'assistant'
let title = ''
function header(state: string) {
  const t = view === 'inbox' ? title : `GLANCE · ${clock()}`
  show(HEADER, `${t}      ${state}`)
}
const IDLE_HINT = 'Press to talk · double press to exit'
let inboxFooter = ''

// ── State machine: offline → idle → listening → thinking → idle ──────────
type Mode = 'offline' | 'idle' | 'listening' | 'thinking'
let mode: Mode = 'offline'
let micSource: 'glasses' | 'phone' = 'glasses' // who is talking this turn
let lastAnswer = ''

function setMode(m: Mode) {
  mode = m
  setMic(m === 'listening' && micSource === 'phone' ? 'live' : m === 'idle' ? 'idle' : 'busy')
  if (m === 'offline') {
    header('□ offline')
    show(FOOTER, 'Reconnecting…')
    setStatus('connecting', 'Connecting to Glance Mail…')
  } else if (m === 'idle') {
    header(view === 'inbox' ? '' : '● ready')
    show(FOOTER, view === 'inbox' ? inboxFooter : IDLE_HINT)
    setStatus('listening', 'Ready · press the glasses touchpad or R1 ring to talk')
  } else if (m === 'listening') {
    header('▶ listening')
    show(BODY, '…')
    show(FOOTER, micSource === 'phone' ? 'Tap Send on the phone' : 'Press again or release to send')
    setStatus('listening', 'Listening…')
  } else if (m === 'thinking') {
    header('○ thinking')
    show(FOOTER, '')
    setStatus('paused', 'Thinking…')
  }
}

const link = connectLink(WS_URL, onServer, open => {
  if (!open) {
    if (mode === 'listening') bridge.audioControl(false)
    setMode('offline')
  }
})

function onServer(m: ServerMsg) {
  switch (m.t) {
    case 'ready':
      setMode('idle')
      show(BODY, lastAnswer || HELLO)
      break
    case 'interim':
      if (mode === 'listening' || mode === 'thinking') show(BODY, `“${m.text}”`)
      setHeard(m.text)
      break
    case 'heard':
      setHeard(m.text)
      if (!m.text) {
        setMode('idle')
        show(BODY, 'Didn’t catch that.')
      }
      break
    case 'answer':
      lastAnswer = m.text
      show(BODY, m.text)
      setAnswer(m.text)
      if (m.done) setMode('idle')
      break
    case 'screen':
      view = 'inbox'
      title = m.title
      inboxFooter = m.options.map((o, i) => (i === m.sel ? `▶${o}` : ` ${o}`)).join('   ')
      show(BODY, m.body)
      setAnswer(m.body)
      setMode('idle')
      if (!m.options.length) show(FOOTER, '')
      break
    case 'view':
      view = m.view
      if (m.view === 'assistant') {
        show(BODY, lastAnswer || HELLO)
        setMode('idle')
      }
      break
    case 'error':
      setStatus('error', m.message)
      show(BODY, 'Something went wrong. Press to try again.')
      if (mode !== 'offline') setMode('idle')
      break
  }
}

// ── Push-to-talk ───────────────────────────────────────────────────────────
// The mic never stays on by accident: a turn ends by itself after 20 s.
const MAX_TALK_MS = 20_000
let talkTimer: number | null = null

// ── Phone / computer mic (companion screen button) ──────────────────────────
// Same stream the glasses send: 16 kHz mono 16-bit PCM in small chunks.
let phoneMic: { stream: MediaStream; ctx: AudioContext; node: ScriptProcessorNode } | null = null
async function startPhoneMic() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  let ctx: AudioContext
  try {
    ctx = new AudioContext({ sampleRate: 16000 })
  } catch {
    ctx = new AudioContext()
  }
  const src = ctx.createMediaStreamSource(stream)
  const node = ctx.createScriptProcessor(4096, 1, 1)
  const ratio = ctx.sampleRate / 16000
  node.onaudioprocess = e => {
    if (mode !== 'listening' || micSource !== 'phone') return
    const input = e.inputBuffer.getChannelData(0)
    const n = Math.floor(input.length / ratio)
    const out = new Int16Array(n)
    for (let i = 0; i < n; i++) {
      const v = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)]))
      out[i] = v < 0 ? v * 0x8000 : v * 0x7fff
    }
    link.sendPcm(new Uint8Array(out.buffer))
  }
  src.connect(node)
  node.connect(ctx.destination) // ScriptProcessor only runs when connected; it outputs silence
  phoneMic = { stream, ctx, node }
}
function stopPhoneMic() {
  if (!phoneMic) return
  phoneMic.node.disconnect()
  phoneMic.stream.getTracks().forEach(t => t.stop())
  phoneMic.ctx.close().catch(() => {})
  phoneMic = null
}

onMic(async () => {
  if (mode === 'listening' && micSource === 'phone') return void stopTalking()
  if (mode !== 'idle' || !link.isOpen()) return
  micSource = 'phone'
  try {
    await startPhoneMic()
  } catch (e) {
    micSource = 'glasses'
    setStatus('error', 'Microphone blocked - allow mic access for this app')
    return
  }
  setMode('listening')
  link.send({ t: 'start' })
  talkTimer = window.setTimeout(stopTalking, MAX_TALK_MS)
})
async function startTalking() {
  if (mode !== 'idle' || !link.isOpen()) return
  micSource = 'glasses'
  setMode('listening')
  link.send({ t: 'start' })
  await bridge.audioControl(true)
  talkTimer = window.setTimeout(stopTalking, MAX_TALK_MS)
}
async function stopTalking() {
  if (talkTimer !== null) clearTimeout(talkTimer)
  talkTimer = null
  if (mode !== 'listening') return
  if (micSource === 'phone') stopPhoneMic()
  else await bridge.audioControl(false)
  link.send({ t: 'end' })
  setMode('thinking')
}

onAsk(text => {
  if (mode !== 'idle') return
  setMode('thinking')
  show(BODY, `“${text}”`)
  setHeard(text)
  link.send({ t: 'ask', text })
})

// CLICK_EVENT is 0 and protobuf drops zero values, so a bare envelope = click.
function typeOf(env?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!env) return null
  return env.eventType ?? OsEventTypeList.CLICK_EVENT
}

let cleanedUp = false
function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  bridge.audioControl(false)
  unsubscribe()
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const pcm = event.audioEvent?.audioPcm
  if (pcm) {
    if (mode === 'listening') link.sendPcm(pcm)
    return
  }
  const sys = typeOf(event.sysEvent)
  const txt = typeOf(event.textEvent)
  const is = (t: OsEventTypeList) => sys === t || txt === t

  if (is(OsEventTypeList.DOUBLE_CLICK_EVENT)) {
    if (mode === 'listening') stopTalking()
    if (view === 'inbox') link.send({ t: 'input', action: 'back' })
    else bridge.shutDownPageContainer(1) // system exit confirmation (required on root page)
    return
  }
  const menuId = event.menuItemClickEvent?.itemID
  if (menuId !== undefined) {
    link.send({ t: 'open', view: menuId === MENU_INBOX ? 'inbox' : 'assistant' })
    return
  }
  // Hold-to-talk on the glasses or R1 ring.
  if (sys === OsEventTypeList.LONG_PRESS_EVENT) return void startTalking()
  if (sys === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) return void stopTalking()
  // Inbox: swipe moves the footer choice, tap runs it, double-tap goes back.
  if (view === 'inbox' && mode === 'idle') {
    if (is(OsEventTypeList.SCROLL_TOP_EVENT)) return void link.send({ t: 'input', action: 'up' })
    if (is(OsEventTypeList.SCROLL_BOTTOM_EVENT)) return void link.send({ t: 'input', action: 'down' })
  }
  // Tap toggles talk.
  if (is(OsEventTypeList.CLICK_EVENT)) {
    if (view === 'inbox') {
      if (mode === 'idle') link.send({ t: 'input', action: 'click' })
      return
    }
    if (mode === 'idle') startTalking()
    else if (mode === 'listening') stopTalking()
    return
  }
  if (sys === OsEventTypeList.FOREGROUND_ENTER_EVENT && mode === 'listening') {
    bridge.audioControl(true) // mic stops if the WebView was suspended; re-arm it
  }
  if (sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT) cleanup()
})

window.addEventListener('beforeunload', cleanup)
setMode('offline')
