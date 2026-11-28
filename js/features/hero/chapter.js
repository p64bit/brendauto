// HERO chapter (owner: integrator). First screen + intro reveal (preloader -> hero).
// Keys: [u (local time in this chapter's window, see js/timeline.js), camPos, lookAt, fovDeg, shiftX (+ = car to the right), mobilePullBack]
import * as THREE from 'three';
import { seg, smooth, ease, mix, bump } from '../../three/util.js';
import { SEGMENTS } from '../../timeline.js';

const WARM = new THREE.Color('#ffe0ad');
const FROM_POS = new THREE.Vector3(3.2, 0.55, 4.6);
const FROM_TGT = new THREE.Vector3(0, 0.62, 0.6);

export default {
  id: 'hero',
  keys: [
    [0.0, [5.7, 1.12, 7.5], [0, 0.62, 0.15], 30, 0.2, 1.08],
    [0.714286, [6.2, 1.2, 6.4], [0, 0.62, 0.1], 30, 0.17, 1.1],
  ],
  anchors: [0],
  init(S) { S.reveal = 0; S.glow.reveal = 0; },
  state(c) { c.S.reveal = 0; c.S.glow.reveal = 0; },
  // intro i: 0..1 — low dolly into the hero pose + warm reveal sweep (hero layer band + light gate).
  intro(c, P) {
    const { S, i } = c;
    const k = ease(seg(i, 0.0, 1.0));
    P.pos.lerpVectors(FROM_POS, P.pos, k);
    P.tgt.lerpVectors(FROM_TGT, P.tgt, k);
    S.env *= smooth(seg(i, 0.28, 0.85));
    if (c.p < SEGMENTS.hero[1]) {
      const s = seg(i, 0.02, 0.62);
      S.reveal = s; S.glow.reveal = 1.6 * bump(s, 0.07);
      S.gate.z = mix(c.zB, c.zA, s); S.gate.power = bump(s, 0.07); S.gate.color.copy(WARM);
    }
  },
};
