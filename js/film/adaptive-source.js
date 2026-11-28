import { linkSpeed, openingRank, wideOpening, wideBufferSeconds } from './opening-plan.js?v=buffer8';
import { openSource } from './stream-source.js?v=room';

export const QUALITY_WAIT_MS = wideOpening ? 15000 : 5000;
export const preloaderDeadline = () => (performance.getEntriesByName('lumen-preloader', 'mark')[0]?.startTime ?? 0) + QUALITY_WAIT_MS;
const RANK = ['lite', 'standard', 'full'];
const now = () => performance.now();
const bound = (v, a, b) => Math.max(a, Math.min(b, v));

async function openTrack(base, spec, rank, n, signal) {
  if (!spec?.partFrames) return null;
  const caps = {
    codec: spec.codec, codedWidth: spec.w, codedHeight: spec.h, optimizeForLatency: true,
    ...(spec.colorSpace ? { colorSpace: spec.colorSpace } : {}),
  };
  for (const hardwareAcceleration of ['prefer-software', 'no-preference']) {
    const cfg = { ...caps, hardwareAcceleration };
    try {
      if ((await VideoDecoder.isConfigSupported(cfg)).supported) {
        const source = await openSource(base, spec, n, signal);
        return { rank, quality: RANK[rank], cfg, source, errors: new Map(), decoder: null, broken: false };
      }
    } catch (e) { if (signal.aborted) break; }
  }
  return null;
}

export async function openDelivery(base, spec, n, fps, signal) {
  const levels = navigator.connection?.saveData && spec.lite ? [spec.lite] : [spec.lite, spec, spec.full];
  const info = levels.map((v, i) => v?.partFrames === spec.partFrames && v.gop === spec.gop
    ? openTrack(base, v, i, n, signal) : null);
  const tracks = (await Promise.all(info)).filter(Boolean);
  return tracks.length ? new Delivery(tracks, n, fps, spec.partFrames, spec.gop) : null;
}

class Delivery {
  constructor(tracks, n, fps, stride, gop) {
    this.tracks = tracks;
    this.n = n; this.fps = fps; this.stride = stride; this.gop = gop;
    this.count = Math.ceil(n / stride);
    this.mbps = linkSpeed();
    this.measured = false; this.planned = tracks[0];
  }

  partOf(f) { return Math.floor(bound(f, 0, this.n - 1) / this.stride); }
  end(p) { return Math.min(this.n, (p + 1) * this.stride) - 1; }

  best(p) {
    const a = p * this.stride, b = this.end(p);
    for (let i = this.tracks.length - 1; i >= 0; i--) {
      const t = this.tracks[i];
      if (!t.broken && t.source.missing(a, b) < 0) return t;
    }
    return null;
  }

  canLoad(t, p) { return !t.broken && (t.errors.get(p) || 0) < 2; }
  miss(t, p) { t.errors.set(p, (t.errors.get(p) || 0) + 1); }

  bufferedUntil(frame) {
    let t = this.partOf(frame);
    if (!this.best(t)) return frame - 1;
    while (t + 1 < this.count && this.best(t + 1)) t++;
    return this.end(t);
  }

  stats() {
    let frames = 0;
    for (let p = 0; p < this.count; p++) if (this.best(p)) frames += this.end(p) - p * this.stride + 1;
    return { frames, bytes: this.tracks.reduce((sum, t) => sum + t.source.received, 0) };
  }

  record(probe, opportunistic = false) {
    if (!probe || probe.bytes < 32768 || !probe.ms) return;
    const mbps = bound(probe.bytes * 0.008 / probe.ms, 0.35, 250);
    if (!this.measured && !opportunistic) { this.mbps = mbps; this.measured = true; }
    else {
      const w = opportunistic ? 0.25 : mbps > this.mbps ? 0.55 : 0.70;
      this.mbps += (mbps - this.mbps) * w;
    }
  }

  async warm(frame, deadline, signal, notify, opening) {
    const p = this.partOf(frame);
    const low = this.tracks[0];
    const startAt = now();
    const available = Math.max(0, deadline - startAt);
    const head = this.tracks[openingRank(this.tracks.map(t => [t.source.partSize(p)]), 0, this.mbps, opening)];
    const timers = [];
    const jobs = [];
    let done;
    const playable = new Promise(resolve => { done = resolve; });
    const attempt = track => {
      if (signal.aborted || jobs.some(j => j.track === track)) return;
      const ac = new AbortController();
      const job = { track, p, ac, promise:null };
      jobs.push(job);
      job.promise = track.source.load(p, ac.signal, 'high')
        .then(probe => { track.errors.delete(p); this.record(probe); done(true); })
        .catch(() => {
          if (ac.signal.aborted) return;
          this.miss(track, p);
          if (track !== low) attempt(low);
          if (jobs.every(j => !this.canLoad(j.track,p) || j.track.errors.has(p))) done(false);
        });
    };
    const cancel = () => done(false);
    signal.addEventListener('abort', cancel, {once:true});
    try {
      attempt(head);
      if (head !== low) {
        // Only hedge a late first picture, never fetch all three copies at once.
        const expected = head.source.partSize(p) * 0.008 / this.mbps;
        const reserve = 250 + low.source.partSize(p) * 0.011 / this.mbps;
        timers.push(setTimeout(() => attempt(low), Math.max(0,Math.min(expected * 1.7 + 180, available - reserve))));
      }
      timers.push(setTimeout(cancel, available));
      await playable;
      const best = this.best(p);
      if (best) this.change(best);
      notify(best ? .54 : .12);
      // A late high-quality request may be nearly done. Hand it to the
      // player instead of throwing its bytes away and starting over.
      const carry = jobs.find(j => best && j.track.rank > best.rank && !j.track.errors.has(p));
      if (carry && !signal.aborted) {
        this.headJob = carry;
        const limit = setTimeout(() => carry.ac.abort(), 3000);
        carry.promise.finally(() => { clearTimeout(limit); if (this.headJob === carry) this.headJob = null; });
      }
      return best;
    } finally {
      jobs.forEach(j => { if (j !== this.headJob) j.ac.abort(); });
      timers.forEach(clearTimeout);
      signal.removeEventListener('abort',cancel);
    }
  }

