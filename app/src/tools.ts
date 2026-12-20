import twilio from 'twilio';
import { z } from 'zod';
import { config, type SupportedLang } from './config.js';
import { db } from './db.js';
import { eventBus } from './events.js';
import type { CallSource, Severity, Trade } from './types.js';

export interface ToolContext {
  callSid: string;
  callerPhone: string;
  source: CallSource;
  currentLang: SupportedLang;
  onLanguageSwitch: (lang: SupportedLang, reason: string) => void;
  onHandoff: (handoffData: Record<string, unknown>) => void;
  onSeverityUpdate: (severity: Severity) => void;
  onIncidentLinked: (code: string) => void;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const TRADE_ENUM: Trade[] = ['plumbing', 'electrical', 'hvac', 'locksmith', 'roadside', 'gas_safety'];
const SEVERITY_ENUM: Severity[] = ['critical', 'high', 'standard'];

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'lookup_caller_profile',
    description:
      'Look up returning caller profile (saved name, default address, preferred language) and recent past incidents.',
    parameters: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: 'Optional override phone number; defaults to current caller.' },
      },
      required: [],
    },
  },
  {
    name: 'assess_hazard_severity',
    description:
      'Classify urgency of an emergency and retrieve mandatory life-safety instructions (gas leak, live wires, smoke, flooding, extreme heat/cold). Always call this first for safety-sensitive incidents.',
    parameters: {
      type: 'object',
      properties: {
        issue_description: { type: 'string', description: 'Brief description of the caller problem.' },
        trade: { type: 'string', enum: TRADE_ENUM },
      },
      required: ['issue_description', 'trade'],
    },
  },
  {
    name: 'find_nearest_technicians',
    description:
      'Rank available technicians closest to the caller address using Haversine geospatial distance and ETA.',
    parameters: {
      type: 'object',
      properties: {
        trade: { type: 'string', enum: TRADE_ENUM },
        address: { type: 'string', description: 'Street address, neighborhood, or landmark.' },
      },
      required: ['trade', 'address'],
    },
  },
  {
    name: 'reserve_dispatch',
    description:
      'Atomically reserve the closest available technician and create a confirmed dispatch ticket with a unique LD-XXXX confirmation code.',
    parameters: {
      type: 'object',
      properties: {
        trade: { type: 'string', enum: TRADE_ENUM },
        severity: { type: 'string', enum: SEVERITY_ENUM },
        summary: { type: 'string', description: 'Concise 1-sentence issue description.' },
        address: { type: 'string', description: 'Confirmed caller address or landmark.' },
        caller_name: { type: 'string', description: 'Caller name if provided.' },
        preferred_tech_id: { type: 'string', description: 'Optional technician ID from find_nearest_technicians.' },
      },
      required: ['trade', 'severity', 'summary', 'address'],
    },
  },
  {
    name: 'update_or_cancel_dispatch',
    description:
      'Modify an existing dispatch ticket when the caller changes their mind (e.g., different room/address/trade) or cancel it and release the assigned technician immediately.',
    parameters: {
      type: 'object',
      properties: {
        confirmation_code: { type: 'string', description: 'Ticket code like LD-AB12.' },
        action: { type: 'string', enum: ['update', 'cancel'] },
        new_trade: { type: 'string', enum: TRADE_ENUM },
        new_severity: { type: 'string', enum: SEVERITY_ENUM },
        new_summary: { type: 'string' },
        new_address: { type: 'string' },
      },
      required: ['confirmation_code', 'action'],
    },
  },
  {
    name: 'switch_call_language',
    description:
      'Dynamically switch Twilio ConversationRelay STT and TTS voice language mid-call when the caller speaks or requests another language.',
    parameters: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['en-US', 'es-US', 'fr-FR', 'hi-IN'] },
        reason: { type: 'string', description: 'Why the switch happened.' },
      },
      required: ['language'],
    },
  },
  {
    name: 'send_sms_confirmation',
    description:
      'Send an SMS confirmation with ticket code, technician name, ETA, and safety guidance if Twilio SMS is configured.',
    parameters: {
      type: 'object',
      properties: {
        confirmation_code: { type: 'string' },
        to_phone: { type: 'string', description: 'Optional recipient phone; defaults to caller phone.' },
      },
      required: ['confirmation_code'],
    },
  },
  {
    name: 'escalate_to_human',
    description:
      'End the AI voice relay and hand the call to a human dispatch supervisor with structured non-PCI handoff context.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why human escalation is required.' },
        confirmation_code: { type: 'string', description: 'Active ticket code if created.' },
        urgency: { type: 'string', enum: SEVERITY_ENUM },
      },
      required: ['reason'],
    },
  },
];

