// balance.mjs — Monte-Carlo the encounter clamps. No model calls.
//   node scripts/balance.mjs [fightsPerCell]
// Answers: with the shipped clamps, how often does a level-1 party win?

import * as R from '../public/js/rules.js';
import { balanceEncounter, tameCharacter } from '../lib/dm.js';

const N = Number(process.argv[2] || 150);

const RAW_HEROES = [
  {
    name: 'Fighter', race: 'Human', class: 'Fighter', stats: { str: 16, dex: 13, con: 14, int: 10, wis: 11, cha: 10 },
    maxHp: 14, ac: 16, speed: 6, hitDie: 10,
    abilities: [
      { name: 'Longsword', kind: 'melee', range: 1, attackBonus: 5, damage: '1d8+3', damageType: 'slashing', anim: 'slash' },
      { name: 'Heavy Swing', kind: 'melee', range: 1, attackBonus: 5, damage: '2d6+3', damageType: 'slashing', anim: 'slash_heavy', uses: 2 },
      { name: 'Second Wind', kind: 'heal', range: 0, targetType: 'self', effect: { heal: '1d10+2' }, uses: 1, anim: 'heal' },
    ],
  },
  {
    name: 'Wizard', race: 'Elf', class: 'Wizard', stats: { str: 8, dex: 14, con: 12, int: 17, wis: 12, cha: 10 },
    maxHp: 9, ac: 12, speed: 6, hitDie: 6,
    abilities: [
      { name: 'Fire Bolt', kind: 'spell', range: 8, attackBonus: 6, damage: '1d10', damageType: 'fire', anim: 'fire' },
      { name: 'Burning Hands', kind: 'spell', range: 4, aoe: { shape: 'cone', size: 3 }, save: { ability: 'dex', dc: 13, halfOnSuccess: true }, damage: '3d6', damageType: 'fire', anim: 'fire', uses: 2 },
    ],
  },
  {
    name: 'Cleric', race: 'Dwarf', class: 'Cleric', stats: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 12 },
    maxHp: 12, ac: 15, speed: 5, hitDie: 8,
    abilities: [
      { name: 'Mace', kind: 'melee', range: 1, attackBonus: 4, damage: '1d6+2', damageType: 'bludgeoning', anim: 'blunt' },
      { name: 'Cure Wounds', kind: 'heal', range: 1, targetType: 'ally', effect: { heal: '1d8+3' }, uses: 3, anim: 'heal' },
      { name: 'Bless', kind: 'buff', range: 6, targetType: 'ally', effect: { condition: 'blessed', duration: 3 }, uses: 2, anim: 'shield' },
    ],
  },
  {
    name: 'Rogue', race: 'Halfling', class: 'Rogue', stats: { str: 10, dex: 17, con: 12, int: 12, wis: 12, cha: 12 },
    maxHp: 11, ac: 14, speed: 7, hitDie: 8,
    abilities: [
      { name: 'Shortbow', kind: 'ranged', range: 8, attackBonus: 6, damage: '1d8+3', damageType: 'piercing', anim: 'arrow' },
      { name: 'Sneak Attack', kind: 'melee', range: 1, attackBonus: 6, damage: '2d6+3', damageType: 'piercing', anim: 'pierce', uses: 2 },
    ],
  },
];

const HEROES = RAW_HEROES.map((h, i) => tameCharacter(R.normalizeCharacter(h, i)));

const ENCOUNTERS = {
  goblins: {
    title: 'Goblin Ambush', theme: 'forest',
    enemies: [{ name: 'Goblin', count: 3, hp: 14, ac: 15, speed: 6, ai: 'melee', attack: { name: 'Scimitar', range: 1, bonus: 4, dice: '1d6+2', type: 'slashing' } }],
  },
  gnolls: {
    title: 'Gnoll Pack', theme: 'cave',
    enemies: [{
      name: 'Gnoll Marauder', count: 2, hp: 16, ac: 15, speed: 6, ai: 'melee',
      attack: { name: 'Jaw Claws', range: 1, bonus: 4, dice: '1d6+2', type: 'slashing' },
      abilities: [{ name: 'Rampage', kind: 'melee', range: 1, attackBonus: 4, damage: '2d4+2', damageType: 'slashing', uses: 2, anim: 'slash', targetType: 'enemy' }],
    }],
  },
  wraiths: {
    title: 'Salt Wraiths', theme: 'street',
    enemies: [{
      name: 'Salt Wraith', count: 3, hp: 12, ac: 14, speed: 5, ai: 'caster',
      attack: { name: 'Chilling Touch', range: 5, bonus: 4, dice: '1d8+2', type: 'necrotic', anim: 'curse' },
      abilities: [{ name: 'Hungry Wail', kind: 'spell', range: 6, aoe: { shape: 'radius', size: 2 }, save: { ability: 'wis', dc: 12, halfOnSuccess: true }, damage: '2d6', damageType: 'necrotic', uses: 1, anim: 'arcane', targetType: 'enemy' }],
    }],
  },
  ogre: {
    title: 'The Ogre', theme: 'lair',
    enemies: [
      { name: 'Ogre', count: 1, hp: 45, ac: 15, speed: 6, ai: 'boss', attack: { name: 'Greatclub', range: 1, bonus: 6, dice: '2d6+3', type: 'bludgeoning', anim: 'blunt' } },
      { name: 'Goblin', count: 1, hp: 12, ac: 13, speed: 6, ai: 'melee', attack: { name: 'Scimitar', range: 1, bonus: 4, dice: '1d6+2', type: 'slashing' } },
    ],
  },
  mixed: {
    title: 'Mixed Bag', theme: 'ruins',
    enemies: [
      { name: 'Goblin', count: 2, hp: 12, ac: 13, speed: 6, ai: 'melee', attack: { name: 'Scimitar', range: 1, bonus: 4, dice: '1d6+2', type: 'slashing' } },
      { name: 'Goblin Archer', count: 1, hp: 10, ac: 12, speed: 6, ai: 'ranged', attack: { name: 'Shortbow', range: 8, bonus: 4, dice: '1d6+1', type: 'piercing', anim: 'arrow' } },
      { name: 'Slime', count: 1, hp: 16, ac: 10, speed: 4, ai: 'melee', attack: { name: 'Pseudopod', range: 1, bonus: 3, dice: '1d6+1', type: 'acid', anim: 'blunt' } },
    ],
  },
};

