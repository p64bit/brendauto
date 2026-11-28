// LUMEN: cinematic detailing template. Orchestrates content, preloader, intro, scroll film, 3D stage, sound.
import { detectTier } from './film/tier.js';
import { Sound } from './audio.js?v=tap-calc-2';
import { clickStart } from './film/click-start.js?v=room';
import { desktopRoom } from './film/desktop-room.js?v=studio-90759806296-v1';
import { CAPTIONS as CHAPTERS, HUD, MARKS, SEGMENTS, pOf, FILM_SCALE } from './timeline.js';
import { initSections } from './sections/index.js?v=tap-calc-2';
import { framesWanted, prepareFrames, FramePlayer, once } from './film/index.js?v=studio-90759806296-v1';
import { preloaderDeadline, QUALITY_WAIT_MS } from './film/adaptive-source.js?v=room';
import { AtmoLayer } from './film/atmo.js';

const { gsap } = window;
const params = new URLSearchParams(location.search);
const QA = params.has('qa');
const DEBUG = params.has('debug');
const NOINTRO = QA || params.has('nointro');
const returning = document.documentElement.classList.contains('return-visit');
let browsing = returning, requestFilm;
const filmRequested = returning ? new Promise(resolve => {requestFilm=resolve;}) : null;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || params.get('motion') === 'reduced';
const hoverable = matchMedia('(hover: hover) and (pointer: fine)').matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const body = document.body;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const EASE = 'power4.out';
const EASE_OUT = 'power2.in';

// chapter caption windows + HUD ranges come from js/timeline.js (single source of truth)

let savedPlace=null;
if (!NOINTRO && matchMedia('(min-width:960px) and (hover:hover) and (pointer:fine)').matches) {
  try {
    // Browsers may snapshot history.state before pagehide on reload. Give this
    // history entry an ID now and write its actual reading position at departure.
    const entry=history.state?.lumenEntry || Math.random().toString(36).slice(2);
    if (!history.state?.lumenEntry) history.replaceState({...history.state,lumenEntry:entry},'');
    const key='studio-90759806296.position.'+entry;
    savedPlace=JSON.parse(sessionStorage.getItem(key));
    window.addEventListener('pagehide', () => {
      const section = $$('#site > section[id], #footer').find(el => {
        const rect=el.getBoundingClientRect(); return rect.top <= 84 && rect.bottom > 84;
      });
      try { sessionStorage.setItem(key,JSON.stringify(section ? [section.id,section.getBoundingClientRect().top] : ['film',0])); } catch {}
    });
  } catch {}
}
history.scrollRestoration = returning && !savedPlace ? 'auto' : 'manual';

async function loadConfig() {
  try { const r = await fetch('content/studio.json'); if (r.ok) return await r.json(); } catch (e) { /* fall through */ }
  console.warn('[lumen] content/studio.json not loaded: using built-in text');
  return { brand: {}, hero: {}, film: { stages: [] }, contacts: {} };
}

const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lines = (arr, accent) => (arr || []).map((t, i) => `<span class="line${i === accent ? ' line--accent' : ''}"><span class="line__inner">${esc(t)}</span></span>`).join('');

function fillHero(cfg) {
  const h = cfg.hero || {};
  if (h.eyebrow) $('#heroEyebrow').textContent = h.eyebrow;
  if (h.titleLines) $('#heroTitle').innerHTML = lines(h.titleLines, h.accentLine);
  if (h.subtitle) $('#heroSub').textContent = h.subtitle;
  if (h.ctaPrimary) $('#heroCta .btn__label').textContent = h.ctaPrimary;
  if (h.ctaSecondary) $('#heroCta2 .btn__label').textContent = h.ctaSecondary;
  const trust = h.trust || [];
  $('#trust').innerHTML = trust.map((x) => `<li><b>${esc(x.value)}${cfg.demo && x.demo ? '<sup>*</sup>' : ''}</b><span>${esc(x.label)}</span></li>`).join('');
  if (cfg.demo && trust.some((x) => x.demo)) $('#trust').insertAdjacentHTML('afterend', '<p class="trust__note" id="trustNote">* демо-данные шаблона</p>');
}

// CLS: the hero is anchored to the bottom of the sticky stage, so a webfont swap that re-wraps
// the title moves everything above it. Reveal the hero once its faces are ready; if they are
// late, pin fallback faces for the hero so a later swap cannot shift visible text.
const HERO_FONT_WAIT = 2500;
function revealHero() {
  const hero = $('#hero'); if (!hero) return;
  let done = false;
  const finish = (late) => {
    if (done) return; done = true;
    if (late) hero.classList.add('hero--fallback-font');
    requestAnimationFrame(() => hero.classList.remove('hero--pending'));
  };
  const fonts = document.fonts;
  if (!fonts || !fonts.load) { finish(false); return; }
  const text = hero.textContent.trim() || 'Аа';
  const els = ['.hero__title', '.line--accent', '.hero__sub', '.trust b', '.btn__label'].map((s) => hero.querySelector(s)).filter(Boolean);
  const want = [...new Set(els.map((el) => { const cs = getComputedStyle(el); return cs.fontStyle + ' ' + cs.fontWeight + ' 32px ' + cs.fontFamily.split(',')[0].trim(); }))];
  Promise.all(want.map((f) => fonts.load(f, text))).then(() => finish(false), () => finish(true));
  setTimeout(() => finish(true), HERO_FONT_WAIT);
}