export interface HazardAssessment {
  severity: Severity;
  lifeSafetyAlert: boolean;
  adviseEmergencyServices: boolean;
  instructions: string;
  matchedSignals: string[];
}

export function evaluateHazardDeterministic(issue: string, trade?: Trade): HazardAssessment {
  const text = issue.toLowerCase();
  const criticalRules: Array<{ keywords: string[]; signal: string; instruction: string; emergency: boolean }> = [
    {
      keywords: ['gas smell', 'smell gas', 'gas leak', 'rotten egg', 'propane', 'natural gas', 'fuga de gas', 'fuite de gaz', 'गैस'],
      signal: 'gas_leak',
      instruction:
        'Evacuate everyone immediately, do not flip light switches or ignite anything, leave the door open, and call local emergency services (911/112) from outside.',
      emergency: true,
    },
    {
      keywords: ['smoke', 'fire', 'burning', 'sparks', 'sparking', 'arcing', 'live wire', 'electrocut', 'humo', 'fuego', 'chispas', 'fumée', 'आग', 'धुआं'],
      signal: 'electrical_fire_or_shock',
      instruction:
        'Move everyone clear of the area immediately, do not touch wet or exposed wires, and call local emergency services (911/112) right away if you see active smoke or flames.',
      emergency: true,
    },
    {
      keywords: ['carbon monoxide', 'co alarm', 'dizzy', 'unconscious', 'chest pain', 'headache from heater', 'monóxido'],
      signal: 'carbon_monoxide',
      instruction:
        'Get everyone into fresh air immediately and call emergency services (911/112) from outside. Do not re-enter the building until cleared.',
      emergency: true,
    },
  ];

  for (const rule of criticalRules) {
    if (rule.keywords.some((kw) => text.includes(kw))) {
      return {
        severity: 'critical',
        lifeSafetyAlert: true,
        adviseEmergencyServices: rule.emergency,
        instructions: rule.instruction,
        matchedSignals: [rule.signal],
      };
    }
  }

  const highSignals: Array<{ keywords: string[]; signal: string; instruction: string }> = [
    {
      keywords: ['burst pipe', 'flood', 'flooding', 'water everywhere', 'ceiling leaking', 'main leak', 'tubería rota', 'inund', 'पानी भर'],
      signal: 'active_flooding',
      instruction: 'Turn off your main water shutoff valve clockwise if safely accessible and avoid standing water near electrical outlets.',
    },
    {
      keywords: ['no heat', 'freezing', 'no ac', 'heatwave', 'elderly', 'infant', 'power out', 'outage', 'breaker won'],
      signal: 'essential_utility_loss',
      instruction: 'Keep doors closed to preserve indoor temperature and unplug sensitive appliances while we dispatch priority service.',
    },
    {
      keywords: ['highway', 'stranded', 'freeway', 'locked out with child', 'child locked', 'dog locked', 'car dead in traffic'],
      signal: 'stranded_high_risk',
      instruction: 'Turn on hazard lights, stay inside with your seatbelt fastened if on a highway shoulder, or move safely behind the guardrail.',
    },
  ];

  for (const rule of highSignals) {
    if (rule.keywords.some((kw) => text.includes(kw))) {
      return {
        severity: 'high',
        lifeSafetyAlert: false,
        adviseEmergencyServices: text.includes('child locked') || text.includes('highway'),
        instructions: rule.instruction,
        matchedSignals: [rule.signal],
      };
    }
  }

  if (trade === 'gas_safety') {
    return {
      severity: 'critical',
      lifeSafetyAlert: true,
      adviseEmergencyServices: true,
      instructions:
        'Please step outside away from the building immediately, avoid switches or flames, and call emergency services (911/112) while we dispatch a gas safety specialist.',
      matchedSignals: ['trade_gas_safety'],
    };
  }

  return {
    severity: 'standard',
    lifeSafetyAlert: false,
    adviseEmergencyServices: false,
    instructions: 'Ensure the immediate area is clear so our technician can inspect safely upon arrival.',
    matchedSignals: [],
  };
}

const ReserveSchema = z.object({
  trade: z.enum(['plumbing', 'electrical', 'hvac', 'locksmith', 'roadside', 'gas_safety']),
  severity: z.enum(['critical', 'high', 'standard']),
  summary: z.string().min(3).max(280),
  address: z.string().min(2).max(240),
  caller_name: z.string().max(100).optional(),
  preferred_tech_id: z.string().max(40).optional(),
});

