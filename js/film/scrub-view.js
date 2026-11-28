export class ScrubView {
  constructor(base, spec, fps, total) {
    Object.assign(this, { base, spec, fps, total, lastAt: 0, lastFrame: 0, speed: 0, lastSeek: -Infinity });
    this.sheets = new Map();
  }

  detail(frame) {
    const cell = Math.min(Math.floor((this.total-1)/6), Math.round(frame/6));
    const group = Math.floor(cell/4);
    for (const [id, image] of this.sheets) {
      if (Math.abs(id-group) > 1) {
        if (!image.complete) image.removeAttribute('src');
        this.sheets.delete(id);
      }
    }
    const load = id => {
      if (this.sheets.has(id) || id < 0 || id*24 >= this.total) return;
      const image = new Image();
      image.decoding = 'async'; this.sheets.set(id,image);
      image.src = this.base + '/' + this.spec.detail + String(id).padStart(2,'0') + '.jpg';
    };
    load(group);
    const image=this.sheets.get(group);
    if (!image?.complete || !image.naturalWidth) return null;
    if (Math.abs(this.speed) > .2 && Math.abs(this.speed) < 2.5) load(group+Math.sign(this.speed));
    const width=this.spec.detailWidth, height=this.spec.detailHeight;
    return {image,width,height,left:(cell%2)*width,top:(Math.floor(cell/2)%2)*height,
      frame:cell*6,key:'detail-'+group,quality:'detail'};
  }

  overview() {
    if (this.loading) return this.loading;
    const image = this.image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'low';
    this.loading = new Promise(resolve => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
    });
    image.src = this.base + '/' + this.spec.sheet;
    return this.loading;
  }

  openNative() {
    if (this.native) return;
    this.native = true;
    this.overview();
    const video = this.video = document.createElement('video');
    video.muted = video.defaultMuted = video.playsInline = true;
    video.preload = 'auto';
    video.disableRemotePlayback = true;
    this.nativeSince = performance.now();
    video.addEventListener('loadeddata', () => {
      if (video.videoWidth < 16 || video.videoHeight < 16) {
        this.failedNative = true;
        video.pause(); video.removeAttribute('src'); video.load();
      }
    }, {once:true});
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:.001;pointer-events:none';
    document.body.append(video);
    video.src = this.base + '/' + (navigator.connection?.saveData ? this.spec.light : this.spec.video);
    video.load();
  }

  sample(frame) {
    const video = this.video;
    const time = performance.now();
    const dt = time - this.lastAt;
    const velocity = dt > 0 && dt < 300 ? (frame - this.lastFrame) * 1000 / (dt * this.fps) : 0;
    this.speed += (Math.min(6, Math.max(-6, velocity)) - this.speed) * Math.min(1, dt / 110);
    this.lastAt = time; this.lastFrame = frame;
    if (video && !video.error && video.videoWidth >= 16 && video.videoHeight >= 16 &&
        video.readyState >= 1 && Number.isFinite(video.duration)) {
      const target = Math.min((frame + .15) / this.fps, video.duration - .001);
      const position = Math.max(0, Math.min(this.total-1, Math.floor(video.currentTime * this.fps + .001)));
      const error = Math.abs(target - video.currentTime);
      const forward = this.speed > .42 && this.speed < 2.35 && !document.hidden;
      const available = video.readyState >= 2 && !video.seeking && Math.abs(position - frame) <= (forward ? 5 : .95);
      if (!forward && !video.paused) video.pause();
      if (!video.seeking && error > (forward ? .095 : .65 / this.fps) && time - this.lastSeek > 35) {
        this.lastSeek = time;
        try { video.currentTime = target; } catch {}
      } else if (forward && !video.seeking && error < .10) {
        const rate = Math.min(2, Math.max(.5, this.speed));
        if (Math.abs(video.playbackRate - rate) > .12) video.playbackRate = rate;
        if (video.paused && time > (this.retryPlay || 0)) {
          this.retryPlay = time + 500;
          video.play().catch(() => {});
        }
      }
      if (available) return { image:video, width:video.videoWidth, height:video.videoHeight,
        left:0, top:0, frame:position, key:'native-'+position, quality:'native' };
    }
    if (this.completeURL) return null;
    if (this.native && (this.failedNative || video.error || time-this.nativeSince > 1200 &&
        (video.readyState < 2 || Math.abs(this.speed) < .2 || video.seeking && time-this.lastSeek > 600))) {
      const detail = this.detail(frame);
      if (detail) return detail;
    }
    this.overview();
    if (!this.image.complete || !this.image.naturalWidth) return null;
    const spec = this.spec;
    const cell = Math.min(Math.floor((this.total-1)/spec.step), Math.round(frame / spec.step));
    return { image:this.image, width:spec.w, height:spec.h, left:(cell % spec.cols)*spec.w,
      top:Math.floor(cell/spec.cols)*spec.h, frame:cell*spec.step, key:'sheet', quality:'preview' };
  }

  close() {
    if (this.completeURL) { URL.revokeObjectURL(this.completeURL); this.completeURL=null; }
    for (const image of this.sheets.values()) if (!image.complete) image.removeAttribute('src');
    this.sheets.clear();
    if (this.video) {
      this.video.pause(); this.video.removeAttribute('src'); this.video.load(); this.video.remove();
    }
    this.image = this.video = null;
  }
}
