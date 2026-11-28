// Shared by the early page hint and the player, so they request the same file.
const wideDisplay = innerWidth >= 1440 && innerWidth / innerHeight >= 2 &&
  innerWidth * (devicePixelRatio || 1) >= 2800;
export const wideOpening = wideDisplay && !navigator.connection?.saveData &&
  !matchMedia('(prefers-reduced-motion: reduce)').matches && !!window.VideoDecoder && !!window.EncodedVideoChunk;
export const wideBufferSeconds = 8;

export function openingRank(levels, p, mbps, opening = true) {
  const seconds = wideOpening && opening ? 4.5 : 1.55;
  for (let r = levels.length - 1; r > 0; r--) {
    const bytes = levels[r]?.[p];
    if (bytes && bytes * 0.000008 / mbps < seconds) return r;
  }
  return levels.findIndex(Boolean);
}
export const linkSpeed = () => Number(navigator.connection?.downlink) || 7;

let initialManifest;
export function readManifest(base) {
  const read = () => fetch(base + '/manifest.json', { cache: 'no-cache', signal: AbortSignal.timeout?.(4500) })
    .then(r => { if (!r.ok) throw new Error('film manifest HTTP ' + r.status); return r.json(); });
  if (base !== 'assets/film') return read();
  return (initialManifest ??= read().catch(err => { initialManifest = null; throw err; }));
}

export async function hintOpening() {
  if (!window.VideoDecoder || !window.EncodedVideoChunk || matchMedia('(prefers-reduced-motion: reduce)').matches ||
      location.search.match(/[?&](frames|pkg|qa|motion|nointro)(=|&|$)/)) return;
  const base = 'assets/film';
  try {
    const m = await readManifest(base);
    const spec = m.videos?.[innerHeight > innerWidth * 1.05 ? 'mob' : 'desk'];
    if (!spec?.partFrames) return;
    const levels = [spec.lite, spec, spec.full];
    const r = navigator.connection?.saveData ? 0 : openingRank(levels.map(s => s?.partSizes), 0, linkSpeed());
    const s = levels[r];
    if (!s || !(await VideoDecoder.isConfigSupported({codec:s.codec,codedWidth:s.w,codedHeight:s.h})).supported) return;
    const hint = document.createElement('link');
    hint.rel = 'preload'; hint.as = 'fetch'; hint.crossOrigin = 'anonymous';
    hint.fetchPriority = 'low'; hint.href = base + '/' + s.src + '.p00';
    document.head.append(hint);
  } catch { /* The player still opens normally if the hint is unavailable. */ }
}
