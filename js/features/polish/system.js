// POLISH system (owner: Agent D · polish): the DA polisher on the bonnet (pose = pad path + paint heightfield),
// its cable, the masking tape (+ roll, lay-down and peel), inspection-lamp placement and the uniforms that follow them.
// Pose of everything = pure function of chapter-local u. Only the pad spin / orbit buzz use time (small life, off in reduced).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BEAT, PAD_R, TAPE, SHARED, PO_QA, padAt, buildHeightfield, bakeArrival, seg, smooth, mix, clamp01 } from './plan.js';

const OPERATOR = new THREE.Vector2(1.7, 1.75);      // where the (unseen) detailer stands (beside the right wing): handle + cable point there
const ATTACH = new THREE.Vector3(0, 0.083, -0.392); // cable strain relief (model space)
const CABLE_N = 64; const CABLE_R = 0.0042; const CABLE_SIDES = 6;
const TAPE_ROWS = 96;
const bump = (s, a) => smooth(seg(s, 0, a)) * (1 - smooth(seg(s, 1 - a, 1)));

const _v = new THREE.Vector3(); const _w = new THREE.Vector3(); const _q = new THREE.Quaternion(); const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4(); const _X = new THREE.Vector3(); const _Y = new THREE.Vector3(); const _Z = new THREE.Vector3();
const _s = {};

function tubeGeometry(n, sides) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * (sides + 1) * 3); const nor = new Float32Array(pos.length);
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
    const a = i * (sides + 1) + j; const b = a + sides + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  g.setIndex(idx);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  return g;
}

