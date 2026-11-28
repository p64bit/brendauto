// Neon sign state (owner: F-lights): pure functions of scroll p, intro i and (only for small life) time.
// Scrub-safe: the same p always gives the same picture; time only adds the slow hum and a rare single-letter wink.
import { seg, smooth, clamp01 } from '../../three/util.js';
import { SEGMENTS, uOf } from '../../timeline.js';

const fract = (x) => x - Math.floor(x);
const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453);

// ignition of one letter over x = 0..1: a few soft stutters (never a hard black frame), then steady
export function ignite(x, seed, reduced = false) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (reduced) return smooth(x);
  const k = Math.floor(x * 7);
  const on = hash(seed * 17.3 + k * 3.1) < 0.35 + 0.65 * x;          // more and more "on" slots
  const lvl = on ? 0.6 + 0.4 * x : 0.12 * x;
  return x > 0.82 ? lvl + (1 - lvl) * smooth(seg(x, 0.82, 1)) : lvl;
}
// switching off: a short dying flutter, then dark
export function dieOut(x, seed, reduced = false) {
  if (x <= 0) return 1;
  if (x >= 1) return 0;
  if (reduced) return 1 - smooth(x);
  const k = Math.floor(x * 6);
  const on = hash(seed * 7.7 + k * 5.3 + 2.0) > 0.25 + 0.75 * x;
  return (on ? 0.85 - 0.6 * x : 0.08) * (1 - smooth(seg(x, 0.8, 1)));
}

// where the sign hangs: 'hero' slot (A) is used from the intro until the power-down in rewind, 'final' slot (B) after.
export function neonSlot(p) { return p < SEGMENTS.wash[0] ? 'hero' : 'final'; }

// per-letter power 0..1 (array, length n) for scroll p, intro i, time; accent = last channel
export function neonPower(p, intro, time, n, out, reduced = false) {
  const off = uOf(p, 'rewind');            // power-down early in REWIND
  const fin = uOf(p, 'final');             // re-ignite in FINAL together with the headlights
  for (let k = 0; k < n; k++) {
    const seed = k + 1;
    // intro: letters light one by one (with jitter) between i = 0.22 and 0.78
    const t0 = 0.22 + 0.45 * (k / Math.max(1, n - 1)) + 0.05 * (hash(seed * 3.3) - 0.5);
    let v = ignite(seg(intro, t0, t0 + 0.16), seed, reduced);
    // rewind: the whole sign dies within u 0.02..0.22 (letters slightly staggered)
    const d0 = 0.02 + 0.08 * hash(seed * 5.1);
    v *= dieOut(seg(off, d0, d0 + 0.12), seed, reduced);
    // final: re-ignition between u 0.1 and 0.34
    if (fin > 0) {
      const f0 = 0.1 + 0.16 * (k / Math.max(1, n - 1)) + 0.03 * (hash(seed * 9.1) - 0.5);
      v = Math.max(v, ignite(seg(fin, f0, f0 + 0.08), seed + 11, reduced));
    }
    // small life (not in reduced motion): slow hum 0.96..1 and a rare soft wink of a single letter
    if (!reduced && v > 0.98) {
      const hum = 0.985 + 0.015 * Math.sin(time * 1.7 + seed * 2.1) * Math.sin(time * 0.63 + seed);
      const slot = Math.floor(time / 9.0); const pick = Math.floor(hash(slot * 1.37) * n);
      const ph = fract(time / 9.0) * 9.0 - 3.0 - 3.0 * hash(slot * 2.1);   // seconds into the wink window
      const wink = pick === k && ph > 0 && ph < 0.45 ? 1 - 0.55 * Math.sin(Math.PI * ph / 0.45) * (0.6 + 0.4 * Math.sin(ph * 40)) : 1;
      v *= hum * wink;
    }
    out[k] = clamp01(v);
  }
  return out;
}
