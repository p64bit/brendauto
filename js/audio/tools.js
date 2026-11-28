// LUMEN sound · tools (owner: G-sound): dual-action polisher, squeegee & ceramic applicator, IR curing lamp.
import { G, F, O, L, P, chain, nz, tone, Ctl, Smooth, Edge, Voice, clamp01, mix } from './dsp.js';

// Dual-action polisher (Farnell-style motor model: rotor + brushes + stator/fan). 2500-6500 OPM; the armature spins
// ~3.4× the orbit. Pad pressure (polisherLoad) pulls rpm down ~9 %, muffles the whine and adds pad friction.
export class Polisher extends Voice {
  constructor(E) {
    super(E, 'polisher', E.bus.proc, { room: 0.2 });
    const ctx = this.ctx; const B = E.B; const r = this.r;
    this.pan = P(ctx, 0.3); this.pan.connect(this.out); this.panC = new Ctl(this.pan.pan, 0.3);
    this.motor = G(ctx, 0); this.motorC = new Ctl(this.motor.gain, 0);
    const am = G(ctx, 0.85); this.orb = O(ctx, 'sine', 80); const ad = G(ctx, 0.15); this.orb.connect(ad); ad.connect(am.gain);
    chain(am, this.motor, this.pan);
    this.arm = O(ctx, 'sawtooth', 270); this.armLP = F(ctx, 'lowpass', 1200, 1.4);
    chain(this.arm, this.armLP, G(ctx, 0.32), am);
    this.arm2 = O(ctx, 'square', 540); this.arm2BP = F(ctx, 'bandpass', 540, 3);
    chain(this.arm2, this.arm2BP, G(ctx, 0.22), am);
    this.whine = O(ctx, 'sine', 3000); this.whineG = G(ctx, 0.03); this.whineC = new Ctl(this.whineG.gain, 0.03);
    chain(this.whine, this.whineG, am);
    this.fanBP = F(ctx, 'bandpass', 1600, 1.6); chain(L(ctx, B.white, 1, r), this.fanBP, G(ctx, 0.55), am);
    this.brush = F(ctx, 'highpass', 3500, 0.7); const bam = G(ctx, 0.5); const bmd = G(ctx, 0.5); this.bOsc = O(ctx, 'square', 270); this.bOsc.connect(bmd); bmd.connect(bam.gain);
    chain(L(ctx, B.white, 1.1, r), this.brush, bam, G(ctx, 0.12), am);
    // pad on paint: friction band, pumped by the orbit
    this.pad = G(ctx, 0); this.padC = new Ctl(this.pad.gain, 0);
    const pam = G(ctx, 0.6); const pd = G(ctx, 0.4); this.orb.connect(pd); pd.connect(pam.gain);
    chain(L(ctx, B.pink, 1, r), F(ctx, 'bandpass', 1300, 0.6), pam, this.pad, this.pan);
    chain(L(ctx, B.rasp, 0.7, r), F(ctx, 'lowpass', 3200, 0.7), G(ctx, 0.3), pam);
    this.rpm = new Smooth(0, 0.45, 1.1); this.edge = new Edge(0.05, 0.02);
    this.C = [this.arm.frequency, this.arm2.frequency, this.arm2BP.frequency, this.whine.frequency, this.fanBP.frequency, this.orb.frequency, this.bOsc.frequency, this.armLP.frequency].map((p) => new Ctl(p, p.value, 0.002));
    this.wob = 0;
  }
  switchClick(t, on) {
    nz(this, t, { hp: 1800, bp: 3000, q: 1.2, a: 0.0005, d: 0.004, g: 0.45, pan: this.panC.v, room: 0.3 });
    tone(this, t, { f: on ? 210 : 170, f1: 110, glide: 0.03, a: 0.001, d: 0.02, g: 0.25, pan: this.panC.v });
  }
  update(s, f, t) {
    const on = s.polisher; const load = s.polisherLoad;
    if (f.prime) this.edge.prime(on); else { const e = this.edge.step(on); if (e) this.switchClick(t, e === 1); }
    this.wob += f.dt * 0.7;
    const tgt = on > 0.03 ? (0.62 + 0.38 * on) * (1 - 0.09 * load) * (1 + 0.012 * Math.sin(this.wob * 6.1) * Math.sin(this.wob * 1.7)) : 0;
    const rpm = this.rpm.step(tgt, f.dt);
    const fo = (1500 + 4800 * rpm) / 60; const fa = fo * 3.4;
    const v = [fa, fa * 2, fa * 2, fa * 11, fa * 6, fo, fa, 500 + 1500 * rpm - 350 * load];
    for (let i = 0; i < v.length; i++) this.C[i].set(Math.max(1, v[i]), t, 0.03);
    this.whineC.set(0.03 * (1 - 0.6 * load), t, 0.1);
    this.motorC.set(0.42 * Math.pow(rpm, 1.3) * f.follow(0.75), t, 0.05);
    this.padC.set(0.5 * load * rpm * f.follow(0.3), t, 0.06);
    this.panC.set(s.pan_polisher, t, 0.1);
    this.life(Math.max(rpm, on), f.dt);
  }
}

