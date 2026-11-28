// FINAL chapter — result + headlights switch-on (owner: F-lights).
import { headState } from './state.js';

export default {
  id: 'final',
  keys: [
    [0.285714, [-7.2, 1.25, 8.8], [0, 0.6, 0.1], 30, -0.22, 1.05],
    [1.0, [-7.5, 1.2, 8.5], [0, 0.6, 0.1], 30, -0.22, 1.05],
  ],
  anchors: [0.571429],
  init(S) { S.head = 0; S.f.final = headState(0); S.sfx.head = 0; },
  state(c) {
    const H = headState(c.u, c.S.f.final);   // S.f.final: { t, wake, run, drl, drlI, s0..s2, low, flash, beam }
    c.S.head = H.low;                         // 0..1 low beam (read by stage: fx/floor uniforms)
    c.S.sfx.head = H.low;                     // sound: crosses 0.5 at ignition (both scroll directions)
  },
};
