// Pointer-only ornament. Native selection, form cursors and keyboard focus are retained.
const pointerMedia=matchMedia('(min-width:769px) and (hover:hover) and (pointer:fine)');
if(pointerMedia.matches){
  const pointer=document.createElement('div');pointer.className='polisher-pointer pointer-hidden';pointer.setAttribute('aria-hidden','true');
  pointer.innerHTML=`<svg viewBox="0 0 52 42"><g class="cursor-machine"><ellipse class="cursor-pad" cx="15" cy="31" rx="12" ry="6"/><path d="M8 25v-7c0-5 5-8 10-7l8 2 18-1c4 0 5 7 1 9l-19 3-3 5H9Z" fill="#191c23" stroke="#9ca7b4" stroke-width=".7"/><path d="m27 13 15-1c5 0 6 6 1 8l-16 2Z" fill="#c51b45"/><path d="M10 17c3-3 8-4 12-2" fill="none" stroke="#d5dde6" stroke-width="1"/><path d="M11 22h10v6H11Z" fill="#424852"/><ellipse cx="15" cy="29" rx="11" ry="4" fill="#393f49"/><path d="m47 17 4 1" stroke="#b3bdcb" fill="none"/></g></svg>`;
  document.body.append(pointer);
  const root=document.documentElement;let x=0;
  const hide=()=>{
    pointer.classList.add('pointer-hidden');
    pointer.classList.remove('pointer-working','pointer-active');
    root.classList.remove('polisher-cursor');
  };
  const update=event=>{
    const target=event.target;
    if(!pointerMedia.matches || event.pointerType==='touch' || !(target instanceof Element) ||
      target.closest('input,textarea,select,dialog,.ba__stage,.rv__track') || target.isContentEditable) return hide();
    pointer.classList.remove('pointer-hidden');root.classList.add('polisher-cursor');
    pointer.style.transform=`translate3d(${event.clientX-12}px,${event.clientY-30}px,0)`;
    pointer.style.setProperty('--cursor-tilt',Math.max(-9,Math.min(9,(event.clientX-x)*.4))+'deg');x=event.clientX;
    pointer.classList.toggle('pointer-active',!!target.closest('button,a,label,[role="button"],[role="radio"]'));
  };
  document.addEventListener('pointerover',update,{passive:true});
  document.addEventListener('pointermove',update,{passive:true});
  document.addEventListener('pointerdown',()=>pointer.classList.add('pointer-working'));
  window.addEventListener('pointerup',()=>pointer.classList.remove('pointer-working'));
  window.addEventListener('pointercancel',hide);window.addEventListener('blur',hide);
  pointerMedia.addEventListener('change',hide);
  document.addEventListener('pointerout',event=>{if(!event.relatedTarget)hide();});
  document.addEventListener('keydown',event=>{if(event.key==='Tab')hide();});
}
