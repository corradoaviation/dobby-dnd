// server.js — Dobby's D&D. Static files + authoritative JSON API.
//
// The rules engine (public/js/rules.js) is shared with the browser, but the
// server owns the state: every roll, move and damage number happens here, and
// the client only renders the event stream it gets back.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import * as store from './lib/store.js';
import * as dm from './lib/dm.js';
import { dmProviderInfo, testDmConnection } from './lib/llm.js';
import { getPublicDmSettings, saveDmSettings, detectLocalModels } from './lib/settings.js';
import { openclawInfo, ping as pingOpenclaw } from './lib/openclaw.js';
import * as snapshots from './lib/snapshots.js';
import { grantPartyXp } from './lib/effects.js';
import {
  applyAction,
  runUntilPartyTurn,
  createCombat,
  currentUnit,
  unitById,
  rollCheck,
  normalizeCharacter,
  normalizeItem,
  equipItem,
  unequipSlot,
  derivedStats,
  useConsumableOutOfCombat,
  applyLevelUpChoice,
  RULES_VERSION,
} from './lib/rules-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8788);
const ALLOW_CIDRS = (process.env.ALLOW_CIDRS || '127.0.0.0/8,::1/128,192.168.0.0/24,100.64.0.0/10')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PASSCODE = process.env.DM_PASSCODE || '';
const MAX_BODY = 1_000_000;
const MAX_PARTY = 4;
const RATE = { windowMs: 5 * 60_000, max: Number(process.env.DM_RATE_MAX || 40) };
const LLM_CONCURRENCY = Number(process.env.DM_CONCURRENCY || 3);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// ───────────────────────────── plumbing ─────────────────────────────

function send(res, status, data, headers = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(httpError(413, 'body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(httpError(400, 'invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function authed(req, url) {
  if (!PASSCODE) return true;
  const given = String(req.headers['x-passcode'] || url.searchParams.get('passcode') || '');
  const a = Buffer.from(given);
  const b = Buffer.from(PASSCODE);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeIp(ip) {
  const s = String(ip || '');
  if (s.startsWith('::ffff:')) return s.slice(7);
  return s;
}

function ipToInt(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

function cidrMatch(ip, cidr) {
  if (cidr === '::1' || cidr === '::1/128') return ip === '::1';
  const [base, bitsRaw] = cidr.split('/');
  const bits = bitsRaw == null ? 32 : Number(bitsRaw);
  const a = ipToInt(ip);
  const b = ipToInt(base);
  if (a == null || b == null || !Number.isFinite(bits)) return ip === cidr;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

function ipAllowed(ip) {
  const n = normalizeIp(ip);
  if (n === '::1') return ALLOW_CIDRS.some((c) => c === '::1' || c === '::1/128' || c.startsWith('127.'));
  return ALLOW_CIDRS.some((c) => cidrMatch(n, c));
}

// per-IP sliding window, only applied to endpoints that spend DM tokens
const hits = new Map();
function rateLimit(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < RATE.windowMs);
  if (arr.length >= RATE.max) {
    hits.set(ip, arr);
    return false;
  }
  arr.push(now);
  hits.set(ip, arr);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, arr] of hits) {
    const keep = arr.filter((t) => now - t < RATE.windowMs);
    if (keep.length) hits.set(ip, keep);
    else hits.delete(ip);
  }
}, 10 * 60_000).unref();

// the local model is one box; don't let a crowd queue-jump it into a mess
let llmActive = 0;
const llmWaiters = [];
async function withLLM(fn) {
  if (llmActive >= LLM_CONCURRENCY) await new Promise((r) => llmWaiters.push(r));
  llmActive += 1;
  try {
    return await fn();
  } finally {
    llmActive -= 1;
    const next = llmWaiters.shift();
    if (next) next();
  }
}

// one mutation at a time per campaign
const locks = new Map();
function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => {
    if (locks.get(id) === tail) locks.delete(id);
  });
  return run;
}

async function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'forbidden' });
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    send(res, 404, { error: 'not found' });
  }
}

// ───────────────────────────── game helpers ─────────────────────────────

function awardXp(c, xp) {
  return grantPartyXp(c, xp);
}

