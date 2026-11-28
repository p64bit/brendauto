// LUMEN camera rig: critically-damped follow of the director pose + subtle handheld drift.
import * as THREE from 'three';

const n1 = (t, a, b, c) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.7) * 0.3 + Math.sin(t * c + 4.1) * 0.1;

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.pos = new THREE.Vector3(); this.tgt = new THREE.Vector3();
    this.fov = 30; this.sx = 0; this.sy = 0; this.first = true;
    this.w = 1; this.h = 1; this.handheld = 1;
    this._p = new THREE.Vector3(); this._t = new THREE.Vector3();
  }
  setSize(w, h) { this.w = w; this.h = h; }
  // time: clock of the handheld drift (the stage slows it to a stop while the scroll rests -> still frame to refine)
  update(dt, pose, { immediate = false, time = 0 } = {}) {
    const k = immediate || this.first ? 1 : 1 - Math.exp(-7 * Math.min(dt, 0.1));
    this.first = false;
    this.pos.lerp(pose.pos, k); this.tgt.lerp(pose.tgt, k);
    this.fov += (pose.fov - this.fov) * k; this.sx += (pose.shiftX - this.sx) * k; this.sy += (pose.shiftY - this.sy) * k;
    const hh = immediate ? 0 : this.handheld;
    const cam = this.camera;
    this._p.set(n1(time, 0.31, 0.53, 1.13) * 0.018, n1(time, 0.27, 0.61, 1.31) * 0.012, n1(time, 0.23, 0.47, 0.97) * 0.018).multiplyScalar(hh);
    this._t.set(n1(time, 0.19, 0.41, 0.83) * 0.008, n1(time, 0.17, 0.37, 0.71) * 0.006, 0).multiplyScalar(hh);
    cam.position.copy(this.pos).add(this._p);
    cam.lookAt(this._t.add(this.tgt));
    cam.rotateZ(n1(time, 0.13, 0.29, 0.57) * 0.0016 * hh);
    if (Math.abs(cam.fov - this.fov) > 1e-4 || true) {
      cam.fov = this.fov;
      cam.setViewOffset(this.w, this.h, -this.sx * this.w, this.sy * this.h, this.w, this.h);
      cam.updateProjectionMatrix();
    }
  }
}
