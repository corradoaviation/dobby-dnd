// effects.js — parse and apply DM game ops. Models never mutate a campaign directly.

import {
  TILE,
  normalizeAbility,
  normalizeEnemy,
  spawnEnemies,
  setTiles,
  forceEnd,
  unitById,
  ensureAtWill,
} from './rules-bridge.js';

const SKILLS = new Set(['athletics', 'acrobatics', 'stealth', 'arcana', 'history', 'investigation', 'nature', 'religion', 'insight', 'perception', 'survival', 'medicine', 'deception', 'intimidation', 'performance', 'persuasion']);
const TILE_NAME = { floor: TILE.FLOOR, wall: TILE.WALL, rough: TILE.ROUGH, hazard: TILE.HAZARD, water: TILE.WATER, pit: TILE.PIT };
const STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

function clean(s, max = 200) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

function clamp(v, lo, hi, dflt = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

export function extractGameBlock(text) {
  const s = String(text || '');
  const m = s.match(/<game>\s*([\s\S]*?)\s*<\/game>/i);
  const prose = s.replace(/<game>[\s\S]*?<\/game>/ig, '').trim();
  if (!m) return { prose: prose || s.trim(), game: null };
  try {
    return { prose: prose || 'The table waits.', game: JSON.parse(m[1]) };
  } catch {
    try {
      return { prose: prose || 'The table waits.', game: JSON.parse(m[1].replace(/,\s*([}\]])/g, '$1')) };
    } catch {
      return { prose: prose || s.trim(), game: null };
    }
  }
}

export function looksMechanical(text, prose) {
  const blob = `${text || ''} ${prose || ''}`.toLowerCase();
  return /(^|\s)!|rename|retcon|make (the|him|her|them)|change|grant|give me|spawn|turn .* into|hp|inventory|director|out of character/.test(blob);
}

function limits(mode) {
  if (mode === 'balanced') {
    return { ops: 8, combatOps: 2, items: 3, xp: 300, stat: 2, hp: 10, spawn: 2 };
  }
  return { ops: 16, combatOps: 4, items: 8, xp: 2000, stat: 6, hp: 40, spawn: 4 };
}

function findChar(c, id) {
  return (c.party || []).find((p) => p.id === id) || c.party?.[0] || null;
}

function pushLog(c, role, text, meta = null) {
  c.story.log.push({ role, text: clean(text, 1200), ts: new Date().toISOString(), ...(meta ? { meta } : {}) });
}

export function translateLegacy(game) {
  if (!game || typeof game !== 'object') return { ops: [], encounter: null, check: null, scene: null, choices: null, xp: 0 };
  const ops = Array.isArray(game.ops) ? [...game.ops] : [];
  if (game.scene && typeof game.scene === 'object') ops.push({ op: 'scene.set', ...game.scene });
  if (Array.isArray(game.choices)) ops.push({ op: 'choices.set', choices: game.choices });
  if (game.check && typeof game.check === 'object') ops.push({ op: 'check.request', ...game.check });
  if (game.updates?.flags && typeof game.updates.flags === 'object') {
    for (const [key, value] of Object.entries(game.updates.flags)) ops.push({ op: 'flag.set', key, value });
  }
  if (Array.isArray(game.updates?.hp)) {
    for (const h of game.updates.hp) ops.push({ op: 'character.patch', characterId: h.characterId, hpDelta: h.delta });
  }
  if (Array.isArray(game.updates?.items)) {
    for (const it of game.updates.items) {
      if (it.add) ops.push({ op: 'item.grant', characterId: it.characterId, item: it.add });
      if (it.remove) ops.push({ op: 'item.remove', characterId: it.characterId, item: it.remove });
    }
  }
  if (game.encounter && typeof game.encounter === 'object') ops.push({ op: 'encounter.start', encounter: game.encounter });
  if (game.xp) ops.push({ op: 'xp.grant', amount: game.xp });
  return {
    ops,
    encounter: game.encounter || null,
    check: game.check || null,
    scene: game.scene || null,
    choices: game.choices || null,
    xp: Number(game.xp) || 0,
    narration: game.narration || null,
  };
}

