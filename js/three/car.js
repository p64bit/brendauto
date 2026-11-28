// LUMEN car: fetch (byte progress, gzip-aware) -> normalize (front = +Z, length 5) -> re-material -> merge by material.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPaintMaterial } from './paint.js';
import { patchSurface } from './surface.js';

const LENGTH = 5.0;

export async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total) { const b = await res.arrayBuffer(); onProgress?.(1); return b; }
  const reader = res.body.getReader(); const chunks = []; let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.length; onProgress?.(Math.min(1, loaded / total));
  }
  const out = new Uint8Array(loaded); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

async function gunzipIfNeeded(buf) {
  const h = new Uint8Array(buf, 0, 2);
  if (h[0] !== 0x1f || h[1] !== 0x8b) return buf;
  if (typeof DecompressionStream === 'undefined') throw new Error('no DecompressionStream');
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
}

async function loadGLTF(url, onProgress, resourcePath) {
  if (/\.glb(\.gz)?$/i.test(url)) {
    const raw = await fetchWithProgress(url, (f) => onProgress?.(f * 0.85));
    const buf = await gunzipIfNeeded(raw);
    onProgress?.(0.9);
    const base = resourcePath || url.slice(0, url.lastIndexOf('/') + 1);
    return await new Promise((res, rej) => new GLTFLoader().parse(buf, base, res, rej));
  }
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_u, l, t) => onProgress?.(0.9 * l / Math.max(1, t));
  return await new GLTFLoader(manager).loadAsync(url);
}

