// WASH shared GLSL (owner: Agent C · wash). Used by the car layer (surface.js) and the foam shell (system.js).
// Needs `uniform sampler3D uWaNoise` (noise.js). Pure functions of world position + chapter progress (scrub-safe).
// No inlined simplex noise and no loops: every noise is ONE fetch of the packed 3D noise texture (fast to compile).
//   fA  foam application progress 0..1      sag  dwell / drain progress 0..1      r  rinse progress 0..1
import { RS, Y_TOP, Y_SPAN } from './fields.js';
import { WA_NOISE_CELLS } from './noise.js';

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

export const WA_FIELDS = /* glsl */`
#define WA_NS ${f(RS.NS)}
#define WA_ZR ${f(RS.ZR)}
#define WA_W ${f(RS.W)}
#define WA_HW ${f(RS.HW)}
#define WA_D ${f(RS.D)}
#define WA_TILT ${f(RS.TILT)}
#define WA_YTOP ${f(Y_TOP)}
#define WA_YSPAN ${f(Y_SPAN)}
// 4 independent noises ~ l_snoise(p) (lattice 1 unit, range -1..1)
vec4 wa_n4(vec3 p){ return texture(uWaNoise, p * ${f(1 / WA_NOISE_CELLS)}) * 2.0 - 1.0; }
// stroke coordinate: 0 = roof centre line, 1 = sills; top faces map |x| (centre -> edge), see fields.js surf()
float wa_v(vec3 P, vec3 N){
  float v = clamp((WA_YTOP - P.y) / WA_YSPAN, 0.0, 1.0);
  return v * mix(1.0, clamp(abs(P.x) / 0.9, 0.0, 1.0), smoothstep(0.6, 0.88, N.y));
}
// foam arrival time (fA units): front -> back, top -> bottom, early in splat centres (nb)
float wa_tf(vec3 P, float nl, float nb){
  float zp = clamp((2.6 - P.z) / 5.2, 0.0, 1.0);
  float v = clamp((WA_YTOP - P.y) / WA_YSPAN, 0.0, 1.0);
  return 0.03 + 0.62 * zp + 0.13 * v - 0.075 * nb + 0.025 * nl;
}
// jet arrival time (r units): WA_NS vertical strokes rear -> front, each top -> bottom (matches fields.js jetStroke).
// Gaps between ragged stripes are still reached a little later (overspray / run-off) so nothing is left at the end.
float wa_ta1(float k, float z, float v, float hw){
  float dz = abs(z - (WA_ZR + (k + 0.5) * WA_W + WA_TILT * (v - 0.5)));
  float t = (k + WA_D * v) / WA_NS + max(0.0, dz - hw) * 0.45;
  return (k < -0.5 || k > WA_NS - 0.5) ? 2.0 : t;
}
float wa_ta(vec3 P, vec3 N, float nl, float ne){
  float v = clamp(wa_v(P, N) + 0.025 * nl, 0.0, 1.0);
  float hw = WA_HW * (1.0 + 0.3 * ne);
  float k0 = floor((P.z - WA_ZR - WA_TILT * (v - 0.5)) / WA_W);
  float t = min(wa_ta1(k0 - 1.0, P.z, v, hw), min(wa_ta1(k0, P.z, v, hw), wa_ta1(k0 + 1.0, P.z, v, hw)));
  return min(t, 0.985);
}
// vertical streak structure (foam drains in tongues)
float wa_streak(vec3 P){ return 0.5 + 0.5 * wa_n4(vec3(P.x * 6.5, P.y * 0.55, P.z * 6.5)).a; }
// foam lace the jet leaves behind: ridged network sliding down (slide in metres grows after the hit)
float wa_lace(vec3 P, float slide){
  vec3 q = vec3(P.x * 7.0, (P.y + slide) * 4.2, P.z * 7.0);
  float a = 1.0 - abs(wa_n4(q).r);
  float b = 1.0 - abs(wa_n4(q * 2.3 + 7.7).g);
  return smoothstep(0.7, 0.95, a) * 0.85 + smoothstep(0.78, 0.97, b) * 0.4;
}
// foam thickness in metres. N = smoothed world normal. cov = foam present, dt = r - jet arrival, dirt = dissolved dirt
float wa_thick(vec3 P, vec3 N, float fA, float sag, float r, out float cov, out float dt, out float dirt){
  vec4 wa_a = wa_n4(P * 1.3);
  vec4 wa_b = wa_n4(P * 4.6 + 3.1);
  float nl = wa_a.r; float nb = wa_b.r;
  cov = smoothstep(0.0, 0.1, fA - wa_tf(P, nl, nb));
  float lump = clamp(0.62 + 0.36 * wa_b.g + 0.24 * nb, 0.22, 1.25);
  float stick = smoothstep(-0.8, -0.3, N.y);
  float grav = mix(0.62, 1.12, smoothstep(-0.1, 0.85, N.y));
  float vert = 1.0 - smoothstep(0.55, 0.85, N.y);
  float st = wa_streak(P);
  float drain = sag * vert * (0.6 * (1.0 - st) + 0.22) * smoothstep(0.2, 1.1, P.y);
  float pile = sag * vert * 0.6 * smoothstep(0.75, 0.2, P.y) * st;
  float th = 0.042 * cov * lump * stick * grav * max(0.0, 1.0 - drain + pile);
  dt = r - wa_ta(P, N, nl, wa_b.b);
  // the jet cuts within ~8 cm; just below the impact the foam is shoved down into a thick bow wave;
  // behind it lace remnants slide down the stripe and thin out (the foam slides off, it never just vanishes)
  float hit = smoothstep(-0.0015, 0.003, dt);
  float bb = (dt + 0.0065) / 0.0042;
  float bow = 0.75 * exp(-bb * bb) * step(0.0005, r);
  float dp = max(dt, 0.0);
  float rem = wa_lace(P, dp * 5.0) * exp(-dp * 26.0) * 0.55 * (0.6 + 0.4 * st);
  th *= mix(1.0 + bow, rem, hit);
  dirt = sag * (0.2 + 0.8 * smoothstep(1.0, 0.15, P.y)) * (0.4 + 0.6 * st);
  return th;
}
// cheap variant for small parts (trim, lenses, lamps): 1 fetch, same arrival times -> same timing as the body
float wa_thin(vec3 P, vec3 N, float fA, float sag, float r, out float cov, out float dt, out float dirt){
  vec4 wa_b = wa_n4(P * 4.6 + 3.1);
  cov = smoothstep(0.0, 0.1, fA - wa_tf(P, wa_b.a, wa_b.r));
  float vert = 1.0 - smoothstep(0.55, 0.85, N.y);
  float th = 0.04 * cov * clamp(0.62 + 0.36 * wa_b.g, 0.3, 1.1) * (1.0 - 0.55 * sag * vert);
  dt = r - wa_ta(P, N, wa_b.a, wa_b.b);
  float bb = (dt + 0.0065) / 0.0042;
  th *= mix(1.0 + 0.6 * exp(-bb * bb) * step(0.0005, r), 0.0, smoothstep(-0.0015, 0.003, dt));
  dirt = sag * (0.2 + 0.8 * smoothstep(1.0, 0.15, P.y)) * 0.7;
  return th;
}
`;

