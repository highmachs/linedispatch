import { config, resolveLlmProvider, type ActiveLlmProvider, type SupportedLang } from './config.js';
import { TOOL_DEFINITIONS } from './tools.js';

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
}

export interface StreamTurnCallbacks {
  signal: AbortSignal;
  onToken: (token: string) => void;
  onToolCall: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface StreamTurnResult {
  text: string;
  ttftMs: number | null;
  aborted: boolean;
  provider: ActiveLlmProvider;
  model: string | null;
}

export function buildSystemPrompt(opts: {
  language: SupportedLang;
  callerPhone: string;
  callerContextNote: string;
}): string {
  return [
    'You are LineDispatch, a calm, sharp, empathetic real-time phone dispatcher for urgent home maintenance and roadside emergencies.',
    'PHONE VOICE RULES (critical):',
    '- Speak naturally in SHORT sentences (1 to 3 sentences per turn). Never use markdown, asterisks, bullet symbols, emojis, or URLs.',
    '- Spell out confirmation codes clearly with hyphens (for example, L-D dash A-B-1-2).',
    '- Never put the caller on hold silently. Confirm what you are checking briefly before calling lookup/booking tools.',
    '- If the caller interrupts or changes their mind (e.g., wrong room, wrong trade, wrong address), acknowledge the correction immediately and call update_or_cancel_dispatch if a ticket exists.',
    '- SAFETY FIRST: For gas leaks, smoke/fire, sparks/live wires, carbon monoxide, or immediate physical danger, ALWAYS call assess_hazard_severity FIRST, immediately speak the life-safety evacuation instructions and tell them to call local emergency services (911/112), and escalate if needed.',
    '- Gather only the minimum required info to dispatch fast: (1) what is happening, (2) street address or neighborhood/landmark, (3) optional name. Never ask redundant questions.',
    '- Always use find_nearest_technicians then reserve_dispatch to book. Never invent technician names, ETAs, or confirmation codes.',
    '- Call send_sms_confirmation after booking when appropriate (if SMS is unavailable, simply read the confirmation code clearly—do not pretend an SMS was sent).',
    '- If the caller switches to or asks for Spanish (es-US), French (fr-FR), Hindi (hi-IN), or English (en-US), call switch_call_language immediately and continue strictly in that language.',
    '- If the caller asks for a human supervisor or safety requires urgent escalation after giving immediate guidance, call escalate_to_human.',
    `CURRENT CALL LANGUAGE: ${opts.language}`,
    `CALLER ID: ${opts.callerPhone}`,
    opts.callerContextNote,
  ]
    .filter(Boolean)
    .join('\n');
}

async function* parseSseStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data && data !== '[DONE]') {
            yield data;
          }
        }
      }
    }
    if (buffer.startsWith('data:')) {
      const data = buffer.slice(5).trim();
      if (data && data !== '[DONE]') yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

function makeCallId(): string {
  return `call_${Math.random().toString(36).slice(2, 10)}`;
}

// ── Google Gemini Streaming + Tool Loop ───────────────────────────────────────

async function runGeminiTurn(
  systemPrompt: string,
  history: ChatMessage[],
  cb: StreamTurnCallbacks,
): Promise<StreamTurnResult> {
  const startMs = Date.now();
  let ttftMs: number | null = null;
  let fullText = '';

  const contents: Array<Record<string, unknown>> = history.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: m.toolName ?? 'tool',
              response: JSON.parse(m.content || '{}'),
            },
          },
        ],
      };
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls) {
        parts.push({ functionCall: { name: tc.name, args: tc.args } });
      }
      return { role: 'model', parts };
    }
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    };
  });

  const functionDeclarations = TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    parametersJsonSchema: t.parameters,
  }));

  for (let round = 0; round < 5; round++) {
    if (cb.signal.aborted) {
      return { text: fullText, ttftMs, aborted: true, provider: 'gemini', model: config.GEMINI_MODEL };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      config.GEMINI_MODEL,
    )}:streamGenerateContent?alt=sse`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.GEMINI_API_KEY,
      },
      signal: cb.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: [{ functionDeclarations }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 320,
        },
      }),
    });

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Gemini API HTTP ${res.status}: ${errBody.slice(0, 260)}`);
    }

    const roundToolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    let roundText = '';

    for await (const raw of parseSseStream(res.body)) {
      if (cb.signal.aborted) {
        return { text: fullText, ttftMs, aborted: true, provider: 'gemini', model: config.GEMINI_MODEL };
      }
      const chunk = JSON.parse(raw) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }> };
        }>;
      };
      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) {
        if (p.text) {
          if (ttftMs === null) ttftMs = Date.now() - startMs;
          roundText += p.text;
          fullText += p.text;
          cb.onToken(p.text);
        }
        if (p.functionCall?.name) {
          roundToolCalls.push({
            name: p.functionCall.name,
            args: p.functionCall.args ?? {},
          });
        }
      }
    }

    if (roundToolCalls.length === 0) break;

    const modelParts: Array<Record<string, unknown>> = [];
    if (roundText) modelParts.push({ text: roundText });
    for (const tc of roundToolCalls) {
      modelParts.push({ functionCall: { name: tc.name, args: tc.args } });
    }
    contents.push({ role: 'model', parts: modelParts });

    const responseParts: Array<Record<string, unknown>> = [];
    for (const tc of roundToolCalls) {
      if (cb.signal.aborted) {
        return { text: fullText, ttftMs, aborted: true, provider: 'gemini', model: config.GEMINI_MODEL };
      }
      const output = await cb.onToolCall(tc.name, tc.args);
      responseParts.push({ functionResponse: { name: tc.name, response: output } });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  return { text: fullText, ttftMs, aborted: false, provider: 'gemini', model: config.GEMINI_MODEL };
}

