// [H-site] «Один показ» — the film plays once per page load (realtime stage and frame player alike).
// Watched to the end by scrolling (the final chapter was on screen, then p reached 1) → the film locks: #film collapses to
// one screen (.film--once), scrollTop is compensated by the removed height (also inside Lenis, so momentum keeps going),
// main.js scrollP() returns 1 from now on — scrolling back up shows the car standing in its final look, nothing replays.
// A menu jump straight past the film does not lock (the final chapter was never seen). State lives in memory only.
// ?qa (screenshot tools sample p freely) disables it unless ?once is given; ?once also locks on a direct jump to the end.
export const once = {
  locked: false, seen: false, off: false, o: null,
  // o: { film, lenis: () => Lenis|null, stage: () => stage|null, finalOn: p where the final chapter starts }
  init(o) { const q = new URLSearchParams(location.search); this.o = o; this.seen = this.forced = q.has('once'); this.off = q.has('qa') && !q.has('once'); },
  check(p) {
    if (this.locked || !this.o || this.off) return;
    if (p >= this.o.finalOn && p < 0.999) this.seen = true; else if (p < this.o.finalOn - 0.02 && !this.forced) this.seen = false;
    if (p >= 0.999 && this.seen) this.lock();
  },
  lock() {
    const { film, lenis, stage } = this.o; const html = document.documentElement;
    const before = window.scrollY; const h0 = film.offsetHeight; const anchor = html.style.overflowAnchor;
    const next = film.nextElementSibling; const top0 = next?.getBoundingClientRect().top ?? 0;
    html.style.overflowAnchor = 'none'; // the browser must not "help" — we compensate ourselves
    film.classList.add('film--once'); document.body.classList.add('film-once');
    const d = h0 - film.offsetHeight; const y = Math.max(0, before - d);
    const L = lenis?.();
    if (L) {
      L.animatedScroll -= d; L.targetScroll -= d;
      const A = L.animate; if (A?.isRunning) { A.from -= d; A.to -= d; A.value -= d; }
    }
    window.scrollTo(0, y);
    L?.dimensions?.resize?.();
    this.locked = true;
    stage?.()?.lock?.();
    requestAnimationFrame(() => { html.style.overflowAnchor = anchor; window.dispatchEvent(new Event('resize')); });
    window.dispatchEvent(new CustomEvent('lumen:once', { detail: { removed: d, jump: (next?.getBoundingClientRect().top ?? 0) - top0 } }));
  },
};