function addLoot(c, loot) {
  if (!loot?.length || !c.party[0]) return;
  const holder = c.party[0];
  holder.inventory = Array.isArray(holder.inventory) ? holder.inventory : [];
  const names = [];
  for (let i = 0; i < loot.length; i++) {
    const it = normalizeItem(loot[i], holder.inventory.length + i);
    if (it.type === 'consumable') {
      const ex = holder.inventory.find((x) => x && x.type === 'consumable' && x.name.toLowerCase() === it.name.toLowerCase());
      if (ex) ex.quantity = Math.min(99, (ex.quantity || 1) + (it.quantity || 1));
      else holder.inventory.push(it);
    } else {
      if (holder.inventory.some((x) => x.id === it.id)) it.id = `${it.id}_${Date.now().toString(36).slice(-3)}`;
      holder.inventory.push(it);
    }
    names.push(it.name);
  }
  holder.inventory = holder.inventory.slice(0, 24);
  if (names.length) dm.pushLog(c, 'system', `${holder.name} picks up: ${names.join(', ')}`, { kind: 'item' });
}

function syncHeroItemsFromUnit(ch, unit) {
  if (!ch || !unit) return;
  const nonConsumables = (ch.inventory || []).filter((it) => it && it.type !== 'consumable');
  const remaining = (unit.items || []).filter((it) => it && (it.quantity || 0) > 0);
  ch.inventory = [...nonConsumables, ...remaining].slice(0, 24);
}

function startCombat(c, encounter) {
  const seed = ((c.stats.encounters + 1) * 7919 + (Date.now() % 100000)) | 0;
  const combat = createCombat({ party: c.party, encounter, seed, rng: Math.random });
  // 'rest' abilities stay spent between fights until the party actually rests
  for (const u of combat.units) {
    if (u.side !== 'party') continue;
    const ch = c.party.find((p) => p.id === u.chId);
    if (!ch?.spentRest) continue;
    for (const a of u.abilities) {
      if (a.recharge === 'rest' && a.uses != null && ch.spentRest[a.id] != null) {
        a.usesLeft = Math.max(0, Math.min(a.uses, ch.spentRest[a.id]));
      }
    }
  }
  c.combat = combat;
  c.stats.encounters = (c.stats.encounters || 0) + 1;
  c.story.pendingCheck = null;
  c.story.choices = [];
  dm.pushLog(c, 'system', `⚔ ${combat.title}`, { kind: 'combat_start' });
  return combat;
}

/** Snapshot the fresh battle, then let the enemies take their opening turns. */
function combatStartEvents(combat) {
  const before = JSON.parse(JSON.stringify(combat));
  const events = [{ type: 'turn_start', unit: currentUnit(combat)?.id, round: combat.round }];
  events.push(...runUntilPartyTurn(combat, Math.random));
  return { events, before };
}

function buildSummary(cb) {
  const party = cb.units
    .filter((u) => u.side === 'party')
    .map((u) => `${u.name} ${u.hp}/${u.maxHp}${u.alive ? '' : ' (down)'}`)
    .join(', ');
  const slain = cb.units.filter((u) => u.side === 'enemy' && !u.alive).map((u) => u.name).join(', ');
  const standing = cb.units.filter((u) => u.side === 'enemy' && u.alive).map((u) => `${u.name} ${u.hp}/${u.maxHp}`).join(', ');
  return `Battle "${cb.title}" ended in ${cb.over} on round ${cb.round}. Party: ${party}. Slain: ${slain || 'none'}. Still standing: ${standing || 'none'}.`;
}

