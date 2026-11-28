export function clickStart(splash, sound) {
  const hint = splash.querySelector('.start-hint');
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let requested = false, reveal = null;
  if (splash.showModal) { splash.close(); splash.showModal(); }

  function start() {
    if (requested || document.hidden) return;
    requested = true;
    if (reveal) reveal(true);
    else if (!sound.userMuted) void sound.enable(true);
  }
  // A native click covers mouse, touch, pen and assistive activation.
  splash.addEventListener('click', e => {
    if (e.isTrusted && e.button === 0) start();
  }, options);
  splash.addEventListener('keydown', e => {
    if (e.target === hint || !e.isTrusted || e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    start();
  }, options);
  splash.addEventListener('cancel', e => e.preventDefault(), options);

  const wait = show => new Promise(resolve => {
    reveal = inGesture => {
      listeners.abort();
      show(inGesture);
      resolve();
    };
    if (requested) return reveal(false);
    splash.classList.add('start-ready');
    splash.querySelector('#preloaderLabel').textContent = 'Фильм со звуком';
    hint.hidden = false;
    hint.focus({ preventScroll: true });
  });
  wait.remember = start;
  return wait;
}
