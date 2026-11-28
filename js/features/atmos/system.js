// ATMOSPHERE system (owner: F-lights): drifting dust + the neon sign «brand.neon.text» with its lit wall and haze.
// The sign hangs in slot A (behind the car in the hero shot) until it powers down in REWIND, then moves (while dark)
// to slot B (above the car in the FINAL shot) and re-ignites with the headlights. Visible state = f(p, intro);
// time only drives the slow hum, a rare single-letter wink and the haze drift (all off with ?motion=reduced).
// Reflection in the paint: an emissive proxy of the sign lives in the car's environment map (ctx.addEnvObject);
// the env map is rebuilt only when the sign switches on/off or changes slot (hysteresis, no per-frame PMREM).
// System API (see docs/AGENTS.md): init(ctx), update(f), warmup().
import * as THREE from 'three';
import { createDust } from '../../three/fx.js';
import { buildNeon } from './neon.js';
import { createHaze } from './haze.js';
import { neonPower, neonSlot } from './neon-state.js';

// world placement: position + point the sign faces (the camera of that shot); override with brand.neon.slots
const SLOTS = {
  hero: { pos: [-9.8, 3.4, -12.7], look: [5.95, 2.2, 6.95] },
  final: { pos: [8.9, 3.2, -10.8], look: [-7.35, 2.2, 8.65] },
};
const CAR_C = new THREE.Vector3(0, 0.6, 0);
const Y = new THREE.Vector3(0, 1, 0);

export default {
  id: 'atmos',
  init(ctx) {
    this.dust = createDust(ctx.scene, ctx.T.dust);
    this.fxU = ctx.fxU; this.neon = null; this.stage = ctx.stage;
    // depth haze (?haze=0 switches it off for A/B checks)
    this.haze = new URLSearchParams(location.search).get('haze') === '0' ? null : createHaze(ctx.scene, ctx.fxU, {}, ctx.tier);
    const cfg = ctx.cfg?.brand?.neon || {};
    if (cfg.enabled === false || !cfg.text) return;
    const N = buildNeon(cfg, ctx.tier);
    this.neon = N;
    ctx.scene.add(N.group);
    this.slots = {};
    const o = new THREE.Object3D(); const t = new THREE.Vector3();
    for (const [k, s] of Object.entries({ ...SLOTS, ...(cfg.slots || {}) })) {
      o.position.fromArray(s.pos); o.lookAt(t.fromArray(s.look));
      this.slots[k] = { pos: o.position.clone(), quat: o.quaternion.clone() };
    }
    this.slot = '';
    this.fxU.uNeonCol.value.copy(N.U.uEdge.value);
    // env proxy (skipped on tier low: no PMREM rebuilds on phones)
    this.envKey = ''; this.envOn = false;
    this.envMat = ctx.car?.mats?.find((e) => e.mat.envMapRotation)?.mat || null;
    if (ctx.tier !== 'low' && cfg.reflect !== 0 && ctx.addEnvObject) ctx.addEnvObject(N.proxy); else N.proxy = null;
    ctx.stage.flNeon = N.stats;
  },
  warmup() { const N = this.neon; if (N) { N.wall.visible = N.haze.visible = N.tubes.visible = N.hardware.visible = true; } },
  placeProxy() {
    const N = this.neon; const pr = N.proxy; const rot = this.envMat ? this.envMat.envMapRotation.y : 0;
    // the car samples its env map at Ry(-rot) * dir (three.js PMREM convention) -> pre-rotate the proxy the same way
    const q = new THREE.Quaternion().setFromAxisAngle(Y, -rot);
    const c = new THREE.Vector3(0, N.yc, 0).applyQuaternion(N.group.quaternion).add(N.group.position).sub(CAR_C);
    pr.position.copy(c.applyQuaternion(q));
    pr.quaternion.copy(q).multiply(N.group.quaternion);
    pr.updateMatrixWorld(true);
  },
  update(f) {
    if (this.haze) this.haze.U.uT.value = f.reduced ? 0 : f.time;
    const N = this.neon; if (!N) return;
    neonPower(f.p, f.intro, f.time, N.n + 1, N.pw, f.reduced);
    const slot = neonSlot(f.p);
    if (slot !== this.slot && this.slots[slot]) {
      const s = this.slots[slot]; N.group.position.copy(s.pos); N.group.quaternion.copy(s.quat); N.group.updateMatrixWorld(true); this.slot = slot;
      if (this.haze) this.haze.U.uNeonAx.value.set(N.width * 0.36, 0, 0).applyQuaternion(N.group.quaternion);
    }
    const camDist = f.camera ? f.camera.position.distanceTo(N.group.position) : 99;
    const mean = N.apply(f.reduced ? 0 : f.time, f.S.env ?? 1, camDist);
    const lit = mean > 0.002 || N.pw[N.n] > 0.002;
    N.wall.visible = N.haze.visible = lit;
    // the tubes + hardware stay visible a little longer around the lit windows (dark glass is part of the reveal)
    if (f.S.sfx) f.S.sfx.neon = mean;
    this.fxU.uNeonPos.value.copy(N.group.position); this.fxU.uNeonPow.value = mean;
    if (N.proxy) {
      const on = this.envOn ? mean > 0.3 : mean > 0.8;
      const key = on ? slot : '';
      if (key !== this.envKey) {
        this.envKey = key; this.envOn = on; N.proxy.visible = on;
        if (on) this.placeProxy();
        if (this.stage) this.stage.envDirty = true;   // stage.update() rebuilds the PMREM on the next frame
      }
    }
  },
};
