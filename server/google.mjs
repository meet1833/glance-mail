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
  const code = await new Promise((resolve, reject) => {
    server.on('request', (req, res) => {
      const u = new URL(req.url, redirect)
      const c = u.searchParams.get('code')
      const err = u.searchParams.get('error')
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(c ? '<h2>Vincent is connected. You can close this tab.</h2>' : `<h2>Sign-in failed: ${err}</h2>`)
      if (c) resolve(c)
      else if (err) reject(new Error(err))
    })
    console.log('Opening Google sign-in in your browser…\nIf it does not open, visit:\n' + url)
    execFile('open', [url])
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

export async function sendReply(msg, text) {
  if (FAKE) return fake.sendReply(msg, text)
  const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`
  const encSubject = /[^\x20-\x7e]/.test(subject) ? `=?UTF-8?B?${Buffer.from(subject).toString('base64')}?=` : subject
  const raw = [
    `To: ${msg.replyTo}`,
    `Subject: ${encSubject}`,
    msg.messageId ? `In-Reply-To: ${msg.messageId}` : '',
    msg.messageId ? `References: ${(msg.references + ' ' + msg.messageId).trim()}` : '',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    text,
  ].filter((l, i, a) => l !== '' || i === a.length - 2).join('\r\n')
  return api(`${GMAIL}/messages/send`, {
    method: 'POST',
    data: { raw: Buffer.from(raw).toString('base64url'), threadId: msg.threadId },
  })
}
