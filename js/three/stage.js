// LUMEN stage (owner: Agent A · render): renderer, studio env, floor, car, gate, post + feature systems.
// Everything is driven by update(dt, time, p). Feature code lives in js/features/<id>/ (see docs/AGENTS.md).
//
// Render pipeline (A-render):
//   scene  -> rtScene   internal res = canvas * scale (supersampled on high), HalfFloat, MSAA T.msaa
//   bloom  -> rtBloomIn fixed ~900px-high Karis prefilter -> UnrealBloom mips (look independent of resolution)
//   grade  -> rtGrade   scene + bloom -> tone map (AgX | ?tm=neutral|aces) -> sRGB, internal res
//   final  -> canvas    native canvas res (dpr up to 2): resample + AMD CAS sharpening + edge CA + vignette + grain
//                       + VHS rewind (uRew) + fade (uFade)
// Adaptive quality: GPU time (EXT_disjoint_timer_query_webgl2) -> render-scale ladder with hysteresis.
// Still-frame refinement: when the scroll rests, the flavour motion (handheld drift, env rotation) eases to a stop and
//   every frame adds one sub-pixel-jittered sample (Halton 2,3) to a history buffer (neighbourhood-clamped, so moving
//   dust / flicker never ghosts) -> after ~0.4 s the frame is a ~24x supersampled still. Any scroll resets instantly.
// Handles for other agents: stage.bloom.{strength, threshold, radius, enabled} (UnrealBloomPass fields, live),
//   stage.post.{sharp, grain, ca, vignette, exposure, fade}, stage.refine.on (false = no accumulation).
// URL: ?rs=<internal px per css px> ?ss=<max supersample> ?msaa=0|2|4|8 ?sharp=0..1 ?grain= ?ca=<px> ?tm=agx|neutral|aces
//      ?bloom=<strength> ?refine=0 ?ao=0
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { loadCar } from './car.js';
import { surfaceUniforms, updateSurface, setSurfaceCar } from './surface.js';
import { SYSTEMS } from '../features/registry.js';
import { SEGMENTS, uOf } from '../timeline.js';
import { LightGate } from './gate.js';
import { fxUniforms } from './fx.js';
import { Director, quantizeReduced } from './director.js';
import { CameraRig } from './rig.js';

