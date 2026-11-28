// LUMEN sound · engine (owner: G-sound). Builds the whole procedural score on any BaseAudioContext
// (live AudioContext on the site, OfflineAudioContext for the preview render) and drives it from scroll.
//   voices -> (calibration · bus level · ducking · mute) -> bus -> film fade -> master (HP · glue · limiter · soft clip) -> out
//   every voice also feeds a small room (1.5 s) and a big hall (4.6 s) convolution reverb (procedural impulses).
import { G, F, chain, noiseBuf, ctlBuf, bubbleBuf, grainBuf, garbleBuf, chatterBuf, irBuf, softClipCurve, compMakeupDb, clamp01, mix, db, Smooth } from './dsp.js';
import { stubSignals, mergeSignals, chapterAt, SIGNALS } from './signals.js';
import { Music } from './music.js';
import { Room, Neon, Head } from './atmos.js';
import { Wash, Drops } from './wash.js';
import { Polisher, Film, Cure } from './tools.js';
import { Wind, Rewind, Moves } from './motion.js';
import { UI } from './ui.js';

// content/studio.json -> "sound" overrides these
export const SOUND_DEFAULTS = {
  volume: 0.8, music: 0.75, ambience: 0.8, process: 1, transitions: 0.85, ui: 0.6,
  follow: 1, // 0 = machines ignore scroll speed, 1 = tools fade when the scroll (and the film) stops
  stubs: 'auto', // 'auto' = stand-in signals for keys chapters have not published yet, false = only S.sfx
  askOnPreloader: true, // «Со звуком / Без звука» on the preloader (first visit only)
};
export const BUSES = { amb: 'ambience', music: 'music', proc: 'process', trans: 'transitions', ui: 'ui' };
// per-voice calibration, dB (measured with tools/sound/analyze.py against the loudness map in docs/reports/G-sound.md)
// pass 1 (solo, raw, default cfg): wash -14.1 -> -21, polisher S -22.5 -> -21, film S -35 -> -26, drops S -22 -> -26,
// music -26..-21.6 -> -24..-19.6, moves M -13 -> -16 (the final hit stays the loudest moment), wind S -34 -> -30
// pass 3 (full mix): film +2 so the squeegee sits ~3 dB under the bed like wash / polisher, not 6
// [integrator] film 11 -> 8: with the real E-protect signals (squeegee is continuous, mean 0.94 vs the stub 0.66) the
// voice rendered +3.1 dB hotter than the stub calibration; -3 dB restores the designed "detail 3 dB under the bed".
export const CAL = { room: 0, neon: 0, head: -1, music: 2, wash: -7, drops: -4, polisher: 1.5, film: 8, cure: 0, wind: 4, rewind: 0, moves: -3, ui: 0 };
export const VOICE_INFO = {
  room: 'тон помещения', neon: 'неон', head: 'фары', music: 'музыка', wash: 'мойка (насос, пена, струя, вода)', drops: 'капли и распылитель',
  polisher: 'полировка', film: 'ракель и аппликатор', cure: 'ИК-сушка', wind: 'воздух камеры', rewind: 'перемотка', moves: 'переходы, райзер, удар', ui: 'интерфейс',
};
// dramaturgy: gentle loudness arc over the film, dB at scroll p (linear in between). Calibrated voices sit at ~-21 LUFS
// each, so without it the film is flat (LRA 2.7 LU); with it: quiet intro, broad wash, intimate film, the final peaks.
export const ARC = [[0, -2.5], [0.06, -1.5], [0.1, 0.5], [0.3, 1], [0.42, 0.5], [0.55, 0], [0.64, -2.5], [0.8, -2], [0.86, 0], [0.9, 1.5], [1, 0.5]];
const arcDb = (p) => { for (let i = 1; i < ARC.length; i++) if (p <= ARC[i][0]) { const [a, x] = ARC[i - 1]; const [b, y] = ARC[i]; return x + ((y - x) * (p - a)) / (b - a); } return ARC[ARC.length - 1][1]; };
const OUT_DB = 1.5; // output trim so the default mix (volume 0.8) integrates at ~-20 LUFS, true peak well under -1 dBTP
// process energy that pushes the bed down (side-chain style ducking)
const DUCK = { jet: 1, polisher: 0.85, foam: 0.7, rewind: 0.6, squeegee: 0.5, spray: 0.4, water: 0.35, applicator: 0.3, cure: 0.3, beads: 0.2 };

