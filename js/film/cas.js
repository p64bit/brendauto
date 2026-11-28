// WebGL2 AMD FidelityFX CAS (Contrast Adaptive Sharpening, MIT) blitter for FramePlayer.
// Eliminates bilinear upscale softness on 1440p/3440x1440 HiDPI monitors for both VideoFrame & ImageBitmap.

const VS = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uCanvas;
uniform vec4 uDest;   // ox, oy, bw, bh in CSS*dpr pixels (top-down origin)
uniform vec4 uSrc;    // sx, sy, sw, sh in source texture pixels
uniform vec2 uTexSz;  // srcW, srcH
uniform vec3 uBg;
uniform float uSharp;
uniform bool uWideUpscale;
out vec4 fragColor;

// Separable cubic reconstruction. The two positive middle weights share
// a bilinear texture fetch, so each axis needs only three positions.
vec3 cubicSample(vec2 uv, vec2 lo, vec2 hi) {
  vec2 coord = uv * uTexSz - 0.5;
  vec2 base = floor(coord);
  vec2 f = coord - base;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = -0.5 * (f - 2.0 * f2 + f3);
  vec2 w1 = 1.0 - 2.5 * f2 + 1.5 * f3;
  vec2 w2 = 0.5 * (f + 4.0 * f2 - 3.0 * f3);
  vec2 w3 = 0.5 * (f3 - f2);
  vec2 mid = w1 + w2;
  vec2 pos0 = clamp((base - 0.5) / uTexSz, lo, hi);
  vec2 posM = clamp((base + 0.5 + w2 / mid) / uTexSz, lo, hi);
  vec2 pos3 = clamp((base + 2.5) / uTexSz, lo, hi);
  vec3 a = texture(uTex, vec2(pos0.x, pos0.y)).rgb * w0.x
         + texture(uTex, vec2(posM.x, pos0.y)).rgb * mid.x
         + texture(uTex, vec2(pos3.x, pos0.y)).rgb * w3.x;
  vec3 b = texture(uTex, vec2(pos0.x, posM.y)).rgb * w0.x
         + texture(uTex, posM).rgb * mid.x
         + texture(uTex, vec2(pos3.x, posM.y)).rgb * w3.x;
  vec3 c = texture(uTex, vec2(pos0.x, pos3.y)).rgb * w0.x
         + texture(uTex, vec2(posM.x, pos3.y)).rgb * mid.x
         + texture(uTex, pos3).rgb * w3.x;
  return a * w0.y + b * mid.y + c * w3.y;
}

