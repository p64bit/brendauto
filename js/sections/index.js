// SITE SECTIONS below the film (owner: Agent H · site). Called once after content/studio.json is applied.
// api = { gsap, scrollToY(y), sound, reduced, lenis() }
import { $, $$, esc, QA, params, icon, goal, book, wirePictures } from './util.js';
import { renderPrograms, renderWorks, renderReviews } from './studio.js';
import { renderFaq } from './faq.js';
import { renderCalc } from './calc.js?v=tap-calc-2';
import { renderCompare } from './compare.js';
import { initContacts, initFooter } from './contacts.js';

const RENDER = { programs: renderPrograms, faq: renderFaq, calc: renderCalc, compare: renderCompare, works: renderWorks, reviews: renderReviews };

export function initSections(cfg, api) {
  window.__lumenCfg = cfg;
  const on = (k) => cfg.sections?.[k] !== false;
  const revealOn = !api.reduced && !QA && 'IntersectionObserver' in window;
  document.documentElement.classList.toggle('rv-on', revealOn);
  initGoals(cfg);
  for (const [k, fn] of Object.entries(RENDER)) {
    const el = document.getElementById(k); if (!el) continue;
    if (!on(k)) { el.remove(); continue; }
    try { fn(el, cfg, api); } catch (e) { console.error(`[lumen] section ${k}`, e); el.remove(); }
  }
  ['booking','why','steps'].forEach(k=>document.getElementById(k)?.remove());
  initContacts(cfg, api, on('map'));
  initContactsTitle();
  initFooter(cfg);
  initNav(cfg, api);
  retargetCtas(on('booking') && document.getElementById('booking'));
  initDelegation(cfg);
  initMobileCta();
  initCookies(cfg, on('cookies'));
  initSeo(cfg, on('faq'));
  initReveal(revealOn);
  wirePictures(); // external photo slots only (studio.json); empty → image-free cards
}

function initContactsTitle() {
  const t = $('#afterTitle');
  if (t && !t.querySelector('.line')) t.innerHTML = `<span class="line"><span class="line__inner">${esc(t.textContent)}</span></span>`;
}

// ---------- header: nav from config, active item, solid background after the film, mobile menu ----------
function initNav(cfg, api) {
  const items = (cfg.nav || []).filter((n) => n.href && document.querySelector(n.href));
  const link = (n, cls = '') => `<a href="${esc(n.href)}" data-nav="${esc(n.href.slice(1))}"${cls ? ` class="${cls}"` : ''}>${esc(n.label)}</a>`;
  const nav = $('.site-header .nav');
  if (nav && items.length) nav.innerHTML = items.map((n) => link(n)).join('');
  const menu = $('#menu'); const tog = $('#menuToggle'); const c = cfg.contacts || {};
  if (menu && tog) {
    const bookHref = '#contacts';
    menu.innerHTML = `<nav class="menu__nav" aria-label="Меню">${items.map((n, i) => `<a href="${esc(n.href)}" style="--i:${i}"><span>${String(i + 1).padStart(2, '0')}</span>${esc(n.label)}</a>`).join('')}</nav>
      <div class="menu__foot">${c.phone ? `<a class="menu__phone" href="${esc(c.phoneHref || '#')}" data-goal="phone_click">${esc(c.phone)}</a>` : ''}<p>${esc(c.hours || '')}</p><a class="btn btn--primary" href="${bookHref}" data-cta="menu"><span class="btn__label">Записаться</span></a></div>`;
    let open = false; let t = 0;
    const set = (v) => {
      if (v === open) return; open = v; clearTimeout(t);
      tog.setAttribute('aria-expanded', String(v)); tog.setAttribute('aria-label', v ? 'Закрыть меню' : 'Открыть меню');
      document.body.classList.toggle('menu-open', v);
      const L = api.lenis?.();
      if (v) { menu.hidden = false; L?.stop(); requestAnimationFrame(() => requestAnimationFrame(() => menu.classList.add('is-open'))); setTimeout(() => $('a', menu)?.focus({ preventScroll: true }), 250); }
      else { menu.classList.remove('is-open'); L?.start(); t = setTimeout(() => { menu.hidden = true; }, api.reduced ? 0 : 520); }
      api.sound?.ui?.();
    };
    tog.addEventListener('click', () => set(!open));
    menu.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); }); // closes (and restarts Lenis) before main.js scrolls
    document.addEventListener('keydown', (e) => {
      if (!open) return;
      if (e.key === 'Escape') { set(false); tog.focus(); }
      if (e.key === 'Tab') { const f = [tog, ...$$('a,button', menu)]; const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
    });
    matchMedia('(min-width: 1181px)').addEventListener?.('change', (m) => { if (m.matches) set(false); });
  }
  // active section
  const links = $$('.site-header .nav a, #menu .menu__nav a');
  const targets = items.map((n) => document.querySelector(n.href)).filter(Boolean);
  if ('IntersectionObserver' in window && targets.length) {
    const vis = new Map();
    const io = new IntersectionObserver((ents) => {
      ents.forEach((en) => vis.set(en.target, en.isIntersecting));
      const cur = targets.filter((t) => vis.get(t)).pop();
      links.forEach((a) => { const act = !!cur && a.getAttribute('href') === `#${cur.id}`; a.classList.toggle('is-active', act); if (act) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current'); });
    }, { rootMargin: '-42% 0px -52% 0px' });
    targets.forEach((t) => io.observe(t));
  }
  // solid header once the film is over
  const film = $('#film'); const body = document.body; let end = 0; let raf = 0;
  const measure = () => { end = film ? film.offsetTop + film.offsetHeight - 80 : 0; };
  const upd = () => { raf = 0; body.classList.toggle('h-solid', window.scrollY > end); };
  measure(); upd();
  window.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(upd); }, { passive: true });
  window.addEventListener('resize', () => { measure(); upd(); });
}

