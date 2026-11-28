// PROTECT · trigger sprayer + mist (owner: Agent E · protect).
// Event 0: slip solution over the whole hood before the film. Event 1: water test on the finished film.
// Particles fly from the nozzle to precomputed landing points on the hood heightfield; flight is evaluated in the vertex
// shader from one uniform (puff clock) -> scrubbing back and forth replays the exact same mist.
import * as THREE from 'three';
import { HOOD } from './hood.js';
import { SPRAY, sprayQ } from './timing.js';
import { surfAt, phys, frame, rng } from './common.js';
import { clamp01, seg, smooth } from '../../three/util.js';

const MIST_VS = /* glsl */`
attribute vec4 aA; attribute vec3 aL; uniform float uQ; uniform float uPx; varying float vA;
void main(){
  float age = uQ - aA.x - aA.y; float k = age / aA.z; vA = 0.0;
  if (k < 0.0 || k > 1.3) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); gl_PointSize = 0.0; return; }
  float kk = min(k, 1.0); float e = 1.0 - pow(1.0 - kk, 1.7);
  vec3 p = mix(position, aL, e);
  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aA.w * uPx * (0.45 + 1.1 * kk) / max(0.05, -mv.z), 0.0, 48.0);
  vA = smoothstep(0.0, 0.06, k) * (1.0 - smoothstep(0.92, 1.3, k));
}`;
const MIST_FS = /* glsl */`
uniform vec3 uCol; uniform float uI; varying float vA;
void main(){ vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0; float a = exp(-r2 * 3.2) * vA * uI; if (a < 0.004) discard; gl_FragColor = vec4(uCol * a, a); }`;

