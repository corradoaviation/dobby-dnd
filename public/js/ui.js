// ui.js — DOM panels. Everything is built with text nodes; nothing user-supplied is ever innerHTML'd.

import { paintPortrait } from './portrait.js';
import { condInfo, unitAC, abilityMod, derivedStats, getEquippedItems, isItemEquipped, EQUIPMENT_SLOTS, xpForNextLevel } from './rules.js';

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

const SCENE_THEMES = ['tavern', 'forest', 'cave', 'ruins', 'crypt', 'ship', 'temple', 'swamp', 'street', 'lair'];
const SCENE_THEME_RULES = [
  ['tavern', /\b(tavern|inn|pub|alehouse|hearth|taproom|bar|cellar|lodge)\b/],
  ['ship', /\b(ship|deck|harbor|harbour|dock|docks|port|sea|ocean|sail|vessel|pier|galleon|bay|coast)\b/],
  ['crypt', /\b(crypt|tomb|grave|catacomb|mausoleum|sepulcher|vault|barrow|undead)\b/],
  ['cave', /\b(cave|cavern|mine|tunnel|grotto|underground|chasm|depths)\b/],
  ['swamp', /\b(swamp|marsh|bog|fen|mire|bayou|wetland)\b/],
  ['temple', /\b(temple|shrine|sanctuary|cathedral|chapel|altar|monastery|abbey|church)\b/],
  ['forest', /\b(forest|wood|woods|grove|glade|jungle|wilds|trees|trail|camp)\b/],
  ['lair', /\b(lair|volcano|magma|lava|dragon|abyss|throne|citadel|forge)\b/],
  ['ruins', /\b(ruins|ruin|keep|castle|tower|fort|fortress|dungeon|manor|estate)\b/],
  ['street', /\b(street|alley|market|city|quarter|town|village|road|den|guild|plaza|square)\b/],
];

export function inferSceneTheme(campaign) {
  const explicit = String(campaign?.story?.scene?.theme || campaign?.combat?.theme || '').toLowerCase();
  if (SCENE_THEMES.includes(explicit)) return explicit;
  const s = campaign?.story || {};
  const primary = `${s.scene?.location || ''} ${s.scene?.title || ''}`.toLowerCase();
  for (const [key, re] of SCENE_THEME_RULES) {
    if (re.test(primary)) return key;
  }
  const secondary = `${s.premise || ''} ${s.scene?.narration || ''}`.toLowerCase();
  for (const [key, re] of SCENE_THEME_RULES) {
    if (re.test(secondary)) return key;
  }
  return 'tavern';
}