function fill(cfg) {
  const b = cfg.brand || {}; const c = cfg.contacts || {}; const t = cfg.theme || {};
  if (cfg.seo?.title) document.title = cfg.seo.title;
  if (cfg.seo?.description) $('meta[name="description"]')?.setAttribute('content', cfg.seo.description);
  const root = document.documentElement.style;
  [['--bg', t.bg], ['--text', t.text], ['--muted', t.muted], ['--accent', t.accent], ['--cool', t.accentCool]].forEach(([k, v]) => v && root.setProperty(k, v));
  if (b.name) $$('[data-brand-name]').forEach((el) => { el.textContent = b.name; });
  if (b.descriptor) $$('[data-brand-descriptor]').forEach((el) => { el.textContent = b.descriptor; });
  fillContacts(cfg,c);
}

function fillChapters(cfg) {
  const f=cfg.film || {}, c=cfg.contacts || {};
  const st = f.stages || [];
  const byKey = FR ? FR.byKey(f) : { rewind: f.rewind, wash: st[0], polish: st[1], protect: st[2], final: f.final }; // [H-site]
  const prices = st.filter((s) => s.price).map((s) => `<span>${esc(s.short || s.title)} <b>${esc(s.price)}</b></span>`).join('');
  $('#chapters').innerHTML = CHAPTERS.map((ch) => {
    const d = byKey[ch.key] || {};
    const cls = `chapter${ch.side === 'right' ? ' chapter--right' : ''}${ch.cool ? ' chapter--cool' : ''}${ch.key === 'final' ? ' chapter--final' : ''}`;
    const kicker = d.num ? `<span class="num">${esc(d.num)}</span><span>${esc(d.short || '')}</span>` : `<span>${esc(d.kicker || '')}</span>`;
    const title = d.titleLines ? lines(d.titleLines, d.accentLine) : lines([d.title || '']);
    let extra = '';
    if (d.price) extra += `<p class="chapter__price" data-r>${esc(d.price)}</p>`;
    if (ch.key === 'final') {
      extra += `<div class="chapter__ctas" data-r><a class="btn btn--primary magnetic" href="#contacts" data-cta="final"><span class="btn__label">${esc(d.ctaPrimary || 'Записаться')}</span></a>`
        + `<a class="btn btn--ghost" href="${esc(d.ctaSecondaryHref || c.phoneHref || '#contacts')}" data-cta="message"><span class="btn__label">${esc(d.ctaSecondary || 'Позвонить')}</span></a></div>`
        + (prices ? `<p class="chapter__prices" data-r>${prices}</p>` : '');
    }
    return `<article class="${cls}" data-ch="${ch.key}" aria-label="${esc(d.title || d.kicker || ch.key)}"><p class="chapter__kicker" data-r>${kicker}</p><h2 class="chapter__title">${title}</h2>${d.text ? `<p class="chapter__text" data-r>${esc(d.text)}</p>` : ''}${extra}</article>`;
  }).join('');
  const hudNames = FR ? FR.hudNames(f) : [st[0]?.short || 'Мойка', st[1]?.short || 'Полировка', st[2]?.short || 'Защита', f.final?.short || 'Результат']; // [H-site]
  $('#hudList').innerHTML = hudNames.map((n, i) => `<li><b>0${i + 1}</b><span>${esc(n)}</span></li>`).join('');
}

function fillContacts(cfg,c) {
  if (c.phone) { $('#cPhone .contact__v').textContent = c.phone; $('#cPhone').href = c.phoneHref || `tel:${c.phone.replace(/[^\d+]/g, '')}`; $('#mPhone').href = $('#cPhone').href; if ($('#hPhone')) { $('#hPhone').textContent = c.phone; $('#hPhone').href = $('#cPhone').href; } }
  $('#cPhone').hidden=!c.phone;
  const telegram = $('#cTg');
  const telegramUrl = c.telegramDirect || c.telegramGroup;
  if (telegram) {
    telegram.hidden = !telegramUrl;
    if (telegramUrl) {
      telegram.href = telegramUrl;
      telegram.querySelector('.contact__v').textContent = c.telegramDirect
        ? 'Написать в Telegram' : 'Открыть группу';
    }
  }
  const max = $('#cMax');
  if (max) {
    max.hidden = !c.max;
    if (c.max) max.href = c.max;
  }
  const detail=$('#cDetailPhone');
  detail.hidden=!c.detailPhone;
  if(c.detailPhone){detail.href=c.detailPhoneHref;detail.querySelector('.contact__v').textContent=c.detailPhone;}
  for (const [id,value] of [['#cAddr',c.address],['#cHours',c.hours]]) {
    const item=$(id);
    item.textContent=value || '';
    item.closest('.contact').hidden=!value;
  }
  if (cfg.demo) $('#demoNote').hidden = false;
  if (cfg.credits) $('#credits').textContent = cfg.credits;
}

