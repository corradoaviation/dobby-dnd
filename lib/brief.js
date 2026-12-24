// brief.js — compact campaign state for the DM. The server is the source of truth.

import { derivedStats, getEquippedItems, EQUIPMENT_SLOTS } from './rules-bridge.js';

function itemLabel(it) {
  if (!it) return '';
  if (typeof it === 'string') return it;
  const qty = it.quantity > 1 ? ` x${it.quantity}` : '';
  const st = it.stats && Object.keys(it.stats).length
    ? ' [' + Object.entries(it.stats).map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${k.replace(/Bonus$/, '')}`).join(', ') + ']'
    : '';
  return `${it.name}${qty}${st}`;
}

function line(ch) {
  const eff = derivedStats(ch).effective;
  const eq = getEquippedItems(ch);
  const worn = EQUIPMENT_SLOTS.filter((s) => eq[s]).map((s) => `${s}:${itemLabel(eq[s])}`).join(', ') || 'none';
  const eqIds = new Set(EQUIPMENT_SLOTS.map((s) => eq[s]?.id).filter(Boolean));
  const bag = (ch.inventory || []).filter((it) => it && !eqIds.has(it.id)).map(itemLabel).join(', ') || 'none';
  return `${ch.id}|${ch.name}|${ch.race} ${ch.class} L${ch.level}|HP ${ch.hp}/${eff.maxHp}|AC ${eff.ac}|ATK+${eff.atkBonus} DMG+${eff.dmgBonus}|${(ch.abilities || []).map((a) => a.name).join(', ')}|equipped: ${worn}|pack: ${bag}`;
}

export function stateBrief(c, extra = {}) {
  const party = (c.party || []).map(line).join('\n') || '(no heroes)';
  const log = (c.story?.log || [])
    .slice(-8)
    .map((e) => `${e.role.toUpperCase()}: ${String(e.text).slice(0, 280)}`)
    .join('\n');
  const npcs = (c.story?.npcs || []).map((n) => `${n.id}|${n.name}|${n.note || ''}`).join('\n') || '(none)';
  const quests = (c.story?.quests || []).map((q) => `${q.id}|${q.title}|${q.status || 'open'}|${q.note || ''}`).join('\n') || '(none)';
  let combat = 'none';
  if (c.combat) {
    combat = `"${c.combat.title}" round ${c.combat.round} over=${c.combat.over || 'no'}\n` +
      c.combat.units.map((u) => `${u.id}|${u.name}|${u.side}|hp ${u.hp}/${u.maxHp}|ac ${u.ac}|${u.alive ? 'alive' : 'down'} @${u.x},${u.y}`).join('\n');
  }
  const failed = (c.story?.recentFailedChecks || [])
    .slice(-4)
    .map((f) => `- ${f.skill.toUpperCase()} DC ${f.dc} in "${f.scene || '?'}" (DO NOT ask for this exact check again — advance the scene or raise stakes)`)
    .join('\n');
  const rejected = (extra.rejected || []).slice(0, 8).map((r) => `- ${r}`).join('\n');
  const undone = extra.undone ? `PLAYERS UNDID: ${extra.undone}` : '';
  return [
    '[DOBBY-DND v2 STATE BRIEF]',
    `CAMPAIGN: ${c.name} (${c.id}) version ${c.version || 1}`,
    `PHASE: ${c.phase}`,
    `PREMISE: ${c.story?.premise || '(not set)'}`,
    `SCENE: ${c.story?.scene?.title || '?'} @ ${c.story?.scene?.location || '?'}`,
    `TABLE MODE: ${c.settings?.liveEdits || 'sandbox'}`,
    `PARTY:\n${party}`,
    `NPCS:\n${npcs}`,
    `QUESTS:\n${quests}`,
    `FLAGS: ${JSON.stringify(c.story?.flags || {}).slice(0, 500)}`,
    `COMBAT:\n${combat}`,
    failed ? `RECENT FAILED CHECKS:\n${failed}` : '',
    `RECENT LOG:\n${log || '(nothing yet)'}`,
    rejected ? `REJECTED OPS LAST TURN:\n${rejected}` : '',
    undone,
    extra.recap ? `PREVIOUSLY:\n${extra.recap}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 7500);
}

export function recapFromLog(c) {
  return (c.story?.log || [])
    .slice(-12)
    .map((e) => `${e.role}: ${String(e.text).slice(0, 200)}`)
    .join('\n')
    .slice(0, 1800);
}
