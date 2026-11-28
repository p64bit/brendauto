// LUMEN sound · studio atmosphere (owner: G-sound): room tone, neon tube, headlights.
import { G, F, O, L, P, chain, nz, tone, Ctl, Smooth, Edge, Voice, mix } from './dsp.js';

// Room: building rumble + air handling, rare distant life (ticks, drips, creaks), breaker "lights on" at the intro.
export class Room extends Voice {
  constructor(E) {
    super(E, 'room', E.bus.amb, { room: 0.12 });
    const ctx = this.ctx; const B = E.B; this.always = true;
    this.rum = G(ctx, 0); this.rumC = new Ctl(this.rum.gain, 0);
    chain(L(ctx, B.brown, 0.7, this.r), F(ctx, 'lowpass', 110, 0.7), this.rum, this.out);
    const mod = G(ctx, 1); const dep = G(ctx, 0.22); L(ctx, B.ctl, 1, this.r).connect(dep); dep.connect(mod.gain);
    this.air = G(ctx, 0); this.airC = new Ctl(this.air.gain, 0);
    chain(L(ctx, B.pink, 1, this.r), F(ctx, 'highpass', 170, 0.6), F(ctx, 'peaking', 520, 0.8, 3), F(ctx, 'lowpass', 2300, 0.5), mod, this.air, this.out);
    // faint 50 Hz mains in the building wiring
    this.mains = G(ctx, 0); this.mainsC = new Ctl(this.mains.gain, 0); O(ctx, 'sine', 50).connect(this.mains); this.mains.connect(this.out);
    this.lit = new Edge(0.06, 0.02); this.next = 0;
  }
  lightsOn(t) {
    // breaker: mechanical snap + low thump in a big room, then fluorescent starter ticks
    nz(this, t, { hp: 2400, a: 0.0006, d: 0.004, g: 0.55, pan: -0.3, room: 0.4 });
    nz(this, t + 0.004, { lp: 900, a: 0.002, d: 0.035, g: 0.6, pan: -0.3, room: 0.5, hall: 0.25 });
    tone(this, t + 0.003, { f: 72, f1: 38, glide: 0.14, a: 0.003, d: 0.08, g: 0.75, pan: -0.2, hall: 0.3 });
    const ticks = [0.21, 0.36, 0.52, 0.66, 0.83];
    ticks.forEach((dt, i) => {
      const pan = [-0.55, 0.4, -0.2, 0.6, 0.1][i];
      nz(this, t + dt, { hp: 3000, bp: 5200, q: 1.2, a: 0.0005, d: 0.003 + this.r() * 0.003, g: 0.25 + this.r() * 0.15, pan, room: 0.35 });
      if (i % 2) tone(this, t + dt, { f: 2900 + this.r() * 700, a: 0.001, d: 0.02, g: 0.04, pan, room: 0.3 });
    });
  }
  event(t) {
    const k = this.r(); const pan = this.r() * 1.6 - 0.8;
    if (k < 0.34) { // metal tick of a cooling lamp housing
      nz(this, t, { hp: 2000, bp: 3800, q: 2, a: 0.0005, d: 0.004, g: 0.06, pan, room: 0.5 });
      if (this.r() < 0.6) nz(this, t + 0.09 + this.r() * 0.2, { hp: 2000, bp: 4300, q: 2, a: 0.0005, d: 0.003, g: 0.035, pan, room: 0.5 });
    } else if (k < 0.7) { // a drop somewhere in the wash bay
      const f = 900 + this.r() * 700;
      tone(this, t, { f, f1: f * (1.6 + this.r() * 0.6), glide: 0.05, a: 0.001, d: 0.03, g: 0.03, pan, room: 0.6, hall: 0.15 });
    } else if (k < 0.88) { // building creak
      const n = nz(this, t, { buf: this.E.B.pink, bp: 340, q: 4, a: 0.15, d: 0.18, dur: 0.9, g: 0.06, pan, room: 0.5 });
      n.bp.frequency.setValueAtTime(300, t); n.bp.frequency.linearRampToValueAtTime(420 + this.r() * 150, t + 0.7);
    } else { // distant door / truck outside
      nz(this, t, { buf: this.E.B.brown, lp: 260, a: 0.05, d: 0.25, dur: 1.4, g: 0.16, pan, hall: 0.2 });
    }
  }
  update(s, f, t) {
    const lit = mix(0.45, 1, f.intro);
    // room tone sits ~18 dB under the film (about -38 LUFS alone): presence, not noise
    this.rumC.set(0.075 * lit, t, 0.4); this.airC.set(0.055 * lit, t, 0.4); this.mainsC.set(0.0018 * lit, t, 0.4);
    const e = this.lit.step(f.intro);
    if (f.prime) this.lit.prime(f.intro); else if (e === 1) this.lightsOn(t + 0.02);
    if (!this.next) this.next = t + 5 + this.r() * 6;
    if (t >= this.next) { if (!f.prime && f.intro > 0.5) this.event(t + 0.01); this.next = t + 7 + this.r() * 11; }
    this.life(1, f.dt);
  }
}

