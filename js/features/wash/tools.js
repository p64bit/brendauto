// WASH tools (owner: Agent C · wash): procedural pressure-washer gun with a 25° lance and a foam cannon.
// Each tool is ONE mesh (one draw call): merged primitives with per-vertex colour + metalness/roughness (aMR).
// Local frame: the nozzle tip is at the origin, the jet leaves along +Z, the tool body extends to -Z, grip hangs to -Y.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const C = {
  green: [0.06, 0.42, 0.14], steel: [0.78, 0.78, 0.8], brass: [0.78, 0.55, 0.24], wand: [0.2, 0.2, 0.21],
  black: [0.025, 0.025, 0.027], rubber: [0.012, 0.012, 0.013], grey: [0.11, 0.11, 0.12], slot: [0.0, 0.0, 0.0],
  bottle: [0.86, 0.85, 0.82], liquid: [0.82, 0.62, 0.38], gold: [0.86, 0.66, 0.34],
};
const MR = { plastic: [0, 0.42], rubber: [0, 0.72], metal: [1, 0.28], brushed: [1, 0.4], hdpe: [0, 0.6], gloss: [0, 0.22] };

class Kit {
  constructor() { this.parts = []; }
  add(geo, col, mr, { pos = [0, 0, 0], rot = [0, 0, 0], scale = null, colFn = null } = {}) {
    const g = geo.index ? geo : geo;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
      scale ? new THREE.Vector3(...scale) : new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    const n = g.attributes.position.count; const c = new Float32Array(n * 3); const r = new Float32Array(n * 2);
    const p = g.attributes.position;
    for (let i = 0; i < n; i++) {
      const cc = colFn ? colFn(p.getX(i), p.getY(i), p.getZ(i)) : col;
      c.set(cc, i * 3); r.set(mr, i * 2);
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.setAttribute('aMR', new THREE.BufferAttribute(r, 2));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    this.parts.push(g); return this;
  }
  // cylinder along Z from z0 to z1 (z1 < z0 ok)
  cylZ(r0, r1, z0, z1, col, mr, seg = 20, y = 0, x = 0) {
    const h = Math.abs(z1 - z0); const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1, false);
    // CylinderGeometry: radiusTop at +Y -> rotate so +Y maps to +Z direction of (z0 -> z1)
    const dir = Math.sign(z1 - z0) || 1;
    return this.add(g, col, mr, { pos: [x, y, (z0 + z1) / 2], rot: [dir * Math.PI / 2, 0, 0] });
  }
  build() {
    const g = mergeGeometries(this.parts.map((q) => (q.index ? q : q)), false);
    this.parts.forEach((q) => q.dispose());
    g.computeBoundingSphere();
    return g;
  }
}

// trigger gun (shared by both tools). z0 = where the wand enters the gun.
function addGun(k, z0) {
  k.cylZ(0.016, 0.016, z0, z0 - 0.03, C.brass, MR.metal, 16);              // swivel nut (brand gold accent)
  k.add(new THREE.BoxGeometry(0.036, 0.05, 0.15, 2, 2, 4), C.black, MR.plastic, { pos: [0, -0.004, z0 - 0.1] });
  k.add(new THREE.CylinderGeometry(0.02, 0.02, 0.15, 18), C.black, MR.plastic, { pos: [0, 0.01, z0 - 0.1], rot: [Math.PI / 2, 0, 0] });
  k.add(new THREE.BoxGeometry(0.034, 0.14, 0.048, 2, 4, 2), C.grey, MR.rubber, { pos: [0, -0.085, z0 - 0.19], rot: [-0.32, 0, 0] });
  k.add(new THREE.BoxGeometry(0.012, 0.075, 0.014), C.black, MR.gloss, { pos: [0, -0.06, z0 - 0.11], rot: [-0.18, 0, 0] });
  k.add(new THREE.TorusGeometry(0.042, 0.0045, 6, 20, Math.PI * 0.9), C.black, MR.plastic, { pos: [0, -0.07, z0 - 0.135], rot: [0, Math.PI / 2, Math.PI * 0.55] });
  k.cylZ(0.011, 0.011, z0 - 0.21, z0 - 0.25, C.steel, MR.metal, 14, -0.15); // hose fitting under the grip
  // hose: drops away to the floor behind the operator (gun-local, it is mostly outside the frame)
  const crv = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.155, z0 - 0.235), new THREE.Vector3(0, -0.3, z0 - 0.3), new THREE.Vector3(0.04, -0.65, z0 - 0.42),
    new THREE.Vector3(0.1, -1.2, z0 - 0.5), new THREE.Vector3(0.22, -2.2, z0 - 0.62), new THREE.Vector3(0.35, -3.2, z0 - 0.7),
  ]);
  k.add(new THREE.TubeGeometry(crv, 48, 0.0065, 8, false), C.rubber, MR.gloss);
}

