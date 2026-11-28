import { money, fmt } from './util.js';

export function tariff(item, vehicle, diameter) {
  if (!item) return { value:null, display:'По запросу', reason:'missing' };
  if (item.quoteOnly) return { value:null, display:'По запросу', reason:'quote' };
  if (!item.tariffs) return { value:item.price, display:(item.fromPrice?'от ':'')+money(item.price), from:!!item.fromPrice };
  if (vehicle?.endsWith('-any') && item.family === vehicle.slice(0,-4) && item.tariffs.every(r=>r.classes&&!r.diameters)) {
    const price=Math.min(...item.tariffs.map(r=>r.price));
    return { value:price, display:'от '+money(price), from:true };
  }
  const candidates=item.tariffs.filter(r=>!r.classes||r.classes.includes(vehicle));
  if (!diameter && candidates.some(r=>r.diameters)) return { value:null, display:'Выберите R', reason:'diameter' };
  const active=candidates.filter(r=>!r.diameters||r.diameters.includes(diameter));
  if (!active.length) return { value:null, display:'По запросу', reason:'missing' };
  const variants=[...new Set(active.map(r=>r.price))].sort((a,b)=>a-b);
  if(variants.length>1)return { value:null, display:variants.map(fmt).join(' / ')+' ₽', reason:'ambiguous' };
  return { value:variants[0], display:money(variants[0]), from:false };
}
