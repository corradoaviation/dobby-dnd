// audio.js — WebAudio SFX synthesis + crossfading looping RPG music player.

let ctx = null;
let master = null;
let muted = localStorage.getItem('dobby-dnd-mute') === '1';

function ensure() {
  if (muted) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch {
      return null;
    }
    master = ctx.createGain();
    master.gain.value = 0.45;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export function isMuted() {
  return muted;
}
export function setMuted(v) {
  muted = !!v;
  localStorage.setItem('dobby-dnd-mute', muted ? '1' : '0');
  if (!muted) ensure();
  applyMusicGain();
}

// ───────────────────────── looping RPG music ─────────────────────────

const MUSIC_TRACKS = {
  tavern: '/assets/music/tavern.mp3',
  exploration: '/assets/music/exploration.mp3',
  battle: '/assets/music/battle.mp3',
  boss: '/assets/music/boss.mp3',
  victory: '/assets/music/victory.mp3',
};

let musicMuted = localStorage.getItem('dobby-dnd-music-mute') === '1';
let musicVolume = 0.34;
let musicUnlocked = false;
let currentTrack = null;
let desiredTrack = null;
let activeAudio = null;
let fadingOut = [];
let fadeRaf = null;

function effectiveMusicVol() {
  return muted || musicMuted ? 0 : musicVolume;
}

function applyMusicGain() {
  const target = effectiveMusicVol();
  if (activeAudio) {
    activeAudio.volume = target;
    if (target > 0 && musicUnlocked && activeAudio.paused) {
      activeAudio.play().catch(() => {});
    }
  }
}

export function isMusicMuted() {
  return musicMuted;
}

export function setMusicMuted(v) {
  musicMuted = !!v;
  localStorage.setItem('dobby-dnd-music-mute', musicMuted ? '1' : '0');
  applyMusicGain();
  if (!musicMuted && musicUnlocked && desiredTrack && (!activeAudio || activeAudio.paused)) {
    const t = desiredTrack;
    currentTrack = null;
    playMusic(t, { fadeMs: 600 });
  }
}

export function setMusicVolume(v) {
  musicVolume = Math.max(0, Math.min(1, Number(v) || 0));
  applyMusicGain();
}

export function unlockMusic() {
  if (musicUnlocked) return;
  musicUnlocked = true;
  if (desiredTrack && (!activeAudio || activeAudio.paused)) {
    const t = desiredTrack;
    currentTrack = null;
    playMusic(t, { fadeMs: 900 });
  }
}

function stepFades(now) {
  let more = false;
  const targetVol = effectiveMusicVol();

  if (activeAudio && activeAudio._fade) {
    const f = activeAudio._fade;
    const k = Math.min(1, (now - f.start) / f.dur);
    activeAudio.volume = Math.max(0, Math.min(1, f.from + (targetVol - f.from) * k));
    if (k < 1) more = true;
    else delete activeAudio._fade;
  }

  for (let i = fadingOut.length - 1; i >= 0; i--) {
    const a = fadingOut[i];
    const f = a._fade;
    const k = Math.min(1, (now - f.start) / f.dur);
    a.volume = Math.max(0, f.from * (1 - k));
    if (k >= 1) {
      a.pause();
      a.currentTime = 0;
      delete a._fade;
      fadingOut.splice(i, 1);
    } else {
      more = true;
    }
  }

  if (more) fadeRaf = requestAnimationFrame(stepFades);
  else fadeRaf = null;
}

function kickFadeLoop() {
  if (!fadeRaf) fadeRaf = requestAnimationFrame(stepFades);
}

export function playMusic(trackName, { fadeMs = 1200 } = {}) {
  const name = trackName && MUSIC_TRACKS[trackName] ? trackName : null;
  desiredTrack = name;

  if (!name) {
    stopMusic({ fadeMs });
    return;
  }
  if (currentTrack === name && activeAudio && !activeAudio.paused) return;

  // Defer actual Audio playback until first user interaction so autoplay never errors.
  if (!musicUnlocked) {
    currentTrack = null;
    return;
  }

  const now = performance.now();
  if (activeAudio) {
    activeAudio._fade = { start: now, dur: fadeMs, from: activeAudio.volume };
    fadingOut.push(activeAudio);
    activeAudio = null;
  }

  const a = new Audio(MUSIC_TRACKS[name]);
  a.loop = true;
  a.preload = 'auto';
  a.volume = 0;
  a._fade = { start: now, dur: fadeMs, from: 0 };
  activeAudio = a;
  currentTrack = name;

  const p = a.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => {
      // Autoplay blocked — wait for next user gesture.
      if (activeAudio === a) {
        activeAudio = null;
        currentTrack = null;
        musicUnlocked = false;
      }
    });
  }
  kickFadeLoop();
}

export function stopMusic({ fadeMs = 900 } = {}) {
  desiredTrack = null;
  currentTrack = null;
  if (!activeAudio) return;
  const now = performance.now();
  activeAudio._fade = { start: now, dur: fadeMs, from: activeAudio.volume };
  fadingOut.push(activeAudio);
  activeAudio = null;
  kickFadeLoop();
}

export function pickStoryTrack(theme) {
  return theme === 'tavern' ? 'tavern' : 'exploration';
}

export function pickCombatTrack(combat) {
  const units = combat?.units || [];
  const hasBoss = units.some(
    (u) =>
      u.side !== 'party' &&
      u.alive !== false &&
      (u.boss ||
        u.isBoss ||
        u.tier === 'boss' ||
        u.portrait?.sprite === 'boss' ||
        /\b(boss|lord|overlord|king|queen|dragon|lich|master|warlord|warden|arch)\b/i.test(u.name || '')),
  );
  return hasBoss ? 'boss' : 'battle';
}