// ---------- materials ----------
// Thin glass (A-render): premultiplied output = tint * alpha + FULL specular (incl. clearcoat), and the background is
// attenuated by (1 - alpha) * (1 - Fresnel). Glass stays see-through head-on and turns into a crisp mirror at grazing
// angles instead of a grey alpha-dimmed veil. Emissive stays in the alpha-weighted part (lamp looks unchanged).
const THIN_GLASS = /* glsl */`
#ifdef PREMULTIPLIED_ALPHA
{
  vec3 tgS = totalSpecular;
#ifdef USE_CLEARCOAT
  tgS += (clearcoatSpecularDirect + clearcoatSpecularIndirect) * material.clearcoat;
#endif
  float tgF = 0.04 + 0.96 * pow(1.0 - saturate(dot(normal, geometryViewDir)), 5.0);
  vec3 tgD = max(gl_FragColor.rgb - tgS, 0.0);
  gl_FragColor.rgb = tgD * gl_FragColor.a + tgS;
  gl_FragColor.a = gl_FragColor.a + tgF * (1.0 - gl_FragColor.a);
}
#endif`;
function thinGlass(m) {
  m.transparent = true; m.premultipliedAlpha = true; m.depthWrite = false;
  const prev = m.onBeforeCompile; const key = m.customProgramCacheKey;
  m.onBeforeCompile = function (sh, r) { prev?.call(this, sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <premultiplied_alpha_fragment>', THIN_GLASS); };
  m.customProgramCacheKey = function () { return key.call(this) + '|a-thinglass'; };
  m.needsUpdate = true;
  return m;
}
// glTF Standard -> Physical (clear coat, anisotropy), keeping maps / colours / names
function toPhysical(m) {
  if (m.isMeshPhysicalMaterial) return m;
  const p = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(p, m);
  p.defines = { STANDARD: '', PHYSICAL: '' }; p.name = m.name;
  return p;
}
// surface kinds used by feature layers (js/features/<id>/surface.js -> hooks[kind])
export function surfaceKind(n, role) {
  if (role === 'interior') return null;
  if (role === 'paint') return 'paint';
  if (/headlight_glass|rearlight_glass/i.test(n)) return 'lens';
  if (/windscreen|_glass/i.test(n)) return 'glass';
  if (/headlight_chrome_satin|brakelight/i.test(n)) return 'lamp';
  if (/rim|caliper|disc/i.test(n)) return 'wheel';
  if (/tyre|tire/i.test(n)) return 'tire';
  if (/^EXT_/i.test(n)) return 'trim';
  return null;
}
function makeMapper(cfg, tier, paint) {
  const cache = new Map();
  const paintCol = new THREE.Color(cfg.paint || '#6B0A16');
  return (src) => {
    if (cache.has(src)) return cache.get(src);
    const n = src.name || '';
    let m = src; let role = 'default'; let env = 1.0;
    if (m.transmission > 0) { m.transmission = 0; m.transparent = true; m.opacity = Math.min(m.opacity ?? 1, 0.35); m.depthWrite = false; }
    // alpha-cut textures (grille mesh, badges, decals, seams): alpha-to-coverage instead of sorted blending ->
    // MSAA-smooth cut-outs, correct depth, no sorting pops
    if (m.transparent && m.map && (m.opacity ?? 1) >= 0.99 && !/glass|windscreen/i.test(n)) {
      m.transparent = false; m.depthWrite = true; m.alphaTest = 0.5; m.alphaToCoverage = true;
    }
    if (/^EXT_carpaint/i.test(n)) { m = paint; role = 'paint'; }
    else if (/^INT_carpaint/i.test(n)) { Object.assign(m, { color: paintCol.clone(), metalness: 0.4, roughness: 0.38, map: null }); }
    else if (/headlight_glass/i.test(n)) { m = new THREE.MeshPhysicalMaterial({ name: n, color: 0xffffff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.16, depthWrite: false, clearcoat: 1, clearcoatRoughness: 0.02 }); role = 'glass'; env = 1.4; }
    else if (/rearlight_glass/i.test(n)) { m = new THREE.MeshPhysicalMaterial({ name: n, color: '#5c0606', metalness: 0, roughness: 0.04, transparent: true, opacity: 0.72, depthWrite: false, emissive: '#ff1a12', emissiveIntensity: 0.18 }); role = 'rear'; }
    else if (/windscreen|_glass/i.test(n)) { m = new THREE.MeshPhysicalMaterial({ name: n, color: '#07090c', metalness: 0, roughness: 0.015, transparent: true, opacity: 0.5, depthWrite: false }); role = 'glass'; env = 0.75; } // env < 1: polariser look (studio photo CPL), crisp strips stay, grey veil goes
    else if (/headlight_chrome_satin/i.test(n)) { Object.assign(m, { metalness: 1, roughness: 0.28, color: new THREE.Color('#d9dee5'), emissive: new THREE.Color('#e4eeff'), emissiveIntensity: 0 }); role = 'lamp'; }
    else if (/brakelight/i.test(n)) { Object.assign(m, { emissive: new THREE.Color('#ff1d14'), emissiveIntensity: 0.9, color: new THREE.Color('#4a0303') }); role = 'brake'; }
    else if (/chrome|mirrors/i.test(n)) { Object.assign(m, { metalness: 1, roughness: Math.min(m.roughness ?? 0.06, 0.06) }); if (!m.map) m.color = new THREE.Color('#eceef1'); env = 1.15; }
    else if (/^EXT_rim/i.test(n)) { // lacquered machined alloy: radial anisotropic streaks (features/base/surface.js) under clear coat
      m = toPhysical(m);
      Object.assign(m, { metalness: 1, roughness: 0.17, anisotropy: 0.45, clearcoat: 0.55, clearcoatRoughness: 0.05 }); if (!m.map) m.color = new THREE.Color('#b9bdc4');
    }
    else if (/caliper/i.test(n)) { m = toPhysical(m); Object.assign(m, { metalness: 0, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.06 }); } // painted caliper
    else if (/tyre/i.test(n)) { // dressed rubber: broad satin lobe + grazing sheen so the sidewall reads against the dark floor
      m = toPhysical(m);
      Object.assign(m, { metalness: 0, roughness: m.normalMap ? 0.58 : 0.8, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color('#34373c') }); env = 0.55;
    }
    else if (/disc/i.test(n)) { Object.assign(m, { metalness: 1, roughness: 0.38 }); }
    else if (/underside/i.test(n)) { Object.assign(m, { color: new THREE.Color('#050505'), roughness: 0.9, metalness: 0, map: null }); env = 0.2; }
    else if (/headlight_plastic|radiator|grille/i.test(n)) { Object.assign(m, { roughness: Math.max(0.35, m.roughness ?? 0.5) }); env = 0.7; }
    else if (/^INT_/i.test(n)) { role = 'interior'; env = 0.45; if (/display/i.test(n)) { m.emissive = new THREE.Color('#9fc6ff'); m.emissiveIntensity = 0.05; } }
    if (m !== paint) { m.envMapIntensity = env; }
    const kind = surfaceKind(n, role);
    if (kind && kind !== 'paint') patchSurface(m, kind); // only if some feature layer has hooks for this kind
    if (role === 'glass' || role === 'rear') thinGlass(m); // after patchSurface: wraps its onBeforeCompile + cache key
    const entry = { mat: m, role, env, kind };
    cache.set(src, entry);
    return entry;
  };
}

// The decimated mobile mesh has flat-shaded patches on the body (split vertices, one normal per triangle): under the
// overhead strip they reflect as sharp-edged lighter/darker rectangles (door by the handle). Average the normals of
// coincident vertices that are within the crease angle -> smooth panels, real creases (> ~37 deg) stay sharp.
// QA: ?smooth=0 shows the raw normals.
const SMOOTH = !/[?&]smooth=0/.test(globalThis.location?.search || '');
function smoothNormals(g, cosCrease = 0.8) {
  const p = g.attributes.position, n = g.attributes.normal, buckets = new Map(), q = 1e4;
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * q)},${Math.round(p.getY(i) * q)},${Math.round(p.getZ(i) * q)}`;
    const b = buckets.get(k); if (b) b.push(i); else buckets.set(k, [i]);
  }
  const out = new Float32Array(n.count * 3), a = new THREE.Vector3(), o = new THREE.Vector3(), s = new THREE.Vector3();
  for (const ids of buckets.values()) for (const i of ids) {
    a.fromBufferAttribute(n, i); s.set(0, 0, 0);
    for (const j of ids) { o.fromBufferAttribute(n, j); if (a.dot(o) >= cosCrease) s.add(o); }
    s.normalize(); out[i * 3] = s.x; out[i * 3 + 1] = s.y; out[i * 3 + 2] = s.z;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

function signature(g) {
  return Object.keys(g.attributes).sort().map((k) => { const a = g.attributes[k]; return k + a.itemSize + (a.normalized ? 'n' : '') + a.array.constructor.name; }).join(',');
}

const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap'];

export async function loadCar({ url, resourcePath, cfg, tier = 'high', onProgress, anisotropy = 1 }) {
  const gltf = await loadGLTF(url, onProgress, resourcePath);
  const root = gltf.scene;
  // --- normalize orientation / scale ---
  root.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root);
  let size = box.getSize(new THREE.Vector3());
  if (size.x > size.z) root.rotation.y = Math.PI / 2;
  root.updateMatrixWorld(true);
  box.setFromObject(root);
  const hb = new THREE.Box3(); let hasHead = false;
  root.traverse((o) => { if (o.isMesh && /headlight_glass/i.test(o.material?.name || '')) { hb.expandByObject(o); hasHead = true; } });
  if (hasHead && hb.getCenter(new THREE.Vector3()).z < box.getCenter(new THREE.Vector3()).z) root.rotation.y += Math.PI;
  root.updateMatrixWorld(true);
  box.setFromObject(root, true); size = box.getSize(new THREE.Vector3());
  root.scale.multiplyScalar(LENGTH / size.z);
  root.updateMatrixWorld(true);
  box.setFromObject(root, true);
  const c = box.getCenter(new THREE.Vector3());
  root.position.x -= c.x; root.position.z -= c.z; root.position.y -= box.min.y;
  root.updateMatrixWorld(true);

  // --- materials + bake + merge ---
  const paint = createPaintMaterial({ color: cfg.paint, metalness: cfg.paintMetalness ?? 0.55, roughness: cfg.paintRoughness ?? 0.32, tier });
  const mapMat = makeMapper(cfg, tier, paint);
  const groups = new Map();
  const head = [[], []]; // x<0, x>0 sums
  const wheels = Array.from({ length: 4 }, () => new THREE.Box3());
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const src = Array.isArray(o.material) ? o.material[0] : o.material;
    const entry = mapMat(src);
    const g = o.geometry.clone();
    for (const k of Object.keys(g.attributes)) { const a = g.attributes[k]; if (a.isInterleavedBufferAttribute) g.setAttribute(k, a.clone()); }
    // baked AO / cavity (tools/blender/A-bake-ao.py): glTF '_AO' -> 'aBake' (read by features/base/surface.js)
    if (g.attributes._ao) { g.setAttribute('aBake', g.attributes._ao); g.deleteAttribute('_ao'); }
    const keep = new Set(['position', 'normal', 'uv', 'aBake']);
    if (entry.mat.normalMap && g.attributes.tangent) keep.add('tangent');
    if (entry.mat.vertexColors) keep.add('color');
    for (const k of Object.keys(g.attributes)) if (!keep.has(k)) g.deleteAttribute(k);
    g.morphAttributes = {}; g.clearGroups();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.index) { const n = g.attributes.position.count; const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) idx[i] = i; g.setIndex(new THREE.BufferAttribute(idx, 1)); }
    g.applyMatrix4(o.matrixWorld);
    if (o.matrixWorld.determinant() < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
    if (SMOOTH && entry.role === 'paint') smoothNormals(g);
    const pos = g.attributes.position;
    const nm = src.name || '';
    if (/headlight_glass/i.test(nm)) {
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); head[v.x > 0 ? 1 : 0].push(v.x, v.y, v.z); }
    } else if (/tyre/i.test(nm)) {
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); wheels[(v.x > 0 ? 1 : 0) + (v.z > 0 ? 2 : 0)].expandByPoint(v); }
    }
    const key = entry.mat.uuid + '|' + signature(g);
    if (!groups.has(key)) groups.set(key, { entry, geos: [], name: nm });
    groups.get(key).geos.push(g);
  });

  const group = new THREE.Group(); group.name = 'LUMEN_car';
  const mats = new Set();
  let tris = 0;
  for (const { entry, geos, name } of groups.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) { console.warn('[car] merge failed for', name); continue; }
    if (geos.length > 1) geos.forEach((g) => g.dispose());
    merged.computeBoundingBox(); merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, entry.mat);
    mesh.name = name;
    if (entry.role === 'interior') mesh.layers.set(1);
    if (entry.mat.transparent) mesh.renderOrder = 2;
    group.add(mesh); mats.add(entry);
    tris += (merged.index ? merged.index.count : merged.attributes.position.count) / 3;
  }
  root.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
  // grazing-angle texture clarity (badges, grille mesh, tyre sidewall lettering)
  for (const { mat } of mats) for (const k of TEX_SLOTS) if (mat[k]) mat[k].anisotropy = anisotropy; // not uploaded yet

  const fbox = new THREE.Box3().setFromObject(group);
  const centroid = (arr) => { if (!arr.length) return null; const s = new THREE.Vector3(); for (let i = 0; i < arr.length; i += 3) s.x += arr[i], s.y += arr[i + 1], s.z += arr[i + 2]; return s.multiplyScalar(3 / arr.length); };
  let hl = centroid(head[0]); let hr = centroid(head[1]);
  if (!hl || !hr) { hl = new THREE.Vector3(-0.62, 0.72, fbox.max.z - 0.35); hr = hl.clone(); hr.x *= -1; }
  // push glow points slightly forward to sit on the lens surface
  hl.z = Math.max(hl.z, fbox.max.z - 0.42); hr.z = Math.max(hr.z, fbox.max.z - 0.42);
  const wheelPts = wheels.map((b, i) => (b.isEmpty() ? new THREE.Vector3(i & 1 ? 0.8 : -0.8, 0, i & 2 ? 1.5 : -1.5) : new THREE.Vector3((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2)));
  const info = {
    box: fbox, half: new THREE.Vector3((fbox.max.x - fbox.min.x) / 2, fbox.max.y, (fbox.max.z - fbox.min.z) / 2),
    zMin: fbox.min.z, zMax: fbox.max.z, wheelR: wheels.reduce((acc, b) => acc + (b.isEmpty() ? 0.36 : (b.max.y - b.min.y) / 2), 0) / 4, height: fbox.max.y, headL: hl, headR: hr, wheels: wheelPts, tris: Math.round(tris), meshes: group.children.length,
  };
  return { group, paint, mats: [...mats], info };
}