export function applyOps(c, rawOps, { mode = 'sandbox', balanceEncounter } = {}) {
  const lim = limits(mode);
  const applied = [];
  const rejected = [];
  const events = [];
  let startedEncounter = null;
  const ops = (Array.isArray(rawOps) ? rawOps : []).slice(0, lim.ops);
  let combatOps = 0;
  let items = 0;
  const inCombat = !!(c.combat && !c.combat.over);

  const reject = (op, why) => rejected.push(`${op}: ${why}`);

  for (const raw of ops) {
    const op = clean(raw?.op || raw?.type, 40);
    if (!op) continue;
    try {
      if (op === 'scene.set') {
        c.story.scene = {
          title: clean(raw.title, 80) || c.story.scene?.title || 'Somewhere',
          location: clean(raw.location, 80) || c.story.scene?.location || '',
          narration: clean(raw.narration, 900) || c.story.scene?.narration || '',
        };
        applied.push(op);
      } else if (op === 'choices.set') {
        c.story.choices = (Array.isArray(raw.choices) ? raw.choices : []).map((x) => clean(x, 80)).filter(Boolean).slice(0, 4);
        applied.push(op);
      } else if (op === 'flag.set') {
        const key = clean(raw.key, 40);
        if (!key) { reject(op, 'missing key'); continue; }
        c.story.flags = { ...(c.story.flags || {}), [key]: clean(raw.value, 160) };
        applied.push(op);
      } else if (op === 'check.request') {
        if (inCombat) { reject(op, 'not during combat'); continue; }
        const skill = String(raw.skill || 'perception').toLowerCase();
        if (!SKILLS.has(skill)) { reject(op, 'unknown skill'); continue; }
        const ch = findChar(c, raw.characterId);
        if (!ch) { reject(op, 'no character'); continue; }
        const dc = clamp(raw.dc, 5, 25, 12);
        c.story.pendingCheck = { id: `chk_${Date.now().toString(36)}`, skill, dc, why: clean(raw.why, 160), characterId: ch.id, characterName: ch.name, result: null };
        pushLog(c, 'system', `${ch.name} must make a ${skill.toUpperCase()} check (DC ${dc})${raw.why ? ` — ${clean(raw.why, 140)}` : ''}`, { kind: 'check' });
        applied.push(op);
      } else if (op === 'npc.upsert') {
        c.story.npcs = Array.isArray(c.story.npcs) ? c.story.npcs : [];
        const id = clean(raw.id, 40) || `npc_${Date.now().toString(36)}`;
        const name = clean(raw.name, 60);
        if (!name) { reject(op, 'missing name'); continue; }
        const existing = c.story.npcs.find((n) => n.id === id);
        if (existing) Object.assign(existing, { name, note: clean(raw.note, 200) });
        else c.story.npcs.push({ id, name, note: clean(raw.note, 200) });
        c.story.npcs = c.story.npcs.slice(0, 24);
        applied.push(op);
      } else if (op === 'quest.upsert') {
        c.story.quests = Array.isArray(c.story.quests) ? c.story.quests : [];
        const id = clean(raw.id, 40) || `q_${Date.now().toString(36)}`;
        const title = clean(raw.title, 80);
        if (!title) { reject(op, 'missing title'); continue; }
        const existing = c.story.quests.find((q) => q.id === id);
        const next = { id, title, status: clean(raw.status, 24) || 'open', note: clean(raw.note, 200) };
        if (existing) Object.assign(existing, next);
        else c.story.quests.push(next);
        c.story.quests = c.story.quests.slice(0, 16);
        applied.push(op);
      } else if (op === 'retcon') {
        const n = clamp(raw.rewindLog, 1, 10, 3);
        const summary = clean(raw.summary, 400);
        if (!summary) { reject(op, 'missing summary'); continue; }
        const log = c.story.log || [];
        for (let i = Math.max(0, log.length - n); i < log.length; i++) {
          log[i].meta = { ...(log[i].meta || {}), retconned: true };
        }
        if (raw.scene) {
          c.story.scene = {
            title: clean(raw.scene.title, 80) || c.story.scene?.title,
            location: clean(raw.scene.location, 80) || c.story.scene?.location || '',
            narration: clean(raw.scene.narration, 900) || summary,
          };
        }
        pushLog(c, 'system', `✦ Retcon: ${summary}`, { kind: 'retcon' });
        applied.push(op);
      } else if (op === 'character.patch') {
        const ch = findChar(c, raw.characterId);
        if (!ch) { reject(op, 'no character'); continue; }
        const set = raw.set && typeof raw.set === 'object' ? raw.set : {};
        if (set.name) ch.name = clean(set.name, 40);
        if (set.race) ch.race = clean(set.race, 40);
        if (set.class) ch.class = clean(set.class, 40);
        if (set.bio) ch.bio = clean(set.bio, 400);
        if (raw.statDelta && typeof raw.statDelta === 'object') {
          for (const k of STATS) {
            if (raw.statDelta[k] == null) continue;
            ch.stats[k] = clamp((ch.stats[k] || 10) + clamp(raw.statDelta[k], -lim.stat, lim.stat, 0), 3, 20, 10);
          }
        }
        if (raw.maxHpDelta) ch.maxHp = clamp(ch.maxHp + clamp(raw.maxHpDelta, -lim.hp, lim.hp, 0), 1, 200, ch.maxHp);
        if (raw.hpDelta) ch.hp = clamp(ch.hp + clamp(raw.hpDelta, -lim.hp, lim.hp, 0), 1, ch.maxHp, ch.hp);
        else ch.hp = Math.min(ch.hp, ch.maxHp);
        if (raw.acDelta) ch.ac = clamp(ch.ac + clamp(raw.acDelta, -4, 4, 0), 8, 22, ch.ac);
        if (raw.addAbility) {
          const a = normalizeAbility(raw.addAbility, (ch.abilities || []).length);
          ch.abilities = [...(ch.abilities || []), a].slice(0, 8);
          ensureAtWill(ch.abilities, ch.stats, ch.level);
        }
        if (raw.removeAbilityId) ch.abilities = (ch.abilities || []).filter((a) => a.id !== raw.removeAbilityId);
        if (c.combat) {
          const u = c.combat.units.find((x) => x.chId === ch.id);
          if (u) {
            u.name = ch.name;
            u.maxHp = ch.maxHp;
            u.hp = Math.min(u.hp, ch.maxHp);
            u.ac = ch.ac;
          }
        }
        pushLog(c, 'system', `${ch.name}'s sheet was updated at the table.`, { kind: 'edit' });
        applied.push(op);
      } else if (op === 'item.grant' || op === 'item.remove') {
        if (items >= lim.items) { reject(op, 'item limit'); continue; }
        const ch = findChar(c, raw.characterId);
        const item = clean(typeof raw.item === 'object' ? (raw.item.name || raw.item.item || raw.item.title || '') : raw.item, 60);
        if (!ch || !item) { reject(op, 'missing character or item'); continue; }
        if (op === 'item.grant') ch.inventory = [...(ch.inventory || []), item].slice(0, 20);
        else ch.inventory = (ch.inventory || []).filter((x) => x.toLowerCase() !== item.toLowerCase());
        pushLog(c, 'system', `${ch.name} ${op === 'item.grant' ? 'gains' : 'loses'} ${item}`, { kind: 'item' });
        items += 1;
        applied.push(op);
      } else if (op === 'xp.grant') {
        const amount = clamp(raw.amount, 0, lim.xp * Math.max(1, c.party[0]?.level || 1), 0);
        if (!amount) { reject(op, 'no xp'); continue; }
        for (const p of c.party) p.xp = (p.xp || 0) + amount;
        pushLog(c, 'system', `The party gains ${amount} XP.`, { kind: 'xp' });
        applied.push(op);
      } else if (op === 'encounter.start') {
        if (inCombat) { reject(op, 'already in combat'); continue; }
        const enc = balanceEncounter ? balanceEncounter(raw.encounter || raw, c) : (raw.encounter || raw);
        startedEncounter = enc;
        applied.push(op);
      } else if (op.startsWith('combat.')) {
        if (!inCombat) { reject(op, 'not in combat'); continue; }
        if (combatOps >= lim.combatOps) { reject(op, 'combat op limit'); continue; }
        combatOps += 1;
        if (op === 'combat.spawn') {
          const spec = normalizeEnemy(raw.enemy || raw, 0);
          const count = clamp(raw.count, 1, lim.spawn, 1);
          const spawned = spawnEnemies(c.combat, spec, count);
          events.push({ type: 'dm_spawn', units: spawned.map((u) => u.id), names: spawned.map((u) => u.name) });
          pushLog(c, 'system', `${spawned.map((u) => u.name).join(', ')} join the fight.`, { kind: 'dm_spawn' });
          applied.push(op);
        } else if (op === 'combat.alter') {
          const u = unitById(c.combat, raw.unitId) || c.combat.units.find((x) => x.name === raw.unitId || x.name === raw.name);
          if (!u) { reject(op, 'no unit'); continue; }
          if (raw.rename) u.name = clean(raw.rename, 40);
          if (raw.acDelta) u.ac = clamp(u.ac + clamp(raw.acDelta, -4, 4, 0), 6, 24, u.ac);
          if (raw.hpDelta) {
            const next = clamp(u.hp + clamp(raw.hpDelta, -lim.hp, lim.hp, 0), u.side === 'party' ? 1 : 0, u.maxHp + 20, u.hp);
            u.hp = next;
            if (u.hp <= 0) { u.alive = false; u.hp = 0; }
          }
          if (raw.addCondition) {
            u.conditions = u.conditions || [];
            if (!u.conditions.some((x) => x.name === raw.addCondition)) u.conditions.push({ name: clean(raw.addCondition, 20), duration: clamp(raw.duration, 1, 6, 2) });
          }
          if (raw.removeCondition) u.conditions = (u.conditions || []).filter((x) => x.name !== raw.removeCondition);
          events.push({ type: 'dm_alter', unit: u.id, name: u.name, hp: u.hp });
          applied.push(op);
        } else if (op === 'combat.terrain') {
          const cells = (Array.isArray(raw.cells) ? raw.cells : []).slice(0, 12).map((cell) => ({
            x: clamp(cell.x, 0, c.combat.w - 1, 0),
            y: clamp(cell.y, 0, c.combat.h - 1, 0),
            tile: TILE_NAME[String(cell.tile || 'floor').toLowerCase()] ?? TILE.FLOOR,
          }));
          setTiles(c.combat, cells);
          events.push({ type: 'dm_terrain', cells });
          applied.push(op);
        } else if (op === 'combat.end') {
          const outcome = ['victory', 'fled', 'truce', 'defeat'].includes(raw.outcome) ? raw.outcome : 'truce';
          forceEnd(c.combat, outcome === 'truce' ? 'fled' : outcome);
          events.push({ type: 'dm_end', outcome: c.combat.over });
          applied.push(op);
        } else if (op === 'combat.banner') {
          events.push({ type: 'dm_banner', text: clean(raw.text, 80) });
          applied.push(op);
        } else reject(op, 'unknown combat op');
      } else {
        reject(op, 'unknown op');
      }
    } catch (err) {
      reject(op, err.message || 'failed');
    }
  }

  return { applied, rejected, events, encounter: startedEncounter };
}