function retargetCtas(hasBooking) {
  if (!hasBooking) return;
  $$('a[href="#contacts"][data-cta], #mobileCta a.btn--primary').forEach((a) => a.setAttribute('href', '#booking'));
}

// ---------- analytics goals: data-goal / auto goals → Yandex Metrika (if analytics.ym + consent) ----------
function initGoals(cfg) {
  const ym = cfg.analytics?.ym;
  window.__goals = [];
  window.lumenGoal = (name, p) => {
    window.__goals.push(name);
    if (ym && typeof window.ym === 'function') window.ym(+ym || ym, 'reachGoal', name, p);
    if (params.has('debug') || QA) console.info('[goal]', name, p || '');
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('a,button'); if (!el) return;
    const href = el.getAttribute('href') || '';
    const g = el.dataset.goal || (el.dataset.cta && `cta_${el.dataset.cta}`) || (href.startsWith('tel:') && 'phone_click') || (/t\.me\//.test(href) && 'tg_click') || (/wa\.me\//.test(href) && 'wa_click') || (href.startsWith('mailto:') && 'mail_click');
    if (g) goal(g);
  });
}

function initDelegation(cfg) {
  document.addEventListener('click', (e) => {
    const bk = e.target.closest('[data-book]');
    if (bk) book({ service: bk.dataset.book });
    const pk = e.target.closest('[data-pkg]');
    if (pk) { const p = (cfg.prices?.packages || []).find((x) => x.id === pk.dataset.pkg); document.dispatchEvent(new CustomEvent('lumen:calc', { detail: { refs: p?.calc } })); }
  });
}

// mobile CTA bar steps aside where the page already has its own CTA (calculator bar, booking form)
function initMobileCta() {
  if (!('IntersectionObserver' in window)) return;
  const set = new Set();
  const io = new IntersectionObserver((ents) => {
    ents.forEach((en) => (en.isIntersecting ? set.add(en.target) : set.delete(en.target)));
    document.body.classList.toggle('cta-hide', set.size > 0);
  }, { rootMargin: '0px 0px -30% 0px' });
  ['#calc .calc', '#booking .bk__card', '#footer'].forEach((s) => { const n = $(s); if (n) io.observe(n); });
}

// ---------- cookie notice + Metrika ----------
function loadYm(id) {
  if (window.ym) return;
  /* eslint-disable */
  (function (m, e, t, r, i, k, a) { m[i] = m[i] || function () { (m[i].a = m[i].a || []).push(arguments); }; m[i].l = 1 * new Date(); k = e.createElement(t); a = e.getElementsByTagName(t)[0]; k.async = 1; k.src = r; a.parentNode.insertBefore(k, a); })(window, document, 'script', 'https://mc.yandex.ru/metrika/tag.js', 'ym');
  window.ym(+id || id, 'init', { clickmap: true, trackLinks: true, accurateTrackBounce: true, webvisor: false });
}
function initCookies(cfg, enabled) {
  const KEY = 'lumen-consent'; const A = cfg.analytics || {};
  let st = null; try { st = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  if (A.ym && (A.requireConsent === false || st === 'all')) loadYm(A.ym);
  const show = () => {
    if ($('#cookie')) return;
    document.body.insertAdjacentHTML('beforeend', `<div class="cookie" id="cookie" role="region" aria-label="Уведомление о cookie"><p>Мы используем cookie${A.ym || cfg.demo ? ' и Яндекс Метрику' : ''}, чтобы понимать, что на сайте работает лучше. <a href="privacy.html#cookies">Подробнее</a></p><div class="cookie__btns"><button class="btn btn--primary btn--small" type="button" data-c="all"><span class="btn__label">Принять</span></button><button class="btn btn--ghost btn--small" type="button" data-c="necessary"><span class="btn__label">Только необходимые</span></button></div></div>`);
    const box = $('#cookie'); requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('is-in')));
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      try { localStorage.setItem(KEY, b.dataset.c); } catch (err) { /* noop */ }
      if (b.dataset.c === 'all' && A.ym) loadYm(A.ym);
      box.classList.remove('is-in'); setTimeout(() => box.remove(), 500);
    });
  };
  $$('[data-cookie-settings]').forEach((b) => b.addEventListener('click', show));
  const want = enabled && !st && (A.ym || cfg.demo) && (!QA || params.has('cookies'));
  if (want) {
    const wait = () => (document.body.classList.contains('is-ready') ? setTimeout(show, 2600) : setTimeout(wait, 400));
    if (params.has('cookies')) show(); else wait();
  }
}

