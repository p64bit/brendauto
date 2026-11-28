// LUMEN fx (owner: F-lights): shared light uniforms, the low-beam photometric pattern (GLSL) and drifting dust
// lit by the gate, the headlight beams and the neon sign. Headlight emitters/beams live in js/features/final/*,
// the neon sign + haze in js/features/atmos/*.
import * as THREE from 'three';

// stage.js writes uTime, uPixelRatio, uGate*, uHead (= S.head), uEnv every frame; F-lights writes the rest.
export const fxUniforms = {
  uTime: { value: 0 }, uPixelRatio: { value: 1 },
  uGateZ: { value: 0 }, uGatePow: { value: 0 }, uGateCol: { value: new THREE.Color() }, uGateHalfW: { value: 1.45 },
  uHead: { value: 0 }, uHeadPos: { value: new THREE.Vector3(0.7, 0.64, 2.16) }, uEnv: { value: 1 },
  uBeam: { value: 0 }, uBeamAim: { value: -0.072 }, uBeamCol: { value: new THREE.Color(1.0, 0.95, 0.88) },
  uNeonPos: { value: new THREE.Vector3(0, 3, -10) }, uNeonCol: { value: new THREE.Color(1, 0.6, 0.3) }, uNeonPow: { value: 0 },
};

// Low-beam intensity pattern in world space (car front = +Z, car right = -X, right-hand traffic).
// d = unit direction from the lamp. Returns (relative intensity, cutoff-edge factor for the blue fringe).
export const BEAM_GLSL = /* glsl */`
vec2 fl_beam(vec3 d, float aim){
  float yaw = atan(d.x, max(d.z, 1e-4));
  float pitch = asin(clamp(d.y, -1.0, 1.0));
  float cut = aim + 0.032 * clamp(-yaw / 0.26, 0.0, 1.0);            // 15deg kink lifts the kerb side
  float below = smoothstep(cut + 0.006, cut - 0.014, pitch);
  float hot = exp(-pow((pitch - cut + 0.034) / 0.05, 2.0)) * exp(-pow((yaw + 0.05) / 0.17, 2.0));
  float spread = exp(-pow(yaw / 0.52, 2.0)) * smoothstep(-0.75, -0.16, pitch);
  float glare = 0.012 * exp(-pow(yaw / 0.4, 2.0)) * exp(-pow((pitch - cut) / 0.09, 2.0));
  float I = (below * (0.22 * spread + 1.25 * hot) + glare) * step(0.0, d.z);
  float edge = exp(-pow((pitch - cut + 0.004) / 0.011, 2.0)) * below * exp(-pow(yaw / 0.45, 2.0));
  return vec2(I, edge);
}`;

const DUST_VS = /* glsl */`
attribute float aSeed;
uniform float uTime, uPixelRatio, uGateZ, uGatePow, uGateHalfW, uHead, uEnv, uBeam, uBeamAim, uNeonPow;
uniform vec3 uGateCol, uHeadPos, uBeamCol, uNeonPos, uNeonCol;
varying vec3 vCol; varying float vA;
${BEAM_GLSL}
void main(){
  vec3 p = position;
  float s = aSeed;
  p.y = mod(p.y + uTime * (0.012 + 0.03 * s), 4.2);
  p.x += sin(uTime * (0.11 + 0.1 * s) + s * 40.0) * 0.35;
  p.z += cos(uTime * (0.09 + 0.08 * s) + s * 23.0) * 0.35;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = -mv.z;
  vec3 V = normalize(cameraPosition - p);
  float g = exp(-pow((p.z - uGateZ) / 0.32, 2.0)) * uGatePow * step(abs(p.x), uGateHalfW + 0.5) * step(p.y, 2.3);
  // headlight beams: real low-beam pattern + strong forward scattering (motes sparkle when you look into the beam)
  vec3 beam = vec3(0.0);
  if (uBeam > 0.002) {
    for (int k = 0; k < 2; k++) {
      vec3 lp = vec3(k == 0 ? uHeadPos.x : -uHeadPos.x, uHeadPos.y, uHeadPos.z + 0.03);
      vec3 d = p - lp; float r2 = max(dot(d, d), 0.25); vec3 dn = d * inversesqrt(r2);
      vec2 I = fl_beam(dn, uBeamAim);
      float fwd = pow(max(dot(dn, V), 0.0), 6.0);
      beam += uBeamCol * I.x / r2 * (0.8 + 9.0 * fwd);
    }
    beam *= uBeam;
  }
  vec3 nd = uNeonPos - p; float neon = uNeonPow / (1.0 + dot(nd, nd) * 0.06);
  vec3 base = vec3(0.75, 0.78, 0.85) * (0.10 + 0.12 * uEnv);
  vCol = base + uGateCol * g * 2.6 + beam * 3.2 + uNeonCol * neon * 0.5;
  vA = smoothstep(0.35, 1.4, depth) * (1.0 - smoothstep(16.0, 24.0, depth));
  gl_PointSize = clamp((0.022 + 0.03 * s) * uPixelRatio * 900.0 / depth, 1.0, 22.0 * uPixelRatio);
  gl_Position = projectionMatrix * mv;
}`;
const DUST_FS = /* glsl */`
varying vec3 vCol; varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d); a *= a;
  gl_FragColor = vec4(vCol * a * vA, 1.0);
}`;

// deterministic layout (seeded) so every reload / QA shot shows the same motes
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function createDust(scene, count = 700) {
  const R = rng(1337);
  const pos = new Float32Array(count * 3); const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let x; let z;
    if (i % 3 === 0) { x = (R() * 2 - 1) * 3.2; z = 2.4 + R() * 7.5; }      // a third of the motes in front of the car (beam zone)
    else { const r = 1.2 + Math.pow(R(), 0.7) * 7.0; const a = R() * Math.PI * 2; x = Math.cos(a) * r; z = Math.sin(a) * r * 1.15; }
    pos[i * 3] = x; pos[i * 3 + 1] = R() * 4.2; pos[i * 3 + 2] = z;
    seed[i] = R();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 12);
  const m = new THREE.ShaderMaterial({ uniforms: fxUniforms, vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(g, m); pts.name = 'LUMEN_dust'; pts.renderOrder = 5; pts.frustumCulled = false;
  scene.add(pts);
  return pts;
}
