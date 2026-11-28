// SITE SECTIONS · contacts extras, Yandex map (lazy, on click), footer (owner: H-site)
import { $, $$, esc, icon, goal } from './util.js';

export function initContacts(cfg, api, mapOn) {
  const c = cfg.contacts || {};
  const grid = $('#contacts .contacts__grid');
  if (grid && c.email && !$('#cMail')) grid.insertAdjacentHTML('beforeend', `<a class="contact" id="cMail" href="mailto:${esc(c.email)}" data-goal="mail_click"><span class="contact__k">Почта</span><span class="contact__v">${esc(c.email)}</span></a>`);
  const how = $('#cHow');
  if (how) how.innerHTML = [c.metro && `<p>${icon('metro')}<span>${esc(c.metro)}</span></p>`, c.howTo && `<p>${icon('route')}<span>${esc(c.howTo)}</span></p>`].filter(Boolean).join('');
  const map = $('#map'); if (!map) return;
  if (!mapOn) { map.remove(); $('#contacts')?.classList.add('contacts--nomap'); return; }
  const g=c.geo||{}, ll=[g.lon,g.lat].join(',');
  const org=c.orgUrl || ('https://yandex.ru/maps/org/'+encodeURIComponent(c.yandexOrgId)+'/');
  const route=c.mapsUrl || ('https://yandex.ru/maps/?rtext=~'+g.lat+','+g.lon+'&rtt=auto');
  const query=new URLSearchParams({ll,mode:'search',oid:String(c.yandexOrgId),ol:'biz',z:'17',lang:'ru_RU'});
  const src='https://yandex.ru/map-widget/v1/?'+query;
  map.classList.add('studio-map');
  const preview=c.mapPreview?.image;
  const frame='<iframe class="studio-map__frame" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" title="'+esc(cfg.brand.name+' на Яндекс Картах: '+c.address)+'" src="'+esc(src)+'"></iframe>';
  const still=preview?'<a class="studio-map__still" data-org-pin href="'+esc(org)+'" target="_blank" rel="noopener"><img src="'+esc(preview)+'" alt="'+esc(cfg.brand.name+': метка на Яндекс Картах, '+c.address)+'" width="650" height="420" loading="lazy"><span>'+esc(cfg.brand.name)+'</span></a>':'';
  map.innerHTML='<div class="studio-map__surface">'+(still||frame)+'</div><div class="studio-map__foot"><div><b>'+esc(cfg.brand.name)+'</b><p>'+esc(c.address)+'</p></div><div class="studio-map__links">'+(preview?'<button type="button" data-map-switch aria-pressed="false">Двигать карту</button>':'')+'<a href="'+esc(org)+'" target="_blank" rel="noopener" data-org-link>Карточка на Яндекс Картах</a><a class="btn btn--primary btn--small" href="'+esc(route)+'" target="_blank" rel="noopener" data-goal="route_click"><span class="btn__label">Маршрут</span></a></div></div>';
  const toggle=map.querySelector('[data-map-switch]'),surface=map.querySelector('.studio-map__surface');
  toggle?.addEventListener('click',()=>{const live=toggle.getAttribute('aria-pressed')!=='true';surface.innerHTML=live?frame:still;toggle.setAttribute('aria-pressed',String(live));toggle.textContent=live?'Показать метку':'Двигать карту';});

}

export function initFooter(cfg) {
  const ft = $('#footer'); if (!ft) return;
  const c = cfg.contacts || {}; const L = cfg.legal || {}; const b = cfg.brand || {};
  const nav = (cfg.footerNav || cfg.nav || []).filter((n) => n.href === '#top' || document.querySelector(n.href));
  const navEl = $('#ftNav', ft);
  if (navEl) navEl.innerHTML = nav.map((n) => `<li><a href="${esc(n.href)}">${esc(n.label)}</a></li>`).join('') + (document.getElementById('booking') ? '<li><a href="#booking">Запись</a></li>' : '');
  const ct = $('#ftContacts', ft);
  if (ct) ct.innerHTML = [c.phone && `<li><a href="${esc(c.phoneHref)}">Мойка: ${esc(c.phone)}</a></li>`, c.detailPhone && `<li><a href="${esc(c.detailPhoneHref)}">Детейлинг: ${esc(c.detailPhone)}</a></li>`, c.address && `<li>${esc(c.address)}</li>`, c.hours && `<li>${esc(c.hours)}</li>`].filter(Boolean).join('');
  const soc = $('#ftSocial', ft);
  if (soc) soc.innerHTML = [c.telegramGroup && `<a class="round" href="${esc(c.telegramGroup)}" target="_blank" rel="noopener" aria-label="Группа в Telegram">${icon('tg')}</a>`, c.whatsapp && `<a class="round" href="${esc(c.whatsapp)}" target="_blank" rel="noopener" aria-label="WhatsApp">${icon('wa')}</a>`,
  c.youtube && `<a class="round" href="${esc(c.youtube)}" target="_blank" rel="noopener" aria-label="YouTube"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="3"/><path d="m10 9 5 3-5 3z"/></svg></a>`].filter(Boolean).join('');
  const lg = $('#ftLegal', ft);
  if (lg) lg.innerHTML = [L.operator, L.inn && `ИНН ${L.inn}`, L.ogrn, L.address].filter(Boolean).map((t) => `<li>${esc(t)}</li>`).join('');
  const y = $('#ftYear', ft); if (y) y.textContent = `© ${new Date().getFullYear()} ${b.name || ''}`;
  const note = $('#ftNote', ft); if (note && cfg.prices?.note) note.textContent = 'Цены на сайте носят информационный характер и не являются публичной офертой.';
  $$('[data-brand-city]').forEach((n) => { n.textContent = b.city || ''; });
}
