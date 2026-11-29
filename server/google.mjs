// Google sign-in (OAuth, Desktop client) + thin Gmail REST helpers.
// Files (both git-ignored, next to this file):
//   google-client.json  OAuth client downloaded from Google Cloud Console
//   google-token.json   refresh token written by `npm run google-signin`
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { OAuth2Client } from 'google-auth-library'
import { fake } from './fake-mail.mjs'

const FAKE = process.env.GMAIL_FAKE === '1'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_FILE = path.join(DIR, 'google-client.json')
const TOKEN_FILE = path.join(DIR, 'google-token.json')

export const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify', // read, archive, label
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.readonly',
]

function loadClient(redirectUri) {
  if (!fs.existsSync(CLIENT_FILE)) return null
  const raw = JSON.parse(fs.readFileSync(CLIENT_FILE, 'utf8'))
  const c = raw.installed || raw.web
  return new OAuth2Client({ clientId: c.client_id, clientSecret: c.client_secret, redirectUri })
}

let authed = null
export function google() {
  if (FAKE) return true
  if (authed) return authed
  const client = loadClient()
  if (!client || !fs.existsSync(TOKEN_FILE)) return null
  client.setCredentials(JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')))
  client.on('tokens', t => {
    const cur = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'))
    fs.writeFileSync(TOKEN_FILE, JSON.stringify({ ...cur, ...t }, null, 2), { mode: 0o600 })
  })
  authed = client
  return client
}

/** One-time sign-in: opens the browser, catches the redirect on 127.0.0.1. */
export async function signIn() {
  const server = http.createServer()
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const redirect = `http://127.0.0.1:${server.address().port}`
  const client = loadClient(redirect)
  if (!client) throw new Error(`Missing ${CLIENT_FILE}`)
  const url = client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: SCOPES })
  const code = await new Promise(resolve => {
    server.on('request', (req, res) => {
      const u = new URL(req.url, redirect)
      const c = u.searchParams.get('code')
      const err = u.searchParams.get('error')
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(c ? '<h2>Glance Mail is connected. You can close this tab.</h2>' : `<h2>Sign-in not finished (${err || 'no code'}). Open the link again and click Continue.</h2>`)
      // A cancelled tab shouldn't kill the sign-in: keep waiting for an approval.
      if (c) resolve(c)
      else if (err) console.log(`Got "${err}" from one browser tab - still waiting for an approval…`)
    })
    console.log('Sign in with Google here:\n' + url)
    if (process.env.NO_OPEN !== '1') execFile('open', [url])
  })
  server.close()
  const { tokens } = await client.getToken(code)
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2), { mode: 0o600 })
  return tokens
}

// ── Gmail ─────────────────────────────────────────────────────────────────
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'

async function api(url, opts = {}) {
  const g = google()
  if (!g) throw new Error('Google not connected - run: npm run google-signin')
  const res = await g.request({ url, ...opts })
  return res.data
}

export async function listInbox(max = 15) {
  if (FAKE) return fake.listInbox()
  const q = 'in:inbox newer_than:14d -category:promotions -category:social -category:forums'
  const data = await api(`${GMAIL}/messages?maxResults=${max}&q=${encodeURIComponent(q)}`)
  return (data.messages || []).map(m => m.id)
}

const b64 = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')

function bodyText(payload) {
  let plain = '', html = ''
  const walk = p => {
    if (!p) return
    if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = b64(p.body.data)
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = b64(p.body.data)
    ;(p.parts || []).forEach(walk)
  }
  walk(payload)
  let text = plain || html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ')
  text = text
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .split('\n').filter(l => !l.trim().startsWith('>')).join('\n') // drop quoted history
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return text.slice(0, 4000)
}

export async function getMessage(id) {
  if (FAKE) return fake.getMessage(id)
  const m = await api(`${GMAIL}/messages/${id}?format=full`)
  const h = Object.fromEntries((m.payload.headers || []).map(x => [x.name.toLowerCase(), x.value]))
  const from = h.from || ''
  return {
    id: m.id,
    threadId: m.threadId,
    from,
    fromName: (from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || from.split('@')[0]).trim(),
    replyTo: h['reply-to'] || from,
    subject: h.subject || '(no subject)',
    messageId: h['message-id'] || '',
    references: h.references || '',
    date: h.date || '',
    unread: (m.labelIds || []).includes('UNREAD'),
    snippet: m.snippet || '',
    body: bodyText(m.payload),
  }
}

export const archive = id => FAKE ? fake.archive(id) :
  api(`${GMAIL}/messages/${id}/modify`, { method: 'POST', data: { removeLabelIds: ['INBOX', 'UNREAD'] } })

export const markRead = id => FAKE ? fake.markRead(id) :
  api(`${GMAIL}/messages/${id}/modify`, { method: 'POST', data: { removeLabelIds: ['UNREAD'] } })

const encHeader = s => (/[^\x20-\x7e]/.test(s) ? `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=` : s)

function mime({ to, subject, body, inReplyTo, references }) {
  return [
    `To: ${to}`,
    `Subject: ${encHeader(subject)}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${(references + ' ' + inReplyTo).trim()}`] : []),
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    body,
  ].join('\r\n')
}

const send = (raw, threadId) =>
  api(`${GMAIL}/messages/send`, {
    method: 'POST',
    data: { raw: Buffer.from(raw).toString('base64url'), ...(threadId ? { threadId } : {}) },
  })

export const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i

export async function sendReply(msg, text) {
  if (FAKE) return fake.sendReply(msg, text)
  const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`
  return send(mime({ to: msg.replyTo, subject, body: text, inReplyTo: msg.messageId, references: msg.references }), msg.threadId)
}

/** New email. Returns Gmail's {id, threadId} - proof it was really sent. */
export async function sendNew({ to, subject, body }) {
  if (!EMAIL_RE.test(to)) throw new Error(`not an email address: ${to}`)
  if (FAKE) return console.log(`[fake] new mail to ${to}: ${subject}`), { id: 'fake' }
  return send(mime({ to, subject: subject || '(no subject)', body }))
}

/** Forward an inbox message as plain text, with an optional note on top. */
export async function forward(msg, to, note = '') {
  if (!EMAIL_RE.test(to)) throw new Error(`not an email address: ${to}`)
  const subject = /^fwd?:/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`
  const body = [
    note,
    note ? '' : null,
    '---------- Forwarded message ---------',
    `From: ${msg.from}`,
    `Date: ${msg.date}`,
    `Subject: ${msg.subject}`,
    '',
    msg.body,
  ].filter(l => l !== null).join('\n')
  if (FAKE) return console.log(`[fake] forward "${msg.subject}" to ${to}`), { id: 'fake' }
  return send(mime({ to, subject, body }))
}