// ---------- preloader ----------
function waitForPreload() {
  if (NOINTRO) return Promise.resolve();
  const label = $('#preloaderLabel');
  const captions = [label.textContent, 'Полируем лак…', 'Завершаем обработку…', 'Настраиваем свет студии…'];
  const deadline = preloaderDeadline();
  return new Promise((resolve) => {
    function tick() {
      const remaining = deadline - performance.now();
      const progress = clamp01(1 - remaining / QUALITY_WAIT_MS);
      const caption = captions[Math.min(captions.length - 1, Math.floor(progress * captions.length))];
      if (label.textContent !== caption) label.textContent = caption;
      if (remaining <= 0 || stage?.openingReady?.()) resolve();
      else setTimeout(tick, Math.min(50, remaining));
    }
    tick();
  });
}

function preloaderFinish() {
  const splash = $('#preloader');
  if (NOINTRO) { splash.remove(); return; }
  splash.classList.add('is-done');
  splash.close?.();
  splash.inert = true;
  performance.mark('lumen-opening-start');
  setTimeout(() => splash.remove(), 410);
}

// ---------- scroll ----------
let lenis = null; let filmTop = 0; let filmLen = 1; let scrollTl = null; let tlP = -1;
let autoPlay = false; let autoFromWatch = false; let autoY = null; let wheelBoost = 0; let lastWheelUpAt = -9e4;
let autoRamp = 1; let autoCancelled = false; let heroCtaHover = false;
let bufferingSince = 0;
let resumeTouch = null;
const film = $('#film');
if (FILM_SCALE !== 1) document.documentElement.style.setProperty('--film-scale', String(FILM_SCALE));
function measure() { const r = film.getBoundingClientRect(); filmTop = r.top + window.scrollY; filmLen = Math.max(1, film.offsetHeight - window.innerHeight); }
const curScrollY = () => (lenis && Number.isFinite(lenis.animatedScroll) ? lenis.animatedScroll : window.scrollY);
const scrollP = () => (once.locked ? 1 : clamp01((curScrollY() - filmTop) / filmLen)); // [H-site] locked film stays at its end
const yForP = (p) => filmTop + p * filmLen;
const autoStopP = () => { const f = MARKS.finalOn ?? 0.908; return Math.min(0.992, f + (1 - f) * 0.9); };

function stopAutoPlay() {
  resumeTouch = null;
  autoPlay = false;
  autoFromWatch = false;
  autoY = null;
  wheelBoost = 0;
  autoRamp = 1;
  showBuffering(false);
}

function showBuffering(wait) {
  if (!wait) bufferingSince = 0;
  else bufferingSince ||= performance.now();
  const el = $('#filmBuffering');
  const hidden = !bufferingSince || performance.now() - bufferingSince < 450;
  if (el && el.hidden !== hidden) el.hidden = hidden;
}

let skipBusy = false;
const furyWheel = [];
const furyTouch = { swipes: [], active: null };

function resetFury() {
  furyWheel.length = 0;
  furyTouch.swipes.length = 0;
  furyTouch.active = null;
}

function skipFilm(fromClick = false) {
  if (skipBusy || once.locked) return;
  const fin = MARKS.finalOn ?? 0.908;
  if (scrollP() >= fin - 0.005) return;
  skipBusy = true;
  if (fromClick) sound.ui();
  autoCancelled = true;
  stopAutoPlay();
  resetFury();
  lenis?.stop?.();

  const finishSkip = () => {
    if (body.classList.contains('is-loading')) unlockScroll();
    const html = document.documentElement;
    const prevOv = html.style.overflow;
    html.style.overflow = 'hidden';
    once.seen = true;
    if (!once.locked && once.o) once.lock();
    measure();
    const dest = $('#programs') || $('#calc') || $('#site') || $('#contacts');
    const targetY = dest ? Math.max(0, Math.round(dest.getBoundingClientRect().top + window.scrollY)) : 0;
    const pin = () => {
      if (lenis) {
        lenis.start?.();
        lenis.scrollTo(targetY, { immediate: true, force: true });
      } else {
        window.scrollTo(0, targetY);
      }
      tlP = -1;
    };
    pin();
    setTimeout(() => {
      html.style.overflow = prevOv;
      pin();
    }, 90);
  };

  if (reduced || QA) {
    finishSkip();
    skipBusy = false;
    return;
  }
  gsap.killTweensOf('#curtain');
  gsap.timeline({ onComplete: () => { skipBusy = false; } })
    .to('#curtain', { opacity: 1, duration: 0.24, ease: 'power2.inOut' })
    .add(finishSkip)
    .to('#curtain', { opacity: 0, duration: 0.45, ease: 'power2.out' }, '+=0.1');
}

function recordFuryWheel(dy, now) {
  const last = furyWheel[furyWheel.length - 1];
  if (last && now - last.t > 300) furyWheel.length = 0;
  furyWheel.push({ t: now, dy });
  while (furyWheel.length && now - furyWheel[0].t > 850) furyWheel.shift();
  if (furyWheel.length < 4) return false;
  let sum = 0;
  let coarseCount = 0;
  for (const item of furyWheel) {
    sum += item.dy;
    if (item.dy >= 65) coarseCount++;
  }
  const span = furyWheel[furyWheel.length - 1].t - furyWheel[0].t;
  return (sum >= 900 && span >= 220) || (coarseCount >= 5 && furyWheel.length >= 6 && sum >= 700 && span >= 160);
}

