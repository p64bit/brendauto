// LUMEN sound · wash chapter (owner: G-sound): pressure-washer pump, foam cannon, high-pressure jet, run-off water, drops.
import { G, F, O, L, P, chain, nz, tone, Ctl, Smooth, Edge, Voice, clamp01, mix } from './dsp.js';

export class Wash extends Voice {
  constructor(E) {
    super(E, 'wash', E.bus.proc, { room: 0.2 });
    const ctx = this.ctx; const B = E.B; const r = this.r;
    // pump: induction motor ~2850 rpm (47.5 Hz) + 3-piston axial pump pulsation (142.5 Hz) + mechanical rattle
    this.pumpPan = P(ctx, 0.45); this.pumpPan.connect(this.out);
    this.pump = G(ctx, 0); this.pumpC = new Ctl(this.pump.gain, 0); this.pump.connect(this.pumpPan);
    this.m1 = O(ctx, 'sawtooth', 47.5); this.m2 = O(ctx, 'triangle', 142.5); this.m3 = O(ctx, 'sine', 142.5);
    this.m1C = new Ctl(this.m1.frequency, 47.5, 0.002); this.m2C = new Ctl(this.m2.frequency, 142.5, 0.002); this.m3C = new Ctl(this.m3.frequency, 142.5, 0.002);
    chain(this.m1, F(ctx, 'lowpass', 240, 0.9), G(ctx, 0.55), this.pump);
    chain(this.m2, F(ctx, 'bandpass', 285, 1.5), G(ctx, 0.5), this.pump);
    const am = G(ctx, 0.6); const amd = G(ctx, 0.4); this.m3.connect(amd); amd.connect(am.gain);
    chain(L(ctx, B.pink, 0.9, r), F(ctx, 'bandpass', 950, 0.8), am, G(ctx, 0.8), this.pump);
    this.rpm = new Smooth(0, 0.35, 0.9);

    // foam cannon: aerated hiss with turbulence + foam landing + fizzing (bubble bursts after van den Doel)
    this.foamPan = P(ctx, 0); this.foamPan.connect(this.out);
    const tb = G(ctx, 0.72); const tbd = G(ctx, 0.28); L(ctx, B.ctlF, 1.6, r).connect(tbd); tbd.connect(tb.gain);
    this.foam = G(ctx, 0); this.foamC = new Ctl(this.foam.gain, 0);
    chain(L(ctx, B.pink, 1, r), F(ctx, 'highpass', 450, 0.7), F(ctx, 'peaking', 3600, 1, 6), F(ctx, 'lowpass', 9500, 0.7), tb, this.foam, this.foamPan);
    this.fsp = G(ctx, 0); this.fspC = new Ctl(this.fsp.gain, 0);
    chain(L(ctx, B.splat, 0.6, r), F(ctx, 'lowpass', 2200, 0.7), this.fsp, this.foamPan);
    this.fizz = G(ctx, 0); this.fizzC = new Ctl(this.fizz.gain, 0);
    chain(L(ctx, B.fizz, 1, r), F(ctx, 'highpass', 1200, 0.7), this.fizz, this.out);

    // jet: 150 bar fan nozzle - bright hiss (swept), surface roar, impact grains, low body; gate = sputter on start
    this.jetPan = P(ctx, 0); this.jetPan.connect(this.out);
    this.jet = G(ctx, 0); this.jetC = new Ctl(this.jet.gain, 0); this.jet.connect(this.jetPan);
    this.gate = G(ctx, 1); this.gate.connect(this.jet);
    this.jlp = F(ctx, 'lowpass', 9000, 0.6); this.jlpC = new Ctl(this.jlp.frequency, 9000, 0.01);
    const sw = G(ctx, 2200); L(ctx, B.ctl, 3, r).connect(sw); sw.connect(this.jlp.frequency);
    chain(L(ctx, B.white, 1, r), F(ctx, 'highpass', 1000, 0.7), F(ctx, 'peaking', 5200, 1.2, 6), this.jlp, G(ctx, 0.5), this.gate);
    chain(L(ctx, B.pink, 0.8, r), F(ctx, 'bandpass', 900, 0.7), G(ctx, 0.75), this.gate);
    this.jsp = G(ctx, 0.5); chain(L(ctx, B.splat, 1, r), F(ctx, 'highpass', 800, 0.7), this.jsp, this.gate);
    chain(L(ctx, B.brown, 1, r), F(ctx, 'lowpass', 240, 0.7), G(ctx, 0.5), this.gate);
    this.jetEdge = new Edge(0.06, 0.03); this.nextSp = 0; this.prevPan = 0;

    // run-off: sheet of water, trickles (bubbles), streams off the panels, splashing on the floor grate
    this.waterPan = P(ctx, 0); this.waterPan.connect(this.out);
    const sm = G(ctx, 0.7); const smd = G(ctx, 0.3); L(ctx, B.ctl, 2, r).connect(smd); smd.connect(sm.gain);
    this.sheet = G(ctx, 0); this.sheetC = new Ctl(this.sheet.gain, 0);
    chain(L(ctx, B.pink, 1.1, r), F(ctx, 'bandpass', 1300, 0.5), sm, this.sheet, this.waterPan);
    this.trk = G(ctx, 0); this.trkC = new Ctl(this.trk.gain, 0); chain(L(ctx, B.trickle, 1, r), this.trk, this.waterPan);
    this.str = G(ctx, 0); this.strC = new Ctl(this.str.gain, 0); chain(L(ctx, B.stream, 1, r), this.str, this.waterPan);
    this.flr = G(ctx, 0); this.flrC = new Ctl(this.flr.gain, 0); chain(L(ctx, B.pink, 0.7, r), F(ctx, 'lowpass', 700, 0.6), this.flr, this.out);
    this.foamPanC = new Ctl(this.foamPan.pan, 0); this.jetPanC = new Ctl(this.jetPan.pan, 0); this.waterPanC = new Ctl(this.waterPan.pan, 0);
  }
  sputter(t, big) {
    const g = this.gate.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    const pat = big ? [[0.01, 0.12], [0.04, 0], [0.07, 0.7], [0.1, 0.08], [0.14, 0.9], [0.18, 0.3], [0.23, 1]] : [[0.012, 0.45], [0.05, 1], [0.08, 0.55], [0.12, 1]];
    for (const [dt, v] of pat) g.linearRampToValueAtTime(v, t + dt);
    if (big) nz(this, t, { hp: 2500, a: 0.002, d: 0.04, g: 0.35, pan: this.jetPanC.v });
  }
  release(t) {
    nz(this, t, { buf: this.E.B.pink, hp: 1500, a: 0.004, d: 0.1, g: 0.3, pan: this.jetPanC.v, room: 0.2 }); // pfft of the trigger
    nz(this, t + 0.02, { hp: 3000, a: 0.0005, d: 0.003, g: 0.25, pan: 0.45 }); // unloader valve
    tone(this, t + 0.02, { f: 120, f1: 80, glide: 0.04, a: 0.001, d: 0.025, g: 0.22, pan: 0.45 });
  }
  update(s, f, t) {
    const { foam, jet, water, dwell } = s;
    // pump runs while foam or jet is active; jet load pulls the motor down ~6 %
    const tgt = foam > 0.03 || jet > 0.03 ? (jet > 0.03 ? 0.94 : 1) : 0;
    const rpm = this.rpm.step(tgt, f.dt);
    this.m1C.set(47.5 * (0.3 + 0.7 * rpm), t, 0.03); this.m2C.set(142.5 * (0.3 + 0.7 * rpm), t, 0.03); this.m3C.set(142.5 * (0.3 + 0.7 * rpm), t, 0.03);
    this.pumpC.set(0.32 * Math.pow(rpm, 1.5) * f.follow(0.75), t, 0.08);
    // foam
    this.foamC.set(0.5 * foam * f.follow(0.5), t, 0.06); this.fspC.set(0.35 * foam * f.follow(0.4), t, 0.06);
    this.fizzC.set(0.12 * foam + 0.28 * dwell, t, 0.3);
    this.foamPanC.set(s.pan_foam * 0.8, t, 0.08);
    // jet: brighter when it sweeps fast, sputters on start, falls silent with a trigger pfft
    const pan = s.pan_jet; const sweep = clamp01(Math.abs(pan - this.prevPan) / Math.max(1e-3, f.dt) / 1.5); this.prevPan = pan;
    this.jetC.set(0.55 * jet * f.follow(0.55), t, 0.04);
    this.jlpC.set(6500 + 3500 * Math.max(sweep, f.act), t, 0.08);
    this.jetPanC.set(pan * 0.8, t, 0.05);
    if (f.prime) this.jetEdge.prime(jet);
    else {
      const e = this.jetEdge.step(jet);
      if (e === 1) { this.sputter(t, true); this.nextSp = t + 3 + this.r() * 4; } else if (e === -1) this.release(t);
      if (jet > 0.5 && t > this.nextSp) { this.sputter(t, false); this.nextSp = t + 3 + this.r() * 5; }
    }
    // water
    const w = water * f.follow(0.8);
    this.sheetC.set(0.22 * w, t, 0.15); this.trkC.set(0.35 * water * (0.45 + 0.55 * (1 - jet)), t, 0.2);
    this.strC.set(0.3 * w * jet, t, 0.12); this.flrC.set(0.3 * w * mix(0.35, 1, jet), t, 0.15);
    this.waterPanC.set(s.pan_water, t, 0.2);
    this.life(Math.max(rpm, foam, jet, water, dwell), f.dt);
  }
}

