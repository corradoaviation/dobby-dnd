// dobby-dnd-free-dm — Free Community DM proxy for Dobby's D&D.
// OpenAI-compatible /v1/chat/completions backed by Cloudflare Workers AI (free tier).
// No API key needed by callers; rate-limited per client IP and capped output.

const MODEL = '@cf/meta/llama-3.1-8b-instruct-fast';
const PER_MINUTE = 10;
const MAX_TOKENS = 512;
const DEFAULT_TOKENS = 400;
const MAX_BODY_BYTES = 32 * 1024;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
  });
}

function oaiError(message, status, type = 'invalid_request_error', code = null, extra = {}) {
  return json({ error: { message, type, code, param: null } }, status, extra);
}

const RATE_MSG =
  'Free Community DM rate limit reached (10 req/min). Wait a moment, or open ⚙ DM in Dobby\'s D&D to switch to local Ollama/LM Studio or a free BYOK key.';

// In-isolate sliding-window log of request timestamps per IP.
const localHits = new Map();
function localLimited(ip) {
  const now = Date.now();
  const recent = (localHits.get(ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= PER_MINUTE) {
    localHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  localHits.set(ip, recent);
  if (localHits.size > 5000) {
    for (const [k, v] of localHits) {
      if (!v.length || now - v[v.length - 1] >= 60000) localHits.delete(k);
    }
  }
  return false;
}

// Per-IP fixed-window counter using the Cache API (per Cloudflare colo; best-effort).
async function rateLimited(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  // 1) In-isolate sliding window: exact for requests that land on the same isolate.
  const local = localLimited(ip);
  // 2) Cloudflare Rate Limiting binding: shared across isolates in the same colo (eventually consistent).
  let binding = false;
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === 'function') {
    try {
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      binding = !success;
    } catch {
      binding = false;
    }
  }
  if (local || binding) return true;
  const window = Math.floor(Date.now() / 60000);
  const key = new Request(`https://dobby-dnd-free-dm.ratelimit/${encodeURIComponent(ip)}/${window}`);
  const cache = caches.default;
  let count = 0;
  try {
    const hit = await cache.match(key);
    if (hit) count = parseInt(await hit.text(), 10) || 0;
  } catch {
    count = 0;
  }
  if (count >= PER_MINUTE) return true;
  try {
    await cache.put(
      key,
      new Response(String(count + 1), { headers: { 'Cache-Control': 'max-age=120', 'Content-Type': 'text/plain' } }),
    );
  } catch {
    // cache unavailable — fail open
  }
  return false;
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return null;
  const out = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    let content = m.content;
    if (Array.isArray(content)) {
      content = content.map((p) => (typeof p === 'string' ? p : p && typeof p.text === 'string' ? p.text : '')).join('');
    }
    if (typeof content !== 'string') content = content == null ? '' : String(content);
    const role = ['system', 'user', 'assistant'].includes(m.role) ? m.role : 'user';
    out.push({ role, content });
  }
  return out.length ? out : null;
}

function extractText(result) {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';
  const c = result.choices?.[0]?.message?.content;
  if (typeof c === 'string') return c;
  if (typeof result.response === 'string') return result.response;
  return '';
}