export function createSpray(ctx, group) {
  const low = ctx.tier === 'low';
  // ---------- bottle (origin = nozzle tip, local +Z = spray direction, body hangs along -Y) ----------
  const bottle = new THREE.Group(); bottle.name = 'protect.bottle'; bottle.matrixAutoUpdate = false; bottle.visible = false; group.add(bottle);
  const prof = [[0, -0.27], [0.034, -0.27], [0.038, -0.262], [0.038, -0.12], [0.035, -0.1], [0.018, -0.075], [0.016, -0.06], [0, -0.06]].map(([r, y]) => new THREE.Vector2(r, y));
  const bodyG = new THREE.LatheGeometry(prof, 28); bodyG.translate(0, 0, -0.075);
  const body = new THREE.Mesh(bodyG, phys({ color: '#eef2f5', roughness: 0.38, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.25, transparent: true, opacity: 0.93 }, 0.8));
  bottle.add(body);
  const label = new THREE.Mesh(new THREE.CylinderGeometry(0.0386, 0.0386, 0.07, 28, 1, true), phys({ color: '#111317', roughness: 0.45, metalness: 0.1 }, 0.8));
  label.position.set(0, -0.2, -0.075); bottle.add(label);
  const accent = new THREE.Mesh(new THREE.CylinderGeometry(0.0388, 0.0388, 0.008, 28, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color('#8fdcff').multiplyScalar(0.5) }));
  accent.position.set(0, -0.178, -0.075); bottle.add(accent);
  const headM = phys({ color: '#16171a', roughness: 0.42, metalness: 0.05, clearcoat: 0.3 }, 0.8);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.045, 0.1), headM); head.position.set(0, -0.022, -0.05); bottle.add(head);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, 0.014, 12).rotateX(Math.PI / 2), headM); nozzle.position.set(0, 0, -0.006); bottle.add(nozzle);
  const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.05, 0.012), headM); trigger.position.set(0, -0.055, -0.03); bottle.add(trigger);

  // ---------- per-puff nozzle positions / aims (static, from the hood) ----------
  const puffs = []; // [event][i] = {T, Np, A}
  const o = {};
  for (const E of SPRAY) {
    const arr = [];
    for (const [s, t] of E.aims) {
      surfAt(s, t, o); const T = new THREE.Vector3(o.x, o.y, o.z);
      const Np = T.clone().add(new THREE.Vector3(...E.off)); const A = T.clone().sub(Np).normalize();
      arr.push({ T, Np, A });
    }
    puffs.push(arr);
  }

  // ---------- mist particles ----------
  const PER = low ? 120 : 300; const R = rng(77);
  const total = SPRAY.reduce((n, E) => n + E.n * PER, 0);
  const pos = new Float32Array(total * 3), aA = new Float32Array(total * 4), aL = new Float32Array(total * 3);
  const d = new THREE.Vector3(), tmp = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(), up2 = new THREE.Vector3();
  const landings = SPRAY.map(() => []);
  let c = 0;
  SPRAY.forEach((E, e) => {
    puffs[e].forEach((pf, i) => {
      side.crossVectors(pf.A, up).normalize(); up2.crossVectors(side, pf.A).normalize();
      const sx = [0, 0]; let sn = 0;
      for (let k = 0; k < PER; k++, c++) {
        const ang = Math.sqrt(R()) * 0.30, ph = R() * Math.PI * 2; // ~17 deg cone, denser core
        d.copy(pf.A).multiplyScalar(Math.cos(ang)).addScaledVector(side, Math.sin(ang) * Math.cos(ph)).addScaledVector(up2, Math.sin(ang) * Math.sin(ph) * 0.8).normalize();
        tmp.copy(pf.Np); let dist = 0;
        for (let st = 0; st < 220; st++) { tmp.addScaledVector(d, 0.006); dist += 0.006; if (tmp.y <= HOOD.h(tmp.x, tmp.z) + 0.001 || tmp.y < 0.02) break; }
        pos.set([pf.Np.x + (R() - 0.5) * 0.004, pf.Np.y + (R() - 0.5) * 0.004, pf.Np.z], c * 3);
        aL.set([tmp.x, tmp.y + 0.001, tmp.z], c * 3);
        const base = e === 0 ? 0 : 20;
        aA.set([base + i, 0.03 + 0.3 * R(), 0.10 + 0.18 * dist + 0.04 * R(), (0.8 + 2.2 * R() * R()) * 0.0045], c * 4);
        sx[0] += tmp.x; sx[1] += tmp.z; sn++;
      }
      landings[e].push([sx[0] / sn, sx[1] / sn]);
    });
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aA', new THREE.BufferAttribute(aA, 4)); geo.setAttribute('aL', new THREE.BufferAttribute(aL, 3));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 1.8), 3);
  const MU = { uQ: { value: -10 }, uPx: { value: 900 }, uCol: { value: new THREE.Color(0.85, 0.92, 1.0) }, uI: { value: 0.55 } };
  const mist = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms: MU, vertexShader: MIST_VS, fragmentShader: MIST_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  mist.name = 'protect.mist'; mist.frustumCulled = false; mist.renderOrder = 7; mist.visible = false; group.add(mist);

  const np = new THREE.Vector3(), aim = new THREE.Vector3(), xA = new THREE.Vector3(), yA = new THREE.Vector3();
  function bottlePose(u, e) {
    const E = SPRAY[e]; const qp = sprayQ(u, e); const arr = puffs[e];
    let kick = 0;
    if (qp < 0) { const k = smooth(clamp01(-qp / 0.8)); np.copy(arr[0].Np).add(tmp.set(0.35 * Math.sign(E.off[0]), 0.7, 0.5).multiplyScalar(k)); aim.copy(arr[0].A); }
    else if (qp >= E.n) { const k = smooth(clamp01((qp - E.n) / 0.8)); np.copy(arr[E.n - 1].Np).add(tmp.set(-0.3 * Math.sign(E.off[0]), 0.7, 0.4).multiplyScalar(k)); aim.copy(arr[E.n - 1].A); }
    else {
      const i = Math.floor(qp), f = qp - i; const A = arr[i], B = arr[Math.min(E.n - 1, i + 1)];
      const m = i < E.n - 1 ? smooth(seg(f, 0.58, 1)) : 0;
      np.lerpVectors(A.Np, B.Np, m); aim.lerpVectors(A.A, B.A, m).normalize();
      kick = f < 0.5 ? Math.sin(Math.PI * f / 0.5) : 0;
    }
    np.addScaledVector(aim, -0.006 * kick);
    // basis: z = aim, y = up orthogonalised, x = y × z
    yA.set(0, 1, 0).addScaledVector(aim, -aim.y).normalize(); xA.crossVectors(yA, aim).normalize();
    frame(bottle, np, xA, yA);
    trigger.rotation.x = -0.35 * kick; trigger.position.z = -0.03 + 0.006 * kick;
  }

  return {
    landings, puffs,
    update(S, f) {
      const u = S.u;
      const e = u < 0.4 ? 0 : 1;
      bottle.visible = !!S.bottleVis;
      if (bottle.visible) bottlePose(u, e);
      const qp = sprayQ(u, e);
      MU.uQ.value = e === 0 ? qp : 20 + qp;
      mist.visible = qp > -0.2 && qp < SPRAY[e].n + 0.6;
      MU.uPx.value = (f.camera ? f.camera.projectionMatrix.elements[5] : 2) * 0.5 * ctx.renderer.domElement.height;
      MU.uI.value = 0.5 * f.S.env;
    },
    warmup() { bottle.visible = true; mist.visible = true; },
  };
}
