// PROTECT hood heightfield (owner: Agent E · protect).
// Built once at init from the real paint meshes (max-y rasterisation in world space), so the film, the tools and the
// water beads sit exactly on whatever car model is loaded. Singleton: chapter.pose() can read it too (after init).
export const HOOD = {
  ready: false, X0: -1.12, Z0: 0.80, D: 0.01, NX: 224, NZ: 200, H: null, M: null,
  // bilinear height (m)
  h(x, z) {
    const { X0, Z0, D, NX, NZ, H } = this; if (!H) return 0.8;
    let fx = (x - X0) / D - 0.5, fz = (z - Z0) / D - 0.5;
    fx = Math.min(NX - 1.001, Math.max(0, fx)); fz = Math.min(NZ - 1.001, Math.max(0, fz));
    const i = Math.floor(fx), j = Math.floor(fz); const a = fx - i, b = fz - j; const q = j * NX + i;
    return (H[q] * (1 - a) + H[q + 1] * a) * (1 - b) + (H[q + NX] * (1 - a) + H[q + NX + 1] * a) * b;
  },
  valid(x, z) {
    const { X0, Z0, D, NX, NZ, M } = this; if (!M) return false;
    const i = Math.floor((x - X0) / D), j = Math.floor((z - Z0) / D);
    return i >= 0 && j >= 0 && i < NX && j < NZ && M[j * NX + i] === 1;
  },
  // smoothed surface normal (central differences over e metres)
  n(x, z, o = {}, e = 0.02) {
    const gx = (this.h(x + e, z) - this.h(x - e, z)) / (2 * e); const gz = (this.h(x, z + e) - this.h(x, z - e)) / (2 * e);
    const l = Math.hypot(gx, 1, gz); o.x = -gx / l; o.y = 1 / l; o.z = -gz / l; o.gx = gx; o.gz = gz; return o;
  },
};

export function buildHood(car) {
  const H = HOOD; const { X0, Z0, D, NX, NZ } = H;
  const Hf = new Float32Array(NX * NZ).fill(-1); const M = new Uint8Array(NX * NZ);
  car.group.updateMatrixWorld(true);
  const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
  car.group.traverse((m) => {
    if (!m.isMesh) return; const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (!mats.includes(car.paint)) return;
    const g = m.geometry; const pa = g.attributes.position; const mw = m.matrixWorld.elements;
    const P = (i, o) => { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i); o[0] = mw[0] * x + mw[4] * y + mw[8] * z + mw[12]; o[1] = mw[1] * x + mw[5] * y + mw[9] * z + mw[13]; o[2] = mw[2] * x + mw[6] * y + mw[10] * z + mw[14]; };
    const idx = g.index; const n = idx ? idx.count : pa.count;
    for (let t = 0; t < n; t += 3) {
      P(idx ? idx.getX(t) : t, a); P(idx ? idx.getX(t + 1) : t + 1, b); P(idx ? idx.getX(t + 2) : t + 2, c);
      if (Math.max(a[2], b[2], c[2]) < Z0 || Math.max(a[1], b[1], c[1]) < 0.35) continue;
      const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - X0) / D)), i1 = Math.min(NX - 1, Math.floor((Math.max(a[0], b[0], c[0]) - X0) / D));
      const j0 = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - Z0) / D)), j1 = Math.min(NZ - 1, Math.floor((Math.max(a[2], b[2], c[2]) - Z0) / D));
      if (i1 < i0 || j1 < j0) continue;
      const den = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (Math.abs(den) < 1e-12) continue;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const px = X0 + (i + 0.5) * D, pz = Z0 + (j + 0.5) * D;
        const w1 = ((b[2] - c[2]) * (px - c[0]) + (c[0] - b[0]) * (pz - c[2])) / den; const w2 = ((c[2] - a[2]) * (px - c[0]) + (a[0] - c[0]) * (pz - c[2])) / den; const w3 = 1 - w1 - w2;
        if (w1 < -1e-4 || w2 < -1e-4 || w3 < -1e-4) continue;
        const y = w1 * a[1] + w2 * b[1] + w3 * c[1]; const q = j * NX + i; if (y > Hf[q]) { Hf[q] = y; M[q] = 1; }
      }
    }
  });
  // fill holes / outside cells from valid neighbours (keeps bilinear sampling sane near edges)
  let cur = Hf; let filled = Uint8Array.from(M);
  for (let pass = 0; pass < 24; pass++) {
    let changed = 0; const nxt = Float32Array.from(cur); const nf = Uint8Array.from(filled);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const q = j * NX + i; if (filled[q]) continue; let s = 0, w = 0;
      if (i > 0 && filled[q - 1]) { s += cur[q - 1]; w++; } if (i < NX - 1 && filled[q + 1]) { s += cur[q + 1]; w++; }
      if (j > 0 && filled[q - NX]) { s += cur[q - NX]; w++; } if (j < NZ - 1 && filled[q + NX]) { s += cur[q + NX]; w++; }
      if (w) { nxt[q] = s / w - 0.004 * pass; nf[q] = 1; changed++; }
    }
    cur = nxt; filled = nf; if (!changed) break;
  }
  for (let q = 0; q < cur.length; q++) if (!filled[q]) cur[q] = 0;
  H.H = cur; H.M = M; H.ready = true;
  return H;
}
