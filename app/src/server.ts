import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import twilio from 'twilio';
import { z } from 'zod';
import { LANGUAGE_CATALOG, config, getReadinessStatus } from './config.js';
import { db } from './db.js';
import { eventBus } from './events.js';
import { attachRelaySession } from './relay.js';
import {
  buildPublicWebhookUrl,
  buildWebSocketRelayUrl,
  checkCallerRateLimit,
  getActiveCallCount,
  verifyTwilioSignature,
} from './security.js';
import type { CallSource, IncidentStatus } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');
const twilioVoiceSdkBundle = path.resolve(
  __dirname,
  '../node_modules/@twilio/voice-sdk/dist/twilio.min.js',
);

const app = Fastify({
  logger: { level: config.LOG_LEVEL },
  trustProxy: true,
});

await app.register(formbody);
await app.register(websocket);
await app.register(fastifyStatic, {
  root: publicDir,
  prefix: '/',
});

app.get('/vendor/twilio.min.js', async (_req, reply) => {
  if (!fs.existsSync(twilioVoiceSdkBundle)) {
    return reply.code(404).type('text/plain').send('Twilio Voice SDK bundle not found');
  }
  return reply.type('application/javascript; charset=utf-8').send(fs.createReadStream(twilioVoiceSdkBundle));
});

// ── Health & Diagnostics ──────────────────────────────────────────────────────

app.get('/api/health', async () => {
  return {
    ok: true,
    service: 'LineDispatch',
    version: '1.0.0',
    uptimeSeconds: Math.round(process.uptime()),
    activeCalls: getActiveCallCount(),
    dashboardClients: eventBus.clientCount,
    readiness: getReadinessStatus(),
    metrics: db.getOverviewMetrics(),
    timestamp: new Date().toISOString(),
  };
});

app.get('/api/overview', async () => {
  return {
    readiness: getReadinessStatus(),
    metrics: db.getOverviewMetrics(),
    technicians: db.listTechnicians(),
    incidents: db.listIncidents(50),
    calls: db.listCalls(25),
    languages: Object.values(LANGUAGE_CATALOG),
  };
});

app.get('/api/technicians', async () => ({ technicians: db.listTechnicians() }));
app.get('/api/incidents', async () => ({ incidents: db.listIncidents(100) }));
app.get('/api/calls', async () => ({ calls: db.listCalls(50) }));

app.get<{ Params: { callSid: string } }>('/api/calls/:callSid', async (req, reply) => {
  const call = db.getCall(req.params.callSid);
  if (!call) {
    return reply.code(404).send({ error: 'Call not found' });
  }
  return {
    call,
    events: db.getCallEvents(req.params.callSid),
    callerProfile: db.getCallerProfile(call.fromNumber),
  };
});

const UpdateStatusSchema = z.object({
  status: z.enum(['confirmed', 'en_route', 'updated', 'escalated', 'cancelled', 'resolved']),
});

app.patch<{ Params: { code: string } }>('/api/incidents/:code/status', async (req, reply) => {
  const parsed = UpdateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: 'Invalid status', issues: parsed.error.issues });
  }
  const updated = db.setIncidentStatus(req.params.code, parsed.data.status as IncidentStatus);
  if (!updated) {
    return reply.code(404).send({ error: 'Incident not found' });
  }
  eventBus.emit('incident_updated', { incident: updated });
  eventBus.emit('technicians_updated', { technicians: db.listTechnicians() });
  eventBus.emit('stats_updated', db.getOverviewMetrics());
  return { incident: updated };
});

app.post('/api/demo/reset', async (_req, reply) => {
  if (!config.ENABLE_DEMO_RESET) {
    return reply.code(403).send({ error: 'Demo reset disabled' });
  }
  db.resetDemoFleet();
  const technicians = db.listTechnicians();
  eventBus.emit('technicians_updated', { technicians });
  eventBus.emit('stats_updated', db.getOverviewMetrics());
  return { ok: true, technicians };
});

// ── Twilio Voice JS SDK Token Endpoint (Browser Calling for Judges) ───────────

