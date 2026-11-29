// Companion screen on the phone (inside the Even Realities app).
type Status = 'connecting' | 'listening' | 'paused' | 'error'

let statusEl: HTMLDivElement
let heardEl: HTMLDivElement
let answerEl: HTMLDivElement
let askHandler: ((text: string) => void) | null = null
let micHandler: (() => void) | null = null
let micBtn: HTMLButtonElement

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="panel">
      <header>
        <h1>Vincent Inbox</h1>
        <div id="status" class="status status-connecting">Connecting…</div>
      </header>
      <section class="card">
        <div class="label">You said</div>
        <div id="heard" class="heard">—</div>
      </section>
      <section class="card">
        <div class="label">Vincent</div>
        <div id="answer" class="answer">—</div>
      </section>
      <button id="mic" class="mic" type="button">🎤 Tap to talk</button>
      <form id="ask" class="ask">
        <input id="askInput" placeholder="Type a question (testing)" autocomplete="off" />
        <button type="submit">Ask</button>
      </form>
      <footer>On the glasses or R1 ring: press to talk · press again to send · swipe to choose · double press to go back or exit</footer>
    </main>
  `
  statusEl = app.querySelector('#status')!
  heardEl = app.querySelector('#heard')!
  answerEl = app.querySelector('#answer')!
  const form = app.querySelector<HTMLFormElement>('#ask')!
  const input = app.querySelector<HTMLInputElement>('#askInput')!
  form.addEventListener('submit', e => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    input.value = ''
    askHandler?.(text)
  })
  micBtn = app.querySelector<HTMLButtonElement>('#mic')!
  micBtn.addEventListener('click', () => micHandler?.())
  injectStyles()
}

export const onMic = (fn: () => void) => (micHandler = fn)

/** Big mic button state: idle (tap to talk) / live (tap to send) / busy (waiting). */
export function setMic(state: 'idle' | 'live' | 'busy') {
  if (!micBtn) return
  micBtn.className = `mic mic-${state}`
  micBtn.disabled = state === 'busy'
  micBtn.textContent = state === 'live' ? '■ Tap to send' : state === 'busy' ? '… Vincent is thinking' : '🎤 Tap to talk'
}

export const onAsk = (fn: (text: string) => void) => (askHandler = fn)

export function setStatus(kind: Status, text: string) {
  if (!statusEl) return
  statusEl.className = `status status-${kind}`
  statusEl.textContent = text
}
export function setHeard(text: string) {
  if (heardEl) heardEl.textContent = text || '—'
}
export function setAnswer(text: string) {
  if (answerEl) answerEl.textContent = text || '—'
}

function injectStyles() {
  const css = `
    :root { color-scheme: dark; }
    html, body { margin: 0; height: 100%; background: #232323; color: #E5E5E5;
      font: 16px/1.4 -apple-system, BlinkMacSystemFont, 'Helvetica Neue', system-ui, sans-serif;
      touch-action: manipulation; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
    #app { display: flex; min-height: 100%; }
    .panel { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 640px;
      margin: 0 auto; padding: 20px 16px; box-sizing: border-box; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    h1 { font-size: 20px; font-weight: 600; margin: 0; }
    .status { font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid transparent; }
    .status-connecting { color: #A7A7A7; border-color: #3E3E3E; }
    .status-listening  { color: #3CFA44; border-color: #3CFA44; background: rgba(60,250,68,0.08); }
    .status-paused     { color: #E5E5E5; border-color: #7B7B7B; }
    .status-error      { color: #FF453A; border-color: #FF453A; background: rgba(255,69,58,0.08); }
    .card { background: #2E2E2E; border: 1px solid #3E3E3E; border-radius: 12px; padding: 14px 16px; }
    .label { font-size: 12px; color: #919191; margin-bottom: 6px; }
    .heard { color: #C8C8C8; }
    .answer { color: #3CFA44; font-size: 18px; }
    .mic { border: 0; border-radius: 14px; padding: 18px 16px; font-size: 18px; font-weight: 600;
      background: #3CFA44; color: #111; touch-action: manipulation; }
    .mic-live { background: #FF453A; color: #fff; animation: pulse 1.2s ease-in-out infinite; }
    .mic-busy { background: #3E3E3E; color: #A7A7A7; }
    @keyframes pulse { 50% { opacity: .75 } }
    .ask { display: flex; gap: 8px; }
    .ask input { flex: 1; min-width: 0; background: #2E2E2E; border: 1px solid #3E3E3E; color: #E5E5E5;
      border-radius: 10px; padding: 10px 12px; font-size: 16px; }
    .ask button { background: #3CFA44; color: #111; border: 0; border-radius: 10px; padding: 0 16px;
      font-weight: 600; font-size: 15px; }
    footer { font-size: 12px; color: #7B7B7B; text-align: center; }
  `
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
}
