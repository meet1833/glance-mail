// Vincent's greeting: one line every time the app opens or a chat starts.
// Named after Vincent van Gogh - a few of his own lines (public domain), and
// original lines in his spirit about vision, making, and help from AI.
export const VISION: [string, string?][] = [
  ['I dream my painting, and then I paint my dream.', 'Van Gogh'],
  ['Great things are done by a series of small things brought together.', 'Van Gogh'],
  ['What would life be if we had no courage to attempt anything?', 'Van Gogh'],
  ['I would rather die of passion than of boredom.', 'Van Gogh'],
  ['The way to know life is to love many things.', 'Van Gogh'],
  ['You bring the vision. I’ll mix the colours.'],
  ['Every masterpiece starts as a rough sketch. Show me yours.'],
  ['Your ideas are the stars. I’ll help you paint the night.'],
  ['See it in your mind. We’ll put it on the canvas together.'],
  ['Leave the busy brushwork to me. Keep your eyes on the vision.'],
  ['A blank canvas is just a vision waiting for its first stroke.'],
  ['Look closer, think bigger, make something only you could make.'],
]

let last = -1
/** "Hey, Vincent here." plus a fresh line (never the same twice in a row). */
export function greeting() {
  let i: number
  do i = Math.floor(Math.random() * VISION.length)
  while (i === last && VISION.length > 1)
  last = i
  const [line, who] = VISION[i]
  return `Hey, Vincent here.\n“${line}”${who ? ` — ${who}` : ''}`
}
