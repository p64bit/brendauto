// WASH 3D noise (owner: Agent C · wash): four independent tileable gradient noises packed in ONE RGBA8 Data3DTexture.
// Why: ~20 inlined simplex-noise calls per car program made ANGLE/D3D compile the wash layer for ~25 s at load
// (26 car programs). A texture fetch is free to compile and cheaper to run. Generated procedurally at import (~60 ms),
// no asset download. GLSL: wa_n4(p) in glsl.js ~ vec4(l_snoise(p) x4), lattice of 1 unit like l_snoise.
import * as THREE from 'three';

const N = 64;      // voxels per side (1 MB GPU)
const CELLS = 8;   // lattice cells per tile -> GLSL samples at p / CELLS

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function buildNoise3D() {
  const S = N / CELLS; const C3 = CELLS * CELLS * CELLS;
  const fr = new Float32Array(S); const fd = new Float32Array(S);
  for (let i = 0; i < S; i++) { const t = i / S; fr[i] = t; fd[i] = t * t * t * (t * (t * 6 - 15) + 10); }
  const out = new Uint8Array(N * N * N * 4);
  const val = new Float32Array(N * N * N);
  for (let ch = 0; ch < 4; ch++) {
    const r = rng(9301 + ch * 49297);
    const G = new Float32Array(C3 * 3);
    for (let i = 0; i < C3; i++) {
      const z = r() * 2 - 1; const a = r() * Math.PI * 2; const s = Math.sqrt(1 - z * z);
      G[i * 3] = s * Math.cos(a); G[i * 3 + 1] = s * Math.sin(a); G[i * 3 + 2] = z;
    }
    const gi = (x, y, z) => (((z % CELLS) * CELLS + (y % CELLS)) * CELLS + (x % CELLS)) * 3;
    let sum = 0; let sum2 = 0;
    for (let z = 0; z < N; z++) {
      const cz = (z / S) | 0; const tz = fr[z % S]; const uz = fd[z % S];
      for (let y = 0; y < N; y++) {
        const cy = (y / S) | 0; const ty = fr[y % S]; const uy = fd[y % S];
        for (let x = 0; x < N; x++) {
          const cx = (x / S) | 0; const tx = fr[x % S]; const ux = fd[x % S];
          let acc = 0;
          for (let c = 0; c < 8; c++) {
            const dx = c & 1; const dy = (c >> 1) & 1; const dz = c >> 2;
            const g = gi(cx + dx, cy + dy, cz + dz);
            const d = G[g] * (tx - dx) + G[g + 1] * (ty - dy) + G[g + 2] * (tz - dz);
            acc += d * (dx ? ux : 1 - ux) * (dy ? uy : 1 - uy) * (dz ? uz : 1 - uz);
          }
          const i = (z * N + y) * N + x; val[i] = acc; sum += acc; sum2 += acc * acc;
        }
      }
    }
    // match the spread of l_snoise (std ~0.3) so the thresholds written for simplex noise keep working
    const n = N * N * N; const mean = sum / n; const std = Math.sqrt(Math.max(1e-9, sum2 / n - mean * mean));
    const k = 0.3 / std;
    for (let i = 0; i < n; i++) {
      const v = Math.max(-1, Math.min(1, (val[i] - mean) * k));
      out[i * 4 + ch] = Math.round((v * 0.5 + 0.5) * 255);
    }
  }
  const tex = new THREE.Data3DTexture(out, N, N, N);
  tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.unpackAlignment = 1; tex.needsUpdate = true; tex.name = 'wash_noise3d';
  return tex;
}

export const WA_NOISE_CELLS = CELLS;
