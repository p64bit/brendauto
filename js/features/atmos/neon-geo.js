// LUMEN neon sign geometry (owner: F-lights): pure array builder, no three.js inside (testable in node).
// Built the way a neon bender builds a sign:
//  - every letter is ONE glass unit: its strokes (centre lines from neon-font.js) are joined by double-back
//    crossovers that run behind the letter plane and are blackout-painted (aGlow = 0);
//  - both ends of a unit bend 90deg back into black electrode boots (PK housings);
//  - units are wired in series with sagging GTO cable jumpers; the first/last electrode run to a transformer box;
//  - tubes sit on clear tube supports screwed into two steel rails (the frame), the frame stands off the wall on
//    brackets.
// Output: tubes { pos, nor, let, glow, idx } (one draw) + hardware { pos, nor, mat, idx } (one draw) + strokes
// (lit centre lines in metres, for the per-letter glow atlas). Sign plane = z 0, +z faces the viewer.
import { layoutNeon } from './neon-font.js';

export const ACCENT = 15;                // channel of the accent underline (letters use 0..14)
export const HW = { steel: 0, rubber: 1, cable: 2, clear: 3, box: 4 };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// round the corners of a 3D polyline (quadratic fillets), keeps per-point attribute g (interpolated)
function fillet3(P, G, r0, n = 5) {
  if (P.length < 3) return { P: P.slice(), G: G.slice() };
  const oP = [P[0]]; const oG = [G[0]];
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i - 1]; const b = P[i]; const c = P[i + 1];
    const u = sub(b, a); const v = sub(c, b); const lu = len(u); const lv = len(v);
    if (lu < 1e-6 || lv < 1e-6) continue;
    if (dot(u, v) / (lu * lv) > 0.985) { oP.push(b); oG.push(G[i]); continue; }   // already smooth (arc samples)
    const r = Math.min(r0, lu * 0.48, lv * 0.48);
    const p0 = sub(b, mul(u, r / lu)); const p2 = add(b, mul(v, r / lv));
    for (let k = 0; k <= n; k++) {
      const t = k / n; const s = 1 - t;
      oP.push(add(add(mul(p0, s * s), mul(b, 2 * s * t)), mul(p2, t * t)));
      oG.push(G[i]);
    }
  }
  oP.push(P[P.length - 1]); oG.push(G[G.length - 1]);
  return { P: oP, G: oG };
}

// circular tube along a 3D path (parallel-transport frames) -> appended to A; extra(i) = per-ring attributes
function tube(path, r, radial, A, ring) {
  const n = path.length; if (n < 2) return;
  const T = path.map((_, i) => norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)])));
  let N = norm(cross(T[0], Math.abs(T[0][2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]));
  const base = A.pos.length / 3;
  for (let i = 0; i < n; i++) {
    if (i > 0) {                                           // parallel transport of the normal (Rodrigues)
      const ax = cross(T[i - 1], T[i]); const s = len(ax);
      if (s > 1e-6) {
        const k = mul(ax, 1 / s); const c = Math.max(-1, Math.min(1, dot(T[i - 1], T[i]))); const sn = Math.sqrt(1 - c * c);
        N = add(add(mul(N, c), mul(cross(k, N), sn)), mul(k, dot(k, N) * (1 - c)));
      }
      N = norm(sub(N, mul(T[i], dot(N, T[i]))));
    }
    const B = cross(T[i], N);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2; const nn = add(mul(N, Math.cos(a)), mul(B, Math.sin(a)));
      const p = add(path[i], mul(nn, r));
      A.pos.push(p[0], p[1], p[2]); A.nor.push(nn[0], nn[1], nn[2]); ring(i);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = base + i * radial + j; const b = base + i * radial + (j + 1) % radial;
      A.idx.push(a, a + radial, b, b, a + radial, b + radial);
    }
  }
}