app.post('/api/voice-token', async (req, reply) => {
  const readiness = getReadinessStatus();
  if (!readiness.browserVoiceSdkConfigured) {
    return reply.code(503).send({
      ok: false,
      error:
        'Browser Voice SDK is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_API_KEY, TWILIO_API_SECRET, and TWILIO_TWIML_APP_SID.',
    });
  }
  const body = (req.body as { identity?: string } | undefined) ?? {};
  const rawIdentity = (body.identity ?? `judge-${Math.random().toString(36).slice(2, 8)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 40);
  const identity = rawIdentity || 'judge-browser';

  const AccessToken = twilio.jwt.AccessToken;
  const VoiceGrant = AccessToken.VoiceGrant;
  const token = new AccessToken(
    config.TWILIO_ACCOUNT_SID,
    config.TWILIO_API_KEY,
    config.TWILIO_API_SECRET,
    { identity, ttl: 3600 },
  );
  token.addGrant(
    new VoiceGrant({
      outgoingApplicationSid: config.TWILIO_TWIML_APP_SID,
      incomingAllow: false,
    }),
  );

  return { ok: true, identity, token: token.toJwt() };
});

// ── Twilio Voice Webhook (Returns ConversationRelay TwiML) ────────────────────

app.all('/twilio/voice', async (req, reply) => {
  const params = ((req.body ?? {}) as Record<string, string>);
  const signature = req.headers['x-twilio-signature'] as string | undefined;
  const webhookUrl = buildPublicWebhookUrl('/twilio/voice', req.headers.host);
  const sigCheck = verifyTwilioSignature(signature, webhookUrl, params);

  if (!sigCheck.valid) {
    req.log.warn({ reason: sigCheck.reason }, 'Rejected Twilio webhook signature');
    return reply.code(403).type('text/plain').send('Forbidden');
  }

  const caller = params.From || 'unknown';
  const rate = checkCallerRateLimit(caller);
  const twiml = new twilio.twiml.VoiceResponse();

  if (!rate.allowed) {
    twiml.say('You have reached the hourly call limit for this demo line. Please try again shortly.');
    twiml.hangup();
    return reply.type('text/xml').send(twiml.toString());
  }

  const wsUrl = buildWebSocketRelayUrl(req.headers.host, 'live_twilio');
  const actionUrl = buildPublicWebhookUrl('/twilio/handoff', req.headers.host);
  const existing = db.getCallerProfile(caller);
  const startLang = existing?.preferredLang ?? 'en-US';
  const langSpec = LANGUAGE_CATALOG[startLang];

  const greeting = existing?.name
    ? `Welcome back to LineDispatch, ${existing.name}. Tell me what happened and if it's at your saved address.`
    : langSpec.greeting;

  const connect = twiml.connect({ action: actionUrl });
  const relay = connect.conversationRelay({
    url: wsUrl,
    welcomeGreeting: greeting,
    welcomeGreetingInterruptible: 'any',
    dtmfDetection: true,
    interruptible: 'any',
    transcriptionProvider: langSpec.transcriptionProvider,
    ttsProvider: langSpec.ttsProvider,
    voice: langSpec.voice,
    language: langSpec.code,
  });

  // Register multi-language Google voices for instant mid-call switching
  for (const spec of Object.values(LANGUAGE_CATALOG)) {
    relay.language({
      code: spec.code,
      ttsProvider: spec.ttsProvider,
      transcriptionProvider: spec.transcriptionProvider,
      voice: spec.voice,
    });
  }

  relay.parameter({ name: 'source', value: 'live_twilio' });

  return reply.type('text/xml').send(twiml.toString());
});

// ── Twilio ConversationRelay Handoff Callback ─────────────────────────────────

app.post('/twilio/handoff', async (req, reply) => {
  const params = (req.body ?? {}) as Record<string, string>;
  const signature = req.headers['x-twilio-signature'] as string | undefined;
  const webhookUrl = buildPublicWebhookUrl('/twilio/handoff', req.headers.host);
  const sigCheck = verifyTwilioSignature(signature, webhookUrl, params);

  if (!sigCheck.valid) {
    return reply.code(403).type('text/plain').send('Forbidden');
  }

  const twiml = new twilio.twiml.VoiceResponse();
  let reason = 'supervisor_handoff';
  try {
    const parsed = JSON.parse(params.HandoffData || '{}') as { reason?: string; reasonCode?: string };
    reason = parsed.reason || parsed.reasonCode || reason;
  } catch {
    // Keep default reason
  }

  req.log.info({ callSid: params.CallSid, reason }, 'ConversationRelay handoff callback');

  if (config.ESCALATION_PHONE_NUMBER) {
    twiml.say('Please hold briefly while we connect you to an on-call dispatch supervisor.');
    twiml.dial(config.ESCALATION_PHONE_NUMBER);
  } else {
    twiml.say(
      'Your emergency ticket and context have been logged for our on-call supervisor. Stay safe, and if this is life-threatening, please dial local emergency services right away. Goodbye.',
    );
    twiml.hangup();
  }

  return reply.type('text/xml').send(twiml.toString());
});

// ── Twilio Status Callback ────────────────────────────────────────────────────

app.post('/twilio/status', async (req, reply) => {
  const params = (req.body ?? {}) as Record<string, string>;
  req.log.info({ callSid: params.CallSid, status: params.CallStatus }, 'Twilio call status update');
  return reply.code(204).send();
});

// ── WebSocket: Twilio ConversationRelay ───────────────────────────────────────

app.get<{ Querystring: { source?: string } }>(
  '/ws/relay',
  { websocket: true },
  (socket, req) => {
    const source: CallSource =
      req.query.source === 'protocol_harness' ? 'protocol_harness' : 'live_twilio';
    if (source === 'live_twilio' && config.TWILIO_VALIDATE_SIGNATURE) {
      const signature = req.headers['x-twilio-signature'] as string | undefined;
      const wsUrl = buildWebSocketRelayUrl(req.headers.host, 'live_twilio');
      const sigCheck = verifyTwilioSignature(signature, wsUrl, {});
      if (!sigCheck.valid) {
        req.log.warn({ reason: sigCheck.reason }, 'Rejected unauthorized /ws/relay upgrade');
        socket.close(1008, 'Invalid Twilio signature');
        return;
      }
    }
    attachRelaySession(socket, source);
  },
);

// ── WebSocket: Live Dispatch Command Console ──────────────────────────────────

app.get('/ws/dashboard', { websocket: true }, (socket) => {
  eventBus.addClient(socket);
  socket.send(
    JSON.stringify({
      type: 'stats_updated',
      timestamp: new Date().toISOString(),
      data: db.getOverviewMetrics(),
    }),
  );
});

// ── Graceful Shutdown ─────────────────────────────────────────────────────────

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info(
  `LineDispatch running at http://${config.HOST}:${config.PORT} (Twilio relay: ${buildWebSocketRelayUrl()})`,
);
