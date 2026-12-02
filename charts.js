/* WingCharts — small SVG charts drawn at real pixel size; text is always escaped. */
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  function niceTicks(min, max, n) {
    n = n || 5;
    if (!isFinite(min) || !isFinite(max)) return [0, 1];
    if (min === max) { const d = Math.abs(min) * 0.1 || 1; min -= d; max += d; }
    const span = max - min, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const err = step0 / mag, step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
    const t = []; for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) t.push(+v.toFixed(10));
    return t;
  }
  const fmtTick = (v, span) => { const d = span < 0.1 ? 3 : span < 1 ? 2 : span < 10 ? 1 : 0; return Math.abs(v) >= 10000 ? (v / 1000).toFixed(0) + 'K' : v.toFixed(d); };
  // marker shapes: identity never rides on colour alone
  function shape(kind, x, y, r, fill, extra) {
    const ring = `stroke="var(--surface)" stroke-width="2"`;
    if (kind === 'square') return `<rect x="${x - r * 0.9}" y="${y - r * 0.9}" width="${r * 1.8}" height="${r * 1.8}" rx="1.5" fill="${fill}" ${ring} ${extra}/>`;
    if (kind === 'triangle') return `<path d="M${x},${y - r * 1.15}L${x + r * 1.05},${y + r * 0.75}L${x - r * 1.05},${y + r * 0.75}Z" fill="${fill}" ${ring} ${extra}/>`;
    if (kind === 'diamond') return `<path d="M${x},${y - r * 1.2}L${x + r * 1.05},${y}L${x},${y + r * 1.2}L${x - r * 1.05},${y}Z" fill="${fill}" ${ring} ${extra}/>`;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${ring} ${extra}/>`;
  }
  // ---- tooltip (one per page)
  let tip = null;
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'status'); document.body.appendChild(tip);
    return tip;
  }
  function bindTips(el) {
    if (el._tips) return; el._tips = true;
    const t = ensureTip();
    el.addEventListener('pointermove', e => {
      const m = e.target.closest && e.target.closest('[data-tip]');
      if (!m || !el.contains(m)) { t.style.display = 'none'; return; }
      t.innerHTML = m.getAttribute('data-tip');
      t.style.display = 'block';
      const r = t.getBoundingClientRect();
      let x = e.clientX + 14, y = e.clientY + 14;
      if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
      if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
      t.style.left = x + 'px'; t.style.top = y + 'px';
    });
    el.addEventListener('pointerleave', () => { t.style.display = 'none'; });
  }
  function observe(el, draw) {
    if (el._ro) el._ro.disconnect();
    el._draw = draw;
    const ro = new ResizeObserver(() => draw());
    ro.observe(el); el._ro = ro;
    draw();
  }
  // ---- strip plot: one column per group, jittered dots + IQR band + median tick
  function strip(el, spec) {
    bindTips(el);
    observe(el, () => {
      const W = el.clientWidth, H = el.clientHeight || 320;
      if (W < 50) return;
      const groups = spec.groups.filter(g => g.pts.length);
      const vals = [].concat(...groups.map(g => g.pts.map(p => p.v))).filter(isFinite);
      if (!vals.length) { el.innerHTML = `<p class="empty-fig">${esc(spec.empty || 'No values to plot.')}</p>`; return; }
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (spec.zero && lo > 0) lo = 0;
      const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1; lo -= pad; hi += pad;
      const ticks = niceTicks(lo, hi, H < 260 ? 4 : 6);
      lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
      const narrow = W < 520;
      const ml = narrow ? 40 : 56, mr = 12, mt = 12, mb = narrow ? 44 : 50;
      const pw = W - ml - mr, ph = H - mt - mb;
      const y = v => mt + ph - (v - lo) / (hi - lo) * ph;
      const band = pw / groups.length, bw = Math.min(band * 0.56, 120);
      let s = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(spec.aria || 'Strip plot')}">`;
      for (const t of ticks) s += `<line x1="${ml}" x2="${W - mr}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${ml - 8}" y="${y(t) + 4}" class="tick" text-anchor="end">${fmtTick(t, hi - lo)}</text>`;
      if (spec.zeroLine && lo < 0 && hi > 0) s += `<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" class="axis"/>`;
      if (spec.yLabel && !narrow) s += `<text transform="translate(14 ${mt + ph / 2}) rotate(-90)" class="axis-title" text-anchor="middle">${esc(spec.yLabel)}</text>`;
      groups.forEach((g, gi) => {
        const cx = ml + band * (gi + 0.5), v = g.pts.map(p => p.v).filter(isFinite).sort((a, b) => a - b);
        if (v.length >= 3) {
          const q1 = quant(v, 0.25), q3 = quant(v, 0.75);
          s += `<rect x="${cx - bw / 2}" y="${y(q3)}" width="${bw}" height="${Math.max(2, y(q1) - y(q3))}" rx="4" fill="${g.color}" fill-opacity="0.14"/>`;
        }
        if (v.length) { const md = quant(v, 0.5); s += `<line x1="${cx - bw / 2}" x2="${cx + bw / 2}" y1="${y(md)}" y2="${y(md)}" class="median"/>`; }
        g.pts.forEach((p, i) => {
          if (!isFinite(p.v)) return;
          const jit = ((hash(p.id + i) % 1000) / 1000 - 0.5) * bw * 0.7;
          const tipTxt = `<b>${esc(p.label)}</b><br>${esc(g.name)} · ${esc(spec.fmt ? spec.fmt(p.v) : p.v.toFixed(2))}${spec.unit ? ' ' + esc(spec.unit) : ''}`;
          s += `<g data-tip="${esc(tipTxt)}" data-id="${esc(p.id)}" class="mark">${shape(g.shape, cx + jit, y(p.v), 4.5, g.color, '')}<circle cx="${cx + jit}" cy="${y(p.v)}" r="10" fill="transparent"/></g>`;
        });
        const lab = narrow && g.name.length > 10 ? g.name.slice(0, 9) + '…' : g.name;
        s += `<text x="${cx}" y="${H - mb + 20}" class="tick strong" text-anchor="middle">${esc(lab)}</text><text x="${cx}" y="${H - mb + 36}" class="tick" text-anchor="middle">n = ${v.length}</text>`;
      });
      s += `<line x1="${ml}" x2="${W - mr}" y1="${mt + ph}" y2="${mt + ph}" class="axis"/></svg>`;
      el.innerHTML = s;
    });
  }
  // ---- scatter: shapes + colours per group, optional identity line, optional labels on few points
  function scatter(el, spec) {
    bindTips(el);
    observe(el, () => {
      const W = el.clientWidth, H = el.clientHeight || 320;
      if (W < 50) return;
      const pts = spec.pts.filter(p => isFinite(p.x) && isFinite(p.y));
      if (pts.length < 1) { el.innerHTML = `<p class="empty-fig">${esc(spec.empty || 'No values to plot.')}</p>`; return; }
      let x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x));
      let y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
      if (spec.identity) { x0 = y0 = Math.min(x0, y0); x1 = y1 = Math.max(x1, y1); }
      const px = (x1 - x0) * 0.08 || Math.abs(x1) * 0.1 || 1, py = (y1 - y0) * 0.08 || Math.abs(y1) * 0.1 || 1;
      x0 -= px; x1 += px; y0 -= py; y1 += py;
      const narrow = W < 520;
      const xt = niceTicks(x0, x1, narrow ? 4 : 6), yt = niceTicks(y0, y1, 5);
      x0 = Math.min(x0, xt[0]); x1 = Math.max(x1, xt[xt.length - 1]); y0 = Math.min(y0, yt[0]); y1 = Math.max(y1, yt[yt.length - 1]);
      const ml = narrow ? 42 : 58, mr = 14, mt = 12, mb = narrow ? 40 : 46;
      const pw = W - ml - mr, ph = H - mt - mb;
      const X = v => ml + (v - x0) / (x1 - x0) * pw, Y = v => mt + ph - (v - y0) / (y1 - y0) * ph;
      let s = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(spec.aria || 'Scatter plot')}">`;
      const fy = spec.tickY || (t => fmtTick(t, y1 - y0)), fxx = spec.tickX || (t => fmtTick(t, x1 - x0));
      for (const t of yt) s += `<line x1="${ml}" x2="${W - mr}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${ml - 8}" y="${Y(t) + 4}" class="tick" text-anchor="end">${fy(t)}</text>`;
      for (const t of xt) s += `<text x="${X(t)}" y="${mt + ph + 18}" class="tick" text-anchor="middle">${fxx(t)}</text>`;
      s += `<clipPath id="pc"><rect x="${ml}" y="${mt}" width="${pw}" height="${ph}"/></clipPath>`;
      for (const l of spec.lines || []) s += `<line clip-path="url(#pc)" x1="${X(l.x0)}" y1="${Y(l.y0)}" x2="${X(l.x1)}" y2="${Y(l.y1)}" stroke="${l.color}" stroke-width="${l.width || 2}" stroke-linecap="round"${l.opacity ? ` opacity="${l.opacity}"` : ''}/>`;
      s += `<line x1="${ml}" x2="${W - mr}" y1="${mt + ph}" y2="${mt + ph}" class="axis"/>`;
      if (spec.zeroCross) {
        if (x0 < 0 && x1 > 0) s += `<line x1="${X(0)}" x2="${X(0)}" y1="${mt}" y2="${mt + ph}" class="axis"/>`;
        if (y0 < 0 && y1 > 0) s += `<line x1="${ml}" x2="${W - mr}" y1="${Y(0)}" y2="${Y(0)}" class="axis"/>`;
      }
      if (spec.identity) s += `<line x1="${X(x0)}" y1="${Y(x0)}" x2="${X(x1)}" y2="${Y(x1)}" class="ref"/><text x="${X(x1) - 4}" y="${Y(x1) + 14}" class="tick" text-anchor="end">left = right</text>`;
      if (spec.xLabel) s += `<text x="${ml + pw / 2}" y="${H - 6}" class="axis-title" text-anchor="middle">${esc(spec.xLabel)}</text>`;
      if (spec.yLabel && !narrow) s += `<text transform="translate(14 ${mt + ph / 2}) rotate(-90)" class="axis-title" text-anchor="middle">${esc(spec.yLabel)}</text>`;
      const gmap = {}; (spec.groups || []).forEach(g => { gmap[g.name] = g; });
      for (const p of pts) {
        const g = gmap[p.g] || { color: 'var(--ink-2)', shape: 'circle' };
        const tx = spec.valX ? spec.valX(p.x) : p.x.toFixed(2), ty = spec.valY ? spec.valY(p.y) : p.y.toFixed(2);
        const tipTxt = `<b>${esc(p.label)}</b><br>${esc(p.g)}<br>${esc(spec.xName || 'x')}: ${esc(tx)} · ${esc(spec.yName || 'y')}: ${esc(ty)}`;
        s += `<g data-tip="${esc(tipTxt)}" data-id="${esc(p.id)}" class="mark">${shape(g.shape, X(p.x), Y(p.y), 4.5, g.color, '')}<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="10" fill="transparent"/></g>`;
      }
      s += '</svg>';
      el.innerHTML = s;
    });
  }
  // ---- small line (proximo-distal profile)
  function spark(vals, opt) {
    opt = opt || {};
    const W = opt.w || 160, H = opt.h || 46, lo = opt.lo != null ? opt.lo : 0, hi = opt.hi != null ? opt.hi : 80;
    const ok = vals.map((v, i) => [i, v]).filter(p => isFinite(p[1]));
    if (ok.length < 2) return '';
    const X = i => 2 + i / (vals.length - 1) * (W - 4), Y = v => H - 3 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * (H - 6);
    const d = ok.map((p, k) => (k ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
    return `<svg width="${W}" height="${H}" class="spark" aria-hidden="true"><line x1="2" x2="${W - 2}" y1="${H - 3}" y2="${H - 3}" class="axis"/><path d="${d}" fill="none" stroke="${opt.color || 'var(--accent)'}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }
  function quant(s, q) { const p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); }
  function hash(str) { let h = 2166136261; str = String(str); for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  // ---- colour ramps for canvas maps
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function hex(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function rampFn(stops) { const c = stops.map(hex); return t => { t = Math.max(0, Math.min(1, t)) * (c.length - 1); const i = Math.min(c.length - 2, Math.floor(t)); return lerp(c[i], c[i + 1], t - i); }; }
  const RAMPS = {
    orange: rampFn(['#fdeee0', '#fbcf9f', '#f6a35c', '#e8781f', '#b9540c', '#7a3606']),
    blue: rampFn(['#e6f0fd', '#b6d5f8', '#6aabf1', '#257de0', '#1757ac', '#0e3d7e']),
    diverging: rampFn(['#1757ac', '#519ced', '#efefef', '#eb6263', '#a8262a']),
    divergingDark: rampFn(['#519ced', '#2a5d9e', '#383838', '#a8393a', '#eb6263'])
  };
  const api = { esc, css, niceTicks, strip, scatter, spark, bindTips, RAMPS, shape };
  root.WingCharts = api;
})(typeof self !== 'undefined' ? self : this);
