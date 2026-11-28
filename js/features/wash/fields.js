// WASH shared timing + path math (owner: Agent C · wash). JS mirror of the GLSL fields in glsl.js.
// Everything is a pure function of the chapter-local time u (scrub-safe).
import { clamp01, seg, smooth, mix } from '../../three/util.js';

// ---- chapter script (local u) ----------------------------------------------------------------
// 0.04-0.34 foam cannon lays snow foam (front -> back, top -> bottom, in splats)
// 0.24-0.84 dwell: foam drains, sags into streaks, turns grey-brown with dissolved dirt
// 0.50-0.86 touchless rinse: 40° fan jet at ~0.8 m, 10 vertical strokes rear -> front, each top -> bottom (see RS)
// 0.86-1.00 clean wet paint: sheeting water, rivulets, beads;  1.02-1.14 dries off before polish
export const T = {
  foam: [0.04, 0.34], sag: [0.24, 0.84], rinse: [0.5, 0.86], dry: [1.02, 1.14],
};

export function phasesAt(u) {
  const fA = seg(u, T.foam[0], T.foam[1]);
  const sag = smooth(seg(u, T.sag[0], T.sag[1]));
  const r = seg(u, T.rinse[0], T.rinse[1]);
  const gun = smooth(seg(u, 0.025, 0.06)) * (1 - smooth(seg(u, 0.335, 0.37)));
  const jet = smooth(seg(u, 0.485, 0.51)) * (1 - smooth(seg(u, 0.858, 0.88)));
  const wet = smooth(seg(u, 0.03, 0.08)) * (1 - smooth(seg(u, T.dry[0], T.dry[1])));
  const on = u < -0.02 ? 0 : u > T.dry[1] ? 2 : 1;
  const drip = smooth(seg(u, 0.26, 0.36)) * (1 - smooth(seg(u, 0.8, 0.9)));
  const runoff = smooth(seg(u, 0.52, 0.6)) * (1 - smooth(seg(u, 0.95, 1.1)));
  const mist = smooth(seg(u, 0.5, 0.56)) * (1 - smooth(seg(u, 0.9, 1.06)));
  return { u, fA, sag, r, gun, jet, wet, on, drip, runoff, mist };
}

// ---- rinse strokes (must match wa_ta in glsl.js) ------------------------------------------------------
// NS vertical strokes from the rear (z = ZR) to the front (z = ZF); each stroke runs top -> bottom (v 0 -> 1) during the
// first D of its time, then the lance lifts back up inside the clean stripe and steps to the next one.
// v = 0 roof centre line, 1 = sills; on top faces v maps |x| (centre -> edge) so roof / hood / boot are swept too.
export const RS = { NS: 10, ZR: -2.62, ZF: 2.62, HW: 0.3, D: 0.8, TILT: 0.08 };
RS.W = (RS.ZF - RS.ZR) / RS.NS;
export const Y_TOP = 1.42;
export const Y_SPAN = 1.3;
export const Z_HALF = 2.6;
export const strokeZ = (k, v) => RS.ZR + (k + 0.5) * RS.W + RS.TILT * (v - 0.5);

// jet impact in stroke coordinates (v, z) at rinse progress r
export function jetStroke(r) {
  const rr = Math.min(0.99999, Math.max(0, r)) * RS.NS;
  const k = Math.floor(rr); const s = rr - k;
  if (s < RS.D) { const v = s / RS.D; return { v, z: strokeZ(k, v), k, s, down: 1 }; }
  const q = (s - RS.D) / (1 - RS.D); const v = 1 - smooth(q);
  const k1 = Math.min(RS.NS - 1, k + 1);
  return { v, z: mix(strokeZ(k, v), strokeZ(k1, v), smooth(seg(q, 0.6, 1.0))), k, s, down: 0 };
}
// smooth progress of the rinse along the car (camera dolly)
export const rinseZ = (r) => RS.ZR + clamp01(r) * (RS.ZF - RS.ZR);

// foam cannon aim in (y, z) at application progress fA (must roughly track wa_tf: front -> back + vertical sweeps)
export function foamRowCoord(fA) {
  const v = 0.5 + 0.4 * Math.sin(fA * Math.PI * 2 * 3.0 - 0.6);
  const zp = clamp01((fA + 0.03 - 0.03 - 0.13 * v) / 0.62);
  return { v, z: Z_HALF - 2 * Z_HALF * zp };
}

// ---- precomputed impact paths on the real car surface (filled by system.init from the car mesh) ----
export const PATH = { ready: false, n: 0, jet: null, foam: null };

// sample a path table (Float32Array of [px,py,pz,nx,ny,nz] * n) at s in 0..1 -> writes into out {p, n} (THREE.Vector3)
export function samplePath(tab, s, out) {
  const n = PATH.n; const f = clamp01(s) * (n - 1); const i = Math.min(n - 2, Math.floor(f)); const t = f - i;
  const a = i * 6; const b = a + 6;
  out.p.set(mix(tab[a], tab[b], t), mix(tab[a + 1], tab[b + 1], t), mix(tab[a + 2], tab[b + 2], t));
  out.n.set(mix(tab[a + 3], tab[b + 3], t), mix(tab[a + 4], tab[b + 4], t), mix(tab[a + 5], tab[b + 5], t)).normalize();
  return out;
}

