// render.js — the battle board: tiles, tokens, highlights, fx, floating text.
// Draws from a mutable copy of the combat so animations can move things around
// before the authoritative server state is snapped back in.

import { TILE, condInfo } from './rules.js';
import { drawToken } from './portrait.js';

const TAU = Math.PI * 2;

const TILE_THEMES = ['forest', 'cave', 'ruins', 'crypt', 'tavern', 'ship', 'temple', 'swamp', 'street', 'lair'];
const MONSTER_KEYS = [
  'bandit', 'boss', 'cultist', 'drake', 'goblin', 'imp', 'knight',
  'kobold', 'lich', 'ogre', 'skeleton', 'slime', 'spider', 'wolf', 'wraith',
];
const MONSTER_RULES = [
  ['boss', /\b(boss|overlord|warlord|king|queen|arch|master|chief|champion)\b/],
  ['lich', /\b(lich|necromancer|warlock|sorcerer|archmage)\b/],
  ['drake', /\b(drake|dragon|wyvern|wyrm|hydra|basilisk|serpent|griffin)\b/],
  ['wraith', /\b(wraith|ghost|specter|spectre|phantom|shadow|banshee|shade)\b/],
  ['skeleton', /\b(skeleton|zombie|ghoul|undead|bone|draugr|mummy)\b/],
  ['cultist', /\b(cultist|acolyte|priest|fanatic|zealot|shaman|monk|mage|wizard)\b/],
  ['knight', /\b(knight|paladin|soldier|captain|warden|sentinel|golem|guard|armored)\b/],
  ['ogre', /\b(ogre|troll|giant|brute|minotaur|cyclops|gargoyle|construct|berserker)\b/],
  ['goblin', /\b(goblin|orc|hobgoblin|bugbear|gnoll)\b/],
  ['kobold', /\b(kobold|lizard|reptile|troglodyte|sahuagin)\b/],
  ['spider', /\b(spider|arachnid|scorpion|beetle|insect|crab|swarm)\b/],
  ['slime', /\b(slime|ooze|jelly|cube|blob|fungus|mold)\b/],
  ['imp', /\b(imp|demon|devil|fiend|bat|harpy)\b/],
  ['wolf', /\b(wolf|hound|dog|warg|bear|beast|boar|panther|rat|dire)\b/],
  ['bandit', /\b(bandit|thug|rogue|pirate|assassin|raider|cutthroat|smuggler|mercenary|brigand|thief|outlaw|ruffian|enforcer|archer|scout)\b/],
];

const imgCache = new Map();
function getAssetImage(url) {
  let entry = imgCache.get(url);
  if (!entry) {
    const img = new Image();
    entry = { img, ok: false, failed: false };
    img.onload = () => { entry.ok = true; };
    img.onerror = () => { entry.failed = true; };
    img.src = url;
    imgCache.set(url, entry);
  }
  return entry.ok ? entry.img : null;
}

function getTileImage(themeName) {
  const key = TILE_THEMES.includes(themeName) ? themeName : 'forest';
  return getAssetImage(`/assets/art/tiles/${key}.webp`);
}

function resolveMonsterKey(u) {
  if (!u || u.side === 'party') return null;
  if (u.boss || u.isBoss || u.tier === 'boss') return 'boss';
  const sp = String(u.portrait?.sprite || '').toLowerCase();
  if (MONSTER_KEYS.includes(sp)) return sp;
  const hay = `${sp} ${u.name || ''} ${u.role || ''} ${u.kind || ''}`.toLowerCase();
  for (const [key, re] of MONSTER_RULES) {
    if (re.test(hay)) return key;
  }
  return null;
}

function getMonsterImage(u) {
  const key = resolveMonsterKey(u);
  return key ? getAssetImage(`/assets/art/monsters/${key}.webp`) : null;
}


const THEME = {
  forest: { floor: '#2f4a2c', floor2: '#294226', wall: '#1c2b1a', wallTop: '#3d5c36', rough: '#3b4a2b' },
  cave: { floor: '#3a3a44', floor2: '#34343d', wall: '#1e1e26', wallTop: '#55555f', rough: '#44444e' },
  ruins: { floor: '#4a463d', floor2: '#443f37', wall: '#262320', wallTop: '#6b6558', rough: '#544f44' },
  crypt: { floor: '#2c2b3a', floor2: '#282734', wall: '#15141d', wallTop: '#45435a', rough: '#36344a' },
  tavern: { floor: '#5a3d26', floor2: '#533824', wall: '#2a1a10', wallTop: '#7a5433', rough: '#64452c' },
  ship: { floor: '#6b4a2b', floor2: '#644529', wall: '#1f2a3a', wallTop: '#3c5a7a', rough: '#74523a' },
  temple: { floor: '#4a4a55', floor2: '#44444e', wall: '#25252d', wallTop: '#7a7a8c', rough: '#55555f' },
  swamp: { floor: '#2e3b2a', floor2: '#293626', wall: '#141c12', wallTop: '#3b4d33', rough: '#36452f' },
  street: { floor: '#46464c', floor2: '#404046', wall: '#1d1d22', wallTop: '#5c5c66', rough: '#505057' },
  lair: { floor: '#3a2a2a', floor2: '#342626', wall: '#1a1010', wallTop: '#5a3a3a', rough: '#46302f' },
};

