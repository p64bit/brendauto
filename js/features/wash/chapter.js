// WASH chapter — touchless wash as a real process (owner: Agent C · wash).
// snow foam from a foam cannon -> dwell (foam drains with the dirt) -> 25° fan jet rinses in passes -> clean wet paint.
// state() is a pure function of the local time u (scrub-safe); the script lives in fields.js (phasesAt).
import * as THREE from 'three';
import { mix, smooth, seg } from '../../three/util.js';
import { phasesAt, PATH, samplePath, rinseZ } from './fields.js';

const tmp = { p: new THREE.Vector3(), n: new THREE.Vector3() };
const act = new THREE.Vector3();

export default {
  id: 'wash',
  // [u, camPos, lookAt, fov, shiftX, mobilePull] — car: x ±1, y 0..1.4, z ±2.5 (front +z), camera side +x
  keys: [
    [0.02, [5.9, 1.45, 3.6], [0.25, 0.68, 0.7], 32, 0.12, 1.2],      // arrive from the rewind: 3/4 front
    [0.12, [3.4, 1.35, 3.6], [0.8, 0.8, 1.3], 32, 0.08, 1.25],       // foam cannon opens on the front wing / hood
    [0.23, [2.7, 0.8, 2.4], [0.75, 0.72, -0.5], 30, 0.05, 1.3],      // along the flank: foam lands on the doors
    [0.35, [4.7, 2.55, -3.5], [0.1, 0.62, -0.25], 31, 0.1, 1.2],     // wide high 3/4 rear: the whole car in foam
    [0.45, [2.3, 0.32, -3.4], [0.85, 0.45, -0.8], 30, 0.05, 1.3],    // low rear: dirty foam drains off the sill
    [0.55, [3.2, 1.25, -4.3], [0.55, 0.72, -1.7], 30, 0.08, 1.25],   // rinse starts at the rear: first stripes, backlit spray
    [0.66, [2.55, 0.95, -2.4], [0.9, 0.72, 0.0], 28, 0.05, 1.3],     // along the flank: clean stripes in front, jet cuts the doors
    [0.77, [2.6, 0.45, -0.1], [0.9, 0.5, 1.6], 29, 0.05, 1.3],       // low: jet on the front wheel / wing
    [0.86, [3.7, 1.15, 4.0], [0.6, 0.75, 1.9], 30, 0.08, 1.25],      // last strokes on the nose
    [0.94, [4.6, 1.2, 4.7], [0.2, 0.72, 0.6], 32, 0.1, 1.2],         // clean wet car, rivulets and beads
  ],
  anchors: [0.4, 0.94], // reduced motion: "in foam" and "clean & wet"
  init(S) {
    S.foamY = 2; S.rinseY = 2; S.rinseGlow = 0;
    S.f.wash = { ph: phasesAt(-1), jetP: new THREE.Vector3(0, -9, 0), jetN: new THREE.Vector3(1, 0, 0), aimP: new THREE.Vector3(0, -9, 0), aimN: new THREE.Vector3(1, 0, 0) };
  },
  state(c) {
    const { S, u } = c; const w = S.f.wash;
    const ph = w.ph = phasesAt(u);
    if (PATH.ready) {
      samplePath(PATH.jet, ph.r, tmp); w.jetP.copy(tmp.p); w.jetN.copy(tmp.n);
      samplePath(PATH.foam, ph.fA, tmp); w.aimP.copy(tmp.p); w.aimN.copy(tmp.n);
    }
    // legacy fields (phase 1 contract): rough foam / rinse fronts, no glow band any more
    S.foamY = mix(2.0, -0.35, ph.fA); S.rinseY = mix(2.0, -0.35, ph.r); S.rinseGlow = 0;
    // sound (G-sound): continuous 0..1 levels
    if (c.active || (u > -0.05 && u < 1.15)) {
      S.sfx.foam = ph.gun;
      S.sfx.jet = ph.jet;
      S.sfx.water = Math.max(ph.drip * 0.3, ph.jet * 0.85, ph.runoff * 0.55 * (1 - smooth(seg(u, 0.9, 1.1))));
      S.sfx.pan_jet = Math.max(-1, Math.min(1, -w.jetP.z / 2.6)) * ph.jet;
      S.sfx.dwell = smooth(ph.fA) * (1 - smooth(ph.r)); // [integrator] foam sitting on the body (G-sound: hiss), replaces the stub
    } else { S.sfx.foam = 0; S.sfx.jet = 0; S.sfx.water = 0; S.sfx.pan_jet = 0; S.sfx.dwell = 0; }
  },
  // camera operator follows the action a little: look-at drifts toward the foam cannon aim; during the rinse it
  // tracks the progress of the strokes along the car (z) but not their up/down motion (no nodding)
  pose(c, P) {
    const w = c.S.f.wash; const ph = w.ph; if (!PATH.ready) return;
    const kg = ph.gun * 0.22; const kj = ph.jet * 0.25;
    if (kg > 0.001) { act.copy(w.aimP); P.tgt.lerp(act, kg); }
    if (kj > 0.001) { act.set(mix(P.tgt.x, w.jetP.x, 0.5), mix(P.tgt.y, w.jetP.y, 0.15), rinseZ(ph.r)); P.tgt.lerp(act, kj); }
    const dz = (w.aimP.z - P.tgt.z) * 0.3 * ph.gun + (rinseZ(ph.r) - P.tgt.z) * 0.22 * ph.jet;
    if (P.pos) { P.pos.z += dz; P.tgt.z += dz; }
  },
};
