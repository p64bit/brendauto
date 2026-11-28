// PROTECT timing (owner: Agent E · protect). The whole chapter as PURE functions of local time u (scrub-safe).
// Shared by chapter.js (state, camera follow, sfx), surface.js (GLSL constants) and system.js (tools, film, drops).
//
// Story (local u of the 'protect' window), following real PPF installer SOPs (3M / Avery / XPEL wet install).
// Round 2: protection = PPF only (no ceramic on the film — the customer: "так не делается").
//   spray1  slip solution mist on the hood        sheetIn  PPF sheet floats in            lay  contact centre -> edges
//   sq      squeegee: centre anchor stroke, 6 strokes right, 6 left (centre -> edge), front edge seal / wrap
//   spray2  water test -> beads form -> beads roll off the hood (hydrophobic top layer of the film)
import { clamp01, seg, smooth } from '../../three/util.js';

export const PH = {
  spray1: [0.02, 0.13],
  sheetIn: [0.07, 0.19],
  lay: [0.18, 0.27],
  sq: [0.26, 0.64],
  spray2: [0.665, 0.74],
  form: [0.70, 0.79],
  roll: [0.775, 0.985],
  all: [0.90, 1.0],
};
export const ph = (u, k) => seg(u, PH[k][0], PH[k][1]);

// ---- PPF sheet / hood outline in sheet coordinates (s across -1..1, t back->front 0..1) ----
export const SH = { zb: 1.22, zf: 2.40, zc: 0.10, w0: 0.70, w1: 0.14 };
export const sheetW = (t) => SH.w0 - SH.w1 * t * t;
export function sheetXZ(s, t, o = {}) { o.x = s * sheetW(t); o.z = SH.zb + t * (SH.zf - SH.zc * s * s - SH.zb); return o; }
export function sheetST(x, z, o = {}) {
  let t = (z - SH.zb) / (SH.zf - SH.zb); let s = x / sheetW(clamp01(t));
  t = (z - SH.zb) / (SH.zf - SH.zc * s * s - SH.zb); s = x / sheetW(clamp01(t));
  o.s = s; o.t = t; return o;
}

// ---- squeegee strokes (sheet coords). contact for f<SQ_C of each unit, then lift + return ----
// ax 1: stroke runs along t (perpendicular coordinate = s); ax 0: runs along s (perpendicular = t). hw = half swath.
export const SQ_C = 0.8;
const ROWS = [0.08, 0.24, 0.40, 0.56, 0.72, 0.88];
export const SQ = [
  { a: [0, 0.03], b: [0, 0.975], hw: 0.15, ax: 1 },                                   // centre anchor stroke
  ...ROWS.map((t) => ({ a: [0.04, t], b: [1.12, t], hw: 0.092, ax: 0 })),              // right half, centre -> edge
  ...ROWS.map((t) => ({ a: [-0.04, t], b: [-1.12, t], hw: 0.092, ax: 0 })),            // left half
  { a: [1.06, 0.986], b: [-1.06, 0.986], hw: 0.05, ax: 0, wrap: true },               // front edge seal
];
export const SQ_N = SQ.length;
export const sqQ = (u) => -0.6 + (SQ_N + 1.0) * ph(u, 'sq'); // -0.6 approach .. SQ_N+0.4 leave

// squeegee pose in sheet coords: {s,t, ms,mt (motion dir), contact, lift, k}
export function sqPose(q, o = {}) {
  if (q < 0) {
    const S0 = SQ[0]; const k = smooth(clamp01(-q / 0.6));
    o.s = S0.a[0] + 0.25 * k; o.t = S0.a[1] - 0.1 * k; o.ms = 0; o.mt = 1; o.contact = 0; o.lift = 0.32 * k; o.k = -1; return o;
  }
  if (q >= SQ_N) {
    const L = SQ[SQ_N - 1]; const k = smooth(clamp01((q - SQ_N) / 0.4));
    o.s = L.b[0] - 0.25 * k; o.t = L.b[1] + 0.02 * k; o.ms = -1; o.mt = 0; o.contact = 0; o.lift = 0.3 * k; o.k = SQ_N; return o;
  }
  const k = Math.floor(q); const f = q - k; const A = SQ[k];
  const dS = A.b[0] - A.a[0], dT = A.b[1] - A.a[1]; const dl = Math.hypot(dS, dT) || 1;
  if (f < SQ_C) {
    const g = f / SQ_C;
    o.s = A.a[0] + dS * g; o.t = A.a[1] + dT * g; o.ms = dS / dl; o.mt = dT / dl;
    o.contact = 1; o.lift = 0.004 * (1 - smooth(seg(g, 0, 0.08))) + 0.006 * smooth(seg(g, 0.94, 1)); o.k = k; return o;
  }
  const g = (f - SQ_C) / (1 - SQ_C); const B = SQ[k + 1] || A; const e = smooth(g);
  o.s = A.b[0] + (B.a[0] - A.b[0]) * e; o.t = A.b[1] + (B.a[1] - A.b[1]) * e;
  const a0 = Math.atan2(dT, dS); let da = Math.atan2(B.b[1] - B.a[1], B.b[0] - B.a[0]) - a0;
  da -= 2 * Math.PI * Math.round(da / (2 * Math.PI)); const an = a0 + da * e; // turn the tool in the air (shortest way)
  o.ms = Math.cos(an); o.mt = Math.sin(an);
  o.contact = 0; o.lift = 0.006 + 0.075 * Math.sin(Math.PI * g); o.k = k; return o;
}

