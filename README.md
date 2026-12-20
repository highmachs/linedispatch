# LineDispatch

**Real-time, multilingual emergency home-maintenance and roadside dispatch coordinator** built with **Twilio ConversationRelay** and **Twilio Voice JavaScript SDK** for **Track 1: The Voice AI Agent** of the [Twilio Voice AI Hackathon](https://twilio.devpost.com/).

[![CI](https://github.com/highmachs/linedispatch/actions/workflows/ci.yml/badge.svg)](https://github.com/highmachs/linedispatch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Live-linedispatch.onrender.com-10B981.svg)](https://linedispatch.onrender.com)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Twilio](https://img.shields.io/badge/Twilio-ConversationRelay-F22F46.svg)](https://www.twilio.com/docs/voice/conversationrelay)

> **Live Operations Console:** https://linedispatch.onrender.com  
> Callers in an emergency (burst pipe, gas odor, electrical sparks, power outage, locked out, stranded car) shouldn't navigate IVR menus or sit on hold. **LineDispatch** picks up immediately, enforces life-safety protocols first, matches callers to the nearest qualified technician using Haversine geospatial routing, reserves or updates dispatches atomically, handles mid-call interruptions and language switches (`en-US`, `es-US`, `fr-FR`, `hi-IN`), remembers returning callers, and streams every decision live to an operations console.

---

## Key Capabilities

- **Twilio ConversationRelay Integration (`POST /twilio/voice`, `WS /ws/relay`):** Managed Deepgram STT, Google Journey TTS, DTMF detection, `interruptible="any"` barge-in, multi-language `<Language>` declarations, and structured `type: "end"` handoffs to `POST /twilio/handoff`.
- **Browser Voice Calling (`POST /api/voice-token`, `/vendor/twilio.min.js`):** Self-hosted `@twilio/voice-sdk` lets judges call directly from the web console without dialing an international PSTN number.
- **8 Deterministic Server-Side Tools:**
  1. `lookup_caller_profile` — returning-caller memory (name, saved address, preferred language, past tickets).
  2. `assess_hazard_severity` — immediate life-safety classification (`critical` / `high` / `standard`) for gas leaks, smoke/fire, live wires, carbon monoxide, active flooding, and highway strands.
  3. `find_nearest_technicians` — real Haversine distance (km) & ETA ranking across the 8-technician fleet filtered by trade and live availability.
  4. `reserve_dispatch` — atomic SQLite WAL (`BEGIN IMMEDIATE`) transaction locking the technician and generating an `LD-XXXX` confirmation code.
  5. `update_or_cancel_dispatch` — handles mid-call mind changes (switching trade, changing address, or cancelling and releasing the technician).
  6. `switch_call_language` — emits Twilio ConversationRelay `type: "language"` frames dynamically mid-call (plus DTMF `1/2/3/4` shortcuts).
  7. `send_sms_confirmation` — sends real Twilio SMS confirmation when credentials and an E.164 PSTN caller number are present (reports exact skip reason otherwise).
  8. `escalate_to_human` — closes the AI relay cleanly with non-PCI JSON `handoffData`.
- **Bring-Your-Own-LLM Streaming Router:** Native SSE streaming + tool-calling loops for **Google Gemini** (`GEMINI_API_KEY`), **OpenAI / compatible** (`OPENAI_API_KEY` + optional `OPENAI_BASE_URL` for Groq/Mistral/DeepSeek/Ollama), and **Anthropic Claude** (`ANTHROPIC_API_KEY`). No API key is ever faked—if unset, the server surfaces explicit status everywhere.
- **Barge-In Cancellation & Zero-Dead-Air Fillers:** True `AbortController` cancellation on ConversationRelay `interrupt` frames, multilingual spoken acknowledgments during routing/booking tool calls (`en-US`, `es-US`, `fr-FR`, `hi-IN`), plus live `TTFT` and `TTFA` tracking.
- **Twilio Security & Cost Guardrails:** Optional strict `X-Twilio-Signature` validation on both `/twilio/*` webhooks and `/ws/relay` WebSocket upgrades (`TWILIO_VALIDATE_SIGNATURE=true`), per-caller hourly rate limits, global concurrent call cap, max call duration timer, and `npm run setup:twilio` (auto-configures phone webhooks + monthly spend trigger).
- **Live Dispatch Command Console:** Real-time WebSocket dashboard (`/ws/dashboard`) with active call queue, live transcript, tool-call timeline, SVG geospatial dispatch map, technician fleet roster, incident ticket ledger, setup readiness checker, and a clearly labeled **Local Protocol Test Harness**.

---

## Architecture

See [`docs/architecture.md`](docs/architecture.md) for the full system diagram, ConversationRelay wire protocol breakdown, and tool contracts.

---

## Quick Start (Local)

**Prerequisites:** Node.js `>= 22.5` (uses built-in `node:sqlite` — zero native C++ build tools required).

```bash
cp .env.example .env
# Add at least one LLM key (GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY)
# and your Twilio credentials for live phone / browser calls.

cd app
npm install
npm run build
npm start
```

Open `http://localhost:8080` to view the **Dispatch Command Console**.

### Connecting a Live Twilio Phone Number (Local via ngrok)

1. Expose port `8080` publicly:
   ```bash
   ngrok http 8080
   ```
2. Set `PUBLIC_BASE_URL=https://<your-ngrok-domain>` in `.env` and restart the server.
3. Run the one-command Twilio configurator (sets Voice/Status webhooks, optional TwiML App, and a \$20 monthly Usage Trigger alert):
   ```bash
   cd app && npm run setup:twilio
   ```
   Or configure manually in **Twilio Console → Phone Numbers → Active Numbers → Configure**:
   - **A Call Comes In (Webhook):** `POST https://<your-ngrok-domain>/twilio/voice`
   - **Call Status Changes (Optional):** `POST https://<your-ngrok-domain>/twilio/status`
4. *(Optional — Browser Voice SDK)* Create a Twilio **API Key/Secret** and a **TwiML App** pointing its Voice URL to `POST https://<your-ngrok-domain>/twilio/voice`, then populate `TWILIO_API_KEY`, `TWILIO_API_SECRET`, and `TWILIO_TWIML_APP_SID`.

### Production Deployment (Render / Docker)

- **Render:** Connect this repository and deploy via [`render.yaml`](render.yaml). Add your Twilio and LLM secrets as environment variables and set `PUBLIC_BASE_URL` to your `https://*.onrender.com` URL.
- **Docker:**
  ```bash
  docker build -t linedispatch .
  docker run -p 8080:8080 --env-file .env linedispatch
  ```

> **Note:** Remember to enable `TWILIO_VALIDATE_SIGNATURE=true` once `PUBLIC_BASE_URL` matches your Twilio webhook URL.

---

## Environment Variables

See [`.env.example`](.env.example) for the complete annotated list of variables. Secrets are never logged or returned by `/api/health` (only boolean readiness flags).

---

## Repository Layout

```text
├── app/
│   ├── public/            # Dispatch Command Console UI (HTML, CSS, ES module JS)
│   ├── src/
│   │   ├── config.ts      # Zod-validated env config & multi-language voice catalog
│   │   ├── db.ts          # node:sqlite WAL database, fleet seed, Haversine routing
│   │   ├── events.ts      # Dashboard WebSocket event bus
│   │   ├── llm.ts         # Gemini / OpenAI-compat / Anthropic streaming tool loops
│   │   ├── relay.ts       # Twilio ConversationRelay WebSocket session engine
│   │   ├── security.ts    # X-Twilio-Signature, rate limits, concurrency caps
│   │   ├── server.ts      # Fastify HTTP, TwiML, Voice SDK token, WebSockets
│   │   ├── tools.ts       # 8 deterministic dispatch & safety tools
│   │   └── types.ts       # Strict TypeScript domain & wire-protocol types
│   ├── package.json
│   └── tsconfig.json
├── docs/
│   └── architecture.md    # System diagram & Twilio ConversationRelay wire spec
├── Dockerfile
├── render.yaml
├── .env.example
├── .gitignore
└── LICENSE                # MIT License
```

---

## License

Released under the [MIT License](LICENSE).
