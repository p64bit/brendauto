import { $, $$, esc, fmt, money, icon, head, state, setCls, onCls, tweenNum, goal } from './util.js';
import { carSVG } from './car-diagram.js';

import { publishedPrograms } from './programs.js';
import { createSelection } from './calc-selection.js';
import { tariff } from './calc-tariff.js';

function arrangeCards(container) {
 const cards=[...container.children], wide=matchMedia('(min-width:821px)');
 let lanes=[],frame=0;
 function balance(){
   frame=0;if(lanes.length!==2)return;
   const gap=parseFloat(getComputedStyle(lanes[0]).rowGap)||0;
   for(let i=0;i<cards.length;i++){
     const diff=lanes[0].offsetHeight-lanes[1].offsetHeight;
     const tall=lanes[diff>0?0:1],short=lanes[diff>0?1:0],last=tall.lastElementChild;
     // Only move a trailing card when this makes the two bottom edges closer.
     if(!last||last.contains(document.activeElement)||last.querySelector('[aria-expanded="true"]')||
        Math.abs(diff)<=last.offsetHeight+gap+1)break;
     const next=[...short.children].find(el=>cards.indexOf(el)>cards.indexOf(last));
     short.insertBefore(last,next||null);
   }
 }
 const requestBalance=()=>{if(!frame)frame=requestAnimationFrame(balance)};
 const observer=new ResizeObserver(requestBalance);
 function place(){
   observer.disconnect();cancelAnimationFrame(frame);frame=0;lanes=[];
   const focus=container.contains(document.activeElement)?document.activeElement:null;
   const shown=cards.filter(card=>!card.hidden);
   if(wide.matches && shown.length>1){
     lanes=[0,1].map(()=>Object.assign(document.createElement('div'),{className:'opt-column'}));
     shown.forEach((card,i)=>lanes[i%2].append(card));container.replaceChildren(...lanes,...cards.filter(card=>card.hidden));
     lanes.forEach(lane=>observer.observe(lane));requestBalance();
   }else container.replaceChildren(...cards);
   container.classList.toggle('opts--solo',shown.length===1);
   focus?.focus({preventScroll:true});
 }
 place();wide.addEventListener('change',place);return place;
}

