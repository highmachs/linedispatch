import type { SupportedLang } from './config.js';

export type Trade = 'plumbing' | 'electrical' | 'hvac' | 'locksmith' | 'roadside' | 'gas_safety';
export type Severity = 'critical' | 'high' | 'standard';
export type CallSource = 'live_twilio' | 'protocol_harness';
export type CallStatus = 'active' | 'completed' | 'escalated' | 'rejected' | 'error';
export type IncidentStatus = 'confirmed' | 'en_route' | 'updated' | 'escalated' | 'cancelled' | 'resolved';
export type TechStatus = 'available' | 'dispatched';

export interface Technician {
  id: string;
  name: string;
  trade: Trade;
  secondaryTrades: Trade[];
  certifications: string[];
  zone: string;
  lat: number;
  lng: number;
  status: TechStatus;
  phoneExt: string;
  rating: number;
  activeIncidentCode: string | null;
}

export interface RankedTechnician extends Technician {
  distanceKm: number;
  etaMinutes: number;
}

export interface CallerProfile {
  phone: string;
  name: string | null;
  defaultAddress: string | null;
  defaultLat: number | null;
  defaultLng: number | null;
  preferredLang: SupportedLang;
  totalCalls: number;
  lastCallAt: string | null;
}

export interface Incident {
  code: string;
  callSid: string;
  callerPhone: string;
  callerName: string | null;
  trade: Trade;
  severity: Severity;
  summary: string;
  address: string;
  lat: number;
  lng: number;
  technicianId: string | null;
  technicianName: string | null;
  etaMinutes: number | null;
  status: IncidentStatus;
  safetyInstructions: string | null;
  smsSent: boolean;
  source: CallSource;
  createdAt: string;
  updatedAt: string;
}

export interface CallRecord {
  callSid: string;
  sessionId: string | null;
  fromNumber: string;
  toNumber: string;
  direction: string;
  source: CallSource;
  status: CallStatus;
  language: SupportedLang;
  severity: Severity | null;
  turns: number;
  interrupts: number;
  languageSwitches: number;
  avgTtftMs: number | null;
  avgTtfaMs: number | null;
  handoffReason: string | null;
  incidentCode: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface CallEventRecord {
  id?: number;
  callSid: string;
  kind:
    | 'setup'
    | 'caller'
    | 'agent'
    | 'interrupt'
    | 'dtmf'
    | 'tool_call'
    | 'tool_result'
    | 'language_switch'
    | 'hazard_alert'
    | 'handoff'
    | 'error'
    | 'end';
  payload: Record<string, unknown>;
  createdAt: string;
}

// ── Twilio ConversationRelay Wire Protocol ────────────────────────────────────

export interface RelaySetupMessage {
  type: 'setup';
  sessionId?: string;
  accountSid?: string;
  callSid: string;
  from?: string;
  to?: string;
  direction?: string;
  callerName?: string;
  customParameters?: Record<string, string>;
}

export interface RelayPromptMessage {
  type: 'prompt';
  voicePrompt: string;
  lang?: string;
  last?: boolean;
}

export interface RelayInterruptMessage {
  type: 'interrupt';
  utteranceUntilInterrupt?: string;
  durationMs?: number;
}

export interface RelayDtmfMessage {
  type: 'dtmf';
  digit: string;
}

export interface RelayErrorMessage {
  type: 'error';
  description?: string;
}

export type RelayInboundMessage =
  | RelaySetupMessage
  | RelayPromptMessage
  | RelayInterruptMessage
  | RelayDtmfMessage
  | RelayErrorMessage;

export interface RelayOutboundText {
  type: 'text';
  token: string;
  last: boolean;
}

export interface RelayOutboundLanguage {
  type: 'language';
  transcriptionLanguage: SupportedLang;
  ttsLanguage: SupportedLang;
  ttsProvider: string;
  voice: string;
}

export interface RelayOutboundEnd {
  type: 'end';
  handoffData: string;
}

export interface RelayOutboundSendDigits {
  type: 'sendDigits';
  digits: string;
}

export type RelayOutboundMessage =
  | RelayOutboundText
  | RelayOutboundLanguage
  | RelayOutboundEnd
  | RelayOutboundSendDigits;

// ── Dashboard Event Bus ───────────────────────────────────────────────────────

export interface DashboardEvent {
  type:
    | 'call_updated'
    | 'call_event'
    | 'incident_updated'
    | 'technicians_updated'
    | 'stats_updated';
  timestamp: string;
  data: Record<string, unknown>;
}
