// HERO layer (owner: integrator): warm reveal band that sweeps the car during the intro (preloader -> hero).
// Independent from the polish layer, so Agent D can redesign polishing freely.
import * as THREE from 'three';

export default {
  id: 'hero',
  uniforms: { uReveal: { value: 0 }, uGlowReveal: { value: 0 }, uColReveal: { value: new THREE.Color('#ffe0ad') } },
  update(S, U) { U.uReveal.value = S.reveal; U.uGlowReveal.value = S.glow.reveal; },
  hooks: {
    paint: {
      emissive: /* glsl */`
  if (uGlowReveal > 0.001) totalEmissiveRadiance += uColReveal * l_band(uReveal, zB, zA, P.z + n2 * 0.015, 0.045) * uGlowReveal;`,
    },
  },
};
