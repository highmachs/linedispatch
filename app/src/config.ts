import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_BASE_URL: z.string().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_PATH: z.string().default('./data/linedispatch.db'),

  TWILIO_ACCOUNT_SID: z.string().default(''),
  TWILIO_AUTH_TOKEN: z.string().default(''),
  TWILIO_PHONE_NUMBER: z.string().default(''),
  TWILIO_VALIDATE_SIGNATURE: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
  MAX_CONCURRENT_CALLS: z.coerce.number().int().min(1).max(200).default(10),
  MAX_CALLS_PER_CALLER_PER_HOUR: z.coerce.number().int().min(1).max(500).default(20),
  MAX_CALL_DURATION_SECONDS: z.coerce.number().int().min(30).max(3600).default(600),

  TWILIO_API_KEY: z.string().default(''),
  TWILIO_API_SECRET: z.string().default(''),
  TWILIO_TWIML_APP_SID: z.string().default(''),
  TWILIO_SMS_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  ESCALATION_PHONE_NUMBER: z.string().default(''),

  LLM_PROVIDER: z.enum(['auto', 'gemini', 'openai', 'anthropic']).default('auto'),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  ANTHROPIC_API_KEY: z.string().default(''),
  ANTHROPIC_MODEL: z.string().default('claude-3-5-haiku-latest'),

  CONVERSATION_RELAY_TTS_PROVIDER: z.string().default('google'),
  CONVERSATION_RELAY_VOICE_EN: z.string().default('en-US-Journey-O'),
  CONVERSATION_RELAY_VOICE_ES: z.string().default('es-US-Neural2-A'),
  CONVERSATION_RELAY_VOICE_FR: z.string().default('fr-FR-Neural2-A'),
  CONVERSATION_RELAY_VOICE_HI: z.string().default('hi-IN-Neural2-D'),

  ENABLE_DEMO_RESET: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() === 'true'),
});

export type AppConfig = z.infer<typeof EnvSchema>;
export const config: AppConfig = EnvSchema.parse(process.env);

export type SupportedLang = 'en-US' | 'es-US' | 'fr-FR' | 'hi-IN';

export interface LanguageSpec {
  code: SupportedLang;
  shortLabel: string;
  label: string;
  ttsProvider: string;
  transcriptionProvider: 'deepgram' | 'google';
  voice: string;
  dtmfKey: string;
  greeting: string;
  switchAck: string;
}

export const LANGUAGE_CATALOG: Record<SupportedLang, LanguageSpec> = {
  'en-US': {
    code: 'en-US',
    shortLabel: 'EN',
    label: 'English',
    ttsProvider: config.CONVERSATION_RELAY_TTS_PROVIDER,
    transcriptionProvider: 'deepgram',
    voice: config.CONVERSATION_RELAY_VOICE_EN,
    dtmfKey: '1',
    greeting:
      "LineDispatch emergency triage. Tell me what's happening and your location—you can switch languages anytime or press 0 for a human supervisor.",
    switchAck: "Got it, continuing in English. Tell me what's happening and I'll dispatch help right away.",
  },
  'es-US': {
    code: 'es-US',
    shortLabel: 'ES',
    label: 'Español',
    ttsProvider: config.CONVERSATION_RELAY_TTS_PROVIDER,
    transcriptionProvider: 'deepgram',
    voice: config.CONVERSATION_RELAY_VOICE_ES,
    dtmfKey: '2',
    greeting:
      'LineDispatch emergencias. Dígame qué está pasando y su dirección.',
    switchAck: 'Perfecto, continuamos en español. ¿Qué está pasando y cuál es su dirección?',
  },
  'fr-FR': {
    code: 'fr-FR',
    shortLabel: 'FR',
    label: 'Français',
    ttsProvider: config.CONVERSATION_RELAY_TTS_PROVIDER,
    transcriptionProvider: 'deepgram',
    voice: config.CONVERSATION_RELAY_VOICE_FR,
    dtmfKey: '3',
    greeting:
      "LineDispatch urgences. Dites-moi ce qui se passe et votre adresse.",
    switchAck: "D'accord, nous continuons en français. Quelle est la situation et votre adresse ?",
  },
  'hi-IN': {
    code: 'hi-IN',
    shortLabel: 'HI',
    label: 'हिन्दी',
    ttsProvider: config.CONVERSATION_RELAY_TTS_PROVIDER,
    transcriptionProvider: 'google',
    voice: config.CONVERSATION_RELAY_VOICE_HI,
    dtmfKey: '4',
    greeting:
      'लाइनडिस्पैच इमरजेंसी। बताइए क्या समस्या है और आपका पता क्या है?',
    switchAck: 'ठीक है, अब हम हिंदी में बात करेंगे। बताइए क्या समस्या है और आपका पता क्या है?',
  },
};

export type ActiveLlmProvider = 'gemini' | 'openai' | 'anthropic' | null;

export function resolveLlmProvider(): ActiveLlmProvider {
  if (config.LLM_PROVIDER === 'gemini') return config.GEMINI_API_KEY ? 'gemini' : null;
  if (config.LLM_PROVIDER === 'openai') return config.OPENAI_API_KEY ? 'openai' : null;
  if (config.LLM_PROVIDER === 'anthropic') return config.ANTHROPIC_API_KEY ? 'anthropic' : null;
  if (config.GEMINI_API_KEY) return 'gemini';
  if (config.OPENAI_API_KEY) return 'openai';
  if (config.ANTHROPIC_API_KEY) return 'anthropic';
  return null;
}

export function getActiveLlmModel(provider: ActiveLlmProvider): string | null {
  if (provider === 'gemini') return config.GEMINI_MODEL;
  if (provider === 'openai') return config.OPENAI_MODEL;
  if (provider === 'anthropic') return config.ANTHROPIC_MODEL;
  return null;
}

export function getReadinessStatus() {
  const llmProvider = resolveLlmProvider();
  return {
    twilioTelephonyConfigured: Boolean(
      config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_PHONE_NUMBER,
    ),
    twilioSignatureValidation: config.TWILIO_VALIDATE_SIGNATURE,
    browserVoiceSdkConfigured: Boolean(
      config.TWILIO_ACCOUNT_SID &&
        config.TWILIO_API_KEY &&
        config.TWILIO_API_SECRET &&
        config.TWILIO_TWIML_APP_SID,
    ),
    smsConfigured: Boolean(
      config.TWILIO_SMS_ENABLED &&
        config.TWILIO_ACCOUNT_SID &&
        config.TWILIO_AUTH_TOKEN &&
        config.TWILIO_PHONE_NUMBER,
    ),
    llmConfigured: llmProvider !== null,
    llmProvider,
    llmModel: getActiveLlmModel(llmProvider),
    publicBaseUrlConfigured: Boolean(config.PUBLIC_BASE_URL),
    escalationPhoneConfigured: Boolean(config.ESCALATION_PHONE_NUMBER),
    phoneNumber: config.TWILIO_PHONE_NUMBER || null,
    limits: {
      maxConcurrentCalls: config.MAX_CONCURRENT_CALLS,
      maxCallsPerCallerPerHour: config.MAX_CALLS_PER_CALLER_PER_HOUR,
      maxCallDurationSeconds: config.MAX_CALL_DURATION_SECONDS,
    },
  };
}
