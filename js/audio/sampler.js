// LUMEN sound · sample engine (owner: G-sound). The same surface as the procedural SoundEngine (setOn / setCfg / playUI /
// prime / update / levels) but every sound is a file (assets/audio/web/*, see tools/sound/check.py):
//   frames mode   — film frame (S.film.frame from the frame player, or p x frames) -> cue sheet assets/audio/cues.json
//   realtime mode — S.sfx levels from the chapters (+ stubs) -> the same sound ids (cuesheet.js)
//   loop / one-shot -> gain (cue level · file trim · follow · ducking) -> bus -> film fade -> arc -> master -> out
//   master: HP 28 Hz · glue comp · limiter · soft clip (as round 1); a small room convolution glues dry files together.
// No file for an id -> that sound is silence. Loops start with a random phase, fade by cue envelopes (never a click) and
// stop 2.5 s after they go quiet; one-shots get a random take (never the same twice), ± cents and ± 0.8 dB.
import { G, F, chain, irBuf, softClipCurve, compMakeupDb, clamp01, mix, db, Smooth } from './dsp.js';
import { stubSignals, mergeSignals } from './signals.js';
import { CueSheet, Realtime } from './cuesheet.js';

// content/studio.json -> "sound" overrides these
export const SOUND_DEFAULTS = {
  volume: 0.44, music: 0.34, ambience: 0.42, process: 0.85, transitions: 0.55, ui: 0.45,
  follow: 1, // 0 = machines ignore the scroll, 1 = process sounds fade out while the film stands still
  stubs: 'auto', // realtime mode: stand-in signals for keys chapters have not published yet, false = only S.sfx
  askOnPreloader: false,
  synth: false, // true = the round-1 procedural score instead of files
  mode: 'auto', // 'frames' | 'realtime' | 'auto' (frames when the player reports a frame or film.mode = "frames")
  ambient: 'ambient', // music bed: 'ambient' | 'ambient_b' (the final chapter crossfades to 'ambient_final' if it exists)
  levels: {}, // per-sound trim, dB: { "pw_jet": -2 }
};
export const BUSES = { amb: 'ambience', music: 'music', proc: 'process', trans: 'transitions', ui: 'ui' };
export function openingAudio(bank, ambient, withBed = true, withMusic = true) {
  const fx = ['ui_click', 'ui_toggle_on', 'headlights_on', 'whoosh_soft'];
  if (!withBed) return bank.want(fx, 10);
  const music = bank.info(ambient) ? ambient : 'ambient';
  return bank.want([...(withMusic ? [music] : []), 'room_tone', ...fx], 10);
}
const SEND = { amb: 0.04, music: 0, proc: 0.16, trans: 0.1, ui: 0.03 }; // room reverb sends
const UI_IDS = { hover: 'ui_hover', click: 'ui_click', 'toggle-on': 'ui_toggle_on', 'toggle-off': 'ui_toggle_off', success: 'ui_success' };
// gentle mix breathing: keep music bed clear when process machines enter without jarring volume pumping
const DUCK = { pw_jet: 0.25, polisher_load: 0.2, vacuum: 0.18, foam_cannon: 0.18, extractor: 0.15, rewind_loop: 0.15, polisher_idle: 0.1, pw_motor: 0.08, water_runoff: 0.08 };
// gentle loudness arc over the film (dB at film position 0..1): balanced hero, even body, subtle final lift
const ARC = [[0, -1], [0.07, 0], [0.16, 0], [0.9, 0], [0.95, 0.5], [1, 0]];
const arcDb = (x) => { for (let i = 1; i < ARC.length; i++) if (x <= ARC[i][0]) { const [a, u] = ARC[i - 1]; const [b, w] = ARC[i]; return u + ((w - u) * (x - a)) / (b - a); } return ARC[ARC.length - 1][1]; };
const OUT_DB = -3.5; // output trim: softer, relaxed listening level while keeping clean headroom
const FLOOR = 0.65;

