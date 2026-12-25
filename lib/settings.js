// settings.js — runtime Multi-Provider DM settings stored in gitignored data/dm-settings.json.
// Falls back cleanly to environment variables so existing Spark vLLM setups work out of the box.

import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SETTINGS_PATH = resolve(process.env.DM_SETTINGS_PATH || './data/dm-settings.json');

export const PROVIDER_CATALOG = [
  {
    id: 'spark',
    name: 'Local vLLM (Spark)',
    badge: 'Local / Free',
    protocol: 'openai',
    defaultBaseUrl: 'http://127.0.0.1:8000/v1',
    defaultModel: 'qwen3.8-27b-vision',
    needsKey: false,
    editableBaseUrl: true,
    local: true,
    disableThinking: true,
    description: 'High-speed local vLLM server (e.g. DGX Spark or local GPU host).',
  },
  {
    id: 'community',
    name: 'Free Community DM',
    badge: 'Free · Limited',
    protocol: 'openai',
    defaultBaseUrl: 'https://dobby-dnd-free-dm.corradoaviation.workers.dev/v1',
    defaultModel: '@cf/meta/llama-3.1-8b-instruct-fast',
    needsKey: false,
    requiresKey: false,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    description:
      'Free, no API key needed — but limited (smaller model and rate-limited to 10 requests/min). Great for trying the game out; switch to Ollama/LM Studio or a free BYOK key for full campaigns.',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    badge: 'Local / Free',
    protocol: 'openai',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'llama3.1:8b',
    needsKey: false,
    editableBaseUrl: true,
    local: true,
    disableThinking: false,
    signupUrl: 'https://ollama.com/download',
    signupLabel: 'Download Ollama →',
    description: 'Run open models locally on your PC or Mac for free.',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    badge: 'Local / Free',
    protocol: 'openai',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    needsKey: false,
    editableBaseUrl: true,
    local: true,
    disableThinking: false,
    signupUrl: 'https://lmstudio.ai/',
    signupLabel: 'Download LM Studio →',
    description: 'Local OpenAI-compatible server via LM Studio.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: 'Free Tier',
    protocol: 'openai',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    needsKey: true,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    signupUrl: 'https://openrouter.ai/keys',
    signupLabel: 'Get a free key →',
    description: 'Free :free models with no credit card required, plus 200+ paid models.',
  },
  {
    id: 'groq',
    name: 'Groq',
    badge: 'Free Tier',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    needsKey: true,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    signupUrl: 'https://console.groq.com/keys',
    signupLabel: 'Get a free key →',
    description: 'Ultra-fast inference with a generous free tier.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    badge: 'Free Tier',
    protocol: 'openai',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    needsKey: true,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    signupUrl: 'https://aistudio.google.com/apikey',
    signupLabel: 'Get a free key →',
    description: 'Fast Google AI Studio models with a free API tier.',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    badge: 'BYOK',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    needsKey: true,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    signupUrl: 'https://console.x.ai',
    signupLabel: 'Get an xAI key →',
    description: 'Grok models via the xAI API.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    badge: 'BYOK',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    needsKey: true,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    signupUrl: 'https://platform.openai.com/api-keys',
    signupLabel: 'Get an OpenAI key →',
    description: 'GPT models via the OpenAI API.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    badge: 'BYOK',
    protocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-3-5-haiku-latest',
    needsKey: true,
    editableBaseUrl: false,
    local: false,
    disableThinking: false,
    signupUrl: 'https://console.anthropic.com/settings/keys',
    signupLabel: 'Get an Anthropic key →',
    description: 'Claude models via the native Anthropic Messages API.',
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    badge: 'BYOK',
    protocol: 'openai',
    defaultBaseUrl: 'http://127.0.0.1:8000/v1',
    defaultModel: '',
    needsKey: false,
    editableBaseUrl: true,
    local: false,
    disableThinking: false,
    description: 'Any OpenAI-compatible chat completions endpoint.',
  },
];

export const PROVIDERS_BY_ID = Object.fromEntries(PROVIDER_CATALOG.map((p) => [p.id, p]));

