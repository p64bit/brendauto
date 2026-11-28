// REWIND / DIRT layer (owner: B-dirt). «Так она к нам приехала»: a Moscow car after ~2 weeks without a wash.
// Physically placed dirt: baked 3D field (tools/blender/B-bake-dirt.py: AO, wheel-spray Monte Carlo, rain-flow particles,
// sky visibility) + one procedural rank texture (tools/blender/B-gen-detail.py: splatter / streaks / water spots) that
// grows by threshold, so every layer builds up drop by drop as a pure function of scroll.
// Contract: m_aged (stays 1 after the chapter), m_dirt (visible dirt, already reduced by m_clean), m_dirtCol,
// global float rw_thick (0..1 crust thickness, guarded by #define RW_THICK) for the wash layer.
import * as THREE from 'three';

const vol0 = new THREE.Data3DTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, 1); // AO=1, spray=0, flow=0, sky=1
vol0.needsUpdate = true;
const tex0 = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
tex0.needsUpdate = true;
const col = (h) => new THREE.Color(h);

const PARS = /* glsl */`
// ---- rewind (B-dirt): threshold growth of a rank field; lod -> analytic mean coverage (no mip aliasing)
float rw_cover(float v, float d, float cmax, float lod){
  float dd = clamp(d, 0.0, 1.0);
  float T = 1.0 - dd * 0.996;
  float aa = clamp(fwidth(v) * 0.75, 0.004, 0.25);
  float sharp = smoothstep(T - aa, T + aa, v) * step(0.0035, v);
  return mix(sharp, cmax * dd, lod);
}
// film growth on an all-pixel rank field (A channel): mean coverage == d, ragged organic edge; lod -> analytic mean
float rw_film(float a, float d, float lod){
  float dd = clamp(d, 0.0, 1.0);
  float aa = clamp(fwidth(a) * 0.9, 0.012, 0.3);
  float T = mix(1.0 + aa, -aa, dd);
  return mix(smoothstep(T - aa, T + aa, a), dd, lod);
}
// two scales of the same rank texture: fine (1 m tile) close up, coarse (3.3 m tile) keeps the structure readable
// from 3-8 m instead of fading to a flat analytic mean
// soft film: wide mean-preserving threshold -> mottled gradient (how road film reads from a distance)
float rw_filmS(float a, float d, float w){ float T = mix(1.0 + w, -w, clamp(d, 0.0, 1.0)); return smoothstep(T - w, T + w, a); }
float rw_film2(float a, float a2, float d, float lod, float lod2){ return mix(rw_film(a, d, 0.0), mix(rw_filmS(a2, d, 0.24), d, lod2), lod); }
float rw_cover2(float v, float v2, float d, float cmax, float lod, float lod2){ return mix(rw_cover(v, d, cmax, 0.0), rw_cover(v2, d, cmax, lod2), lod); }
#if defined( K_LENS ) || defined( K_GLASS )
// wiper sector in windscreen coords (x across, s up the glass from the bottom edge); returns (wiped, dirt ridge)
vec2 rw_wiper(vec2 d, float L, float sw){
  float r = length(d); float a = atan(d.y, -d.x);
  float amax = 1.9 * sw;
  float inA = smoothstep(-0.03, 0.02, a) * (1.0 - smoothstep(amax - 0.025, amax + 0.015, a));
  float inR = smoothstep(0.1, 0.125, r) * (1.0 - smoothstep(L - 0.01, L + 0.004, r));
  float er = (r - L - 0.012) / 0.011; float ea = (a - amax - 0.035) / 0.035;
  float edge = (exp(-er * er) * inA + exp(-ea * ea) * inR * step(0.03, sw)) * step(0.001, sw);
  return vec2(inA * inR, edge);
}
#endif
`;

