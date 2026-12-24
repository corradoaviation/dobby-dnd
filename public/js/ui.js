// ui.js — DOM panels. Everything is built with text nodes; nothing user-supplied is ever innerHTML'd.

import { paintPortrait } from './portrait.js';
import { condInfo, unitAC } from './rules.js';

const STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const kid of kids.flat(3)) {
    if (kid == null || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function abilityMeta(a) {
  const bits = [];
  if (a.damage) bits.push(`${a.damage} ${a.damageType || ''}`.trim());
  if (a.attackBonus != null) bits.push(`+${a.attackBonus} to hit`);
  if (a.save) bits.push(`${String(a.save.ability).toUpperCase()} save DC ${a.save.dc}`);
  if (a.effect?.heal) bits.push(`heals ${a.effect.heal}`);
  if (a.effect?.condition) bits.push(condInfo(a.effect.condition).label);
  if (a.effect?.ac) bits.push(`${a.effect.ac > 0 ? '+' : ''}${a.effect.ac} AC`);
  if (a.aoe) bits.push(`${a.aoe.shape} ${a.aoe.size}`);
  bits.push(a.range === 0 ? 'self' : `range ${a.range}`);
  return bits.join(' · ');
}

function abilityRow(a) {
  const extra = a.kind === 'limit' ? 'Limit Break' : a.uses ? `${a.uses}× per ${a.recharge}` : '';
  return h(
    'div',
    { class: 'ability-item' },
    h('b', {}, a.name),
    a.desc ? h('div', {}, a.desc) : null,
    h('div', { class: 'meta' }, [abilityMeta(a), extra].filter(Boolean).join(' · ')),
  );
}

// ───────────────────────── campaigns ─────────────────────────

export function renderCampaignList(root, campaigns, handlers) {
  root.replaceChildren();
  if (!campaigns.length) {
    root.append(h('p', { class: 'muted' }, 'No campaigns yet. Name one and hit “New campaign”.'));
    return;
  }
  for (const c of campaigns) {
    const party = (c.party || []).map((p) => `${p.name} (${p.class} ${p.level})`).join(', ') || 'no heroes yet';
    const when = c.updatedAt ? new Date(c.updatedAt).toLocaleString() : '';
    root.append(
      h(
        'div',
        { class: 'camp-card' },
        h(
          'div',
          {},
          h('h3', {}, c.name),
          h('div', { class: 'meta' }, `${c.scene || 'not started'} · ${party}`),
          h('div', { class: 'meta' }, `${when} · ${c.encounters || 0} battle${c.encounters === 1 ? '' : 's'}`),
        ),
        h(
          'div',
          { class: 'actions' },
          c.inCombat ? h('span', { class: 'badge fight' }, 'in battle') : c.phase === 'creation' ? h('span', { class: 'badge new' }, 'new') : null,
          h('button', { class: 'primary', onclick: () => handlers.resume(c.id) }, 'Resume'),
          h('button', { onclick: () => handlers.exportSave(c.id) }, 'Export'),
          h('button', { class: 'danger', onclick: () => handlers.remove(c.id, c.name) }, 'Delete'),
        ),
      ),
    );
  }
}

// ───────────────────────── creation ─────────────────────────

export function renderPreview(root, ch, handlers) {
  root.replaceChildren();
  if (!ch) return;
  const canvas = h('canvas', { class: 'portrait', width: 96, height: 96 });
  root.append(
    h(
      'div',
      { class: 'sheet' },
      h(
        'div',
        { class: 'sheet-head' },
        canvas,
        h(
          'div',
          {},
          h('h3', {}, ch.name),
          h('div', { class: 'muted' }, `${ch.race} ${ch.class} · level ${ch.level}`),
          h('div', { class: 'muted small' }, `HP ${ch.maxHp} · AC ${ch.ac} · speed ${ch.speed}`),
        ),
      ),
      ch.bio ? h('p', {}, ch.bio) : null,
      h(
        'div',
        { class: 'stat-row' },
        STATS.map((k) => h('div', { class: 'stat' }, h('b', {}, String(ch.stats?.[k] ?? 10)), h('span', {}, k))),
      ),
      h('div', { class: 'ability-list' }, (ch.abilities || []).map(abilityRow)),
      ch.inventory?.length ? h('p', { class: 'muted small' }, `Carries: ${ch.inventory.join(', ')}`) : null,
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'primary', onclick: handlers.accept }, 'Keep this hero'),
        h('button', { onclick: handlers.reroll }, 'Roll again'),
        h('button', { class: 'danger', onclick: handlers.discard }, 'Discard'),
      ),
    ),
  );
  paintPortrait(canvas, { portrait: ch.portrait, side: 'party' });
}