/** Write the battle's outcome back onto the campaign and let the DM narrate it. */
async function finalizeCombat(c) {
  const cb = c.combat;
  if (!cb || !cb.over) return null;
  const outcome = cb.over;
  const summary = buildSummary(cb);

  for (const u of cb.units) {
    if (u.side !== 'party') continue;
    const ch = c.party.find((p) => p.id === u.chId);
    if (!ch) continue;
    const eff = derivedStats(ch).effective;
    ch.hp = Math.max(1, Math.min(eff.maxHp, u.hp));
    if (u.mp != null) ch.mp = Math.max(0, Math.min(eff.maxMp, u.mp));
    syncHeroItemsFromUnit(ch, u);
    ch.spentRest = {};
    for (const a of u.abilities) {
      if (a.recharge === 'rest' && a.uses != null) ch.spentRest[a.id] = Math.max(0, a.usesLeft ?? a.uses);
    }
  }
  c.stats.kills = (c.stats.kills || 0) + cb.units.filter((u) => u.side === 'enemy' && !u.alive).length;

  const engineXp = outcome === 'victory' ? cb.reward?.xp || 0 : 0;
  const engineLoot = outcome === 'victory' ? cb.reward?.loot || [] : [];

  let xp = engineXp;
  let loot = engineLoot;
  let narrationOk = false;
  try {
    const r = await withLLM(() => dm.combatEnd(c, { outcome, summary, xp: engineXp, rewardLoot: engineLoot }));
    if (r.ok) {
      xp = r.xp;
      loot = r.loot;
      narrationOk = true;
    }
  } catch (err) {
    console.error('[combat/end] dm failed:', err.message);
  }
  if (!narrationOk) {
    c.combat = null;
    const line =
      outcome === 'victory'
        ? 'The last of them drops and the field goes quiet. You take what they carried.'
        : outcome === 'fled'
          ? 'You break contact and get clear, breathing hard.'
          : 'You come to with no memory of the retreat, every bruise accounted for.';
    c.story.scene = { ...(c.story.scene || {}), narration: line };
    c.story.choices = [];
    dm.pushLog(c, 'dm', line, { kind: 'combat_end', outcome, loot, xp });
  }

  if (outcome === 'defeat') for (const ch of c.party) ch.hp = 1;
  const levelUps = outcome === 'victory' ? awardXp(c, xp) : [];
  if (outcome === 'victory') addLoot(c, loot);
  if (xp) dm.pushLog(c, 'system', `The party gains ${xp} XP.`, { kind: 'xp' });

  return { outcome, xp, loot, levelUps, summary };
}

function sanitizeImport(obj) {
  if (!obj || typeof obj !== 'object') throw httpError(400, 'not a campaign file');
  if (!Array.isArray(obj.party)) throw httpError(400, 'not a campaign file (no party)');
  const c = store.newCampaignFromImport(obj);
  c.name = String(c.name || 'Imported Campaign').slice(0, 60);
  c.phase = c.phase === 'play' ? 'play' : 'creation';
  c.party = obj.party.slice(0, MAX_PARTY).map((p, i) => normalizeCharacter(p, i));
  const s = c.story || {};
  c.story = {
    premise: String(s.premise || '').slice(0, 400),
    scene: {
      title: String(s.scene?.title || 'The Beginning').slice(0, 80),
      location: String(s.scene?.location || '').slice(0, 80),
      narration: String(s.scene?.narration || '').slice(0, 1200),
    },
    choices: (Array.isArray(s.choices) ? s.choices : []).slice(0, 4).map((x) => String(x).slice(0, 80)),
    log: (Array.isArray(s.log) ? s.log : [])
      .filter((e) => e && typeof e.text === 'string')
      .slice(-240)
      .map((e) => ({ role: ['dm', 'player', 'system'].includes(e.role) ? e.role : 'system', text: e.text.slice(0, 1200), ts: e.ts || new Date().toISOString(), ...(e.meta ? { meta: e.meta } : {}) })),
    flags: s.flags && typeof s.flags === 'object' ? s.flags : {},
    pendingCheck: null,
    turns: Number(s.turns) || 0,
  };
  const cb = obj.combat;
  const combatLooksValid =
    cb && Array.isArray(cb.tiles) && Array.isArray(cb.units) && Array.isArray(cb.order) && typeof cb.turn === 'number' && cb.units.length > 0;
  c.combat = combatLooksValid ? cb : null;
  c.stats = { encounters: Number(c.stats?.encounters) || 0, kills: Number(c.stats?.kills) || 0, checks: Number(c.stats?.checks) || 0 };
  if (!c.party.length) c.phase = 'creation';
  return c;
}

