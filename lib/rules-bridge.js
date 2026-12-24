// rules-bridge.js — lets Node-side code use the shared rules engine.
export * from '../public/js/rules.js';

export function clampInt(v, lo, hi, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}
