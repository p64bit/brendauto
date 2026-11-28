// Subtle 2D studio atmosphere layer: drifting background haze, floor mist, softbox breath & dust motes.
// Designed to keep heavy 1080p video canvas untouched when resting while making Hero and Final shots feel alive.

const clamp01 = (x) => Math.min(1, Math.max(0, x));

function makeMistTexture(size, seed) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  // Periodic multi-octave value noise (tileable across [0, size) for seamless infinite drift)
  const hash = (ix, iy, p) => {
    const x = ((ix % p) + p) % p;
    const y = ((iy % p) + p) % p;
    let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const noise = (u, v, period) => {
    const fx = u * period;
    const fy = v * period;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = hash(ix, iy, period);
    const b = hash(ix + 1, iy, period);
    const c0 = hash(ix, iy + 1, period);
    const d0 = hash(ix + 1, iy + 1, period);
    return (a + (b - a) * sx) * (1 - sy) + (c0 + (d0 - c0) * sx) * sy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let val = 0;
      val += noise(u, v, 3) * 0.52;
      val += noise(u + 0.17, v + 0.31, 6) * 0.28;
      val += noise(u + 0.43, v + 0.19, 12) * 0.14;
      val += noise(u + 0.71, v + 0.61, 24) * 0.06;
      // Shape smooth clouds with darker clear pockets so mix-blend-mode:screen stays volumetric
      const shaped = clamp01((val - 0.38) / 0.46);
      const smooth = shaped * shaped * (3 - 2 * shaped);
      const i = (y * size + x) * 4;
      // Cool studio slate-blue tint fading toward airy highlights
      d[i] = Math.round(145 + smooth * 75);
      d[i + 1] = Math.round(175 + smooth * 60);
      d[i + 2] = Math.round(218 + smooth * 37);
      d[i + 3] = Math.round(smooth * 195);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export class AtmoLayer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext('2d', { alpha: true }) || null;
    this.w = 0;
    this.h = 0;
    this.strength = 0;
    this.acc = 0;
    this.texA = null;
    this.texB = null;
    this.patA = null;
    this.patB = null;
    this.motes = [];
    if (!this.ctx) return;

    this.texA = makeMistTexture(256, 17);
    this.texB = makeMistTexture(256, 73);
    this.patA = this.ctx.createPattern(this.texA, 'repeat');
    this.patB = this.ctx.createPattern(this.texB, 'repeat');

    // Floating studio dust motes across depth layers (subtle bokeh + crisp specks)
    for (let i = 0; i < 44; i++) {
      const s = (i * 0.6180339887) % 1;
      const s2 = (i * 0.3819660113 + 0.23) % 1;
      const s3 = (i * 0.754877666 + 0.11) % 1;
      this.motes.push({
        x: s,
        y: s3,
        r: 0.75 + s2 * 1.55,
        vy: 0.008 + s2 * 0.014,
        vx: (s - 0.5) * 0.006,
        swayAmp: 0.006 + s3 * 0.012,
        swaySpd: 0.35 + s2 * 0.45,
        twinkleSpd: 0.7 + s * 0.9,
        alpha: 0.14 + (1 - s2) * 0.24,
        phase: i * 1.37,
        warm: i % 3 !== 0,
      });
    }
    this.resize();
  }

  resize() {
    if (!this.ctx || !this.canvas) return;
    // Half-resolution offscreen buffer gives silky volumetric softness at minimal GPU cost
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const scale = Math.min(1, 960 / Math.max(1, vw));
    const nw = Math.max(320, Math.round(vw * scale));
    const nh = Math.max(180, Math.round(vh * scale));
    if (this.canvas.width !== nw || this.canvas.height !== nh) {
      this.canvas.width = nw;
      this.canvas.height = nh;
    }
    this.w = nw;
    this.h = nh;
  }

  update(dt, time, { active = true, p = 0, vel = 0, locked = false, intro = 1 } = {}) {
    if (!this.ctx || !this.w || !this.h) return;
    // Live micro-motion is clearest when parked on Hero/Final and recedes during fast scroll
    const parked = locked || p >= 0.88 || p <= 0.06 || Math.abs(vel) < 0.009;
    const goal = active ? clamp01(intro / 0.35) * (parked ? 1.0 : 0.35) : 0;
    this.strength += (goal - this.strength) * Math.min(1, dt * 3.5);
    if (this.strength < 0.008) {
      if (this.acc !== -1) {
        this.ctx.clearRect(0, 0, this.w, this.h);
        this.acc = -1;
      }
      return;
    }
    this.acc = 0;

    const X = this.ctx;
    const W = this.w;
    const H = this.h;
    X.clearRect(0, 0, W, H);

    // 1. Subtle floor mist confined strictly to the lower wet-look floor (0 above 0.58*H so black void & paint stay crisp)
    const s1 = Math.max(W, H) * 0.52;
    const s2 = Math.max(W, H) * 0.38;
    const floorTop = H * 0.58;

    X.save();
    X.beginPath();
    X.rect(0, floorTop, W, H - floorTop);
    X.clip();

    if (this.patA) {
      X.save();
      X.globalAlpha = 0.042 * this.strength;
      const ox1 = (time * 16) % s1;
      const oy1 = Math.sin(time * 0.24) * H * 0.025;
      X.translate(ox1, floorTop + oy1);
      X.scale(s1 / 256, s1 / 256);
      X.fillStyle = this.patA;
      X.fillRect(-256 * 2, -256, (W + s1 * 2) * (256 / s1), (H - floorTop + s1) * (256 / s1));
      X.restore();
    }

    if (this.patB) {
      X.save();
      X.globalAlpha = 0.032 * this.strength;
      const ox2 = (-time * 11) % s2;
      const oy2 = (-time * 3.2) % s2;
      X.translate(ox2, floorTop + oy2);
      X.scale(s2 / 256, s2 / 256);
      X.fillStyle = this.patB;
      X.fillRect(-256 * 2, -256 * 2, (W + s2 * 3) * (256 / s2), (H - floorTop + s2 * 3) * (256 / s2));
      X.restore();
    }

    // Fade floor mist smoothly to 0 toward floorTop so no horizontal seam appears
    X.globalCompositeOperation = 'destination-out';
    const seamFade = X.createLinearGradient(0, floorTop, 0, H * 0.78);
    seamFade.addColorStop(0, 'rgba(0, 0, 0, 1)');
    seamFade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    X.fillStyle = seamFade;
    X.fillRect(0, floorTop, W, H - floorTop);
    X.restore();

    // 2. Gentle floor reflection breath along the studio floor sweep (zero wash above car beltline)
    const breathB = 0.5 + 0.5 * Math.sin(time * 0.55 + 1.3);
    X.save();
    X.globalCompositeOperation = 'lighter';
    const gFloor = X.createRadialGradient(
      W * (0.24 + Math.sin(time * 0.28) * 0.045),
      H * 0.78,
      0,
      W * 0.28,
      H * 0.80,
      W * 0.36
    );
    gFloor.addColorStop(0, `rgba(195, 218, 242, ${(0.022 + breathB * 0.020) * this.strength})`);
    gFloor.addColorStop(1, 'rgba(0, 0, 0, 0)');
    X.fillStyle = gFloor;
    X.fillRect(0, H * 0.45, W, H * 0.55);

    const rimBreath = 0.5 + 0.5 * Math.cos(time * 0.42 + 0.7);
    const gRim = X.createRadialGradient(
      W * (0.64 + Math.cos(time * 0.21) * 0.03),
      H * 0.74,
      0,
      W * 0.64,
      H * 0.74,
      W * 0.28
    );
    gRim.addColorStop(0, `rgba(233, 197, 138, ${(0.014 + rimBreath * 0.014) * this.strength})`);
    gRim.addColorStop(1, 'rgba(0, 0, 0, 0)');
    X.fillStyle = gRim;
    X.fillRect(0, H * 0.45, W, H * 0.55);
    X.restore();

    // 3. Keep the car silhouette clear of any floor haze before drawing studio air motes
    X.save();
    X.globalCompositeOperation = 'destination-out';
    const mask = X.createRadialGradient(W * 0.46, H * 0.46, H * 0.08, W * 0.46, H * 0.46, W * 0.32);
    mask.addColorStop(0, 'rgba(0, 0, 0, 0.75)');
    mask.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
    mask.addColorStop(1, 'rgba(0, 0, 0, 0)');
    X.fillStyle = mask;
    X.fillRect(0, 0, W, H);
    X.restore();

    // 4. Live floating studio dust motes caught in studio air (calm micro-motion without lifting blacks)
    X.save();
    X.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const u = ((m.x + time * m.vx + Math.sin(time * m.swaySpd + m.phase) * m.swayAmp) % 1 + 1) % 1;
      const v = ((m.y - time * m.vy) % 1 + 1) % 1;
      const edgeFade = Math.sin(Math.PI * clamp01(v)) * (0.25 + 0.75 * Math.sin(Math.PI * clamp01(u)));
      const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * m.twinkleSpd + m.phase * 1.7));
      const a = m.alpha * edgeFade * tw * this.strength;
      if (a < 0.012) continue;
      const px = u * W;
      const py = v * H;
      const rad = m.r * (0.85 + 0.3 * tw);
      const col = m.warm ? '233, 197, 138' : '195, 224, 255';
      const grad = X.createRadialGradient(px, py, 0, px, py, rad * 3.0);
      grad.addColorStop(0, `rgba(${col}, ${Math.min(0.65, a * 1.5).toFixed(3)})`);
      grad.addColorStop(0.35, `rgba(${col}, ${(a * 0.55).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${col}, 0)`);
      X.fillStyle = grad;
      X.beginPath();
      X.arc(px, py, rad * 3.0, 0, Math.PI * 2);
      X.fill();
    }
    X.restore();
  }
}