class Loop {
  constructor(E, id, it) { this.E = E; this.id = id; this.bus = it.bus || 'proc'; this.g = G(E.ctx, 0); E.connect(this.g, this.bus); this.src = null; this.v = 0; this.rate = 1; this.quiet = 0; }
  set(v, rate, t, tc, dt) {
    if (v > 1e-4 && !this.src) this.start(t);
    if (!this.src) return;
    if (Math.abs(v - this.v) > 1e-3 || (v === 0 && this.v !== 0)) { this.g.gain.setTargetAtTime(v, t, tc); this.v = v; }
    if (rate && Math.abs(rate - this.rate) > 0.005) { this.src.playbackRate.setTargetAtTime(rate, t, 0.06); this.rate = rate; }
    this.quiet = v > 1e-4 ? 0 : this.quiet + dt;
    if (this.quiet > 2.5) this.stop(t);
  }
  start(t) {
    if (this.src) this.stop(t);
    const e = this.E.bank.pick(this.id); if (!e) return; // not loaded yet: tried again next frame
    const s = this.E.ctx.createBufferSource(); s.buffer = e.b; s.loop = true; s.loopStart = e.pad; s.loopEnd = e.pad + e.dur;
    s.connect(this.g); this.g.gain.cancelScheduledValues(t); this.g.gain.setValueAtTime(0, t); this.v = 0;
    s.start(t, e.pad + Math.random() * e.dur * 0.9); this.src = s; this.rate = 1; this.quiet = 0;
  }
  stop(t) {
    const s = this.src; this.src = null; this.v = 0; if (!s) return;
    this.g.gain.cancelScheduledValues(t); this.g.gain.setTargetAtTime(0, t, 0.02);
    try { s.stop(t + 0.15); } catch (e) { /* already stopped */ }
    s.onended = () => { try { s.disconnect(); } catch (e) { /* ignore */ } };
  }
}

