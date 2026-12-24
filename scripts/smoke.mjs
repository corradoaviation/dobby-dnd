// smoke.mjs — end-to-end API smoke test against a running server.
//   node scripts/smoke.mjs            (BASE=http://127.0.0.1:8788 by default)
// Creates a throwaway campaign, plays it with a dumb auto-player, then deletes it.

const BASE = process.env.BASE || 'http://127.0.0.1:8788';
const R = await import('../public/js/rules.js');

const j = async (method, path, body) => {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data, ms: Date.now() - t0 };
};
const log = (...a) => console.log(...a);
const cut = (s, n = 320) => String(s || '').replace(/\s+/g, ' ').slice(0, n);

let id = null;
let importedId = null;
const fails = [];
const check = (name, cond, extra = '') => {
  log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails.push(name);
};

async function playCombat(cid, maxTurns = 60) {
  const types = {};
  const tally = (evs) => {
    for (const ev of evs || []) types[ev.type] = (types[ev.type] || 0) + 1;
  };
  for (let t = 0; t < maxTurns; t++) {
    const g = await j('GET', `/api/campaigns/${cid}`);
    const cb = g.data?.campaign?.combat;
    if (!cb) return { ended: 'no-combat', types };
    if (cb.over) {
      const e = await j('POST', `/api/campaigns/${cid}/combat/end`);
      tally(e.data?.campaign ? [] : []);
      return { ended: cb.over, aftermath: e.data?.aftermath, status: e.status, campaign: e.data?.campaign, types };
    }
    const u = R.currentUnit(cb);
    if (!u || u.side !== 'party') continue;
    const foes = cb.units.filter((x) => x.alive && x.side === 'enemy');
    if (!foes.length) continue;
    const tgt = foes.sort((a, b) => R.chebyshev(u, a) - R.chebyshev(u, b))[0];
    const usable = (a) => a.kind !== 'limit' && (a.usesLeft == null || a.usesLeft > 0);
    const ab =
      u.abilities.find((a) => a.kind === 'limit' && (u.limit || 0) >= 100) ||
      u.abilities.find((a) => usable(a) && a.kind !== 'heal' && a.kind !== 'buff' && a.attackBonus != null && a.damage) ||
      u.abilities.find((a) => usable(a) && a.kind !== 'heal' && a.kind !== 'buff' && a.damage) ||
      u.abilities.find(usable) ||
      null;
    let action;
    if (u.acted || !ab) {
      action = { type: 'endTurn', unitId: u.id };
    } else if (R.chebyshev(u, tgt) <= (ab.range ?? 1) + (ab.aoe ? ab.aoe.size : 0)) {
      action = { type: 'ability', unitId: u.id, abilityId: ab.id, targetId: tgt.id, targetCell: { x: tgt.x, y: tgt.y } };
    } else {
      const map = R.reachable(cb, u);
      let best = null;
      for (const [k, info] of map) {
        const [x, y] = k.split(',').map(Number);
        const d = R.chebyshev({ x, y }, tgt);
        if (!best || d < best.d || (d === best.d && info.cost < best.cost)) best = { x, y, d, cost: info.cost };
      }
      action = best ? { type: 'move', unitId: u.id, to: { x: best.x, y: best.y } } : { type: 'endTurn', unitId: u.id };
    }
    const res = await j('POST', `/api/campaigns/${cid}/action`, { action });
    tally(res.data?.events);
    if (res.status !== 200) {
      log('   action rejected:', res.status, JSON.stringify(res.data?.error));
      const end = await j('POST', `/api/campaigns/${cid}/action`, { action: { type: 'endTurn', unitId: u.id } });
      tally(end.data?.events);
      continue;
    }
    if (action.type === 'ability' && !res.data?.combatOver) {
      const end = await j('POST', `/api/campaigns/${cid}/action`, { action: { type: 'endTurn', unitId: u.id } });
      tally(end.data?.events);
    }
  }
  return { ended: 'max-turns', types };
}

