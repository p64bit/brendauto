// WASH particles (owner: Agent C · wash). Every effect = ONE instanced draw call, all motion in the vertex shader.
// The plot (where the jet is, how much foam) comes from scroll-driven uniforms; uTime only animates the "life"
// (droplets in flight, drips, mist) -> fully scrub/reverse safe.
//   jet     velocity-stretched droplets inside the 25° fan          fan    the thin water blade itself (streaky sheet)
//   splash  ballistic droplets bouncing off the paint               mist   backlit spray haze trailing along the rinsed stripe
//   foam    snow-foam clumps from the foam cannon (lit impostors)   drips  foam / water drops hanging and falling from the sills
//   floor   dirty foam piles on the floor around the car
import * as THREE from 'three';
import { LIB } from '../../three/surface.js';

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function quads(n, seed, extra) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv);
  const r = rng(seed); const s = new Float32Array(n * 4); for (let i = 0; i < s.length; i++) s[i] = r();
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
  if (extra) for (const [k, arr, sz] of extra) g.setAttribute(k, new THREE.InstancedBufferAttribute(arr, sz));
  g.instanceCount = n; g.userData.max = n;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50);
  return g;
}

// ---- shared GLSL -----------------------------------------------------------------------------------
const HEAD = /* glsl */`
uniform float uTime, uEnv, uResY;
uniform vec3 uBL;
attribute vec4 aSeed;
varying vec2 vUv; varying float vA; varying vec3 vCol;
vec3 wa_h3(vec4 s){ return fract(sin(vec3(dot(s, vec4(12.99, 78.23, 37.71, 4.13)), dot(s, vec4(39.35, 11.13, 83.17, 7.71)), dot(s, vec4(73.17, 52.31, 19.93, 1.37)))) * 43758.5453); }
// forward scattering toward the camera of a fake back light (cinematic rim on water)
float wa_phase(vec3 p, float g){
  float c = dot(normalize(p - cameraPosition), normalize(uBL - p));
  return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.08;
}
float wa_px(vec4 mv){ return -mv.z * 2.0 / (projectionMatrix[1][1] * uResY); }
// camera-facing quad stretched along the screen-space velocity (motion blur). returns clip pos; wa_aw = alpha scale
float wa_aw;
vec4 wa_streak(vec3 p, vec3 vel, float wid, float shutter){
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec3 vv = (viewMatrix * vec4(vel, 0.0)).xyz;
  float px = wa_px(mv);
  float w = max(wid, px * 1.15); wa_aw = wid / w;
  vec2 d = vv.xy - mv.xy * (vv.z / mv.z);
  float dl = length(d); vec2 dir = dl > 1e-6 ? d / dl : vec2(0.0, 1.0); vec2 sd = vec2(-dir.y, dir.x);
  float t = position.y + 0.5;
  vec3 q = mv.xyz - vv * shutter * (1.0 - t);
  q.xy += sd * position.x * w + dir * position.y * w;
  return projectionMatrix * vec4(q, 1.0);
}
vec4 wa_bill(vec3 p, vec2 size){
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += position.xy * size;
  return projectionMatrix * mv;
}
`;
const FRAG_ADD = /* glsl */`
varying vec2 vUv; varying float vA; varying vec3 vCol;
void main(){
  vec2 c = vUv * 2.0 - 1.0;
  float a = (1.0 - smoothstep(0.2, 1.0, abs(c.x))) * (1.0 - smoothstep(0.55, 1.0, abs(c.y)));
  gl_FragColor = vec4(vCol, a * vA);
}`;

