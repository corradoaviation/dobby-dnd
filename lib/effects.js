// effects.js — parse and apply DM game ops. Models never mutate a campaign directly.

import {
  TILE,
  normalizeAbility,
  normalizeEnemy,
  normalizeItem,
  equipItem,
  unequipSlot,
  isItemEquipped,
  derivedStats,
  XP_TABLE,
  abilityMod,
  buildLevelUpChoices,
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
      return { prose: prose || 'The table waits.', game: null };
    }
  }
}

export function looksMechanical(text, prose) {
  const blob = `${text || ''} ${prose || ''}`.toLowerCase();
  return /(^|\s)!|rename|retcon|spawn|director|out of character/.test(blob);
}

function limits(mode) {
  if (mode === 'balanced') {
    return { ops: 8, combatOps: 2, items: 4, xp: 400, stat: 2, hp: 10, spawn: 2 };
  }
  return { ops: 16, combatOps: 4, items: 8, xp: 2000, stat: 6, hp: 40, spawn: 4 };
}

function findChar(c, id) {
  return (c.party || []).find((p) => p.id === id) || c.party?.[0] || null;
}

function pushLog(c, role, text, meta = null) {
  c.story.log.push({ role, text: clean(text, 1200), ts: new Date().toISOString(), ...(meta ? { meta } : {}) });
}

