// rules.js — shared rules engine (browser + Node). No DOM, no imports.
//
// Everything that decides an outcome lives here so the server is authoritative
// and the client only renders. The renderer consumes the `events` array that
// every mutation returns; each event maps to one animation.
//
// GRID: 8-neighbour movement, diagonals cost 1.5x, no corner-cutting through walls.
// RANGE: Chebyshev distance. No line-of-sight (deliberate simplification).
// TURN:  D&D-style initiative order + one move pool + one action per turn,
//        plus a Final-Fantasy-style Limit gauge that unlocks a Limit Break.

export const RULES_VERSION = 4;

// ───────────────────────────── dice ─────────────────────────────

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DICE_RE = /^\s*(\d*)d(\d+)\s*([+-]\s*\d+)?\s*$/i;

export function parseDice(expr) {
  if (typeof expr === 'number') return { count: 0, sides: 0, bonus: expr };
  const m = String(expr || '1d6').match(DICE_RE);
  if (!m) {
    const n = parseInt(expr, 10);
    return { count: 0, sides: 0, bonus: Number.isFinite(n) ? n : 0 };
  }
  return {
    count: m[1] === '' ? 1 : parseInt(m[1], 10),
    sides: parseInt(m[2], 10),
    bonus: m[3] ? parseInt(m[3].replace(/\s+/g, ''), 10) : 0,
  };
}

/** Roll "2d6+3". `crit` doubles the dice count (D&D crit rule). */
export function rollDice(expr, rng = Math.random, crit = false) {
  const p = parseDice(expr);
  const rolls = [];
  const count = crit ? p.count * 2 : p.count;
  for (let i = 0; i < count; i++) rolls.push(1 + Math.floor(rng() * p.sides));
  const total = rolls.reduce((a, b) => a + b, 0) + p.bonus;
  return { expr: String(expr), rolls, bonus: p.bonus, total: Math.max(0, total), crit };
}

export function d20(rng = Math.random, opts = {}) {
  const a = 1 + Math.floor(rng() * 20);
  if (opts.advantage || opts.disadvantage) {
    const b = 1 + Math.floor(rng() * 20);
    const natural = opts.advantage ? Math.max(a, b) : Math.min(a, b);
    return { natural, rolls: [a, b], adv: !!opts.advantage, dis: !!opts.disadvantage };
  }
  return { natural: a, rolls: [a] };
}

export function abilityMod(score) {
  return Math.floor(((Number(score) || 10) - 10) / 2);
}

export function proficiencyBonus(level) {
  return 2 + Math.floor((Math.max(1, level || 1) - 1) / 4);
}

// ───────────────────────────── tiles ─────────────────────────────

export const TILE = { FLOOR: 0, WALL: 1, ROUGH: 2, HAZARD: 3, WATER: 4, PIT: 5 };
export const TILE_NAME = ['floor', 'wall', 'rough', 'hazard', 'water', 'pit'];
export const TILE_COST = [1, Infinity, 2, 1, 2, Infinity];

export const THEMES = ['forest', 'cave', 'ruins', 'crypt', 'tavern', 'ship', 'temple', 'swamp', 'street', 'lair'];

// ─────────────────────────── conditions ───────────────────────────

export const CONDITIONS = {
  poisoned: { label: 'Poisoned', icon: '☠', tick: '1d4', tickType: 'poison', attack: -1 },
  burning: { label: 'Burning', icon: '🔥', tick: '1d6', tickType: 'fire' },
  blinded: { label: 'Blinded', icon: '🙈', attack: -4 },
  slowed: { label: 'Slowed', icon: '🐌', speedMult: 0.5 },
  stunned: { label: 'Stunned', icon: '💫', skipTurn: true },
  prone: { label: 'Prone', icon: '⬇', attackAgainst: 2 },
  guarded: { label: 'Guarding', icon: '🛡', ac: 2 },
  blessed: { label: 'Blessed', icon: '✨', attack: 1, save: 1 },
  haste: { label: 'Hastened', icon: '💨', speedBonus: 2, attack: 1 },
  weakened: { label: 'Weakened', icon: '💔', damageMult: 0.5 },
  frightened: { label: 'Frightened', icon: '😱', attack: -2 },
};

export function condInfo(name) {
  return CONDITIONS[name] || { label: name, icon: '•' };
}

function condSum(unit, key) {
  let v = 0;
  for (const c of unit.conditions || []) {
    const info = CONDITIONS[c.name];
    if (info && typeof info[key] === 'number') v += info[key];
  }
  return v;
}

export function hasCond(unit, name) {
  return (unit.conditions || []).some((c) => c.name === name);
}

export function addCondition(unit, name, duration) {
  if (!CONDITIONS[name]) return false;
  unit.conditions = unit.conditions || [];
  const ex = unit.conditions.find((c) => c.name === name);
  if (ex) ex.duration = Math.max(ex.duration, duration);
  else unit.conditions.push({ name, duration: Math.max(1, duration | 0) });
  if (name === 'guarded') unit.guarded = true;
  return true;
}

export function removeCondition(unit, name) {
  unit.conditions = (unit.conditions || []).filter((c) => c.name !== name);
  if (name === 'guarded') unit.guarded = false;
}

export function unitAC(unit) {
  // 'guarded' already contributes +2 through condSum; don't count it twice.
  let ac = (unit.ac || 10) + condSum(unit, 'ac');
  for (const b of unit.acBuffs || []) ac += b.ac;
  return ac;
}

export function unitSpeed(unit) {
  let s = unit.speed || 6;
  for (const c of unit.conditions || []) {
    const info = CONDITIONS[c.name];
    if (info?.speedMult) s = Math.floor(s * info.speedMult);
    if (info?.speedBonus) s += info.speedBonus;
  }
  return Math.max(1, s);
}

// ───────────────────────── map generation ─────────────────────────

function blankTiles(w, h, fill = TILE.FLOOR) {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
}

