import {publishedPrograms} from './programs.js';
import {esc,money} from './util.js';
const link=(url,label)=>'<a class="cl-link" target="_blank" rel="noopener" href="'+esc(url)+'">'+esc(label)+'</a>';
export function renderPrograms(el,c){
 const programs=publishedPrograms(c);
 if(!programs.length){el.remove();return}
 const items=new Map(c.prices.groups.flatMap(g=>g.items.map(it=>[it.name,it])));
 el.innerHTML='<div class="wrap cl-wrap"><div class="cl-heading"><div><h2 id="programsTitle" class="cl-title">'+esc(c.programHeading.title)+'</h2><p class="mm-gallery__lead">'+esc(c.programHeading.intro)+'</p></div><a class="cl-link" href="'+esc(c.prices.url)+'" target="_blank" rel="noopener">Прайс на Картах</a></div><div class="mm-packages">'+programs.map((p,i)=>{
   const it=items.get(p.ref);
   return '<article class="cl-package">'+(p.image?'<img loading="lazy" src="'+esc(p.image)+'" alt="'+esc(p.alt||'')+'">':'')+'<div class="cl-package__copy"><h3>'+esc(p.label||p.ref)+'</h3><p>'+esc(p.description||'')+'</p><div class="mm-package-action"><strong>'+(it.fromPrice?'от ':'')+money(it.price)+'</strong><a class="btn btn--primary btn--small" href="#calc" data-add-program="'+i+'"><span class="btn__label">Добавить в расчёт</span></a></div></div></article>';
 }).join('')+'</div></div>';
 el.addEventListener('click',e=>{const a=e.target.closest('[data-add-program]');if(a)document.dispatchEvent(new CustomEvent('studio:program',{detail:programs[Number(a.dataset.addProgram)].ref}))});
}
export function renderWorks(el,c){
 const s=c.works,all=s.photos||[];
 el.innerHTML='<div class="wrap cl-wrap"><div class="cl-heading"><div><h2 class="cl-title" id="worksTitle">'+esc(s.title)+'</h2>'+(s.text?'<p class="mm-gallery__lead">'+esc(s.text)+'</p>':'')+'</div>'+link(s.url,'Галерея на Картах')+'</div><div class="cl-photos"></div><button class="cl-more" type="button">Показать ещё</button></div>';
 const box=el.querySelector('.cl-photos'),more=el.querySelector('.cl-more');
 const dialog=document.createElement('dialog');dialog.className='cl-viewer';dialog.setAttribute('aria-label','Просмотр фотографии');dialog.setAttribute('data-lenis-prevent','');document.body.append(dialog);
 dialog.innerHTML='<button class="cl-close" type="button" aria-label="Закрыть просмотр">Закрыть</button><img alt=""><div class="cl-pager"><button type="button" aria-label="Предыдущее фото">‹</button><span aria-live="polite"></span><button type="button" aria-label="Следующее фото">›</button></div>';
 const [prev,next]=dialog.querySelectorAll('.cl-pager button');let selected=0,n=0;
 function select(i){selected=(i+all.length)%all.length;const p=all[selected],img=dialog.querySelector('img');img.src=p.src;img.alt=p.caption;dialog.querySelector('span').textContent=(selected+1)+' / '+all.length+' · '+p.caption+(p.credit?' · '+p.credit:'');}
 function add(qty){const end=Math.min(all.length,n+qty);for(;n<end;n++){const i=n,p=all[i],b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Открыть фото: '+p.caption);b.innerHTML='<img src="'+esc(p.thumb)+'" loading="lazy" decoding="async" alt="'+esc(p.caption)+'">';b.onclick=()=>{select(i);dialog.showModal()};box.append(b)}more.hidden=n===all.length;more.textContent='Показать ещё ('+(all.length-n)+')';}
 add(6);more.onclick=()=>add(12);prev.onclick=()=>select(selected-1);next.onclick=()=>select(selected+1);
 dialog.querySelector('.cl-close').onclick=()=>dialog.close();dialog.onclick=e=>{if(e.target===dialog)dialog.close()};dialog.onkeydown=e=>{if(e.key==='ArrowLeft'){e.preventDefault();select(selected-1)}else if(e.key==='ArrowRight'){e.preventDefault();select(selected+1)}};
}
export function renderReviews(el,c){
 const r=c.reviews;
 el.innerHTML='<div class="wrap cl-score"><div class="cl-score-number">'+esc(r.rating)+'<small>из 5</small></div><div><h2 id="reviewsTitle">'+esc(r.title)+'</h2><p>'+esc(r.count)+' · '+esc(r.reviewCount)+' на Яндекс Картах</p>'+link(r.url,'Прочитать отзывы')+'</div></div>';
}