function bindAutoScroll() {
  $('#filmSkip')?.addEventListener('click', (e) => { e.preventDefault(); skipFilm(true); });
  window.addEventListener('wheel', (e) => {
    if (reduced || stage?.stillMode || QA || once.locked || skipBusy || e.ctrlKey) return;
    const dy = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? window.innerHeight : 1);
    const p = scrollP();
    if (dy < -1) {
      lastWheelUpAt = performance.now();
      autoCancelled = true;
      stopAutoPlay();
      resetFury();
      if (lenis && lenis.targetScroll > lenis.animatedScroll) {
        lenis.targetScroll = lenis.animatedScroll;
      }
      return;
    }
    if (dy > 1 && p < autoStopP() - 0.002) {
      if (p < (MARKS.finalOn ?? 0.908) - 0.005 && recordFuryWheel(dy, performance.now())) {
        skipFilm(false);
        return;
      }
      autoCancelled = false;
      autoPlay = true;
      autoRamp = 1;
      autoFromWatch = false;
      if (autoY === null) autoY = curScrollY();
      wheelBoost = Math.min(3.5, wheelBoost + Math.min(180, dy) * 0.009);
    }
  }, { passive: true });
  $$('.hero__ctas a').forEach((el) => {
    el.addEventListener('pointerenter', () => { heroCtaHover = true; });
    el.addEventListener('pointerleave', () => { heroCtaHover = false; });
  });
  window.addEventListener('touchstart', (e) => {
    resumeTouch = null;
    if (e.touches.length === 1 && !once.locked && !skipBusy) {
      furyTouch.active = { y0: e.touches[0].clientY, yLast: e.touches[0].clientY, t0: performance.now(), reversed: false, moved: false,
        inFilm: film.contains(e.target) && !e.target.closest?.('a, button, input, select, textarea') };
    } else {
      furyTouch.active = null;
    }
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    const a = furyTouch.active;
    if (!a || e.touches.length !== 1) return;
    const y = e.touches[0].clientY;
    // A tap to enable sound must not cancel the film.
    if (!a.moved && Math.abs(y - a.y0) >= 12) {
      a.moved = true; autoCancelled = true; stopAutoPlay();
    }
    if (y - a.yLast > 35) a.reversed = true;
    a.yLast = y;
  }, { passive: true });
  window.addEventListener('touchend', () => {
    const a = furyTouch.active;
    furyTouch.active = null;
    if (!a || reduced || QA || once.locked || skipBusy) return;
    const dist = a.y0 - a.yLast;
    if (a.reversed || dist < -50) { resetFury(); return; }
    if (a.inFilm && a.moved && dist >= 24 && filmVisible && !stage?.stillMode) {
      resumeTouch = {y:curScrollY(), at:performance.now()};
    }
    if (dist < 140) return;
    const now = performance.now();
    const last = furyTouch.swipes[furyTouch.swipes.length - 1];
    if (last && now - last.t > 900) furyTouch.swipes.length = 0;
    furyTouch.swipes.push({ t: now, dist });
    while (furyTouch.swipes.length && now - furyTouch.swipes[0].t > 1500) furyTouch.swipes.shift();
    const total = furyTouch.swipes.reduce((acc, s) => acc + s.dist, 0);
    if (furyTouch.swipes.length >= 3 && total >= 600 && scrollP() < (MARKS.finalOn ?? 0.908) - 0.005) {
      skipFilm(false);
    }
  }, { passive: true });
  window.addEventListener('touchcancel', () => { resumeTouch = null; furyTouch.active = null; }, { passive:true });
  window.addEventListener('keydown', (e) => {
    if (['Home', 'End', 'PageUp', 'PageDown', 'ArrowUp'].includes(e.key)) { autoCancelled = true; stopAutoPlay(); resetFury(); }
  });
}

function stepAutoScroll(dt) {
  if (reduced || !stage || stage.stillMode || QA || once.locked || !filmVisible) { stopAutoPlay(); return; }
  const curY = curScrollY();
  const curP = once.locked ? 1 : clamp01((curY - filmTop) / filmLen);
  const stopP = autoStopP();
  if (resumeTouch) {
    if (document.hidden || skipBusy || curP >= stopP-.002) resumeTouch = null;
    else if (Math.abs(curY - resumeTouch.y) > 1) resumeTouch = {y:curY,at:performance.now()};
    else if (performance.now()-resumeTouch.at > 260) {
      resumeTouch=null; autoCancelled=false; autoPlay=true; autoRamp=0; autoY=curY;
    }
  }
  if (!autoPlay && !autoCancelled && curP > 0.004 && curP < stopP - 0.002 && lastP <= 0.004 && performance.now() - lastWheelUpAt > 450) {
    autoPlay = true;
    autoRamp = 1;
    autoY = curY;
  }
  if (!autoPlay) { autoY = null; wheelBoost = 0; return; }
  if (autoFromWatch && curP >= 0.004) autoFromWatch = false;
  if (curP >= stopP || (!autoFromWatch && wheelBoost <= 0.05 && autoRamp >= 0.5 && curP <= 0.0005 && autoY !== null && curY < autoY - 24)) {
    stopAutoPlay(); return;
  }
  const filmSec = MARKS.filmSec || 34.6;
  const remain = Math.max(0, stopP - curP);
  const easeStop = clamp01(remain / 0.007);
  autoRamp = Math.min(1, autoRamp + dt * 0.9);
  const easeStart = wheelBoost > 0 ? 1 : (0.15 + 0.85 * autoRamp * autoRamp * (3 - 2 * autoRamp));
  const requestedRate = (1 + wheelBoost) * easeStart * (0.84 + 0.16 * easeStop);
  const rate = stage?.autoRate?.(curP, requestedRate) ?? requestedRate;
  wheelBoost *= Math.exp(-dt * 1.45);
  if (wheelBoost < 0.01) wheelBoost = 0;
  showBuffering(rate === 0);
  if (rate === 0) { autoY = curY; return; }
  const advPx = (rate / filmSec) * dt * filmLen;
  const maxY = Math.floor(yForP(stopP));
  if (lenis && lenis.isScrolling === 'smooth' && (lenis.targetScroll ?? curY) > maxY + 1) {
    stopAutoPlay(); return;
  }
  autoY = Math.min(maxY, Math.max(autoY ?? curY, curY) + advPx);
  if (autoY >= maxY - 0.25 || curY >= maxY - 0.25) {
    if (lenis) lenis.scrollTo(maxY, { immediate: true, force: true });
    else window.scrollTo(0, maxY);
    stopAutoPlay();
    return;
  }
  if (lenis) {
    if (lenis.isScrolling === 'smooth') {
      lenis.targetScroll = Math.min(maxY, Math.max(lenis.targetScroll ?? curY, autoY) + advPx * 0.5);
    } else {
      lenis.scrollTo(autoY, { immediate: true, force: true });
    }
  } else {
    window.scrollTo(0, autoY);
  }
}

