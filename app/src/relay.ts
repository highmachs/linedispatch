import type { WebSocket } from 'ws';
import { LANGUAGE_CATALOG, config, resolveLlmProvider, type SupportedLang } from './config.js';
import { db } from './db.js';
import { eventBus } from './events.js';
import { buildSystemPrompt, streamLlmTurn, type ChatMessage } from './llm.js';
import { acquireCallSlot, releaseCallSlot } from './security.js';
import { executeTool, type ToolContext } from './tools.js';
import type {
  CallEventRecord,
  CallRecord,
  CallSource,
  RelayInboundMessage,
  RelayOutboundMessage,
  Severity,
} from './types.js';

const DTMF_LANG_MAP: Record<string, SupportedLang> = {
  '1': 'en-US',
  '2': 'es-US',
  '3': 'fr-FR',
  '4': 'hi-IN',
};

const TOOL_FILLERS: Partial<Record<string, Record<SupportedLang, string>>> = {
  find_nearest_technicians: {
    'en-US': 'Checking the closest available technician now. ',
    'es-US': 'Buscando al técnico disponible más cercano. ',
    'fr-FR': 'Je cherche le technicien disponible le plus proche. ',
    'hi-IN': 'मैं सबसे नज़दीकी उपलब्ध तकनीशियन देख रहा हूँ। ',
  },
  reserve_dispatch: {
    'en-US': 'Locking in that dispatch for you. ',
    'es-US': 'Confirmando ese envío ahora mismo. ',
    'fr-FR': 'Je confirme cette intervention tout de suite. ',
    'hi-IN': 'मैं अभी यह डिस्पैच पक्का कर रहा हूँ। ',
  },
  update_or_cancel_dispatch: {
    'en-US': 'Updating your dispatch ticket now. ',
    'es-US': 'Actualizando su orden ahora mismo. ',
    'fr-FR': 'Je mets à jour votre demande maintenant. ',
    'hi-IN': 'मैं आपकी टिकट अभी अपडेट कर रहा हूँ। ',
  },
};