// one shared colour hook for every kind; kind-specific parts are #ifdef'ed (K_PAINT, K_TRIM, ...)
// Layers (all grow as threshold sweeps of rank textures -> drop-by-drop, never a sliding contour):
//   dust film (thin, translucent: dulls gloss, desaturates) -> road film (opaque dried slush, ragged edge from the
//   A 'film' rank) + mud splatter drops (R) above it -> rain streaks (G) -> water-spot rings (B) -> reagent bloom
//   (salt crystallised in the road film + white rims along the dried film edges) -> cavity grime (baked AO) -> bugs.
const COLOR = /* glsl */`
#define RW_THICK 1
m_aged = uRwL3.z;
vec4 rw_v = texture(uRwVol, (P + Nw * 0.022 - uRwBox0) * uRwBox1);
float rw_ao = rw_v.r; float rw_sp = rw_v.g; float rw_fl = rw_v.b; float rw_sky = rw_v.a;
float rw_up = smoothstep(0.3, 0.92, Nw.y);
float rw_side = 1.0 - abs(Nw.y);
float rw_rear = smoothstep(-1.25, -2.45, P.z) * smoothstep(0.25, -0.6, Nw.z);
float rw_front = smoothstep(1.45, 2.4, P.z) * smoothstep(0.05, 0.65, Nw.z);
// triplanar rank texture (tile 1.0 m: drops 1-9 mm, streaks 1-6 mm wide - readable from 2-4 m): r splatter, g streaks (side projections only), b spots, a film
vec4 rw_t = vec4(0.0); vec3 rw_tc = vec3(0.0); float rw_tg = 0.0;
vec4 rw_t2 = vec4(0.0); float rw_tg2 = 0.0;
// derivatives outside the branch + textureGrad inside: D3D/FXC can keep it a real branch (implicit-gradient samples in
// flow control make it flatten and retry -> multi-second shader compiles on Windows)
vec3 rw_dx = dFdx(P); vec3 rw_dy = dFdy(P);
float rw_fw = length(abs(rw_dx) + abs(rw_dy));
float rw_lod = uRwL3.w > 0.5 ? smoothstep(1.1, 4.5, rw_fw * 1024.0) : 1.0;
float rw_lod2 = uRwL3.w > 0.5 ? smoothstep(1.1, 4.5, rw_fw * 307.0) : 1.0;
if (uRwL3.w > 0.5) {
  vec3 rw_tw = abs(Nw); rw_tw *= rw_tw; rw_tw *= rw_tw; rw_tw /= (rw_tw.x + rw_tw.y + rw_tw.z);
  vec4 rw_ta = textureGrad(uRwTex, P.zy, rw_dx.zy, rw_dy.zy);
  vec4 rw_tb = textureGrad(uRwTex, P.xz + vec2(0.31, 0.57), rw_dx.xz, rw_dy.xz);
  vec4 rw_tz = textureGrad(uRwTex, P.xy + vec2(0.73, 0.19), rw_dx.xy, rw_dy.xy);
  rw_t = rw_ta * rw_tw.x + rw_tb * rw_tw.y + rw_tz * rw_tw.z;
  rw_tc = rw_tz.rgb;
  rw_tg = (rw_ta.g * rw_tw.x + rw_tz.g * rw_tw.z) / max(1e-3, rw_tw.x + rw_tw.z);
  vec4 rw_t2a = textureGrad(uRwTex, P.zy * 0.3 + vec2(0.41, 0.17), rw_dx.zy * 0.3, rw_dy.zy * 0.3);
  vec4 rw_t2b = textureGrad(uRwTex, P.xz * 0.3 + vec2(0.13, 0.71), rw_dx.xz * 0.3, rw_dy.xz * 0.3);
  vec4 rw_t2z = textureGrad(uRwTex, P.xy * 0.3 + vec2(0.59, 0.37), rw_dx.xy * 0.3, rw_dy.xy * 0.3);
  rw_t2 = rw_t2a * rw_tw.x + rw_t2b * rw_tw.y + rw_t2z * rw_tw.z;
  rw_tg2 = (rw_t2a.g * rw_tw.x + rw_t2z.g * rw_tw.z) / max(1e-3, rw_tw.x + rw_tw.z);
}
// mottling noise: paint already pays for the shared fbm (n1) / snoise (n2) used by wash & polish; the other kinds
// (trim, wheels, glass ...) only carry this layer -> cheap substitutes keep their shaders light to compile
#ifdef K_PAINT
  float rw_n1 = n1; float rw_n2 = n2;
#else
  float rw_n1 = 0.55 * sin(P.x * 2.3 + 1.7 * sin(P.z * 1.9 + P.y * 1.3)) * sin(P.z * 2.9 + 1.3 * sin(P.x * 1.7 - P.y * 2.1)) + 0.5 * (rw_t2.a - 0.5) * uRwL3.w;
  float rw_n2 = 1.6 * (rw_t.a - 0.5) * uRwL3.w;
#endif
float rw_hy = P.y + 0.03 * rw_n1;
float rw_low = 1.0 - smoothstep(0.06, 0.78, rw_hy);
float rw_mott = 0.92 + 0.1 * rw_n1 + 0.03 * rw_n2;
float rw_fa = rw_t.a; float rw_fa2 = rw_t2.a; float rw_faE = mix(rw_fa, rw_fa2, rw_lod);
// 1 dust film: translucent, settles on horizontals (sky-visible), low body, the rear wake and corners
float rw_dust = clamp((0.3 + 0.42 * rw_up * rw_sky + 0.3 * rw_low + 0.42 * rw_rear + 0.18 * (1.0 - rw_ao)) * rw_mott, 0.0, 1.0) * uRwL1.x;
float rw_dustA = rw_dust * (0.6 + 0.16 * (rw_faE - 0.5) * (1.0 - rw_lod * rw_lod2));
// 2 road film (dried slush from the tyres): opaque, ragged edge; mud drops thrown above its edge
float rw_band = 1.0 - smoothstep(0.1, 0.62, rw_hy);
float rw_spD = clamp(rw_sp * 1.15 + rw_band * 0.9 + rw_rear * smoothstep(1.08, 0.45, rw_hy) * 0.8 - 0.1, 0.0, 1.0);
float rw_rfD = clamp(rw_spD * 1.1 - 0.12, 0.0, 1.0) * uRwL1.y;
float rw_coat = rw_film2(rw_fa, rw_fa2, rw_rfD, rw_lod, rw_lod2);
float rw_rim = clamp(rw_film(rw_fa, rw_rfD, 0.0) - rw_film(rw_fa, rw_rfD - 0.07, 0.0), 0.0, 1.0) * (1.0 - rw_lod);
float rw_spl = rw_cover2(rw_t.r, rw_t2.r, clamp(rw_spD * 1.35, 0.0, 1.0) * uRwL1.y, uRwCov.x, rw_lod, rw_lod2) * (1.0 - rw_coat * 0.6);
// 3 rain streaks on verticals (baked rain flow): dirty water runs from glass edges, handles, mirrors
float rw_stD = clamp(rw_fl * 1.25 - 0.08, 0.0, 1.0) * smoothstep(0.25, 0.75, rw_side) * uRwL1.z;
float rw_st = rw_cover2(rw_tg, rw_tg2, rw_stD, uRwCov.y, rw_lod, rw_lod2) * (1.0 - 0.35 * rw_lod);
// 4 dried water spots: rings (edge) brighter than the core
float rw_spoD = clamp((0.16 + 0.84 * rw_up) * (0.3 + 0.7 * rw_sky) * (0.75 + 0.35 * rw_n1), 0.0, 1.0) * uRwL1.w;
float rw_spo1 = rw_cover(rw_t.b, rw_spoD, uRwCov.z, rw_lod);
float rw_spo2 = rw_cover(rw_t.b, rw_spoD - 0.22, uRwCov.z, rw_lod);
float rw_ring = clamp(rw_spo1 - 0.85 * rw_spo2, 0.0, 1.0);
// 5 de-icing reagent: salt crystallises inside the road film (whitish bloom, strongest low) + white rims on its edges
float rw_sD = clamp((1.0 - smoothstep(0.02, 0.62, rw_hy)) * 0.95 + rw_sp * 0.25, 0.0, 1.0) * uRwL2.x;
float rw_salt = rw_film2(1.0 - rw_fa, 1.0 - rw_fa2, rw_sD * 0.8, rw_lod, rw_lod2);
rw_salt = max(rw_salt * 0.75, rw_rim * 0.9 * smoothstep(0.0, 0.3, uRwL2.x));
// 6 grime in gaps / cavities (baked AO)
float rw_cav = smoothstep(0.84, 0.3, rw_ao) * uRwL2.y;
// 7 bugs on the front (bumper, grille, lamps, mirrors)
float rw_bugD = rw_front * smoothstep(0.2, 0.4, P.y) * (1.0 - smoothstep(1.0, 1.14, P.y)) * uRwL2.z * 0.62;
float rw_bug = rw_cover(rw_tc.r, rw_bugD, uRwCov.x, rw_lod) * (1.0 - rw_coat);
// ---- compose (albedo)
vec3 rw_base = diffuseColor.rgb;
vec3 rw_b0 = mix(rw_base, vec3(dot(rw_base, vec3(0.3, 0.55, 0.15))), clamp(rw_dust * 0.55, 0.0, 0.6)); // dust scatters: paint loses saturation
vec3 rw_dc = uRwDust * (0.92 + 0.12 * rw_n2);
vec3 rw_mc = mix(uRwMud, uRwDust * 1.05, clamp(0.62 + 0.4 * smoothstep(0.04, 0.4, rw_hy) + 0.3 * (rw_faE - 0.5) - 0.2 * rw_sp, 0.0, 1.0));
float rw_aD = rw_dustA;
#if defined( K_WHEEL )
  rw_aD *= 0.6;
#endif
float rw_aM = max(rw_coat * (0.5 + 0.45 * rw_rfD), rw_spl * 0.92); // film thins out towards its top
#if defined( K_TIRE )
  rw_aD = rw_dust * 0.6; rw_dc = mix(uRwMud, uRwDust, 0.55);
#endif
vec3 rw_c = mix(rw_b0, rw_dc, rw_aD);
rw_c = mix(rw_c, uRwGrime, rw_cav * 0.7);
rw_c = mix(rw_c, rw_mc, rw_aM);
rw_c = mix(rw_c, mix(uRwDust * 0.9, rw_b0 * 0.85, rw_coat), rw_st * 0.42); // dried trails: light silt on paint, washed-out paint through the film
rw_c = mix(rw_c, uRwSalt * 0.82, rw_ring * 0.5 + rw_spo2 * 0.08);
rw_c = mix(rw_c, uRwSalt * (0.85 + 0.15 * rw_fa), clamp(rw_salt * 0.62, 0.0, 0.8));
rw_c = mix(rw_c, uRwBug * (0.7 + 0.6 * rw_tc.g), rw_bug * 0.92);
float rw_cov = clamp(max(max(rw_aD * 1.2, rw_aM), max(max(rw_st * 0.6, rw_salt * 0.7), rw_bug)), 0.0, 1.0);
float rw_bd = 0.0;
#if defined( K_WHEEL )
  // brake dust: dark brown film, heavier on the front axle, towards the rim lip / hub and inside the barrel
  vec4 rw_W = P.z > 0.0 ? (P.x > 0.0 ? uRwWheel[3] : uRwWheel[2]) : (P.x > 0.0 ? uRwWheel[1] : uRwWheel[0]);
  float rw_r = length(P.yz - rw_W.yz) / rw_W.w;
  float rw_dep = abs(P.x) - abs(rw_W.x);
  rw_bd = clamp((0.55 + 0.2 * step(0.0, P.z)) * (0.5 + 0.55 * smoothstep(0.55, 0.92, rw_r) + 0.35 * smoothstep(0.4, 0.15, rw_r)) + 0.6 * smoothstep(-0.005, -0.07, rw_dep) + 0.4 * (1.0 - rw_ao), 0.0, 1.0);
  rw_bd *= uRwL2.w * (0.85 + 0.25 * rw_n2);
  rw_c = mix(rw_c, uRwBrake * (0.8 + 0.4 * rw_n1 + 0.2 * rw_fa), rw_bd * 0.9);
  rw_cov = max(rw_cov, rw_bd);
#endif
float rw_thk = clamp(rw_aD * 0.35 + rw_aM * 0.95 + rw_salt * 0.3 + rw_cav * 0.3, 0.0, 1.0);
// ---- wash interplay: thin dust goes first, crust needs a full rinse
float rw_cl = m_clean;
#ifndef K_PAINT
  rw_cl = max(rw_cl, smoothstep(-0.05, 0.05, P.y - uRwRinseY + rw_n1 * 0.16)); // fallback while wash only hooks paint
#endif
float rw_keep = 1.0 - smoothstep(0.0, 0.5 + 0.5 * rw_thk, rw_cl);
float rw_thick = rw_thk * rw_keep * m_aged;
m_dirt = m_aged * rw_keep * clamp(rw_cov * 3.0, 0.0, 1.0); // dust everywhere -> this layer owns the gloss (polish haze waits for the wash)
m_dirtCol = mix(rw_dc, rw_mc, clamp(rw_aM / max(1e-3, rw_aM + rw_aD), 0.0, 1.0));
float rw_mat = clamp(rw_cov * 1.25, 0.0, 1.0) * rw_keep;
float rw_mud = clamp(rw_aM + rw_salt * 0.5 + rw_bug + rw_st * 0.4 + rw_bd * 0.2, 0.0, 1.0) * rw_keep;  // matte crust
float rw_dus = clamp(rw_aD * 1.4 + rw_ring * 0.5 + rw_cav * 0.5, 0.0, 1.0) * rw_keep;                 // dull dust film
float rw_hgt = (rw_spl * 0.7 + rw_coat * (0.3 + 0.35 * rw_fa) + rw_salt * 0.15 + rw_st * 0.25 + rw_bug * 0.6 + rw_ring * 0.12) * rw_keep * (1.0 - rw_lod);
#if defined( K_GLASS ) || defined( K_LENS )
  // glass: dust film raises opacity + scatters; wiper arcs on the windscreen (EXT_headlight_glass holds the windscreen)
  float rw_ws = 0.0;
  #ifdef K_LENS
    rw_ws = step(0.84, P.y) * step(0.2, P.z) * step(P.z, 1.25) * step(abs(P.x), 0.8);
  #endif
  vec2 rw_wp = vec2(0.0);
  if (rw_ws > 0.5) {
    vec2 rw_dir = normalize(uRwWs.zw - uRwWs.xy);
    vec2 rw_q = vec2(P.x, dot(P.yz - uRwWs.xy, rw_dir));
    vec2 rw_a = rw_wiper(rw_q - vec2(uRwWsP.x, -0.05), uRwWsP.y, uRwL3.y);
    vec2 rw_b = rw_wiper(rw_q - vec2(uRwWsP.z, -0.04), uRwWsP.w, uRwL3.y);
    rw_wp = vec2(max(rw_a.x, rw_b.x), max(rw_a.y, rw_b.y) * (1.0 - max(rw_a.x, rw_b.x)));
    rw_wp.x *= 0.9 - 0.08 * smoothstep(0.55, 0.95, rw_tg);   // faint smeared lines left by the blade
  }
  float rw_gd = clamp((0.2 + 0.3 * rw_up + 0.5 * rw_rear + 0.35 * rw_low + 0.15 * rw_front + 0.25 * (1.0 - rw_ao)) * rw_mott, 0.0, 1.0) * uRwL3.x;
  rw_gd = rw_gd * (1.0 - rw_wp.x) + rw_wp.y * 0.5 * uRwL3.x;
  float rw_gA = clamp(rw_gd * 0.36 + rw_ring * 0.35 + rw_st * 0.3 + rw_aM * 0.7 + rw_bug * 0.8, 0.0, 0.8) * rw_keep;
  diffuseColor.rgb = mix(rw_base, mix(rw_dc, rw_c, 0.5) * 0.34, rw_gA);
  diffuseColor.a = mix(diffuseColor.a, 0.86, rw_gA * 0.85);
  rw_mat = rw_gA; rw_dus = rw_gA * 0.4; rw_mud = rw_aM * rw_keep * 0.6;
  m_dirt = m_aged * rw_gA;
#else
  diffuseColor.rgb = mix(rw_base, rw_c, rw_keep);
#endif
vec3 rw_dbg = vec3(0.0);
if (uRwDbg > 0.5) { rw_dbg = uRwDbg < 1.5 ? vec3(rw_ao) : uRwDbg < 2.5 ? vec3(rw_sp) : uRwDbg < 3.5 ? vec3(rw_fl) : uRwDbg < 4.5 ? vec3(rw_sky) : uRwDbg < 5.5 ? vec3(rw_cov) : vec3(rw_coat, rw_salt, rw_aD); }
`;

