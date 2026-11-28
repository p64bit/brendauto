// PROTECT · water beads on the finished film (hydrophobic TPU top layer) (owner: Agent E · protect).
// Instanced spherical caps (contact angle ~105°, hydrophobic). Their motion is a deterministic simulation run ONCE at
// init on the hood heightfield (downhill roll, inertia, merging by volume, falling off the nose) and stored per step;
// the frame shows step = roll * K interpolated -> fully scrub-safe and reversible.
import * as THREE from 'three';
import { HOOD } from './hood.js';
import { SPRAY, sheetST } from './timing.js';
import { surfAt, ENV, rng } from './common.js';
import { seg, smooth } from '../../three/util.js';

const TH = THREE.MathUtils.degToRad(105);
// per simulation step: 0..1 share of rolling / dripping beads (filled at init; chapter.state turns it into S.sfx.beads)
export const BEADS = { act: null, K: 64 };

function capGeometry(seg = 14, rings = 6) {
  // spherical cap with base (contact) radius 1 at y = 0
  const R = 1 / Math.sin(TH); const c0 = Math.cos(TH);
  const pos = [], nrm = [], hgt = [], idx = [];
  for (let r = 0; r <= rings; r++) {
    const ph = TH * r / rings;
    for (let k = 0; k <= seg; k++) {
      const la = 2 * Math.PI * k / seg; const sx = Math.sin(ph) * Math.cos(la), sz = Math.sin(ph) * Math.sin(la), cy = Math.cos(ph);
      pos.push(R * sx, R * (cy - c0), R * sz); nrm.push(sx, cy, sz); hgt.push((cy - c0) / (1 - c0));
    }
  }
  for (let r = 0; r < rings; r++) for (let k = 0; k < seg; k++) {
    const a = r * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
    if (r > 0) idx.push(a, b, c); idx.push(b, d, c);
  }
  const g = new THREE.BufferGeometry(); g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(hgt, 1));
  return g;
}