// clear time of a sheet point (in squeegee units q): the first stroke whose swath covers it
export function sqClearTime(s, t) {
  let best = 1e9;
  for (let k = 0; k < SQ_N; k++) {
    const A = SQ[k]; let perp, al;
    if (A.ax === 1) { perp = Math.abs(s - A.a[0]); al = (t - A.a[1]) / (A.b[1] - A.a[1]); }
    else { perp = Math.abs(t - A.a[1]); al = (s - A.a[0]) / (A.b[0] - A.a[0]); }
    if (perp > A.hw || al < -0.06 || al > 1.0) continue;
    best = Math.min(best, k + SQ_C * clamp01(al)); if (best < k + 1) break;
  }
  return best;
}

const bumpAt = (u, a, b, w) => smooth(seg(u, a, a + w)) * (1 - smooth(seg(u, b - w, b)));
// trigger-sprayer pulses inside a window: returns 0..1 envelope (one bump per squeeze)
export function pulses(u, a, b, n) {
  if (u < a || u > b) return 0;
  const x = (u - a) / (b - a) * n; const f = x - Math.floor(x);
  return f < 0.5 ? Math.sin(Math.PI * f / 0.5) : 0;
}

// ---- spray events: puff targets (sheet coords) and bottle offsets (world, from target) ----
export const SPRAY = [
  { w: PH.spray1, n: 5, aims: [[-0.72, 0.42], [-0.36, 0.62], [0.0, 0.38], [0.36, 0.62], [0.72, 0.42]], off: [0.16, 0.40, 0.34], rad: 0.42 },
  { w: PH.spray2, n: 4, aims: [[-0.55, 0.70], [-0.18, 0.48], [0.18, 0.74], [0.55, 0.52]], off: [-0.18, 0.38, 0.32], rad: 0.34 },
];
export const sprayQ = (u, e) => { const E = SPRAY[e]; return (u - E.w[0]) / (E.w[1] - E.w[0]) * E.n; };

// ---- full chapter state (pure) ----
export function protectState(u, o = {}) {
  o.u = u;
  o.spray1 = ph(u, 'spray1');
  o.puff1 = pulses(u, PH.spray1[0], PH.spray1[1], 5);
  o.mist1 = smooth(seg(u, PH.spray1[0] + 0.01, PH.spray1[1] - 0.005)) * (1 - smooth(seg(u, PH.sq[1] - 0.06, PH.sq[1] + 0.01)));
  o.sheetIn = smooth(ph(u, 'sheetIn'));
  o.lay = ph(u, 'lay');
  o.layFront = o.lay <= 0 ? -0.05 : -0.05 + 1.25 * smooth(o.lay);
  o.q = sqQ(u);
  o.sqVis = u > PH.sq[0] - 0.02 && u < PH.sq[1] + 0.02;
  const qf = o.q - Math.floor(o.q);
  o.sqContact = o.q >= 0 && o.q < SQ_N && qf < SQ_C ? 1 : 0;
  o.filmDone = smooth(seg(o.q, SQ_N - 1.2, SQ_N));
  o.spray2 = ph(u, 'spray2');
  o.puff2 = pulses(u, PH.spray2[0], PH.spray2[1], 4);
  o.mist2 = smooth(seg(u, PH.spray2[0] + 0.006, PH.spray2[1])) * (1 - 0.8 * smooth(ph(u, 'form'))) * (1 - smooth(seg(u, 0.93, 1.0)));
  o.form = smooth(ph(u, 'form'));
  o.roll = ph(u, 'roll');
  o.all = smooth(ph(u, 'all'));
  o.beadsVis = u > PH.spray2[0] && u < 1.06;
  o.filmVis = u > PH.sheetIn[0] - 0.01 && u < 1.1;
  o.bottleVis = (u > PH.spray1[0] - 0.03 && u < PH.spray1[1] + 0.03) || (u > PH.spray2[0] - 0.03 && u < PH.spray2[1] + 0.03);
  return o;
}

export { bumpAt };