// dust = loose particles on top of the clear coat: they scatter diffusely (base goes rough) and hide part of the
// coat, but the uncovered coat still mirrors sharply -> dimmed crisp reflections + a dusty veil (not a blurred 'felt').
// Crust (road film, salt, bugs) is fully matte. Brake dust on wheels keeps a dull metallic sheen.
const ROUGH = /* glsl */`
roughnessFactor = mix(mix(mix(roughnessFactor, 0.8, rw_dus * 0.8), 0.62, rw_bd * 0.7), 0.92, rw_mud);`;
const METAL = /* glsl */`
#if defined( K_WHEEL )
  metalnessFactor = mix(metalnessFactor, 0.0, max(rw_mud, rw_dus * 0.4 + rw_bd * 0.35));
#else
  metalnessFactor = mix(metalnessFactor, 0.0, max(rw_mud, rw_dus * 0.75));
#endif`;
const NORMAL = /* glsl */`
  vec3 rw_px = dFdx(-vViewPosition); vec3 rw_py = dFdy(-vViewPosition);
  float rw_hx = dFdx(rw_hgt) * 0.00035; float rw_hy2 = dFdy(rw_hgt) * 0.00035;
  vec3 rw_r1 = cross(rw_py, normal); vec3 rw_r2 = cross(normal, rw_px);
  float rw_det = dot(rw_px, rw_r1) * faceDirection;
  vec3 rw_gr = sign(rw_det) * (rw_hx * rw_r1 + rw_hy2 * rw_r2);
  normal = normalize(abs(rw_det) * normal - rw_gr);`;