export function renderRoster(root, party, handlers) {
  root.replaceChildren();
  if (!party.length) {
    root.append(h('p', { class: 'muted' }, 'Nobody yet. Summon a hero.'));
    return;
  }
  for (const p of party) {
    const canvas = h('canvas', { class: 'portrait', width: 44, height: 44 });
    root.append(
      h(
        'div',
        { class: 'roster-item' },
        canvas,
        h('div', {}, h('div', {}, p.name), h('div', { class: 'muted small' }, `${p.race} ${p.class} · HP ${p.maxHp} · AC ${p.ac}`)),
        h('button', { class: 'danger', onclick: () => handlers.remove(p.id, p.name) }, 'Remove'),
      ),
    );
    paintPortrait(canvas, { portrait: p.portrait, side: 'party' });
  }
  if (party.length >= 4) root.append(h('p', { class: 'muted small' }, 'Party is full (4 heroes).'));
}

// ───────────────────────── story ─────────────────────────

function entryNode(e) {
  const kind = e.meta?.kind ? ` ${e.meta.kind}` : '';
  return h('div', { class: `entry ${e.role}${kind}${e.meta?.retconned ? ' retconned' : ''}` }, e.text);
}

export function renderScene(root, campaign) {
  const s = campaign.story || {};
  root.replaceChildren(
    h('div', { class: 'title' }, s.scene?.title || 'The Beginning'),
    s.scene?.location ? h('div', { class: 'where' }, s.scene.location) : null,
    s.premise ? h('div', { class: 'premise' }, s.premise) : null,
  );
}

export function renderLog(root, campaign) {
  const nearBottom = root.scrollHeight - root.scrollTop - root.clientHeight < 120;
  root.replaceChildren(...(campaign.story?.log || []).map(entryNode));
  if (nearBottom) root.scrollTop = root.scrollHeight;
}

export function renderChoices(root, campaign, handlers, { disabled = false } = {}) {
  root.replaceChildren();
  const s = campaign.story || {};
  if (campaign.combat && !campaign.combat.over) return;
  const pc = s.pendingCheck;
  if (pc && !pc.result) {
    root.append(
      h('button', { class: 'check-btn', disabled, onclick: handlers.rollCheck }, `🎲 Roll ${String(pc.skill).toUpperCase()} (DC ${pc.dc}) — ${pc.characterName}`),
      pc.why ? h('span', { class: 'muted small' }, pc.why) : null,
    );
  }
  for (const c of s.choices || []) {
    root.append(h('button', { disabled, onclick: () => handlers.say(c) }, c));
  }
}

// ───────────────────────── party sidebar ─────────────────────────

