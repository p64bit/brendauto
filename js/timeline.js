// LUMEN film timeline: the ONLY place where chapter windows live (scroll progress p: 0..1 over #film).
// Chapters, layers, systems and sound work in LOCAL chapter time:
//   u = (p - start) / (end - start)  (unclamped)   t = clamp01(u)
// Agents: do not edit SEGMENTS in your branch. Test pacing with the URL override instead:
//   ?stretch=wash:1.6,polish:1.3   -> those chapters get 1.6x / 1.3x more scroll, all others keep their absolute length
//   ?film=1.2                      -> whole film 1.2x longer (slower scroll)
// and write the value you want in your report ("stretch wash:1.6"): the integrator bakes it into SEGMENTS + .film height.
import { clamp01 } from './three/util.js';

// Baked pacing (integrator, phase 2): stretch rewind:1.4 (B), wash:1.4 (C), polish:1.5 (D), protect:1.5 (E) applied to the
// phase-1 windows {hero .07, rewind .072-.165, wash .175-.415, polish .43-.6, protect .615-.815, final .86-1}; .film grew x1.318
// (900vh -> 1186vh, mobile 820vh -> 1081vh). ?stretch= / ?film= still work on top of these values.
export const SEGMENTS = {
  hero: [0.0, 0.0531],
  rewind: [0.0546, 0.1534],
  wash: [0.161, 0.4159],
  polish: [0.4272, 0.6207],
  protect: [0.6321, 0.8597],
  final: [0.8938, 1.0],
};

// Dev pacing override (see header). Mutates SEGMENTS before anything else reads it; FILM_SCALE grows .film (main.js).
function applyPacing() {
  let q; try { q = new URLSearchParams(location.search); } catch (e) { return 1; }
  const film = parseFloat(q.get('film')) > 0 ? parseFloat(q.get('film')) : 1;
  const st = {};
  for (const s of (q.get('stretch') || '').split(',')) { const [k, v] = s.split(':'); if (SEGMENTS[k] && parseFloat(v) > 0) st[k] = parseFloat(v); }
  if (!Object.keys(st).length) return film;
  let shift = 0; const out = {};
  for (const id of Object.keys(SEGMENTS)) {
    const [a, b] = SEGMENTS[id]; const na = a + shift; const nb = na + (b - a) * (st[id] || 1);
    shift += (b - a) * ((st[id] || 1) - 1); out[id] = [na, nb];
  }
  const total = 1 + shift;
  for (const id of Object.keys(SEGMENTS)) SEGMENTS[id] = [out[id][0] / total, out[id][1] / total];
  return total * film;
}
export const FILM_SCALE = applyPacing();

export const uOf = (p, id) => { const span = SEGMENTS[id]; return span ? (p - span[0]) / (span[1] - span[0]) : -1; };
export const tOf = (p, id) => clamp01(uOf(p, id));
export const pOf = (id, u) => { const span = SEGMENTS[id]; return span ? span[0] + (span[1] - span[0]) * u : 0; };
export const activeChapter = (p) => Object.keys(SEGMENTS).find((k) => p >= SEGMENTS[k][0] && p < SEGMENTS[k][1]) || null;

const S = SEGMENTS;
// caption (chapter text) windows for main.js
export const CAPTIONS = [
  { key: 'rewind', tin: S.rewind[0], tout: S.rewind[1], side: 'left', cool: true },
  { key: 'wash', tin: S.wash[0], tout: S.wash[1], side: 'left' },
  { key: 'polish', tin: S.polish[0], tout: S.polish[1], side: 'right' },
  { key: 'protect', tin: S.protect[0], tout: S.protect[1], side: 'left', cool: true },
  { key: 'final', tin: S.final[0], tout: null, side: 'right' },
];
// right-side HUD items: wash, polish, protect, final
export const HUD = [[S.wash[0], S.polish[0]], [S.polish[0], S.protect[0]], [S.protect[0], S.final[0]], [S.final[0], 1.01]];
export const MARKS = {
  hudOn: [S.hero[1] - 0.005, S.final[0] - 0.005],
  pastHero: S.hero[1],
  finalOn: S.final[0],
  hudFill: [S.wash[0], S.final[0]],
  watch: S.rewind[0] + 0.008, // "Смотреть, как мы работаем" jumps here
};
