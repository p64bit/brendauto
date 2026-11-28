// LUMEN sound · DSP toolkit (owner: G-sound).
// Everything audible on the site is synthesized here at start-up: no samples, no licences, 0 KB of audio assets.
// A seeded RNG makes the browser and the offline preview render (render.js) produce identical textures.

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const seg = (x, a, b) => clamp01((x - a) / (b - a));
export const smooth = (x) => x * x * (3 - 2 * x);
export const mix = (a, b, t) => a + (b - a) * t;
export const bump = (s, a = 0.07) => smooth(seg(s, 0, a)) * (1 - smooth(seg(s, 1 - a, 1)));
export const db = (v) => Math.pow(10, v / 20);
export const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const TAU = Math.PI * 2;

export function rng(seed = 1) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- buffers
function rmsOf(d) { let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; return Math.sqrt(s / d.length) || 1; }
function normRms(d, target) { const k = target / rmsOf(d); for (let i = 0; i < d.length; i++) d[i] *= k; return d; }
function makeBuffer(ctx, sec, ch, fill, rate) {
  const sr = rate || ctx.sampleRate; const n = Math.max(64, Math.floor(sec * sr));
  const b = ctx.createBuffer(ch, n, sr);
  for (let c = 0; c < ch; c++) b.getChannelData(c).set(fill(n, sr, c));
  return b;
}
// generate n + fade samples and fold the overflow into the head (equal power) -> the loop point is continuous
function seamless(n, fade, gen) {
  const x = new Float32Array(n + fade); gen(x);
  const d = x.subarray(0, n);
  for (let i = 0; i < fade; i++) { const w = (i / fade) * (Math.PI / 2); d[i] = x[i] * Math.sin(w) + x[n + i] * Math.cos(w); }
  return d;
}
// one-pole filters run twice around the loop so the filter state is continuous at the loop point
function lpLoop(x, sr, fc) { const a = Math.exp((-TAU * fc) / sr); let y = 0; for (let p = 0; p < 2; p++) for (let i = 0; i < x.length; i++) { y = (1 - a) * x[i] + a * y; if (p) x[i] = y; } }
function hpLoop(x, sr, fc) { const a = Math.exp((-TAU * fc) / sr); let y = 0; let xp = 0; for (let p = 0; p < 2; p++) for (let i = 0; i < x.length; i++) { const v = x[i]; y = a * (y + v - xp); xp = v; if (p) x[i] = y; } }

// white / pink (Paul Kellet) / brown (leaky integrator, flat below ~150 Hz) noise, seamless stereo loops, fixed RMS
export function noiseBuf(ctx, color = 'white', { sec = 5, ch = 2, seed = 1, level = 0.25 } = {}) {
  return makeBuffer(ctx, sec, ch, (n, sr, c) => {
    const r = rng(seed * 101 + c * 7919 + 3);
    let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0; let y = 0;
    const d = seamless(n, Math.floor(sr * 0.08), (x) => {
      for (let i = 0; i < x.length; i++) {
        const w = r() * 2 - 1;
        if (color === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          x[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
        } else if (color === 'brown') { y = (y + 0.02 * w) / 1.02; x[i] = y; } else x[i] = w;
      }
    });
    return normRms(d, level);
  });
}

// smooth random modulator in [-1, 1] (sum of sines with an integer number of cycles -> loops exactly), low sample rate
export function ctlBuf(ctx, { sec = 12, seed = 5, hz = 2, parts = 6 } = {}) {
  return makeBuffer(ctx, sec, 1, (n, sr) => {
    const r = rng(seed * 17 + 1); const P = [];
    for (let k = 0; k < parts; k++) P.push([Math.max(1, Math.round(hz * (0.25 + r() * 1.5) * sec)) / sec, r() * TAU, 0.4 + r()]);
    const tot = P.reduce((s, q) => s + q[2], 0) / 1.7;
    const d = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / sr; let v = 0; for (const q of P) v += q[2] * Math.sin(TAU * q[0] * t + q[1]); d[i] = Math.max(-1, Math.min(1, v / tot)); }
    return d;
  }, 8000);
}