// ---- jet: droplets inside the fan ---------------------------------------------------------------------
const JET_V = HEAD + /* glsl */`
uniform vec3 uNoz, uDir, uFanT; uniform float uLen, uHalf, uJetOn;
void main(){
  vUv = uv;
  float a = aSeed.x * 2.0 - 1.0;
  float s = fract(aSeed.y + uTime * 7.0 * (0.85 + 0.3 * aSeed.z));
  vec3 d0 = uDir + uFanT * a * uHalf;
  vec3 dir = normalize(d0);
  vec3 jit = (wa_h3(aSeed + floor(uTime * 7.0 * (0.85 + 0.3 * aSeed.z) + aSeed.y)) - 0.5);
  vec3 p = uNoz + d0 * uLen * s + jit * s * s * 0.03;
  float edge = 1.0 - smoothstep(0.8, 1.0, abs(a));
  vA = uJetOn * smoothstep(0.0, 0.06, s) * (1.0 - smoothstep(0.9, 1.0, s)) * (0.35 + 0.65 * aSeed.w) * mix(0.6, 1.0, edge);
  gl_Position = wa_streak(p, dir * 28.0, mix(0.0009, 0.0024, s), 0.0032);
  vA *= wa_aw;
  // fan seen edge-on: every droplet lands on one line -> additive 'light sabre'; keep it a translucent blade
  float wa_eo = abs(dot(normalize(cross(uDir, uFanT)), normalize(p - cameraPosition)));
  vA *= mix(0.32, 1.0, smoothstep(0.02, 0.5, wa_eo));
  vCol = vec3(0.72, 0.84, 1.0) * (0.3 + wa_phase(p, 0.72) * 1.5) * uEnv * 1.1;
}`;

// ---- fan blade ------------------------------------------------------------------------------------------
const FAN_V = /* glsl */`
uniform vec3 uNoz, uDir, uFanT; uniform float uLen, uHalf;
varying float vS; varying float vAf; varying vec3 vP;
void main(){
  float s = position.x + 0.5; float a = position.y * 2.0;
  vec3 p = uNoz + (uDir + uFanT * a * uHalf) * uLen * s;
  vS = s; vAf = a; vP = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const FAN_F = () => LIB + /* glsl */`