function act(combat, u, rng) {
  const foes = R.livingUnits(combat, 'enemy');
  if (!foes.length) return;
  const allies = R.livingUnits(combat, 'party');
  const usable = (a) => a.usesLeft == null || a.usesLeft > 0;

  const heal = u.abilities.find((a) => a.kind === 'heal' && usable(a));
  if (heal) {
    const hurt = allies.filter((a) => a.hp / a.maxHp < 0.45).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
    if (hurt && R.chebyshev(u, hurt) <= (heal.range ?? 0) + 1) {
      if (R.applyAction(combat, { type: 'ability', unitId: u.id, abilityId: heal.id, targetId: hurt.id }, rng).ok) return;
    }
  }

  const tgt = foes.slice().sort((a, b) => R.chebyshev(u, a) - R.chebyshev(u, b))[0];
  const limit = u.abilities.find((a) => a.kind === 'limit' && (u.limit || 0) >= 100);
  const ab =
    limit ||
    u.abilities.find((a) => a.kind !== 'limit' && a.kind !== 'heal' && a.kind !== 'buff' && usable(a) && a.damage) ||
    u.abilities.find((a) => a.kind !== 'limit' && usable(a));
  if (ab) {
    const reach = (ab.range ?? 1) + (ab.aoe ? ab.aoe.size : 0);
    if (R.chebyshev(u, tgt) <= reach) {
      if (R.applyAction(combat, { type: 'ability', unitId: u.id, abilityId: ab.id, targetId: tgt.id, targetCell: { x: tgt.x, y: tgt.y } }, rng).ok) return;
    }
  }

  const map = R.reachable(combat, u);
  let best = null;
  for (const [k, info] of map) {
    const [x, y] = k.split(',').map(Number);
    const d = R.chebyshev({ x, y }, tgt);
    if (!best || d < best.d || (d === best.d && info.cost < best.cost)) best = { x, y, d, cost: info.cost };
  }
  if (best && R.applyAction(combat, { type: 'move', unitId: u.id, to: { x: best.x, y: best.y } }, rng).ok) return;
  R.applyAction(combat, { type: 'endTurn', unitId: u.id }, rng);
}

function fight(party, rawEnc, seed) {
  const rng = R.mulberry32(seed);
  const c = { party: JSON.parse(JSON.stringify(party)), stats: { encounters: 0 } };
  const enc = balanceEncounter(rawEnc, c);
  const combat = R.createCombat({ party: c.party, encounter: enc, seed, rng });
  let guard = 0;
  while (!combat.over && guard++ < 600) {
    const u = R.currentUnit(combat);
    if (!u) break;
    if (u.side === 'enemy') {
      R.runEnemyTurn(combat, rng);
      continue;
    }
    act(combat, u, rng);
    if (!combat.over && R.currentUnit(combat)?.id === u.id && (u.acted || u.moveLeft <= 0)) {
      R.applyAction(combat, { type: 'endTurn', unitId: u.id }, rng);
    }
  }
  return { outcome: combat.over || 'stalled', rounds: combat.round, foes: enc.enemies.reduce((s, e) => s + e.count, 0), hp: enc.enemies.reduce((s, e) => s + e.hp * e.count, 0) };
}

const sizes = [1, 2, 3, 4];
console.log(`fights per cell: ${N}\n`);
console.log('party  encounter   foes  foeHP   win%   avgRounds  (survivors avg HP%)');
for (const size of sizes) {
  const party = HEROES.slice(0, size);
  for (const [name, raw] of Object.entries(ENCOUNTERS)) {
    let wins = 0;
    let rounds = 0;
    let foes = 0;
    let hp = 0;
    for (let i = 0; i < N; i++) {
      const r = fight(party, raw, 1000 + i * 17 + size);
      if (r.outcome === 'victory') wins++;
      rounds += r.rounds;
      foes = r.foes;
      hp = r.hp;
    }
    console.log(
      `${size}      ${name.padEnd(10)} ${String(foes).padStart(3)}  ${String(hp).padStart(5)}  ${String(Math.round((wins / N) * 100)).padStart(4)}%  ${(rounds / N).toFixed(1).padStart(8)}`,
    );
  }
}