// Film: rubber squeegee on wet PPF (stick-slip chatter, squeak when slow, wet swish when fast) + ceramic applicator.
export class Film extends Voice {
  constructor(E) {
    super(E, 'film', E.bus.proc, { room: 0.25 });
    const ctx = this.ctx; const B = E.B; const r = this.r;
    this.sqPan = P(ctx, 0); this.sqPan.connect(this.out); this.sqPanC = new Ctl(this.sqPan.pan, 0);
    this.sq = G(ctx, 0); this.sqC = new Ctl(this.sq.gain, 0); this.sq.connect(this.sqPan);
    this.chat = L(ctx, B.chatter, 1, r); this.chatC = new Ctl(this.chat.playbackRate, 1, 0.01);
    const sam = G(ctx, 0); this.chat.connect(sam.gain);
    const src = L(ctx, B.white, 1, r);
    const b1 = F(ctx, 'bandpass', 1700, 2.5); const b2 = F(ctx, 'bandpass', 3400, 3);
    src.connect(b1); src.connect(b2); chain(b1, G(ctx, 0.9), sam); chain(b2, G(ctx, 0.6), sam); sam.connect(this.sq);
    this.sk = O(ctx, 'triangle', 1100); this.skC = new Ctl(this.sk.frequency, 1100, 0.01);
    const kam = G(ctx, 0); this.chat.connect(kam.gain); this.skG = G(ctx, 0); this.skGC = new Ctl(this.skG.gain, 0);
    chain(this.sk, F(ctx, 'bandpass', 1100, 5), kam, this.skG, this.sq);
    this.sw = G(ctx, 0); this.swC = new Ctl(this.sw.gain, 0); chain(L(ctx, B.pink, 1, r), F(ctx, 'bandpass', 800, 0.8), this.sw, this.sq);
    // applicator: soft pad strokes (stroke LFO) + fine rasp of the suede on the coating
    this.apPan = P(ctx, 0); this.apPan.connect(this.out); this.apPanC = new Ctl(this.apPan.pan, 0);
    this.ap = G(ctx, 0); this.apC = new Ctl(this.ap.gain, 0); this.ap.connect(this.apPan);
    const st = G(ctx, 0.5); this.stroke = O(ctx, 'sine', 1.2); this.strokeC = new Ctl(this.stroke.frequency, 1.2, 0.01); const sd = G(ctx, 0.5); this.stroke.connect(sd); sd.connect(st.gain);
    chain(L(ctx, B.pink, 1, r), F(ctx, 'bandpass', 2600, 1.2), st, this.ap);
    chain(L(ctx, B.rasp, 1, r), F(ctx, 'highpass', 2000, 0.7), G(ctx, 0.4), st);
    this.skT = 0;
  }
  update(s, f, t) {
    const sp = Math.min(1.5, f.speed);
    const q = s.squeegee * f.follow(0.06);
    this.chatC.set(0.6 + 1.1 * sp, t, 0.05);
    this.sqC.set(0.55 * q, t, 0.04);
    this.skT += f.dt;
    this.skC.set(950 + 280 * Math.sin(this.skT * 0.9) + 120 * sp, t, 0.08);
    this.skGC.set(0.4 * clamp01(1 - sp), t, 0.08);
    this.swC.set(0.3 * clamp01(sp), t, 0.08);
    this.sqPanC.set(s.pan_squeegee, t, 0.08);
    const a = s.applicator * f.follow(0.1);
    this.apC.set(0.45 * a, t, 0.06); this.strokeC.set(0.9 + 1.1 * sp, t, 0.2); this.apPanC.set(s.pan_applicator, t, 0.1);
    this.life(Math.max(q, a), f.dt);
  }
}

// IR curing lamp: cooling fan (blade pass) + transformer hum + thermal ticks. Silent until E publishes S.sfx.cure.
export class Cure extends Voice {
  constructor(E) {
    super(E, 'cure', E.bus.proc, { room: 0.25 });
    const ctx = this.ctx; const B = E.B;
    this.g = G(ctx, 0); this.gC = new Ctl(this.g.gain, 0); const pn = P(ctx, -0.35); chain(this.g, pn, this.out);
    chain(L(ctx, B.pink, 1, this.r), F(ctx, 'bandpass', 380, 0.7), G(ctx, 0.6), this.g);
    const bam = G(ctx, 0.7); const bd = G(ctx, 0.3); O(ctx, 'sine', 43).connect(bd); bd.connect(bam.gain);
    chain(L(ctx, B.white, 1, this.r), F(ctx, 'bandpass', 2300, 1.5), bam, G(ctx, 0.2), this.g);
    chain(O(ctx, 'sine', 100), G(ctx, 0.2), this.g); chain(O(ctx, 'sine', 200), G(ctx, 0.06), this.g);
  }
  update(s, f, t) {
    const c = s.cure; this.gC.set(0.4 * c, t, 0.3);
    if (!f.prime && c > 0.3 && this.r() < 0.5 * f.dt) nz(this, t, { hp: 2500, bp: 4200, q: 2, a: 0.0005, d: 0.003, g: 0.2, pan: -0.35 + this.r() * 0.3, room: 0.4 });
    this.life(c, f.dt);
  }
}
