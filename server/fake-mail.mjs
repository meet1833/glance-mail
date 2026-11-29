// GMAIL_FAKE=1: sample inbox for simulator tests and demos without a real account.
const now = new Date().toUTCString()
const mails = [
  { id: 'f1', from: 'Rahul Mehta <rahul@agency.example>', subject: 'Ad v2 cut - need it by Friday?', body: 'Hey, the client loved the first cut. Can you share v2 with the new end card by Friday EOD? Also, is Thursday 4pm ok for a quick review call?' },
  { id: 'f2', from: 'Priya Shah <priya@studio.example>', subject: 'Invoice #2291 overdue', body: 'Hi, just a reminder that invoice 2291 for the October shoot (Rs 48,000) is now 10 days overdue. Could you confirm the payment date?' },
  { id: 'f3', from: 'Even Realities <hub@even.example>', subject: 'Your Even Hub developer access is approved', body: 'Welcome to Even Hub. Your developer account is active. You can now upload private builds and invite testers from the developer portal.' },
]
const inbox = new Set(mails.map(m => m.id))
export const fake = {
  listInbox: async () => mails.filter(m => inbox.has(m.id)).map(m => m.id),
  getMessage: async id => {
    const m = mails.find(x => x.id === id)
    return { ...m, threadId: id, fromName: m.from.split('<')[0].trim(), replyTo: m.from, messageId: `<${id}@fake>`, references: '', date: now, unread: true, snippet: m.body.slice(0, 90) }
  },
  archive: async id => void inbox.delete(id),
  markRead: async () => {},
  sendReply: async (msg, text) => console.log(`[fake] reply to ${msg.from}: ${text}`),
}