export class SampleEngine {
  constructor(ctx, { cfg = {}, tier = 'high', bank, cues = null, filmMode = null } = {}) {
    this.ctx = ctx; this.cfg = { ...SOUND_DEFAULTS, ...cfg }; this.tier = tier; this.bank = bank; this.filmMode = filmMode;
    this.sheet = cues && (cues.loops || cues.hits) ? new CueSheet(cues) : null; this.rt = new Realtime();
    this.loops = {}; this.lv = {}; this.hq = []; this.sig = {}; this.src = {}; this.stub = {};
    this.on = false; this.needPrime = true; this.lastF = null; this.mode = '-'; this.intro = 1; this.introArm = false; this.f = 0;
    this.act = new Smooth(0, 0.035, 0.22); this.speed = new Smooth(1, 0.04, 0.25); this.duck = new Smooth(0, 0.2, 0.9);
    this.mute = {}; this.solo = null; this.events = null; this.lastHit = {}; this.nHits = 0; this.manualFrame = null; this.musicIdle = false;
    this.build();
    bank.use(ctx);
  }
  build() {
    const ctx = this.ctx;
    this.pre = G(ctx, 1);
    const glue = ctx.createDynamicsCompressor(); glue.threshold.value = -20; glue.knee.value = 10; glue.ratio.value = 2.2; glue.attack.value = 0.025; glue.release.value = 0.3;
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
    const clip = ctx.createWaveShaper(); clip.curve = softClipCurve(); clip.oversample = '2x';
    this.vol = G(ctx, this.cfg.volume);
    // cancel the compressors' automatic makeup gain: the glue only glues, the limiter only catches peaks
    const tg = G(ctx, db(OUT_DB - compMakeupDb(-20, 10, 2.2))); const tl = G(ctx, db(-compMakeupDb(-5, 0, 20)));
    chain(this.pre, F(ctx, 'highpass', 28, 0.6), glue, tg, lim, tl, clip, this.vol, ctx.destination);
    this.an = ctx.createAnalyser(); this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0.75; this.vol.connect(this.an);
    this.film = G(ctx, 0); this.arcG = G(ctx, db(ARC[0][1])); this.arcV = ARC[0][1]; chain(this.film, this.arcG, this.pre);
    this.musicGate = G(ctx, this.musicIdle ? 0 : 1); this.musicGate.connect(this.film);
    this.bus = {};
    for (const b of Object.keys(BUSES)) {
      this.bus[b] = G(ctx, this.cfg[BUSES[b]] ?? 1);
      this.bus[b].connect(b === 'ui' ? this.pre : b === 'music' ? this.musicGate : this.film);
    }
    this.rev = null;
    if (this.tier !== 'low') {
      this.rev = ctx.createConvolver(); this.rev.normalize = false;
      this.rev.buffer = irBuf(ctx, { sec: 0.75, rt: 0.65, pre: 0.006, lp0: 8000, lp1: 2000, early: [[7, 0.9], [13, 0.7], [19, 0.6], [29, 0.45], [41, 0.35]], seed: 13 });
      chain(this.rev, G(ctx, 0.75), this.film);
      this.send = {}; for (const b of Object.keys(BUSES)) if (SEND[b]) { this.send[b] = G(ctx, SEND[b]); this.send[b].connect(this.rev); }
    }
  }
  connect(node, bus) { node.connect(this.bus[bus] || this.bus.proc); if (this.send && this.send[bus]) node.connect(this.send[bus]); }
  setMusicInput(node) {
    if (node === this.musicInput) return;
    this.musicInput?.disconnect(this.bus.music);
    this.musicInput = node;
    this.musicGain = undefined;
    node?.connect(this.bus.music);
  }
  setOn(on, t = this.ctx.currentTime) {
    this.on = on;
    if (on) {
      this.needPrime = true; this.introArm = true;
      if (!this.sheet && this.filmMode !== 'frames') {
        const altAmb = this.cfg.ambient === 'ambient_b' ? 'ambient' : 'ambient_b';
        this.bank.want(this.bank.ids().filter((id) => id !== altAmb && id !== 'ambient_final'));
      }
    }
    this.film.gain.cancelScheduledValues(t); this.film.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.14 : 0.08);
  }
  setMusicIdle(idle, t = this.ctx.currentTime) {
    const next = !!idle;
    if (next === this.musicIdle) return;
    this.musicIdle = next;
    this.musicGate.gain.cancelScheduledValues(t);
    this.musicGate.gain.setTargetAtTime(next ? 0 : 1, t, next ? 0.55 : 0.25);
  }
  setCfg(c) { Object.assign(this.cfg, c); this.vol.gain.setTargetAtTime(this.cfg.volume, this.ctx.currentTime, 0.05); this.mixBus(); }
  mixBus(t = this.ctx.currentTime) { for (const b of Object.keys(BUSES)) this.bus[b].gain.setTargetAtTime(this.cfg[BUSES[b]] ?? 1, t, 0.05); }
  playUI(kind, t = this.ctx.currentTime) {
    const id = UI_IDS[kind] || 'ui_click';
    this.bank.want([id], 10);
    if (id !== 'ui_click' || this.bank.has(id)) {
      this.hit({ id }, t);
      return;
    }
    // Give a first tap immediate feedback even while its sample is downloading.
    if (!this.on || this.mute[id] || (this.solo && this.solo !== id)) return;
    const tone = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(1380, t);
    tone.frequency.exponentialRampToValueAtTime(660, t + 0.045);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.19, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    tone.connect(gain).connect(this.bus.ui);
    tone.start(t);
    tone.stop(t + 0.052);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
  }
  prime() { this.needPrime = true; }
  lvl(id) { const it = this.bank.info(id); return db(((it && it.db) || 0) + ((this.cfg.levels && this.cfg.levels[id]) || 0)); }

  hit(h, t) {
    const id = h.id; const it = this.bank.info(id); if (!it) return;
    if (this.mute[id] || (this.solo && this.solo !== id)) return;
    if (t - (this.lastHit[id] ?? -9) < (it.gap ?? 0.06) || this.nHits > 16) return;
    const e = this.bank.pick(id); if (!e) return;
    this.lastHit[id] = t;
    const ctx = this.ctx; const s = ctx.createBufferSource(); s.buffer = e.b;
    const cents = (Math.random() * 2 - 1) * (it.bus === 'ui' ? 35 : 15);
    s.playbackRate.value = Math.pow(2, cents / 1200) * (h.rate || 1);
    const g = G(ctx, this.lvl(id) * db((h.db || 0) + (Math.random() * 2 - 1) * 0.8));
    let out = g;
    if (h.pan && ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, h.pan)); g.connect(pn); out = pn; }
    s.connect(g); this.connect(out, it.bus || 'proc');
    s.start(t, e.lead); this.nHits++;
    s.onended = () => { this.nHits--; try { s.disconnect(); g.disconnect(); if (out !== g) out.disconnect(); } catch (er) { /* ignore */ } };
    if (this.events) this.events.push([t, id]);
  }

  // fr: { p, vel (p/s), S (stage state, may be null), dt, intro, film?: { frame, fps } }
  update(fr) {
    const t = this.ctx.currentTime; const dt = Math.min(0.1, Math.max(0.001, fr.dt || 1 / 60));
    const p = clamp01(fr.p || 0); const S = fr.S;
    let prime = this.needPrime; this.needPrime = false;
    const N = this.sheet ? this.sheet.frames : 1632; const fps = this.sheet ? this.sheet.fps : 24;
    // the film player's frame when it reports one (S.film.frame or sound.frame()), else p over the film length
    const fi = (S && S.film && Number.isFinite(S.film.frame) && S.film) || (fr.film && Number.isFinite(fr.film.frame) && fr.film) || null;
    const pf = this.manualFrame ?? (fi ? fi.frame * (fi.fps ? fps / fi.fps : 1) : null);
    const f = Math.max(0, Math.min(N - 1, pf ?? p * (N - 1)));
    const m = this.cfg.mode;
    const mode = !this.sheet || m === 'realtime' ? 'realtime' : m === 'frames' || pf !== null || this.filmMode === 'frames' ? 'frames' : 'realtime';
    if (mode !== this.mode) { this.mode = mode; prime = true; }
    const df = this.lastF === null ? 0 : f - this.lastF;
    if (Math.abs(df) > fps * 4) prime = true; // a jump (anchor nav, restore, scrollbar drag): no burst of one-shots
    const fv = prime ? 0 : df / dt; // film frames per second
    const a = this.act.step(clamp01(Math.abs(fv) / (fps * 0.6)), dt);
    const sp = this.speed.step(Math.min(3, Math.abs(fv) / fps), dt);
    const intro = typeof fr.intro === 'number' ? fr.intro : 1;
    const lv = this.lv; const hq = this.hq; hq.length = 0;
    for (const id in lv) lv[id].g = 0;
    if (mode === 'frames') {
      const windowKey = Math.floor(f / Math.max(1, fps * 0.5));
      if ((fi || this.manualFrame != null) && (this.warmed !== windowKey || prime)) {
        this.warmed = windowKey;
        this.bank.want(this.sheet.clipsBetween(f - fps * 0.4, f + fps * 4), 2);
      }
      this.sheet.loopsAt(f, lv);
      if (!prime && df > 0) this.sheet.hitsIn(this.lastF, f, hq);
      // neon ignition etc. belong to the moment the hero appears (or sound comes on in the hero), not to a frame
      if (this.sheet.intro.length && f < this.sheet.hero1 && ((this.intro < 0.9 && intro >= 0.9) || (this.introArm && intro >= 0.9))) {
        for (const h of this.sheet.intro) this.hit(h, t + (this.introArm ? 0.35 : 0.02));
      }
    } else {
      const stubs = this.cfg.stubs !== false && this.cfg.stubs !== 'off';
      stubSignals(p, S, intro, this.stub);
      mergeSignals(S, stubs ? this.stub : null, this.sig, this.src);
      if (prime) this.rt.prime(this.sig, p);
      this.rt.step(this.sig, p, prime ? 0 : df / fps, lv, hq);
    }
    this.introArm = false; this.intro = intro;
    // single warm ambient music bed across the entire film (never crossfade conflicting tracks)
    const amb = this.bank.info(this.cfg.ambient) ? this.cfg.ambient : this.bank.info('ambient') ? 'ambient' : 'ambient_b';
    for (const k of ['ambient', 'ambient_b', 'ambient_final']) { const o = lv[k] || (lv[k] = {}); o.g = 0; o.rate = null; }
    lv[amb].g = this.musicIdle || this.musicInput ? 0 : 1;
    // ducking + follow + level -> loops
    let e = 0; for (const k in DUCK) if (lv[k]) e += DUCK[k] * lv[k].g;
    const d = this.duck.step(clamp01(e), dt);
    const fol = mix(1, mix(FLOOR, 1, a), this.cfg.follow);
    const tc = prime ? 0.015 : 0.035;
    if (this.musicInput) {
      const gain = this.mute[amb] || (this.solo && this.solo !== amb) ? 0 : this.lvl(amb) * (1 - 0.5 * d);
      if (Math.abs(gain - (this.musicGain ?? -1)) > 0.001) {
        this.musicInput.gain.setTargetAtTime(gain, t, tc);
        this.musicGain = gain;
      }
    }
    for (const id in lv) {
      const it = this.bank.info(id); if (!it) continue; // no file -> silence
      let L = this.loops[id];
      if (!L) { if (lv[id].g <= 1e-4) continue; L = this.loops[id] = new Loop(this, id, it); }
      const bus = it.bus || 'proc';
      const dk = bus === 'music' ? 1 - 0.5 * d : id === 'room_tone' ? 1 - 0.35 * d : 1;
      const mu = this.mute[id] || (this.solo && this.solo !== id) ? 0 : 1;
      const procFol = bus === 'proc' ? (id === 'vacuum' ? Math.max(0.85, fol) : fol) : 1;
      const v = lv[id].g * this.lvl(id) * procFol * dk * mu;
      const rate = lv[id].rate === 'speed' ? Math.max(0.6, Math.min(1.7, 0.7 + 0.5 * sp)) : null;
      L.set(v, rate, t, tc, dt);
    }
    // one-shots: at most 3 per update (a fast flick through a busy stretch must not machine-gun), slightly staggered
    const from = Math.max(0, hq.length - 3);
    for (let i = from; i < hq.length; i++) this.hit(hq[i], t + 0.004 + (i - from) * 0.014);
    const ad = arcDb(f / (N - 1));
    if (Math.abs(ad - this.arcV) > 0.05) { this.arcV = ad; this.arcG.gain.setTargetAtTime(db(ad), t, prime ? 0.05 : 0.5); }
    this.lastF = f; this.f = f; this.fv = fv; this.d = d; this.a = a;
  }
  // meters for the live button and debug: rms / peak (dBFS) + 4 band energies 0..1
  levels() {
    const an = this.an; const n = an.fftSize;
    if (!this._td) { this._td = new Float32Array(n); this._fd = new Uint8Array(an.frequencyBinCount); }
    an.getFloatTimeDomainData(this._td); an.getByteFrequencyData(this._fd);
    let s = 0; let pk = 0; for (let i = 0; i < n; i++) { const v = this._td[i]; s += v * v; pk = Math.max(pk, Math.abs(v)); }
    const hz = this.ctx.sampleRate / n; const band = (a, b) => { let m = 0; let c = 0; for (let i = Math.floor(a / hz); i < Math.min(this._fd.length, b / hz); i++, c++) m += this._fd[i]; return c ? m / c / 255 : 0; };
    return { rms: 20 * Math.log10(Math.sqrt(s / n) + 1e-9), peak: 20 * Math.log10(pk + 1e-9), bands: [band(30, 180), band(180, 900), band(900, 4000), band(4000, 14000)], spectrum: this._fd };
  }
  // ?debug=1: window.__lumenSound.E.debug()
  debug() {
    const loops = {}; for (const id in this.loops) if (this.loops[id].src) loops[id] = +this.loops[id].v.toFixed(3);
    return { mode: this.mode, frame: +this.f.toFixed(1), fps: this.fv && +this.fv.toFixed(1), act: this.a && +this.a.toFixed(2), duck: this.d && +this.d.toFixed(2), musicIdle: this.musicIdle, loops, hits: this.nHits, bank: this.bank.stat() };
  }
}
