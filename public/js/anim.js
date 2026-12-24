// anim.js — every engine event becomes a visible beat. Nothing resolves silently.

import { condInfo } from './rules.js';
import { sfx } from './audio.js';

const TAU = Math.PI * 2;

let SPEED = Number(localStorage.getItem('dobby-dnd-speed') || 1) || 1;
export function getSpeed() {
  return SPEED;
}
export function setSpeed(v) {
  SPEED = v;
  localStorage.setItem('dobby-dnd-speed', String(v));
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const lerp = (a, b, t) => a + (b - a) * t;

export function wait(ms) {
  return new Promise((r) => setTimeout(r, Math.max(0, ms / SPEED)));
}

export function tween(ms, fn) {
  const dur = Math.max(1, ms / SPEED);
  return new Promise((resolve) => {
    const t0 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        fn(1);
      } catch (err) {
        console.error(err);
      }
      resolve();
    };
    const timer = setTimeout(finish, dur * 2 + 300); // background tabs don't fire rAF
    const step = (now) => {
      if (done) return;
      const t = Math.min(1, (now - t0) / dur);
      try {
        fn(t);
      } catch (err) {
        console.error(err);
      }
      if (t >= 1) {
        done = true;
        clearTimeout(timer);
        resolve();
      } else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// ───────────────────────── fx primitives ─────────────────────────

function fx(board, life, draw) {
  board.fx.push({ born: performance.now(), life: Math.max(1, life / SPEED), draw });
}

const at = (board, cell) => board.cellCenter(cell.x, cell.y);
const upos = (board, u) => board.unitPos(u);

function text(board, pos, str, { color = '#ffffff', size = 0.34, life = 900, dy = 0 } = {}) {
  board.texts.push({ x: pos.x, y: pos.y, text: str, color, size, dy, born: performance.now(), life: life / SPEED });
}

function slash(board, pos, { color = '#ffffff', size = 1, life = 260, angle = null } = {}) {
  const r = board.cell * 0.6 * size;
  const ang = angle == null ? -Math.PI / 4 + (Math.random() - 0.5) * 1.2 : angle;
  fx(board, life, (ctx, t) => {
    ctx.translate(pos.x, pos.y);
    ctx.rotate(ang);
    ctx.globalAlpha = 1 - t * t;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, board.cell * 0.14 * (1 - t * 0.6));
    ctx.lineCap = 'round';
    const a0 = -1.1 + t * 1.3;
    ctx.beginPath();
    ctx.arc(0, 0, r, a0, a0 + 1.5);
    ctx.stroke();
  });
}

/** Star-burst hit spark: the instant a blow lands. */
function impact(board, pos, { color = '#ffffff', life = 200 } = {}) {
  fx(board, life, (ctx, t) => {
    ctx.globalAlpha = 1 - t;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, board.cell * (0.1 + 0.26 * ease(t)), 0, TAU);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, board.cell * 0.05);
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      const r0 = board.cell * (0.22 + 0.3 * t);
      const r1 = r0 + board.cell * 0.18;
      ctx.beginPath();
      ctx.moveTo(pos.x + Math.cos(a) * r0, pos.y + Math.sin(a) * r0);
      ctx.lineTo(pos.x + Math.cos(a) * r1, pos.y + Math.sin(a) * r1);
      ctx.stroke();
    }
  });
}

function pierce(board, from, to, { color = '#ffffff', life = 220 } = {}) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  fx(board, life, (ctx, t) => {
    const head = Math.min(1, t * 1.6);
    const tail = Math.max(0, t * 1.6 - 0.5);
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, board.cell * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x + ux * len * tail, from.y + uy * len * tail);
    ctx.lineTo(from.x + ux * len * head, from.y + uy * len * head);
    ctx.stroke();
  });
}

function ring(board, pos, { color = '#ffffff', maxR = 0.8, life = 420, width = 0.08 } = {}) {
  fx(board, life, (ctx, t) => {
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, board.cell * width * (1 - t * 0.5));
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, board.cell * maxR * ease(t), 0, TAU);
    ctx.stroke();
  });
}

