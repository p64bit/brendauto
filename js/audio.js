// LUMEN sound (owner: G-sound): public API used by main.js and sections:
//   const sound = new Sound();  await sound.enable() -> bool;  sound.disable();
//   sound.ui(kind?)  kind: 'hover' | 'click' | 'toggle' | 'success' (no argument = inferred from the DOM event);
//   sound.update(p, vel, S, dt)  every frame (S = stage.state, may be undefined before WebGL / without it);
//   the frame player reports the film position either as S.film = { frame, fps } or with sound.frame(frame, fps).
// Round 2: the score is made of files (assets/audio/manifest.json + cues.json, prepared by tools/sound/check.py) played by
// js/audio/sampler.js; a missing file is silence. studio.json sound.synth = true (or ?sfx=synth) brings back the round-1
// procedural score (js/audio/engine.js, loaded only then). The first real gesture starts music;
// film cues still wait until the film is revealed.
// Mobile: iOS unlock inside the gesture (resume + silent buffer, audioSession "playback" so the ring/silent switch does not
// mute a sound the visitor asked for; iOS < 17: silent <audio> loop for the same effect), re-arm after an interruption
// (call, Siri, app switch), pause while the tab is hidden, no hover ticks on touch screens.
import { SampleEngine, SOUND_DEFAULTS, openingAudio } from './audio/sampler.js?v=tap2';
import { Bank } from './audio/samples.js';
import { CueSheet } from './audio/cuesheet.js';

const HOVER = new Set(['pointerenter', 'pointerover', 'mouseenter', 'mouseover', 'focus', 'focusin']);
const KINDS = new Set(['hover', 'click', 'toggle-on', 'toggle-off', 'success']);
// events that count as user activation for audio: mouse = pointerdown, touch = pointerup / touchend, plus click / keys
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
const FIRST_GESTURES = ['click', 'touchend', 'keydown'];
const ACTIVITY = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'touchmove', 'click'];
const IDLE_DEFAULT_MS = 60000;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// 0.5 s of 8-bit silence as a data URI (iOS < 17 only: a playing media element switches the page to the playback category)
function silentWav() {
  const n = 4000; const b = new Uint8Array(44 + n); const v = new DataView(b.buffer);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
  b.fill(128, 44); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return 'data:audio/wav;base64,' + btoa(s);
}

