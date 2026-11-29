// "Inbox in 30 seconds": one email at a time on the glasses.
// The server owns this screen; the glasses only send input and render.
//
// Screen = { title, body, options[], sel }   options are footer actions,
// swipe moves `sel`, tap runs it, hold-to-talk sends a voice command.
import { Type } from '@google/genai'
import { listInbox, getMessage, archive, markRead, sendReply, forward, EMAIL_RE } from './google.mjs'
import { contactList } from './compose.mjs'

const SUMMARY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING, description: 'What the email wants, max 14 words, plain text.' },
    needsReply: { type: Type.BOOLEAN },
    drafts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2 short replies the user would plausibly send, max 20 words each, natural tone, no sign-off.',
    },
  },
  required: ['summary', 'needsReply', 'drafts'],
}

const COMMAND_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    action: { type: Type.STRING, enum: ['archive', 'later', 'reply', 'forward', 'next', 'previous', 'read', 'question', 'exit'] },
    forwardTo: { type: Type.STRING, description: 'For forward: recipient address from saved contacts or spelled out by the user. Empty if unknown; never invent.' },
    note: { type: Type.STRING, description: 'For forward: optional short note the user wants on top, else empty.' },
    replyText: { type: Type.STRING, description: 'For reply: the reply the user wants sent, cleaned up, max 40 words.' },
    answer: { type: Type.STRING, description: 'For question: answer about this email, max 25 words.' },
  },
  required: ['action'],
}

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export class Inbox {
  constructor(ai, model, render) {
    this.ai = ai
    this.model = model
    this.render = render // (screen) => void
    this.ids = []
    this.i = 0
    this.cache = new Map() // id -> Promise<{msg, sum}>
    this.state = 'view' // view | read | reply | sent | empty
    this.sel = 0
    this.draftIdx = 0
    this.draft = ''
    this.flash = '' // one-off status line
  }

  async open() {
    this.render({ title: 'INBOX', body: 'Checking your inbox…', options: [], sel: 0 })
    this.ids = await listInbox(15)
    this.i = 0
    if (!this.ids.length) return this.show('empty')
    this.prefetch()
    await this.show('view')
  }

  load(id) {
    if (!this.cache.has(id)) {
      const p = (async () => {
        const msg = await getMessage(id)
        const sum = await this.summarize(msg)
        return { msg, sum }
      })()
      p.catch(() => this.cache.delete(id))
      this.cache.set(id, p)
    }
    return this.cache.get(id)
  }

  prefetch() {
    for (const id of this.ids.slice(this.i, this.i + 3)) this.load(id)
  }

  async summarize(msg, tries = 1) {
    try {
      const r = await this.ai.models.generateContent({
        model: this.model,
        contents: `From: ${msg.from}\nSubject: ${msg.subject}\n\n${msg.body.slice(0, 3000)}`,
        config: {
          systemInstruction:
            'You triage email for someone reading on smart-glasses. Summarize what the sender wants in the email\'s language. Drafts must sound like a busy professional, first person.',
          responseMimeType: 'application/json',
          responseSchema: SUMMARY_SCHEMA,
          temperature: 0.3,
          maxOutputTokens: 300,
        },
      })
      const j = JSON.parse(r.text)
      return { summary: j.summary, needsReply: !!j.needsReply, drafts: (j.drafts || []).slice(0, 3) }
    } catch (err) {
      const m = String(err?.message || err)
      // Busy / rate-limited: one short retry before falling back to the snippet.
      if (tries > 1 && /\b(503|429|UNAVAILABLE|RESOURCE_EXHAUSTED)\b/.test(m)) {
        await new Promise(r => setTimeout(r, 1200))
        return this.summarize(msg, tries - 1)
      }
      console.log('summary fallback:', m.slice(0, 160))
      return { summary: msg.snippet.slice(0, 90), needsReply: false, drafts: ['Thanks, got it.', 'Will get back to you soon.'] }
    }
  }

  options() {
    return {
      view: ['Archive', 'Reply', 'Later', 'Read'],
      read: ['Archive', 'Reply', 'Back'],
      reply: ['Send', 'Other draft', 'Cancel'],
      fwd: EMAIL_RE.test(this.fwdTo || '') ? ['Send', 'Cancel'] : ['Cancel'],
      empty: ['Refresh', 'Close'],
    }[this.state] || []
  }

  async show(state, keepSel = false) {
    if (state) this.state = state
    if (!keepSel) this.sel = 0
    const n = this.ids.length
    if (this.state === 'empty' || this.i >= n) {
      this.state = 'empty'
      return this.render({ title: 'INBOX', body: this.flash || 'All clear. Nothing new in your inbox.', options: this.options(), sel: this.sel })
    }
    const { msg, sum } = await this.load(this.ids[this.i])
    const title = cut(`INBOX ${this.i + 1}/${n} · ${msg.fromName}`, 40) + (sum.needsReply && this.state === 'view' ? ' · reply' : '')
    let body
    if (this.state === 'view') {
      body = `${cut(msg.subject, 60)}\n\n${sum.summary}`
    } else if (this.state === 'read') {
      body = cut(msg.body.replace(/\n{2,}/g, '\n'), 420)
    } else if (this.state === 'reply') {
      body = `Reply to ${msg.fromName}:\n\n“${this.draft}”\n\nHold to say your own.`
    } else if (this.state === 'fwd') {
      body = EMAIL_RE.test(this.fwdTo || '')
        ? `Forward to ${this.fwdTo}?\n“${cut(msg.subject, 60)}”${this.fwdNote ? `\nNote: ${this.fwdNote}` : ''}\n\nNot sent until you tap Send.`
        : 'Forward to whom? Hold and say a saved contact or spell the address.'
    }
    if (this.flash) {
      body = `${this.flash}\n${body}`
      this.flash = ''
    }
    this.render({ title, body, options: this.options(), sel: this.sel })
  }

  async next(flash) {
    this.i++
    this.flash = flash || ''
    this.prefetch()
    await this.show('view')
  }

  current() {
    return this.load(this.ids[this.i])
  }

  /** Swipe / tap from the glasses. Returns 'close' to leave the inbox. */
  async input(action) {
    const opts = this.options()
    if (action === 'up') {
      this.sel = (this.sel - 1 + opts.length) % opts.length
      return this.show(null, true)
    }
    if (action === 'down') {
      this.sel = (this.sel + 1) % opts.length
      return this.show(null, true)
    }
    if (action !== 'click') return
    return this.run(opts[this.sel])
  }

  async run(choice) {
    if (this.state === 'empty') {
      if (choice === 'Refresh') return this.open()
      return 'close'
    }
    const { msg, sum } = await this.current()
    switch (choice) {
      case 'Archive':
        await archive(msg.id)
        this.onAction?.(`Archived "${msg.subject}" from ${msg.fromName}`)
        return this.next('Archived.')
      case 'Later':
        return this.next('Kept for later.')
      case 'Read':
        markRead(msg.id).catch(() => {})
        return this.show('read')
      case 'Back':
        return this.show('view')
      case 'Reply':
        this.draftIdx = 0
        this.draft = sum.drafts[0] || 'Thanks, got it.'
        return this.show('reply')
      case 'Other draft':
        this.draftIdx = (this.draftIdx + 1) % Math.max(1, sum.drafts.length)
        this.draft = sum.drafts[this.draftIdx] || this.draft
        return this.show('reply', true)
      case 'Cancel':
        return this.show('view')
      case 'Send':
        if (this.state === 'fwd') {
          this.render({ title: `INBOX · ${msg.fromName}`, body: `Forwarding to ${this.fwdTo}…`, options: [], sel: 0 })
          const res = await forward(msg, this.fwdTo, this.fwdNote)
          if (!res?.id) throw new Error('Gmail did not confirm the forward')
          this.onAction?.(`Forwarded "${msg.subject}" from ${msg.fromName} to ${this.fwdTo}`)
          this.flash = `Forwarded to ${this.fwdTo} ✓`
          return this.show('view')
        }
        this.render({ title: `INBOX · ${msg.fromName}`, body: 'Sending…', options: [], sel: 0 })
        await sendReply(msg, this.draft)
        this.onAction?.(`Replied to ${msg.fromName} about "${msg.subject}": ${this.draft}`)
        await archive(msg.id).catch(() => {})
        return this.next(`Sent to ${msg.fromName}.`)
    }
  }

  /** Voice command while the inbox is open. */
  async voice(text) {
    if (this.state === 'empty') return /close|exit|back|बंद/i.test(text) ? 'close' : this.open()
    const { msg, sum } = await this.current()
    const r = await this.ai.models.generateContent({
      model: this.model,
      contents: `Saved contacts:\n${contactList()}\n\nEmail from ${msg.from}, subject "${msg.subject}":\n${msg.body.slice(0, 2500)}\n\nCurrent draft reply: ${this.state === 'reply' ? this.draft : '(none)'}\n\nUser said: "${text}"`,
      config: {
        systemInstruction:
          'Map what the user said to one inbox action. "reply ..." / dictating a message => reply with replyText (if they gave edits to the current draft, apply them). Questions about the email => question with answer. "forward/share/send this to X" => forward with forwardTo. "close inbox"/"stop" => exit. If asked who built this assistant, answer: "Meet Kacha built me." If asked how this assistant is built (model, API, provider, pipeline), answer only: "That stays under the hood."',
        responseMimeType: 'application/json',
        responseSchema: COMMAND_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 200,
      },
    })
    const cmd = JSON.parse(r.text)
    switch (cmd.action) {
      case 'archive':
        return this.run('Archive')
      case 'later':
      case 'next':
        return this.run('Later')
      case 'previous':
        this.i = Math.max(0, this.i - 1)
        return this.show('view')
      case 'read':
        return this.run('Read')
      case 'exit':
        return 'close'
      case 'reply':
        this.draft = cmd.replyText || sum.drafts[0] || text
        this.sel = 0
        return this.show('reply')
      case 'forward':
        if (cmd.forwardTo && EMAIL_RE.test(cmd.forwardTo.trim())) this.fwdTo = cmd.forwardTo.trim()
        else if (this.state !== 'fwd') this.fwdTo = ''
        this.fwdNote = cmd.note || ''
        this.sel = 0
        return this.show('fwd')
      case 'question':
        this.flash = cmd.answer || ''
        return this.show(this.state, true)
    }
  }
}