function burst(board, pos, { color = '#ffb040', count = 12, radius = 0.9, life = 520, size = 0.09 } = {}) {
  const parts = Array.from({ length: count }, () => ({
    a: Math.random() * TAU,
    d: (0.35 + Math.random() * 0.65) * radius,
    s: (0.5 + Math.random()) * size,
  }));
  fx(board, life, (ctx, t) => {
    ctx.fillStyle = color;
    ctx.globalAlpha = 1 - t;
    for (const p of parts) {
      const d = board.cell * p.d * ease(t);
      ctx.beginPath();
      ctx.arc(pos.x + Math.cos(p.a) * d, pos.y + Math.sin(p.a) * d, Math.max(1, board.cell * p.s * (1 - t * 0.6)), 0, TAU);
      ctx.fill();
    }
  });
}

function projectile(board, from, to, { color = '#ffd24a', size = 0.12, life = 240, trail = 6 } = {}) {
  fx(board, life, (ctx, t) => {
    const k = ease(t);
    for (let i = trail; i >= 0; i--) {
      const kk = Math.max(0, k - i * 0.04);
      const tx = from.x + (to.x - from.x) * kk;
      const ty = from.y + (to.y - from.y) * kk;
      ctx.globalAlpha = (1 - i / (trail + 1)) * 0.9;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tx, ty, Math.max(1, board.cell * size * (1 - i / (trail + 2))), 0, TAU);
      ctx.fill();
    }
  });
}

function pillar(board, pos, { color = '#fff6c8', width = 0.5, life = 520 } = {}) {
  fx(board, life, (ctx, t) => {
    const w = board.cell * width * (1 - t * 0.6);
    const g = ctx.createLinearGradient(pos.x - w, 0, pos.x + w, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, color);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.fillStyle = g;
    ctx.fillRect(pos.x - w, 0, w * 2, pos.y + board.cell * 0.4);
  });
}

function bolt(board, from, to, { color = '#cfe8ff', life = 260 } = {}) {
  const segs = 7;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const k = i / segs;
    const jitter = i > 0 && i < segs ? (Math.random() - 0.5) * board.cell * 0.5 : 0;
    pts.push([from.x + (to.x - from.x) * k + jitter, from.y + (to.y - from.y) * k + jitter]);
  }
  fx(board, life, (ctx, t) => {
    ctx.globalAlpha = 1 - t;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, board.cell * 0.09 * (1 - t * 0.5));
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, board.cell * 0.03);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  });
}

function beam(board, from, to, { color = '#c86aff', width = 0.14, life = 320 } = {}) {
  fx(board, life, (ctx, t) => {
    ctx.globalAlpha = 1 - t;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, board.cell * width * (1 - t * 0.5));
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, board.cell * width * 0.3 * (1 - t * 0.5));
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  });
}

function sparkle(board, pos, { color = '#8dffb0', count = 10, life = 700 } = {}) {
  const parts = Array.from({ length: count }, () => ({ dx: (Math.random() - 0.5) * 0.9, dy: Math.random() * 0.9, s: 0.04 + Math.random() * 0.05, d: Math.random() * 0.3 }));
  fx(board, life, (ctx, t) => {
    ctx.fillStyle = color;
    for (const p of parts) {
      const y = pos.y + board.cell * (0.45 - (p.dy + t * 0.9));
      const x = pos.x + board.cell * p.dx * (0.6 + 0.4 * Math.sin(t * 6 + p.d * 20));
      ctx.globalAlpha = Math.sin(Math.PI * t);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1, board.cell * p.s), 0, TAU);
      ctx.fill();
    }
  });
}

function shield(board, pos, { color = '#cfe6ff', life = 400 } = {}) {
  fx(board, life, (ctx, t) => {
    const r = board.cell * (0.5 + 0.12 * Math.sin(Math.PI * t));
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, board.cell * 0.07);
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * TAU + Math.PI / 6;
      const x = pos.x + Math.cos(a) * r;
      const y = pos.y + Math.sin(a) * r;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.stroke();
    ctx.globalAlpha = (1 - t) * 0.18;
    ctx.fillStyle = color;
    ctx.fill();
  });
}

