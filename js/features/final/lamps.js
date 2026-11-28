// Headlight emitters built from the car's own lamp geometry (owner: F-lights).
// The merged headlight_glass mesh is split into connected parts and classified: projector lens (round, ~6.5 cm),
// three small LED slots, the DRL light-guide strip, cover glass (largest). Emitters are additive overlays of exactly
// those parts (1 draw call, both sides) + camera-facing core glows / anamorphic streaks (1 draw call).
import * as THREE from 'three';
import { BEAM_GLSL } from '../../three/fx.js';

// measured on the bundled Quattroporte (normalized car: front +Z, length 5 m); used if classification fails
const FALLBACK = {
  proj: new THREE.Vector4(0.6985, 0.6385, 2.136, 0.033),
  stripA: new THREE.Vector3(0.515, 0.556, 2.32), stripB: new THREE.Vector3(0.632, 0.61, 2.18),
  slots: [new THREE.Vector3(0.745, 0.7, 2.085), new THREE.Vector3(0.7515, 0.7105, 2.06), new THREE.Vector3(0.7575, 0.7205, 2.035)],
};

function parts(geo) {
  const pos = geo.attributes.position; const idx = geo.index.array; const n = pos.count;
  const par = new Int32Array(n); for (let i = 0; i < n; i++) par[i] = i;
  const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const u = (a, b) => { a = f(a); b = f(b); if (a !== b) par[a] = b; };
  for (let i = 0; i < idx.length; i += 3) { u(idx[i], idx[i + 1]); u(idx[i], idx[i + 2]); }
  const weld = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    const j = weld.get(k); if (j !== undefined) u(i, j); else weld.set(k, i);
  }
  const map = new Map(); const v = new THREE.Vector3();
  for (let t = 0; t < idx.length; t += 3) {
    const r = f(idx[t]); let c = map.get(r);
    if (!c) { c = { tris: [], box: new THREE.Box3() }; map.set(r, c); }
    c.tris.push(t);
    for (let k = 0; k < 3; k++) c.box.expandByPoint(v.fromBufferAttribute(pos, idx[t + k]));
  }
  return [...map.values()].map((c) => {
    c.size = c.box.getSize(new THREE.Vector3()); c.center = c.box.getCenter(new THREE.Vector3()); c.diag = c.size.length();
    return c;
  });
}

// classify the parts of one side (sx = +1 right / -1 left), returns anchors in x>0 convention + the parts
function classify(all, sx, info) {
  const side = all.filter((c) => Math.sign(c.center.x) === sx && c.center.z > info.zMax - 0.9 && c.center.y < info.height * 0.7);
  if (!side.length) return null;
  side.sort((a, b) => b.diag - a.diag);
  const rest = side.slice(1); // [0] = cover glass
  const round = rest.filter((c) => c.size.x > 0.035 && c.size.x < 0.13 && c.size.y > 0.035 && c.size.y < 0.13
    && Math.abs(c.size.x - c.size.y) < 0.3 * Math.max(c.size.x, c.size.y) && c.size.z < 0.7 * c.size.x);
  const proj = round[0] || null;
  const slots = rest.filter((c) => c !== proj && c.diag < 0.075 && c.diag > 0.015 && (!proj || c.center.y > proj.center.y))
    .sort((a, b) => Math.abs(a.center.x) - Math.abs(b.center.x)).slice(0, 3);
  const strip = rest.filter((c) => c !== proj && !slots.includes(c) && c.diag > 0.08 && c.diag < 0.35
    && Math.max(c.size.x, c.size.z) > 1.8 * c.size.y)[0] || null;
  return { proj, slots, strip };
}

function stripEnds(geo, part) {
  const pos = geo.attributes.position; const idx = geo.index.array; const v = new THREE.Vector3();
  let a = null; let b = null; let amin = 1e9; let bmax = -1e9;
  for (const t of part.tris) for (let k = 0; k < 3; k++) {
    v.fromBufferAttribute(pos, idx[t + k]); const ax = Math.abs(v.x);
    if (ax < amin) { amin = ax; a = v.clone(); } if (ax > bmax) { bmax = ax; b = v.clone(); }
  }
  return [a, b];
}

const EMIT_VS = /* glsl */`
attribute float aK; attribute float aRun; attribute vec4 aC;
varying float vK; varying float vRun; varying vec4 vC; varying vec3 vW;
void main(){
  vK = aK; vRun = aRun; vC = aC;
  vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const EMIT_FS = /* glsl */`
