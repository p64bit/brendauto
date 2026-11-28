// WASH foam shell (owner: Agent C · wash): one merged clone of the exterior surfaces, pushed out along welded
// normals by the foam thickness field (glsl.js wa_thick) -> real volume, lumpy silhouette, drains, cut by the jet.
import * as THREE from 'three';
import { LIB } from '../../three/surface.js';
import { WA_FIELDS, WA_BUMP } from './glsl.js';

const KID = { paint: 0, glass: 1, lens: 1, trim: 2, tire: 3, wheel: 4 };

// edge-split subdivision (crack-free inside a part): splits every edge longer than maxLen at its midpoint
function subdivide(P, Nn, I, maxLen, passes, maxTris) {
  const L2 = maxLen * maxLen;
  for (let pass = 0; pass < passes; pass++) {
    const mid = new Map();
    const split = (a, b) => {
      const dx = P[a * 3] - P[b * 3]; const dy = P[a * 3 + 1] - P[b * 3 + 1]; const dz = P[a * 3 + 2] - P[b * 3 + 2];
      if (dx * dx + dy * dy + dz * dz <= L2) return -1;
      const k = a < b ? a * 16777216 + b : b * 16777216 + a;
      let m = mid.get(k);
      if (m === undefined) {
        m = P.length / 3;
        P.push((P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2);
        const x = Nn[a * 3] + Nn[b * 3]; const y = Nn[a * 3 + 1] + Nn[b * 3 + 1]; const z = Nn[a * 3 + 2] + Nn[b * 3 + 2]; const l = Math.hypot(x, y, z) || 1;
        Nn.push(x / l, y / l, z / l); mid.set(k, m);
      }
      return m;
    };
    const O = [];
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t]; const b = I[t + 1]; const c = I[t + 2];
      const ab = split(a, b); const bc = split(b, c); const ca = split(c, a);
      const n = (ab >= 0) + (bc >= 0) + (ca >= 0);
      if (n === 0) O.push(a, b, c);
      else if (n === 3) O.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      else if (n === 1) {
        if (ab >= 0) O.push(a, ab, c, ab, b, c);
        else if (bc >= 0) O.push(a, b, bc, a, bc, c);
        else O.push(a, b, ca, ca, b, c);
      } else if (ab < 0) O.push(a, b, bc, a, bc, ca, ca, bc, c);
      else if (bc < 0) O.push(a, ab, ca, ab, b, c, ab, c, ca);
      else O.push(a, ab, c, ab, b, bc, ab, bc, c);
    }
    const changed = O.length !== I.length; I = O;
    if (!changed || I.length / 3 > maxTris) break;
  }
  return I;
}

