// WebSocket link to the Glance Mail backend. Reconnects on its own (Android may
// drop the socket when the WebView is suspended).

export type ServerMsg =
  | { t: 'ready' }
  | { t: 'interim'; text: string }
  | { t: 'heard'; text: string }
  | { t: 'answer'; text: string; done: boolean }
  | { t: 'screen'; title: string; body: string; options: string[]; sel: number }
  | { t: 'view'; view: 'assistant' | 'inbox' }
  | { t: 'error'; message: string }

export interface Link {
  send(obj: unknown): void
  sendPcm(chunk: Uint8Array): void
  isOpen(): boolean
}

export function connectLink(
  url: string,
  onMessage: (m: ServerMsg) => void,
  onState: (open: boolean) => void,
): Link {
  let ws: WebSocket | null = null
  let retry = 500

  function open() {
    ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      retry = 500
      onState(true)
    }
    ws.onmessage = e => {
      if (typeof e.data !== 'string') return
      try {
        onMessage(JSON.parse(e.data))
      } catch {}
    }
    ws.onclose = () => {
      onState(false)
      setTimeout(open, retry)
      retry = Math.min(retry * 2, 8000)
    }
    ws.onerror = () => ws?.close()
  }
  open()

  return {
    send(obj) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj))
    },
    sendPcm(chunk) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(chunk)
    },
    isOpen: () => ws?.readyState === WebSocket.OPEN,
  }
}
