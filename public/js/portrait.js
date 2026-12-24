// portrait.js — procedural art. No image files: every hero and monster is drawn from its spec.

const TAU = Math.PI * 2;

function rgb(hex) {
  const h = String(hex || '#888888').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '8');
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [136, 136, 136];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function shade(hex, amt) {
  const [r, g, b] = rgb(hex);
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt))));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

const circ = (ctx, x, y, r, fill) => {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
};
const ell = (ctx, x, y, rx, ry, fill, rot = 0) => {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
};
const poly = (ctx, pts, fill) => {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
};
const line = (ctx, x1, y1, x2, y2, color, w) => {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.5, w);
  ctx.lineCap = 'round';
  ctx.stroke();
};
const glowEyes = (ctx, dx, y, r, color) => {
  circ(ctx, -dx, y, r, color);
  circ(ctx, dx, y, r, color);
};

function drawWeapon(ctx, kind, r, accent, primary) {
  ctx.save();
  ctx.translate(r * 0.62, r * 0.74);
  ctx.rotate(-0.3);
  const steel = '#cfd6e4';
  const wood = '#7a5a34';
  switch (kind) {
    case 'axe':
      line(ctx, 0, r * 0.34, 0, -r * 0.32, wood, r * 0.07);
      poly(ctx, [[0, -r * 0.34], [r * 0.28, -r * 0.5], [r * 0.28, -r * 0.1]], steel);
      break;
    case 'hammer':
      line(ctx, 0, r * 0.34, 0, -r * 0.22, wood, r * 0.07);
      ctx.fillStyle = steel;
      ctx.fillRect(-r * 0.2, -r * 0.4, r * 0.4, r * 0.2);
      break;
    case 'bow':
      ctx.beginPath();
      ctx.arc(-r * 0.1, 0, r * 0.4, -1.1, 1.1);
      ctx.strokeStyle = wood;
      ctx.lineWidth = r * 0.07;
      ctx.stroke();
      line(ctx, -r * 0.02, -r * 0.36, -r * 0.02, r * 0.36, '#e8e8f0', r * 0.02);
      break;
    case 'staff':
      line(ctx, 0, r * 0.38, 0, -r * 0.38, wood, r * 0.06);
      circ(ctx, 0, -r * 0.44, r * 0.1, accent);
      break;
    case 'dagger':
      line(ctx, 0, r * 0.14, 0, -r * 0.26, steel, r * 0.06);
      line(ctx, -r * 0.1, r * 0.14, r * 0.1, r * 0.14, accent, r * 0.05);
      break;
    case 'spear':
      line(ctx, 0, r * 0.42, 0, -r * 0.36, wood, r * 0.05);
      poly(ctx, [[0, -r * 0.6], [r * 0.09, -r * 0.34], [-r * 0.09, -r * 0.34]], steel);
      break;
    case 'fist':
      circ(ctx, 0, 0, r * 0.14, primary);
      break;
    default:
      line(ctx, 0, r * 0.16, 0, -r * 0.46, steel, r * 0.07);
      line(ctx, -r * 0.13, r * 0.16, r * 0.13, r * 0.16, accent, r * 0.055);
  }
  ctx.restore();
}