function validAction(a) {
  if (!a || typeof a !== 'object') return false;
  if (!['move', 'ability', 'item', 'guard', 'endTurn', 'flee'].includes(a.type)) return false;
  if (a.type === 'item' && typeof a.itemId !== 'string') return false;
  if (typeof a.unitId !== 'string') return false;
  const cell = (v) => v && Number.isInteger(v.x) && Number.isInteger(v.y);
  if (a.type === 'move' && !cell(a.to)) return false;
  if (a.type === 'ability' && typeof a.abilityId !== 'string') return false;
  if (a.targetCell != null && !cell(a.targetCell)) return false;
  return true;
}

// ───────────────────────────── routes ─────────────────────────────

async function loadCampaign(id) {
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(id)) throw httpError(400, 'bad campaign id');
  try {
    const c = await store.get(id);
    if (Array.isArray(c.party)) {
      c.party = c.party.map((p, i) => normalizeCharacter(p, i));
    }
    return c;
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, 'campaign not found');
    throw err;
  }
}

const routes = {
  'GET /api/health': async () => {
    const info = dmProviderInfo();
    const oc = openclawInfo();
    let gateway = { ok: false };
    try { gateway = await pingOpenclaw(); } catch (err) { gateway = { ok: false, error: err.message }; }
    return {
      status: 200,
      body: {
        ok: true,
        rules: RULES_VERSION,
        dm: { provider: info.provider, name: info.name, model: info.model, thinking: info.thinking, mode: dm.dmMode(), source: info.source },
        openclaw: { ...oc, gatewayOk: !!gateway.ok },
        passcodeRequired: !!PASSCODE,
      },
    };
  },

  'GET /api/settings/dm': async () => ({ status: 200, body: getPublicDmSettings() }),

  'POST /api/settings/dm': async ({ body }) => ({ status: 200, body: saveDmSettings(body) }),

  'POST /api/settings/dm/test': async ({ body }) => {
    const result = await testDmConnection(body || {});
    return { status: 200, body: result };
  },

  'GET /api/settings/dm/detect-local': async () => {
    const result = await detectLocalModels();
    return { status: 200, body: result };
  },

  'GET /api/campaigns': async () => ({ status: 200, body: { campaigns: await store.list() } }),

  'POST /api/campaigns': async ({ body }) => {
    const c = await store.create({ name: body.name });
    return { status: 201, body: { campaign: c } };
  },

  'POST /api/import': async ({ body }) => {
    const c = sanitizeImport(body.campaign || body);
    await store.save(c);
    return { status: 201, body: { campaign: c } };
  },

  'GET /api/campaigns/:id': async ({ params, url }) => {
    const c = await loadCampaign(params.id);
    const since = url.searchParams.get('since');
    if (since && Number(since) === c.version) return { status: 204 };
    return { status: 200, body: { campaign: c } };
  },

  'DELETE /api/campaigns/:id': async ({ params }) => {
    await loadCampaign(params.id);
    await store.remove(params.id);
    await snapshots.removeAll(params.id);
    return { status: 200, body: { ok: true } };
  },

  'GET /api/campaigns/:id/export': async ({ params, res }) => {
    const c = await loadCampaign(params.id);
    const body = JSON.stringify(c, null, 2);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="dobby-dnd-${c.id}.json"`,
      'cache-control': 'no-store',
    });
    res.end(body);
    return { status: 0 };
  },

  // generate a sheet from a description WITHOUT saving it (player reviews first)
  'POST /api/campaigns/:id/character': async ({ params, body, ip }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    const description = String(body.description || '').trim();
    if (description.length < 3) throw httpError(400, 'describe the character you want');
    if (c.party.length >= MAX_PARTY) throw httpError(400, `party is full (${MAX_PARTY} heroes max)`);
    const r = await withLLM(() => dm.createCharacter(c, description));
    if (!r.ok) throw httpError(503, `The Dungeon Master could not make that character: ${r.error}`);
    return { status: 200, body: { character: r.character, ms: r.ms } };
  },

  'POST /api/campaigns/:id/party': async ({ params, body, ip }) => {
    const c = await loadCampaign(params.id);
    if (c.combat && !c.combat.over) throw httpError(409, 'not while a battle is running');
    if (c.party.length >= MAX_PARTY) throw httpError(400, `party is full (${MAX_PARTY} heroes max)`);
    let ch = null;
    if (body.character && typeof body.character === 'object') {
      ch = normalizeCharacter(body.character, c.party.length);
    } else {
      if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
      const description = String(body.description || '').trim();
      if (description.length < 3) throw httpError(400, 'describe the character you want');
      const r = await withLLM(() => dm.createCharacter(c, description));
      if (!r.ok) throw httpError(503, `The Dungeon Master could not make that character: ${r.error}`);
      ch = r.character;
    }
    if (!ch.abilities.length) throw httpError(400, 'that character has no abilities');
    c.party.push(ch);
    await store.save(c);
    return { status: 201, body: { campaign: c, character: ch } };
  },

  'DELETE /api/campaigns/:id/party/:chId': async ({ params }) => {
    const c = await loadCampaign(params.id);
    if (c.combat && !c.combat.over) throw httpError(409, 'not while a battle is running');
    const before = c.party.length;
    c.party = c.party.filter((p) => p.id !== params.chId);
    if (c.party.length === before) throw httpError(404, 'no such character');
    await store.save(c);
    return { status: 200, body: { campaign: c } };
  },

  'POST /api/campaigns/:id/start': async ({ params, body, ip }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    if (!c.party.length) throw httpError(400, 'add at least one hero first');
    if (c.phase === 'play') throw httpError(409, 'this campaign has already started');
    await snapshots.snapshot(c);
    const r = await withLLM(() => dm.startCampaignViaAgent(c, String(body.hint || '')));
    if (!r.ok) throw httpError(503, `The Dungeon Master went quiet: ${r.error}`);
    let events = r.events || [];
    let combatBefore = null;
    if (r.encounter) {
      const started = combatStartEvents(startCombat(c, r.encounter));
      events = [...events, ...started.events];
      combatBefore = started.before;
    }
    await store.save(c);
    return { status: 200, body: { campaign: c, events, combatBefore, via: r.via, ms: r.ms } };
  },

  'POST /api/campaigns/:id/chat': async ({ params, body, ip }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    if (c.phase !== 'play') throw httpError(409, 'start the campaign first');
    const text = String(body.text || '').trim().slice(0, 2000);
    if (!text) throw httpError(400, 'say something');
    let events = [];
    let combatBefore = null;
    let aftermath = null;
    if (c.combat?.over) {
      aftermath = await finalizeCombat(c);
    }
    const kind = /^\s*!/.test(text) ? 'director' : body.kind === 'continue' ? 'continue' : c.combat && !c.combat.over ? 'combat_chat' : 'say';
    const combatSnapshot = c.combat ? JSON.parse(JSON.stringify(c.combat)) : null;
    await snapshots.snapshot(c);
    const r = await withLLM(() => dm.agentTurn(c, { text, kind }));
    if (!r.ok) throw httpError(503, `The Dungeon Master went quiet: ${r.error}`);
    events = [...(r.events || [])];
    if (r.encounter) {
      const started = combatStartEvents(startCombat(c, r.encounter));
      events = [...events, ...started.events];
      combatBefore = started.before;
    } else if (combatSnapshot && events.length) {
      combatBefore = combatSnapshot;
    }
    await store.save(c);
    return { status: 200, body: { campaign: c, events, combatBefore, aftermath, via: r.via, rejected: r.rejected || [], ms: r.ms } };
  },

  'POST /api/campaigns/:id/check': async ({ params, body, ip }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    const pending = c.story.pendingCheck;
    if (!pending || pending.result) throw httpError(409, 'no check is waiting');
    if (c.combat && !c.combat.over) throw httpError(409, 'not during a battle');
    const ch = c.party.find((p) => p.id === (body.characterId || pending.characterId)) || c.party.find((p) => p.id === pending.characterId);
    if (!ch) throw httpError(400, 'no one to make the check');
    const result = rollCheck(ch, pending.skill, pending.dc, Math.random);
    result.characterId = ch.id;
    result.characterName = ch.name;
    dm.pendingCheckResult(c, result);
    c.stats.checks = (c.stats.checks || 0) + 1;
    if (!result.success) {
      c.story.recentFailedChecks = [
        ...(c.story.recentFailedChecks || []),
        { skill: pending.skill, dc: pending.dc, scene: c.story.scene?.title || '' },
      ].slice(-6);
    }
    dm.pushLog(
      c,
      'system',
      `${ch.name} rolls ${pending.skill.toUpperCase()}: ${result.natural} ${result.mod >= 0 ? '+' : '-'} ${Math.abs(result.mod)} = ${result.total} vs DC ${pending.dc} — ${result.success ? 'SUCCESS' : 'FAILURE'}${result.crit ? ' (natural 20!)' : ''}${result.fumble ? ' (natural 1)' : ''}`,
      { kind: 'check_result', result },
    );
    const r = await withLLM(() => dm.agentTurn(c, { text: '', kind: 'continue' }));
    if (!r.ok) throw httpError(503, `The Dungeon Master went quiet: ${r.error}`);
    c.story.pendingCheck = null;
    let events = [];
    let combatBefore = null;
    if (r.encounter) {
      const started = combatStartEvents(startCombat(c, r.encounter));
      events = started.events;
      combatBefore = started.before;
    }
    await store.save(c);
    return { status: 200, body: { campaign: c, check: result, events, combatBefore, ms: r.ms } };
  },

  'POST /api/campaigns/:id/action': async ({ params, body }) => {
    const c = await loadCampaign(params.id);
    const combat = c.combat;
    if (!combat) throw httpError(409, 'not in a battle');
    if (combat.over) throw httpError(409, 'the battle is already over');
    const action = body.action;
    if (!validAction(action)) throw httpError(400, 'bad action');
    const u = unitById(combat, action.unitId);
    if (!u || u.side !== 'party') throw httpError(403, 'that is not one of your heroes');
    const combatBefore = JSON.parse(JSON.stringify(combat));
    const res = applyAction(combat, action, Math.random);
    if (!res.ok) return { status: 400, body: { error: res.error, events: res.events } };
    if (action.type === 'item') {
      const ch = c.party.find((p) => p.id === u.chId);
      if (ch) syncHeroItemsFromUnit(ch, u);
    }
    const events = [...res.events];
    if (!combat.over) events.push(...runUntilPartyTurn(combat, Math.random));
    if (combat.over) events.push({ type: 'combat_over', outcome: combat.over });
    await store.save(c);
    return { status: 200, body: { campaign: c, events, combatBefore, combatOver: combat.over || null } };
  },

  'POST /api/campaigns/:id/combat/end': async ({ params, ip }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    if (!c.combat?.over) throw httpError(409, 'no finished battle to resolve');
    const aftermath = await finalizeCombat(c);
    await store.save(c);
    return { status: 200, body: { campaign: c, aftermath } };
  },

  'POST /api/campaigns/:id/undo': async ({ params }) => {
    const current = await loadCampaign(params.id);
    const prev = await snapshots.pop(params.id);
    if (!prev) throw httpError(409, 'nothing to undo');
    prev.story = prev.story || {};
    prev.story.lastUndo = `reverted from version ${current.version}`;
    dm.pushLog(prev, 'system', 'The table undoes the last change.', { kind: 'undo' });
    await store.save(prev);
    return { status: 200, body: { campaign: prev } };
  },

  'POST /api/campaigns/:id/rest': async ({ params, ip }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    if (c.phase !== 'play') throw httpError(409, 'start the campaign first');
    if (c.combat?.over) await finalizeCombat(c);
    if (c.combat) throw httpError(409, 'no resting in the middle of a battle');
    for (const ch of c.party) {
      const eff = derivedStats(ch).effective;
      ch.hp = eff.maxHp;
      ch.mp = eff.maxMp;
      ch.spentRest = {};
    }
    await snapshots.snapshot(c);
    const r = await withLLM(() => dm.agentTurn(c, { text: '', kind: 'rest' }));
    if (!r.ok) throw httpError(503, `The Dungeon Master went quiet: ${r.error}`);
    let events = [];
    let combatBefore = null;
    if (r.encounter) {
      const started = combatStartEvents(startCombat(c, r.encounter));
      events = started.events;
      combatBefore = started.before;
    }
    await store.save(c);
    return { status: 200, body: { campaign: c, events, combatBefore, ms: r.ms } };
  },

  'POST /api/campaigns/:id/combat/action': async (ctx) => routes['POST /api/campaigns/:id/action'](ctx),

  'POST /api/campaigns/:id/chat/stream': async ({ params, body, ip, res }) => {
    if (!rateLimit(ip)) throw httpError(429, 'slow down a moment');
    const c = await loadCampaign(params.id);
    if (c.phase !== 'play') throw httpError(409, 'start the campaign first');
    const text = String(body.text || '').trim().slice(0, 2000);
    if (!text) throw httpError(400, 'say something');

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    });
    const sendEvt = (evt, data) => {
      if (!res.writableEnded) res.write(`event: ${evt}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      let events = [];
      let combatBefore = null;
      let aftermath = null;
      if (c.combat?.over) {
        aftermath = await finalizeCombat(c);
      }
      const kind = /^\s*!/.test(text) ? 'director' : body.kind === 'continue' ? 'continue' : c.combat && !c.combat.over ? 'combat_chat' : 'say';
      const combatSnapshot = c.combat ? JSON.parse(JSON.stringify(c.combat)) : null;
      await snapshots.snapshot(c);
      const r = await withLLM(() => dm.agentTurn(c, { text, kind, onToken: (delta) => sendEvt('token', { text: delta }) }));
      if (!r.ok) {
        sendEvt('error', { error: `The Dungeon Master went quiet: ${r.error}` });
        res.end();
        return { status: 0 };
      }
      events = [...(r.events || [])];
      if (r.encounter) {
        const started = combatStartEvents(startCombat(c, r.encounter));
        events = [...events, ...started.events];
        combatBefore = started.before;
      } else if (combatSnapshot && events.length) {
        combatBefore = combatSnapshot;
      }
      await store.save(c);
      sendEvt('done', { campaign: c, events, combatBefore, aftermath, via: r.via, rejected: r.rejected || [], ms: r.ms });
      res.end();
    } catch (err) {
      sendEvt('error', { error: err.message || 'stream failed' });
      res.end();
    }
    return { status: 0 };
  },

  'POST /api/campaigns/:id/story/stream': async (ctx) => routes['POST /api/campaigns/:id/chat/stream'](ctx),

  'POST /api/campaigns/:id/heroes/:heroId/equip': async ({ params, body }) => {
    const c = await loadCampaign(params.id);
    if (c.combat && !c.combat.over) throw httpError(409, 'cannot change equipment during active combat');
    const ch = (c.party || []).find((p) => p.id === params.heroId);
    if (!ch) throw httpError(404, 'no such hero');
    await snapshots.snapshot(c);
    let r;
    if (body.unequip || (!body.itemId && body.slot)) {
      r = unequipSlot(ch, String(body.slot || ''));
      if (!r.ok) throw httpError(400, r.error);
      dm.pushLog(c, 'system', `${ch.name} unequips ${r.item?.name || r.slot}.`, { kind: 'item' });
    } else {
      r = equipItem(ch, String(body.itemId || ''), body.slot || null);
      if (!r.ok) throw httpError(400, r.error);
      dm.pushLog(c, 'system', `${ch.name} equips ${r.item.name} (${r.slot}).`, { kind: 'item' });
    }
    await store.save(c);
    return { status: 200, body: { campaign: c, hero: ch, derived: derivedStats(ch) } };
  },

  'POST /api/campaigns/:id/heroes/:heroId/use-item': async ({ params, body }) => {
    const c = await loadCampaign(params.id);
    if (c.combat && !c.combat.over) throw httpError(409, 'use the combat Item menu during battle');
    const ch = (c.party || []).find((p) => p.id === params.heroId);
    if (!ch) throw httpError(404, 'no such hero');
    const target = body.targetHeroId ? (c.party || []).find((p) => p.id === body.targetHeroId) : ch;
    if (!target) throw httpError(404, 'no such target hero');
    await snapshots.snapshot(c);
    const r = useConsumableOutOfCombat(ch, String(body.itemId || ''), target, Math.random);
    if (!r.ok) throw httpError(400, r.error);
    dm.pushLog(c, 'system', r.message, { kind: 'item' });
    await store.save(c);
    return { status: 200, body: { campaign: c, hero: ch, message: r.message } };
  },

  'POST /api/campaigns/:id/heroes/:heroId/levelup': async ({ params, body }) => {
    const c = await loadCampaign(params.id);
    const ch = (c.party || []).find((p) => p.id === params.heroId);
    if (!ch) throw httpError(404, 'no such hero');
    await snapshots.snapshot(c);
    const r = applyLevelUpChoice(ch, String(body.choiceId || ''));
    if (!r.ok) throw httpError(400, r.error);
    dm.pushLog(c, 'system', `★ ${ch.name} chose ${r.chosen.title} (${r.chosen.summary})!`, { kind: 'levelup' });
    await store.save(c);
    return { status: 200, body: { campaign: c, hero: ch, chosen: r.chosen } };
  },
};

