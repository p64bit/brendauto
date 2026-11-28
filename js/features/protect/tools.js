// PROTECT · installer tools (owner: Agent E · protect): hard-card squeegee with felt buffer (round 2: the ceramic
// applicator, microfibre towel and IR lamp are gone). Procedural geometry (no external assets). Poses = pure functions.
import * as THREE from 'three';
import { sqPose } from './timing.js';
import { surfAt, sheetDir, rrSlab, phys, frame } from './common.js';

const V = () => new THREE.Vector3();
const _p = V(), _n = V(), _m = V(), _b = V(), _up = V(), _w = V();

function holder(group, name) { const g = new THREE.Group(); g.name = name; g.matrixAutoUpdate = false; g.visible = false; group.add(g); return g; }

export function createTools(ctx, group) {
  // ---------- squeegee: 21 cm blue hard card + dark felt buffer on the working edge ----------
  const sq = holder(group, 'protect.squeegee');
  const card = new THREE.Mesh(rrSlab(0.21, 0.072, 0.0042, 0.012, 0.0012), phys({ color: '#1f63d8', roughness: 0.32, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2 }, 0.9));
  card.position.y = 0.036 + 0.004; sq.add(card);
  const felt = new THREE.Mesh(rrSlab(0.214, 0.011, 0.0062, 0.002, 0.0015, 3), phys({ color: '#26272b', roughness: 0.95, sheen: 1, sheenColor: new THREE.Color('#7d7f86'), sheenRoughness: 0.5 }, 0.6));
  felt.position.y = 0.0055; sq.add(felt);
  // embossed logo strip (subtle lighter band)
  const band = new THREE.Mesh(rrSlab(0.12, 0.012, 0.0046, 0.004, 0.0008, 3), phys({ color: '#8ab4ff', roughness: 0.4, metalness: 0.0 }, 0.9));
  band.position.y = 0.055; sq.add(band);

  const P = {}, Q = {};
  function place(holderObj, s, t, ms, mt, lift, tilt, yawMode) {
    surfAt(s, t, P); _n.set(P.n.x, P.n.y, P.n.z);
    sheetDir(s, t, ms, mt, P.n, _m); // motion direction on the surface
    _p.set(P.x, P.y, P.z).addScaledVector(_n, 0.0015).addScaledVector(_up.set(0, 1, 0), lift);
    return { n: _n, m: _m };
  }

  return {
    update(S, f) {
      // squeegee
      sq.visible = !!S.sqVis;
      if (sq.visible) {
        sqPose(S.q, Q); place(sq, Q.s, Q.t, Q.ms, Q.mt, Q.lift);
        _b.crossVectors(_n, _m).normalize();               // blade line (perpendicular to motion, in the surface)
        const lean = 0.85 - 0.2 * Q.contact;                // card leans back ~40-50 deg, trailing the blade
        _w.copy(_n).multiplyScalar(Math.cos(lean)).addScaledVector(_m, -Math.sin(lean));
        frame(sq, _p, _b, _w);
      }
    },
    warmup() { sq.visible = true; },
  };
}
