// PROTECT · PPF sheet (owner: Agent E · protect).
// A real transparent sheet mesh: floats in, touches down centre -> edges on a slip-solution layer (wavy, milky, bubbles),
// then every squeegee stroke presses it flat (the liquid wave is pushed ahead of the blade) until it is optically
// invisible — only a thin edge line remains. Vertex positions are a pure function of the chapter state (scrub-safe).
import * as THREE from 'three';
import { HOOD } from './hood.js';
import { SQ, SQ_C, sqClearTime, sqPose, sheetXZ, sheetW } from './timing.js';
import { seg, smooth } from '../../three/util.js';
import { ENV } from './common.js';

const FILM_VS_PARS = /* glsl */`
attribute vec2 aSt; attribute vec4 aPr; varying vec2 vSt; varying vec4 vPr;`;
const FILM_FS_PARS = /* glsl */`
varying vec2 vSt; varying vec4 vPr; uniform float uFiEnv;
float fi_h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float fi_vn(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fi_h(i), fi_h(i + vec2(1.0, 0.0)), f.x), mix(fi_h(i + vec2(0.0, 1.0)), fi_h(i + vec2(1.0, 1.0)), f.x), f.y); }
vec2 fi_grad(vec2 p){ float e = 0.35; return vec2(fi_vn(p + vec2(e, 0.0)) - fi_vn(p - vec2(e, 0.0)), fi_vn(p + vec2(0.0, e)) - fi_vn(p - vec2(0.0, e))); }
// trapped slip-solution bubbles (9 cells): xy = normal tilt, z = coverage
vec3 fi_bub(vec2 p){ vec2 c = floor(p); vec2 f = fract(p); vec3 r = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g = vec2(float(i), float(j));
    float hs = fi_h(c + g + 5.1); if (hs > 0.24) continue;
    vec2 h = vec2(fi_h(c + g), fi_h(c + g + 17.3)); vec2 d = f - g - h; float rr = 0.10 + 0.9 * hs; float dl = length(d);
    if (dl < rr) { r.xy += d / rr * 0.9; r.z = max(r.z, smoothstep(rr, rr * 0.6, dl)); } }
  return r; }`;