export function buildLance() {
  const k = new Kit();
  // 25° quick-connect tip (green = 25°), slit along local Y (the fan opens vertically)
  k.cylZ(0.0072, 0.0085, 0.0, -0.022, C.green, MR.plastic, 6);
  k.add(new THREE.BoxGeometry(0.012, 0.0016, 0.002), C.slot, MR.rubber, { pos: [0, 0, 0.0004] }); // fan slot along local x
  k.cylZ(0.0062, 0.0062, -0.022, -0.04, C.steel, MR.metal, 14);
  k.cylZ(0.0125, 0.0125, -0.04, -0.085, C.brass, MR.brushed, 22);          // quick coupler
  k.cylZ(0.0135, 0.0135, -0.05, -0.058, C.brass, MR.metal, 22);
  k.cylZ(0.0058, 0.0058, -0.085, -0.88, C.wand, MR.brushed, 12);           // wand
  k.cylZ(0.0135, 0.0125, -0.58, -0.84, C.rubber, MR.rubber, 16);           // insulating sleeve
  k.cylZ(0.0142, 0.0142, -0.6, -0.61, C.grey, MR.rubber, 16);
  k.cylZ(0.0142, 0.0142, -0.82, -0.83, C.grey, MR.rubber, 16);
  addGun(k, -0.88);
  return k.build();
}

export function buildFoamCannon() {
  const k = new Kit();
  // adjustable fan head (black, flared) with the slot
  k.cylZ(0.0155, 0.011, 0.0, -0.036, C.black, MR.plastic, 20);
  k.add(new THREE.BoxGeometry(0.022, 0.0025, 0.002), C.slot, MR.rubber, { pos: [0, 0, 0.0004] });
  k.cylZ(0.0165, 0.0165, -0.03, -0.036, C.grey, MR.rubber, 20);
  // brass body + flow knob + air vents
  k.add(new THREE.BoxGeometry(0.042, 0.048, 0.07, 2, 2, 2), C.brass, MR.metal, { pos: [0, 0, -0.072] });
  k.add(new THREE.CylinderGeometry(0.017, 0.017, 0.024, 24), C.black, MR.plastic, { pos: [0, 0.036, -0.072] });
  k.add(new THREE.CylinderGeometry(0.019, 0.019, 0.006, 24), C.grey, MR.rubber, { pos: [0, 0.03, -0.072] });
  k.add(new THREE.CylinderGeometry(0.009, 0.009, 0.02, 16), C.black, MR.plastic, { pos: [0, 0, -0.112], rot: [Math.PI / 2, 0, 0] });
  // 1 L frosted HDPE bottle hanging under the body, tilted back a little, liquid visible through the walls
  const prof = [[0.0, -0.215], [0.034, -0.214], [0.044, -0.205], [0.046, -0.18], [0.046, -0.06], [0.04, -0.035], [0.022, -0.022], [0.021, -0.006], [0.0, -0.006]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const lvl = -0.11;
  k.add(new THREE.LatheGeometry(prof, 28), C.bottle, MR.hdpe, { pos: [0, -0.02, -0.074], rot: [0.16, 0, 0], colFn: (x, y) => (y < -0.02 + lvl ? C.liquid : C.bottle) });
  k.add(new THREE.CylinderGeometry(0.024, 0.024, 0.016, 24), C.black, MR.plastic, { pos: [0, -0.028, -0.074], rot: [0.16, 0, 0] });
  // quick plug + short wand to the gun
  k.cylZ(0.0095, 0.0095, -0.107, -0.15, C.steel, MR.metal, 16);
  k.cylZ(0.0125, 0.0125, -0.15, -0.19, C.brass, MR.brushed, 20);
  k.cylZ(0.0058, 0.0058, -0.19, -0.42, C.wand, MR.brushed, 12);
  addGun(k, -0.42);
  return k.build();
}

export function createToolMaterial(envTex) {
  const mat = new THREE.MeshStandardMaterial({ name: 'LUMEN_wash_tool', vertexColors: true, roughness: 1, metalness: 1, envMap: envTex, envMapIntensity: 1 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMR; varying vec2 vMR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMR = aMR;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMR;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMR.y;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMR.x;');
  };
  mat.customProgramCacheKey = () => 'lumen-wash-tool-1';
  return mat;
}

// place a tool: tip at `tip`, jet direction `dir` (unit), `up` hint -> writes obj.matrix
const _x = new THREE.Vector3(); const _y = new THREE.Vector3(); const _z = new THREE.Vector3();
export function placeTool(obj, tip, dir, upHint) {
  _z.copy(dir).normalize();
  _x.crossVectors(upHint, _z); if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0); _x.normalize();
  _y.crossVectors(_z, _x);
  obj.matrix.makeBasis(_x, _y, _z).setPosition(tip);
  obj.matrixWorldNeedsUpdate = true;
}
