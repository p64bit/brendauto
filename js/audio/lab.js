// LUMEN sound · sound-lab.html test bench (owner: G-sound). Drives the real engine without the 3D film.
import { SoundEngine, SOUND_DEFAULTS, VOICE_INFO, BUSES } from './engine.js';
import { SIGNALS, PANS, SIGNAL_INFO, stubSignals, chapterAt } from './signals.js';
import { renderScenario, encodeWav, toBase64, PREVIEW, pathOf } from './render.js';
import { UI_KINDS } from './ui.js';
import { SEGMENTS } from '../timeline.js';

const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, html = '') => { const e = document.createElement(tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (html) e.innerHTML = html; return e; };
const cfg = { ...SOUND_DEFAULTS };
const qs = new URLSearchParams(location.search);
let ctx = null; let E = null;
let p = 0; let target = 0; let lastP = 0; let auto = false; let ta = 4; let introV = 1; let introAnim = null;
const man = {};
const path = pathOf(PREVIEW.keys);
const COLORS = { rewind: '#c792ea', foam: '#f5f5f5', dwell: '#9aa0a6', jet: '#7fd6ff', water: '#4f8fd6', polisher: '#e8c27a', polisherLoad: '#b8862c', spray: '#8fe3b0', squeegee: '#4fb37f', applicator: '#2f8f5f', beads: '#a3e4ff', cure: '#ff9f6b', head: '#fff3b0', neon: '#ff6bb5' };

fetch('content/studio.json').then((r) => r.json()).then((j) => { if (j.sound) Object.assign(cfg, j.sound); showCfg(); }).catch(showCfg);

// ---------------------------------------------------------------- engine
async function start() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    ctx.resume();
    E = new SoundEngine(ctx, { cfg, tier: qs.get('tier') || 'high', seed: 1 });
    E.setOn(true); buildVoices(); $('#start').textContent = '■ Пауза'; $('#start').classList.remove('on');
    return;
  }
  if (ctx.state === 'running') { E.setOn(false); setTimeout(() => ctx.suspend(), 300); $('#start').textContent = '▶ Продолжить'; $('#start').classList.add('on'); }
  else { await ctx.resume(); E.setOn(true); E.prime(); $('#start').textContent = '■ Пауза'; $('#start').classList.remove('on'); }
}
$('#start').onclick = start;
$('#auto').onclick = () => { auto = !auto; $('#auto').classList.toggle('on', auto); $('#auto').textContent = 'Автопилот: ' + (auto ? 'вкл' : 'выкл'); if (auto) ta = Math.max(4, ta); };
$('#vol').oninput = (e) => { cfg.volume = +e.target.value; E?.setCfg({ volume: cfg.volume }); showCfg(); };
$('#intro').oninput = (e) => { introAnim = null; introV = +e.target.value; };
$('#replayIntro').onclick = () => { introAnim = { t: 0 }; introV = 0; E?.prime(); };

// ---------------------------------------------------------------- strip (p scrubber + signal curves)
const strip = $('#strip'); const sc = strip.getContext('2d');
const curves = {}; const NS = 800;
{ const o = {}; for (const k of SIGNALS) curves[k] = new Float32Array(NS + 1); for (let i = 0; i <= NS; i++) { stubSignals(i / NS, null, 1, o); for (const k of SIGNALS) curves[k][i] = o[k]; } }
function drawStrip() {
  const W = strip.width; const H = strip.height; sc.clearRect(0, 0, W, H);
  const ids = Object.keys(SEGMENTS); sc.font = '22px system-ui'; sc.textBaseline = 'top';
  ids.forEach((k, i) => { const [a, b] = SEGMENTS[k]; sc.fillStyle = i % 2 ? '#14171c' : '#181b21'; sc.fillRect(a * W, 0, (b - a) * W, H); sc.fillStyle = '#8a8d94'; sc.fillText(k, a * W + 8, 8); });
  for (const k of SIGNALS) {
    if (k === 'neon') continue; const c = curves[k]; sc.strokeStyle = COLORS[k] || '#fff'; sc.globalAlpha = 0.8; sc.lineWidth = 2.5; sc.beginPath();
    for (let i = 0; i <= NS; i++) { const x = (i / NS) * W; const y = H - 16 - c[i] * (H - 60); if (i) sc.lineTo(x, y); else sc.moveTo(x, y); }
    sc.stroke();
  }
  sc.globalAlpha = 1; sc.fillStyle = 'rgba(232,194,122,.18)'; sc.fillRect(target * W - 2, 0, 4, H);
  sc.fillStyle = '#e8c27a'; sc.fillRect(p * W - 1.5, 0, 3, H);
}
let drag = false;
const setFromX = (e) => { const r = strip.getBoundingClientRect(); target = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); auto && $('#auto').click(); };
strip.addEventListener('pointerdown', (e) => { drag = true; strip.setPointerCapture(e.pointerId); setFromX(e); });
strip.addEventListener('pointermove', (e) => { if (drag) setFromX(e); });
strip.addEventListener('pointerup', () => { drag = false; });
strip.addEventListener('wheel', (e) => { e.preventDefault(); if (auto) $('#auto').click(); target = Math.min(1, Math.max(0, target + e.deltaY * 0.00006)); }, { passive: false });