export function createFilm(ctx, group) {
  const low = ctx.tier === 'low';
  const NS = low ? 46 : 76, NT = low ? 30 : 52; const nv = (NS + 1) * (NT + 1);
  const pos = new Float32Array(nv * 3), st = new Float32Array(nv * 2), pr = new Float32Array(nv * 4);
  const B = new Float32Array(nv * 3), N = new Float32Array(nv * 3), TC = new Float32Array(nv), EDGE = new Float32Array(nv);
  const o = {}, nn = {};
  for (let j = 0; j <= NT; j++) for (let i = 0; i <= NS; i++) {
    const v = j * (NS + 1) + i; const s = -1 + 2 * i / NS, t = j / NT;
    sheetXZ(s, t, o); const y = HOOD.h(o.x, o.z); HOOD.n(o.x, o.z, nn, 0.025);
    B[v * 3] = o.x; B[v * 3 + 1] = y; B[v * 3 + 2] = o.z; N[v * 3] = nn.x; N[v * 3 + 1] = nn.y; N[v * 3 + 2] = nn.z;
    st[v * 2] = s; st[v * 2 + 1] = t; TC[v] = sqClearTime(s, t);
    // edges lift a little until they are sealed (sides by the stroke ends, front by the wrap stroke)
    EDGE[v] = Math.max(smooth(seg(Math.abs(s), 0.9, 1)), smooth(seg(t, 0.93, 1)), smooth(seg(t, 0.06, 0)));
  }
  const idx = []; for (let j = 0; j < NT; j++) for (let i = 0; i < NS; i++) {
    const a = j * (NS + 1) + i, b = a + 1, c = a + NS + 1, d = c + 1; idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(idx);
  const pA = new THREE.BufferAttribute(pos, 3); pA.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('position', pA);
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSt', new THREE.BufferAttribute(st, 2));
  const prA = new THREE.BufferAttribute(pr, 4); prA.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aPr', prA);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.0, 1.8), 2.6);

  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x000000, metalness: 0, roughness: 0.06, ior: 1.5, specularIntensity: 1,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
  });
  ENV.add(mat);
  const U = { uFiEnv: { value: 1 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${FILM_VS_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSt = aSt; vPr = aPr;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FILM_FS_PARS}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = min(1.0, roughnessFactor + 0.09 * vPr.x);')
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
  vec2 fiM = vec2(vSt.x * (0.70 - 0.14 * vSt.y * vSt.y), vSt.y * 1.18);
  float fiL = vPr.x; float fiAir = vPr.z;
  // slip solution trapped under the sheet: broad soft waves + finer ripples (kept low so it reads as liquid, not a texture)
  vec2 fiOff = fi_grad(fiM * 22.0) * 0.2 * fiL + fi_grad(fiM * 6.0 + 3.1) * (0.5 * fiL + 0.25 * fiAir) + fi_grad(fiM * 2.2 + 7.7) * 0.35 * fiL;
  vec3 fiB = fi_bub(fiM * 70.0);
  fiOff += fiB.xy * 0.7 * fiL;
  normal = normalize(normal + (viewMatrix * vec4(fiOff.x, 0.0, fiOff.y, 0.0)).xyz);`)
      .replace('#include <opaque_fragment>', /* glsl */`
  float fiW = 0.70 - 0.14 * vSt.y * vSt.y;
  float fiEd = min((1.0 - abs(vSt.x)) * fiW, min(vSt.y, 1.0 - vSt.y) * 1.18);
  float fiEdge = 1.0 - smoothstep(0.0012, 0.0055, fiEd);
  float fiSpec = max(max(fiL * 0.92, fiAir), fiEdge * 0.85) + 0.03 + vPr.y * 0.6;
  float fiMilk = fiL * (0.6 + 0.4 * fi_vn(fiM * 9.0 + 1.3));
  vec3 fiVeil = vec3(0.80, 0.85, 0.92) * (0.05 * fiMilk + 0.010 * fiAir + 0.07 * fiEdge + 0.06 * vPr.y + 0.12 * fiB.z * fiL) * uFiEnv;
  float fiA = clamp(0.16 * fiMilk + 0.03 * fiAir + 0.22 * fiEdge, 0.0, 0.6);
  gl_FragColor = vec4(outgoingLight * fiSpec + fiVeil, fiA);`);
  };
  mat.customProgramCacheKey = () => 'lumen-protect-film';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'protect.film'; mesh.renderOrder = 6; mesh.frustumCulled = false; mesh.visible = false;
  group.add(mesh);

  const P = {}; let lastKey = '';
  function update(S) {
    const key = `${S.u.toFixed(5)}`; if (key === lastKey) return; lastKey = key;
    const q = S.q, lf = S.layFront, k1 = 1 - S.sheetIn;
    const hover = 0.075 * (1 - smooth(seg(S.lay, 0, 0.4)));
    // current squeegee stroke (for the liquid wave pushed ahead of the blade)
    sqPose(q, P); const K = P.contact > 0 ? P.k : -1; const A = K >= 0 ? SQ[K] : null;
    let strokeLen = 1;
    if (A) { const a = sheetXZ(A.a[0], A.a[1], {}), b = sheetXZ(A.b[0], A.b[1], {}); strokeLen = Math.hypot(b.x - a.x, b.z - a.z); }
    const flutT = 8 * k1;
    for (let v = 0; v < nv; v++) {
      const s = st[v * 2], t = st[v * 2 + 1]; const as = Math.abs(s);
      const d = Math.max(0, as - lf);
      let lift = hover * (1 + 0.6 * s * s + 0.5 * (2 * t - 1) * (2 * t - 1)) + 0.17 * Math.pow(d, 1.5) + 0.05 * d;
      const air = smooth(seg(lift, 0.0015, 0.012));
      const tc = TC[v]; const L = 1 - smooth(seg(q - tc, 0, 0.05));
      let bulge = 0;
      if (A && tc > q && tc < K + 1) {
        const dm = (tc - q) / SQ_C * strokeLen; const perp = A.ax === 1 ? Math.abs(s - A.a[0]) : Math.abs(t - A.a[1]);
        bulge = Math.exp(-(dm / 0.03) * (dm / 0.03)) * (1 - smooth(seg(perp / A.hw, 0.75, 1.0)));
      }
      const off = 0.0016 + L * (0.0011 + 0.0032 * EDGE[v]) + 0.0032 * bulge + lift;
      const nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2]; const w = Math.min(1, lift * 4);
      let x = B[v * 3] + (nx * (1 - w)) * off, y = B[v * 3 + 1] + (ny * (1 - w) + w) * off, z = B[v * 3 + 2] + (nz * (1 - w)) * off;
      if (k1 > 0) { // flying in from front-right, tilted, fluttering
        const k2 = k1 * k1;
        x += k2 * 0.65 + k1 * 0.06 * Math.sin(5.0 * s + 2.0 * t + flutT);
        y += k2 * 1.45 + k1 * (0.22 * (t - 0.5) + 0.07 * Math.sin(4.0 * s - 3.0 * t + flutT * 1.3) + 0.05 * s);
        z += k2 * 1.25 + k1 * 0.05 * Math.cos(3.0 * s + 4.0 * t + flutT * 0.8);
      }
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
      pr[v * 4] = L * (1 - air); pr[v * 4 + 1] = bulge; pr[v * 4 + 2] = air; pr[v * 4 + 3] = 0;
    }
    pA.needsUpdate = true; prA.needsUpdate = true;
    geo.computeVertexNormals();
  }

  return {
    mesh,
    update(S, f) {
      mesh.visible = !!S.filmVis;
      if (!mesh.visible) return;
      U.uFiEnv.value = f.S.env;
      update(S);
    },
    warmup() { mesh.visible = true; },
  };
}
