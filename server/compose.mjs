// "Email Priya that I'll be late": draft on the glasses, send only on tap.
// Same screen contract as Inbox: { title, body, options[], sel }.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Type } from '@google/genai'
import { sendNew, EMAIL_RE } from './google.mjs'

const CONTACTS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'contacts.json')

/** {"label / alias": "addr"} - private, git-ignored. */
export function contacts() {
  try {
    return JSON.parse(fs.readFileSync(CONTACTS_FILE, 'utf8'))
  } catch {
    return {}
  }
}

export const contactList = () =>
  Object.entries(contacts()).map(([k, v]) => `- ${k}: ${v}`).join('\n') || '(none saved)'

const DRAFT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isEmail: { type: Type.BOOLEAN, description: 'True only if the user wants to send or write an email/message now.' },
    to: { type: Type.STRING, description: 'Recipient email address from the contacts or spelled out by the user. Empty if unknown. Never invent one.' },
    subject: { type: Type.STRING, description: 'Short subject, max 8 words.' },
    body: { type: Type.STRING, description: 'The email body the user wants, natural first person, max 60 words, no sign-off.' },
  },
  required: ['isEmail', 'to', 'subject', 'body'],
}

// Spoken addresses: "meet k c h 3 at gmail dot com".
const spoken = s =>
  s.toLowerCase().replace(/\s+at\s+/g, '@').replace(/\s+dot\s+/g, '.').replace(/\s+/g, '')

export class Composer {
  constructor(ai, model, render) {
    this.ai = ai
    this.model = model
    this.render = render
    this.draft = { to: '', subject: '', body: '' }
    this.sel = 0
  }

  async extract(text, current) {
    const r = await this.ai.models.generateContent({
      model: this.model,
      contents:
        `Saved contacts:\n${contactList()}\n\n` +
        (current ? `Current draft:\nTo: ${current.to}\nSubject: ${current.subject}\n${current.body}\n\n` : '') +
        `User said: "${text}"`,
      config: {
        systemInstruction:
          'You turn what the user said into an email draft. If there is a current draft, apply their changes to it (new recipient, wording, tone) and keep the rest. ' +
          'Pick the recipient only from the saved contacts or an address the user spelled out; if unsure leave "to" empty. Write in the language the user spoke.',
        responseMimeType: 'application/json',
        responseSchema: DRAFT_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 300,
      },
    })
    return JSON.parse(r.text)
  }

  /** Returns false if this wasn't an email request after all. */
  async start(text) {
    this.render({ title: 'NEW EMAIL', body: 'Drafting…', options: [], sel: 0 })
    const d = await this.extract(text)
    if (!d.isEmail) return false
    this.draft = { to: d.to.trim(), subject: d.subject.trim(), body: d.body.trim() }
    this.show()
    return true
  }

  options() {
    return EMAIL_RE.test(this.draft.to) ? ['Send', 'Cancel'] : ['Cancel']
  }

  show(flash = '') {
    const { to, subject, body } = this.draft
    const ok = EMAIL_RE.test(to)
    const head = ok ? `To: ${to}` : 'To: ? (hold and say who, e.g. "to my other account")'
    this.render({
      title: 'NEW EMAIL · not sent yet',
      body: `${flash ? flash + '\n' : ''}${head}\n${subject}\n\n${body}`.slice(0, 480),
      options: this.options(),
      sel: Math.min(this.sel, this.options().length - 1),
    })
  }

  async input(action) {
    if (this.done) return action === 'click' ? 'close' : undefined
    const opts = this.options()
    if (action === 'up') this.sel = (this.sel - 1 + opts.length) % opts.length
    else if (action === 'down') this.sel = (this.sel + 1) % opts.length
    else if (action === 'click') return this.run(opts[this.sel])
    else return
    this.show()
  }

  async run(choice) {
    if (this.done) return 'close'
    if (choice === 'Cancel') {
      this.render({ title: 'NEW EMAIL', body: 'Cancelled. Nothing was sent.', options: ['Close'], sel: 0 })
      this.done = true
      return
    }
    if (choice === 'Send') {
      this.render({ title: 'NEW EMAIL', body: `Sending to ${this.draft.to}…`, options: [], sel: 0 })
      const res = await sendNew(this.draft)
      if (!res?.id) throw new Error('Gmail did not confirm the send')
      this.onAction?.(`Email sent to ${this.draft.to}, subject "${this.draft.subject}": ${this.draft.body}`)
      this.render({ title: 'SENT ✓', body: `Sent to ${this.draft.to}.\n“${this.draft.subject}”`, options: ['Close'], sel: 0 })
      this.done = true
      return
    }
    return 'close'
  }

  /** Hold-to-talk while the draft is open: edit it, or send/cancel by voice. */
  async voice(text) {
    if (this.done) return 'close'
    if (/^\s*(send( it)?|yes,? send)\W*$/i.test(text) && EMAIL_RE.test(this.draft.to)) return this.run('Send')
    if (/^\s*(cancel|stop|never ?mind|close)\W*$/i.test(text)) return this.run('Cancel')
    // A spelled-out address on its own.
    const addr = spoken(text)
    if (EMAIL_RE.test(addr)) {
      this.draft.to = addr
      return this.show('Recipient updated.')
    }
    const d = await this.extract(text, this.draft)
    this.draft = { to: (d.to || this.draft.to).trim(), subject: d.subject || this.draft.subject, body: d.body || this.draft.body }
    this.show('Draft updated.')
  }
}