export default {
  id: 'polish',
  async init(ctx) {
    this.ctx = ctx; this.U = ctx.U; this.reduced = !!ctx.reduced;
    const { scene, car } = ctx;
    const paintMeshes = car.group.children.filter((m) => m.isMesh && m.material === car.paint);
    const solid = car.group.children.filter((m) => m.isMesh && m.layers.isEnabled(0));
    this.hf = buildHeightfield(paintMeshes);                                                 // pad + tape ride on the paint
    SHARED.hf = this.hf;
    this.hfAll = buildHeightfield(solid, { x0: -1.6, x1: 1.6, z0: 0.0, z1: 3.2, res: 0.02 }); // cable drapes over everything

    // pad arrival bake -> half-float RGBA texture for the paint layer
    const { data, W, H } = bakeArrival();
    const half = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
    const tex = new THREE.DataTexture(half, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    this.U.uPoMap.value = tex;

    // ---- the machine
    const gltf = await new GLTFLoader().loadAsync(ctx.asset('assets/fx/polish/polisher.glb'));
    const root = gltf.scene;
    this.machine = new THREE.Group(); this.machine.name = 'PO_machine'; this.machine.add(root);
    this.spin = root.getObjectByName('Spin') || root; this.body = root.getObjectByName('Body') || root;
    this.spin0 = this.spin.position.clone(); this.body0 = this.body.quaternion.clone();
    this.mats = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      const m = o.material; if (!this.mats.includes(m)) this.mats.push(m);
      if (/PO_pad/.test(m.name)) this.padMesh = o;
      if (/PO_mark/.test(m.name)) { m.transparent = true; this.markMat = m; }
    });
    if (this.padMesh) { this.padCol = this.padMesh.material.color.clone(); this.padTint = new THREE.Color(0xe8dccb); }
    if (this.padMesh) { // orbit blur: 4 translucent ghosts of the pad spread over the 15 mm eccentric throw (like a 1/60 s exposure)
      const gm = new THREE.MeshStandardMaterial({ color: 0xff7a1e, roughness: 0.9, transparent: true, opacity: 0, depthWrite: false });
      this.mats.push(gm); this.ghostMat = gm;
      const gh = this.ghosts = new THREE.InstancedMesh(this.padMesh.geometry, gm, 4); // one draw call for all four
      gh.renderOrder = 3; gh.frustumCulled = false; gh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); gh.name = 'PO_ghosts';
      this.padMesh.parent.add(gh); this.gV = new THREE.Vector3(); this.gM = new THREE.Matrix4();
      this.padPos0 = this.padMesh.position.clone();
    }
    scene.add(this.machine);

    // ---- cable
    this.cableGeo = tubeGeometry(CABLE_N, CABLE_SIDES);
    const cm = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.42, metalness: 0.0 });
    this.mats.push(cm);
    this.cable = new THREE.Mesh(this.cableGeo, cm); this.cable.frustumCulled = false; this.cable.name = 'PO_cable';
    scene.add(this.cable);
    this.cg = new Float32Array(CABLE_N); this.cP = new Float32Array(CABLE_N * 3);

    // ---- masking tape (ribbon over the bonnet centre line) + its roll
    this.tapeRange();
    const tg = new THREE.BufferGeometry();
    const tp = new Float32Array(TAPE_ROWS * 4 * 3); const tuv = new Float32Array(TAPE_ROWS * 4 * 2); const tidx = [];
    for (let i = 0; i < TAPE_ROWS; i++) {
      for (let j = 0; j < 4; j++) { tuv[(i * 4 + j) * 2] = j / 3; tuv[(i * 4 + j) * 2 + 1] = i / (TAPE_ROWS - 1); }
      if (i < TAPE_ROWS - 1) for (let j = 0; j < 3; j++) { const a = i * 4 + j; const b = a + 4; tidx.push(a, a + 1, b, b, a + 1, b + 1); }
    }
    tg.setIndex(tidx);
    tg.setAttribute('position', new THREE.BufferAttribute(tp, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('uv', new THREE.BufferAttribute(tuv, 2));
    this.tapeGeo = tg;
    const tm = new THREE.MeshStandardMaterial({ color: 0x3f74c9, roughness: 0.82, metalness: 0, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    tm.defines = { USE_UV: '' };
    tm.onBeforeCompile = (sh) => { // crepe paper: fine crinkles across the tape + slightly lighter edges
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { vec2 tu = vUv; float cr = sin(tu.y * 2600.0 + sin(tu.y * 410.0) * 2.0) * 0.5 + 0.5;
        diffuseColor.rgb *= 0.9 + 0.1 * cr; diffuseColor.rgb *= 1.0 + 0.12 * smoothstep(0.38, 0.5, abs(tu.x - 0.5)); }`);
    };
    this.mats.push(tm);
    this.tape = new THREE.Mesh(tg, tm); this.tape.frustumCulled = false; this.tape.name = 'PO_tape'; this.tape.renderOrder = 1;
    scene.add(this.tape);
    this.roll = new THREE.Group(); this.roll.name = 'PO_roll';
    const rollMat = new THREE.MeshStandardMaterial({ color: 0x3a6cbc, roughness: 0.7 });
    const coreMat = new THREE.MeshStandardMaterial({ color: 0xb59a72, roughness: 0.9, side: THREE.DoubleSide });
    this.mats.push(rollMat, coreMat);
    const outer = new THREE.CylinderGeometry(0.042, 0.042, 2 * TAPE.half, 40, 1, true);
    const sides = new THREE.RingGeometry(0.03, 0.042, 40);
    const r1 = new THREE.Mesh(outer, rollMat); r1.rotation.z = Math.PI / 2;
    const s1 = new THREE.Mesh(sides, rollMat); s1.rotation.y = Math.PI / 2; s1.position.x = TAPE.half;
    const s2 = new THREE.Mesh(sides, rollMat); s2.rotation.y = -Math.PI / 2; s2.position.x = -TAPE.half;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2 * TAPE.half + 0.001, 32, 1, true), coreMat); core.rotation.z = Math.PI / 2;
    this.roll.add(r1, s1, s2, core);
    scene.add(this.roll);

    // layer 1 (like the interior): drawn by the main camera, skipped by the floor Reflector -> half the draw calls
    for (const o of [this.machine, this.cable, this.tape, this.roll]) o.traverse((c) => c.layers.set(1));
    this.env = null; this.ang = 0; this.orb = 0;
    this.pp = {}; this.ndc = new THREE.Vector3();
    this.hide();
  },

  // bonnet centre line: first / last z where the paint is a near-horizontal top surface
  tapeRange() {
    let zs = null; let ze = null;
    for (let z = 0.85; z <= 2.6; z += 0.005) {
      this.hf.sample(0, z, _s);
      const ok = _s.ok && _s.ny > 0.8 && _s.y > 0.72;
      if (ok && zs === null) zs = z;
      if (ok) ze = z; else if (zs !== null && z > 1.6) break;
    }
    this.zs = (zs ?? 1.08) + 0.012; this.ze = (ze ?? 2.3) - 0.01;
  },

  hide() { this.machine.visible = false; this.cable.visible = false; this.tape.visible = false; this.roll.visible = false; },
  warmup() { this.machine.visible = true; this.cable.visible = true; this.tape.visible = true; this.roll.visible = true; },

  surf(x, z, out) { // tangent plane at (x, z): y, normal (from a pad-sized gradient)
    const hf = this.hf; const d = PAD_R * 0.7;
    const y0 = hf.sample(x, z, _s).y;
    const yx1 = hf.sample(x + d, z, _s).y; const yx0 = hf.sample(x - d, z, _s).y;
    const yz1 = hf.sample(x, z + d, _s).y; const yz0 = hf.sample(x, z - d, _s).y;
    out.y = y0; out.n = (out.n || new THREE.Vector3()).set(-(yx1 - yx0) / (2 * d), 1, -(yz1 - yz0) / (2 * d)).normalize();
    return out;
  },

  update(f) {
    const { u } = f.local('polish'); const U = this.U; const ctx = this.ctx;
    const active = !PO_QA.off && u > -0.1 && u < 1.0;
    if (!active) {
      if (this.machine.visible || this.tape.visible || this.roll.visible) this.hide();
      U.uPoPad.value.w = 0; U.uPoBody.value.z = 0; U.uPoInsp.value.w = 0; U.uPoQ.value.y = -9;
      return;
    }
    if (this.env !== ctx.envTex) { this.env = ctx.envTex; for (const m of this.mats) { m.envMap = this.env; m.envMapIntensity = 1.0; m.needsUpdate = true; } }
    const rot = ctx.car.paint.envMapRotation; if (rot) for (const m of this.mats) m.envMapRotation?.copy(rot);
    this.updateMachine(f, u);
    this.updateTape(u);
    this.updateLamp(f, u);
  },

  updateMachine(f, u) {
    const U = this.U; const p = padAt(u, this.pp);
    const vis = u > BEAT.enter[0] - 0.005 && u < BEAT.exit[1] + 0.004;
    this.machine.visible = vis; this.cable.visible = vis;
    if (!vis) { U.uPoPad.value.w = 0; U.uPoBody.value.z = 0; f.S.sfx.pan_polisher = 0; return; }
    const s = this.surf(p.x, p.z, this.sf || (this.sf = {}));
    const n = s.n;
    // handle points at the operator; a little yaw life from the stroke
    _v.set(OPERATOR.x - p.x, 0, OPERATOR.y - p.z).normalize();
    const yaw = 0.07 * Math.sin(u * 61.0) + 0.1 * (p.pass === 1 ? p.dx : p.pass === 2 ? -p.dz * 0.5 : 0);
    _v.applyAxisAngle(_w.set(0, 1, 0), yaw);
    _Z.copy(_v).addScaledVector(n, -_v.dot(n)).normalize().negate(); // model -Z = handle (toward the operator)
    _Y.copy(n); _X.crossVectors(_Y, _Z).normalize(); _Z.crossVectors(_X, _Y);
    _m.makeBasis(_X, _Y, _Z); _q.setFromRotationMatrix(_m);
    // entering / leaving: comes from the operator side, tilted, then settles flat
    const hop = p.hop; const tilt = 0.55 * Math.pow(hop, 1.2);
    if (tilt > 1e-4) _q.multiply(_q2.setFromAxisAngle(_w.set(1, 0, 0), tilt));
    const M = this.machine;
    M.quaternion.copy(_q);
    M.position.set(p.x, s.y + 0.0008, p.z).addScaledVector(_Y, -0.0015 * p.load);
    M.position.y += p.lift; M.position.addScaledVector(_Z, -0.34 * hop);
    // spin + eccentric orbit (time = small life only)
    const on = p.on;
    if (!this.reduced) { this.ang += f.dt * on * 2 * Math.PI * 7.5; this.orb += f.dt * on * 2 * Math.PI * 11.0; }
    this.spin.rotation.y = this.ang;
    this.spin.position.set(this.spin0.x + Math.cos(this.orb) * 0.0022 * on, this.spin0.y, this.spin0.z + Math.sin(this.orb) * 0.0022 * on);
    if (!this.reduced && on > 0.01) {
      const t = f.time; this.body.quaternion.copy(this.body0).multiply(_q2.setFromAxisAngle(_w.set(Math.sin(t * 57), 0, Math.cos(t * 43)).normalize(), 0.0022 * on));
    } else this.body.quaternion.copy(this.body0);
    if (this.ghostMat) {
      this.ghostMat.opacity = this.reduced ? 0 : 0.2 * on;
      // ghosts orbit around the pad position (local frame of the pad's parent), throw radius 7.5 mm
      const gh = this.ghosts; gh.visible = on > 0.02 && !this.reduced;
      if (gh.visible) {
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + this.orb * 0.37; const v = this.gV.copy(this.padPos0);
          v.x += Math.cos(a) * 0.0075 * on; v.z += Math.sin(a) * 0.0075 * on;
          gh.setMatrixAt(k, this.gM.compose(v, this.padMesh.quaternion, this.padMesh.scale));
        }
        gh.instanceMatrix.needsUpdate = true;
      }
    }
    if (this.padCol) { // the foam face loads up with compound during the cut, a little less after the refine pass
      const k = 0.3 * smooth(seg(u, BEAT.passA[0], BEAT.passA[0] + 0.06)) - 0.1 * smooth(seg(u, BEAT.passB[0], BEAT.passB[1]));
      this.padMesh.material.color.copy(this.padCol).lerp(this.padTint, k);
    }
    if (this.markMat) this.markMat.opacity = this.reduced ? 1 : 1 - 0.9 * on;
    M.updateMatrixWorld(true);

    // contact shadow / reflection uniforms
    const contact = 1 - smooth(seg(p.lift, 0.0, 0.1));
    U.uPoPad.value.set(M.position.x, s.y, M.position.z, contact);
    U.uPoBody.value.set(M.position.x - _Z.x * 0.36, M.position.z - _Z.z * 0.36, contact * 0.9, 0);
    this.ndc.copy(M.position).project(f.camera); f.S.sfx.pan_polisher = Math.max(-1, Math.min(1, this.ndc.x));
    this.updateCable(M, _v.set(-_Z.x, 0, -_Z.z).normalize(), p.lift);
  },

  // cable: lies on the paint from the machine to the body edge, hangs to the floor, runs off toward the operator
  updateCable(M, dir, lift) {
    const A = M.localToWorld(_w.copy(ATTACH));
    const ax = A.x; const ay = A.y; const az = A.z; const L = 2.4;
    const hf = this.hfAll; const cg = this.cg; const P = this.cP;
    let se = 0; let ye = 0;
    for (let i = 0; i < CABLE_N; i++) {
      const sI = (i / (CABLE_N - 1)) ** 1.35 * L;
      hf.sample(ax + dir.x * sI, az + dir.z * sI, _s);
      cg[i] = _s.ok ? _s.y : -1;
      if (_s.ok && _s.y > 0.2) { se = sI; ye = _s.y; }
    }
    const drop = 0.18 + 1.3 * lift; const hang = 0.22 + 0.35 * ye;
    for (let i = 0; i < CABLE_N; i++) {
      const sI = (i / (CABLE_N - 1)) ** 1.35 * L;
      let y;
      if (sI <= se) {
        const g = cg[i] + CABLE_R;
        const free = ay - (ay - g) * smooth(clamp01(sI / drop));
        y = Math.max(g, free);
      } else {
        const t = clamp01((sI - se) / hang);
        y = Math.max(CABLE_R, (ye + CABLE_R) * (1 - t) * (1 - t));
        if (cg[i] > 0) y = Math.max(y, cg[i] + CABLE_R);
      }
      P[i * 3] = ax + dir.x * sI; P[i * 3 + 1] = y; P[i * 3 + 2] = az + dir.z * sI;
    }
    const pos = this.cableGeo.attributes.position.array; const nor = this.cableGeo.attributes.normal.array;
    for (let i = 0; i < CABLE_N; i++) {
      const a = Math.max(0, i - 1) * 3; const b = Math.min(CABLE_N - 1, i + 1) * 3;
      _Z.set(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]).normalize();
      _X.crossVectors(_Z, _Y.set(0, 1, 0)); if (_X.lengthSq() < 1e-6) _X.set(1, 0, 0); _X.normalize();
      _Y.crossVectors(_X, _Z);
      for (let j = 0; j <= CABLE_SIDES; j++) {
        const ang = (j / CABLE_SIDES) * Math.PI * 2; const c = Math.cos(ang); const sn = Math.sin(ang);
        const nx = _X.x * c + _Y.x * sn; const ny = _X.y * c + _Y.y * sn; const nz = _X.z * c + _Y.z * sn;
        const k = (i * (CABLE_SIDES + 1) + j) * 3;
        pos[k] = P[i * 3] + nx * CABLE_R; pos[k + 1] = P[i * 3 + 1] + ny * CABLE_R; pos[k + 2] = P[i * 3 + 2] + nz * CABLE_R;
        nor[k] = nx; nor[k + 1] = ny; nor[k + 2] = nz;
      }
    }
    this.cableGeo.attributes.position.needsUpdate = true; this.cableGeo.attributes.normal.needsUpdate = true;
  },

  updateTape(u) {
    const t0 = BEAT.tape[0]; const t1 = BEAT.tape[1]; const p0 = BEAT.peel[0]; const p1 = BEAT.peel[1];
    const vis = u > t0 - 0.002 && u < p1 + 0.004;
    this.tape.visible = vis;
    const peelPh = u > 0.5 * (t1 + p0);                 // the same roll comes back and winds the tape up again
    const rollVis = peelPh ? (u > p0 - 0.022 && u < p1 + 0.03) : (u > t0 - 0.03 && u < t1 + 0.03);
    this.roll.visible = rollVis;
    if (!vis && !rollVis) return;
    const zs = this.zs; const ze = this.ze; const len = ze - zs;
    const lay = smooth(seg(u, t0, t1));
    const zf = mix(zs, ze, lay);                        // lay-down front (rear -> front)
    const zp = mix(ze, zs, smooth(seg(u, p0, p1)));     // peel front (front -> rear)
    const pos = this.tapeGeo.attributes.position.array;
    const hf = this.hf; const h = TAPE.half;
    const xs = [-h, -h / 3, h / 3, h];
    // roll centre: just ahead of the moving front (lay-down: toward the nose, rewind: toward the glass), above the paint
    let RC;
    if (!peelPh) {
      const sF = this.surf(0, zf, this.sr || (this.sr = {}));
      const rollIn = 1 - smooth(seg(u, t0 - 0.03, t0)); const rollOut = smooth(seg(u, t1, t1 + 0.03));
      RC = _w.set(0, sF.y + 0.044 + 0.32 * (rollIn + rollOut) ** 1.5, zf + 0.03 + 0.25 * rollOut);
      this.roll.rotation.set(-(lay * len) / 0.042, 0, 0);
    } else {
      const sP = this.surf(0, zp, this.sr || (this.sr = {}));
      const rollIn = 1 - smooth(seg(u, p0 - 0.022, p0)); const rollOut = smooth(seg(u, p1, p1 + 0.03));
      RC = _w.set(0, sP.y + 0.044 + 0.32 * (rollIn + rollOut) ** 1.5, zp - 0.03 + 0.12 * rollOut - 0.1 * rollIn);
      this.roll.rotation.set((ze - zp) / 0.042, 0, 0);
    }
    this.roll.position.copy(RC);
    const cut = u > t1;
    for (let i = 0; i < TAPE_ROWS; i++) {
      const z = zs + len * (i / (TAPE_ROWS - 1));
      for (let j = 0; j < 4; j++) {
        const x = xs[j]; const k = (i * 4 + j) * 3;
        let py; let pz = z;
        if (z > zp) { // peeled: the free span climbs from the peel front to the roll, the rest is wound up
          const tA = Math.min(1, (z - zp) / 0.05);
          py = mix(hf.sample(x, zp, _s).y + 0.0008, RC.y - 0.042, tA); pz = mix(zp, RC.z + 0.012, tA);
        } else if (z > zf && !cut) { // still on the roll: the free span climbs to the roll, the rest is wound up
          const tA = Math.min(1, (z - zf) / 0.05);
          py = mix(hf.sample(x, zf, _s).y + 0.0008, RC.y - 0.042, tA); pz = mix(zf, RC.z - 0.012, tA);
        } else if (z > zf) {
          py = hf.sample(x, zf, _s).y + 0.0008; pz = zf;
        } else {
          py = hf.sample(x, z, _s).y + 0.0008;
        }
        pos[k] = x; pos[k + 1] = py; pos[k + 2] = pz;
      }
    }
    this.tapeGeo.attributes.position.needsUpdate = true;
    this.tapeGeo.computeVertexNormals();
  },

  // inspection lamp (no mesh: held off-frame). Placed so that its reflection lands on a chosen bonnet point Q.
  updateLamp(f, u) {
    const U = this.U; const ctx = this.ctx;
    const e1 = bump(seg(u, -0.02, 0.215), 0.22); const e2 = bump(seg(u, 0.625, 0.8), 0.2);
    const pw = 55 * Math.max(e1, e2);
    if (pw < 0.01) { U.uPoInsp.value.w = 0; U.uPoQ.value.y = -9; return; }
    let qx; let qz;
    if (e1 >= e2) { const k = smooth(seg(u, -0.01, 0.2)); qx = mix(-0.58, 0.5, k); qz = 1.5 + 0.12 * Math.sin(k * 3.1); }
    else { const k = seg(u, 0.625, 0.8); qx = 0.006 + 0.03 * Math.sin(k * 4.0); qz = mix(1.44, 1.76, smooth(k)); }
    const s = this.surf(qx, qz, this.sl || (this.sl = {}));
    const C = f.camera.position;
    _v.set(qx - C.x, s.y - C.y, qz - C.z).normalize();
    _v.addScaledVector(s.n, -2 * _v.dot(s.n));           // reflect the view ray about the paint normal
    if (_v.y < 0.12) { _v.y = 0.12; _v.normalize(); }
    U.uPoInsp.value.set(qx + _v.x * 0.8, s.y + _v.y * 0.8, qz + _v.z * 0.8, pw);
    // ring pitch of the spider web: 2.6 mm, but never finer than ~3.2 px at the lamp spot (no shimmer at a distance)
    const H = Math.max(1, ctx.renderer.domElement.height); const dq = C.distanceTo(_w.set(qx, s.y, qz));
    const px = dq * 2 * Math.tan(THREE.MathUtils.degToRad(f.camera.fov) / 2) / H;
    U.uPoQ.value.set(qx, s.y, qz, Math.max(0.0026, 3.2 * px));
  },
};
