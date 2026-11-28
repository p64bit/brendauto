const ZONES_SVG = {
  sills: { d: 'M222 44H438V50H222Z', m: 1 },
  doors: { d: 'M222 52H438V82H222Z', m: 1 },
  rearFenders: { d: 'M92 82C93 64 103 54 125 52H220V82Z', m: 1 },
  fenders: { d: 'M440 52H538C560 54 574 64 582 84L440 84Z', m: 1 },
  pillars: { d: 'M222 84H438V90L364 96H222Z', m: 1 },
  roof: { d: 'M231 98H362V202H231Q222 202 222 193V107Q222 98 231 98Z' },
  hood: { d: 'M440 87L576 91C589 120 589 180 576 209L440 213Z' },
  bumper: { d: 'M584 87C600 105 606 128 606 150S600 195 584 213L578 209C591 180 591 120 578 91Z' },
  trunk: { d: 'M95 91L166 89V211L95 209C87 180 87 120 95 91Z' },
  rearBumper: { d: 'M88 87L93 91C85 120 85 180 93 209L88 213C72 196 66 172 66 150S72 104 88 87Z' },
  handles: { d: 'M294 60h24v6h-24zM402 60h24v6h-24z', m: 1 },
  mirrors: { d: 'M418 50C416 40 423 31 436 28L447 30C449 38 445 46 439 50Z', m: 1 },
  lights: { d: 'M556 58C574 63 587 75 594 92L584 96C578 82 568 70 550 64Z', m: 1 },
};
export function carSVG(zones) {
  const ids = new Set(zones.map((z) => z.id));
  const g = Object.entries(ZONES_SVG).filter(([id]) => ids.has(id)).map(([id, z]) => `<g class="z" data-zone="${id}"><path d="${z.d}"/>${z.m ? `<path d="${z.d}" transform="matrix(1 0 0 -1 0 300)"/>` : ''}</g>`).join('');
  return `<svg class="car" viewBox="0 0 640 300" aria-hidden="true" focusable="false">
    <rect class="car__wheel" x="118" y="34" width="56" height="12" rx="5"/><rect class="car__wheel" x="118" y="254" width="56" height="12" rx="5"/><rect class="car__wheel" x="472" y="34" width="56" height="12" rx="5"/><rect class="car__wheel" x="472" y="254" width="56" height="12" rx="5"/>
    <path class="car__body" d="M100 40H540C584 44 610 98 612 150S584 256 540 260H100C74 256 58 200 58 150S74 44 100 40Z"/>
    <path class="car__glass" d="M366 98L438 92V208L366 202Z"/><path class="car__glass" d="M170 92L219 98V202L170 208Z"/>
    ${g}
    <path class="car__seam" d="M330 52V82M330 218V248"/>
    <text class="car__lbl" x="628" y="150" transform="rotate(90 628 150)" text-anchor="middle">ПЕРЕД</text>
  </svg>`;
}