function scatter(tiles, rng, tile, count, opts = {}) {
  const h = tiles.length;
  const w = tiles[0].length;
  let placed = 0;
  let guard = 0;
  while (placed < count && guard++ < count * 30) {
    const x = 1 + Math.floor(rng() * (w - 2));
    const y = 1 + Math.floor(rng() * (h - 2));
    if (opts.avoid && opts.avoid(x, y)) continue;
    if (tiles[y][x] !== TILE.FLOOR) continue;
    tiles[y][x] = tile;
    placed++;
  }
}

/** Deterministic, always-playable map from a theme + seed. */
export function generateMap(theme, seed, w = 16, h = 11) {
  const rng = mulberry32(seed || 1);
  const t = blankTiles(w, h);
  const mid = (x) => x > 3 && x < w - 4; // keep spawn columns clear
  switch (theme) {
    case 'forest':
      scatter(t, rng, TILE.WALL, Math.floor(w * h * 0.09), { avoid: (x) => !mid(x) });
      scatter(t, rng, TILE.ROUGH, Math.floor(w * h * 0.12), { avoid: (x) => !mid(x) });
      break;
    case 'cave':
      scatter(t, rng, TILE.WALL, Math.floor(w * h * 0.16), { avoid: (x) => !mid(x) });
      scatter(t, rng, TILE.ROUGH, Math.floor(w * h * 0.1), { avoid: (x) => !mid(x) });
      scatter(t, rng, TILE.PIT, 2, { avoid: (x) => !mid(x) });
      break;
    case 'ruins': {
      for (let y = 2; y < h - 2; y += 3) {
        for (let x = 4; x < w - 4; x++) {
          if (rng() < 0.55) t[y][x] = TILE.WALL;
        }
      }
      scatter(t, rng, TILE.ROUGH, Math.floor(w * h * 0.08));
      break;
    }
    case 'crypt': {
      for (let x = 4; x < w - 4; x += 3) {
        for (let y = 1; y < h - 1; y++) if (rng() < 0.6) t[y][x] = TILE.WALL;
      }
      scatter(t, rng, TILE.HAZARD, 3, { avoid: (x) => !mid(x) });
      break;
    }
    case 'tavern':
      scatter(t, rng, TILE.ROUGH, Math.floor(w * h * 0.12), { avoid: (x) => !mid(x) });
      scatter(t, rng, TILE.WALL, 3, { avoid: (x) => !mid(x) });
      break;
    case 'ship':
      for (let y = 0; y < h; y++) {
        t[y][0] = TILE.WALL;
        t[y][w - 1] = TILE.WALL;
      }
      for (let x = 5; x < w - 5; x += 4) t[Math.floor(h / 2)][x] = TILE.WALL;
      scatter(t, rng, TILE.ROUGH, 4, { avoid: (x) => !mid(x) });
      break;
    case 'temple':
      for (let y = 2; y < h - 1; y += 3) {
        for (let x = 5; x < w - 4; x += 3) t[y][x] = TILE.WALL;
      }
      scatter(t, rng, TILE.HAZARD, 2, { avoid: (x) => !mid(x) });
      break;
    case 'swamp':
      scatter(t, rng, TILE.WATER, Math.floor(w * h * 0.16), { avoid: (x) => !mid(x) });
      scatter(t, rng, TILE.WALL, Math.floor(w * h * 0.05), { avoid: (x) => !mid(x) });
      break;
    case 'street':
      scatter(t, rng, TILE.WALL, Math.floor(w * h * 0.07), { avoid: (x) => !mid(x) });
      scatter(t, rng, TILE.ROUGH, Math.floor(w * h * 0.06), { avoid: (x) => !mid(x) });
      break;
    case 'lair':
    default: {
      const cx = Math.floor(w / 2);
      const cy = Math.floor(h / 2);
      for (const [dx, dy] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
        const x = cx + dx;
        const y = cy + dy;
        if (y > 0 && y < h - 1 && x > 0 && x < w - 1) t[y][x] = TILE.WALL;
      }
      scatter(t, rng, TILE.HAZARD, 3, { avoid: (x, y) => !mid(x) || Math.abs(y - cy) > 2 });
      break;
    }
  }
  // guarantee a walkable band so nobody is walled in
  for (let x = 1; x < w - 1; x++) {
    if (t[Math.floor(h / 2)][x] === TILE.WALL) t[Math.floor(h / 2)][x] = TILE.FLOOR;
  }
  return t;
}

// ───────────────────────── unit construction ─────────────────────────