/** Hero bust from a portrait spec. Coordinates are centred on (cx, cy) with radius r. */
export function drawHero(ctx, spec, cx, cy, r) {
  const p = spec || {};
  const skin = p.skin || '#e0b090';
  const hair = p.hair || '#3a2a1a';
  const primary = p.primary || '#3b5ea8';
  const accent = p.accent || '#e8c66a';
  const feature = p.feature || 'none';
  const sw = p.build === 'heavy' ? 0.95 : p.build === 'light' ? 0.62 : 0.78;

  ctx.save();
  ctx.translate(cx, cy);

  // behind the head
  if (feature === 'hood') ell(ctx, 0, -r * 0.05, r * 0.58, r * 0.62, shade(primary, -0.4));
  else if (feature !== 'bald') ell(ctx, 0, -r * 0.12, r * 0.48, r * 0.5, shade(hair, -0.2));

  // torso
  ell(ctx, 0, r * 0.98, r * sw, r * 0.6, primary);
  ell(ctx, 0, r * 1.08, r * sw * 0.5, r * 0.36, shade(primary, -0.3));
  poly(ctx, [[-r * 0.3, r * 0.45], [0, r * 0.75], [r * 0.3, r * 0.45], [0, r * 0.55]], accent);

  // neck + head
  ell(ctx, 0, r * 0.36, r * 0.17, r * 0.2, shade(skin, -0.18));
  ell(ctx, 0, -r * 0.06, r * 0.42, r * 0.47, skin);
  ell(ctx, -r * 0.43, -r * 0.03, r * 0.07, r * 0.12, shade(skin, -0.12));
  ell(ctx, r * 0.43, -r * 0.03, r * 0.07, r * 0.12, shade(skin, -0.12));

  // face
  circ(ctx, -r * 0.16, -r * 0.08, r * 0.055, '#16161d');
  circ(ctx, r * 0.16, -r * 0.08, r * 0.055, '#16161d');
  line(ctx, -r * 0.25, -r * 0.2, -r * 0.08, -r * 0.22, shade(hair, -0.2), r * 0.045);
  line(ctx, r * 0.08, -r * 0.22, r * 0.25, -r * 0.2, shade(hair, -0.2), r * 0.045);
  ctx.beginPath();
  ctx.arc(0, r * 0.08, r * 0.12, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.strokeStyle = shade(skin, -0.45);
  ctx.lineWidth = r * 0.035;
  ctx.stroke();

  // front hair / hood rim
  if (feature === 'hood') {
    ctx.beginPath();
    ctx.arc(0, -r * 0.06, r * 0.5, Math.PI * 1.05, Math.PI * 1.95);
    ctx.strokeStyle = shade(primary, -0.15);
    ctx.lineWidth = r * 0.13;
    ctx.stroke();
  } else if (feature !== 'bald') {
    ctx.beginPath();
    ctx.arc(0, -r * 0.14, r * 0.43, Math.PI * 1.02, Math.PI * 1.98);
    ctx.closePath();
    ctx.fillStyle = hair;
    ctx.fill();
    ell(ctx, -r * 0.2, -r * 0.42, r * 0.2, r * 0.1, shade(hair, 0.12), -0.4);
  }

  // extras
  if (feature === 'beard') {
    ctx.beginPath();
    ctx.arc(0, r * 0.04, r * 0.4, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.closePath();
    ctx.fillStyle = shade(hair, -0.1);
    ctx.fill();
  }
  if (feature === 'scar') line(ctx, r * 0.1, -r * 0.3, r * 0.26, r * 0.05, '#a84848', r * 0.04);
  if (feature === 'mask') {
    poly(ctx, [[-r * 0.42, -r * 0.2], [r * 0.42, -r * 0.2], [r * 0.36, r * 0.04], [-r * 0.36, r * 0.04]], '#1c1c24');
    circ(ctx, -r * 0.16, -r * 0.09, r * 0.045, '#e8e8f0');
    circ(ctx, r * 0.16, -r * 0.09, r * 0.045, '#e8e8f0');
  }
  if (feature === 'crown') {
    poly(
      ctx,
      [[-r * 0.34, -r * 0.42], [-r * 0.34, -r * 0.68], [-r * 0.17, -r * 0.52], [0, -r * 0.74], [r * 0.17, -r * 0.52], [r * 0.34, -r * 0.68], [r * 0.34, -r * 0.42]],
      accent,
    );
  }
  if (feature === 'horns') {
    poly(ctx, [[-r * 0.3, -r * 0.4], [-r * 0.48, -r * 0.78], [-r * 0.16, -r * 0.5]], '#d8d0c0');
    poly(ctx, [[r * 0.3, -r * 0.4], [r * 0.48, -r * 0.78], [r * 0.16, -r * 0.5]], '#d8d0c0');
  }

  drawWeapon(ctx, p.weapon || 'sword', r, accent, primary);
  ctx.restore();
}

const MONSTERS = {
  goblin(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.7, r * 0.5, '#4a3a2a');
    poly(ctx, [[-r * 0.38, -r * 0.2], [-r * 0.88, -r * 0.45], [-r * 0.42, r * 0.12]], '#6f9a48');
    poly(ctx, [[r * 0.38, -r * 0.2], [r * 0.88, -r * 0.45], [r * 0.42, r * 0.12]], '#6f9a48');
    ell(ctx, 0, -r * 0.05, r * 0.45, r * 0.42, '#7fae52');
    glowEyes(ctx, r * 0.17, -r * 0.1, r * 0.08, '#ffe14a');
    circ(ctx, -r * 0.17, -r * 0.1, r * 0.035, '#111');
    circ(ctx, r * 0.17, -r * 0.1, r * 0.035, '#111');
    poly(ctx, [[-r * 0.2, r * 0.18], [r * 0.2, r * 0.18], [0, r * 0.3]], '#3a5a28');
    line(ctx, -r * 0.16, r * 0.3, r * 0.16, r * 0.3, '#2a3a1a', r * 0.04);
    poly(ctx, [[-r * 0.12, r * 0.3], [-r * 0.08, r * 0.42], [-r * 0.04, r * 0.3]], '#f4f0e0');
    poly(ctx, [[r * 0.12, r * 0.3], [r * 0.08, r * 0.42], [r * 0.04, r * 0.3]], '#f4f0e0');
  },
  kobold(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.6, r * 0.45, '#6a4a2a');
    poly(ctx, [[-r * 0.25, -r * 0.38], [-r * 0.32, -r * 0.7], [-r * 0.1, -r * 0.45]], '#e8dcc0');
    poly(ctx, [[r * 0.25, -r * 0.38], [r * 0.32, -r * 0.7], [r * 0.1, -r * 0.45]], '#e8dcc0');
    ell(ctx, 0, -r * 0.08, r * 0.42, r * 0.4, '#c98a4a');
    ell(ctx, 0, r * 0.12, r * 0.26, r * 0.2, '#b87a3a');
    glowEyes(ctx, r * 0.15, -r * 0.12, r * 0.07, '#ffd24a');
    circ(ctx, -r * 0.15, -r * 0.12, r * 0.03, '#111');
    circ(ctx, r * 0.15, -r * 0.12, r * 0.03, '#111');
    circ(ctx, -r * 0.08, r * 0.1, r * 0.03, '#3a2410');
    circ(ctx, r * 0.08, r * 0.1, r * 0.03, '#3a2410');
  },
  skeleton(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.6, r * 0.45, '#3a3a44');
    ell(ctx, 0, -r * 0.08, r * 0.42, r * 0.45, '#e8e4d8');
    ell(ctx, 0, r * 0.28, r * 0.26, r * 0.18, '#e8e4d8');
    ell(ctx, -r * 0.17, -r * 0.1, r * 0.11, r * 0.13, '#14141a');
    ell(ctx, r * 0.17, -r * 0.1, r * 0.11, r * 0.13, '#14141a');
    circ(ctx, -r * 0.17, -r * 0.08, r * 0.04, '#ff5a4a');
    circ(ctx, r * 0.17, -r * 0.08, r * 0.04, '#ff5a4a');
    poly(ctx, [[0, r * 0.02], [-r * 0.07, r * 0.16], [r * 0.07, r * 0.16]], '#14141a');
    for (let i = -2; i <= 2; i++) line(ctx, i * r * 0.08, r * 0.22, i * r * 0.08, r * 0.38, '#8a8678', r * 0.025);
  },
  wolf(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.7, r * 0.45, '#4a4a52');
    poly(ctx, [[-r * 0.42, -r * 0.25], [-r * 0.34, -r * 0.78], [-r * 0.1, -r * 0.4]], '#6a6a74');
    poly(ctx, [[r * 0.42, -r * 0.25], [r * 0.34, -r * 0.78], [r * 0.1, -r * 0.4]], '#6a6a74');
    ell(ctx, 0, -r * 0.05, r * 0.48, r * 0.42, '#7a7a86');
    ell(ctx, 0, r * 0.22, r * 0.26, r * 0.24, '#8e8e9a');
    ell(ctx, 0, r * 0.12, r * 0.09, r * 0.06, '#1a1a20');
    glowEyes(ctx, r * 0.2, -r * 0.12, r * 0.07, '#ffd24a');
    circ(ctx, -r * 0.2, -r * 0.12, r * 0.03, '#111');
    circ(ctx, r * 0.2, -r * 0.12, r * 0.03, '#111');
    poly(ctx, [[-r * 0.14, r * 0.34], [-r * 0.1, r * 0.48], [-r * 0.06, r * 0.34]], '#f4f4f8');
    poly(ctx, [[r * 0.14, r * 0.34], [r * 0.1, r * 0.48], [r * 0.06, r * 0.34]], '#f4f4f8');
  },
  bandit(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.75, r * 0.5, '#3a3028');
    ell(ctx, 0, -r * 0.06, r * 0.5, r * 0.52, '#2a2420');
    ell(ctx, 0, -r * 0.02, r * 0.36, r * 0.4, '#d8a888');
    poly(ctx, [[-r * 0.38, 0], [r * 0.38, 0], [r * 0.3, r * 0.3], [-r * 0.3, r * 0.3]], '#2a2420');
    circ(ctx, -r * 0.15, -r * 0.1, r * 0.05, '#16161d');
    circ(ctx, r * 0.15, -r * 0.1, r * 0.05, '#16161d');
    line(ctx, -r * 0.26, -r * 0.2, -r * 0.06, -r * 0.17, '#2a2420', r * 0.04);
    line(ctx, r * 0.06, -r * 0.17, r * 0.26, -r * 0.2, '#2a2420', r * 0.04);
  },
  cultist(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.78, r * 0.55, '#3a1a4a');
    poly(ctx, [[-r * 0.52, r * 0.42], [0, -r * 0.78], [r * 0.52, r * 0.42]], '#4a2060');
    ell(ctx, 0, -r * 0.02, r * 0.33, r * 0.36, '#120a18');
    glowEyes(ctx, r * 0.13, -r * 0.04, r * 0.055, '#c86aff');
    line(ctx, 0, -r * 0.52, 0, -r * 0.22, '#e8c66a', r * 0.04);
  },
  wraith(ctx, r) {
    const g = ctx.createRadialGradient(0, -r * 0.1, r * 0.05, 0, 0, r * 0.95);
    g.addColorStop(0, 'rgba(190,245,235,0.95)');
    g.addColorStop(0.6, 'rgba(90,180,170,0.55)');
    g.addColorStop(1, 'rgba(40,90,90,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.8);
    ctx.bezierCurveTo(r * 0.75, -r * 0.6, r * 0.6, r * 0.4, r * 0.35, r * 0.9);
    ctx.lineTo(r * 0.15, r * 0.6);
    ctx.lineTo(0, r * 0.95);
    ctx.lineTo(-r * 0.15, r * 0.6);
    ctx.lineTo(-r * 0.35, r * 0.9);
    ctx.bezierCurveTo(-r * 0.6, r * 0.4, -r * 0.75, -r * 0.6, 0, -r * 0.8);
    ctx.fill();
    ell(ctx, -r * 0.17, -r * 0.15, r * 0.1, r * 0.14, '#0a1a1a');
    ell(ctx, r * 0.17, -r * 0.15, r * 0.1, r * 0.14, '#0a1a1a');
    ell(ctx, 0, r * 0.18, r * 0.12, r * 0.18, '#0a1a1a');
  },
  ogre(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.95, r * 0.6, '#5a4a3a');
    ell(ctx, 0, -r * 0.02, r * 0.62, r * 0.56, '#b08a6a');
    circ(ctx, -r * 0.24, -r * 0.12, r * 0.07, '#2a1a10');
    circ(ctx, r * 0.24, -r * 0.12, r * 0.07, '#2a1a10');
    line(ctx, -r * 0.36, -r * 0.28, -r * 0.14, -r * 0.24, '#3a2a1a', r * 0.06);
    line(ctx, r * 0.14, -r * 0.24, r * 0.36, -r * 0.28, '#3a2a1a', r * 0.06);
    ell(ctx, 0, r * 0.12, r * 0.14, r * 0.1, '#8a6a4a');
    line(ctx, -r * 0.26, r * 0.32, r * 0.26, r * 0.32, '#3a1a1a', r * 0.06);
    poly(ctx, [[-r * 0.22, r * 0.32], [-r * 0.16, r * 0.1], [-r * 0.1, r * 0.32]], '#f4f0e0');
    poly(ctx, [[r * 0.22, r * 0.32], [r * 0.16, r * 0.1], [r * 0.1, r * 0.32]], '#f4f0e0');
  },
  knight(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.85, r * 0.55, '#7a8494');
    ell(ctx, 0, -r * 0.05, r * 0.46, r * 0.5, '#aab4c4');
    poly(ctx, [[-r * 0.1, -r * 0.5], [0, -r * 0.86], [r * 0.1, -r * 0.5]], '#c0392b');
    ctx.fillStyle = '#10141c';
    ctx.fillRect(-r * 0.3, -r * 0.14, r * 0.6, r * 0.1);
    line(ctx, 0, -r * 0.45, 0, r * 0.4, '#6a7484', r * 0.04);
    line(ctx, -r * 0.2, r * 0.16, -r * 0.1, r * 0.26, '#10141c', r * 0.03);
    line(ctx, r * 0.2, r * 0.16, r * 0.1, r * 0.26, '#10141c', r * 0.03);
  },
  spider(ctx, r) {
    for (let i = 0; i < 4; i++) {
      const y = -r * 0.2 + i * r * 0.18;
      line(ctx, -r * 0.2, y, -r * 0.85, y - r * 0.25 + i * r * 0.12, '#1a1a22', r * 0.06);
      line(ctx, r * 0.2, y, r * 0.85, y - r * 0.25 + i * r * 0.12, '#1a1a22', r * 0.06);
    }
    ell(ctx, 0, -r * 0.05, r * 0.5, r * 0.42, '#2a2a34');
    ell(ctx, 0, r * 0.35, r * 0.34, r * 0.3, '#22222c');
    for (const dx of [-0.2, -0.07, 0.07, 0.2]) circ(ctx, r * dx, -r * 0.1, r * 0.05, '#ff4a4a');
    poly(ctx, [[-r * 0.1, r * 0.5], [-r * 0.05, r * 0.7], [0, r * 0.5]], '#e8e8f0');
    poly(ctx, [[r * 0.1, r * 0.5], [r * 0.05, r * 0.7], [0, r * 0.5]], '#e8e8f0');
  },
  slime(ctx, r) {
    ctx.beginPath();
    ctx.moveTo(-r * 0.7, r * 0.55);
    ctx.bezierCurveTo(-r * 0.8, -r * 0.5, r * 0.8, -r * 0.5, r * 0.7, r * 0.55);
    ctx.bezierCurveTo(r * 0.4, r * 0.75, -r * 0.4, r * 0.75, -r * 0.7, r * 0.55);
    ctx.fillStyle = '#5ac86a';
    ctx.fill();
    ell(ctx, -r * 0.25, -r * 0.15, r * 0.14, r * 0.08, 'rgba(255,255,255,0.55)', -0.5);
    circ(ctx, -r * 0.2, r * 0.1, r * 0.08, '#10240f');
    circ(ctx, r * 0.2, r * 0.1, r * 0.08, '#10240f');
    ell(ctx, 0, r * 0.32, r * 0.14, r * 0.07, '#10240f');
  },
  imp(ctx, r) {
    poly(ctx, [[-r * 0.3, r * 0.2], [-r * 0.95, -r * 0.35], [-r * 0.55, r * 0.55]], '#7a1a1a');
    poly(ctx, [[r * 0.3, r * 0.2], [r * 0.95, -r * 0.35], [r * 0.55, r * 0.55]], '#7a1a1a');
    ell(ctx, 0, r * 0.9, r * 0.5, r * 0.45, '#8a2222');
    ell(ctx, 0, -r * 0.05, r * 0.42, r * 0.4, '#c0392b');
    poly(ctx, [[-r * 0.28, -r * 0.35], [-r * 0.4, -r * 0.8], [-r * 0.1, -r * 0.45]], '#2a1010');
    poly(ctx, [[r * 0.28, -r * 0.35], [r * 0.4, -r * 0.8], [r * 0.1, -r * 0.45]], '#2a1010');
    glowEyes(ctx, r * 0.16, -r * 0.08, r * 0.07, '#ffe14a');
    line(ctx, -r * 0.18, r * 0.18, r * 0.18, r * 0.18, '#2a1010', r * 0.04);
  },
  drake(ctx, r) {
    poly(ctx, [[-r * 0.35, r * 0.1], [-r * 1.0, -r * 0.5], [-r * 0.6, r * 0.6]], '#2a5a3a');
    poly(ctx, [[r * 0.35, r * 0.1], [r * 1.0, -r * 0.5], [r * 0.6, r * 0.6]], '#2a5a3a');
    ell(ctx, 0, r * 0.9, r * 0.6, r * 0.5, '#3a7a4a');
    poly(ctx, [[-r * 0.3, -r * 0.35], [-r * 0.42, -r * 0.8], [-r * 0.12, -r * 0.5]], '#e8dcc0');
    poly(ctx, [[r * 0.3, -r * 0.35], [r * 0.42, -r * 0.8], [r * 0.12, -r * 0.5]], '#e8dcc0');
    ell(ctx, 0, -r * 0.05, r * 0.42, r * 0.44, '#4a9a5a');
    ell(ctx, 0, r * 0.22, r * 0.24, r * 0.2, '#3f8a4f');
    glowEyes(ctx, r * 0.18, -r * 0.12, r * 0.07, '#ffd24a');
    circ(ctx, -r * 0.18, -r * 0.12, r * 0.03, '#111');
    circ(ctx, r * 0.18, -r * 0.12, r * 0.03, '#111');
    circ(ctx, -r * 0.08, r * 0.18, r * 0.03, '#10240f');
    circ(ctx, r * 0.08, r * 0.18, r * 0.03, '#10240f');
  },
  lich(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.75, r * 0.55, '#2a1a3a');
    ell(ctx, 0, -r * 0.02, r * 0.4, r * 0.45, '#d8d4c8');
    ell(ctx, -r * 0.16, -r * 0.08, r * 0.11, r * 0.13, '#1a0a2a');
    ell(ctx, r * 0.16, -r * 0.08, r * 0.11, r * 0.13, '#1a0a2a');
    circ(ctx, -r * 0.16, -r * 0.06, r * 0.045, '#c86aff');
    circ(ctx, r * 0.16, -r * 0.06, r * 0.045, '#c86aff');
    poly(
      ctx,
      [[-r * 0.36, -r * 0.36], [-r * 0.36, -r * 0.7], [-r * 0.18, -r * 0.5], [0, -r * 0.78], [r * 0.18, -r * 0.5], [r * 0.36, -r * 0.7], [r * 0.36, -r * 0.36]],
      '#e8c66a',
    );
    for (let i = -2; i <= 2; i++) line(ctx, i * r * 0.07, r * 0.22, i * r * 0.07, r * 0.36, '#8a8678', r * 0.025);
  },
  boss(ctx, r) {
    ell(ctx, 0, r * 0.95, r * 0.95, r * 0.6, '#3a1414');
    poly(ctx, [[-r * 0.35, -r * 0.3], [-r * 0.75, -r * 0.9], [-r * 0.15, -r * 0.5]], '#1a1010');
    poly(ctx, [[r * 0.35, -r * 0.3], [r * 0.75, -r * 0.9], [r * 0.15, -r * 0.5]], '#1a1010');
    ell(ctx, 0, -r * 0.02, r * 0.5, r * 0.52, '#5a2a2a');
    poly(ctx, [[-r * 0.3, -r * 0.4], [-r * 0.3, -r * 0.62], [0, -r * 0.5], [r * 0.3, -r * 0.62], [r * 0.3, -r * 0.4]], '#e8c66a');
    ell(ctx, -r * 0.19, -r * 0.08, r * 0.12, r * 0.07, '#ff4a3a');
    ell(ctx, r * 0.19, -r * 0.08, r * 0.12, r * 0.07, '#ff4a3a');
    line(ctx, -r * 0.22, r * 0.28, r * 0.22, r * 0.28, '#1a0808', r * 0.07);
    poly(ctx, [[-r * 0.18, r * 0.28], [-r * 0.12, r * 0.1], [-r * 0.06, r * 0.28]], '#f4f0e0');
    poly(ctx, [[r * 0.18, r * 0.28], [r * 0.12, r * 0.1], [r * 0.06, r * 0.28]], '#f4f0e0');
  },
};

export function drawMonster(ctx, sprite, cx, cy, r) {
  const fn = MONSTERS[sprite] || MONSTERS.goblin;
  ctx.save();
  ctx.translate(cx, cy);
  fn(ctx, r);
  ctx.restore();
}

/** Draw whatever belongs in a token: a hero bust or a monster. */
export function drawToken(ctx, { sprite, portrait, side }, cx, cy, r) {
  if (side === 'party') drawHero(ctx, portrait, cx, cy, r);
  else drawMonster(ctx, sprite, cx, cy, r);
}

/** Paint a round portrait into a <canvas> element (for sheets and party cards). */
export function paintPortrait(canvas, { portrait, sprite, side = 'party' }) {
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = canvas.clientWidth || Number(canvas.getAttribute('width')) || 96;
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(r, r, r - 1, 0, TAU);
  ctx.clip();
  const g = ctx.createRadialGradient(r, r * 0.8, r * 0.1, r, r, r);
  g.addColorStop(0, '#2a3350');
  g.addColorStop(1, '#0d111c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  drawToken(ctx, { portrait, sprite, side }, r, r * 0.96, r * 0.9);
  ctx.restore();
}
