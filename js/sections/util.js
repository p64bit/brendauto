// SITE SECTIONS · shared helpers (owner: H-site). No dependencies.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const params = new URLSearchParams(location.search);
export const QA = params.has('qa');
export const NB = '\u00A0';
export const esc = (s = '') => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n) => Math.round(+n || 0).toLocaleString('ru-RU').replace(/\s/g, NB);
export const money = (n) => `${fmt(n)}${NB}₽`;
export const roundTo = (n, step = 1) => Math.round(n / step) * step;
export function plural(n, forms) {
  const a = Math.abs(n) % 100; const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  return b === 1 ? forms[0] : forms[2];
}
// headline lines with mask reveal (same pattern as film chapter titles)
export const lines = (arr, accent) => (arr || []).map((t, i) => `<span class="line${i === accent ? ' line--accent' : ''}" style="--i:${i}"><span class="line__inner">${esc(t)}</span></span>`).join('');
// section header: eyebrow + masked title lines + lead
export const head = (d = {}, id = '', side = '') => `<div class="sec__head"><div class="sec__head-main">${d.eyebrow ? `<p class="eyebrow" data-rv>${esc(d.eyebrow)}</p>` : ''}<h2 class="sec__title" id="${id}" data-rv-lines>${lines(d.titleLines, d.accentLine)}</h2></div>${side || (d.text ? `<p class="sec__lead" data-rv style="--d:140">${esc(d.text)}</p>` : '')}</div>`;
export const goal = (name, p) => { try { window.lumenGoal?.(name, p); } catch (e) { /* noop */ } };