export function grantPartyXp(c, amount) {
  const ups = [];
  if (!amount || amount <= 0) return ups;
  for (const ch of c.party || []) {
    ch.xp = (ch.xp || 0) + amount;
    while (ch.level < XP_TABLE.length && ch.xp >= XP_TABLE[ch.level]) {
      ch.level += 1;
      const gain = Math.max(3, Math.floor((ch.hitDie || 8) / 2) + 1 + abilityMod(ch.stats?.con ?? 10));
      ch.maxHp += gain;
      const eff = derivedStats(ch).effective;
      ch.hp = Math.min(eff.maxHp, (ch.hp || 0) + gain);
      ch.pendingLevelUp = { level: ch.level, choices: buildLevelUpChoices(ch) };
      ups.push({ id: ch.id, name: ch.name, level: ch.level, hpGain: gain });
      pushLog(c, 'system', `★ ${ch.name} reaches level ${ch.level}! (+${gain} max HP — open Level Up to pick an upgrade!)`, { kind: 'levelup' });
    }
  }
  return ups;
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
        const nextTitle = clean(raw.title, 80) || c.story.scene?.title || 'Somewhere';
        if (nextTitle !== c.story.scene?.title) c.story.recentFailedChecks = [];
        c.story.scene = {
          title: nextTitle,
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
        const existing = c.story.npcs.find((n) => n.id === id || n.name.toLowerCase() === name.toLowerCase());
        if (existing) Object.assign(existing, { name, note: clean(raw.note, 200) });
        else c.story.npcs.push({ id, name, note: clean(raw.note, 200) });
        c.story.npcs = c.story.npcs.slice(0, 24);
        applied.push(op);
      } else if (op === 'quest.upsert') {
        c.story.quests = Array.isArray(c.story.quests) ? c.story.quests : [];
        const id = clean(raw.id, 40) || `q_${Date.now().toString(36)}`;
        const title = clean(raw.title, 80);
        if (!title) { reject(op, 'missing title'); continue; }
        const existing = c.story.quests.find((q) => q.id === id || q.title.toLowerCase() === title.toLowerCase());
        const next = { id: existing?.id || id, title, status: clean(raw.status, 24) || 'open', note: clean(raw.note, 200) };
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
        const eff = derivedStats(ch).effective;
        if (raw.hpDelta) ch.hp = clamp(ch.hp + clamp(raw.hpDelta, -lim.hp, lim.hp, 0), 1, eff.maxHp, ch.hp);
        else ch.hp = Math.min(ch.hp, eff.maxHp);
        if (raw.acDelta) ch.ac = clamp(ch.ac + clamp(raw.acDelta, -4, 4, 0), 8, 22, ch.ac);
        if (raw.addAbility) {
          const a = normalizeAbility(raw.addAbility, (ch.abilities || []).length);
          ch.abilities = [...(ch.abilities || []), a].slice(0, 8);
          ensureAtWill(ch.abilities, ch.stats, ch.level);
        }
        if (raw.removeAbilityId) ch.abilities = (ch.abilities || []).filter((a) => a.id !== raw.removeAbilityId);
        if (c.combat) {
          const u = c.combat.units.find((x) => x.chId === ch.id);
          const uEff = derivedStats(ch).effective;
          if (u) {
            u.name = ch.name;
            u.maxHp = uEff.maxHp;
            u.hp = Math.min(u.hp, uEff.maxHp);
            u.ac = uEff.ac;
          }
        }
        pushLog(c, 'system', `${ch.name}'s sheet was updated at the table.`, { kind: 'edit' });
        applied.push(op);
      } else if (op === 'item.grant') {
        if (items >= lim.items) { reject(op, 'item limit'); continue; }
        const ch = findChar(c, raw.characterId);
        const itemInput = raw.item ?? (raw.name ? raw : null);
        if (!ch || !itemInput) { reject(op, 'missing character or item'); continue; }
        ch.inventory = Array.isArray(ch.inventory) ? ch.inventory : [];
        const it = normalizeItem(itemInput, ch.inventory.length + Date.now() % 1000);
        if (it.type === 'consumable') {
          const existing = ch.inventory.find((x) => x && x.type === 'consumable' && x.name.toLowerCase() === it.name.toLowerCase());
          if (existing) existing.quantity = Math.min(99, (existing.quantity || 1) + (it.quantity || 1));
          else ch.inventory = [...ch.inventory, it].slice(0, 24);
        } else {
          if (ch.inventory.some((x) => x.id === it.id)) it.id = `${it.id}_${Date.now().toString(36).slice(-3)}`;
          ch.inventory = [...ch.inventory, it].slice(0, 24);
        }
        if (raw.equip && it.slot) equipItem(ch, it.id);
        pushLog(c, 'system', `${ch.name} gains ${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`, { kind: 'item' });
        items += 1;
        applied.push(op);
      } else if (op === 'item.upgrade') {
        if (items >= lim.items) { reject(op, 'item limit'); continue; }
        const ch = findChar(c, raw.characterId);
        if (!ch) { reject(op, 'missing character'); continue; }
        ch.inventory = Array.isArray(ch.inventory) ? ch.inventory : [];
        const matchKey = String(raw.itemId || raw.from || raw.match || raw.oldName || '').toLowerCase();
        let target = ch.inventory.find((x) => x && (x.id === raw.itemId || (matchKey && x.name.toLowerCase() === matchKey)));
        if (!target && matchKey) target = ch.inventory.find((x) => x && x.name.toLowerCase().includes(matchKey));
        if (!target && raw.slot && ch.equipment?.[raw.slot]) target = ch.inventory.find((x) => x.id === ch.equipment[raw.slot]);
        if (!target) { reject(op, 'item to upgrade not found'); continue; }
        const oldName = target.name;
        const upgraded = normalizeItem({
          ...target,
          ...(typeof raw.to === 'object' ? raw.to : {}),
          name: clean(raw.name || raw.newName || (typeof raw.to === 'string' ? raw.to : raw.to?.name) || target.name, 60),
          rarity: raw.rarity || raw.to?.rarity || (target.rarity === 'common' ? 'uncommon' : target.rarity === 'uncommon' ? 'rare' : 'epic'),
          description: raw.description || raw.to?.description || target.description,
          stats: raw.stats || raw.to?.stats || {
            ...target.stats,
            ...(target.type === 'weapon' ? { atkBonus: (target.stats?.atkBonus || 0) + 1, dmgBonus: (target.stats?.dmgBonus || 0) + 1 } : { acBonus: (target.stats?.acBonus || 0) + 1 }),
          },
          id: target.id,
        });
        Object.assign(target, upgraded);
        pushLog(c, 'system', `✦ ${ch.name} upgrades ${oldName} → ${target.name}!`, { kind: 'item' });
        items += 1;
        applied.push(op);
      } else if (op === 'item.remove') {
        if (items >= lim.items) { reject(op, 'item limit'); continue; }
        const ch = findChar(c, raw.characterId);
        const key = clean(typeof raw.item === 'object' ? (raw.item.id || raw.item.name || '') : (raw.itemId || raw.item || raw.name || ''), 60);
        if (!ch || !key) { reject(op, 'missing character or item'); continue; }
        const idx = (ch.inventory || []).findIndex((x) => x && (x.id === key || x.name.toLowerCase() === key.toLowerCase()));
        if (idx < 0) { reject(op, 'item not in inventory'); continue; }
        const removed = ch.inventory[idx];
        const eqSlot = isItemEquipped(ch, removed.id);
        if (eqSlot) unequipSlot(ch, eqSlot);
        ch.inventory.splice(idx, 1);
        pushLog(c, 'system', `${ch.name} loses ${removed.name}`, { kind: 'item' });
        items += 1;
        applied.push(op);
      } else if (op === 'item.equip') {
        const ch = findChar(c, raw.characterId);
        const key = clean(raw.itemId || raw.item || raw.name || '', 60);
        if (!ch || !key) { reject(op, 'missing character or item'); continue; }
        const r = equipItem(ch, key, raw.slot || null);
        if (!r.ok) { reject(op, r.error); continue; }
        pushLog(c, 'system', `${ch.name} equips ${r.item.name} (${r.slot}).`, { kind: 'item' });
        applied.push(op);
      } else if (op === 'xp.grant') {
        const amount = clamp(raw.amount, 0, lim.xp * Math.max(1, c.party[0]?.level || 1), 0);
        if (!amount) { reject(op, 'no xp'); continue; }
        pushLog(c, 'system', `The party gains ${amount} XP.`, { kind: 'xp' });
        grantPartyXp(c, amount);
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
          if (!spawned.length) { reject(op, 'no free space'); continue; }
          for (const u of spawned) events.push({ type: 'spawn', unit: u.id, name: u.name, x: u.x, y: u.y });
          pushLog(c, 'system', `${spawned.map((u) => u.name).join(', ')} enters the fray.`, { kind: 'combat' });
          applied.push(op);
        } else if (op === 'combat.alter') {
          const u = unitById(c.combat, raw.unitId) || c.combat.units.find((x) => x.name.toLowerCase() === clean(raw.unitName, 40).toLowerCase());
          if (!u) { reject(op, 'no such unit'); continue; }
          if (raw.name) u.name = clean(raw.name, 40);
          if (raw.hp != null) u.hp = clamp(raw.hp, 1, u.maxHp, u.hp);
          if (raw.ac != null) u.ac = clamp(raw.ac, 6, 22, u.ac);
          if (raw.sprite) u.sprite = clean(raw.sprite, 24);
          events.push({ type: 'alter', unit: u.id, name: u.name, hp: u.hp, ac: u.ac });
          applied.push(op);
        } else if (op === 'combat.terrain') {
          const cells = (Array.isArray(raw.cells) ? raw.cells : []).map((p) => ({
            x: Number(p.x),
            y: Number(p.y),
            tile: typeof p.tile === 'number' ? p.tile : TILE_NAME[String(p.tile || '').toLowerCase()],
          })).filter((p) => p.tile != null);
          const changed = setTiles(c.combat, cells);
          if (!changed.length) { reject(op, 'no valid cells'); continue; }
          events.push({ type: 'terrain', cells: changed });
          applied.push(op);
        } else if (op === 'combat.end') {
          const outcome = ['victory', 'fled', 'defeat'].includes(raw.outcome) ? raw.outcome : 'fled';
          forceEnd(c.combat, outcome);
          events.push({ type: 'combat_over', outcome });
          applied.push(op);
        } else if (op === 'combat.banner') {
          const text = clean(raw.text, 100);
          if (!text) { reject(op, 'missing text'); continue; }
          events.push({ type: 'banner', text });
          applied.push(op);
        } else {
          reject(op, 'unknown combat op');
        }
      } else {
        reject(op, 'unknown op');
      }
    } catch (err) {
      reject(op, err.message || 'failed');
    }
  }

  return { applied, rejected, events, encounter: startedEncounter };
}
