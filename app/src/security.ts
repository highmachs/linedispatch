import twilio from 'twilio';
import { config } from './config.js';

const callerTimestamps = new Map<string, number[]>();
const activeCallSids = new Set<string>();

export function buildPublicWebhookUrl(pathWithQuery: string, fallbackHost?: string): string {
  if (config.PUBLIC_BASE_URL) {
    const base = config.PUBLIC_BASE_URL.replace(/\/+$/, '');
    return `${base}${pathWithQuery}`;
  }
  const host = fallbackHost || `localhost:${config.PORT}`;
  const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
  return `${isLocal ? 'http' : 'https'}://${host}${pathWithQuery}`;
}

export function buildWebSocketRelayUrl(fallbackHost?: string, source?: string): string {
  const qs = source ? `?source=${encodeURIComponent(source)}` : '';
  if (config.PUBLIC_BASE_URL) {
    const wsBase = config.PUBLIC_BASE_URL.replace(/\/+$/, '').replace(/^http/i, 'ws');
    return `${wsBase}/ws/relay${qs}`;
  }
  const host = fallbackHost || `localhost:${config.PORT}`;
  const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
  return `${isLocal ? 'ws' : 'wss'}://${host}/ws/relay${qs}`;
}

export function verifyTwilioSignature(
  signature: string | undefined,
  url: string,
  params: Record<string, string>,
): { valid: boolean; reason?: string } {
  if (!config.TWILIO_VALIDATE_SIGNATURE) {
    return { valid: true };
  }
  if (!config.TWILIO_AUTH_TOKEN) {
    return { valid: false, reason: 'TWILIO_AUTH_TOKEN missing while signature validation enabled' };
  }
  if (!signature) {
    return { valid: false, reason: 'Missing X-Twilio-Signature header' };
  }
  const ok = twilio.validateRequest(config.TWILIO_AUTH_TOKEN, signature, url, params);
  return ok ? { valid: true } : { valid: false, reason: 'Invalid Twilio webhook signature' };
}

export function checkCallerRateLimit(callerKey: string): { allowed: boolean; count: number } {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const recent = (callerTimestamps.get(callerKey) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= config.MAX_CALLS_PER_CALLER_PER_HOUR) {
    callerTimestamps.set(callerKey, recent);
    return { allowed: false, count: recent.length };
  }
  recent.push(now);
  callerTimestamps.set(callerKey, recent);
  return { allowed: true, count: recent.length };
}

export function acquireCallSlot(callSid: string): boolean {
  if (activeCallSids.has(callSid)) return true;
  if (activeCallSids.size >= config.MAX_CONCURRENT_CALLS) return false;
  activeCallSids.add(callSid);
  return true;
}

export function releaseCallSlot(callSid: string): void {
  activeCallSids.delete(callSid);
}

export function getActiveCallCount(): number {
  return activeCallSids.size;
}