function unlockScroll() {
  body.classList.remove('is-loading');
  measure();
  bindAutoScroll();
  const L = window.Lenis?.default || window.Lenis;
  if (!reduced && !QA && L) {
    lenis = new L({ lerp: 0.085, smoothWheel: true, wheelMultiplier: 0.9, touchMultiplier: 1.4 });
  }
}

function scrollToY(y, smooth = true, keepAuto = false) {
  if (browsing || room?.active) { window.scrollTo({top:y,behavior:smooth && !reduced ? 'smooth' : 'instant'}); return; }
  if (!keepAuto) { autoCancelled = true; stopAutoPlay(); }
  else autoY = null;
  const dist = Math.abs(y - window.scrollY);
  const far = dist > window.innerHeight * 2.2;
  if (!smooth || reduced || far) {
    if (reduced || !smooth) { lenis ? lenis.scrollTo(y, { immediate: true }) : window.scrollTo(0, y); return; }
    gsap.timeline()
      .to('#curtain', { opacity: 1, duration: 0.32, ease: 'power2.inOut' })
      .add(() => { lenis ? lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y); })
      .to('#curtain', { opacity: 0, duration: 0.6, ease: 'power2.out' }, '+=0.12');
    return;
  }
  lenis ? lenis.scrollTo(y, { duration: 1.4, easing: (t) => 1 - Math.pow(1 - t, 4) }) : window.scrollTo({ top: y, behavior: 'smooth' });
}

function bindLinks() {
  // Native clicks cover touch, mouse and keyboard, including controls created later.
  document.addEventListener('click', e => {
    const control = e.target.closest?.('button, a[href], [role="button"], summary, input[type="submit"]');
    if (!control || control.closest('#preloader, #soundToggle, [aria-disabled="true"]') || control.disabled) return;
    sound.ui('click');
  }, true);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]'); if (!a) return;
    const id = a.getAttribute('href');
    if (id === '#top') { e.preventDefault(); scrollToY(0); return; }
    const el = id.length > 1 && document.querySelector(id); if (!el) return;
    e.preventDefault();
    sound.ui();
    if (id === '#film') {
      if (browsing) {
        scrollToY(0);
        requestFilm?.();
        return;
      }
      if (room?.active) { scrollToY(0); return; }
      measure();
      const curP = scrollP();
      autoCancelled = false;
      autoRamp = 1;
      if (filmVisible && curP <= MARKS.watch + 0.02) {
        autoPlay = true; autoFromWatch = true; autoY = curScrollY(); wheelBoost = 1.6;
        return;
      }
      scrollToY(yForP(MARKS.watch), true, false);
      setTimeout(() => { autoCancelled = false; autoRamp = 1; autoPlay = true; autoFromWatch = true; autoY = curScrollY(); wheelBoost = 0.6; }, 1450);
      return;
    }
    scrollToY(el.getBoundingClientRect().top + window.scrollY);
  });
}