try {
  let r = await j('POST', '/api/campaigns', { name: 'Smoke Test' });
  id = r.data?.campaign?.id;
  check('create campaign', r.status === 201 && !!id, id);

  r = await j('POST', `/api/campaigns/${id}/character`, {
    description: 'a tired blacksmith who fights with a hammer and refuses to let anyone die on his watch',
  });
  const ch = r.data?.character;
  check('character generated', r.status === 200 && !!ch, `${r.ms}ms ${ch?.name} — ${ch?.race} ${ch?.class} HP${ch?.maxHp} AC${ch?.ac}`);
  log('   abilities:', (ch?.abilities || []).map((a) => `${a.name}[${a.kind}${a.damage ? ' ' + a.damage : ''}]`).join(', '));
  log('   bio:', cut(ch?.bio, 200));
  check('character has a limit break', (ch?.abilities || []).some((a) => a.kind === 'limit'));
  check(
    'character has an at-will attack',
    (ch?.abilities || []).some((a) => a.damage && a.uses == null && a.kind !== 'limit' && a.kind !== 'heal' && a.kind !== 'buff'),
    (ch?.abilities || []).map((a) => `${a.name}${a.uses == null ? ' (at-will)' : ` (${a.uses}x)`}`).join(', '),
  );

  r = await j('POST', `/api/campaigns/${id}/party`, { character: ch });
  check('character saved to party', r.status === 201 && r.data?.campaign?.party?.length === 1);

  r = await j('POST', `/api/campaigns/${id}/start`, { hint: 'something weird and low-magic' });
  const c1 = r.data?.campaign;
  check('campaign started', r.status === 200 && c1?.phase === 'play', `${r.ms}ms`);
  log('   premise:', cut(c1?.story?.premise, 260));
  log('   scene:', c1?.story?.scene?.title, '@', c1?.story?.scene?.location);
  log('   narration:', cut(c1?.story?.scene?.narration));
  log('   choices:', JSON.stringify(c1?.story?.choices));
  check('no encounter on opening beat', !c1?.combat, 'the opening scene is story, not a fight');

  r = await j('POST', `/api/campaigns/${id}/chat`, { text: 'I shoulder the nearest door open, hammer ready, and look for a fight.' });
  const c2 = r.data?.campaign;
  check('chat turn', r.status === 200, `${r.ms}ms`);
  log('   narration:', cut(c2?.story?.scene?.narration));
  log('   pendingCheck:', JSON.stringify(c2?.story?.pendingCheck));
  log('   combat started:', !!c2?.combat, c2?.combat ? `${c2.combat.title} (${c2.combat.theme}) vs ${c2.combat.units.filter((u) => u.side === 'enemy').map((u) => u.name).join(', ')}` : '');

  // if a check is pending, roll it
  if (c2?.story?.pendingCheck && !c2.combat) {
    r = await j('POST', `/api/campaigns/${id}/check`, {});
    check('skill check rolled + narrated', r.status === 200 && !!r.data?.check, `${r.ms}ms ${JSON.stringify(r.data?.check)}`);
    log('   narration:', cut(r.data?.campaign?.story?.scene?.narration));
  }

  // push until a fight happens
  let combatStarted = !!c2?.combat;
  for (let i = 0; i < 3 && !combatStarted; i++) {
    r = await j('POST', `/api/campaigns/${id}/chat`, {
      text: ['I walk straight at the nearest threat and attack it.', 'I pick a fight with whatever is guarding the way forward.', 'I start swinging. Something has to be here.'][i],
    });
    combatStarted = !!r.data?.campaign?.combat;
    log(`   push ${i + 1}: ${r.status} ${r.ms}ms combat=${combatStarted}`, cut(r.data?.campaign?.story?.scene?.narration, 200));
    if (r.status !== 200) break;
  }

  let combatResult = null;
  if (combatStarted) {
    const cb = (await j('GET', `/api/campaigns/${id}`)).data.campaign.combat;
    check('combat map generated', Array.isArray(cb.tiles) && cb.units.length >= 2, `${cb.w}x${cb.h} ${cb.theme}, ${cb.units.length} units, order ${cb.order.length}`);
    combatResult = await playCombat(id);
    log('   event types:', JSON.stringify(combatResult.types));
    check('combat resolved', ['victory', 'defeat', 'fled'].includes(combatResult.ended), combatResult.ended);
    if (combatResult.aftermath) log('   aftermath:', JSON.stringify(combatResult.aftermath).slice(0, 400));
    const after = combatResult.campaign;
    check('combat cleared from save', !!after && !after.combat);
    log('   party after:', (after?.party || []).map((p) => `${p.name} L${p.level} HP${p.hp}/${p.maxHp} XP${p.xp}`).join(' | '));
    log('   stats:', JSON.stringify(after?.stats));
  } else {
    check('combat eventually triggered', false, 'DM never started a fight in 4 turns');
  }


  // ── RPG Systems Checks: starter gear, equip/unequip, combat Item, level-up, streaming, legacy migration ──
  const curCamp = (await j('GET', `/api/campaigns/${id}`)).data?.campaign;
  const hero = curCamp?.party?.[0];
  check('starter gear equipped on creation', !!hero?.equipment?.weapon && !!hero?.equipment?.body, `weapon=${hero?.equipment?.weapon} body=${hero?.equipment?.body}`);

  // Unequip weapon -> atkBonus drops, re-equip -> atkBonus returns
  if (hero?.equipment?.weapon) {
    const wId = hero.equipment.weapon;
    const beforeAtk = R.derivedStats(hero).effective.atkBonus;
    const ueq = await j('POST', `/api/campaigns/${id}/heroes/${hero.id}/equip`, { slot: 'weapon', unequip: true });
    check('unequip weapon API', ueq.status === 200 && !ueq.data?.hero?.equipment?.weapon, `atk ${beforeAtk} -> ${ueq.data?.derived?.effective?.atkBonus}`);
    const eq = await j('POST', `/api/campaigns/${id}/heroes/${hero.id}/equip`, { itemId: wId, slot: 'weapon' });
    check('equip weapon API restores stats', eq.status === 200 && eq.data?.hero?.equipment?.weapon === wId && eq.data?.derived?.effective?.atkBonus === beforeAtk);
  }

  // Test out-of-combat consumable use (Healing Potion)
  const potion = (hero?.inventory || []).find((it) => it.type === 'consumable');
  if (potion) {
    const qtyBefore = potion.quantity || 1;
    const uRes = await j('POST', `/api/campaigns/${id}/heroes/${hero.id}/use-item`, { itemId: potion.id });
    const afterPot = (uRes.data?.hero?.inventory || []).find((it) => it.id === potion.id);
    const qtyAfter = afterPot ? afterPot.quantity : 0;
    check('use-item out of combat', uRes.status === 200 && qtyAfter === qtyBefore - 1, `qty ${qtyBefore} -> ${qtyAfter}`);
  }

  // Test legacy save migration via /api/import
  const legacySave = {
    name: 'Legacy Migration Check',
    phase: 'play',
    party: [{
      id: 'ch_legacy_renn',
      name: 'Renn',
      race: 'Human',
      class: 'Rogue',
      level: 1,
      xp: 350,
      maxHp: 12,
      hp: 12,
      ac: 13,
      speed: 6,
      stats: { str: 10, dex: 16, con: 12, int: 12, wis: 10, cha: 12 },
      inventory: ['Rusty Dagger', 'Brass Coin Purse', 'Wine Stained Map', 'Healing Potion'],
      abilities: [{ name: 'Dagger', kind: 'melee', range: 1, attackBonus: 5, damage: '1d6+3', damageType: 'piercing', anim: 'pierce' }],
      pendingLevelUp: { level: 2, choices: R.buildLevelUpChoices({ name: 'Renn', class: 'Rogue', level: 2 }) },
    }],
    story: { premise: 'Legacy test', scene: { title: 'Den', location: 'Alley', narration: 'Hi' }, choices: [], log: [], flags: {} },
  };
  const legRes = await j('POST', '/api/import', { campaign: legacySave });
  const legId = legRes.data?.campaign?.id;
  const legHero = legRes.data?.campaign?.party?.[0];
  const legDagger = (legHero?.inventory || []).find((it) => it.name === 'Rusty Dagger');
  const legPot = (legHero?.inventory || []).find((it) => it.name === 'Healing Potion');
  check('legacy save string items migrated', legRes.status === 201 && legDagger?.slot === 'weapon' && legPot?.type === 'consumable', JSON.stringify((legHero?.inventory || []).map((i) => `${i.name}:${i.type}/${i.slot}`)));

  // Test FF-style Level-Up choice API on legacy hero
  if (legId && legHero) {
    const luRes = await j('POST', `/api/campaigns/${legId}/heroes/${legHero.id}/levelup`, { choiceId: 'vitality' });
    check('levelup choice API applies upgrade', luRes.status === 200 && !luRes.data?.hero?.pendingLevelUp && luRes.data?.hero?.maxHp === 18 && luRes.data?.hero?.ac === 14);
    // Test combat Item action directly in rules engine
    const cbTest = R.createCombat({ party: [luRes.data.hero], encounter: { title: 'Pot Test', theme: 'cave', enemies: [{ name: 'Rat', count: 1, hp: 10, ac: 10, speed: 5, ai: 'melee' }] }, seed: 42 });
    const pUnit = cbTest.units.find((u) => u.side === 'party');
    cbTest.order = [pUnit.id, ...cbTest.order.filter((x) => x !== pUnit.id)];
    cbTest.turn = 0;
    pUnit.hp = 5;
    pUnit.acted = false;
    const potInCb = pUnit.items.find((it) => it.type === 'consumable');
    const cbAct = R.applyAction(cbTest, { type: 'item', unitId: pUnit.id, itemId: potInCb.id, targetId: pUnit.id });
    check('combat Item action heals hero', cbAct.ok && pUnit.hp > 5 && cbAct.events.some((e) => e.type === 'heal'), `hp 5 -> ${pUnit.hp}`);
    await j('DELETE', `/api/campaigns/${legId}`).catch(() => {});
  }

  // Test SSE streaming endpoint
  const tStream = Date.now();
  const sRes = await fetch(`${BASE}/api/campaigns/${id}/chat/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'I check the shadows and catch my breath.' }),
  });
  const sText = await sRes.text();
  const streamMs = Date.now() - tStream;
  check('SSE /chat/stream emits token + done events', sRes.status === 200 && sText.includes('event: token') && sText.includes('event: done'), `${streamMs}ms`);

  // export + import round trip
  r = await j('GET', `/api/campaigns/${id}/export`);
  const exported = r.data;
  check('export', r.status === 200 && exported?.id === id);
  r = await j('POST', '/api/import', { campaign: exported });
  importedId = r.data?.campaign?.id;
  check('import', r.status === 201 && importedId && importedId !== id, importedId);
  check('import kept the party', (r.data?.campaign?.party || []).length === (exported?.party || []).length);

  // resume: state survives a fresh GET
  r = await j('GET', `/api/campaigns/${id}?since=0`);
  check('resume (GET by id)', r.status === 200 && r.data?.campaign?.id === id);
  const v = r.data.campaign.version;
  r = await j('GET', `/api/campaigns/${id}?since=${v}`);
  check('poll unchanged → 204', r.status === 204);
} catch (err) {
  console.error('SMOKE CRASHED:', err);
  fails.push('crash: ' + err.message);
} finally {
  for (const cid of [id, importedId]) {
    if (cid) await j('DELETE', `/api/campaigns/${cid}`).catch(() => {});
  }
  log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALL CHECKS PASSED');
  process.exit(fails.length ? 1 : 0);
}
