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
  const api = { finite, mean, variance, sd, quantile, welch, hedgesG, anovaF, permutation, bh, pca, betai, tP, fP, lgamma };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WingStats = api;
})(typeof self !== 'undefined' ? self : this);