// side profile of the car (+x side): max x per (y, z) bin + top height per (|x|, z) bin, built from the exterior vertices
export function buildPaths(THREE, car) {
  const DY = 0.025; const DZ = 0.05; const DX = 0.05; const Z0 = -2.9; const NY = 62; const NZ = 117; const NX = 21;
  const side = new Float32Array(NY * NZ).fill(-1);
  const top = new Float32Array(NX * NZ).fill(-1);
  const v = new THREE.Vector3();
  for (const m of car.group.children) {
    const e = car.mats.find((x) => x.mat === m.material);
    if (!e || !e.kind || e.kind === 'lamp' || /underside/i.test(m.name)) continue;
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const zi = Math.round((v.z - Z0) / DZ); if (zi < 0 || zi >= NZ) continue;
      if (v.x > 0) { const yi = Math.round(v.y / DY); if (yi >= 0 && yi < NY) side[yi * NZ + zi] = Math.max(side[yi * NZ + zi], v.x); }
      const xi = Math.round(Math.abs(v.x) / DX); if (xi < NX) top[xi * NZ + zi] = Math.max(top[xi * NZ + zi], v.y);
    }
  }
  // fill small holes + smooth
  const fill = (a, w, h) => {
    for (let it = 0; it < 3; it++) {
      const b = a.slice();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (a[y * w + x] >= 0) continue; let s = 0; let c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy; const xx = x + dx; if (yy < 0 || xx < 0 || yy >= h || xx >= w) continue; const q = a[yy * w + xx]; if (q >= 0) { s += q; c++; } }
        if (c >= 3) b[y * w + x] = s / c;
      }
      a.set(b);
    }
    const b = a.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (a[y * w + x] < 0) continue; let s = 0; let c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy; const xx = x + dx; if (yy < 0 || xx < 0 || yy >= h || xx >= w) continue; const q = a[yy * w + xx]; if (q >= 0) { s += q; c++; } }
      b[y * w + x] = s / c;
    }
    a.set(b);
  };
  fill(side, NZ, NY); fill(top, NZ, NX);
  const bil = (a, W, H, fy, fz) => {
    fy = Math.min(H - 1.001, Math.max(0, fy)); fz = Math.min(W - 1.001, Math.max(0, fz));
    const y0 = Math.floor(fy); const z0 = Math.floor(fz); const ty = fy - y0; const tz = fz - z0;
    const g = (yy, zz) => a[yy * W + zz];
    const p = g(y0, z0); const q = g(y0, z0 + 1); const c = g(y0 + 1, z0); const d = g(y0 + 1, z0 + 1);
    if (Math.min(p, q, c, d) < 0) return Math.max(p, q, c, d);
    return mix(mix(p, q, tz), mix(c, d, tz), ty);
  };
  const sideAt = (y, z) => bil(side, NZ, NY, y / DY, (z - Z0) / DZ);
  const topXZ = (x, z) => bil(top, NZ, NX, Math.abs(x) / DX, (z - Z0) / DZ);
  const topAt = (z) => topXZ(0.42, z);
  // surface point + normal for stroke coordinates (v, z) (same mapping as wa_v in glsl.js)
  const surf = (vv, z, out) => {
    const zc = Math.max(-2.48, Math.min(2.48, z));
    const yT = topXZ(0.0, zc); const vT = clamp01((Y_TOP - yT) / Y_SPAN);
    const y = Y_TOP - vv * Y_SPAN;
    const xs = sideAt(y, zc);
    if (vv > vT + 0.015 && xs > 0.3) {
      const dxdy = (sideAt(y + 0.05, zc) - sideAt(y - 0.05, zc)) / 0.1; const dxdz = (sideAt(y, zc + 0.1) - sideAt(y, zc - 0.1)) / 0.2;
      out.push(xs, y, zc, 1, -Math.max(-3, Math.min(3, dxdy)), -Math.max(-3, Math.min(3, dxdz)));
    } else {
      const x = Math.min(0.86, 0.9 * vv / Math.max(vT, 0.02));
      const yy = topXZ(x, zc);
      const dydx = (topXZ(x + 0.05, zc) - topXZ(Math.max(0, x - 0.05), zc)) / 0.1; const dydz = (topXZ(x, zc + 0.1) - topXZ(x, zc - 0.1)) / 0.2;
      out.push(x, yy > 0 ? yy : 0.9, zc, -Math.max(-3, Math.min(3, dydx)), 1, -Math.max(-3, Math.min(3, dydz)));
    }
  };
  const N = 2049; PATH.n = N;
  const build = (fn, R) => {
    const raw = []; for (let i = 0; i < N; i++) { const c = fn(i / (N - 1)); surf(c.v, c.z, raw); }
    const tab = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) {
      const acc = [0, 0, 0, 0, 0, 0]; let c = 0;
      for (let j = -R; j <= R; j++) { const k = Math.min(N - 1, Math.max(0, i + j)); for (let q = 0; q < 6; q++) acc[q] += raw[k * 6 + q]; c++; }
      const nl = Math.hypot(acc[3], acc[4], acc[5]) || 1;
      tab.set([acc[0] / c, acc[1] / c, acc[2] / c, acc[3] / nl, acc[4] / nl, acc[5] / nl], i * 6);
    }
    return tab;
  };
  PATH.jet = build(jetStroke, 4);
  PATH.foam = build(foamRowCoord, 10);
  PATH.sideAt = sideAt; PATH.topAt = topAt; PATH.topXZ = topXZ;
  PATH.ready = true;
  return PATH;
}