export function renderParty(root, campaign, { activeUnitId = null, combat = campaign.combat } = {}) {
  root.replaceChildren();
  const cb = combat;
  const byCh = new Map((cb?.units || []).filter((u) => u.side === 'party').map((u) => [u.chId, u]));
  for (const p of campaign.party || []) {
    const u = byCh.get(p.id);
    const hp = u ? u.hp : p.hp;
    const maxHp = u ? u.maxHp : p.maxHp;
    const ratio = Math.max(0, Math.min(1, hp / maxHp));
    const canvas = h('canvas', { class: 'portrait', width: 56, height: 56 });
    const conds = (u?.conditions || []).map((c) => `${condInfo(c.name).icon} ${condInfo(c.name).label}`);
    root.append(
      h(
        'div',
        { class: `hero-card${u && activeUnitId === u.id ? ' active' : ''}${u && !u.alive ? ' down' : ''}` },
        canvas,
        h(
          'div',
          {},
          h('div', { class: 'name' }, p.name),
          h('div', { class: 'sub' }, `${p.race} ${p.class} · L${p.level} · AC ${u ? unitAC(u) : p.ac}`),
          h('div', { class: `bar hp${ratio < 0.25 ? ' low' : ratio < 0.5 ? ' mid' : ''}` }, h('i', { style: `width:${Math.round(ratio * 100)}%` })),
          h('div', { class: 'sub' }, `HP ${hp}/${maxHp}${u && u.alive ? ` · move ${Math.max(0, Math.floor(u.moveLeft))}` : ''}${u && !u.alive ? ' · DOWN' : ''}`),
          u ? h('div', { class: 'bar limit' }, h('i', { style: `width:${Math.min(100, Math.round(u.limit || 0))}%` })) : null,
          u ? h('div', { class: 'sub' }, (u.limit || 0) >= 100 ? '★ LIMIT BREAK ready' : `Limit ${Math.round(u.limit || 0)}%`) : null,
          conds.length ? h('div', { class: 'conds' }, conds.join(' · ')) : null,
        ),
      ),
    );
    paintPortrait(canvas, { portrait: p.portrait, side: 'party' });
  }
  if (!campaign.party?.length) root.append(h('p', { class: 'muted' }, 'No heroes.'));
}

// ───────────────────────── combat HUD ─────────────────────────

export function renderTurnOrder(root, combat, activeUnitId) {
  root.replaceChildren();
  if (!combat?.order?.length) return;
  const idx = combat.order.indexOf(activeUnitId ?? combat.order[combat.turn]);
  const start = idx < 0 ? combat.turn : idx;
  for (let i = 0; i < combat.order.length; i++) {
    const u = combat.units.find((x) => x.id === combat.order[(start + i) % combat.order.length]);
    if (!u || !u.alive) continue;
    root.append(h('div', { class: `turn-chip${u.side === 'enemy' ? ' enemy' : ''}${i === 0 ? ' now' : ''}` }, h('span', { class: 'dot' }), u.name));
    if (root.childElementCount >= 8) break;
  }
}

export function renderUnitWindow(root, combat, unitId) {
  root.replaceChildren();
  const u = combat?.units.find((x) => x.id === unitId);
  if (!u) {
    root.append(h('h4', {}, 'Unit'), h('div', { class: 'hint' }, '—'));
    return;
  }
  const conds = (u.conditions || []).map((c) => `${condInfo(c.name).icon} ${condInfo(c.name).label} (${c.duration})`);
  root.append(
    ...[
      h('h4', {}, u.side === 'party' ? 'Hero' : 'Enemy'),
      h('div', { class: 'big' }, u.name),
      h('div', { class: 'line' }, h('span', {}, 'HP'), h('span', {}, `${u.hp}/${u.maxHp}`)),
      h('div', { class: 'line' }, h('span', {}, 'AC'), h('span', {}, String(unitAC(u)))),
      u.side === 'party' ? h('div', { class: 'line' }, h('span', {}, 'Move left'), h('span', {}, String(Math.max(0, Math.floor(u.moveLeft))))) : null,
      u.side === 'party' ? h('div', { class: 'line' }, h('span', {}, 'Limit'), h('span', {}, `${Math.round(u.limit || 0)}%`)) : null,
      u.loneWolf ? h('div', { class: 'cond' }, '🐺 Lone Wolf: +4 HP, +1 AC') : null,
      u.isBoss ? h('div', { class: 'cond' }, '👑 Boss') : null,
      conds.length ? h('div', { class: 'cond' }, conds.join(' · ')) : null,
    ].filter(Boolean),
  );
}