export class Sound {
  constructor({ musicUrl = null, musicCompactUrl = null, openingAudioElement = null, holdOpening = false } = {}) {
    this.on = false; this.ctx = null; this.E = null; this.busy = null; this.pending = null; this.pre = null; this.n = 0;
    this.intent = 0;
    this.musicUrl = musicUrl; this.musicCompactUrl = musicCompactUrl; this.music = null; this.noStreamMusic = false;
    this.musicBlocked = false; this.pendingAutomatic = false;
    this.openingHeld = holdOpening; this.userMuted = true; this.awaitingGesture = true;
    this.last = { p: 0, vel: 0, S: null, dt: 1 / 60, intro: 1 };
    this.cfg = { ...SOUND_DEFAULTS };
    const q = (this.q = new URLSearchParams(location.search));
    this.qa = q.has('qa');
    if (openingAudioElement) this.useMusicElement(openingAudioElement);
    this.idleMs = Math.max(500, Number(q.get('idleMs')) || IDLE_DEFAULT_MS);
    this.musicIdle = false; this.idleT = 0; this.lastActAt = Date.now(); this.lastTouch = 0;
    this.touch = matchMedia('(hover: none)').matches;
    const coarse = matchMedia('(pointer: coarse)').matches;
    this.tier = q.get('sfxtier') || (coarse || (navigator.hardwareConcurrency || 8) <= 4 ? 'low' : 'high');
    this.ready = fetch('content/studio.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && j.sound && typeof j.sound === 'object') Object.assign(this.cfg, j.sound);
        this.filmMode = (j && j.film && j.film.mode) || null;
      })
      .catch(() => {})
      .then(() => {
        if (!q.has('idleMs') && Number.isFinite(this.cfg.musicIdleMs) && this.cfg.musicIdleMs >= 500) this.idleMs = this.cfg.musicIdleMs;
        if (q.get('sfxstub') === '0') this.cfg.stubs = false;
        const x = q.get('sfx'); if (x === 'synth') this.cfg.synth = true; else if (x === 'samples') this.cfg.synth = false;
        if (q.get('sfxmode')) this.cfg.mode = q.get('sfxmode');
      });
    document.addEventListener('visibilitychange', () => this.vis());
    window.addEventListener('pagehide', () => this.vis(true));
    window.addEventListener('pageshow', (e) => { if (e.persisted) this.vis(); });
    ACTIVITY.forEach((k) => window.addEventListener(k, () => this.touchActivity(), { capture: true, passive: true }));
    this.arm();
    if (window.studioAudioEntry?.take() && !this.qa) void this.enable(true);
    this.ready.then(() => {
      if (this.music && !this.canStreamMusic()) {
        this.music.audio.pause();
        this.music = null;
        this.mark(false);
      }
      return this.autoEnable();
    });
    const b = this.btn(); // intent: hovering / focusing the toggle starts preparing the score
    if (b) for (const k of ['pointerenter', 'focus', 'touchstart']) b.addEventListener(k, () => this.prebuild(), { once: true, passive: true });
    if (q.has('debug')) window.__lumenSound = this;
  }

  autoEnable() {
    if (!this.qa && !document.hidden && !this.on && !this.userMuted) return this.enable(true, true);
  }

  releaseOpening(inGesture = false) {
    if (!this.openingHeld) return;
    this.openingHeld = false;
    if (this.qa || this.userMuted) return;
    if (!document.hidden) {
      this.playMusic()?.then(result => {
        if (result === 'blocked' && !this.userMuted && this.musicBlocked && this.ctx?.state === 'running') this.fallbackMusic();
      });
    }
    if (!this.on || !this.E) {
      const enabled = inGesture ? this.enable(true) : this.autoEnable();
      Promise.resolve(enabled).then(() => this.ui('click'));
      return;
    }
    this.routeMusic();
    this.E.setOn(true);
    this.mark(true);
    this.lastActAt = Date.now();
    this.scheduleIdle(this.idleMs);
    this.E.update({ ...this.last, film: this.filmF || null, intro: 0 });
    this.ui('click');
  }

  enable(silent = false, automatic = false) {
    if (!automatic) { this.userMuted = false; this.awaitingGesture = false; }
    if (this.on && this.ctx?.state === 'running' && !this.musicBlocked) {
      if (!automatic && this.music?.audio.paused) this.playMusic();
      return Promise.resolve(true);
    }
    if (this.pending && (automatic || !this.pendingAutomatic)) {
      if (!automatic) this.kick();
      return this.pending;
    }
    const id = ++this.intent;
    this.pendingAutomatic = automatic;
    const pending = this.start(silent, id, automatic).finally(() => {
      if (this.pending === pending) { this.pending = null; this.pendingAutomatic = false; }
    });
    return (this.pending = pending);
  }

  disable() {
    this.userMuted = true;
    this.awaitingGesture = false;
    this.music?.audio.pause();
    this.intent++; this.pending = null; this.pendingAutomatic = false;
    this.on = false;
    this.mark(false);
    clearTimeout(this.idleT); this.setMusicIdle(false);
    if (this.E) { if (!this.openingHeld) this.E.playUI('toggle-off'); this.E.setOn(false); }
    clearTimeout(this.sleepT);
    this.sleepT = setTimeout(() => {
      if (this.on) return;
      if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {});
      this.music?.audio.pause();
      this.tagStop(); this.session('auto');
    }, 900);
  }

  ui(kind) {
    if (!this.on || !this.E || this.openingHeld) return;
    const ev = window.event;
    if (!kind) kind = ev && HOVER.has(ev.type) ? 'hover' : 'click';
    // phones: pointerenter fires right before the tap -> no hover tick, the click tick is enough
    if (kind === 'hover' && (this.touch || (ev && ev.pointerType && ev.pointerType !== 'mouse' && ev.pointerType !== 'pen'))) return;
    if (kind === 'toggle') kind = this.on ? 'toggle-on' : 'toggle-off';
    if (kind === 'click') {
      const time = performance.now();
      if (time - (this.lastClickAt ?? -Infinity) < 50) return;
      this.lastClickAt = time;
    }
    this.E.playUI(KINDS.has(kind) ? kind : 'click');
  }

  update(p, vel, S, dt) {
    const l = this.last;
    l.p = p; l.vel = vel; l.S = S; l.dt = dt;
    if (!this.on || !this.E || this.openingHeld) return;
    l.film = this.filmF || null;
    l.intro = this.intro(S);
    this.E.update(l);
    if ((this.n++ & (this.tier === 'low' ? 3 : 1)) === 0) this.bars();
  }

  // film position from the frame player (alternative to S.film): frame = absolute film frame (float), fps = its rate
  frame(frame, fps) { if (Number.isFinite(frame)) this.filmF = { frame, fps }; else this.filmF = null; }

  // ---------------------------------------------------------------- internals
  async start(silent, intent, automatic) {
    const play = this.playMusic();
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return false;
    try {
      if (automatic && navigator.getAutoplayPolicy?.('audiocontext') === 'disallowed') return false;
      this.session('playback');
      if (!this.ctx) {
        this.ctx = new C({ latencyHint: 'interactive' });
        this.ctx.onstatechange = () => this.state();
      }
      const ctx = this.ctx;
      const resumed = ctx.state === 'running' ? Promise.resolve() : ctx.resume(); // inside the gesture
      if (!automatic) { this.unlock(); this.tagPlay(); }
      // A suspended browser may resolve resume() only at a later gesture. Audio
      // waits independently of the film, and a new intent supersedes this one.
      await resumed;
      if (intent !== this.intent || ctx.state !== 'running') return false;
      // Some engines permit Web Audio but still deny media-element autoplay.
      play?.then(result => {
        if (result === 'blocked' && intent === this.intent && ctx.state === 'running') this.fallbackMusic();
      });
      clearTimeout(this.sleepT);
      if (!this.busy) this.busy = this.ready.then(() => this.build()).catch((error) => { this.busy = null; throw error; });
      await this.busy;
      if (intent !== this.intent || ctx.state !== 'running') return false;
      this.on = true;
      if (!this.openingHeld) this.routeMusic();
      this.lastActAt = Date.now();
      this.E.cfg.stubs = this.cfg.stubs;
      if (!this.openingHeld) { this.E.setOn(true); if (!silent) this.E.playUI('toggle-on'); }
      if (this.videoReady && this.E instanceof SampleEngine) {
        openingAudio(this.bankOf(), this.cfg.ambient, true, !this.canStreamMusic());
      }
      this.setMusicIdle(false);
      if (!this.openingHeld) {
        this.scheduleIdle(this.idleMs);
        this.E.update({ ...this.last, film: this.filmF || null, intro: this.intro(this.last.S) });
      }
      if (!this.openingHeld || this.directlyPlaying()) this.mark(true);
      return true;
    } catch (e) {
      console.warn('[lumen] sound', e);
      return false;
    }
  }
  // Warm only the opening sounds. Later samples are queued near their cues.
  prebuild() {
    if (this.pre || this.E || this.qa) return this.pre;
    this.pre = this.ready.then(() => (this.cfg.synth ? this.prebuildSynth() : this.preload()));
    return this.pre;
  }
  async preload() {
    this.videoReady = true;
    if (this.preLoadP) return this.preLoadP;
    this.preLoadP = (async () => {
      await this.ready;
      if (this.qa || this.userMuted || (navigator.connection?.saveData && !this.on)) return null;
      if (this.cfg.synth) return this.prebuildSynth();
      const bank = this.bankOf();
      await bank.ready;
      await Promise.all([openingAudio(bank, this.cfg.ambient, true, !this.canStreamMusic()), this.cuesOf()]);
      return null;
    })();
    return this.preLoadP;
  }
  bankOf() { return this.bank || (this.bank = new Bank({ tier: this.tier, concurrency: 2 })); }
  async useFrameCues(url) {
    await this.ready;
    if (this.cfg.cues === url) return;
    this.cfg.cues = url; this.cues = null; this.pre = null; this.preLoadP = null; this.filmMode = 'frames';
    if (this.E instanceof SampleEngine) {
      const cues = await this.cuesOf();
      this.E.sheet = cues ? new CueSheet(cues) : null;
      this.E.filmMode = 'frames'; this.E.needPrime = true;
    }
  }
  cuesOf() {
    if (!this.cues) this.cues = fetch(this.cfg.cues || 'assets/audio/cues.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return this.cues;
  }
  prefetch() { return this.preload(); }
  // buffers on a stand-alone 48 kHz "context" (AudioBuffer is context-free), in idle slices: the first tap is instant
  async prebuildSynth() {
    const { makeBuffersAsync } = await import('./audio/engine.js');
    let fake = null;
    try {
      if (typeof AudioBuffer === 'function') {
        new AudioBuffer({ length: 1, sampleRate: 48000 }); // eslint-disable-line no-new
        fake = { sampleRate: 48000, createBuffer: (c, n, sr) => new AudioBuffer({ numberOfChannels: c, length: n, sampleRate: sr }) };
      }
    } catch (e) { fake = null; }
    if (!fake) return null; // old Safari: built at the first tap instead
    const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 200);
    return new Promise((res) => idle(() => makeBuffersAsync(fake, this.tier, 8).then(res, () => res(null))));
  }
  async build() {
    if (this.E) return;
    if (this.cfg.synth) {
      const { SoundEngine, makeBuffersAsync } = await import('./audio/engine.js');
      const B = (this.pre && (await this.pre)) || (await makeBuffersAsync(this.ctx, this.tier, 10));
      this.E = new SoundEngine(this.ctx, { cfg: this.cfg, tier: this.tier, seed: 1, B });
      return;
    }
    const bank = this.bankOf();
    const sheet = this.cuesOf();
    let [, cues] = await Promise.all([bank.ready, sheet]);
    if (sheet !== this.cues) cues = await this.cuesOf();
    bank.use(this.ctx);
    openingAudio(bank, this.cfg.ambient, !!this.videoReady, !this.canStreamMusic());
    this.E = new SampleEngine(this.ctx, { cfg: this.cfg, tier: this.tier, bank, cues, filmMode: this.filmMode });
  }
  canStreamMusic() {
    return this.musicUrl && !this.noStreamMusic && this.cfg.ambient === 'ambient'
      && !this.cfg.synth && this.q.get('sfx') !== 'synth';
  }
  directlyPlaying() {
    return !!(this.music && !this.music.source && !this.music.audio.paused && !this.userMuted);
  }
  useMusicElement(audio) {
    const music = this.music = { audio, source: null, gain: null };
    const reflect = () => { if (this.music === music && !music.source) this.mark(this.directlyPlaying()); };
    audio.addEventListener('playing', reflect);
    audio.addEventListener('pause', reflect);
    audio.addEventListener('error', () => this.fallbackMusic(audio), { once: true });
    reflect();
  }
  routeMusic() {
    const music = this.music;
    if (!music || music.source || !(this.E instanceof SampleEngine)) return;
    try {
      const gain = this.ctx.createGain();
      this.E.setMusicInput(gain);
      music.source = this.ctx.createMediaElementSource(music.audio);
      music.source.connect(gain);
      music.gain = gain;
      music.audio.volume = 1; // The mixer now owns the level.
    } catch { this.fallbackMusic(music.audio); }
  }
  playMusic() {
    if (this.userMuted || document.hidden || !this.canStreamMusic()) return;
    if (!this.music) {
      try {
        const audio = new Audio();
        audio.preload = 'none'; audio.loop = true; audio.disableRemotePlayback = true;
        audio.src = this.musicCompactUrl && audio.canPlayType('audio/webm; codecs="opus"')
          ? this.musicCompactUrl : this.musicUrl;
        audio.volume = 0.13;
        this.useMusicElement(audio);
      } catch (e) { this.fallbackMusic(); return; }
    }
    const music = this.music;
    const audio = music.audio;
    if (!audio.paused && music.play) return music.play;
    const play = audio.play().then(() => {
      if (music.play === play) this.musicBlocked = false;
      return 'playing';
    }, (e) => {
      if (e?.name === 'NotAllowedError') {
        if (music.play === play) {
          if (!this.musicBlocked) console.info('[LUMEN] Браузер не разрешил запуск музыки без нажатия (NotAllowedError).');
          this.musicBlocked = true;
        }
        return 'blocked';
      }
      if (e?.name !== 'AbortError' && music.play === play) this.fallbackMusic(audio);
      return 'unavailable';
    });
    return (music.play = play);
  }
  fallbackMusic(audio = this.music?.audio) {
    if (audio && audio !== this.music?.audio) return;
    this.noStreamMusic = true; this.musicBlocked = false;
    if (this.music) {
      this.music.audio.pause();
      this.music.source?.disconnect();
      this.music = null;
    }
    if (this.E instanceof SampleEngine) {
      this.E.setMusicInput(null);
    }
    if ((this.on || this.pending) && !this.cfg.synth) {
      const bank = this.bankOf();
      void bank.ready.then(() => openingAudio(bank, this.cfg.ambient, true, true));
    }
  }
  intro(S) {
    if (S && typeof S.intro === 'number') return S.intro;
    return document.body.classList.contains('is-ready') ? 1 : 0;
  }
  kick() { // inside a gesture: resume + unlock
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    this.unlock(); this.tagPlay(); this.playMusic();
  }
  unlock() { // iOS: a silent buffer started inside the gesture unlocks output
    try { const b = this.ctx.createBuffer(1, 1, this.ctx.sampleRate); const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.ctx.destination); s.start(0); } catch (e) { /* ignore */ }
  }
  session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) { /* iOS 17+ only */ } }
  tagPlay() {
    if (!IOS || navigator.audioSession) return;
    try {
      if (!this.tag) {
        const a = document.createElement('audio');
        a.src = silentWav(); a.loop = true; a.preload = 'auto'; a.disableRemotePlayback = true;
        a.setAttribute('playsinline', ''); a.setAttribute('x-webkit-airplay', 'deny'); this.tag = a;
      }
      const pr = this.tag.play(); if (pr && pr.catch) pr.catch(() => {});
    } catch (e) { /* ignore */ }
  }
  tagStop() { try { if (this.tag) this.tag.pause(); } catch (e) { /* ignore */ } }
  setMusicIdle(idle) {
    const next = !!idle;
    this.musicIdle = next;
    this.E?.setMusicIdle?.(next);
  }
  scheduleIdle(delay = this.idleMs) {
    clearTimeout(this.idleT);
    if (!this.on || this.openingHeld) return;
    this.idleT = setTimeout(() => {
      if (this.on && !document.hidden) this.setMusicIdle(true);
    }, Math.max(100, delay));
  }
  touchActivity() {
    this.lastActAt = Date.now();
    if (!this.on) return;
    const t = performance.now();
    if (!this.musicIdle && t - this.lastTouch < 250) return;
    this.lastTouch = t;
    if (this.musicIdle) this.setMusicIdle(false);
    this.scheduleIdle(this.idleMs);
  }
  vis(hide = false) {
    if (hide || document.hidden) { clearTimeout(this.idleT); this.ctx?.suspend().catch(() => {}); this.music?.audio.pause(); this.tagStop(); return; }
    if (!this.on) { void this.autoEnable(); return; }
    const elapsed = Date.now() - this.lastActAt;
    if (elapsed >= this.idleMs) {
      this.setMusicIdle(true);
    } else {
      this.setMusicIdle(false);
      this.scheduleIdle(this.idleMs - elapsed);
    }
    this.E?.prime(); this.tagPlay(); this.playMusic();
    this.ctx.resume().catch(() => {}).then(() => this.state());
  }
  // iOS: a phone call / Siri / app switch leaves the context "interrupted" (or suspended) until the next gesture
  state() {
    const s = this.ctx?.state;
    if (this.on && !document.hidden && s && s !== 'running' && s !== 'closed') this.rearm();
  }
  rearm() {
    if (this.rearmed) return; this.rearmed = true;
    const off = () => { this.rearmed = false; GESTURES.forEach((k) => window.removeEventListener(k, go, true)); };
    const go = () => {
      if (!this.on) return off();
      this.kick();
      this.ctx.resume().then(() => { if (this.ctx.state === 'running') { this.E?.prime(); off(); } }, () => {});
    };
    GESTURES.forEach((k) => window.addEventListener(k, go, true));
  }
  btn() { return document.getElementById('soundToggle'); }
  mark(on) {
    const b = this.btn(); if (!b) return;
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук');
    if (!on) b.classList.remove('is-live');
  }
  bars() { // audio-reactive equalizer in the header button
    const b = this.btn(); if (!b || !this.E) return;
    const { bands } = this.E.levels();
    for (let i = 0; i < 4; i++) b.style.setProperty('--snd-' + (i + 1), Math.min(1, bands[i] * 1.6).toFixed(3));
    if (!b.classList.contains('is-live')) b.classList.add('is-live');
  }
  // Browser activation must be used synchronously inside a real gesture.
  arm() {
    if (this.qa || this.armed || (!this.awaitingGesture && this.userMuted)) return;
    this.armed = true;
    const go = (e) => {
      if ((this.on && !this.musicBlocked) || (!this.awaitingGesture && this.userMuted)) return off();
      if (!e.isTrusted || document.hidden || e.target?.closest?.('#soundToggle')) return;
      if (e.type === 'click' && e.button !== 0) return;
      if (e.type === 'keydown' && (e.repeat || e.altKey || e.ctrlKey || e.metaKey ||
          ['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key))) return;
      this.enable(true).then((ok) => { if (ok && !this.musicBlocked) off(); });
    };
    const off = () => { this.armed = false; FIRST_GESTURES.forEach((k) => window.removeEventListener(k, go, true)); };
    FIRST_GESTURES.forEach((k) => window.addEventListener(k, go, true));
  }
}
