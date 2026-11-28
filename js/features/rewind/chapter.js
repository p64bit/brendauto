// REWIND chapter — «Так она к нам приехала» (owner: B-dirt).
// Tape rewind as a reverse time-lapse: the dirt of ~2 weeks comes back layer by layer (dust -> wheel spray & brake dust ->
// rain streaks & water spots -> de-icing reagent -> bugs -> wiper arcs), VHS "◀◀" while rewinding, "▮▮ ПАУЗА" on the
// day of arrival. state() is a PURE function of scroll (c.u) — reverse scrubbing / cold seeks give the same frame.
import { seg, smooth, bump } from '../../three/util.js';

const g = (u, a, b) => smooth(seg(u, a, b));
// QA camera override: ?rwcam=front|side|rear|wheel|rwheel|glass|low (only while this chapter is active)
const CAM = (() => { try { return new URLSearchParams(location.search).get('rwcam'); } catch (e) { return null; } })();
const SHOTS = {
  front: [[4.7, 1.1, 5.3], [0, 0.55, 0.45], 30],
  side: [[6.6, 0.95, -0.05], [0, 0.55, -0.05], 31],
  rear: [[4.5, 1.35, -5.7], [0, 0.55, -0.65], 30],
  wheel: [[2.25, 0.5, 2.55], [0.77, 0.36, 1.55], 30],
  rwheel: [[2.5, 0.55, -2.55], [0.77, 0.36, -1.45], 30],
  glass: [[1.9, 2.35, 3.3], [0, 1.0, 0.65], 32],
  low: [[3.0, 0.32, -3.9], [0.7, 0.3, -1.6], 34],
  nose: [[1.35, 0.62, 3.75], [0.25, 0.5, 2.35], 32],
  tail: [[1.1, 0.95, -4.2], [0.2, 0.75, -2.45], 34],
};

export const RW_TIMES = { // local u windows of every layer (also used by the OSD legend in system.js)
  dust: [0.04, 0.34], spray: [0.12, 0.5], brake: [0.1, 0.48], grime: [0.06, 0.6], streak: [0.26, 0.58], spots: [0.2, 0.56],
  salt: [0.38, 0.68], bugs: [0.5, 0.72], glass: [0.06, 0.46], wiper: [0.58, 0.7], aged: [0.02, 0.4],
};
export const RW_PAUSE = [0.76, 0.82];

export default {
  id: 'rewind',
  keys: [
    [0.18, [5.3, 0.95, 4.25], [0, 0.5, 0.85], 30, 0.13, 1.8],
    [0.5, [4.15, 0.62, -0.45], [0, 0.42, -0.95], 33, 0.12, 1.9],
    [0.88, [4.8, 1.38, -5.25], [0, 0.56, -0.95], 31, 0.13, 1.9],
  ],
  anchors: [0.88],
  init(S) {
    S.rewind = 0; S.rewindFx = 0; S.glow.rewind = 0; S.sfx.rewind = 0; S.sfx.rewindPause = 0;
    S.f.rewind = { days: 0, pause: 0 }; for (const k of Object.keys(RW_TIMES)) S.f.rewind[k] = 0;
  },
  state(c) {
    const { S, u } = c; const f = S.f.rewind;
    for (const [k, [a, b]] of Object.entries(RW_TIMES)) f[k] = g(u, a, b);
    f.pause = g(u, RW_PAUSE[0], RW_PAUSE[1]);
    f.days = 14 * g(u, 0.04, 0.74);
    S.rewind = g(u, 0.03, 0.74);                               // 0 = clean (now) -> 1 = car as it arrived
    const rew = g(u, -0.03, 0.05) * (1 - g(u, 0.7, 0.79));      // tape running backwards
    const glitch = bump(seg(u, 0.75, 0.83), 0.3);               // tracking hiccup when the tape stops
    S.rewindFx = 0.62 * rew + 0.5 * glitch;                     // VHS look in the Finish pass (stage.js uRew)
    S.sfx.rewind = rew;                                         // 0..1 tape whirr
    S.sfx.rewindPause = glitch;                                 // 0..1 pulse: tape stop / pause clunk
    S.glow.rewind = 0;
  },
  pose(c, P) {
    const k = window.__rwcam || CAM; const s = Array.isArray(k) ? k : (k && SHOTS[k]); if (!s) return; // QA only
    P.pos.set(...s[0]); P.tgt.set(...s[1]); P.fov = s[2]; P.shiftX = 0;
  },
};
