// FINAL layer (owner: F-lights): what the lamps do to the car's own materials.
//  - lamp (headlight chrome reflector): no more flat white glow; only a local spill around the projector and the
//    DRL guide, like a real reflector bowl lit from inside.
//  - lens (headlight cover glass): faint scatter halo in the polycarbonate around the hot spots.
//  - rear lens + lamp chrome (trim): position-light signature - two LED blocks (inner blade + outer pill, measured from the
//    chrome comb inside the lamp) with a contour light guide, LED pitch and a red housing glow; sweeps inner->outer on wake.
// Lamp anchors are measured from the model by final/lamps.js (system init) and written into these uniforms.
import * as THREE from 'three';

export default {
  id: 'final',
  uniforms: {
    uFlLow: { value: 0 }, uFlDrl: { value: 0 },
    uFlProj: { value: new THREE.Vector4(0.6985, 0.6385, 2.136, 0.033) },   // right projector centre (x>0) + radius
    uFlStripA: { value: new THREE.Vector3(0.515, 0.556, 2.32) },            // DRL guide, inner end
    uFlStripB: { value: new THREE.Vector3(0.632, 0.61, 2.18) },             // DRL guide, outer end
    uFlSlot: { value: new THREE.Vector3(0.751, 0.71, 2.06) },               // centre of the three LED slots
    uFlColLow: { value: new THREE.Color(1.0, 0.95, 0.88) }, uFlColDrl: { value: new THREE.Color(0.86, 0.93, 1.0) },
    uFlTail: { value: 0 }, uFlTailRun: { value: 0 },
  },
  update(S, U) { const H = S.f.final; if (!H) return; U.uFlLow.value = H.low; U.uFlDrl.value = H.drlI; U.uFlTail.value = H.tail || 0; U.uFlTailRun.value = H.tailRun || 0; },
  pars: /* glsl */`
float fl_segd(vec3 p, vec3 a, vec3 b){ vec3 ab = b - a; float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return length(p - a - ab * h); }
float fl_box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// rear LED blocks in (|x|, y): signed distance (<0 inside) + sweep mask
float fl_tailD(vec2 q){ return min(fl_box(q - vec2(0.498, 0.852), vec2(0.086, 0.029), 0.026), fl_box(q - vec2(0.665, 0.849), vec2(0.066, 0.031), 0.02)); }
float fl_tailOn(float ax){ float f = mix(0.30, 0.84, uFlTailRun); return uFlTail * (1.0 - smoothstep(f - 0.035, f, ax)); }`,
  hooks: {
    trim: {
      emissive: /* glsl */`
  if (P.z < -2.0 && P.y > 0.772 && P.y < 0.928 && abs(P.x) > 0.32 && uFlTail > 0.001) {
    vec2 q = vec2(abs(P.x), P.y);
    float d = fl_tailD(q);
    totalEmissiveRadiance += vec3(1.0, 0.012, 0.006) * fl_tailOn(q.x) * (0.06 + 0.55 * exp(-max(d, 0.0) / 0.01));   // lit housing
  }`,
    },
    lamp: {
      emissive: /* glsl */`
  if (P.z > 1.2 && (uFlLow + uFlDrl) > 0.001) {
    vec3 q = vec3(abs(P.x), P.y, P.z);
    float dp = length(q - uFlProj.xyz);
    float ds = fl_segd(q, uFlStripA, uFlStripB);
    float dl = length(q - uFlSlot);
    float bowl = exp(-dp * dp / 0.0018) + 0.22 * exp(-dp / 0.045);
    totalEmissiveRadiance += uFlColLow * uFlLow * bowl * 0.5;
    totalEmissiveRadiance += uFlColDrl * uFlDrl * (exp(-ds * ds / 0.00035) * 0.45 + exp(-dl * dl / 0.0005) * 0.3);
  }`,
    },
    lens: {
      final: /* glsl */`
  if (P.z > 1.2 && (uFlLow + uFlDrl) > 0.001) {
    vec3 q = vec3(abs(P.x), P.y, P.z);
    float dp = length(q.xy - uFlProj.xy);
    float ds = fl_segd(q, uFlStripA, uFlStripB);
    // tight, faint: a real polycarbonate cover only scatters a little around the hot spots
    vec3 add = uFlColLow * uFlLow * (exp(-dp * dp / 0.0007) * 0.16 + 0.018 * exp(-dp / 0.03))
             + uFlColDrl * uFlDrl * exp(-ds * ds / 0.00022) * 0.1;
    outgoingLight += add / max(diffuseColor.a, 0.12);
    diffuseColor.a = clamp(diffuseColor.a + dot(add, vec3(0.1)), 0.0, 1.0);
  }
  if (P.z < -1.9 && P.y > 0.76 && uFlTail > 0.001) {
    vec2 q = vec2(abs(P.x), P.y);
    float d = fl_tailD(q), on = fl_tailOn(q.x);
    float guide = exp(-pow((d + 0.0035) / 0.0022, 2.0));                       // contour light guide, just inside the edge
    vec2 f = fract(vec2(q.x / 0.0086, q.y / 0.0105) + 0.5) - 0.5;
    float leds = exp(-dot(f, f) * 26.0) * smoothstep(-0.002, -0.008, d);       // LED pitch behind the diffuser
    float fill = 0.025 + 0.07 * exp(-max(d, 0.0) / 0.012);                      // red diffuser glow, falls off outside the blocks
    vec3 add = (vec3(1.0, 0.012, 0.006) * (fill + leds * 0.32) + vec3(1.0, 0.03, 0.015) * guide * 0.95) * on;   // deep red: AgX turns hot red pink
    outgoingLight += add / max(diffuseColor.a, 0.12);
    diffuseColor.a = clamp(diffuseColor.a + dot(add, vec3(0.08)), 0.0, 1.0);
  }`,
    },
  },
};