void main() {
  // gl_FragCoord.y is bottom-up; convert to top-down canvas coordinates
  vec2 p = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y);
  vec2 dMin = uDest.xy;
  vec2 dMax = uDest.xy + uDest.zw;
  if (p.x < dMin.x || p.x >= dMax.x || p.y < dMin.y || p.y >= dMax.y) {
    fragColor = vec4(uBg, 1.0);
    return;
  }

  vec2 tUV = (p - uDest.xy) / uDest.zw;
  vec2 px = 1.0 / uTexSz;
  vec2 halfPx = 0.5 * px;
  vec2 uvMin = uSrc.xy * px + halfPx;
  vec2 uvMax = (uSrc.xy + uSrc.zw) * px - halfPx;
  vec2 uv = clamp((uSrc.xy + tUV * uSrc.zw) * px, uvMin, uvMax);

  vec3 e = texture(uTex, uv).rgb;
  vec3 col = e;

  if (uSharp > 0.001) {
    vec2 ox = vec2(px.x, 0.0);
    vec2 oy = vec2(0.0, px.y);
    vec3 a = texture(uTex, clamp(uv - ox - oy, uvMin, uvMax)).rgb;
    vec3 b = texture(uTex, clamp(uv - oy, uvMin, uvMax)).rgb;
    vec3 c = texture(uTex, clamp(uv + ox - oy, uvMin, uvMax)).rgb;
    vec3 d = texture(uTex, clamp(uv - ox, uvMin, uvMax)).rgb;
    vec3 f = texture(uTex, clamp(uv + ox, uvMin, uvMax)).rgb;
    vec3 g = texture(uTex, clamp(uv - ox + oy, uvMin, uvMax)).rgb;
    vec3 h = texture(uTex, clamp(uv + oy, uvMin, uvMax)).rgb;
    vec3 i = texture(uTex, clamp(uv + ox + oy, uvMin, uvMax)).rgb;

    vec3 mn = min(min(min(d, e), min(f, b)), h);
    vec3 mn2 = min(mn, min(min(a, c), min(g, i)));
    mn += mn2;
    vec3 mx = max(max(max(d, e), max(f, b)), h);
    vec3 mx2 = max(mx, max(max(a, c), max(g, i)));
    mx += mx2;

    vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
    vec3 w = amp * (-1.0 / mix(8.0, 4.6, clamp(uSharp, 0.0, 1.0)));
    col = clamp(((b + d + f + h) * w + e) / (1.0 + 4.0 * w), 0.0, 1.0);
    if (uWideUpscale) {
      vec3 detail = cubicSample(uv, uvMin, uvMax) - e;
      // Limit overshoot on bright chrome against the dark background.
      vec3 limit = min(vec3(0.055), 0.20 * (mx2 - mn2));
      col = clamp(col + clamp(detail, -limit, limit), 0.0, 1.0);
    }
  }

  // Match letterbox edge feathering when ox > 0 or oy > 0
  float fth = floor(min(uDest.z, uDest.w) * 0.015 + 0.5);
  if (fth > 0.5) {
    if (dMin.x > 0.5) {
      float ax = clamp((p.x - dMin.x) / fth, 0.0, 1.0) * clamp((dMax.x - p.x) / fth, 0.0, 1.0);
      col = mix(uBg, col, ax);
    }
    if (dMin.y > 0.5) {
      float ay = clamp((p.y - dMin.y) / fth, 0.0, 1.0) * clamp((dMax.y - p.y) / fth, 0.0, 1.0);
      col = mix(uBg, col, ay);
    }
  }

  fragColor = vec4(col, 1.0);
}`;

function parseHexBg(bg) {
  const m = String(bg || '#050608').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return [5 / 255, 6 / 255, 8 / 255];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class CasBlitter {
  static create(canvas) {
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, depth: false, stencil: false,
        preserveDrawingBuffer: true, powerPreference: 'high-performance',
      });
    } catch (e) { gl = null; }
    if (!gl) return null;
    try { return new CasBlitter(gl); } catch (e) { return null; }
  }

  constructor(gl) {
    this.gl = gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    this.prog = prog;

    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);

    this.u = {
      tex: gl.getUniformLocation(prog, 'uTex'),
      canvas: gl.getUniformLocation(prog, 'uCanvas'),
      dest: gl.getUniformLocation(prog, 'uDest'),
      src: gl.getUniformLocation(prog, 'uSrc'),
      texSz: gl.getUniformLocation(prog, 'uTexSz'),
      bg: gl.getUniformLocation(prog, 'uBg'),
      sharp: gl.getUniformLocation(prog, 'uSharp'),
      wideUpscale: gl.getUniformLocation(prog, 'uWideUpscale'),
    };
    this.lastId = null;
    this.texW = 0;
    this.texH = 0;
  }

  invalidate() { this.lastId = null; }

  draw(srcObj, id, srcW, srcH, sx, sy, sw, sh, g, bgHex) {
    const gl = this.gl;
    if (this.lastId !== id) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcObj);
      this.lastId = id;
      this.texW = srcW;
      this.texH = srcH;
    }
    gl.viewport(0, 0, g.cw, g.ch);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    const up = Math.max(g.bw / Math.max(1, sw), g.bh / Math.max(1, sh));
    const sharp = Math.min(0.74, Math.max(0.40, 0.42 + 0.36 * Math.max(0, up - 1.0)));
    const [r, gr, b] = parseHexBg(bgHex);
    gl.uniform1i(this.u.tex, 0);
    gl.uniform2f(this.u.canvas, g.cw, g.ch);
    gl.uniform4f(this.u.dest, g.ox, g.oy, g.bw, g.bh);
    gl.uniform4f(this.u.src, sx, sy, sw, sh);
    gl.uniform2f(this.u.texSz, this.texW, this.texH);
    gl.uniform3f(this.u.bg, r, gr, b);
    gl.uniform1f(this.u.sharp, sharp);
    gl.uniform1i(this.u.wideUpscale, g.cw >= 2800 && g.W / g.H >= 2 && up > 1.08 ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
