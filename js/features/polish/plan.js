// POLISH plan (owner: Agent D · polish). Shared choreography for chapter / surface / system:
//   - BEAT: the story beats in chapter-LOCAL time u (see js/timeline.js)
//   - the pad path over the right half of the bonnet (pure function of u: pass A = rows, pass B = columns)
//   - a top-down heightfield of the paint (rasterised once from the car mesh, so any model works)
//   - the "arrival" bake: when the pad first covered each texel (RGBA half-float texture for the paint layer)
// Everything visible is a pure function of u -> scrubbing backwards restores the exact frame.
import { clamp01, seg, smooth, mix } from '../../three/util.js';

export const BEAT = {
  dry: [-0.16, 0.05],     // wash water evaporates / car wiped while the camera arrives
  insp: [0.0, 0.2],       // inspection light sweeps the bonnet -> spider-web of swirls
  tape: [0.045, 0.125],   // masking tape laid along the bonnet centre line (rear -> front)
  dots: [0.105, 0.155],   // pea-sized drops of compound on the panel
  enter: [0.13, 0.205],   // machine comes down onto the panel (motor off), starts
  passA: [0.205, 0.405],  // spread + cut: rows across the panel -> wet compound film
  passB: [0.405, 0.585],  // refine: columns -> compound breaks down, mirror finish
  exit: [0.585, 0.655],   // motor stops, machine lifts off and leaves
  reveal: [0.64, 0.76],   // 50/50 hold: inspection light on the tape line
  peel: [0.715, 0.805],   // tape peeled off front -> rear
  sweep: [0.79, 0.975],   // the rest of the car: pad-stamp time-lapse
};

// filled once by system.init (paint heightfield) so the chapter camera can follow the pad at the right height
export const SHARED = { hf: null };
// QA only: ?nopolish=1 (or window.__poQA.off = true with ?qa=1) switches the whole feature off -> perf A/B in _work/perf.js
export const PO_QA = { off: typeof location !== 'undefined' && /[?&]nopolish=1/.test(location.search) };
if (typeof location !== 'undefined' && /[?&]qa=1/.test(location.search)) window.__poQA = PO_QA;

export const PAD_R = 0.075;          // 150 mm foam pad
export const FILM_R = 0.071;         // compound film / cut footprint (pad face)
export const TAPE = { x: 0.0, half: 0.012 }; // 24 mm masking tape on the centre line
export const AREA = { xL: 0.072, xR: 0.60, zMin: 1.25, zMax: 2.06, rows: 10, cols: 6 }; // pad edge rides onto the tape
export const DOTS = [[0.17, 1.27], [0.31, 1.235], [0.45, 1.28], [0.24, 1.40], [0.39, 1.42]];

// ---------------------------------------------------------------- pad path (x, z)
function polyline() {
  const { xL, xR, zMin, zMax, rows, cols } = AREA;
  const A = []; const dz = (zMax - zMin) / (rows - 1);
  for (let r = 0; r < rows; r++) {
    const z = zMin + r * dz; const l2r = r % 2 === 0; const xa = l2r ? xL : xR; const xb = l2r ? xR : xL;
    for (let i = 0; i <= 30; i++) A.push([mix(xa, xb, i / 30), z]);
    if (r < rows - 1) { const s = l2r ? 1 : -1; for (let i = 1; i < 14; i++) { const a = -Math.PI / 2 + Math.PI * i / 14; A.push([xb + s * Math.cos(a) * dz * 0.5, z + dz * 0.5 + Math.sin(a) * dz * 0.5]); } }
  }
  // pass B covers a superset of pass A (incl. its row turns) so no compound is left at the edges
  const xRB = xR + dz * 0.5 + 0.006; const zMinB = zMin - 0.005; const zMaxB = zMax + 0.035;
  const Bp = []; const dx = (xRB - xL) / (cols - 1);
  for (let c = 0; c < cols; c++) {
    const x = xL + c * dx; const f2r = c % 2 === 0; const za = f2r ? zMaxB : zMinB; const zb = f2r ? zMinB : zMaxB;
    for (let i = 0; i <= 40; i++) Bp.push([x, mix(za, zb, i / 40)]);
    if (c < cols - 1) { const s = f2r ? -1 : 1; for (let i = 1; i < 14; i++) { const a = -Math.PI / 2 + Math.PI * i / 14; Bp.push([x + dx * 0.5 + Math.sin(a) * dx * 0.5, zb + s * Math.cos(a) * dx * 0.15]); } }
  }
  const cum = (P) => { const L = [0]; for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return L; };
  return { A, LA: cum(A), B: Bp, LB: cum(Bp) };
}
const PATH = polyline();
export const PATH_LEN = [PATH.LA[PATH.LA.length - 1], PATH.LB[PATH.LB.length - 1]];