export function createBoard(canvas) {
  const ctx = canvas.getContext('2d');
  const board = {
    canvas,
    ctx,
    combat: null,
    theme: THEME.forest,
    cell: 48,
    ox: 0,
    oy: 0,
    dpr: 1,
    cssW: 0,
    cssH: 0,
    fx: [],
    texts: [],
    shake: 0,
    flash: null,
    banner: null,
    activeUnit: null,
    hl: { reachable: [], range: [], aoe: [], hover: null, targets: [] },
    running: false,
    onCellClick: null,
    onCellHover: null,
  };

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(200, Math.floor(rect.width));
    const cssH = Math.max(160, Math.floor(rect.height));
    if (cssW !== board.cssW || cssH !== board.cssH || dpr !== board.dpr) {
      board.cssW = cssW;
      board.cssH = cssH;
      board.dpr = dpr;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const c = board.combat;
    if (!c) return;
    const cs = Math.max(14, Math.floor(Math.min(cssW / c.w, cssH / c.h)));
    board.cell = cs;
    board.ox = Math.floor((cssW - cs * c.w) / 2);
    board.oy = Math.floor((cssH - cs * c.h) / 2);
  }

  board.setCombat = (combat) => {
    if (!combat) {
      board.combat = null;
      return;
    }
    const c = JSON.parse(JSON.stringify(combat));
    for (const u of c.units) {
      u.dx = 0;
      u.dy = 0;
      u.hop = 0;
      u.alpha = u.alive ? 1 : 0;
      u.scale = 1;
      u.rot = 0;
      u.flash = 0;
      u.shakeX = 0;
      u.hidden = !u.alive;
      u.hpShown = undefined;
    }
    board.combat = c;
    board.themeName = c.theme || 'forest';
    board.theme = THEME[c.theme] || THEME.forest;
    getTileImage(board.themeName);
    for (const u of c.units) getMonsterImage(u);
    board.activeUnit = c.order?.[c.turn] ?? null;
    board.fx.length = 0;
    board.texts.length = 0;
    board.banner = null;
    resize();
  };

  board.unit = (id) => board.combat?.units.find((u) => u.id === id) || null;
  board.unitAt = (x, y) => board.combat?.units.find((u) => u.alive && u.x === x && u.y === y) || null;
  board.cellCenter = (x, y) => ({
    x: board.ox + (x + 0.5) * board.cell,
    y: board.oy + (y + 0.5) * board.cell,
  });
  board.unitPos = (u) => ({
    x: board.ox + (u.x + (u.dx || 0) + 0.5) * board.cell + (u.shakeX || 0),
    y: board.oy + (u.y + (u.dy || 0) + 0.5) * board.cell - (u.hop || 0) * board.cell,
  });
  board.hitTest = (x, y) => {
    const c = board.combat;
    if (!c) return null;
    const cx = Math.floor((x - board.ox) / board.cell);
    const cy = Math.floor((y - board.oy) / board.cell);
    if (cx < 0 || cy < 0 || cx >= c.w || cy >= c.h) return null;
    return { x: cx, y: cy };
  };
  board.setHighlights = (h) => {
    board.hl = { reachable: [], range: [], aoe: [], hover: null, targets: [], ...h };
  };
  board.showBanner = (title, { sub = '', color = '#ffe9a8', life = 1000, big = false } = {}) => {
    board.banner = { title, sub, color, big, born: performance.now(), life };
  };
  board.screenFlash = (color = '#ffffff', alpha = 0.5, life = 350) => {
    board.flash = { color, alpha, born: performance.now(), life };
  };

  function drawTile(x, y, tile, th, now) {
    const cs = board.cell;
    const px = board.ox + x * cs;
    const py = board.oy + y * cs;
    const tileImg = getTileImage(board.themeName);
    const drawTex = (alpha = 1) => {
      if (!tileImg) return false;
      const tw = tileImg.naturalWidth || 512;
      const thh = tileImg.naturalHeight || 512;
      const segW = tw / 4;
      const segH = thh / 4;
      const sx = (x & 3) * segW;
      const sy = (y & 3) * segH;
      if (alpha < 1) {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.drawImage(tileImg, sx, sy, segW, segH, px, py, cs, cs);
        ctx.restore();
      } else {
        ctx.drawImage(tileImg, sx, sy, segW, segH, px, py, cs, cs);
      }
      return true;
    };

    switch (tile) {
      case TILE.WALL:
        ctx.fillStyle = th.wall;
        ctx.fillRect(px, py, cs, cs);
        ctx.fillStyle = th.wallTop;
        ctx.fillRect(px, py, cs, cs * 0.66);
        drawTex(0.24);
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fillRect(px, py + cs * 0.66, cs, cs * 0.34);
        ctx.fillStyle = 'rgba(255,255,255,0.10)';
        ctx.fillRect(px, py, cs, 2);
        break;
      case TILE.ROUGH:
        if (!drawTex(1)) {
          ctx.fillStyle = th.rough;
          ctx.fillRect(px, py, cs, cs);
        }
        ctx.fillStyle = 'rgba(10,16,8,0.44)';
        ctx.fillRect(px, py, cs, cs);
        ctx.fillStyle = 'rgba(0,0,0,0.34)';
        for (let i = 0; i < 3; i++) {
          const hx = px + (((x * 7 + y * 13 + i * 5) % 7) / 7) * cs * 0.8;
          const hy = py + (((x * 11 + y * 5 + i * 3) % 7) / 7) * cs * 0.8;
          ctx.fillRect(hx, hy, cs * 0.14, cs * 0.08);
        }
        break;
      case TILE.HAZARD: {
        if (!drawTex(0.55)) {
          ctx.fillStyle = '#2a1410';
          ctx.fillRect(px, py, cs, cs);
        } else {
          ctx.fillStyle = 'rgba(42,16,10,0.55)';
          ctx.fillRect(px, py, cs, cs);
        }
        const pulse = 0.55 + 0.45 * Math.sin(now / 260 + x * 1.7 + y * 2.3);
        const g = ctx.createRadialGradient(px + cs / 2, py + cs / 2, 1, px + cs / 2, py + cs / 2, cs * 0.62);
        g.addColorStop(0, `rgba(255,140,40,${0.8 * pulse})`);
        g.addColorStop(1, 'rgba(255,60,20,0)');
        ctx.fillStyle = g;
        ctx.fillRect(px, py, cs, cs);
        break;
      }
      case TILE.WATER: {
        ctx.fillStyle = '#163659';
        ctx.fillRect(px, py, cs, cs);
        drawTex(0.18);
        ctx.fillStyle = 'rgba(20,68,122,0.45)';
        ctx.fillRect(px, py, cs, cs);
        ctx.strokeStyle = 'rgba(160,215,255,0.42)';
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 2; i++) {
          const wy = py + cs * (0.3 + i * 0.35);
          const off = Math.sin(now / 500 + x + i) * cs * 0.08;
          ctx.beginPath();
          ctx.moveTo(px + cs * 0.15 + off, wy);
          ctx.quadraticCurveTo(px + cs * 0.5, wy - cs * 0.1, px + cs * 0.85 + off, wy);
          ctx.stroke();
        }
        break;
      }
      case TILE.PIT:
        ctx.fillStyle = '#05060a';
        ctx.fillRect(px, py, cs, cs);
        ctx.strokeStyle = 'rgba(255,255,255,0.09)';
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 3, py + 3, cs - 6, cs - 6);
        break;
      default:
        if (drawTex(1)) {
          ctx.fillStyle = (x + y) % 2 === 0 ? 'rgba(0,0,0,0.06)' : 'rgba(0,0,0,0.16)';
          ctx.fillRect(px, py, cs, cs);
        } else {
          ctx.fillStyle = (x + y) % 2 === 0 ? th.floor : th.floor2;
          ctx.fillRect(px, py, cs, cs);
        }
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.24)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, cs - 1, cs - 1);
  }

  function drawHighlights(now) {
    const { hl, cell: cs } = board;
    const fill = (x, y, color, alpha) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      ctx.fillRect(board.ox + x * cs + 1, board.oy + y * cs + 1, cs - 2, cs - 2);
      ctx.globalAlpha = 1;
    };
    for (const [x, y] of hl.range) fill(x, y, '#ff5a4a', 0.13);
    for (const [x, y] of hl.reachable) fill(x, y, '#4a9aff', 0.2 + 0.06 * Math.sin(now / 280));
    for (const [x, y] of hl.aoe) fill(x, y, '#ffb040', 0.36);
    if (hl.hover) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(board.ox + hl.hover.x * cs + 2, board.oy + hl.hover.y * cs + 2, cs - 4, cs - 4);
    }
    for (const id of hl.targets) {
      const u = board.unit(id);
      if (!u) continue;
      const p = board.unitPos(u);
      ctx.strokeStyle = '#ff5a4a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, cs * 0.5, 0, TAU);
      ctx.stroke();
    }
  }

  function drawUnit(u, now) {
    const cs = board.cell;
    const p = board.unitPos(u);
    const r = cs * 0.44;
    const bob = u.alive ? Math.sin(now / 420 + (u.x * 1.3 + u.y * 0.9)) * cs * 0.025 : 0;
    const monsterImg = getMonsterImage(u);
    const isBoss = !!(u.boss || u.isBoss || u.tier === 'boss' || u.portrait?.sprite === 'boss');

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, u.alpha ?? 1));
    ctx.translate(p.x, p.y);
    if (u.rot) ctx.rotate(u.rot);
    if (u.scale && u.scale !== 1) ctx.scale(u.scale, u.scale);

    // ground shadow (anchored below bob)
    ctx.fillStyle = 'rgba(0,0,0,0.48)';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.92 + (u.hop || 0) * cs, r * 0.88, r * 0.28, 0, 0, TAU);
    ctx.fill();

    // apply subtle breathing bob to the token disc & frame
    ctx.translate(0, bob);

    const isActive = board.activeUnit === u.id;
    if (isActive) {
      const pulse = 1 + 0.06 * Math.sin(now / 180);
      ctx.strokeStyle = '#ffe08a';
      ctx.lineWidth = Math.max(2.5, cs * 0.065);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.13 * pulse, 0, TAU);
      ctx.stroke();
    }

    // token disc
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.clip();
    if (monsterImg) {
      ctx.fillStyle = '#140c0c';
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.drawImage(monsterImg, -r, -r, r * 2, r * 2);
      const vig = ctx.createRadialGradient(0, 0, r * 0.55, 0, 0, r);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(0,0,0,0.38)');
      ctx.fillStyle = vig;
      ctx.fillRect(-r, -r, r * 2, r * 2);
    } else {
      const g = ctx.createRadialGradient(0, r * 0.3, r * 0.1, 0, 0, r);
      g.addColorStop(0, u.side === 'party' ? '#2c4a7a' : '#6a2a2a');
      g.addColorStop(1, u.side === 'party' ? '#0e1830' : '#2a0e0e');
      ctx.fillStyle = g;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      drawToken(ctx, u, 0, r * 0.08, r * 0.94);
    }
    if (u.flash > 0.01) {
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, u.flash)})`;
      ctx.fillRect(-r, -r, r * 2, r * 2);
    }
    ctx.restore();

    // crisp double rim
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = Math.max(3, cs * 0.075);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = u.side === 'party' ? '#79c2ff' : isBoss ? '#ffd466' : '#ff6b6b';
    ctx.lineWidth = Math.max(2, cs * 0.052);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();

    if (u.guarded) {
      ctx.strokeStyle = '#cfe6ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.22, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // hp bar (+ limit gauge for heroes)
    const bw = cs * 0.84;
    const bh = Math.max(4, cs * 0.1);
    const bx = -bw / 2;
    const by = r + 3;
    const hp = u.hpShown ?? u.hp;
    const ratio = Math.max(0, Math.min(1, hp / u.maxHp));
    ctx.fillStyle = 'rgba(0,0,0,0.78)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    ctx.fillStyle = u.side === 'party' ? (ratio > 0.5 ? '#4fd67a' : ratio > 0.25 ? '#e8c66a' : '#ff5a4a') : '#ff6b6b';
    ctx.fillRect(bx, by, bw * ratio, bh);
    if (u.side === 'party') {
      const ly = by + bh + 2;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(bx - 1, ly - 1, bw + 2, 5);
      ctx.fillStyle = (u.limit || 0) >= 100 ? '#fff0a8' : '#c79a2a';
      ctx.fillRect(bx, ly, bw * Math.min(1, (u.limit || 0) / 100), 3);
    }

    // conditions + name
    const hasConds = (u.conditions || []).length > 0;
    if (hasConds) {
      ctx.font = `${Math.max(10, Math.round(cs * 0.26))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(u.conditions.map((c) => condInfo(c.name).icon).join(''), 0, -r - 2);
    }
    if (isActive || cs >= 76) {
      ctx.font = `700 ${Math.max(10, Math.round(cs * 0.22))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      const ny = -r - (hasConds ? cs * 0.32 : 2);
      ctx.strokeText(u.name, 0, ny);
      ctx.fillStyle = u.side === 'party' ? '#dcecff' : isBoss ? '#ffe79e' : '#ffd8d8';
      ctx.fillText(u.name, 0, ny);
    }
    ctx.restore();
  }

  function drawBanner(now) {
    const b = board.banner;
    if (!b) return;
    const k = (now - b.born) / b.life;
    if (k >= 1) {
      board.banner = null;
      return;
    }
    const a = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
    ctx.save();
    ctx.globalAlpha = a;
    const cy = board.cssH * 0.2;
    const size = Math.round(Math.min(board.cssW * 0.07, b.big ? 56 : 30));
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.min(board.cssW * 0.92, ctx.measureText(b.title).width + 60);
    const h = size * (b.sub ? 2.3 : 1.7);
    ctx.fillStyle = 'rgba(6,10,24,0.74)';
    ctx.fillRect(board.cssW / 2 - w / 2, cy - size * 0.85, w, h);
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 2;
    ctx.strokeRect(board.cssW / 2 - w / 2, cy - size * 0.85, w, h);
    ctx.fillStyle = b.color;
    ctx.fillText(b.title, board.cssW / 2, cy);
    if (b.sub) {
      ctx.font = `600 ${Math.round(size * 0.42)}px system-ui, sans-serif`;
      ctx.fillStyle = '#e8ecf8';
      ctx.fillText(b.sub, board.cssW / 2, cy + size * 0.85);
    }
    ctx.restore();
  }

  function draw(now) {
    ctx.setTransform(board.dpr, 0, 0, board.dpr, 0, 0);
    ctx.clearRect(0, 0, board.cssW, board.cssH);
    ctx.fillStyle = '#06080d';
    ctx.fillRect(0, 0, board.cssW, board.cssH);
    const c = board.combat;
    if (!c) return;

    ctx.save();
    if (board.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * board.shake, (Math.random() - 0.5) * board.shake);
      board.shake *= 0.86;
    } else board.shake = 0;

    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) drawTile(x, y, c.tiles[y][x], board.theme, now);
    drawHighlights(now);

    const units = c.units.filter((u) => !u.hidden && (u.alpha ?? 1) > 0.02).sort((a, b) => a.y + (a.dy || 0) - (b.y + (b.dy || 0)));
    for (const u of units) drawUnit(u, now);

    for (let i = board.fx.length - 1; i >= 0; i--) {
      const f = board.fx[i];
      const k = (now - f.born) / f.life;
      if (k >= 1) {
        board.fx.splice(i, 1);
        continue;
      }
      ctx.save();
      try {
        f.draw(ctx, k, board);
      } catch (err) {
        console.error('fx failed', err);
      }
      ctx.restore();
    }

    for (let i = board.texts.length - 1; i >= 0; i--) {
      const f = board.texts[i];
      const k = (now - f.born) / f.life;
      if (k >= 1) {
        board.texts.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      ctx.font = `800 ${Math.round(board.cell * f.size)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const y = f.y - board.cell * (0.55 + f.dy + k * 0.5);
      ctx.lineWidth = Math.max(2, board.cell * 0.07);
      ctx.strokeStyle = 'rgba(0,0,0,0.78)';
      ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, y);
      ctx.restore();
    }
    ctx.restore();

    drawBanner(now);

    if (board.flash) {
      const k = (now - board.flash.born) / board.flash.life;
      if (k >= 1) board.flash = null;
      else {
        ctx.save();
        ctx.globalAlpha = board.flash.alpha * (1 - k);
        ctx.fillStyle = board.flash.color;
        ctx.fillRect(0, 0, board.cssW, board.cssH);
        ctx.restore();
      }
    }
  }

  function frame(now) {
    if (!board.running) return;
    resize();
    draw(now);
    requestAnimationFrame(frame);
  }

  board.start = () => {
    if (board.running) return;
    board.running = true;
    resize();
    requestAnimationFrame(frame);
  };
  board.stop = () => {
    board.running = false;
  };

  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const cell = board.hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (cell && board.onCellClick) board.onCellClick(cell);
  });
  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const cell = board.hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (board.onCellHover) board.onCellHover(cell);
  });
  canvas.addEventListener('mouseleave', () => {
    if (board.onCellHover) board.onCellHover(null);
  });

  return board;
}