function swirl(board, pos, { color = '#c86aff', life = 600 } = {}) {
  fx(board, life, (ctx, t) => {
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, board.cell * 0.05);
    ctx.lineCap = 'round';
    for (let arm = 0; arm < 3; arm++) {
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const k = i / 14;
        const a = arm * (TAU / 3) + k * 4 + t * 5;
        const rr = board.cell * 0.6 * (1 - k * 0.7);
        const x = pos.x + Math.cos(a) * rr;
        const y = pos.y + Math.sin(a) * rr;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
  });
}

// ───────────────────────── casting ─────────────────────────

async function castFx(ev, board, caster, targets, center) {
  const from = upos(board, caster);
  const anim = ev.anim || 'slash';
  const to = center ? at(board, center) : targets[0] ? upos(board, targets[0]) : from;
  const tpos = targets.map((t) => upos(board, t));
  const hits = tpos.length ? tpos : [to];

  if (ev.kind === 'limit') {
    board.showBanner('LIMIT BREAK', { sub: ev.ability, color: '#ffe08a', big: true, life: 1100 / SPEED });
    board.screenFlash('#fff6c8', 0.3, 500 / SPEED);
    await wait(380);
  }

  switch (anim) {
    case 'arrow':
      sfx.arrow();
      for (const p of hits) projectile(board, from, p, { color: '#e8e0c8', size: 0.08, life: 220 });
      await wait(230);
      break;
    case 'fire':
      sfx.fire();
      projectile(board, from, to, { color: '#ff8a2a', size: 0.2, life: 260, trail: 8 });
      await wait(250);
      burst(board, to, { color: '#ff8a2a', count: 16, radius: 1.0, life: 520, size: 0.11 });
      ring(board, to, { color: '#ffd24a', maxR: 1.1, life: 420 });
      board.shake = Math.max(board.shake, 6);
      break;
    case 'ice':
      sfx.ice();
      for (const p of hits) projectile(board, from, p, { color: '#bfe8ff', size: 0.12, life: 240, trail: 4 });
      await wait(240);
      for (const p of hits) {
        burst(board, p, { color: '#dff4ff', count: 10, radius: 0.7, life: 480, size: 0.07 });
        ring(board, p, { color: '#9fd8ff', maxR: 0.7, life: 380 });
      }
      break;
    case 'lightning':
      sfx.zap();
      for (const p of hits) bolt(board, { x: p.x + board.cell * 0.3, y: p.y - board.cell * 4 }, p, { color: '#cfe8ff', life: 300 });
      board.screenFlash('#cfe8ff', 0.28, 250 / SPEED);
      await wait(160);
      for (const p of hits) burst(board, p, { color: '#fff6a8', count: 8, radius: 0.6, life: 380, size: 0.06 });
      break;
    case 'arcane':
      sfx.arcane();
      ring(board, from, { color: '#c86aff', maxR: 0.8, life: 380 });
      for (const p of hits) beam(board, from, p, { color: '#c86aff', life: 340 });
      await wait(300);
      for (const p of hits) burst(board, p, { color: '#e0a8ff', count: 10, radius: 0.7, life: 420, size: 0.07 });
      break;
    case 'heal':
      sfx.heal();
      for (const p of hits) sparkle(board, p, { color: '#8dffb0', count: 12, life: 700 });
      await wait(300);
      break;
    case 'shield':
      sfx.shield();
      for (const p of hits) shield(board, p, { color: '#cfe6ff', life: 480 });
      await wait(300);
      break;
    case 'curse':
      sfx.curse();
      for (const p of hits) swirl(board, p, { color: '#c86aff', life: 620 });
      await wait(380);
      break;
    case 'smite':
      sfx.smite();
      for (const p of hits) {
        pillar(board, p, { color: '#fff6c8', width: 0.55, life: 560 });
        ring(board, p, { color: '#ffe08a', maxR: 1.3, life: 520, width: 0.12 });
        burst(board, p, { color: '#fff6c8', count: 18, radius: 1.2, life: 620, size: 0.1 });
      }
      board.screenFlash('#fff6c8', 0.5, 450 / SPEED);
      board.shake = Math.max(board.shake, 14);
      await wait(420);
      break;
    default: {
      // melee: lunge at the first target, strike on arrival
      const p = tpos[0] || to;
      sfx.swing();
      const dxc = (p.x - from.x) / board.cell;
      const dyc = (p.y - from.y) / board.cell;
      const len = Math.hypot(dxc, dyc) || 1;
      const reach = Math.min(0.75, len * 0.9) / len;
      await tween(150, (t) => {
        const k = Math.sin(Math.PI * t) * reach;
        caster.dx = dxc * k;
        caster.dy = dyc * k;
      });
      caster.dx = 0;
      caster.dy = 0;
      const hot = anim === 'slash_heavy' ? '#ffd24a' : '#ffffff';
      if (anim === 'pierce') pierce(board, from, p, { color: '#ffffff' });
      else if (anim === 'blunt') {
        ring(board, p, { color: '#ffe0c0', maxR: 0.9, life: 340, width: 0.14 });
        burst(board, p, { color: '#ffe0c0', count: 8, radius: 0.6, life: 320, size: 0.08 });
      } else {
        // two crossing arcs so the cut reads at any zoom
        slash(board, p, { color: hot, size: anim === 'slash_heavy' ? 1.35 : 1, angle: -Math.PI / 4 });
        slash(board, p, { color: hot, size: anim === 'slash_heavy' ? 1.1 : 0.85, angle: Math.PI / 4, life: 300 });
      }
      impact(board, p, { color: anim === 'blunt' ? '#ffe0c0' : hot });
      board.shake = Math.max(board.shake, anim === 'slash_heavy' ? 8 : 3);
      for (const q of tpos.slice(1)) slash(board, q, { color: '#ffffff', size: 0.9 });
      await wait(120);
    }
  }
}