// Drops & sprays: single drips (water run-off, beads rolling off the coating) and the spray bottle (trigger + mist).
export class Drops extends Voice {
  constructor(E) {
    super(E, 'drops', E.bus.proc, { room: 0.3 });
    const ctx = this.ctx; const B = E.B;
    this.bpan = P(ctx, 0); this.bpan.connect(this.out); this.bpanC = new Ctl(this.bpan.pan, 0);
    this.bt = G(ctx, 0); this.btC = new Ctl(this.bt.gain, 0);
    chain(L(ctx, B.trickle, 1.7, this.r), F(ctx, 'highpass', 1600, 0.7), this.bt, this.bpan);
    this.nextSpray = 0; this.sprayOn = new Edge(0.12, 0.06);
  }
  drip(t, fr, rise, g, pan, d) {
    tone(this, t, { f: fr, f1: fr * rise, glide: d * 1.3, a: 0.0012, d, g, pan, room: 0.35 });
    nz(this, t, { hp: 2600, a: 0.0004, d: 0.0018, g: g * 0.6, pan });
  }
  spray(t, g, pan) {
    nz(this, t, { hp: 1800, bp: 2700, q: 1.4, a: 0.0006, d: 0.004, g: 0.5 * g, pan }); // trigger
    nz(this, t + 0.012, { hp: 3200, bp: 7000, q: 0.6, a: 0.012, d: 0.07, dur: 0.24, g: 0.55 * g, pan, room: 0.25 }); // mist
    nz(this, t + 0.015, { buf: this.E.B.pink, bp: 2100, q: 0.9, a: 0.01, d: 0.05, dur: 0.16, g: 0.2 * g, pan }); // liquid
  }
  update(s, f, t) {
    const r = this.r;
    if (!f.prime) {
      const rw = s.water * (1 - 0.75 * s.jet) * 2.4 + s.dwell * 0.25;
      if (r() < rw * f.dt) { const fr = 650 + r() * 900; this.drip(t + r() * f.dt, fr, 1.5 + r(), 0.05 + r() * 0.06, r() * 1.6 - 0.8, 0.03 + r() * 0.035); }
      const rb = s.beads * (1.5 + 5 * f.act);
      if (r() < rb * f.dt) { const fr = 1400 + r() * 1800; this.drip(t + r() * f.dt, fr, 1.3 + r() * 0.7, 0.035 + r() * 0.04, s.pan_beads + r() * 1.2 - 0.6, 0.014 + r() * 0.016); }
      if (this.sprayOn.step(s.spray) === 1) this.nextSpray = t;
      if (s.spray > 0.12 && t >= this.nextSpray) {
        this.spray(t, 0.6 + 0.4 * s.spray, s.pan_spray + (r() - 0.5) * 0.2);
        if (r() < 0.3) this.spray(t + 0.17 + r() * 0.05, 0.5 + 0.3 * s.spray, s.pan_spray);
        this.nextSpray = t + mix(1.1, 0.5, f.act) / (0.5 + 0.5 * s.spray) * (0.85 + 0.3 * r());
      }
    } else this.sprayOn.prime(s.spray);
    this.btC.set(0.3 * s.beads * (0.4 + 0.6 * f.act), t, 0.15); this.bpanC.set(s.pan_beads, t, 0.2);
    this.life(Math.max(s.beads, s.water * 0.5, s.spray > 0.12 ? 1 : 0), f.dt);
  }
}
