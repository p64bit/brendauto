// LUMEN sound · motion & transitions (owner: G-sound): camera air, time rewind, chapter whooshes, final riser & hit.
import { G, F, O, L, P, chain, nz, tone, Ctl, Smooth, Edge, Voice, clamp01, seg, smooth, mix } from './dsp.js';
import { SEGMENTS } from '../timeline.js';

// camera air: a breath of band-passed noise that follows scroll velocity (you hear the dolly move, not a wind storm)
export class Wind extends Voice {
  constructor(E) {
    super(E, 'wind', E.bus.trans, { room: 0.1 });
    const ctx = this.ctx; const B = E.B;
    this.bp = F(ctx, 'bandpass', 500, 0.6); this.bpC = new Ctl(this.bp.frequency, 500, 0.01);
    this.g = G(ctx, 0); this.gC = new Ctl(this.g.gain, 0);
    this.pn = P(ctx, 0); this.pnC = new Ctl(this.pn.pan, 0);
    chain(L(ctx, B.pink, 1, this.r), F(ctx, 'highpass', 140, 0.7), this.bp, this.g, this.pn, this.out);
    this.dir = 0;
  }
  update(s, f, t) {
    const sp = Math.min(1.6, f.speed);
    this.dir += (f.dir - this.dir) * Math.min(1, f.dt * 2);
    this.gC.set(0.35 * Math.pow(f.act, 1.7) * (0.5 + 0.5 * Math.min(1, sp)) * (1 - 0.7 * s.rewind), t, 0.08);
    this.bpC.set(380 + 2100 * sp, t, 0.1); this.pnC.set(0.25 * this.dir, t, 0.2);
    this.life(f.act, f.dt);
  }
}

// rewind: fast-wind tape garble (pitch follows scroll speed), capstan whirr, hiss, wow; cassette-deck clunks at the edges
export class Rewind extends Voice {
  constructor(E) {
    super(E, 'rewind', E.bus.trans, { room: 0.15 });
    const ctx = this.ctx; const B = E.B; const r = this.r;
    this.g = G(ctx, 0); this.gC = new Ctl(this.g.gain, 0);
    const fl = G(ctx, 0.85); const fd = G(ctx, 0.15); O(ctx, 'sine', 9).connect(fd); fd.connect(fl.gain);
    chain(fl, this.g, this.out);
    this.gb = L(ctx, B.garble, 1.5, r); this.gbC = new Ctl(this.gb.playbackRate, 1.5, 0.01);
    const wow = G(ctx, 60); L(ctx, B.ctl, 4, r).connect(wow); wow.connect(this.gb.detune);
    chain(this.gb, F(ctx, 'bandpass', 1800, 0.5), G(ctx, 0.9), fl);
    // capstan whirr (not `this.wh`: that is the hall event send of the Voice base)
    this.whr = O(ctx, 'sawtooth', 120); this.whC = new Ctl(this.whr.frequency, 120, 0.01);
    const ww = G(ctx, 40); L(ctx, B.ctl, 5, r).connect(ww); ww.connect(this.whr.detune);
    chain(this.whr, F(ctx, 'lowpass', 900, 0.9), G(ctx, 0.12), fl);
    chain(L(ctx, B.white, 1, r), F(ctx, 'highpass', 4200, 0.7), G(ctx, 0.12), fl);
    this.edge = new Edge(0.08, 0.04);
  }
  clunk(t, on) {
    nz(this, t, { lp: 1500, a: 0.001, d: 0.025, g: 0.55, room: 0.3 });
    nz(this, t, { hp: 3000, a: 0.0004, d: 0.003, g: 0.4 });
    tone(this, t, { f: on ? 95 : 80, f1: 55, glide: 0.05, a: 0.001, d: 0.04, g: 0.45 });
    if (!on) tone(this, t + 0.01, { type: 'sawtooth', f: 700, f1: 120, glide: 0.22, a: 0.005, d: 0.08, g: 0.05 });
  }
  update(s, f, t) {
    const rw = s.rewind; const sp = Math.min(1.6, f.speed);
    if (f.prime) this.edge.prime(rw); else { const e = this.edge.step(rw); if (e) this.clunk(t, e === 1); }
    this.gC.set(0.55 * rw * f.follow(0.2), t, 0.05);
    this.gbC.set(1.1 + 1.8 * sp, t, 0.06); this.whC.set(70 + 220 * sp, t, 0.08);
    this.life(rw, f.dt);
  }
}

const ORDER = ['hero', 'rewind', 'wash', 'polish', 'protect', 'final'];
// transition points: end of each chapter (inside the gap to the next one); protect -> final is a riser instead
const BOUNDS = ORDER.slice(0, 4).map((k, i) => ({ p: SEGMENTS[k][1], i }));
export const FINAL0 = SEGMENTS.final[0];
const RISE0 = SEGMENTS.protect[1];
const WH = [[300, 2600], [260, 2000], [340, 2900], [280, 2300]];

