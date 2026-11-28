// WASH layer (owner: Agent C · wash). Writes the contract masks m_clean / m_foam / m_wet on every kind:
//   snow foam film (the volume itself is the foam shell in system.js), jet arrival -> m_clean (dirt of B vanishes),
//   wet look after the rinse: darker porous parts, glossier base, rivulets + sheeting + beads on the clearcoat / glass.
// Compile-time budget: all noise = fetches of one 3D noise texture (noise.js), no loops -> the 26 car programs
// compile fast. Small parts (trim / lens: 28 programs) get a 1-fetch foam (wa_thin), 'lamp' only masks.
import * as THREE from 'three';
import { WA_FIELDS, WA_BUMP } from './glsl.js';
import { buildNoise3D } from './noise.js';

const MASKS = /* glsl */`
float wa_cov = 0.0; float wa_dt = -1.0; float wa_dirt = 0.0; float wa_th = 0.0; float wa_hit = 0.0;
if (uWaOn > 1.5) { m_clean = 1.0; m_wet = uWaWet; wa_dt = 1.0; wa_hit = 1.0; }
else if (uWaOn > 0.5) {
  wa_th = wa_thick(P, Nw, uWaFA, uWaSag, uWaR, wa_cov, wa_dt, wa_dirt);
  wa_hit = smoothstep(-0.0015, 0.004, wa_dt + 0.0015 * wa_n4(P * 11.0).a);
  m_clean = wa_hit;
  m_foam = clamp(wa_th / 0.018, 0.0, 1.0);
  m_wet = max(wa_cov * 0.6, wa_hit) * uWaWet;
}`;

const MASKS_LITE = MASKS.replace('wa_thick(', 'wa_thin(').replace(' + 0.0015 * wa_n4(P * 11.0).a', '');
const SHADE = (bub) => ({
  color: /* glsl */`
if (uWaOn > 0.5 && uWaOn < 1.5 && m_foam > 0.001) {
  vec3 wa_fc = mix(vec3(0.86, 0.88, 0.9), vec3(0.46, 0.4, 0.33), clamp(wa_dirt * 0.65, 0.0, 0.7));
  float wa_bub = ${bub};
  float wa_fa = mix(0.4, 0.96, 1.0 - uWaShell) * m_foam;   // tier low: no shell -> the foam lives in the albedo
  diffuseColor.rgb = mix(diffuseColor.rgb, wa_fc * wa_bub, wa_fa);
#if defined(K_GLASS) || defined(K_LENS)
  diffuseColor.a = mix(diffuseColor.a, 1.0, m_foam * 0.85);
#endif
}
if (uWaOn > 0.5) {
  float wa_dk = 0.9;
#if defined(K_TIRE) || defined(K_TRIM) || defined(K_WHEEL)
  wa_dk = 0.62;
#endif
  diffuseColor.rgb *= mix(1.0, wa_dk, m_wet * (1.0 - m_foam));
}`,
  roughness: /* glsl */`
if (uWaOn > 0.5) {
  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.35 + 0.03, m_wet * (1.0 - m_foam) * mix(0.3, 1.0, m_clean));
  roughnessFactor = mix(roughnessFactor, 0.55, m_foam * 0.7);
}`,
  metalness: 'if (uWaOn > 0.5) metalnessFactor = mix(metalnessFactor, 0.0, m_foam * 0.85);',
});
const H = {
  masks: MASKS,
  ...SHADE('0.86 + 0.14 * wa_n4(P * 60.0).b'),
  normal: /* glsl */`
#ifndef K_PAINT
if (uWaOn > 0.5 && uDropQ > 0.5 && m_wet * (1.0 - m_foam) > 0.01) {
  float wa_sh = wa_hit * exp(-max(wa_dt, 0.0) * 7.0) + 0.15;
  float wa_h = wa_waterH(P, Nw, uTime * 0.35 + uWaFlow, wa_sh);
  normal = wa_bump(-vViewPosition, normal, wa_h * 0.0016 * m_wet * (1.0 - m_foam), 1.0);
}
#endif`,
  clearcoatNormal: /* glsl */`
if (uWaOn > 0.5 && uDropQ > 0.5 && m_wet * (1.0 - m_foam) > 0.01) {
  float wa_sh = wa_hit * exp(-max(wa_dt, 0.0) * 7.0) + 0.15;
  float wa_h = wa_waterH(P, Nw, uTime * 0.35 + uWaFlow, wa_sh);
  float wa_fp = length(fwidth(P));
  vec3 wa_n = wa_bump(-vViewPosition, clearcoatNormal, wa_h * 0.0008 * m_wet * (1.0 - m_foam), 1.0);
  float wa_bd = m_wet * (1.0 - m_foam) * smoothstep(0.0, 0.12, wa_dt) * (1.0 - smoothstep(0.0018, 0.0045, wa_fp));
  if (wa_bd > 0.01) {
    vec3 wa_o = wa_beads(P, Nw, 34.0, 0.5) + wa_beads(P + 0.37, Nw, 61.0, 0.4) * 0.7;
    wa_n = normalize(wa_n + (viewMatrix * vec4(wa_o * wa_bd * 0.6, 0.0)).xyz);
  }
  clearcoatNormal = wa_n;
}`,
  emissive: /* glsl */`
if (uWaJetOn > 0.001) {
  vec3 wa_d = P - uWaJet;
  float wa_i = exp(-dot(wa_d, wa_d) / 0.012) * uWaJetOn;
  totalEmissiveRadiance += vec3(0.85, 0.92, 1.0) * wa_i * 0.24;
}`,
  lights: /* glsl */`
#ifdef USE_CLEARCOAT
  material.clearcoat = mix(material.clearcoat, 0.08, m_foam);
#endif`,
};

// small parts: cheap masks + shading, no water normals (the 32 trim/lens/lamp programs stay light to compile)
const H_LITE = { masks: MASKS_LITE, ...SHADE('0.93'), emissive: H.emissive, lights: H.lights };
// wheels / tyres: full foam, no water normals
const H_MID = { masks: MASKS, ...SHADE('0.93'), emissive: H.emissive, lights: H.lights };

export default {
  id: 'wash',
  uniforms: {
    uWaOn: { value: 0 }, uWaFA: { value: 0 }, uWaSag: { value: 0 }, uWaR: { value: 0 }, uWaWet: { value: 0 },
    uWaFlow: { value: 0 }, uWaShell: { value: 1 }, uWaJet: { value: new THREE.Vector3(0, -9, 0) }, uWaJetOn: { value: 0 },
    uWaNoise: { value: buildNoise3D() },
  },
  pars: WA_FIELDS + WA_BUMP,
  setup(U, { tier }) { U.uWaShell.value = tier === 'low' ? 0 : 1; },
  update(S, U) {
    const w = S.f.wash; if (!w || !w.ph) return;
    const ph = w.ph;
    U.uWaOn.value = ph.on; U.uWaFA.value = ph.fA; U.uWaSag.value = ph.sag; U.uWaR.value = ph.r; U.uWaWet.value = ph.wet;
    U.uWaFlow.value = ph.r * 3.0 + ph.u * 2.0; U.uWaJetOn.value = ph.jet; U.uWaJet.value.copy(w.jetP);
  },
  hooks: {
    paint: H, glass: H, wheel: H_MID, tire: H_MID, trim: H_LITE, lens: H_LITE,
    lamp: { masks: MASKS_LITE },
  },
};
