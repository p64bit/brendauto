// PROTECT system (owner: Agent E · protect): PPF sheet, installer tools, spray mist, water beads.
// Everything is driven by the pure chapter state S.f.protect (written by chapter.state) -> scrub-safe; hidden outside the window.
import * as THREE from 'three';
import { buildHood } from './hood.js';
import { createFilm } from './film.js';
import { createTools } from './tools.js';
import { createSpray } from './spray.js';
import { createBeads } from './beads.js';
import { ENV, qaOff } from './common.js';

let ctx = null, group = null, parts = [], near = false;

// Shader pre-compile with the composer's render target bound. The stage warm-up compiles with renderTarget = null, i.e.
// with the canvas tone mapping / sRGB output, but the scene is drawn into the composer RT (NoToneMapping, linear) ->
// different program keys -> every material of this feature used to compile on first appearance (6 programs, up to
// 1.2 s stalls at u .01-.05/.19/.78). compileAsync is non-blocking (KHR_parallel_shader_compile); re-run on approach
// so the key also matches the live lights state (cache hit = no new programs).
function precompile(camera) {
  const st = ctx?.stage, R = st?.renderer; if (!group || !R?.compileAsync) return;
  const rt = st.rtScene || st.composer?.readBuffer || st.composer?.renderTarget1; /* [integrator] A-render: the scene RT is stage.rtScene */ const cam = camera || st.camera; if (!rt || !cam) return;
  const prev = R.getRenderTarget();
  ENV.sync(st, ctx.car.paint);
  try { R.setRenderTarget(rt); R.compileAsync(group, cam, ctx.scene).catch(() => {}); }
  catch (e) { console.warn('[protect] precompile', e); }
  finally { R.setRenderTarget(prev); }
}

export default {
  id: 'protect',
  init(c) {
    ctx = c;
    buildHood(c.car);
    group = new THREE.Group(); group.name = 'protect'; group.visible = false; c.scene.add(group);
    parts = [createFilm(c, group), createTools(c, group), createSpray(c, group), createBeads(c, group)];
  },
  update(f) {
    const st = f.S?.f?.protect; if (!group || !st || st.u === undefined) return;
    const vis = st.u > -0.04 && st.u < 1.1;
    const appr = (st.u > -0.6 && st.u <= -0.04) || (st.u >= 1.1 && st.u < 1.6);
    if (appr && !near && !qaOff()) precompile(f.camera);
    near = appr;
    group.visible = vis && !qaOff(); if (!group.visible) return;
    ENV.sync(ctx.stage, ctx.car.paint);
    for (const p of parts) p.update(st, f);
  },
  warmup() {
    if (!group) return; group.visible = true;
    for (const p of parts) p.warmup?.();
    ENV.sync(ctx.stage, ctx.car.paint);
    precompile();
  },
};