export class Moves extends Voice {
  constructor(E) {
    super(E, 'moves', E.bus.trans, { room: 0.18, hall: 0.25 });
    const ctx = this.ctx; const B = E.B;
    this.rp = P(ctx, 0); this.rp.connect(this.out);
    this.rg = G(ctx, 0); this.rgC = new Ctl(this.rg.gain, 0, 0.002); this.rg.connect(this.rp);
    this.rbp = F(ctx, 'bandpass', 400, 2.2); this.rbpC = new Ctl(this.rbp.frequency, 400, 0.005);
    chain(L(ctx, B.pink, 1, this.r), this.rbp, G(ctx, 0.8), this.rg);
    // tonal riser: D / A / D stacked saws gliding up two octaves under a closing-open filter
    this.rlp = F(ctx, 'lowpass', 600, 1.5); this.rlpC = new Ctl(this.rlp.frequency, 600, 0.005); chain(this.rlp, G(ctx, 0.5), this.rg);
    this.ro = [50, 57, 62].map((m) => { const o = O(ctx, 'sawtooth', 440 * Math.pow(2, (m - 69) / 12)); o.connect(this.rlp); return { o, f0: o.frequency.value, c: new Ctl(o.frequency, o.frequency.value, 0.002) }; });
    this.prevP = null;
  }
  whoosh(t, dir, i, sp) {
    const k = 0.45 + 0.55 * Math.min(1, sp); const back = dir < 0; const g = (back ? 0.4 : 1) * k; const [f0, f1] = WH[i];
    const T = back ? 0.55 : 0.75; const pk = back ? 0.42 : 0.28;
    const n = nz(this, t, { buf: this.E.B.pink, bp: f0, q: 1.1, a: pk, d: back ? 0.04 : 0.16, dur: T + 0.6, g: 0.55 * g, room: 0.2, hall: 0.2 });
    n.bp.frequency.setValueAtTime(f0, t); n.bp.frequency.exponentialRampToValueAtTime(f1, t + pk); n.bp.frequency.exponentialRampToValueAtTime(f0 * 1.6, t + T + 0.4);
    n.pan.pan.setValueAtTime(back ? 0.7 : -0.7, t); n.pan.pan.linearRampToValueAtTime(back ? -0.7 : 0.7, t + T);
    const h = nz(this, t, { hp: 3000, a: pk, d: 0.1, dur: T + 0.3, g: 0.12 * g });
    h.pan.pan.setValueAtTime(back ? 0.5 : -0.5, t); h.pan.pan.linearRampToValueAtTime(back ? -0.5 : 0.5, t + T);
    if (!back) tone(this, t + pk - 0.02, { f: 72, f1: 42, glide: 0.25, a: 0.02, d: 0.16, g: 0.32 * k });
  }
  hit(t) {
    tone(this, t, { f: 58, f1: 31, glide: 1.4, a: 0.004, d: 0.55, g: 0.85, dur: 3.5, hall: 0.25 });
    tone(this, t, { type: 'triangle', f: 116, f1: 62, glide: 0.5, a: 0.003, d: 0.18, g: 0.25 });
    nz(this, t, { hp: 2800, a: 0.0006, d: 0.012, g: 0.45, room: 0.3 });
    nz(this, t, { buf: this.E.B.pink, lp: 2400, a: 0.003, d: 0.32, dur: 2.2, g: 0.5, hall: 0.55 });
    [587.33, 739.99, 880, 1174.66, 1479.98].forEach((fr, i) => tone(this, t + 0.02 + i * 0.012, { f: fr, a: 0.35 + i * 0.05, d: 1.6, g: 0.045, pan: (i - 2) * 0.35, hall: 0.9, detune: (this.r() - 0.5) * 10 }));
  }
  update(s, f, t) {
    const p = f.p; const q = this.prevP; this.prevP = p;
    if (!f.prime && q !== null && p !== q) {
      for (const b of BOUNDS) {
        if (q < b.p && p >= b.p) this.whoosh(t, 1, b.i, f.speed);
        else if (q >= b.p && p < b.p) this.whoosh(t, -1, b.i, f.speed);
      }
      if (q < FINAL0 && p >= FINAL0) this.hit(t);
    }
    // riser across the protect -> final gap: pure function of p (scrub back = it falls), cut dead at the hit
    const r = p < FINAL0 ? smooth(seg(p, RISE0, FINAL0)) : 0;
    this.rgC.set(0.5 * r * r * f.follow(0.6), t, p < FINAL0 ? 0.05 : 0.02);
    this.rbpC.set(300 * Math.pow(2, 4.3 * r), t, 0.05); this.rlpC.set(500 + 5500 * r * r, t, 0.05);
    for (const o of this.ro) o.c.set(o.f0 * Math.pow(2, 2 * r), t, 0.05);
    this.life(r, f.dt);
  }
}