function buildScrollTimeline() {
  const tl = gsap.timeline({ paused: true });
  const heroRest = ['#heroEyebrow', '#heroSub', '.hero__ctas', '#trust', '#trustNote'].map((s) => $(s)).filter(Boolean);
  const heroLines = $$('#heroTitle .line__inner');
  if (reduced) {
    tl.fromTo(['#hero', '#heroTitle', ...heroRest], { autoAlpha: 1 }, { autoAlpha: 0, duration: 0.018, immediateRender: false }, 0.008);
  } else {
    tl.fromTo(heroLines, { yPercent: 0 }, { yPercent: -125, duration: 0.018, stagger: 0.002, ease: EASE_OUT, immediateRender: false }, 0.008);
    tl.fromTo(heroRest, { autoAlpha: 1, y: 0 }, { autoAlpha: 0, y: -18, duration: 0.016, stagger: 0.002, ease: EASE_OUT, immediateRender: false }, 0.006);
    tl.fromTo(['#hero', '#heroTitle'], { autoAlpha: 1 }, { autoAlpha: 0, duration: 0.006, ease: 'none', immediateRender: false }, 0.026);
  }
  for (const ch of CHAPTERS) {
    const el = $(`[data-ch="${ch.key}"]`); if (!el) continue;
    const ls = $$('.line__inner', el); const rest = $$('[data-r]', el);
    gsap.set(el, { autoAlpha: 0 });
    const span = ch.tout ? Math.max(0.012, ch.tout - ch.tin) : 0.09;
    const inDur = Math.min(0.03, span * 0.32);
    const inStag = Math.min(0.006, span * 0.06);
    const restDelay = Math.min(0.01, span * 0.14);
    const restDur = Math.min(0.028, span * 0.28);
    const restStag = Math.min(0.005, span * 0.05);
    if (reduced) {
      const fade = Math.min(0.012, span * 0.28);
      tl.fromTo(el, { autoAlpha: 0 }, { autoAlpha: 1, duration: fade, immediateRender: false }, ch.tin);
      if (ch.tout) tl.fromTo(el, { autoAlpha: 1 }, { autoAlpha: 0, duration: fade, immediateRender: false }, ch.tout - fade);
      continue;
    }
    gsap.set(ls, { yPercent: 115 }); gsap.set(rest, { autoAlpha: 0, y: 24 });
    tl.fromTo(el, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.002, ease: 'none', immediateRender: false }, ch.tin);
    tl.fromTo(ls, { yPercent: 115 }, { yPercent: 0, duration: inDur, stagger: inStag, ease: EASE, immediateRender: false }, ch.tin);
    tl.fromTo(rest, { autoAlpha: 0, y: 24 }, { autoAlpha: 1, y: 0, duration: restDur, stagger: restStag, ease: EASE, immediateRender: false }, ch.tin + restDelay);
    if (ch.tout) {
      const o = ch.tout - Math.min(0.024, span * 0.28);
      const outSpan = ch.tout - o;
      tl.fromTo(ls, { yPercent: 0 }, { yPercent: -120, duration: outSpan * 0.84, stagger: Math.min(0.003, outSpan * 0.12), ease: EASE_OUT, immediateRender: false }, o);
      tl.fromTo(rest, { autoAlpha: 1, y: 0 }, { autoAlpha: 0, y: -14, duration: outSpan * 0.75, stagger: Math.min(0.002, outSpan * 0.08), ease: EASE_OUT, immediateRender: false }, o);
      tl.fromTo(el, { autoAlpha: 1 }, { autoAlpha: 0, duration: 0.002, ease: 'none', immediateRender: false }, ch.tout);
    }
  }
  tl.set({}, {}, 1);
  scrollTl = tl; tlP = -1;
}

function updateChrome(p) {
  body.classList.toggle('scrolled', window.scrollY > 12);
  body.classList.toggle('hud-on', p > MARKS.hudOn[0] && p < MARKS.hudOn[1]);
  body.classList.toggle('past-hero', window.scrollY > yForP(MARKS.pastHero));
  body.classList.toggle('final-on', p >= MARKS.finalOn && p < 0.999);
  body.classList.toggle('skip-hide', p >= (MARKS.finalOn ?? 0.908) - 0.005);
  const active = CHAPTERS.find((c) => p >= c.tin && (c.tout === null || p < c.tout + 0.01));
  body.classList.toggle('shade-right', !!active && active.side === 'right');
  $('#hudFill').style.transform = `scaleY(${clamp01((p - MARKS.hudFill[0]) / (MARKS.hudFill[1] - MARKS.hudFill[0])).toFixed(4)})`;
  $$('#hudList li').forEach((li, i) => { const [a, b] = HUD[i]; li.classList.toggle('is-active', p >= a && p < b); li.classList.toggle('is-done', p >= b); });
}

function magnetic() {
  if (!hoverable || reduced) return;
  $$('.magnetic').forEach((el) => {
    const xTo = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'power3.out' }); const yTo = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(); xTo((e.clientX - r.left - r.width / 2) * 0.22); yTo((e.clientY - r.top - r.height / 2) * 0.32); });
    el.addEventListener('pointerleave', () => { xTo(0); yTo(0); });
    el.addEventListener('pointerenter', () => sound.ui());
  });
}

// ---------- boot ----------
const sound = new Sound({
  openingAudioElement: window.lumenOpeningScore,
  musicUrl: 'assets/audio/web/atelier-soft.mp3',
  musicCompactUrl: 'assets/audio/web/atelier-soft.webm',
  holdOpening: true,
});
const atmo = (!reduced && !QA) ? new AtmoLayer($('#atmo')) : null;
let stage = null; let filmVisible = true; let lastP = 0; let FR = null; // [H-site] FR = frame film (null = realtime)
let room=null;