// Every texture the score needs (noise loops, bubble / grain beds, modulators, reverb impulses) is computed here.
// ~0.4 s of math on a desktop, 1-2 s on a phone -> the site builds them in small slices between frames (makeBuffersAsync),
// ideally before the first tap (audio.js prebuilds on a stand-alone context when sound is likely to be switched on).
export function bufferPlan(tier = 'high') {
  const low = tier === 'low'; const k = low ? 0.6 : 1;
  return [
    ['white', (c) => noiseBuf(c, 'white', { sec: 4.3 * k, seed: 1, level: 0.3 })],
    ['pink', (c) => noiseBuf(c, 'pink', { sec: 5.1 * k, seed: 2, level: 0.3 })],
    ['brown', (c) => noiseBuf(c, 'brown', { sec: 6.7 * k, seed: 3, level: 0.3 })],
    ['ctl', (c) => ctlBuf(c, { sec: 16, seed: 4, hz: 0.35 })],
    ['ctlF', (c) => ctlBuf(c, { sec: 8, seed: 5, hz: 7 })],
    ['fizz', (c) => bubbleBuf(c, { sec: 5 * k, seed: 6, rate: 1400, rMin: 0.00025, rMax: 0.0014, beta: 2.4, xi: 0.1, ampExp: 0.6, cluster: 0.3, level: 0.25, hp: 900 })],
    ['trickle', (c) => bubbleBuf(c, { sec: 6 * k, seed: 7, rate: 70, rMin: 0.0009, rMax: 0.0055, beta: 2.2, xi: 0.15, ampExp: 1, cluster: 0.8, level: 0.25, hp: 200 })],
    ['stream', (c) => bubbleBuf(c, { sec: 4 * k, seed: 8, rate: 380, rMin: 0.0006, rMax: 0.004, beta: 2, xi: 0.12, ampExp: 0.8, cluster: 0.5, level: 0.25, hp: 250 })],
    ['splat', (c) => grainBuf(c, { sec: 4 * k, seed: 9, rate: 650, gMin: 0.001, gMax: 0.006, lp: 6000, hp: 500, level: 0.25 })],
    ['rasp', (c) => grainBuf(c, { sec: 3 * k, seed: 10, rate: 900, gMin: 0.0006, gMax: 0.003, lp: 7000, hp: 1500, level: 0.25 })],
    ['garble', (c) => garbleBuf(c, { sec: 4, seed: 11 })],
    ['chatter', (c) => chatterBuf(c, { sec: 3, seed: 12, hz: 70, jitter: 0.45 })],
    ['room', (c) => irBuf(c, { sec: 1.5, rt: 0.95, pre: 0.006, lp0: 8000, lp1: 1800, early: [[7, 0.9], [13, 0.7], [19, 0.6], [29, 0.45], [41, 0.35]], seed: 13 })],
    ['hall', (c, B) => (low ? B.room : irBuf(c, { sec: 4.6, rt: 3.6, pre: 0.02, lp0: 7000, lp1: 1500, early: [[23, 0.5], [37, 0.4], [53, 0.3]], seed: 14 }))],
  ];
}
export function makeBuffers(ctx, tier) { const B = {}; for (const [k, f] of bufferPlan(tier)) B[k] = f(ctx, B); return B; }
// same, sliced: yields to the page every ~budget ms so the 3D film keeps its frame rate while the score is prepared
export async function makeBuffersAsync(ctx, tier, budget = 10) {
  const B = {}; let t0 = performance.now();
  for (const [k, f] of bufferPlan(tier)) {
    B[k] = f(ctx, B);
    if (performance.now() - t0 > budget) { await new Promise((r) => setTimeout(r, 0)); t0 = performance.now(); }
  }
  return B;
}

