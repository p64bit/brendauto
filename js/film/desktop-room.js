const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const phrases = ['Наносим полировальную пасту…', 'Полируем лак…', 'Наносим керамику…', 'Располировываем покрытие…', 'Проверяем блеск под светом…'];
const desktop = matchMedia('(min-width: 960px) and (hover: hover) and (pointer: fine)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const failedTitle='Фильм пока не загрузился', readyTitle='Фильм готов';
const easing='cubic-bezier(.22,.65,.3,1)';

// One real heading for assistive technology. Invisible siblings reserve the space
// each translation needs at the current viewport width, including after font swaps.
function reserveTitleSpace(title) {
  const group=title.parentElement;
  for (const text of [...phrases,failedTitle,readyTitle]) {
    const span=document.createElement('span');
    span.textContent=text; span.setAttribute('aria-hidden','true'); group.append(span);
  }
}

function softCopy(node) {
  let sequence=0, animation;
  return async (text) => {
    const id=++sequence, opacity=getComputedStyle(node).opacity;
    animation?.cancel();
    if (still.matches || !node.animate || node.textContent===text) {node.textContent=text; return;}
    animation=node.animate([{opacity},{opacity:0,transform:'translateY(-3px)'}],
      {duration:220,easing:'ease-in',fill:'both'});
    await animation.finished.catch(() => {});
    if (sequence!==id) return;
    node.textContent=text;
    animation.cancel();
    animation=node.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}],
      {duration:440,easing});
    await animation.finished.catch(() => {});
  };
}

