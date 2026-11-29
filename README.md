<p align="center"><img src="assets/logo.png" width="220" alt="Glance Mail"></p>

# Glance Mail

**Clear your inbox in 30 seconds — on your glasses.** Gmail on Even Realities G2, one email at a time: who it's from, what they want in one line, and replies ready to send.

Built by **Meet Kacha** for the *Heads Up: Even Realities Hackathon* — **Track 04 · AI Assistants & Work (Gmail)**.

▶ **[Watch the demo](assets/demo.mp4)** (80 s, Even Hub simulator, sample inbox)

---

## Why

Checking email means pulling out your phone, reading a wall of text and typing with your thumbs. Most emails only need a glance and a one-line answer.

## What you can do

- **One email at a time.** See who it's from and what they want, in one short line. Emails that need an answer are marked.
- **Reply in one press.** Two short replies are ready for you. Pick one and press Send — or hold and say your own.
- **Inbox zero.** Archive, Later, Read or Reply — swipe to choose, press to do it.
- **Write by voice.** "Email Priya that I'll be late" — check the draft on the lens, press Send.
- **Nothing is sent without your press.**

## Controls

| On the glasses or R1 ring | What it does |
|---|---|
| **Press** | Talk · do the selected action |
| **Swipe** | Choose Archive / Reply / Later / Read |
| **Hold** | Say your own reply |
| **Double press** | Go back · exit |

## Try it in 2 minutes

Demo mode uses a sample inbox — no Google account needed, nothing is sent:

```bash
git clone https://github.com/meet1833/glance-mail && cd glance-mail
cd server && npm install
echo "GEMINI_API_KEY=your-key" > .env
npm run demo
# in a second terminal, from the repo root:
npm install && npm run dev
npx @evenrealities/evenhub-simulator http://localhost:5173
```

Then say or type **"check my email"**.

## Use your own Gmail

1. Create a Google OAuth client (Desktop app) with the Gmail API turned on and save it as `server/google-client.json`.
2. `cd server && npm run google-signin` — sign in once.
3. `npm start`, then `npm run dev` in the repo root.

Your sign-in, contacts and history stay on your own computer and are never in this repo.

## What existed before the hackathon (Nov 23)

The glasses app started from Even Hub's speech example template. Everything else — the inbox, replies, voice email, Gmail connection and demo mode — was built during the hackathon (Nov 23–29), on top of open-source libraries and the Even Hub SDK.

---

*Glance Mail — read less, reply faster.* Built by Meet Kacha.
