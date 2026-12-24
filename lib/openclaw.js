// openclaw.js — talk to the isolated dobby-dm agent through the local CLI.
// The browser never sees the gateway. Player text is passed on stdin.

import { spawn } from 'node:child_process';
import fs from 'node:fs';

const BIN = process.env.OPENCLAW_BIN || `${process.env.HOME || ''}/.nvm/versions/node/v26.12.1/bin/openclaw`;
const AGENT = process.env.OPENCLAW_AGENT || 'dobby-dm';
const TIMEOUT_S = Number(process.env.OPENCLAW_TIMEOUT_S || 75);
const CONCURRENCY = Number(process.env.OPENCLAW_CONCURRENCY || 2);
const PROVIDER = (process.env.DM_CHAT_PROVIDER || 'openclaw').toLowerCase();

let active = 0;
const waiters = [];
let lastOkAt = null;
let lastError = null;
let lastVia = null;

export function chatProvider() {
  return PROVIDER;
}

export function openclawInfo() {
  return {
    enabled: PROVIDER === 'openclaw',
    agent: AGENT,
    bin: BIN,
    binPresent: fs.existsSync(BIN),
    lastOkAt,
    lastError,
    lastVia,
  };
}

async function withSlot(fn) {
  if (active >= CONCURRENCY) await new Promise((r) => waiters.push(r));
  active += 1;
  try {
    return await fn();
  } finally {
    active -= 1;
    const next = waiters.shift();
    if (next) next();
  }
}

export function neutralizePlayerText(text) {
  return String(text || '')
    .replace(/^\s*[/$]/, '·')
    .replace(/[<>]/g, (ch) => (ch === '<' ? '‹' : '›'))
    .replace(/\$/g, '＄')
    .slice(0, 2000);
}

function extractPayloadText(json) {
  if (!json || typeof json !== 'object') return '';
  const payloads = json.result?.payloads || json.payloads || [];
  if (Array.isArray(payloads) && payloads.length) {
    return payloads.map((p) => (typeof p === 'string' ? p : p?.text || '')).filter(Boolean).join('\n');
  }
  if (typeof json.reply === 'string') return json.reply;
  if (typeof json.text === 'string') return json.text;
  if (typeof json.message === 'string') return json.message;
  return '';
}

function toolSummary(json) {
  return json?.result?.meta?.toolSummary || json?.meta?.toolSummary || null;
}

function runCli(args, stdin, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(BIN, args, {
      env: {
        HOME: process.env.HOME,
        PATH: `${process.env.HOME}/.nvm/versions/node/v26.12.1/bin:/usr/bin:/bin`,
        LANG: process.env.LANG || 'C.UTF-8',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
      if (stdout.length > 2_000_000) child.kill('SIGKILL');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
      if (stderr.length > 200_000) stderr = stderr.slice(-200_000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: String(err.message || err), timedOut: false });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr, timedOut: signal === 'SIGKILL' });
    });
    if (stdin != null) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

export async function ping() {
  if (!fs.existsSync(BIN)) {
    lastError = 'openclaw binary missing';
    return { ok: false, error: lastError };
  }
  const r = await runCli(['gateway', 'status'], null, 12_000);
  const ok = r.code === 0 && /running|ok|connected/i.test(r.stdout + r.stderr);
  if (!ok) lastError = (r.stderr || r.stdout || 'gateway unreachable').slice(0, 200);
  return { ok, error: ok ? null : lastError };
}

export async function deleteSession(sessionKey) {
  if (!sessionKey || !fs.existsSync(BIN)) return;
  // Best-effort. Session cleanup commands vary; ignore failures.
  await runCli(['sessions', 'cleanup', '--agent', AGENT], null, 15_000).catch(() => {});
}

export async function askAgent({ sessionKey, message, thinking = 'off' }) {
  if (PROVIDER !== 'openclaw') return { ok: false, error: 'openclaw chat disabled', via: 'disabled' };
  if (!fs.existsSync(BIN)) {
    lastError = 'openclaw binary missing';
    return { ok: false, error: lastError, via: 'openclaw' };
  }
  return withSlot(async () => {
    const t0 = Date.now();
    const args = [
      'agent',
      '--agent', AGENT,
      '--session-key', sessionKey,
      '--message-file', '-',
      '--json',
      '--thinking', thinking,
      '--timeout', String(TIMEOUT_S),
    ];
    const r = await runCli(args, message, (TIMEOUT_S + 8) * 1000);
    const ms = Date.now() - t0;
    if (r.timedOut || r.code === 75) {
      lastError = 'openclaw timed out';
      return { ok: false, error: lastError, ms, via: 'openclaw', ambiguous: true };
    }
    if (r.code !== 0) {
      lastError = (r.stderr || r.stdout || `exit ${r.code}`).slice(0, 240);
      return { ok: false, error: lastError, ms, via: 'openclaw' };
    }
    let json = null;
    try {
      json = JSON.parse(r.stdout);
    } catch {
      const start = r.stdout.indexOf('{');
      if (start >= 0) {
        try { json = JSON.parse(r.stdout.slice(start)); } catch { json = null; }
      }
    }
    const text = extractPayloadText(json) || r.stdout.trim();
    if (!text) {
      lastError = 'openclaw returned an empty reply';
      return { ok: false, error: lastError, ms, via: 'openclaw' };
    }
    const tools = toolSummary(json);
    if (tools && (tools.calls || tools.count || tools.total)) {
      console.warn('[openclaw] unexpected tool use', tools);
    }
    lastOkAt = new Date().toISOString();
    lastError = null;
    lastVia = 'openclaw';
    return { ok: true, text, ms, via: 'openclaw', tools };
  });
}
