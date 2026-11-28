// LUMEN sound · offline preview render (owner: G-sound). The same engine runs on an OfflineAudioContext, driven by a
// scripted scroll (PREVIEW) at 60 updates per second through ctx.suspend(): output is identical to the live site.
import { SoundEngine } from './engine.js';
import { clamp01, smooth, seg } from './dsp.js';

// [time s, p] keyframes of a calm ~67 s scroll through the whole film (pauses inside each chapter)
export const PREVIEW = {
  dur: 67.5,
  keys: [[0, 0], [5, 0], [8.2, 0.075], [10.6, 0.125], [11.4, 0.108], [13.6, 0.165], [15.4, 0.19], [19.8, 0.255], [21.6, 0.262], [24, 0.29], [25.2, 0.31],
    [31.4, 0.405], [33.6, 0.44], [35, 0.452], [39, 0.52], [40.4, 0.528], [43.6, 0.59], [45.4, 0.625], [50.4, 0.71], [52, 0.725], [55, 0.775],
    [57.4, 0.84], [58.6, 0.875], [59.6, 0.9], [66, 0.9]],
  intro: (t) => smooth(seg(t, 1.2, 4.8)),
  ui: [[0.25, 'toggle-on'], [61, 'hover'], [61.6, 'hover'], [62.3, 'click'], [63.6, 'success']],
};

// monotone cubic (Fritsch-Carlson) through the keyframes -> smooth p(t) without overshoot
export function pathOf(keys) {
  const n = keys.length; const x = keys.map((k) => k[0]); const y = keys.map((k) => k[1]);
  const d = []; for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  const m = [d[0]]; for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2); m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) { if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; } const a = m[i] / d[i]; const b = m[i + 1] / d[i]; const h = a * a + b * b; if (h > 9) { const k = 3 / Math.sqrt(h); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; } }
  return (t) => {
    if (t <= x[0]) return y[0]; if (t >= x[n - 1]) return y[n - 1];
    let i = 0; while (t > x[i + 1]) i++;
    const h = x[i + 1] - x[i]; const s = (t - x[i]) / h; const s2 = s * s; const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * y[i + 1] + (s3 - s2) * h * m[i + 1];
  };
}

// opts: { scenario, sampleRate, cfg, solo, mute, fps, tier, onProgress }
export async function renderScenario(opts = {}) {
  const sc = opts.scenario || PREVIEW; const sr = opts.sampleRate || 44100; const fps = opts.fps || 60;
  const len = Math.ceil(sc.dur * sr);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: len, sampleRate: sr });
  const E = new SoundEngine(ctx, { cfg: opts.cfg || {}, tier: opts.tier || 'high', seed: opts.seed || 1, raw: !!opts.raw });
  if (opts.solo) E.solo = opts.solo; if (opts.mute) for (const k of opts.mute) E.mute[k] = true;
  E.events = [];
  if (opts.manual) E.manual = opts.manual;
  const path = sc.path || pathOf(sc.keys); const N = Math.floor(sc.dur * fps);
  const ui = [...(sc.ui || [])]; let lastP = path(0); const trace = [];
  E.on = true; E.film.gain.setValueAtTime(0, 0); E.film.gain.setTargetAtTime(1, 0.2, 0.45);
  const fadeAt = sc.dur - 1.2; E.vol.gain.setValueAtTime(E.cfg.volume, fadeAt); E.vol.gain.linearRampToValueAtTime(0, sc.dur - 0.05);
  const step = (k) => ctx.suspend(k / fps).then(() => {
    const t = k / fps; const p = path(t); const vel = (p - lastP) * fps; lastP = p;
    E.update({ p, vel, S: sc.S ? sc.S(t, p) : null, dt: 1 / fps, intro: sc.intro ? sc.intro(t) : 1 });
    while (ui.length && ui[0][0] <= t + 1 / fps) { const [tu, kind] = ui.shift(); E.playUI(kind, Math.max(t, tu)); }
    if (k % 6 === 0) trace.push([+t.toFixed(3), +p.toFixed(4), +E.frame.act.toFixed(3), E.frame.chapter]);
    if (opts.onProgress && k % 120 === 0) opts.onProgress(k / N);
    if (k + 1 < N) step(k + 1);
    ctx.resume();
  });
  step(1);
  E.update({ p: path(0), vel: 0, S: null, dt: 1 / fps, intro: sc.intro ? sc.intro(0) : 1 });
  const buf = await ctx.startRendering();
  const events = E.events.filter((e) => !opts.solo || e[1] === opts.solo);
  return { buffer: buf, trace: { rows: trace, events }, buildMs: E.buildMs };
}

// 16-bit PCM WAV with TPDF dither
export function encodeWav(buf) {
  const ch = buf.numberOfChannels; const n = buf.length; const sr = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
  out.setUint16(22, ch, true); out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = clamp01((data[c][i] + 1) / 2) * 2 - 1; const d = (Math.random() - Math.random()) / 32768;
    out.setInt16(o, Math.max(-32768, Math.min(32767, Math.round((v + d) * 32767))), true); o += 2;
  }
  return new Uint8Array(out.buffer);
}

export function toBase64(u8) {
  let s = ''; const C = 0x8000;
  for (let i = 0; i < u8.length; i += C) s += String.fromCharCode.apply(null, u8.subarray(i, i + C));
  return btoa(s);
}