export function buildShellGeometry(car, maxTris = 100000) {
  const take = [];
  for (const m of car.group.children) {
    const e = car.mats.find((x) => x.mat === m.material);
    if (!e || !(e.kind in KID) || /underside/i.test(m.name)) continue;
    const g = m.geometry; if (!g.index || !g.attributes.normal) continue;
    take.push({ m, kind: e.kind, tris: g.index.count / 3 });
  }
  take.sort((a, b) => (a.kind === 'paint' ? -1 : b.kind === 'paint' ? 1 : a.tris - b.tris));
  // per part: copy, subdivide long edges (big flat panels / the windscreen would otherwise show vertex-interpolated foam)
  let budget = maxTris; const parts = [];
  for (const t of take) {
    if (t.tris > budget) continue;
    const g = t.m.geometry; const p = g.attributes.position; const n = g.attributes.normal;
    const P = new Array(p.count * 3); const Nn = new Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      P[i * 3] = p.getX(i); P[i * 3 + 1] = p.getY(i); P[i * 3 + 2] = p.getZ(i);
      let x = n.getX(i); let y = n.getY(i); let z = n.getZ(i); const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
      Nn[i * 3] = x; Nn[i * 3 + 1] = y; Nn[i * 3 + 2] = z;
    }
    let I = Array.from(g.index.array);
    const cap = Math.min(budget, Math.max(t.tris * 3, 2500));
    I = subdivide(P, Nn, I, t.kind === 'glass' || t.kind === 'lens' ? 0.05 : 0.07, 6, cap);
    if (I.length / 3 > budget) continue;
    budget -= I.length / 3;
    parts.push({ P, Nn, I, kind: KID[t.kind], name: t.m.name });
  }
  let nv = 0; let ni = 0;
  for (const q of parts) { nv += q.P.length / 3; ni += q.I.length; }
  const pos = new Float32Array(nv * 3); const nrm = new Float32Array(nv * 3); const sn = new Float32Array(nv * 3);
  const kind = new Float32Array(nv); const idx = new Uint32Array(ni);
  let vo = 0; let io = 0;
  for (const q of parts) {
    pos.set(q.P, vo * 3); nrm.set(q.Nn, vo * 3); kind.fill(q.kind, vo, vo + q.P.length / 3);
    for (let i = 0; i < q.I.length; i++) idx[io + i] = q.I[i] + vo;
    vo += q.P.length / 3; io += q.I.length;
  }
  // weld normals by position (closes cracks at hard edges / between parts when displaced)
  const q = 1 / 0.004; const map = new Map(); const acc = [];
  const key = new Int32Array(nv);
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(pos[i * 3] * q)},${Math.round(pos[i * 3 + 1] * q)},${Math.round(pos[i * 3 + 2] * q)}`;
    let id = map.get(k); if (id === undefined) { id = acc.length / 3; map.set(k, id); acc.push(0, 0, 0); }
    key[i] = id; acc[id * 3] += nrm[i * 3]; acc[id * 3 + 1] += nrm[i * 3 + 1]; acc[id * 3 + 2] += nrm[i * 3 + 2];
  }
  for (let i = 0; i < nv; i++) {
    const id = key[i]; let x = acc[id * 3]; let y = acc[id * 3 + 1]; let z = acc[id * 3 + 2]; const l = Math.hypot(x, y, z);
    if (l < 0.35) { x = nrm[i * 3]; y = nrm[i * 3 + 1]; z = nrm[i * 3 + 2]; } else { x /= l; y /= l; z /= l; }
    sn[i * 3] = x; sn[i * 3 + 1] = y; sn[i * 3 + 2] = z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('aSN', new THREE.BufferAttribute(sn, 3));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere(); geo.boundingSphere.radius += 0.2;
  return { geo, tris: ni / 3, parts: parts.map((q) => q.name) };
}

export function createShellMaterial(U, envTex) {
  const mat = new THREE.MeshStandardMaterial({ name: 'LUMEN_wash_foam', color: 0xffffff, roughness: 0.48, metalness: 0, envMap: envTex, envMapIntensity: 1.0, transparent: true, depthWrite: true });
  const own = { uWaGlow: { value: 1.0 } };
  mat.userData.U = own;
  mat.onBeforeCompile = (sh) => {
    for (const k of ['uWaOn', 'uWaFA', 'uWaSag', 'uWaR', 'uTime', 'uWaNoise']) sh.uniforms[k] = U[k];
    Object.assign(sh.uniforms, own);
    const decl = 'uniform float uWaOn, uWaFA, uWaSag, uWaR, uTime, uWaGlow;\nuniform sampler3D uWaNoise;\nvarying vec3 vWaP; varying float vWaTh; varying float vWaDirt; varying float vWaDt;\n';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aSN; attribute float aKind;\n${decl}${LIB}\n${WA_FIELDS}`)
      .replace('#include <beginnormal_vertex>', /* glsl */`#include <beginnormal_vertex>
vec3 wa_P = position; vec3 wa_N = normalize(aSN);
float wa_cov; float wa_dt; float wa_dirt; float wa_c1; float wa_c2; float wa_c3;
float wa_th = wa_thick(wa_P, wa_N, uWaFA, uWaSag, uWaR, wa_cov, wa_dt, wa_dirt);
float wa_kk = aKind > 0.5 && aKind < 1.5 ? 0.6 : (aKind > 2.5 ? 0.8 : 1.0);
wa_th *= wa_kk;
vec3 wa_t = normalize(abs(wa_N.y) < 0.95 ? cross(wa_N, vec3(0.0, 1.0, 0.0)) : cross(wa_N, vec3(1.0, 0.0, 0.0)));
vec3 wa_b = cross(wa_N, wa_t);
float wa_th1 = wa_thick(wa_P + wa_t * 0.02, wa_N, uWaFA, uWaSag, uWaR, wa_c1, wa_c2, wa_c3) * wa_kk;
float wa_th2 = wa_thick(wa_P + wa_b * 0.02, wa_N, uWaFA, uWaSag, uWaR, wa_c1, wa_c2, wa_c3) * wa_kk;
vec3 wa_g = wa_t * (wa_th1 - wa_th) * 50.0 + wa_b * (wa_th2 - wa_th) * 50.0;
wa_g *= min(1.0, 0.5 / max(length(wa_g), 1e-5));   // cap the slope (~27 deg): steep patch edges went black
objectNormal = normalize(wa_N - wa_g);
vWaP = wa_P; vWaTh = wa_th; vWaDirt = wa_dirt + (aKind > 2.5 ? 0.25 : 0.0); vWaDt = wa_dt;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += wa_N * (wa_th + 0.0015);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${decl}${LIB}\n${WA_FIELDS}\n${WA_BUMP}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
float wa_det = 1.0 - smoothstep(1.2, 6.5, length(vViewPosition));
float wa_h1 = wa_n4(vWaP * 21.0).r;
float wa_h2 = wa_n4(vWaP * 57.0 + 3.3).g;
float wa_h3 = wa_n4(vWaP * 140.0 + 9.1).b * wa_det;
float wa_hgt = wa_h1 * 0.55 + wa_h2 * 0.3 + wa_h3 * 0.15;
float wa_thf = vWaTh * (0.78 + 0.4 * wa_hgt);
float wa_a = smoothstep(0.002, 0.0068, wa_thf);
if (wa_a < 0.02 || uWaOn < 0.5 || uWaOn > 1.5) discard;
vec3 wa_col = mix(vec3(0.93, 0.945, 0.96), vec3(0.5, 0.43, 0.35), clamp(vWaDirt * 0.62, 0.0, 0.66));
float wa_pore = smoothstep(0.5, 0.85, wa_n4(vWaP * 92.0 + 1.3).a) * wa_det;
wa_col *= 1.0 - 0.2 * wa_pore;
wa_col *= mix(0.9, 1.0, smoothstep(0.004, 0.02, wa_thf));
diffuseColor.rgb = wa_col;
diffuseColor.a = wa_a * mix(0.86, 1.0, smoothstep(0.004, 0.012, wa_thf));`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = wa_bump(-vViewPosition, normal, wa_hgt * 0.0032, 1.0);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = 0.42 + 0.3 * wa_pore + 0.15 * (1.0 - wa_det);')
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
vec3 wa_upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
float wa_wrap = dot(normal, wa_upV) * 0.5 + 0.5;
totalEmissiveRadiance += diffuseColor.rgb * (0.03 + 0.08 * wa_wrap + 0.07 * (1.0 - smoothstep(0.003, 0.012, vWaTh))) * uWaGlow;   // thin foam lets light through`);
  };
  mat.customProgramCacheKey = () => 'lumen-wash-foam-2';
  return mat;
}