async function boot() {
  if (!returning) window.scrollTo(0, 0);
  else {$('#preloader').classList.add('in-background'); body.classList.remove('is-loading'); body.classList.add('is-ready');}
  const fullReplay=returning;
  room=desktopRoom(!returning && !NOINTRO && !reduced && params.get('frames')!=='0' && params.get('frames')!=='off' && !params.has('pkg'),() => stage, initializeFilm);
  const waitForClick = NOINTRO || returning || room ? null : clickStart($('#preloader'), sound);
  if (room || fullReplay) body.classList.add('awaiting-full-film');
  const opening = room || returning ? null : waitForPreload();
  const cfg = await loadConfig();
  fillHero(cfg);
  // The populated hero lays out while hidden; do not wait for the film manifest.
  revealHero();
  const fw = framesWanted(cfg, params);
  const populateSections = () => {
    fill(cfg);
    try { initSections(cfg, { gsap, scrollToY, sound, reduced, lenis: () => lenis }); } catch (e) { console.error('[lumen] sections', e); }
  };
  // A slow film manifest must not hold up the prices, menu or booking form.
  if (room || returning) populateSections();
  const replayLabel=$('#heroCta2 .btn__label');
  const replayText=replayLabel.textContent;
  if (returning) {
    // Restore a section, not a pixel inside the old eleven-screen film.
    const place=savedPlace;
    const anchor=location.hash && document.getElementById(location.hash.slice(1));
    const target=place ? document.getElementById(place[0]) : anchor;
    if (target) window.scrollBy({top:target.getBoundingClientRect().top-(place?.[1]||0),behavior:'instant'});
    await filmRequested;
    replayLabel.textContent=fullReplay?'Готовим фильм в полном качестве…':'Готовим фильм…';
  }
  const tier = detectTier(params);
  const modelUrl = params.get('model') === 'original' ? 'assets/models/maserati-original/scene.gltf' : undefined;
  let initializedSections = !!(room || returning);
  async function initializeFilm() {
    FR = fw && await prepareFrames(cfg, fw);
    if (FR?.man.cues) void sound.useFrameCues(`${FR.base}/${FR.man.cues}`);
    fillChapters(cfg);
    if (!initializedSections) {populateSections();initializedSections=true;}
    if ($('#gl').tagName !== 'CANVAS') {
      const gl=document.createElement('canvas');gl.id='gl';gl.setAttribute('aria-hidden','true');
      $('#gl').replaceWith(gl);body.classList.remove('no-webgl');
    }
    try {
      if (FR) {
        stage = new FramePlayer($('#gl'), { tier, reduced, qa: QA, film: FR, holdOpening: !NOINTRO, fullDesktop: !!room || fullReplay });
      } else if (fw) {
        throw new Error('film manifest unavailable');
      } else {
        const { Stage } = await import('./three/stage.js');
        stage = new Stage($('#gl'), { cfg, tier, reduced, qa: QA, modelUrl });
      }
      await stage.init();
    } catch (err) {
      // A canvas with a 2D context cannot later become WebGL. Keep a static poster
      // instead of leaving a blank canvas if the first frame cannot be loaded/decoded.
      stage?.dispose?.();
      const old = $('#gl'); const poster = document.createElement('div');
      poster.id = 'gl'; poster.setAttribute('aria-hidden', 'true'); poster.className = 'film-poster';
      old.replaceWith(poster); stage = null; body.classList.add('no-webgl');
      console.warn('[lumen] film unavailable, poster used:', err?.message || err);
    }
  }
  if (!NOINTRO && !returning) {
    gsap.set(['#heroEyebrow', '#heroSub', '.hero__ctas', '#trust', '#trustNote'].filter((s) => $(s)), { autoAlpha: 0, y: reduced ? 0 : 22 });
    if (!reduced) gsap.set('#heroTitle .line__inner', { yPercent: 115 }); else gsap.set('#heroTitle', { autoAlpha: 0 });
  }
  gsap.ticker.lagSmoothing(0);
  await initializeFilm();
  if (returning) {
    for (;;) {
      try {
        if (!stage) throw new Error('Film unavailable');
        if (fullReplay) await stage.prepareCompleteFilm();
        break;
      } catch (error) {
        console.warn('[lumen] replay:',error.message);
        replayLabel.textContent='Повторить загрузку';
        await new Promise(resolve => {requestFilm=resolve;});
        replayLabel.textContent=fullReplay?'Готовим фильм в полном качестве…':'Готовим фильм…';
        if (!stage) await initializeFilm();
      }
    }
  }
  // The first picture is ready: the rest of the wait is used for media look-ahead.
  void sound.preload().catch(() => {});
  if (returning) {
    // A deliberate replay may take a moment on an empty media cache. If the
    // visitor has since gone elsewhere, never take them away from that section.
    const until=performance.now()+900;
    while (scrollY>2 && performance.now()<until) await new Promise(resolve=>setTimeout(resolve,50));
    replayLabel.textContent=replayText;
    while (scrollY>2 || document.hidden || body.classList.contains('menu-open') || document.querySelector('dialog:modal') ||
           document.activeElement?.matches('input,textarea,select,[contenteditable=true]')) {
      await new Promise(resolve => {requestFilm=resolve;});
      const start=performance.now();
      while(scrollY>2 && performance.now()-start<1200) await new Promise(resolve=>setTimeout(resolve,50));
    }
    requestFilm=null; browsing=false;
    $('#preloader').remove();
    document.documentElement.classList.remove('return-visit');
  }
  if (room) await room.finish(); else await opening;
  body.classList.remove('awaiting-full-film');
  const reveal = inGesture => {
    stage?.releaseOpening?.();
    if (!returning) preloaderFinish();
    sound.releaseOpening(inGesture);
    intro();
    if (stage && !NOINTRO) window.dispatchEvent(new Event('studio:film-started'));
  };
  if (waitForClick) await waitForClick(reveal); else reveal(false);
  const setP = (p) => { measure(); const y = yForP(p); lenis ? lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y); };
  // QA / agents API: setP(globalP), setLocal(chapterId, u): u = chapter-local time (0..1), SEGMENTS, pOf
  window.__lumen = { stage, ready: true, setP, setLocal: (id, u) => setP(pOf(id, u)), pOf, SEGMENTS, cfg, auto: () => ({ autoPlay, autoFromWatch, autoY, wheelBoost, isScrolling: lenis?.isScrolling, tgt: lenis?.targetScroll, anim: lenis?.animatedScroll, sy: window.scrollY }) };
  once.init({ film, lenis: () => lenis, stage: () => stage, finalOn: MARKS.finalOn }); // [H-site]
  const p0 = parseFloat(params.get('p'));
  if (!Number.isNaN(p0)) { autoCancelled = true; stopAutoPlay(); requestAnimationFrame(() => window.__lumen.setP(p0)); }
}