export function renderCalc(el, cfg, api) {
 const C=cfg.calc, classes=cfg.classes;
 const direct=cfg.contacts.telegramDirect,wa=cfg.contacts.whatsapp;
 const catalogue=new Map(cfg.prices.groups.flatMap(g=>g.items.map(it=>[it.name,it])));
 let diameter=0;
 const quantities=new Map(), entry=ref=>catalogue.get(ref);
 const requiresDiameter=it=>it?.tariffs?.some(r=>r.diameters);
 const vehicle=()=>classes[state.cls];
 const rate=ref=>tariff(entry(ref),vehicle()?.id,diameter);
 const format=ref=>rate(ref).display+(entry(ref)?.unit&&rate(ref).value!=null?' / '+entry(ref).unit:'');
 const programs=publishedPrograms(cfg);
 const zoneList=C.zones||[], presets=C.presets||[];
 const selections=Object.fromEntries(['car','moto'].map(key=>[key,createSelection(catalogue.values(),programs,zoneList,presets,C.exclusiveSets,C.combinations)]));
 let family=vehicle().family,selection=selections[family];
 const zoneOnly=new Map(zoneList.filter(z=>!z.ref).map(z=>[selection.zoneKey(z.id),z]));
 const inclusionText=owner=>programs.some(p=>p.ref===owner)?'В комплексе':presets.some(p=>p.ref===owner)?'В наборе':'В стоимости услуги';
 const hasPpf=zoneList.length>0;
 const cards=new Map();
 for(const group of cfg.prices.groups)for(const it of group.items){
   const name=it.calcCard||group.title;
   if(!cards.has(name))cards.set(name,[]);
   cards.get(name).push(it);
 }
 const order=[...new Set([...(C.cardOrder||[]),...cards.keys()])].filter(name=>cards.has(name));
 const box='<span class="opt__box" aria-hidden="true">'+icon('check')+'</span>';
 const input=it=>`<input type="checkbox" data-service="${esc(it.name)}" aria-label="${esc(it.name)}">`;
 const hint=it=>esc(it.name+': '+format(it.name));
 const qtyHTML=it=>it.unit?`<label class="mm-qty" data-qty-wrap hidden>Количество <select data-qty="${esc(it.name)}" aria-label="Количество: ${esc(it.name)}">${[1,2,3,4,5,6,7,8].map(n=>`<option value="${n}">${n}</option>`).join('')}</select></label>`:'';
 const option=it=>`<div class="mm-option"><label title="${hint(it)}">${input(it)}<span><em>${esc(it.calcLabel||it.name)}</em><b data-option-rate></b></span></label>${it.quoteOnly?`<small class="mm-quote-note">${esc(it.desc)}</small>`:''}${qtyHTML(it)}</div>`;
 const cardHTML=(name,i)=>{
   const items=cards.get(name),it=items[0],one=items.length===1;
   const priceHTML='<b class="opt__price" data-card-price></b>';
   if(one)return `<div class="opt" data-service-group="${esc(name)}"><label class="opt__head" title="${hint(it)}">${input(it)}${box}<span class="opt__name">${esc(it.calcLabel||it.calcCard||it.name)}</span>${priceHTML}</label>${qtyHTML(it)}</div>`;
   const open=(C.initialCards||[]).includes(name),id='calc-variants-'+i;
   return `<div class="opt opt--choices" data-service-group="${esc(name)}"><button class="opt__head" type="button" data-card-toggle aria-expanded="${open}" aria-controls="${id}">${box}<span class="opt__name">${esc(name)}</span>${priceHTML}</button>
   <div class="opt__vars" id="${id}" role="group" aria-label="${esc(name)}"${open?'':' hidden'}>${items.map(option).join('')}<small data-coverage-note hidden></small>${hasPpf&&name===C.zoneGroup?'<a class="opt__map" href="#calc-zones">Выбрать на схеме</a>':''}</div></div>`;
 };
 const services=[...catalogue.values()];
 const families=[...new Set(classes.map(c=>c.family))].filter(f=>services.some(it=>it.family===f));
 const sizes=(C.diameters||[]).filter(n=>services.some(it=>it.tariffs?.some(r=>r.diameters?.includes(n))));
 const pricingSignature=c=>JSON.stringify(services.filter(it=>it.family===c.family).map(it=>
   [0,...sizes].map(d=>{const r=tariff(it,c.id,d);return [r.value,r.display,r.reason];})));
 const hasClassPrices=families.some(f=>{
   const known=classes.filter(c=>c.family===f&&!c.id.endsWith('-any'));
   return known.length>1&&new Set(known.map(pricingSignature)).size>1;
 });
 const showVehicle=families.length>1||hasClassPrices;
 const typesOnly=families.length>1&&!hasClassPrices;
 const shownClasses=classes.map((c,i)=>({c,i})).filter(({c,i})=>families.includes(c.family)&&
   (!typesOnly||classes.findIndex(v=>v.family===c.family)===i));
 const classTitle=typesOnly?'Тип транспорта':families.length===1&&families[0]==='car'?'Класс автомобиля':'Класс транспорта';
 const hasVehicleStep=showVehicle||sizes.length>0;
 const optionHTML=({c,i})=>`<option value="${i}"${i===state.cls?' selected':''}>${esc(c.label)}</option>`;
 const classHTML=typesOnly||families.length===1?shownClasses.map(optionHTML).join(''):
   families.map(f=>`<optgroup label="${f==='car'?'Автомобиль':'Мототехника'}">${shownClasses.filter(({c})=>c.family===f).map(optionHTML).join('')}</optgroup>`).join('');
  el.innerHTML = `<div class="wrap">
    ${head(C, 'calcTitle')}
    <div class="calc">
      <div class="calc__main">
        ${hasVehicleStep?`<div class="calc__step" data-rv><p class="calc__k"><span>1</span>${showVehicle?'Транспорт':'Колёса'}</p>
        ${showVehicle?`<label class="mm-class"><span>${classTitle}</span><select data-class${C.classHint?' aria-describedby="classHint"':''}>${classHTML}</select></label>
        ${C.classHint?`<p class="mm-class-note" id="classHint">${esc(C.classHint)}</p>`:''}`:''}
        ${sizes.length?`<label class="duck-diameter"><span><b>Диаметр диска</b><small>Для работ с колёсами</small></span><select data-diameter aria-label="Диаметр диска"><option value="">Выберите R</option>${sizes.map(n=>`<option value="${n}">R${n}</option>`).join('')}</select></label>`:''}</div>`:''}
        <div class="calc__step" data-rv style="--d:80"><p class="calc__k" data-services-title tabindex="-1"><span>${hasVehicleStep?2:1}</span>Что сделать</p><div class="opts">${order.map(cardHTML).join('')}</div></div>
        ${hasPpf ? `<div class="calc__step calc__ppf" id="calc-zones" data-ppf hidden><p class="calc__k"><span>${hasVehicleStep?3:2}</span>Зоны плёнки <small>нажмите на детали или выберите готовый набор</small></p>
          <div class="ppf">
            <div class="ppf__presets">${presets.map((p) => `<button type="button" class="chip chip--preset" data-preset="${esc(p.id)}" aria-pressed="false">${esc(p.label)} · <b>${format(p.ref)}</b></button>`).join('')}<button type="button" class="chip chip--ghost" data-zclear>Очистить</button></div>
            <div class="ppf__car">${carSVG(zoneList)}</div>
            <div class="ppf__chips" role="group" aria-label="Зоны оклейки">${zoneList.map((z) => `<label class="chip chip--zone" data-zchip="${esc(z.id)}"><input type="checkbox" value="${esc(z.id)}"><span>${esc(z.label)}</span><b>${format(z.ref)}</b></label>`).join('')}</div>
          </div>
        </div>` : ''}
      </div>
      <aside class="sum" data-rv style="--d:160" aria-labelledby="sumTitle">
        <p class="sum__k" id="sumTitle">Предварительно${showVehicle?' · <span data-clsname></span>':''}</p>
        <p class="sum__v"><span class="cl-sum-prefix">от</span> <b data-min>0</b><i data-currency>₽</i></p>
        <p class="sum__days">${icon('clock')}<span data-status></span></p>
        <ul class="sum__lines" data-lines></ul>
        <button class="mm-reset" type="button" data-reset hidden>Сбросить услуги</button>
        <label class="mm-model" for="mm-model">Марка и модель <span>(необязательно)</span><input type="text" id="mm-model" placeholder="Например, Volvo XC60" autocomplete="off" maxlength="100" data-model></label>
        <div class="request-draft" data-draft-panel hidden>
          <label for="requestDraft">Текст заявки</label>
          <textarea id="requestDraft" rows="6" data-draft spellcheck="false"></textarea>
          <div class="request-draft__actions">
            <button type="button" class="btn btn--ghost btn--small" data-copy-draft>Скопировать текст</button>
            <button type="button" class="request-draft__restore" data-restore-draft hidden>Обновить по расчёту</button>
          </div>
          <p class="request-draft__feedback" role="status" data-draft-feedback></p>
        </div>
        <a class="btn btn--primary sum__lock"${direct||wa?' target="_blank" rel="noopener"':''} data-lock><span class="btn__label">${icon(direct?'tg':wa?'wa':'phone')} ${direct?'Уточнить в Telegram':wa?'Уточнить в WhatsApp':'Позвонить в студию'}</span></a>
        <p class="sum__note">${esc(C.lockNote || '')}</p>
        <p class="sr-only" aria-live="polite" data-live></p>
      </aside>
      <div class="calc__mini" data-mini-bar><span><small>Итого</small><b data-mini></b></span><a class="btn btn--primary btn--small" ${direct||wa?'target="_blank" rel="noopener" data-lock':'data-draft-jump'}><span class="btn__label">${direct?'В Telegram':wa?'В WhatsApp':'К заявке'}</span></a></div>
    </div>
  </div>`;
  const placeCards=arrangeCards($('.opts',el));
 const ppfBox=$('[data-ppf]',el);
 const wrapGroup=$$('[data-service-group]',el).find(n=>n.dataset.serviceGroup===C.zoneGroup);
 const syncZoneVisibility=(checked=selection.snapshot().checked)=>{if(ppfBox)ppfBox.hidden=!(wrapGroup?.querySelector('[aria-expanded="true"]')||zoneList.some(z=>checked.has(selection.zoneKey(z.id))))};
 const row=(label,ref)=>{
   const r=rate(ref), qty=quantities.get(ref)||1, it=entry(ref);
   const title=label+(requiresDiameter(it)&&diameter?' · R'+diameter:'')+(it?.unit?' · '+qty+' '+it.unit:'');
   const value=r.value==null?null:r.value*qty;
   return {...r,label:title,ref,value,display:value==null?r.display:(r.from?'от ':'')+money(value)};
 };
 function compute(billed){
   const lines=billed.map(ref=>zoneOnly.has(ref)?row('Оклейка: '+zoneOnly.get(ref).label,null):row(ref,ref));
   return {lines,total:lines.reduce((sum,l)=>sum+(l.value??0),0),unknown:lines.some(l=>l.value==null),from:lines.some(l=>l.from)};
 }
 const draftField=$('[data-draft]',el), panel=$('[data-draft-panel]',el);
 const renew=$('[data-restore-draft]',el), feedback=$('[data-draft-feedback]',el), draftJump=$('[data-draft-jump]',el);
 let liveT=0,generated='';
 const sync=()=>{
   const {checked,included,billed}=selection.snapshot(),r=compute(billed);
   const anyZones=zoneList.some(z=>checked.has(selection.zoneKey(z.id)));
   $$('[data-service-group]',el).forEach(group=>{
     const name=group.dataset.serviceGroup,items=cards.get(name),anyZone=name===C.zoneGroup&&anyZones;
     const parts=r.lines.filter(l=>items.some(it=>it.name===l.ref)||(anyZone&&!l.ref));
     let n=0,inside='';
     group.querySelectorAll('[data-service]').forEach(input=>{
       const ref=input.dataset.service;
       input.checked=checked.has(ref);input.disabled=included.has(ref);if(input.checked)n++;
       const owner=included.get(ref);
       if(owner)inside=inclusionText(owner);
       const text=owner?inclusionText(owner):format(ref);
       const label=input.closest('label'), badge=label.querySelector('[data-option-rate]');
       label.title=ref+': '+text+(owner?' ('+owner+')':entry(ref)?.desc?' · '+entry(ref).desc:'');
       if(badge)badge.textContent=text;
       if(included.has(ref))label.dataset.included=text;else delete label.dataset.included;
       input.setAttribute('aria-description',text);
     });
     group.querySelectorAll('[data-qty]').forEach(s=>s.closest('[data-qty-wrap]').hidden=!billed.includes(s.dataset.qty));
     let display;
     if(parts.length){
       const amount=parts.reduce((s,l)=>s+(l.value??0),0);
       display=amount?(parts.some(l=>l.from||l.value==null)?'от ':'')+money(amount):'По запросу';
     }else if(inside){display=inside}
     else if(items.length===1){display=format(items[0].name)}
     else{
       const quotes=items.map(it=>rate(it.name)),known=quotes.filter(q=>q.value!=null).map(q=>q.value);
       display=known.length?'от '+money(Math.min(...known)):quotes.some(q=>q.reason==='diameter')?'Выберите R':'По запросу';
     }
     const badge=group.querySelector('[data-card-price]');
     badge.textContent=display;
     const note=group.querySelector('[data-coverage-note]');
     if(note){
       const owners=[...new Set(items.map(it=>included.get(it.name)).filter(Boolean))];
       note.hidden=!owners.length;
       note.textContent=owners.length?'Для выбора по отдельности снимите '+owners.map(k=>'«'+(entry(k)?.calcLabel||k)+'»').join(', ')+'.':'';
     }
     group.classList.toggle('is-on',Boolean(n||anyZone));
   });
   if(ppfBox){
     syncZoneVisibility(checked);
     $$('.z',ppfBox).forEach(z=>{const key=selection.zoneKey(z.dataset.zone);z.classList.toggle('is-on',checked.has(key));z.classList.toggle('is-included',included.has(key));});
     $$('[data-zchip]',ppfBox).forEach(ch=>{
       const key=selection.zoneKey(ch.dataset.zchip),on=checked.has(key),owner=included.get(key),input=$('input',ch);
       ch.classList.toggle('is-on',on);input.checked=on;input.disabled=!!owner;
       $('b',ch).textContent=owner?inclusionText(owner):format(key);
     });
     $$('[data-preset]',ppfBox).forEach(b=>{
       const p=presets.find(x=>x.id===b.dataset.preset);b.disabled=included.has(p.ref);
       b.setAttribute('aria-pressed',String(checked.has(p.ref)));$('b',b).textContent=b.disabled?'В наборе':format(p.ref);
     });
    }
    const num=$('[data-min]',el),unit=$('[data-currency]',el),pfx=$('.cl-sum-prefix',el),partial=r.total>0&&r.unknown;
    const cls=vehicle().label;
    if(showVehicle)$('[data-clsname]',el).textContent=cls.toLowerCase();
    pfx.hidden=!(r.total && r.from);unit.hidden=!r.total;
    const totalText=r.total?((r.from?'от ':'')+money(r.total)):(r.unknown?'По запросу':'Выберите услуги');
    if(r.total){num.classList.remove('cl-sum-text');tweenNum(num,r.total,api,fmt)}else{api.gsap?.killTweensOf(num.__o||{});num.classList.add('cl-sum-text');delete num.dataset.v;num.textContent=totalText}
    $('[data-mini]',el).textContent=partial?totalText+' + по запросу':totalText;
    $('[data-status]',el).textContent=r.lines.some(l=>l.reason==='diameter')?'Укажите диаметр диска для выбранных работ.':r.lines.some(l=>l.reason==='ambiguous')?'В прайсе на этот диаметр две цены. Уточните тариф в студии.':partial?'Показана сумма известных цен. Остальное уточнит мастер.':r.unknown?'Точную цену выбранных работ уточнит мастер.':'Срок и точную стоимость уточнит мастер.';
    $('[data-lines]',el).innerHTML=r.lines.length?r.lines.map(l=>'<li><span>'+esc(l.label)+'</span><b>'+esc(l.display)+'</b></li>').join(''):'<li>Отметьте нужные услуги</li>';
    const draft=['Здравствуйте! Хочу уточнить стоимость работ в «'+cfg.brand.name+'» '+cfg.contacts.neighborhood+'.','',
      ...r.lines.map(l=>'• '+l.label+(l.value==null?' ('+l.display.toLowerCase()+')':'')),'',...(r.total?['Предварительный расчёт: '+totalText+(partial?' + часть услуг по запросу':'')]:[]),
      ...(showVehicle?['Транспорт: '+cls]:[]),...(r.lines.some(l=>requiresDiameter(entry(l.ref)))?['Диаметр диска: '+(diameter?'R'+diameter:'[укажите]')]:[]),'Марка и модель: '+($('[data-model]',el).value.trim()||'[укажите марку и модель]')].join('\n');
    const valid=r.lines.some(l=>!l.empty);
    const edited=draftField.value!==generated;
    if(!valid || !edited)draftField.value=valid?draft:'';
    if(generated!==draft)feedback.textContent='';
    generated=valid?draft:'';
    panel.hidden=!valid;
    renew.hidden=draftField.value===generated;
    const chat=direct||wa;
    const href=chat?chat.split('?')[0]+'?text='+encodeURIComponent(draftField.value):cfg.contacts.phoneHref;
    if(draftJump){
      if(valid)draftJump.href='#requestDraft';else draftJump.removeAttribute('href');
      draftJump.setAttribute('aria-disabled',String(!valid));
    }
    $('[data-reset]',el).hidden=!valid;
    $$('[data-lock]',el).forEach(a=>{if(valid)a.href=href;else a.removeAttribute('href');a.setAttribute('aria-disabled',String(!valid))});
    clearTimeout(liveT);liveT=setTimeout(()=>{$('[data-live]',el).textContent=partial?totalText+', часть цен по запросу':totalText},220);
  };
  document.addEventListener('studio:program',e=>{
    const p=programs.find(p=>p.ref===e.detail);if(!p)return;
    const picker=$('[data-class]',el), car=classes.findIndex(c=>c.family==='car');
    if (picker&&car>=0&&vehicle().family!=='car') { picker.value=String(car); setCls(car); }
    selection.set(p.ref,true);
    const selectedCard=$$('[data-service]',el).find(x=>x.dataset.service===p.ref)?.closest('.opt');
    const toggle=selectedCard?.querySelector('[data-card-toggle]');
    if(toggle){toggle.setAttribute('aria-expanded','true');selectedCard.querySelector('.opt__vars').hidden=false;}
    sync();
  });
  el.addEventListener('change', e=>{
    const t=e.target;
    if(t.matches('[data-class]')){setCls(+t.value);api.sound?.ui?.();return;}
    if(t.matches('[data-service]'))selection.set(t.dataset.service,t.checked);
    else if(t.matches('[data-diameter]'))diameter=+t.value;
    else if(t.matches('[data-qty]'))quantities.set(t.dataset.qty,+t.value);
    else if(t.closest('[data-zchip]'))selection.set(selection.zoneKey(t.value),t.checked);
    else return;
    api.sound?.ui?.();sync();
  });
  el.addEventListener('input',e=>{if(e.target.matches('[data-model],[data-draft]'))sync();});
  el.addEventListener('click',async e=>{
    const toggle=e.target.closest('[data-card-toggle]');
    if(toggle){
      const open=toggle.getAttribute('aria-expanded')!=='true';
      toggle.setAttribute('aria-expanded',String(open));toggle.closest('.opt').querySelector('.opt__vars').hidden=!open;
      syncZoneVisibility();api.sound?.ui?.();return;
    }
    const z=e.target.closest('.z');if(z){const key=selection.zoneKey(z.dataset.zone),s=selection.snapshot();if(s.included.has(key))return;selection.set(key,!s.checked.has(key));api.sound?.ui?.();sync();return}
    const pb=e.target.closest('[data-preset]');if(pb){const pr=presets.find(p=>p.id===pb.dataset.preset);selection.set(pr.ref,!selection.snapshot().checked.has(pr.ref));api.sound?.ui?.();sync();return}
    if(e.target.closest('[data-zclear]')){selection.clearZones();sync();return}
    if(e.target.closest('[data-reset]')){selection.clearAll();sync();($('[data-class]',el)||$('[data-services-title]',el)).focus({preventScroll:true});return}
    if(e.target.closest('[data-draft-jump]')&&!panel.hidden){draftField.focus({preventScroll:true});return}
    if(e.target.closest('[data-restore-draft]')){draftField.value=generated;sync();draftField.focus({preventScroll:true});return}
    if(e.target.closest('[data-copy-draft]')){
      try {
        await navigator.clipboard.writeText(draftField.value);
        feedback.textContent='Текст заявки скопирован.';
      } catch {
        draftField.focus({preventScroll:true});draftField.select();
        let copied=false;
        try {copied=document.execCommand('copy');} catch {}
        feedback.textContent=copied?'Текст заявки скопирован.':'Текст выделен. Скопируйте его вручную.';
      }
      return;
    }
    if(e.target.closest('[data-lock]'))goal('calc_contact');
  });
  // hover link: SVG zone ↔ chip
  const hover = (id, on) => { $$(`[data-zone="${id}"],[data-zchip="${id}"]`, el).forEach((n) => n.classList.toggle('is-hover', on)); };
  el.addEventListener('pointerover', (e) => { const n = e.target.closest('[data-zone],[data-zchip]'); if (n) hover(n.dataset.zone || n.dataset.zchip, true); });
  el.addEventListener('pointerout', (e) => { const n = e.target.closest('[data-zone],[data-zchip]'); if (n) hover(n.dataset.zone || n.dataset.zchip, false); });

  function showFamily() {
    family=vehicle().family;
    selection=selections[family];
    $$('[data-service-group]',el).forEach(card=>{card.hidden=!cards.get(card.dataset.serviceGroup).some(it=>it.family===family);});
    placeCards();sync();
  }
  onCls(showFamily);
  // mobile mini-bar hides while the full summary is on screen
  const sum = $('.sum', el); const bar = $('[data-mini-bar]', el);
  if ('IntersectionObserver' in window) new IntersectionObserver(([en]) => bar.classList.toggle('is-hidden', en.isIntersecting), { threshold: 0.25 }).observe(sum);
  showFamily();
}