// Bubble textures after van den Doel (2005), "Physically based models for liquid sounds":
//   y = a·sin(2π∫f dt)·e^(−d·t),  f0 ≈ 3/r (Minnaert),  d = 0.13/r + 0.0072·r^−1.5,  f(t) = f0·(1 + ξ·d·t)
// Poisson events with a slowly breathing rate (clusters), power-law radii, wrap-around -> seamless loop.
export function bubbleBuf(ctx, { sec = 6, ch = 2, seed = 7, rate = 100, rMin = 0.001, rMax = 0.005, beta = 2, xi = 0.1, ampExp = 1, cluster = 0.6, level = 0.2, hp = 0 } = {}) {
  return makeBuffer(ctx, sec, ch, (n, sr, c) => {
    const r = rng(seed * 31 + c * 977 + 1); const x = new Float32Array(n);
    const a1 = Math.pow(rMin, 1 - beta); const a2 = Math.pow(rMax, 1 - beta);
    const ph1 = r() * 6; const ph2 = r() * 6; let t = 0;
    for (;;) {
      const m = Math.max(0.12, 1 + cluster * Math.sin(t * 1.9 + ph1) * Math.sin(t * 0.53 + ph2));
      t += -Math.log(1 - r() * 0.999999) / (rate * m);
      if (t >= sec) break;
      const rad = Math.pow(a1 + r() * (a2 - a1), 1 / (1 - beta));
      const f0 = 3 / rad; if (f0 > sr * 0.42) continue;
      const d = 0.13 / rad + 0.0072 * Math.pow(rad, -1.5);
      const sig = xi * d; let env = Math.pow(rad / rMax, ampExp) * (0.4 + r() * 0.9);
      const len = Math.min(Math.floor((6.9 / d) * sr), Math.floor(sr * 0.35));
      const i0 = Math.floor(t * sr); const dec = Math.exp(-d / sr); let ph = 0;
      for (let k = 0; k < len; k++) { ph += (TAU * f0 * (1 + sig * (k / sr))) / sr; x[(i0 + k) % n] += env * Math.sin(ph); env *= dec; }
    }
    if (hp) hpLoop(x, sr, hp);
    return normRms(x, level);
  });
}

// granular impacts (water hitting a panel, cloth rasp): Hann-windowed noise grains, power-law amplitudes
export function grainBuf(ctx, { sec = 5, ch = 2, seed = 11, rate = 500, gMin = 0.0015, gMax = 0.008, level = 0.25, lp = 3500, hp = 300, beta = 2.2 } = {}) {
  return makeBuffer(ctx, sec, ch, (n, sr, c) => {
    const r = rng(seed * 53 + c * 211 + 9); const x = new Float32Array(n); let t = 0;
    for (;;) {
      t += -Math.log(1 - r() * 0.999999) / rate; if (t >= sec) break;
      const len = Math.max(4, Math.floor((gMin + r() * (gMax - gMin)) * sr)); const i0 = Math.floor(t * sr); const amp = Math.pow(r(), beta);
      for (let k = 0; k < len; k++) x[(i0 + k) % n] += amp * (0.5 - 0.5 * Math.cos((TAU * k) / len)) * (r() * 2 - 1);
    }
    if (lp) lpLoop(x, sr, lp); if (hp) hpLoop(x, sr, hp);
    return normRms(x, level);
  });
}

// fast-forward tape chatter: syllable-like gliding tone bursts (played back faster it becomes the "chipmunk" rewind garble)
export function garbleBuf(ctx, { sec = 4, seed = 9, level = 0.22 } = {}) {
  return makeBuffer(ctx, sec, 1, (n, sr) => {
    const r = rng(seed * 7 + 5); const x = new Float32Array(n); let t = 0;
    while (t < sec) {
      const dur = 0.018 + r() * 0.055; const f0 = 380 + Math.pow(r(), 1.6) * 2100; const gl = (r() - 0.45) * 0.9;
      const len = Math.floor(dur * sr); const i0 = Math.floor(t * sr); const amp = 0.35 + r() * 0.65;
      const h2 = r() * 0.6; const h3 = r() * 0.4; const h4 = r() * 0.25; let ph = 0;
      for (let k = 0; k < len; k++) {
        const q = k / len; ph += (TAU * f0 * (1 + gl * q)) / sr;
        x[(i0 + k) % n] += amp * Math.pow(Math.sin(Math.PI * q), 0.7) * (Math.sin(ph) + h2 * Math.sin(2 * ph) + h3 * Math.sin(3 * ph) + h4 * Math.sin(4 * ph));
      }
      t += dur + (r() < 0.35 ? r() * 0.03 : 0);
    }
    return normRms(x, level);
  });
}

