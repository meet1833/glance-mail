# Vincent Inbox

**Clear your inbox in 30 seconds — on your glasses.** Vincent Inbox puts Gmail on **Even Realities G2**, one email at a time: who it's from, what it wants in one line, and two replies ready to send. Press to archive, swipe to choose a reply, press to send. Or just say "email Priya that I'll be ten minutes late".

Built by **Meet Kacha** for the *Heads Up: Even Realities Hackathon* (DoraHacks, Nov 2026) — **Track 04 · AI Assistants & Work (Google Workspace: Gmail)**.

---

## Try it in 2 minutes — no glasses, no Google account

Demo mode uses a sample inbox (made-up emails, nothing is sent anywhere):

```bash
git clone https://github.com/meet1833/vincent-inbox && cd vincent-inbox
cd server && npm install
echo "GEMINI_API_KEY=your-key" > .env      # summaries, reply drafts, speech-to-text
npm run demo                               # ws://localhost:8790 with the sample inbox
# in a second terminal, from the repo root:
npm install && npm run dev                 # glasses app on http://localhost:5173
npx @evenrealities/evenhub-simulator http://localhost:5173
```

Then type (or say) **"check my email"** and use the simulator's press / swipe buttons. Try **"email Rahul that the cut is ready"** to draft a new email.

---

## The problem

Email follows you everywhere, but checking it means pulling out your phone, opening the app, reading a wall of text and typing a reply with your thumbs. Most emails only need a glance and a one-line answer.

## What it does

| | |
|---|---|
| **One email at a time** | `INBOX 1/3 · Rahul Mehta · reply` — the subject and a 14-word summary of what the email wants. Marked *reply* when it needs an answer. |
| **Replies ready to send** | Two short drafts written in your tone. Swipe to *Other draft*, press *Send*. Hold to say your own reply instead. |
| **Inbox zero by press** | *Archive*, *Later* (skip for now), *Read* (the full email, trimmed for the lens), *Reply*. |
| **Write by voice** | "Email Priya that I'll be late" → a draft on the lens → **sent only when you press Send**. Forward by voice too. |
| **Ask anything** | Outside the inbox, Vincent is a calm assistant with 1–2 line answers that fit a glance. |
| **Phone too** | The Even Realities app screen has a **Tap to talk** button and shows the same screens. |

Nothing is ever sent without a press on *Send*.

## Controls

| Glasses touchpad or R1 ring | |
|---|---|
| **Press** | Talk (press again or pause to send) · run the selected action |
| **Swipe up / down** | Choose an action (Archive / Reply / Later / Read …) |
| **Long press** | Talk while held — say your own reply |
| **Double press** | Back · exit |

## How it works

```
 Even G2 + R1 ──BLE── Even Realities app (WebView: src/, Even Hub SDK 0.0.16)
                                 │ WebSocket: 16 kHz mic audio up, screens down
                       Vincent Inbox server (server/, Node)
                       ├─ live speech-to-text, intent (inbox / compose / question)
                       ├─ inbox.mjs   one-email screen, summary + 2 drafts (cached per email)
                       ├─ compose.mjs voice → draft → Send / Cancel
                       └─ google.mjs  Gmail REST: list, read, archive, mark read, reply, send, forward
```

The server owns every screen (`{ title, body, options, sel }`); the glasses app only renders it and sends presses and swipes. That keeps the lens app tiny and makes every flow testable from a script.

## Setup with your own Gmail

1. In Google Cloud Console create an **OAuth client (Desktop app)** with the Gmail API enabled, download it as `server/google-client.json`.
2. `cd server && npm install && npm run google-signin` — signs in once and saves a refresh token to `server/google-token.json`.
3. `echo "GEMINI_API_KEY=your-key" > server/.env` and `npm start`.
4. Optional: `server/contacts.json` — `{"priya": "priya@example.com"}` so "email Priya" knows the address.
5. Glasses app: `npm install && npm run dev`, then the simulator or the Even Realities app in developer mode.

`google-client.json`, `google-token.json`, `contacts.json`, `.env` and `chat-history.json` are git-ignored and never leave your machine.

## What existed before the hackathon (Nov 23)

* The glasses app started from Even Hub's `asr` example template (mic → transcript on the lens).
* Open-source libraries: Even Hub SDK 0.0.16, `ws`, `google-auth-library`, `@google/genai`, `dotenv`, Vite, TypeScript.

Everything else — the server, the inbox and compose flows, Gmail integration, summaries and drafts, controls, demo inbox — was built during the hackathon (Nov 23–29).

## Feature requests for the Even Hub SDK

1. **Built-in speech-to-text** — every app streams raw PCM to its own server today.
2. **Background notifications** — "New email from Rahul · needs reply" while the app is closed.
3. **Two-line list items** (title + subtitle) for inboxes.
4. **A secure token store** on the phone, so apps don't need their own server for OAuth.
5. **A simulator recording endpoint** for demo videos straight from the lens.

---

*Vincent Inbox — read less, reply faster.* Built by Meet Kacha.