uniform float uTime, uEnv, uJetOn; uniform vec3 uBL;
varying float vS; varying float vAf; varying vec3 vP;
void main(){
  float n = l_snoise(vec3(vAf * 34.0, vS * 5.0 - uTime * 38.0, 1.7));
  float n2 = l_snoise(vec3(vAf * 90.0, vS * 11.0 - uTime * 61.0, 4.1));
  float lines = smoothstep(0.15, 0.85, n * 0.65 + n2 * 0.35 + 0.15);
  float brk = smoothstep(0.25, 0.85, vS);
  float a = mix(0.4, 0.0, brk) + lines * mix(0.3, 0.55, brk);
  a *= smoothstep(0.0, 0.05, vS) * (1.0 - smoothstep(0.82, 1.0, vS)) * (1.0 - smoothstep(0.7, 1.0, abs(vAf)));
  float c = dot(normalize(vP - cameraPosition), normalize(uBL - vP));
  float ph = 0.3 + 1.8 * pow(max(c, 0.0), 5.0);
  gl_FragColor = vec4(vec3(0.75, 0.86, 1.0) * ph * uEnv, a * uJetOn * 0.3);
}`;

// ---- splash ---------------------------------------------------------------------------------------------
const SPLASH_V = HEAD + /* glsl */`
uniform vec3 uImp, uImpN, uFanT, uDir; uniform float uJetOn, uHalfW;
void main(){
  vUv = uv;
  float big = step(0.72, aSeed.w);
  float T = mix(0.32, 0.6, big);
  float cyc = uTime / T * (0.8 + 0.4 * aSeed.y) + aSeed.x;
  float t = fract(cyc) * T;
  vec3 h = wa_h3(aSeed + floor(cyc)) - 0.5;
  vec3 o = uImp + uFanT * h.x * 2.0 * uHalfW + uImpN * 0.01;
  vec3 refl = reflect(uDir, uImpN);
  float sp = mix(2.2 + 4.5 * aSeed.z, 0.9 + 1.6 * aSeed.z, big);
  vec3 v0 = normalize(refl * 0.75 + uImpN * 0.55 + h * 1.5) * sp;
  vec3 g = vec3(0.0, -9.8, 0.0);
  vec3 p = o + v0 * t + 0.5 * g * t * t;
  vec3 v = v0 + g * t;
  float ok = step(0.0, dot(p - uImp, uImpN) + 0.01) * step(0.0, p.y);
  vA = uJetOn * ok * (1.0 - smoothstep(0.55, 1.0, t / T)) * smoothstep(0.0, 0.02, t) * mix(0.55, 0.9, big);
  gl_Position = wa_streak(p, v, mix(0.0011, 0.0032, big) * (0.7 + 0.6 * aSeed.y), 0.0045);
  vA *= wa_aw;
  vCol = vec3(0.78, 0.88, 1.0) * (0.3 + wa_phase(p, 0.65) * 2.6) * uEnv * 1.2;
}`;

// ---- mist (trails along the stripe that was just rinsed: origin = path(r - lag)) -------------------------------
const MIST_V = HEAD + /* glsl */`
uniform sampler2D uPath; uniform float uR, uMist, uPathN;
varying float vSeed;
vec3 wa_path(float s, float row){
  float f = clamp(s, 0.0, 1.0) * (uPathN - 1.0); float i = floor(f);
  vec3 a = texelFetch(uPath, ivec2(int(i), int(row)), 0).xyz;
  vec3 b = texelFetch(uPath, ivec2(int(min(i + 1.0, uPathN - 1.0)), int(row)), 0).xyz;
  return mix(a, b, f - i);
}
void main(){
  vUv = uv; vSeed = aSeed.w;
  float cyc = uTime * (0.16 + 0.1 * aSeed.z) + aSeed.x;
  float age = fract(cyc);
  vec3 h = wa_h3(aSeed + floor(cyc)) - 0.5;
  float lag = aSeed.y * 0.075;
  float rr = uR - lag;
  vec3 o = wa_path(rr, 0.0); vec3 n = normalize(wa_path(rr, 1.0));
  vec3 p = o + n * (0.1 + 0.4 * age) + vec3(0.0, 0.08 + 0.3 * age, 0.0) + h * vec3(0.5, 0.3, 0.5) * (0.15 + age);
  float size = mix(0.14, 0.62, age) * (0.65 + 0.7 * aSeed.z);
  float dc = distance(p, cameraPosition);
  vA = uMist * sin(3.14159 * age) * step(0.0, rr) * (1.0 - aSeed.y * 0.7) * smoothstep(0.35, 1.3, dc) * 0.055;
  gl_Position = wa_bill(p, vec2(size));
  vCol = vec3(0.8, 0.88, 1.0) * (0.25 + wa_phase(p, 0.55) * 1.8) * uEnv;
}`;
const MIST_F = () => LIB + /* glsl */`
uniform float uTime;
varying vec2 vUv; varying float vA; varying vec3 vCol; varying float vSeed;
void main(){
  vec2 c = vUv * 2.0 - 1.0; float r = length(c);
  float n = l_snoise(vec3(c * 1.7, vSeed * 17.0 + uTime * 0.12)) * 0.5 + 0.5;
  float n2 = l_snoise(vec3(c * 4.1, vSeed * 9.0 - uTime * 0.2)) * 0.5 + 0.5;
  float a = smoothstep(1.0, 0.15, r) * (0.35 + 0.65 * n * (0.6 + 0.4 * n2));
  gl_FragColor = vec4(vCol, a * vA);
}`;

// ---- snow foam from the cannon (lit impostor clumps, normal blending) ---------------------------------------
const FOAM_V = HEAD + /* glsl */`
uniform vec3 uCNoz, uCDir, uCFanT, uCUp; uniform float uCLen, uGun;
void main(){
  vUv = uv;
  float core = step(aSeed.w, 0.45);
  float cyc = uTime * (2.2 + 0.8 * aSeed.z) + aSeed.x;
  float age = fract(cyc);
  vec3 h = wa_h3(aSeed + floor(cyc)) - 0.5;
  float a = h.x * 2.0 * mix(1.0, 0.3, core); float b = h.y * 0.6 * mix(1.0, 0.35, core);
  vec3 d0 = uCDir + uCFanT * a * 0.4 + uCUp * b * 0.4;
  float s = 1.0 - pow(1.0 - age, 1.4);
  vec3 p = uCNoz + d0 * uCLen * s + vec3(0.0, -0.08, 0.0) * s * s + h * 0.035 * s * s;
  float size = mix(0.0035, mix(0.016, 0.009, core), sqrt(s)) * (0.6 + 0.8 * aSeed.y);
  vA = uGun * smoothstep(0.0, 0.03, age) * (1.0 - smoothstep(0.88, 1.0, age));
  gl_Position = wa_bill(p, vec2(size));
  vCol = vec3(wa_phase(p, 0.5), 0.0, 0.0);
}`;
const FOAM_F = /* glsl */`
uniform float uEnv;
varying vec2 vUv; varying float vA; varying vec3 vCol;
void main(){
  vec2 c = vUv * 2.0 - 1.0; float r2 = dot(c, c); if (r2 > 1.0) discard;
  vec3 n = vec3(c, sqrt(1.0 - r2));
  float dif = 0.62 + 0.38 * dot(n, normalize(vec3(0.25, 0.75, 0.6)));
  float rim = pow(1.0 - n.z, 2.0) * vCol.x * 3.0;
  vec3 col = vec3(0.9, 0.915, 0.93) * dif * (0.55 + 0.45 * uEnv) + vec3(0.8, 0.88, 1.0) * rim * uEnv;
  gl_FragColor = vec4(col, vA * smoothstep(1.0, 0.4, r2) * 0.88);
}`;

// ---- drips from sills / bumpers (foam during dwell, water after rinse) --------------------------------------
const DRIP_V = HEAD + /* glsl */`
attribute vec3 aOrig;
uniform float uDF, uDW;
varying float vW;
void main(){
  vUv = uv;
  float rate = mix(0.35, 0.9, aSeed.y) * mix(0.6, 1.4, uDW);
  float cyc = uTime * rate + aSeed.x; float k = fract(cyc);
  float hang = smoothstep(0.0, 0.72, k);
  float ft = max(0.0, k - 0.72) / rate;
  vec3 p = aOrig - vec3(0.0, 0.004 + hang * 0.012 + 4.9 * ft * ft, 0.0);
  float w = uDW / max(uDF + uDW, 1e-4); vW = w;
  float sz = mix(mix(0.006, 0.013, aSeed.z), mix(0.0025, 0.005, aSeed.z), w) * mix(0.5, 1.0, hang);
  float on = step(aSeed.w, max(uDF, uDW));
  vA = on * step(0.002, p.y) * (1.0 - smoothstep(0.9, 1.0, k));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float px = wa_px(mv); float sw = max(sz, px * 1.2);
  mv.xy += position.xy * vec2(sw, sw * (1.5 + 0.8 * hang + ft * 30.0));
  gl_Position = projectionMatrix * mv;
  vCol = vec3(wa_phase(p, 0.6), 0.0, 0.0);
  vA *= mix(1.0, sz / sw, 0.5);
}`;
const DRIP_F = /* glsl */`
uniform float uEnv;
varying vec2 vUv; varying float vA; varying vec3 vCol; varying float vW;
void main(){
  vec2 c = vUv * 2.0 - 1.0; c.y += 0.25 * (1.0 - c.y * c.y) * 0.0;
  float r2 = dot(c, c); if (r2 > 1.0) discard;
  vec3 n = vec3(c, sqrt(1.0 - r2));
  // foam drop: matte dirty white;  water drop: dark body, bright rim + specular glint (refraction look)
  vec3 foam = vec3(0.74, 0.71, 0.66) * (0.6 + 0.4 * n.y * 0.5 + 0.4 * n.z) * (0.5 + 0.5 * uEnv);
  float glint = pow(max(dot(n, normalize(vec3(-0.35, 0.55, 0.75))), 0.0), 24.0);
  vec3 water = vec3(0.6, 0.72, 0.85) * (pow(1.0 - n.z, 2.0) * 0.9 + glint * 2.5 + vCol.x * 2.0) * uEnv;
  vec3 col = mix(foam, water, vW);
  float a = mix(0.95, 0.75, vW) * vA * smoothstep(1.0, 0.7, r2);
  gl_FragColor = vec4(col, a);
}`;

// ---- floor foam piles around the car ---------------------------------------------------------------------
const FLOOR_V = /* glsl */`
varying vec3 vP;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FLOOR_F = () => /* glsl */`
uniform float uFF, uFW, uEnv, uRZ, uRW;
uniform sampler3D uWaNoise;
varying vec3 vP;
vec4 fn(vec2 p, float s){ return texture(uWaNoise, vec3(p * s, s * 0.37) * 0.125) * 2.0 - 1.0; }
float sdb(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
void main(){
  vec2 p = vP.xz;
  vec4 a = fn(p, 1.7); vec4 b = fn(p, 7.5); vec4 c = fn(p, 24.0);
  // ragged distance outside the body footprint (foam drains off the sills onto the floor)
  float d = sdb(p, vec2(0.86, 2.3)) - 0.05 + a.r * 0.17 + b.g * 0.035;
  // rinse walks rear -> front: behind the jet the floor foam is flushed outward and breaks up into lace
  float flush = uRW * smoothstep(0.0, 1.0, clamp((uRZ - p.y) / 1.3, 0.0, 1.0));
  float reach = 0.05 + 0.34 * uFF + 0.3 * flush;
  float band = smoothstep(reach, reach * 0.2, d) * smoothstep(-0.5, -0.12, d);
  float pile = smoothstep(reach * 0.7, -0.06, d) * (0.55 + 0.45 * a.g);   // thick piles hug the body line
  float lace = smoothstep(0.35, 0.85, 1.0 - abs(b.b)) * 0.7 + smoothstep(0.6, 0.95, 1.0 - abs(c.a)) * 0.5;
  float th = band * mix(lace, 1.0, pile);
  // flushed: soft drifting islands of thin foam (low frequency, no speckle)
  th = mix(th, band * smoothstep(0.3, 0.8, 0.6 * b.r + 0.4 * a.g + 0.15) * 0.5, flush);
  float al = smoothstep(0.12, 0.55, th + 0.12 * c.r * (1.0 - flush)) * max(uFF, uFW * 0.6) * mix(1.0, 0.35, flush);
  if (al < 0.01) discard;
  // bubbles: bright rims, darker pores; drained foam carries the dirt, thin foam is translucent grey
  float pores = 0.76 + 0.24 * smoothstep(-0.4, 0.6, c.g);
  vec3 col = mix(vec3(0.86, 0.86, 0.84), vec3(0.5, 0.46, 0.4), clamp(0.22 + 0.35 * uFW + 0.3 * (1.0 - pile), 0.0, 0.8));
  col = mix(col, vec3(0.74, 0.75, 0.76), flush * 0.6);   // flushed lace = clean thin bubbles
  col *= pores * (0.55 + 0.45 * smoothstep(0.1, 0.9, th + 0.4 * flush)) * (0.45 + 0.55 * uEnv) * 0.9;
  gl_FragColor = vec4(col, al * mix(0.5, 0.9, smoothstep(0.2, 0.9, th)));
}`;

