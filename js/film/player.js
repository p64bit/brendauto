// [H-site] Round 2 · FramePlayer: the offline (Cycles) film played by scroll on a 2D canvas.
// Same interface as three/stage.js for main.js: init(progress) · setIntro(i) · update(dt, time, p) · render() · resize()
//   · stats() · lock() · ready · immediate (QA: snap) · state = { mode:'frames', chapter, index, u, frame, local, x, fps, intro, sfx }
// Scroll → frame: critically damped spring on a float frame position (no overshoot); the two neighbours are cross-faded by
// its fraction, so a slow scroll stays smooth between 24 fps frames. Loading (manifest.json, see film/requests/H-site.md):
// current target and nearby frames first; then 8th → 4th → 2nd → all for current and adjacent chapters; until a
// frame is in, the nearest loaded neighbours stand in. Compressed frames stay as Blobs; decoded ImageBitmaps (already
// cropped + scaled to the canvas) live in an LRU under a memory budget. The 21:9 desk master is cover-fitted with a crop
// limit + safe rect and letterboxed (feathered edges) beyond it; portrait screens get the separate mob set.
// Events on window: 'lumen:frame' {frame, local, chapter, u} on every frame change · 'lumen:chapter' {chapter, index}.
import { SEGMENTS } from '../timeline.js';
import { CasBlitter } from './cas.js?v=wide2';
import { openDelivery, preloaderDeadline } from './adaptive-source.js?v=room';
import { ScrubView } from './scrub-view.js?v=room';
import { wideOpening, wideBufferSeconds } from './opening-plan.js?v=buffer8';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lvl = (n) => (n % 8 === 0 ? 8 : n % 4 === 0 ? 4 : n % 2 === 0 ? 2 : 1);
const now = () => performance.now();

// desk for landscape, mob for portrait; preview only on data-saver / 2g-3g
export function pickVariant(man, w, h, save) {
  const v = man.variants || {};
  const order = h > w * 1.05 ? ['mob', 'desk', 'preview'] : save ? ['preview', 'desk', 'mob'] : ['desk', 'preview', 'mob'];
  return order.find((k) => v[k]) || Object.keys(v)[0];
}

const FAST = 115; // frames/s of the requested position: only go coarse on fast scrollbar drags (> ~4.8x)

