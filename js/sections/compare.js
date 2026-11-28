import { $, $$, esc, icon, head, goal } from './util.js';
import { bindTabs } from './controls.js';
export function renderCompare(el, cfg, api) {
  const W = cfg.compare || {}; const items = (W.items || []).filter(x=>x.before && x.after);
  if (!items.length) { el.remove(); return; }
  const frames = items.map((it, i) => {
    const [lb, la] = it.labels || ['До', 'После'];
    const pb = '<img class="ba__img ba__img--before" loading="lazy" src="'+esc(it.before)+'" alt="'+esc(it.label)+': до">';
    const pa = '<img class="ba__img ba__img--after" loading="lazy" src="'+esc(it.after)+'" alt="'+esc(it.label)+': после">';
    return `<div class="ba__frame${i === 0 ? ' is-on' : ''} has-media" id="ba-${esc(it.id)}" role="tabpanel" aria-labelledby="batab-${esc(it.id)}"${i ? ' hidden' : ''} data-media>
      ${pb}${pa}
      <span class="ba__lbl ba__lbl--l">${esc(lb)}</span><span class="ba__lbl ba__lbl--r">${esc(la)}</span>
    </div>`;
  }).join('');
  const tabs = items.map((it, i) => `<button class="tab" type="button" role="tab" id="batab-${esc(it.id)}" aria-controls="ba-${esc(it.id)}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(it.label)}</button>`).join('');
  el.innerHTML = `<div class="wrap">
    ${head(W, 'compareTitle')}
    <div class="ba" data-rv style="--pos:50">
      <div class="ba__stage" data-ba>
        ${frames}
        <div class="ba__handle" aria-hidden="true"><span class="ba__knob">${icon('left')}${icon('right')}</span></div>
        <input class="ba__range" type="range" min="0" max="100" step="0.5" value="50" aria-label="Сравнение: сдвиньте границу до и после">
      </div>
      <div class="ba__bar"><div class="tabs" role="tablist" aria-label="Вид работ">${tabs}</div><p class="ba__cap" aria-live="polite"></p></div>
    </div>
    ${cfg.demo && W.note ? `<p class="sec__note" data-rv>${esc(W.note)}</p>` : ''}
  </div>`;

  const ba = $('.ba', el); const stage = $('[data-ba]', el); const range = $('.ba__range', el); const cap = $('.ba__cap', el);
  let pos = 50; let touched = false;
  const set = (v) => { pos = Math.max(0, Math.min(100, v)); ba.style.setProperty('--pos', pos.toFixed(2)); range.value = pos; };
  const setCap = (i) => {
    const it = items[i];
    ba.classList.toggle('ba--portrait', !!it.portrait);
    const sourceLinks=it.sourceLinks || (it.collage?[{href:it.collage,label:'Исходный коллаж'}]:[]);
    cap.innerHTML = `<b>${esc(it.caption || '')}</b>${sourceLinks.map(x=>'<a class="cl-link" target="_blank" rel="noopener" href="'+esc(x.href)+'">'+esc(x.label)+'</a>').join('')}`;
  };
  setCap(0);
  range.addEventListener('input', () => { touched = true; set(+range.value); });
  // drag anywhere on the picture (vertical page scroll on touch stays native: touch-action: pan-y)
  let drag = false;
  const fromX = (x) => { const r = stage.getBoundingClientRect(); set(((x - r.left) / r.width) * 100); };
  stage.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; drag = true; touched = true; ba.classList.add('is-drag'); stage.setPointerCapture?.(e.pointerId); fromX(e.clientX); });
  stage.addEventListener('pointermove', (e) => { if (drag) fromX(e.clientX); });
  const end = () => { if (drag) { drag = false; ba.classList.remove('is-drag'); goal('compare_drag'); } };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  bindTabs($('.tabs', el), (i) => {
    $$('.ba__frame', el).forEach((f, k) => f.classList.toggle('is-on', k === i));
    touched=true; set(50); setCap(i); api.sound?.ui?.();
  });
  // one calm demo sweep when the slider first enters the viewport
  if (!api.reduced && api.gsap && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(([en]) => {
      if (!en.isIntersecting) return; io.disconnect();
      if (touched) return;
      const o = { v: 50 };
      api.gsap.timeline({ delay: 0.5, onUpdate: () => { if (!touched) set(o.v); } })
        .to(o, { v: 72, duration: 0.9, ease: 'power2.inOut' })
        .to(o, { v: 30, duration: 1.1, ease: 'power2.inOut' })
        .to(o, { v: 50, duration: 0.8, ease: 'power3.out' });
    }, { threshold: 0.6 });
    io.observe(stage);
  }
}
