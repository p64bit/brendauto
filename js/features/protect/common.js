// PROTECT shared helpers (owner: Agent E · protect): surface frames on the hood, procedural tool geometry, env sync.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { HOOD } from './hood.js';
import { SH, sheetXZ, sheetW } from './timing.js';

// world point + normal of the hood at sheet coords (s, t)
export function surfAt(s, t, o = {}) {
  sheetXZ(s, t, o); o.y = HOOD.h(o.x, o.z); o.n = HOOD.n(o.x, o.z, o.n || {}); return o;
}
// world tangent direction of a sheet-space direction (ms, mt) at (s, t), projected on the surface plane n
export function sheetDir(s, t, ms, mt, n, out) {
  const W = sheetW(t), dW = -2 * SH.w1 * t;
  const dxs = W, dzs = -2 * t * SH.zc * s, dxt = s * dW, dzt = SH.zf - SH.zc * s * s - SH.zb;
  out.set(ms * dxs + mt * dxt, 0, ms * dzs + mt * dzt);
  out.y = -(n.x * out.x + n.z * out.z) / Math.max(0.2, n.y); // lie in the tangent plane
  const l = out.length(); if (l < 1e-6) out.set(1, 0, 0); else out.multiplyScalar(1 / l);
  return out;
}

export function rrShape(w, h, r) {
  const s = new THREE.Shape(); const x = -w / 2, y = -h / 2; r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
}
// rounded slab: w (x) × h (y) × d (z), corner radius r, edge bevel b; smooth normals
export function rrSlab(w, h, d, r, b, curve = 5) {
  b = Math.min(b, d * 0.45, w * 0.2, h * 0.2);
  const g = new THREE.ExtrudeGeometry(rrShape(w - 2 * b, h - 2 * b, Math.max(0.0008, r - b)), { depth: Math.max(1e-4, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: curve });
  g.translate(0, 0, -(d - 2 * b) / 2);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  const m = mergeVertices(g, 1e-5); m.computeVertexNormals(); g.dispose();
  return m;
}

// physical materials of this feature follow the stage env (PMREM may be rebuilt) + its intensity/rotation
export const ENV = {
  mats: [],
  add(m) { this.mats.push(m); return m; },
  sync(stage, paint, k = 1) {
    const tex = stage.envTex; const I = paint.envMapIntensity * k; const R = paint.envMapRotation;
    for (const m of this.mats) {
      if (m.envMap !== tex) m.envMap = tex;
      m.envMapIntensity = I * (m.userData.envK ?? 1);
      if (R && m.envMapRotation) m.envMapRotation.copy(R);
    }
  },
};
export function phys(o, envK = 1) { const m = new THREE.MeshPhysicalMaterial(o); m.userData.envK = envK; return ENV.add(m); }

// basis from x/y axes (y kept exact) -> Matrix4 with position + uniform/axis scale
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
export function frame(obj, pos, xAxis, yAxis, sx = 1, sy = 1, sz = 1) {
  _y.copy(yAxis).normalize(); _z.crossVectors(xAxis, _y).normalize(); _x.crossVectors(_y, _z).normalize();
  const e = obj.matrix.elements;
  e[0] = _x.x * sx; e[1] = _x.y * sx; e[2] = _x.z * sx; e[3] = 0;
  e[4] = _y.x * sy; e[5] = _y.y * sy; e[6] = _y.z * sy; e[7] = 0;
  e[8] = _z.x * sz; e[9] = _z.y * sz; e[10] = _z.z * sz; e[11] = 0;
  e[12] = pos.x; e[13] = pos.y; e[14] = pos.z; e[15] = 1;
  obj.matrixWorldNeedsUpdate = true;
  return obj;
}

// QA switch (?prOff or window.__prOff = true): hide the whole chapter (objects + paint layer) to measure its own cost
const QA_URL = typeof location !== 'undefined' && location.search.includes('prOff');
export const qaOff = () => (typeof window !== 'undefined' && window.__prOff !== undefined ? !!window.__prOff : QA_URL);

// tiny deterministic RNG
export function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
