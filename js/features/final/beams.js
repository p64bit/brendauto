// Volumetric low beams + floor light pool (owner: F-lights).
// One box volume in front of the car: per pixel the view ray is clipped by the box, the floor and a 2-box car proxy,
// then in-scattering of both lamps is integrated with equi-angular sampling (1/r^2 cancels -> smooth with few samples),
// photometric low-beam pattern with cutoff + 15deg kink (fx.js BEAM_GLSL), Henyey-Greenstein phase, slow haze noise.
// The pool is an additive decal on the floor with irradiance I(dir) * cos / r^2 from the same pattern.
// Both live on layer 2: the main camera sees them, the floor Reflector (layer 0) does not -> no double cost.
import * as THREE from 'three';
import { BEAM_GLSL } from '../../three/fx.js';

export const BEAM_LAYER = 2;
const BOX_MIN = new THREE.Vector3(-4.6, 0.0, 2.05); const BOX_MAX = new THREE.Vector3(4.6, 2.4, 13.5);

const VOL_VS = /* glsl */`
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const VOL_FS = /* glsl */`
uniform vec3 uLamp, uCol, uBoxMin, uBoxMax, uCarA0, uCarA1, uCarB0, uCarB1;
uniform float uBeam, uDens, uTime, uAim, uNoise;
varying vec3 vW;
${BEAM_GLSL}
vec2 fl_box(vec3 ro, vec3 rd, vec3 b0, vec3 b1){
  vec3 inv = 1.0 / rd; vec3 t0 = (b0 - ro) * inv; vec3 t1 = (b1 - ro) * inv;
  vec3 mn = min(t0, t1); vec3 mx = max(t0, t1);
  return vec2(max(max(mn.x, mn.y), mn.z), min(min(mx.x, mx.y), mx.z));
}
float fl_h(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fl_vn(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fl_h(i), fl_h(i + vec3(1,0,0)), f.x), mix(fl_h(i + vec3(0,1,0)), fl_h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(fl_h(i + vec3(0,0,1)), fl_h(i + vec3(1,0,1)), f.x), mix(fl_h(i + vec3(0,1,1)), fl_h(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fl_dens(vec3 x){
  float d = exp(-x.y * 0.45);
  // soft walls: the beam must never show the box it is rendered in
  d *= smoothstep(uBoxMax.x, uBoxMax.x - 1.6, abs(x.x)) * smoothstep(uBoxMax.z, uBoxMax.z - 3.5, x.z) * smoothstep(uBoxMax.y, uBoxMax.y - 0.9, x.y);
  if (uNoise > 0.5) d *= 0.55 + 0.9 * fl_vn(x * vec3(0.9, 1.6, 0.6) + vec3(0.0, -uTime * 0.035, uTime * 0.06));
  return d;
}
// occlusion by the car body proxy: returns false if the beam segment is hidden behind the car
bool fl_clipCar(vec3 ro, vec3 rd, vec3 b0, vec3 b1, float t0, inout float t1){
  vec2 c = fl_box(ro, rd, b0, b1);
  if (c.x < c.y && c.y > 0.0) { if (c.x <= t0) return false; t1 = min(t1, c.x); }
  return true;
}
void main(){
  vec3 ro = cameraPosition; vec3 rd = normalize(vW - ro);
  vec2 tb = fl_box(ro, rd, uBoxMin, uBoxMax);
  float t0 = max(tb.x, 0.0); float t1 = tb.y;
  if (!fl_clipCar(ro, rd, uCarA0, uCarA1, t0, t1)) discard;
  if (!fl_clipCar(ro, rd, uCarB0, uCarB1, t0, t1)) discard;
  if (t1 <= t0) discard;
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    vec3 lp = vec3(k == 0 ? uLamp.x : -uLamp.x, uLamp.y, uLamp.z);
    // extended source (lens aperture + near-field): 1/r^2 -> 1/(r^2 + RS^2), still integrated equi-angularly
    float tp = dot(lp - ro, rd); float h = sqrt(dot(ro + rd * tp - lp, ro + rd * tp - lp) + 0.0144);
    float a0 = atan((t0 - tp) / h); float a1 = atan((t1 - tp) / h);
    vec3 sum = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      float t = tp + h * tan(mix(a0, a1, (float(i) + jit) / float(STEPS)));
      vec3 x = ro + rd * t; vec3 d = normalize(x - lp);
      vec2 I = fl_beam(d, uAim);
      float cs = dot(d, -rd); const float g = 0.55;
      float ph = 0.35 + 0.65 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cs, 1.5) * 0.3;
      sum += mix(uCol, vec3(0.55, 0.7, 1.25), I.y * 0.6) * I.x * ph * fl_dens(x);
    }
    acc += sum * (a1 - a0) / (h * float(STEPS));
  }
  gl_FragColor = vec4(acc * uDens * uBeam, 1.0);
}`;

const POOL_VS = /* glsl */`
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const POOL_FS = /* glsl */`
uniform vec3 uLamp, uCol; uniform float uBeam, uAim, uPool;
varying vec3 vW;
${BEAM_GLSL}
void main(){
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    vec3 lp = vec3(k == 0 ? uLamp.x : -uLamp.x, uLamp.y, uLamp.z);
    vec3 d = vW - lp; float r = length(d);
    vec2 I = fl_beam(d / r, uAim);
    acc += mix(uCol, vec3(0.6, 0.72, 1.2), I.y * 0.5) * I.x * lp.y / (r * r * r);
  }
  float fade = smoothstep(15.0, 6.5, length(vW.xz * vec2(1.0, 0.8)));
  gl_FragColor = vec4(acc * uPool * uBeam * fade, 1.0);
}`;

export function buildBeams(info, tier) {
  const steps = tier === 'low' ? 4 : tier === 'medium' ? 6 : 8;
  const h = info.half; const H = info.height;
  const U = {
    uLamp: { value: new THREE.Vector3(0.7, 0.64, 2.16) }, uCol: { value: new THREE.Color(1.0, 0.95, 0.88) },
    uBoxMin: { value: BOX_MIN.clone() }, uBoxMax: { value: BOX_MAX.clone() },
    // car proxy: lower body (bumper .. tail) + cabin/hood block
    uCarA0: { value: new THREE.Vector3(-h.x * 0.97, 0.08, info.zMin + 0.05) }, uCarA1: { value: new THREE.Vector3(h.x * 0.97, H * 0.5, info.zMax - 0.1) },
    uCarB0: { value: new THREE.Vector3(-h.x * 0.86, H * 0.5, info.zMin + 0.5) }, uCarB1: { value: new THREE.Vector3(h.x * 0.86, H * 0.97, info.zMax - 1.3) },
    uBeam: { value: 0 }, uDens: { value: 0.16 }, uTime: { value: 0 }, uAim: { value: -0.072 }, uNoise: { value: tier === 'low' ? 0 : 1 },
    uPool: { value: 30.0 },
  };
  const size = BOX_MAX.clone().sub(BOX_MIN); const c = BOX_MAX.clone().add(BOX_MIN).multiplyScalar(0.5);
  const vg = new THREE.BoxGeometry(size.x, size.y, size.z); vg.translate(c.x, c.y, c.z);
  const volMat = new THREE.ShaderMaterial({
    uniforms: U, vertexShader: VOL_VS, fragmentShader: VOL_FS, defines: { STEPS: steps },
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
  });
  const vol = new THREE.Mesh(vg, volMat); vol.name = 'LUMEN_beams'; vol.renderOrder = 4; vol.frustumCulled = false;
  vol.layers.set(BEAM_LAYER);
  const pg = new THREE.PlaneGeometry(size.x, size.z); pg.rotateX(-Math.PI / 2); pg.translate(c.x, 0.003, c.z);
  const poolMat = new THREE.ShaderMaterial({
    uniforms: U, vertexShader: POOL_VS, fragmentShader: POOL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pool = new THREE.Mesh(pg, poolMat); pool.name = 'LUMEN_beam_pool'; pool.renderOrder = -4; pool.frustumCulled = false;
  pool.layers.set(BEAM_LAYER);
  const inner = new THREE.Box3(BOX_MIN.clone().addScalar(-0.3), BOX_MAX.clone().addScalar(0.3));
  return {
    vol, pool, U,
    // inside the volume we must draw back faces (depth test against them is slightly conservative near the car)
    update(camera) { const inside = inner.containsPoint(camera.position); const s = inside ? THREE.BackSide : THREE.FrontSide; if (volMat.side !== s) volMat.side = s; },
  };
}
