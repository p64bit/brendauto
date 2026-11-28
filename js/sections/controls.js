import { $, $$, esc, carIcon, state, setCls, onCls, goal } from './util.js';
export function segHTML(cfg, name, label = 'Класс автомобиля') {
  const cl = cfg.classes || [];
  return `<div class="seg" role="radiogroup" aria-label="${esc(label)}" data-seg>${cl.map((c, i) => `<label class="seg__opt"><input type="radio" name="${name}" value="${i}"${i === state.cls ? ' checked' : ''}><span class="seg__ico">${carIcon(c.icon || c.id)}</span><span class="seg__txt"><b>${esc(c.label)}</b><small>${esc(c.hint || '')}</small></span></label>`).join('')}<span class="seg__thumb" aria-hidden="true"></span></div>`;
}
export function bindSeg(root, api) {
  const seg = $('[data-seg]', root); if (!seg) return;
  const thumb = $('.seg__thumb', seg); const opts = $$('.seg__opt', seg);
  const place = () => {
    const o = opts[state.cls]; if (!o) return;
    thumb.style.cssText = `--x:${o.offsetLeft}px;--y:${o.offsetTop}px;--w:${o.offsetWidth}px;--h:${o.offsetHeight}px`;
  };
  seg.addEventListener('change', (e) => { const i = +e.target.value; api.sound?.ui?.(); setCls(i); goal('price_class', { cls: (window.__lumenCfg?.classes || [])[i]?.id }); });
  onCls((i) => { const inp = $$('input', seg)[i]; if (inp) inp.checked = true; place(); });
  place();
  if ('ResizeObserver' in window) new ResizeObserver(place).observe(seg);
  document.fonts?.ready?.then(place);
  requestAnimationFrame(() => seg.classList.add('is-ready'));
}

export function bindTabs(list, onChange) {
  if (!list) return;
  const tabs = $$('[role="tab"]', list);
  const select = (i, focus) => {
    tabs.forEach((t, k) => {
      const on = k === i; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
      const p = document.getElementById(t.getAttribute('aria-controls')); if (p) p.hidden = !on;
    });
    if (focus) tabs[i].focus();
    onChange?.(i);
  };
  tabs.forEach((t, i) => t.addEventListener('click', () => { if (t.getAttribute('aria-selected') !== 'true') select(i); }));
  list.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement); if (i < 0) return;
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (n === undefined) return; e.preventDefault(); select((n + tabs.length) % tabs.length, true);
  });
}
