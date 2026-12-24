// store.js — campaign persistence. One JSON file per campaign, atomic writes.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.env.DM_DATA_DIR || path.resolve(process.cwd(), 'data', 'campaigns');
const MAX_LOG = 240;

export async function ensureDir() {
  await fs.mkdir(ROOT, { recursive: true });
}

function file(id) {
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(id)) throw new Error('bad campaign id');
  return path.join(ROOT, `${id}.json`);
}

export function newId() {
  return crypto.randomBytes(9).toString('base64url');
}

export async function list() {
  await ensureDir();
  const names = (await fs.readdir(ROOT)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const n of names) {
    try {
      const c = JSON.parse(await fs.readFile(path.join(ROOT, n), 'utf8'));
      out.push({
        id: c.id,
        name: c.name,
        updatedAt: c.updatedAt,
        createdAt: c.createdAt,
        phase: c.phase,
        party: (c.party || []).map((p) => ({ id: p.id, name: p.name, class: p.class, level: p.level, hp: p.hp, maxHp: p.maxHp })),
        scene: c.story?.scene?.title || null,
        inCombat: !!c.combat && !c.combat.over,
        encounters: c.stats?.encounters || 0,
      });
    } catch {
      /* skip corrupt file */
    }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function migrate(c) {
  c.schemaVersion = 2;
  c.settings = { liveEdits: 'sandbox', ...(c.settings || {}) };
  c.story = c.story || {};
  c.story.npcs = Array.isArray(c.story.npcs) ? c.story.npcs : [];
  c.story.quests = Array.isArray(c.story.quests) ? c.story.quests : [];
  c.agent = {
    agentId: 'dobby-dm',
    sessionKey: `dnd-${c.id}`,
    lastOkAt: null,
    lastVia: null,
    ...(c.agent || {}),
  };
  if (!c.agent.sessionKey) c.agent.sessionKey = `dnd-${c.id}`;
  return c;
}

export async function get(id) {
  const c = JSON.parse(await fs.readFile(file(id), 'utf8'));
  return migrate(c);
}

export async function exists(id) {
  try {
    await fs.access(file(id));
    return true;
  } catch {
    return false;
  }
}

export async function save(c) {
  await ensureDir();
  c.updatedAt = new Date().toISOString();
  c.version = (c.version || 0) + 1;
  if (c.story?.log?.length > MAX_LOG) c.story.log = c.story.log.slice(-MAX_LOG);
  const tmp = `${file(c.id)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(c), 'utf8');
  await fs.rename(tmp, file(c.id));
  return c;
}

export async function create({ name } = {}) {
  const now = new Date().toISOString();
  const c = {
    id: newId(),
    name: String(name || 'New Campaign').slice(0, 60),
    createdAt: now,
    updatedAt: now,
    version: 1,
    phase: 'creation',
    party: [],
    story: {
      premise: '',
      scene: { title: 'The Beginning', location: '', narration: '' },
      choices: [],
      log: [],
      flags: {},
      pendingCheck: null,
      turns: 0,
      npcs: [],
      quests: [],
    },
    combat: null,
    stats: { encounters: 0, kills: 0, checks: 0 },
    settings: { liveEdits: 'sandbox' },
    agent: { agentId: 'dobby-dm', sessionKey: null, lastOkAt: null, lastVia: null },
    schemaVersion: 2,
  };
  c.agent.sessionKey = `dnd-${c.id}`;
  await save(c);
  return c;
}

export async function remove(id) {
  await fs.unlink(file(id));
  await fs.rm(path.join(ROOT, `${id}.snapshots`), { recursive: true, force: true });
}

export function newCampaignFromImport(obj) {
  const c = JSON.parse(JSON.stringify(obj));
  c.id = newId();
  c.updatedAt = new Date().toISOString();
  c.version = 1;
  if (!c.story) c.story = { premise: '', scene: {}, choices: [], log: [], flags: {}, pendingCheck: null, turns: 0 };
  if (!Array.isArray(c.party)) c.party = [];
  return c;
}
