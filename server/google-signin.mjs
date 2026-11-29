// One-time: connect Glance Mail to a Google account (Gmail + Calendar).
import { signIn, listInbox } from './google.mjs'

await signIn()
const ids = await listInbox(5)
console.log(`Connected. Inbox check OK (${ids.length} recent emails found).`)
process.exit(0)
