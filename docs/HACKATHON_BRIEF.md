# Twilio Voice AI Hackathon — Full Brief

- **Official Devpost URL:** https://twilio.devpost.com/
- **Sponsor / Host:** Twilio
- **Format:** Online, Global (free to enter)
- **Total Prize Pool:** **$30,000 USD** in cash

---

## 1. Timeline & Deadlines

| Milestone | Date & Time | Notes |
| :--- | :--- | :--- |
| Registration & Submissions Open | Dec 1, 2026 · 9:00 AM PT | Free to register on Devpost |
| $25 Twilio Promo Credit Request | Jan 22, 2027 · 12:00 PM PT | Available to registered participants for testing |
| **Submission Deadline** | **Jan 25, 2027 · 5:00 PM PT** | **~5 weeks from Dec 20, 2026** |
| Judging Period | Feb 4 – Feb 16, 2027 | Reviewed by Twilio-selected judges |
| Winners Announced | Feb 19, 2027 · 2:00 PM PT | Announced via Devpost / email |

---

## 2. Eligibility

- **Who can enter:** Individual developers, teams, and organizations (corporations, nonprofits, etc.).
- **Age:** Must be at least the age of majority in your country/territory of residence at the time of entry.
- **Geography:** Open globally, subject to standard international sanctions / OFAC and local legal exclusions (see `https://twilio.devpost.com/rules` for the verbatim legal list).
- **Entry Fee:** Free (no purchase necessary).

---

## 3. Challenge Tracks & Prize Breakdown

Total cash pool: **$30,000**

### Track 1: The Voice AI Agent
*Practical utility applications that perform real work over the phone (e.g., booking hotlines, appointment schedulers, customer support, triage, or dispatchers).*
- **1st Place:** $7,500
- **2nd Place:** $3,000

### Track 2: The Voice-First NPC
*Interactive personas or fictional non-player characters brought to life over a live phone call (e.g., interactive storytelling, roleplay, mysteries, or character hotlines).*
- **1st Place:** $7,500
- **2nd Place:** $3,000

### Honorable Mentions
- **6 Winners:** $1,500 each ($9,000 total)

---

## 4. Technical Requirements & Integration Paths

Projects must build a real-time, interactive voice AI agent that answers a phone call and holds a natural conversation, integrating **at least one** of the following Twilio voice technologies:

1. **Twilio ConversationRelay** — Managed STT (speech-to-text), TTS (text-to-speech), interruption handling, and turn-taking over WebSockets. Easiest path to low-latency conversational agents with your own LLM.
2. **Twilio Agent Connect** — Recommended by Twilio for structured voice agent workflows.
3. **Twilio Media Streams** — Raw bi-directional audio streaming over WebSockets (best if using native speech-to-speech models like Gemini Live API or OpenAI Realtime API).
4. **Twilio Elastic SIP Trunking** — SIP-level voice integration for custom telephony stacks.

**LLM Choice:** Bring your own LLM (Google Gemini, OpenAI, Anthropic, Groq, etc.).

---

## 5. Submission Requirements

To be eligible for judging on Devpost, a submission must include:
1. **Working Application:** A live, functional voice agent connected to an active phone number or accessible test link so judges can call and test it directly.
2. **Project Description:** Text write-up explaining what the agent does, the problem/experience it addresses, and how it was built.
3. **Public Code Repository:** Public GitHub/GitLab repo containing all source code with a valid **open-source license** (e.g., MIT).
4. **Demonstration Video:** Publicly viewable video (**under 3 minutes**) showing the live voice agent in action.
5. **Optional Architecture Write-up:** Explanation of backend routing, LLM pipeline, and audio/turn-taking design.

---

## 6. Judging Criteria

Judges evaluate submissions across five dimensions:
1. **Technological Implementation:** Effective, robust use of Twilio's voice stack + AI, including real-time latency, audio flow, and interruption/turn-taking handling.
2. **Innovation & Quality of the Idea:** Originality, creativity, and usefulness (utility for Track 1 or immersion/personality for Track 2).
3. **Design & Usability:** Natural, smooth, low-friction conversational experience for callers.
4. **Potential Impact:** Real-world value or compelling caller engagement.
5. **Presentation:** Clarity and quality of the Devpost description and <3-minute demo video.