// axis-aligned box (hardware)
function box(A, c, s, mat) {
  const [hx, hy, hz] = [s[0] / 2, s[1] / 2, s[2] / 2];
  const F = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]];
  for (const [n, u, v] of F) {
    const b = A.pos.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 1, 2].map((k) => c[k] + (n[k] * [hx, hy, hz][k]) + u[k] * su * [hx, hy, hz][k] + v[k] * sv * [hx, hy, hz][k]);
      A.pos.push(...p); A.nor.push(...n); A.mat.push(mat);
    }
    const cr = cross(u, v); const flip = dot(cr, n) < 0;
    if (flip) A.idx.push(b, b + 2, b + 1, b, b + 3, b + 2); else A.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
}
// capped cylinder between two points (hardware)
function rod(A, a, b, r, radial, mat) {
  tube([a, b], r, radial, A, () => A.mat.push(mat));
  for (const [p, s] of [[a, -1], [b, 1]]) {                   // flat caps
    const t = mul(norm(sub(b, a)), s); const c0 = A.pos.length / 3;
    A.pos.push(...p); A.nor.push(...t); A.mat.push(mat);
    let N = norm(cross(t, Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0])); const B = cross(t, N);
    for (let j = 0; j < radial; j++) {
      const ang = (j / radial) * Math.PI * 2; const q = add(p, mul(add(mul(N, Math.cos(ang)), mul(B, Math.sin(ang))), r));
      A.pos.push(...q); A.nor.push(...t); A.mat.push(mat);
    }
    for (let j = 0; j < radial; j++) { const i0 = c0 + 1 + j; const i1 = c0 + 1 + (j + 1) % radial; if (s > 0) A.idx.push(c0, i0, i1); else A.idx.push(c0, i1, i0); }
  }
}
// sagging cable from a to b (parabola in y), lying in z = const between the rail and the wall
function cable(A, a, b, sag, r, radial) {
  const n = Math.max(6, Math.ceil(d2(a, b) / 0.06)); const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n; const p = add(mul(a, 1 - t), mul(b, t)); p[1] -= sag * 4 * t * (1 - t); pts.push(p);
  }
  tube(pts, r, radial, A, () => A.mat.push(HW.cable));
}

// greedy stroke order inside one letter: next stroke = the one whose endpoint is closest (flipped if needed)
function orderStrokes(strokes) {
  const rem = strokes.map((s) => s.slice()); const out = [rem.shift()];
  while (rem.length) {
    const e = out[out.length - 1][out[out.length - 1].length - 1];
    let bi = 0; let flip = false; let bd = 1e9;
    rem.forEach((s, i) => {
      const a = d2(e, s[0]); const b = d2(e, s[s.length - 1]);
      if (a < bd) { bd = a; bi = i; flip = false; } if (b < bd) { bd = b; bi = i; flip = true; }
    });
    const s = rem.splice(bi, 1)[0]; out.push(flip ? s.reverse() : s);
  }
  return out;
}

function fillet2(pts, r0) {      // 2D corner rounding of a stroke (bender's heel radius)
  const g = pts.map(() => 1);
  return fillet3(pts.map(([x, y]) => [x, y, 0]), g, r0, 5).P;
}

// one glass unit (a letter): lit strokes joined by blackout crossovers behind, electrode legs at both ends.
// strokes: arrays of [x, y] in metres. Returns { path, glow, ends: [legStart, legEnd] (boot positions) }
function unitPath(strokes, o) {
  const S = orderStrokes(strokes).map((s) => fillet2(s, o.heel));
  const P = []; const G = [];
  const tan0 = (s) => norm(sub(s[Math.min(1, s.length - 1)], s[0]));
  const tan1 = (s) => norm(sub(s[s.length - 1], s[Math.max(0, s.length - 2)]));
  const R = o.bend; const D = o.cross; const E = o.electrode;
  // start leg: from the boot (z = -E) forward into the first stroke
  const s0 = S[0]; const t0 = tan0(s0); const q0 = sub(s0[0], mul(t0, R * 0.9));
  P.push(add(q0, [0, 0, -E]), add(q0, [0, 0, -R])); G.push(0, 0);
  S.forEach((s, k) => {
    if (k > 0) {                                  // crossover from the previous stroke end to this stroke start
      const prev = S[k - 1]; const e = prev[prev.length - 1]; const te = tan1(prev); const ts = tan0(s);
      const a = add(e, mul(te, R * 0.9)); const b = sub(s[0], mul(ts, R * 0.9));
      P.push(add(a, [0, 0, -R]), add(a, [0, 0, -D]), add(b, [0, 0, -D]), add(b, [0, 0, -R])); G.push(0, 0, 0, 0);
    }
    s.forEach((p) => { P.push(p); G.push(1); });
  });
  const sl = S[S.length - 1]; const tl = tan1(sl); const ql = add(sl[sl.length - 1], mul(tl, R * 0.9));
  P.push(add(ql, [0, 0, -R]), add(ql, [0, 0, -E])); G.push(0, 0);
  // drop duplicate consecutive points, then round every remaining corner with the bend radius
  const cP = []; const cG = [];
  P.forEach((p, i) => { if (!cP.length || len(sub(p, cP[cP.length - 1])) > 1e-5) { cP.push(p); cG.push(G[i]); } });
  const F = fillet3(cP, cG, R * 0.95, 6);
  // paint edge: a glowing point next to an unlit one stays lit only on the stroke side
  return { path: F.P, glow: F.G, ends: [add(q0, [0, 0, -E]), add(ql, [0, 0, -E])] };
}