function intro() {
  const o = { i: 0 };
  if (NOINTRO) {
    stage?.setIntro(1); body.classList.add('is-ready'); unlockScroll(); buildScrollTimeline(); return;
  }
  stage?.setIntro(0);
  const motion = gsap.to(o, {
    i: 1,
    duration: reduced ? 0.5 : 2.45,
    ease: 'none',
    onUpdate: () => {
      stage?.setIntro(o.i);
      const rate = stage?.introRate?.(o.i) ?? 1;
      if (Math.abs(motion.timeScale() - rate) > 0.025) motion.timeScale(rate);
    },
    onComplete: () => {
      if (reduced || !stage || stage.stillMode || QA || once.locked) return;
      const launch = () => {
        if (reduced || stage.stillMode || QA || once.locked || autoPlay || autoCancelled || !filmVisible) return;
        if (heroCtaHover && !returning && params.get('film')!=='1') { gsap.delayedCall(0.15, launch); return; }
        if (scrollP() < autoStopP() - 0.002) {
          autoPlay = true;
          autoFromWatch = false;
          autoY = curScrollY();
          autoRamp = 1;
          wheelBoost = 0;
        }
      };
      launch();
    },
  });
  const tl = gsap.timeline();
  tl.add(() => body.classList.add('is-ready'), 0);
  if (reduced) {
    tl.to(['#heroTitle', '#heroEyebrow', '#heroSub', '.hero__ctas', '#trust', '#trustNote'].filter((s) => $(s)), { autoAlpha: 1, duration: 0.4 }, 0);
  } else {
    tl.to('#heroEyebrow', { autoAlpha: 1, y: 0, duration: 0.85, ease: EASE }, 0);
    tl.to('#heroTitle .line__inner', { yPercent: 0, duration: 1.15, stagger: 0.09, ease: EASE }, 0.05);
    tl.to(['#heroSub', '.hero__ctas', '#trust', '#trustNote'].filter((s) => $(s)), { autoAlpha: 1, y: 0, duration: 0.85, stagger: 0.07, ease: EASE }, 0.4);
  }
  tl.add(() => { unlockScroll(); buildScrollTimeline(); }, reduced ? 0.35 : 0.75);
}

function tick(time, deltaMs) {
  const dt = Math.min(0.1, deltaMs / 1000);
  // The poster is static. The full-film loader primes its own first frames.
  if (browsing || room?.active) return;
  stepAutoScroll(dt);
  if (lenis) lenis.raf(time * 1000);
  const p = scrollP(); once.check(p); // [H-site]
  const vel = (p - lastP) / Math.max(dt, 1e-3); lastP = p;
  if (scrollTl && (p !== tlP || Math.abs((window.scrollY > 12 ? 1 : 0) - (tick.scrolled ? 1 : 0)) > 0)) {
    tick.scrolled = window.scrollY > 12;
    scrollTl.seek(p, false);
    tlP = p;
    updateChrome(p);
  }
  if (stage?.ready && filmVisible) { stage.update(dt, time, p); stage.render(dt); }
  atmo?.update(dt, time, { active: !!stage?.ready && filmVisible, p, vel, locked: once.locked, intro: stage?.intro ?? 1 });
  sound.update(p, vel, stage?.state, dt);
  if (DEBUG && stage && ((time * 2) | 0) !== tick.last) { tick.last = (time * 2) | 0; const d = $('#debug'); d.hidden = false; d.textContent = stage.stats(); }
}

new IntersectionObserver((es) => {
  filmVisible = es[0].isIntersecting;
  if (!filmVisible) stage?.scrub?.video?.pause();
}, { rootMargin: '10% 0px' }).observe(film);
let rz = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { measure(); stage?.resize(); atmo?.resize(); tlP = -1; }); });
$('#soundToggle').addEventListener('click', () => {
  if (sound.on || sound.directlyPlaying() || (sound.pending && !sound.pendingAutomatic)) sound.disable();
  else void sound.enable();
});
bindLinks();
gsap.ticker.add(tick);
boot().then(magnetic);