uniform float uRun, uDrl, uLow, uFlash, uWake, uS0, uS1, uS2, uAim;
uniform vec3 uColDrl, uColLow;
varying float vK; varying float vRun; varying vec4 vC; varying vec3 vW;
${BEAM_GLSL}
void main(){
  vec3 V = normalize(cameraPosition - vW);
  float facing = clamp(V.z, 0.0, 1.0);
  vec3 col = vec3(0.0);
  if (vK < 0.5) {                       // DRL light guide: runs inner -> outer, visible from wide angles
    float fr = uRun * 1.12 - vRun;
    float lit = smoothstep(0.0, 0.06, fr);
    float edge = exp(-pow((fr - 0.03) / 0.035, 2.0)) * (1.0 - smoothstep(0.85, 1.0, uRun));
    float pitch = 0.82 + 0.18 * smoothstep(0.18, 0.42, abs(fract(vRun * 16.0) - 0.5));  // LED pitch along the guide
    col = uColDrl * (uDrl * (lit * pitch * (0.55 + 0.45 * pow(facing, 0.7)) * 5.0 + edge * 6.0) + uWake * 0.25);
  } else if (vK < 1.5) {                // three LED slots, popping one after another
    float s = vRun < 0.25 ? uS0 : (vRun < 0.75 ? uS1 : uS2);
    col = uColDrl * s * uDrl * (0.45 + 0.55 * facing) * 6.0;
  } else {                              // projector lens: hot core shifts with view (LED image), bright rim + fringe
    vec2 d = (vW.xy - vC.xy) / vC.w; float r = length(d);
    vec2 par = -V.xy / max(V.z, 0.25) * 0.32;
    float core = exp(-dot(d - par, d - par) * 5.0);
    float rim = exp(-pow((r - 0.84) / 0.08, 2.0));
    float inBeam = clamp(fl_beam(normalize(cameraPosition - vC.xyz), uAim).x / 1.1, 0.0, 1.0); // above the cutoff the lens is dim
    vec3 fringe = vec3(0.35, 0.6, 1.0) * exp(-pow((r - 0.97) / 0.05, 2.0));
    col = uColLow * uLow * (core * (0.8 + 6.0 * inBeam) + rim * (0.55 + 1.0 * inBeam) + 0.2) + fringe * uLow * 1.2;
    col += vec3(0.78, 0.88, 1.0) * uFlash * (core * 5.0 + 0.8);
    col *= smoothstep(1.08, 0.95, r);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const GLOW_VS = /* glsl */`
attribute vec3 aCenter; attribute vec2 aCorner; attribute float aKind;
uniform float uLow, uDrl, uFlash, uAim;
varying vec2 vC; varying float vKind; varying float vI;
${BEAM_GLSL}
void main(){
  vec3 toCam = normalize(cameraPosition - aCenter);
  float facing = clamp(toCam.z, 0.0, 1.0); float f2 = facing * facing;
  float inBeam = clamp(fl_beam(toCam, uAim).x / 1.1, 0.0, 1.0);
  vec2 size; float I;
  if (aKind < 0.5) { size = vec2(0.03 + 0.05 * f2 + 0.05 * inBeam); I = uLow * (0.1 + 0.3 * f2 * f2 + 1.1 * inBeam) + uFlash * 0.6; }
  else if (aKind < 1.5) { size = vec2(0.35 + 0.9 * f2, 0.008 + 0.006 * f2); I = uLow * (f2 * f2 * 0.12 + inBeam * 0.4) + uFlash * 0.2; }
  else { size = vec2(0.09, 0.045); I = uDrl * (0.12 + 0.3 * facing); }
  vec4 mv = viewMatrix * vec4(aCenter, 1.0);
  float pull = min(0.25, -mv.z * 0.5);
  mv.xyz += normalize(-mv.xyz) * pull;                   // sit in front of the lens so the body does not clip it
  mv.xy += aCorner * size * (1.0 - pull / max(-mv.z + pull, 0.01));
  vC = aCorner; vKind = aKind; vI = I;
  gl_Position = projectionMatrix * mv;
}`;
const GLOW_FS = /* glsl */`
uniform vec3 uColLow, uColDrl;
varying vec2 vC; varying float vKind; varying float vI;
void main(){
  if (vI < 0.001) discard;
  float r = length(vC); vec3 col;
  if (vKind < 0.5) col = uColLow * (exp(-r * r * 10.0) * 0.9 + exp(-r * 4.5) * 0.22) * smoothstep(1.0, 0.7, r);
  else if (vKind < 1.5) col = vec3(0.62, 0.8, 1.0) * exp(-abs(vC.x) * 3.2) * exp(-vC.y * vC.y * 3.0) * smoothstep(1.0, 0.8, abs(vC.x));
  else col = uColDrl * exp(-r * r * 5.0) * 0.5;
  gl_FragColor = vec4(col * vI, 1.0);
}`;

export function buildLamps(car, info) {
  const glassMesh = car.group.children.find((m) => /headlight_glass/i.test(m.name));
  const res = { anchors: { proj: FALLBACK.proj.clone(), stripA: FALLBACK.stripA.clone(), stripB: FALLBACK.stripB.clone(), slots: FALLBACK.slots.map((s) => s.clone()) }, measured: false };
  const chunks = []; // { geo, kind, runOf(v), c }
  let found = null;
  if (glassMesh) {
    const geo = glassMesh.geometry; const all = parts(geo);
    const R = classify(all, 1, info); const L = classify(all, -1, info);
    if (R?.proj && L?.proj) {
      found = { R, L, geo };
      const p = R.proj; res.anchors.proj.set(p.center.x, p.center.y, p.center.z, (p.size.x + p.size.y) / 4);
      if (R.strip) { const [a, b] = stripEnds(geo, R.strip); res.anchors.stripA.copy(a); res.anchors.stripB.copy(b); }
      if (R.slots.length) R.slots.forEach((s, i) => res.anchors.slots[i]?.copy(s.center));
      res.measured = true;
    }
  }
  // emitter geometry from the classified parts (both sides) -> one mesh
  const pos = []; const kk = []; const run = []; const cc = [];
  if (found) {
    const gp = found.geo.attributes.position; const idx = found.geo.index.array; const v = new THREE.Vector3();
    for (const S of [found.R, found.L]) {
      const add = (part, kind, runFn, c) => {
        for (const t of part.tris) for (let k = 0; k < 3; k++) {
          v.fromBufferAttribute(gp, idx[t + k]); pos.push(v.x, v.y, v.z); kk.push(kind); run.push(runFn(v)); cc.push(c.x, c.y, c.z, c.w);
        }
      };
      const pc = new THREE.Vector4(S.proj.center.x, S.proj.center.y, S.proj.center.z, (S.proj.size.x + S.proj.size.y) / 4);
      add(S.proj, 2, () => 0, pc);
      S.slots.forEach((s, i) => add(s, 1, () => (S.slots.length > 1 ? i / (S.slots.length - 1) : 0), pc));
      if (S.strip) {
        const [a, b] = stripEnds(found.geo, S.strip); const ab = b.clone().sub(a); const l2 = Math.max(ab.lengthSq(), 1e-6);
        add(S.strip, 0, (q) => Math.min(1, Math.max(0, q.clone().sub(a).dot(ab) / l2)), pc);
      }
    }
  }
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  eg.setAttribute('aK', new THREE.Float32BufferAttribute(kk, 1));
  eg.setAttribute('aRun', new THREE.Float32BufferAttribute(run, 1));
  eg.setAttribute('aC', new THREE.Float32BufferAttribute(cc, 4));
  eg.computeBoundingSphere();
  const U = {
    uRun: { value: 0 }, uDrl: { value: 0 }, uLow: { value: 0 }, uFlash: { value: 0 }, uWake: { value: 0 },
    uS0: { value: 0 }, uS1: { value: 0 }, uS2: { value: 0 }, uAim: { value: -0.072 },
    uColDrl: { value: new THREE.Color(0.86, 0.93, 1.0) }, uColLow: { value: new THREE.Color(1.0, 0.95, 0.88) },
  };
  const emitMat = new THREE.ShaderMaterial({
    uniforms: U, vertexShader: EMIT_VS, fragmentShader: EMIT_FS, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, side: THREE.DoubleSide,
  });
  const emit = new THREE.Mesh(eg, emitMat); emit.name = 'LUMEN_lamp_emitters'; emit.renderOrder = 1; emit.frustumCulled = false;

  // core glows + streaks + DRL glows: 6 billboards in one draw
  const A = res.anchors; const P = A.proj; const sc = A.stripA.clone().lerp(A.stripB, 0.5);
  const centers = []; const corners = []; const kinds = []; const index = [];
  const quad = (c, kind) => {
    const b = centers.length / 3;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { centers.push(c.x, c.y, c.z); corners.push(x, y); kinds.push(kind); }
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  for (const sx of [1, -1]) {
    const pc = new THREE.Vector3(P.x * sx, P.y, P.z + 0.02);
    quad(pc, 0); quad(pc, 1); quad(new THREE.Vector3(sc.x * sx, sc.y, sc.z + 0.01), 2);
  }
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(centers, 3));
  gg.setAttribute('aCenter', new THREE.Float32BufferAttribute(centers, 3));
  gg.setAttribute('aCorner', new THREE.Float32BufferAttribute(corners, 2));
  gg.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  gg.setIndex(index);
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uLow: U.uLow, uDrl: U.uDrl, uFlash: U.uFlash, uColLow: U.uColLow, uColDrl: U.uColDrl, uAim: U.uAim },
    vertexShader: GLOW_VS, fragmentShader: GLOW_FS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Mesh(gg, glowMat); glow.name = 'LUMEN_lamp_glows'; glow.renderOrder = 6; glow.frustumCulled = false;

  res.emit = emit; res.glow = glow; res.U = U;
  res.stats = found ? { proj: true, slots: found.R.slots.length, strip: !!found.R.strip, verts: pos.length / 3 } : { proj: false };
  return res;
}
