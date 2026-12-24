// llm.js — model access for the DM. JSON-first, with repair + one retry.
//
// Providers:
//   local  : OpenAI-compatible server (vLLM) at DM_LOCAL_URL, no auth.
//            NOTE: this model is a *thinking* model. With thinking on it burns the
//            entire token budget on reasoning and returns nothing, so we force
//            chat_template_kwargs.enable_thinking=false.
//   openai : any OpenAI-compatible endpoint (base url + key + model)
//   anthropic : Anthropic Messages API (base url + key + model)

const PROVIDER = (process.env.DM_PROVIDER || 'local').toLowerCase();

const CFG = {
  local: {
    url: (process.env.DM_LOCAL_URL || 'http://localhost:8000/v1').replace(/\/$/, '') + '/chat/completions',
    model: process.env.DM_MODEL || 'qwen3.8-27b-vision',
    key: null,
  },
  openai: {
    url: (process.env.DM_OPENAI_URL || '').replace(/\/$/, '') + '/chat/completions',
    model: process.env.DM_MODEL || 'gpt-4o-mini',
    key: process.env.DM_OPENAI_KEY || '',
  },
  anthropic: {
    url: (process.env.DM_ANTHROPIC_URL || 'https://api.anthropic.com/v1').replace(/\/$/, '') + '/messages',
    model: process.env.DM_MODEL || 'claude-3-5-sonnet-latest',
    key: process.env.DM_ANTHROPIC_KEY || '',
  },
};

export function dmProviderInfo() {
  const c = CFG[PROVIDER] || CFG.local;
  return { provider: PROVIDER, model: c.model, url: c.url.replace(/\/v1.*$/, '/v1'), thinking: PROVIDER === 'local' ? 'off' : 'n/a' };
}

function extractJSON(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  if (start === -1) return null;
  // walk to the matching brace so trailing prose doesn't break the parse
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
          // tolerate trailing commas / smart quotes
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

async function callOnce({ system, messages, maxTokens, temperature }) {
  const c = CFG[PROVIDER] || CFG.local;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Number(process.env.DM_TIMEOUT_MS || 180000));
  try {
    if (PROVIDER === 'anthropic') {
      const res = await fetch(c.url, {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': c.key,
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
      return { text, usage: d.usage || {} };
    }

    const body = {
      model: c.model,
      messages: [{ role: 'system', content: system }, ...messages],
      max_tokens: maxTokens,
      temperature,
    };
    if (PROVIDER === 'local') body.chat_template_kwargs = { enable_thinking: false };
    const headers = { 'content-type': 'application/json' };
    if (c.key) headers.authorization = `Bearer ${c.key}`;
    const res = await fetch(c.url, { method: 'POST', signal: ctl.signal, headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${PROVIDER} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const d = await res.json();
    const msg = d.choices?.[0]?.message || {};
    const text = msg.content || (Array.isArray(msg.reasoning_content) ? '' : '') || '';
    return { text, usage: d.usage || {}, finish: d.choices?.[0]?.finish_reason };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the DM for JSON. Returns {ok, json, raw, ms, error}.
 * Retries once with a repair nudge if the first reply isn't parseable JSON.
 */
export { extractJSON };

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

/**
 * Stream a DM reply token-by-token from local vLLM / OpenAI-compatible SSE endpoint.
 * Calls onToken(delta) for prose tokens only (stops forwarding once <game> tag starts).
 * Returns { ok, text, ms, error }.
 */
export async function chatStream({ system, user, history = [], maxTokens = 1400, temperature = 0.8, onToken = null }) {
  const t0 = Date.now();
  const c = CFG[PROVIDER] || CFG.local;
  const messages = [...history, { role: 'user', content: user }];

  // Fallback to non-streaming for anthropic
  if (PROVIDER === 'anthropic') {
    try {
      const r = await callOnce({ system, messages, maxTokens, temperature });
      if (onToken && r.text) {
        const prose = r.text.replace(/<game>[\s\S]*$/i, '').trim();
        if (prose) onToken(prose);
      }
      return { ok: true, text: r.text, ms: Date.now() - t0, usage: r.usage };
    } catch (err) {
      return { ok: false, text: '', ms: Date.now() - t0, error: String(err.message || err) };
    }
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Number(process.env.DM_TIMEOUT_MS || 180000));
  try {
    const body = {
      model: c.model,
      messages: [{ role: 'system', content: system }, ...messages],
      max_tokens: maxTokens,
      temperature,
      stream: true,
    };
    if (PROVIDER === 'local') body.chat_template_kwargs = { enable_thinking: false };
    const headers = { 'content-type': 'application/json' };
    if (c.key) headers.authorization = `Bearer ${c.key}`;

    const res = await fetch(c.url, { method: 'POST', signal: ctl.signal, headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${PROVIDER} ${res.status}: ${(await res.text()).slice(0, 300)}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let fullText = '';
    let prosePending = '';
    let inGameTag = false;

    const flushProse = (force = false) => {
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
      // Keep last 6 chars buffered in case "<game>" splits across chunks
      if (prosePending.length > 6) {
        const send = prosePending.slice(0, prosePending.length - 6);
        prosePending = prosePending.slice(prosePending.length - 6);
        onToken(send);
      }
    };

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
            if (!inGameTag) {
              prosePending += delta;
              flushProse(false);
            }
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
    flushProse(true);
    return { ok: true, text: fullText, ms: Date.now() - t0 };
  } catch (err) {
    return { ok: false, text: '', ms: Date.now() - t0, error: String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}
