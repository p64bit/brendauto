// PROTECT chapter — PPF film (wet install) + water test (owner: Agent E · protect). Round 2: no ceramic.
// No gate / lamp sweep: the process itself is the show (see timing.js for the story and the phases).
import { protectState, PH, SQ_C, sqPose } from './timing.js';
import { BEADS } from './beads.js';
import { HOOD } from './hood.js';
import { surfAt } from './common.js';
import { seg, smooth } from '../../three/util.js';

const bumpW = (u, a, b, w) => smooth(seg(u, a, a + w)) * (1 - smooth(seg(u, b - w, b)));
const T = {}, Q = {}, F = {};

// world point the camera gently follows: the active tool (pure function of u)
function focusAt(u, o) {
  const st = protectState(u, T);
  sqPose(st.q, Q);
  surfAt(Math.max(-1, Math.min(1, Q.s)), Math.max(0, Math.min(1, Q.t)), o); return o;
}

export default {
  id: 'protect',
  // [u, camera pos, target, fov, shiftX (+ = car right, caption is on the left), mobile pull-back]
  keys: [
    [0.06, [3.0, 2.35, 4.9], [0.1, 0.8, 1.6], 32, 0.08, 1.25],
    [0.17, [2.4, 2.45, 4.4], [0.0, 0.95, 1.8], 30, 0.08, 1.3],
    [0.27, [1.75, 1.7, 3.7], [0.1, 0.86, 1.85], 28, 0.08, 1.35],
    [0.385, [1.6, 1.5, 3.4], [0.3, 0.86, 1.8], 27, 0.08, 1.4],
    [0.51, [-1.25, 1.6, 3.6], [-0.3, 0.84, 1.85], 28, 0.09, 1.4],
    [0.615, [0.5, 1.08, 3.45], [0.05, 0.74, 2.3], 26, 0.08, 1.4],
    [0.69, [-2.2, 1.65, 3.5], [0.0, 0.95, 1.75], 30, 0.09, 1.35],
    [0.79, [-1.3, 1.03, 2.1], [0.05, 0.86, 1.95], 24, 0.08, 1.45],
    [0.95, [-1.05, 0.95, 2.9], [0.1, 0.78, 2.15], 25, 0.08, 1.45],
  ],
  anchors: [0.38, 0.62, 0.88],
  init(S) { S.film = 0; S.beads = 0; S.glow.film = 0; S.f.protect = protectState(-1, {}); },
  state(c) {
    const { S, u } = c;
    const st = protectState(u, S.f.protect);
    S.film = st.filmDone;
    S.beads = st.form * (1 - smooth(seg(u, 0.95, 1.03)));
    S.glow.film = 0;
    const x = S.sfx;
    x.spray = Math.max(st.puff1, st.puff2);
    let sq = 0;
    if (st.sqContact) { const f = st.q - Math.floor(st.q); sq = smooth(seg(f, 0, 0.05)) * (1 - smooth(seg(f, SQ_C - 0.05, SQ_C))); }
    x.squeegee = sq;
    x.applicator = 0; // round 2: no ceramic applicator / towel (signal kept at 0 for the sound engine)
    // beads: share of drops actually rolling / dripping off (from the deterministic bead simulation), 0 while they sit
    let bd = 0;
    if (st.roll > 0 && st.roll < 1) {
      if (BEADS.act) { const kf = st.roll * BEADS.K; const k0 = Math.min(BEADS.K - 1, Math.floor(kf)); const a = BEADS.act; bd = a[k0] + (a[k0 + 1] - a[k0]) * (kf - k0); }
      else bd = bumpW(st.roll, 0, 1, 0.12);
      bd *= 1 - smooth(seg(u, 0.95, 1.0));
    }
    x.beads = bd;
    x.cure = 0; // round 2: no IR curing
    if (st.sqVis) { sqPose(st.q, Q); x.pan_squeegee = Math.max(-1, Math.min(1, Q.s * 0.7)); } else x.pan_squeegee = 0;
  },
  pose(c, P) {
    if (!HOOD.ready) return;
    const u = c.u;
    const w = 0.3 * bumpW(u, PH.sq[0], PH.sq[1], 0.03);
    if (w <= 0.001) return;
    let fx = 0, fy = 0, fz = 0;
    for (let i = -2; i <= 2; i++) { focusAt(u + i * 0.005, F); fx += F.x; fy += F.y; fz += F.z; }
    fx /= 5; fy /= 5; fz /= 5;
    const dx = (fx - P.tgt.x) * w, dy = (fy - P.tgt.y) * w * 0.5, dz = (fz - P.tgt.z) * w;
    P.tgt.x += dx; P.tgt.y += dy; P.tgt.z += dz;
    P.pos.x += dx * 0.6; P.pos.y += dy * 0.6; P.pos.z += dz * 0.6;
  },
};