// stick-slip pulse train in [0, 1] for amplitude modulation (squeegee squeak, rubber on wet film)
export function chatterBuf(ctx, { sec = 3, seed = 13, hz = 80, jitter = 0.4 } = {}) {
  return makeBuffer(ctx, sec, 1, (n, sr) => {
    const r = rng(seed * 3 + 2); const x = new Float32Array(n); let i = 0;
    while (i < n) {
      const len = Math.max(8, Math.floor(sr / (hz * (1 + (r() - 0.5) * 2 * jitter))));
      // raised-cosine attack (~1.5 ms) so a strong grab after a weak one reads as rubber, not as a digital click
      const a = r() < 0.15 ? 0.25 : 0.6 + r() * 0.4; const k0 = 3 + r() * 4; const att = Math.max(3, Math.floor(len * 0.14));
      for (let k = 0; k < len && i < n; k++, i++) x[i] = a * (k < att ? 0.5 - 0.5 * Math.cos((Math.PI * k) / att) : 1) * Math.exp((-k0 * k) / len);
    }
    lpLoop(x, sr, 1100);
    return x;
  }, 8000);
}

// stereo reverb impulse: early reflections + exponentially decaying noise that darkens over time (air absorption),
// decorrelated channels, unit energy (so the wet level does not depend on the length)
export function irBuf(ctx, { sec = 1.4, rt = 0.9, pre = 0.008, lp0 = 9000, lp1 = 2200, early = [], seed = 21 } = {}) {
  return makeBuffer(ctx, sec, 2, (n, sr, c) => {
    const r = rng(seed * 13 + c * 17); const d = new Float32Array(n); const p0 = Math.floor(pre * sr);
    let y = 0; let env = 1; const k60 = Math.exp(-6.9078 / (rt * sr));
    for (let i = p0; i < n; i++) {
      const te = (i - p0) / sr; const fc = lp0 * Math.pow(lp1 / lp0, Math.min(1, te / rt));
      const a = Math.exp((-TAU * fc) / sr); y = (1 - a) * (r() * 2 - 1) + a * y;
      d[i] = y * env * Math.min(1, te / 0.006); env *= k60;
    }
    for (const [ms, g] of early) { const j = Math.floor((ms / 1000 + c * 0.0011 * (1 + r())) * sr); if (j < n) d[j] += g * 0.25 * (r() < 0.5 ? -1 : 1); }
    const tail = Math.floor(n * 0.12); for (let i = 0; i < tail; i++) d[n - 1 - i] *= i / tail;
    let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i]; const k = 1 / Math.sqrt(e || 1); for (let i = 0; i < n; i++) d[i] *= k;
    return d;
  });
}

// gentle safety clipper after the limiter: linear up to 0.75, tanh knee to 0.99
// DynamicsCompressorNode silently adds "makeup" gain (Chromium/WebKit/Gecko share the same static curve):
// makeup = (1 / curve(0 dBFS))^0.6. Returned in dB so the master can cancel it and stay a transparent glue/limiter.
export function compMakeupDb(th, knee, ratio) {
  const toDb = (x) => 20 * Math.log10(x); const lt = db(th); const kc = (x, k) => (x < lt ? x : lt + (1 - Math.exp(-k * (x - lt))) / k);
  const slopeAt = (x, k) => { if (x < lt) return 1; const x2 = x * 1.001; return (toDb(kc(x2, k)) - toDb(kc(x, k))) / (toDb(x2) - toDb(x)); };
  const x0 = db(th + knee); let lo = 0.1; let hi = 10000; let k = 5;
  for (let i = 0; i < 15; i++) { if (slopeAt(x0, k) < 1 / ratio) hi = k; else lo = k; k = Math.sqrt(lo * hi); }
  const ktDb = th + knee; const ykDb = toDb(kc(db(ktDb), k));
  const full = 1 < db(ktDb) ? kc(1, k) : db(ykDb + (0 - ktDb) / ratio);
  return -0.6 * toDb(full);
}

