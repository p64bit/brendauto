// LUMEN sound · music bed (owner: G-sound).
// Vangelis-flavoured analog pads (CS-80 idea: two detuned saw layers per note, slow brassy filter swell, ring vibrato,
// long hall) + sub bass + glassy shimmer + a soft 76 bpm triangle pluck arpeggio with ping-pong echoes. No piano.
// Harmony: a D-minor film (Dm9 · B♭maj9 · Fmaj9 · C6/9 · Gm9 · E♭maj7♯11) that resolves to D major at the reveal.
// Chords change with the chapter (min 1.8 s apart) and slowly cycle inside a chapter. Rewind bends the tape:
// pitch dive on entry, wow & flutter, darker tone.
import { G, F, O, chain, midiHz, Ctl, Smooth, Edge, Voice, seg, smooth } from './dsp.js';

export const CHORDS = {
  Dm9: [38, 53, 57, 60, 64, 69], Bbmaj9: [34, 53, 57, 62, 64, 69], Fmaj9: [41, 55, 57, 60, 64, 69], C69: [36, 55, 57, 62, 64, 67],
  Gm9: [43, 53, 58, 62, 65, 69], Ebmaj7s11: [39, 55, 58, 62, 67, 69], Dmaj9: [38, 54, 57, 61, 64, 69], Gmaj9: [43, 54, 59, 62, 66, 69],
  Asus: [45, 52, 57, 62, 64, 69],
};
export const BPM = 76;
const E8 = 60 / BPM / 2;
const BAR = E8 * 8;
export const PLAN = {
  hero: { ch: ['Dm9', 'Bbmaj9'], len: BAR * 3, cut: 1250, lvl: 0.9, arp: 0, shim: 0.3, oct: 12, bass: 0.6 },
  rewind: { ch: ['Dm9', 'Gm9'], len: BAR * 2, cut: 850, lvl: 0.75, arp: 0, shim: 0.15, oct: 12, bass: 0.8 },
  wash: { ch: ['Fmaj9', 'Dm9', 'Bbmaj9', 'C69'], len: BAR * 2, cut: 1600, lvl: 0.85, arp: 0.3, shim: 0.3, oct: 12, bass: 0.8 },
  polish: { ch: ['Bbmaj9', 'C69', 'Dm9', 'C69'], len: BAR * 2, cut: 1900, lvl: 0.85, arp: 0.5, shim: 0.35, oct: 12, bass: 0.85 },
  protect: { ch: ['Gm9', 'Ebmaj7s11'], len: BAR * 2, cut: 2100, lvl: 0.9, arp: 0.4, shim: 0.55, oct: 24, bass: 0.8 },
  final: { ch: ['Dmaj9', 'Gmaj9', 'Dmaj9', 'Asus'], len: BAR * 2, cut: 2800, lvl: 1, arp: 0.6, shim: 0.75, oct: 12, bass: 1 },
};
const PADW = [0, 0.1, 0.11, 0.1, 0.085, 0.065];
const ARP = [0, 2, 1, 3, 2, 4, 3, 1, 0, 3, 2, 4, 1, 3, 2, 0];
const ARPV = [1, 0.55, 0.7, 0.5, 0.85, 0.5, 0.65, 0.45];
const off = (n, p) => { try { n.disconnect(p); } catch (e) { /* not connected */ } };