export class SoundEngine {
  constructor(ctx, { cfg = {}, tier = 'high', seed = 1, raw = false, B = null } = {}) {
    this.ctx = ctx; this.cfg = { ...SOUND_DEFAULTS, ...cfg }; this.tier = tier; this.seed = seed; this.raw = raw; this.preB = B;
    this.sig = {}; this.src = {}; this.stub = {}; this.lastP = null; this.needPrime = true; this.on = false;
    this.events = null; // offline render sets [] -> every scheduled one-shot [t, voice] (analyze.py: intended transients)
    this.mute = {}; this.solo = null; this.manual = null; this.manualAct = null; this.manualSpeed = null; this.manualIntro = null; this.musicIdle = false;
    this.act = new Smooth(0, 0.08, 0.7); this.speed = new Smooth(0, 0.06, 0.4); this.duck = new Smooth(0, 0.25, 1.2);
    const f = this.frame = { t: 0, dt: 1 / 60, p: 0, act: 0, speed: 0, dir: 1, prime: true, intro: 1, chapter: 'hero' };
    f.follow = (floor) => mix(1, mix(floor, 1, f.act), this.cfg.follow);
    const t0 = performance.now(); this.build(); this.buildMs = performance.now() - t0;
  }
  build() {
    const ctx = this.ctx;
    const B = this.B = this.preB ? { ...this.preB } : makeBuffers(ctx, this.tier);
    // a convolver needs its impulse at the context rate (prebuilt buffers assume 48 kHz; loops are simply resampled)
    if (B.room.sampleRate !== ctx.sampleRate) { const plan = Object.fromEntries(bufferPlan(this.tier)); B.room = plan.room(ctx, B); B.hall = plan.hall(ctx, B); }

    // master
    this.pre = G(ctx, 1);
    const glue = ctx.createDynamicsCompressor(); glue.threshold.value = -20; glue.knee.value = 10; glue.ratio.value = 2.2; glue.attack.value = 0.025; glue.release.value = 0.3;
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
    const clip = ctx.createWaveShaper(); clip.curve = softClipCurve(); clip.oversample = '2x';
    this.vol = G(ctx, this.cfg.volume);
    if (this.raw) chain(this.pre, F(ctx, 'highpass', 28, 0.6), this.vol, ctx.destination); // calibration renders: no dynamics
    else {
      // cancel the compressors' automatic makeup gain (~+9 dB together): the glue only glues, the limiter only catches peaks
      const tg = G(ctx, db(OUT_DB - compMakeupDb(-20, 10, 2.2))); const tl = G(ctx, db(-compMakeupDb(-5, 0, 20)));
      chain(this.pre, F(ctx, 'highpass', 28, 0.6), glue, tg, lim, tl, clip, this.vol, ctx.destination);
    }
    this.glue = glue; this.lim = lim;
    this.an = ctx.createAnalyser(); this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0.75; this.vol.connect(this.an);
    this.film = G(ctx, 0); this.arcG = G(ctx, db(ARC[0][1])); this.arcV = ARC[0][1]; chain(this.film, this.arcG, this.pre);
    this.arcOff = !!this.raw; // calibration renders measure voices without the arc
    this.bus = {};
    for (const b of Object.keys(BUSES)) { this.bus[b] = G(ctx, 1); this.bus[b].connect(b === 'ui' ? this.pre : this.film); }
    this.room = ctx.createConvolver(); this.room.normalize = false; this.room.buffer = B.room;
    this.hall = ctx.createConvolver(); this.hall.normalize = false; this.hall.buffer = B.hall;
    chain(this.room, G(ctx, 0.9), this.film); chain(this.hall, G(ctx, 0.8), this.film);

    // voices
    const V = this.V = {};
    const add = (v, bus) => { V[v.id] = v; v.busKey = bus; return v; };
    add(new Room(this), 'amb'); add(new Neon(this), 'amb'); add(new Head(this), 'amb');
    add(new Music(this), 'music');
    add(new Wash(this), 'proc'); add(new Drops(this), 'proc'); add(new Polisher(this), 'proc'); add(new Film(this), 'proc'); add(new Cure(this), 'proc');
    add(new Wind(this), 'trans'); add(new Rewind(this), 'trans'); add(new Moves(this), 'trans');
    this.ui = add(new UI(this), 'ui');
    this.voices = Object.values(V);
    for (const v of this.voices) { v.mixV = -1; if (v.always) v.wake(); }
  }
  setOn(on, t = this.ctx.currentTime) {
    this.on = on; if (on) this.needPrime = true;
    this.film.gain.cancelScheduledValues(t); this.film.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.45 : 0.12);
  }
  setMusicIdle(idle, t = this.ctx.currentTime) {
    const next = !!idle;
    if (next === this.musicIdle) return;
    this.musicIdle = next;
    this.mix(t);
  }
  setCfg(c) { Object.assign(this.cfg, c); this.vol.gain.setTargetAtTime(this.cfg.volume, this.ctx.currentTime, 0.05); }
  playUI(kind, t) { this.ui.play(kind, t); }
  prime() { this.needPrime = true; }

  // fr: { p, vel (p/s), S (stage state, may be null), dt, intro }
  update(fr) {
    const ctx = this.ctx; const t = ctx.currentTime; const dt = Math.min(0.1, Math.max(0.001, fr.dt || 1 / 60));
    const p = clamp01(fr.p || 0);
    let prime = this.needPrime; this.needPrime = false;
    if (this.lastP !== null && Math.abs(p - this.lastP) > 0.035) prime = true; // jump (anchor nav / restore): no one-shot bursts
    const vel = prime ? 0 : fr.vel || 0;
    const f = this.frame;
    const a = this.act.step(clamp01(Math.abs(vel) / 0.035), dt); const sp = this.speed.step(Math.min(3, Math.abs(vel) / 0.25), dt);
    if (Math.abs(vel) > 0.002) f.dir = Math.sign(vel);
    f.t = t; f.dt = dt; f.p = p; f.prime = prime; f.chapter = chapterAt(p);
    f.act = this.manualAct ?? a; f.speed = this.manualSpeed ?? sp;
    f.intro = this.manualIntro ?? (typeof fr.intro === 'number' ? fr.intro : 1);
    const stubs = this.cfg.stubs !== false && this.cfg.stubs !== 'off';
    stubSignals(p, fr.S, f.intro, this.stub);
    mergeSignals(fr.S, stubs ? this.stub : null, this.sig, this.src);
    if (this.manual) for (const k in this.manual) if (typeof this.manual[k] === 'number') { this.sig[k] = this.manual[k]; if (SIGNALS.includes(k)) this.src[k] = 'manual'; }
    const s = this.sig;
    for (const v of this.voices) v.update(s, f, t);
    // ducking: busy process chapters push the music bed and the room down
    let e = 0; for (const k in DUCK) e += DUCK[k] * (s[k] || 0);
    const d = this.duck.step(clamp01(e), dt);
    this.mix(t, d);
    const ad = this.arcOff ? 0 : arcDb(p);
    if (Math.abs(ad - this.arcV) > 0.05) { this.arcV = ad; this.arcG.gain.setTargetAtTime(db(ad), t, prime ? 0.05 : 0.5); }
    this.lastP = p;
  }
  mix(t, d = this.duck.v) {
    for (const v of this.voices) {
      const busLvl = this.cfg[BUSES[v.busKey]] ?? 1;
      const dk = v.busKey === 'music' ? 1 - 0.5 * d : v.busKey === 'amb' && v.id === 'room' ? 1 - 0.4 * d : 1;
      const m = this.mute[v.id] || (this.solo && this.solo !== v.id) || (v.busKey === 'music' && this.musicIdle) ? 0 : 1;
      const g = db(CAL[v.id] || 0) * busLvl * dk * m;
      if (Math.abs(g - v.mixV) > 1e-4) { v.mixV = g; v.setMix(g, t); }
    }
  }
  // meters for the lab and the live button: rms / peak (dBFS) + 4 band energies 0..1
  levels() {
    const an = this.an; const n = an.fftSize;
    if (!this._td) { this._td = new Float32Array(n); this._fd = new Uint8Array(an.frequencyBinCount); }
    an.getFloatTimeDomainData(this._td); an.getByteFrequencyData(this._fd);
    let s = 0; let pk = 0; for (let i = 0; i < n; i++) { const v = this._td[i]; s += v * v; pk = Math.max(pk, Math.abs(v)); }
    const hz = this.ctx.sampleRate / n; const band = (a, b) => { let m = 0; let c = 0; for (let i = Math.floor(a / hz); i < Math.min(this._fd.length, b / hz); i++, c++) m += this._fd[i]; return c ? m / c / 255 : 0; };
    return { rms: 20 * Math.log10(Math.sqrt(s / n) + 1e-9), peak: 20 * Math.log10(pk + 1e-9), bands: [band(30, 180), band(180, 900), band(900, 4000), band(4000, 14000)], spectrum: this._fd };
  }
}