function along(P, L, s, out) {
  const total = L[L.length - 1]; s = Math.min(total, Math.max(0, s));
  let lo = 0; let hi = L.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m] <= s) lo = m; else hi = m; }
  const k = (s - L[lo]) / Math.max(1e-9, L[hi] - L[lo]);
  out.x = mix(P[lo][0], P[hi][0], k); out.z = mix(P[lo][1], P[hi][1], k);
  const dx = P[hi][0] - P[lo][0]; const dz = P[hi][1] - P[lo][1]; const dl = Math.hypot(dx, dz) || 1;
  out.dx = dx / dl; out.dz = dz / dl;
  return out;
}
// arc-length progress inside a pass: mostly constant speed, softened at both ends
const prog = (t) => mix(t, smooth(t), 0.3);

// Pad state at chapter-local u (pure). Returns {x, z, dx, dz, lift (m above panel), on (motor 0..1), load (pressure 0..1), pass}
export function padAt(u, out = {}) {
  const [a0, a1] = BEAT.passA; const [b0, b1] = BEAT.passB;
  out.lift = 0; out.on = 0; out.load = 0; out.pass = 0; out.hop = 0;
  if (u < a0) {
    along(PATH.A, PATH.LA, 0, out);
    const k = seg(u, BEAT.enter[0], BEAT.enter[1] - 0.02);
    out.hop = 1 - smooth(k);
    out.lift = 0.42 * Math.pow(out.hop, 1.6);
    out.on = smooth(seg(u, BEAT.enter[1] - 0.022, a0 + 0.004));
    out.load = out.on * 0.6;
  } else if (u < b0) {
    along(PATH.A, PATH.LA, prog(seg(u, a0, a1)) * PATH_LEN[0], out);
    out.on = 1; out.load = 0.85; out.pass = 1;
  } else if (u < b1) {
    along(PATH.B, PATH.LB, prog(seg(u, b0, b1)) * PATH_LEN[1], out);
    out.on = 1; out.load = 0.7; out.pass = 2;
  } else {
    along(PATH.B, PATH.LB, PATH_LEN[1], out);
    out.on = 1 - smooth(seg(u, b1, b1 + 0.018));
    const k = seg(u, b1 + 0.016, BEAT.exit[1]);
    out.hop = smooth(k);
    out.lift = 0.5 * Math.pow(out.hop, 1.3);
    out.load = out.on * 0.5;
    out.pass = 3;
  }
  // turns: lighter pressure where the path curves (sound + lean)
  return out;
}

// ---------------------------------------------------------------- beats -> scalar state (pure)
export function beats(u) {
  const b = BEAT;
  return {
    dry: smooth(seg(u, b.dry[0], b.dry[1])),
    tape: seg(u, b.tape[0], b.tape[1]),
    peel: seg(u, b.peel[0], b.peel[1]),
    dots: seg(u, b.dots[0], b.dots[1]),
    sweep: seg(u, b.sweep[0], b.sweep[1]),
    on: u > b.passA[0] - 0.05 && u < b.exit[1] + 0.02,
  };
}