export function maskApiKey(key) {
  const s = typeof key === 'string' ? key.trim() : '';
  if (!s) return '';
  if (s.length <= 8) return '••••' + s.slice(-2);
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function looksMasked(val) {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  return !s || s.includes('••••') || /^[\w-]{2,6}\.{3}[\w-]{2,6}$/.test(s);
}

function normalizeUrl(url, fallback) {
  const raw = typeof url === 'string' ? url.trim() : '';
  const u = raw || fallback || '';
  return u.replace(/\/+$/, '');
}

function envDefaultConfig() {
  const envProvRaw = (process.env.DM_PROVIDER || 'local').toLowerCase();
  let id = envProvRaw === 'local' ? 'spark' : envProvRaw;
  if (!PROVIDERS_BY_ID[id]) id = 'spark';
  const spec = PROVIDERS_BY_ID[id];

  let baseUrl = spec.defaultBaseUrl;
  let apiKey = process.env.LLM_API_KEY || '';
  if (id === 'spark') {
    baseUrl = process.env.LLM_BASE_URL || process.env.DM_LOCAL_URL || spec.defaultBaseUrl;
  } else if (id === 'anthropic') {
    baseUrl = process.env.LLM_BASE_URL || process.env.DM_ANTHROPIC_URL || spec.defaultBaseUrl;
    apiKey = apiKey || process.env.DM_ANTHROPIC_KEY || '';
  } else {
    baseUrl = process.env.LLM_BASE_URL || process.env.DM_OPENAI_URL || spec.defaultBaseUrl;
    apiKey = apiKey || process.env.DM_OPENAI_KEY || '';
  }
  const model = process.env.LLM_MODEL || process.env.DM_MODEL || spec.defaultModel;

  return {
    provider: id,
    name: spec.name,
    badge: spec.badge,
    protocol: spec.protocol,
    baseUrl: normalizeUrl(baseUrl, spec.defaultBaseUrl),
    model: String(model || spec.defaultModel).trim(),
    apiKey: String(apiKey || '').trim(),
    disableThinking: !!spec.disableThinking,
    source: 'env',
  };
}

let cachedFile = null;

function readSettingsFile() {
  if (cachedFile !== null) return cachedFile;
  try {
    const raw = readFileSync(SETTINGS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      cachedFile = parsed;
      return cachedFile;
    }
  } catch {
    // file doesn't exist yet or unreadable — fall back to env defaults
  }
  cachedFile = {};
  return cachedFile;
}

function writeSettingsFile(data) {
  mkdirSync(dirname(SETTINGS_PATH), { recursive: true });
  const tmp = `${SETTINGS_PATH}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, SETTINGS_PATH);
  cachedFile = data;
}

export function getEffectiveDmConfig() {
  const envCfg = envDefaultConfig();
  const saved = readSettingsFile();
  const activeId = saved.activeProvider && PROVIDERS_BY_ID[saved.activeProvider] ? saved.activeProvider : null;
  if (!activeId) return envCfg;

  const spec = PROVIDERS_BY_ID[activeId];
  const entry = (saved.providers && saved.providers[activeId]) || {};
  const fallbackUrl = activeId === envCfg.provider ? envCfg.baseUrl : spec.defaultBaseUrl;
  const fallbackModel = activeId === envCfg.provider ? envCfg.model : spec.defaultModel;
  const fallbackKey = activeId === envCfg.provider ? envCfg.apiKey : '';

  return {
    provider: activeId,
    name: spec.name,
    badge: spec.badge,
    protocol: spec.protocol,
    baseUrl: normalizeUrl(entry.baseUrl, fallbackUrl),
    model: String(entry.model || fallbackModel || '').trim(),
    apiKey: String(entry.apiKey !== undefined ? entry.apiKey : fallbackKey).trim(),
    disableThinking: !!spec.disableThinking,
    source: 'saved',
  };
}

export function resolveTestConfig(input = {}) {
  const current = getEffectiveDmConfig();
  const saved = readSettingsFile();
  const id = input.provider && PROVIDERS_BY_ID[input.provider] ? input.provider : current.provider;
  const spec = PROVIDERS_BY_ID[id];
  const entry = (saved.providers && saved.providers[id]) || {};
  const envCfg = envDefaultConfig();

  const baseUrl = normalizeUrl(
    input.baseUrl,
    entry.baseUrl || (id === envCfg.provider ? envCfg.baseUrl : spec.defaultBaseUrl),
  );
  const model = String(
    (typeof input.model === 'string' && input.model.trim())
      || entry.model
      || (id === envCfg.provider ? envCfg.model : spec.defaultModel)
      || '',
  ).trim();

  let apiKey = entry.apiKey !== undefined ? entry.apiKey : (id === envCfg.provider ? envCfg.apiKey : '');
  if (input.clearKey === true) {
    apiKey = '';
  } else if (typeof input.apiKey === 'string' && !looksMasked(input.apiKey)) {
    apiKey = input.apiKey.trim();
  }

  return {
    provider: id,
    name: spec.name,
    badge: spec.badge,
    protocol: spec.protocol,
    baseUrl,
    model,
    apiKey: String(apiKey || '').trim(),
    needsKey: !!spec.needsKey,
    disableThinking: !!spec.disableThinking,
  };
}

export function getPublicDmSettings() {
  const saved = readSettingsFile();
  const active = getEffectiveDmConfig();
  const envCfg = envDefaultConfig();

  const providers = PROVIDER_CATALOG.map((spec) => {
    const entry = (saved.providers && saved.providers[spec.id]) || {};
    const key = entry.apiKey !== undefined ? entry.apiKey : (spec.id === envCfg.provider ? envCfg.apiKey : '');
    const savedBaseUrl = entry.baseUrl || (spec.id === envCfg.provider ? envCfg.baseUrl : spec.defaultBaseUrl);
    const savedModel = entry.model || (spec.id === envCfg.provider ? envCfg.model : spec.defaultModel);
    return {
      id: spec.id,
      name: spec.name,
      badge: spec.badge,
      protocol: spec.protocol,
      defaultBaseUrl: spec.defaultBaseUrl,
      defaultModel: spec.defaultModel,
      needsKey: spec.needsKey,
      requiresKey: !!spec.needsKey,
      editableBaseUrl: spec.editableBaseUrl,
      local: spec.local,
      signupUrl: spec.signupUrl || null,
      signupLabel: spec.signupLabel || null,
      description: spec.description,
      savedBaseUrl,
      savedModel,
      hasApiKey: !!key,
      maskedKey: maskApiKey(key),
    };
  });

  return {
    active: {
      provider: active.provider,
      name: active.name,
      badge: active.badge,
      protocol: active.protocol,
      baseUrl: active.baseUrl,
      model: active.model,
      hasApiKey: !!active.apiKey,
      maskedKey: maskApiKey(active.apiKey),
      source: active.source,
    },
    providers,
  };
}

export function saveDmSettings(input = {}) {
  const id = String(input.provider || '').trim().toLowerCase();
  const spec = PROVIDERS_BY_ID[id];
  if (!spec) {
    const err = new Error(`unknown provider: ${id || '(empty)'}`);
    err.status = 400;
    throw err;
  }

  const saved = readSettingsFile();
  const providers = { ...(saved.providers || {}) };
  const prev = providers[id] || {};
  const envCfg = envDefaultConfig();

  const rawUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : '';
  const baseUrl = spec.editableBaseUrl
    ? normalizeUrl(rawUrl, prev.baseUrl || spec.defaultBaseUrl)
    : spec.defaultBaseUrl;

  if (!/^https?:\/\//i.test(baseUrl)) {
    const err = new Error('baseUrl must start with http:// or https://');
    err.status = 400;
    throw err;
  }

  const model = String(input.model || prev.model || spec.defaultModel || '').trim().slice(0, 160);
  if (!model) {
    const err = new Error('model name is required');
    err.status = 400;
    throw err;
  }

  let apiKey = prev.apiKey !== undefined ? prev.apiKey : (id === envCfg.provider ? envCfg.apiKey : '');
  if (input.clearKey === true) {
    apiKey = '';
  } else if (typeof input.apiKey === 'string' && !looksMasked(input.apiKey)) {
    apiKey = input.apiKey.trim();
  }

  providers[id] = {
    baseUrl,
    model,
    apiKey,
    updatedAt: new Date().toISOString(),
  };

  writeSettingsFile({
    activeProvider: id,
    providers,
    updatedAt: new Date().toISOString(),
  });

  return getPublicDmSettings();
}

async function probeEndpoint({ provider, name, baseUrl, probeUrl, extractModels }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 1200);
  try {
    const res = await fetch(probeUrl, { method: 'GET', signal: ctl.signal });
    if (!res.ok) return { provider, name, baseUrl, ok: false, models: [], error: `HTTP ${res.status}` };
    const data = await res.json();
    const models = extractModels(data).filter(Boolean);
    return { provider, name, baseUrl, ok: true, models };
  } catch (err) {
    return { provider, name, baseUrl, ok: false, models: [], error: err.name === 'AbortError' ? 'timeout' : String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function detectLocalModels() {
  const probes = await Promise.all([
    probeEndpoint({
      provider: 'spark',
      name: 'Local vLLM (Spark)',
      baseUrl: 'http://127.0.0.1:8000/v1',
      probeUrl: 'http://127.0.0.1:8000/v1/models',
      extractModels: (d) => (Array.isArray(d?.data) ? d.data.map((m) => m.id) : []),
    }),
    probeEndpoint({
      provider: 'ollama',
      name: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      probeUrl: 'http://127.0.0.1:11434/api/tags',
      extractModels: (d) => (Array.isArray(d?.models) ? d.models.map((m) => m.name || m.model) : []),
    }),
    probeEndpoint({
      provider: 'lmstudio',
      name: 'LM Studio',
      baseUrl: 'http://127.0.0.1:1234/v1',
      probeUrl: 'http://127.0.0.1:1234/v1/models',
      extractModels: (d) => (Array.isArray(d?.data) ? d.data.map((m) => m.id) : []),
    }),
  ]);
  const detected = probes.filter((p) => p.ok);
  return { detected, probed: probes };
}
