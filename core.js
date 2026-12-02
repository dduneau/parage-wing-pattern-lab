/* WingCore — image analysis for scanned butterfly wings.
   Pure functions over RGBA pixel buffers; runs in the browser and in Node. */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- colour
  const S2L = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    S2L[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function lin2s(v) {
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }
  const XN = 0.95047, ZN = 1.08883;
  function f3(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
  function linToLab(R, G, B) {
    const X = 0.4124564 * R + 0.3575761 * G + 0.1804375 * B;
    const Y = 0.2126729 * R + 0.7151522 * G + 0.0721750 * B;
    const Z = 0.0193339 * R + 0.1191920 * G + 0.9503041 * B;
    const fx = f3(X / XN), fy = f3(Y), fz = f3(Z / ZN);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }
  function srgbToLab(r, g, b) { return linToLab(S2L[r], S2L[g], S2L[b]); }
  function labToSrgb(L, a, b) {
    const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
    const inv = t => (t * t * t > 0.008856 ? t * t * t : (t - 16 / 116) / 7.787);
    const X = inv(fx) * XN, Y = inv(fy), Z = inv(fz) * ZN;
    const R = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
    const G = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
    const B = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
    return [Math.round(255 * lin2s(R)), Math.round(255 * lin2s(G)), Math.round(255 * lin2s(B))];
  }

  // ------------------------------------------------------------ defaults
  const DEFAULTS = {
    whiteBalance: true,     // normalise colours so the paper background is neutral
    wbTarget: 242,          // sRGB value the background is mapped to
    bgDelta: 22,            // ΔE*ab from background above which a pixel is wing
    minWingFrac: 0.12,      // wing components smaller than this × largest are debris
    orangeC: 24,            // min chroma C* for orange
    orangeL: 33,            // min lightness L* for orange
    hueMin: 40, hueMax: 105, // hue angle range (degrees) for orange
    minPatchFrac: 0.001,    // min orange patch area as fraction of wing area
    veinBridge: 0,          // closing radius (px) used to merge patches split by veins
    eyeDarkL: 19,           // eyespot seed: smoothed L* darker than this
    eyeRingContrast: 12,    // min L* rise from disc to ring along a transect
    eyeMinRays: 0.6,        // fraction of 36 transects that must find a coloured ring
    eyeMaxSpread: 0.11,     // max spread of edge radii (median absolute deviation / median)
    eyeMinCirc: 0.15,       // min circularity of the dark seed (weak filter)
    eyeMinFrac: 0.0003,     // min disc area as fraction of wing area
    eyeMinDiam: 0.035,      // eyespots smaller than this × wing length are never counted (see reduced eyespots)
    dotMinDiam: 0.025,      // reduced eyespot (dark dot inside an orange patch): diameter range as × wing length
    dotMaxDiam: 0.055,      // reduced eyespots up to this; larger enclosed dark spots that failed the eyespot test are flagged 'possible eyespot'
    dotContrast: 15,        // reduced eyespot: at least this much darker (L*) than its orange patch
    pupilDelta: 14,         // pupil = central disc pixels lighter than the disc by this many L*
    darkL: 30,              // L* below which wing pixels count as melanised (dark)
    profileBins: 10,
    alignSize: 128,
    outlinePts: 30          // semilandmarks per outline arc (base→apex and apex→base)
  };

  // ---------------------------------------------------------- morphology
  function dilate(src, w, h, r) {
    if (r <= 0) return src.slice();
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w; let c = 0;
      for (let x = 0; x < Math.min(r, w); x++) c += src[o + x];
      for (let x = 0; x < w; x++) {
        const xa = x + r; if (xa < w) c += src[o + xa];
        const xr = x - r - 1; if (xr >= 0) c -= src[o + xr];
        tmp[o + x] = c > 0 ? 1 : 0;
      }
    }
    for (let x = 0; x < w; x++) {
      let c = 0;
      for (let y = 0; y < Math.min(r, h); y++) c += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        const ya = y + r; if (ya < h) c += tmp[ya * w + x];
        const yr = y - r - 1; if (yr >= 0) c -= tmp[yr * w + x];
        out[y * w + x] = c > 0 ? 1 : 0;
      }
    }
    return out;
  }
  function erode(src, w, h, r) {
    if (r <= 0) return src.slice();
    const full = 2 * r + 1;
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w; let c = 0;
      for (let x = 0; x < Math.min(r, w); x++) c += src[o + x];
      for (let x = 0; x < w; x++) {
        const xa = x + r; if (xa < w) c += src[o + xa];
        const xr = x - r - 1; if (xr >= 0) c -= src[o + xr];
        tmp[o + x] = c === full ? 1 : 0;
      }
    }
    for (let x = 0; x < w; x++) {
      let c = 0;
      for (let y = 0; y < Math.min(r, h); y++) c += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        const ya = y + r; if (ya < h) c += tmp[ya * w + x];
        const yr = y - r - 1; if (yr >= 0) c -= tmp[yr * w + x];
        out[y * w + x] = c === full ? 1 : 0;
      }
    }
    return out;
  }
  const closeM = (m, w, h, r) => (r > 0 ? erode(dilate(m, w, h, r), w, h, r) : m.slice());
  const openM = (m, w, h, r) => (r > 0 ? dilate(erode(m, w, h, r), w, h, r) : m.slice());
  function majority3(src, w, h) { // binary median filter 3×3
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          const o = yy * w;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            c += src[o + xx];
          }
        }
        out[y * w + x] = c >= 5 ? 1 : 0;
      }
    }
    return out;
  }

  // ------------------------------------------------- connected components
  function label(mask, w, h, conn8) {
    const n = w * h, lab = new Int32Array(n), stack = new Int32Array(n);
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (!mask[i] || lab[i]) continue;
      count++; let sp = 0; stack[sp++] = i; lab[i] = count;
      while (sp) {
        const p = stack[--sp], x = p % w, y = (p - x) / w;
        const l = x > 0, r = x < w - 1, u = y > 0, d = y < h - 1;
        if (l && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = count; stack[sp++] = p - 1; }
        if (r && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = count; stack[sp++] = p + 1; }
        if (u && mask[p - w] && !lab[p - w]) { lab[p - w] = count; stack[sp++] = p - w; }
        if (d && mask[p + w] && !lab[p + w]) { lab[p + w] = count; stack[sp++] = p + w; }
        if (conn8) {
          if (l && u && mask[p - w - 1] && !lab[p - w - 1]) { lab[p - w - 1] = count; stack[sp++] = p - w - 1; }
          if (r && u && mask[p - w + 1] && !lab[p - w + 1]) { lab[p - w + 1] = count; stack[sp++] = p - w + 1; }
          if (l && d && mask[p + w - 1] && !lab[p + w - 1]) { lab[p + w - 1] = count; stack[sp++] = p + w - 1; }
          if (r && d && mask[p + w + 1] && !lab[p + w + 1]) { lab[p + w + 1] = count; stack[sp++] = p + w + 1; }
        }
      }
    }
    return { lab, count };
  }
  function compStats(lab, count, w, h) {
    const st = [];
    for (let k = 0; k <= count; k++) st.push({ id: k, area: 0, sx: 0, sy: 0, x0: w, y0: h, x1: -1, y1: -1, border: false });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = lab[y * w + x]; if (!k) continue;
        const s = st[k]; s.area++; s.sx += x; s.sy += y;
        if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x; if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) s.border = true;
      }
    }
    for (const s of st) if (s.area) { s.cx = s.sx / s.area; s.cy = s.sy / s.area; }
    return st;
  }
  function fillHoles(mask, w, h) {
    const inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = mask[i] ? 0 : 1;
    const { lab, count } = label(inv, w, h, false);
    const st = compStats(lab, count, w, h);
    const out = mask.slice();
    for (let i = 0; i < w * h; i++) { const k = lab[i]; if (k && !st[k].border) out[i] = 1; }
    return out;
  }

  function chamfer(mask, w, h) { // 3-4 chamfer distance to background, in pixels
    const INF = 1e9, d = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!d[i]) continue; let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 3);
      if (y > 0) { v = Math.min(v, d[i - w] + 3); if (x > 0) v = Math.min(v, d[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4); }
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x; if (!d[i]) continue; let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
      if (y < h - 1) { v = Math.min(v, d[i + w] + 3); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4); if (x > 0) v = Math.min(v, d[i + w - 1] + 4); }
      d[i] = v;
    }
    for (let i = 0; i < w * h; i++) d[i] /= 3;
    return d;
  }
  function fitCircle(pts) { // algebraic (Kåsa) least-squares circle
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0; const n = pts.length;
    for (const [x, y] of pts) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z; }
    // solve [sxx sxy sx; sxy syy sy; sx sy n] [D E F]' = -[sxz syz sz]'
    const M = [[sxx, sxy, sx, -sxz], [sxy, syy, sy, -syz], [sx, sy, n, -sz]];
    for (let c = 0; c < 3; c++) {
      let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-9) return null;
      for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
    }
    const D = M[0][3] / M[0][0], E = M[1][3] / M[1][1], F = M[2][3] / M[2][2];
    const r2 = D * D / 4 + E * E / 4 - F; if (!(r2 > 0)) return null;
    return [-D / 2, -E / 2, Math.sqrt(r2)];
  }
  function patchLab_tmp(pl, patchOf, i) { const k = pl.lab[i]; return k ? patchOf[k] : 0; }
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let s = 0, c = 0; const o = y * w;
      for (let x = -r; x < w; x++) {
        if (x + r < w) { s += src[o + x + r]; c++; }
        if (x - r - 1 >= 0) { s -= src[o + x - r - 1]; c--; }
        if (x >= 0) tmp[o + x] = s / c;
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let y = -r; y < h; y++) {
        if (y + r < h) { s += tmp[(y + r) * w + x]; c++; }
        if (y - r - 1 >= 0) { s -= tmp[(y - r - 1) * w + x]; c--; }
        if (y >= 0) out[y * w + x] = s / c;
      }
    }
    return out;
  }

  // ------------------------------------------------------------ geometry
  function convexHullArea(pts) { // pts: flat [x0,y0,x1,y1,...]
    const n = pts.length / 2; if (n < 3) return 0;
    const idx = Array.from({ length: n }, (_, i) => i);
    idx.sort((a, b) => pts[2 * a] - pts[2 * b] || pts[2 * a + 1] - pts[2 * b + 1]);
    const cross = (o, a, b) => (pts[2 * a] - pts[2 * o]) * (pts[2 * b + 1] - pts[2 * o + 1]) - (pts[2 * a + 1] - pts[2 * o + 1]) * (pts[2 * b] - pts[2 * o]);
    const lower = [], upper = [];
    for (const i of idx) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop(); lower.push(i); }
    for (let j = idx.length - 1; j >= 0; j--) { const i = idx[j]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop(); upper.push(i); }
    const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
    let a = 0;
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i], q = hull[(i + 1) % hull.length];
      a += pts[2 * p] * pts[2 * q + 1] - pts[2 * q] * pts[2 * p + 1];
    }
    return Math.abs(a) / 2;
  }
  function moments(sumx, sumy, sxx, syy, sxy, n) {
    const mx = sumx / n, my = sumy / n;
    const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(0, tr / 2 - disc);
    return { major: 4 * Math.sqrt(l1), minor: 4 * Math.sqrt(l2), angle: 0.5 * Math.atan2(2 * cxy, cxx - cyy) };
  }
  const median = a => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  // ------------------------------------------------------ stage 1: image
  function prepare(img, opt) {
    opt = Object.assign({}, DEFAULTS, opt || {});
    const W = img.width, H = img.height, d = img.data, N = W * H;
    // background = median colour of a border band
    const band = Math.max(3, Math.round(Math.min(W, H) * 0.02));
    const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256);
    let nb = 0;
    for (let y = 0; y < H; y++) {
      const inY = y < band || y >= H - band;
      for (let x = 0; x < W; x++) {
        if (!inY && x >= band && x < W - band) { x = W - band - 1; continue; }
        const p = 4 * (y * W + x); hr[d[p]]++; hg[d[p + 1]]++; hb[d[p + 2]]++; nb++;
      }
    }
    const hmed = h => { let c = 0; for (let i = 0; i < 256; i++) { c += h[i]; if (c >= nb / 2) return i; } return 255; };
    const bg = [hmed(hr), hmed(hg), hmed(hb)];
    const warnings = [];
    const bgLab0 = srgbToLab(bg[0], bg[1], bg[2]);
    let k = [1, 1, 1];
    if (opt.whiteBalance) {
      if (bgLab0[0] < 60) warnings.push('Background is not light; colour normalisation disabled.');
      else { const t = S2L[opt.wbTarget]; k = [t / Math.max(1e-4, S2L[bg[0]]), t / Math.max(1e-4, S2L[bg[1]]), t / Math.max(1e-4, S2L[bg[2]])]; }
    }
    const LR = new Float32Array(256), LG = new Float32Array(256), LB = new Float32Array(256);
    const OR = new Uint8ClampedArray(256), OG = new Uint8ClampedArray(256), OB = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      LR[i] = Math.min(1, S2L[i] * k[0]); LG[i] = Math.min(1, S2L[i] * k[1]); LB[i] = Math.min(1, S2L[i] * k[2]);
      OR[i] = Math.round(255 * lin2s(LR[i])); OG[i] = Math.round(255 * lin2s(LG[i])); OB[i] = Math.round(255 * lin2s(LB[i]));
    }
    const rgb = new Uint8ClampedArray(N * 3), L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      rgb[3 * i] = OR[r]; rgb[3 * i + 1] = OG[g]; rgb[3 * i + 2] = OB[b];
      const R = LR[r], G = LG[g], Bl = LB[b];
      const X = 0.4124564 * R + 0.3575761 * G + 0.1804375 * Bl;
      const Y = 0.2126729 * R + 0.7151522 * G + 0.0721750 * Bl;
      const Z = 0.0193339 * R + 0.1191920 * G + 0.9503041 * Bl;
      const fx = f3(X / XN), fy = f3(Y), fz = f3(Z / ZN);
      L[i] = 116 * fy - 16; A[i] = 500 * (fx - fy); B[i] = 200 * (fy - fz);
    }
    const bgLab = linToLab(LR[bg[0]], LG[bg[1]], LB[bg[2]]);
    // foreground
    let fg = new Uint8Array(N);
    const t2 = opt.bgDelta * opt.bgDelta;
    for (let i = 0; i < N; i++) {
      const dl = L[i] - bgLab[0], da = A[i] - bgLab[1], db = B[i] - bgLab[2];
      fg[i] = dl * dl + da * da + db * db > t2 ? 1 : 0;
    }
    fg = majority3(fg, W, H);
    let { lab, count } = label(fg, W, H, true);
    let st = compStats(lab, count, W, H);
    let maxA = 0; for (let c = 1; c <= count; c++) maxA = Math.max(maxA, st[c].area);
    const keep = new Uint8Array(count + 1);
    for (let c = 1; c <= count; c++) if (st[c].area >= Math.max(opt.minWingFrac * maxA, 200)) keep[c] = 1;
    for (let i = 0; i < N; i++) fg[i] = keep[lab[i]];
    fg = fillHoles(fg, W, H);
    ({ lab, count } = label(fg, W, H, true));
    st = compStats(lab, count, W, H);
    const wings = st.slice(1).filter(s => s.area > 0).map(s => ({ comp: s.id, area: s.area, cx: s.cx, cy: s.cy, x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1 }));
    if (!wings.length) warnings.push('No wings found — check the background threshold.');
    return { W, H, rgb, L, A, B, fg, lab, wings, bg, bgLab, wb: k, warnings };
  }

  // elongation from second moments, computed over the component
  function elongation(ctx, wg) {
    const { W, lab } = ctx; let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let y = wg.y0; y <= wg.y1; y += 2) for (let x = wg.x0; x <= wg.x1; x += 2) {
      if (lab[y * W + x] !== wg.comp) continue;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    }
    const m = moments(sx, sy, sxx, syy, sxy, n || 1);
    return m.minor > 0 ? m.major / m.minor : 1;
  }

  // assign LF / RF / LH / RH from layout; overrides: {order: label}
  function labelWings(ctx, overrides, underside) {
    const ws = ctx.wings; if (!ws.length) return;
    const cx = ws.reduce((s, w) => s + w.cx, 0) / ws.length;
    const cy = ws.reduce((s, w) => s + w.cy, 0) / ws.length;
    ctx.layout = { cx, cy };
    for (const w of ws) w.elong = elongation(ctx, w);
    const byY = ws.slice().sort((a, b) => a.cy - b.cy);
    const hts = ws.map(w => w.y1 - w.y0 + 1).sort((a, b) => a - b);
    const medH = hts[hts.length >> 1];
    let split = -1, gap = 0;
    for (let i = 1; i < byY.length; i++) { const g = byY[i].cy - byY[i - 1].cy; if (g > gap) { gap = g; split = i; } }
    const twoRows = ws.length >= 2 && gap > 0.45 * medH;
    for (let i = 0; i < byY.length; i++) {
      const w = byY[i];
      w.row = twoRows ? (i < split ? 0 : 1) : 0;
      w.type = twoRows ? (w.row === 0 ? 'F' : 'H') : (w.elong > 1.75 ? 'F' : 'H');
      w.imgSide = ws.length === 1 ? 'L' : (w.cx < cx ? 'L' : 'R');
      // an underside scan shows the butterfly turned over: its left wings appear on the image's right
      w.side = underside ? (w.imgSide === 'L' ? 'R' : 'L') : w.imgSide;
    }
    ws.sort((a, b) => a.row - b.row || a.cx - b.cx);
    ws.forEach((w, i) => { w.order = i; });
    const used = {};
    for (const w of ws) {
      const ov = overrides && overrides[w.order];
      if (ov && ov !== 'auto') {
        if (ov === 'ignore') { w.ignored = true; w.label = 'ignored'; continue; }
        w.side = ov[0]; w.type = ov[1];
      }
      let lb = w.side + w.type;
      used[lb] = (used[lb] || 0) + 1;
      if (used[lb] > 1) lb += used[lb];
      w.label = lb;
    }
  }

  // -------------------------------------------------- stage 2: per wing
  function analyzeWing(ctx, wg, opt, manual) {
    const manualPts = manual || [];
    const { W, H } = ctx;
    const pad = 6 + opt.veinBridge;
    const x0 = Math.max(0, wg.x0 - pad), y0 = Math.max(0, wg.y0 - pad);
    const x1 = Math.min(W - 1, wg.x1 + pad), y1 = Math.min(H - 1, wg.y1 + pad);
    const w = x1 - x0 + 1, h = y1 - y0 + 1, n = w * h;
    const m = new Uint8Array(n), Lw = new Float32Array(n), aw = new Float32Array(n), bw = new Float32Array(n);
    let area = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const gi = (y0 + y) * W + (x0 + x), li = y * w + x;
        if (ctx.lab[gi] === wg.comp) { m[li] = 1; area++; }
        Lw[li] = ctx.L[gi]; aw[li] = ctx.A[gi]; bw[li] = ctx.B[gi];
      }
    }
    // ---- geometry: base = wing pixel nearest the layout centre; apex = farthest from base
    const lc = ctx.layout || { cx: W / 2, cy: H / 2 };
    let bx = 0, by = 0, bd = Infinity;
    const lcx = (ctx.wings.length === 1 ? W / 2 : lc.cx) - x0, lcy = (ctx.wings.length === 1 ? H / 2 : lc.cy) - y0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      const dd = (x - lcx) * (x - lcx) + (y - lcy) * (y - lcy);
      if (dd < bd) { bd = dd; bx = x; by = y; }
    }
    const snap = (px, py) => { let best = Infinity, sx = px, sy = py;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!m[y * w + x]) continue; const dd = (x - px) ** 2 + (y - py) ** 2; if (dd < best) { best = dd; sx = x; sy = y; } }
      return [sx, sy]; };
    const anc = wg.anchor || {};
    if (anc.base) [bx, by] = snap(anc.base[0] - x0, anc.base[1] - y0);
    let ax = bx, ay = by, ad = -1;
    if (anc.apex) { [ax, ay] = snap(anc.apex[0] - x0, anc.apex[1] - y0); ad = (ax - bx) ** 2 + (ay - by) ** 2; }
    else for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      const dd = (x - bx) * (x - bx) + (y - by) * (y - by);
      if (dd > ad) { ad = dd; ax = x; ay = y; }
    }
    const len = Math.sqrt(Math.max(ad, 1));
    const ux = (ax - bx) / len, uy = (ay - by) / len;
    let pmin = Infinity, pmax = -Infinity, edges = 0;
    const hullPts = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!m[i]) continue;
      const pp = -(x - bx) * uy + (y - by) * ux;
      if (pp < pmin) pmin = pp; if (pp > pmax) pmax = pp;
      const e = (x === 0 || !m[i - 1]) + (x === w - 1 || !m[i + 1]) + (y === 0 || !m[i - w]) + (y === h - 1 || !m[i + w]);
      if (e) { edges += e; hullPts.push(x - 0.5, y - 0.5, x + 0.5, y - 0.5, x - 0.5, y + 0.5, x + 0.5, y + 0.5); }
    }
    const hullArea = convexHullArea(hullPts);
    const perim = edges * Math.PI / 4;

    // ---- orange mask
    let orange = new Uint8Array(n);
    const cMin = opt.orangeC, lMin = opt.orangeL, hMin = opt.hueMin, hMax = opt.hueMax;
    for (let i = 0; i < n; i++) {
      if (!m[i] || Lw[i] < lMin) continue;
      const C = Math.hypot(aw[i], bw[i]); if (C < cMin) continue;
      let hh = Math.atan2(bw[i], aw[i]) * 180 / Math.PI; if (hh < 0) hh += 360;
      if (hh >= hMin && hh <= hMax) orange[i] = 1;
    }
    orange = majority3(orange, w, h);
    for (let i = 0; i < n; i++) if (!m[i]) orange[i] = 0;
    const bridged = opt.veinBridge > 0 ? closeM(orange, w, h, opt.veinBridge) : orange;
    if (opt.veinBridge > 0) for (let i = 0; i < n; i++) if (!m[i]) bridged[i] = 0;
    const pl = label(bridged, w, h, false);
    const pst = [];
    for (let k = 0; k <= pl.count; k++) pst.push({ n: 0, sx: 0, sy: 0, sL: 0, sa: 0, sb: 0, sLL: 0, x0: w, y0: h, x1: -1, y1: -1 });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, k = pl.lab[i]; if (!k || !orange[i]) continue;
      const s = pst[k]; if (!s.n) { s.ix = x; s.iy = y; } s.n++; s.sx += x; s.sy += y; s.sL += Lw[i]; s.sa += aw[i]; s.sb += bw[i]; s.sLL += Lw[i] * Lw[i];
      if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x; if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
    }
    const minPatch = Math.max(4, opt.minPatchFrac * area);
    const patchOf = new Int32Array(pl.count + 1); // component -> patch index+1
    const patches = [];
    for (let k = 1; k <= pl.count; k++) {
      const s = pst[k]; if (s.n < minPatch) continue;
      patches.push({ comp: k, areaPx: s.n, cx: s.sx / s.n + x0, cy: s.sy / s.n + y0, L: s.sL / s.n, a: s.sa / s.n, b: s.sb / s.n,
        sdL: Math.sqrt(Math.max(0, s.sLL / s.n - (s.sL / s.n) ** 2)), bbox: [s.x0 + x0, s.y0 + y0, s.x1 + x0, s.y1 + y0], ix: s.ix + x0, iy: s.iy + y0, hasEyespot: false, excluded: false });
    }
    patches.sort((p, q) => q.areaPx - p.areaPx);
    patches.forEach((p, i) => { p.id = i + 1; patchOf[p.comp] = i + 1; });

    // ---- eyespots: compact dark blobs (seeds) confirmed by a lighter, coloured ring on radial transects
    const blurR = Math.max(1, Math.round(len * 0.003));
    const Ls = boxBlur(Lw, w, h, blurR);
    const minSeed = Math.max(10, opt.eyeMinFrac * area * 0.35);
    const sample = (x, y) => { // bilinear sample of the smoothed lightness
      if (x < 0 || y < 0 || x > w - 1.001 || y > h - 1.001) return NaN;
      const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, i = yi * w + xi;
      return (Ls[i] * (1 - fx) + Ls[i + 1] * fx) * (1 - fy) + (Ls[i + w] * (1 - fx) + Ls[i + w + 1] * fx) * fy;
    };
    const NR = 36, STEP = 0.5;
    // radial transects from (ecx, ecy): disc edge = half-level crossing between disc and ring lightness
    // reference lightness of the ring = mean L* of this wing's orange; the disc edge is where a transect
    // crosses halfway between the disc and that reference (same rule for every eyespot of the wing)
    let oL = 0, oN = 0;
    for (let i = 0; i < n; i++) if (orange[i]) { oL += Lw[i]; oN++; }
    const Lref = oN > 50 ? oL / oN : NaN;
    const castRays = (ecx, ecy, r0, L0, manualMode) => {
      const rmax = Math.max(12, 3.5 * r0, 0.08 * len);
      const top = isFinite(Lref) ? Math.max(Lref, L0 + 2 * opt.eyeRingContrast) : L0 + 2 * opt.eyeRingContrast;
      const lo = L0 + 0.3 * (top - L0), half = L0 + 0.5 * (top - L0);
      const radii = new Array(NR).fill(NaN), outs = [], hits = {};
      for (let r = 0; r < NR; r++) {
        const th = 2 * Math.PI * r / NR, dx = Math.cos(th), dy = Math.sin(th);
        const prof = [];
        for (let rr = 0; rr <= rmax; rr += STEP) prof.push(sample(ecx + dx * rr, ecy + dy * rr));
        // first reach the dark disc (skipping a light pupil), then find the half-level crossing
        let j = 0; while (j < prof.length && !(prof[j] <= lo)) j++;
        if (j >= prof.length || j * STEP > Math.max(0.75 * r0 + 2, 0.02 * len)) continue;
        const j0 = j;
        // an eyespot added by hand may touch dark ground: on transects without coloured scales, take the
        // edge halfway between the disc and the ground just outside it (local reference)
        const localEdge = () => {
          let j1 = j0; while (j1 < prof.length && !(prof[j1] >= L0 + opt.eyeRingContrast)) j1++;
          if (j1 >= prof.length) return NaN;
          const ov = prof.slice(j1, j1 + Math.max(3, Math.round(0.3 * r0 / STEP))).filter(v => !isNaN(v)).sort((a, b) => a - b);
          const hl = L0 + 0.5 * (ov[ov.length >> 1] - L0);
          let k = j0; while (k < j1 && !(prof[k] >= hl)) k++;
          return k ? (k - 1 + (hl - prof[k - 1]) / Math.max(1e-6, prof[k] - prof[k - 1])) * STEP : NaN;
        };
        while (j < prof.length && !(prof[j] >= half)) j++;
        if (manualMode && (j >= prof.length || j === 0)) { const le = localEdge(); if (le > 0 && le <= 3 * r0 + 0.03 * len) radii[r] = le; continue; }
        if (j >= prof.length || j === 0) continue;
        const re = (j - 1 + (half - prof[j - 1]) / Math.max(1e-6, prof[j] - prof[j - 1])) * STEP;
        if (re > 3 * r0 + 0.03 * len) continue;
        // the ring must be coloured just outside the edge
        let coloured = false, pk = 0;
        for (let t = re + 1; t <= re + 4 + 0.15 * r0; t += 1) {
          const px = Math.round(ecx + dx * t), py = Math.round(ecy + dy * t);
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          const i = py * w + px;
          if (orange[i] || Math.hypot(aw[i], bw[i]) >= opt.orangeC * 0.6) { coloured = true; pk = patchLab_tmp(pl, patchOf, i); break; }
        }
        if (!coloured) { if (manualMode) { const le = localEdge(); if (le > 0 && le <= 3 * r0 + 0.03 * len) radii[r] = le; } continue; }
        radii[r] = re;
        if (pk) hits[pk] = (hits[pk] || 0) + 1;
        let t = re + 1, seen = false;
        for (; t <= re + 4 * r0 + 10; t += STEP) {
          const px = Math.round(ecx + dx * t), py = Math.round(ecy + dy * t);
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          const i = py * w + px;
          if (orange[i]) seen = true; else if (seen) break;
        }
        if (seen) outs.push(t);
      }
      return { radii, outs, hits };
    };
    // cast, then refine the centre by fitting a circle to the edge points (≤3 iterations)
    const measureAt = (ecx0, ecy0, r0, L0, manualMode) => {
      let ecx = ecx0, ecy = ecy0, R = castRays(ecx, ecy, r0, L0, manualMode);
      for (let it = 0; it < 3; it++) {
        const pts = [];
        R.radii.forEach((v, q) => { if (!isNaN(v)) { const th = 2 * Math.PI * q / NR; pts.push([ecx + Math.cos(th) * v, ecy + Math.sin(th) * v]); } });
        if (pts.length < 8) break;
        const fit = fitCircle(pts); if (!fit) break;
        if (Math.hypot(fit[0] - ecx0, fit[1] - ecy0) > 1.5 * r0 + 3) break; // drifted off the seed
        const moved = Math.hypot(fit[0] - ecx, fit[1] - ecy);
        ecx = fit[0]; ecy = fit[1]; R = castRays(ecx, ecy, r0, L0, manualMode);
        if (moved < 0.5) break;
      }
      const radii = R.radii;
      // angular gaps: runs of ≥3 transects (≥30°) without a ring; a true eyespot has at most one
      let nGaps = 0;
      { const ok0 = radii.map(v => !isNaN(v));
        // a lone ring hit inside a long dark stretch (≥3 misses on both sides) does not split the gap
        const runLen = (q, dir) => { let c = 0; for (let k = 1; k <= NR && !ok0[(q + dir * k + NR * NR) % NR]; k++) c++; return c; };
        const okr = ok0.map((o, q) => o && !(runLen(q, 1) >= 3 && runLen(q, -1) >= 3));
        const st0 = okr.indexOf(true);
        if (st0 >= 0) { let run = 0; for (let q = 1; q <= NR; q++) { const o = okr[(st0 + q) % NR]; if (!o) run++; else { if (run >= 3) nGaps++; run = 0; } } } }
      const acc0 = radii.filter(v => !isNaN(v));
      const rm0 = median(acc0);
      for (let q = 0; q < NR; q++) if (radii[q] > 1.4 * rm0 || radii[q] < 0.6 * rm0) radii[q] = NaN; // vein leaks, specks
      const acc = radii.filter(v => !isNaN(v));
      const rmed = median(acc);
      const mad = acc.length ? median(acc.map(v => Math.abs(v - rmed))) / rmed : NaN;
      // after removing outliers: count runs of missing transects, and long runs (≥3 = 30°)
      let runs = 0, longRuns = 0, gapSep = 0;
      { const okp = radii.map(v => !isNaN(v)); const st1 = okp.indexOf(true); const centres = [];
        if (st1 >= 0) { let run = 0; for (let q = 1; q <= NR; q++) { const o = okp[(st1 + q) % NR]; if (!o) run++; else { if (run) runs++; if (run >= 3) { longRuns++; centres.push(st1 + q - (run + 1) / 2); } run = 0; } } }
        if (centres.length === 2) { const d = Math.abs(centres[0] - centres[1]) * 360 / NR % 360; gapSep = Math.min(d, 360 - d); } }
      const mean = acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : NaN;
      const cv = acc.length ? Math.sqrt(acc.reduce((a, b) => a + (b - mean) ** 2, 0) / acc.length) / mean : NaN;
      let bk = 0, best = 0; for (const q in R.hits) if (R.hits[q] > best) { best = R.hits[q]; bk = +q; }
      // how dark is the disc? share of pixels inside the edge polygon (pupil zone aside) at disc-like lightness
      let inN = 0, inDark = 0;
      if (acc.length) {
        const rr = radii.map(v => (isNaN(v) ? rmed : v)), Rm = Math.max(...rr);
        const top = isFinite(Lref) ? Math.max(Lref, L0 + 2 * opt.eyeRingContrast) : L0 + 2 * opt.eyeRingContrast, lo = L0 + 0.35 * (top - L0);
        for (let y = Math.max(0, Math.floor(ecy - Rm)); y <= Math.min(h - 1, Math.ceil(ecy + Rm)); y++)
          for (let x = Math.max(0, Math.floor(ecx - Rm)); x <= Math.min(w - 1, Math.ceil(ecx + Rm)); x++) {
            const dx = x - ecx, dy = y - ecy, d = Math.hypot(dx, dy); if (d < 0.35 * rmed) continue;
            let a = Math.atan2(dy, dx); if (a < 0) a += 2 * Math.PI;
            const fr = a / (2 * Math.PI) * NR, i0 = Math.floor(fr) % NR, i1 = (i0 + 1) % NR, f = fr - Math.floor(fr);
            if (d > 0.85 * (rr[i0] * (1 - f) + rr[i1] * f)) continue;
            inN++; if (Ls[y * w + x] <= lo) inDark++;
          }
      }
      return { cx: ecx + x0, cy: ecy + y0, lcx: ecx, lcy: ecy, discDark: inN ? inDark / inN : 0, mad, runs, longRuns, gapSep, okStr: radii.map(v => (isNaN(v) ? '.' : '#')).join(''), radii: radii.map(v => (isNaN(v) ? rmed : v)), nAcc: acc.length, rmed, L0, cv,
        ringClosure: acc.length / NR, nGaps, ringDiamPx: R.outs.length ? 2 * median(R.outs) : NaN, patchId: bk || null };
    };
    let cands = [];
    const diag = opt.debug ? [] : null;
    const rOpen = Math.max(1, Math.round(len * 0.003));
    const score = c => c.ringClosure - 2 * c.mad - 0.03 * c.runs;
    const okRing = c => c.nAcc && c.ringClosure >= opt.eyeMinRays && c.mad <= opt.eyeMaxSpread && c.runs <= 3 && c.longRuns <= 2 &&
      !(c.longRuns === 2 && (c.mad > 0.08 || c.ringClosure < 0.75 || c.gapSep >= 120)) && 2 * c.rmed >= opt.eyeMinDiam * len && !(2 * c.rmed < 0.05 * len && c.ringClosure < 0.75);
    // two gaps facing each other = dark ground squeezed between two patches, not a ring
    // seeds at three darkness levels: stricter levels separate a disc from dark ground it touches
    for (const thr of [opt.eyeDarkL, opt.eyeDarkL - 3, opt.eyeDarkL - 6]) {
      const seedM = new Uint8Array(n);
      for (let i = 0; i < n; i++) seedM[i] = m[i] && Ls[i] < thr ? 1 : 0;
      const seedO = closeM(openM(seedM, w, h, rOpen), w, h, rOpen); // cut thin vein connections
      const sl = label(seedO, w, h, true);
      const ss = compStats(sl.lab, sl.count, w, h);
      for (let k = 1; k <= sl.count; k++) {
        const s = ss[k]; if (s.area < minSeed || s.area > 0.05 * area || s.border) continue;
        if (cands.some(c => c.score > 0.8 && Math.hypot(c.lcx - s.cx, c.lcy - s.cy) < 0.6 * c.rmed)) continue; // already measured well
        const bw2 = s.x1 - s.x0 + 3, bh2 = s.y1 - s.y0 + 3, sub = new Uint8Array(bw2 * bh2);
        const vals = []; let darkest = Infinity, dx0 = 0, dy0 = 0;
        for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) {
          const i = y * w + x; if (sl.lab[i] !== k) continue;
          sub[(y - s.y0 + 1) * bw2 + (x - s.x0 + 1)] = 1; vals.push(Ls[i]);
          if (Ls[i] < darkest) { darkest = Ls[i]; dx0 = x; dy0 = y; }
        }
        const filled = fillHoles(sub, bw2, bh2);
        let fa = 0, fe = 0;
        for (let y = 1; y < bh2 - 1; y++) for (let x = 1; x < bw2 - 1; x++) {
          const i = y * bw2 + x; if (!filled[i]) continue;
          fa++; fe += !filled[i - 1] + !filled[i + 1] + !filled[i - bw2] + !filled[i + bw2];
        }
        const Pf = fe * Math.PI / 4, circ = Math.min(1, 4 * Math.PI * fa / (Pf * Pf));
        if (circ < opt.eyeMinCirc) continue;
        // starting points: deepest point of the seed (robust to attached veins), its darkest pixel, its centroid
        const dt = chamfer(filled, bw2, bh2);
        let dmax = 0, dsx = 0, dsy = 0, dn = 0;
        for (let i = 0; i < bw2 * bh2; i++) if (dt[i] > dmax) dmax = dt[i];
        for (let i = 0; i < bw2 * bh2; i++) if (dt[i] >= dmax - 0.5) { dsx += i % bw2; dsy += Math.floor(i / bw2); dn++; }
        const r0 = Math.max(2, dmax), L0s = median(vals);
        const starts = [[dsx / dn + s.x0 - 1, dsy / dn + s.y0 - 1], [dx0, dy0], [s.cx, s.cy]];
        let best = null;
        for (const [sx, sy] of starts) {
          if (best && Math.hypot(sx - best.sx, sy - best.sy) < 1.5) continue;
          const c = measureAt(sx, sy, r0, L0s); c.sx = sx; c.sy = sy;
          if (!c.nAcc) continue;
          c.ok = okRing(c); c.score = score(c);
          if (!best || (c.ok && !best.ok) || (c.ok === best.ok && c.score > best.score)) best = c;
          if (best.ok && best.score > 0.85) break;
        }
        if (!best) continue;
        if (diag) diag.push({ k, thr, cx: best.cx, cy: best.cy, area: s.area, circ, L0: best.L0, rays: best.okStr + ' cv=' + (best.cv || 0).toFixed(2) + ' clos=' + best.ringClosure.toFixed(2) + ' d=' + (2 * best.rmed).toFixed(1) + ' mad=' + (best.mad || 0).toFixed(3) + ' runs=' + best.runs + ' long=' + best.longRuns, why: best.ok ? 'ok' : 'rejected' });
        if (!best.ok) continue;
        best.seedCirc = circ;
        cands.push(best);
      }
    }
    // eyespots added by hand (shift-click): measured the same way, accepted if a few transects find a ring
    for (const pt of (manualPts || [])) {
      // an eyespot drawn by hand (centre + edge): taken as given
      if (pt.kind === 'circle' && pt.r > 1) {
        const lx = pt.x - x0, ly = pt.y - y0;
        if (lx < 0 || ly < 0 || lx >= w || ly >= h || !m[Math.round(ly) * w + Math.round(lx)]) continue;
        const vv = [];
        for (let y = Math.max(0, Math.floor(ly - pt.r)); y <= Math.min(h - 1, Math.ceil(ly + pt.r)); y++)
          for (let x = Math.max(0, Math.floor(lx - pt.r)); x <= Math.min(w - 1, Math.ceil(lx + pt.r)); x++)
            if (Math.hypot(x - lx, y - ly) <= pt.r) vv.push(Ls[y * w + x]);
        vv.sort((a, b) => a - b);
        const c = { cx: pt.x, cy: pt.y, lcx: lx, lcy: ly, radii: new Array(NR).fill(pt.r), rmed: pt.r, nAcc: NR, L0: vv.length ? vv[Math.floor(vv.length * 0.25)] : NaN,
          cv: 0, mad: 0, runs: 0, longRuns: 0, nGaps: 0, ringClosure: NaN, ringDiamPx: NaN, patchId: null, okStr: 'drawn', manual: true, drawn: true, seedCirc: NaN };
        cands = cands.filter(o => Math.hypot(o.cx - c.cx, o.cy - c.cy) >= o.rmed + c.rmed);
        cands.push(c);
        continue;
      }
      if (pt.kind !== 'add') continue;
      const lx = pt.x - x0, ly = pt.y - y0;
      if (lx < 1 || ly < 1 || lx >= w - 1 || ly >= h - 1 || !m[Math.round(ly) * w + Math.round(lx)]) continue;
      // disc level = darkest decile near the click (the click often lands on the light pupil)
      const vv = [], Rs = Math.max(4, 0.025 * len);
      for (let dy = -Rs; dy <= Rs; dy += 1) for (let dx = -Rs; dx <= Rs; dx += 1) {
        if (dx * dx + dy * dy > Rs * Rs) continue; const v = sample(lx + dx, ly + dy); if (!isNaN(v)) vv.push(v);
      }
      vv.sort((a, b) => a - b);
      const darkv = vv.filter(v => v < opt.eyeDarkL); // same disc level as automatic seeds when possible
      const L0 = darkv.length >= 10 ? median(darkv) : (vv.length ? vv[Math.floor(vv.length * 0.1)] : NaN);
      if (!isFinite(L0)) continue;
      const est = [];
      for (let q = 0; q < 16; q++) {
        const th = 2 * Math.PI * q / 16; let inDisc = false;
        for (let rr = 0; rr < 0.12 * len; rr += 0.5) {
          const v = sample(lx + Math.cos(th) * rr, ly + Math.sin(th) * rr); if (isNaN(v)) break;
          if (!inDisc) { if (v <= L0 + 6) inDisc = true; continue; }
          if (v >= L0 + opt.eyeRingContrast) { est.push(rr); break; }
        }
      }
      est.sort((a, b) => a - b);
      const r0 = Math.max(2, est.length ? est[Math.floor(est.length * 0.3)] : 0.02 * len); // earliest ring hits = disc edge; later ones leak along veins
      const c = measureAt(lx, ly, r0, L0, true);
      if (opt.debug) console.log('manual eyespot', { lx, ly, L0, r0, est: est.map(v => v.toFixed(1)).join(' '), ok: c.okStr, d: 2 * c.rmed, cx: c.cx, cy: c.cy });
      if (c.nAcc < 4) continue;
      c.manual = true; c.seedCirc = NaN;
      cands = cands.filter(o => Math.hypot(o.cx - c.cx, o.cy - c.cy) >= o.rmed + c.rmed);
      cands.push(c);
    }
    // drop overlapping candidates (keep the larger)
    cands.sort((p, q) => (q.manual ? 1e9 : 0) + (q.score || 0) - (p.manual ? 1e9 : 0) - (p.score || 0));
    const eyespots = [];
    for (const c of cands) if (!eyespots.some(e => Math.hypot(e.cx - c.cx, e.cy - c.cy) < e.rmed + c.rmed)) eyespots.push(c);
    // rasterise discs from the per-ray radii; pupils = light pixels in the disc centre
    const eyeTmp = new Int16Array(n);
    eyespots.forEach((e, ei) => {
      const R = Math.max(...e.radii) + 1;
      let na = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sL = 0, pn = 0;
      for (let y = Math.max(0, Math.floor(e.lcy - R)); y <= Math.min(h - 1, Math.ceil(e.lcy + R)); y++)
        for (let x = Math.max(0, Math.floor(e.lcx - R)); x <= Math.min(w - 1, Math.ceil(e.lcx + R)); x++) {
          const i = y * w + x; if (!m[i] || eyeTmp[i]) continue;
          const dx = x - e.lcx, dy = y - e.lcy, d = Math.hypot(dx, dy);
          let a = Math.atan2(dy, dx); if (a < 0) a += 2 * Math.PI;
          const fr = a / (2 * Math.PI) * NR, i0 = Math.floor(fr) % NR, i1 = (i0 + 1) % NR, f = fr - Math.floor(fr);
          const rr = e.radii[i0] * (1 - f) + e.radii[i1] * f;
          if (d > rr) continue;
          eyeTmp[i] = ei + 1; na++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sL += Lw[i];
          if (d <= 0.65 * e.rmed && Lw[i] > e.L0 + opt.pupilDelta) { pn++; eyeTmp[i] = -(ei + 1); }
        }
      const mo = moments(sx, sy, sxx, syy, sxy, Math.max(1, na));
      Object.assign(e, { areaPx: na, diamPx: 2 * e.rmed, eqDiamPx: 2 * Math.sqrt(na / Math.PI), majorPx: mo.major, minorPx: mo.minor,
        discL: na ? sL / na : NaN, pupilAreaPx: pn, pupilDiamPx: 2 * Math.sqrt(pn / Math.PI), excluded: false });
    });
    // ---- classes: 0 out, 1 ground, 2 orange patch, 3 eyespot disc, 4 pupil, 5 minor orange
    const cls = new Uint8Array(n), patchLab = new Int16Array(n), eyeLab = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      if (!m[i]) continue;
      const ev = eyeTmp[i];
      if (ev) { cls[i] = ev < 0 ? 4 : 3; eyeLab[i] = Math.abs(ev); continue; }
      if (orange[i]) {
        const pk = patchOf[pl.lab[i]];
        if (pk) { cls[i] = 2; patchLab[i] = pk; } else cls[i] = 5;
        continue;
      }
      cls[i] = 1;
    }
    eyespots.forEach(e => { if (e.patchId) patches[e.patchId - 1].hasEyespot = true; });
    // ---- reduced eyespots: small, round, clearly dark spots lying entirely inside one orange patch.
    // Conservative on purpose: they are reported separately and never counted as eyespots.
    const dots = [], checks = [], dotLab = new Int16Array(n);
    {
      const kept = new Uint8Array(n); for (let i = 0; i < n; i++) kept[i] = cls[i] === 2 ? 1 : 0;
      // close small gaps (a vein crossing the patch) before looking for enclosed spots
      const closed = closeM(kept, w, h, Math.max(1, Math.round(0.006 * len)));
      const filled = fillHoles(closed, w, h), hole = new Uint8Array(n);
      for (let i = 0; i < n; i++) hole[i] = filled[i] && !kept[i] && m[i] && !eyeTmp[i] ? 1 : 0;
      const hl = label(hole, w, h, false), hs = compStats(hl.lab, hl.count, w, h);
      const acc = []; for (let k = 0; k <= hl.count; k++) acc.push({ L: 0, e: 0, pk: {}, eye: false, xx: 0, yy: 0, xy: 0 });
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, k = hl.lab[i]; if (!k) continue;
        const a = acc[k]; a.L += Lw[i];
        const dx = x - hs[k].cx, dy = y - hs[k].cy; a.xx += dx * dx; a.yy += dy * dy; a.xy += dx * dy;
        for (const j of [i - 1, i + 1, i - w, i + w]) { if (hl.lab[j] !== k) { a.e++; if (patchLab[j]) a.pk[patchLab[j]] = 1; if (eyeTmp[j]) a.eye = true; } }
      }
      const dmin = opt.dotMinDiam * len, dmax = 0.12 * len, dsplit = opt.dotMaxDiam * len;
      for (let k = 1; k <= hl.count; k++) {
        const st = hs[k], a = acc[k], d = 2 * Math.sqrt(st.area / Math.PI);
        if (d < dmin || d > dmax || a.eye) continue;
        const pks = Object.keys(a.pk); if (pks.length !== 1) continue;            // inside exactly one patch
        const P = a.e * Math.PI / 4, circ = Math.min(1, 4 * Math.PI * st.area / (P * P));
        const tr = (a.xx + a.yy) / st.area, det = (a.xx * a.yy - a.xy * a.xy) / (st.area * st.area);
        const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det)), ratio = Math.sqrt(Math.max(1e-9, tr / 2 - disc) / (tr / 2 + disc));
        const pt = patches[+pks[0] - 1], Ld = a.L / st.area;
        if (circ < 0.6 || ratio < 0.55 || pt.L - Ld < opt.dotContrast) continue;  // round and clearly darker than the patch
        const rec = { k, cx: st.cx + x0, cy: st.cy + y0, areaPx: st.area, diamPx: d, L: Ld, contrast: pt.L - Ld, patchId: pt.id, excluded: false };
        if (d < dsplit) dots.push(rec); else checks.push(rec);
      }
      dots.sort((p, q) => p.cy - q.cy); dots.forEach((dd, j) => { dd.id = j + 1; });
      const dmap = {}; dots.forEach(dd => { dmap[dd.k] = dd.id; delete dd.k; });
      checks.forEach(c => { delete c.k; });
      for (let i = 0; i < n; i++) { const k = hl.lab[i]; if (k && dmap[k]) { cls[i] = 7; dotLab[i] = dmap[k]; } }
    }
    // eyespot ids: order anterior→posterior (top→bottom in the scan)
    const ord = eyespots.map((e, i) => i).sort((p, q) => eyespots[p].cy - eyespots[q].cy);
    const remap = new Int16Array(eyespots.length + 1);
    ord.forEach((oi, k) => { remap[oi + 1] = k + 1; });
    for (let i = 0; i < n; i++) if (eyeLab[i]) eyeLab[i] = remap[eyeLab[i]];
    const eyesSorted = ord.map(oi => eyespots[oi]);
    eyespots.length = 0; eyesSorted.forEach((e, k) => { e.id = k + 1; delete e.lcx; delete e.lcy; eyespots.push(e); });
    patches.forEach(p => { delete p.comp; });
    // ---- manual exclusions (points in image coordinates)
    if (manual && manual.length) {
      for (const pt of manual) {
        if (pt.kind !== 'x') continue;
        const lx = Math.round(pt.x) - x0, ly = Math.round(pt.y) - y0;
        if (lx < 0 || ly < 0 || lx >= w || ly >= h) continue;
        const i = ly * w + lx;
        if (eyeLab[i]) eyespots[eyeLab[i] - 1].excluded = true;
        else if (dotLab[i]) dots[dotLab[i] - 1].excluded = true;
        else if (patchLab[i]) patches[patchLab[i] - 1].excluded = true;
      }
    }
    // ---- relative positions (0 = base, 1 = apex distance)
    const relPos = (px, py) => {
      const vx = px - (bx + x0), vy = py - (by + y0);
      return { dist: Math.hypot(vx, vy) / len, along: (vx * ux + vy * uy) / len };
    };
    for (const p of patches) Object.assign(p, relPos(p.cx, p.cy));
    for (const e of eyespots) Object.assign(e, relPos(e.cx, e.cy));

    // ---- colour + melanin summaries
    const nb = opt.profileBins;
    const prof = { n: new Float64Array(nb), L: new Float64Array(nb), orange: new Float64Array(nb), dark: new Float64Array(nb) };
    const acc = () => ({ n: 0, L: 0, a: 0, b: 0, LL: 0 });
    const O = acc(), G = acc(), ALL = acc(), BAS = acc(), DIS = acc();
    let dark = 0, basDark = 0, disDark = 0;
    const exclP = new Uint8Array(patches.length + 1); patches.forEach(p => { if (p.excluded) exclP[p.id] = 1; });
    const exclE = new Uint8Array(eyespots.length + 1); eyespots.forEach(e => { if (e.excluded) exclE[e.id] = 1; });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, c = cls[i]; if (!c) continue;
      const L = Lw[i], a = aw[i], b = bw[i];
      ALL.n++; ALL.L += L;
      const isDark = L < opt.darkL; if (isDark) dark++;
      const dd = Math.hypot(x - bx, y - by) / len;
      const bin = Math.min(nb - 1, Math.floor(dd * nb));
      prof.n[bin]++; prof.L[bin] += L; if (isDark) prof.dark[bin]++;
      if (dd < 1 / 3) { BAS.n++; BAS.L += L; if (isDark) basDark++; }
      else if (dd > 2 / 3) { DIS.n++; DIS.L += L; if (isDark) disDark++; }
      if (c === 2 && !exclP[patchLab[i]]) { O.n++; O.L += L; O.a += a; O.b += b; O.LL += L * L; prof.orange[bin]++; }
      else if (c === 1) { G.n++; G.L += L; G.a += a; G.b += b; G.LL += L * L; }
    }
    const fin = s => {
      if (!s.n) return { n: 0, L: NaN, a: NaN, b: NaN, C: NaN, h: NaN, sdL: NaN };
      const L = s.L / s.n, a = s.a / s.n, b = s.b / s.n;
      let hh = Math.atan2(b, a) * 180 / Math.PI; if (hh < 0) hh += 360;
      return { n: s.n, L, a, b, C: Math.hypot(a, b), h: hh, sdL: Math.sqrt(Math.max(0, s.LL / s.n - L * L)) };
    };
    const profile = { L: [], orange: [], dark: [] };
    for (let k = 0; k < nb; k++) {
      const c = prof.n[k] || 1;
      profile.L.push(prof.n[k] ? prof.L[k] / c : NaN);
      profile.orange.push(prof.n[k] ? prof.orange[k] / c : NaN);
      profile.dark.push(prof.n[k] ? prof.dark[k] / c : NaN);
    }
    const keptP = patches.filter(p => !p.excluded), keptE = eyespots.filter(e => !e.excluded);
    const meas = {
      label: wg.label, type: wg.type, side: wg.side, imgSide: wg.imgSide || wg.side, order: wg.order,
      areaPx: area, perimPx: perim, hullAreaPx: hullArea, solidity: hullArea ? Math.min(1, area / hullArea) : NaN,
      lengthPx: len, widthPx: pmax - pmin, aspect: len / Math.max(1, pmax - pmin), circularity: Math.min(1, 4 * Math.PI * area / (perim * perim)),
      base: [bx + x0, by + y0], apex: [ax + x0, ay + y0], centroid: [wg.cx, wg.cy], anchored: !!(anc.base || anc.apex),
      nPatches: keptP.length, orangeAreaPx: keptP.reduce((s, p) => s + p.areaPx, 0),
      nEyespots: keptE.length,
      eyeMaxDiamPx: keptE.length ? Math.max(...keptE.map(e => e.diamPx)) : 0,
      eyeTotalAreaPx: keptE.reduce((s, e) => s + e.areaPx, 0),
      orange: fin(O), ground: fin(G), meanL: ALL.n ? ALL.L / ALL.n : NaN,
      darkFrac: ALL.n ? dark / ALL.n : NaN,
      basalL: BAS.n ? BAS.L / BAS.n : NaN, distalL: DIS.n ? DIS.L / DIS.n : NaN,
      basalDark: BAS.n ? basDark / BAS.n : NaN, distalDark: DIS.n ? disDark / DIS.n : NaN,
      profile
    };
    meas.orangeCover = meas.orangeAreaPx / area;
    const largest = keptE.slice().sort((p, q) => q.areaPx - p.areaPx)[0];
    meas.eyeLargest = largest ? { diamPx: largest.diamPx, ringDiamPx: largest.ringDiamPx, pupilDiamPx: largest.pupilDiamPx } : null;
    meas.nDots = dots.filter(d => !d.excluded).length;
    return {
      meas, patches, eyespots, dots, checks, diag,
      local: { x0, y0, w, h, cls, patchLab, eyeLab, dotLab, base: [bx, by], apex: [ax, ay] }
    };
  }

  // ---------------------------------------------- aligned (registered) maps
  // similarity transform: centroid → fixed point, centroid→base direction → fixed angle,
  // sqrt(area) → fixed size; right-hand wings are mirrored onto left-hand ones.
  function alignWing(ctx, res, S) {
    const me = res.meas, loc = res.local;
    const mirror = (me.imgSide || me.side) === 'R'; // mirror by position in the image, so every wing lies the same way
    const cx = me.centroid[0], cy = me.centroid[1];
    let vx = me.base[0] - cx, vy = me.base[1] - cy;
    if (mirror) vx = -vx;
    const angW = Math.atan2(vy, vx);
    const angC = me.type === 'H' ? -Math.PI / 4 : Math.PI / 4;
    const k = (0.56 * S) / Math.sqrt(me.areaPx);
    const Pc = me.type === 'H' ? [0.55 * S, 0.45 * S] : [0.55 * S, 0.55 * S];
    const rot = angW - angC, cr = Math.cos(rot), sr = Math.sin(rot);
    const rgb = new Uint8ClampedArray(S * S * 3), pres = new Uint8Array(S * S), org = new Uint8Array(S * S), eye = new Uint8Array(S * S), Lm = new Float32Array(S * S);
    const sub = [0.25, 0.75];
    for (let v = 0; v < S; v++) for (let u = 0; u < S; u++) {
      let n = 0, r = 0, g = 0, b = 0, no = 0, ne = 0, sl = 0;
      for (const oy of sub) for (const ox of sub) {
        const du = (u + ox - Pc[0]) / k, dv = (v + oy - Pc[1]) / k;
        let sx = du * cr - dv * sr; const sy = du * sr + dv * cr;
        if (mirror) sx = -sx;
        const X = Math.round(cx + sx), Y = Math.round(cy + sy);
        const lx = X - loc.x0, ly = Y - loc.y0;
        if (lx < 0 || ly < 0 || lx >= loc.w || ly >= loc.h) continue;
        const c = loc.cls[ly * loc.w + lx]; if (!c) continue;
        const gi = Y * ctx.W + X;
        n++; r += ctx.rgb[3 * gi]; g += ctx.rgb[3 * gi + 1]; b += ctx.rgb[3 * gi + 2]; sl += ctx.L[gi];
        if (c === 2) no++; if (c === 3 || c === 4) ne++;
      }
      const o = v * S + u;
      pres[o] = n; org[o] = no; eye[o] = ne;
      if (n) { rgb[3 * o] = r / n; rgb[3 * o + 1] = g / n; rgb[3 * o + 2] = b / n; Lm[o] = sl / n; }
    }
    return { S, rgb, pres, org, eye, L: Lm };
  }

  // ------------------------------------------------- outline semilandmarks
  // Trace the wing outline, smooth it, and place `n` equally spaced points on each of the two arcs
  // between the anchors (base → apex, apex → base). Right-hand wings in the image are mirrored so every
  // outline has the same orientation. Returns global coordinates (for display) and mirrored ones (for shape).
  function wingOutline(res, n) {
    const l = res.local, me = res.meas, w = l.w, h = l.h;
    let mk = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) mk[i] = l.cls[i] ? 1 : 0;
    const r = Math.max(1, Math.round(me.lengthPx * 0.004));
    mk = closeM(openM(mk, w, h, r), w, h, r); // shave fringe hairs, close nicks
    const { lab, count } = label(mk, w, h, false); if (!count) return null;
    const st = compStats(lab, count, w, h); let big = 1; for (let k = 2; k <= count; k++) if (st[k].area > st[big].area) big = k;
    // Moore-neighbour tracing from the top-left pixel of the largest component
    let start = -1; for (let i = 0; i < w * h; i++) if (lab[i] === big) { start = i; break; }
    const D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && lab[y * w + x] === big;
    const pts = []; let x = start % w, y = Math.floor(start / w), dir = 6;
    const sx = x, sy = y;
    for (let guard = 0; guard < 4 * w * h; guard++) {
      pts.push(x, y);
      let found = false;
      for (let k = 0; k < 8; k++) {
        const d = (dir + 6 + k) % 8, nx = x + D[d][0], ny = y + D[d][1];
        if (inside(nx, ny)) { x = nx; y = ny; dir = d; found = true; break; }
      }
      if (!found || (x === sx && y === sy && pts.length > 4)) break;
    }
    const N = pts.length / 2; if (N < 20) return null;
    // smooth with a circular moving average
    const win = Math.max(2, Math.round(N * 0.004)), cx = new Float64Array(N), cy = new Float64Array(N);
    for (let i = 0; i < N; i++) { let a = 0, b = 0; for (let k = -win; k <= win; k++) { const j = (i + k + N) % N; a += pts[2 * j]; b += pts[2 * j + 1]; } cx[i] = a / (2 * win + 1); cy[i] = b / (2 * win + 1); }
    const near = (px, py) => { let bi = 0, bd = Infinity; for (let i = 0; i < N; i++) { const d = (cx[i] - px) ** 2 + (cy[i] - py) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
    const ib = near(me.base[0] - l.x0, me.base[1] - l.y0), ia = near(me.apex[0] - l.x0, me.apex[1] - l.y0);
    // orientation: in the mirrored (left-wing) frame the outline must run anticlockwise (screen coords)
    const mir = (me.imgSide || me.side) === 'R' ? -1 : 1;
    let area2 = 0; for (let i = 0; i < N; i++) { const j = (i + 1) % N; area2 += mir * cx[i] * cy[j] - mir * cx[j] * cy[i]; }
    const step = area2 > 0 ? 1 : -1;
    const arc = (from, to) => { const ix = [from]; for (let i = from; i !== to;) { i = (i + step + N) % N; ix.push(i); } return ix; };
    const resample = idx => {
      const cum = [0]; for (let k = 1; k < idx.length; k++) cum.push(cum[k - 1] + Math.hypot(cx[idx[k]] - cx[idx[k - 1]], cy[idx[k]] - cy[idx[k - 1]]));
      const L = cum[cum.length - 1], out = []; let k = 0;
      for (let q = 0; q < n; q++) { const t = L * q / n; while (k < cum.length - 2 && cum[k + 1] < t) k++;
        const f = cum[k + 1] > cum[k] ? (t - cum[k]) / (cum[k + 1] - cum[k]) : 0, a = idx[k], b = idx[k + 1];
        out.push(cx[a] + (cx[b] - cx[a]) * f, cy[a] + (cy[b] - cy[a]) * f); }
      return out;
    };
    const loc = resample(arc(ib, ia)).concat(resample(arc(ia, ib)));
    const glob = new Float32Array(loc.length), norm = new Float32Array(loc.length);
    for (let i = 0; i < loc.length; i += 2) { glob[i] = loc[i] + l.x0; glob[i + 1] = loc[i + 1] + l.y0; norm[i] = mir * glob[i]; norm[i + 1] = glob[i + 1]; }
    return { n, glob, norm };
  }

  // ------------------------------------------------- registration refinement
  // Resample an aligned map with a similarity transform about the frame centre.
  function warpAligned(a, th, sc, tx, ty) {
    const S = a.S, c = S / 2, cs = Math.cos(th), sn = Math.sin(th);
    const out = { S, rgb: new Uint8ClampedArray(S * S * 3), pres: new Uint8Array(S * S), org: new Uint8Array(S * S), eye: new Uint8Array(S * S) };
    if (a.L8) out.L8 = new Uint8Array(S * S);
    if (a.L) out.L = new Float32Array(S * S);
    for (let v = 0; v < S; v++) for (let u = 0; u < S; u++) {
      const x = u + 0.5 - c - tx, y = v + 0.5 - c - ty;
      const sx = (cs * x + sn * y) / sc + c, sy = (-sn * x + cs * y) / sc + c;
      const xi = Math.floor(sx), yi = Math.floor(sy);
      if (xi < 0 || yi < 0 || xi >= S || yi >= S) continue;
      const si = yi * S + xi, o = v * S + u;
      out.pres[o] = a.pres[si]; out.org[o] = a.org[si]; out.eye[o] = a.eye[si];
      out.rgb[3 * o] = a.rgb[3 * si]; out.rgb[3 * o + 1] = a.rgb[3 * si + 1]; out.rgb[3 * o + 2] = a.rgb[3 * si + 2];
      if (a.L8) out.L8[o] = a.L8[si]; if (a.L) out.L[o] = a.L[si];
    }
    return out;
  }
  // Find the rotation, scale and shift that best superimpose `mov` on `ref`
  // (overlap of wing outline + overlap of orange), by coarse-to-fine search at half resolution.
  function registerAligned(ref, mov) {
    const S = ref.S, D = 2, s2 = Math.floor(S / D), c = s2 / 2;
    const half = (a, wantO) => {
      const m = new Uint8Array(s2 * s2);
      for (let y = 0; y < s2; y++) for (let x = 0; x < s2; x++) {
        let p = 0, o = 0;
        for (let dy = 0; dy < D; dy++) for (let dx = 0; dx < D; dx++) { const i = (y * D + dy) * S + x * D + dx; p += a.pres[i]; o += a.org[i]; }
        m[y * s2 + x] = wantO ? (p > 0 && o / p >= 0.5 && p >= 2 * D * D ? 1 : 0) : (p >= 2 * D * D ? 1 : 0);
      }
      return m;
    };
    const rM = half(ref, false), rO = half(ref, true), mM = half(mov, false), mO = half(mov, true);
    let nRO = 0; for (let i = 0; i < rO.length; i++) nRO += rO[i];
    const wO = nRO > 20 ? 1 : 0;
    const evalT = (th, sc, tx, ty) => {
      const cs = Math.cos(th), sn = Math.sin(th);
      let iM = 0, uM = 0, iO = 0, uO = 0;
      for (let v = 0; v < s2; v++) for (let u = 0; u < s2; u++) {
        const x = u + 0.5 - c - tx, y = v + 0.5 - c - ty;
        const sx = Math.floor((cs * x + sn * y) / sc + c), sy = Math.floor((-sn * x + cs * y) / sc + c);
        const inS = sx >= 0 && sy >= 0 && sx < s2 && sy < s2, si = sy * s2 + sx, o = v * s2 + u;
        const a = rM[o], b = inS ? mM[si] : 0, ao = rO[o], bo = inS ? mO[si] : 0;
        if (a || b) { uM++; if (a && b) iM++; }
        if (ao || bo) { uO++; if (ao && bo) iO++; }
      }
      return (uM ? iM / uM : 0) + wO * (uO ? iO / uO : 0);
    };
    let best = { th: 0, sc: 1, tx: 0, ty: 0, v: evalT(0, 1, 0, 0) };
    const tryT = (th, sc, tx, ty) => { const v = evalT(th, sc, tx, ty); if (v > best.v + 1e-9) best = { th, sc, tx, ty, v }; };
    const deg = Math.PI / 180;
    for (let t = -16; t <= 16; t += 2) for (const sc of [0.94, 0.97, 1, 1.03, 1.06]) tryT(t * deg, sc, 0, 0);
    for (let round = 0; round < 2; round++) {
      const b0 = best;
      for (let ty = -5; ty <= 5; ty++) for (let tx = -5; tx <= 5; tx++) tryT(b0.th, b0.sc, b0.tx + tx * (round ? 0.5 : 1), b0.ty + ty * (round ? 0.5 : 1));
      const b1 = best;
      for (let t = -2; t <= 2; t += 0.5) for (const ds of [-0.015, -0.0075, 0, 0.0075, 0.015]) tryT(b1.th + t * deg, b1.sc + ds, b1.tx, b1.ty);
    }
    return { th: best.th, sc: best.sc, tx: best.tx * D, ty: best.ty * D, score: best.v, warped: warpAligned(mov, best.th, best.sc, best.tx * D, best.ty * D) };
  }
  // Register a set of aligned maps to their own mean (two passes from the first map).
  function registerSet(maps) {
    if (maps.length < 2) return { registered: maps.slice(), params: maps.map(() => null) };
    let tpl = maps[0], res = null;
    for (let pass = 0; pass < 2; pass++) {
      res = maps.map(m => (m === tpl ? { warped: m, th: 0, sc: 1, tx: 0, ty: 0 } : registerAligned(tpl, m)));
      const S = tpl.S, mp = new Float32Array(S * S), mo = new Float32Array(S * S);
      for (const r of res) for (let i = 0; i < S * S; i++) { mp[i] += r.warped.pres[i]; mo[i] += r.warped.org[i]; }
      const t2 = { S, pres: new Uint8Array(S * S), org: new Uint8Array(S * S) };
      for (let i = 0; i < S * S; i++) { t2.pres[i] = Math.round(mp[i] / res.length); t2.org[i] = Math.round(mo[i] / res.length); }
      tpl = t2;
    }
    return { registered: res.map(r => r.warped), params: res.map(r => ({ th: r.th, sc: r.sc, tx: r.tx, ty: r.ty, score: r.score })) };
  }

  // ------------------------------------------------------------ driver
  const STAGE1 = ['whiteBalance', 'wbTarget', 'bgDelta', 'minWingFrac'];
  function analyzeCtx(ctx, opt, manual) {
    opt = Object.assign({}, DEFAULTS, opt || {});
    manual = manual || {};
    const t0 = Date.now();
    labelWings(ctx, manual.labels || {}, !!manual.underside);
    const results = [];
    for (const wg of ctx.wings) {
      if (wg.ignored) continue;
      wg.anchor = (manual.anchors && manual.anchors[wg.order]) || null;
      const r = analyzeWing(ctx, wg, opt, manual.points || []);
      r.outline = wingOutline(r, opt.outlinePts);
      r.meas.excluded = !!(manual.wingExcluded && manual.wingExcluded[wg.order]);
      r.aligned = alignWing(ctx, r, opt.alignSize);
      results.push(r);
    }
    return { ctx, wings: results, opt, ms: Date.now() - t0 };
  }
  function analyze(img, opt, manual) {
    opt = Object.assign({}, DEFAULTS, opt || {});
    const t0 = Date.now();
    const ctx = prepare(img, opt);
    const an = analyzeCtx(ctx, opt, manual);
    ctx.ms = Date.now() - t0;
    return an;
  }

  // ------------------------------------------------------------ rendering
  const CLASS_COLORS = {
    0: [246, 246, 244], 1: [62, 58, 66], 2: [240, 140, 40], 3: [36, 99, 235], 4: [255, 255, 255], 5: [250, 205, 160], 6: [170, 170, 170], 7: [190, 40, 160]
  };
  function renderPhoto(ctx) {
    const { W, H, rgb } = ctx, out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { out[4 * i] = rgb[3 * i]; out[4 * i + 1] = rgb[3 * i + 1]; out[4 * i + 2] = rgb[3 * i + 2]; out[4 * i + 3] = 255; }
    return out;
  }
  function eachLocal(res, fn) {
    const l = res.local;
    for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
      const i = y * l.w + x; if (!l.cls[i]) continue;
      fn(i, l.x0 + x, l.y0 + y, l);
    }
  }
  function renderClasses(ctx, an) {
    const { W, H } = ctx, out = new Uint8ClampedArray(W * H * 4);
    const bgc = CLASS_COLORS[0];
    for (let i = 0; i < W * H; i++) { out[4 * i] = bgc[0]; out[4 * i + 1] = bgc[1]; out[4 * i + 2] = bgc[2]; out[4 * i + 3] = 255; }
    for (const r of an.wings) {
      const exP = new Uint8Array(r.patches.length + 1); r.patches.forEach(p => { if (p.excluded) exP[p.id] = 1; });
      const exE = new Uint8Array(r.eyespots.length + 1); r.eyespots.forEach(e => { if (e.excluded) exE[e.id] = 1; });
      const exD = new Uint8Array((r.dots || []).length + 1); (r.dots || []).forEach(d => { if (d.excluded) exD[d.id] = 1; });
      eachLocal(r, (i, X, Y, l) => {
        let c = l.cls[i];
        if ((c === 2 && exP[l.patchLab[i]]) || ((c === 3 || c === 4) && exE[l.eyeLab[i]]) || (c === 7 && exD[l.dotLab[i]])) c = 6;
        const col = CLASS_COLORS[c], gi = Y * W + X;
        out[4 * gi] = col[0]; out[4 * gi + 1] = col[1]; out[4 * gi + 2] = col[2];
      });
    }
    return out;
  }
  // sequential ramp for L* (dark = high melanisation)
  const RAMP = [[20, 11, 52], [66, 10, 104], [120, 28, 109], [171, 52, 89], [214, 88, 64], [243, 140, 38], [250, 197, 60], [252, 255, 164]];
  function ramp(t) {
    t = Math.max(0, Math.min(1, t)) * (RAMP.length - 1);
    const i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i, a = RAMP[i], b = RAMP[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  function renderDarkness(ctx, an) {
    const { W, H, L } = ctx, out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { out[4 * i] = 246; out[4 * i + 1] = 246; out[4 * i + 2] = 244; out[4 * i + 3] = 255; }
    for (const r of an.wings) eachLocal(r, (i, X, Y) => {
      const gi = Y * W + X, c = ramp(L[gi] / 80);
      out[4 * gi] = c[0]; out[4 * gi + 1] = c[1]; out[4 * gi + 2] = c[2];
    });
    return out;
  }
  function renderOutlines(ctx, an) {
    const { W, H, rgb } = ctx, out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { // dimmed photo
      out[4 * i] = 40 + rgb[3 * i] * 0.75; out[4 * i + 1] = 40 + rgb[3 * i + 1] * 0.75; out[4 * i + 2] = 40 + rgb[3 * i + 2] * 0.75; out[4 * i + 3] = 255;
    }
    const put = (X, Y, c) => { if (X < 0 || Y < 0 || X >= W || Y >= H) return; const g = 4 * (Y * W + X); out[g] = c[0]; out[g + 1] = c[1]; out[g + 2] = c[2]; };
    for (const r of an.wings) {
      const l = r.local;
      const exP = new Uint8Array(r.patches.length + 1); r.patches.forEach(p => { if (p.excluded) exP[p.id] = 1; });
      const exE = new Uint8Array(r.eyespots.length + 1); r.eyespots.forEach(e => { if (e.excluded) exE[e.id] = 1; });
      for (let y = 1; y < l.h - 1; y++) for (let x = 1; x < l.w - 1; x++) {
        const i = y * l.w + x, X = l.x0 + x, Y = l.y0 + y;
        const p = l.patchLab[i], e = l.eyeLab[i], c = l.cls[i], dd = l.dotLab ? l.dotLab[i] : 0;
        if (dd && (l.dotLab[i - 1] !== dd || l.dotLab[i + 1] !== dd || l.dotLab[i - l.w] !== dd || l.dotLab[i + l.w] !== dd)) {
          const col = r.dots[dd - 1].excluded ? [150, 150, 150] : [255, 80, 220]; put(X, Y, col); put(X + 1, Y, col); continue;
        }
        if (c && (!l.cls[i - 1] || !l.cls[i + 1] || !l.cls[i - l.w] || !l.cls[i + l.w])) { put(X, Y, [255, 255, 255]); continue; }
        if (e && (l.eyeLab[i - 1] !== e || l.eyeLab[i + 1] !== e || l.eyeLab[i - l.w] !== e || l.eyeLab[i + l.w] !== e)) {
          const col = exE[e] ? [150, 150, 150] : [0, 229, 255]; put(X, Y, col); put(X + 1, Y, col); continue;
        }
        if (p && (l.patchLab[i - 1] !== p || l.patchLab[i + 1] !== p || l.patchLab[i - l.w] !== p || l.patchLab[i + l.w] !== p)) {
          put(X, Y, exP[p] ? [150, 150, 150] : [255, 236, 60]);
        }
      }
    }
    return out;
  }

  const api = { DEFAULTS, STAGE1, analyze, analyzeCtx, prepare, warpAligned, registerAligned, registerSet, labelWings, analyzeWing, alignWing, renderPhoto, renderClasses, renderDarkness, renderOutlines,
    srgbToLab, labToSrgb, ramp, CLASS_COLORS, median, label, dilate, erode, majority3 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WingCore = api;
})(typeof self !== 'undefined' ? self : this);
