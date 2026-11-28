// LUMEN surface composer (owner: integrator). Injects the GLSL "layers" of every feature into car materials.
// A layer lives in js/features/<id>/surface.js and only touches its own file. Contract (see docs/AGENTS.md):
//   - uniforms: declared in JS only (auto-declared in GLSL for vertex + fragment). Prefix names with your feature.
//   - pars / vpars: your GLSL functions (fragment / vertex). Prefix function names with your feature id.
//   - hooks[kind][phase]: GLSL code inserted inside main() of materials of that kind ('*' = every patched kind).
//     kinds: paint | glass | lens | trim | wheel | tire | lamp    (defines K_PAINT, K_GLASS, ... are set per material)
//     fragment phases (in this order, every layer in LAYERS order inside each phase):
//       masks -> color -> roughness -> metalness -> normal -> clearcoatNormal -> emissive -> lights -> lightsMaps -> final
//     vertex phase: vertex (after <begin_vertex>: edit `transformed`; `objectNormal` is available)
//   - shared variables inside main(): P (world pos), Nw (world normal), Po (object pos), n1 = fbm(P*1.6), n2 = snoise(P*11),
//     zA / zB (car z-range padded by 0.8). Contract masks (global floats, 0..1) that layers read/write:
//     m_aged (rewind: car is in "as arrived" state), m_dirt (visible dirt), m_dirtCol (vec3), m_clean (washed off),
//     m_foam, m_wet, m_haze (defects visible), m_polished, m_film (protection applied)
//   - update(S, U, time): map director state S -> your uniforms every frame.
import * as THREE from 'three';
import { LAYERS } from '../features/registry.js';

export const KINDS = ['paint', 'glass', 'lens', 'trim', 'wheel', 'tire', 'lamp'];
const FRAG_PHASES = ['masks', 'color', 'roughness', 'metalness', 'normal', 'clearcoatNormal', 'emissive', 'lights', 'lightsMaps', 'final'];

export const surfaceUniforms = {
  uTime: { value: 0 },
  uZRange: { value: new THREE.Vector2(-2.5, 2.5) },
  uCarSize: { value: new THREE.Vector3(2, 1.4, 5) },          // width, height, length (m)
  uWheelsXZ: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) }, // wheel contact centres (x, z)
  uWheelR: { value: 0.36 },
  uDropQ: { value: 1 },   // 0 on tier low: skip expensive per-pixel loops
  uTier: { value: 2 },    // 0 low, 1 medium, 2 high
};
for (const L of LAYERS) {
  for (const [k, v] of Object.entries(L.uniforms || {})) {
    if (surfaceUniforms[k]) console.warn(`[surface] uniform ${k} declared twice (layer ${L.id})`);
    surfaceUniforms[k] = v;
  }
}

function glslType(v) {
  if (typeof v === 'number') return 'float';
  if (typeof v === 'boolean') return 'bool';
  if (v?.isColor || v?.isVector3) return 'vec3';
  if (v?.isVector2) return 'vec2';
  if (v?.isVector4) return 'vec4';
  if (v?.isMatrix3) return 'mat3';
  if (v?.isMatrix4) return 'mat4';
  if (v?.isData3DTexture) return 'sampler3D';
  if (v?.isTexture || v === null) return 'sampler2D';
  return null;
}
function declareUniforms() {
  const out = [];
  for (const [k, u] of Object.entries(surfaceUniforms)) {
    const v = u.value;
    if (Array.isArray(v)) { const t = glslType(v[0]); if (t) out.push(`uniform ${t} ${k}[${v.length}];`); continue; }
    const t = glslType(v); if (t) out.push(`uniform ${t} ${k};`); else console.warn('[surface] cannot declare', k);
  }
  return out.join('\n');
}

export const LIB = /* glsl */`
vec3 l_mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 l_mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 l_perm(vec4 x){ return l_mod289(((x * 34.0) + 10.0) * x); }
float l_snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0); const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy)); vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz); vec3 l = 1.0 - g; vec3 i1 = min(g.xyz, l.zxy); vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx; vec3 x2 = x0 - i2 + C.yyy; vec3 x3 = x0 - D.yyy;
  i = l_mod289(i);
  vec4 p = l_perm(l_perm(l_perm(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857; vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z); vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy; vec4 y = y_ * ns.x + ns.yyyy; vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy); vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0; vec4 s1 = floor(b1) * 2.0 + 1.0; vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy; vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x); vec3 p1 = vec3(a0.zw, h.y); vec3 p2 = vec3(a1.xy, h.z); vec3 p3 = vec3(a1.zw, h.w);
  vec4 nr = 1.79284291400159 - 0.85373472095314 * vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3));
  p0 *= nr.x; p1 *= nr.y; p2 *= nr.z; p3 *= nr.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0); m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float l_fbm(vec3 p){ float s = 0.0; float a = 0.5; for (int i = 0; i < 3; i++) { s += a * l_snoise(p); p = p * 2.07 + 11.3; a *= 0.5; } return s; }
vec3 l_hash33(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
// sweep helpers: s = 0..1 progress of a front moving from zA to zB
float l_passed(float s, float zA, float zB, float z, float w){ float zs = mix(zA, zB, s); return smoothstep(-w, w, (zs - z) * sign(zB - zA)); }
float l_band(float s, float zA, float zB, float z, float w){ float zs = mix(zA, zB, s); float d = (z - zs) / w; return exp(-d * d); }
// droplet normal perturbation (cellular), returns tangent-space-ish offset in world space
vec3 l_drops(vec3 p, vec3 n, float dens, float fill){
  vec3 q = p * dens; vec3 ci = floor(q); vec3 f = fract(q); vec3 t = vec3(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z)); vec3 h = l_hash33(ci + g);
    if (h.y > fill) continue;
    vec3 d = f - (g + h); d -= n * dot(d, n);
    float r = 0.14 + 0.2 * h.z; float dl = length(d);
    if (dl < r) t += d / r * 0.75 * smoothstep(r, r * 0.55, dl);
  }
  return t;
}
float l_hex(vec2 uv){ vec2 r = vec2(1.0, 1.7320508); vec2 h = r * 0.5; vec2 a = mod(uv, r) - h; vec2 b = mod(uv - h, r) - h; vec2 g = dot(a, a) < dot(b, b) ? a : b; g = abs(g); float d = max(dot(g, normalize(r)), g.x); return smoothstep(0.40, 0.48, d); }
`;

