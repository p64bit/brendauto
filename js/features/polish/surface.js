// POLISH layer (owner: Agent D · polish). Paint defects (m_haze: spider-web swirls, holograms, milky haze), the compound
// film / dots, the pad-arrival mask on the bonnet test panel (m_polished), the time-lapse pad stamps over the rest of the car,
// the inspection lamp and the analytic reflection + contact shadow of the machine.
// Everything is driven by chapter-local u (uPoT.x) -> pure function of scroll.
import * as THREE from 'three';
import { MAP, TAPE, DOTS, BEAT, PAD_R, FILM_R, PO_QA } from './plan.js';

const F = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toFixed(6)));
const empty = new THREE.DataTexture(new Uint16Array([0x4880, 0x4880, 0, 0x4880]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
empty.needsUpdate = true;

// compound drops: unrolled (5 constant positions, each appears at its own time during the "dots" beat)
const DOT_GLSL = DOTS.map(([x, z], i) => {
  const t0 = BEAT.dots[0] + (BEAT.dots[1] - BEAT.dots[0] - 0.012) * (i / (DOTS.length - 1));
  return `  { vec2 d = (P.xz - vec2(${F(x)}, ${F(z)})); float r = 0.0105 * smoothstep(${F(t0)}, ${F(t0 + 0.012)}, po_u) * (1.0 + 0.12 * n2);
    float k = smoothstep(r, r * 0.82, length(d)) * step(0.0005, r); if (k > po_dot) { po_dot = k; po_dotD = d / max(r, 1e-4); } }`;
}).join('\n');

export default {
  id: 'polish',
  uniforms: {
    uPoT: { value: new THREE.Vector4(-9, 0, 0, 0) },      // u, dry 0..1, sweep 0..1, defect visibility 0..1
    uPoAct: { value: new THREE.Vector4(0, 0.62, 2.6, 0.13) }, // -, halo mix, scratch glint gain, haze clearcoat roughness
    uPoPad: { value: new THREE.Vector4(0, -9, 0, 0) },    // pad contact centre (world), contact weight
    uPoBody: { value: new THREE.Vector4(0, 0, 0, 0) },    // handle end (x, z), body shadow, -
    uPoInsp: { value: new THREE.Vector4(0, 3, 0, 0) },    // inspection lamp position (world), power
    uPoInsC: { value: new THREE.Vector4(0.93, 0.97, 1.0, 0.05) }, // lamp colour, lamp radius (m)
    uPoQ: { value: new THREE.Vector4(0, -9, 0, 0.0026) },      // where the lamp reflection sits on the paint (centre of the spider web)
    uPoMap: { value: empty },                             // pad arrival bake (plan.js MAP)
  },
  setup(U, { tier }) { U.uPoAct.value.z = tier === 'low' ? 0 : 2.6; },
  update(S, U) {
    const f = S.f.polish; if (!f) return;
    if (PO_QA.off) { U.uPoT.value.set(-9, 0, 0, 0); return; }
    U.uPoT.value.set(f.u ?? -9, f.dry ?? 0, f.sweep ?? 0, f.def ?? 0);
  },
  pars: /* glsl */`
const vec4 PO_RECT = vec4(${F(MAP.x0)}, ${F(MAP.z0)}, ${F(1 / (MAP.x1 - MAP.x0))}, ${F(1 / (MAP.z1 - MAP.z0))});
const vec3 PO_ORIGIN = vec3(0.34, 0.9, 1.62);
const vec3 PO_CREAM = vec3(0.86, 0.83, 0.78);
vec2 po_plane(vec3 p, vec3 n, out vec3 ax, out vec3 ay) {
  vec3 a = abs(n);
  if (a.y > 0.62) { ax = vec3(1.0, 0.0, 0.0); ay = vec3(0.0, 0.0, 1.0); return p.xz; }
  if (a.x > a.z) { ax = vec3(0.0, 0.0, 1.0); ay = vec3(0.0, 1.0, 0.0); return p.zy + 31.0; }
  ax = vec3(1.0, 0.0, 0.0); ay = vec3(0.0, 1.0, 0.0); return p.xy + 57.0;
}
// one scratch arc: centre c, radius r, centred on direction dir with half-angle cos ch -> keeps the closest one
void po_arc(vec2 f, vec2 c, float r, vec2 dir, float ch, float amp, inout float best, inout vec2 tan, inout float a) {
  vec2 d = f - c; float dl = length(d) + 1e-5; float e = abs(dl - r);
  float w = smoothstep(ch, ch + 0.22, dot(d / dl, dir));
  if (w > 0.05 && e < best) { best = e; tan = vec2(-d.y, d.x) / dl; a = amp * w; }
}`,
  hooks: {
    paint: {
      masks: /* glsl */`
float po_u = uPoT.x;
float po_A = 0.0; float po_B = 0.0; float po_film = 0.0; float po_film2 = 0.0; float po_sB = 0.0; float po_sF = 0.0;
float po_dot = 0.0; vec2 po_dotD = vec2(0.0);
vec4 po_m = vec4(9.0, 9.0, 0.0, 9.0);
float po_done = step(1.0, po_u);
float po_prep = po_done;
vec3 po_ax = vec3(1.0, 0.0, 0.0); vec3 po_ay = vec3(0.0, 0.0, 1.0);
vec2 po_uv2 = po_plane(P, Nw, po_ax, po_ay);
if (po_u > -0.2 && po_u < 1.0) {
  // dried + wiped in the polishing bay -> the wash layer drops the wet look (m_wet uses 1 - m_polished)
  po_prep = smoothstep(0.0, 0.1, uPoT.y * 1.3 - 0.15 - 0.5 * (0.5 + 0.5 * n1) - 0.12 * n2);
  // bonnet test panel: when did the pad first cover this texel (pass A rows / pass B columns)
  vec2 po_mu = (P.xz - PO_RECT.xy) * PO_RECT.zw;
  po_m = texture(uPoMap, po_mu);
  float po_in = step(0.0, po_mu.x) * step(po_mu.x, 1.0) * step(0.0, po_mu.y) * step(po_mu.y, 1.0) * smoothstep(0.42, 0.58, Nw.y) * smoothstep(0.7, 0.74, P.y);
  po_in *= clamp((P.x - ${F(TAPE.half)}) / max(fwidth(P.x), 1e-5) + 0.5, 0.0, 1.0); // the tape keeps its edge
  po_A = po_in * clamp((po_u - po_m.r) / max(fwidth(po_m.r), 2e-4) + 0.5, 0.0, 1.0);
  po_B = po_in * clamp((po_u - po_m.g) / max(fwidth(po_m.g), 2e-4) + 0.5, 0.0, 1.0);
  po_film = po_A * (1.0 - po_B);
  po_film2 = po_in * step(po_m.a, po_u);
  if (po_u > ${F(BEAT.dots[0])} && po_u < ${F(BEAT.passA[1])}) {
${DOT_GLSL}
    po_dot *= 1.0 - po_A;
  }
  // time-lapse over the rest of the car: an organic front spreads from the bonnet (compound band first, then mirror).
  // The front edge is broken up by pad-sized noise so it reads as overlapping pad passes, not as a wipe.
  if (uPoT.z > 0.0) {
    float po_tc = min(length(P - PO_ORIGIN) / 4.4, 1.0) * 0.8 + 0.035 * n1 + 0.01 * n2 + 0.05;
    float po_aa = max(fwidth(po_tc), 0.004);
    float po_sA = clamp((uPoT.z - po_tc) / po_aa + 0.5, 0.0, 1.0);
    po_sB = clamp((uPoT.z - po_tc - 0.06) / po_aa + 0.5, 0.0, 1.0) * step(0.0, 0.999 - uPoT.z) + step(0.999, uPoT.z);
    po_sF = po_sA * (1.0 - po_sB) * (1.0 - po_B) * (0.55 + 0.45 * smoothstep(0.06, 0.0, uPoT.z - po_tc));
  }
  po_done = max(po_B, po_sB);
}
m_polished = max(po_done, po_prep);
m_haze = m_aged * (1.0 - po_done) * (1.0 - 0.8 * po_A);`,
      color: /* glsl */`
float po_hz = m_haze * (1.0 - m_dirt) * (1.0 - m_foam) * (1.0 - m_wet);
float po_age = clamp((po_u - po_m.r) / 0.06, 0.0, 1.0);
float po_fo = 0.0;
// milky veil of the marred clearcoat: unpolished paint looks lighter and greyer, polished paint deep and saturated
float po_vz = po_hz * uPoT.w;
if (po_vz > 0.001) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3333))) * 1.3 + 0.01, 0.24 * po_vz);
// pass B: the broken-down compound turns to a thin dust right behind the pad and is gone a moment later
float po_dust = po_B * (1.0 - clamp((po_u - po_m.g) / 0.035, 0.0, 1.0));
if (po_film + po_sF + po_dust > 0.001) {
  // compound film: a translucent haze, blotchy, thicker where the pad edge pushed it (B = distance from the track),
  // fresh and wet right behind the pad, thinner and drier as it is worked
  float po_bl = 0.5 + 0.5 * l_snoise(P * vec3(16.0, 4.0, 16.0)) * 0.7 + 0.15 * n2;
  float po_rg = smoothstep(${F(FILM_R * 0.6)}, ${F(FILM_R * 0.98)}, abs(po_m.b));
  float po_dl = 0.5 + 0.5 * sin(po_m.b * 1900.0 + 3.0 * n2);
  po_fo = po_film * (mix(0.32, 0.15, po_age) * (0.45 + 1.0 * po_bl) + 0.14 * po_rg * (1.0 - 0.5 * po_film2) + 0.05 * po_dl * (1.0 - po_age))
        + po_sF * (0.13 + 0.12 * po_bl) + po_dust * (0.1 + 0.08 * po_bl);
  po_fo = clamp(po_fo, 0.0, 0.62);
  diffuseColor.rgb = mix(diffuseColor.rgb, PO_CREAM * (0.86 + 0.14 * po_bl), po_fo);
}
if (po_dot > 0.001) diffuseColor.rgb = mix(diffuseColor.rgb, PO_CREAM * 1.03, po_dot);`,
      roughness: 'roughnessFactor = mix(roughnessFactor, 0.55, max(po_fo, po_dot * 0.4));',
      metalness: 'metalnessFactor = mix(metalnessFactor, 0.0, max(po_fo, po_dot));',
      clearcoatNormal: /* glsl */`
  if (po_dot > 0.001) clearcoatNormal = normalize(clearcoatNormal + (viewMatrix * vec4(-po_dotD.x, 0.0, -po_dotD.y, 0.0)).xyz * 1.1 * po_dot);`,
      lights: /* glsl */`
#ifdef USE_CLEARCOAT
  material.clearcoatRoughness = mix(material.clearcoatRoughness, uPoAct.w, po_hz);
  material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.03, po_done * (1.0 - m_haze));
  material.clearcoatRoughness = mix(material.clearcoatRoughness, mix(0.1, 0.3, po_age), min(1.0, po_fo * 1.8));
  material.clearcoat = mix(material.clearcoat, 0.75, po_fo);
#endif`,
      lightsMaps: /* glsl */`
#if defined( USE_CLEARCOAT ) && defined( RE_IndirectSpecular ) && defined( USE_ENVMAP )
if (po_u > -0.2 && po_u < 1.0) {
  vec3 po_Nv = geometryClearcoatNormal; vec3 po_Vv = geometryViewDir;
  vec3 po_Vw = normalize(cameraPosition - P);
  vec3 po_Nc = normalize((vec4(po_Nv, 0.0) * viewMatrix).xyz);
  float po_def = po_hz * uPoT.w * (1.0 - po_fo);
  // 1) milky haze: a soft lobe around every reflection
  vec3 po_halo = vec3(0.0);
  if (po_def > 0.002) { po_halo = getIBLRadiance(po_Vv, po_Nv, 0.36); clearcoatRadiance = mix(clearcoatRadiance, po_halo, uPoAct.y * po_def); }
  // 2) swirl marks: arcs of micro-scratches; a scratch only lights up where its tangent is perpendicular to the light
  float po_lm = 0.0; vec3 po_tw = vec3(1.0, 0.0, 0.0);
  vec2 po_q = po_uv2 / 0.032;
  float po_fw = length(fwidth(po_q));   // derivatives outside of per-pixel branches
  if (uDropQ > 0.5 && po_def > 0.002) {
    float po_lod = 1.0 - smoothstep(0.1, 0.3, po_fw);
    if (po_lod > 0.0) {
      vec2 po_ci = floor(po_q); vec2 po_f = po_q - po_ci;
      float po_best = 1e3; vec2 po_t = vec2(1.0, 0.0); float po_amp = 0.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec3 h = l_hash33(vec3(po_ci + g, 3.7)); vec3 k = l_hash33(vec3(po_ci + g, 9.1));
        float a1 = k.x * 6.2832; float a2 = k.y * 6.2832;
        po_arc(po_f, g + h.xy, 0.3 + 0.66 * h.z, vec2(cos(a1), sin(a1)), mix(0.72, -0.2, k.z), 0.45 + 0.55 * h.x, po_best, po_t, po_amp);
        po_arc(po_f, g + h.yx, 0.4 + 0.55 * k.z, vec2(cos(a2), sin(a2)), mix(0.85, 0.3, h.y), 0.3 + 0.5 * k.x, po_best, po_t, po_amp);
      }
      float po_w = max(po_fw * 0.75, 0.01);
      po_lm = po_amp * clamp(1.0 - po_best / po_w, 0.0, 1.0) * po_lod * min(1.0, 0.035 / po_w);
      po_tw = po_ax * po_t.x + po_ay * po_t.y; po_tw = normalize(po_tw - Nw * dot(po_tw, Nw) + 1e-5);
      if (po_lm > 0.004) {
        vec3 po_tv = normalize((viewMatrix * vec4(po_tw, 0.0)).xyz);
        vec3 po_bv = normalize(cross(po_Nv, po_tv));
        vec3 po_g = getIBLRadiance(po_Vv, normalize(po_Nv + po_bv * 0.05), 0.06) + getIBLRadiance(po_Vv, normalize(po_Nv - po_bv * 0.05), 0.06)
                  + getIBLRadiance(po_Vv, normalize(po_Nv + po_bv * 0.12), 0.08) + getIBLRadiance(po_Vv, normalize(po_Nv - po_bv * 0.12), 0.08);
        // only sharp, bright sources make a scratch flash: subtract the blurred surroundings
        clearcoatRadiance += max(po_g * 0.25 - po_halo * 1.15, vec3(0.0)) * uPoAct.z * po_lm * po_def;
      }
    }
  }
  // 3) inspection lamp: crisp disc on a mirror; on hazy paint a dimmer core + milky blob + the spider web around it
  if (uPoInsp.w > 0.001) {
    vec3 po_L = uPoInsp.xyz - P; float po_ld = length(po_L); po_L /= po_ld;
    vec3 po_R = reflect(-po_Vw, po_Nc);
    float po_be = uPoInsC.w / po_ld;
    float po_an = acos(clamp(dot(po_R, po_L), -1.0, 1.0));
    float po_fz = clamp(po_hz * uPoT.w, 0.0, 1.0) * (1.0 - po_fo);
    float po_disc = smoothstep(po_be * 1.05 + 0.0015, po_be * 0.95 - 0.0015, po_an);
    float po_blob = exp(-po_an * po_an / 0.016);
    vec3 po_H = normalize(po_L + po_Vw); vec3 po_Ht = po_H - po_Nc * dot(po_H, po_Nc); float po_hl = length(po_Ht);
    // spider web: of all the random micro-scratches only those perpendicular to the line towards the highlight flash,
    // so they line up in concentric rings around the lamp. Polar cells around the reflection point Q (radial pitch
    // 2.6 mm, ~11 mm segments), each holds one scratch at a random radius; a paint-anchored noise decides which exist,
    // so the web twinkles (not slides) when the lamp moves.
    float po_web = 0.0;
    vec3 po_d3 = P - uPoQ.xyz; po_d3 -= po_Nc * dot(po_d3, po_Nc);
    float po_rr = length(po_d3) / uPoQ.w; float po_fr = fwidth(po_rr); // derivatives outside the per-pixel branch
    if (uDropQ > 0.5 && po_fz > 0.01 && uPoQ.y > -5.0) {
      float po_tb = dot(normalize(po_d3 + 1e-6), po_ax); float po_tn = dot(normalize(po_d3 + 1e-6), po_ay);
      float po_th = atan(po_tn, po_tb);
      vec2 po_pc = vec2(po_rr, po_th * max(po_rr, 1.0) * 0.24);
      vec2 po_pi = floor(po_pc); vec3 po_ph = l_hash33(vec3(po_pi, 5.3));
      float po_ex = step(0.5, po_ph.x + 0.35 * l_snoise(P * 230.0));
      float po_ln = abs(fract(po_pc.x) - (0.2 + 0.6 * po_ph.y));
      float po_lw = max(po_fr * 0.9, 0.05);
      float po_sg = smoothstep(0.0, 0.18, fract(po_pc.y)) * smoothstep(1.0, 0.82, fract(po_pc.y)); // segment ends
      po_web = po_ex * po_sg * smoothstep(po_lw, 0.0, po_ln) * (0.35 + 0.65 * po_ph.z) * min(1.0, 0.09 / po_lw)
             * smoothstep(0.5, 0.05, po_hl) * smoothstep(po_be * 0.6, po_be * 1.6, po_hl) * (1.0 - smoothstep(0.5, 0.8, po_fr));
      po_web *= 1.0 + 0.6 * exp(-po_hl * po_hl / 0.01);
    }
    float po_lamp = po_disc * (1.0 - 0.5 * po_fz) + po_fz * (0.1 * po_blob + 2.2 * po_web) + po_fo * 0.12 * po_blob;
    clearcoatRadiance += uPoInsC.rgb * uPoInsp.w * po_lamp;
    radiance += uPoInsC.rgb * uPoInsp.w * 0.012 * exp(-po_an * po_an / 0.25);
  }
  // 4) the machine: analytic reflection of pad + body in the clearcoat, contact shadow
  if (uPoPad.w > 0.001) {
    vec2 po_dp = P.xz - uPoPad.xz; float po_dr = length(po_dp); float po_dy = abs(P.y - uPoPad.y);
    vec3 po_R = reflect(-po_Vw, po_Nc);
    float po_a = dot(po_R.xz, po_R.xz); float po_b = dot(po_dp, po_R.xz); float po_c = po_dr * po_dr - ${F(PAD_R * PAD_R)};
    float po_D = po_b * po_b - po_a * po_c;
    if (po_D > 0.0 && po_a > 1e-5) {
      float po_t = (-po_b - sqrt(po_D)) / po_a;
      float po_y = P.y + po_t * po_R.y - uPoPad.y;
      if (po_t > 0.0) {
        float po_pad = smoothstep(-0.004, 0.002, po_y) * smoothstep(0.03, 0.026, po_y);
        float po_bod = smoothstep(0.028, 0.034, po_y) * smoothstep(0.16, 0.12, po_y);
        float po_k = uPoPad.w * (1.0 - 0.6 * po_hz);
        clearcoatRadiance = mix(clearcoatRadiance, vec3(0.55, 0.2, 0.05) * 0.9, po_pad * po_k);
        clearcoatRadiance = mix(clearcoatRadiance, vec3(0.03), po_bod * po_k);
      }
    }
    float po_ao = 1.0 - uPoPad.w * 0.85 * (1.0 - smoothstep(${F(PAD_R * 0.96)}, ${F(PAD_R * 1.75)}, po_dr)) * (1.0 - smoothstep(0.03, 0.1, po_dy));
    vec2 po_be2 = uPoBody.xy - uPoPad.xz; float po_bt = clamp(dot(po_dp, po_be2) / max(dot(po_be2, po_be2), 1e-4), 0.0, 1.0);
    po_ao *= 1.0 - uPoBody.z * 0.5 * (1.0 - smoothstep(0.02, 0.15, length(po_dp - po_be2 * po_bt))) * (1.0 - smoothstep(0.05, 0.22, po_dy));
    clearcoatRadiance *= po_ao; radiance *= po_ao; iblIrradiance *= po_ao;
  }
}
#endif`,
    },
  },
};