const UpdateCancelSchema = z.object({
  confirmation_code: z.string().min(4).max(16),
  action: z.enum(['update', 'cancel']),
  new_trade: z.enum(['plumbing', 'electrical', 'hvac', 'locksmith', 'roadside', 'gas_safety']).optional(),
  new_severity: z.enum(['critical', 'high', 'standard']).optional(),
  new_summary: z.string().max(280).optional(),
  new_address: z.string().max(240).optional(),
});

export async function executeTool(
  name: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'lookup_caller_profile': {
      const phone = typeof rawArgs.phone === 'string' && rawArgs.phone.trim() ? rawArgs.phone.trim() : ctx.callerPhone;
      const profile = db.getCallerProfile(phone);
      const pastIncidents = db.getIncidentsByCaller(phone, 3).map((inc) => ({
        code: inc.code,
        trade: inc.trade,
        status: inc.status,
        address: inc.address,
        summary: inc.summary,
        updatedAt: inc.updatedAt,
      }));
      return {
        found: Boolean(profile),
        profile,
        recentIncidents: pastIncidents,
      };
    }

    case 'assess_hazard_severity': {
      const issue = String(rawArgs.issue_description ?? '');
      const trade = TRADE_ENUM.includes(rawArgs.trade as Trade) ? (rawArgs.trade as Trade) : undefined;
      const assessment = evaluateHazardDeterministic(issue, trade);
      ctx.onSeverityUpdate(assessment.severity);
      if (assessment.lifeSafetyAlert) {
        const evt = {
          callSid: ctx.callSid,
          kind: 'hazard_alert' as const,
          payload: { ...assessment, issue },
          createdAt: new Date().toISOString(),
        };
        db.appendCallEvent(evt);
        eventBus.emit('call_event', evt);
      }
      return { ...assessment };
    }

    case 'find_nearest_technicians': {
      const trade = TRADE_ENUM.includes(rawArgs.trade as Trade) ? (rawArgs.trade as Trade) : 'plumbing';
      const address = String(rawArgs.address ?? 'Downtown');
      const ranked = db.findNearestTechnicians(trade, address, false).slice(0, 3);
      return {
        trade,
        address,
        availableCount: ranked.length,
        technicians: ranked.map((t) => ({
          id: t.id,
          name: t.name,
          zone: t.zone,
          primaryTrade: t.trade,
          distanceKm: t.distanceKm,
          etaMinutes: t.etaMinutes,
          rating: t.rating,
          certifications: t.certifications,
        })),
      };
    }

    case 'reserve_dispatch': {
      const parsed = ReserveSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return { ok: false, error: 'Invalid reservation arguments', issues: parsed.error.issues };
      }
      const hazard = evaluateHazardDeterministic(parsed.data.summary, parsed.data.trade);
      const effectiveSeverity: Severity =
        hazard.severity === 'critical' ? 'critical' : parsed.data.severity;
      ctx.onSeverityUpdate(effectiveSeverity);

      const { incident, technician } = db.reserveDispatchAtomic({
        callSid: ctx.callSid,
        callerPhone: ctx.callerPhone,
        callerName: parsed.data.caller_name,
        trade: parsed.data.trade,
        severity: effectiveSeverity,
        summary: parsed.data.summary,
        address: parsed.data.address,
        preferredTechId: parsed.data.preferred_tech_id,
        safetyInstructions: hazard.instructions,
        source: ctx.source,
      });

      ctx.onIncidentLinked(incident.code);
      eventBus.emit('incident_updated', { incident });
      eventBus.emit('technicians_updated', { technicians: db.listTechnicians() });
      eventBus.emit('stats_updated', db.getOverviewMetrics());

      return {
        ok: true,
        confirmationCode: incident.code,
        status: incident.status,
        severity: incident.severity,
        assignedTechnician: technician
          ? {
              id: technician.id,
              name: technician.name,
              zone: technician.zone,
              distanceKm: technician.distanceKm,
              etaMinutes: technician.etaMinutes,
            }
          : null,
        safetyInstructions: hazard.instructions,
        note: technician
          ? `Confirmed ${incident.code}. ${technician.name} is dispatched, ETA ${technician.etaMinutes} minutes.`
          : `No ${parsed.data.trade} tech currently free. Ticket ${incident.code} flagged for supervisor escalation.`,
      };
    }

    case 'update_or_cancel_dispatch': {
      const parsed = UpdateCancelSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return { ok: false, error: 'Invalid update arguments', issues: parsed.error.issues };
      }
      const result = db.updateOrCancelIncidentAtomic({
        code: parsed.data.confirmation_code,
        action: parsed.data.action,
        newTrade: parsed.data.new_trade,
        newSeverity: parsed.data.new_severity,
        newSummary: parsed.data.new_summary,
        newAddress: parsed.data.new_address,
      });
      if (!result) {
        return { ok: false, error: `Ticket ${parsed.data.confirmation_code} not found.` };
      }
      eventBus.emit('incident_updated', { incident: result.incident });
      eventBus.emit('technicians_updated', { technicians: db.listTechnicians() });
      eventBus.emit('stats_updated', db.getOverviewMetrics());
      return {
        ok: true,
        action: parsed.data.action,
        incident: {
          code: result.incident.code,
          status: result.incident.status,
          trade: result.incident.trade,
          address: result.incident.address,
          technicianName: result.incident.technicianName,
          etaMinutes: result.incident.etaMinutes,
        },
        reassignedTechnician: result.reassignedTech?.name ?? null,
      };
    }

    case 'switch_call_language': {
      const lang = rawArgs.language as SupportedLang;
      if (!['en-US', 'es-US', 'fr-FR', 'hi-IN'].includes(lang)) {
        return { ok: false, error: `Unsupported language: ${String(lang)}` };
      }
      ctx.onLanguageSwitch(lang, String(rawArgs.reason ?? 'caller_request'));
      return { ok: true, switchedTo: lang };
    }

    case 'send_sms_confirmation': {
      const code = String(rawArgs.confirmation_code ?? '').toUpperCase();
      const incident = db.getIncident(code);
      if (!incident) {
        return { ok: false, sent: false, reason: `Ticket ${code} not found.` };
      }
      if (!config.TWILIO_SMS_ENABLED) {
        return { ok: true, sent: false, reason: 'SMS disabled by configuration (TWILIO_SMS_ENABLED=false).' };
      }
      if (!config.TWILIO_ACCOUNT_SID || !config.TWILIO_AUTH_TOKEN || !config.TWILIO_PHONE_NUMBER) {
        return { ok: true, sent: false, reason: 'Twilio SMS credentials not configured in .env.' };
      }
      const toPhone =
        typeof rawArgs.to_phone === 'string' && rawArgs.to_phone.startsWith('+')
          ? rawArgs.to_phone
          : ctx.callerPhone;
      if (!toPhone.startsWith('+') || toPhone.length < 8) {
        return { ok: true, sent: false, reason: 'Caller does not have an E.164 PSTN phone number (browser/harness call).' };
      }
      try {
        const client = twilio(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN);
        const body = [
          `LineDispatch Confirmed: ${incident.code}`,
          `Trade: ${incident.trade.replace('_', ' ')} (${incident.severity.toUpperCase()})`,
          incident.technicianName
            ? `Tech: ${incident.technicianName} · ETA ${incident.etaMinutes ?? 'TBD'} min`
            : 'Status: Escalated to Supervisor',
          `Address: ${incident.address}`,
          incident.safetyInstructions ? `Safety: ${incident.safetyInstructions}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        const msg = await client.messages.create({
          from: config.TWILIO_PHONE_NUMBER,
          to: toPhone,
          body,
        });
        db.markIncidentSmsSent(incident.code);
        const updated = db.getIncident(incident.code);
        if (updated) eventBus.emit('incident_updated', { incident: updated });
        return { ok: true, sent: true, messageSid: msg.sid, to: toPhone };
      } catch (err) {
        return {
          ok: false,
          sent: false,
          reason: err instanceof Error ? err.message : 'SMS send failed',
        };
      }
    }

    case 'escalate_to_human': {
      const reason = String(rawArgs.reason ?? 'caller_requested_human');
      const code = typeof rawArgs.confirmation_code === 'string' ? rawArgs.confirmation_code : undefined;
      const urgency = SEVERITY_ENUM.includes(rawArgs.urgency as Severity)
        ? (rawArgs.urgency as Severity)
        : 'high';
      if (code) {
        db.setIncidentStatus(code, 'escalated');
        const updated = db.getIncident(code);
        if (updated) eventBus.emit('incident_updated', { incident: updated });
      }
      const handoffData = {
        reasonCode: 'human_supervisor_handoff',
        reason,
        urgency,
        ticketCode: code ?? null,
        callSid: ctx.callSid,
        language: ctx.currentLang,
      };
      ctx.onHandoff(handoffData);
      return { ok: true, escalating: true, handoffData };
    }

    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