export function softClipCurve(n = 2048) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; const a = Math.abs(x); c[i] = Math.sign(x) * (a < 0.75 ? a : 0.75 + 0.24 * Math.tanh((a - 0.75) / 0.24)); }
  return c;
}

// ---------------------------------------------------------------- nodes
export const G = (ctx, v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
export function F(ctx, type, f, q = 0.707, gain = 0) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (gain) b.gain.value = gain; return b; }
export function O(ctx, type, f, start = true) { const o = ctx.createOscillator(); if (type) o.type = type; o.frequency.value = f; if (start) o.start(); return o; }
export function L(ctx, buf, rate = 1, r = Math.random) { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.start(0, r() * buf.duration * 0.98); return s; }
export function P(ctx, v = 0) {
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = v; return p; }
  const g = G(ctx, 1); g.pan = { value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} }; return g;
}
export function chain(...n) { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; }
// one-shot buffer source (random offset), auto-stops
export function shot(ctx, buf, t, dur, rate = 1, r = Math.random) { const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate; s.start(t, r() * Math.max(0, buf.duration - dur * rate - 0.01)); s.stop(t + dur + 0.05); return s; }
// percussive envelope on a gain param: 0 -> peak in a (linear), exponential-ish decay with time constant d
export function env(param, t, peak, a = 0.004, d = 0.08, stopAt = 0) {
  param.setValueAtTime(0, t); param.linearRampToValueAtTime(peak, t + a); param.setTargetAtTime(0, t + a, d);
  if (stopAt) param.setValueAtTime(0, stopAt);
}

// ---------------------------------------------------------------- one-shot helpers (event nodes die after stop)
// filtered noise burst: buffer -> [hp] -> [bp] -> [lp] -> env gain -> panner -> voice out (+ room / hall sends)
export function nz(V, t, { buf, dur = 0, a = 0.002, d = 0.02, g = 0.5, hp = 0, lp = 0, bp = 0, q = 1, pan = 0, rate = 1, room = 0, hall = 0, dest } = {}) {
  const ctx = V.ctx; const E = V.E; const len = Math.max(dur, a + d * 6.5);
  V.keep(len + 1.5); if (E.events && a < 0.004) E.events.push([+t.toFixed(4), V.id]);
  const s = shot(ctx, buf || E.B.white, t, len, rate, V.r); let n = s; const fx = {};
  if (hp) n = chain(n, (fx.hp = F(ctx, 'highpass', hp, 0.7)));
  if (bp) n = chain(n, (fx.bp = F(ctx, 'bandpass', bp, q)));
  if (lp) n = chain(n, (fx.lp = F(ctx, 'lowpass', lp, 0.7)));
  const e = G(ctx, 0); env(e.gain, t, g, a, d); n.connect(e);
  const pn = P(ctx, pan); e.connect(pn); pn.connect(dest || V.out);
  if (room) { const r = G(ctx, room); pn.connect(r); r.connect(V.wr); }
  if (hall) { const h = G(ctx, hall); pn.connect(h); h.connect(V.wh); }
  fx.src = s; fx.env = e; fx.pan = pn; fx.end = t + len;
  return fx;
}
// enveloped oscillator with optional exponential glide f -> f1
export function tone(V, t, { type = 'sine', f = 440, f1 = 0, glide = 0.05, a = 0.003, d = 0.05, g = 0.3, pan = 0, room = 0, hall = 0, dest, detune = 0, dur = 0 } = {}) {
  const ctx = V.ctx; const E = V.E; const len = Math.max(dur, a + d * 6.5);
  V.keep(len + 1.5); if (E.events && a < 0.004) E.events.push([+t.toFixed(4), V.id]);
  const o = ctx.createOscillator(); o.type = type; o.detune.value = detune;
  o.frequency.setValueAtTime(f, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + glide);
  const e = G(ctx, 0); env(e.gain, t, g, a, d); o.connect(e);
  const pn = P(ctx, pan); e.connect(pn); pn.connect(dest || V.out);
  if (room) { const r = G(ctx, room); pn.connect(r); r.connect(V.wr); }
  if (hall) { const h = G(ctx, hall); pn.connect(h); h.connect(V.wh); }
  o.start(t); o.stop(t + len + 0.02);
  return { osc: o, env: e, pan: pn, end: t + len };
}

