// LUMEN sound · scroll signals (owner: G-sound).
// Contract: chapter agents write S.sfx.<name> in 0..1 (pure functions of p) and optional S.sfx.pan_<name> in -1..1.
// Until a chapter publishes its signals, a stub derived from p / SEGMENTS (the same chapter timings the visuals use)
// stands in for every missing key. Stubs are per key: as soon as S.sfx.jet exists, the stub jet is ignored.
import { clamp01, seg, smooth, mix, bump } from './dsp.js';
import { SEGMENTS, uOf } from '../timeline.js';

export const SIGNALS = ['rewind', 'foam', 'jet', 'water', 'dwell', 'polisher', 'polisherLoad', 'spray', 'squeegee', 'applicator', 'beads', 'cure', 'head', 'neon'];
export const PANS = ['foam', 'jet', 'water', 'polisher', 'squeegee', 'spray', 'applicator', 'beads'];
export const SIGNAL_INFO = {
  rewind: 'B · перемотка', foam: 'C · пена', jet: 'C · струя АВД', water: 'C · стекающая вода', dwell: 'C · пена шипит на кузове',
  polisher: 'D · мотор полировки', polisherLoad: 'D · прижим/нагрузка', spray: 'E · распылитель', squeegee: 'E · ракель', applicator: 'E · аппликатор',
  beads: 'E · капли/гидрофоб', cure: 'E · ИК-сушка', head: 'F · фары', neon: 'F · неон',
};

const fl = (x, k, s = 0) => { const h = Math.sin((Math.floor(x * k) + s) * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); };
const sin2 = (x) => { const v = Math.sin(x); return v * v; };

// neon tube ignition during the intro (deterministic flicker), stutter while time rewinds
export function neonOf(intro, rewind = 0, p = 0) {
  let n;
  if (intro < 0.2) n = 0;
  else if (intro < 0.62) { const q = seg(intro, 0.2, 0.62); n = fl(q, 24) < 0.22 + 0.72 * q ? 0.5 + 0.5 * q : 0.04; } else n = 1;
  if (rewind > 0.05) n *= 1 - 0.55 * rewind * (fl(p, 900, 3) < 0.25 ? 1 : 0);
  return n;
}

// stub signals: chapter-local timings mirror the visual layers (signal map: docs/reports/G-sound.md)
export function stubSignals(p, S, intro = 1, o = {}) {
  const uR = uOf(p, 'rewind');
  o.rewind = typeof S?.rewindFx === 'number' ? S.rewindFx : bump(seg(uR, -0.0215, 0.8925), 0.18);

  const uW = uOf(p, 'wash');
  const sF = seg(uW, 0.02, 0.46); const sJ = seg(uW, 0.5625, 0.958);
  o.foam = bump(sF, 0.07);
  o.dwell = smooth(seg(uW, 0.05, 0.3)) * (1 - smooth(seg(uW, 0.56, 0.9)));
  o.jet = bump(sJ, 0.05);
  o.water = smooth(seg(uW, 0.56, 0.66)) * (1 - smooth(seg(uW, 0.98, 1.12)));
  o.pan_foam = 0.5 * Math.sin(sF * Math.PI * 2.5);
  o.pan_jet = 0.6 * Math.sin(sJ * Math.PI * 3 - 0.6);
  o.pan_water = 0.25 * Math.sin(sJ * Math.PI * 1.5);

  const uP = uOf(p, 'polish'); const pass = seg(uP, 0.1176, 0.8824);
  o.polisher = bump(seg(uP, 0.05, 0.95), 0.05);
  o.polisherLoad = bump(pass, 0.06) * (0.7 + 0.3 * sin2(pass * Math.PI * 6));
  o.pan_polisher = mix(0.35, -0.35, pass);

  const u = uOf(p, 'protect'); const sq = seg(u, 0.06, 0.48);
  o.spray = Math.max(bump(seg(u, -0.02, 0.14), 0.25), bump(seg(u, 0.54, 0.66), 0.2));
  o.squeegee = bump(sq, 0.06) * (0.35 + 0.65 * sin2(sq * Math.PI * 9));
  o.applicator = 0.8 * bump(seg(u, 0.47, 0.57), 0.2);
  o.beads = 0;
  o.cure = 0;
  o.pan_squeegee = 0.45 * Math.sin(sq * Math.PI * 4.5);
  o.pan_spray = u < 0.3 ? -0.3 : 0.35;
  o.pan_applicator = 0.4 * Math.sin(seg(u, 0.47, 0.57) * Math.PI * 3);
  o.pan_beads = 0;

  o.head = typeof S?.head === 'number' ? clamp01(S.head) : smooth(seg(uOf(p, 'final'), 0, 0.2857));
  o.neon = neonOf(intro, o.rewind, p);
  return o;
}

// per-key merge: published S.sfx values win, stubs fill the gaps (or 0 when stubs are off)
export function mergeSignals(S, stub, out, src) {
  const x = S && S.sfx;
  for (const k of SIGNALS) {
    const v = x ? x[k] : undefined;
    if (typeof v === 'number' && Number.isFinite(v)) { out[k] = clamp01(v); src[k] = 'S'; } else { out[k] = stub ? stub[k] || 0 : 0; src[k] = stub ? 'stub' : '-'; }
  }
  for (const k of PANS) {
    const v = x ? x['pan_' + k] : undefined;
    out['pan_' + k] = typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : stub ? stub['pan_' + k] || 0 : 0;
  }
  return out;
}

export const CHAPTERS = Object.keys(SEGMENTS);
// chapter at p, gaps belong to the previous chapter (music keeps its harmony through a transition)
export function chapterAt(p) {
  let id = CHAPTERS[0];
  for (const k of CHAPTERS) if (p >= SEGMENTS[k][0]) id = k;
  return id;
}