class Pad {
  constructor(M, notes, t, pl) {
    const ctx = M.ctx; this.M = M; this.osc = []; this.mods = [];
    const mg = ctx.createChannelMerger(2);
    this.lp = F(ctx, 'lowpass', pl.cut * 0.3, 0.9);
    M.filt.connect(this.lp.detune); M.fc.connect(this.lp.detune);
    this.g = G(ctx, 0); chain(mg, this.lp, this.g, M.pads);
    const n2 = M.low ? 1 : 2;
    for (let i = 1; i < notes.length; i++) {
      const f = midiHz(notes[i]);
      for (let k = 0; k < n2; k++) {
        const o = O(ctx, 'sawtooth', f, false);
        o.detune.value = (k ? 1 : -1) * (3 + M.r() * 5) + (M.r() - 0.5) * 3;
        M.pitch.connect(o.detune); M.vib.connect(o.detune); this.mods.push([M.pitch, o.detune], [M.vib, o.detune]);
        if (k) { M.cho.connect(o.detune); this.mods.push([M.cho, o.detune]); }
        const gg = G(ctx, PADW[i] / Math.sqrt(n2)); o.connect(gg); gg.connect(mg, 0, n2 === 1 ? i % 2 : k);
        o.start(t); this.osc.push(o);
      }
    }
    // shimmer: the three top chord tones an octave (or two) up, sine, into the hall
    this.sh = G(ctx, 0); this.sh.connect(M.shim);
    for (const m of notes.slice(-3)) {
      const o = O(ctx, 'sine', midiHz(m + pl.oct), false); o.detune.value = (M.r() - 0.5) * 8;
      M.pitch.connect(o.detune); this.mods.push([M.pitch, o.detune]); o.connect(this.sh); o.start(t); this.osc.push(o);
    }
    const att = pl.att || 2.4;
    this.g.gain.setValueAtTime(0, t); this.g.gain.setTargetAtTime(1, t, att / 3);
    this.lp.frequency.setValueAtTime(pl.cut * 0.3, t); this.lp.frequency.setTargetAtTime(pl.cut, t, att / 2.2);
    this.sh.gain.setValueAtTime(0, t); this.sh.gain.setTargetAtTime(0.045 * pl.shim, t + 0.6, att);
  }
  release(t, rel = 3.4) {
    this.g.gain.setTargetAtTime(0, t, rel / 4); this.sh.gain.setTargetAtTime(0, t, rel / 5);
    this.lp.frequency.setTargetAtTime(220, t, rel / 2.5);
    const end = t + rel * 1.7;
    for (const o of this.osc) o.stop(end);
    this.osc[0].onended = () => { for (const [n, p] of this.mods) off(n, p); off(this.M.filt, this.lp.detune); off(this.M.fc, this.lp.detune); off(this.g); off(this.sh); };
  }
}

