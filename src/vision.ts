// Glance Mail's greeting: one short line every time the app opens.
export const LINES = [
  'Read less, reply faster.',
  'One email at a time. You decide.',
  'Your inbox, in a glance.',
  'Inbox zero starts with one press.',
  'Short emails deserve short answers.',
  'Nothing is sent without your press.',
]

let last = -1
/** "Glance Mail is ready." plus a fresh line (never the same twice in a row). */
export function greeting() {
  let i
  do i = Math.floor(Math.random() * LINES.length)
  while (i === last && LINES.length > 1)
  last = i
  return `Glance Mail is ready.\n${LINES[i]}`
}
