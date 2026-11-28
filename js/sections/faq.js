import { esc, icon, head, goal } from './util.js';
export function renderFaq(el, cfg, api) {
  const F = cfg.faq || {}; const items = F.items || []; const c = cfg.contacts || {};
  if (!items.length) { el.remove(); return; }
  const side = `<div class="faq__side" data-rv style="--d:140">${F.text ? `<p class="sec__lead">${esc(F.text)}</p>` : ''}<div class="faq__ctas">${c.telegram ? `<a class="btn btn--ghost btn--small" href="${esc(c.telegram)}" target="_blank" rel="noopener" data-goal="tg_click"><span class="btn__label">${icon('tg')} Telegram</span></a>` : ''}${c.whatsapp ? `<a class="btn btn--ghost btn--small" href="${esc(c.whatsapp)}" target="_blank" rel="noopener" data-goal="wa_click"><span class="btn__label">${icon('wa')} WhatsApp</span></a>` : ''}</div></div>`;
  el.innerHTML = `<div class="wrap">
    ${head({ ...F, text: '' }, 'faqTitle', side)}
    <div class="faq">${items.map((it, i) => `<div class="faq__item" data-rv style="--d:${Math.min(i, 5) * 60}"><h3 class="faq__q"><button type="button" aria-expanded="false" aria-controls="faq-a${i}" id="faq-q${i}"><span>${esc(it.q)}</span><i class="faq__pm" aria-hidden="true"></i></button></h3><div class="faq__a" id="faq-a${i}" role="region" aria-labelledby="faq-q${i}"><div><p>${esc(it.a)}</p></div></div></div>`).join('')}</div>
  </div>`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('.faq__q button'); if (!b) return;
    const open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(open)); b.closest('.faq__item').classList.toggle('is-open', open);
    api.sound?.ui?.(); if (open) goal('faq_open', { q: b.textContent.trim().slice(0, 60) });
  });
}
