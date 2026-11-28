// [H-site] Round 2 · frame film entry for main.js.
// cfg.film.mode: "realtime" (three.js stage, default) | "frames" (offline frames, ./player.js).
// URL: ?frames: force frames · ?frames=<set>: test set assets/film/<set>/ (e.g. ?frames=proto) · ?frames=0: force realtime.
// prepareFrames() loads <base>/manifest.json (contract: film/requests/H-site.md) and re-times the shared timeline IN PLACE
// (SEGMENTS / CAPTIONS / HUD / MARKS of js/timeline.js), so captions, HUD, sound and setLocal() follow the frame chapters:
// each chapter gets scroll ∝ frames × chapter.scroll. Any failure → null → main.js keeps the realtime film.
import { SEGMENTS, CAPTIONS, HUD, MARKS, FILM_SCALE } from '../timeline.js';

import { readManifest } from './opening-plan.js?v=buffer8';
export { FramePlayer } from './player.js?v=studio-90759806296-v1';
export { once } from './once.js';

const REQUIRED = ['wash', 'polish', 'protect', 'final']; // hero/rewind are optional in the approved short edit
const SIDES = { rewind: ['left', 1], wash: ['left', 0], interior: ['right', 0], polish: ['right', 0], protect: ['left', 1], beads: ['right', 1], final: ['right', 0] };
const HUD_IDS = ['wash', 'interior', 'polish', 'protect', 'final'];
const HUD_DEF = { wash: 'Мойка', interior: 'Химчистка', polish: 'Полировка', protect: 'Плёнка', final: 'Результат' };

export function framesWanted(cfg, params) {
  const q = params.get('frames');
  if (q === '0' || q === 'off') return null;
  // ?pkg=<dir> (or cfg.film.frames.pkg): FARM scrub-test package (film/encode.py --package) in assets/film/<dir>/: its real
  // frames are tiled over the chapter layout of the set (usePkg below); without it nothing changes
  const pkg = String(params.get('pkg') ?? cfg?.film?.frames?.pkg ?? '').replace(/[^\w-]/g, '');
  const w = q !== null ? { set: q && q !== '1' ? q.replace(/[^\w-]/g, '') : '' } : cfg?.film?.mode === 'frames' || pkg ? { set: '' } : null;
  if (w && pkg) w.pkg = pkg;
  return w;
}