// ---------------------------------------------------------------- control helpers
// cached setTargetAtTime: skips sub-epsilon changes so the automation timeline stays short
export class Ctl {
  constructor(param, v = param.value, eps = 1e-4) { this.p = param; this.v = v; this.eps = eps; }
  set(v, t, tc = 0.05) { if (!(Math.abs(v - this.v) > this.eps * Math.max(1, Math.abs(v)))) return; this.v = v; this.p.setTargetAtTime(v, t, Math.max(0.002, tc)); }
}
// one-pole smoother with separate rise/fall time constants (seconds)
export class Smooth {
  constructor(v = 0, up = 0.1, down = up) { this.v = v; this.up = up; this.down = down; }
  step(x, dt) { const tau = x > this.v ? this.up : this.down; this.v += (x - this.v) * (1 - Math.exp(-dt / Math.max(1e-4, tau))); return this.v; }
}
// threshold crossing with hysteresis: +1 rising, -1 falling, 0 none
export class Edge {
  constructor(on = 0.5, off = on * 0.6) { this.on = on; this.off = off; this.s = false; }
  step(v) { if (!this.s && v >= this.on) { this.s = true; return 1; } if (this.s && v <= this.off) { this.s = false; return -1; } return 0; }
  prime(v) { this.s = v >= this.on; }
}

// ---------------------------------------------------------------- voice base
// Every voice owns one output gain (calibration · mute) -> its bus (+ optional room / hall sends).
// Silent voices disconnect themselves so the browser stops rendering their sub-graph (CPU = 0 outside their chapter).
export class Voice {
  constructor(E, id, bus, { room = 0, hall = 0 } = {}) {
    this.E = E; this.ctx = E.ctx; this.id = id; this.bus = bus;
    let h = 7; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    this.r = rng(E.seed + h);
    this.out = G(this.ctx, 0);
    this.rs = room ? G(this.ctx, room) : null; if (this.rs) this.rs.connect(E.room);
    this.hs = hall ? G(this.ctx, hall) : null; if (this.hs) this.hs.connect(E.hall);
    // event reverb sends (one-shots, extra wet paths) follow the voice mix gain too
    this.wr = G(this.ctx, 0); this.wr.connect(E.room); this.wh = G(this.ctx, 0); this.wh.connect(E.hall);
    this.awake = false; this.quiet = 0; this.hold = 0; this.always = false;
  }
  wake() { if (this.awake) return; this.awake = true; this.quiet = 0; this.out.connect(this.bus); if (this.rs) this.out.connect(this.rs); if (this.hs) this.out.connect(this.hs); }
  sleep() { if (!this.awake || this.always) return; this.awake = false; try { this.out.disconnect(); } catch (e) { /* already disconnected */ } }
  keep(sec = 2) { this.hold = Math.max(this.hold, sec); this.wake(); }
  life(level, dt) {
    if (level > 2e-3 || this.hold > 0) { this.wake(); this.quiet = 0; } else if (this.awake && (this.quiet += dt) > 2.5) this.sleep();
    this.hold = Math.max(0, this.hold - dt);
  }
  setMix(gain, t) { for (const g of [this.out, this.wr, this.wh]) g.gain.setTargetAtTime(gain, t, 0.05); }
  update() {}
}
