// LUMEN light gate: a rectangular frame of light that scans along the car.
// Lights are always present (intensity 0 when off) -> no shader recompiles.
import * as THREE from 'three';

const SHEET_VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SHEET_FS = /* glsl */`
uniform vec3 uColor; uniform float uPower, uTime;
varying vec2 vUv;
void main(){
  vec2 e = min(vUv, 1.0 - vUv);
  float edge = exp(-e.x * 28.0) + exp(-(1.0 - vUv.y) * 30.0);
  float fill = 0.035 + 0.05 * smoothstep(0.0, 1.0, vUv.y);
  float scan = 0.5 + 0.5 * sin(vUv.y * 140.0 - uTime * 3.0);
  float a = (fill * (0.7 + 0.3 * scan) + edge * 0.22) * uPower;
  a *= smoothstep(0.0, 0.04, vUv.y);
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

export class LightGate {
  constructor(scene, { width = 2.9, height = 1.95 } = {}) {
    this.w = width; this.h = height;
    this.group = new THREE.Group(); this.group.name = 'LUMEN_gate';
    this.color = new THREE.Color('#ffffff');
    this.barMat = new THREE.MeshBasicMaterial({ color: 0x000000, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
    const t = 0.028;
    const bar = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.barMat); m.position.set(x, y, z); m.renderOrder = 3; this.group.add(m); return m; };
    bar(t, height, t, -width / 2, height / 2, 0);
    bar(t, height, t, width / 2, height / 2, 0);
    bar(width + t, t, t, 0, height, 0);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.6, 0.035), this.barMat);
    strip.rotation.x = -Math.PI / 2; strip.position.y = 0.003; strip.renderOrder = 3; this.group.add(strip);
    this.sheetMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color() }, uPower: { value: 0 }, uTime: { value: 0 } },
      vertexShader: SHEET_VS, fragmentShader: SHEET_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.sheetMat);
    sheet.position.y = height / 2; sheet.renderOrder = 4; this.group.add(sheet);
    scene.add(this.group);
    // three always-on point lights (left, right, top)
    this.lights = [[-width / 2 + 0.05, height * 0.5], [width / 2 - 0.05, height * 0.5], [0, height - 0.05]].map(([x, y]) => {
      const l = new THREE.PointLight(0xffffff, 0, 4.2, 2); l.position.set(x, y, 0); scene.add(l); return l;
    });
    this.z = 0; this.power = 0;
  }
  update({ z = 0, power = 0, color, time = 0 }) {
    this.z = z; this.power = power;
    if (color) this.color.copy(color);
    const on = power > 0.002;
    this.group.visible = on;
    this.group.position.z = z;
    this.barMat.color.copy(this.color).multiplyScalar(7.0 * power);
    this.sheetMat.uniforms.uColor.value.copy(this.color);
    this.sheetMat.uniforms.uPower.value = power;
    this.sheetMat.uniforms.uTime.value = time;
    this.lights.forEach((l, i) => { l.position.z = z; l.color.copy(this.color); l.intensity = power * (i === 2 ? 5.0 : 4.0); });
  }
}
