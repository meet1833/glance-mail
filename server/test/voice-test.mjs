// Acts like the G2: speaks a phrase with macOS `say`, streams 16 kHz PCM in 100 ms chunks.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'

const phrase = process.argv[2] || 'What is the capital of Japan?'
const wav = path.join(os.tmpdir(), 'vincent-test.wav')
execFileSync('say', [...(process.env.VOICE ? ['-v', process.env.VOICE] : []), '-o', wav, '--file-format=WAVE', '--data-format=LEI16@16000', phrase])
const buf = fs.readFileSync(wav)
const pcm = buf.subarray(buf.indexOf('data') + 8) // skip WAV header
const ws = new WebSocket(process.env.WS || 'ws://localhost:8790')
let tEnd = 0
ws.on('message', d => {
  const m = JSON.parse(d)
  const at = tEnd ? `+${Date.now() - tEnd}ms` : ''
  if (m.t === 'ready') go()
  else if (m.t === 'answer' && !m.done) return
  console.log(at.padEnd(8), m.t, m.text ?? m.message ?? '')
  if ((m.t === 'answer' && m.done) || m.t === 'error' || (m.t === 'heard' && !m.text)) ws.close()
})
async function go() {
  ws.send(JSON.stringify({ t: 'start' }))
  for (let i = 0; i < pcm.length; i += 3200) {
    ws.send(pcm.subarray(i, i + 3200))
    await new Promise(r => setTimeout(r, 100)) // real time, like the glasses
  }
  tEnd = Date.now()
  ws.send(JSON.stringify({ t: 'end' }))
}