// ───────────────────────── WebAudio SFX ─────────────────────────

function tone({ type = 'sine', f = 440, f2 = null, t = 0.15, vol = 0.3, delay = 0, attack = 0.006 }) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t0 + t);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + t);
  o.connect(g);
  g.connect(master);
  o.start(t0);
  o.stop(t0 + t + 0.03);
}

function noise({ t = 0.2, vol = 0.3, delay = 0, hp = 0, lp = 0, sweep = null }) {
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * t));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + t);
  let node = src;
  if (hp) {
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hp;
    node.connect(f);
    node = f;
  }
  if (lp) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(lp, t0);
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(60, sweep), t0 + t);
    node.connect(f);
    node = f;
  }
  node.connect(g);
  g.connect(master);
  src.start(t0);
}

export const sfx = {
  click: () => tone({ type: 'square', f: 660, t: 0.05, vol: 0.07 }),
  select: () => tone({ type: 'triangle', f: 520, f2: 780, t: 0.09, vol: 0.12 }),
  step: () => noise({ t: 0.06, vol: 0.07, lp: 900 }),
  dice: () => {
    for (let i = 0; i < 5; i++) noise({ t: 0.03, vol: 0.11, delay: i * 0.05, hp: 2500 });
  },
  swing: () => noise({ t: 0.18, vol: 0.2, hp: 1200, lp: 6000, sweep: 900 }),
  hit: () => {
    noise({ t: 0.14, vol: 0.34, lp: 2500 });
    tone({ type: 'sawtooth', f: 160, f2: 60, t: 0.14, vol: 0.24 });
  },
  crit: () => {
    noise({ t: 0.25, vol: 0.45, lp: 5000 });
    tone({ type: 'square', f: 880, f2: 220, t: 0.3, vol: 0.2 });
    tone({ type: 'sine', f: 1320, t: 0.25, vol: 0.15, delay: 0.05 });
  },
  miss: () => {
    noise({ t: 0.16, vol: 0.13, hp: 3000 });
    tone({ type: 'sine', f: 500, f2: 250, t: 0.14, vol: 0.08 });
  },
  block: () => {
    tone({ type: 'square', f: 900, f2: 700, t: 0.08, vol: 0.2 });
    tone({ type: 'triangle', f: 1400, t: 0.25, vol: 0.15, delay: 0.02 });
    noise({ t: 0.08, vol: 0.2, hp: 4000 });
  },
  arrow: () => noise({ t: 0.22, vol: 0.15, hp: 2000, lp: 7000, sweep: 1500 }),
  fire: () => {
    noise({ t: 0.5, vol: 0.34, lp: 1800, sweep: 300 });
    tone({ type: 'sawtooth', f: 220, f2: 70, t: 0.4, vol: 0.15 });
  },
  ice: () => {
    for (let i = 0; i < 4; i++) tone({ type: 'triangle', f: 1200 + i * 320, t: 0.14, vol: 0.1, delay: i * 0.04 });
  },
  zap: () => {
    tone({ type: 'sawtooth', f: 1800, f2: 120, t: 0.22, vol: 0.22 });
    noise({ t: 0.2, vol: 0.3, hp: 3000 });
  },
  arcane: () => {
    tone({ type: 'sine', f: 300, f2: 900, t: 0.45, vol: 0.16 });
    tone({ type: 'sine', f: 450, f2: 1350, t: 0.45, vol: 0.1, delay: 0.05 });
  },
  heal: () => [523, 659, 784].forEach((f, i) => tone({ type: 'sine', f, t: 0.28, vol: 0.14, delay: i * 0.08 })),
  shield: () => {
    tone({ type: 'triangle', f: 392, t: 0.2, vol: 0.14 });
    tone({ type: 'triangle', f: 587, t: 0.3, vol: 0.12, delay: 0.1 });
  },
  curse: () => {
    tone({ type: 'sawtooth', f: 180, f2: 90, t: 0.5, vol: 0.16 });
    tone({ type: 'square', f: 123, t: 0.5, vol: 0.08, delay: 0.05 });
  },
  smite: () => {
    noise({ t: 0.6, vol: 0.4, lp: 6000, sweep: 400 });
    tone({ type: 'sawtooth', f: 110, f2: 40, t: 0.7, vol: 0.3 });
    [784, 988, 1175].forEach((f, i) => tone({ type: 'sine', f, t: 0.4, vol: 0.12, delay: 0.1 + i * 0.07 }));
  },
  death: () => {
    tone({ type: 'sawtooth', f: 220, f2: 40, t: 0.6, vol: 0.22 });
    noise({ t: 0.4, vol: 0.2, lp: 800 });
  },
  levelup: () => [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f, t: 0.3, vol: 0.16, delay: i * 0.11 })),
  victory: () => [392, 523, 659, 784, 1047].forEach((f, i) => tone({ type: 'square', f, t: 0.28, vol: 0.13, delay: i * 0.13 })),
  defeat: () => [392, 349, 311, 262].forEach((f, i) => tone({ type: 'triangle', f, t: 0.5, vol: 0.16, delay: i * 0.25 })),
  flee: () => noise({ t: 0.3, vol: 0.2, lp: 3000, sweep: 500 }),
  turn: () => tone({ type: 'sine', f: 660, t: 0.08, vol: 0.08 }),
  enemyTurn: () => tone({ type: 'sine', f: 330, t: 0.12, vol: 0.08 }),
};
