// LUMEN paint (owner: Agent A · render): base car-paint material. All process effects (dirt, foam, polish, film ...)
// are injected by the surface composer (js/three/surface.js) from js/features/<id>/surface.js.
import * as THREE from 'three';
import { patchSurface, setSurfaceTier, surfaceUniforms } from './surface.js';

export const paintUniforms = surfaceUniforms; // backwards compatibility

export function createPaintMaterial({ color = '#6B0A16', metalness = 0.55, roughness = 0.32, tier = 'high' } = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'LUMEN_paint', color: new THREE.Color(color), metalness, roughness,
    clearcoat: 1.0, clearcoatRoughness: 0.035, envMapIntensity: 1.0,
  });
  setSurfaceTier(tier);
  return patchSurface(mat, 'paint');
}