const CONTRACT = /* glsl */`
float m_aged = 0.0; float m_dirt = 0.0; float m_clean = 0.0; float m_foam = 0.0; float m_wet = 0.0;
float m_haze = 0.0; float m_polished = 0.0; float m_film = 0.0; vec3 m_dirtCol = vec3(0.5);
`;
const PRELUDE = /* glsl */`
vec3 P = vWPos; vec3 Nw = normalize(vWNrm); vec3 Po = vOPos;
float zA = uZRange.x - 0.8; float zB = uZRange.y + 0.8;
float n1 = l_fbm(P * 1.6);
float n2 = l_snoise(P * 11.0);
`;

const code = (kind, phase) => LAYERS.map((L) => {
  const a = L.hooks?.['*']?.[phase] || ''; const b = L.hooks?.[kind]?.[phase] || '';
  return a || b ? `// --- ${L.id}.${phase}\n{\n${a}\n${b}\n}` : '';
}).filter(Boolean).join('\n');
// masks/color must be able to declare values used later -> no extra scope for those two phases
const codeOpen = (kind, phase) => LAYERS.map((L) => [L.hooks?.['*']?.[phase], L.hooks?.[kind]?.[phase]].filter(Boolean).map((s) => `// --- ${L.id}.${phase}\n${s}`).join('\n')).filter(Boolean).join('\n');
const hasHooks = (kind) => kind === 'paint' || LAYERS.some((L) => L.hooks?.[kind] || L.hooks?.['*']);
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

export function patchSurface(mat, kind) {
  if (!mat || !KINDS.includes(kind) || !hasHooks(kind) || mat.userData.lumenSurface) return mat;
  const def = `#define K_${kind.toUpperCase()}\n`;
  const pars = LAYERS.map((L) => L.pars || '').join('\n');
  const vpars = LAYERS.map((L) => L.vpars || '').join('\n');
  const vcode = code(kind, 'vertex');
  const frag = {}; for (const ph of FRAG_PHASES) frag[ph] = ph === 'masks' || ph === 'color' ? codeOpen(kind, ph) : code(kind, ph);
  const all = Object.values(frag).join('\n'); // [C-wash] n1 (fbm) / n2 only where a hook reads them: ~0.1 s compile per program
  const pre = PRELUDE.replace('float n1 = l_fbm(P * 1.6);', /\bn1\b/.test(all) ? 'float n1 = l_fbm(P * 1.6);' : 'float n1 = 0.0;') // [C-wash]
    .replace('float n2 = l_snoise(P * 11.0);', /\bn2\b/.test(all) ? 'float n2 = l_snoise(P * 11.0);' : 'float n2 = 0.0;'); // [C-wash]
  const key = `lumen-surf-${kind}-${hash(pars + vpars + vcode + JSON.stringify(frag) + Object.keys(surfaceUniforms).join())}`;
  mat.userData.lumenSurface = kind;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    Object.assign(shader.uniforms, surfaceUniforms);
    const decl = declareUniforms();
    shader.vertexShader = def + shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nvarying vec3 vOPos;\n${decl}\n${vcode || vpars ? LIB + vpars : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vcode}`)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);\nvOPos = transformed;');
    shader.fragmentShader = def + shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nvarying vec3 vOPos;\n${decl}\n${LIB}\n${CONTRACT}\n${pars}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${pre}\n${frag.masks}\n${frag.color}`) // [C-wash] pre = PRELUDE without unused noise
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${frag.roughness}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${frag.metalness}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${frag.normal}`)
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>\n#ifdef USE_CLEARCOAT\n${frag.clearcoatNormal}\n#endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${frag.emissive}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${frag.lights}\n#if defined( K_PAINT ) && defined( USE_CLEARCOAT )\n  material.clearcoatRoughness = clamp(material.clearcoatRoughness, 0.03, 1.0);\n#endif`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${frag.lightsMaps}`)
      .replace('#include <opaque_fragment>', `${frag.final}\n#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => key;
  mat.needsUpdate = true;
  return mat;
}

export function setSurfaceTier(tier) {
  surfaceUniforms.uDropQ.value = tier === 'low' ? 0 : 1;
  surfaceUniforms.uTier.value = tier === 'low' ? 0 : tier === 'medium' ? 1 : 2;
  for (const L of LAYERS) L.setup?.(surfaceUniforms, { tier });
}

export function setSurfaceCar(info) {
  const U = surfaceUniforms;
  U.uZRange.value.set(info.zMin, info.zMax);
  U.uCarSize.value.set(info.half.x * 2, info.height, info.half.z * 2);
  info.wheels.forEach((w, i) => U.uWheelsXZ.value[i]?.set(w.x, w.z));
  if (info.wheelR) U.uWheelR.value = info.wheelR;
}

export function updateSurface(S, time) {
  surfaceUniforms.uTime.value = time;
  for (const L of LAYERS) L.update?.(S, surfaceUniforms, time);
}