export class FramePlayer {
  constructor(canvas, { tier = 'high', reduced = false, qa = false, film, holdOpening = false, fullDesktop = false }) {
    this.canvas = canvas; this.F = film; this.man = film.man; this.tier = tier; this.reduced = reduced; this.qa = qa;
    this.immediate = qa; this.ready = false; this.locked = false; this.intro = 1; this.openingHeld = holdOpening;
    // A local MP4 can be drawn to 2D, but browsers disallow using it as a WebGL texture across opaque file origins.
    this.localFiles = location.protocol === 'file:';
    this.cas = this.localFiles ? null : CasBlitter.create(canvas);
    this.ctx = this.cas ? null : canvas.getContext('2d', { alpha: false });
    if (!this.cas && !this.ctx) throw new Error('canvas unavailable');
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.imageSmoothingQuality = 'high';
    }
    canvas.style.height = CSS.supports('height', '100lvh') ? '100lvh' : ''; // mobile URL bar show/hide must not resize the film
    const con = navigator.connection || {};
    this.fullDesktop = fullDesktop;
    this.save = !fullDesktop && (!!con.saveData || /(^|-)(2g|3g)$/.test(con.effectiveType || ''));
    this.low = tier === 'low';
    this.fill0 = this.save ? 2 : 1; // keep full 24fps crispness except on explicit Data-Saver / 2g-3g
    this.preloadAll = !this.man.postersOnly && !this.qa && !this.reduced && !this.save;
    const coarse = matchMedia('(pointer: coarse)').matches; const mem = navigator.deviceMemory || 4;
    this.budget = (mem >= 8 ? 896 : mem >= 4 ? 448 : 224) * (coarse ? 0.65 : 1) * 1048576;
    // Fetch slots hide 4G latency (bytes are bounded by the plan, not by concurrency).
    // Decoder slots: bitmaps are canvas-sized (~5-8 MiB), parallel decode keeps playback stall-free.
    // omega 18: the spring smooths 24 fps steps but lags a ramp by 2v/omega frames - keep that small.
    this.omega = 18; this.conc = this.save ? 4 : 16; this.maxDec = 2;
    this.spd = 0; this.lastReq = null; this.fastMode = false; // speed of the requested frame (frames/s, EMA)
    this.x = 0; this.v = 0; this.dir = 1; this.dirN = 1; this.ci = -1; this.reportCi = 0; this.frame = -1; this.first = true;
    this.bmp = new Map(); this.dec = new Set(); this.pin = new Set(); this.controllers = new Set(); this.gen = 0; this.key = ''; this.geo = null; this.vs = null; this.disposed = false;
    this.rm = { a: -1, b: -1, t: 1 }; // reduced motion: poster cross-fade
    this.target = 0; this.inputTarget = 0; this.lastPlanTarget = 0; this.lastPlanAt = 0; this.aborted = 0; this.displayed = null; this.hold = -1; this.holdUntil = 0; this.jumps = 0; // hold: exact frame of a long jump, fetched alone
    this.m = { t0: now(), init: 0, ch0: 0, all: 0, dec: 0, decN: 0, decMax: 0, draw: 0, drawN: 0, hit: 0, miss: 0 };
    this.state = { mode: 'frames', fps: this.man.fps || 24, intro: 1, sfx: {}, chapter: film.chapters[0].id, index: 0, u: 0, frame: 0, local: 0, x: 0 };
    this.vgen = 0; this.variant = null;
  }

  // ---------- variant + geometry ----------
  setVariant(v) {
    this.desktopComplete=false;
    this.streamInit?.abort();
    this.closeStream();
    this.vgen++; for (const c of this.controllers) c.abort(); this.controllers.clear();
    this.variant = v; this.V = this.man.variants[v];
    this.scrub?.close();
    const scrubSpec = !this.reduced && !this.man.pkg && this.man.scrub?.[v];
    this.scrub = scrubSpec ? new ScrubView(this.F.base, scrubSpec, this.F.fps, this.F.total) : null;
    const n = this.F.total; this.blobs = new Array(n).fill(null); this.st = new Uint8Array(n); // 0 · 1 loading · 2 loaded · 3 failed
    this.inflight = 0; this.loaded = 0; this.bytes = 0; this.fails = 0; this.queue = []; this.qi = 0; this.hold = -1;
    this.dimOk = false; this.dimP = null;
    this.fill = Math.max(this.fill0, this.V.step || 1); // variant.step: the set only has every step-th frame (mob: 2)
    this.want = this.F.chapters.reduce((s, c) => s + Math.ceil(c.frames / this.fill), 0);
    this.flush();
  }

  url(i) {
    const c = this.chOf(i); if (this.F.frameUrl) return this.F.frameUrl(i, c, this.V); // scrub-test package (film/index.js usePkg)
    const n = i - c.off; const M = this.man; const V = this.V;
    const ext = V.ext || M.ext || 'webp';
    return `${this.F.base}/${(V.pattern || M.pattern || '{variant}/{chapter}/{n}.{ext}')
      .replace('{variant}', V.dir || this.variant).replace('{chapter}', c.id).replace('{n}', String(n).padStart(4, '0')).replace('{ext}', ext)}`;
  }

  geometry() {
    const W = this.canvas.clientWidth || innerWidth; const H = this.canvas.clientHeight || innerHeight;
    const V = this.V; const w0 = V.w; const h0 = V.h;
    const cover = Math.max(W / w0, H / h0); const contain = Math.min(W / w0, H / h0);
    const maxCrop = V.maxCrop ?? this.man.maxCrop ?? 0.3; // share of the frame we may cut away on one axis
    const vis = Math.min(W / (w0 * cover), H / (h0 * cover));
    const s = vis < 1 - maxCrop ? Math.max(contain, (cover * vis) / (1 - maxCrop)) : cover;
    const sw = Math.min(w0, W / s); const sh = Math.min(h0, H / s);
    const safe = V.safe || this.man.safe || [0, 0, 1, 1];
    let sx = clamp(((safe[0] + safe[2]) / 2) * w0 - sw / 2, 0, w0 - sw); let sy = clamp(((safe[1] + safe[3]) / 2) * h0 - sh / 2, 0, h0 - sh);
    if ((safe[2] - safe[0]) * w0 <= sw) sx = clamp(sx, safe[2] * w0 - sw, safe[0] * w0);
    if ((safe[3] - safe[1]) * h0 <= sh) sy = clamp(sy, safe[3] * h0 - sh, safe[1] * h0);
    const k = Math.min(window.devicePixelRatio || 1, this.save ? 1 : 2.5);
    const cw = Math.round(W * k); const ch = Math.round(H * k);
    const bw = Math.min(cw, Math.round(sw * s * k)); const bh = Math.min(ch, Math.round(sh * s * k));
    return { W, H, cw, ch, s, sx: Math.round(sx), sy: Math.round(sy), sw: Math.round(sw), sh: Math.round(sh), bw, bh,
      ox: Math.round((cw - bw) / 2), oy: Math.round((ch - bh) / 2), crop: 1 - vis };
  }

  resize() {
    const W = this.canvas.clientWidth || innerWidth; const H = this.canvas.clientHeight || innerHeight;
    const v = this.fullDesktop && this.man.variants.desk ? 'desk' : pickVariant(this.man, W, H, this.save);
    const sw = v !== this.variant;
    if (sw) this.setVariant(v);
    const g = this.geometry(); const o = this.geo;
    if (!sw && o && o.cw === g.cw && o.ch === g.ch && o.bw === g.bw && o.sx === g.sx && o.sy === g.sy) return;
    this.geo = g; this.canvas.width = g.cw; this.canvas.height = g.ch;
    if (this.cas) this.cas.invalidate();
    if (this.ctx) { this.ctx.imageSmoothingEnabled = true; this.ctx.imageSmoothingQuality = 'high'; }
    this.cap = clamp(Math.floor(this.budget / Math.max(1, g.bw * g.bh * 4)), 1, 144);
    this.bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#050608';
    this.flush();
    if (sw && this.ready) {
      if (this.localFiles && this.scrub) { this.usePosters(); return; }
      if (this.streamSpec(v)) {
        const vg = this.vgen;
        this.variantLoading = true;
        this.initStream(() => {}).then((ok) => {
          if (this.disposed || vg !== this.vgen) return;
          this.variantLoading = false;
          if (!ok && this.man.postersOnly) this.usePosters();
          else if (!ok) { this.plan(); this.pump(); }
          else { this.render(); this.wantStreamDecodes(); }
        });
      } else {
        this.variantLoading = false;
        this.plan(); this.pump();
      }
    }
  }

  flush() { this.gen++; this.cas?.invalidate(); for (const b of this.bmp.values()) b.close?.(); this.bmp.clear(); this.key = ''; }

  // ---------- chapters / mapping ----------
  chOf(i) { const C = this.F.chapters; for (let k = C.length - 1; k >= 0; k--) if (i >= C[k].off) return C[k]; return C[0]; }
  chAtP(p) { const C = this.F.chapters; for (let k = C.length - 1; k >= 0; k--) if (p >= SEGMENTS[C[k].id][0]) return k; return 0; }
  xAtP(p) {
    const c = this.F.chapters[this.chAtP(p)]; const [a, b] = SEGMENTS[c.id];
    return c.off + clamp((p - a) / Math.max(1e-6, b - a), 0, 1) * (c.frames - 1);
  }
  snap(i) { const c = this.chOf(i); const s = this.V.step || 1; return i - ((i - c.off) % s); } // frame that exists in the set
  posters() { return this.F.chapters.map((c) => this.snap(c.off + c.poster)); }

  // ---------- loading ----------
  plan() {
    const C = this.F.chapters; const ci = Math.max(0, this.ci); const dir = this.dir;
    const out = []; const seen = new Set();
    const push = (i) => { if (!seen.has(i) && !this.st[i]) { seen.add(i); out.push(i); } };
    if (this.locked) { push(this.snap(this.F.total - 1)); this.queue = out; this.qi = 0; return; }
    if (this.reduced) {
      const P = this.posters(); push(P[ci]); if (C[ci + dir]) push(P[ci + dir]);
      if (C[ci - dir]) push(P[ci - dir]); this.queue = out; this.qi = 0; return;
    }
    const cur = Math.round(this.target ?? this.x);
    // Nearest deliverable frame first, then immediate neighbours in direction of travel.
    const currentChapter = this.chOf(cur);
    const center = currentChapter.off + Math.floor((cur - currentChapter.off) / this.fill) * this.fill;
    // Fast scrub: the viewer passes frames faster than 4G delivers them, and an exact frame
    // requested now is behind the target by the time it lands. Fetch the coarse grid (every
    // 8th frame) over the next ~1.2 s of travel first so something close is always on screen;
    // exact frames take over as soon as the motion slows down (update() forces a replan).
    const spd = Math.abs(this.spd || 0); const fast = spd > (this.save ? 30 : FAST);
    const coarseAhead = () => {
      const span = clamp(Math.round(spd * 1.2), 24, 240); const n = this.F.total;
      for (let k = 0; k <= span; k++) {
        const i = cur + dir * k; if (i < 0 || i >= n || !this.inWindow(i)) break;
        if ((i - this.chOf(i).off) % 8 === 0) push(i);
      }
    };
    if (fast) coarseAhead();
    push(center);
    for (let k = 1; k <= (fast ? 2 : 6); k++) {
      for (const sign of [dir, -dir]) {
        const i = center + sign * k * this.fill;
        if (i >= currentChapter.off && i < currentChapter.off + currentChapter.frames) push(i);
      }
    }
    const nb = ci + dir; const pb = ci - dir;
    // Prioritise contiguous sequential 1x frames ahead (current & travel-adjacent chapter) before sparse 8x jumps
    if (!fast) {
      const cNb = C[nb];
      for (let k = 1; k <= 72; k++) {
        const i = center + dir * k * this.fill;
        const inCur = i >= currentChapter.off && i < currentChapter.off + currentChapter.frames;
        const inNb = cNb && i >= cNb.off && i < cNb.off + cNb.frames;
        if (!inCur && !inNb) break;
        push(i);
      }
      for (let k = 7; k <= 12; k++) {
        const i = center - dir * k * this.fill;
        if (i >= currentChapter.off && i < currentChapter.off + currentChapter.frames) push(i);
      }
      coarseAhead();
    }
    const add = (k, L) => {
      const c = C[k]; if (!c) return;
      const from = k === ci ? cur - c.off : dir > 0 || k > ci ? 0 : c.frames - 1;
      const f = []; for (let n = 0; n < c.frames; n++) if (lvl(n) === L) f.push(n);
      const d = (n) => { const x = (n - from) * (k === ci ? dir : 1); return x >= 0 ? x : -x * 1.5; };
      f.sort((a, b) => d(a) - d(b)).forEach((n) => push(c.off + n));
    };
    const levels = [8, 4, 2, 1].filter((L) => L >= this.fill);
    // Only adjacent chapters are prefetched. Replan as the viewer moves.
    add(ci, 8); add(nb, 8);
    levels.slice(1).forEach((L) => add(ci, L));
    levels.slice(1).forEach((L) => add(nb, L));
    add(pb, 8);
    this.queue = out; this.qi = 0;
  }

  // Reprioritise without aborting every tiny movement: long jumps immediately,
  // smaller motion at most every 140 ms. Abort only truly stale transfers.
  reprioritize(target, force = false) {
    const elapsed = now() - this.lastPlanAt;
    const delta = Math.abs(target - this.lastPlanTarget);
    if (!force && delta < 0.5) return;
    if (!force && delta < Math.max(4, this.fill * 2) && elapsed < 220) return;
    if (!force && delta < 24 && elapsed < 140) return;
    this.target = target; this.lastPlanTarget = target; this.lastPlanAt = now();
    const keep = Math.max(16, this.fill * 8);
    if (this.hold >= 0 && Math.abs(target - this.hold) > keep) this.hold = -1; // moved on: the held jump frame is no longer the point
    if (this.jt && Math.abs(target - this.jt.x) > keep) this.jt = null;
    // Forward sequential frames (when not in extreme fast-scrub) and coarse keyframes stay useful.
    const span = clamp(Math.round(Math.abs(this.spd || 0) * 1.5), 24, 240);
    const fastNow = Math.abs(this.spd || 0) > (this.save ? 30 : FAST);
    const useful = (i) => {
      const d = (i - target) * this.dir;
      return d >= -this.fill && d <= (fastNow ? span : Math.max(72, span)) && (!fastNow || (i - this.chOf(i).off) % 8 === 0);
    };
    const stale = [...this.controllers].filter((c) => !c.signal.aborted && (!this.inWindow(c.frame) || (Math.abs(c.frame - target) > keep && !useful(c.frame))));
    // Do not starve every transfer on sustained fast scroll: let one reasonably
    // close, oldest request finish; a far jump still cancels every obsolete one.
    const survivor = stale.filter((c) => this.inWindow(c.frame) && Math.abs(c.frame - target) <= 32)
      .sort((a, b) => a.started - b.started)[0];
    for (const controller of stale) if (controller !== survivor) { controller.abort(); this.aborted++; }
    this.plan(); this.pump();
  }

  // Long jump (> 120 frames; mobile 4G above all): every transfer in flight is for frames the viewer
  // has left. Cancel them all and fetch the exact frame alone so it gets the whole link; the plan
  // resumes as soon as it lands (or after 600 ms).
  jumpTo(target) {
    this.target = target; this.lastPlanTarget = target; this.lastPlanAt = now(); this.jumps++;
    const cur = Math.round(target); const c = this.chOf(cur);
    const x = c.off + Math.floor((cur - c.off) / this.fill) * this.fill; // = plan() center
    for (const controller of this.controllers) if (controller.frame !== x && !controller.signal.aborted) { controller.abort(); this.aborted++; }
    this.hold = this.st[x] >= 2 ? -1 : x; this.holdUntil = now() + 600;
    this.jt = { x, t: now() }; // ?debug: time until this exact frame is on screen (stats(): «jump … ms»)
    this.plan(); this.pump();
  }

  inWindow(i) {
    if (this.locked) return i === this.snap(this.F.total - 1);
    if (this.preloadAll) return true;
    return Math.abs(this.F.chapters.indexOf(this.chOf(i)) - Math.max(0, this.ci)) <= 1;
  }

  pruneBlobs() {
    if (this.preloadAll && !this.locked) return;
    for (let i = 0; i < this.st.length; i++) {
      if (this.inWindow(i)) continue;
      if (this.st[i] === 2) { this.bytes -= this.blobs[i].size; this.loaded--; this.blobs[i] = null; this.st[i] = 0; }
      else if (this.st[i] === 3) { this.fails--; this.st[i] = 0; }
    }
  }

  pump() {
    if (this.hold >= 0 && (this.st[this.hold] >= 2 || now() >= this.holdUntil)) this.hold = -1;
    if (this.hold >= 0) { if (!this.st[this.hold]) this.fetchFrame(this.hold); return; } // long jump: the exact frame alone
    while (this.inflight < this.conc && this.qi < this.queue.length) {
      const i = this.queue[this.qi++]; if (this.st[i]) continue;
      this.fetchFrame(i);
    }
    if (!this.m.all && this.loaded + this.fails >= this.want) this.m.all = now() - this.m.t0;
  }

  fetchFrame(i) {
    const vg = this.vgen; this.st[i] = 1; this.inflight++;
    const controller = new AbortController(); controller.frame = i; controller.started = now(); this.controllers.add(controller);
    fetch(this.url(i), { signal: controller.signal }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .then((b) => { if (vg !== this.vgen) return; if (!this.inWindow(i)) { this.st[i] = 0; return; } this.blobs[i] = b; this.st[i] = 2; this.loaded++; this.bytes += b.size; },
        () => { if (vg !== this.vgen) return; if (controller.signal.aborted || !this.inWindow(i)) { this.st[i] = 0; return; } this.st[i] = 3; this.fails++; if (this.fails === 1) console.warn('[lumen] film frame missing:', this.url(i)); })
      .finally(() => {
        this.controllers.delete(controller);
        if (vg !== this.vgen) return;
        this.inflight--;
        const c0 = this.F.chapters[0];
        if (!this.m.ch0 && i < c0.frames && this.st.subarray(0, c0.frames).every((s, n) => n % this.fill || s >= 2)) this.m.ch0 = now() - this.m.t0;
        this.onProg?.(); if (controller.signal.aborted) this.plan(); this.pump();
      });
  }

  // ---------- decode (LRU of ready-to-draw bitmaps) ----------
  decode(i) {
    if (i < 0 || this.st[i] !== 2 || this.bmp.has(i) || this.dec.has(i) || this.dec.size >= this.maxDec) return;
    if (!this.dimOk) { this.checkDims(this.blobs[i]); return; }
    const g = this.geo; const gen = this.gen; const blob = this.blobs[i]; const t = now(); this.dec.add(i);
    const scaled = Math.max(g.sw / g.bw, g.sh / g.bh) > 1.6;
    const make = () => createImageBitmap(blob, g.sx, g.sy, g.sw, g.sh, scaled ? { resizeWidth: g.bw, resizeHeight: g.bh, resizeQuality: 'high' } : undefined);
    make().catch(() => createImageBitmap(blob, g.sx, g.sy, g.sw, g.sh)).then((b) => {
      this.dec.delete(i);
      if (gen !== this.gen) { b.close(); return; }
      const ms = now() - t; this.m.dec += ms; this.m.decN++; this.m.decMax = Math.max(this.m.decMax, ms);
      this.bmp.set(i, b); this.evict();
      if (this.ready && gen === this.gen) this.wantDecodes();
    }, () => { this.dec.delete(i); if (this.ready && gen === this.gen) this.wantDecodes(); });
  }

  // the crop rect comes from manifest w/h: trust the real pixels if they disagree (once per variant)
  checkDims(blob) {
    if (this.dimP) return;
    const vg = this.vgen; const done = () => { if (vg === this.vgen) { this.dimOk = true; this.dimP = null; } };
    this.dimP = createImageBitmap(blob).then((b) => {
      const V = this.V; const w = b.width; const h = b.height; b.close();
      if (vg === this.vgen && w && h && (w !== V.w || h !== V.h)) { this.dims = `${V.w}x${V.h}→${w}x${h}`; V.w = w; V.h = h; this.geo = null; done(); this.resize(); }
      else done();
    }, done);
  }

  evict() {
    // Resize may be unsupported: account for actual bitmap dimensions, not requested size.
    let bytes = 0;
    for (const b of this.bmp.values()) bytes += b.width * b.height * 4;
    for (const pinned of [false, true]) for (const [k, b] of this.bmp) {
      if (this.bmp.size <= this.cap && bytes <= this.budget) return;
      if (this.pin.has(k) !== pinned || this.bmp.size <= 1) continue;
      bytes -= b.width * b.height * 4; b.close?.(); this.bmp.delete(k);
    }
    // One image can itself exceed the budget if the browser ignored resize.
  }

  touch(i) { const b = this.bmp.get(i); this.bmp.delete(i); this.bmp.set(i, b); return b; }

  near(i, dir, R = 64) { // nearest loaded frame from i in dir (inclusive)
    const n = this.F.total;
    for (let k = 0; k <= R; k++) { const j = i + k * dir; if (j < 0 || j >= n) return -1; if (this.st[j] === 2) return j; }
    return -1;
  }

  wantDecodes() {
    const x = this.x; const list = [];
    if (this.reduced) { list.push(this.rm.b, this.rm.a); } else {
      const lo = this.near(Math.floor(x), -1); const hi = this.near(Math.ceil(x), 1);
      list.push(lo, hi); this.pin = new Set([lo, hi]);
      const ahead = clamp(Math.max(36, Math.round(Math.abs(this.v) * 0.5) + 16), 24, Math.max(24, Math.min(72, (this.cap || 64) - 10))); // pre-decode deep into free cache slots so wheel acceleration never starves
      for (let k = 0, j = this.dir > 0 ? hi : lo; k < ahead && j >= 0; k++) { j = this.near(j + this.dir, this.dir); if (j >= 0) list.push(j); }
      for (let k = 0, j = this.dir > 0 ? lo : hi; k < 4 && j >= 0; k++) { j = this.near(j - this.dir, -this.dir); if (j >= 0) list.push(j); }
    }
    for (const i of list) this.decode(i);
  }

  // ---------- hardware/software WebCodecs stream (H.264 / VP9 4:4:4 GOP) ----------
  closeStream() {
    const S = this.vs; if (!S) return;
    this.vs = null;
    try { S.bgAbort?.abort(); } catch (e) {}
    S.bgAbort = null;
    S.delivery.headJob?.ac.abort();
    for (const vf of S.frames.values()) { try { vf.close(); } catch (e) {} }
    S.frames.clear(); S.qualities.clear(); S.pending.clear(); S.tMap.clear();
    for (const track of S.delivery.tracks) S.retireDec(track);
  }

  vEvict() {
    const S = this.vs; if (!S) return;
    for (const pinned of [false, true]) {
      for (const [k, vf] of S.frames) {
        if (S.frames.size <= S.cap) return;
        if (S.pin.has(k) !== pinned || S.frames.size <= 2) continue;
        try { vf.close(); } catch (e) {}
        S.frames.delete(k); S.qualities.delete(k);
      }
    }
  }

  vDecodeGop(g0, allowUpgrade = false) {
    const S = this.vs; if (!S) return;
    const gop = S.gop || 1;
    g0 = Math.floor(clamp(g0, 0, S.n - 1) / gop) * gop;
    const g1 = Math.min(S.n - 1, g0 + gop - 1);
    const track = S.delivery.best(S.delivery.partOf(g0));
    if (!track) return;
    const inspected = clamp(Math.round(this.x), g0, g1);
    const replace = this.locked || this.openingHeld || allowUpgrade;
    let need = replace && track.rank > (S.qualities.get(inspected)?.rank ?? -1);
    for (let k = g0; k <= g1; k++) {
      if (!S.frames.has(k) && !S.pending.has(k)) { need = true; break; }
    }
    if (!need) return;
    for (let k = g0; k <= g1; k++) { if (S.pending.has(k)) return; }
    if (S.pending.size >= gop * 2) return;
    let d;
    try { d = S.ensureDec(track); } catch (e) { S.decodeFailed(track); return; }
    if (d.decodeQueueSize >= gop * 2) return;
    const tStart = now();
    for (let k = g0; k <= g1; k++) {
      S.pending.set(k, track); S.tMap.set(k, tStart);
      try {
        d.decode(new EncodedVideoChunk({ type: k === g0 ? 'key' : 'delta', timestamp: k, data: track.source.packet(k) }));
      } catch (e) {
        S.decodeFailed(track);
        break;
      }
    }
    // Some platform decoders hold the tail for a future GOP. Each group
    // starts on a keyframe, so it is safe to drain it before the next group.
    const openingGroup = this.openingHeld && g0 < 2 * gop;
    if ((openingGroup || g1 === S.n - 1 || track.cfg.hardwareAcceleration === 'no-preference') && d.state === 'configured') {
      d.flush().catch(() => {});
    }
  }

  vDecode(i) {
    if (this.vs && i >= 0 && i < this.vs.n) this.vDecodeGop(i);
  }

  wantStreamDecodes() {
    const S = this.vs; if (!S) return;
    if (this.locked) {
      this.vDecode(S.n - 1);
      return;
    }
    const n = S.n; const gop = S.gop || 1;
    const lo = clamp(Math.floor(this.x), 0, n - 1);
    const hi = clamp(Math.ceil(this.x), 0, n - 1);
    const dir = this.dir >= 0 ? 1 : -1;
    if (gop > 1) {
      const maxG = Math.floor((n - 1) / gop) * gop;
      const gLo = Math.floor(lo / gop) * gop;
      const gHi = Math.floor(hi / gop) * gop;
      const curG = dir > 0 ? gLo : gHi;
      const altG = dir > 0 ? gHi : gLo;
      const nextG = clamp(curG + dir * gop, 0, maxG);
      const nextG2 = clamp(curG + 2 * dir * gop, 0, maxG);
      const pin = new Set();
      const pinGop = (g) => { for (let k = g; k < Math.min(n, g + gop); k++) pin.add(k); };
      pinGop(gLo); pinGop(gHi);
      const order = [curG];
      if (altG !== curG) order.push(altG);
      if (!order.includes(nextG)) order.push(nextG);
      if (Math.abs(this.v) > 55 && !order.includes(nextG2)) order.push(nextG2);
      for (const g of order) pinGop(g);
      S.pin = pin;
      for (const g of order) this.vDecodeGop(g);
      // Decode missing frames first. Keep drawing the old frames until their
      // sharper replacements arrive, even if decoding takes several ticks.
      if (!S.pending.size && !this.fastMode) {
        this.vDecodeGop(curG, true);
        if (!S.pending.size && nextG !== curG) this.vDecodeGop(nextG, true);
      }
      return;
    }
    const base = dir > 0 ? hi : lo;
    const rev = dir > 0 ? lo : hi;
    const list = [lo, hi, clamp(base + dir, 0, n - 1), clamp(base + 2 * dir, 0, n - 1), clamp(base + 3 * dir, 0, n - 1), clamp(rev - dir, 0, n - 1)];
    S.pin = new Set([lo, hi, list[2], list[3]]);
    for (const idx of list) this.vDecode(idx);
  }

  streamSpec(v = this.variant) {
    if (this.localFiles || this.reduced || this.man?.pkg) return null;
    const V = this.man?.videos?.[v] || (v === 'desk' ? this.man?.video : null);
    if (!V?.partFrames && (this.qa || this.save)) return null;
    return (V && V.src && V.index) ? V : null;
  }

  usePosters() {
    if (!this.man.postersOnly) return;
    this.closeStream();
    if (this.scrub && !this.reduced) {
      this.scrub.openNative(); this.key = '';
      return;
    }
    this.stillMode = true;
    this.reduced = true;
    this.preloadAll = false;
    this.loaded = 0; this.bytes = 0; this.fails = 0;
    this.rm = { a: -1, b: -1, t: 1 };
    this.key = '';
    if (this.ready) { this.plan(); this.pump(); }
  }

  // Auto playback may only spend the frames the network has delivered. Manual
  // scroll and chapter jumps stay interactive while the requested GOP loads.
  autoRate(p, rate) {
    const S = this.vs;
    if (this.variantLoading) return 0;
    if (!S) return rate;
    const frame = clamp(Math.ceil(Math.max(this.xAtP(p), this.x)), 0, S.n - 1);
    const end = S.bufferedUntil(frame);
    if (end === S.n - 1) return rate;
    const ahead = end - frame;
    return Math.min(rate, Math.max(0, (ahead - 10) / ((this.state.fps || 48) * 0.8)));
  }

  introRate(progress) {
    const S = this.vs;
    if (S?.quality !== 'lite' || this.reduced) return 1;
    const frame = progress * (this.F.chapters[0].frames - 1);
    const ahead = S.bufferedUntil(0) - frame;
    // Give the next scene time to arrive without parking on the last hero frame.
    return clamp((ahead + 10) / 76, 0.40, 1);
  }

  async initStream(progress) {
    const vg = this.vgen;
    const spec = this.streamSpec(this.variant);
    if (!spec?.partFrames || typeof VideoDecoder !== 'function' || typeof EncodedVideoChunk !== 'function') return false;
    const firstLoad = !this.ready;
    // Use the same deadline as the visible splash, with a short
    // allowance for decoding the selected opening frame before it fades.
    const reveal = firstLoad && this.openingHeld ? preloaderDeadline() : now() + (firstLoad ? 4400 : 1400);
    const decision = Math.max(now() + 50, reveal - 230);
    const ac = new AbortController();
    this.streamInit?.abort();
    this.streamInit = ac;
    let timer = setTimeout(() => ac.abort(), Math.max(1, decision - now()));
    const valid = () => !this.disposed && vg === this.vgen && !ac.signal.aborted;
    let S = null;
    try {
      const n = this.F.total, fps = this.man.fps || 48;
      const delivery = await openDelivery(this.F.base, spec, n, fps, ac.signal);
      if (!delivery || !valid()) return false;
      clearTimeout(timer);
      const k0 = clamp(Math.round(this.x || 0), 0, n - 1);
      progress(0.12);
      const start = await delivery.warm(k0, decision, ac.signal, progress, firstLoad && this.openingHeld);
      if (!valid()) return false;
      const syncStats = () => {
        const { frames, bytes } = delivery.stats();
        this.loaded = frames; this.bytes = bytes;
        if (frames === n && !this.m.all) this.m.all = now() - this.m.t0;
      };
      S = {
        delivery, n, gop: delivery.gop, fmt: 'h264', quality: start?.quality || delivery.tracks[0].quality,
        frames: new Map(), qualities: new Map(), pending: new Map(), tMap: new Map(),
        cap: (this.low ? 3 : 4) * delivery.gop, pin: new Set([k0]), err: 0, switches: 0,
        bufferedUntil: (k) => delivery.bufferedUntil(k),
        bgAbort: null, bgJob: null, bgRunning: false, checkAt: 0,
      };
      const active = () => !this.disposed && vg === this.vgen && this.vs === S;
      S.retireDec = (track) => {
        try { track.decoder?.close(); } catch (e) {}
        track.decoder = null;
        for (const [k, t] of S.pending) if (t === track) { S.pending.delete(k); S.tMap.delete(k); }
      };
      S.decodeFailed = (track) => {
        S.retireDec(track);
        S.err++;
        track.broken = (track.decodeErrors = (track.decodeErrors || 0) + 1) >= 2;
        if (delivery.tracks.every((t) => t.broken)) this.usePosters();
        else S.kick(true);
      };
      S.ensureDec = (track) => {
        if (track.decoder?.state === 'configured') return track.decoder;
        const decoder = new VideoDecoder({
          output: (vf) => {
            const idx = Math.round(vf.timestamp);
            if (!active() || track.decoder !== decoder) { vf.close(); return; }
            S.pending.delete(idx);
            const t0 = S.tMap.get(idx); S.tMap.delete(idx);
            if (t0 != null) {
              const ms = now() - t0;
              this.m.dec += ms; this.m.decN++; this.m.decMax = Math.max(this.m.decMax, ms);
            }
            S.frames.get(idx)?.close();
            S.frames.delete(idx);
            S.frames.set(idx, vf); S.qualities.set(idx, track);
            this.vEvict();
            if (this.locked && idx === n - 1) this.render();
          },
          error: () => { if (active() && track.decoder === decoder) S.decodeFailed(track); },
        });
        track.decoder = decoder;
        decoder.configure(track.cfg);
        return decoder;
      };
      const next = () => {
        if (S.fullLoading) return null;
        const f = this.locked ? n - 1 : clamp(Math.round(this.target ?? this.x), 0, n - 1);
        const settled = !this.openingHeld && now() - (this.lastMovement ?? now()) > 350;
        return delivery.next(f, this.dir < 0 ? -1 : 1, this.locked, this.openingHeld, settled);
      };
      S.kick = (seek = false) => {
        if (!active() || S.fullLoading) return;
        // An optional upgrade must yield when the playable reserve runs low.
        if (!seek && S.bgJob?.extra && !this.locked && !this.openingHeld && this.dir >= 0) {
          const f = clamp(Math.round(this.target ?? this.x), 0, n - 1);
          const end = delivery.bufferedUntil(f);
          if (end < n - 1 && end - f < fps * 1.5 && !(S.bgJob.settled && now() - this.lastMovement > 350)) S.bgAbort?.abort();
        }
        if (S.bgJob && !S.bgJob.extra && !this.locked && !this.openingHeld &&
            !S.bgAbort.signal.aborted && now() >= S.bgJob.checkSpeedAt) {
          const job = S.bgJob;
          job.checkSpeedAt = now() + 180;
          const f = clamp(Math.round(this.target ?? this.x), 0, n - 1);
          const direction = this.dir < 0 ? -1 : 1;
          const distance = direction > 0 ? job.p * delivery.stride - f : f - delivery.end(job.p);
          if (distance > -delivery.stride && delivery.rescue(job, job.bytesRead, now() - job.started, Math.max(0, distance) / fps)) {
            S.bgAbort.abort();
          }
        }
        if (seek && S.bgAbort) {
          const job = next();
          if ((job || this.locked) && (job?.p !== S.bgJob?.p || job?.track !== S.bgJob?.track)) S.bgAbort.abort();
        }
        if (S.bgRunning || (!seek && now() < S.checkAt)) return;
        S.bgRunning = true;
        void (async () => {
          while (active()) {
            const job = next();
            if (!job) break;
            if (job.failed) { this.usePosters(); break; }
            const { track, p, extra } = job;
            const fetchAc = new AbortController();
            const timeoutMs = job.settled ? 14000 : job.opening ? Math.max(4500, preloaderDeadline() - now()) : 4500;
            const timeout = setTimeout(() => fetchAc.abort('timeout'), timeoutMs);
            job.bytesRead = 0;
            job.started = now();
            job.checkSpeedAt = job.started + 600;
            S.bgJob = job; S.bgAbort = fetchAc;
            try {
              const report = !extra && track.rank > delivery.tracks[0].rank ? bytes => { job.bytesRead = bytes; } : null;
              const probe = await track.source.load(p, fetchAc.signal, extra && !job.opening ? 'low' : 'high', report);
              if (!active()) break;
              track.errors.delete(p);
              delivery.record(probe, extra);
              syncStats();
              this.wantStreamDecodes();
            } catch (e) {
              if (!active()) break;
              if (!fetchAc.signal.aborted || fetchAc.signal.reason === 'timeout') {
                delivery.miss(track, p);
                await new Promise((resolve) => setTimeout(resolve, 120));
              }
            } finally {
              clearTimeout(timeout); S.bgAbort = null; S.bgJob = null;
            }
          }
        })().finally(() => { S.bgRunning = false; S.checkAt = now() + 90; });
      };
      this.vs = S;
      syncStats();
      this.want = n;
      S.kick();
      if (start) {
        this.vDecode(k0);
        const until = Math.max(now() + 30, Math.min(now() + 350, reveal - 30));
        let flushed = false;
        while (valid() && active() && !S.frames.has(k0) && now() < until) {
          if (!flushed && now() > until - 130 && start.decoder?.state === 'configured') {
            flushed = true;
            start.decoder.flush().catch(() => {});
          }
          await new Promise((resolve) => setTimeout(resolve, 12));
        }
      }
      if (!valid() || !active()) return false;
      if (!S.frames.has(k0) && !this.displayed) this.canvas.classList.add('film-poster-buffer');
      this.m.ch0 = now() - this.m.t0;
      progress(1);
      return true;
    } catch (e) {
      if (S && this.vs === S) this.closeStream();
      return false;
    } finally {
      clearTimeout(timer);
      if (this.streamInit === ac) this.streamInit = null;
    }
  }

  // ---------- lifecycle ----------
  async init(progress = () => {}) {
    this.resize();
    const started = this.vgen;
    let streamed = await this.initStream(progress);
    if (!streamed && started !== this.vgen && !this.disposed) streamed = await this.initStream(progress);
    if (streamed) {
      if (matchMedia('(pointer: coarse)').matches && !navigator.connection?.saveData) this.scrub?.overview();
      this.rm = { a: 0, b: 0, t: 1 };
      this.x = 0; this.render(); this.m.init = now() - this.m.t0; this.m.initBytes = this.bytes; this.ready = true;
      return;
    }
    if (this.man.postersOnly && !this.reduced) this.usePosters();
    if (this.scrub?.native) {
      await Promise.race([this.scrub.overview(), new Promise(resolve => setTimeout(resolve, 950))]);
      this.ready = true; this.render(); this.m.init = now() - this.m.t0;
      return;
    }
    this.ci = 0; this.plan();
    const c0 = this.F.chapters[0];
    const need = this.reduced ? [this.posters()[0]] : [this.snap(c0.off)];
    this.pump();
    await new Promise((res, rej) => {
      const timer = setTimeout(() => finish(new Error('first film frame timed out')), this.man.postersOnly ? 2200 : 12000);
      const finish = (err) => { clearTimeout(timer); this.onProg = null; err ? rej(err) : res(); };
      this.onProg = () => {
        if (this.st[need[0]] === 3) return finish(new Error('first film frame failed'));
        if (this.st[need[0]] === 2) { progress(this.preloadAll ? 0.05 : 1); finish(); }
      };
      this.onProg();
    });
    this.decode(need[0]);
    for (let k = 0; k < (this.man.postersOnly ? 100 : 400) && !this.bmp.has(need[0]); k++) { await new Promise((r) => setTimeout(r, 10)); this.decode(need[0]); }
    if (!this.bmp.has(need[0])) throw new Error('first film frame decode failed');
    // Upfront full film preload: download every frame sequentially before lifting the preloader so scrolling never hitches.
    if (this.preloadAll) {
      const all = [];
      for (const ch of this.F.chapters) {
        const s = this.V.step || 1;
        for (let k = 0; k < ch.frames; k += this.fill) {
          const idx = ch.off + Math.floor(k / s) * s;
          if (idx < ch.off + ch.frames && !this.st[idx] && !all.includes(idx)) all.push(idx);
        }
      }
      this.queue = all; this.qi = 0; this.pump();
      const warmN = Math.min(56, Math.max(12, (this.cap || 64) - 4), this.F.total - 1);
      await new Promise((res) => {
        let lastDone = this.loaded + this.fails;
        let lastAt = now();
        const stallCheck = setInterval(() => {
          const cur = this.loaded + this.fails;
          if (cur !== lastDone) { lastDone = cur; lastAt = now(); }
          else if (now() - lastAt > 15000 || cur >= this.want) finish();
        }, 500);
        const finish = () => { clearInterval(stallCheck); this.onProg = null; res(); };
        this.onProg = () => {
          const done = this.loaded + this.fails;
          progress(0.05 + 0.85 * Math.min(1, done / Math.max(1, this.want)));
          for (let k = 1; k <= warmN; k++) if (this.st[k] === 2 && !this.bmp.has(k)) this.decode(k);
          if (done >= this.want) finish();
        };
        this.onProg();
      });
      const tWarm = now() + 900;
      while (now() < tWarm) {
        let ok = 0;
        for (let k = 0; k <= warmN; k++) {
          if (this.st[k] === 2 && !this.bmp.has(k)) this.decode(k);
          if (this.bmp.has(k) || this.st[k] === 3) ok++;
        }
        if (ok >= warmN + 1) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      progress(1);
    } else if (!this.reduced && !this.qa && c0.id === 'hero' && c0.frames > 1 && this.st[1] > 0) {
      // Warm up opening emergence frames while preloader finishes so frame 0->47 plays without a hitch
      const warm = Math.min(18, c0.frames - 1);
      const tEnd = now() + 700;
      while (now() < tEnd) {
        let readyCount = 0;
        for (let k = 1; k <= warm; k++) {
          if (this.st[k] === 2) {
            if (!this.bmp.has(k)) this.decode(k);
            if (this.bmp.has(k)) readyCount++;
          }
        }
        if (readyCount >= warm) break;
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    this.rm = { a: need[0], b: need[0], t: 1 };
    this.x = need[0]; this.render(); this.m.init = now() - this.m.t0; this.m.initBytes = this.bytes; this.ready = true;
  }

  setIntro(i) {
    this.intro = i; this.state.intro = i;
    if (!this.reduced && !this.qa && this.F.chapters[0]?.id === 'hero') {
      this.introX = clamp(i, 0, 1) * Math.max(0, this.F.chapters[0].frames - 1);
    }
    const e = clamp(i / 0.16, 0, 1); this.canvas.style.opacity = e >= 1 ? '' : String(e * e * (3 - 2 * e));
  }

  openingReady() {
    if (!this.ready || !this.displayed) return false;
    if (this.scrub?.native) {
      const video = this.scrub.video;
      if (this.displayed.quality === 'detail') return true;
      return this.displayed.quality === 'native' && video.buffered.length > 0 &&
        video.buffered.start(0) < .1 && video.buffered.end(0) >= this.F.chapters[0].frames / this.F.fps;
    }
    if (!this.vs) return this.reduced || this.loaded >= this.F.total;
    const best = this.vs.delivery.tracks.findLast(t => !t.broken);
    // The first frame must be drawn at the target quality, with the entire
    // opening chapter available at that same quality (not just a cached poster).
    const required = wideOpening ? Math.min(this.F.total, this.F.fps * wideBufferSeconds) : this.F.chapters[0].frames;
    if (!best || this.displayed.quality !== best.quality || best.source.bufferedUntil(0) < required - 1) return false;
    // Compressed bytes may be sharp while the next decoded group is still lite.
    // Prepare both visible groups before an early reveal; the splash deadline
    // still releases the opening at the best quality available on a slow link.
    this.wantStreamDecodes();
    const readyFrames = Math.min(this.vs.n, 2 * this.vs.gop);
    for (let i = 0; i < readyFrames; i++) {
      if (this.vs.qualities.get(i) !== best) return false;
    }
    return true;
  }

  releaseOpening() { this.openingHeld = false; }

  async prepareCompleteFilm() {
    const {preloadTrack,preloadMovie}=await import('./desktop-room.js?v=studio-90759806296-v1');
    const stream=this.vs;
    const full=stream?.delivery.tracks.find(track => track.rank===2 && !track.broken);
    if (full && this.variant==='desk') await preloadTrack(this,stream,full);
    else await preloadMovie(this);
    this.desktopComplete=true;
  }

  update(dt, time, p) {
    if (this.locked) p = 1;
    const C = this.F.chapters;
    const c0 = C[0];
    const heroEnd = SEGMENTS.hero?.[1] ?? 0;
    const rewEnd = SEGMENTS.rewind?.[1] ?? heroEnd;
    if (!this.qa && p > rewEnd + 0.005) this.introX = 0;
    const baseTgt = this.locked ? this.snap(this.F.total - 1)
      : this.reduced ? this.posters()[this.chAtP(p)] : this.xAtP(p);
    let requested = baseTgt;
    if (!this.reduced && !this.qa && c0?.id === 'hero' && p <= rewEnd && (this.introX || 0) > 0) {
      const c1 = C[1];
      const rewEndF = c1 ? c1.off + c1.frames - 1 : c0.frames - 1;
      const startF = Math.min(c0.frames - 1, this.introX);
      const u = clamp(p / Math.max(1e-6, rewEnd), 0, 1);
      requested = Math.max(baseTgt, startF + (rewEndF - startF) * u);
      if (this.vs && p <= 0.001 && this.intro < 1) {
        requested = Math.min(requested, Math.max(0, this.vs.bufferedUntil(0) - 1));
      }
    }
    const previousTarget = this.inputTarget;
    if (this.lastMovement == null || Math.abs(requested - (this.restAnchor ?? -1)) > .5) {
      this.lastMovement = now(); this.restAnchor = requested;
    }
    if (Math.abs(requested - previousTarget) > 0.02) this.dir = Math.sign(requested - previousTarget);
    this.inputTarget = requested;
    const jump = !this.reduced && !this.locked && this.lastReq != null && Math.abs(requested - this.lastReq) > 120;
    if (jump && this.vs?.pending.size) {
      const S = this.vs;
      for (const track of S.delivery.tracks) S.retireDec(track);
    }
    if (this.lastReq != null && dt > 0) {
      const dv = requested - this.lastReq; const inst = Math.abs(dv) > 120 ? 0 : dv / dt; // a jump is not a scrub
      this.spd = (this.spd || 0) + (inst - (this.spd || 0)) * Math.min(1, dt * 6);
    }
    this.lastReq = requested;
    if (this.reduced) {
      const want = requested;
      const R = this.rm;
      if (want !== R.b && this.st[want] === 2 && !this.bmp.has(want)) this.decode(want);
      if (want !== R.b && this.bmp.has(want)) { R.a = R.t < 0.5 ? R.a : R.b; R.b = want; R.t = this.immediate ? 1 : 0; }
      if (R.t < 1 && this.bmp.has(R.b)) R.t = Math.min(1, R.t + dt / 0.6);
      this.x = R.b;
    } else {
      const tgt = requested; const d = this.x - tgt;
      if (this.immediate || this.first || Math.abs(d) > 120) { this.x = tgt; this.v = 0; this.first = false; } else {
        const w = this.omega; const e = Math.exp(-w * dt); const j = (this.v + w * d) * dt;
        this.x = tgt + (d + j) * e; this.v = (this.v - w * j) * e;
        if (Math.abs(this.x - tgt) < 0.003 && Math.abs(this.v) < 0.02) { this.x = tgt; this.v = 0; }
      }
    }
    const fi = Math.round(this.x); const c = this.chOf(fi); const ci = this.reduced ? this.chAtP(p) : C.indexOf(c);
    const S = this.state; const [a, b] = SEGMENTS[c.id];
    S.chapter = c.id; S.index = C.indexOf(c); S.u = clamp((p - a) / Math.max(1e-6, b - a), 0, 1); S.frame = fi; S.local = fi - c.off; S.x = this.x;
    const requestCi = this.chAtP(p);
    const chapterChanged = requestCi !== this.ci;
    if (chapterChanged) { this.ci = requestCi; if (!this.vs) this.pruneBlobs(); }
    const directionChanged = this.dirN !== this.dir;
    this.dirN = this.dir;
    const fastNow = !this.reduced && Math.abs(this.spd || 0) > (this.save ? 30 : FAST);
    const modeChanged = fastNow !== !!this.fastMode; this.fastMode = fastNow; // scrub stopped: exact frame first, now
    if ((this.variantLoading || this.scrub?.native) && !this.vs) {
      this.target = requested;
    } else if (!this.vs) {
      if (!(this.preloadAll && this.loaded + this.fails >= this.want)) {
        if (jump) this.jumpTo(requested);
        else if (chapterChanged || directionChanged || !this.reduced) this.reprioritize(requested, chapterChanged || directionChanged || modeChanged);
        if (this.hold >= 0 && now() >= this.holdUntil) this.pump(); // hold expired without the frame: resume the plan
      } else {
        this.target = requested;
      }
    } else {
      this.target = requested;
      if (jump) { this.jumps++; this.jt = { x: Math.round(requested), t: now() }; }
      this.vs.kick(jump || (directionChanged && Math.abs(requested - previousTarget) > 28));
    }
    const displayedCi = C.indexOf(c);
    if (displayedCi !== this.reportCi) {
      this.reportCi = displayedCi;
      window.dispatchEvent(new CustomEvent('lumen:chapter', { detail: { chapter: c.id, index: displayedCi } }));
    }
    if (fi !== this.frame) { this.frame = fi; window.dispatchEvent(new CustomEvent('lumen:frame', { detail: { frame: fi, local: S.local, chapter: c.id, u: S.u } })); }
    if (this.vs) this.wantStreamDecodes(); else if (!this.scrub?.native) this.wantDecodes();
  }

  render() {
    const g = this.geo; if (!g) return;
    let A = -1; let B = -1; let t = 0;
    const vfMap = this.vs?.frames;
    const map = vfMap || this.bmp;
    if (this.reduced) {
      const R = this.rm; A = map.has(R.a) ? R.a : -1; B = map.has(R.b) ? R.b : -1; t = R.t;
      if (B < 0) { B = A; t = 1; } if (A < 0) { A = B; t = 1; }
    } else {
      const x = this.x; const f = Math.floor(x); const n = this.F.total;
      for (let k = f; k >= Math.max(0, f - 48); k--) if (map.has(k)) { A = k; break; } // nearest decoded, coarse grid included
      for (let k = Math.ceil(x); k <= Math.min(n - 1, f + 48); k++) if (map.has(k)) { B = k; break; }
      if (A >= 0 && B >= 0 && B > A) { t = (x - A) / (B - A); if (B - A > 1) t = t < 0.5 ? 0 : 1; } else if (B < 0) { B = A; t = 0; } else if (A < 0) { A = B; t = 0; }
      if (A >= 0 && f - A < this.fill && B - Math.ceil(x) < this.fill) this.m.hit++; else this.m.miss++; // nearest possible at this density
    }
    if (this.scrub && (this.scrub.native || (!this.desktopComplete && (!this.openingHeld || this.x > 0) && this.vs &&
        (A < 0 || Math.min(Math.abs(A-this.x), Math.abs(B-this.x)) > this.scrub.spec.step / 2)))) {
      const sample = this.scrub.sample(this.x);
      if (sample) {
        const previous = this.displayed;
        if (sample.quality === 'preview' && previous && previous.quality !== 'preview' &&
            Math.abs((previous.mix >= .5 ? previous.b : previous.a)-this.x) <= Math.abs(sample.frame-this.x)) return;
        const key = this.variant + '|' + sample.key + '|' + sample.frame;
        if (this.key !== key) {
          const kx = sample.width/this.V.w, ky = sample.height/this.V.h;
          const crop = [sample.left+g.sx*kx, sample.top+g.sy*ky, g.sw*kx, g.sh*ky];
          if (this.cas) this.cas.draw(sample.image, this.variant+'|'+sample.key,
            sample.image.videoWidth || sample.image.naturalWidth, sample.image.videoHeight || sample.image.naturalHeight,
            ...crop, g, this.bg);
          else {
            this.ctx.fillStyle=this.bg; this.ctx.fillRect(0,0,g.cw,g.ch);
            this.ctx.drawImage(sample.image,...crop,g.ox,g.oy,g.bw,g.bh);
          }
          this.key = key; this.canvas.classList.remove('film-poster-buffer');
          this.displayed = {a:sample.frame,b:sample.frame,mix:0,at:now(),quality:sample.quality,width:sample.width};
          this.state.film = {frame:sample.frame,fps:this.F.fps};
        }
        return;
      }
    }
    if (A < 0) return;
    const pick = (B !== A && t >= 0.5) ? B : A;
    let sx = g.sx;
    if (vfMap && this.V?.w > this.V?.h && this.V.w > g.sw) {
      const cf = this.chOf(pick);
      if (cf.id === 'final') {
        const xr = this.reduced ? pick : clamp(this.x, cf.off, cf.off + cf.frames - 1);
        const uF = clamp((xr - cf.off) / Math.max(1, cf.frames - 1), 0, 1);
        const tf = clamp((uF - 0.05) / 0.80, 0, 1);
        const ease = tf * tf * (3 - 2 * tf);
        const sxTarget = Math.min(this.V.w - g.sw, Math.max(g.sx, Math.round(this.V.w * 0.225)));
        sx = g.sx + (sxTarget - g.sx) * ease;
      }
    }
    const q = Math.round(t * 64);
    const track = this.vs?.qualities.get(pick);
    if (this.desktopComplete && (!vfMap || this.vs.qualities.get(A)?.quality!=='full' || this.vs.qualities.get(B)?.quality!=='full')) return;
    const key = `${vfMap ? track?.rank ?? 0 : this.gen}|${A}|${B}|${A === B ? 0 : q}|${Math.round(sx * 2)}`;
    if (key === this.key) return;
    this.key = key;
    this.canvas.classList.remove('film-poster-buffer');
    if (track && this.vs.quality !== track.quality) {
      this.vs.quality = track.quality; this.vs.switches++;
    }
    this.displayed = { a: A, b: B, mix: q / 64, at: now(), quality: track?.quality, width: vfMap?.get(pick)?.displayWidth };
    this.state.film = { frame: pick, fps: this.state.fps };
    const t0 = now(); const X = this.ctx;
    if (this.jt && (q >= 32 ? B : A) === this.jt.x) { this.jumpMs = Math.round(t0 - this.jt.t); this.jt = null; }
    if (X && (g.ox > 0 || g.oy > 0)) { X.globalAlpha = 1; X.fillStyle = this.bg; X.fillRect(0, 0, g.cw, g.ch); }
    const drawFrame = (id) => {
      if (vfMap) {
        const vf = vfMap.get(id); vfMap.delete(id); vfMap.set(id, vf);
        const fw = vf.displayWidth, fh = vf.displayHeight;
        const kx = fw / this.V.w, ky = fh / this.V.h;
        if (this.cas) {
          this.cas.draw(vf, `vf|${this.variant}|${track?.rank}|${id}`, fw, fh, sx * kx, g.sy * ky, g.sw * kx, g.sh * ky, g, this.bg);
        } else {
          X.drawImage(vf, sx * kx, g.sy * ky, g.sw * kx, g.sh * ky, g.ox, g.oy, g.bw, g.bh);
        }
      } else {
        const bmp = this.touch(id);
        if (this.cas) {
          this.cas.draw(bmp, `bmp|${this.gen}|${id}`, bmp.width, bmp.height, 0, 0, bmp.width, bmp.height, g, this.bg);
        } else {
          X.drawImage(bmp, g.ox, g.oy, g.bw, g.bh);
        }
      }
    };
    if (X) X.globalAlpha = 1;
    drawFrame(pick);
    if (X && (g.ox > 0 || g.oy > 0)) this.feather(g);
    this.m.draw += now() - t0; this.m.drawN++;
  }

  feather(g) { // soften letterbox edges into the background
    const X = this.ctx; const f = Math.round(Math.min(g.bw, g.bh) * 0.015);
    const band = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const gr = X.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, this.bg); gr.addColorStop(1, 'rgba(0,0,0,0)');
      X.fillStyle = gr; X.fillRect(rx, ry, rw, rh);
    };
    if (g.oy > 0) { band(0, g.oy, 0, g.oy + f, 0, g.oy, g.cw, f); band(0, g.oy + g.bh, 0, g.oy + g.bh - f, 0, g.oy + g.bh - f, g.cw, f); }
    if (g.ox > 0) { band(g.ox, 0, g.ox + f, 0, g.ox, 0, f, g.ch); band(g.ox + g.bw, 0, g.ox + g.bw - f, 0, g.ox + g.bw - f, 0, f, g.ch); }
  }

  // Cancel pending requests and close decoded frames before abandoning the 2D canvas.
  dispose() {
    this.disposed = true;
    this.scrub?.close(); this.scrub = null;
    this.streamInit?.abort();
    this.vgen++; this.queue = []; this.onProg = null;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear(); this.flush(); this.closeStream();
    this.blobs = []; this.st = new Uint8Array(0);
  }

  // «one show» (film/once.js): the film stays on its last frame: stop loading the rest, free decoded frames
  lock() {
    if (this.locked) return; this.locked = true;
    const keep = this.snap(this.F.total - 1); this.x = keep; this.v = 0; this.pin = new Set([keep]);
    if (this.scrub?.native) { this.render(); return; }
    if (this.vs) {
      this.vs.pin = new Set([keep]);
      this.vs.kick(true);
      if (!this.vs.frames.has(keep)) this.vDecode(keep);
      for (const [k, vf] of this.vs.frames) if (k !== keep) { try { vf.close(); } catch (e) {} this.vs.frames.delete(k); this.vs.qualities.delete(k); }
      this.key = ''; return;
    }
    for (const [k, b] of this.bmp) if (k !== keep) { b.close?.(); this.bmp.delete(k); }
    this.pruneBlobs(); this.reprioritize(keep, true); this.key = '';
  }

  metrics() {
    const M = this.m; const r = (x) => Math.round(x);
    return { variant: this.variant, fmt: this.vs ? (this.vs.fmt || 'vp9') : (this.V?.ext || this.man.ext || 'webp'), frames: this.F.total, loaded: this.loaded, fails: this.fails, mb: +(this.bytes / 1048576).toFixed(2),
      quality: this.vs?.quality ?? null, qualitySwitches: this.vs?.switches ?? 0,
      initMs: r(M.init), initBytes: M.initBytes || 0, chapter0Ms: r(M.ch0), allMs: r(M.all), decodeAvgMs: +(M.dec / Math.max(1, M.decN)).toFixed(1), decodeMaxMs: r(M.decMax),
      decoded: M.decN, drawAvgMs: +(M.draw / Math.max(1, M.drawN)).toFixed(2), exactHit: +(M.hit / Math.max(1, M.hit + M.miss)).toFixed(3),
      aborted: this.aborted, jumps: this.jumps, lastJumpMs: this.jumpMs ?? null, displayed: this.displayed, bitmapBytes: [...this.bmp.values()].reduce((s, b) => s + b.width * b.height * 4, 0), bitmapBudgetBytes: this.budget,
      cache: this.vs ? `${this.vs.frames.size}/${this.vs.cap}` : `${this.bmp.size}/${this.cap}`, canvas: `${this.geo?.cw}x${this.geo?.ch}`, bitmap: `${this.geo?.bw}x${this.geo?.bh}`, crop: +(this.geo?.crop || 0).toFixed(3) };
  }

  stats() {
    const m = this.metrics(); const S = this.state;
    return `frames · ${m.variant} ${m.bitmap} on ${m.canvas} · ${S.chapter} ${String(S.local).padStart(3, '0')} (#${S.frame}, x ${this.x.toFixed(2)})\n`
      + `loaded ${m.loaded}/${m.frames} · ${m.mb} MB · cache ${m.cache} · decode ${m.decodeAvgMs}/${m.decodeMaxMs} ms · hit ${m.exactHit}`
      + `\njump ${m.lastJumpMs ?? '-'} ms (${m.jumps}) · ${m.fmt} · ${this.man.pkg ? `pkg ${this.man.pkg.base.split('/').pop()}` : 'set'}`;
  }
}
