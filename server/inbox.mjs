// "Inbox in 30 seconds": one email at a time on the glasses.
// The server owns this screen; the glasses only send input and render.
//
// Screen = { title, body, options[], sel }   options are footer actions,
// swipe moves `sel`, tap runs it, hold-to-talk sends a voice command.
import { Type } from '@google/genai'
import { listInbox, getMessage, archive, markRead, sendReply } from './google.mjs'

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
    action: { type: Type.STRING, enum: ['archive', 'later', 'reply', 'next', 'previous', 'read', 'question', 'exit'] },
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

  async summarize(msg) {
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
    } catch {
      return { summary: msg.snippet.slice(0, 90), needsReply: false, drafts: ['Thanks, got it.', 'Will get back to you soon.'] }
    }
  }

  options() {
    return {
      view: ['Archive', 'Reply', 'Later', 'Read'],
      read: ['Archive', 'Reply', 'Back'],
      reply: ['Send', 'Other draft', 'Cancel'],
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
        this.render({ title: `INBOX · ${msg.fromName}`, body: 'Sending…', options: [], sel: 0 })
        await sendReply(msg, this.draft)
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
      contents: `Email from ${msg.from}, subject "${msg.subject}":\n${msg.body.slice(0, 2500)}\n\nCurrent draft reply: ${this.state === 'reply' ? this.draft : '(none)'}\n\nUser said: "${text}"`,
      config: {
        systemInstruction:
          'Map what the user said to one inbox action. "reply ..." / dictating a message => reply with replyText (if they gave edits to the current draft, apply them). Questions about the email => question with answer. "close inbox"/"stop" => exit.',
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
      case 'question':
        this.flash = cmd.answer || ''
        return this.show(this.state, true)
    }
  }
}
