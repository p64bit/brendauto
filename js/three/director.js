// LUMEN director (owner: integrator): scroll progress p -> camera pose + scene state S.
// Camera keys and states live in the chapter modules (js/features/<id>/chapter.js) in LOCAL chapter time.
// Everything here is a pure function of p (seekable, reversible).
import * as THREE from 'three';
import { CHAPTERS } from '../features/registry.js';
import { SEGMENTS, uOf, pOf } from '../timeline.js';
import { clamp01, seg, smooth, mix } from './util.js';
export { clamp01, seg, smooth, ease } from './util.js';

// [p, camera pos, look target, vertical fov, horizontal frame shift (+ = car to the right), mobile pull-back]
export const KEYS = CHAPTERS.flatMap((ch) => (ch.keys || []).map((k) => [pOf(ch.id, k[0]), ...k.slice(1)])).sort((a, b) => a[0] - b[0]);
const ANCHORS = CHAPTERS.flatMap((ch) => (ch.anchors || []).map((u) => pOf(ch.id, u))).sort((a, b) => a - b);

// Fritsch–Carlson monotone cubic through (xs, ys)
export function monotone(xs, ys) {
  const n = xs.length; const d = []; const m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i]; const b = m[i + 1] / d[i]; const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i]; const t = (x - xs[i]) / h; const t2 = t * t; const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

export class Director {
  constructor(info) {
    const ps = KEYS.map((k) => k[0]);
    this.posCurve = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k[1])), false, 'centripetal');
    this.tgtCurve = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k[2])), false, 'centripetal');
    this.u = monotone(ps, ps.map((_, i) => i / (ps.length - 1)));
    this.fov = monotone(ps, KEYS.map((k) => k[3]));
    this.shift = monotone(ps, KEYS.map((k) => k[4]));
    this.mob = monotone(ps, KEYS.map((k) => k[5] ?? 1.15));
    this.zA = (info?.zMin ?? -2.5) - 0.8; this.zB = (info?.zMax ?? 2.5) + 0.8;
    this.pose = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 30, shiftX: 0, shiftY: 0 };
    // S.f.<id>: free per-feature namespace · S.sfx.<signal>: 0..1 sound signals for js/audio (see docs/AGENTS.md)
    const S = this.state = { env: 1, rewindFx: 0, gate: { z: 0, power: 0, color: new THREE.Color() }, glow: {}, f: {}, sfx: {} };
    for (const ch of CHAPTERS) ch.init?.(S);
    // one reusable context object handed to chapter hooks
    this.c = {
      p: 0, u: 0, t: 0, i: 1, active: false, aspect: 1.6, S, info, zA: this.zA, zB: this.zB,
      offerGate: (power, z, color) => { if (power > S.gate.power) { S.gate.power = power; S.gate.z = z; S.gate.color.copy(color); } },
    };
  }

  ctx(ch, p) {
    const c = this.c; const [a, b] = SEGMENTS[ch.id];
    c.p = p; c.u = uOf(p, ch.id); c.t = clamp01(c.u); c.active = p >= a && p < b; c.i = 1;
    return c;
  }

  cameraAt(p, aspect = 1.6, quantize = null) {
    const P = this.pose;
    const q = quantize ? quantize(p) : p;
    const u = clamp01(this.u(q));
    this.posCurve.getPoint(u, P.pos); this.tgtCurve.getPoint(u, P.tgt);
    P.fov = this.fov(q); P.shiftX = this.shift(q); P.shiftY = 0;
    this.c.aspect = aspect;
    for (const ch of CHAPTERS) if (ch.pose) { const c = this.ctx(ch, q); if (c.active) ch.pose(c, P); }
    if (aspect < 0.9) { // portrait phones: pull back, frame the car above the text, widen fov
      const dir = P.pos.clone().sub(P.tgt);
      P.pos.copy(P.tgt).addScaledVector(dir, this.mob(q)); P.pos.y += 0.2;
      const k = Math.pow(1.25 / Math.max(aspect, 0.3), 0.62);
      P.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(P.fov) / 2) * k));
      P.shiftX = 0;
      P.shiftY = mix(0.25, 0.16, smooth(seg(q, 0.02, 0.07))) + 0.11 * smooth(seg(q, 0.84, 0.9));
    } else if (aspect < 1.25) { P.shiftX *= 0.5; }
    return P;
  }

  // intro i: 0..1 (preloader -> hero). Chapters with an intro() hook (hero) blend the reveal into the scroll pose.
  applyIntro(i, p) {
    if (i >= 1) return;
    for (const ch of CHAPTERS) if (ch.intro) { const c = this.ctx(ch, p); c.i = i; ch.intro(c, this.pose); }
  }

  statesAt(p) {
    const S = this.state;
    S.env = 1; S.gate.power = 0;
    for (const ch of CHAPTERS) ch.state?.(this.ctx(ch, p));
    return S;
  }
}

// Reduced motion: hold the camera on a few calm poses (chapter "anchors") instead of a continuous flight.
export function quantizeReduced(p) {
  let best = ANCHORS[0] ?? 0;
  for (const a of ANCHORS) if (p >= a - 0.04) best = a;
  return best;
}
