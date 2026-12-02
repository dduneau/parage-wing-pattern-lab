/* WingStats — small, dependency-free statistics for exploratory population comparisons. */
(function (root) {
  'use strict';
  const finite = a => a.filter(v => v != null && isFinite(v));
  const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
  const variance = a => { if (a.length < 2) return NaN; const m = mean(a); return a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1); };
  const sd = a => Math.sqrt(variance(a));
  function quantile(a, q) {
    if (!a.length) return NaN;
    const s = a.slice().sort((x, y) => x - y), p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
    return s[lo] + (s[hi] - s[lo]) * (p - lo);
  }
  function lgamma(x) { // Lanczos
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
      12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
    x -= 1; let a = c[0]; const t = x + g + 0.5;
    for (let i = 1; i < 9; i++) a += c[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  function betacf(a, b, x) {
    const MAXIT = 300, EPS = 3e-14, FPMIN = 1e-300;
    let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
      const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  function betai(a, b, x) { // regularised incomplete beta I_x(a,b)
    if (x <= 0) return 0; if (x >= 1) return 1;
    const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
  }
  const tP = (t, df) => betai(df / 2, 0.5, df / (df + t * t));            // two-sided
  const fP = (F, d1, d2) => (F > 0 ? betai(d2 / 2, d1 / 2, d2 / (d2 + d1 * F)) : 1);

  function welch(a, b) {
    const n1 = a.length, n2 = b.length; if (n1 < 2 || n2 < 2) return null;
    const v1 = variance(a) / n1, v2 = variance(b) / n2, se = Math.sqrt(v1 + v2);
    if (!(se > 0)) return null;
    const t = (mean(a) - mean(b)) / se, df = (v1 + v2) ** 2 / (v1 * v1 / (n1 - 1) + v2 * v2 / (n2 - 1));
    return { t, df, p: tP(t, df) };
  }
  function hedgesG(a, b) {
    const n1 = a.length, n2 = b.length; if (n1 < 2 || n2 < 2) return NaN;
    const sp = Math.sqrt(((n1 - 1) * variance(a) + (n2 - 1) * variance(b)) / (n1 + n2 - 2));
    if (!(sp > 0)) return NaN;
    return (mean(a) - mean(b)) / sp * (1 - 3 / (4 * (n1 + n2) - 9));
  }
  function anovaF(groups) {
    const all = [].concat(...groups), N = all.length, k = groups.length, gm = mean(all);
    let ssb = 0, ssw = 0;
    for (const g of groups) { const m = mean(g); ssb += g.length * (m - gm) ** 2; for (const v of g) ssw += (v - m) ** 2; }
    const d1 = k - 1, d2 = N - k; if (d1 < 1 || d2 < 1) return null;
    const F = (ssb / d1) / (ssw / d2);
    return { F, df1: d1, df2: d2, p: isFinite(F) ? fP(F, d1, d2) : NaN, eta2: ssb / (ssb + ssw) };
  }
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // permutation test on the F statistic (k groups) or |mean difference| (2 groups)
  function permutation(groups, nPerm) {
    nPerm = nPerm || 4999;
    const sizes = groups.map(g => g.length), all = [].concat(...groups);
    if (groups.length < 2 || sizes.some(s => s < 1) || all.length < 3) return NaN;
    const stat = arr => {
      let o = 0; const gs = sizes.map(s => { const g = arr.slice(o, o + s); o += s; return g; });
      if (gs.length === 2) return Math.abs(mean(gs[0]) - mean(gs[1]));
      const gm = mean(arr); let ssb = 0, ssw = 0;
      for (const g of gs) { const m = mean(g); ssb += g.length * (m - gm) ** 2; for (const v of g) ssw += (v - m) ** 2; }
      return ssw > 0 ? ssb / ssw : (ssb > 0 ? Infinity : 0);
    };
    const obs = stat(all), r = rng(12345), a = all.slice();
    let ge = 0;
    for (let i = 0; i < nPerm; i++) {
      for (let j = a.length - 1; j > 0; j--) { const q = Math.floor(r() * (j + 1)); const t = a[j]; a[j] = a[q]; a[q] = t; }
      if (stat(a) >= obs - 1e-12) ge++;
    }
    return (ge + 1) / (nPerm + 1);
  }
  function bh(ps) { // Benjamini–Hochberg q-values (NaN kept)
    const idx = ps.map((p, i) => [p, i]).filter(x => isFinite(x[0])).sort((a, b) => a[0] - b[0]);
    const m = idx.length, q = ps.map(() => NaN); let prev = 1;
    for (let r = m - 1; r >= 0; r--) { const v = Math.min(prev, idx[r][0] * m / (r + 1)); q[idx[r][1]] = v; prev = v; }
    return q;
  }
  function jacobi(A) { // eigen-decomposition of a symmetric matrix
    const n = A.length, a = A.map(r => r.slice()), V = a.map((r, i) => r.map((_, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
    const vals = a.map((r, i) => r[i]);
    const order = vals.map((v, i) => i).sort((i, j) => vals[j] - vals[i]);
    return { values: order.map(i => vals[i]), vectors: order.map(i => V.map(r => r[i])) };
  }
  // PCA on standardised columns; rows with missing values get the column mean (z = 0)
  function pca(X) {
    const n = X.length, p = X[0].length;
    const mu = [], sg = [];
    for (let j = 0; j < p; j++) { const col = finite(X.map(r => r[j])); mu.push(mean(col)); sg.push(sd(col) || 1); }
    const Z = X.map(r => r.map((v, j) => (v != null && isFinite(v) ? (v - mu[j]) / sg[j] : 0)));
    const R = []; for (let i = 0; i < p; i++) { R.push([]); for (let j = 0; j < p; j++) { let s = 0; for (let k = 0; k < n; k++) s += Z[k][i] * Z[k][j]; R[i].push(s / (n - 1)); } }
    const e = jacobi(R), tot = e.values.reduce((s, v) => s + Math.max(0, v), 0) || 1;
    // orient each component so its largest loading is positive (stable signs)
    e.vectors.forEach(v => { let mi = 0; v.forEach((x, i) => { if (Math.abs(x) > Math.abs(v[mi])) mi = i; }); if (v[mi] < 0) v.forEach((x, i) => { v[i] = -x; }); });
    const scores = Z.map(z => e.vectors.slice(0, 3).map(v => v.reduce((s, x, i) => s + x * z[i], 0)));
    return { scores, loadings: e.vectors, explained: e.values.map(v => Math.max(0, v) / tot), mu, sg };
  }

  // ---- linear models for allometry
  function ols(X, y) { // X: rows of predictors (include intercept column); returns coefficients, SE, SSE, df
    const n = X.length, p = X[0].length;
    const A = []; for (let i = 0; i < p; i++) { A.push(new Array(p).fill(0)); }
    const b = new Array(p).fill(0);
    for (let r = 0; r < n; r++) for (let i = 0; i < p; i++) { b[i] += X[r][i] * y[r]; for (let j = 0; j < p; j++) A[i][j] += X[r][i] * X[r][j]; }
    // invert A (Gauss–Jordan)
    const M = A.map((row, i) => row.concat(row.map((_, j) => (i === j ? 1 : 0))));
    for (let c = 0; c < p; c++) {
      let piv = c; for (let r = c + 1; r < p; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-12) return null;
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = M[c][c]; for (let k = 0; k < 2 * p; k++) M[c][k] /= d;
      for (let r = 0; r < p; r++) if (r !== c) { const f = M[r][c]; for (let k = 0; k < 2 * p; k++) M[r][k] -= f * M[c][k]; }
    }
    const inv = M.map(row => row.slice(p));
    const coef = inv.map(row => row.reduce((s, v, j) => s + v * b[j], 0));
    let sse = 0; for (let r = 0; r < n; r++) { const f = X[r].reduce((s, v, j) => s + v * coef[j], 0); sse += (y[r] - f) ** 2; }
    const df = n - p, s2 = df > 0 ? sse / df : NaN;
    return { coef, se: inv.map((row, i) => Math.sqrt(row[i] * s2)), sse, df, inv, s2 };
  }
  function tInv(p2, df) { // two-sided critical value: P(|T| > t) = p2
    let lo = 0, hi = 1000;
    for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (tP(mid, df) > p2) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  // simple regression y ~ x with OLS slope, its SE/CI, r², and the standardised major axis (SMA) slope
  function regress(x, y) {
    const n = x.length; if (n < 3) return null;
    const mx = mean(x), my = mean(y);
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; sxy += (x[i] - mx) * (y[i] - my); }
    if (!(sxx > 0)) return null;
    const b = sxy / sxx, a = my - b * mx, sse = Math.max(0, syy - b * sxy), df = n - 2;
    const se = Math.sqrt(sse / df / sxx), tc = tInv(0.05, df), r = syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
    return { n, a, b, se, lo: b - tc * se, hi: b + tc * se, r2: r * r, sma: (r >= 0 ? 1 : -1) * Math.sqrt(syy / sxx), mx, my, xmin: Math.min(...x), xmax: Math.max(...x) };
  }
  // ANCOVA on k groups: separate slopes vs common slope vs no group effect
  function ancova(groups) { // groups: [{x:[], y:[]}] with ≥2 points each
    const G = groups.filter(g => g.x.length >= 2), k = G.length;
    if (k < 2) return null;
    const X1 = [], X2 = [], X3 = [], Y = [];
    G.forEach((g, gi) => g.x.forEach((x, i) => {
      const d = G.map((_, j) => (j === gi ? 1 : 0)).slice(1);
      X3.push([1, x]); X2.push([1, ...d, x]); X1.push([1, ...d, x, ...d.map(v => v * x)]); Y.push(g.y[i]);
    }));
    const full = ols(X1, Y), common = ols(X2, Y), none = ols(X3, Y);
    if (!full || !common || !none || full.df < 1 || common.df < 1) return null;
    const Fs = ((common.sse - full.sse) / (k - 1)) / (full.sse / full.df);
    const Fg = ((none.sse - common.sse) / (k - 1)) / (common.sse / common.df);
    const b = common.coef[k], seB = common.se[k], xbar = mean(Y.map((_, i) => X3[i][1]));
    const adj = G.map((g, gi) => common.coef[0] + (gi ? common.coef[gi] : 0) + b * xbar);
    return { k, slopeF: Fs, slopeDf: [k - 1, full.df], slopeP: fP(Fs, k - 1, full.df), groupF: Fg, groupDf: [k - 1, common.df], groupP: fP(Fg, k - 1, common.df),
      commonSlope: b, commonSE: seB, xbar, adjusted: adj };
  }

  // ---- geometric morphometrics on outline semilandmarks
  // configs: arrays [x0,y0,x1,y1,...] (same number of points). Generalised Procrustes analysis:
  // centre, scale to unit centroid size, rotate to the mean (no reflection), iterate.
  function gpa(configs) {
    const k = configs[0].length / 2;
    const cs = [];
    const X = configs.map(c => {
      let mx = 0, my = 0; for (let i = 0; i < k; i++) { mx += c[2 * i]; my += c[2 * i + 1]; } mx /= k; my /= k;
      const o = new Float64Array(2 * k); let ss = 0;
      for (let i = 0; i < k; i++) { o[2 * i] = c[2 * i] - mx; o[2 * i + 1] = c[2 * i + 1] - my; ss += o[2 * i] ** 2 + o[2 * i + 1] ** 2; }
      const csz = Math.sqrt(ss); cs.push(csz); for (let i = 0; i < 2 * k; i++) o[i] /= csz || 1; return o;
    });
    const rot = (a, ref) => { let num = 0, den = 0; for (let i = 0; i < k; i++) { num += a[2 * i] * ref[2 * i + 1] - a[2 * i + 1] * ref[2 * i]; den += a[2 * i] * ref[2 * i] + a[2 * i + 1] * ref[2 * i + 1]; }
      const t = Math.atan2(num, den), c = Math.cos(t), s2 = Math.sin(t); for (let i = 0; i < k; i++) { const x = a[2 * i], y = a[2 * i + 1]; a[2 * i] = c * x - s2 * y; a[2 * i + 1] = s2 * x + c * y; } };
    let ref = Float64Array.from(X[0]);
    for (let it = 0; it < 10; it++) {
      for (const a of X) rot(a, ref);
      const m = new Float64Array(2 * k); for (const a of X) for (let i = 0; i < 2 * k; i++) m[i] += a[i] / X.length;
      let ss = 0; for (let i = 0; i < 2 * k; i++) ss += m[i] * m[i]; ss = Math.sqrt(ss); for (let i = 0; i < 2 * k; i++) m[i] /= ss;
      let d = 0; for (let i = 0; i < 2 * k; i++) d += (m[i] - ref[i]) ** 2; ref = m; if (d < 1e-12) break;
    }
    for (const a of X) rot(a, ref);
    return { aligned: X, mean: ref, centroidSize: cs };
  }
  const pdist = (a, b) => { let s2 = 0; for (let i = 0; i < a.length; i++) s2 += (a[i] - b[i]) ** 2; return Math.sqrt(s2); };
  const meanConf = list => { const m = new Float64Array(list[0].length); for (const a of list) for (let i = 0; i < m.length; i++) m[i] += a[i] / list.length; return m; };
  // between-group shape difference: sum over groups of n_g × squared distance of group mean to grand mean,
  // tested by permuting group labels
  function shapeTest(confs, labels, nPerm) {
    nPerm = nPerm || 999;
    const names = Array.from(new Set(labels)); if (names.length < 2) return null;
    const grand = meanConf(confs);
    const stat = lab => { let s2 = 0; for (const g of names) { const L = confs.filter((_, i) => lab[i] === g); if (!L.length) continue; s2 += L.length * pdist(meanConf(L), grand) ** 2; } return s2; };
    const obs = stat(labels), r = rng(777), lab = labels.slice(); let ge = 0;
    for (let p = 0; p < nPerm; p++) { for (let j = lab.length - 1; j > 0; j--) { const q = Math.floor(r() * (j + 1)); [lab[j], lab[q]] = [lab[q], lab[j]]; } if (stat(lab) >= obs - 1e-15) ge++; }
    let tot = 0; for (const a of confs) tot += pdist(a, grand) ** 2;
    return { ss: obs, r2: tot ? obs / tot : NaN, p: (ge + 1) / (nPerm + 1) };
  }

  function pcaCov(X) { // PCA on the covariance matrix (no standardising) — for Procrustes coordinates
    const n = X.length, p = X[0].length, mu = new Float64Array(p);
    for (const r of X) for (let j = 0; j < p; j++) mu[j] += r[j] / n;
    const Z = X.map(r => Array.from(r, (v, j) => v - mu[j]));
    const C = []; for (let i = 0; i < p; i++) { C.push(new Array(p).fill(0)); }
    for (const z of Z) for (let i = 0; i < p; i++) { const zi = z[i]; if (!zi) continue; for (let j = i; j < p; j++) C[i][j] += zi * z[j]; }
    for (let i = 0; i < p; i++) for (let j = i; j < p; j++) { C[i][j] /= Math.max(1, n - 1); C[j][i] = C[i][j]; }
    const e = jacobi(C), tot = e.values.reduce((a, v) => a + Math.max(0, v), 0) || 1;
    return { scores: Z.map(z => e.vectors.slice(0, 2).map(v => v.reduce((a, x, i) => a + x * z[i], 0))), explained: e.values.map(v => Math.max(0, v) / tot), vectors: e.vectors, mu };
  }
  const api = { pcaCov, gpa, pdist, meanConf, shapeTest, ols, tInv, regress, ancova, finite, mean, variance, sd, quantile, welch, hedgesG, anovaF, permutation, bh, pca, betai, tP, fP, lgamma };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WingStats = api;
})(typeof self !== 'undefined' ? self : this);
