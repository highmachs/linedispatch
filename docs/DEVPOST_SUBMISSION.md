# Devpost Submission Copy & Demo Video Script — LineDispatch

> Copy/paste ready for https://twilio.devpost.com/ once your live phone number, deployed URL, public GitHub repo, and YouTube video link are ready.

---

## Project Title
**LineDispatch**

## Tagline (short pitch)
Multilingual emergency home & roadside voice AI dispatcher on Twilio ConversationRelay with barge-in recovery, life-safety triage, live Haversine routing, and a real-time ops console.

## Track
**Track 1: The Voice AI Agent**

## Built With (Tags)
`twilio`, `twilio-conversationrelay`, `twilio-voice-sdk`, `twilio-sms`, `nodejs`, `typescript`, `fastify`, `websockets`, `sqlite`, `google-gemini`, `openai`, `anthropic`

---

## Project Description

### Inspiration
When a pipe bursts at 2 AM, you smell gas in the basement, or your car dies on a highway shoulder, nobody wants to press 1 for billing, listen to hold music, or repeat their street address three times in a language they aren't comfortable speaking under stress. We built **LineDispatch** so one phone call replaces rigid IVR trees with a calm, fast dispatcher that does real operational work—not small talk.

### What It Does
- **Answers live phone & browser calls** via **Twilio ConversationRelay** (and a self-hosted **Twilio Voice JavaScript SDK** button so judges can call straight from the web console).
- **Enforces life-safety first:** A deterministic hazard engine flags gas leaks, electrical fires/sparks, smoke, and carbon monoxide immediately—giving evacuation instructions and advising local emergency services (911/112) before dispatching.
- **Dispatches the closest qualified tech atomically:** Uses real Haversine geospatial distance over an 8-technician fleet (plumbing, electrical, gas safety, HVAC, locksmith, roadside) inside SQLite WAL (`BEGIN IMMEDIATE`) transactions, returning a unique `LD-XXXX` confirmation code.
- **Survives real-world callers:**
  - **Mid-call barge-ins:** ConversationRelay `interrupt` frames immediately trigger `AbortController.abort()` on the active LLM stream so LineDispatch stops talking and listens cleanly.
  - **Mid-call mind changes:** Callers can say *"Wait—cancel the plumber, it's sparks from the breaker panel!"* and `update_or_cancel_dispatch` atomically frees the plumber and dispatches the nearest licensed electrician.
  - **Mid-call language switching:** Emits Twilio ConversationRelay `type: "language"` frames dynamically across English (`en-US`), Spanish (`es-US`), French (`fr-FR`), and Hindi (`hi-IN`), plus DTMF `1/2/3/4` shortcuts.
  - **Returning-caller memory:** Remembers caller name, saved address, preferred language, and prior incidents across calls.
- **Sends SMS confirmations & escalates cleanly:** Optional Twilio Programmable SMS summary after booking, plus DTMF `0` or voice escalation using ConversationRelay `type: "end"` with structured non-PCI `handoffData` routed to `/twilio/handoff`.
- **Streams everything live to an Ops Console:** Active call queue, color-coded transcript, tool-call inspector, TTFT/TTFA latency telemetry, live SVG dispatch map with technician/incident pins, and incident ticket ledger.

### How We Built It
- **Telephony & Voice:** Twilio ConversationRelay (`Deepgram` STT + `Google Journey` multi-language TTS + `interruptible="any"` + DTMF detection), Twilio Programmable Voice TwiML, Twilio Voice JS SDK Access Tokens, and Twilio Programmable SMS.
- **Backend:** Single-port Node.js 22 + TypeScript + Fastify server (`@fastify/websocket`, `@fastify/formbody`, `@fastify/static`) using Node's built-in `node:sqlite` in WAL mode for zero-native-addon portability.
- **Multi-Provider LLM Streaming:** Direct SSE streaming with tool-calling loops for Google Gemini, OpenAI (or compatible endpoints like Groq/Mistral/Ollama), and Anthropic Claude.
- **Security & Cost Guardrails:** `X-Twilio-Signature` verification (`twilio.validateRequest`), per-caller hourly sliding-window rate limiter, global concurrent call cap, and max call duration timer (protecting hackathon credits from toll fraud).

### Challenges & What We Learned
- Wiring ConversationRelay barge-in cancellation properly so interrupted partial utterances don't cause repeated sentences or orphaned tool mutations.
- Designing atomic technician swapping when a caller changes their mind mid-call from one trade to another.
- Keeping the dashboard strictly honest about live PSTN calls vs. local protocol harness tests and unconfigured API credentials.

### What's Next
- Persistent PostgreSQL/PostGIS storage for multi-region technician fleets and live GPS tracking.
- Twilio Conversation Intelligence post-call QA scoring and automated technician SMS accept/decline loops.

---

## < 3-Minute YouTube Demo Script (Target: 2:35)

> **Rule from Devpost:** Show a real live call working in the **first 10–15 seconds**. Cut loading screens and dead air!

| Time | On Screen | Script / Action |
| :--- | :--- | :--- |
| **0:00 – 0:15** | Split screen: Phone speakerphone on left + live `LineDispatch` Ops Console on right | Dial the real Twilio number live. Agent answers instantly in ConversationRelay. Immediately say: *"I have a burst pipe flooding my kitchen at 420 South Congress!"* |
| **0:15 – 0:45** | Console lights up with `assess_hazard_severity`, `find_nearest_technicians`, `reserve_dispatch`, SVG map draws dashed line from tech pin to incident | Show the confirmation code `LD-XXXX`, technician flipping from `AVAILABLE` → `DISPATCHED`, ETA badge, and live TTFT/TTFA latency. |
| **0:45 – 1:15** | Interrupt the agent mid-sentence! | Speak over the agent: *"Wait—stop! Cancel the plumber, there are sparks coming from my breaker panel!"* Point to the amber **Barge-In Interrupt** event, plumber releasing back to `AVAILABLE`, hazard flipping to **CRITICAL**, and electrician Marcus Chen dispatched automatically. |
| **1:15 – 1:40** | Live mid-call language switch | Switch to Spanish (`"¿Me puede ayudar en español?"` or press DTMF `2`). Point out the `type: "language"` wire frame and live Google `es-US-Neural2-A` voice switch on the same call. |
| **1:40 – 2:00** | Returning caller / SMS / Handoff | Press `0` (or ask for a human supervisor). Show the `type: "end"` frame with non-PCI `handoffData` routing to `/twilio/handoff`, and show the ticket logged in the **Incidents** tab. |
| **2:00 – 2:35** | Brief architecture diagram + Setup/Security tab | 30-second recap: Twilio ConversationRelay + Voice JS SDK browser calling button + multi-provider LLM router + `X-Twilio-Signature` validation & rate limiting. Close with the phone number & GitHub repo link. |

---

## Testing Access Field (For Devpost Form)
- **Live Twilio Phone Number:** `<ADD YOUR BOUGHT TWILIO NUMBER, e.g. +1XXXXXXXXXX>`
- **Web Console & Browser Call URL:** https://linedispatch.onrender.com
- **Public GitHub Repo (MIT License):** https://github.com/highmachs/linedispatch
- **No login required** for judges to inspect the console or call directly.
