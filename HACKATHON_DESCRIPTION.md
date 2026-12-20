# Twilio Voice AI Hackathon — Complete Description & Reference

- **Official Hackathon Page:** https://twilio.devpost.com/
- **Official Rules Page:** https://twilio.devpost.com/rules
- **Host / Sponsor:** Twilio
- **Platform / Administrator:** Devpost, Inc.
- **Format:** 100% Online, Global
- **Entry Fee:** Free (no purchase necessary)
- **Total Prize Pool:** **$30,000 USD** (cash)

> **Note:** Automated requests to Devpost return HTTP 403, so this document consolidates verified public listings, rule summaries, and official Twilio documentation. Always double-check verbatim legal terms on `https://twilio.devpost.com/rules` and the live Devpost submission form before final submission.

---

## 1. What the Hackathon Is About

The **Twilio Voice AI Hackathon** challenges developers to build a **real-time, interactive voice AI agent** that picks up a phone call and holds a natural, fluid conversation—replacing robotic IVR menus and traditional hold music.

- **Bring Your Own LLM:** You can use any LLM or agent runtime (e.g., Google Gemini, OpenAI, Anthropic, AWS Bedrock, Microsoft Foundry, open-weight models).
- **Twilio Handles Telephony & Voice:** Twilio provides the live phone number, telephony transport, and optional managed speech-to-text (STT), text-to-speech (TTS), turn detection, and interruption handling.

---

## 2. Official Timeline & Deadlines (Pacific Time)

| Milestone | Date & Time (PT) | Notes |
| :--- | :--- | :--- |
| **Registration & Submissions Open** | Dec 1, 2026 · 9:00 AM PT | Register for free on Devpost |
| **$25 Twilio Promo Credit Request Deadline** | **Jan 22, 2027 · 12:00 PM PT** | Available via the hackathon Resources tab to build & test |
| **Submission Deadline** | **Jan 25, 2027 · 5:00 PM PT** | Hard cutoff for all Devpost submissions |
| **Judging Period** | Feb 4, 2027 (9:00 AM PT) – Feb 16, 2027 (5:00 PM PT) | Stage One pass/fail + Stage Two scoring |
| **Winners Announced** | Feb 19, 2027 · 2:00 PM PT | Announced via Devpost / email |

---

## 3. Challenge Tracks & Complete Prize Breakdown ($30,000 Total)

### Track 1: The Voice AI Agent
Build a practical utility phone agent or automated hotline that performs real work over a live phone call (e.g., booking workflows, customer support, appointment schedulers, triage, dispatchers).
- **1st Place:** **$7,500** cash
- **2nd Place:** **$3,000** cash

### Track 2: The Voice-First NPC
Build an interactive persona or fictional non-player character brought to life over a live phone call (e.g., character hotlines, interactive storytelling, mysteries, roleplay experiences).
- **1st Place:** **$7,500** cash
- **2nd Place:** **$3,000** cash

### Honorable Mentions
- **6 Winners × $1,500 each** (**$9,000** total)

**Total Verification:** (\$7,500 + \$3,000) + (\$7,500 + \$3,000) + (6 × \$1,500) = \$10,500 + \$10,500 + \$9,000 = **\$30,000 USD**

---

## 4. Eligibility & Rules

### Who Can Enter
- **Individuals** who have reached the legal age of majority in their country/territory of residence at the time of entry.
- **Teams** of eligible individuals (no strict maximum team size specified in public summaries; one representative manages submission on behalf of the team).
- **Organizations** (corporations, nonprofits, legal entities).

### Geographic Restrictions
- **India:** **Eligible** (explicitly not excluded in published rule summaries).
- **Excluded Regions / Jurisdictions:** Standard restricted/sanctioned regions and jurisdictions with conflicting local sweepstakes laws, including **Russia, Crimea, Quebec (Canada), Brazil, Cuba, Iran, North Korea**, and other OFAC-sanctioned or locally restricted territories (verify full exact list on `https://twilio.devpost.com/rules`).

### New vs. Existing Projects
- **New projects** built during the hackathon period are welcome.
- **Pre-existing projects** are allowed **only if significantly modified** after the start of the submission period (Dec 1, 2026). If modifying an existing project, you must clearly explain what updates were made during the hackathon window.

### Perks & Credits
- **$25 Twilio Promo Credit:** Registered participants can request a $25 promo code through the **Resources** tab on `https://twilio.devpost.com/`.
- **Request Deadline:** **January 22, 2027 (12:00 PM PT)**.
- Applied by upgrading a Twilio trial account or adding the promo code to an active Twilio account.
- Check the Resources tab for official starter kits and links to Twilio's developer community / Discord.

---

## 5. Required Twilio Voice Technologies

Your project **must integrate at least one** of the following Twilio voice technologies:

| Technology | What It Does | Best For |
| :--- | :--- | :--- |
| **Twilio ConversationRelay** | Connects a phone call via TwiML `<Connect><ConversationRelay url="wss://..." /></Connect>` to your WebSocket server. Twilio handles real-time STT (e.g., Deepgram/Google), TTS, turn detection, and barge-in/interruptions, sending/receiving text tokens over WebSocket. | Fastest path to natural, low-latency, turn-taking voice agents using any text LLM. |
| **Twilio Agent Connect (TAC)** *(Recommended)* | Model-agnostic open-source SDK/middleware linking your AI agent runtime to Twilio Voice (via ConversationRelay), SMS/WhatsApp, Conversation Memory, Conversation Orchestrator, tools, and human escalation. | Structured, multi-turn or omnichannel agents with memory & tool orchestration. |
| **Twilio Media Streams** | Streams raw bi-directional audio (base64 mu-law 8kHz PCM) over WebSockets via `<Connect><Stream url="wss://..." /></Connect>`. | Native speech-to-speech models (e.g., Gemini Live API, OpenAI Realtime API) or custom audio DSP. |
| **Twilio Elastic SIP Trunking** | SIP-level telephony bridge between the PSTN and custom voice infrastructure. | Custom SIP/PBX/VoIP stacks or existing voice agent servers. |

### Minimal ConversationRelay TwiML Pattern (Node.js)
```javascript
const VoiceResponse = require('twilio').twiml.VoiceResponse;
const response = new VoiceResponse();

const connect = response.connect();
connect.conversationRelay({
  url: 'wss://your-server.example.com/websocket',
  welcomeGreeting: 'Hi! How can I help you today?'
});

console.log(response.toString());
```

---

## 6. Submission Requirements (Devpost)

Every submission must include:

1. **Working Voice Application** — Built using at least one required Twilio voice technology (`ConversationRelay`, `Agent Connect`, `Media Streams`, or `Elastic SIP Trunking`) paired with an LLM backend.
2. **Live Phone Number / Test Access** — A live phone number (or designated testing link / outbound call trigger) integrated into the project so judges can call and test the voice agent directly.
   - *Important:* Keep the server deployed on a stable public HTTPS/WSS host and ensure your Twilio balance remains active throughout the judging window (**Feb 4 – Feb 16, 2027**).
3. **Project Text Description** — Clear write-up covering what your agent does, the problem or experience it addresses, and how it was built.
4. **Public Code Repository with Open-Source License** — Hosted publicly on **GitHub**, GitLab, or Bitbucket with an open-source license (this workspace already includes an MIT [`LICENSE`](LICENSE)).
5. **Demonstration Video (< 3 Minutes)** — Publicly viewable on **YouTube** (link submitted on Devpost), showing the live voice agent in action.
   - Must **not** contain unauthorized third-party trademarks or copyrighted music.
6. **Optional Architecture Write-Up** — System diagram / explanation of your backend routing, LLM pipeline, tool execution, and audio/turn-taking design.

---

## 7. Judging Process & Criteria

### Stage One (Pass / Fail Screening)
Judges perform a baseline viability check:
- Does the project reasonably fit the hackathon theme?
- Does it properly integrate the required Twilio APIs/SDKs (`ConversationRelay`, `Agent Connect`, `Media Streams`, or `Elastic SIP Trunking`)?

### Stage Two (Scored Evaluation)
Submissions passing Stage One are evaluated on **5 equally weighted criteria** (20% each):

1. **Technological Implementation** — Effective, robust use of Twilio voice tools + AI; real-time latency, audio flow, interruption/barge-in handling, clean functional code.
2. **Design** — Overall caller experience, conversational flow, naturalness, and polish of the voice interaction.
3. **Potential Impact** — Real-world utility/value (Track 1) or engagement/immersion level (Track 2).
4. **Innovation and Idea** — Originality, creativity, and cleverness of the concept.
5. **Presentation** — Clarity and effectiveness of the Devpost description and < 3-minute YouTube demo video.

---

## 8. Quick Links & Official Documentation

- **Devpost Hackathon Portal:** https://twilio.devpost.com/
- **Official Rules:** https://twilio.devpost.com/rules
- **Twilio Docs Portal:** https://www.twilio.com/docs *(search Voice > Build with AI, ConversationRelay, and Agent Connect)*
- **Local Project Docs:**
  - [`README.md`](README.md) — Workspace overview
  - [`docs/HACKATHON_BRIEF.md`](docs/HACKATHON_BRIEF.md) — Condensed brief
  - [`docs/architecture.md`](docs/architecture.md) — Starter ConversationRelay & Media Streams blueprints
  - [`SUBMISSION_CHECKLIST.md`](SUBMISSION_CHECKLIST.md) — Actionable pre-submission checklist