// ---------------------------------------------------------------- heightfield of the paint (top-down)
export function buildHeightfield(meshes, { x0 = -1.05, x1 = 1.05, z0 = 0.4, z1 = 2.7, res = 0.01 } = {}) {
  const W = Math.round((x1 - x0) / res) + 1; const H = Math.round((z1 - z0) / res) + 1;
  const hy = new Float32Array(W * H).fill(-9); const nn = new Float32Array(W * H * 3);
  for (const m of meshes) {
    const g = m.geometry; const pos = g.attributes.position.array; const nor = g.attributes.normal?.array; const idx = g.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3; const b = idx[i + 1] * 3; const c = idx[i + 2] * 3;
      const az = pos[a + 2]; const bz = pos[b + 2]; const cz = pos[c + 2];
      if (Math.max(az, bz, cz) < z0 || Math.min(az, bz, cz) > z1) continue;
      const ax = pos[a]; const ay = pos[a + 1]; const bx = pos[b]; const by = pos[b + 1]; const cx = pos[c]; const cy = pos[c + 1];
      const ux = bx - ax; const uy = by - ay; const uz = bz - az; const vx = cx - ax; const vy = cy - ay; const vz = cz - az;
      const fx = uy * vz - uz * vy; const fy = uz * vx - ux * vz; const fz = ux * vy - uy * vx; const fl = Math.hypot(fx, fy, fz) || 1;
      if (Math.abs(fy / fl) < 0.2) continue;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(det) < 1e-12) continue;
      const gx0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / res)); const gx1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - x0) / res));
      const gz0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - z0) / res)); const gz1 = Math.min(H - 1, Math.floor((Math.max(az, bz, cz) - z0) / res));
      for (let gz = gz0; gz <= gz1; gz++) {
        const pz = z0 + gz * res;
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = x0 + gx * res;
          const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det; if (l1 < -1e-4) continue;
          const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det; if (l2 < -1e-4) continue;
          const l3 = 1 - l1 - l2; if (l3 < -1e-4) continue;
          const y = l1 * ay + l2 * by + l3 * cy; const k = gz * W + gx;
          if (y <= hy[k]) continue;
          hy[k] = y;
          let nx = fx / fl; let ny = fy / fl; let nz = fz / fl;
          if (nor) { nx = l1 * nor[a] + l2 * nor[b] + l3 * nor[c]; ny = l1 * nor[a + 1] + l2 * nor[b + 1] + l3 * nor[c + 1]; nz = l1 * nor[a + 2] + l2 * nor[b + 2] + l3 * nor[c + 2]; }
          if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
          const nl = Math.hypot(nx, ny, nz) || 1; nn[k * 3] = nx / nl; nn[k * 3 + 1] = ny / nl; nn[k * 3 + 2] = nz / nl;
        }
      }
    }
  }
  // fill isolated holes (thin gaps between triangles) from valid neighbours
  for (let pass = 0; pass < 2; pass++) {
    for (let gz = 1; gz < H - 1; gz++) for (let gx = 1; gx < W - 1; gx++) {
      const k = gz * W + gx; if (hy[k] > -5) continue;
      let s = 0; let n = 0; const acc = [0, 0, 0];
      for (const o of [-1, 1, -W, W]) { const j = k + o; if (hy[j] > -5) { s += hy[j]; n++; acc[0] += nn[j * 3]; acc[1] += nn[j * 3 + 1]; acc[2] += nn[j * 3 + 2]; } }
      if (n >= 2) { hy[k] = s / n; const l = Math.hypot(...acc) || 1; nn[k * 3] = acc[0] / l; nn[k * 3 + 1] = acc[1] / l; nn[k * 3 + 2] = acc[2] / l; }
    }
  }
  const hf = { x0, z0, res, W, H, hy, nn };
  // bilinear sample -> out {y, nx, ny, nz, ok}
  hf.sample = (x, z, out = {}) => {
    const fx = (x - x0) / res; const fz = (z - z0) / res;
    const ix = Math.max(0, Math.min(W - 2, Math.floor(fx))); const iz = Math.max(0, Math.min(H - 2, Math.floor(fz)));
    const tx = Math.min(1, Math.max(0, fx - ix)); const tz = Math.min(1, Math.max(0, fz - iz));
    let y = 0; let w = 0; let nx = 0; let ny = 0; let nz = 0;
    for (let j = 0; j < 4; j++) {
      const kx = ix + (j & 1); const kz = iz + (j >> 1); const k = kz * W + kx;
      const ww = ((j & 1) ? tx : 1 - tx) * ((j >> 1) ? tz : 1 - tz) + 1e-6;
      if (hy[k] < -5) continue;
      y += hy[k] * ww; nx += nn[k * 3] * ww; ny += nn[k * 3 + 1] * ww; nz += nn[k * 3 + 2] * ww; w += ww;
    }
    if (w < 1e-5) { out.ok = false; out.y = 0.9; out.nx = 0; out.ny = 1; out.nz = 0; return out; }
    const nl = Math.hypot(nx, ny, nz) || 1;
    out.ok = true; out.y = y / w; out.nx = nx / nl; out.ny = ny / nl; out.nz = nz / nl;
    return out;
  };
  return hf;
}