export class Music extends Voice {
  constructor(E) {
    super(E, 'music', E.bus.music, { hall: 0.32 });
    const ctx = this.ctx; this.low = E.tier === 'low';
    // global modulators -> every oscillator's detune / every pad filter's detune
    this.pitch = ctx.createConstantSource(); this.pitch.offset.value = 0; this.pitch.start();
    this.pitchC = new Ctl(this.pitch.offset, 0, 0.5);
    this.vib = G(ctx, 3.2); O(ctx, 'sine', 4.7).connect(this.vib);
    this.cho = G(ctx, 5); O(ctx, 'sine', 0.19).connect(this.cho);
    this.wow = G(ctx, 0); O(ctx, 'sine', 0.55).connect(this.wow); this.wow.connect(this.pitch.offset);
    this.flut = G(ctx, 0); O(ctx, 'sine', 7.3).connect(this.flut); this.flut.connect(this.pitch.offset);
    this.wowC = new Ctl(this.wow.gain, 0); this.flutC = new Ctl(this.flut.gain, 0);
    this.filt = G(ctx, 260); O(ctx, 'sine', 0.071).connect(this.filt);
    this.fc = ctx.createConstantSource(); this.fc.offset.value = 0; this.fc.start(); this.fcC = new Ctl(this.fc.offset, 0, 0.5);
    // tone: global low-pass (tape darkening) -> level -> voice out
    this.lvl = G(ctx, 0); this.lvlC = new Ctl(this.lvl.gain, 0);
    this.tone = F(ctx, 'lowpass', 16000, 0.6); this.toneC = new Ctl(this.tone.frequency, 16000, 0.002);
    chain(this.tone, F(ctx, 'highpass', 45, 0.7), this.lvl, this.out);
    this.pads = G(ctx, 1); this.pads.connect(this.tone);
    this.shim = G(ctx, 1); this.shim.connect(this.tone); const sh = G(ctx, 0.6); this.shim.connect(sh); sh.connect(this.wh);
    // bass: sine + soft triangle, gliding between roots
    this.b1 = O(ctx, 'sine', 73.4); this.b2 = O(ctx, 'triangle', 73.4);
    for (const b of [this.b1, this.b2]) this.pitch.connect(b.detune);
    this.bass = G(ctx, 0); this.bassC = new Ctl(this.bass.gain, 0);
    const b2g = G(ctx, 0.28); this.b2.connect(b2g); const blp = F(ctx, 'lowpass', 320, 0.7);
    this.b1.connect(blp); b2g.connect(blp); chain(blp, this.bass, this.tone);
    // arpeggio: soft triangle plucks -> dry + ping-pong echo (dotted eighth)
    this.arpIn = G(ctx, 1); const alp = F(ctx, 'lowpass', 2600, 0.5); chain(this.arpIn, alp, this.tone);
    const dl = ctx.createDelay(2); const dr = ctx.createDelay(2); dl.delayTime.value = dr.delayTime.value = E8 * 1.5;
    const f1 = G(ctx, 0.4); const f2 = G(ctx, 0.4); const dlp = F(ctx, 'lowpass', 2100, 0.5); const mg = ctx.createChannelMerger(2); const wet = G(ctx, 0.5);
    alp.connect(dl); dl.connect(dlp); dlp.connect(f1); f1.connect(dr); dr.connect(f2); f2.connect(dl);
    dl.connect(mg, 0, 0); dr.connect(mg, 0, 1); mg.connect(wet); wet.connect(this.tone);
    const ah = G(ctx, 0.35); wet.connect(ah); ah.connect(this.wh);
    this.always = true;
    this.ch = null; this.pending = null; this.idx = 0; this.last = -99; this.pad = null; this.notes = CHORDS.Dm9;
    this.lv = new Smooth(0, 1.4, 1.2); this.arpL = new Smooth(0, 2, 1); this.next = 0; this.step = 0; this.pHold = 0;
    this.rewEdge = new Edge(0.12, 0.05);
  }
  chord(name, t, pl) {
    const notes = CHORDS[name]; this.notes = notes; this.last = t;
    if (this.pad) this.pad.release(t);
    this.pad = new Pad(this, notes, t, pl);
    const f = midiHz(notes[0]);
    this.b1.frequency.setTargetAtTime(f, t, 0.12); this.b2.frequency.setTargetAtTime(f, t, 0.12);
  }
  pluck(t, m, v) {
    const ctx = this.ctx; const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midiHz(m); o.detune.value = this.pitchC.v;
    const o2 = ctx.createOscillator(); o2.frequency.value = midiHz(m) * 3; o2.detune.value = this.pitchC.v;
    const g2 = G(ctx, 0.1); const e = G(ctx, 0);
    e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(v, t + 0.005); e.gain.setTargetAtTime(0, t + 0.005, 0.17);
    o.connect(e); o2.connect(g2); g2.connect(e); e.connect(this.arpIn);
    o.start(t); o2.start(t); o.stop(t + 1.3); o2.stop(t + 1.3);
  }
  update(s, f, t) {
    const ch = f.chapter; const pl = PLAN[ch] || PLAN.hero;
    // harmony
    if (!this.ch) { this.ch = ch; this.idx = 0; this.chord(pl.ch[0], t, pl); }
    this.pending = ch !== this.ch ? ch : null;
    if (this.pending && t - this.last >= 1.8) { this.ch = ch; this.idx = 0; this.pending = null; this.chord(pl.ch[0], t, pl); }
    else if (!this.pending && t - this.last >= pl.len) { this.idx = (this.idx + 1) % pl.ch.length; this.chord(pl.ch[this.idx], t, pl); }
    const P = PLAN[this.ch];
    // level: fades in with the lights (intro), a touch more open while the user scrolls
    const lv = this.lv.step(P.lvl * smooth(seg(f.intro, 0.05, 0.85)), f.dt);
    this.lvlC.set(lv, t, 0.08);
    this.bassC.set(0.1 * P.bass, t, 0.5);
    const rew = s.rewind;
    this.fcC.set(320 * f.act - 500 * rew, t, 0.4);
    // tape: rewind bends the pitch, adds wow & flutter and darkens the tone; entering rewind = tape-stop dive
    const e = this.rewEdge.step(rew);
    if (f.prime) this.rewEdge.prime(rew);
    else if (e === 1) {
      this.pitch.offset.cancelScheduledValues(t); this.pitch.offset.setTargetAtTime(-1000, t, 0.11); this.pitch.offset.setTargetAtTime(-140, t + 0.5, 0.28);
      this.pHold = t + 1.2; this.pitchC.v = -140;
    } else if (e === -1) { this.pitch.offset.cancelScheduledValues(t); this.pitch.offset.setTargetAtTime(0, t, 0.09); this.pitchC.v = 0; this.pHold = t + 0.4; }
    if (t > this.pHold) this.pitchC.set(-140 * rew, t, 0.25);
    this.wowC.set(28 * rew, t, 0.2); this.flutC.set(6 * rew, t, 0.2);
    this.toneC.set(16000 * Math.pow(800 / 16000, Math.pow(rew, 0.6)), t, 0.12);
    // arpeggio on the 8th grid
    const al = this.arpL.step(P.arp * (1 - rew), f.dt);
    if (this.next < t || this.next > t + 1) this.next = Math.ceil(t / E8) * E8;
    while (this.next < t + 0.12) {
      if (al > 0.02) {
        const k = this.step % ARP.length; const up = this.notes.slice(2); const i = ARP[k] % up.length;
        const m = up[i] + (ARP[k] >= up.length ? 12 : 0) + (k >= 8 && i === 0 ? 12 : 0);
        this.pluck(this.next + (this.r() - 0.5) * 0.008, m, 0.11 * al * ARPV[k % 8] * (0.85 + 0.3 * this.r()));
      }
      this.step++; this.next += E8;
    }
    this.life(lv, f.dt);
  }
}