// ---------- SEO: canonical, OG, JSON-LD (AutomotiveBusiness + OfferCatalog, FAQPage) from studio.json ----------
function initSeo(cfg, faqOn) {
  const S = cfg.site || {}; const c = cfg.contacts || {}; const b = cfg.brand || {};
  const url = S.url || `${location.origin}/`;
  const abs = (p) => { try { return new URL(p, url).href; } catch (e) { return p; } };
  const meta = (sel, attr, val) => { const n = $(sel); if (n && val) n.setAttribute(attr, val); };
  meta('link[rel="canonical"]', 'href', url);
  meta('meta[property="og:url"]', 'content', url);
  meta('meta[property="og:title"]', 'content', cfg.seo?.title);
  meta('meta[property="og:description"]', 'content', cfg.seo?.description);
  meta('meta[property="og:site_name"]', 'content', b.name);
  meta('meta[property="og:image"]', 'content', S.ogImage && abs(S.ogImage));
  meta('meta[name="twitter:image"]', 'content', S.ogImage && abs(S.ogImage));
  const hm = /(\d{1,2}):(\d{2})\D+(\d{1,2}):(\d{2})/.exec(c.hours || '');
  const days = /ежедневно|без выходных|круглосуточно/i.test(c.hours || '') ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  const pad = (h, m) => `${h.padStart(2, '0')}:${m}`;
  const offer = (name, description, price) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name, description }, priceSpecification: { '@type': 'PriceSpecification', priceCurrency: 'RUB', price: (Array.isArray(price) ? Math.min(...price) : price) } });
  const offers = (cfg.prices?.groups || []).flatMap(g => g.items.filter(it=>!it.quoteOnly).flatMap(it =>
    (it.tariffs || [it]).map(r => offer(r.sourceTitle || it.name, it.desc, r.price))
  ));
  const real = (u) => u && !/^https?:\/\/(t\.me|wa\.me)\/?$/.test(u);
  const biz = {
    '@context': 'https://schema.org', '@type': 'AutomotiveBusiness', '@id': `${url}#business`,
    name: b.name, description: cfg.seo?.description, url, image: S.ogImage && abs(S.ogImage), telephone: c.phone, email: c.email, priceRange: S.priceRange,
    address: { '@type': 'PostalAddress', streetAddress: c.address, addressLocality: b.city, addressCountry: 'RU' },
    geo: c.geo?.lat ? { '@type': 'GeoCoordinates', latitude: c.geo.lat, longitude: c.geo.lon } : undefined,
    openingHoursSpecification: hm ? [{ '@type': 'OpeningHoursSpecification', dayOfWeek: days, opens: pad(hm[1], hm[2]), closes: pad(hm[3], hm[4]) }] : undefined,
    sameAs: [c.orgUrl, c.telegram, c.whatsapp, c.youtube].filter(real),
    hasOfferCatalog: offers.length ? { '@type': 'OfferCatalog', name: cfg.prices?.eyebrow || 'Услуги', itemListElement: offers } : undefined,
  };
  const R = cfg.reviews || {};
  // never mark up demo rating as real
  if (R.markup && !R.demo && !cfg.demo && R.rating) biz.aggregateRating = { '@type': 'AggregateRating', ratingValue: parseFloat(String(R.rating).replace(',', '.')), reviewCount: parseInt(String(R.count).replace(/\D/g, ''), 10) || undefined, bestRating: 5 };
  const put = (id, data) => { let s = document.getElementById(id); if (!s) { s = document.createElement('script'); s.type = 'application/ld+json'; s.id = id; document.head.appendChild(s); } s.textContent = JSON.stringify(data); };
  put('ld-business', biz);
  if (faqOn && cfg.faq?.items?.length) put('ld-faq', { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: cfg.faq.items.map((q) => ({ '@type': 'Question', name: q.q, acceptedAnswer: { '@type': 'Answer', text: q.a } })) });
}

// ---------- calm reveals (IntersectionObserver; QA / reduced motion → everything visible at once) ----------
function initReveal(on) {
  const els = $$('[data-rv],[data-rv-lines],#afterTitle');
  if (!on) { els.forEach((e) => e.classList.add('is-in')); return; }
  // cards inside a horizontal scroller (packages / reviews on phones) are clipped by it and would stay hidden
  // until swiped: observe the scroller instead and reveal the whole row as a cascade (--d delays)
  const scroller = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 4) return p; } return null; };
  const groups = new Map();
  els.forEach((e) => { const t = scroller(e) || e; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(e); });
  const io = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { (groups.get(en.target) || []).forEach((x) => x.classList.add('is-in')); io.unobserve(en.target); } }), { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });
  groups.forEach((_, t) => io.observe(t));
}