// text -> geometry for the whole sign
export function buildNeonGeometry(text, opt = {}) {
  const cap = opt.cap ?? 0.62; const r = opt.radius ?? 0.02; const radial = opt.radial ?? 8; const hwRad = opt.hwRadial ?? 6;
  const L = layoutNeon(text);
  const T = { pos: [], nor: [], let: [], glow: [], idx: [] };
  const H = { pos: [], nor: [], mat: [], idx: [] };
  const strokes = []; const units = [];
  const yOff = -0.5;                               // cap centre at y = 0
  const o = { heel: r * 2.2, bend: r * 1.7, cross: r * 2.9, electrode: 0.085 };
  const Z = { rail: -0.11, railS: 0.022, wall: -0.17, cable: -0.145 };
  // letters -> units
  const byLetter = new Map();
  for (const s of L.strokes) {
    const pts = s.pts.map(([x, y]) => [x * cap, (y + yOff) * cap]);
    if (!byLetter.has(s.letter)) byLetter.set(s.letter, []);
    byLetter.get(s.letter).push(pts);
    strokes.push({ ch: Math.min(s.letter, ACCENT - 1), pts });
  }
  for (const [li, list] of [...byLetter.entries()].sort((a, b) => a[0] - b[0])) {
    const U = unitPath(list, o); const ch = Math.min(li, ACCENT - 1);
    tube(U.path, r, radial, T, (i) => { T.let.push(ch); T.glow.push(U.glow[i]); });
    units.push({ ch, ends: U.ends, strokes: list, path: U.path, glow: U.glow });
  }
  // accent underline: its own unit, straight
  let accent = null;
  const halfW = L.width * cap / 2;
  if (opt.accent !== false && L.width > 0) {
    const y = (yOff - 0.42) * cap; const w = halfW + 0.04 * cap;
    const U = unitPath([[[-w, y], [w, y]]], { ...o, bend: r * 1.3 });
    tube(U.path, r * 0.72, Math.max(6, radial - 2), T, (i) => { T.let.push(ACCENT); T.glow.push(U.glow[i]); });
    strokes.push({ ch: ACCENT, pts: [[-w, y], [w, y]] });
    accent = { y, w, ends: U.ends, path: U.path, glow: U.glow };
  }
  // ---- hardware (one mesh) ----
  const yR = [(0.22 + yOff) * cap, (0.78 + yOff) * cap];      // rail heights
  const x0 = -halfW - 0.16; const x1 = halfW + 0.16;
  const rs = Z.railS;
  for (const y of yR) box(H, [(x0 + x1) / 2, y, Z.rail], [x1 - x0, rs, rs], HW.steel);            // rails
  const nb = Math.max(2, Math.round((x1 - x0) / 1.4));
  for (let i = 0; i <= nb; i++) {                                                              // wall brackets
    const x = x0 + (x1 - x0) * i / nb;
    for (const y of yR) box(H, [x, y, (Z.rail - rs / 2 + Z.wall) / 2], [0.022, 0.05, Z.rail - rs / 2 - Z.wall], HW.steel);
  }
  // tube supports where lit strokes cross the rails (max 3 per letter), clear post + clip
  const zFront = Z.rail + rs / 2;
  for (const u of units) {
    const hits = [];
    for (const s of u.strokes) for (let i = 1; i < s.length; i++) for (const y of yR) {
      const a = s[i - 1]; const b = s[i];
      if ((a[1] - y) * (b[1] - y) < 0) { const t = (y - a[1]) / (b[1] - a[1]); hits.push([a[0] + (b[0] - a[0]) * t, y]); }
    }
    hits.sort((p, q) => p[0] - q[0]);
    const pick = hits.length <= 3 ? hits : [hits[0], hits[Math.floor(hits.length / 2)], hits[hits.length - 1]];
    for (const [x, y] of pick) {
      rod(H, [x, y, -r * 0.6], [x, y, zFront], 0.0055, hwRad, HW.clear);
      box(H, [x, y, -r * 0.75], [r * 2.3, 0.012, r * 0.9], HW.clear);
    }
  }
  if (accent) for (const fx of [-0.42, 0.0, 0.42]) {                                          // accent: posts to the wall
    const x = fx * accent.w * 2 * 0.95; rod(H, [x, accent.y, -r * 0.5], [x, accent.y, Z.wall], 0.005, hwRad, HW.clear);
  }
  // electrode boots (black PK housings) at every unit end
  const boots = [];
  for (const u of [...units, ...(accent ? [accent] : [])]) for (const e of u.ends) {
    rod(H, [e[0], e[1], e[2] + 0.03], [e[0], e[1], Z.cable - 0.004], r * 1.55, hwRad, HW.rubber);
    boots.push([e[0], e[1], Z.cable]);
  }
  // transformer box on the wall under the first letter, GTO jumpers between consecutive units
  const bx = [x0 + 0.2, accent ? accent.y - 0.17 : (yOff - 0.32) * cap, (Z.wall + Z.cable) / 2 + 0.005];
  box(H, bx, [0.34, 0.17, 0.07], HW.box);
  const cr = 0.0045; const Zc = Z.cable;
  // GTO runs: short hops hang free with a little sag, longer ones drop to the nearest rail lane and follow it
  const laneLo = yR[0] - rs * 0.9; const laneHi = yR[1] + rs * 0.9;
  const lane = (y) => (Math.abs(y - yR[1]) < Math.abs(y - yR[0]) ? laneHi : laneLo);
  const run = (a, b, force) => {
    if (!force && d2(a, b) < 0.3) { cable(H, [a[0], a[1], Zc], [b[0], b[1], Zc], 0.015 + 0.05 * d2(a, b), cr, 5); return; }
    const la = lane(a[1]); const lb = lane(b[1]); const y = force ?? (la === lb ? la : laneLo);
    const seg = (p, q) => { if (d2(p, q) > 1e-3) rod(H, [p[0], p[1], Zc], [q[0], q[1], Zc], cr, 5, HW.cable); };
    seg(a, [a[0], y]); seg([a[0], y], [b[0], y]); seg([b[0], y], b);
  };
  for (let k = 0; k + 1 < units.length; k++) run(units[k].ends[1], units[k + 1].ends[0]);
  if (units.length) {
    const first = units[0].ends[0]; const last = units[units.length - 1].ends[1]; const top = [bx[0] - 0.08, bx[1] + 0.085, Zc];
    run(first, top, laneLo - 0.012);                         // feed lead
    run(last, [bx[0] + 0.1, bx[1] + 0.085, Zc], laneLo);    // return lead along the lower rail
  }
  if (accent) {
    const [a, b] = accent.ends;
    cable(H, [a[0], a[1], Zc], [bx[0] - 0.12, bx[1] - 0.03, Zc], 0.03, cr, 5);
    run(b, [b[0] + 0.001, laneLo, Zc], laneLo);              // joins the return lead
  }
  const yMin = Math.min((yOff - 0.42) * cap, bx[1] - 0.09); const yMax = (1 + yOff + 0.25) * cap;
  return { tubes: T, hw: H, width: L.width * cap, cap, strokes, letters: L.letters, accent, yMin, yMax, wallZ: Z.wall, boots: boots.length, units };
}
