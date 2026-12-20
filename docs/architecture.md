# LineDispatch Architecture — Twilio ConversationRelay + Voice JS SDK

**LineDispatch** is a real-time, multilingual emergency home-maintenance and roadside dispatch coordinator built for **Track 1: The Voice AI Agent** of the Twilio Voice AI Hackathon.

## System Architecture

```mermaid
flowchart LR
    Caller["Caller (PSTN Phone)"] -->|Inbound Call| TwilioVoice["Twilio Voice Number"]
    Judge["Judge (Web Browser)"] -->|WebRTC Audio| VoiceSDK["Twilio Voice JS SDK"]
    VoiceSDK -->|Signed Access Token| TokenAPI["POST /api/voice-token"]
    TwilioVoice -->|POST /twilio/voice| Fastify["Fastify Server (Node 22 + TS)"]
    VoiceSDK -->|TwiML App Webhook| Fastify
    Fastify -->|TwiML Connect ConversationRelay| TwilioCR["Twilio ConversationRelay\n(STT + TTS + Turn-Taking + Barge-In)"]
    TwilioCR <-->|WS /ws/relay JSON frames| Relay["Relay Session Engine\n(AbortController + DTMF + Lang Switch)"]
    Relay <-->|Streaming SSE + Tool Calls| LLM["Multi-Provider LLM Router\n(Gemini / OpenAI / Anthropic)"]
    Relay -->|Deterministic Tools| Tools["8 Dispatch Tools\n(Hazard, Caller, Haversine, Book, Update, Lang, SMS, Escalate)"]
    Tools <-->|ACID Transactions| SQLite["SQLite WAL\n(node:sqlite)"]
    Tools -->|Optional Confirmation| SMS["Twilio Programmable SMS"]
    Relay -->|Live Events| Bus["In-Process Event Bus"]
    Bus -->|WS /ws/dashboard| UI["Dispatch Command Console\n(Transcript + Tool Timeline + SVG Fleet Map)"]
    TwilioCR -->|type: end + handoffData| Handoff["POST /twilio/handoff\n(Human Supervisor Queue)"]
```

## Wire Protocol (Twilio ConversationRelay)

### Inbound frames (`/ws/relay`)
- `setup` — captures `callSid`, `sessionId`, `from`, `to`, `direction`, and `customParameters`, loads returning-caller profile from SQLite.
- `prompt` — transcribed utterance; cancels any active previous turn, triggers safety check & streaming LLM tool loop, tracks `TTFT` and `TTFA`.
- `interrupt` — barge-in signal; fires `AbortController.abort()` on the active LLM stream immediately, records `utteranceUntilInterrupt` and `durationMs` so the next turn never repeats interrupted speech.
- `dtmf` — instant keypad actions (`0` = human escalation, `1` = English, `2` = Spanish, `3` = French, `4` = Hindi, `9` = repeat latest confirmation code).
- `error` — logged structurally and broadcast to the live console.

### Outbound frames (`/ws/relay`)
- `{"type":"text","token":"...","last":false|true}` — streamed sentence/clause tokens for minimal Time-to-First-Audio.
- `{"type":"language","transcriptionLanguage":"...","ttsLanguage":"...","ttsProvider":"google","voice":"..."}` — live mid-call language switch (`en-US`, `es-US`, `fr-FR`, `hi-IN`).
- `{"type":"end","handoffData":"<JSON>"}` — clean handoff to `POST /twilio/handoff` with ticket code, severity, trade, and summary (never includes PCI/sensitive payment data).

## Deterministic Tools & Safety Guarantees

1. `lookup_caller_profile` — fetches returning caller name, saved address, preferred language, and prior incidents.
2. `assess_hazard_severity` — classifies `critical | high | standard` and returns mandatory life-safety instructions (e.g., gas leak evacuation, live wire avoidance, dial local emergency services 911/112 when life is threatened).
3. `find_nearest_technicians` — computes real Haversine distance (km) and ETA across the technician fleet filtered by trade (`plumbing`, `electrical`, `hvac`, `locksmith`, `roadside`, `gas_safety`) and live availability.
4. `reserve_dispatch` — executes an atomic `BEGIN IMMEDIATE ... COMMIT` SQLite transaction that locks an available technician, assigns a unique `LD-XXXX` confirmation code, and records the incident.
5. `update_or_cancel_dispatch` — cleanly supports mid-call mind changes (switching trade, updating location/severity, or cancelling and releasing the previously reserved technician back to `available`).
6. `send_sms_confirmation` — sends a real Twilio SMS summary when `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` are configured (skips cleanly with explicit status when unconfigured or on web-only calls).
7. `escalate_to_human` — logs escalation reason and closes ConversationRelay cleanly with `type: "end"` and non-PCI `handoffData`.

## Security & Anti-Fraud Guardrails
- `TWILIO_VALIDATE_SIGNATURE=true` verifies `X-Twilio-Signature` on `/twilio/*` webhooks and `/ws/relay` WebSocket upgrades using Twilio's official `validateRequest`.
- Per-caller sliding-window rate limiter (`MAX_CALLS_PER_CALLER_PER_HOUR`).
- Global concurrent call cap (`MAX_CONCURRENT_CALLS`).
- Hard call duration timer (`MAX_CALL_DURATION_SECONDS`) and `npm run setup:twilio` Usage Trigger alert to protect hackathon promo credits.
- Zero secrets committed; `.env` is gitignored; `handoffData` strips sensitive fields.
- Clean separation between `live_twilio` calls and `protocol_harness` local test sessions.

## Deployment
- **Single-port service** (`PORT`, default `8080`) serving TwiML webhooks, WebSockets (`/ws/relay`, `/ws/dashboard`), REST APIs, and the Dispatch Command Console UI.
- Ready for **Render** (`render.yaml`), **Docker** (`Dockerfile`), Railway, or Fly.io.
- Requires a persistent public `https://` / `wss://` origin during judging (`PUBLIC_BASE_URL`).