export function renderScene(root, campaign) {
  const s = campaign.story || {};
  const theme = inferSceneTheme(campaign);
  const url = `/assets/art/scenes/${theme}.webp`;

  let bgA = root.querySelector('.scene-bg.layer-a');
  let bgB = root.querySelector('.scene-bg.layer-b');
  let scrim = root.querySelector('.scene-scrim');
  let content = root.querySelector('.scene-content');
  if (!bgA || !bgB || !scrim || !content) {
    bgA = h('img', { class: 'scene-bg layer-a', alt: '' });
    bgB = h('img', { class: 'scene-bg layer-b', alt: '' });
    bgA.onerror = () => { bgA.classList.remove('visible'); };
    bgB.onerror = () => { bgB.classList.remove('visible'); };
    scrim = h('div', { class: 'scene-scrim' });
    content = h('div', { class: 'scene-content' });
    root.replaceChildren(bgA, bgB, scrim, content);
    root.dataset.theme = '';
    root.dataset.activeLayer = 'a';
  }

  if (root.dataset.theme !== theme) {
    const nextKey = root.dataset.activeLayer === 'a' ? 'b' : 'a';
    const nextImg = nextKey === 'a' ? bgA : bgB;
    const prevImg = nextKey === 'a' ? bgB : bgA;
    nextImg.onload = () => {
      nextImg.classList.add('visible');
      prevImg.classList.remove('visible');
    };
    nextImg.src = url;
    if (nextImg.complete && nextImg.naturalWidth > 0) {
      nextImg.classList.add('visible');
      prevImg.classList.remove('visible');
    }
    root.dataset.theme = theme;
    root.dataset.activeLayer = nextKey;
  }

  content.replaceChildren(
    h('div', { class: 'scene-head' },
      h('div', { class: 'title' }, s.scene?.title || 'The Beginning'),
      h('span', { class: 'scene-theme-pill' }, theme),
    ),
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

// ───────────────────────── party sidebar & journal ─────────────────────────

const SLOT_META = {
  weapon: { label: 'Weapon', icon: '⚔' },
  offhand: { label: 'Offhand', icon: '🛡' },
  head: { label: 'Head', icon: '🪖' },
  body: { label: 'Body', icon: '🥋' },
  accessory: { label: 'Accessory', icon: '💍' },
};

function statChips(stats) {
  if (!stats || typeof stats !== 'object') return [];
  const labels = { atkBonus: 'ATK', dmgBonus: 'DMG', acBonus: 'AC', maxHpBonus: 'HP', speedBonus: 'SPD', spellBonus: 'SPELL' };
  const chips = [];
  for (const [k, v] of Object.entries(stats)) {
    if (!v) continue;
    chips.push(h('span', { class: 'stat-chip' }, `${v > 0 ? '+' : ''}${v} ${labels[k] || k}`));
  }
  return chips;
}

function effectLabel(eff) {
  if (!eff) return '';
  if (eff.kind === 'heal') return `Heal ${eff.dice || '2d4+2'} HP`;
  if (eff.kind === 'mp') return `+${eff.amount || 10} MP & refresh skill`;
  if (eff.kind === 'limit') return `+${eff.amount || 35}% Limit gauge`;
  if (eff.kind === 'cleanse') return 'Cleanse ailments';
  if (eff.kind === 'buff') return `Grant ${eff.condition || 'shielded'} (${eff.duration || 2}t)`;
  return '';
}

export function renderParty(root, campaign, { activeUnitId = null, combat = campaign.combat, onInspect = null, onLevelUp = null } = {}) {
  root.replaceChildren();
  const cb = combat;
  const byCh = new Map((cb?.units || []).filter((u) => u.side === 'party').map((u) => [u.chId, u]));
  for (const p of campaign.party || []) {
    const u = byCh.get(p.id);
    const eff = derivedStats(p).effective;
    const hp = u ? u.hp : p.hp;
    const maxHp = u ? u.maxHp : eff.maxHp;
    const ac = u ? unitAC(u) : eff.ac;
    const ratio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    const nextXp = xpForNextLevel(p.level);
    const xpRatio = Math.max(0, Math.min(1, (p.xp || 0) / Math.max(1, nextXp)));
    const eq = getEquippedItems(p);
    const canvas = h('canvas', { class: 'portrait', width: 56, height: 56 });
    const conds = (u?.conditions || []).map((c) => `${condInfo(c.name).icon} ${condInfo(c.name).label}`);
    const card = h(
      'div',
      {
        class: `hero-card${u && activeUnitId === u.id ? ' active' : ''}${u && !u.alive ? ' down' : ''}`,
        onclick: () => onInspect && onInspect(p.id),
      },
      canvas,
      h(
        'div',
        {},
        h('div', { class: 'name' }, p.name),
        h('div', { class: 'sub' }, `${p.race} ${p.class} · L${p.level} · AC ${ac}`),
        h('div', { class: `bar hp${ratio < 0.25 ? ' low' : ratio < 0.5 ? ' mid' : ''}` }, h('i', { style: `width:${Math.round(ratio * 100)}%` })),
        h('div', { class: 'sub' }, `HP ${hp}/${maxHp}${u && u.alive ? ` · move ${Math.max(0, Math.floor(u.moveLeft))}` : ''}${u && !u.alive ? ' · DOWN' : ''}`),
        u ? h('div', { class: 'bar limit' }, h('i', { style: `width:${Math.min(100, Math.round(u.limit || 0))}%` })) : null,
        u ? h('div', { class: 'sub' }, (u.limit || 0) >= 100 ? '★ LIMIT BREAK ready' : `Limit ${Math.round(u.limit || 0)}%`) : null,
        !u ? h('div', { class: 'bar xp' }, h('i', { style: `width:${Math.round(xpRatio * 100)}%` })) : null,
        !u ? h('div', { class: 'sub' }, `XP ${p.xp || 0}/${nextXp}`) : null,
        eq.weapon ? h('div', { class: 'hero-gear-pill' }, `⚔ ${eq.weapon.name}`) : null,
        conds.length ? h('div', { class: 'conds' }, conds.join(' · ')) : null,
        h(
          'div',
          { class: 'hero-actions' },
          h(
            'button',
            {
              class: 'mini-btn',
              type: 'button',
              onclick: (ev) => { ev.stopPropagation(); onInspect && onInspect(p.id); },
            },
            '⚔ Sheet / Gear',
          ),
          p.pendingLevelUp
            ? h(
                'button',
                {
                  class: 'mini-btn lvl-glow',
                  type: 'button',
                  onclick: (ev) => { ev.stopPropagation(); onLevelUp && onLevelUp(p.id); },
                },
                '★ LEVEL UP',
              )
            : null,
        ),
      ),
    );
    root.append(card);
    paintPortrait(canvas, { portrait: p.portrait, side: 'party' });
  }
  if (!campaign.party?.length) root.append(h('p', { class: 'muted' }, 'No heroes.'));
}

export function renderJournal(questsRoot, npcsRoot, campaign) {
  const quests = campaign.story?.quests || [];
  const npcs = campaign.story?.npcs || [];
  const qCount = document.getElementById('tab-quests-count');
  const nCount = document.getElementById('tab-npcs-count');
  const activeQuests = quests.filter((q) => !['completed', 'done', 'failed'].includes(String(q.status || 'open').toLowerCase()));
  if (qCount) qCount.textContent = String(activeQuests.length || quests.length);
  if (nCount) nCount.textContent = String(npcs.length);

  if (questsRoot) {
    questsRoot.replaceChildren();
    if (!quests.length) {
      questsRoot.append(h('p', { class: 'muted small' }, 'No tracked quests yet. Explore or talk to NPCs to pick up leads.'));
    } else {
      for (const q of quests) {
        const st = String(q.status || 'open').toLowerCase();
        questsRoot.append(
          h(
            'div',
            { class: 'journal-card' },
            h('div', { class: 'j-head' }, h('span', {}, q.title), h('span', { class: `j-status ${st}` }, st)),
            q.note ? h('div', { class: 'j-note' }, q.note) : null,
          ),
        );
      }
    }
  }

  if (npcsRoot) {
    npcsRoot.replaceChildren();
    if (!npcs.length) {
      npcsRoot.append(h('p', { class: 'muted small' }, 'No NPCs recorded yet.'));
    } else {
      for (const n of npcs) {
        npcsRoot.append(
          h(
            'div',
            { class: 'journal-card' },
            h('div', { class: 'j-head' }, h('span', {}, n.name)),
            n.note ? h('div', { class: 'j-note' }, n.note) : null,
          ),
        );
      }
    }
  }
}

// ───────────────────────── character sheet & equipment modal ─────────────────────────

export function renderCharacterSheet(root, campaign, heroId, handlers) {
  if (!heroId || !campaign) {
    root.hidden = true;
    root.replaceChildren();
    return;
  }
  const party = campaign.party || [];
  const hero = party.find((p) => p.id === heroId) || party[0];
  if (!hero) {
    root.hidden = true;
    return;
  }
  const inCombat = !!(campaign.combat && !campaign.combat.over);
  const cbUnit = campaign.combat?.units?.find((u) => u.chId === hero.id) || null;
  const { base, bonus, effective } = derivedStats(hero);
  const eq = getEquippedItems(hero);
  const nextXp = xpForNextLevel(hero.level);
  const hp = cbUnit ? cbUnit.hp : hero.hp;
  const maxHp = cbUnit ? cbUnit.maxHp : effective.maxHp;
  const mp = cbUnit ? (cbUnit.mp ?? effective.maxMp) : (hero.mp ?? effective.maxMp);
  const limit = cbUnit ? Math.round(cbUnit.limit || 0) : 0;

  const portrait = h('canvas', { class: 'portrait', width: 76, height: 76 });
  const fmtMod = (v) => {
    const m = abilityMod(v);
    return m >= 0 ? `+${m}` : String(m);
  };

  // Equipment paper-doll slots
  const eqGrid = h('div', { class: 'equip-grid' });
  for (const slot of EQUIPMENT_SLOTS) {
    const meta = SLOT_META[slot];
    const item = eq[slot];
    eqGrid.append(
      h(
        'div',
        { class: `equip-slot${item ? ` filled rarity-${item.rarity || 'common'}` : ''}` },
        h('div', { class: 'slot-icon' }, meta.icon),
        h(
          'div',
          {},
          h('div', { class: 'slot-name' }, meta.label),
          item
            ? h('div', { class: `item-name rarity-text-${item.rarity || 'common'}` }, item.name)
            : h('div', { class: 'item-empty' }, 'Empty slot'),
          item && statChips(item.stats).length ? h('div', { class: 'stat-chips' }, ...statChips(item.stats)) : null,
        ),
        item
          ? h(
              'button',
              {
                class: 'ghost',
                type: 'button',
                disabled: inCombat,
                title: inCombat ? 'Cannot change gear during combat' : `Unequip ${item.name}`,
                onclick: () => handlers.onUnequip(hero.id, slot),
              },
              'Unequip',
            )
          : h('span', { class: 'muted small' }, '—'),
      ),
    );
  }

  // Backpack / Inventory (unequipped items)
  const invList = h('div', { class: 'inv-list' });
  const backpack = (hero.inventory || []).filter((it) => it && !isItemEquipped(hero, it.id));
  if (!backpack.length) {
    invList.append(h('p', { class: 'muted small' }, 'Backpack is empty. Loot, trade, or ask Dobby to find gear!'));
  } else {
    for (const it of backpack) {
      const chips = statChips(it.stats);
      const effText = it.type === 'consumable' ? effectLabel(it.effect) : '';
      let actionBtn = null;
      if (it.slot) {
        actionBtn = h(
          'button',
          {
            class: 'primary',
            type: 'button',
            disabled: inCombat,
            title: inCombat ? 'Cannot equip during combat' : `Equip in ${it.slot} slot`,
            onclick: () => handlers.onEquip(hero.id, it.id, it.slot),
          },
          `Equip (${SLOT_META[it.slot]?.label || it.slot})`,
        );
      } else if (it.type === 'consumable') {
        actionBtn = h(
          'button',
          {
            class: 'primary',
            type: 'button',
            disabled: inCombat,
            title: inCombat ? 'Use the Item button in combat' : `Use ${it.name}`,
            onclick: () => handlers.onUseItem(hero.id, it.id),
          },
          'Use',
        );
      }
      invList.append(
        h(
          'div',
          { class: `inv-row rarity-${it.rarity || 'common'}` },
          h(
            'div',
            {},
            h(
              'div',
              { class: 'inv-title' },
              h('span', { class: `rarity-text-${it.rarity || 'common'}` }, `${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`),
              h('span', { class: 'type-chip' }, it.slot || it.type),
            ),
            chips.length ? h('div', { class: 'stat-chips' }, ...chips) : null,
            effText ? h('div', { class: 'stat-chips' }, h('span', { class: 'stat-chip' }, effText)) : null,
            it.description ? h('div', { class: 'inv-desc' }, it.description) : null,
          ),
          actionBtn,
        ),
      );
    }
  }

  // Abilities
  const abGrid = h('div', { class: 'ab-grid' });
  for (const a of hero.abilities || []) {
    abGrid.append(
      h(
        'div',
        { class: 'ab-card' },
        h('div', { class: 'ab-head' }, h('span', {}, `${a.kind === 'limit' ? '★ ' : ''}${a.name}`), h('span', { class: 'type-chip' }, a.kind)),
        h('div', { class: 'ab-meta' }, abilityMeta(a)),
        a.desc ? h('div', { class: 'ab-desc' }, a.desc) : null,
      ),
    );
  }

  const derivedRow = [
    { label: 'AC', val: effective.ac, b: bonus.acBonus },
    { label: 'Max HP', val: effective.maxHp, b: bonus.maxHpBonus },
    { label: 'ATK Gear', val: `+${effective.atkBonus}`, b: bonus.atkBonus },
    { label: 'DMG Gear', val: `+${effective.dmgBonus}`, b: bonus.dmgBonus },
    { label: 'Speed', val: effective.speed, b: bonus.speedBonus },
    { label: 'Spell Gear', val: `+${effective.spellBonus}`, b: bonus.spellBonus },
  ];

  const dialog = h(
    'div',
    { class: 'sheet-dialog', onclick: (ev) => ev.stopPropagation() },
    h(
      'div',
      { class: 'sheet-topbar' },
      h(
        'div',
        { class: 'sheet-hero-tabs' },
        ...party.map((p) =>
          h(
            'button',
            {
              class: `sheet-hero-tab${p.id === hero.id ? ' active' : ''}`,
              type: 'button',
              onclick: () => handlers.onSelectHero(p.id),
            },
            `${p.name} (L${p.level})`,
          ),
        ),
      ),
      h(
        'div',
        { class: 'row' },
        hero.pendingLevelUp
          ? h('button', { class: 'primary', type: 'button', onclick: () => handlers.onOpenLevelUp(hero.id) }, '★ Pick Level-Up Upgrade')
          : null,
        h('button', { class: 'ghost', type: 'button', onclick: handlers.onClose }, '✕ Close'),
      ),
    ),
    h(
      'div',
      { class: 'sheet-header' },
      portrait,
      h(
        'div',
        {},
        h('div', { class: 'sheet-title' }, hero.name, h('span', { class: 'type-chip' }, `Level ${hero.level}`)),
        h('div', { class: 'sheet-sub' }, `${hero.race} ${hero.class}${hero.bio ? ` — ${hero.bio}` : ''}`),
        h(
          'div',
          { class: 'sheet-bars' },
          h(
            'div',
            { class: 'sheet-bar-item' },
            `HP ${hp}/${maxHp}`,
            h('div', { class: 'bar hp' }, h('i', { style: `width:${Math.round(Math.min(1, hp / Math.max(1, maxHp)) * 100)}%` })),
          ),
          h(
            'div',
            { class: 'sheet-bar-item' },
            `MP ${mp}/${effective.maxMp}`,
            h('div', { class: 'bar mp' }, h('i', { style: `width:${Math.round(Math.min(1, mp / Math.max(1, effective.maxMp)) * 100)}%` })),
          ),
          h(
            'div',
            { class: 'sheet-bar-item' },
            `XP ${hero.xp || 0}/${nextXp}`,
            h('div', { class: 'bar xp' }, h('i', { style: `width:${Math.round(Math.min(1, (hero.xp || 0) / Math.max(1, nextXp)) * 100)}%` })),
          ),
          cbUnit
            ? h(
                'div',
                { class: 'sheet-bar-item' },
                `Limit ${limit}%`,
                h('div', { class: 'bar limit' }, h('i', { style: `width:${Math.min(100, limit)}%` })),
              )
            : null,
        ),
      ),
    ),
    h(
      'div',
      { class: 'sheet-derived' },
      ...derivedRow.map((d) =>
        h(
          'div',
          { class: 'derived-box' },
          h('div', { class: 'd-label' }, d.label),
          h('div', { class: 'd-val' }, String(d.val)),
          d.b ? h('div', { class: 'd-bonus' }, `(${d.b > 0 ? '+' : ''}${d.b} gear)`) : h('div', { class: 'muted small' }, 'base'),
        ),
      ),
    ),
    h(
      'div',
      { class: 'sheet-attrs' },
      ...STATS.map((k) =>
        h(
          'div',
          { class: 'attr-box' },
          h('div', { class: 'a-k' }, k),
          h('div', { class: 'a-v' }, String(hero.stats?.[k] ?? 10)),
          h('div', { class: 'a-m' }, fmtMod(hero.stats?.[k] ?? 10)),
        ),
      ),
    ),
    h(
      'div',
      { class: 'sheet-columns' },
      h('div', {}, h('h3', { class: 'sheet-sec-title' }, 'Equipped Gear'), eqGrid),
      h('div', {}, h('h3', { class: 'sheet-sec-title' }, `Backpack (${backpack.length})`), invList),
    ),
    h('div', { class: 'sheet-abilities' }, h('h3', { class: 'sheet-sec-title' }, 'Abilities & Limit Break'), abGrid),
  );

  root.replaceChildren(dialog);
  root.onclick = handlers.onClose;
  root.hidden = false;
  paintPortrait(portrait, { portrait: hero.portrait, side: 'party' });
}

// ───────────────────────── FF-style Level-Up Modal ─────────────────────────

export function renderLevelUpModal(root, hero, handlers) {
  if (!hero?.pendingLevelUp) {
    root.hidden = true;
    root.replaceChildren();
    return;
  }
  const lu = hero.pendingLevelUp;
  const dialog = h(
    'div',
    { class: 'ff-modal', onclick: (ev) => ev.stopPropagation() },
    h('h2', {}, `★ LEVEL UP — ${hero.name} reached Level ${lu.level || hero.level}!`),
    h('div', { class: 'muted' }, 'Choose one permanent upgrade for your hero:'),
    h(
      'div',
      { class: 'ff-choices' },
      ...(lu.choices || []).map((ch) =>
        h(
          'button',
          {
            class: 'ff-choice-card',
            type: 'button',
            onclick: () => handlers.onChoose(hero.id, ch.id),
          },
          h('div', { class: 'fc-icon' }, ch.icon || '✦'),
          h('div', { class: 'fc-title' }, ch.title),
          h('div', { class: 'fc-sum' }, ch.summary),
          h('div', { class: 'fc-det' }, ch.detail || ''),
        ),
      ),
    ),
    h(
      'div',
      { class: 'row', style: 'margin-top:14px; justify-content:flex-end;' },
      h('button', { class: 'ghost', type: 'button', onclick: handlers.onClose }, 'Decide later'),
    ),
  );
  root.replaceChildren(dialog);
  root.onclick = handlers.onClose;
  root.hidden = false;
}

// ───────────────────────── streaming log helper ─────────────────────────

export function appendStreamingEntry(logRoot, playerText) {
  if (playerText) {
    logRoot.append(h('div', { class: 'entry player' }, playerText));
  }
  const node = h('div', { class: 'entry dm streaming' }, 'Dobby is writing…');
  logRoot.append(node);
  logRoot.scrollTop = logRoot.scrollHeight;
  let started = false;
  return {
    append(delta) {
      if (!started) {
        node.textContent = '';
        started = true;
      }
      node.textContent += delta;
      logRoot.scrollTop = logRoot.scrollHeight;
    },
    remove() {
      node.remove();
    },
  };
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

export function renderActions(root, combat, unit, { armedId = null, itemMenuOpen = false, disabled = false, onAbility, onToggleItems, onUseCombatItem, onGuard, onFlee, onEnd }) {
  root.replaceChildren();
  root.append(h('h4', {}, unit ? `${unit.name}'s turn` : 'Actions'));
  if (!unit || unit.side !== 'party') {
    root.append(h('div', { class: 'hint' }, 'The enemy is acting…'));
    return;
  }
  const stunned = (unit.conditions || []).some((c) => c.name === 'stunned');
  const limitReady = (unit.limit || 0) >= 100;
  const items = (unit.items || []).filter((it) => it && (it.quantity || 0) > 0);
  const itemCount = items.reduce((s, it) => s + (it.quantity || 1), 0);

  const list = h('div', { class: 'abilities' });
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
      h(
        'button',
        {
          class: itemMenuOpen ? 'primary' : '',
          disabled: disabled || stunned || unit.acted || itemCount === 0,
          onclick: onToggleItems,
        },
        `🎒 Item (${itemCount})`,
      ),
      h('button', { disabled: disabled || stunned || unit.acted, onclick: onGuard }, '🛡 Guard'),
      h('button', { disabled: disabled || stunned, onclick: onFlee }, '🏃 Flee'),
      h('button', { class: 'primary', disabled, onclick: onEnd }, 'End turn'),
    ),
  );

  if (itemMenuOpen && items.length) {
    const sub = h('div', { class: 'item-submenu' });
    for (const it of items) {
      sub.append(
        h(
          'div',
          { class: 'item-submenu-row' },
          h('span', {}, `${it.name} ×${it.quantity || 1} — ${effectLabel(it.effect)}`),
          h(
            'button',
            {
              class: 'primary',
              type: 'button',
              disabled: disabled || stunned || unit.acted,
              onclick: () => onUseCombatItem && onUseCombatItem(it),
            },
            'Use',
          ),
        ),
      );
    }
    root.append(sub);
  }

  root.append(
    h(
      'div',
      { class: 'hint' },
      stunned
        ? '💫 Stunned — this turn is lost. End your turn.'
        : unit.acted
          ? 'Action spent — you can still move, or end your turn.'
          : 'Blue squares: move. Pick an action or Item, then click a target.',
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

// ───────────────────────── DM Brain / Provider Settings modal ─────────────────────────

function badgeClass(badge) {
  const b = String(badge || '').toLowerCase();
  if (b.includes('limited')) return 'limited';
  if (b.includes('free tier')) return 'free-tier';
  if (b.includes('local')) return 'local';
  return 'byok';
}

export function renderDmSettingsModal(root, modalState, handlers) {
  if (!root) return;
  if (!modalState || !modalState.open) {
    root.hidden = true;
    root.replaceChildren();
    return;
  }

  root.hidden = false;
  const {
    providers = [],
    active = null,
    selectedProvider = 'spark',
    baseUrl = '',
    model = '',
    apiKey = '',
    clearKey = false,
    detecting = false,
    detected = null,
    testing = false,
    testResult = null,
    saving = false,
  } = modalState;

  const spec = providers.find((p) => p.id === selectedProvider) || providers[0];
  const localMatch = Array.isArray(detected) ? detected.find((d) => d.provider === selectedProvider) : null;
  const localModels = localMatch?.models || [];

  const provGrid = h(
    'div',
    { class: 'dm-provider-grid' },
    ...providers.map((p) =>
      h(
        'button',
        {
          type: 'button',
          class: `dm-prov-card${p.id === selectedProvider ? ' selected' : ''}`,
          onclick: () => handlers.onSelectProvider(p.id),
        },
        h('div', { class: 'dm-prov-name' }, p.name),
        h('span', { class: `dm-badge-pill ${badgeClass(p.badge)}` }, p.badge),
        p.description ? h('span', { class: `dm-prov-desc${p.id === 'community' ? ' highlight' : ''}` }, p.description) : null,
      ),
    ),
  );

  const infoRow = spec
    ? h(
        'div',
        { class: 'dm-prov-info' },
        h('span', {}, spec.description || ''),
        spec.signupUrl
          ? h(
              'a',
              {
                class: 'dm-signup-link',
                href: spec.signupUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              spec.signupLabel || 'Get a key →',
            )
          : null,
      )
    : null;

  const modelInput = h('input', {
    id: 'dm-model-input',
    type: 'text',
    value: model,
    placeholder: spec?.defaultModel || 'model-name',
    oninput: (e) => handlers.onFieldChange('model', e.target.value),
  });

  const localModelSelect =
    spec?.local && localModels.length > 0
      ? h(
          'select',
          {
            id: 'dm-local-model-select',
            onchange: (e) => {
              if (e.target.value) handlers.onFieldChange('model', e.target.value);
            },
          },
          h('option', { value: '' }, `Pick detected local model (${localModels.length} found)…`),
          ...localModels.map((m) =>
            h('option', { value: m, selected: m === model ? 'selected' : null }, m),
          ),
        )
      : null;

  const baseUrlInput = h('input', {
    id: 'dm-baseurl-input',
    type: 'text',
    value: baseUrl,
    readonly: spec && !spec.editableBaseUrl ? 'readonly' : null,
    placeholder: spec?.defaultBaseUrl || 'https://api.example.com/v1',
    oninput: (e) => handlers.onFieldChange('baseUrl', e.target.value),
  });

  const hasSavedKey = !!(spec?.hasApiKey && !clearKey);
  const keyHintText = clearKey
    ? 'Will clear saved key on Save'
    : hasSavedKey
      ? `Saved (${spec.maskedKey})`
      : spec?.needsKey
        ? 'Required'
        : 'Optional for local servers';

  const keyInput = h('input', {
    id: 'dm-apikey-input',
    type: 'password',
    autocomplete: 'off',
    value: apiKey,
    placeholder: hasSavedKey
      ? `Saved (${spec.maskedKey}) — leave blank to keep`
      : spec?.needsKey
        ? 'Paste your API key…'
        : 'Optional API key',
    oninput: (e) => handlers.onFieldChange('apiKey', e.target.value),
  });

  const localSection = h(
    'div',
    { class: 'dm-local-box' },
    h(
      'div',
      { class: 'dm-local-head' },
      h('span', { style: 'font-size:12px;color:#d8e5ff' }, 'Running vLLM, Ollama, or LM Studio on this machine?'),
      h(
        'button',
        {
          type: 'button',
          class: 'ghost',
          disabled: detecting ? 'disabled' : null,
          onclick: handlers.onDetectLocal,
        },
        detecting ? '🔍 Scanning…' : '🔍 Detect Local Models',
      ),
    ),
    Array.isArray(detected)
      ? h(
          'div',
          { class: 'dm-local-list' },
          ...(detected.length
            ? detected.map((d) =>
                h(
                  'div',
                  { class: 'dm-local-row' },
                  h(
                    'div',
                    {},
                    h('strong', {}, d.name),
                    h(
                      'span',
                      { style: 'color:#c9d8ff;margin-left:6px' },
                      d.models.length ? `${d.models.length} model(s): ${d.models.slice(0, 3).join(', ')}` : 'running (no models reported)',
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'primary',
                      style: 'padding:4px 10px;font-size:11px',
                      onclick: () => handlers.onUseDetected(d),
                    },
                    'Use',
                  ),
                ),
              )
            : [
                h(
                  'div',
                  { style: 'font-size:12px;color:#c9d8ff' },
                  'No local servers responded on ports 8000 (vLLM), 11434 (Ollama), or 1234 (LM Studio).',
                ),
              ]),
        )
      : null,
  );

  let testBanner = null;
  if (testing) {
    testBanner = h('div', { class: 'dm-test-result pending' }, '⚡ Testing connection…');
  } else if (testResult) {
    testBanner = h(
      'div',
      { class: `dm-test-result ${testResult.ok ? 'ok' : 'err'}` },
      testResult.ok
        ? `✓ Connected to ${testResult.model} in ${testResult.latencyMs}ms — reply: "${testResult.reply || 'OK'}"`
        : `✕ Failed (${testResult.latencyMs || 0}ms): ${testResult.error || 'Unknown error'}`,
    );
  }

  const dialog = h(
    'div',
    { class: 'ff-modal dm-modal', onclick: (e) => e.stopPropagation() },
    h(
      'div',
      { class: 'dm-modal-head' },
      h(
        'div',
        {},
        h('h2', {}, '⚙ DM Brain / Provider Settings'),
        h('div', { class: 'dm-modal-sub' }, 'Bring your own API key, grab a free tier key, or run a free local model. Changes apply immediately.'),
      ),
      h('button', { type: 'button', class: 'ghost', onclick: handlers.onClose }, '✕ Close'),
    ),
    active
      ? h('div', { class: 'dm-active-pill' }, `Active DM: ${active.name} · ${active.model}`)
      : null,
    provGrid,
    infoRow,
    h(
      'div',
      { class: 'dm-form-grid' },
      h(
        'div',
        { class: 'dm-field' },
        h('label', { for: 'dm-model-input' }, 'Model'),
        modelInput,
        localModelSelect,
      ),
      h(
        'div',
        { class: 'dm-field' },
        h('label', { for: 'dm-baseurl-input' }, 'Base URL'),
        baseUrlInput,
      ),
      h(
        'div',
        { class: 'dm-field' },
        h(
          'label',
          { for: 'dm-apikey-input' },
          h('span', {}, 'API Key'),
          h('span', { class: 'dm-key-hint' }, keyHintText),
        ),
        h(
          'div',
          { class: 'dm-key-row' },
          keyInput,
          hasSavedKey
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'ghost',
                  onclick: handlers.onClearKey,
                  title: 'Remove the stored API key for this provider',
                },
                'Clear key',
              )
            : null,
        ),
      ),
    ),
    localSection,
    testBanner,
    h(
      'div',
      { class: 'dm-modal-actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'ghost',
          disabled: testing || saving ? 'disabled' : null,
          onclick: handlers.onTest,
        },
        testing ? '⚡ Testing…' : '⚡ Test Connection',
      ),
      h(
        'div',
        { class: 'dm-modal-actions-right' },
        h('button', { type: 'button', class: 'ghost', onclick: handlers.onClose }, 'Cancel'),
        h(
          'button',
          {
            type: 'button',
            class: 'primary',
            disabled: saving ? 'disabled' : null,
            onclick: handlers.onSave,
          },
          saving ? 'Saving…' : 'Save Settings',
        ),
      ),
    ),
  );

  root.onclick = handlers.onClose;
  root.replaceChildren(dialog);
}
