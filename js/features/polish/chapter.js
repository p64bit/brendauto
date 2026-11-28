// POLISH chapter (owner: Agent D · polish): machine polishing of a bonnet test panel (50/50 with masking tape),
// then a time-lapse of the whole car. Beats + pad path live in plan.js (shared with the surface layer + system).
import * as THREE from 'three';
import { seg, smooth, mix, clamp01 } from '../../three/util.js';
import { BEAT, padAt, SHARED } from './plan.js';
const _s = {};

const _p = {}; const _a = new THREE.Vector3(); const _c = new THREE.Vector3(); const _m = new THREE.Vector3(); const _o = new THREE.Vector3();
const CU_OFF = new THREE.Vector3(1.22, 0.62, 1.16);   // medium shot: camera offset from the (smoothed) pad
const CU_MAC = new THREE.Vector3(-0.36, 0.16, 0.6);    // macro: low, grazing, machine in profile, pad + its reflection fill the frame
const CU_MID = new THREE.Vector3(0.34, 0.93, 1.6);  // centre of the test panel

export default {
  id: 'polish',
  // [u, camera pos, look target, fov, frame shift (- = car left: the caption is on the right), mobile pull-back]
  keys: [
    [0.02, [-0.95, 2.55, 4.35], [0.05, 0.86, 1.5], 30, -0.06, 1.2],
    [0.12, [-0.35, 2.15, 3.75], [0.28, 0.88, 1.55], 29, -0.1, 1.2],
    [0.38, [1.45, 1.42, 2.95], [0.32, 0.9, 1.62], 27, -0.12, 1.25],
    [0.6, [1.55, 1.5, 2.6], [0.3, 0.9, 1.6], 28, -0.12, 1.25],
    [0.71, [-0.12, 1.62, 3.85], [0.03, 0.87, 1.6], 27, -0.07, 1.2],
    [0.8, [0.3, 1.9, 3.95], [0.05, 0.86, 1.5], 29, -0.07, 1.2],
    [0.965, [4.5, 1.65, 4.3], [0.0, 0.62, 0.15], 32, -0.08, 1.15],
  ],
  anchors: [0.1, 0.69], // reduced motion: "defects" (tape + inspection lamp) / "after" (50/50)
  init(S) { S.polish = 0; S.glow.polish = 0; S.f.polish = { u: -9, dry: 0, sweep: 0, def: 0 }; S.sfx.polisher = 0; S.sfx.polisherLoad = 0; },
  state(c) {
    const { S, u } = c; const F = S.f.polish;
    F.u = u;
    F.dry = smooth(seg(u, BEAT.dry[0], BEAT.dry[1]));
    const sw = seg(u, BEAT.sweep[0], BEAT.sweep[1]); F.sweep = u > BEAT.sweep[0] ? mix(sw, smooth(sw), 0.5) : 0;
    F.def = smooth(seg(u, -0.1, 0.03));
    S.polish = clamp01(0.3 * seg(u, BEAT.passA[0], BEAT.passB[1]) + 0.7 * F.sweep);
    S.glow.polish = 0;
    if (c.active) {
      const p = padAt(u, _p); const air = Math.min(1, p.lift * 8);
      S.sfx.polisher = p.on * (0.82 + 0.18 * p.load) * (1 - 0.12 * air);
      S.sfx.polisherLoad = p.on * p.load * (1 - air);
    } else { S.sfx.polisher = 0; S.sfx.polisherLoad = 0; }
  },
  // close-up: follow the (smoothed) pad from a low front-right angle while it works
  // macro (pass A start): low grazing camera rides along with the pad, then eases out to the medium panel shot
  pose(c, P) {
    const u = c.u;
    const w = smooth(seg(u, 0.165, 0.235)) * (1 - smooth(seg(u, 0.565, 0.635)));
    if (w <= 0) return;
    const mac = smooth(seg(u, 0.175, 0.235)) * (1 - smooth(seg(u, 0.3, 0.375)));
    _a.set(0, 0, 0); let y = 0;
    for (let i = -3; i <= 3; i++) { padAt(u + i * 0.009, _p); _a.x += _p.x; _a.z += _p.z; }
    _a.multiplyScalar(1 / 7);
    padAt(u, _p);
    // macro target: between the row centre and the pad itself; medium: pulled towards the panel centre
    const port = c.aspect < 1; // portrait: no caption beside the pad -> keep the machine itself centred
    _m.set(mix(_a.x, _p.x, port ? 0.85 : 0.5) + (port ? 0.0 : 0.07), 0, mix(_a.z, _p.z, port ? 0.8 : 0.6));
    y = (SHARED.hf ? SHARED.hf.sample(_m.x, _m.z, _s).y : 0.86) + 0.06;
    _a.y = CU_MID.y; _a.lerp(CU_MID, 0.6);
    _m.y = y;
    const pull = port ? 1.45 : 1;
    _a.lerp(_m, mac);
    _o.copy(CU_OFF).lerp(CU_MAC, mac).multiplyScalar(pull);
    _c.copy(_a).add(_o);
    P.pos.lerp(_c, w); P.tgt.lerp(_a, w);
    P.fov = mix(P.fov, mix(25, 30, mac), w); P.shiftX = mix(P.shiftX, mix(-0.18, -0.16, mac), w);
  },
};
