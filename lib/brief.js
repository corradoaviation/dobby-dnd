// brief.js — compact campaign state for the OpenClaw DM. The server is the source of truth.

function line(ch) {
  return `${ch.id}|${ch.name}|${ch.race} ${ch.class} L${ch.level}|HP ${ch.hp}/${ch.maxHp}|AC ${ch.ac}|${(ch.abilities || []).map((a) => a.name).join(', ')}|items: ${(ch.inventory || []).join(', ') || 'none'}`;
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
  const rejected = (extra.rejected || []).slice(0, 8).map((r) => `- ${r}`).join('\n');
  const undone = extra.undone ? `PLAYERS UNDID: ${extra.undone}` : '';
  return [
    '[DOBBY-DND v1 STATE BRIEF]',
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
    `RECENT LOG:\n${log || '(nothing yet)'}`,
    rejected ? `REJECTED OPS LAST TURN:\n${rejected}` : '',
    undone,
    extra.recap ? `PREVIOUSLY:\n${extra.recap}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 7000);
}

export function recapFromLog(c) {
  return (c.story?.log || [])
    .slice(-12)
    .map((e) => `${e.role}: ${String(e.text).slice(0, 200)}`)
    .join('\n')
    .slice(0, 1800);
}