export function attachRelaySession(socket: WebSocket, defaultSource: CallSource = 'live_twilio'): void {
  let callRecord: CallRecord | null = null;
  let activeAbort: AbortController | null = null;
  let durationTimer: NodeJS.Timeout | null = null;
  const history: ChatMessage[] = [];
  const ttftSamples: number[] = [];
  const ttfaSamples: number[] = [];
  let closed = false;
  let currentLang: SupportedLang = 'en-US';
  let pendingHandoff = false;

  const sendFrame = (frame: RelayOutboundMessage) => {
    if (socket.readyState === 1 /* OPEN */) {
      socket.send(JSON.stringify(frame));
    }
  };

  const emitEvent = (kind: CallEventRecord['kind'], payload: Record<string, unknown>) => {
    if (!callRecord) return;
    const saved = db.appendCallEvent({
      callSid: callRecord.callSid,
      kind,
      payload,
      createdAt: new Date().toISOString(),
    });
    eventBus.emit('call_event', { ...saved });
  };

  const saveAndBroadcastCall = () => {
    if (!callRecord) return;
    callRecord.avgTtftMs = ttftSamples.length
      ? Math.round(ttftSamples.reduce((a, b) => a + b, 0) / ttftSamples.length)
      : null;
    callRecord.avgTtfaMs = ttfaSamples.length
      ? Math.round(ttfaSamples.reduce((a, b) => a + b, 0) / ttfaSamples.length)
      : null;
    db.createOrUpdateCall(callRecord);
    eventBus.emit('call_updated', { call: callRecord });
    eventBus.emit('stats_updated', db.getOverviewMetrics());
  };

  const switchLanguage = (lang: SupportedLang, reason: string, speakAck = false) => {
    if (!callRecord) return;
    const spec = LANGUAGE_CATALOG[lang];
    currentLang = lang;
    callRecord.language = lang;
    callRecord.languageSwitches += 1;
    sendFrame({
      type: 'language',
      transcriptionLanguage: spec.code,
      ttsLanguage: spec.code,
      ttsProvider: spec.ttsProvider,
      voice: spec.voice,
    });
    db.upsertCallerProfile({ phone: callRecord.fromNumber, preferredLang: lang });
    emitEvent('language_switch', { language: lang, voice: spec.voice, reason });
    saveAndBroadcastCall();
    if (speakAck) {
      sendFrame({ type: 'text', token: spec.switchAck, last: true });
      emitEvent('agent', { text: spec.switchAck, reason: 'language_switch_ack' });
    }
  };

  const triggerHandoff = (handoffData: Record<string, unknown>) => {
    if (!callRecord || pendingHandoff) return;
    pendingHandoff = true;
    callRecord.status = 'escalated';
    callRecord.handoffReason = String(handoffData.reason ?? 'supervisor_handoff');
    callRecord.endedAt = new Date().toISOString();
    emitEvent('handoff', handoffData);
    saveAndBroadcastCall();
    // Flush brief message before ending session if called directly from DTMF
    sendFrame({
      type: 'end',
      handoffData: JSON.stringify(handoffData),
    });
  };

  const handleCleanup = () => {
    if (closed) return;
    closed = true;
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    if (durationTimer) {
      clearTimeout(durationTimer);
      durationTimer = null;
    }
    if (callRecord) {
      releaseCallSlot(callRecord.callSid);
      if (callRecord.status === 'active') {
        callRecord.status = 'completed';
        callRecord.endedAt = new Date().toISOString();
        emitEvent('end', { reason: 'socket_closed' });
        saveAndBroadcastCall();
      }
    }
  };

  const runPromptTurn = async (promptText: string, detectedLang?: string) => {
    if (!callRecord) return;

    // Cancel any previous in-flight turn immediately so barge-in never overlaps
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }

    const cleanPrompt = promptText.trim();
    if (!cleanPrompt) return;

    if (detectedLang && ['en-US', 'es-US', 'fr-FR', 'hi-IN'].includes(detectedLang)) {
      const next = detectedLang as SupportedLang;
      if (next !== currentLang) {
        switchLanguage(next, 'stt_auto_detect', false);
      }
    }

    callRecord.turns += 1;
    emitEvent('caller', { text: cleanPrompt, lang: currentLang });
    saveAndBroadcastCall();

    history.push({ role: 'user', content: cleanPrompt });

    if (!resolveLlmProvider()) {
      const msg =
        'LineDispatch server is online, but no LLM API key is configured yet. Set GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in the server environment to enable live AI dispatch.';
      emitEvent('error', { code: 'LLM_NOT_CONFIGURED', message: msg });
      sendFrame({ type: 'text', token: msg, last: true });
      emitEvent('agent', { text: msg, unconfigured: true });
      return;
    }

    const abortController = new AbortController();
    activeAbort = abortController;
    const turnStartMs = Date.now();
    let firstTokenSent = false;
    let deferredHandoffData: Record<string, unknown> | null = null;
    const spokenFillers = new Set<string>();

    const profile = db.getCallerProfile(callRecord.fromNumber);
    const pastIncidents = db.getIncidentsByCaller(callRecord.fromNumber, 2);
    const activeTicketNote = callRecord.incidentCode
      ? `ACTIVE TICKET THIS CALL: ${callRecord.incidentCode} (use update_or_cancel_dispatch if caller changes trade/address or cancels).`
      : '';
    const callerContextNote = [
      activeTicketNote,
      profile && profile.totalCalls > 1
        ? `RETURNING CALLER: ${profile.name ?? 'Name unknown'}, saved address: ${
            profile.defaultAddress ?? 'none'
          }, past incidents: ${JSON.stringify(
            pastIncidents.map((i) => ({ code: i.code, trade: i.trade, status: i.status, address: i.address })),
          )}.`
        : 'FIRST-TIME CALLER.',
    ]
      .filter(Boolean)
      .join(' ');

    const systemPrompt = buildSystemPrompt({
      language: currentLang,
      callerPhone: callRecord.fromNumber,
      callerContextNote,
    });

    const toolCtx: ToolContext = {
      callSid: callRecord.callSid,
      callerPhone: callRecord.fromNumber,
      source: callRecord.source,
      currentLang,
      onLanguageSwitch: (lang, reason) => switchLanguage(lang, reason, false),
      onHandoff: (handoffData) => {
        // Defer emitting `type: "end"` until the assistant finishes streaming its final spoken turn
        deferredHandoffData = handoffData;
      },
      onSeverityUpdate: (severity: Severity) => {
        if (!callRecord) return;
        const rank: Record<Severity, number> = { standard: 1, high: 2, critical: 3 };
        if (!callRecord.severity || rank[severity] > rank[callRecord.severity]) {
          callRecord.severity = severity;
          saveAndBroadcastCall();
        }
      },
      onIncidentLinked: (code: string) => {
        if (!callRecord) return;
        callRecord.incidentCode = code;
        saveAndBroadcastCall();
      },
    };

    try {
      const result = await streamLlmTurn(systemPrompt, history, {
        signal: abortController.signal,
        onToken: (token) => {
          if (abortController.signal.aborted) return;
          if (!firstTokenSent) {
            firstTokenSent = true;
            ttfaSamples.push(Date.now() - turnStartMs);
          }
          sendFrame({ type: 'text', token, last: false });
        },
        onToolCall: async (name, args) => {
          emitEvent('tool_call', { name, args });
          // Speak a concise filler on slower booking/routing tools so the caller never hears dead air
          const filler = !firstTokenSent && !spokenFillers.has(name) ? TOOL_FILLERS[name]?.[currentLang] : undefined;
          if (filler && !abortController.signal.aborted) {
            spokenFillers.add(name);
            firstTokenSent = true;
            ttfaSamples.push(Date.now() - turnStartMs);
            sendFrame({ type: 'text', token: filler, last: false });
          }
          const started = Date.now();
          const output = await executeTool(name, args, toolCtx);
          emitEvent('tool_result', { name, durationMs: Date.now() - started, output });
          return output;
        },
      });

      if (result.ttftMs !== null) {
        ttftSamples.push(result.ttftMs);
      }

      if (result.aborted) {
        emitEvent('agent', { text: result.text, aborted: true, ttftMs: result.ttftMs });
        if (result.text) {
          history.push({ role: 'assistant', content: `${result.text} [interrupted]` });
        }
      } else {
        sendFrame({ type: 'text', token: '', last: true });
        history.push({ role: 'assistant', content: result.text });
        emitEvent('agent', {
          text: result.text,
          ttftMs: result.ttftMs,
          provider: result.provider,
          model: result.model,
        });
      }
      saveAndBroadcastCall();
      if (deferredHandoffData && !result.aborted) {
        triggerHandoff(deferredHandoffData);
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Unknown LLM error';
      emitEvent('error', { code: 'LLM_TURN_FAILED', message });
      const apology =
        "I hit a temporary dispatch error. Press 0 right now to reach a human supervisor, or tell me again and I'll retry.";
      sendFrame({ type: 'text', token: apology, last: true });
      emitEvent('agent', { text: apology, errorRecovered: true });
    } finally {
      if (activeAbort === abortController) {
        activeAbort = null;
      }
    }
  };

  socket.on('message', async (raw) => {
    let msg: RelayInboundMessage;
    try {
      msg = JSON.parse(String(raw)) as RelayInboundMessage;
    } catch {
      return;
    }

    if (msg.type === 'setup') {
      const source: CallSource =
        msg.customParameters?.source === 'protocol_harness' ? 'protocol_harness' : defaultSource;
      const callSid = msg.callSid || `SIM-${Date.now()}`;
      const fromNumber = msg.from || 'web-caller';
      const toNumber = msg.to || config.TWILIO_PHONE_NUMBER || 'LineDispatch';

      if (!acquireCallSlot(callSid)) {
        sendFrame({
          type: 'text',
          token: 'All dispatch lines are busy right now. Please call back in a moment.',
          last: true,
        });
        sendFrame({
          type: 'end',
          handoffData: JSON.stringify({ reasonCode: 'max_concurrent_calls' }),
        });
        return;
      }

      const existingProfile = db.getCallerProfile(fromNumber);
      currentLang = existingProfile?.preferredLang ?? 'en-US';
      db.upsertCallerProfile({
        phone: fromNumber,
        name: msg.callerName || undefined,
        preferredLang: currentLang,
        incrementCalls: true,
      });

      callRecord = {
        callSid,
        sessionId: msg.sessionId ?? null,
        fromNumber,
        toNumber,
        direction: msg.direction ?? 'inbound',
        source,
        status: 'active',
        language: currentLang,
        severity: null,
        turns: 0,
        interrupts: 0,
        languageSwitches: 0,
        avgTtftMs: null,
        avgTtfaMs: null,
        handoffReason: null,
        incidentCode: null,
        startedAt: new Date().toISOString(),
        endedAt: null,
      };
      db.createOrUpdateCall(callRecord);
      emitEvent('setup', {
        from: fromNumber,
        to: toNumber,
        source,
        returningCaller: Boolean(existingProfile && existingProfile.totalCalls > 0),
        savedName: existingProfile?.name ?? null,
        savedAddress: existingProfile?.defaultAddress ?? null,
        preferredLang: currentLang,
      });
      saveAndBroadcastCall();

      durationTimer = setTimeout(() => {
        if (!callRecord || pendingHandoff) return;
        sendFrame({
          type: 'text',
          token: 'For your safety and credit protection, this line is transferring you to a supervisor now.',
          last: true,
        });
        triggerHandoff({ reasonCode: 'max_duration_reached', callSid: callRecord.callSid });
      }, config.MAX_CALL_DURATION_SECONDS * 1000);
      return;
    }

    if (!callRecord) return;

    if (msg.type === 'prompt') {
      await runPromptTurn(msg.voicePrompt, msg.lang);
      return;
    }

    if (msg.type === 'interrupt') {
      callRecord.interrupts += 1;
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
      emitEvent('interrupt', {
        utteranceUntilInterrupt: msg.utteranceUntilInterrupt ?? '',
        durationMs: msg.durationMs ?? 0,
      });
      saveAndBroadcastCall();
      return;
    }

    if (msg.type === 'dtmf') {
      emitEvent('dtmf', { digit: msg.digit });
      if (msg.digit === '0') {
        sendFrame({
          type: 'text',
          token: 'Connecting you to a human dispatch supervisor right now.',
          last: true,
        });
        triggerHandoff({
          reasonCode: 'dtmf_zero_escalation',
          ticketCode: callRecord.incidentCode,
          callSid: callRecord.callSid,
        });
        return;
      }
      const mappedLang = DTMF_LANG_MAP[msg.digit];
      if (mappedLang) {
        switchLanguage(mappedLang, `dtmf_${msg.digit}`, true);
        return;
      }
      if (msg.digit === '9' && callRecord.incidentCode) {
        const inc = db.getIncident(callRecord.incidentCode);
        const spelled = callRecord.incidentCode.split('').join(' ');
        const msgText = inc
          ? `Your confirmation code is ${spelled}. ${inc.technicianName ?? 'A supervisor'} is assigned.`
          : `Your confirmation code is ${spelled}.`;
        sendFrame({ type: 'text', token: msgText, last: true });
        emitEvent('agent', { text: msgText, reason: 'dtmf_repeat_code' });
      }
      return;
    }

    if (msg.type === 'error') {
      emitEvent('error', { code: 'RELAY_ERROR', description: msg.description ?? 'Unknown Twilio error' });
    }
  });

  socket.on('close', handleCleanup);
  socket.on('error', handleCleanup);
}