// derivative bump in view space (pos = -vViewPosition, nrm = view normal, h = height, k = strength)
export const WA_BUMP = /* glsl */`
vec3 wa_bump(vec3 pos, vec3 nrm, float h, float k){
  vec3 dpx = dFdx(pos); vec3 dpy = dFdy(pos);
  float dhx = dFdx(h); float dhy = dFdy(h);
  vec3 r1 = cross(dpy, nrm); vec3 r2 = cross(nrm, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * nrm - k * grad);
}
// water on a surface: rivulets on vertical faces + sheet ripples (world P, world N) -> height
float wa_waterH(vec3 P, vec3 N, float flow, float sheet){
  float vert = 1.0 - smoothstep(0.45, 0.85, abs(N.y));
  float a = 1.0 - abs(wa_n4(vec3(P.x * 15.0, P.y * 1.3 + flow, P.z * 15.0)).b);
  float riv = smoothstep(0.9, 0.99, a) * vert;
  float b = 1.0 - abs(wa_n4(vec3(P.x * 38.0, P.y * 3.0 + flow * 1.7, P.z * 38.0) + 5.0).a);
  riv += smoothstep(0.9, 0.99, b) * vert * 0.45;
  float sh = wa_n4(vec3(P.x * 9.0, P.y * 4.0 + flow * 2.2, P.z * 9.0)).g * sheet;
  return riv + sh * 0.16;
}
// water beads: one jittered drop per cell, kept inside its cell -> no neighbour search (cheap, no loop)
vec3 wa_beads(vec3 P, vec3 N, float dens, float fill){
  vec3 q = P * dens; vec3 ci = floor(q); vec3 fq = fract(q);
  vec3 h = l_hash33(ci + 17.0);
  vec3 c = 0.28 + 0.44 * h;
  vec3 d = fq - c; d -= N * dot(d, N);
  float rr = 0.1 + 0.16 * fract(h.x * 7.13 + h.z * 3.7);
  float dl = length(d);
  return step(h.y, fill) * step(dl, rr) * d / rr * 0.75 * smoothstep(rr, rr * 0.55, dl);
}
`;