export function createBeads(ctx, group) {
  const low = ctx.tier === 'low';
  const N = low ? 150 : 440, K = 64, KS = K + 1;
  const R = rng(4242); const o = {}, st = {}, nn = {};
  // ---- seeds inside the sprayed area of event 1 ----
  const E = SPRAY[1]; const centres = E.aims.map(([s, t]) => surfAt(s, t, {}));
  const X = new Float32Array(N * KS), Y = new Float32Array(N * KS), Z = new Float32Array(N * KS), A = new Float32Array(N * KS), F = new Uint8Array(N * KS);
  const formT = new Float32Array(N), start = new Float32Array(N);
  const x = new Float32Array(N), y = new Float32Array(N), z = new Float32Array(N), a = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N), vz = new Float32Array(N), mode = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    let px = 0, pz = 0;
    for (let tries = 0; tries < 30; tries++) {
      const C = centres[i % centres.length]; const rr = E.rad * 0.95 * Math.sqrt(R()), an = R() * Math.PI * 2;
      px = C.x + rr * Math.cos(an); pz = C.z + rr * Math.sin(an) * 0.8;
      sheetST(px, pz, st); HOOD.n(px, pz, nn);
      if (HOOD.valid(px, pz) && nn.y > 0.82 && Math.abs(st.s) < 0.96 && st.t > 0.05 && st.t < 0.99) break;
    }
    x[i] = px; z[i] = pz; y[i] = HOOD.h(px, pz);
    const big = R() < 0.07;
    a[i] = big ? 0.0042 + 0.0022 * R() : 0.0009 + 0.0034 * Math.pow(R(), 2.2);
    formT[i] = 0.7 * R();
    start[i] = (0.02 + 0.45 * R()) * K;
  }
  // ---- simulation ----
  const rec = (k) => { for (let i = 0; i < N; i++) { const q = i * KS + k; X[q] = x[i]; Y[q] = y[i]; Z[q] = z[i]; A[q] = a[i]; F[q] = mode[i]; } };
  rec(0);
  const ACT = new Float32Array(KS);
  for (let k = 1; k <= K; k++) {
    const aCrit = 0.0036 - 0.0011 * k / K;
    for (let i = 0; i < N; i++) {
      if (mode[i] === 3) continue;
      if (mode[i] === 0 && a[i] > aCrit && k >= start[i]) mode[i] = 1;
      if (mode[i] === 1) {
        HOOD.n(x[i], z[i], nn, 0.03); const g = Math.hypot(nn.gx, nn.gz) || 1e-6;
        const acc = 0.0013 * Math.min(2, g / 0.2) * (0.6 + 0.4 * Math.min(1.6, a[i] / 0.004));
        const wob = 0.25 * Math.sin(z[i] * 37 + i * 1.7) * acc;
        vx[i] = vx[i] * 0.9 + (-nn.gx / g) * acc + (-nn.gz / g) * wob;
        vz[i] = vz[i] * 0.9 + (-nn.gz / g) * acc - (-nn.gx / g) * wob;
        const vm = 0.03 * Math.sqrt(Math.min(2, a[i] / 0.004)); const sp = Math.hypot(vx[i], vz[i]); if (sp > vm) { vx[i] *= vm / sp; vz[i] *= vm / sp; }
        x[i] += vx[i]; z[i] += vz[i];
        HOOD.n(x[i], z[i], nn, 0.015);
        if (!HOOD.valid(x[i], z[i]) || nn.y < 0.6 || z[i] > 2.47) { mode[i] = 2; vy[i] = -0.002; y[i] = HOOD.h(x[i], z[i]) + 0.001; }
        else y[i] = HOOD.h(x[i], z[i]);
        // sweep up smaller beads in the path (merge by volume)
        for (let j = 0; j < N; j++) {
          if (j === i || mode[j] === 3 || mode[j] === 2) continue;
          const dx = x[j] - x[i], dz = z[j] - z[i]; const rr = (a[i] + a[j]) * 0.9;
          if (dx * dx + dz * dz < rr * rr) { a[i] = Math.cbrt(a[i] ** 3 + a[j] ** 3); mode[j] = 3; }
        }
      } else if (mode[i] === 2) {
        x[i] += vx[i] * 0.9; z[i] += vz[i] * 0.9; vy[i] -= 0.0042; y[i] += vy[i];
        if (y[i] < 0.02) mode[i] = 3;
      }
    }
    rec(k);
    let mv = 0; for (let i = 0; i < N; i++) if (mode[i] === 1 || mode[i] === 2) mv += Math.cbrt(a[i] / 0.004); // bigger drops = louder
    ACT[k] = mv;
  }
  { let mx = 1e-6; for (let k = 0; k <= K; k++) mx = Math.max(mx, ACT[k]); for (let k = 0; k <= K; k++) ACT[k] = Math.min(1, ACT[k] / mx); }
  BEADS.act = ACT; BEADS.K = K;

  // ---- instanced caps ----
  const geo = capGeometry(low ? 10 : 14, low ? 4 : 6);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0x000000, metalness: 0, roughness: 0.035, ior: 1.33, specularIntensity: 1, clearcoat: 0 });
  ENV.add(mat);
  const BU = { uBePaint: { value: new THREE.Color() }, uBeEnv: { value: 1 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, BU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aH; varying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = aH;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vH; uniform vec3 uBePaint; uniform float uBeEnv;')
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
  { float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
    float lens = pow(ndv, 2.2);                           // paint seen through the drop, focused in the centre
    float caus = smoothstep(0.42, 0.0, vH) * pow(ndv, 1.5); // bright refracted caustic at the base
    totalEmissiveRadiance += uBeEnv * (uBePaint * (0.12 + 2.6 * lens + 3.2 * caus) + vec3(0.05) * caus); }`);
  };
  mat.customProgramCacheKey = () => 'lumen-protect-beads';
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.name = 'protect.beads'; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 5;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(mesh);

  const m4 = new THREE.Matrix4(), e = m4.elements; const n = new THREE.Vector3(), d = new THREE.Vector3(), zz = new THREE.Vector3();
  let lastKey = '';
  function update(S) {
    const key = S.u.toFixed(5); if (key === lastKey) return; lastKey = key;
    const kf = Math.min(K, Math.max(0, S.roll * K)); const k0 = Math.min(K - 1, Math.floor(kf)); const fr = kf - k0;
    const fade = 1 - smooth(seg(S.u, 0.95, 1.03));
    let count = 0;
    for (let i = 0; i < N; i++) {
      const q0 = i * KS + k0, q1 = q0 + 1; const m0 = F[q0], m1 = F[q1];
      let sc = smooth(seg(S.form, formT[i], formT[i] + 0.3)) * fade;
      if (m0 === 3 || sc <= 0.001) continue;
      let ai = A[q0] + (A[q1] - A[q0]) * fr;
      let px, py, pz;
      if (m1 === 3) { sc *= 1 - fr; px = X[q0]; py = Y[q0]; pz = Z[q0]; }
      else { px = X[q0] + (X[q1] - X[q0]) * fr; py = Y[q0] + (Y[q1] - Y[q0]) * fr; pz = Z[q0] + (Z[q1] - Z[q0]) * fr; }
      if (m0 !== 2 && m1 !== 2) py = HOOD.h(px, pz) + 0.0004;
      d.set(X[q1] - X[q0], 0, Z[q1] - Z[q0]); const sp = Math.min(1, d.length() / 0.025);
      if (m0 === 2 || m1 === 2) n.set(0, 1, 0); else { HOOD.n(px, pz, nn, 0.015); n.set(nn.x, nn.y, nn.z); }
      if (d.lengthSq() < 1e-12) d.set(1, 0, 0);
      d.addScaledVector(n, -d.dot(n)).normalize(); zz.crossVectors(d, n);
      const flat = 1 / (1 + ai / 0.007);                    // big drops sag under gravity
      const sx = ai * (1 + 0.55 * sp), sy = ai * flat * (1 - 0.2 * sp), sz = ai * (1 - 0.12 * sp);
      const s3 = sc;
      e[0] = d.x * sx * s3; e[1] = d.y * sx * s3; e[2] = d.z * sx * s3; e[3] = 0;
      e[4] = n.x * sy * s3; e[5] = n.y * sy * s3; e[6] = n.z * sy * s3; e[7] = 0;
      e[8] = zz.x * sz * s3; e[9] = zz.y * sz * s3; e[10] = zz.z * sz * s3; e[11] = 0;
      e[12] = px; e[13] = py; e[14] = pz; e[15] = 1;
      mesh.setMatrixAt(count++, m4);
    }
    mesh.count = count; mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    mesh,
    update(S, f) {
      mesh.visible = !!S.beadsVis && S.form > 0;
      if (!mesh.visible) return;
      BU.uBePaint.value.copy(ctx.car.paint.color); BU.uBeEnv.value = f.S.env;
      update(S);
    },
    warmup() { mesh.visible = true; mesh.count = Math.min(N, 8); for (let i = 0; i < mesh.count; i++) { m4.makeTranslation(0, 1, 1.8); mesh.setMatrixAt(i, m4); } },
  };
}