  // If a mandatory transfer slows mid-part, compare finishing it with
  // fetching a smaller copy. Never throw away an almost-complete part.
  rescue(job, bytesRead, elapsed, ahead) {
    if (job.extra || elapsed < 600 || ahead > 3 || job.track === this.tracks[0]) return false;
    const low = this.tracks.find(track => track.rank < job.track.rank && this.canLoad(track, job.p));
    if (!low) return false;
    const speed = Math.max(0.35, bytesRead * 0.008 / elapsed);
    const remaining = (job.track.source.partSize(job.p) - bytesRead) * 0.000008 / speed;
    const retry = 0.15 + low.source.partSize(job.p) * 0.000008 / speed;
    if (remaining < ahead - 0.35 || retry + 0.3 >= remaining) return false;
    this.mbps = Math.min(this.mbps, speed);
    this.change(low);
    return true;
  }

  rateAt(track, p, dir) {
    let bytes = 0, frames = 0;
    for (let i = p; Math.abs(i - p) < 3 && i >= 0 && i < this.count; i += dir) {
      bytes += track.source.partSize(i);
      frames += this.end(i) - i * this.stride + 1;
    }
    return 0.000008 * bytes * this.fps / frames;
  }

  change(track) {
    this.planned = track;
    return track;
  }

  next(frame, dir, locked, held, still) {
    const p0 = this.partOf(frame);
    let gap = p0;
    const exists = (p) => p >= 0 && p < this.count;
    const usable = (p) => this.tracks.filter((t) => this.canLoad(t, p));
    if (locked) {
      const have = this.best(p0);
      const choices = usable(p0);
      const best = choices.at(-1);
      if (!have) {
        if (!best) return { failed: true };
        const track = this.measured && best.source.partSize(p0) * 0.000008 / this.mbps < 0.55 ? best : choices[0];
        return { track, p: p0, extra: false };
      }
      return best && best.rank > have.rank ? { track: best, p: p0, extra: true } : null;
    }
    while (exists(gap) && this.best(gap) && Math.abs(gap - p0) < 9) gap += dir;
    const ahead = (dir > 0 ? gap * this.stride - frame : frame - (gap + 1) * this.stride + 1) / this.fps;
    const hasGap = exists(gap) && !this.best(gap);
    const seconds = (t, p) => .09 + t.source.partSize(p) * .000008 / this.mbps;
    const carrying = (t, p) => this.headJob?.track === t && this.headJob.p === p;
    if (!held && still && (ahead >= 1.5 || !exists(gap)) && this.best(p0)) {
      const displayed = this.best(p0);
      const sharper = usable(p0).findLast(track => track.rank > displayed.rank && !carrying(track,p0));
      if (sharper) return {track:sharper,p:p0,extra:true,settled:true};
    }
    // While the wide opening is held, use the spare time for consecutive full
    // parts. First secure two playable seconds, then keep the sharpest prefix.
    if (wideOpening && held && p0 === 0 && dir > 0 && ahead >= 2) {
      const top = this.tracks.findLast(t => !t.broken);
      if (top) {
        const nextFrame = top.source.bufferedUntil(0) + 1;
        if (nextFrame < Math.min(this.n, this.fps * wideBufferSeconds)) {
          const p = this.partOf(nextFrame);
          const left = (preloaderDeadline() - now()) / 1000;
          if (this.canLoad(top, p) && !carrying(top, p) && seconds(top, p) + 0.25 < left) {
            return { track: top, p, extra: !!this.best(p), opening: true };
          }
        }
      }
    }
    // Spend spare bandwidth on what will actually be seen next. Keep at
    // least two seconds for ordinary delivery, even if this transfer slows.
    if ((!hasGap || ahead >= 3.25) && this.measured && this.tracks.length > 1) {
      for (let j = 0; j < 3; j++) {
        const p = p0 + j*dir;
        if (!exists(p)) break;
        const have = this.best(p);
        if (!have) break;
        const remaining = ((dir > 0 ? this.end(p) - frame : frame - p*this.stride) + 1)/this.fps;
        const upgrade = usable(p).findLast(t => t.rank > have.rank && !carrying(t,p) &&
          seconds(t,p) < (hasGap ? (ahead - 1.8) * .65 : 2.5) &&
          (held || still || seconds(t,p) < remaining - .22) &&
          (held || this.rateAt(t,p,dir) < this.mbps * .86));
        if (upgrade) return {track:upgrade,p,extra:true};
      }
    }
    if (hasGap && ahead < 7.5) {
      const choices = usable(gap);
      if (!choices.length) return { failed: true };
      const preferred = choices.includes(this.planned) ? this.planned : choices[0];
      // The opening is stationary until the click. The next part can match
      // the first without sacrificing a visible frame on a fast connection.
      const budget = held ? Math.max(1.15, ahead) : Math.max(.20, ahead - .25);
      const track = choices.findLast(t => seconds(t,gap) <= budget &&
        (t.rank <= preferred.rank ? this.rateAt(t,gap,dir) <= this.mbps * 1.03 :
         this.measured && this.rateAt(t,gap,dir) <= this.mbps * .82)) || choices[0];
      return {track:this.change(track),p:gap,extra:false};
    }
    return null;
  }
}
