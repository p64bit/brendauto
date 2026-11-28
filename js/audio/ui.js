// LUMEN sound · interface sounds (owner: G-sound). Quiet, tuned to the D-major reveal, never on the film fade bus.
import { nz, tone, Voice } from './dsp.js';

export const UI_KINDS = ['hover', 'click', 'toggle-on', 'toggle-off', 'success'];

export class UI extends Voice {
  constructor(E) {
    super(E, 'ui', E.bus.ui, { hall: 0.18 });
    this.always = true; this.last = {};
  }
  play(kind = 'click', t = this.ctx.currentTime + 0.005) {
    const gap = { hover: 0.06, click: 0.04 }[kind] || 0.15;
    if (t - (this.last[kind] || -9) < gap) return; this.last[kind] = t;
    const j = 1 + (this.r() - 0.5) * 0.06;
    if (kind === 'hover') {
      tone(this, t, { f: 2350 * j, f1: 1900 * j, glide: 0.02, a: 0.001, d: 0.014, g: 0.07 });
      nz(this, t, { hp: 5000, a: 0.0004, d: 0.0015, g: 0.05 });
    } else if (kind === 'click') {
      tone(this, t, { f: 880 * j, f1: 620 * j, glide: 0.04, a: 0.001, d: 0.028, g: 0.2 });
      tone(this, t, { type: 'triangle', f: 1320 * j, a: 0.001, d: 0.012, g: 0.05 });
      tone(this, t, { f: 190, f1: 120, glide: 0.03, a: 0.001, d: 0.02, g: 0.16 });
      nz(this, t, { hp: 3500, a: 0.0004, d: 0.002, g: 0.06 });
    } else if (kind === 'toggle-on' || kind === 'toggle-off') {
      const on = kind === 'toggle-on'; const ns = on ? [587.33, 880] : [880, 587.33];
      ns.forEach((fr, i) => {
        const tt = t + i * 0.085;
        tone(this, tt, { f: fr, a: 0.003, d: on ? 0.22 : 0.14, g: on ? 0.13 : 0.08, hall: 0.4 });
        tone(this, tt, { type: 'triangle', f: fr * 2, a: 0.002, d: 0.05, g: 0.025 });
      });
      nz(this, t, { hp: 3000, a: 0.0004, d: 0.002, g: 0.05 });
    } else if (kind === 'success') {
      [587.33, 739.99, 880, 1174.66].forEach((fr, i) => {
        const tt = t + i * 0.075;
        tone(this, tt, { f: fr, a: 0.003, d: 0.3, g: 0.11 - i * 0.012, hall: 0.5, pan: (i - 1.5) * 0.25 });
        tone(this, tt, { f: fr * 2.76, a: 0.001, d: 0.06, g: 0.018, pan: (i - 1.5) * 0.25 });
      });
    }
  }
  update(s, f) { this.life(1, f.dt); }
}