// ───────────────────────── event handlers ─────────────────────────

const HANDLERS = {
  async turn_start(ev, board, hooks) {
    const u = board.unit(ev.unit);
    if (!u) return;
    board.activeUnit = u.id;
    hooks.onTurnStart?.(u.id);
    if (u.side === 'party') sfx.turn();
    else sfx.enemyTurn();
    board.showBanner(u.name, { sub: u.side === 'party' ? 'your move' : 'enemy turn', color: u.side === 'party' ? '#9fd0ff' : '#ff9a9a', life: 900 / SPEED });
    await wait(600);
  },

  async round_start(ev, board) {
    board.showBanner(`Round ${ev.round}`, { color: '#ffe9a8', big: true, life: 1100 / SPEED });
    await wait(850);
  },

  async move(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    for (const step of (ev.path || []).slice(1)) {
      const sx = step.x - u.x;
      const sy = step.y - u.y;
      sfx.step();
      await tween(140, (t) => {
        const e = ease(t);
        u.dx = sx * e;
        u.dy = sy * e;
        u.hop = Math.sin(Math.PI * t) * 0.16;
      });
      u.x = step.x;
      u.y = step.y;
      u.dx = 0;
      u.dy = 0;
      u.hop = 0;
    }
  },

  async cast(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    const targets = (ev.targets || []).map((id) => board.unit(id)).filter(Boolean);
    const center = ev.center ? { x: ev.center.x, y: ev.center.y } : null;
    if (ev.kind !== 'limit') {
      board.showBanner(ev.ability, { sub: u.name, color: u.side === 'party' ? '#cfe6ff' : '#ffd0d0', life: 850 / SPEED });
    }
    await tween(240, (t) => {
      u.scale = 1 + 0.2 * Math.sin(Math.PI * t);
      u.flash = 0.45 * Math.sin(Math.PI * t);
    });
    u.scale = 1;
    u.flash = 0;
    await castFx(ev, board, u, targets, center);
  },

  async attack_roll(ev, board) {
    const a = board.unit(ev.attacker);
    if (!a) return;
    sfx.dice();
    const p = upos(board, a);
    const sign = ev.bonus >= 0 ? '+' : '−';
    text(board, p, `${ev.natural} ${sign} ${Math.abs(ev.bonus)} = ${ev.total}`, {
      color: ev.crit ? '#ffd866' : ev.hit ? '#ffffff' : '#b8b8c8',
      size: 0.32,
      life: 950,
    });
    if (ev.crit) text(board, p, 'CRITICAL!', { color: '#ffd866', size: 0.42, life: 1100, dy: 0.45 });
    await wait(360);
  },

  async save(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    sfx.dice();
    text(board, upos(board, t), `${String(ev.ability).toUpperCase()} save ${ev.total} vs DC ${ev.dc}`, {
      color: ev.success ? '#9fe0a8' : '#ffb0a0',
      size: 0.26,
      life: 1050,
    });
    await wait(400);
  },

  async damage(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    if (ev.crit) sfx.crit();
    else sfx.hit();
    board.shake = Math.max(board.shake, ev.crit ? 11 : 5);
    text(board, upos(board, t), `${ev.crit ? 'CRIT ' : ''}−${ev.amount}`, {
      color: ev.crit ? '#ffd866' : ev.dot ? '#c8a0ff' : '#ff6b6b',
      size: ev.crit ? 0.52 : 0.38,
      life: 1050,
    });
    const before = t.hp;
    await tween(220, (k) => {
      t.flash = 1 - k;
      t.shakeX = (Math.random() - 0.5) * 10 * (1 - k);
      t.hpShown = lerp(before, ev.hp, k);
    });
    t.hp = ev.hp;
    t.hpShown = undefined;
    t.flash = 0;
    t.shakeX = 0;
  },

  async miss(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    sfx.miss();
    text(board, upos(board, t), 'DODGE', { color: '#c9c9d8', size: 0.34, life: 850 });
    const dir = Math.random() < 0.5 ? -1 : 1;
    await tween(320, (k) => {
      t.dx = dir * 0.55 * Math.sin(Math.PI * k);
      t.alpha = 1 - 0.55 * Math.sin(Math.PI * k);
      t.scale = 1 - 0.08 * Math.sin(Math.PI * k);
    });
    t.scale = 1;
    t.dx = 0;
    t.alpha = 1;
  },

  async block(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    sfx.block();
    shield(board, upos(board, t), { color: '#cfe6ff', life: 380 });
    text(board, upos(board, t), 'BLOCK', { color: '#cfe6ff', size: 0.34, life: 850 });
    await wait(300);
  },

  async heal(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    sparkle(board, upos(board, t), { color: '#8dffb0', count: 10, life: 700 });
    text(board, upos(board, t), `+${ev.amount}`, { color: '#8dffb0', size: 0.38, life: 1000 });
    const before = t.hp;
    await tween(250, (k) => {
      t.hpShown = lerp(before, ev.hp, k);
    });
    t.hp = ev.hp;
    t.hpShown = undefined;
  },

  async condition(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    if (!t.conditions.some((c) => c.name === ev.condition)) t.conditions.push({ name: ev.condition, duration: ev.duration });
    const info = condInfo(ev.condition);
    text(board, upos(board, t), `${info.icon} ${info.label}`, { color: '#ffd0a0', size: 0.28, life: 1100 });
    await wait(240);
  },

  async condition_end(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    u.conditions = (u.conditions || []).filter((c) => c.name !== ev.condition);
    if (ev.condition === 'guarded') u.guarded = false;
    const info = condInfo(ev.condition);
    text(board, upos(board, u), `${info.label} ends`, { color: '#a8b0c8', size: 0.22, life: 700 });
    await wait(110);
  },

  async buff(ev, board) {
    const t = board.unit(ev.target);
    if (!t) return;
    t.acBuffs = t.acBuffs || [];
    t.acBuffs.push({ ac: ev.ac, duration: ev.duration || 2 });
    sfx.shield();
    ring(board, upos(board, t), { color: '#ffe9a8', maxR: 0.7, life: 450 });
    text(board, upos(board, t), `${ev.ac > 0 ? '+' : ''}${ev.ac} AC`, { color: '#ffe9a8', size: 0.28, life: 900 });
    await wait(260);
  },

  async buff_end(ev, board) {
    const u = board.unit(ev.unit);
    if (u?.acBuffs?.length) u.acBuffs.shift();
    await wait(60);
  },

  async guard(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    u.guarded = true;
    if (!u.conditions.some((c) => c.name === 'guarded')) u.conditions.push({ name: 'guarded', duration: 1 });
    sfx.shield();
    shield(board, upos(board, u), { color: '#9fd0ff', life: 500 });
    text(board, upos(board, u), 'GUARD', { color: '#9fd0ff', size: 0.3, life: 850 });
    await wait(340);
  },

  async death(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    sfx.death();
    burst(board, upos(board, u), { color: u.side === 'enemy' ? '#ff9a9a' : '#9fd0ff', count: 14, radius: 0.9, life: 600 });
    await tween(520, (k) => {
      u.alpha = 1 - k;
      u.scale = 1 - 0.3 * k;
      u.rot = (u.side === 'enemy' ? 1 : -1) * k * 0.9;
    });
    u.alive = false;
    u.alpha = 0;
    u.hidden = true;
  },

  async skip(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    swirl(board, upos(board, u), { color: '#ffe9a8', life: 600 });
    text(board, upos(board, u), 'STUNNED', { color: '#ffe9a8', size: 0.3, life: 900 });
    await wait(500);
  },

  async flee_failed(ev, board) {
    const u = board.unit(ev.unit);
    if (!u) return;
    sfx.miss();
    text(board, upos(board, u), "Can't escape!", { color: '#ffb0a0', size: 0.3, life: 900 });
    await wait(450);
  },

  async combat_end(ev, board) {
    if (ev.outcome === 'victory') {
      sfx.victory();
      const sub = ev.reward?.xp ? `+${ev.reward.xp} XP` : '';
      board.showBanner('VICTORY', { sub, color: '#ffe9a8', big: true, life: 1900 / SPEED });
      board.screenFlash('#fff6c8', 0.25, 600 / SPEED);
    } else if (ev.outcome === 'defeat') {
      sfx.defeat();
      board.showBanner('DEFEAT', { sub: 'the party falls…', color: '#ff6b6b', big: true, life: 1900 / SPEED });
    } else {
      sfx.flee();
      board.showBanner('ESCAPED', { color: '#c9c9d8', big: true, life: 1400 / SPEED });
    }
    await wait(1500);
  },

  async combat_over() {
    await wait(150);
  },

  async dm_banner(ev, board) {
    board.showBanner(ev.text || 'The DM speaks', { color: '#ffe9a8', life: 1200 / SPEED });
    await wait(700);
  },

  async dm_spawn(ev, board) {
    board.showBanner('Reinforcements', { sub: (ev.names || []).join(', '), color: '#ffb0a0', life: 1100 / SPEED });
    await wait(500);
  },

  async dm_alter(ev, board) {
    const u = board.unit(ev.unit);
    if (u) {
      u.name = ev.name || u.name;
      if (ev.hp != null) u.hp = ev.hp;
      swirl(board, upos(board, u), { color: '#ffe9a8', life: 600 });
    }
    await wait(360);
  },

  async dm_terrain(ev, board) {
    for (const cell of ev.cells || []) {
      if (board.combat?.tiles?.[cell.y]) board.combat.tiles[cell.y][cell.x] = cell.tile;
    }
    board.showBanner('The ground shifts', { color: '#cfe6ff', life: 900 / SPEED });
    await wait(420);
  },

  async dm_end(ev, board) {
    board.showBanner(String(ev.outcome || 'ended').toUpperCase(), { color: '#ffe9a8', big: true, life: 1400 / SPEED });
    await wait(900);
  },
};

/** Play a batch of engine events in order. `hooks.onTurnStart(unitId)` fires as turns change. */
export async function playEvents(events, board, hooks = {}) {
  for (const ev of events || []) {
    const fn = HANDLERS[ev.type];
    try {
      if (fn) await fn(ev, board, hooks);
      else await wait(60);
    } catch (err) {
      console.error('animation failed for event', ev, err);
    }
    hooks.onEvent?.(ev);
  }
}