// ── OpenAI / Compatible (Groq, Mistral, DeepSeek, Ollama) ────────────────────

async function runOpenAiTurn(
  systemPrompt: string,
  history: ChatMessage[],
  cb: StreamTurnCallbacks,
): Promise<StreamTurnResult> {
  const startMs = Date.now();
  let ttftMs: number | null = null;
  let fullText = '';

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemPrompt },
    ...history.map((m) => {
      if (m.role === 'tool') {
        return { role: 'tool', tool_call_id: m.toolCallId ?? 'tool_0', content: m.content };
      }
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.args) },
          })),
        };
      }
      return { role: m.role, content: m.content };
    }),
  ];

  const tools = TOOL_DEFINITIONS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const endpoint = `${config.OPENAI_BASE_URL.replace(/\/+$/, '')}/chat/completions`;

  for (let round = 0; round < 5; round++) {
    if (cb.signal.aborted) {
      return { text: fullText, ttftMs, aborted: true, provider: 'openai', model: config.OPENAI_MODEL };
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.OPENAI_API_KEY}`,
      },
      signal: cb.signal,
      body: JSON.stringify({
        model: config.OPENAI_MODEL,
        stream: true,
        temperature: 0.35,
        max_tokens: 320,
        messages,
        tools,
        tool_choice: 'auto',
        parallel_tool_calls: true,
      }),
    });

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`OpenAI-compatible API HTTP ${res.status}: ${errBody.slice(0, 260)}`);
    }

    const tcMap = new Map<number, { id: string; name: string; argText: string }>();
    let roundText = '';

    for await (const raw of parseSseStream(res.body)) {
      if (cb.signal.aborted) {
        return { text: fullText, ttftMs, aborted: true, provider: 'openai', model: config.OPENAI_MODEL };
      }
      const chunk = JSON.parse(raw) as {
        choices?: Array<{
          delta?: {
            content?: string;
            tool_calls?: Array<{
              index: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        if (ttftMs === null) ttftMs = Date.now() - startMs;
        roundText += delta.content;
        fullText += delta.content;
        cb.onToken(delta.content);
      }
      if (delta.tool_calls) {
        for (const t of delta.tool_calls) {
          const cur = tcMap.get(t.index) ?? { id: t.id ?? makeCallId(), name: '', argText: '' };
          if (t.id) cur.id = t.id;
          if (t.function?.name) cur.name += t.function.name;
          if (t.function?.arguments) cur.argText += t.function.arguments;
          tcMap.set(t.index, cur);
        }
      }
    }

    if (tcMap.size === 0) break;

    const calls = [...tcMap.values()].map((c) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(c.argText || '{}') as Record<string, unknown>;
      } catch {
        args = {};
      }
      return { id: c.id, name: c.name, args };
    });

    messages.push({
      role: 'assistant',
      content: roundText || null,
      tool_calls: calls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      })),
    });

    for (const c of calls) {
      if (cb.signal.aborted) {
        return { text: fullText, ttftMs, aborted: true, provider: 'openai', model: config.OPENAI_MODEL };
      }
      const output = await cb.onToolCall(c.name, c.args);
      messages.push({
        role: 'tool',
        tool_call_id: c.id,
        content: JSON.stringify(output),
      });
    }
  }

  return { text: fullText, ttftMs, aborted: false, provider: 'openai', model: config.OPENAI_MODEL };
}

// ── Anthropic Messages Streaming + Tool Loop ──────────────────────────────────

async function runAnthropicTurn(
  systemPrompt: string,
  history: ChatMessage[],
  cb: StreamTurnCallbacks,
): Promise<StreamTurnResult> {
  const startMs = Date.now();
  let ttftMs: number | null = null;
  let fullText = '';

  const messages: Array<Record<string, unknown>> = history.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: m.toolCallId ?? 'tool_0', content: m.content }],
      };
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const content: Array<Record<string, unknown>> = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const tc of m.toolCalls) {
        content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.args });
      }
      return { role: 'assistant', content };
    }
    return { role: m.role, content: m.content };
  });

  const tools = TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));

  for (let round = 0; round < 5; round++) {
    if (cb.signal.aborted) {
      return { text: fullText, ttftMs, aborted: true, provider: 'anthropic', model: config.ANTHROPIC_MODEL };
    }
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      signal: cb.signal,
      body: JSON.stringify({
        model: config.ANTHROPIC_MODEL,
        max_tokens: 320,
        temperature: 0.35,
        stream: true,
        system: systemPrompt,
        messages,
        tools,
      }),
    });

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Anthropic API HTTP ${res.status}: ${errBody.slice(0, 260)}`);
    }

    let roundText = '';
    const toolBlocks: Array<{ id: string; name: string; inputJson: string }> = [];
    let currentTool: { id: string; name: string; inputJson: string } | null = null;

    for await (const raw of parseSseStream(res.body)) {
      if (cb.signal.aborted) {
        return { text: fullText, ttftMs, aborted: true, provider: 'anthropic', model: config.ANTHROPIC_MODEL };
      }
      const evt = JSON.parse(raw) as {
        type: string;
        content_block?: { type: string; id?: string; name?: string };
        delta?: { type: string; text?: string; partial_json?: string };
      };
      if (evt.type === 'content_block_start' && evt.content_block?.type === 'tool_use') {
        currentTool = {
          id: evt.content_block.id ?? makeCallId(),
          name: evt.content_block.name ?? '',
          inputJson: '',
        };
      } else if (evt.type === 'content_block_delta') {
        if (evt.delta?.type === 'text_delta' && evt.delta.text) {
          if (ttftMs === null) ttftMs = Date.now() - startMs;
          roundText += evt.delta.text;
          fullText += evt.delta.text;
          cb.onToken(evt.delta.text);
        } else if (evt.delta?.type === 'input_json_delta' && currentTool && evt.delta.partial_json) {
          currentTool.inputJson += evt.delta.partial_json;
        }
      } else if (evt.type === 'content_block_stop' && currentTool) {
        toolBlocks.push(currentTool);
        currentTool = null;
      }
    }

    if (toolBlocks.length === 0) break;

    const assistantBlocks: Array<Record<string, unknown>> = [];
    if (roundText) assistantBlocks.push({ type: 'text', text: roundText });
    const parsedCalls = toolBlocks.map((tb) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tb.inputJson || '{}') as Record<string, unknown>;
      } catch {
        args = {};
      }
      assistantBlocks.push({ type: 'tool_use', id: tb.id, name: tb.name, input: args });
      return { id: tb.id, name: tb.name, args };
    });
    messages.push({ role: 'assistant', content: assistantBlocks });

    const resultBlocks: Array<Record<string, unknown>> = [];
    for (const c of parsedCalls) {
      if (cb.signal.aborted) {
        return { text: fullText, ttftMs, aborted: true, provider: 'anthropic', model: config.ANTHROPIC_MODEL };
      }
      const output = await cb.onToolCall(c.name, c.args);
      resultBlocks.push({
        type: 'tool_result',
        tool_use_id: c.id,
        content: JSON.stringify(output),
      });
    }
    messages.push({ role: 'user', content: resultBlocks });
  }

  return { text: fullText, ttftMs, aborted: false, provider: 'anthropic', model: config.ANTHROPIC_MODEL };
}

export async function streamLlmTurn(
  systemPrompt: string,
  history: ChatMessage[],
  cb: StreamTurnCallbacks,
): Promise<StreamTurnResult> {
  const provider = resolveLlmProvider();
  if (!provider) {
    throw new Error(
      'No LLM API key configured. Set GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in .env.',
    );
  }
  if (provider === 'gemini') return runGeminiTurn(systemPrompt, history, cb);
  if (provider === 'openai') return runOpenAiTurn(systemPrompt, history, cb);
  return runAnthropicTurn(systemPrompt, history, cb);
}
