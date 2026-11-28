// LUMEN sound · what plays when (owner: G-sound). Two drivers produce the same thing — loop levels { id: { g, rate } } and
// a list of one-shots { id, db?, pan? } for this update — so the sample engine does not care where they come from:
//   CueSheet — frames mode: assets/audio/cues.json (compiled by tools/sound/check.py from film/cues/*.json + film/shots.json)
//   Realtime — S.sfx levels published by the chapters (stubs fill the gaps), mapped onto the same sound ids
// One-shots fire on FORWARD crossings only (scrolling back through the film never replays a trigger click or a door).
import { clamp01, db, Edge } from './dsp.js';
import { chapterAt } from './signals.js';

// equal-power envelope of one loop cue at frame f (hold = the cue runs to the end of the film: no fade-out)
function env(f, a, b, fi, fo, hold) {
  if (f < a || (f > b && !hold)) return 0;
  let g = 1;
  if (fi > 0 && f < a + fi) g = (f - a) / fi;
  if (!hold && fo > 0 && f > b - fo) g = Math.min(g, (b - f) / fo);
  return Math.sin((clamp01(g) * Math.PI) / 2);
}

export class CueSheet {
  constructor(j) {
    this.fps = j.fps || 24; this.frames = j.frames || 1632; this.chapters = j.chapters || {};
    this.loops = {};
    for (const l of j.loops || []) {
      const c = { a: +l.a, b: +l.b, fi: l.fi ?? 12, fo: l.fo ?? 12, g: db(l.db || 0), rate: l.rate || null };
      if (Number.isFinite(c.a) && Number.isFinite(c.b) && c.b > c.a) (this.loops[l.id] = this.loops[l.id] || []).push(c);
    }
    const hits = (j.hits || []).filter((h) => h && h.id && Number.isFinite(+h.f));
    this.hits = hits.filter((h) => h.on !== 'intro').map((h) => ({ ...h, f: +h.f })).sort((a, b) => a.f - b.f);
    this.intro = hits.filter((h) => h.on === 'intro');
    const fin = this.chapters.final; this.final0 = fin ? fin[0] : this.frames * 0.91;
    const hero = this.chapters.hero; this.hero1 = hero ? hero[1] : this.frames * 0.07;
  }
  chapterAt(f) { let id = null; for (const k in this.chapters) if (f >= this.chapters[k][0]) id = k; return id; }
  clipsBetween(from, to) {
    const ids = new Set();
    for (const [id, windows] of Object.entries(this.loops)) {
      if (windows.some(({ a, b }) => b >= from && a <= to)) ids.add(id);
    }
    for (const { id, f } of this.hits) {
      if (f > to) break;
      if (f >= from) ids.add(id);
    }
    if (from < this.hero1) for (const { id } of this.intro) ids.add(id);
    return [...ids];
  }
  loopsAt(f, out) {
    const last = this.frames - 1;
    for (const id in this.loops) {
      let g = 0; let rate = null;
      for (const c of this.loops[id]) { const e = env(f, c.a, c.b, c.fi, c.fo, c.b >= last) * c.g; if (e > g) { g = e; rate = c.rate; } }
      const o = out[id] || (out[id] = {}); o.g = g; o.rate = rate;
    }
    return out;
  }
  // one-shots with f0 < f <= f1
  hitsIn(f0, f1, out) {
    const h = this.hits; let lo = 0; let hi = h.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (h[m].f <= f0) lo = m + 1; else hi = m; }
    for (let i = lo; i < h.length && h[i].f <= f1; i++) out.push(h[i]);
    return out;
  }
}

// realtime: chapter signals -> sound ids. Loops follow the levels; one-shots come from threshold crossings (hysteresis)
// and, for textures (squeegee strokes, microfiber, beads, drips), from film time accumulated while the signal is up.
export class Realtime {
  constructor() {
    const E = (on, off) => new Edge(on, off);
    this.e = { rewind: E(0.15, 0.06), foam: E(0.2, 0.08), jet: E(0.2, 0.08), polisher: E(0.25, 0.1), spray: E(0.3, 0.12), head: E(0.5, 0.2), neon: E(0.35, 0.12), squeegee: E(0.35, 0.15), applicator: E(0.3, 0.1) };
    this.acc = {}; this.ch = null; this.trig = false;
  }
  prime(s, p) { for (const k in this.e) this.e[k].prime(s[k] || 0); this.ch = chapterAt(p); this.trig = (s.foam || 0) > 0.2 || (s.jet || 0) > 0.2; }
  // dFilm: film seconds advanced since the last update (> 0 forward, 0 on a jump / prime)
  step(s, p, dFilm, out, hits) {
    const L = (id, g, rate = null) => { const o = out[id] || (out[id] = {}); o.g = clamp01(g || 0); o.rate = rate; };
    const v = (k) => s[k] || 0;
    L('room_tone', 1); L('neon_hum', v('neon')); L('rewind_loop', v('rewind'), 'speed');
    L('foam_cannon', v('foam')); L('foam_fizz', v('dwell')); L('pw_jet', v('jet'));
    L('pw_motor', Math.max(v('foam'), v('jet')) * 0.9); L('water_runoff', Math.max(v('water'), v('beads') * 0.4));
    L('polisher_idle', v('polisher') * (1 - 0.8 * v('polisherLoad'))); L('polisher_load', v('polisher') * v('polisherLoad'));
    const fwd = dFilm > 0;
    const edge = (k, up, down, pan) => {
      const r = this.e[k].step(v(k)); if (!fwd) return;
      if (r > 0 && up) hits.push({ id: up, pan }); else if (r < 0 && down) hits.push({ id: down, pan });
    };
    edge('rewind', 'rewind_start', 'rewind_stop');
    // the gun: one click when foam or jet starts, one release when both stop
    const tr = v('foam') > 0.2 || v('jet') > 0.2 || (this.trig && (v('foam') > 0.08 || v('jet') > 0.08));
    if (tr !== this.trig) { if (fwd) hits.push({ id: tr ? 'pw_trigger' : 'pw_trigger_off', pan: s.pan_jet }); this.trig = tr; }
    this.e.foam.step(v('foam')); this.e.jet.step(v('jet'));
    edge('polisher', 'polisher_start', 'polisher_stop', s.pan_polisher);
    edge('spray', 'sprayer', null, s.pan_spray); edge('head', 'headlights_on'); edge('neon', 'neon_ignite');
    edge('squeegee', 'film_sheet', null, s.pan_squeegee); edge('applicator', 'microfiber', null, s.pan_applicator);
    if (fwd) {
      this.tick('squeegee', v('squeegee'), dFilm, 0.75, hits, s.pan_squeegee);
      this.tick('microfiber', v('applicator'), dFilm, 1.1, hits, s.pan_applicator);
    }
    const ch = chapterAt(p); // chapter change forward: a soft whoosh, into the final: the hit
    if (ch !== this.ch) { if (fwd && this.ch) hits.push({ id: ch === 'final' ? 'final_hit' : 'whoosh_soft' }); this.ch = ch; }
    return out;
  }
  tick(id, lvl, dFilm, every, hits, pan) {
    if (lvl < 0.3) { this.acc[id] = every * 0.6; return; } // the first one comes soon after the signal rises
    this.acc[id] = (this.acc[id] ?? every * 0.6) + dFilm;
    if (this.acc[id] >= every) { this.acc[id] = 0; hits.push({ id, db: (lvl - 1) * 6, pan }); }
  }
}