// maxDpr: canvas pixel-ratio cap (canvas is always native up to this) · ss: max supersampling of the internal render
// budget: max internal pixels · reflector: max floor-reflection width (0 = no reflector) · reflScale: of internal res
export const TIERS = {
  high: { maxDpr: 2, ss: 1.5, budget: 7.6e6, msaa: 4, reflector: 2048, reflScale: 0.5, dust: 700, bloom: 1, env: 512, bloomH: 900, sharp: 0.5 },
  medium: { maxDpr: 2, ss: 1.0, budget: 2.4e6, msaa: 4, reflector: 1024, reflScale: 0.4, dust: 400, bloom: 1, env: 256, bloomH: 720, sharp: 0.55 },
  low: { maxDpr: 2, ss: 1.0, budget: 0.85e6, msaa: 2, reflector: 0, reflScale: 0, dust: 220, bloom: 0.8, env: 256, bloomH: 560, sharp: 0.6 },
};
const Q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
const qnum = (k) => { const v = Q.get(k); if (v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const QSTEPS = [1, 0.88, 0.77, 0.67, 0.58, 0.5]; // adaptive render-scale ladder (multiplies the tier scale)

export function detectTier(params) {
  const q = params.get('tier');
  if (TIERS[q]) return q;
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (coarse || Math.min(screen.width, screen.height) < 600) return 'low';
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch (e) { /* ignore */ }
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (/intel|uhd|iris|mali|adreno|apple gpu/i.test(gpu) && !/arc/i.test(gpu)) return 'medium';
  if ((navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4) return 'medium';
  return 'high';
}

const lin = (hex) => new THREE.Color(hex);

// ---------- studio environment (IBL) ----------
// Analytic softboxes on a shader sphere: every emitter is a ray/plane hit + rounded-rect SDF with fwidth AA, so the
// reflections keep razor edges at any PMREM size (no aliased plane meshes, no PMREM pre-blur).
const ENV_FS = /* glsl */`
varying vec3 vD;
float sbox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
// emitter panel: q = hit point, c = centre, hs = half size, r = corner radius, fall = fabric hot-spot falloff
float panel(vec2 q, vec2 c, vec2 hs, float r, float fall){
  vec2 p = q - c; float s = sbox(p, hs - r) - r;
  float aa = max(fwidth(s) * 0.7, 1e-4);
  vec2 u = p / hs;
  return clamp(0.5 - s / aa, 0.0, 1.0) * (1.0 - fall * 0.5 * dot(u * u, vec2(1.0)));
}
void main(){
  vec3 d = normalize(vD); float h = d.y;
  vec3 c = mix(vec3(0.003, 0.0033, 0.004), vec3(0.02, 0.021, 0.024), smoothstep(-0.1, 0.75, h));
  c += vec3(0.05, 0.048, 0.045) * exp(-abs(h - 0.03) * 22.0);
  if (h > 0.02) {
    vec2 q = d.xz * (5.5 / h);                                        // overhead strips (y = 5.5)
    c += K_STRIP * vec3(6.0) * (panel(q, vec2(-1.7, 0.0), vec2(0.45, 6.5), 0.06, 0.18) + panel(q, vec2(1.7, 0.0), vec2(0.45, 6.5), 0.06, 0.18));
    vec2 q2 = d.xz * (8.0 / h);                                       // diffuse ceiling (y = 8)
    c += K_CEIL * vec3(0.82, 0.855, 0.93) * 0.45 * panel(q2, vec2(0.0), vec2(3.5, 5.5), 0.4, 0.6);
  }
  float ax = abs(d.x);
  if (ax > 0.02) {
    vec2 q = vec2(d.z, d.y) * (7.5 / ax);                             // side softboxes (x = +-7.5)
    c += K_SIDE * vec3(1.5) * panel(q, vec2(0.0, 2.3), vec2(5.5, 1.1), 0.12, 0.35);
    c += K_ACC * vec3(2.6) * (panel(q, vec2(-6.4, 1.7), vec2(0.1, 1.2), 0.04, 0.0) + panel(q, vec2(6.4, 1.7), vec2(0.1, 1.2), 0.04, 0.0)); // vertical accents
    vec2 qh = vec2(d.z, d.y) * (9.0 / ax);                            // horizon lines (x = +-9)
    c += K_HOR * vec3(3.2) * panel(qh, vec2(0.0, 1.15), vec2(8.0, 0.06), 0.0, 0.0);
  }
  if (d.z < -0.02) { vec2 q = d.xy * (10.0 / -d.z); c += K_RIM * vec3(1.0, 0.76, 0.52) * 1.8 * panel(q, vec2(0.0, 2.2), vec2(3.0, 1.5), 0.15, 0.3); } // warm rim
  if (d.z > 0.02) { vec2 q = d.xy * (10.0 / d.z); c += K_KICK * vec3(0.62, 0.77, 1.0) * 0.7 * panel(q, vec2(0.0, 0.9), vec2(2.5, 0.7), 0.15, 0.3); }    // cool kicker
  gl_FragColor = vec4(c, 1.0);
}`;

// QA: ?envoff=side,ceil,strip,acc,hor,rim,kick switches single env emitters off (find which one a reflection is)
const ENV_OFF = (Q.get('envoff') || '').split(',');
const ENV_DEFS = ['STRIP', 'CEIL', 'SIDE', 'ACC', 'HOR', 'RIM', 'KICK'].map((k) => `#define K_${k} ${ENV_OFF.includes(k.toLowerCase()) ? '0.0' : '1.0'}\n`).join('');
function buildEnvironment(renderer, extras = [], size = 256) {
  const env = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(40, 64, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: ENV_DEFS + ENV_FS,
  }));
  sky.renderOrder = -1; env.add(sky);
  for (const o of extras) env.add(o); // feature emitters (e.g. neon sign) that should show up in car reflections
  const pm = new THREE.PMREMGenerator(renderer);
  const setSize = pm._setSize; // r170 hardcodes 256 in fromScene -> sharper cube on high tier
  if (typeof setSize === 'function') pm._setSize = () => setSize.call(pm, size);
  const rt = pm.fromScene(env, 0);
  pm.dispose();
  for (const o of extras) env.remove(o);
  sky.geometry.dispose(); sky.material.dispose();
  return rt.texture;
}

// ---------- floor ----------
const FLOOR_VS = /* glsl */`
uniform mat4 textureMatrix;
varying vec4 vUvR; varying vec3 vW;
void main(){
  vUvR = textureMatrix * vec4(position, 1.0);
  vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FLOOR_FS = /* glsl */`
uniform vec3 color;
uniform sampler2D tDiffuse;
uniform vec3 uBase, uHorizon, uGateCol, uHeadCol;
uniform vec2 uCarHalf, uTexel, uHeadXZ;
uniform vec2 uWheels[4];
uniform float uGateZ, uGatePow, uGateHalfW, uHead, uEnv, uReflect, uAO;
uniform sampler2D tAO; uniform vec2 uAOHalf;
varying vec4 vUvR; varying vec3 vW;
float sdRound(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
#ifndef NO_REFLECT
// cubic B-spline reconstruction from 4 bilinear taps of one mip level: smooth blur, no mip blocks / diamonds
vec3 bsp(vec2 uv, float lod){
  vec2 ts = uTexel * exp2(lod);
  vec2 st = uv / ts - 0.5; vec2 i = floor(st); vec2 f = st - i;
  vec2 f2 = f * f; vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0; vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0; vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1; vec2 g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) * ts; vec2 p1 = (i + 1.5 + w3 / g1) * ts;
  return g0.y * (g0.x * textureLod(tDiffuse, p0, lod).rgb + g1.x * textureLod(tDiffuse, vec2(p1.x, p0.y), lod).rgb)
       + g1.y * (g0.x * textureLod(tDiffuse, vec2(p0.x, p1.y), lod).rgb + g1.x * textureLod(tDiffuse, p1, lod).rgb);
}
#endif
void main(){
  vec2 xz = vW.xz;
  float dist = length(xz * vec2(1.0, 0.8));
  vec3 V = normalize(cameraPosition - vW);
  float fres = 0.05 + 0.95 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
  vec2 pq = xz * vec2(0.30, 0.19);
  float pool = exp(-dot(pq, pq));
  vec3 col = uBase * (0.16 + 0.84 * pool) * uEnv;
  float sd = sdRound(xz, uCarHalf, 0.45);
  float occ;
  if (uAO > 0.0) { // ray-traced contact AO baked from the car geometry (tools/blender/A-bake-ao.py)
    vec2 auv = xz / (2.0 * uAOHalf) + 0.5;
    vec2 ae = smoothstep(vec2(0.0), vec2(0.1), auv) * smoothstep(vec2(0.0), vec2(0.1), 1.0 - auv);
    float a = texture2D(tAO, clamp(auv, 0.0, 1.0)).r * ae.x * ae.y;
    occ = 1.0 - min(a * uAO, 0.96);
  } else {         // analytic fallback
    occ = mix(0.08, 1.0, smoothstep(-0.35, 1.1, sd));
    for (int i = 0; i < 4; i++) { vec2 d = (xz - uWheels[i]) * vec2(3.4, 2.3); occ *= 1.0 - 0.75 * exp(-dot(d, d)); }
  }
#ifndef NO_REFLECT
  vec2 uv = vUvR.xy / vUvR.w;
  // contact-sharp, blurrier with distance from the car (polished epoxy look)
  float rough = smoothstep(0.1, 6.0, sd + 0.6);
  float lod = 0.55 + 4.2 * rough;
  float l0 = floor(lod);
  vec3 r = mix(bsp(uv, l0), bsp(uv, l0 + 1.0), lod - l0);
  col += r * uReflect * mix(0.3, 1.0, fres) * mix(0.6, 1.0, occ);
#endif
  col *= occ;
  float gz = vW.z - uGateZ;
  float gx = smoothstep(uGateHalfW + 0.9, uGateHalfW - 0.2, abs(vW.x));
  col += uGateCol * uGatePow * (exp(-gz * gz / 0.015) * 0.8 + exp(-gz * gz / 0.7) * 0.1) * gx;
  vec2 hp = vec2(abs(vW.x) - uHeadXZ.x * 1.25, vW.z - (uHeadXZ.y + 2.7));
  float hpool = exp(-(hp.x * hp.x) / 0.6 - (hp.y * hp.y) / 4.5) * smoothstep(uHeadXZ.y - 0.3, uHeadXZ.y + 0.6, vW.z);
  col += uHeadCol * uHead * hpool * 0.5;
  gl_FragColor = vec4(col, smoothstep(15.0, 6.5, dist));
}`;

const BACKDROP_FS = /* glsl */`
uniform vec3 uTop, uHorizon, uGlow; uniform float uEnv;
varying vec3 vD;
void main(){
  vec3 d = normalize(vD); float h = d.y;
  vec3 c = mix(uHorizon, uTop, smoothstep(0.0, 0.5, h));
  c += uGlow * exp(-abs(h) * 7.0) * 0.35;
  c += uGlow * pow(max(dot(d, normalize(vec3(-0.45, 0.1, -1.0))), 0.0), 5.0);
  gl_FragColor = vec4(c * uEnv, 1.0);
}`;

// ---------- post ----------
const QUAD_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// bloom prefilter: 4 bilinear taps (box over the footprint) + Karis average -> no shimmering sparkles in the glow
const DOWN_FS = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uOff; varying vec2 vUv;
vec3 kw(vec3 c, inout float ws){ float w = 1.0 / (1.0 + max(max(c.r, c.g), c.b) * 0.35); ws += w; return c * w; }
void main(){
  float ws = 0.0;
  vec3 c = kw(texture2D(tSrc, vUv + vec2(-uOff.x, -uOff.y)).rgb, ws) + kw(texture2D(tSrc, vUv + vec2(uOff.x, -uOff.y)).rgb, ws)
         + kw(texture2D(tSrc, vUv + vec2(-uOff.x, uOff.y)).rgb, ws) + kw(texture2D(tSrc, vUv + uOff).rgb, ws);
  gl_FragColor = vec4(c / ws, 1.0);
}`;

const GRADE_FS = /* glsl */`
#include <tonemapping_pars_fragment>
uniform sampler2D tScene, tBloom; uniform float uBloom; varying vec2 vUv;
void main(){
  vec3 c = texture2D(tScene, vUv).rgb + uBloom * texture2D(tBloom, vUv).rgb;
#if defined(TM_AGX)
  c = AgXToneMapping(c);
#elif defined(TM_NEUTRAL)
  c = NeutralToneMapping(c);
#elif defined(TM_ACES)
  c = ACESFilmicToneMapping(c);
#else
  c = clamp(c * toneMappingExposure, 0.0, 1.0);
#endif
  gl_FragColor = sRGBTransferOETF(vec4(c, 1.0));
}`;

// final: resample internal -> canvas + Contrast Adaptive Sharpening (AMD FidelityFX CAS, MIT) + lens/film finish
const FINAL_FS = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uPx, uSrcPx, uRes;
uniform float uTime, uGrain, uVig, uCA, uFade, uRew, uSharp;
varying vec2 vUv;
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 T(vec2 uv){ return texture2D(tSrc, uv).rgb; }
void main(){
  vec2 uv = vUv;
  if (uRew > 0.001) {
    float band = h12(vec2(floor(uv.y * 140.0), floor(uTime * 24.0)));
    float roll = smoothstep(0.035, 0.0, abs(fract(uv.y - uTime * 0.45) - 0.5) - 0.42);
    uv.x += (band - 0.5) * 0.0035 * uRew + roll * 0.006 * uRew * (band - 0.3);
  }
  vec2 px = uPx;
#ifdef DOWNSAMPLE
  // centre: 4 bilinear taps = box filter over the canvas-pixel footprint in the supersampled source
  vec3 e = 0.25 * (T(uv - uSrcPx) + T(uv + vec2(uSrcPx.x, -uSrcPx.y)) + T(uv + vec2(-uSrcPx.x, uSrcPx.y)) + T(uv + uSrcPx));
#else
  vec3 e = T(uv);
#endif
  vec3 col = e;
#ifdef SHARPEN
  vec3 a = T(uv - px), b = T(uv + vec2(0.0, -px.y)), c = T(uv + vec2(px.x, -px.y));
  vec3 d = T(uv + vec2(-px.x, 0.0)), f = T(uv + vec2(px.x, 0.0));
  vec3 g = T(uv + vec2(-px.x, px.y)), h = T(uv + vec2(0.0, px.y)), i = T(uv + px);
  vec3 mn = min(min(min(d, e), min(f, b)), h); vec3 mn2 = min(mn, min(min(a, c), min(g, i))); mn += mn2;
  vec3 mx = max(max(max(d, e), max(f, b)), h); vec3 mx2 = max(mx, max(max(a, c), max(g, i))); mx += mx2;
  vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
  vec3 w = amp * (-1.0 / mix(8.0, 5.0, clamp(uSharp, 0.0, 1.0)));
  col = clamp(((b + d + f + h) * w + e) / (1.0 + 4.0 * w), 0.0, 1.0);
#endif
  // lateral chromatic aberration: ~uCA px at the frame corners only (rewind: strong VHS split)
  vec2 dd = uv - 0.5; float r2 = dot(dd, dd);
  vec2 off = dd * r2 * 4.0 * uCA * px + uRew * (dd * r2 * 0.108 + vec2(0.0012, 0.0));
  if (dot(off / px, off / px) > 0.04) { col.r += T(uv + off).r - e.r; col.b += T(uv - off).b - e.b; }
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(l) * vec3(0.92, 0.98, 1.08), 0.35 * uRew);
  col *= 1.0 - 0.06 * uRew * (0.5 + 0.5 * sin(uv.y * uRes.y * 1.4));
  col *= 1.0 - uVig * smoothstep(0.2, 0.95, length(dd * vec2(uRes.x / uRes.y, 1.0)));
  // fine film grain at native pixels (also dithers 8-bit gradients)
  float n = h12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) + h12(gl_FragCoord.xy * 1.37 - fract(uTime * 3.17) * 211.0) - 1.0;
  col += n * max(uGrain, 0.0025) * (1.0 - 0.6 * dot(col, vec3(0.299, 0.587, 0.114)));
  gl_FragColor = vec4(col * uFade, 1.0);
}`;

// still-frame accumulation: history clamped to the current 3x3 neighbourhood, then blended (uAlpha = 1/n, floored)
const ACC_FS = /* glsl */`
uniform sampler2D tCur, tHist; uniform vec2 uPx; uniform float uAlpha; varying vec2 vUv;
void main(){
  vec3 c = texture2D(tCur, vUv).rgb; vec3 mn = c; vec3 mx = c;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    if (x == 0 && y == 0) continue;
    vec3 s = texture2D(tCur, vUv + vec2(float(x), float(y)) * uPx).rgb; mn = min(mn, s); mx = max(mx, s);
  }
  vec3 h = clamp(texture2D(tHist, vUv).rgb, mn, mx);
  gl_FragColor = vec4(mix(h, c, uAlpha), 1.0);
}`;
const halton = (i, b) => { let f = 1; let r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

// UnrealBloomPass without the final full-res blend: the grade pass adds its mip-0 composite (cheaper, no MSAA writes)
class LumenBloom extends UnrealBloomPass {
  get texture() { return this.renderTargetsHorizontal[0].texture; }
  render(renderer, writeBuffer, readBuffer) {
    renderer.getClearColor(this._oldClearColor); this.oldClearAlpha = renderer.getClearAlpha();
    const oldAutoClear = renderer.autoClear; renderer.autoClear = false; renderer.setClearColor(this.clearColor, 0);
    this.highPassUniforms.tDiffuse.value = readBuffer.texture;
    this.highPassUniforms.luminosityThreshold.value = this.threshold;
    this.fsQuad.material = this.materialHighPassFilter;
    renderer.setRenderTarget(this.renderTargetBright); renderer.clear(); this.fsQuad.render(renderer);
    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const m = this.separableBlurMaterials[i]; this.fsQuad.material = m;
      m.uniforms.colorTexture.value = input.texture; m.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
      renderer.setRenderTarget(this.renderTargetsHorizontal[i]); renderer.clear(); this.fsQuad.render(renderer);
      m.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture; m.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
      renderer.setRenderTarget(this.renderTargetsVertical[i]); renderer.clear(); this.fsQuad.render(renderer);
      input = this.renderTargetsVertical[i];
    }
    this.fsQuad.material = this.compositeMaterial;
    this.compositeMaterial.uniforms.bloomStrength.value = this.strength;
    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
    this.compositeMaterial.uniforms.bloomTintColors.value = this.bloomTintColors;
    renderer.setRenderTarget(this.renderTargetsHorizontal[0]); renderer.clear(); this.fsQuad.render(renderer);
    renderer.setClearColor(this._oldClearColor, this.oldClearAlpha); renderer.autoClear = oldAutoClear;
  }
}

const rtOpts = (o) => ({ depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...o });

export class Stage {
  constructor(canvas, { cfg = {}, tier = 'high', reduced = false, qa = false, modelUrl } = {}) {
    this.canvas = canvas; this.cfg = cfg; this.tierName = tier; this.T = { ...TIERS[tier] };
    const T = this.T;
    const msaa = qnum('msaa'); if (msaa !== null) T.msaa = Math.max(0, Math.min(8, Math.round(msaa)));
    const ss = qnum('ss'); if (ss !== null) T.ss = Math.max(0.25, Math.min(2, ss));
    this.rsOverride = qnum('rs');
    this.reduced = reduced; this.qa = qa; this.immediate = reduced || qa;
    this.modelUrl = modelUrl || 'assets/models/maserati-mobile/scene.glb.gz';
    this.budget = T.budget; this.intro = 1; this.ready = false;
    this.frameMs = 16; this.fps = 60; this.downgrades = 0;
    this.qi = 0; this.gpuMs = 0; this.gpuAvg = 0; this.adapt = { n: 0, gpu: 0, dt: 0, t: 0, ups: 0, lastChange: 0, dts: [] };
    // still-frame refinement state (see header); life = speed of the flavour clock lifeT (1 moving .. 0 settled)
    this.refine = { on: qnum('refine') !== 0, n: 0, maxN: 24, still: 0, life: 1, lifeT: 0, lastP: null, refW: new Float64Array(16), refP: new Float64Array(16), hist: null, src: null };
  }

  async init(onProgress = () => {}) {
    const T = this.T; const theme = this.cfg.theme || {};
    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 required');
    T.msaa = Math.min(T.msaa, renderer.capabilities.maxSamples || 4);
    const tm = Q.get('tm');
    renderer.toneMapping = tm === 'aces' ? THREE.ACESFilmicToneMapping : tm === 'neutral' ? THREE.NeutralToneMapping : THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.info.autoReset = false;
    renderer.setClearColor(lin(theme.bg || '#050608'), 1);

    const scene = this.scene = new THREE.Scene();
    const camera = this.camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.05, 120);
    camera.layers.enable(1);
    this.rig = new CameraRig(camera);
    onProgress(0.02);

    this.envExtras = []; this.envDirty = false;
    this.envTex = buildEnvironment(renderer, [], qnum('envsize') || T.env);

    // backdrop
    this.backdropU = { uTop: { value: lin('#030405') }, uHorizon: { value: new THREE.Color(0.0062, 0.0066, 0.0076) }, uGlow: { value: new THREE.Color(0.016, 0.0135, 0.011) }, uEnv: { value: 1 } };
    const backdrop = new THREE.Mesh(new THREE.SphereGeometry(45, 48, 24), new THREE.ShaderMaterial({
      uniforms: this.backdropU, side: THREE.BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: BACKDROP_FS,
    }));
    backdrop.renderOrder = -10; backdrop.frustumCulled = false; scene.add(backdrop);

    // car
    const car = this.car = await loadCar({ url: this.modelUrl, resourcePath: 'assets/models/maserati-original/', cfg: { paint: theme.paint, paintMetalness: theme.paintMetalness, paintRoughness: theme.paintRoughness }, tier: this.tierName, anisotropy: renderer.capabilities.getMaxAnisotropy(), onProgress: (f) => onProgress(0.03 + f * 0.82) });
    for (const e of car.mats) { e.mat.envMap = this.envTex; e.mat.needsUpdate = true; }
    scene.add(car.group);
    const info = car.info;
    setSurfaceCar(info);
    this.director = new Director(info);

    // floor
    this.floorU = {
      uBase: { value: new THREE.Color(0.016, 0.0165, 0.018) }, uHorizon: { value: this.backdropU.uHorizon.value },
      uGateCol: { value: new THREE.Color() }, uHeadCol: { value: new THREE.Color(1.0, 0.93, 0.82) },
      uCarHalf: { value: new THREE.Vector2(info.half.x - 0.12, info.half.z - 0.3) }, uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 640) },
      uHeadXZ: { value: new THREE.Vector2(Math.abs(info.headR.x), info.headR.z) },
      uWheels: { value: info.wheels.map((w) => new THREE.Vector2(w.x, w.z)) },
      uGateZ: { value: 0 }, uGatePow: { value: 0 }, uGateHalfW: { value: info.half.x + 0.45 }, uHead: { value: 0 }, uEnv: { value: 1 }, uReflect: { value: 0.42 },
      tAO: { value: null }, uAO: { value: 0 }, uAOHalf: { value: new THREE.Vector2(2.4, 3.6) }, // baked floor AO (0 = analytic)
    };
    await this.loadFloorAO();
    const floorGeo = new THREE.PlaneGeometry(90, 90);
    if (T.reflector) {
      const shader = { name: 'LumenFloor', uniforms: { color: { value: new THREE.Color(0xffffff) }, tDiffuse: { value: null }, textureMatrix: { value: new THREE.Matrix4() } }, vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS };
      const floor = this.floor = new Reflector(floorGeo, { shader, textureWidth: 512, textureHeight: 256, clipBias: 0.003, multisample: Math.min(4, T.msaa) });
      Object.assign(floor.material.uniforms, this.floorU);
      floor.camera.layers.set(0);
      const tex = floor.getRenderTarget().texture; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
    } else {
      this.floor = new THREE.Mesh(floorGeo, new THREE.ShaderMaterial({
        uniforms: { ...this.floorU, color: { value: new THREE.Color(0xffffff) }, tDiffuse: { value: null }, textureMatrix: { value: new THREE.Matrix4() } },
        vertexShader: FLOOR_VS, fragmentShader: '#define NO_REFLECT\n' + FLOOR_FS,
      }));
    }
    this.floor.rotation.x = -Math.PI / 2; this.floor.renderOrder = -5;
    this.floor.material.transparent = true; this.floor.material.depthWrite = false;
    scene.add(this.floor);

    // light gate (shared by chapters through S.gate)
    this.gate = new LightGate(scene, { width: info.half.x * 2 + 0.9, height: info.height + 0.5 });
    fxUniforms.uGateHalfW.value = info.half.x + 0.45;
    fxUniforms.uHeadPos.value.set(Math.abs(info.headR.x), info.headR.y, info.headR.z);

    this.initPost();

    // feature systems (js/features/<id>/system.js): tools, particles, lights, neon ...
    this.ctx = {
      THREE, stage: this, scene, camera, renderer, car, info, tier: this.tierName, T, cfg: this.cfg, envTex: this.envTex,
      U: surfaceUniforms, fxU: fxUniforms, floorU: this.floorU, reduced: this.reduced,
      addEnvObject: (o) => { this.envExtras.push(o); this.envDirty = true; },
      asset: (path) => new URL(path, document.baseURI).href,
    };
    this.systems = [];
    for (const sys of SYSTEMS) {
      if (!sys) continue;
      try { await sys.init?.(this.ctx); this.systems.push(sys); } catch (e) { console.error(`[stage] system ${sys.id} failed`, e); }
    }
    const frame = this.frame = { dt: 0, time: 0, p: 0, S: null, intro: 1, camera, aspect: 1.6, reduced: this.reduced };
    frame.local = (id) => { const u = uOf(frame.p, id); const [a, b] = SEGMENTS[id]; return { u, t: Math.min(1, Math.max(0, u)), active: frame.p >= a && frame.p < b }; };

    this.resize();
    onProgress(0.9);
    // warm-up: compile with every effect visible
    this.gate.group.visible = true;
    for (const s of this.systems) { try { s.warmup?.(); } catch (e) { console.error(`[stage] warmup ${s.id}`, e); } }
    // [B-dirt] compile the variants the RenderPass actually draws (linear HDR target, no tone mapping). Against the
    // canvas three.js builds sRGB+tonemapped programs nobody uses and the real ones were then compiled synchronously [B-dirt]
    // inside the first composer.render() -> every car material compiled twice, the second time serially. [B-dirt]
    renderer.setRenderTarget(this.rtScene); // [B-dirt] (integrator: A-render replaced the EffectComposer -> the scene RT is this.rtScene)
    try { await renderer.compileAsync(scene, camera); } catch (e) { console.warn('[stage] compileAsync', e); }
    renderer.setRenderTarget(null); // [B-dirt]
    this.update(0, 0, 0, 0);
    renderer.info.reset(); this.renderFrame();
    onProgress(1);
    this.ready = true;
    return this;
  }

  // baked contact AO under the car: assets/env/A-floor-ao.png (grey, row 0 = z min, x in +-2.4, z in +-3.6 m)
  async loadFloorAO() {
    const k = qnum('ao'); if (k === 0) return;
    try {
      const tex = await new THREE.TextureLoader().loadAsync('assets/env/A-floor-ao.png');
      tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
      this.floorU.tAO.value = tex; this.floorU.uAO.value = k !== null ? k : 1;
    } catch (e) { /* keep the analytic contact shadow */ }
  }

  initPost() {
    const T = this.T; const r = this.renderer;
    this.rtScene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: T.msaa, depthBuffer: true, stencilBuffer: false, generateMipmaps: false });
    this.rtScene.resolveDepthBuffer = false; // nobody samples scene depth -> skip the depth blit
    this.rtBloomIn = new THREE.WebGLRenderTarget(4, 4, rtOpts({ type: THREE.HalfFloatType }));
    this.rtGrade = new THREE.WebGLRenderTarget(4, 4, rtOpts({ type: THREE.UnsignedByteType }));
    const bs = qnum('bloom');
    this.bloom = new LumenBloom(new THREE.Vector2(256, 256), bs !== null ? bs : 0.42 * T.bloom, 0.5, 0.98);
    this.downMat = new THREE.ShaderMaterial({ name: 'LumenBloomPrefilter', uniforms: { tSrc: { value: null }, uOff: { value: new THREE.Vector2() } }, vertexShader: QUAD_VS, fragmentShader: DOWN_FS, depthTest: false, depthWrite: false, toneMapped: false });
    const tmDef = { [THREE.AgXToneMapping]: 'TM_AGX', [THREE.NeutralToneMapping]: 'TM_NEUTRAL', [THREE.ACESFilmicToneMapping]: 'TM_ACES' }[r.toneMapping];
    this.gradeMat = new THREE.ShaderMaterial({
      name: 'LumenGrade', defines: tmDef ? { [tmDef]: '' } : {},
      uniforms: { tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 1 }, toneMappingExposure: { value: 1 } },
      vertexShader: QUAD_VS, fragmentShader: GRADE_FS, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const sharp = qnum('sharp'); const grain = qnum('grain'); const ca = qnum('ca');
    this.finalMat = new THREE.ShaderMaterial({
      name: 'LumenFinal', defines: {},
      uniforms: {
        tSrc: { value: this.rtGrade.texture }, uPx: { value: new THREE.Vector2(1, 1) }, uSrcPx: { value: new THREE.Vector2(1, 1) }, uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 }, uGrain: { value: grain !== null ? grain : 0.014 }, uVig: { value: 0.34 }, uCA: { value: ca !== null ? ca : 1.1 },
        uFade: { value: 1 }, uRew: { value: 0 }, uSharp: { value: sharp !== null ? sharp : T.sharp },
      },
      vertexShader: QUAD_VS, fragmentShader: FINAL_FS, depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.accMat = new THREE.ShaderMaterial({ name: 'LumenRefine', uniforms: { tCur: { value: null }, tHist: { value: null }, uPx: { value: new THREE.Vector2() }, uAlpha: { value: 1 } }, vertexShader: QUAD_VS, fragmentShader: ACC_FS, depthTest: false, depthWrite: false, toneMapped: false });
    this.quad = new FullScreenQuad(null);
    this.finish = { uniforms: this.finalMat.uniforms, material: this.finalMat }; // backwards compatible handle
    const U = this.finalMat.uniforms; const self = this;
    // stage.post: live finishing controls (other agents / console): stage.post.sharp = 0.7
    this.post = {
      get sharp() { return U.uSharp.value; }, set sharp(v) { U.uSharp.value = v; self.syncPostDefines(); },
      get grain() { return U.uGrain.value; }, set grain(v) { U.uGrain.value = v; },
      get ca() { return U.uCA.value; }, set ca(v) { U.uCA.value = v; },
      get vignette() { return U.uVig.value; }, set vignette(v) { U.uVig.value = v; },
      get exposure() { return self.renderer.toneMappingExposure; }, set exposure(v) { self.renderer.toneMappingExposure = v; },
      get fade() { return U.uFade.value; }, set fade(v) { U.uFade.value = v; },
    };
    this.initGpuTimer();
  }

  syncPostDefines() {
    const d = this.finalMat.defines; const want = { SHARPEN: this.finalMat.uniforms.uSharp.value > 0.001, DOWNSAMPLE: (this.ssRatio || 1) > 1.08 };
    let changed = false;
    for (const [k, on] of Object.entries(want)) { if (on && !(k in d)) { d[k] = ''; changed = true; } else if (!on && k in d) { delete d[k]; changed = true; } }
    if (changed) this.finalMat.needsUpdate = true;
  }

  // internal render scale relative to the canvas (canvas = css px * min(devicePixelRatio, maxDpr))
  computeScale(w, h, cdpr) {
    const T = this.T; const cw = w * cdpr; const ch = h * cdpr;
    if (this.rsOverride) return Math.max(0.2, Math.min(3, this.rsOverride / cdpr));
    let s = Math.min(T.ss, Math.sqrt(this.budget / (cw * ch)));
    s *= QSTEPS[this.qi] || 1;
    return Math.max(0.35, s);
  }

  resize() {
    if (!this.renderer) return;
    const T = this.T;
    const w = Math.max(1, innerWidth); const h = Math.max(1, innerHeight);
    const cdpr = Math.min(window.devicePixelRatio || 1, T.maxDpr);
    const s = this.computeScale(w, h, cdpr);
    const cw = Math.max(1, Math.round(w * cdpr)); const ch = Math.max(1, Math.round(h * cdpr));
    const iw = Math.max(1, Math.round(cw * s)); const ih = Math.max(1, Math.round(ch * s));
    this.dpr = cdpr; this.rdpr = cdpr * s; this.ssRatio = s; this.iw = iw; this.ih = ih; this.cw = cw; this.ch = ch;
    this.renderer.setPixelRatio(cdpr); this.renderer.setSize(w, h, false);
    this.rtScene.setSize(iw, ih); this.rtGrade.setSize(iw, ih);
    this.refine.n = 0; if (this.refine.hist) for (const t of this.refine.hist) t.setSize(iw, ih);
    this.accMat.uniforms.uPx.value.set(1 / iw, 1 / ih);
    const bh = Math.min(T.bloomH, ih); const bw = Math.max(1, Math.round(bh * w / h));
    this.rtBloomIn.setSize(bw, bh); this.bloom.setSize(bw, bh);
    const rr = ih / bh; this.downMat.uniforms.uOff.value.set(0.25 * rr / iw, 0.25 * rr / ih);
    const U = this.finalMat.uniforms;
    U.uPx.value.set(1 / cw, 1 / ch); U.uSrcPx.value.set(0.3 * s / iw, 0.3 * s / ih); // centre-tap offsets ~ canvas-pixel footprint
    U.uRes.value.set(cw, ch);
    this.syncPostDefines();
    this.camera.aspect = w / h; this.rig.setSize(w, h); this.camera.updateProjectionMatrix();
    fxUniforms.uPixelRatio.value = this.rdpr * (h / 900);
    if (this.floor?.isMesh && T.reflector && this.floor.getRenderTarget) {
      const rw = Math.max(256, Math.min(T.reflector, Math.round(iw * T.reflScale))); const rh = Math.max(64, Math.round(rw * h / w));
      this.floor.getRenderTarget().setSize(rw, rh);
      this.floorU.uTexel.value.set(1 / rw, 1 / rh);
    }
    this.aspect = w / h;
    for (const s2 of this.systems || []) s2.resize?.(w, h, this.rdpr);
  }

  rebuildEnv() {
    const old = this.envTex;
    this.envTex = buildEnvironment(this.renderer, this.envExtras, qnum('envsize') || this.T.env);
    for (const e of this.car.mats) e.mat.envMap = this.envTex;
    if (this.ctx) this.ctx.envTex = this.envTex;
    old?.dispose(); this.envDirty = false;
  }

  setIntro(i) { this.intro = i; }

  update(dt, time, p) {
    const D = this.director; const S = D.statesAt(p);
    const pose = D.cameraAt(p, this.aspect || 1.6, this.reduced ? quantizeReduced : null);
    if (!this.reduced) D.applyIntro(this.intro, p); else S.env *= Math.min(1, this.intro * 1.5);
    S.intro = this.intro; // 0..1 preloader -> hero reveal (read by sound / systems)
    updateSurface(S, time);
    if (this.envDirty) this.rebuildEnv();
    // settle clock: the flavour motion slows to a stop ~1 s after the scroll rests and resumes smoothly on scroll
    const R = this.refine; const moving = R.lastP === null || Math.abs(p - R.lastP) > 1e-6; R.lastP = p;
    R.still = moving ? 0 : R.still + dt;
    const want = R.on && R.still > (this.immediate ? 0.12 : 0.3) ? 0 : 1;
    R.life = this.immediate ? want : R.life + (want - R.life) * (1 - Math.exp(-dt * (want ? 5 : 4)));
    if (!want && R.life < 0.01) R.life = 0;
    R.lifeT += dt * R.life;
    const rot = 0.25 * Math.sin(R.lifeT * 0.12) + 0.7 * p;
    for (const e of this.car.mats) { e.mat.envMapIntensity = e.env * S.env; if (e.mat.envMapRotation) e.mat.envMapRotation.y = rot; }
    this.finish.uniforms.uRew.value = this.reduced ? 0 : S.rewindFx;
    this.backdropU.uEnv.value = 0.25 + 0.75 * S.env;
    const g = S.gate;
    this.gate.update({ z: g.z, power: g.power, color: g.color, time });
    fxUniforms.uGateZ.value = g.z; fxUniforms.uGatePow.value = g.power; fxUniforms.uGateCol.value.copy(g.color);
    fxUniforms.uTime.value = time; fxUniforms.uHead.value = S.head; fxUniforms.uEnv.value = S.env;
    const F = this.floorU;
    F.uGateZ.value = g.z; F.uGatePow.value = g.power; F.uGateCol.value.copy(g.color); F.uHead.value = S.head; F.uEnv.value = 0.2 + 0.8 * S.env;
    this.rig.update(dt, pose, { immediate: this.immediate, time: R.lifeT });
    const f = this.frame;
    f.dt = dt; f.time = time; f.p = p; f.S = S; f.intro = this.intro; f.aspect = this.aspect || 1.6;
    for (const s of this.systems) s.update?.(f);
    this.finish.uniforms.uTime.value = time;
    this.state = S; this.p = p;
  }

  // true while the camera matches the reference pose of the running accumulation (<= ~1/4 px drift)
  refineStill() {
    const R = this.refine; const cam = this.camera;
    if (!R.on || R.life > 0 || !this.ready) return false;
    cam.updateMatrixWorld();
    const w = cam.matrixWorld.elements; const pr = cam.projectionMatrix.elements; let d = 0;
    for (let i = 0; i < 16; i++) d = Math.max(d, Math.abs(w[i] - R.refW[i]), Math.abs(pr[i] - R.refP[i]));
    if (R.n > 0 && d < 1e-4) return true;
    R.refW.set(w); R.refP.set(pr); R.n = 0;
    return true;
  }

  renderFrame(P = null) {
    const r = this.renderer; const q = this.quad; const run = P || ((n, f) => f());
    const fl = this.floor; const R = this.refine;
    const acc = !P && this.refineStill();
    if (!acc) R.n = 0;
    let jx = 0; let jy = 0; const pe = this.camera.projectionMatrix.elements;
    if (acc && R.n > 0) { // sub-pixel jitter of the projection (the reflector copies it -> the floor refines too)
      const k = (R.n % 64) + 1; jx = (halton(k, 2) - 0.5) * 2 / this.iw; jy = (halton(k, 3) - 0.5) * 2 / this.ih;
      pe[8] += jx; pe[9] += jy;
    }
    if (P && fl.isReflector) { // profiling: time the floor reflection separately
      run('reflector', () => fl.onBeforeRender(r, this.scene, this.camera));
      const ob = fl.onBeforeRender; fl.onBeforeRender = () => {};
      run('scene', () => { r.setRenderTarget(this.rtScene); r.render(this.scene, this.camera); });
      fl.onBeforeRender = ob;
    } else run('scene', () => { r.setRenderTarget(this.rtScene); r.render(this.scene, this.camera); }); // MSAA resolve at the end of render()
    pe[8] -= jx; pe[9] -= jy;
    let src = this.rtScene.texture;
    if (acc) {
      if (!R.hist) R.hist = [0, 1].map(() => { const t = new THREE.WebGLRenderTarget(this.iw, this.ih, rtOpts({ type: THREE.HalfFloatType })); return t; });
      const [h0, h1] = R.hist; const A = this.accMat.uniforms;
      A.tCur.value = this.rtScene.texture; A.tHist.value = h0.texture; A.uAlpha.value = R.n === 0 ? 1 : Math.max(1 / (R.n + 1), 1 / R.maxN);
      q.material = this.accMat; r.setRenderTarget(h1); q.render(r);
      R.hist = [h1, h0]; src = h1.texture; R.n++;
    }
    const bloomOn = this.bloom.enabled && this.bloom.strength > 0.001;
    if (bloomOn) {
      run('bloom', () => {
        this.downMat.uniforms.tSrc.value = src;
        q.material = this.downMat; r.setRenderTarget(this.rtBloomIn); q.render(r);
        this.bloom.render(r, null, this.rtBloomIn);
      });
    }
    const G = this.gradeMat.uniforms;
    G.tScene.value = src; G.tBloom.value = this.bloom.texture; G.uBloom.value = bloomOn ? 1 : 0;
    G.toneMappingExposure.value = r.toneMappingExposure;
    run('grade', () => { q.material = this.gradeMat; r.setRenderTarget(this.rtGrade); q.render(r); });
    run('final', () => { q.material = this.finalMat; r.setRenderTarget(null); q.render(r); });
  }

  // GPU time per pass (ms), averaged over n frames: await __lumen.stage.profile(30)
  async profile(n = 30) {
    const ext = this.tq; if (!ext) return null;
    const gl = this.renderer.getContext(); const sums = {}; let frames = 0;
    for (let k = 0; k < n; k++) {
      const qs = [];
      this.renderFrame((name, f) => { const qr = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, qr); f(); gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push([name, qr]); });
      gl.flush();
      for (let t = 0; t < 50 && !gl.getQueryParameter(qs[qs.length - 1][1], gl.QUERY_RESULT_AVAILABLE); t++) await new Promise((res) => setTimeout(res, 4));
      const ok = !gl.getParameter(ext.GPU_DISJOINT_EXT);
      for (const [name, qr] of qs) {
        if (ok && gl.getQueryParameter(qr, gl.QUERY_RESULT_AVAILABLE)) sums[name] = (sums[name] || 0) + gl.getQueryParameter(qr, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(qr);
      }
      if (ok) frames++;
    }
    const out = {}; let tot = 0;
    for (const [k, v] of Object.entries(sums)) { out[k] = +(v / Math.max(1, frames)).toFixed(2); tot += out[k]; }
    out.total = +tot.toFixed(2);
    return out;
  }

  render(dt = 0.016) {
    const r = this.renderer;
    r.info.reset();
    this.gpuBegin();
    this.renderFrame();
    this.gpuEnd();
    if (dt > 0 && dt < 0.25) { this.frameMs += (dt * 1000 - this.frameMs) * 0.05; this.fps = 1000 / this.frameMs; }
    if (!this.qa && dt > 0) this.adaptQuality(dt);
  }

  // ---------- GPU timing + adaptive render scale ----------
  initGpuTimer() {
    const gl = this.renderer.getContext();
    this.tq = Q.get('gputimer') === '0' ? null : gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.tqPool = []; this.tqPending = []; this.tqActive = null;
  }
  gpuBegin() {
    const ext = this.tq; if (!ext || this.tqActive || this.tqPending.length > 4) return;
    const gl = this.renderer.getContext();
    const qr = this.tqPool.pop() || gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, qr); this.tqActive = qr;
  }
  gpuEnd() {
    const ext = this.tq; if (!ext) return;
    const gl = this.renderer.getContext();
    if (this.tqActive) { gl.endQuery(ext.TIME_ELAPSED_EXT); this.tqPending.push(this.tqActive); this.tqActive = null; }
    while (this.tqPending.length) {
      const qr = this.tqPending[0];
      const avail = gl.getQueryParameter(qr, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      if (!avail && !disjoint) break;
      this.tqPending.shift();
      if (avail && !disjoint) {
        this.gpuMs = gl.getQueryParameter(qr, gl.QUERY_RESULT) / 1e6;
        this.gpuAvg = this.gpuAvg ? this.gpuAvg + (this.gpuMs - this.gpuAvg) * 0.1 : this.gpuMs;
        this.adapt.gpu += this.gpuMs; this.adapt.gn = (this.adapt.gn || 0) + 1;
      }
      this.tqPool.push(qr);
    }
  }
  // Down-steps react to missed vsync frames (robust to GPU clock scaling, which inflates timer values when the
  // GPU idles between frames); up-steps need ~zero misses and, if the timer exists, predicted GPU headroom.
  adaptQuality(dt) {
    const A = this.adapt; const now = performance.now();
    const ms = dt * 1000; if (ms > 250) return; // tab switch / hitch
    A.dts.push(ms); if (A.dts.length > 120) A.dts.shift();
    A.n++; A.dt += ms;
    if (A.n < 45 || A.dts.length < 60) return;
    const sorted = [...A.dts].sort((x, y) => x - y);
    const interval = Math.max(4, sorted[Math.floor(sorted.length * 0.25)]); // ~vsync interval
    let miss = 0; for (let i = A.dts.length - A.n; i < A.dts.length; i++) if (A.dts[i] > interval * 1.5) miss++;
    const missRate = miss / A.n; const gpu = A.gn ? A.gpu / A.gn : 0;
    A.n = 0; A.dt = 0; A.gpu = 0; A.gn = 0;
    const since = now - A.lastChange;
    if (missRate > 0.25 && since > 1500 && this.qi < QSTEPS.length - 1) {
      if (A.lastDir === -1 && since < 6000) A.lock = true; // the last up-step was too much: stay here
      this.qi++; this.downgrades++; A.lastChange = now; A.lastDir = 1; this.resize();
      if (this.qi === QSTEPS.length - 1 && this.tierName === 'low') this.bloom.enabled = false;
    } else if (this.qi > 0 && !A.lock && since > 6000 && missRate < 0.02) {
      const up = (QSTEPS[this.qi - 1] / QSTEPS[this.qi]) ** 2;
      if (!gpu || gpu * up < interval * 0.8) { this.qi--; A.ups++; A.lastChange = now; A.lastDir = -1; this.resize(); }
    }
  }

  stats() {
    if (!this.ready) return 'loading';
    const i = this.renderer.info.render;
    return `tier ${this.tierName}  dpr ${this.dpr?.toFixed(2)}  rs ${this.rdpr?.toFixed(2)} (q${this.qi})  ${this.iw}x${this.ih}  msaa ${this.T.msaa}  refine ${this.refine.n}  fps ${this.fps.toFixed(0)}  gpu ${this.tq ? this.gpuAvg.toFixed(1) + 'ms' : 'n/a'}\ncalls ${i.calls}  tris ${(i.triangles / 1000).toFixed(0)}k\np ${(this.p ?? 0).toFixed(3)}  car ${this.car.info.meshes} meshes ${(this.car.info.tris / 1000).toFixed(0)}k`;
  }
}