// ---------------------------------------------------------------- signals table
const rows = {};
{
  const tb = $('#sigs');
  const add = (k, info, isPan) => {
    const tr = h('tr'); const id = isPan ? 'pan_' + k : k;
    tr.innerHTML = `<td class="n" style="color:${COLORS[k] || '#ccc'}">${id}</td><td class="i">${info}</td><td><span class="src">stub</span></td><td style="width:24%"><div class="bar"><i></i></div></td><td><input type="checkbox" title="ручное значение"></td><td style="width:22%"><input type="range" min="${isPan ? -1 : 0}" max="1" step="0.01" value="0"></td>`;
    const [cb, rg] = tr.querySelectorAll('input');
    const upd = () => { if (cb.checked) man[id] = +rg.value; else delete man[id]; };
    cb.onchange = upd; rg.oninput = () => { cb.checked = true; upd(); };
    rows[id] = { src: tr.querySelector('.src'), bar: tr.querySelector('.bar i'), cb, rg, isPan };
    tb.appendChild(tr);
  };
  for (const k of SIGNALS) add(k, SIGNAL_INFO[k] || '', false);
  for (const k of PANS) add(k, 'панорама −L … +R', true);
}
$('#clearMan').onclick = () => { for (const k in man) delete man[k]; for (const r of Object.values(rows)) r.cb.checked = false; };
$('#stubs').onchange = (e) => { cfg.stubs = e.target.checked ? 'auto' : false; if (E) E.cfg.stubs = cfg.stubs; showCfg(); };
for (const [a, b] of [['#act', '#actO'], ['#sp', '#spO']]) $(a).addEventListener('input', (e) => { $(b).textContent = (+e.target.value).toFixed(2); });

// ---------------------------------------------------------------- mixer
{
  const box = $('#mix');
  for (const k of [...Object.values(BUSES), 'follow']) {
    const l = h('label', {}, k); const r = h('input', { type: 'range', min: 0, max: k === 'follow' ? 1 : 1.5, step: 0.01, value: cfg[k] }); const o = h('span', {}, (+cfg[k]).toFixed(2));
    r.oninput = () => { cfg[k] = +r.value; o.textContent = cfg[k].toFixed(2); E?.setCfg({ [k]: cfg[k] }); showCfg(); };
    r.dataset.k = k; box.append(l, r, o);
  }
}
const vrows = {};
function buildVoices() {
  const box = $('#voices'); box.innerHTML = '';
  for (const v of E.voices) {
    const d = h('div', { class: 'voice' }, `<span class="lv"></span><span class="nm">${v.id}<br><small>${VOICE_INFO[v.id] || ''}</small></span><button data-m>M</button><button data-s>S</button>`);
    d.querySelector('[data-m]').onclick = (e) => { E.mute[v.id] = !E.mute[v.id]; e.target.classList.toggle('on', E.mute[v.id]); };
    d.querySelector('[data-s]').onclick = (e) => { E.solo = E.solo === v.id ? null : v.id; box.querySelectorAll('[data-s]').forEach((b) => b.classList.remove('on')); if (E.solo) e.target.classList.add('on'); };
    vrows[v.id] = d.querySelector('.lv'); box.appendChild(d);
  }
}

// ---------------------------------------------------------------- ui + events
{
  const ub = $('#uiBtns');
  for (const k of UI_KINDS) { const b = h('button', {}, k); if (k === 'hover') b.onpointerenter = () => E?.playUI('hover'); else b.onclick = () => E?.playUI(k); ub.appendChild(b); }
  const eb = $('#evBtns'); const T = () => ctx.currentTime + 0.02;
  const ev = {
    'Свет (рубильник)': () => E.V.room.lightsOn(T()),
    'Фары вкл': () => E.V.head.on(T()), 'Фары выкл': () => E.V.head.off(T()),
    'Вжух вперёд': () => E.V.moves.whoosh(T(), 1, 2, 1), 'Вжух назад': () => E.V.moves.whoosh(T(), -1, 2, 1),
    'Удар финала': () => E.V.moves.hit(T()), 'Плевок струи': () => E.V.wash.sputter(T(), true),
    'Кассета (клац)': () => E.V.rewind.clunk(T(), true), 'Капля': () => E.V.drops.drip(T(), 900, 1.8, 0.1, 0, 0.04), 'Пшик': () => E.V.drops.spray(T(), 1, 0),
  };
  for (const [k, fn] of Object.entries(ev)) { const b = h('button', {}, k); b.onclick = () => { if (E) fn(); }; eb.appendChild(b); }
}

