// main.js — app state, view switching, and the glue between the API, the board and the DOM.

import * as R from './rules.js';
import { api, getPasscode, setPasscode } from './api.js';
import { sfx, isMuted, setMuted, isMusicMuted, setMusicMuted, playMusic, stopMusic, unlockMusic, pickStoryTrack, pickCombatTrack } from './audio.js';
import { createBoard } from './render.js';
import { playEvents, getSpeed, setSpeed } from './anim.js';
import {
  renderCampaignList,
  renderPreview,
  renderRoster,
  renderScene,
  inferSceneTheme,
  renderLog,
  renderChoices,
  renderParty,
  renderJournal,
  renderCharacterSheet,
  renderLevelUpModal,
  renderDmSettingsModal,
  appendStreamingEntry,
  renderTurnOrder,
  renderUnitWindow,
  renderActions,
  renderCombatLog,
  setBusy,
  toast,
  setMode,
  setInCombat,
} from './ui.js';

const $ = (id) => document.getElementById(id);

const state = {
  campaign: null,
  preview: null,
  lastDesc: '',
  busy: false, // an LLM call is in flight
  pending: false, // a combat action request is in flight
  animating: false, // engine events are playing
  armed: null, // ability selected, waiting for a target
  itemMenuOpen: false, // combat Item submenu toggle
  victoryMusicUntil: 0,
  sheetHeroId: null, // Character Sheet modal open for this hero
  levelUpHeroId: null, // FF Level-Up modal open for this hero
  dmModal: {
    open: false,
    providers: [],
    active: null,
    selectedProvider: 'spark',
    baseUrl: '',
    model: '',
    apiKey: '',
    clearKey: false,
    detecting: false,
    detected: null,
    testing: false,
    testResult: null,
    saving: false,
  },
  sidebarTab: 'party',
  board: null,
  pollTimer: null,
};

const isLocked = () => state.busy || state.animating || state.pending;

// ───────────────────────── campaigns ─────────────────────────

function syncMusic() {
  const c = state.campaign;
  if (!c) {
    stopMusic();
    return;
  }
  if (c.combat) {
    if (c.combat.over && c.combat.outcome === 'victory') {
      playMusic('victory');
    } else {
      playMusic(pickCombatTrack(c.combat));
    }
    return;
  }
  if (state.victoryMusicUntil && Date.now() < state.victoryMusicUntil) {
    playMusic('victory');
    return;
  }
  playMusic(pickStoryTrack(inferSceneTheme(c)));
}

async function showCampaigns() {
  stopPolling();
  state.campaign = null;
  state.preview = null;
  state.armed = null;
  state.board.stop();
  setMode('campaigns');
  setInCombat(false);
  $('campaign-title').textContent = '';
  try {
    const { campaigns } = await api.list();
    renderCampaignList($('campaign-list'), campaigns, { resume, exportSave, remove: removeCampaign });
  } catch (err) {
    toast(`Can't reach the game server: ${err.message}`, 'bad');
  }
}

