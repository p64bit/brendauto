// LUMEN neon sign (owner: F-lights): bent glass tubes along the own single-stroke font (neon-font.js / neon-geo.js),
// blackout crossovers + electrode boots, tube supports, steel frame, GTO cables, transformer; a board-formed concrete
// wall and a soft haze lit by the tubes (per-letter glow atlas, 16 channels); an emissive proxy for the car's
// environment map (reflection in the paint). Draw calls: tubes + hardware + wall + haze = 4 (+2 in the floor mirror).
// Everything is driven by uniforms: uP[4] = per-letter power 0..1 (channel 15 = accent underline).
import * as THREE from 'three';
import { buildNeonGeometry, ACCENT } from './neon-geo.js';

const TUBE_VS = /* glsl */`
attribute float aLetter; attribute float aGlow;
uniform vec4 uP[4];
varying float vPow; varying float vGlow; varying float vAcc; varying vec3 vN; varying vec3 vV;
void main(){
  int k = int(aLetter + 0.5);
  vec4 oh = vec4(equal(ivec4(k - (k / 4) * 4), ivec4(0, 1, 2, 3)));
  vGlow = aGlow;
  vPow = dot(uP[k / 4], oh) * aGlow;
  vAcc = step(14.5, aLetter);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TUBE_FS = /* glsl */`
