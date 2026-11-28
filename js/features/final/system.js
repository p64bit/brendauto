// FINAL system (owner: F-lights): headlights. Emitters from the real lamp parts (lamps.js), volumetric low beams +
// floor pool (beams.js), car-material spill (surface.js). Sequence = pure function of p (state.js via S.f.final).
import { buildLamps } from './lamps.js';
import { buildBeams, BEAM_LAYER } from './beams.js';
import layer from './surface.js';

export default {
  id: 'final',
  init(ctx) {
    const { scene, car, info, tier, fxU } = ctx;
    const L = this.lamps = buildLamps(car, info);
    scene.add(L.emit, L.glow);
    const B = this.beams = buildBeams(info, tier);
    scene.add(B.vol, B.pool);
    ctx.camera.layers.enable(BEAM_LAYER);
    // measured anchors -> car shader, beams, dust
    const A = L.anchors; const U = layer.uniforms;
    U.uFlProj.value.copy(A.proj); U.uFlStripA.value.copy(A.stripA); U.uFlStripB.value.copy(A.stripB);
    U.uFlSlot.value.copy(A.slots[1] || A.slots[0]);
    B.U.uLamp.value.set(A.proj.x, A.proj.y, A.proj.z + 0.03);
    fxU.uHeadPos.value.set(A.proj.x, A.proj.y, A.proj.z);
    fxU.uBeamAim.value = B.U.uAim.value;
    // the old uniform reflector glow ("whole headlight glows white") is gone for good
    this.lampMats = car.mats.filter((e) => e.role === 'lamp').map((e) => e.mat);
    for (const m of this.lampMats) m.emissiveIntensity = 0;
    this.floorU = ctx.floorU; this.fxU = fxU; this.reduced = ctx.reduced;
    if (ctx.stage) ctx.stage.flLamps = L.stats; // QA probe info
  },
  warmup() { this.lamps.emit.visible = this.lamps.glow.visible = this.beams.vol.visible = this.beams.pool.visible = true; },
  update(f) {
    const H = f.S.f.final; const U = this.lamps.U;
    const flash = this.reduced ? 0 : H.flash;
    U.uRun.value = H.run; U.uDrl.value = H.drlI; U.uLow.value = H.low; U.uFlash.value = flash; U.uWake.value = this.reduced ? 0 : H.wake;
    U.uS0.value = H.s0; U.uS1.value = H.s1; U.uS2.value = H.s2;
    const on = H.drl + H.wake + H.low > 0.001;
    this.lamps.emit.visible = this.lamps.glow.visible = on;
    const B = this.beams; const beam = H.beam * (1 + 0.25 * flash);
    B.U.uBeam.value = beam; B.U.uTime.value = f.time;
    B.vol.visible = B.pool.visible = beam > 0.001;
    B.update(f.camera);
    this.fxU.uBeam.value = beam;
    this.floorU.uHead.value = 0; // stage's old generic head pool is replaced by the photometric pool (beams.js)
  },
};