async function returnToTop(blocked) {
  const inputs=new AbortController();
  let quietUntil=0;
  const pause=() => {quietUntil=performance.now()+650;};
  for (const type of ['wheel','touchstart','pointerdown','keydown','visibilitychange']) {
    document.addEventListener(type,pause,{passive:true,capture:true,signal:inputs.signal});
  }
  const wait=() => blocked() || performance.now()<quietUntil;
  try {
    for (;;) {
      while (wait()) await delay(120);
      const from=window.scrollY;
      if (from<1) return;
      if (still.matches) {window.scrollTo({top:0,behavior:'instant'}); return;}
      const duration=Math.min(2350,750+390*Math.log1p(from/innerHeight));
      const arrived=await new Promise(resolve => {
        let start;
        const frame=now => {
          if (wait()) {resolve(false); return;}
          start??=now;
          const p=Math.min(1,(now-start)/duration);
          // Smoothstep has zero velocity at both ends, regardless of the distance.
          window.scrollTo({top:from*(1-p*p*(3-2*p)),behavior:'instant'});
          if (p===1) resolve(true); else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      if (arrived) return;
    }
  } finally {inputs.abort();}
}

export function desktopRoom(allowed, gate, getStage) {
  if (!allowed || !desktop.matches || navigator.connection?.saveData) return null;
  const body=document.body, panel=document.querySelector('#filmRoom'), splash=document.querySelector('#preloader');
  const title=panel.querySelector('h2'), note=panel.querySelector('p'), retry=panel.querySelector('button');
  const events=new AbortController();
  const setTitle=softCopy(title), setNote=softCopy(note);
  let active=false, phraseTimer, phrase=0;
  function rotate() {
    phrase=0; void setTitle(phrases[0]);
    phraseTimer=setInterval(() => {void setTitle(phrases[++phrase%phrases.length]);},3000);
  }
  const sharpOpening=() => {
    const stage=getStage();
    return stage?.displayed?.quality==='full' && stage.openingReady();
  };
  function showRoom() {
    if (active) return;
    active=true;
    splash.close?.(); splash.classList.add('in-background');
    panel.hidden=false; body.classList.add('film-preparing'); body.classList.remove('is-loading');
    reserveTitleSpace(title); rotate();
    document.addEventListener('click', event => {
      if (event.isTrusted && event.button===0 && !event.target.closest('#soundToggle')) gate.remember();
    }, {capture:true, signal:events.signal});
  }
  const deadline=performance.now()+1250;
  const timer=setTimeout(() => { if (!sharpOpening()) showRoom(); },1250);
  async function finish() {
    while (!active && !sharpOpening() && performance.now()<deadline) await delay(35);
    clearTimeout(timer);
    if (!active && sharpOpening()) return;
    showRoom();
    while (true) {
      try {
        const stage=getStage();
        if (!stage?.prepareCompleteFilm) throw new Error('Film is unavailable');
        await stage.prepareCompleteFilm();
        break;
      } catch (error) {
        console.warn('[lumen] desktop film:',error?.message || error);
        clearInterval(phraseTimer);
        void setTitle(failedTitle);
        void setNote('Вы можете продолжить знакомство с ателье или попробовать ещё раз.');
        retry.hidden=false;
        await new Promise(resolve => retry.addEventListener('click',resolve,{once:true}));
        if (!getStage()?.prepareCompleteFilm) { location.reload(); return new Promise(() => {}); }
        retry.hidden=true; rotate(); void setNote('Готовим фильм в полном качестве.');
      }
    }
    clearInterval(phraseTimer);
    const copyReady=Promise.all([setTitle(readyTitle),setNote('Сейчас начнётся просмотр.')]);
    const blocked=() => document.hidden || body.classList.contains('menu-open') ||
      document.querySelector('dialog[open]:not(#preloader)') ||
      document.activeElement?.matches('input:not([type=button]):not([type=submit]),textarea,select,[contenteditable=true]');
    let fade;
    for (;;) {
      await Promise.all([copyReady,returnToTop(blocked)]);
      if (blocked() || window.scrollY>1) continue;
      if (!still.matches) {
        fade=document.querySelector('#curtain').animate([{opacity:0},{opacity:1}],
          {duration:320,fill:'forwards',easing:'ease-in-out'});
        await fade.finished;
      }
      if (!blocked() && window.scrollY<=1) break;
      if (fade) {fade.reverse(); await fade.finished; fade.cancel(); fade=null;}
    }
    events.abort(); active=false;
    body.classList.add('is-loading'); body.classList.remove('film-preparing');
    panel.hidden=true;
    splash.classList.remove('in-background'); splash.classList.add('room-arrived');
    if (!splash.open) splash.showModal?.();
    if (fade) {fade.reverse(); fade.finished.then(() => fade.cancel());}
  }
  return {finish, get active(){return active;}};
}

export async function preloadTrack(stage, stream, track) {
  const valid=() => !stage.disposed && stage.vs===stream && !track.broken;
  stream.fullLoading=true;
  stream.delivery.headJob?.ac.abort(); stream.bgAbort?.abort();
  try {
    while (stream.bgRunning && valid()) await delay(25);
    let cursor=0, failure;
    async function worker() {
      while (!failure && valid() && cursor < stream.delivery.count) {
        const part=cursor++;
        if (track.source.missing(part*stream.delivery.stride,stream.delivery.end(part)) < 0) continue;
        for (let attempt=0;attempt<2;attempt++) {
          const controller=new AbortController();
          stage.controllers.add(controller);
          let timeout;
          const progress=() => {clearTimeout(timeout); timeout=setTimeout(() => controller.abort(),45000);};
          progress();
          try { await track.source.load(part,controller.signal,'low',progress); break; }
          catch (error) { if (attempt===1) failure=error; }
          finally { clearTimeout(timeout); stage.controllers.delete(controller); }
          if (!valid()) break;
        }
      }
    }
    await Promise.all([worker(),worker()]);
    if (failure || !valid() || track.source.frames!==stream.n || track.source.received!==track.source.bytes)
      throw failure || new Error('Incomplete film');
    stage.loaded=track.source.frames; stage.bytes=stream.delivery.stats().bytes;
    stage.x=stage.target=0;
    const start=performance.now();
    do {
      stage.wantStreamDecodes(); stage.render();
      if (stage.openingReady()) return;
      if (!valid() || performance.now()-start>5000) throw new Error('Opening frame unavailable');
      await delay(25);
    } while (true);
  } finally {stream.fullLoading=false;}
}

export async function preloadMovie(stage) {
  const spec=stage.man.desktopMovie, view=stage.scrub;
  if (!spec || !view) throw new Error('Full movie unavailable');
  if (view.video?.hasAttribute('src')) {
    view.video.pause(); view.video.removeAttribute('src'); view.video.load();
  }
  const chunks=[];
  const failed=view.failedMovieParts ??= new Set();
  for (const part of spec.parts) {
    if (stage.scrub!==view || stage.disposed) throw new Error('View changed');
    const controller=new AbortController();
    stage.controllers.add(controller);
    let timer;
    const progress=() => { clearTimeout(timer); timer=setTimeout(() => controller.abort(),45000); };
    try {
      progress();
      const response=await fetch(stage.F.base+'/'+part.src,{cache:failed.has(part.src)?'reload':'force-cache',priority:'low',signal:controller.signal});
      if (!response.ok) throw new Error('Film download failed');
      const reader=response.body.getReader(), buffers=[]; let received=0;
      for (;;) {
        const {value,done}=await reader.read(); if (done) break;
        progress(); received+=value.byteLength;
        if (received>part.bytes) throw new Error('Unexpected movie size');
        buffers.push(value);
      }
      if (received!==part.bytes) throw new Error('Incomplete movie file');
      chunks.push(new Blob(buffers)); failed.delete(part.src);
    } catch (error) { controller.abort(); failed.add(part.src); throw error; }
    finally { clearTimeout(timer); stage.controllers.delete(controller); }
  }
  const movie=new Blob(chunks,{type:'video/mp4'});
  if (movie.size!==spec.bytes) throw new Error('Incomplete movie');
  const url=URL.createObjectURL(movie), video=document.createElement('video');
  video.muted=video.defaultMuted=video.playsInline=true; video.preload='auto';
  try {
    await new Promise((resolve,reject) => {
      const timeout=setTimeout(() => reject(new Error('Movie decoder timed out')),9000);
      video.onloadeddata=() => { clearTimeout(timeout); resolve(); };
      video.onerror=() => { clearTimeout(timeout); reject(new Error('Movie decoder unavailable')); };
      video.src=url; video.load();
    });
    if (stage.scrub!==view || video.videoWidth!==spec.w || video.videoHeight!==spec.h) throw new Error('Full movie cannot be displayed');
    stage.closeStream(); view.close(); view.native=true; view.failedNative=false;
    view.video=video; view.completeURL=url; view.nativeSince=performance.now();
    video.setAttribute('aria-hidden','true'); video.style.cssText='position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(video); stage.x=0; stage.key=''; stage.render();
    stage.loaded=stage.F.total; stage.bytes=movie.size;
  } catch (error) { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); throw error; }
}