// ---------------------------------------------------------------- arrival bake
// RGBA: R = pass A first arrival (u), G = pass B first arrival (u),
//       B = signed distance from the pad track at the LAST pass-A coverage (compound streaks run parallel to the track),
//       A = pass A second arrival (overlapping rows -> thicker film), 9 = never
export const MAP = { x0: -0.02, z0: 1.1, x1: 0.76, z1: 2.22, res: 0.005 };
export function bakeArrival() {
  const { x0, z0, x1, z1, res } = MAP;
  const W = Math.round((x1 - x0) / res); const H = Math.round((z1 - z0) / res);
  const data = new Float32Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { data[i * 4] = 9; data[i * 4 + 1] = 9; data[i * 4 + 2] = 0; data[i * 4 + 3] = 9; }
  const seen = new Int32Array(W * H).fill(-9); const eps = new Uint8Array(W * H); const best = new Float32Array(W * H).fill(9);
  // just outside the pad face the arrival keeps rising (KX u per metre) instead of jumping to "never": the threshold
  // u > arrival is then a continuous field -> bilinear filtering gives a smooth, unaliased pad edge at any zoom
  const KX = 2.0; const p = {}; const r = FILM_R; const re = r + 2.5 * res; const rc = Math.ceil(re / res);
  const stamp = (u, ch, i) => {
    padAt(u, p);
    const cx = (p.x - x0) / res - 0.5; const cz = (p.z - z0) / res - 0.5;
    const gx0 = Math.max(0, Math.floor(cx - rc)); const gx1 = Math.min(W - 1, Math.ceil(cx + rc));
    const gz0 = Math.max(0, Math.floor(cz - rc)); const gz1 = Math.min(H - 1, Math.ceil(cz + rc));
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const tx = x0 + (gx + 0.5) * res; const tz = z0 + (gz + 0.5) * res;
      const ox = tx - p.x; const oz = tz - p.z; const d2 = ox * ox + oz * oz; if (d2 > re * re) continue;
      const j = gz * W + gx; const k = j * 4;
      const v = u + Math.max(0, Math.sqrt(d2) - r) * KX;
      if (v < data[k + ch]) data[k + ch] = v;
      if (ch !== 0 || d2 > r * r) continue;
      if (seen[j] < i - 2) { eps[j]++; best[j] = 9; if (eps[j] === 2) data[k + 3] = u; } // a new coverage episode
      seen[j] = i;
      const al = Math.abs(ox * p.dx + oz * p.dz);                    // along-track distance -> keep the closest approach
      if (al < best[j]) { best[j] = al; data[k + 2] = p.dx * oz - p.dz * ox; }
    }
  };
  const N = 3600;
  for (let i = 0; i <= N; i++) stamp(mix(BEAT.passA[0], BEAT.passA[1], i / N), 0, i);
  for (let i = 0; i <= N; i++) stamp(mix(BEAT.passB[0], BEAT.passB[1], i / N), 1, i);
  return { data, W, H };
}

export { clamp01, seg, smooth, mix };