const LIGHTS = /* glsl */`
#ifdef USE_CLEARCOAT
  material.clearcoat *= (1.0 - 0.8 * rw_dus) * (1.0 - rw_mud);
  material.clearcoatRoughness = mix(mix(material.clearcoatRoughness, 0.09 + 0.05 * rw_n2, rw_dus), 0.75, rw_mud);
#endif`;
const FINAL = 'if (uRwDbg > 0.5) outgoingLight = rw_dbg;';

const hooks = {};
for (const k of ['paint', 'trim', 'wheel', 'tire', 'glass', 'lens']) {
  const opaque = k !== 'glass' && k !== 'lens';
  hooks[k] = {
    color: COLOR,
    roughness: ROUGH,
    metalness: METAL,
    ...(opaque ? { normal: NORMAL } : {}),
    lights: LIGHTS,
    final: FINAL,
  };
}
hooks.lens.emissive = 'totalEmissiveRadiance *= 1.0 - 0.6 * rw_mat;';

export default {
  id: 'rewind',
  uniforms: {
    uRwVol: { value: vol0 }, uRwTex: { value: tex0 },
    uRwBox0: { value: new THREE.Vector3(-1.08, -0.07, -2.57) }, uRwBox1: { value: new THREE.Vector3(1 / 2.176, 1 / 1.53, 1 / 5.168) },
    uRwL1: { value: new THREE.Vector4() }, // dust, spray, streaks, spots
    uRwL2: { value: new THREE.Vector4() }, // salt, grime, bugs, brake dust
    uRwL3: { value: new THREE.Vector4(0, 0, 0, 1) }, // glass dust, wiper sweep, aged, detail texture on
    uRwCov: { value: new THREE.Vector3(0.52, 0.4, 0.35) }, // max coverage of the rank channels (dirtdetail.json)
    uRwWheel: { value: [[-0.769, 0.342, -1.426, 0.342], [0.769, 0.342, -1.426, 0.342], [-0.767, 0.34, 1.587, 0.34], [0.767, 0.34, 1.587, 0.34]].map((a) => new THREE.Vector4(...a)) },
    uRwWs: { value: new THREE.Vector4(0.883, 1.149, 1.292, 0.336) },   // windscreen bottom (y,z), top (y,z)
    uRwWsP: { value: new THREE.Vector4(0.34, 0.64, -0.3, 0.56) },        // wiper pivots x + blade length (driver, passenger)
    uRwRinseY: { value: 2 },
    uRwDust: { value: col('#8a8276') }, uRwMud: { value: col('#4f463d') }, uRwGrime: { value: col('#2b2723') },
    uRwSalt: { value: col('#cfcbc1') }, uRwBrake: { value: col('#3b3029') }, uRwBug: { value: col('#4a3a22') },
    uRwDbg: { value: 0 },
  },
  pars: PARS,
  setup(U, { tier }) { U.uRwL3.value.w = tier === 'low' ? 0 : 1; },
  update(S, U) {
    const f = S.f.rewind || {};
    U.uRwL1.value.set(f.dust || 0, f.spray || 0, f.streak || 0, f.spots || 0);
    U.uRwL2.value.set(f.salt || 0, f.grime || 0, f.bugs || 0, f.brake || 0);
    U.uRwL3.value.x = f.glass || 0; U.uRwL3.value.y = f.wiper || 0; U.uRwL3.value.z = f.aged || 0;
    U.uRwRinseY.value = typeof S.rinseY === 'number' ? S.rinseY : 2;
  },
  hooks,
};
