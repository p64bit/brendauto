// A site's film is stored as short, keyframe-aligned files. The byte index still
// lets the decoder seek to one GOP without downloading the intervening scenes.
export async function openSource(base, spec, totalFrames, signal) {
  // A new film revision has new URLs. Reuse immutable bytes on ordinary reloads.
  const cache = /^web-v\d+-/.test(spec.src) && /^web-v\d+-/.test(spec.index) ? 'force-cache' : 'default';
  const res = await fetch(`${base}/${spec.index}`, { signal, cache });
  if (!res.ok) throw new Error('film index unavailable');
  const index = await res.json();
  const lengths = index.lengths || index;
  if (!Array.isArray(lengths) || lengths.length !== totalFrames) throw new Error('invalid film index');
  const gop = Math.max(1, Number(spec.gop || index.gop) | 0);
  const lens = new Uint32Array(totalFrames);
  const offs = new Uint32Array(totalFrames + 1);
  for (let i = 0; i < totalFrames; i++) {
    const len = lengths[i];
    if (!Number.isSafeInteger(len) || len <= 0 || offs[i] + len > 0x7fffffff) throw new Error('invalid frame size');
    lens[i] = len;
    offs[i + 1] = offs[i] + len;
  }
  const bytes = offs[totalFrames];
  const stride = Number(spec.partFrames) || 0;
  const chunk = Number(spec.chunkBytes) || Math.ceil(bytes / (spec.parts || 1));
  const count = stride ? Math.ceil(totalFrames / stride) : (spec.parts || 1);
  const split = stride > 0 || spec.parts > 0;
  if (stride && (stride % gop !== 0 || spec.partSizes?.length !== count)) throw new Error('invalid film part index');
  const startOf = (part) => stride ? offs[part * stride] : part * chunk;
  const endOf = (part) => stride ? offs[Math.min(totalFrames, (part + 1) * stride)] : Math.min(bytes, (part + 1) * chunk);
  if (stride && spec.partSizes.some((n, i) => n !== endOf(i) - startOf(i))) throw new Error('film part size mismatch');
  const stores = new Array(count);
  let loadedBytes = 0; let loadedFrames = 0;
  const partAt = (frame, end = false) => stride ? Math.floor(frame / stride) : Math.floor((end ? offs[frame + 1] - 1 : offs[frame]) / chunk);
  const missing = (a, b, direction = 1) => {
    const lo = partAt(a), hi = partAt(b, true);
    if (direction < 0) { for (let i = hi; i >= lo; i--) if (!stores[i]) return i; }
    else { for (let i = lo; i <= hi; i++) if (!stores[i]) return i; }
    return -1;
  };
  const bufferedUntil = (frame) => {
    let last = partAt(frame);
    if (!stores[last] || !stores[partAt(frame, true)]) return frame - 1;
    while (last + 1 < count && stores[last + 1]) last++;
    if (stride) return Math.min(totalFrames, (last + 1) * stride) - 1;
    const end = endOf(last);
    let lo = frame + 1, hi = totalFrames;
    while (lo < hi) {
      const mid = Math.floor((lo + hi + 1) / 2);
      if (offs[mid] <= end) lo = mid; else hi = mid - 1;
    }
    return lo - 1;
  };
  const partSize = (part) => endOf(part) - startOf(part);
  const failedParts = new Set();
  const readPart = async (part, signal, priority, onProgress) => {
    if (stores[part]) return null;
    const t = performance.now();
    const url = new URL(`${base}/${spec.src}${split ? `.p${String(part).padStart(2, '0')}` : ''}`, document.baseURI);
    const resp = await fetch(url, { signal, priority, cache: failedParts.has(part) ? 'reload' : cache });
    if (!resp.ok) throw new Error(`film part HTTP ${resp.status}`);
    let data;
    if (onProgress && resp.body) {
      data = new Uint8Array(partSize(part));
      const reader = resp.body.getReader();
      let offset = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (offset + value.length > data.length) throw new Error('film part oversized');
          data.set(value, offset);
          offset += value.length;
          onProgress(offset);
        }
      } finally {
        reader.releaseLock();
      }
      if (offset !== data.length) throw new Error('film part incomplete');
    } else {
      data = new Uint8Array(await resp.arrayBuffer());
    }
    if (signal.aborted) throw signal.reason;
    if (data.byteLength !== endOf(part) - startOf(part)) throw new Error('film part incomplete');
    if (!stores[part]) {
      stores[part] = data;
      loadedBytes += data.byteLength;
      if (stride) loadedFrames += Math.min(stride, totalFrames - part * stride);
      else {
        loadedFrames = 0;
        for (let i = 0; i < totalFrames; i++) if (missing(i, i) < 0) loadedFrames++;
      }
    }
    // A page preload may have started well before load(). Counting only its
    // last milliseconds would make a slow connection look fast.
    const entry = performance.getEntriesByName(url.href, 'resource').at(-1);
    if (entry?.responseEnd && entry.transferSize === 0) return null;
    const started = entry?.responseEnd ? Math.min(t, entry.startTime) : t;
    return { bytes: data.byteLength, ms: performance.now() - started };
  };
  const load = async (part, signal, priority = 'high', onProgress) => {
    try {
      const probe = await readPart(part, signal, priority, onProgress);
      failedParts.delete(part);
      return probe;
    } catch (error) {
      if (!signal.aborted) failedParts.add(part);
      throw error;
    }
  };
  const packet = (frame) => {
    const p = partAt(frame), last = partAt(frame, true);
    const a = offs[frame] - startOf(p);
    if (p === last) return stores[p].subarray(a, a + lens[frame]);
    // Older sets may cut at byte boundaries rather than whole GOPs.
    const out = new Uint8Array(lens[frame]);
    let at = 0;
    for (let i = p; i <= last; i++) {
      const data = stores[i].subarray(i === p ? a : 0, i === last ? offs[frame + 1] - startOf(i) : undefined);
      out.set(data, at); at += data.byteLength;
    }
    return out;
  };
  return { gop, missing, bufferedUntil, load, packet, partSize, bytes, get received() { return loadedBytes; }, get frames() { return loadedFrames; } };
}