// Neon tube: 100 Hz magnetic-ballast hum (2× mains) with odd/even harmonics + 4 kHz plasma buzz AM at 100 Hz;
// level follows the neon signal fast, so the visual ignition flicker becomes audible crackle.
export class Neon extends Voice {
  constructor(E) {
    super(E, 'neon', E.bus.amb, { room: 0.22 });
    const ctx = this.ctx; const B = E.B;
    const re = new Float32Array([0, 1, 0.5, 0.42, 0.2, 0.17, 0.09, 0.07, 0.04, 0.035, 0.02]);
    const wave = ctx.createPeriodicWave(re, new Float32Array(re.length));
    const hum = O(ctx, null, 100, false); hum.setPeriodicWave(wave); hum.start();
    this.pan = P(ctx, -0.22); this.pan.connect(this.out);
    this.hum = G(ctx, 0); this.humC = new Ctl(this.hum.gain, 0, 0.002);
    chain(hum, F(ctx, 'lowpass', 1500, 0.7), this.hum, this.pan);
    const am = G(ctx, 0.5); const amo = O(ctx, 'sine', 100); const amd = G(ctx, 0.5); amo.connect(amd); amd.connect(am.gain);
    this.buzz = G(ctx, 0); this.buzzC = new Ctl(this.buzz.gain, 0, 0.002);
    chain(L(ctx, B.white, 1, this.r), F(ctx, 'bandpass', 4200, 1.8), am, this.buzz, this.pan);
    this.n = new Smooth(0, 0.012, 0.03); this.prev = 0; this.lastZap = 0; this.ign = new Edge(0.45, 0.1);
  }
  zap(t, g) {
    if (t - this.lastZap < 0.03) return; this.lastZap = t;
    nz(this, t, { hp: 2600, a: 0.0006, d: 0.006 + this.r() * 0.01, g: 0.12 * g, pan: -0.22, room: 0.3 });
    if (this.r() < 0.5) tone(this, t, { f: 100, a: 0.002, d: 0.03, g: 0.08 * g, pan: -0.22 });
  }
  update(s, f, t) {
    const v = s.neon; const n = this.n.step(v, f.dt);
    const d = Math.abs(v - this.prev); this.prev = v;
    if (!f.prime && d > 0.18) this.zap(t, Math.min(1, d));
    const e = this.ign.step(v);
    if (f.prime) this.ign.prime(v); else if (e === 1) nz(this, t, { hp: 3500, bp: 6000, q: 0.8, a: 0.002, d: 0.05, g: 0.22, pan: -0.22, room: 0.3 });
    // steady tube hum ~ -40 LUFS alone: you feel the sign more than you hear it; ignition crackle stays bright
    this.humC.set(0.03 * n, t, 0.01); this.buzzC.set(0.009 * Math.pow(n, 1.5), t, 0.01);
    this.life(n, f.dt);
  }
}

// Headlights: double relay click (left / right lamp), sub "power-on" swell, air fwoom and a glassy D-major glint.
export class Head extends Voice {
  constructor(E) {
    super(E, 'head', E.bus.amb, { room: 0.25, hall: 0.2 });
    this.edge = new Edge(0.04, 0.015);
  }
  click(t, pan, g = 1) {
    nz(this, t, { hp: 1500, bp: 3300, q: 1.1, a: 0.0005, d: 0.005, g: 0.7 * g, pan, room: 0.3 });
    tone(this, t, { f: 1900, a: 0.0008, d: 0.012, g: 0.05 * g, pan });
    tone(this, t, { f: 150, f1: 90, glide: 0.03, a: 0.001, d: 0.02, g: 0.35 * g, pan });
  }
  on(t) {
    this.click(t, -0.6); this.click(t + 0.048, 0.6, 0.9);
    tone(this, t + 0.03, { f: 44, f1: 62, glide: 0.4, a: 0.05, d: 0.45, g: 0.5, hall: 0.2 });
    const w = nz(this, t + 0.03, { buf: this.E.B.pink, lp: 300, a: 0.09, d: 0.5, dur: 2.2, g: 0.32, hall: 0.3 });
    w.lp.frequency.setValueAtTime(260, t + 0.03); w.lp.frequency.exponentialRampToValueAtTime(3600, t + 0.55); w.lp.frequency.exponentialRampToValueAtTime(900, t + 1.8);
    [1174.66, 1760, 2349.32].forEach((fr, i) => tone(this, t + 0.08 + i * 0.05, { f: fr, a: 0.25, d: 0.9, g: 0.035, pan: i - 1, hall: 0.8, detune: (this.r() - 0.5) * 8 }));
  }
  off(t) {
    this.click(t, 0, 0.6);
    const w = nz(this, t, { buf: this.E.B.pink, lp: 2000, a: 0.01, d: 0.18, dur: 1, g: 0.15 });
    w.lp.frequency.setValueAtTime(2000, t); w.lp.frequency.exponentialRampToValueAtTime(200, t + 0.4);
  }
  update(s, f, t) {
    if (f.prime) this.edge.prime(s.head);
    else { const e = this.edge.step(s.head); if (e === 1) this.on(t + 0.01); else if (e === -1) this.off(t + 0.01); }
    this.life(0, f.dt);
  }
}
