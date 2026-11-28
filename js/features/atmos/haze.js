// Depth haze (owner: F-lights): ONE mesh = an upper dome + a floor disk around the set (additive, layer 1 -> not in
// the floor mirror). Every fragment integrates the light scattered towards the camera along its view ray, in closed
// form (no ray marching): exponential height fog (a low ground band + a thin uniform veil) lit by the studio ambient,
// the neon sign (3 points along the sign) and the low beams (a virtual source in front of each lamp).
// Opaque objects occlude the shell, so the car keeps its full contrast: the fog only lives on the background and on
// the distant floor -- exactly where real atmosphere shows. Time drives only a slow density drift (frozen: reduced).
import * as THREE from 'three';

const VS = /* glsl */`
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const FS = /* glsl */`
uniform vec3 uNeonPos, uNeonCol, uNeonAx, uHeadPos, uBeamCol, uAmb;
uniform float uNeonPow, uBeam, uEnv, uT, uDen, uH, uVeil, uNeonK, uHeadK, uAmbK, uDrift, uNeonI, uHeadI;
varying vec3 vW;
float hz_h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hz_n(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hz_h(i), hz_h(i + vec2(1, 0)), f.x), mix(hz_h(i + vec2(0, 1)), hz_h(i + vec2(1, 1)), f.x), f.y); }
// optical depth of exp(-y/H) + veil along c + v t, t in [0, L]
float hz_tau(vec3 c, vec3 v, float L){
  float a = exp(-c.y / uH);
  float g = abs(v.y) < 1e-3 ? a * L : uH / v.y * (a - exp(-(c.y + v.y * L) / uH));
  return g + uVeil * L;
}
// int_0^L dt / (1 + k |c + v t - P|^2): soft point source seen through the medium
float hz_pt(vec3 c, vec3 v, float L, vec3 P, float k){
  vec3 d = P - c; float t0 = dot(d, v); float h2 = max(dot(d, d) - t0 * t0, 0.0);
  float sa = sqrt(h2 + 1.0 / k);
  return (atan((L - t0) / sa) + atan(t0 / sa)) / (k * sa);
}
float hz_den(float y){ return exp(-max(y, 0.0) / uH) + uVeil; }
void main(){
  vec3 c = cameraPosition; vec3 r = vW - c; float L = length(r); vec3 v = r / L;
  // slow drifting density (large soft blobs), the only time-dependent term
  vec3 e = normalize(vW);
  float drift = 1.0 + uDrift * (hz_n(vec2(atan(e.z, e.x) * 2.4 + uT * 0.011, e.y * 5.0 - uT * 0.004)) * 1.3 - 0.65)
                    + uDrift * 0.5 * (hz_n(vW.xz * 0.11 + vec2(uT * 0.017, -uT * 0.009)) - 0.5);
  vec3 col = uAmb * hz_tau(c, v, L) * uAmbK * uEnv;
  if (uNeonPow > 0.001) {
    float s = 0.0;
    s += hz_pt(c, v, L, uNeonPos, uNeonK) * hz_den(uNeonPos.y);
    s += hz_pt(c, v, L, uNeonPos + uNeonAx, uNeonK) * hz_den(uNeonPos.y) * 0.8;
    s += hz_pt(c, v, L, uNeonPos - uNeonAx, uNeonK) * hz_den(uNeonPos.y) * 0.8;
    col += uNeonCol * s * uNeonPow * uNeonI;
  }
  if (uBeam > 0.001) {
    vec3 hp = uHeadPos + vec3(0.0, -0.18, 2.6);
    vec3 hq = vec3(-hp.x, hp.y, hp.z);
    float s = (hz_pt(c, v, L, hp, uHeadK) + hz_pt(c, v, L, hq, uHeadK)) * hz_den(hp.y);
    col += uBeamCol * s * uBeam * uHeadI;
  }
  gl_FragColor = vec4(col * uDen * max(drift, 0.0), 1.0);
}`;

function merge(geos) {
  const pos = []; const idx = []; let base = 0;
  for (const g of geos) {
    const p = g.attributes.position.array; for (let i = 0; i < p.length; i++) pos.push(p[i]);
    const ix = g.index.array; for (let i = 0; i < ix.length; i++) idx.push(ix[i] + base);
    base += p.length / 3; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setIndex(idx);
  out.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return out;
}

export function createHaze(scene, fxU, cfg = {}, tier = 'high') {
  const R = cfg.radius || 30;
  const dome = new THREE.SphereGeometry(R, tier === 'low' ? 24 : 40, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const disk = new THREE.CircleGeometry(R, tier === 'low' ? 24 : 40); disk.rotateX(-Math.PI / 2); disk.translate(0, 0.004, 0);
  const U = {
    uNeonPos: fxU.uNeonPos, uNeonCol: fxU.uNeonCol, uNeonPow: fxU.uNeonPow, uHeadPos: fxU.uHeadPos, uBeam: fxU.uBeam,
    uBeamCol: fxU.uBeamCol, uEnv: fxU.uEnv,
    uNeonAx: { value: new THREE.Vector3(1.4, 0, 0) },
    uAmb: { value: new THREE.Color(0.55, 0.62, 0.75) },     // cool studio bounce (the scene's neutral-cool key)
    uT: { value: 0 }, uDen: { value: cfg.density ?? 1 }, uH: { value: 1.1 }, uVeil: { value: 0.02 },
    uNeonK: { value: 1 / (1.6 * 1.6) }, uHeadK: { value: 1 / (1.3 * 1.3) }, uAmbK: { value: 0.0012 }, uDrift: { value: 0.35 }, uNeonI: { value: 0.05 }, uHeadI: { value: 0.006 },
  };
  const mesh = new THREE.Mesh(merge([dome, disk]), new THREE.ShaderMaterial({
    uniforms: U, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  mesh.name = 'LUMEN_haze'; mesh.layers.set(1); mesh.renderOrder = 2; mesh.frustumCulled = false;
  scene.add(mesh);
  return { mesh, U };
}
