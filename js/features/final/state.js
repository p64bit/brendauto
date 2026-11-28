// FINAL headlight switch-on sequence (owner: F-lights). Pure function of the chapter's local time u -> scrub-safe,
// reversible, identical on every device. Shared by chapter.js (S), surface.js (car shader) and system.js (emitters/beams).
import { seg, smooth } from '../../three/util.js';

export const HEAD_END = 0.285714; // local u where the camera lands on the final key: everything is on

// t: 0 parked/off -> 0.12 DRL light-guide starts running inner->outer -> 0.36..0.50 three LED slots pop one by one
// -> 0.56 low beam ignites (short cold pulse) -> 0.58..0.90 beams + floor pool fill the studio haze.
export function headState(u, o = {}) {
  const t = seg(u, 0, HEAD_END);
  o.t = t;
  o.wake = smooth(seg(t, 0.06, 0.12)) * (1 - smooth(seg(t, 0.12, 0.3)));   // ECU wake-up: faint pre-glow
  o.run = smooth(seg(t, 0.12, 0.42));                                        // DRL front position along the guide
  o.drl = smooth(seg(t, 0.12, 0.17));
  o.s0 = smooth(seg(t, 0.36, 0.40)); o.s1 = smooth(seg(t, 0.41, 0.45)); o.s2 = smooth(seg(t, 0.46, 0.50));
  o.low = smooth(seg(t, 0.56, 0.63));
  o.flash = smooth(seg(t, 0.56, 0.6)) * (1 - smooth(seg(t, 0.6, 0.82)));
  o.beam = smooth(seg(t, 0.58, 0.9));
  o.drlI = o.drl * (1 - 0.35 * o.low);                                      // DRL dims to position level with low beam
  o.tail = smooth(seg(t, 0.12, 0.2));                                       // rear position lights wake with the DRL
  o.tailRun = smooth(seg(t, 0.12, 0.4));                                    // ...and sweep inner->outer across both LED blocks
  return o;
}