function clamp(n, lo, hi, dflt) {
  const v = Number(n);
  if (!Number.isFinite(v)) return dflt;
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

const ABILITY_ANIMS = ['slash', 'slash_heavy', 'pierce', 'blunt', 'arrow', 'fire', 'ice', 'lightning', 'arcane', 'heal', 'shield', 'curse', 'smite'];
const ABILITY_KINDS = ['melee', 'ranged', 'spell', 'heal', 'buff', 'debuff', 'skill', 'limit'];

/** Normalise one ability from the DM (or a hand-written sheet) into engine shape. */
export function normalizeAbility(raw, idx = 0) {
  const a = raw && typeof raw === 'object' ? raw : {};
  let kind = ABILITY_KINDS.includes(a.kind) ? a.kind : 'melee';
  const name = String(a.name || `Ability ${idx + 1}`).slice(0, 60);
  const out = {
    id: a.id || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${idx}`,
    name,
    kind,
    desc: String(a.desc || '').slice(0, 300),
    range: clamp(a.range, 0, 20, kind === 'melee' ? 1 : 6),
    attackBonus: a.attackBonus == null ? null : clamp(a.attackBonus, -2, 15, 3),
    damage: a.damage ? String(a.damage).slice(0, 24) : null,
    damageType: String(a.damageType || 'slashing').slice(0, 20),
    save: null,
    aoe: null,
    effect: null,
    uses: a.uses == null ? null : clamp(a.uses, 1, 9, 3),
    recharge: ['rest', 'encounter', 'turn'].includes(a.recharge) ? a.recharge : 'encounter',
    usesLeft: null,
    anim: ABILITY_ANIMS.includes(a.anim) ? a.anim : kind === 'spell' ? 'arcane' : kind === 'ranged' ? 'arrow' : kind === 'heal' ? 'heal' : 'slash',
    targetType: ['enemy', 'ally', 'self', 'cell', 'any'].includes(a.targetType) ? a.targetType : kind === 'heal' || kind === 'buff' ? 'ally' : 'enemy',
  };
  if (a.save && typeof a.save === 'object') {
    out.save = {
      ability: ['str', 'dex', 'con', 'int', 'wis', 'cha'].includes(a.save.ability) ? a.save.ability : 'dex',
      dc: clamp(a.save.dc, 8, 22, 13),
      halfOnSuccess: a.save.halfOnSuccess !== false,
    };
  }
  if (a.aoe && typeof a.aoe === 'object' && a.aoe.shape && a.aoe.shape !== 'none') {
    out.aoe = {
      shape: ['radius', 'line', 'cone'].includes(a.aoe.shape) ? a.aoe.shape : 'radius',
      size: clamp(a.aoe.size, 1, 6, 2),
    };
  }
  if (a.effect && typeof a.effect === 'object') {
    const e = a.effect;
    out.effect = {
      condition: CONDITIONS[e.condition] ? e.condition : null,
      duration: clamp(e.duration, 1, 10, 2),
      heal: e.heal ? String(e.heal).slice(0, 24) : null,
      ac: e.ac == null ? 0 : clamp(e.ac, -5, 5, 0),
    };
    if (!out.effect.condition && !out.effect.heal && !out.effect.ac) out.effect = null;
  }
  if (kind === 'heal' && !out.effect?.heal && !out.damage) out.damage = '1d8';
  if (kind === 'limit') out.uses = null;
  out.usesLeft = out.uses;
  return out;
}

function avgDamage(expr) {
  const p = parseDice(expr);
  return p.sides ? p.count * ((p.sides + 1) / 2) + (p.bonus || 0) : 0;
}

/**
 * Every hero needs something to do every turn. Guarantee one damaging ability
 * that never runs out: if all attacks are limited, the weakest becomes at-will;
 * if there is no attack at all, add a plain one.
 */
export function ensureAtWill(abilities, stats = {}, level = 1) {
  const attacks = abilities.filter((a) => a.damage && a.kind !== 'limit' && a.kind !== 'heal' && a.kind !== 'buff');
  if (attacks.length && attacks.some((a) => a.uses == null)) return abilities;
  if (attacks.length) {
    const weakest = attacks.slice().sort((a, b) => avgDamage(a.damage) - avgDamage(b.damage))[0];
    weakest.uses = null;
    weakest.usesLeft = null;
    return abilities;
  }
  const mod = Math.max(abilityMod(stats.str), abilityMod(stats.dex));
  abilities.unshift(
    normalizeAbility(
      {
        name: 'Strike',
        kind: 'melee',
        range: 1,
        attackBonus: proficiencyBonus(level) + mod,
        damage: `1d6+${Math.max(0, mod)}`,
        damageType: 'bludgeoning',
        anim: 'blunt',
        targetType: 'enemy',
        desc: 'A plain, honest hit. Always available.',
      },
      abilities.length,
    ),
  );
  return abilities;
}

export function normalizeCharacter(raw, idx = 0) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const stats = {};
  for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
    stats[k] = clamp(c.stats?.[k], 6, 20, 12);
  }
  const level = clamp(c.level, 1, 20, 1);
  const conMod = abilityMod(stats.con);
  const hitDie = clamp(c.hitDie, 6, 12, 8);
  const maxHp = clamp(c.maxHp ?? c.hp, 4, 200, Math.max(6, hitDie + conMod + 4));
  const abilities = (Array.isArray(c.abilities) ? c.abilities : []).slice(0, 8).map(normalizeAbility);
  if (!abilities.some((a) => a.kind === 'limit')) {
    abilities.push(
      normalizeAbility(
        {
          name: c.limitName || 'Desperate Gambit',
          kind: 'limit',
          range: 3,
          attackBonus: 6,
          damage: `2d${hitDie}+${Math.max(2, conMod + 3)}`,
          damageType: 'force',
          anim: 'smite',
          targetType: 'enemy',
          aoe: { shape: 'radius', size: 1 },
          desc: 'Limit Break — unleashed when the gauge is full.',
        },
        abilities.length,
      ),
    );
  }
  ensureAtWill(abilities, stats, level);
  return {
    id: c.id || `ch_${Date.now().toString(36)}_${idx}_${Math.floor(Math.random() * 1e6).toString(36)}`,
    name: String(c.name || 'Unnamed Hero').slice(0, 40),
    race: String(c.race || 'Unknown').slice(0, 30),
    class: String(c.class || 'Adventurer').slice(0, 40),
    level,
    stats,
    maxHp,
    hp: clamp(c.hp ?? maxHp, 1, maxHp, maxHp),
    ac: clamp(c.ac, 8, 24, 12),
    speed: clamp(c.speed, 4, 12, 6),
    hitDie,
    abilities,
    inventory: (Array.isArray(c.inventory) ? c.inventory : []).slice(0, 12).map((s) => String(s).slice(0, 60)),
    bio: String(c.bio || '').slice(0, 600),
    portrait: c.portrait && typeof c.portrait === 'object' ? c.portrait : {},
    xp: clamp(c.xp, 0, 99999, 0),
  };
}

const ENEMY_DEFAULTS = {
  melee: { hp: 12, ac: 12, speed: 6, attack: { name: 'Claw', range: 1, bonus: 3, dice: '1d6+1', type: 'slashing' } },
  ranged: { hp: 10, ac: 12, speed: 6, attack: { name: 'Sling', range: 8, bonus: 3, dice: '1d6+1', type: 'bludgeoning' } },
  caster: { hp: 11, ac: 11, speed: 5, attack: { name: 'Hex Bolt', range: 7, bonus: 4, dice: '1d8+2', type: 'necrotic' } },
  boss: { hp: 45, ac: 15, speed: 6, attack: { name: 'Crushing Blow', range: 1, bonus: 6, dice: '2d6+3', type: 'bludgeoning' } },
};

export function normalizeEnemy(spec, idx = 0) {
  const e = spec && typeof spec === 'object' ? spec : {};
  const ai = ['melee', 'ranged', 'caster', 'boss'].includes(e.ai) ? e.ai : 'melee';
  const d = ENEMY_DEFAULTS[ai];
  const atk = e.attack && typeof e.attack === 'object' ? e.attack : {};
  const abilities = (Array.isArray(e.abilities) ? e.abilities : []).slice(0, 5).map((a, i) => {
    const n = normalizeAbility(a, i);
    if (ai === 'caster' && n.kind === 'melee') n.kind = 'spell';
    return n;
  });
  return {
    name: String(e.name || 'Foe').slice(0, 40),
    count: clamp(e.count, 1, 6, 1),
    hp: clamp(e.hp, 4, 400, d.hp),
    ac: clamp(e.ac, 6, 22, d.ac),
    speed: clamp(e.speed, 3, 12, d.speed),
    ai,
    blockChance: clamp(e.blockChance, 0, 60, ai === 'melee' && rngish(idx) ? 15 : 0),
    isBoss: ai === 'boss' || !!e.isBoss,
    attack: {
      name: String(atk.name || d.attack.name).slice(0, 40),
      range: clamp(atk.range, 1, 15, d.attack.range),
      bonus: clamp(atk.bonus, -1, 12, d.attack.bonus),
      dice: String(atk.dice || d.attack.dice).slice(0, 20),
      type: String(atk.type || d.attack.type).slice(0, 20),
      anim: ABILITY_ANIMS.includes(atk.anim) ? atk.anim : ai === 'ranged' ? 'arrow' : ai === 'caster' ? 'arcane' : 'slash',
    },
    abilities,
    sprite: String(e.sprite || guessSprite(e.name, ai)).slice(0, 24),
    xp: clamp(e.xp, 5, 2000, ai === 'boss' ? 250 : 40),
    stats: e.stats && typeof e.stats === 'object' ? e.stats : { dex: 12, con: 12, wis: 10 },
  };
}

// deterministic tiny helper so enemy blockChance isn't random per call
function rngish(i) {
  return (i * 7919) % 3 === 0;
}

function guessSprite(name, ai) {
  const n = String(name || '').toLowerCase();
  const table = [
    ['goblin', 'goblin'], ['kobold', 'kobold'], ['skeleton', 'skeleton'], ['bone', 'skeleton'],
    ['wolf', 'wolf'], ['hound', 'wolf'], ['bandit', 'bandit'], ['thief', 'bandit'], ['rogue', 'bandit'],
    ['cultist', 'cultist'], ['acolyte', 'cultist'], ['wraith', 'wraith'], ['ghost', 'wraith'], ['specter', 'wraith'],
    ['ogre', 'ogre'], ['troll', 'ogre'], ['giant', 'ogre'], ['knight', 'knight'], ['guard', 'knight'],
    ['spider', 'spider'], ['slime', 'slime'], ['ooze', 'slime'], ['imp', 'imp'], ['demon', 'imp'],
    ['drake', 'drake'], ['dragon', 'drake'], ['wyrm', 'drake'], ['lich', 'lich'], ['mage', 'lich'],
  ];
  for (const [k, v] of table) if (n.includes(k)) return v;
  return ai === 'boss' ? 'boss' : ai === 'caster' ? 'cultist' : ai === 'ranged' ? 'bandit' : 'goblin';
}

/** Turn an encounter spec (from the DM) into a ready-to-run combat state. */
export function createCombat({ party, encounter, seed, rng = Math.random }) {
  const enc = encounter && typeof encounter === 'object' ? encounter : {};
  const theme = THEMES.includes(enc.theme) ? enc.theme : 'forest';
  const w = clamp(enc.map?.w, 10, 22, 16);
  const h = clamp(enc.map?.h, 8, 16, 11);
  const tiles = generateMap(theme, seed ?? 1, w, h);
  const units = [];

  const freeCell = (x, y) =>
    tiles[y] && tiles[y][x] !== TILE.WALL && tiles[y][x] !== TILE.PIT && !units.some((u) => u.x === x && u.y === y);

  // party spawns on the left
  const partyList = (party || []).slice(0, 4);
  partyList.forEach((ch, i) => {
    const y = clamp(Math.floor((h / (partyList.length + 1)) * (i + 1)), 1, h - 2);
    let placed = null;
    for (let dx = 0; dx < 4 && !placed; dx++) {
      for (const dy of [0, 1, -1, 2, -2]) {
        const yy = y + dy;
        if (yy > 0 && yy < h - 1 && freeCell(1 + dx, yy)) { placed = { x: 1 + dx, y: yy }; break; }
      }
    }
    if (!placed) placed = { x: 1, y: 1 + i };
    const unit = unitFromCharacter(ch, placed, i);
    if (partyList.length === 1) {
      // Lone Wolf: one hero against the world gets a small edge.
      unit.maxHp += 4;
      unit.hp = Math.min(unit.maxHp, unit.hp + 4);
      unit.ac += 1;
      unit.loneWolf = true;
    }
    units.push(unit);
  });

  // enemies on the right
  const specs = (Array.isArray(enc.enemies) ? enc.enemies : []).slice(0, 6).map(normalizeEnemy);
  if (!specs.length) specs.push(normalizeEnemy({ name: 'Stray Bandit', ai: 'melee' }, 0));
  let ei = 0;
  for (const spec of specs) {
    for (let c = 0; c < spec.count; c++) {
      const y = clamp(Math.floor((h / (spec.count + 1)) * (c + 1)) + ((ei % 3) - 1), 1, h - 2);
      let placed = null;
      for (let dx = 0; dx < 5 && !placed; dx++) {
        for (const dy of [0, 1, -1, 2, -2, 3, -3]) {
          const yy = y + dy;
          if (yy > 0 && yy < h - 1 && freeCell(w - 2 - dx, yy)) { placed = { x: w - 2 - dx, y: yy }; break; }
        }
      }
      if (!placed) placed = { x: w - 2, y: 1 + (ei % (h - 2)) };
      units.push(unitFromEnemy(spec, placed, c));
      ei++;
    }
  }

  for (const u of units) {
    const dex = abilityMod(u.stats?.dex ?? 12);
    u.init = d20(rng).natural + dex;
  }
  const order = units.slice().sort((a, b) => b.init - a.init || (a.side === 'party' ? -1 : 1)).map((u) => u.id);

  const combat = {
    theme,
    title: String(enc.title || 'Skirmish').slice(0, 80),
    w,
    h,
    tiles,
    units,
    order,
    turn: 0,
    round: 1,
    over: null,
    log: [],
    seed: seed ?? 1,
    intro: String(enc.intro || '').slice(0, 800),
    reward: {
      xp: clamp(enc.reward?.xp, 0, 5000, 100),
      loot: (Array.isArray(enc.reward?.loot) ? enc.reward.loot : []).slice(0, 6).map((s) => String(s).slice(0, 60)),
    },
  };
  beginTurn(combat, rng);
  return combat;
}

function unitFromCharacter(ch, pos, i) {
  const abilities = (ch.abilities || []).map((a, k) => normalizeAbility(a, k));
  return {
    id: `p${i}_${ch.id}`,
    chId: ch.id,
    side: 'party',
    name: ch.name,
    x: pos.x,
    y: pos.y,
    hp: ch.hp ?? ch.maxHp,
    maxHp: ch.maxHp,
    ac: ch.ac,
    speed: ch.speed,
    stats: ch.stats || {},
    abilities,
    conditions: [],
    limit: 0,
    guarded: false,
    moveLeft: 0,
    acted: false,
    alive: true,
    ai: null,
    blockChance: 0,
    isBoss: false,
    sprite: ch.portrait?.sprite || 'hero',
    portrait: ch.portrait || {},
    xp: 0,
  };
}

function unitFromEnemy(spec, pos, i) {
  const abilities = (spec.abilities || []).map((a, k) => {
    const n = normalizeAbility(a, k);
    n.uses = n.uses == null ? 2 : n.uses;
    n.usesLeft = n.uses;
    n.recharge = 'encounter';
    return n;
  });
  const basic = normalizeAbility(
    { name: spec.attack.name, kind: spec.attack.range > 1 ? 'ranged' : 'melee', range: spec.attack.range, attackBonus: spec.attack.bonus, damage: spec.attack.dice, damageType: spec.attack.type, anim: spec.attack.anim, targetType: 'enemy' },
    99,
  );
  basic.id = 'basic';
  basic.uses = null;
  basic.usesLeft = null;
  return {
    id: `e${i}_${Math.floor(Math.random() * 1e6).toString(36)}`,
    chId: null,
    side: 'enemy',
    name: spec.count > 1 ? `${spec.name} ${String.fromCharCode(65 + (i % 26))}` : spec.name,
    x: pos.x,
    y: pos.y,
    hp: spec.hp,
    maxHp: spec.hp,
    ac: spec.ac,
    speed: spec.speed,
    stats: spec.stats || { dex: 12, con: 12, wis: 10 },
    abilities: [basic, ...abilities],
    conditions: [],
    limit: 0,
    guarded: false,
    moveLeft: 0,
    acted: false,
    alive: true,
    ai: spec.ai,
    blockChance: spec.blockChance,
    isBoss: spec.isBoss,
    sprite: spec.sprite,
    portrait: { sprite: spec.sprite },
    xp: spec.xp,
  };
}

// ─────────────────────────── turn flow ───────────────────────────

export function unitById(combat, id) {
  return combat.units.find((u) => u.id === id) || null;
}

function freeCellOn(combat, x, y) {
  return combat.tiles[y] && combat.tiles[y][x] !== TILE.WALL && combat.tiles[y][x] !== TILE.PIT && !combat.units.some((u) => u.alive && u.x === x && u.y === y);
}

/** Drop extra foes onto the right side of an ongoing fight. */
export function spawnEnemies(combat, spec, count = 1) {
  const enemy = normalizeEnemy(spec, combat.units.length);
  const spawned = [];
  const n = Math.max(1, Math.min(4, Number(count) || 1));
  for (let i = 0; i < n; i++) {
    let placed = null;
    for (let dx = 0; dx < 6 && !placed; dx++) {
      for (let y = 1; y < combat.h - 1 && !placed; y++) {
        const x = combat.w - 2 - dx;
        if (freeCellOn(combat, x, y)) placed = { x, y };
      }
    }
    if (!placed) placed = { x: combat.w - 2, y: 1 + (i % Math.max(1, combat.h - 2)) };
    const unit = unitFromEnemy({ ...enemy, count: n }, placed, combat.units.length + i);
    const dex = abilityMod(unit.stats?.dex ?? 12);
    unit.init = 10 + dex;
    combat.units.push(unit);
    const insertAt = Math.min(combat.order.length, (combat.turn || 0) + 1 + spawned.length);
    combat.order.splice(insertAt, 0, unit.id);
    spawned.push(unit);
  }
  return spawned;
}

export function setTiles(combat, cells) {
  for (const cell of cells || []) {
    if (!combat.tiles[cell.y] || combat.tiles[cell.y][cell.x] == null) continue;
    combat.tiles[cell.y][cell.x] = cell.tile;
  }
}

export function forceEnd(combat, outcome = 'fled') {
  combat.over = outcome;
  return combat;
}

export function currentUnit(combat) {
  return unitById(combat, combat.order[combat.turn]) || null;
}

function livingUnits(combat, side) {
  return combat.units.filter((u) => u.alive && (!side || u.side === side));
}

function beginTurn(combat, rng) {
  const u = currentUnit(combat);
  if (!u) return;
  u.moveLeft = unitSpeed(u);
  u.acted = false;
  u.guarded = false;
  removeCondition(u, 'guarded');
  const ev = [{ type: 'turn_start', unit: u.id, round: combat.round }];

  // start-of-turn damage ticks
  for (const c of [...(u.conditions || [])]) {
    const info = CONDITIONS[c.name];
    if (info?.tick) {
      const r = rollDice(info.tick, rng);
      applyDamage(combat, u, r.total, info.tickType, ev, { dot: true });
    }
  }
  return ev;
}

function endTurn(combat, rng, events) {
  const u = currentUnit(combat);
  if (u) {
    for (const c of [...(u.conditions || [])]) {
      c.duration -= 1;
      if (c.duration <= 0) {
        removeCondition(u, c.name);
        events.push({ type: 'condition_end', unit: u.id, condition: c.name });
      }
    }
    if (u.acBuffs?.length) {
      for (const b of u.acBuffs) b.duration -= 1;
      const expired = u.acBuffs.filter((b) => b.duration <= 0);
      u.acBuffs = u.acBuffs.filter((b) => b.duration > 0);
      for (const b of expired) events.push({ type: 'buff_end', unit: u.id, ac: b.ac });
    }
    if (u.abilities) for (const a of u.abilities) if (a.recharge === 'turn') a.usesLeft = a.uses;
  }
  // advance to next living unit
  let guard = 0;
  do {
    combat.turn += 1;
    if (combat.turn >= combat.order.length) {
      combat.turn = 0;
      combat.round += 1;
      events.push({ type: 'round_start', round: combat.round });
    }
    guard++;
  } while (!currentUnit(combat)?.alive && guard < combat.order.length + 2);

  if (!checkEnd(combat, events)) {
    const t = beginTurn(combat, rng);
    if (t) events.push(...t);
  }
  return events;
}

function checkEnd(combat, events) {
  const party = livingUnits(combat, 'party');
  const enemies = livingUnits(combat, 'enemy');
  if (!enemies.length) {
    combat.over = 'victory';
    events.push({ type: 'combat_end', outcome: 'victory', reward: combat.reward });
    return true;
  }
  if (!party.length) {
    combat.over = 'defeat';
    events.push({ type: 'combat_end', outcome: 'defeat' });
    return true;
  }
  return false;
}

function applyDamage(combat, target, amount, dmgType, events, opts = {}) {
  if (!target.alive) return 0;
  let dmg = Math.max(0, Math.round(amount));
  if (condSum(target, 'damageMult')) dmg = Math.floor(dmg * (1 - Math.min(0.9, condSum(target, 'damageMult'))));
  if (target.guarded && !opts.dot) dmg = Math.floor(dmg / 2);
  target.hp = Math.max(0, target.hp - dmg);
  events.push({ type: 'damage', target: target.id, amount: dmg, damageType: dmgType, hp: target.hp, crit: !!opts.crit, dot: !!opts.dot });
  if (target.side === 'party') target.limit = Math.min(100, (target.limit || 0) + Math.round(dmg * 2));
  if (target.hp <= 0) {
    target.alive = false;
    events.push({ type: 'death', unit: target.id });
  }
  return dmg;
}

function applyHeal(combat, target, amount, events) {
  if (!target.alive) return 0;
  const heal = Math.max(0, Math.round(amount));
  target.hp = Math.min(target.maxHp, target.hp + heal);
  events.push({ type: 'heal', target: target.id, amount: heal, hp: target.hp });
  return heal;
}

// ─────────────────────────── movement ───────────────────────────

export function reachable(combat, unit) {
  const out = new Map();
  if (!unit || !unit.alive) return out;
  const start = `${unit.x},${unit.y}`;
  out.set(start, { cost: 0, prev: null });
  const queue = [{ x: unit.x, y: unit.y, cost: 0 }];
  const max = unit.moveLeft;
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= combat.w || ny >= combat.h) continue;
        const tile = combat.tiles[ny][nx];
        const base = TILE_COST[tile];
        if (!Number.isFinite(base)) continue;
        if (dx && dy) {
          // no corner cutting
          const a = combat.tiles[cur.y][nx];
          const b = combat.tiles[ny][cur.x];
          if (!Number.isFinite(TILE_COST[a]) || !Number.isFinite(TILE_COST[b])) continue;
        }
        if (combat.units.some((u) => u.alive && u.x === nx && u.y === ny)) continue;
        const cost = cur.cost + (dx && dy ? base * 1.5 : base);
        if (cost > max + 0.001) continue;
        const key = `${nx},${ny}`;
        const known = out.get(key);
        if (!known || cost < known.cost - 0.001) {
          out.set(key, { cost, prev: `${cur.x},${cur.y}` });
          queue.push({ x: nx, y: ny, cost });
        }
      }
    }
  }
  out.delete(start);
  return out;
}

export function pathTo(combat, unit, to) {
  const map = reachable(combat, unit);
  let key = `${to.x},${to.y}`;
  if (!map.has(key)) return null;
  const path = [];
  let cur = key;
  while (cur && map.has(cur)) {
    const [x, y] = cur.split(',').map(Number);
    path.unshift({ x, y });
    cur = map.get(cur).prev;
  }
  path.unshift({ x: unit.x, y: unit.y });
  return { path, cost: map.get(key).cost };
}

export function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

// ───────────────────────── ability resolution ─────────────────────────

function targetsFor(combat, caster, ability, targetId, targetCell) {
  const out = [];
  const T = targetId ? unitById(combat, targetId) : null;
  const center = targetCell || (T ? { x: T.x, y: T.y } : { x: caster.x, y: caster.y });
  if (!ability.aoe) return T ? [T] : ability.targetType === 'self' ? [caster] : [];
  const r = ability.aoe.size;
  for (const u of combat.units) {
    if (!u.alive) continue;
    const d = chebyshev(u, center);
    if (ability.aoe.shape === 'radius' && d <= r) out.push(u);
    else if (ability.aoe.shape === 'line') {
      const dx = Math.sign(center.x - caster.x);
      const dy = Math.sign(center.y - caster.y);
      for (let i = 1; i <= r; i++) {
        if (u.x === caster.x + dx * i && u.y === caster.y + dy * i) out.push(u);
      }
    } else if (ability.aoe.shape === 'cone' && d <= r && (u.x - caster.x) * (center.x - caster.x) >= 0 && (u.y - caster.y) * (center.y - caster.y) >= 0) {
      out.push(u);
    }
  }
  return out;
}

function saveRoll(target, ability, rng) {
  const mod = abilityMod(target.stats?.[ability.save.ability] ?? 10) + condSum(target, 'save');
  const r = d20(rng);
  return { natural: r.natural, total: r.natural + mod, success: r.natural + mod >= ability.save.dc };
}

/**
 * Apply one player/enemy action. Returns {ok, events, error}.
 * action: {type:'move'|'ability'|'guard'|'endTurn'|'flee', unitId, ...}
 */
export function applyAction(combat, action, rng = Math.random) {
  const events = [];
  if (combat.over) return { ok: false, error: 'combat is over', events };
  const actor = unitById(combat, action.unitId);
  if (!actor || !actor.alive) return { ok: false, error: 'no such unit', events };
  if (currentUnit(combat)?.id !== actor.id) return { ok: false, error: 'not your turn', events };
  if (hasCond(actor, 'stunned') && action.type !== 'endTurn') return { ok: false, error: 'stunned', events };

  if (action.type === 'move') {
    const p = pathTo(combat, actor, action.to);
    if (!p) return { ok: false, error: 'unreachable', events };
    actor.x = action.to.x;
    actor.y = action.to.y;
    actor.moveLeft = Math.max(0, actor.moveLeft - p.cost);
    events.push({ type: 'move', unit: actor.id, path: p.path });
    const tile = combat.tiles[actor.y][actor.x];
    if (tile === TILE.HAZARD) {
      const r = rollDice('1d4', rng);
      applyDamage(combat, actor, r.total, 'fire', events, { dot: true });
    }
    checkEnd(combat, events);
    return { ok: true, events };
  }

  if (action.type === 'guard') {
    if (actor.acted) return { ok: false, error: 'already acted', events };
    addCondition(actor, 'guarded', 1);
    actor.acted = true;
    events.push({ type: 'guard', unit: actor.id });
    return { ok: true, events };
  }

  if (action.type === 'endTurn') {
    endTurn(combat, rng, events);
    return { ok: true, events };
  }

  if (action.type === 'flee') {
    if (rng() < 0.5) {
      combat.over = 'fled';
      events.push({ type: 'combat_end', outcome: 'fled' });
    } else {
      events.push({ type: 'flee_failed', unit: actor.id });
      endTurn(combat, rng, events);
    }
    return { ok: true, events };
  }

  if (action.type === 'ability') {
    if (actor.acted) return { ok: false, error: 'already acted', events };
    const ability = (actor.abilities || []).find((a) => a.id === action.abilityId || a.name === action.abilityId);
    if (!ability) return { ok: false, error: 'no such ability', events };
    if (ability.kind === 'limit' && (actor.limit || 0) < 100) return { ok: false, error: 'limit gauge not full', events };
    if (ability.usesLeft != null && ability.usesLeft <= 0) return { ok: false, error: 'no uses left', events };

    const targets = targetsFor(combat, actor, ability, action.targetId, action.targetCell);
    if (!targets.length && ability.targetType !== 'self' && ability.targetType !== 'cell') {
      return { ok: false, error: 'no target in range', events };
    }
    const center = action.targetCell || (action.targetId ? unitById(combat, action.targetId) : actor);
    if (center && ability.range != null && chebyshev(actor, center) > ability.range + (ability.aoe ? ability.aoe.size : 0)) {
      return { ok: false, error: 'out of range', events };
    }

    if (ability.kind === 'limit') actor.limit = 0;
    if (ability.usesLeft != null) ability.usesLeft -= 1;
    actor.acted = true;

    events.push({ type: 'cast', unit: actor.id, ability: ability.name, anim: ability.anim, kind: ability.kind, targets: targets.map((t) => t.id), aoe: ability.aoe, center: center ? { x: center.x, y: center.y } : null });

    for (const t of targets) {
      if (!t.alive) continue;
      const friendly = ability.kind === 'heal' || ability.kind === 'buff';
      if (friendly && t.side !== actor.side) continue;
      if (!friendly && t.side === actor.side && ability.kind !== 'skill') continue;

      if (ability.kind === 'heal' || (ability.effect?.heal && ability.targetType === 'ally')) {
        const r = rollDice(ability.effect?.heal || ability.damage || '1d8', rng);
        applyHeal(combat, t, r.total, events);
        continue;
      }

      let hit = true;
      let crit = false;
      let rollInfo = null;
      if (ability.attackBonus != null) {
        const r = d20(rng);
        const bonus = ability.attackBonus + condSum(actor, 'attack') + (condSum(t, 'attackAgainst') || 0);
        const total = r.natural + bonus;
        crit = r.natural === 20;
        hit = crit || (r.natural !== 1 && total >= unitAC(t));
        rollInfo = { natural: r.natural, bonus, total, ac: unitAC(t), crit, hit };
        events.push({ type: 'attack_roll', attacker: actor.id, target: t.id, ...rollInfo });
      } else if (ability.save) {
        const s = saveRoll(t, ability, rng);
        hit = !s.success;
        events.push({ type: 'save', target: t.id, ability: ability.save.ability, dc: ability.save.dc, natural: s.natural, total: s.total, success: s.success });
        if (s.success && !ability.save.halfOnSuccess) continue;
      }

      if (!hit) {
        events.push({ type: 'miss', attacker: actor.id, target: t.id });
        continue;
      }

      if (ability.damage) {
        let dmg = rollDice(ability.damage, rng, crit).total;
        if (condSum(actor, 'damageMult')) dmg = Math.floor(dmg * (1 - Math.min(0.9, condSum(actor, 'damageMult'))));
        // enemy/hero block chance
        if (t.blockChance && rng() * 100 < t.blockChance && !crit) {
          dmg = Math.floor(dmg / 2);
          events.push({ type: 'block', target: t.id });
        }
        const dealt = applyDamage(combat, t, dmg, ability.damageType, events, { crit });
        // a Limit Break spends the gauge; it must not refill itself
        if (actor.side === 'party' && ability.kind !== 'limit') actor.limit = Math.min(100, (actor.limit || 0) + Math.round(dealt * 1.5));
      }

      if (ability.effect?.condition && t.alive) {
        if (ability.save && !hit) continue;
        if (addCondition(t, ability.effect.condition, ability.effect.duration)) {
          events.push({ type: 'condition', target: t.id, condition: ability.effect.condition, duration: ability.effect.duration });
        }
      }
      if (ability.effect?.ac && t.alive) {
        const dur = Math.max(1, ability.effect.duration || 2);
        t.acBuffs = t.acBuffs || [];
        t.acBuffs.push({ ac: ability.effect.ac, duration: dur });
        events.push({ type: 'buff', target: t.id, ac: ability.effect.ac, duration: dur });
      }
    }

    checkEnd(combat, events);
    return { ok: true, events };
  }

  return { ok: false, error: 'unknown action', events };
}

// ─────────────────────────── enemy AI ───────────────────────────

/** Run the whole enemy turn (movement + action). Returns events. */
export function runEnemyTurn(combat, rng = Math.random) {
  const events = [];
  const u = currentUnit(combat);
  if (!u || u.side !== 'enemy' || combat.over) return events;

  if (hasCond(u, 'stunned')) {
    events.push({ type: 'skip', unit: u.id, reason: 'stunned' });
    endTurn(combat, rng, events);
    return events;
  }

  const foes = livingUnits(combat, 'party');
  if (!foes.length) return events;

  // choose ability: prefer a special with uses, else basic
  const specials = (u.abilities || []).filter((a) => a.id !== 'basic' && (a.usesLeft == null || a.usesLeft > 0));
  let ability = null;
  if (specials.length && rng() < 0.55) ability = specials[Math.floor(rng() * specials.length)];
  if (!ability) ability = u.abilities.find((a) => a.id === 'basic') || u.abilities[0];

  // pick target: nearest, with a bias toward the weakest
  const scored = foes.map((f) => ({ f, s: chebyshev(u, f) * 2 + (f.hp / f.maxHp) * 4 + rng() * 2 }));
  scored.sort((a, b) => a.s - b.s);
  const target = scored[0].f;

  // move toward a cell within range (or just closer, if nothing is in reach this turn)
  const want = Math.max(1, ability.range || 1);
  const map = reachable(combat, u);
  const ranged = u.ai === 'ranged' || u.ai === 'caster';
  const curD = chebyshev(u, target);
  let best = null;
  for (const [key, info] of map) {
    const [x, y] = key.split(',').map(Number);
    const d = chebyshev({ x, y }, target);
    const score = d <= want ? 10 + (ranged ? d * 0.1 : -d * 0.1) - info.cost * 0.05 : -d - info.cost * 0.01;
    if (!best || score > best.score) best = { x, y, score, cost: info.cost };
  }
  // shooters that already have the target in range hold their ground instead of kiting
  if (ranged && curD <= want) best = null;
  if (best && (best.x !== u.x || best.y !== u.y)) {
    const p = pathTo(combat, u, { x: best.x, y: best.y });
    if (p) {
      u.x = best.x;
      u.y = best.y;
      u.moveLeft = Math.max(0, u.moveLeft - p.cost);
      events.push({ type: 'move', unit: u.id, path: p.path });
    }
  }

  const res = applyAction(
    combat,
    { type: 'ability', unitId: u.id, abilityId: ability.id, targetId: target.id, targetCell: { x: target.x, y: target.y } },
    rng,
  );
  events.push(...res.events);

  if (!combat.over) {
    // sometimes guard instead of ending immediately (gives the block animation play)
    if (!u.acted && rng() < 0.2) {
      const g = applyAction(combat, { type: 'guard', unitId: u.id }, rng);
      events.push(...g.events);
    }
    const end = applyAction(combat, { type: 'endTurn', unitId: u.id }, rng);
    events.push(...end.events);
  }
  return events;
}

/** Convenience: run enemy turns until it's a party member's turn again. */
export function runUntilPartyTurn(combat, rng = Math.random, maxTurns = 12) {
  const events = [];
  let guard = 0;
  while (!combat.over && guard++ < maxTurns) {
    const u = currentUnit(combat);
    if (!u || u.side === 'party') break;
    events.push(...runEnemyTurn(combat, rng));
  }
  return events;
}

// ─────────────────────────── skill checks ───────────────────────────

export function rollCheck(character, skill, dc, rng = Math.random) {
  const map = {
    athletics: 'str', acrobatics: 'dex', stealth: 'dex', sleight: 'dex',
    arcana: 'int', history: 'int', investigation: 'int', nature: 'int', religion: 'int',
    insight: 'wis', perception: 'wis', survival: 'wis', medicine: 'wis',
    deception: 'cha', intimidation: 'cha', performance: 'cha', persuasion: 'cha',
  };
  const stat = map[String(skill || '').toLowerCase()] || 'wis';
  const m = abilityMod(character.stats?.[stat] ?? 10);
  const r = d20(rng);
  return {
    skill,
    stat,
    natural: r.natural,
    mod: m,
    total: r.natural + m,
    dc: Number(dc) || 10,
    success: r.natural + m >= (Number(dc) || 10),
    crit: r.natural === 20,
    fumble: r.natural === 1,
  };
}

export { livingUnits };
