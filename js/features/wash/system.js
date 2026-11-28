// WASH system (owner: Agent C · wash): foam shell (real foam volume), tools (foam cannon, 25° lance), particles
// (jet, fan blade, splashes, backlit mist, foam spray, drips, floor foam). Hidden outside the wash window (zero cost).
// Tool poses + particle emitters are pure functions of the scroll (S.f.wash from chapter.state); time = droplet life only.
import * as THREE from 'three';
import { buildPaths, PATH, rinseZ } from './fields.js';
import { buildShellGeometry, createShellMaterial } from './shell.js';
import { buildLance, buildFoamCannon, createToolMaterial, placeTool } from './tools.js';
import { createParticles, pathTexture } from './particles.js';
import { smooth, seg } from '../../three/util.js';

const JET_D = 0.8; const JET_HALF = Math.tan(20 * Math.PI / 180);   // lance tip -> paint, half fan angle
const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(); const v2 = new THREE.Vector3(); const v3 = new THREE.Vector3();
const back = new THREE.Vector3(); const tip = new THREE.Vector3(); const dir = new THREE.Vector3(); const fanT = new THREE.Vector3();
const CC = new THREE.Vector3(0, 0.75, 0);

export default {
  id: 'wash',
  async init(ctx) {
    const { scene, car, tier, U } = ctx;
    this.ctx = ctx; this.low = tier === 'low';
    buildPaths(THREE, car);
    this.root = new THREE.Group(); this.root.name = 'LUMEN_wash'; scene.add(this.root);
    // foam volume (skipped on tier low: the foam then lives in the car albedo, see surface.js)
    if (!this.low) {
      const { geo, tris } = buildShellGeometry(car, 66000);
      this.shellMat = createShellMaterial(U, ctx.envTex);
      this.shell = new THREE.Mesh(geo, this.shellMat);
      this.shell.name = 'LUMEN_wash_foam'; this.shell.frustumCulled = false; this.shell.renderOrder = 2;
      this.root.add(this.shell); this.shellTris = tris;
    }
    // tools
    this.toolMat = createToolMaterial(ctx.envTex);
    this.lance = new THREE.Mesh(buildLance(), this.toolMat); this.lance.name = 'LUMEN_wash_lance';
    this.cannon = new THREE.Mesh(buildFoamCannon(), this.toolMat); this.cannon.name = 'LUMEN_wash_foam_cannon';
    for (const t of [this.lance, this.cannon]) { t.matrixAutoUpdate = false; t.frustumCulled = false; this.root.add(t); }
    // particles
    this.P = createParticles({ tier, car, noise: ctx.U.uWaNoise && ctx.U.uWaNoise.value });
    this.P.U.uPath.value = pathTexture(PATH); this.P.U.uPathN.value = PATH.n;
    this.P.U.uHalf.value = JET_HALF; this.P.U.uHalfW.value = JET_D * JET_HALF;   // 40° nozzle; splash line = fan footprint
    this.root.add(this.P.group);
    this.root.visible = false;
  },
  warmup() {
    this.root.visible = true;
    // compile with the env map already bound (update() would otherwise flip needsUpdate -> recompile hitch on chapter entry)
    const env = this.ctx.envTex;
    for (const m of [this.toolMat, this.shellMat]) if (m && env && m.envMap !== env) { m.envMap = env; m.needsUpdate = true; }
    for (const o of [this.shell, this.lance, this.cannon]) if (o) o.visible = true;
    for (const o of Object.values(this.P.fx)) if (o && o.isMesh) o.visible = true;
  },
  resize(w, h, dpr) { this.P.U.uResY.value = Math.max(1, h * (dpr || 1)); },
  update(f) {
    const u = f.local('wash').u; const S = f.S; const w = S.f && S.f.wash;
    const vis = !!w && u > -0.03 && u < 1.15;
    this.root.visible = vis;
    if (!vis) return;
    const ph = w.ph; const env = this.ctx.envTex; const cam = f.camera.position;
    const PU = this.P.U; const fx = this.P.fx;
    if (this.toolMat.envMap !== env) { this.toolMat.envMap = env; this.toolMat.needsUpdate = true; }
    this.toolMat.envMapIntensity = 1.1 * S.env;
    PU.uTime.value = f.reduced ? 0 : f.time; PU.uEnv.value = 0.35 + 0.65 * S.env;
    // fake back light behind the car (seen from the camera) + high -> backlit spray
    v1.copy(CC).sub(cam).setY(0).normalize();
    PU.uBL.value.copy(CC).addScaledVector(v1, 4.5).add(v3.set(0, 2.2, 0));

    // ---- foam shell
    if (this.shell) {
      this.shell.visible = ph.on === 1 && ph.fA > 0.001 && ph.u < 0.97;
      const m = this.shellMat;
      if (m.envMap !== env) { m.envMap = env; m.needsUpdate = true; }
      m.envMapIntensity = 0.95 * S.env;
      m.userData.U.uWaGlow.value = 0.6 + 0.4 * S.env;
    }

    // ---- foam cannon (0.03 - 0.37): stands ~0.95 m off the aim point, fan horizontal
    const eg = ph.gun;
    this.cannon.visible = eg > 0.004;
    PU.uGun.value = smooth(seg(eg, 0.6, 1.0));
    if (this.cannon.visible) {
      const A = w.aimP; const NA = w.aimN;
      const za = Math.tanh((A.z - cam.z) / 0.8);
      back.copy(NA).multiplyScalar(0.9).add(v1.set(0.32, 0.3, za * 0.45)).normalize();
      const st = 0.95;
      tip.copy(A).addScaledVector(back, st);
      dir.copy(back).negate();
      tip.addScaledVector(back, (1 - eg) * 0.9).addScaledVector(UP, -(1 - eg) * 0.5);
      placeTool(this.cannon, tip, dir, UP);
      fanT.crossVectors(UP, dir).normalize();
      PU.uCNoz.value.copy(tip); PU.uCDir.value.copy(dir); PU.uCFanT.value.copy(fanT);
      PU.uCUp.value.crossVectors(dir, fanT).normalize(); PU.uCLen.value = st;
    }

    // ---- lance (0.485 - 0.88): 40° fan held ~0.8 m off the paint (footprint ~0.58 m = one stroke stripe), from above and
    // from the far side along z (the fan is seen from its side), fan line horizontal = across the vertical stroke
    const ej = ph.jet;
    this.lance.visible = ej > 0.004;
    PU.uJetOn.value = smooth(seg(ej, 0.55, 1.0));
    if (this.lance.visible) {
      const J = w.jetP; const N = w.jetN;
      const za = Math.tanh((J.z - cam.z) / 1.2);
      back.copy(N).multiplyScalar(0.9).add(v1.set(0.22, 0.5, za * 0.5)).normalize();
      const st = JET_D;
      tip.copy(J).addScaledVector(back, st);
      dir.copy(back).negate();
      fanT.crossVectors(UP, dir); if (fanT.lengthSq() < 1e-5) fanT.set(0, 0, 1); fanT.normalize();
      // enters / leaves from outside the frame along its own axis (no pop)
      tip.addScaledVector(back, (1 - ej) * 1.2).addScaledVector(UP, -(1 - ej) * 0.4);
      placeTool(this.lance, tip, dir, UP);
      PU.uNoz.value.copy(tip); PU.uDir.value.copy(dir); PU.uFanT.value.copy(fanT); PU.uLen.value = st;
      PU.uImp.value.copy(J); PU.uImpN.value.copy(N);
    }
    PU.uR.value = ph.r; PU.uMist.value = ph.mist;
    // drips: foam during the dwell, water after the rinse; floor foam piles grow while the foam drains
    PU.uDF.value = ph.drip * (1 - smooth(seg(ph.r, 0.55, 0.95)));
    PU.uDW.value = ph.runoff;
    PU.uFF.value = smooth(seg(ph.u, 0.18, 0.5)) * (1 - smooth(seg(ph.u, 0.88, 1.0)));
    PU.uFW.value = smooth(seg(ph.r, 0.2, 1.0)) * (1 - smooth(seg(ph.u, 0.84, 0.98)));
    // floor foam is flushed behind the jet (rear -> front); the last pass sweeps past the front bumper
    PU.uRW.value = smooth(seg(ph.r, 0.0, 0.04)); PU.uRZ.value = ph.r > 0 ? rinseZ(ph.r) + 1.6 * smooth(seg(ph.r, 0.85, 1.0)) : -9;
    // visibility per effect (zero cost when idle)
    fx.jet.visible = fx.fan.visible = fx.splash.visible = PU.uJetOn.value > 0.002;
    if (fx.mist) fx.mist.visible = ph.mist > 0.002;
    fx.foam.visible = PU.uGun.value > 0.002;
    fx.drips.visible = Math.max(PU.uDF.value, PU.uDW.value) > 0.002;
    fx.floor.visible = Math.max(PU.uFF.value, PU.uFW.value) > 0.002;
  },
};
