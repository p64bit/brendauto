// Lightweight device-tier detection without importing Three.js or procedural WebGL features.
export const TIERS = {
  high: { maxDpr: 2, ss: 1.5, budget: 7.6e6, msaa: 4, reflector: 2048, reflScale: 0.5, dust: 700, bloom: 1, env: 512, bloomH: 900, sharp: 0.5 },
  medium: { maxDpr: 2, ss: 1.0, budget: 2.4e6, msaa: 4, reflector: 1024, reflScale: 0.4, dust: 400, bloom: 1, env: 256, bloomH: 720, sharp: 0.55 },
  low: { maxDpr: 2, ss: 1.0, budget: 0.85e6, msaa: 2, reflector: 0, reflScale: 0, dust: 220, bloom: 0.8, env: 256, bloomH: 560, sharp: 0.6 },
};

export function detectTier(params) {
  const q = params.get('tier');
  if (TIERS[q]) return q;
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (coarse || Math.min(screen.width, screen.height) < 600) return 'low';
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch (e) { /* ignore */ }
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (/intel|uhd|iris|mali|adreno|apple gpu/i.test(gpu) && !/arc/i.test(gpu)) return 'medium';
  if ((navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4) return 'medium';
  return 'high';
}