// Transform Workers AI SSE (legacy {"response":"..."} or OpenAI-style chunks) into clean OpenAI chunks.
function toOpenAiStream(upstream, id, created) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buf = '';
  let sentRole = false;

  const chunk = (delta, finish = null) =>
    encoder.encode(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: MODEL,
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`
    );

  const handleLine = (line, controller) => {
    const t = line.trim();
    if (!t.startsWith('data:')) return;
    const payload = t.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    let text = '';
    const d = parsed.choices?.[0]?.delta?.content;
    if (typeof d === 'string' && d) text = d;
    else if (typeof parsed.response === 'string' && parsed.response && !parsed.choices) text = parsed.response;
    if (!text) return;
    if (!sentRole) {
      sentRole = true;
      controller.enqueue(chunk({ role: 'assistant', content: '' }));
    }
    controller.enqueue(chunk({ content: text }));
  };

  const transform = new TransformStream({
    transform(value, controller) {
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) handleLine(line, controller);
    },
    flush(controller) {
      buf += decoder.decode();
      if (buf) handleLine(buf, controller);
      controller.enqueue(chunk({}, 'stop'));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
    },
  });
  return upstream.pipeThrough(transform);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (request.method === 'GET' && (path === '/health' || path === '/' )) {
      return json({
        ok: true,
        service: 'dobby-dnd-free-dm',
        model: MODEL,
        limits: { perMinute: PER_MINUTE, maxTokens: MAX_TOKENS },
        notice: 'Free community DM proxy — rate-limited and lower-power for quick testing.',
      });
    }

    if (request.method === 'GET' && (path === '/v1/models' || path === '/models')) {
      return json({ object: 'list', data: [{ id: MODEL, object: 'model', owned_by: 'cloudflare-workers-ai' }] });
    }

    if (path === '/v1/chat/completions' || path === '/chat/completions') {
      if (request.method !== 'POST') return oaiError('Method not allowed. Use POST.', 405);
      if (await rateLimited(request, env)) {
        return oaiError(RATE_MSG, 429, 'rate_limit_error', 'rate_limit_exceeded', { 'Retry-After': '60' });
      }

      const declared = parseInt(request.headers.get('content-length') || '0', 10);
      if (declared > MAX_BODY_BYTES) {
        return oaiError('Request too large for the Free Community DM (max 32 KB). Shorten the prompt, or switch DM provider in ⚙ DM.', 413, 'invalid_request_error', 'payload_too_large');
      }
      const raw = await request.arrayBuffer();
      if (raw.byteLength > MAX_BODY_BYTES) {
        return oaiError('Request too large for the Free Community DM (max 32 KB). Shorten the prompt, or switch DM provider in ⚙ DM.', 413, 'invalid_request_error', 'payload_too_large');
      }
      let body;
      try {
        body = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return oaiError('Invalid JSON body.', 400);
      }
      const messages = normalizeMessages(body?.messages);
      if (!messages) return oaiError('"messages" must be a non-empty array.', 400);

      const requested = Number(body.max_tokens ?? body.max_completion_tokens);
      const max_tokens = Math.max(1, Math.min(Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_TOKENS, MAX_TOKENS));
      let temperature = Number(body.temperature);
      if (!Number.isFinite(temperature)) temperature = 0.8;
      temperature = Math.max(0, Math.min(temperature, 2));
      const stream = body.stream === true;

      const id = 'chatcmpl-' + crypto.randomUUID();
      const created = Math.floor(Date.now() / 1000);

      let result;
      try {
        result = await env.AI.run(MODEL, { messages, max_tokens, temperature, stream });
      } catch (err) {
        const msg = String(err?.message || err);
        const quota = /quota|limit|neuron|capacity|3040|3036/i.test(msg);
        return oaiError(
          quota
            ? 'Free Community DM is busy or its free daily allowance is used up. Try again later, or open ⚙ DM to switch to local Ollama/LM Studio or a free BYOK key.'
            : 'Free Community DM upstream error: ' + msg.slice(0, 200),
          quota ? 503 : 502,
          'upstream_error',
        );
      }

      if (stream) {
        if (!(result instanceof ReadableStream)) {
          // Unexpected non-stream result: emit it as a single chunk.
          const text = extractText(result);
          const enc = new TextEncoder();
          const single = new ReadableStream({
            start(c) {
              c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`));
              c.close();
            },
          });
          result = single;
        }
        return new Response(toOpenAiStream(result, id, created), {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            ...CORS,
          },
        });
      }

      const content = extractText(result);
      const finish = result?.choices?.[0]?.finish_reason || 'stop';
      return json({
        id,
        object: 'chat.completion',
        created,
        model: MODEL,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
        usage: result?.usage || undefined,
      });
    }

    return oaiError('Not found. Endpoints: GET /health, GET /v1/models, POST /v1/chat/completions.', 404);
  },
};
