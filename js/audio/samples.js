// LUMEN sound · sample bank (owner: G-sound).
// Reads assets/audio/manifest.json (written by tools/sound/check.py), fetches + decodes the files in priority order and
// hands out AudioBuffers. A missing or broken file is silence, never an error. AudioBuffers are context-free, so the bank
// can decode before the first tap (OfflineAudioContext) and the live AudioContext plays them later.
//   manifest.items[id] = { bus, loop, db, prio, files: [{ src, dur, pad? }], sr? }
//   loops: every file is [tail pad] + loop + [head pad] -> any window of length dur inside it loops seamlessly, so codec
//   priming / padding (MP3 encoder delay) can never put a click on the seam.
const BASE = 'assets/audio/';

export class Bank {
  constructor({ base = BASE, tier = 'high', manifest = null, concurrency = null } = {}) {
    this.base = base; this.tier = tier; this.items = {}; this.buf = {}; this.st = {}; this.err = {};
    this.q = []; this.active = 0; this.max = concurrency ?? (tier === 'low' ? 3 : 8); this.ctx = null; this.bytes = 0; this.rr = {}; this.pend = {};
    this.ready = (manifest ? Promise.resolve(manifest) : fetch(base + 'manifest.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)))
      .catch(() => null)
      .then((m) => { this.m = m && typeof m === 'object' ? m : { items: {} }; this.items = this.m.items || {}; return this.m; });
  }
  ids() { return Object.keys(this.items); }
  has(id) { return !!(this.buf[id] && this.buf[id].length); }
  info(id) { return this.items[id] || null; }
  // decoding context: the live AudioContext once it exists (native rate), before that an offline one at 48 kHz.
  // Long music beds decode into their own low-rate offline context (memory: 120 s stereo at 32 kHz = 31 MB, not 46).
  use(ctx) { this.ctx = ctx; }
  dec(rate) {
    const O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (rate) {
      this._lo = this._lo || {};
      if (!this._lo[rate]) { try { this._lo[rate] = O ? new O(2, 1, rate) : null; } catch (e) { this._lo[rate] = null; } }
      if (this._lo[rate]) return this._lo[rate];
    }
    if (this.ctx) return this.ctx;
    if (this._off === undefined) { try { this._off = O ? new O(1, 1, 48000) : null; } catch (e) { this._off = null; } }
    return this._off;
  }
  // queue ids (lower prio number = sooner). Low tier keeps one take per one-shot to save memory and bytes.
  want(ids, boost = 0) {
    for (const id of ids) {
      const it = this.items[id]; if (!it || this.st[id]) continue;
      this.st[id] = 'queued';
      const files = this.tier === 'low' && !it.loop ? (it.files || []).slice(0, 1) : it.files || [];
      this.pend[id] = files.length; if (!files.length) { this.st[id] = 'missing'; continue; }
      files.forEach((f, i) => this.q.push({ id, f, p: (it.prio ?? 5) - boost + i * 0.01 }));
    }
    this.q.sort((a, b) => a.p - b.p);
    this.pump();
    return this.wait(ids);
  }
  wantPrio(max) { return this.want(this.ids().filter((id) => (this.items[id].prio ?? 5) <= max)); }
  wantAll() { return this.want(this.ids()); }
  wait(ids) { return Promise.all(ids.map((id) => this.items[id] ? (this.st[id] === 'ok' || this.st[id] === 'missing' ? 1 : new Promise((r) => { (this._w = this._w || {})[id] = [...(this._w[id] || []), r]; })) : 1)); }
  done(id) { const w = this._w && this._w[id]; if (w) { delete this._w[id]; w.forEach((r) => r()); } }
  pump() {
    while (this.active < this.max && this.q.length) {
      const job = this.q.shift(); this.active++;
      this.load(job).finally(() => { this.active--; this.pump(); });
    }
  }
  async load({ id, f, p }) {
    const it = this.items[id];
    try {
      const r = await fetch(this.base + f.src, { priority: p < 0 && (f.kb ?? 0) < 100 ? 'auto' : 'low' });
      if (!r.ok) throw new Error(r.status + ' ' + f.src);
      const ab = await r.arrayBuffer(); this.bytes += ab.byteLength;
      const ctx = this.dec(it.stream ? (this.tier === 'low' ? 24000 : 32000) : 0);
      if (!ctx) throw new Error('no decoder');
      const b = await new Promise((res, rej) => { const pr = ctx.decodeAudioData(ab, res, rej); if (pr && pr.catch) pr.catch(rej); });
      const e = { b, dur: f.dur || b.duration, pad: f.pad || 0, lead: 0 };
      if (it.loop) { // the loop window must fit: pad + dur <= length (a codec may shave a few ms at the end)
        e.pad = Math.min(e.pad, Math.max(0, (b.duration - e.dur) / 2)); e.dur = Math.min(e.dur, b.duration - e.pad);
      } else e.lead = leadIn(b);
      (this.buf[id] = this.buf[id] || []).push(e);
      this.st[id] = 'ok'; this.done(id); // the first take is enough to play
    } catch (err) {
      this.err[id] = String((err && err.message) || err);
    }
    if (--this.pend[id] <= 0 && this.st[id] !== 'ok') { this.st[id] = 'missing'; this.done(id); }
  }
  // a take for this hit: random, never the same twice in a row when there is a choice
  pick(id) {
    const a = this.buf[id]; if (!a || !a.length) return null;
    if (a.length === 1) return a[0];
    let i = Math.floor(Math.random() * a.length);
    if (i === this.rr[id]) i = (i + 1) % a.length;
    this.rr[id] = i; return a[i];
  }
  stat() {
    const n = this.ids().length; let ok = 0; let miss = 0; for (const id of this.ids()) { if (this.st[id] === 'ok') ok++; else if (this.st[id] === 'missing') miss++; }
    return { items: n, ok, missing: miss, queued: n - ok - miss, kb: Math.round(this.bytes / 1024), errors: { ...this.err } };
  }
}

// one-shots: skip what the codec put before the attack (MP3 priming, a stray millisecond of silence), max ~90 ms
function leadIn(b) {
  const d = b.getChannelData(0); const n = Math.min(d.length, Math.round(b.sampleRate * 0.09));
  let pk = 0; for (let i = 0; i < Math.min(d.length, b.sampleRate * 2); i++) pk = Math.max(pk, Math.abs(d[i]));
  const th = Math.max(1e-4, pk * 0.003); // -50 dB under the peak
  for (let i = 0; i < n; i++) if (Math.abs(d[i]) > th) return Math.max(0, i - Math.round(b.sampleRate * 0.002)) / b.sampleRate;
  return 0;
}