export function createParticles({ tier, car, noise }) {
  const low = tier === 'low'; const mid = tier === 'medium';
  const k = low ? 0.35 : mid ? 0.65 : 1;
  const U = {
    uTime: { value: 0 }, uEnv: { value: 1 }, uResY: { value: 900 }, uBL: { value: new THREE.Vector3(0, 3, -6) },
    uNoz: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3(-1, 0, 0) }, uFanT: { value: new THREE.Vector3(0, 1, 0) },
    uLen: { value: 0.62 }, uHalf: { value: Math.tan(12.5 * Math.PI / 180) }, uJetOn: { value: 0 },
    uImp: { value: new THREE.Vector3() }, uImpN: { value: new THREE.Vector3(1, 0, 0) }, uHalfW: { value: 0.13 },
    uPath: { value: null }, uPathN: { value: 2 }, uR: { value: 0 }, uMist: { value: 0 },
    uCNoz: { value: new THREE.Vector3() }, uCDir: { value: new THREE.Vector3(-1, 0, 0) }, uCFanT: { value: new THREE.Vector3(0, 0, 1) },
    uCUp: { value: new THREE.Vector3(0, 1, 0) }, uCLen: { value: 0.95 }, uGun: { value: 0 },
    uDF: { value: 0 }, uDW: { value: 0 }, uFF: { value: 0 }, uFW: { value: 0 }, uRZ: { value: -9 }, uRW: { value: 0 },
    uWaNoise: { value: noise || null },
  };
  const group = new THREE.Group(); group.name = 'LUMEN_wash_fx';
  const mk = (name, geo, vs, fs, { add = true, order = 5, layer = 1 } = {}) => {
    const m = new THREE.ShaderMaterial({ name, uniforms: U, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false,
      blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide });
    const o = new THREE.Mesh(geo, m); o.name = name; o.frustumCulled = false; o.renderOrder = order; o.layers.set(layer);
    group.add(o); return o;
  };
  const fx = {};
  fx.jet = mk('wash_jet', quads(Math.round(1400 * k), 11), JET_V, FRAG_ADD);
  fx.fan = mk('wash_fan', new THREE.PlaneGeometry(1, 1, 1, 24), FAN_V, FAN_F());
  fx.splash = mk('wash_splash', quads(Math.round(1100 * k), 12), SPLASH_V, FRAG_ADD);
  if (!low) fx.mist = mk('wash_mist', quads(Math.round(64 * k), 13), MIST_V, MIST_F(), { order: 6 });
  fx.foam = mk('wash_foam_spray', quads(Math.round(2200 * k), 14), FOAM_V, FOAM_F, { add: false, order: 4 });
  // drip spawn points: low outer edges facing down (sills, bumpers, mirrors), deterministic subset
  const pts = []; const v = new THREE.Vector3(); const nn = new THREE.Vector3();
  for (const m of car.group.children) {
    const e = car.mats.find((x) => x.mat === m.material);
    if (!e || !/paint|trim/.test(e.kind) || /underside/i.test(m.name)) continue;
    const pos = m.geometry.attributes.position; const nor = m.geometry.attributes.normal; if (!nor) continue;
    for (let i = 0; i < pos.count; i += 3) {
      v.fromBufferAttribute(pos, i); nn.fromBufferAttribute(nor, i);
      if (nn.y < -0.55 && v.y > 0.16 && v.y < 0.62 && (v.x > 0.78 || Math.abs(v.z) > 2.15 || (v.x < -0.78))) pts.push(v.x, v.y, v.z);
    }
  }
  const ND = Math.round(240 * k); const r = rng(77); const orig = new Float32Array(ND * 3);
  const np = pts.length / 3;
  for (let i = 0; i < ND; i++) { const j = np ? Math.floor(r() * np) : 0; orig.set(np ? [pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]] : [0, -1, 0], i * 3); }
  fx.drips = mk('wash_drips', quads(ND, 15, [['aOrig', orig, 3]]), DRIP_V, DRIP_F, { add: false, order: 3 });
  const fg = new THREE.PlaneGeometry(7, 9.5); fg.rotateX(-Math.PI / 2); fg.translate(0, 0.004, 0);
  fx.floor = mk('wash_floor_foam', fg, FLOOR_V, FLOOR_F(), { add: false, order: 1 });
  fx.dripPoints = np;
  return { group, U, fx, scale: k };
}

// path texture for the mist: row 0 = positions, row 1 = normals (RGBA float, nearest; lerped in the shader)
export function pathTexture(PATH) {
  const n = PATH.n; const d = new Float32Array(n * 2 * 4);
  for (let i = 0; i < n; i++) {
    for (let q = 0; q < 3; q++) { d[i * 4 + q] = PATH.jet[i * 6 + q]; d[(n + i) * 4 + q] = PATH.jet[i * 6 + 3 + q]; }
    d[i * 4 + 3] = 1; d[(n + i) * 4 + 3] = 1;
  }
  const t = new THREE.DataTexture(d, n, 2, THREE.RGBAFormat, THREE.FloatType);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