async function newCampaign() {
  const name = $('new-campaign-name').value.trim() || 'New Campaign';
  try {
    const { campaign } = await api.create(name);
    $('new-campaign-name').value = '';
    enter(campaign);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function resume(id) {
  try {
    const { campaign } = await api.get(id);
    enter(campaign);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function removeCampaign(id, name) {
  if (!confirm(`Delete “${name}” for good? Export it first if you want to keep it.`)) return;
  try {
    await api.remove(id);
    toast(`Deleted “${name}”.`);
    await showCampaigns();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function exportSave(id) {
  const a = document.createElement('a');
  a.href = api.exportUrl(id);
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}

async function importSave(file) {
  try {
    const obj = JSON.parse(await file.text());
    const { campaign } = await api.importCampaign(obj.campaign || obj);
    toast(`Imported “${campaign.name}”.`, 'good');
    enter(campaign);
  } catch (err) {
    toast(`Import failed: ${err.message}`, 'bad');
  }
}

function enter(campaign) {
  state.campaign = campaign;
  state.preview = null;
  state.armed = null;
  state.animating = false;
  state.pending = false;
  if (campaign.phase === 'creation') {
    setMode('create');
    setInCombat(false);
    state.board.stop();
    $('campaign-title').textContent = campaign.name;
    renderCreate();
  } else {
    setMode('play');
    renderPlay();
  }
  startPolling();
  if (campaign.combat?.over) resolveCombat();
}

// ───────────────────────── creation ─────────────────────────

function renderCreate() {
  const c = state.campaign;
  if (!c) return;
  renderRoster($('roster'), c.party || [], { remove: removeHero });
  renderPreview($('hero-preview'), state.preview, {
    accept: acceptHero,
    reroll: () => summon(state.lastDesc),
    discard: () => {
      state.preview = null;
      renderCreate();
    },
  });
  $('btn-start').disabled = !(c.party || []).length;
}

async function summon(desc) {
  const description = String(desc ?? $('hero-desc').value).trim();
  if (description.length < 3) {
    toast('Describe your hero first.', 'bad');
    return;
  }
  state.lastDesc = description;
  state.busy = true;
  setBusy(true, 'Dobby is writing your hero…');
  let res = null;
  let err = null;
  try {
    res = await api.previewCharacter(state.campaign.id, description);
  } catch (e) {
    err = e;
  }
  state.busy = false;
  setBusy(false);
  if (err) {
    toast(err.message, 'bad');
    return;
  }
  state.preview = res.character;
  renderCreate();
}

async function acceptHero() {
  if (!state.preview) return;
  try {
    const { campaign, character } = await api.addCharacter(state.campaign.id, state.preview);
    state.campaign = campaign;
    state.preview = null;
    $('hero-desc').value = '';
    renderCreate();
    toast(`${character.name} joins the party.`, 'good');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function removeHero(chId, name) {
  if (!confirm(`Remove ${name} from the party?`)) return;
  try {
    const { campaign } = await api.removeCharacter(state.campaign.id, chId);
    state.campaign = campaign;
    renderCreate();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function startCampaign() {
  const hint = $('campaign-hint').value.trim();
  state.busy = true;
  setBusy(true, 'Dobby is building the world…');
  let res = null;
  let err = null;
  try {
    res = await api.start(state.campaign.id, hint);
  } catch (e) {
    err = e;
  }
  state.busy = false;
  setBusy(false);
  if (err) {
    toast(err.message, 'bad');
    return;
  }
  state.campaign = res.campaign;
  setMode('play');
  renderPlay();
}

// ───────────────────────── play ─────────────────────────

function currentUnit() {
  const cb = state.campaign?.combat;
  return cb ? R.currentUnit(cb) : null;
}

function myTurn() {
  const cb = state.campaign?.combat;
  if (!cb || cb.over || isLocked()) return null;
  const u = R.currentUnit(cb);
  return u && u.side === 'party' && u.alive ? u : null;
}

function renderPlay() {
  const c = state.campaign;
  if (!c) return;
  $('campaign-title').textContent = `${c.name} · ${c.story?.scene?.title || ''}`;
  renderScene($('scene-card'), c);
  renderLog($('log'), c);
  renderChoices($('choices'), c, { say: (text) => sendChat(text), rollCheck }, { disabled: state.busy });
  const showCombat = !!c.combat;
  setInCombat(showCombat);
  if (showCombat) {
    state.board.setCombat(c.combat);
    state.board.start();
    renderCombatHud();
    renderCombatLog($('combat-log'), c);
  } else {
    state.board.stop();
    renderParty($('party'), c, { onInspect: openSheet, onLevelUp: openLevelUp });
  }
  renderJournal($('journal-quests'), $('journal-npcs'), c);
  renderModals();
  $('btn-rest').disabled = !!(c.combat && !c.combat.over) || state.busy;
  syncMusic();
}

function openSheet(heroId) {
  const c = state.campaign;
  if (!c?.party?.length) return;
  state.sheetHeroId = heroId || c.party[0].id;
  sfx.select();
  renderModals();
}

function openLevelUp(heroId) {
  const c = state.campaign;
  const h = (c?.party || []).find((p) => p.id === heroId && p.pendingLevelUp);
  if (!h) return;
  state.sheetHeroId = null;
  state.levelUpHeroId = h.id;
  sfx.levelup();
  renderModals();
}

function checkPendingLevelUp() {
  const c = state.campaign;
  if (!c || state.levelUpHeroId) return;
  const next = (c.party || []).find((p) => p.pendingLevelUp);
  if (next) {
    state.levelUpHeroId = next.id;
    sfx.levelup();
    renderModals();
  }
}

function renderModals() {
  const c = state.campaign;
  renderCharacterSheet($('sheet-modal'), c, state.sheetHeroId, {
    onClose: () => { state.sheetHeroId = null; renderModals(); },
    onSelectHero: (id) => { state.sheetHeroId = id; renderModals(); },
    onOpenLevelUp: (id) => openLevelUp(id),
    onEquip: async (heroId, itemId, slot) => {
      try {
        const res = await api.equip(c.id, heroId, { itemId, slot });
        state.campaign = res.campaign;
        sfx.select();
        toast('Equipped!', 'good');
        renderPlay();
      } catch (e) { toast(e.message, 'bad'); }
    },
    onUnequip: async (heroId, slot) => {
      try {
        const res = await api.equip(c.id, heroId, { slot, unequip: true });
        state.campaign = res.campaign;
        sfx.select();
        toast('Unequipped.', '');
        renderPlay();
      } catch (e) { toast(e.message, 'bad'); }
    },
    onUseItem: async (heroId, itemId) => {
      try {
        const res = await api.useItem(c.id, heroId, itemId);
        state.campaign = res.campaign;
        sfx.select();
        toast(res.message || 'Item used.', 'good');
        renderPlay();
      } catch (e) { toast(e.message, 'bad'); }
    },
  });
  const luHero = (c?.party || []).find((p) => p.id === state.levelUpHeroId && p.pendingLevelUp) || null;
  renderLevelUpModal($('levelup-modal'), luHero, {
    onClose: () => { state.levelUpHeroId = null; renderModals(); },
    onChoose: async (heroId, choiceId) => {
      try {
        const res = await api.levelUp(c.id, heroId, choiceId);
        state.campaign = res.campaign;
        state.levelUpHeroId = null;
        sfx.levelup();
        toast(`${res.hero.name} unlocked ${res.chosen.title}!`, 'gold');
        renderPlay();
        checkPendingLevelUp();
      } catch (e) { toast(e.message, 'bad'); }
    },
  });
}

function renderCombatHud() {
  const cb = state.board.combat;
  if (!cb) return;
  const activeId = state.board.activeUnit;
  const active = cb.units.find((u) => u.id === activeId) || null;
  renderTurnOrder($('turn-order'), cb, activeId);
  renderUnitWindow($('unit-window'), cb, activeId);
  const me = myTurn();
  renderActions($('action-window'), cb, active && active.side === 'party' ? active : null, {
    armedId: state.armed?.id ?? null,
    itemMenuOpen: state.itemMenuOpen,
    disabled: !me,
    onAbility: (a) => { state.itemMenuOpen = false; armAbility(a); },
    onToggleItems: () => { state.itemMenuOpen = !state.itemMenuOpen; state.armed = null; renderCombatHud(); },
    onUseCombatItem: (it) => {
      if (!me) return;
      state.itemMenuOpen = false;
      doAction({ type: 'item', unitId: me.id, itemId: it.id, targetId: me.id });
    },
    onGuard: () => { state.itemMenuOpen = false; if (me) doAction({ type: 'guard', unitId: me.id }); },
    onFlee: () => { state.itemMenuOpen = false; if (me) doAction({ type: 'flee', unitId: me.id }); },
    onEnd: () => { state.itemMenuOpen = false; if (me) doAction({ type: 'endTurn', unitId: me.id }); },
  });
  renderParty($('party'), state.campaign, { activeUnitId: activeId, combat: cb, onInspect: openSheet, onLevelUp: openLevelUp });
  updateHighlights();
}

function canTarget(me, a, u) {
  const friendly = a.kind === 'heal' || a.kind === 'buff';
  if (a.targetType === 'self') return u.id === me.id;
  if (friendly && u.side !== me.side) return false;
  if (!friendly && u.side === me.side && a.kind !== 'skill') return false;
  return R.chebyshev(me, u) <= (a.range ?? 1) + (a.aoe ? a.aoe.size : 0);
}

function updateHighlights() {
  const b = state.board;
  const me = myTurn();
  if (!me) {
    b.setHighlights({});
    return;
  }
  const cb = state.campaign.combat;
  const reach = [...R.reachable(cb, me).keys()].map((k) => k.split(',').map(Number));
  const hl = { reachable: reach };
  if (state.armed) {
    const a = state.armed;
    const max = (a.range ?? 1) + (a.aoe ? a.aoe.size : 0);
    const cells = [];
    for (let y = 0; y < cb.h; y++) for (let x = 0; x < cb.w; x++) if (R.chebyshev(me, { x, y }) <= max) cells.push([x, y]);
    hl.range = cells;
    hl.targets = cb.units.filter((u) => u.alive && canTarget(me, a, u)).map((u) => u.id);
  }
  b.setHighlights(hl);
}

function armAbility(a) {
  const me = myTurn();
  if (!me) return;
  if (me.acted) {
    toast('Action spent — move, or end your turn.', 'bad');
    return;
  }
  sfx.select();
  if (a.targetType === 'self' || (a.kind === 'heal' && a.range === 0)) {
    doAction({ type: 'ability', unitId: me.id, abilityId: a.id });
    return;
  }
  state.armed = state.armed?.id === a.id ? null : a;
  renderCombatHud();
}

function defaultAttack(me) {
  if (me.acted) return null;
  const usable = (a) => a.kind !== 'limit' && a.kind !== 'heal' && a.kind !== 'buff' && (a.usesLeft == null || a.usesLeft > 0) && a.damage;
  return me.abilities.find((a) => usable(a) && a.attackBonus != null) || me.abilities.find(usable) || null;
}

function onCellClick(cell) {
  const me = myTurn();
  if (!me) return;
  const cb = state.campaign.combat;
  const occupant = cb.units.find((u) => u.alive && u.x === cell.x && u.y === cell.y);

  if (state.armed) {
    const a = state.armed;
    if (me.acted) {
      state.armed = null;
      renderCombatHud();
      toast('Action spent — move, or end your turn.', 'bad');
      return;
    }
    if (occupant && canTarget(me, a, occupant)) {
      state.armed = null;
      doAction({ type: 'ability', unitId: me.id, abilityId: a.id, targetId: occupant.id, targetCell: { x: occupant.x, y: occupant.y } });
      return;
    }
    if (a.aoe || a.targetType === 'cell') {
      if (R.chebyshev(me, cell) <= (a.range ?? 1) + (a.aoe ? a.aoe.size : 0)) {
        state.armed = null;
        doAction({ type: 'ability', unitId: me.id, abilityId: a.id, targetCell: { x: cell.x, y: cell.y } });
        return;
      }
    }
    toast('Not a valid target for that.', 'bad');
    return;
  }

  if (occupant && occupant.side === 'enemy') {
    if (me.acted) {
      toast('Action spent — move, or end your turn.', 'bad');
      return;
    }
    const a = defaultAttack(me);
    if (a && canTarget(me, a, occupant)) {
      doAction({ type: 'ability', unitId: me.id, abilityId: a.id, targetId: occupant.id, targetCell: { x: occupant.x, y: occupant.y } });
    } else toast(a ? 'Out of range.' : 'Nothing to attack with.', 'bad');
    return;
  }

  if (!occupant && R.reachable(cb, me).has(`${cell.x},${cell.y}`)) {
    doAction({ type: 'move', unitId: me.id, to: { x: cell.x, y: cell.y } });
    return;
  }
  if (!occupant) toast("You can't reach that square.", 'bad');
}

function onCellHover(cell) {
  const b = state.board;
  const me = myTurn();
  if (!me || !state.armed || !cell) {
    if (b.hl.hover) {
      b.hl.hover = null;
      b.hl.aoe = [];
    }
    return;
  }
  const a = state.armed;
  const cells = [];
  if (a.aoe) {
    const r = a.aoe.size;
    for (const u of state.campaign.combat.units) {
      if (!u.alive) continue;
      const d = R.chebyshev(u, cell);
      if (a.aoe.shape === 'radius' && d <= r) cells.push([u.x, u.y]);
      else if (a.aoe.shape === 'line') {
        const dx = Math.sign(cell.x - me.x);
        const dy = Math.sign(cell.y - me.y);
        for (let i = 1; i <= r; i++) if (u.x === me.x + dx * i && u.y === me.y + dy * i) cells.push([u.x, u.y]);
      } else if (a.aoe.shape === 'cone' && d <= r && (u.x - me.x) * (cell.x - me.x) >= 0 && (u.y - me.y) * (cell.y - me.y) >= 0) {
        cells.push([u.x, u.y]);
      }
    }
  }
  b.hl.hover = cell;
  b.hl.aoe = cells;
}

async function doAction(action) {
  if (isLocked() || !state.campaign?.combat) return;
  state.pending = true;
  state.armed = null;
  state.board.setHighlights({});
  let res = null;
  let err = null;
  try {
    res = await api.action(state.campaign.id, action);
  } catch (e) {
    err = e;
  }
  state.pending = false;
  if (err) {
    toast(err.message, 'bad');
    renderPlay();
    return;
  }
  await apply(res.campaign, res.events, { combatBefore: res.combatBefore });
}

/** Take a server response: animate its events on the board, then snap to the authoritative state. */
async function apply(campaign, events, { combatBefore = null } = {}) {
  const hadCombat = !!state.campaign?.combat;
  state.campaign = campaign;
  if (Array.isArray(events) && events.length && (hadCombat || campaign.combat)) {
    if (combatBefore) state.board.setCombat(combatBefore);
    else if (!state.board.combat) state.board.setCombat(campaign.combat);
    setInCombat(true);
    state.board.start();
    state.animating = true;
    renderCombatHud();
    await playEvents(events, state.board, { onTurnStart: () => renderCombatHud() });
    state.animating = false;
  }
  renderPlay();
  if (campaign.combat?.over) await resolveCombat();
}

async function resolveCombat() {
  if (state.busy || !state.campaign?.combat?.over) return;
  state.busy = true;
  setBusy(true, 'Dobby is narrating the aftermath…');
  let res = null;
  let err = null;
  try {
    res = await api.endCombat(state.campaign.id);
  } catch (e) {
    err = e;
  }
  state.busy = false;
  setBusy(false);
  if (err) {
    toast(err.message, 'bad');
    return;
  }
  state.campaign = res.campaign;
  renderPlay();
  const a = res.aftermath;
  if (!a) return;
  if (a.outcome === 'victory') {
    state.victoryMusicUntil = Date.now() + 18000;
    playMusic('victory', { fadeMs: 800 });
    const bits = [`+${a.xp} XP`];
    if (a.loot?.length) bits.push(`loot: ${a.loot.join(', ')}`);
    toast(`Victory! ${bits.join(' · ')}`, 'gold');
  } else if (a.outcome === 'defeat') toast('The party falls — and wakes up battered. The story goes on.', 'bad');
  else toast('You slip away.', '');
  for (const up of a.levelUps || []) {
    sfx.levelup();
    toast(`${up.name} is now level ${up.level}! (+${up.hpGain} max HP — pick an upgrade!)`, 'gold');
  }
  checkPendingLevelUp();
}

async function sendChat(text) {
  state.victoryMusicUntil = 0;
  const t = String(text || '').trim();
  const c = state.campaign;
  if (!t || !c || c.phase !== 'play' || state.busy) return;
  $('chat-input').value = '';
  state.busy = true;
  $('btn-send').disabled = true;
  renderChoices($('choices'), c, { say: (tx) => sendChat(tx), rollCheck }, { disabled: true });
  const streamEntry = appendStreamingEntry($('log'), t);
  let res = null;
  let err = null;
  try {
    res = await api.chatStream(c.id, t, (delta) => streamEntry.append(delta));
  } catch (streamErr) {
    streamEntry.remove();
    try {
      res = await api.chat(c.id, t);
    } catch (e) {
      err = e;
    }
  }
  state.busy = false;
  $('btn-send').disabled = false;
  if (err) {
    toast(err.message, 'bad');
    renderPlay();
    return;
  }
  if (res.rejected?.length) toast(`Some requested changes were refused: ${res.rejected[0]}`, 'bad');
  await apply(res.campaign, res.events, { combatBefore: res.combatBefore });
  checkPendingLevelUp();
}

async function rollCheck() {
  const c = state.campaign;
  if (!c?.story?.pendingCheck || state.busy) return;
  sfx.dice();
  state.busy = true;
  setBusy(true, 'Rolling…');
  let res = null;
  let err = null;
  try {
    res = await api.check(c.id);
  } catch (e) {
    err = e;
  }
  state.busy = false;
  setBusy(false);
  if (err) {
    toast(err.message, 'bad');
    return;
  }
  await apply(res.campaign, res.events, { combatBefore: res.combatBefore });
}

async function undoLast() {
  const c = state.campaign;
  if (!c || state.busy) return;
  try {
    const { campaign } = await api.undo(c.id);
    state.campaign = campaign;
    if (campaign.phase === 'creation') renderCreate();
    else renderPlay();
    toast('Undid the last table change.');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function rest() {
  const c = state.campaign;
  if (!c || c.phase !== 'play' || state.busy) return;
  if (c.combat && !c.combat.over) {
    toast('No resting in the middle of a battle.', 'bad');
    return;
  }
  if (!confirm('Make camp? The whole party heals to full and the story moves on.')) return;
  state.busy = true;
  setBusy(true, 'The party makes camp…');
  let res = null;
  let err = null;
  try {
    res = await api.rest(c.id);
  } catch (e) {
    err = e;
  }
  state.busy = false;
  setBusy(false);
  if (err) {
    toast(err.message, 'bad');
    return;
  }
  await apply(res.campaign, res.events, { combatBefore: res.combatBefore });
}

// ───────────────────────── polling (shared campaigns) ─────────────────────────

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    const c = state.campaign;
    if (!c || isLocked() || state.armed || document.hidden) return;
    try {
      const fresh = await api.get(c.id, c.version);
      if (!fresh?.campaign || state.campaign?.id !== fresh.campaign.id) return;
      if (fresh.campaign.version <= state.campaign.version) return;
      state.campaign = fresh.campaign;
      if (state.campaign.phase === 'creation') renderCreate();
      else renderPlay();
      if (fresh.campaign.combat?.over) resolveCombat();
    } catch {
      /* transient network hiccup; next tick retries */
    }
  }, 5000);
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

// ───────────────────────── chrome ─────────────────────────

function cycleSpeed() {
  const order = [1, 1.5, 2.5];
  const next = order[(order.indexOf(getSpeed()) + 1) % order.length] || 1;
  setSpeed(next);
  $('btn-speed').textContent = `Speed ×${next}`;
}

function updateMusicBtn() {
  const btn = $('btn-music');
  if (!btn) return;
  const off = isMusicMuted();
  btn.textContent = off ? '🎵×' : '🎵';
  btn.classList.toggle('is-off', off);
  btn.title = off ? 'Music off (click to enable)' : 'Music on (click to mute)';
}

function toggleMusic() {
  unlockMusic();
  setMusicMuted(!isMusicMuted());
  updateMusicBtn();
}

function toggleMute() {
  setMuted(!isMuted());
  $('btn-mute').textContent = isMuted() ? '🔇' : '🔊';
  updateMusicBtn();
}

// ───────────────────────── DM Brain Settings ─────────────────────────

function updateDmBadge(active, health = null) {
  const badge = $('dm-badge');
  if (!badge) return;
  badge.hidden = false;
  if (active) {
    badge.textContent = `DM: ${active.name || active.provider} (${active.model})`;
    return;
  }
  if (health) {
    badge.textContent = health.dm?.mode === 'fast'
      ? `DM: ${health.dm.name || health.dm.provider} (${health.dm.model})`
      : (health.openclaw?.enabled ? `DM: OpenClaw ${health.openclaw.agent}` : 'DM: local');
  }
}

function renderDmModal() {
  renderDmSettingsModal($('dm-settings-modal'), state.dmModal, {
    onClose: () => {
      state.dmModal.open = false;
      renderDmModal();
    },
    onSelectProvider: (id) => {
      const spec = state.dmModal.providers.find((p) => p.id === id);
      if (!spec) return;
      state.dmModal.selectedProvider = id;
      state.dmModal.baseUrl = spec.savedBaseUrl || spec.defaultBaseUrl || '';
      state.dmModal.model = spec.savedModel || spec.defaultModel || '';
      state.dmModal.apiKey = '';
      state.dmModal.clearKey = false;
      state.dmModal.testResult = null;
      renderDmModal();
    },
    onFieldChange: (field, val) => {
      state.dmModal[field] = val;
      if (field === 'apiKey' && val) state.dmModal.clearKey = false;
      if (field === 'model') {
        const sel = $('dm-local-model-select');
        if (sel && sel.value !== val) sel.value = '';
      }
    },
    onClearKey: () => {
      state.dmModal.apiKey = '';
      state.dmModal.clearKey = true;
      renderDmModal();
    },
    onDetectLocal: async () => {
      state.dmModal.detecting = true;
      renderDmModal();
      try {
        const res = await api.detectLocalDm();
        state.dmModal.detected = res.detected || [];
      } catch (err) {
        toast(`Local scan failed: ${err.message}`, 'bad');
        state.dmModal.detected = [];
      } finally {
        state.dmModal.detecting = false;
        renderDmModal();
      }
    },
    onUseDetected: (d) => {
      state.dmModal.selectedProvider = d.provider;
      state.dmModal.baseUrl = d.baseUrl;
      if (d.models && d.models.length) state.dmModal.model = d.models[0];
      state.dmModal.apiKey = '';
      state.dmModal.clearKey = false;
      state.dmModal.testResult = null;
      renderDmModal();
    },
    onTest: async () => {
      state.dmModal.testing = true;
      state.dmModal.testResult = null;
      renderDmModal();
      try {
        const res = await api.testDmSettings({
          provider: state.dmModal.selectedProvider,
          baseUrl: state.dmModal.baseUrl,
          model: state.dmModal.model,
          apiKey: state.dmModal.apiKey,
          clearKey: state.dmModal.clearKey,
        });
        state.dmModal.testResult = res;
      } catch (err) {
        state.dmModal.testResult = { ok: false, latencyMs: 0, error: err.message };
      } finally {
        state.dmModal.testing = false;
        renderDmModal();
      }
    },
    onSave: async () => {
      state.dmModal.saving = true;
      renderDmModal();
      try {
        const res = await api.saveDmSettings({
          provider: state.dmModal.selectedProvider,
          baseUrl: state.dmModal.baseUrl,
          model: state.dmModal.model,
          apiKey: state.dmModal.apiKey,
          clearKey: state.dmModal.clearKey,
        });
        state.dmModal.providers = res.providers || [];
        state.dmModal.active = res.active || null;
        state.dmModal.apiKey = '';
        state.dmModal.clearKey = false;
        state.dmModal.open = false;
        updateDmBadge(res.active);
        toast(`DM switched to ${res.active?.name || res.active?.provider} (${res.active?.model})`, 'good');
      } catch (err) {
        toast(`Could not save DM settings: ${err.message}`, 'bad');
      } finally {
        state.dmModal.saving = false;
        renderDmModal();
      }
    },
  });
}

async function openDmSettings() {
  try {
    const data = await api.getDmSettings();
    const activeId = data.active?.provider || 'spark';
    const spec = (data.providers || []).find((p) => p.id === activeId) || data.providers?.[0];
    state.dmModal = {
      ...state.dmModal,
      open: true,
      providers: data.providers || [],
      active: data.active || null,
      selectedProvider: activeId,
      baseUrl: data.active?.baseUrl || spec?.savedBaseUrl || spec?.defaultBaseUrl || '',
      model: data.active?.model || spec?.savedModel || spec?.defaultModel || '',
      apiKey: '',
      clearKey: false,
      testResult: null,
    };
    renderDmModal();
  } catch (err) {
    toast(`Could not load DM settings: ${err.message}`, 'bad');
  }
}

function wire() {
  $('btn-campaigns').addEventListener('click', showCampaigns);
  $('btn-sheet').addEventListener('click', () => openSheet(state.campaign?.party?.[0]?.id));
  $('btn-dm-settings').addEventListener('click', openDmSettings);
  $('dm-badge').addEventListener('click', openDmSettings);
  $('btn-mobile-log').addEventListener('click', () => {
    const cl = $('combat-log');
    if (cl) cl.classList.toggle('mobile-open');
  });
  document.querySelectorAll('#sidebar-tabs .stab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state.sidebarTab = tab;
      document.querySelectorAll('#sidebar-tabs .stab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      $('party').hidden = tab !== 'party';
      $('journal-quests').hidden = tab !== 'quests';
      $('journal-npcs').hidden = tab !== 'npcs';
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.dmModal.open) {
        state.dmModal.open = false;
        renderDmModal();
      } else if (state.sheetHeroId || state.levelUpHeroId) {
        state.sheetHeroId = null;
        state.levelUpHeroId = null;
        renderModals();
      }
    }
  });
  $('btn-rest').addEventListener('click', rest);
  $('btn-undo').addEventListener('click', undoLast);
  $('btn-export').addEventListener('click', () => state.campaign && exportSave(state.campaign.id));
  $('btn-speed').addEventListener('click', cycleSpeed);
  $('btn-music').addEventListener('click', toggleMusic);
  $('btn-mute').addEventListener('click', toggleMute);
  const onFirstGesture = () => {
    unlockMusic();
    syncMusic();
  };
  document.addEventListener('pointerdown', onFirstGesture, { once: true });
  document.addEventListener('keydown', onFirstGesture, { once: true });
  $('btn-new-campaign').addEventListener('click', newCampaign);
  $('btn-summon').addEventListener('click', () => summon());
  $('btn-start').addEventListener('click', startCampaign);
  $('import-file').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) importSave(f);
    e.target.value = '';
  });
  $('chat-bar').addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat($('chat-input').value);
  });
  $('chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('chat-bar').requestSubmit();
    }
  });
  $('btn-speed').textContent = `Speed ×${getSpeed()}`;
  $('btn-mute').textContent = isMuted() ? '🔇' : '🔊';
}

async function boot() {
  state.board = createBoard($('board'));
  state.board.onCellClick = onCellClick;
  state.board.onCellHover = onCellHover;
  wire();
  try {
    const health = await api.health();
    updateDmBadge(null, health);
    if (health.passcodeRequired && !getPasscode()) {
      const pc = prompt('This table has a passcode. Enter it:');
      if (pc) setPasscode(pc);
    }
  } catch (err) {
    toast(`Can't reach the game server: ${err.message}`, 'bad');
  }
  await showCampaigns();
  window.__dobbyDnd = { state, api };
}

boot();
