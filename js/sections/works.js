<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <script>
    (() => {
      const params = new URLSearchParams(location.search);
      // Decide before the first paint and the media hints. Media-cache eviction
      // must never make a returning visitor repeat the automatic introduction.
      if (matchMedia('(min-width: 960px) and (hover: hover) and (pointer: fine)').matches &&
          !['qa','nointro','frames','pkg','motion','once','p'].some(key=>params.has(key)) &&
          !navigator.connection?.saveData && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const name of ['localStorage','sessionStorage']) {
          try {
            const storage=window[name], key='studio-90759806296.desktop.visited';
            if (storage.getItem(key)==='1' && params.get('film')!=='1') document.documentElement.classList.add('return-visit');
            window.addEventListener('studio:film-started',()=>{try{storage.setItem(key,'1')}catch{}},{once:true});
            break;
          } catch { /* Private/disabled storage: try the tab-scoped fallback. */ }
        }
      }
      if (params.has('qa') || params.get('sfx') === 'synth') return;
      const audio = window.lumenOpeningScore = new Audio();
      audio.loop = true;
      audio.preload = 'metadata';
      audio.disableRemotePlayback = true;
      audio.volume = 0.13;
      audio.src = 'assets/audio/web/atelier-soft.' + (audio.canPlayType('audio/webm; codecs="opus"') ? 'webm' : 'mp3');
      // Accept a tap even if the main module is still being downloaded.
      const entry = new AbortController();
      let used = false;
      const start = event => {
        if (used || !event.isTrusted || document.hidden || event.target?.closest?.('#soundToggle')) return;
        if (event.type === 'click' && event.button !== 0) return;
        if (event.type === 'keydown' && (event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
            ['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key))) return;
        used = true;
        // Keep the same music element when Sound takes over. Film starts separately.
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
        audio.play()?.catch(() => {});
      };
      const options = {capture: true, passive: true, signal: entry.signal};
      for (const type of ['click', 'touchend', 'keydown']) window.addEventListener(type, start, options);
      document.addEventListener('visibilitychange', () => { if (used && document.hidden) audio.pause(); }, options);
      window.studioAudioEntry = { take() { entry.abort(); return used; } };
    })();
  </script>
  <title>Brendauto | Детейлинг и оклейка авто в Тушино</title>
  <meta name="description" content="Brendauto в Южном Тушине: оклейка кузова, защита фар, полировка, химчистка и сигнализация. Соберите заявку и уточните стоимость в Telegram.">
  <meta name="theme-color" content="#101116">
  <meta name="robots" content="noindex, nofollow">
  <meta property="og:type" content="website">
  <link rel="canonical" href="https://brendauto-studio-demo.pages.dev/">
  <meta property="og:url" content="https://brendauto-studio-demo.pages.dev/">
  <meta property="og:locale" content="ru_RU">
  <meta property="og:site_name" content="Brendauto">
  <meta property="og:title" content="Brendauto | Детейлинг и оклейка авто в Тушино">
  <meta property="og:description" content="Brendauto в Южном Тушине: оклейка кузова, защита фар, полировка, химчистка и сигнализация. Соберите заявку и уточните стоимость в Telegram.">
  <meta property="og:image" content="https://brendauto-studio-demo.pages.dev/assets/og.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="https://brendauto-studio-demo.pages.dev/assets/og.jpg">
  <link rel="icon" href="assets/studio/logo.webp">
  <template id="network-preloads">
  <link rel="preload" href="assets/fonts/unbounded-cyrillic-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="assets/fonts/manrope-cyrillic-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="content/studio.json" as="fetch" crossorigin>
  <link rel="modulepreload" href="js/main.js?v=studio-90759806296-v1-tap-calc-2-contact-telegram">
  <link rel="modulepreload" href="js/audio.js?v=tap-calc-2">
  <link rel="modulepreload" href="js/timeline.js">
  <link rel="modulepreload" href="js/film/index.js?v=studio-90759806296-v1">
  <link rel="modulepreload" href="js/film/player.js?v=studio-90759806296-v1">
  <link rel="modulepreload" href="js/sections/index.js?v=tap-calc-2">
  </template>
  <script>
    if(location.protocol!=='file:') document.head.append(document.querySelector('#network-preloads').content.cloneNode(true));
  </script>
  <script type="module">
    if(location.protocol!=='file:' && !document.documentElement.classList.contains('return-visit'))
      import('./js/film/opening-plan.js?v=buffer8').then(m=>m.hintOpening());
  </script>
  <link rel="stylesheet" href="css/main.css?v=20261118-score">
  <link rel="stylesheet" href="css/sections.css?v=20261118-pointer">
  <link rel="stylesheet" href="css/sound.css?v=20261118-polish">
  <link rel="stylesheet" href="css/film-entry.css?v=20261119">
  <script type="module">if(location.protocol!=='file:') import('./js/polisher-cursor.js?v=20261118-pointer');</script>
  <script type="importmap">{"imports":{"three":"./js/vendor/three/three.module.min.js","three/addons/":"./js/vendor/three/addons/"}}</script>
  <link rel="stylesheet" href="css/studio.css?v=studio-90759806296-v1">
  <script>
    if(location.protocol==='file:'){
      const css=document.createElement('link');css.rel='stylesheet';css.href='offline/fonts.css';document.head.append(css);
    }
  </script>
</head>
<body class="is-loading">
  <canvas id="gl" aria-hidden="true"></canvas>
  <canvas id="atmo" aria-hidden="true"></canvas>
  <div class="shade" aria-hidden="true"></div>

  <dialog open class="preloader" id="preloader" aria-label="Вступление Brendauto">
    <svg class="loader-polisher" viewBox="0 0 200 160" aria-hidden="true">
      <defs><radialGradient id="loader-surface"><stop stop-color="#c6e7f5" stop-opacity=".25"/><stop offset="1" stop-color="#8cafc8" stop-opacity="0"/></radialGradient><linearGradient id="loader-metal"><stop stop-color="#5c626b"/><stop offset=".45" stop-color="#25282e"/><stop offset="1" stop-color="#111218"/></linearGradient></defs>
      <ellipse cx="100" cy="109" rx="87" ry="31" fill="url(#loader-surface)"/>
      <g class="loader-swirls" fill="none" stroke="#a3adb9" stroke-width=".65"><path d="M28 105c15-17 62-16 87-5s26 22 5 27M44 121c-4-20 64-27 98-6M70 98c33-9 90 8 83 25"/></g>
      <path class="loader-clean-trail" d="M30 118c45 14 98 13 137-4" fill="none" stroke="#d2edfa" stroke-width="1.2" stroke-linecap="round"/>
      <g class="loader-machine"><g transform="translate(65 35) scale(2.2)"><ellipse cx="15" cy="32" rx="13" ry="6" fill="#dce0dc"/><ellipse class="loader-pad" cx="15" cy="30" rx="12" ry="5" fill="#f8f4e8" stroke="#c0b6a2" stroke-width=".5"/><path d="M8 25v-7c0-5 5-8 10-7l8 2 18-1c4 0 5 7 1 9l-19 3-3 5H9Z" fill="url(#loader-metal)" stroke="#99a4af" stroke-width=".5"/><path d="m27 13 15-1c5 0 6 6 1 8l-16 2Z" fill="#e11d48"/><path d="M10 17c3-3 8-4 12-2M47 17l5 1" fill="none" stroke="#c8d2df" stroke-width=".7"/><path d="M11 22h10v6H11Z" fill="#444b54"/></g></g>
      <g class="loader-spark" fill="none" stroke="#e6f4ff" stroke-linecap="round"><path d="M57 116v8m-4-4h8M138 104v6m-3-3h6"/></g>
    </svg>
    <img class="studio-seal" src="assets/studio/logo.webp" alt=""><div class="preloader__brand" data-brand-name>Brendauto</div>
    <p class="loader-status" id="preloaderLabel" role="status">Моем кузов…</p>
    <small class="loader-tagline">Москва, Тушино</small>
    <button type="button" class="start-hint" hidden>Смотреть фильм</button>
  </dialog>
  <script>performance.mark('lumen-preloader');</script>

  <header class="site-header" id="header">
    <a class="logo" href="#top" aria-label="На главную"><img class="studio-mark" src="assets/studio/logo.webp" alt=""><span class="logo__name" data-brand-name>Brendauto</span><span class="logo__desc" data-brand-descriptor>детейлинг и оклейка</span></a>
    <nav class="nav" aria-label="Разделы">
      <a href="#calc" data-nav="calc">Услуги и цены</a>
      <a href="#works" data-nav="works">Фотографии</a>
      <a href="#contacts" data-nav="contacts">Контакты</a>
    </nav>
    <div class="header-actions">
      <button class="sound" id="soundToggle" type="button" aria-pressed="false" aria-label="Включить звук">
        <span class="sound__bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        <span class="sound__caption" aria-hidden="true">Звук</span>
      </button>
      <a class="header-phone" id="hPhone" href="tel:+79168084008" aria-label="Телефон">+7 (916) 808-40-08</a>
      <a class="btn btn--primary btn--small magnetic" href="#contacts" data-cta="header"><span class="btn__label">Записаться</span></a>
      <button class="burger" id="menuToggle" type="button" aria-expanded="false" aria-controls="menu" aria-label="Открыть меню"><span></span><span></span></button>
    </div>
  </header>
  <div class="menu" id="menu" hidden></div>

  <main id="top">
    <section class="film" id="film" aria-label="Как мы работаем">
      <div id="filmRoom" class="film-room" hidden>
        <div class="film-room__copy">
          <span class="eyebrow"><span data-brand-name>Brendauto</span> · В студии</span>
          <div class="film-room__titles"><h2>Готовим кадры мойки…</h2></div>
          <p>Фильм готовится в полном качестве. Пока можно посмотреть услуги и цены.</p>
          <a class="btn btn--ghost" href="#calc">Услуги и цены</a>
          <button class="btn btn--ghost" type="button" hidden>Повторить загрузку</button>
        </div>
      </div>
      <div class="film__sticky">
        <div class="hero hero--pending" id="hero">
          <p class="eyebrow" id="heroEyebrow"></p>
          <h1 class="hero__title" id="heroTitle"></h1>
          <p class="hero__sub" id="heroSub"></p>
          <div class="hero__ctas">
            <a class="btn btn--primary magnetic" href="#calc" id="heroCta" data-cta="hero"><span class="btn__label"></span></a>
            <a class="btn btn--ghost" href="#film" id="heroCta2" data-cta="watch"><span class="btn__label"></span></a>
          </div>
          <ul class="trust" id="trust"></ul>
        </div>
        <div class="chapters" id="chapters"></div>
        <aside class="hud" id="hud" aria-hidden="true">
          <div class="hud__rail"><span class="hud__fill" id="hudFill"></span></div>
          <ol class="hud__list" id="hudList"></ol>
        </aside>
        <div class="scroll-hint" id="scrollHint" aria-hidden="true"><span>Листайте</span><i></i></div>
        <button class="film-skip" id="filmSkip" type="button" aria-label="Пропустить анимацию и перейти к ценам">
          <span>Пропустить</span>
          <svg class="film-skip__ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 5.5 8 9.5l4-4M4 10l4 4 4-4"/></svg>
        </button>
        <div class="film-buffering" id="filmBuffering" role="status" hidden>Подгружаем сцену…</div>
      </div>
    </section>

    <div class="site" id="site">
      <!-- [H-site] sections are rendered from content/studio.json by js/sections/*; toggle with studio.json → sections -->
      <section class="sec sec--programs" id="programs" aria-labelledby="programsTitle"></section>
      <section class="sec sec--calc" id="calc" aria-labelledby="calcTitle"></section>
      <section class="sec sec--compare" id="compare" aria-labelledby="compareTitle"></section>
      <section class="sec sec--works" id="works" aria-labelledby="worksTitle"></section>
      <section class="sec sec--why" id="why" aria-labelledby="whyTitle"></section>
      <section class="sec sec--steps" id="steps" aria-labelledby="stepsTitle"></section>
      <section class="sec sec--reviews" id="reviews" aria-labelledby="reviewsTitle"></section>
      <section class="sec sec--faq" id="faq" aria-labelledby="faqTitle"></section>
      <section class="sec sec--booking" id="booking" aria-labelledby="bookingTitle"></section>
      <section class="sec sec--contacts" id="contacts" aria-labelledby="afterTitle">
        <div class="wrap contacts">
          <div class="contacts__info">
            <div class="sec__head-main"><p class="eyebrow">Контакты</p>
            <h2 class="sec__title" id="afterTitle"><span class="line" style="--i:0"><span class="line__inner">Как нас</span></span><span class="line line--accent" style="--i:1"><span class="line__inner">найти</span></span></h2></div>
            <div class="contacts__grid">
              <a class="contact" id="cPhone" href="#"><span class="contact__k">Автомойка</span><span class="contact__v"></span></a>
              <a class="contact" id="cDetailPhone" href="#" hidden><span class="contact__k">Детейлинг</span><span class="contact__v"></span></a>
              <a class="contact" id="cTg" href="#" target="_blank" rel="noopener" hidden><span class="contact__k">Telegram</span><span class="contact__v">Открыть группу</span></a>
              <a class="contact" id="cMax" href="#" target="_blank" rel="noopener" hidden><span class="contact__k">MAX</span><span class="contact__v">Онлайн-запись</span></a>
              <div class="contact contact--wide"><span class="contact__k">Часы работы</span><span class="contact__v" id="cHours"></span></div>
              <div class="contact contact--wide"><span class="contact__k">Адрес</span><span class="contact__v" id="cAddr"></span></div>
            </div>
            <div class="contacts__how" id="cHow"></div>
          </div>
          <div class="map" id="map"></div>
        </div>
      </section>
    </div>
  </main>

  <footer class="footer" id="footer">
    <div class="wrap">
      <div class="footer__top">
        <div class="footer__brand">
          <a class="logo" href="#top" aria-label="Наверх"><img class="studio-mark" src="assets/studio/logo.webp" alt=""><span class="logo__name" data-brand-name>Brendauto</span></a>
          <p><span data-brand-descriptor>детейлинг и оклейка</span> · <span data-brand-city></span></p>
          <div class="footer__social" id="ftSocial"></div>
        </div>
        <div class="footer__col"><p class="footer__k">Разделы</p><ul id="ftNav"></ul></div>
        <div class="footer__col"><p class="footer__k">Контакты</p><ul id="ftContacts"></ul></div>
      </div>
      <div class="footer__bottom">
        <p id="ftYear"></p>
        <a class="footer__up" href="#top" aria-label="Наверх"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></a>
      </div>
      <p class="footer__note" id="ftNote"></p>
      <p class="footer__credits" id="credits"></p>
    </div>
  </footer>

  <div class="mobile-cta" id="mobileCta">
    <a class="btn btn--ghost btn--small" id="mPhone" href="#"><span class="btn__label">Позвонить</span></a>
    <a class="btn btn--primary btn--small" href="#contacts" data-cta="mobile"><span class="btn__label">Записаться</span></a>
  </div>

  <div class="curtain" id="curtain" aria-hidden="true"></div>
  <div class="debug" id="debug" hidden></div>

  <script defer src="js/vendor/gsap.min.js"></script>
  <script defer src="js/vendor/lenis.min.js"></script>
  <script>
    document.addEventListener('DOMContentLoaded',async()=>{
      if(location.protocol!=='file:'){await import('./js/main.js?v=studio-90759806296-v1-tap-calc-2-contact-telegram');return}
      const script=src=>new Promise((resolve,reject)=>{
        const el=document.createElement('script');el.src=src;el.onload=resolve;el.onerror=reject;document.head.append(el);
      });
      try {
        await script('offline/data.js');
        await script('offline/app.js');
      } catch {
        document.getElementById('preloaderLabel').textContent='Не все файлы скопированы. Рядом с index.html нужна папка offline из этого комплекта.';
      }
    },{once:true});
  </script>
</body>
</html>
