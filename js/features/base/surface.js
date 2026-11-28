// BASE layer (owner: Agent A · render): baked ambient occlusion + cavity for every exterior surface, deep paint
// (metallic flakes, orange peel in the clear coat on close-ups), machined-alloy anisotropy on the rims.
// AO comes from the per-vertex attribute aBake baked offline by tools/blender/A-bake-ao.py (glTF '_AO', VEC4 ubyte):
//   x = occlusion seen from the front face, y = from the back face (all car meshes are double-sided),
//   z = short-range cavity (front face), w = 1 - cavity (back face). Missing attribute = (0,0,0,1) = no occlusion.
// Helpers for other layers (call them inside your hooks, e.g. B dirt in crevices / sills):
//   base_ao()     0..1, 1 = fully occluded (wheel arches, sills, grille depth, door gaps)
//   base_cavity() 0..1, 1 = deep crevice (panel gaps, badge edges, grille slats)
// URL: ?ao=0 disables, ?ao=1.4 exaggerates (debug) · ?peel=0 disables orange peel, ?peel=3 exaggerates (debug).
const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
const qn = (k, d) => { const v = Q?.get(k); return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d; };

export default {
  id: 'base',
  uniforms: { uFlakes: { value: 1 }, uBaseAO: { value: 1 }, uBasePeel: { value: 1 }, uBasePeelFar: { value: 1 } },
  setup(U, { tier }) {
    U.uFlakes.value = tier === 'low' ? 0 : qn('flakes', 1);
    U.uBaseAO.value = qn('ao', 1);
    U.uBasePeel.value = tier === 'low' ? 0 : qn('peel', 1);
    U.uBasePeelFar.value = qn('peelfar', 1); // debug: >1 shows the peel from further away
  },
  vpars: /* glsl */`
attribute vec4 aBake;
varying vec4 vBake;`,
  pars: /* glsl */`
varying vec4 vBake;
float base_ao(){ return gl_FrontFacing ? vBake.x : vBake.y; }
float base_cavity(){ return gl_FrontFacing ? vBake.z : 1.0 - vBake.w; }`,
  hooks: {
    '*': {
      vertex: /* glsl */`
  vBake = aBake;`,
      // IBL is the only light: occlude diffuse irradiance by visibility, specular by Lagarde's specular occlusion.
      // Glass / lenses: none (thin transparent shells); lamp internals and rims: softened so they keep their sparkle.
      lightsMaps: /* glsl */`
#if defined( K_GLASS ) || defined( K_LENS )
  float bK = 0.0;
#elif defined( K_LAMP )
  float bK = 0.55;
#elif defined( K_WHEEL )
  float bK = 0.8;
#else
  float bK = 1.0;
#endif
  float bVis = clamp(1.0 - base_ao() * uBaseAO * bK, 0.0, 1.0);
  bVis *= 1.0 - 0.35 * base_cavity() * min(uBaseAO, 1.0) * bK;
  iblIrradiance *= bVis;
  float bNV = saturate(dot(geometryNormal, geometryViewDir));
  radiance *= saturate(pow(bNV + bVis, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + bVis);
#ifdef USE_CLEARCOAT
  float bNVc = saturate(dot(geometryClearcoatNormal, geometryViewDir));
  clearcoatRadiance *= saturate(pow(bNVc + bVis, exp2(-16.0 * material.clearcoatRoughness - 1.0)) - 1.0 + bVis);
#endif`,
    },
    paint: {
      normal: /* glsl */`
  float fw = length(fwidth(P));
  float fl = uFlakes * (1.0 - smoothstep(0.0006, 0.0025, fw)) * (1.0 - m_foam) * (1.0 - m_dirt);
  if (fl > 0.001) { vec3 fh = l_hash33(floor(P * 700.0)) - 0.5; normal = normalize(normal + (viewMatrix * vec4(fh, 0.0)).xyz * 0.06 * fl); }`,
      // orange peel: ~6 mm long-wave waviness of the clear coat, only where a pixel is smaller than ~0.5 mm (macro close-ups);
      // it gently bends the reflected softbox edges like on a real factory finish. Gradient of simplex noise by differences.
      // r2: was 4 mm / 4x stronger / faded in at 1.3 mm px -> read as salt-like speckle on the doors at 1.5 m (feedback r2_02).
      clearcoatNormal: /* glsl */`
  float bFw = length(fwidth(P));
  float bPe = uBasePeel * (1.0 - smoothstep(0.00025 * uBasePeelFar, 0.0007 * uBasePeelFar, bFw)) * (1.0 - m_foam) * (1.0 - m_dirt);
  if (bPe > 0.002) {
    vec3 bq = P * 170.0; const float bE = 0.35;
    float b0 = l_snoise(bq);
    vec3 bG = vec3(l_snoise(bq + vec3(bE, 0.0, 0.0)), l_snoise(bq + vec3(0.0, bE, 0.0)), l_snoise(bq + vec3(0.0, 0.0, bE))) - b0;
    bG -= Nw * dot(bG, Nw);
    clearcoatNormal = normalize(clearcoatNormal - (viewMatrix * vec4(bG, 0.0)).xyz * (0.0045 / bE) * bPe);
  }`,
    },
    wheel: {
      // machined alloy (rim material has MeshPhysical anisotropy): grooves run around the hub, so the rough direction
      // (anisotropyT, where highlights stretch) is radial in the wheel plane (axis = car X) -> radial light streaks
      lights: /* glsl */`
#ifdef USE_ANISOTROPY
  float bD = 1e9; vec2 bC = uWheelsXZ[0];
  for (int bi = 0; bi < 4; bi++) { vec2 bdd = P.xz - uWheelsXZ[bi]; float bq = dot(bdd, bdd); if (bq < bD) { bD = bq; bC = uWheelsXZ[bi]; } }
  vec3 bR = vec3(0.0, P.y - uWheelR, P.z - bC.y);
  vec3 bT = (viewMatrix * vec4(bR / max(length(bR), 1e-4), 0.0)).xyz;
  bT -= normal * dot(normal, bT);
  if (dot(bT, bT) > 1e-6) { bT = normalize(bT); material.anisotropyT = bT; material.anisotropyB = cross(normal, bT); }
#endif`,
    },
  },
};
