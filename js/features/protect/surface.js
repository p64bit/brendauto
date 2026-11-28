// PROTECT layer (owner: Agent E · protect). Paint-side effects of the PPF process (round 2: no ceramic):
//   slip-solution / water mist droplets (own 9-cell 2D cellular, high/medium only), slightly deeper gloss under the
//   finished film. Writes contract mask m_film.
// Everything is gated by uPrOn (0 outside the chapter -> one uniform branch, free).
import * as THREE from 'three';
import { SPRAY, sprayQ } from './timing.js';
import { surfAt, qaOff } from './common.js';
import { HOOD } from './hood.js';
import { seg, smooth } from '../../three/util.js';

const PUFFS = SPRAY.reduce((n, E) => n + E.n, 0); // 9

const PARS = /* glsl */`
vec2 pr_sheetST(vec2 xz){
  float t = (xz.y - 1.22) / (2.40 - 1.22); float tc = clamp(t, 0.0, 1.0);
  float s = xz.x / (0.70 - 0.14 * tc * tc);
  t = (xz.y - 1.22) / (2.40 - 0.10 * s * s - 1.22); tc = clamp(t, 0.0, 1.0);
  s = xz.x / (0.70 - 0.14 * tc * tc);
  return vec2(s, t);
}
float pr_h1(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// water droplets: 9-cell 2D cellular. xy = surface slope offset (world x/z), z = coverage
vec3 pr_drops(vec2 p, float fill, float rmin, float rmax){
  vec2 c = floor(p); vec2 fr = fract(p); vec3 r = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)); if (pr_h1(c + g + 3.7) > fill) continue;
    vec2 h = vec2(pr_h1(c + g), pr_h1(c + g + 11.9)) * 0.7 + 0.15; vec2 d = fr - g - h;
    float rr = mix(rmin, rmax, pr_h1(c + g + 7.3)); vec2 tl = d / rr; float k2 = dot(tl, tl);
    if (k2 < 1.0) { r.xy += tl * 0.55 / sqrt(max(0.06, 1.0 - k2)); r.z = max(r.z, smoothstep(1.0, 0.75, k2)); }
  }
  return r;
}`;

export default {
  id: 'protect',
  uniforms: {
    uPrOn: { value: 0 },
    uPrA: { value: new THREE.Vector4(-0.05, 0, 0, 0) },   // layFront, mist1, mist2, -
    uPrB: { value: new THREE.Vector4(0, 0, 0, 0) },       // -, -, filmDone, all
    uPrPuff: { value: Array.from({ length: PUFFS }, () => new THREE.Vector4(0, 0, 0.4, 0)) }, // x, z, radius, reveal
  },
  pars: PARS,
  update(S, U) {
    const st = S.f.protect; if (!st || st.u === undefined) return;
    const u = st.u; const on = u > -0.03 && u < 1.1 && HOOD.ready && !qaOff();
    U.uPrOn.value = on ? 1 : 0;
    U.uPrB.value.w = st.all;
    if (!on) return;
    U.uPrA.value.set(st.layFront, st.mist1, st.mist2, 1 - 0.55 * smooth(seg(u, 0.96, 1.06))); // w: hood deep -> lasting level
    U.uPrB.value.set(0, 0, st.filmDone, st.all);
    if (!this._c) this._c = SPRAY.map((E) => E.aims.map(([s, t]) => surfAt(s, t, {})));
    let k = 0;
    SPRAY.forEach((E, e) => {
      const qp = sprayQ(u, e);
      E.aims.forEach((_, i) => { const c = this._c[e][i]; U.uPrPuff.value[k++].set(c.x, c.z, E.rad, smooth(seg(qp - i, 0.08, 0.42))); });
    });
  },
  hooks: {
    paint: {
      masks: /* glsl */`
float pr_in = 0.0; float pr_mist = 0.0; float pr_dens = 160.0; float pr_deep = 0.0; vec2 pr_st = vec2(0.0);
if (uPrOn > 0.5) {
  pr_st = pr_sheetST(P.xz);
  float prE = min((1.0 - abs(pr_st.x)) * 0.6, min(pr_st.y, 1.0 - pr_st.y) * 1.18);
  pr_in = smoothstep(-0.003, 0.004, prE) * smoothstep(0.3, 0.55, Nw.y) * step(0.5, P.y);
  pr_deep = pr_in * uPrB.z * uPrA.w * 0.6;
  // mist droplets: event 0 = slip solution (hidden where the film lies), event 1 = water test
  if (uPrA.y + uPrA.z > 0.001) {
    float c0 = 0.0; float c1 = 0.0;
    for (int i = 0; i < ${PUFFS}; i++) {
      vec4 pf = uPrPuff[i]; if (pf.w <= 0.0) continue;
      float d = length(P.xz - pf.xy) / pf.z + 0.22 * n1;
      float cv = pf.w * (1.0 - smoothstep(0.6, 1.0, d));
      if (i < ${SPRAY[0].n}) c0 = max(c0, cv); else c1 = max(c1, cv);
    }
    float under = smoothstep(uPrA.x - 0.02, uPrA.x + 0.02, abs(pr_st.x)) + (1.0 - pr_in);
    pr_mist = max(c0 * uPrA.y * clamp(under, 0.0, 1.0), c1 * uPrA.z) * smoothstep(0.35, 0.6, Nw.y);
    pr_dens = uPrA.z > 0.001 ? 120.0 : 170.0;
  }
}
m_film = max(m_film, max(pr_in * uPrB.z, uPrB.w));
// "deeper" lacquer: under the finished film on the hood (TPU top layer is glossier than the clear), a lasting milder level
float pr_dp = max(pr_deep, 0.45 * uPrB.w);`,
      color: /* glsl */`
if (pr_dp > 0.0) { vec3 prC = diffuseColor.rgb; float prL = dot(prC, vec3(0.2126, 0.7152, 0.0722)); diffuseColor.rgb = mix(prC, max(vec3(0.0), prL + (prC - prL) * 1.24) * 0.9, pr_dp); }`,
      clearcoatNormal: /* glsl */`
  if (uPrOn > 0.5 && uDropQ > 0.5 && pr_mist > 0.003) {
    vec3 prD = pr_drops(P.xz * pr_dens, 0.72, 0.16, 0.40);
    clearcoatNormal = normalize(clearcoatNormal + (viewMatrix * vec4(prD.x, 0.0, prD.y, 0.0)).xyz * pr_mist);
  }`,
      lights: /* glsl */`
#ifdef USE_CLEARCOAT
  material.clearcoatRoughness *= 1.0 - 0.45 * pr_dp;
#endif`,
      lightsMaps: /* glsl */`
#if defined( RE_IndirectSpecular ) && defined( USE_CLEARCOAT )
  clearcoatRadiance *= mix(1.0, 1.12, m_film) * (1.0 + 0.14 * pr_dp);
#endif`,
    },
  },
};