function matchRoute(method, pathname) {
  const direct = routes[`${method} ${pathname}`];
  if (direct) return { handler: direct, params: {} };
  const segs = pathname.split('/').filter(Boolean);
  if (segs[0] !== 'api' || segs[1] !== 'campaigns' || segs.length < 3) return null;
  const id = segs[2];
  const rest = segs.slice(3);
  const params = { id };
  let key;
  if (rest[0] === 'party' && rest[1]) {
    params.chId = decodeURIComponent(rest[1]);
    key = `${method} /api/campaigns/:id/party/:chId`;
  } else if (rest[0] === 'heroes' && rest[1] && rest[2]) {
    params.heroId = decodeURIComponent(rest[1]);
    key = `${method} /api/campaigns/:id/heroes/:heroId/${rest.slice(2).join('/')}`;
  } else {
    key = rest.length ? `${method} /api/campaigns/:id/${rest.join('/')}` : `${method} /api/campaigns/:id`;
  }
  const handler = routes[key];
  if (!handler) return null;
  return { handler, params };
}

const handleRequest = async (req, res) => {
  const t0 = Date.now();
  const url = new URL(req.url, 'http://localhost');
  let status = 500;
  try {
    const ip = req.socket.remoteAddress || 'unknown';
    if (!ipAllowed(ip)) {
      status = 403;
      return send(res, 403, { error: 'this table is only open on the local network and tailnet' });
    }
    if (!url.pathname.startsWith('/api/')) {
      await serveStatic(res, url.pathname);
      status = res.statusCode;
      return;
    }
    if (!authed(req, url)) {
      status = 401;
      return send(res, 401, { error: 'passcode required' });
    }
    const m = matchRoute(req.method, url.pathname);
    if (!m) {
      status = 404;
      return send(res, 404, { error: 'no such endpoint' });
    }
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    const out = await withLock(m.params.id || '_global', () => m.handler({ params: m.params, body, url, ip, res }));
    if (out.status === 0) {
      status = res.statusCode; // handler wrote the response itself
      return;
    }
    status = out.status;
    send(res, out.status, out.body);
  } catch (err) {
    status = err.status || 500;
    if (status >= 500) console.error(`[${req.method} ${url.pathname}]`, err);
    if (!res.headersSent) send(res, status, { error: err.message || 'server error' });
  } finally {
    if (url.pathname.startsWith('/api/') && !url.pathname.endsWith('/health')) {
      console.log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${status} ${Date.now() - t0}ms`);
    }
  }
};

await store.ensureDir();
// HOST may be a comma-separated list, e.g. "127.0.0.1,100.102.45.47" to listen on
// loopback and the tailnet address at once. One bad address never blocks the others.
const HOSTS = [...new Set(HOST.split(',').map((s) => s.trim()).filter(Boolean))];
if (!HOSTS.length) HOSTS.push('127.0.0.1');
let ok = 0;
let failed = 0;
for (const host of HOSTS) {
  const srv = http.createServer(handleRequest);
  srv.on('error', (err) => {
    failed += 1;
    console.error(`[listen ${host}:${PORT}] ${err.code || err.message}`);
    if (!ok && failed === HOSTS.length) process.exit(1); // nothing is listening at all
  });
  srv.listen(PORT, host, () => {
    ok += 1;
    if (ok === 1) {
      const info = dmProviderInfo();
      console.log(`DM: ${info.provider} / ${info.model} (thinking ${info.thinking}) · rules v${RULES_VERSION}${PASSCODE ? ' · passcode ON' : ''}`);
    }
    console.log(`Dobby's D&D is up on http://${host === '0.0.0.0' ? 'localhost' : host}:${PORT}`);
  });
}