uniform vec3 uCore, uEdge, uACore, uAEdge; uniform float uGain, uEnv;
varying float vPow; varying float vGlow; varying float vAcc; varying vec3 vN; varying vec3 vV;
void main(){
  vec3 N = normalize(vN); vec3 V = normalize(vV);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  vec3 core = mix(uCore, uACore, vAcc); vec3 edge = mix(uEdge, uAEdge, vAcc);
  // lit gas column seen through the tube: path length through the gas ~ ndv -> hot saturated centre line,
  // deeper colour towards the walls, a thin bright refraction rim right at the glass edge
  float chord = sqrt(ndv);
  vec3 gas = mix(edge * 0.75, core, ndv * ndv * ndv) * (0.25 + 0.75 * chord);
  gas += edge * pow(1.0 - ndv, 7.0) * 0.5;
  gas *= uGain * vPow;
  // the glass itself: milky phosphor coat where it can glow, black blockout paint on bends/crossovers;
  // overhead studio strips give one thin specular line along the top of every tube
  vec3 R = reflect(-V, N);
  float spec = pow(max(R.y, 0.0), 48.0);
  float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 coat = mix(vec3(0.004), vec3(0.035, 0.032, 0.03) * (0.5 + 0.5 * ndv), vGlow);
  vec3 glass = (coat + vec3(0.22) * spec + vec3(0.025) * fres) * uEnv;
  gl_FragColor = vec4(gas + glass * (1.0 - 0.8 * min(vPow, 1.0)), 1.0);
}`;

const NOISE = /* glsl */`
float fl_h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fl_n(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fl_h(i), fl_h(i + vec2(1, 0)), f.x), mix(fl_h(i + vec2(0, 1)), fl_h(i + vec2(1, 1)), f.x), f.y); }
float fl_fbm(vec2 p){ return 0.5 * fl_n(p) + 0.3 * fl_n(p * 2.03 + 7.1) + 0.2 * fl_n(p * 4.11 + 3.7); }`;

const ATLAS = /* glsl */`
uniform sampler2D uAtlas; uniform vec4 uP[4];
vec2 fl_glow(vec2 uv, float bias){
  uv = clamp(uv, 0.0, 1.0);
  vec4 a0 = texture2D(uAtlas, vec2(uv.x, (uv.y + 0.0) * 0.25), bias);
  vec4 a1 = texture2D(uAtlas, vec2(uv.x, (uv.y + 1.0) * 0.25), bias);
  vec4 a2 = texture2D(uAtlas, vec2(uv.x, (uv.y + 2.0) * 0.25), bias);
  vec4 a3 = texture2D(uAtlas, vec2(uv.x, (uv.y + 3.0) * 0.25), bias);
  float m = dot(a0, uP[0]) + dot(a1, uP[1]) + dot(a2, uP[2]) + dot(a3.xyz, uP[3].xyz);
  return vec2(m, a3.w * uP[3].w);
}`;

const WALL_VS = /* glsl */`
varying vec2 vUv; varying vec2 vL;
uniform vec2 uSize;
void main(){ vUv = uv; vL = (uv - 0.5) * uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const WALL_FS = /* glsl */`
uniform vec3 uEdge, uAEdge; uniform vec2 uSize; uniform float uMean, uWall, uCapH;
varying vec2 vUv; varying vec2 vL;
${NOISE}
${ATLAS}
void main(){
  vec2 g = fl_glow(vUv, 0.0);
  vec2 gb = fl_glow(vUv, 3.0);
  // board-formed concrete: cloudy albedo, horizontal board seams, tie holes
  vec2 q = vL / uCapH;
  float alb = 0.5 + 0.5 * fl_fbm(q * 2.3) - 0.12 * fl_n(q * vec2(0.6, 9.0));
  float seam = smoothstep(0.035, 0.0, abs(fract(q.y * 0.62 + 0.31) - 0.5) - 0.465);
  vec2 tc = fract(q * vec2(0.42, 0.62) + vec2(0.5, 0.31)) - 0.5;
  float tie = smoothstep(0.035, 0.02, length(tc * vec2(1.0, 0.68)));
  alb *= (1.0 - 0.35 * seam) * (1.0 - 0.6 * tie);
  // light of the tubes 17 cm in front: tight pool + softer spill, a faint broad bounce
  vec2 e = vL / (uSize * vec2(0.36, 0.34));
  float broad = exp(-dot(e, e) * 2.2);
  vec3 L = uEdge * (g.x * g.x * 1.0 + gb.x * 0.22 + broad * uMean * 0.025) + uAEdge * (g.y * g.y * 0.8 + gb.y * 0.16);
  vec2 f = smoothstep(vec2(0.5), vec2(0.34), abs(vUv - 0.5));
  gl_FragColor = vec4(L * alb * uWall * f.x * f.y, 1.0);
}`;
const HAZE_VS = /* glsl */`
varying vec2 vUv; varying vec2 vL;
uniform vec2 uSize;
void main(){
  vUv = uv; vL = (uv - 0.5) * uSize;
  vec4 w = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const HAZE_FS = /* glsl */`
uniform vec3 uEdge, uAEdge; uniform vec2 uSize, uInner; uniform float uMean, uHaze, uT, uCapH, uNear;
varying vec2 vUv; varying vec2 vL;
${NOISE}
${ATLAS}
void main(){
  // the haze plane is bigger than the wall: map into the wall atlas, heavily blurred via the mip chain
  vec2 wuv = vL / uInner + 0.5;
  float inside = step(abs(wuv.x - 0.5), 0.5) * step(abs(wuv.y - 0.5), 0.5);
  vec2 g = fl_glow(wuv, 4.5) * inside;
  vec2 q = vL / uCapH;
  float n = fl_fbm(q * 0.8 + vec2(uT * 0.05, uT * 0.018)) * 0.7 + 0.3 * fl_n(q * 2.1 - vec2(uT * 0.03, 0.0));
  vec2 e = vL / (uSize * vec2(0.3, 0.26));
  float broad = exp(-dot(e, e) * 1.4);
  vec3 L = (uEdge * (g.x * 0.55 + broad * uMean * 0.22) + uAEdge * g.y * 0.45) * (0.3 + 0.95 * n);
  // a haze sheet is only believable from a distance: fade it out when the camera comes close to the sign
  gl_FragColor = vec4(L * uHaze * uNear, 1.0);
}`;

// frame, supports, boots, cables, transformer: lit by the tubes through the same glow atlas
const HW_VS = /* glsl */`
attribute float aMat;
varying vec3 vN; varying vec3 vNl; varying vec3 vV; varying vec3 vLp; varying vec3 vLz; varying float vMat;
void main(){
  vMat = aMat; vLp = position; vNl = normal;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal); vLz = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
  vV = cameraPosition - w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const HW_FS = /* glsl */`
uniform vec3 uEdge, uAEdge; uniform float uEnv; uniform vec2 uA0, uAS;
varying vec3 vN; varying vec3 vNl; varying vec3 vV; varying vec3 vLp; varying vec3 vLz; varying float vMat;
${ATLAS}
void main(){
  vec2 uv = (vLp.xy - uA0) / uAS;
  float depth = clamp(-vLp.z / 0.17, 0.0, 1.0);
  vec2 gs = fl_glow(uv, 0.5 + 2.5 * depth);       // right behind a tube: sharp light; deeper parts: softer
  vec2 gb = fl_glow(uv, 4.5);
  vec3 Nl = normalize(vNl);
  float face = clamp(Nl.z * 0.75 + 0.4, 0.05, 1.0);  // the light comes from the tube plane in front (+z)
  vec3 Li = (uEdge * (gs.x * 1.3 + gb.x * 0.45) + uAEdge * (gs.y * 1.1 + gb.y * 0.35)) * face;
  // 0 steel rail, 1 rubber boot, 2 cable, 3 clear support, 4 transformer box
  vec3 alb = vMat < 0.5 ? vec3(0.04, 0.04, 0.045) : vMat < 1.5 ? vec3(0.02) : vMat < 2.5 ? vec3(0.016) : vMat < 3.5 ? vec3(0.2, 0.2, 0.19) : vec3(0.045, 0.045, 0.05);
  float shin = vMat < 0.5 ? 0.4 : vMat < 1.5 ? 0.12 : vMat < 2.5 ? 0.5 : vMat < 3.5 ? 0.9 : 0.25;
  vec3 N = normalize(vN); vec3 V = normalize(vV);
  float sp = pow(max(dot(N, normalize(vLz + V)), 0.0), mix(6.0, 70.0, shin)) * shin;
  vec3 R = reflect(-V, N);
  float studio = pow(max(R.y, 0.0), 30.0) * shin * 0.06 * uEnv;
  vec3 col = alb * Li * 1.4 + Li * sp * 0.9 + vec3(studio) + alb * 0.012 * uEnv;
  if (vMat > 2.5 && vMat < 3.5) col += Li * 0.18;    // clear acrylic support pipes a little light
  gl_FragColor = vec4(col, 1.0);
}`;

// environment proxy (rendered only into the PMREM of the car reflections): the lit sign at full power
const PROXY_FS = /* glsl */`
uniform vec3 uEdge, uAEdge, uCore, uACore; uniform float uK;
varying vec2 vUv; varying vec2 vL;
${ATLAS}
void main(){
  vec2 g = fl_glow(vUv, 0.0); vec2 gb = fl_glow(vUv, 3.0);
  // edge colour only: the paint sees the sign through a Fresnel-weighted, blurred lobe -> keep it amber, not white
  vec3 c = uEdge * (g.x * g.x * 1.2 + gb.x * 0.5) + uAEdge * (g.y * g.y * 1.1 + gb.y * 0.4);
  gl_FragColor = vec4(c * uK, 1.0);
}`;

// per-letter glow atlas: 4 tiles stacked vertically x RGBA = 16 channels, drawn with blurred canvas strokes
function glowAtlas(strokes, W, H, x0, y0, sw) {
  const tw = 512; const th = Math.max(64, Math.round(tw * H / W / 4) * 4);
  const data = new Uint8Array(tw * th * 4 * 4);
  const cv = document.createElement('canvas'); cv.width = tw; cv.height = th;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const px = (x) => (x - x0) / W * tw; const py = (y) => th - (y - y0) / H * th;   // atlas row 0 = bottom (uv.y = 0)
  const s = tw / W;                                       // pixels per metre
  const chans = [...new Set(strokes.map((k) => k.ch))];
  for (const ch of chans) {
    cx.globalCompositeOperation = 'source-over'; cx.clearRect(0, 0, tw, th);
    cx.globalCompositeOperation = 'lighter'; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#fff'; cx.shadowColor = '#fff';
    const path = new Path2D();
    for (const k of strokes) if (k.ch === ch) { k.pts.forEach(([x, y], i) => (i ? path.lineTo(px(x), py(y)) : path.moveTo(px(x), py(y)))); }
    for (const [blur, a, w] of [[0.42, 0.3, 2.2], [0.13, 0.45, 1.6], [0.04, 0.55, 1.0]]) {
      cx.shadowBlur = blur * s; cx.globalAlpha = a; cx.lineWidth = Math.max(1, sw * s * w); cx.stroke(path);
    }
    const img = cx.getImageData(0, 0, tw, th).data;
    const tile = ch >> 2; const c = ch & 3;
    for (let y = 0; y < th; y++) {
      const src = (th - 1 - y) * tw * 4; const dst = ((tile * th + y) * tw) * 4;   // flip: DataTexture row 0 = uv.y 0
      for (let x = 0; x < tw; x++) data[dst + x * 4 + c] = img[src + x * 4 + 3];
    }
  }
  const t = new THREE.DataTexture(data, tw, th * 4, THREE.RGBAFormat);
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}

const geom = (attrs, idx) => {
  const g = new THREE.BufferGeometry();
  for (const [k, v, n] of attrs) g.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
  g.setIndex(idx); g.computeBoundingSphere(); return g;
};

export function buildNeon(cfg = {}, tier = 'high') {
  const text = String(cfg.text ?? 'СТУДИЯ').slice(0, 15);
  const cap = +cfg.size || 0.62;
  const low = tier === 'low';
  const G = buildNeonGeometry(text, { cap, radius: cap * 0.032, radial: low ? 6 : 8, hwRadial: low ? 4 : 6, accent: cfg.accent !== false });
  const T = G.tubes; const Hd = G.hw;
  const tubeGeo = geom([['position', T.pos, 3], ['normal', T.nor, 3], ['aLetter', T.let, 1], ['aGlow', T.glow, 1]], T.idx);
  const hwGeo = geom([['position', Hd.pos, 3], ['normal', Hd.nor, 3], ['aMat', Hd.mat, 1]], Hd.idx);

  const col = new THREE.Color(cfg.color || '#ff8a3c'); const acc = new THREE.Color(cfg.accent && cfg.accent !== true ? cfg.accent : '#5fd0ff');
  const hot = (c, k) => c.clone().lerp(new THREE.Color(1, 0.86, 0.62), k);
  // AgX desaturates bright emitters: feed it a deeper edge colour so the glass still reads amber / cyan
  const deep = (c, e) => { const m = Math.max(c.r, c.g, c.b, 1e-4); return new THREE.Color(m * (c.r / m) ** e, m * (c.g / m) ** e, m * (c.b / m) ** e); };
  const P = [0, 1, 2, 3].map(() => new THREE.Vector4());
  const U = {
    uP: { value: P }, uGain: { value: +cfg.gain || 1.6 }, uEnv: { value: 1 },
    uCore: { value: hot(deep(col, 1.15), 0.16).multiplyScalar(1.3) }, uEdge: { value: deep(col, 1.35) },
    uACore: { value: hot(deep(acc, 1.1), 0.2).multiplyScalar(1.2) }, uAEdge: { value: deep(acc, 1.3) },
  };
  const tubes = new THREE.Mesh(tubeGeo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: TUBE_VS, fragmentShader: TUBE_FS }));
  tubes.name = 'LUMEN_neon_tubes';

  // glow atlas over the wall rectangle (sign-local metres)
  const W = G.width + cap * 3.2; const H = (G.yMax - G.yMin) + cap * 2.6; const yc = (G.yMax + G.yMin) / 2;
  const atlas = glowAtlas(G.strokes, W, H, -W / 2, yc - H / 2, cap * 0.032 * 2);
  const AU = { uAtlas: { value: atlas }, uA0: { value: new THREE.Vector2(-W / 2, yc - H / 2) }, uAS: { value: new THREE.Vector2(W, H) } };
  const hardware = new THREE.Mesh(hwGeo, new THREE.ShaderMaterial({ uniforms: { ...U, ...AU }, vertexShader: HW_VS, fragmentShader: HW_FS }));
  hardware.name = 'LUMEN_neon_hardware';

  // wall + haze (layer 1: seen by the camera, not by the floor reflection)
  const WU = { ...U, ...AU, uSize: { value: new THREE.Vector2(W, H) }, uMean: { value: 0 }, uWall: { value: 1.1 }, uCapH: { value: cap } };
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.ShaderMaterial({
    uniforms: WU, vertexShader: WALL_VS, fragmentShader: WALL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  wall.position.set(0, yc, G.wallZ - 0.004); wall.name = 'LUMEN_neon_wall'; wall.layers.set(1); wall.renderOrder = 3;
  const HW = W * 1.5; const HH = H * 1.9;
  const HU = { ...WU, uSize: { value: new THREE.Vector2(HW, HH) }, uInner: { value: new THREE.Vector2(W, H) }, uHaze: { value: 0.3 }, uT: { value: 0 }, uNear: { value: 1 } };
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(HW, HH), new THREE.ShaderMaterial({
    uniforms: HU, vertexShader: HAZE_VS, fragmentShader: HAZE_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  haze.position.set(0, yc, 0.5); haze.name = 'LUMEN_neon_haze'; haze.layers.set(1); haze.renderOrder = 6;

  // env proxy: same atlas at full power, own uniforms (never animated: the env map is rebuilt only on state changes)
  const full = [0, 1, 2, 3].map(() => new THREE.Vector4(1, 1, 1, 1));
  const proxy = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.ShaderMaterial({
    uniforms: { ...AU, uP: { value: full }, uEdge: U.uEdge, uAEdge: U.uAEdge, uCore: U.uCore, uACore: U.uACore, uK: { value: +cfg.reflect || 5.0 }, uSize: { value: new THREE.Vector2(W, H) } },
    vertexShader: WALL_VS, fragmentShader: PROXY_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  proxy.name = 'LUMEN_neon_envproxy'; proxy.visible = false; proxy.userData.yc = yc;
  if (!G.accent) full[3].w = 0;

  const group = new THREE.Group(); group.name = 'LUMEN_neon';
  group.add(tubes, hardware, wall, haze);
  const n = G.letters;
  const pw = new Float32Array(n + 1);
  return {
    group, tubes, hardware, wall, haze, proxy, U, WU, HU, n, pw, accent: !!G.accent, width: G.width, height: H, yc,
    stats: { tris: (T.idx.length + Hd.idx.length) / 3 + 4, verts: (T.pos.length + Hd.pos.length) / 3, tubeTris: T.idx.length / 3, hwTris: Hd.idx.length / 3, boots: G.boots, atlas: atlas.image.width + 'x' + atlas.image.height },
    // pw[0..n-1] letters, pw[n] accent -> uniforms; returns the mean power (0..1)
    apply(time, env = 1, camDist = 99) {
      let sum = 0; let cnt = 0;
      for (const v of P) v.set(0, 0, 0, 0);
      for (let k = 0; k < n; k++) { const ch = Math.min(k, ACCENT - 1); P[ch >> 2].setComponent(ch & 3, Math.max(P[ch >> 2].getComponent(ch & 3), pw[k])); sum += pw[k]; cnt++; }
      if (this.accent) P[3].w = pw[n];
      const mean = cnt ? sum / cnt : 0;
      WU.uMean.value = mean; HU.uT.value = time; U.uEnv.value = env;
      const k = Math.min(1, Math.max(0, (camDist - 1.8) / 4.2)); HU.uNear.value = k * k * (3 - 2 * k);
      return mean;
    },
  };
}