// ---------------------------------------------------------------- render
$('#render').onclick = async () => {
  const st = $('#rstat'); st.textContent = 'рендер…'; const t0 = performance.now();
  const r = await renderScenario({ cfg: { ...cfg }, onProgress: (x) => { st.textContent = `рендер… ${Math.round(x * 100)}%`; } });
  const wav = encodeWav(r.buffer); const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  st.textContent = `готово за ${((performance.now() - t0) / 1000).toFixed(1)} с · ${(wav.length / 1048576).toFixed(1)} МБ`;
  $('#rout').innerHTML = `<audio controls src="${url}"></audio><a download="lumen-preview.wav" href="${url}">скачать WAV</a>`;
};
// for tools/sound/render.js (Playwright)
window.__soundLab = {
  async render(opts = {}) {
    const t0 = performance.now(); const r = await renderScenario(opts); const wav = encodeWav(r.buffer);
    return { b64: toBase64(wav), trace: r.trace, buildMs: r.buildMs, ms: performance.now() - t0, sr: r.buffer.sampleRate, len: r.buffer.length };
  },
  get engine() { return E; },
};

// ---------------------------------------------------------------- config
function showCfg() { const o = {}; for (const k of Object.keys(SOUND_DEFAULTS)) o[k] = cfg[k]; $('#cfg').value = JSON.stringify({ sound: o }, null, 2); }
$('#applyCfg').onclick = () => { try { const j = JSON.parse($('#cfg').value); Object.assign(cfg, j.sound || j); E?.setCfg(cfg); $('#cfgS').textContent = 'применено'; document.querySelectorAll('#mix input').forEach((r) => { r.value = cfg[r.dataset.k]; }); } catch (e) { $('#cfgS').textContent = 'ошибка JSON: ' + e.message; } };
$('#copyCfg').onclick = () => { navigator.clipboard?.writeText($('#cfg').value); $('#cfgS').textContent = 'скопировано'; };

// ---------------------------------------------------------------- loop
const spec = $('#spec'); const pc = spec.getContext('2d'); let lastT = performance.now(); let n = 0;
function loop(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
  if (auto) { ta += dt; if (ta > PREVIEW.dur - 2) ta = 4; p = path(ta); target = p; } else p += (target - p) * (1 - Math.exp(-dt * 7));
  if (Math.abs(target - p) < 1e-5) p = target;
  const vel = (p - lastP) / Math.max(dt, 1e-3); lastP = p;
  if (introAnim) { introAnim.t += dt; introV = Math.min(1, introAnim.t / 3.6); $('#intro').value = introV; if (introV >= 1) introAnim = null; }
  if (E && ctx.state === 'running') {
    E.manual = Object.keys(man).length ? man : null;
    E.manualAct = $('#actMan').checked ? +$('#act').value : null; E.manualSpeed = $('#spMan').checked ? +$('#sp').value : null;
    E.update({ p, vel, S: null, dt, intro: introV });
    if ((n++ & 1) === 0) meters();
  }
  $('#pv').textContent = p.toFixed(3); $('#chv').textContent = chapterAt(p);
  drawStrip();
  requestAnimationFrame(loop);
}
function meters() {
  const L = E.levels();
  $('#rmsv').textContent = L.rms.toFixed(1); $('#pkv').textContent = L.peak.toFixed(1);
  $('#grv').textContent = (E.glue.reduction + E.lim.reduction).toFixed(1);
  $('#rmsm').style.width = Math.max(0, Math.min(100, (L.rms + 60) * 1.67)) + '%';
  $('#actv').textContent = E.frame.act.toFixed(2); $('#spv').textContent = E.frame.speed.toFixed(2);
  for (const [k, r] of Object.entries(rows)) {
    const v = E.sig[k] ?? 0; r.bar.style.width = (r.isPan ? Math.abs(v) * 100 : v * 100) + '%';
    if (!r.isPan) { const s = E.src[k] || '-'; r.src.textContent = s; r.src.className = 'src ' + s; }
    if (!r.cb.checked) r.rg.value = v;
  }
  for (const v of E.voices) vrows[v.id]?.classList.toggle('a', v.awake);
  const W = spec.width; const H = spec.height; const d = L.spectrum; pc.clearRect(0, 0, W, H);
  const hz = ctx.sampleRate / 2 / d.length; pc.fillStyle = '#7fd6ff';
  for (let x = 0; x < W; x++) { const f = 20 * Math.pow(1000, x / W); const i = Math.min(d.length - 1, Math.floor(f / hz)); const y = (d[i] / 255) * H; pc.fillRect(x, H - y, 1, y); }
  $('#stat').innerHTML = `ctx <b>${ctx.state}</b> · ${ctx.sampleRate} Гц · tier <b>${E.tier}</b> · сборка <b>${E.buildMs.toFixed(0)} мс</b> · базовая задержка <b>${((ctx.baseLatency || 0) * 1000).toFixed(0)} мс</b> · активных голосов <b>${E.voices.filter((v) => v.awake).length}</b>/${E.voices.length}`;
}
requestAnimationFrame(loop);