export function renderActions(root, combat, unit, { armedId = null, disabled = false, onAbility, onGuard, onFlee, onEnd }) {
  root.replaceChildren();
  root.append(h('h4', {}, unit ? `${unit.name}'s turn` : 'Actions'));
  if (!unit || unit.side !== 'party') {
    root.append(h('div', { class: 'hint' }, 'The enemy is acting…'));
    return;
  }
  const stunned = (unit.conditions || []).some((c) => c.name === 'stunned');
  const limitReady = (unit.limit || 0) >= 100;
  const list = h('div', { class: 'abilities' });
  // a full gauge floats the Limit Break to the top so it can't hide below the fold
  const abilities = [...(unit.abilities || [])];
  if (limitReady) abilities.sort((a, b) => (b.kind === 'limit') - (a.kind === 'limit'));
  for (const a of abilities) {
    const isLimit = a.kind === 'limit';
    const locked = isLimit ? !limitReady : a.usesLeft != null && a.usesLeft <= 0;
    const uses = isLimit ? (locked ? 'gauge not full' : 'LIMIT BREAK') : a.usesLeft != null ? `${a.usesLeft}/${a.uses}` : '';
    list.append(
      h(
        'button',
        {
          class: `ability-btn${armedId === a.id ? ' armed' : ''}${isLimit ? ' limit' : ''}${isLimit && limitReady ? ' ready' : ''}`,
          disabled: disabled || stunned || locked || unit.acted,
          onclick: () => onAbility(a),
        },
        h('span', {}, `${isLimit ? '★ ' : ''}${a.name}`),
        h('span', { class: 'uses' }, uses),
        h('span', { class: 'meta' }, abilityMeta(a)),
      ),
    );
  }
  root.append(list);
  root.append(
    h(
      'div',
      { class: 'row' },
      h('button', { disabled: disabled || stunned || unit.acted, onclick: onGuard }, '🛡 Guard'),
      h('button', { disabled: disabled || stunned, onclick: onFlee }, '🏃 Flee'),
      h('button', { class: 'primary', disabled, onclick: onEnd }, 'End turn'),
    ),
  );
  root.append(
    h(
      'div',
      { class: 'hint' },
      stunned
        ? '💫 Stunned — this turn is lost. End your turn.'
        : unit.acted
          ? 'Action spent — you can still move, or end your turn.'
          : 'Blue squares: move. Pick an action, then click a target.',
    ),
  );
}

export function renderCombatLog(root, campaign) {
  const log = (campaign.story?.log || []).slice(-12);
  root.replaceChildren(h('h4', {}, 'Battle log'), ...log.map(entryNode));
  root.scrollTop = root.scrollHeight;
}

// ───────────────────────── chrome ─────────────────────────

let busyTimer = null;

export function setBusy(on, label = 'Dobby is thinking…') {
  const box = document.getElementById('busy');
  if (!box) return;
  clearInterval(busyTimer);
  if (!on) {
    box.hidden = true;
    return;
  }
  document.getElementById('busy-label').textContent = label;
  const timeEl = document.getElementById('busy-time');
  const t0 = Date.now();
  timeEl.textContent = '';
  busyTimer = setInterval(() => {
    timeEl.textContent = `${Math.round((Date.now() - t0) / 1000)}s`;
  }, 500);
  box.hidden = false;
}

export function toast(msg, kind = '') {
  const root = document.getElementById('toasts');
  if (!root) return;
  const node = h('div', { class: `toast ${kind}` }, msg);
  root.append(node);
  setTimeout(() => node.remove(), 5500);
}

export function setMode(mode) {
  document.body.classList.remove('mode-campaigns', 'mode-create', 'mode-play');
  document.body.classList.add(`mode-${mode}`);
}

export function setInCombat(on) {
  document.body.classList.toggle('in-combat', !!on);
}