export async function prepareFrames(cfg, want) {
  const fr = cfg.film?.frames || {};
  const base = `${(fr.base || 'assets/film').replace(/\/$/, '')}${want.set ? `/${want.set}` : ''}`;
  let man;
  try {
    man = await readManifest(base);
    const ids = (man.chapters || []).map((c) => c.id);
    const miss = REQUIRED.filter((id) => !ids.includes(id));
    if (miss.length || !man.variants || !Object.keys(man.variants).length) throw new Error(`manifest: missing ${miss.join(', ') || 'variants'}`);
    if (want.pkg) await usePkg(man, `${(fr.base || 'assets/film').replace(/\/$/, '')}/${want.pkg}`);
    if (!(await resolveFormats(man))) throw new Error('no decodable variant');
  } catch (e) {
    console.warn('[lumen] frame film unavailable, realtime film used:', e?.message || e);
    return null;
  }
  let off = 0;
  const chapters = man.chapters.map((c) => {
    const frames = Math.max(1, c.frames | 0);
    const o = { ...c, frames, off, poster: clamp(c.poster ?? Math.round(frames * 0.5), 0, frames - 1) };
    off += frames; return o;
  });
  const film = { man, base, chapters, total: off, fps: man.fps || 24, byKey, hudNames, frameUrl: man.pkg?.url || null };
  if (man.cues) cfg.sound = { ...(cfg.sound || {}), cues: `${base}/${man.cues}` };
  retime(film);
  const k = FILM_SCALE * (man.scrollScale > 0 ? man.scrollScale : 1);
  if (k !== 1) document.documentElement.style.setProperty('--film-scale', String(k));
  document.body.classList.add('film-frames');
  return film;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// AVIF sets (≈2× smaller than WebP at equal SSIM) may ship a twin "<key>@webp": it replaces the main set where AVIF can't
// be decoded (tested with a 2×2 AVIF through createImageBitmap: the player's own decode path); '@' keys never reach pickVariant
const AVIF1 = 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAZAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAACAAAAAgAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAhbWRhdAoFGAA2wCAyEBgAAABQAABAA1LuK06UToA=';
let avifOk = null;
const canAvif = () => (avifOk ??= fetch(AVIF1).then((r) => r.blob()).then((b) => createImageBitmap(b))
  .then((bm) => { bm.close?.(); return true; }, () => false));

async function resolveFormats(man) {
  const V = man.variants;
  for (const k of Object.keys(V).filter((x) => !x.includes('@'))) {
    V[k].ext = (V[k].ext || man.ext || 'webp').toLowerCase();
    if (V[k].ext !== 'avif' || (await canAvif())) continue;
    const alt = Object.keys(V).find((a) => a.startsWith(`${k}@`));
    if (alt) V[k] = { dir: alt, ...V[alt], ext: (V[alt].ext || alt.split('@')[1]).toLowerCase() }; else delete V[k];
  }
  for (const k of Object.keys(V)) if (k.includes('@')) delete V[k];
  return Object.keys(V).length > 0;
}

// Scrub-test package (S2-FARM t6, film/encode.py --package): one short real clip per variant (hero, 120 frames: mob AVIF
// crf36 720×1280, desk AVIF crf32). Its variants replace the set's; the chapter layout of the set stays (scroll length,
// chapter windows, jump distances), film frame i shows clip frame first + (i − chapter.off) mod clip length, and ?f=<i>
// keeps every film frame a request of its own (no HTTP-cache reuse of a repeated file). Package variants follow H-site:
// dir replaces {variant}, and pattern may be overridden per variant or at the root. Legacy dir="mob/hero" also works.
async function usePkg(man, pbase) {
  try {
    const r = await fetch(`${pbase}/manifest.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const pm = await r.json(); const pc = pm.chapters?.[0]; const V = {};
    for (const [k, v] of Object.entries(pm.variants || {})) {
      const loop = (v.frames | 0) || (pc?.frames | 0);
      if (k.includes('@') || !(loop > 0) || !(v.w > 0 && v.h > 0)) continue;
      const { files, step, ...rest } = v;
      V[k] = { ...rest, ext: String(v.ext || v.format || pm.ext || 'avif').toLowerCase(), loop, first: v.first | 0 };
    }
    const probe = { ext: pm.ext, variants: V };
    if (!Object.keys(V).length || !(await resolveFormats(probe))) throw new Error('no decodable variant');
    const nd = pm.nDigits || 4;
    const patternFor = (v) => String(v.pattern || pm.pattern || '{variant}/{chapter}/{n}.{ext}');
    const pathFor = (v, n) => {
      const variant = String(v.dir || v.variant || Object.keys(V).find((k) => V[k] === v) || '');
      const chapter = String(pc?.id || 'hero');
      let pattern = patternFor(v);
      if (variant.split('/').at(-1) === chapter) pattern = pattern.replace('{variant}/{chapter}', '{variant}');
      return pattern.replace('{variant}', variant).replace('{chapter}', chapter)
        .replace('{n}', String(n).padStart(nd, '0')).replace('{ext}', v.ext);
    };
    man.variants = probe.variants;
    man.pkg = { base: pbase, kind: pm.kind || '', t: pm.t || '', url: (i, c, v) => `${pbase}/${pathFor(v, v.first + ((i - c.off) % v.loop))}?f=${i}` };
    console.info('[lumen] frame film: scrub package', pbase, Object.keys(V).map((k) => `${k} ${V[k].w}x${V[k].h} x${V[k].loop}`).join(', '));
  } catch (e) { console.warn('[lumen] scrub package unavailable, set frames used:', e?.message || e); }
}

function retime(film) {
  const C = film.chapters; const w = C.map((c) => c.frames * (c.scroll > 0 ? c.scroll : 1)); const sum = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (const k of Object.keys(SEGMENTS)) if (!C.some((c) => c.id === k)) delete SEGMENTS[k];
  C.forEach((c, i) => { const a = acc / sum; acc += w[i]; SEGMENTS[c.id] = [a, i === C.length - 1 ? 1 : acc / sum]; });
  // caption window: whole chapter, or manifest captions: [inFrame, outFrame] (chapter-local frames, e.g. from film/cues)
  const at = (c, n) => SEGMENTS[c.id][0] + (SEGMENTS[c.id][1] - SEGMENTS[c.id][0]) * clamp(n / Math.max(1, c.frames - 1), 0, 1);
  const caps = C.filter((c) => c.id !== 'hero').map((c) => {
    const [side, cool] = c.side ? [c.side, c.cool ? 1 : 0] : SIDES[c.id] || ['left', 0];
    const cap = Array.isArray(c.captions) && Number.isFinite(c.captions[0]) && Number.isFinite(c.captions[1]) ? c.captions : null;
    return { key: c.id, tin: cap ? at(c, cap[0]) : SEGMENTS[c.id][0], tout: c.id === 'final' ? null : cap ? at(c, cap[1]) : SEGMENTS[c.id][1], side, cool: !!cool };
  });
  CAPTIONS.splice(0, CAPTIONS.length, ...caps);
  const H = HUD_IDS.filter((id) => SEGMENTS[id]);
  HUD.splice(0, HUD.length, ...H.map((id, i) => [SEGMENTS[id][0], i < H.length - 1 ? SEGMENTS[H[i + 1]][0] : 1.01]));
  const S = SEGMENTS;
  const heroEnd = S.hero?.[1] ?? (S.rewind?.[0] === 0 ? Math.min((S.wash?.[0] ?? 0.07) * 0.36, 0.028) : 0);
  if (!S.hero && S.rewind?.[0] === 0) {
    const rw = caps.find((x) => x.key === 'rewind');
    if (rw && rw.tin < heroEnd + 0.002) rw.tin = Math.min(S.wash[0] - 0.01, heroEnd + 0.002);
  }
  const watchStart = S.rewind?.[0] ?? S.wash[0];
  const hudStart = S.wash[0];
  Object.assign(MARKS, {
    hudOn: [hudStart - 0.005, S.final[0] - 0.005],
    pastHero: heroEnd,
    finalOn: S.final[0],
    hudFill: [S.wash[0], S.final[0]],
    watch: S.rewind?.[0] === 0 ? Math.max(0.015, heroEnd * 0.6) : watchStart + 0.008,
    filmSec: Math.max(12, C.reduce((n, c) => n + c.frames, 0) / (film.fps || 24)),
  });
  film.hud = H;
}

// caption texts: realtime ones (film.rewind / stages[] / final) overlaid by film.chapters.<id> (studio.json)
function byKey(f = {}) {
  const st = f.stages || []; const ch = f.chapters || {};
  const base = { rewind: f.rewind, wash: st[0], polish: st[1], protect: st[2], final: f.final };
  const out = {};
  for (const id of new Set([...Object.keys(base), ...Object.keys(ch)])) if (id[0] !== '_') out[id] = { ...(base[id] || {}), ...(ch[id] || {}) };
  return out;
}

function hudNames(f = {}) {
  const m = byKey(f);
  return (this?.hud || HUD_IDS).map((id) => m[id]?.short || HUD_DEF[id] || id);
}
