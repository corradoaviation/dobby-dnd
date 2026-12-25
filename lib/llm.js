// llm.js — multi-provider model access for the DM.
// Reads active provider settings dynamically from lib/settings.js so UI changes
// take effect immediately without a server restart.
//
// Supports OpenAI-compatible endpoints (Local vLLM/Spark, Ollama, LM Studio,
// OpenRouter, Groq, Gemini, xAI, OpenAI, Custom) AND native Anthropic Messages API,
// for both non-streaming (chat / chatJSON) and streaming (chatStream).

import { getEffectiveDmConfig, resolveTestConfig } from './settings.js';

export function dmProviderInfo() {
  const c = getEffectiveDmConfig();
  return {
    provider: c.provider,
    name: c.name,
    model: c.model,
    url: c.baseUrl,
    thinking: c.disableThinking ? 'off' : 'n/a',
    source: c.source,
  };
}

function openaiChatUrl(baseUrl) {
  const u = String(baseUrl || '').replace(/\/+$/, '');
  if (u.endsWith('/chat/completions')) return u;
  return `${u}/chat/completions`;
}

function anthropicMessagesUrl(baseUrl) {
  const u = String(baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
  if (u.endsWith('/messages')) return u;
  return `${u}/messages`;
}

// Turn a provider error response into a readable message (surfaces e.g. Free Community DM 429 text cleanly).
async function providerError(c, res) {
  const raw = await res.text().catch(() => '');
  let msg = '';
  try {
    const d = JSON.parse(raw);
    msg = d?.error?.message || (typeof d?.error === 'string' ? d.error : '') || d?.message || '';
  } catch {
    msg = '';
  }
  if (!msg) msg = raw.slice(0, 300);
  if (res.status === 429) {
    const label = c.provider === 'community' ? 'Free Community DM' : c.name || c.provider;
    return new Error(`${label} rate limit reached (HTTP 429): ${msg}`.slice(0, 500));
  }
  return new Error(`${c.provider} ${res.status}: ${msg}`.slice(0, 500));
}

function openaiHeaders(cfg) {
  const headers = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  if (cfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/corradoaviation/dobby-dnd';
    headers['X-Title'] = "Dobby's D&D";
  }
  return headers;
}

export function extractJSON(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const slice = s.slice(start, i + 1);
        try {
          return JSON.parse(slice);
        } catch {
          try {
            return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1').replace(/[\u201c\u201d]/g, '"'));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

async function callOnce({ system, messages, maxTokens, temperature, config = null, timeoutMs = null }) {
  const c = config || getEffectiveDmConfig();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Number(timeoutMs || process.env.DM_TIMEOUT_MS || 180000));
  try {
    if (c.protocol === 'anthropic') {
      const res = await fetch(anthropicMessagesUrl(c.baseUrl), {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': c.apiKey || '',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: c.model,
          max_tokens: maxTokens,
          temperature,
          system,
          messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        }),
      });
      if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const d = await res.json();
      const text = (d.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      return { text, usage: d.usage || {}, finish: d.stop_reason };
    }

    const body = {
      model: c.model,
      messages: [{ role: 'system', content: system }, ...messages],
      max_tokens: maxTokens,
      temperature,
    };
    if (c.disableThinking) body.chat_template_kwargs = { enable_thinking: false };

    const res = await fetch(openaiChatUrl(c.baseUrl), {
      method: 'POST',
      signal: ctl.signal,
      headers: openaiHeaders(c),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await providerError(c, res);
    const d = await res.json();
    const msg = d.choices?.[0]?.message || {};
    const text = msg.content || '';
    return { text, usage: d.usage || {}, finish: d.choices?.[0]?.finish_reason };
  } finally {
    clearTimeout(timer);
  }
}

export async function chat({ system, user, history = [], maxTokens = 1400, temperature = 0.8, config = null, timeoutMs = null }) {
  const t0 = Date.now();
  const messages = [...history, { role: 'user', content: user }];
  try {
    const r = await callOnce({ system, messages, maxTokens, temperature, config, timeoutMs });
    return { ok: true, text: r.text, ms: Date.now() - t0, usage: r.usage, finish: r.finish };
  } catch (err) {
    return { ok: false, text: '', ms: Date.now() - t0, error: String(err.message || err) };
  }
}

/**
 * Ask the DM for JSON. Returns {ok, json, raw, ms, error}.
 * Retries once with a repair nudge if the first reply isn't parseable JSON.
 */
export async function chatJSON({ system, user, history = [], maxTokens = 1400, temperature = 0.8 }) {
  const t0 = Date.now();
  const messages = [...history, { role: 'user', content: user }];
  let last = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await callOnce({ system, messages, maxTokens, temperature: attempt === 0 ? temperature : 0.3 });
      last = r.text;
      const json = extractJSON(r.text);
      if (json && typeof json === 'object') {
        return { ok: true, json, raw: r.text, ms: Date.now() - t0, usage: r.usage, finish: r.finish };
      }
      messages.push({ role: 'assistant', content: (r.text || '').slice(0, 600) || '(empty)' });
      messages.push({
        role: 'user',
        content:
          'Your previous reply was not valid JSON. Reply with ONE JSON object only — no prose, no markdown fences, no explanation. Start with { and end with }.',
      });
    } catch (err) {
      if (attempt === 1) return { ok: false, json: null, raw: last, ms: Date.now() - t0, error: String(err.message || err) };
    }
  }
  return { ok: false, json: null, raw: last, ms: Date.now() - t0, error: 'model did not return valid JSON' };
}

function makeProseForwarder(onToken) {
  let prosePending = '';
  let inGameTag = false;
  const flush = (force = false) => {
    if (!onToken || inGameTag || !prosePending) return;
    const lower = prosePending.toLowerCase();
    const idx = lower.indexOf('<game');
    if (idx >= 0) {
      const before = prosePending.slice(0, idx);
      if (before) onToken(before);
      prosePending = '';
      inGameTag = true;
      return;
    }
    if (force) {
      onToken(prosePending);
      prosePending = '';
      return;
    }
    if (prosePending.length > 6) {
      const send = prosePending.slice(0, prosePending.length - 6);
      prosePending = prosePending.slice(prosePending.length - 6);
      onToken(send);
    }
  };
  return {
    push(delta) {
      if (!delta || inGameTag) return;
      prosePending += delta;
      flush(false);
    },
    end() {
      flush(true);
    },
  };
}

/**
 * Stream a DM reply token-by-token from OpenAI-compatible or Anthropic SSE endpoint.
 * Calls onToken(delta) for prose tokens only (stops forwarding once <game> tag starts).
 * Returns { ok, text, ms, error }.
 */
export async function chatStream({ system, user, history = [], maxTokens = 1400, temperature = 0.8, onToken = null }) {
  const t0 = Date.now();
  const c = getEffectiveDmConfig();
  const messages = [...history, { role: 'user', content: user }];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Number(process.env.DM_TIMEOUT_MS || 180000));

  try {
    const forwarder = makeProseForwarder(onToken);

    if (c.protocol === 'anthropic') {
      const res = await fetch(anthropicMessagesUrl(c.baseUrl), {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': c.apiKey || '',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: c.model,
          max_tokens: maxTokens,
          temperature,
          system,
          stream: true,
          messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        }),
      });
      if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let fullText = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        const lines = sseBuf.split('\n');
        sseBuf = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta' && parsed.delta.text) {
              fullText += parsed.delta.text;
              forwarder.push(parsed.delta.text);
            }
          } catch {
            // ignore malformed SSE chunk
          }
        }
      }
      forwarder.end();
      return { ok: true, text: fullText, ms: Date.now() - t0 };
    }

    const body = {
      model: c.model,
      messages: [{ role: 'system', content: system }, ...messages],
      max_tokens: maxTokens,
      temperature,
      stream: true,
    };
    if (c.disableThinking) body.chat_template_kwargs = { enable_thinking: false };

    const res = await fetch(openaiChatUrl(c.baseUrl), {
      method: 'POST',
      signal: ctl.signal,
      headers: openaiHeaders(c),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await providerError(c, res);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split('\n');
      sseBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed.choices?.[0]?.delta?.content || '';
          if (delta) {
            fullText += delta;
            forwarder.push(delta);
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
    forwarder.end();
    return { ok: true, text: fullText, ms: Date.now() - t0 };
  } catch (err) {
    return { ok: false, text: '', ms: Date.now() - t0, error: String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function testDmConnection(override = {}) {
  const cfg = resolveTestConfig(override);
  if (!cfg.model) {
    return { ok: false, latencyMs: 0, provider: cfg.provider, model: '', error: 'Model name is required' };
  }
  if (cfg.needsKey && !cfg.apiKey) {
    return { ok: false, latencyMs: 0, provider: cfg.provider, model: cfg.model, error: 'API key is required for this provider' };
  }
  const r = await chat({
    system: 'Reply concisely.',
    user: 'Reply with OK',
    maxTokens: 12,
    temperature: 0,
    config: cfg,
    timeoutMs: 15000,
  });
  if (!r.ok) {
    return { ok: false, latencyMs: r.ms, provider: cfg.provider, model: cfg.model, error: r.error };
  }
  return {
    ok: true,
    latencyMs: r.ms,
    provider: cfg.provider,
    model: cfg.model,
    reply: (r.text || '').trim().slice(0, 80) || 'OK',
  };
}