// ---------- images: ONLY external links from studio.json (round 2: the site ships without photos) ----------
// A slot is a URL string: Yandex Object Storage / any https direct link, or a Yandex Disk public link
// (https://disk.yandex.ru/i/<key>, https://disk.yandex.ru/d/<key>/<file.jpg>) resolved via the public API.
// Empty slot → nothing is rendered (the card has its own image-free layout). Broken link → the card falls back the same way.
const YD = /^https?:\/\/(disk\.yandex\.[a-z]+|yadi\.sk)\//i;
export const hasImg = (u) => typeof u === 'string' && /^(https?:)?\/\/[^\s]+$|^[\w./-]+\.(jpe?g|png|webp|avif)(\?\S*)?$/i.test(u.trim());
export function picture(url, { alt = '', cls = '' } = {}) {
  if (!hasImg(url)) return '';
  const u = url.trim();
  return `<span class="pic ${cls}"><img ${YD.test(u) ? 'data-yd' : 'data-src'}="${esc(u)}" alt="${esc(alt)}" decoding="async" referrerpolicy="no-referrer"></span>`;
}
const ydCache = new Map();
function ydHref(u) {
  if (!ydCache.has(u)) {
    const m = u.match(/^(https?:\/\/[^/]+\/d\/[^/?#]+)(\/[^?#]+)?/i);
    const key = m ? m[1] : u.split(/[?#]/)[0]; const path = m?.[2] ? `&path=${encodeURIComponent(decodeURIComponent(m[2]))}` : '';
    ydCache.set(u, fetch(`https://cloud-api.yandex.net/v1/disk/public/resources/download?public_key=${encodeURIComponent(key)}${path}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`yandex disk ${r.status}`)))).then((j) => j.href || Promise.reject(new Error('no href'))));
  }
  return ydCache.get(u);
}
function loadPic(img) {
  const pic = img.closest('.pic'); const host = img.closest('[data-media]');
  const fail = () => { pic?.remove(); if (host) { host.classList.remove('has-media'); host.classList.add('no-media'); } };
  img.addEventListener('load', () => pic?.classList.add('is-loaded'), { once: true });
  img.addEventListener('error', fail, { once: true });
  if (img.dataset.yd) ydHref(img.dataset.yd).then((h) => { img.src = h; }, fail); else img.src = img.dataset.src;
}
let picIO = null;
// lazy: start loading ~1.5 screens before the card is visible (QA: at once)
export function wirePictures(root = document) {
  const imgs = $$('.pic img:not([src])', root).filter((i) => !i.__lw); imgs.forEach((i) => { i.__lw = 1; });
  if (QA || !('IntersectionObserver' in window)) { imgs.forEach(loadPic); return; }
  picIO ||= new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { picIO.unobserve(e.target); loadPic(e.target); } }), { rootMargin: '150% 0px' });
  imgs.forEach((i) => picIO.observe(i));
}

// ---------- icons (stroke, 24 grid) ----------
const P = {
  check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5M12 14.2v2.2"/>',
  shield: '<path d="M12 3.2l7 2.8v5.6c0 4.4-3 7.7-7 9.2-4-1.5-7-4.8-7-9.2V6z"/><path d="M9 12.2l2.1 2.1L15.2 10"/>',
  camera: '<path d="M4 8.2h3.2l1.9-2.6h5.8l1.9 2.6H20V19H4z"/><circle cx="12" cy="13.2" r="3.4"/>',
  flask: '<path d="M9.5 3.5h5M10.5 3.5v5.8L5.3 18a2 2 0 0 0 1.7 3h10a2 2 0 0 0 1.7-3l-5.2-8.7V3.5"/><path d="M7.6 15h8.8"/>',
  lamp: '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  phone: '<path d="M6.6 3.8l2.6-.3 1.6 4.1-1.9 1.4a10.8 10.8 0 0 0 6.1 6.1l1.4-1.9 4.1 1.6-.3 2.6a2.4 2.4 0 0 1-2.6 2.1C10.3 19 5 13.7 4.5 6.4a2.4 2.4 0 0 1 2.1-2.6z"/>',
  tg: '<path d="M20.5 4.2L3.6 10.8c-.8.3-.8 1.4 0 1.7l4.2 1.4 1.6 5c.2.7 1.1.9 1.6.4l2.4-2.2 4.3 3.1c.6.4 1.4.1 1.6-.6l2.9-14.1c.2-.9-.7-1.6-1.7-1.3z"/><path d="M7.8 13.9l9.4-6.1-6.5 7.4"/>',
  wa: '<path d="M4.2 19.8l1.1-4A8.3 8.3 0 1 1 8.4 19l-4.2.8z"/><path d="M9.2 8.6c.2-.5.5-.6.9-.6h.5l.9 2.1-.7.9c.5 1.1 1.4 2 2.5 2.5l.9-.7 2.1.9v.5c0 .4-.1.7-.6.9-1.8.8-6.9-2.8-6.5-6.5z"/>',
  pin: '<path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.4"/>',
  route: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18h6.3a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7h6.3"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path d="M4 7l8 6 8-6"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  spark: '<path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9-1.9 5.6-1.9-5.6-5.6-1.9 5.6-1.9z"/>',
  metro: '<path d="M4 18.5h16M6.5 18.5L9.4 6.8 12 13l2.6-6.2 2.9 11.7"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  star: '<path class="fill" d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.5l-5.1 2.8 1.1-5.7-4.3-4 5.8-.7z"/>',
  drop: '<path d="M12 3.6c3.4 4.2 5.7 7.3 5.7 10.2a5.7 5.7 0 0 1-11.4 0c0-2.9 2.3-6 5.7-10.2z"/><path d="M9.4 14.6a2.7 2.7 0 0 0 2.4 2.4"/>',
  orbit: '<circle cx="12" cy="12" r="8.3"/><circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="1.2"/>',
  layers: '<path d="M12 4.2l8.2 4.1-8.2 4.1-8.2-4.1z"/><path d="M3.8 12.2l8.2 4.1 8.2-4.1M3.8 16l8.2 4.1 8.2-4.1"/>',
  seat: '<path d="M8.6 3.8h3.6a2 2 0 0 1 2 2.2l-.7 7.2H8.4L7 6.3a2.1 2.1 0 0 1 1.6-2.5z"/><path d="M6.4 13.2h9.9a2 2 0 0 1 2 2v1.4H7.4zM9 16.6l-.8 3.6M16 16.6l.8 3.6"/>',
};
export const icon = (n, cls = '') => `<svg class="ico${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[n] || ''}</svg>`;

// side-view car silhouettes for the class switch
const CARS = {
  sedan: { d: 'M2.5 16.5v-3.4l7.3-1.7 5.9-4.8h12.2l6.6 4.8 9.7 1.5c.8.1 1.3.8 1.3 1.6v2', w: [11.5, 36.5], r: 3.3 },
  crossover: { d: 'M2.5 16.5v-4.8l5.8-1.5 4.9-5.5h17.6l6.1 5 7.2 1.3c.8.2 1.4.9 1.4 1.7v3.8', w: [11.5, 36.5], r: 3.7 },
  suv: { d: 'M2.5 16.5V9.8l3.6-.8 3.3-5.6h27.2l3.2 5.6 4.2.7c.9.1 1.5.9 1.5 1.8v5', w: [11.5, 36.5], r: 4 },
};
export function carIcon(type) {
  if (type === 'moto') return '<svg class="car-ico" viewBox="0 0 48 22" aria-hidden="true" focusable="false"><circle cx="11" cy="16" r="4"/><circle cx="37" cy="16" r="4"/><path d="M11 16l8-9h8l6 9h4L31 5h-4m-8 2-5-2h-5m2 11h13l4-5"/></svg>';
  const c = CARS[type] || CARS.sedan;
  const [a, b] = c.w; const r = c.r;
  return `<svg class="car-ico" viewBox="0 0 48 22" aria-hidden="true" focusable="false"><path d="${c.d}"/><path d="M2.5 16.5h${(a - r - 2.5).toFixed(1)}M${(a + r).toFixed(1)} 16.5H${(b - r).toFixed(1)}M${(b + r).toFixed(1)} 16.5H46"/><circle cx="${a}" cy="16.5" r="${r}"/><circle cx="${b}" cy="16.5" r="${r}"/></svg>`;
}

// ---------- shared state: car class (prices ↔ calculator ↔ booking) ----------
export const state = { cls: 0 };
const subs = new Set();
export const onCls = (f) => { subs.add(f); };
export function setCls(i) { if (i === state.cls) return; state.cls = i; subs.forEach((f) => f(i)); }

// price of a calculator reference: "wash", "polish:deep", "ppf:risk"
export function refPrice(cfg, ref, c) {
  const [id, v] = String(ref).split(':');
  const o = (cfg.calc?.options || []).find((x) => x.id === id); if (!o) return null;
  if (o.zones) { const pr = (cfg.calc.presets || []).find((p) => p.id === v); return pr ? pr.price[c] : null; }
  if (o.variants) { const vv = o.variants.find((x) => x.id === v) || o.variants[0]; return vv?.price?.[c] ?? null; }
  return o.price?.[c] ?? null;
}
export function separatePrice(cfg, refs, c) {
  if (!refs?.length) return null;
  let s = 0; for (const r of refs) { const p = refPrice(cfg, r, c); if (p == null) return null; s += p; }
  return s;
}

// animated number (count-up): respects reduced motion
export function tweenNum(el, to, { gsap, reduced } = {}, f = money) {
  const from = parseFloat(el.dataset.v);
  el.dataset.v = to;
  if (reduced || !gsap || Number.isNaN(from) || from === to) { el.textContent = f(to); return; }
  const o = { v: from };
  gsap.killTweensOf(el.__o || {}); el.__o = o;
  gsap.to(o, { v: to, duration: 0.7, ease: 'power3.out', onUpdate: () => { el.textContent = f(roundTo(o.v, 100)); }, onComplete: () => { el.textContent = f(to); } });
}

// booking prefill bus
export const book = (detail) => document.dispatchEvent(new CustomEvent('lumen:book', { detail }));
