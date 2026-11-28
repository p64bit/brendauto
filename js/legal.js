// LUMEN — legal pages: fill operator data from content/studio.json (static fallback stays if fetch fails).
(() => {
  const set = (sel, v) => { if (v == null || v === '') return; document.querySelectorAll(sel).forEach((el) => { el.textContent = v; }); };
  fetch('content/studio.json', { cache: 'no-cache' }).then((r) => r.json()).then((cfg) => {
    const L = cfg.legal || {}; const c = cfg.contacts || {}; const b = cfg.brand || {};
    Object.keys(L).forEach((k) => set(`[data-l="${k}"]`, L[k]));
    set('[data-c="phone"]', c.phone); set('[data-c="address"]', c.address);
    set('[data-brand]', b.name);
    const mail = L.email || c.email;
    document.querySelectorAll('a[data-l-mail]').forEach((a) => { a.href = `mailto:${mail}`; a.textContent = mail; });
    const site = (cfg.site && cfg.site.url) || location.origin + '/';
    set('[data-site-url]', site.replace(/\/$/, ''));
    if (!cfg.demo) document.querySelectorAll('[data-demo-only]').forEach((el) => el.remove());
  }).catch(() => {});
  const y = document.getElementById('lgYear'); if (y) y.textContent = String(new Date().getFullYear());
  const reset = document.querySelector('[data-cookie-reset]');
  if (reset) reset.addEventListener('click', () => {
    try { localStorage.removeItem('lumen-consent'); } catch (e) { /* storage blocked */ }
    const st = document.getElementById('cookieStatus');
    if (st) st.textContent = 'Выбор сброшен. При следующем открытии сайта мы снова спросим о cookie.';
  });
})();
