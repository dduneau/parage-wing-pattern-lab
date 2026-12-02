/* Wing Pattern Lab — UI. Everything runs in the browser; images never leave the page. */
{
'use strict';
const Core = window.WingCore, St = window.WingStats, Ch = window.WingCharts;
const esc = Ch.esc;
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const fin = v => v != null && typeof v === 'number' && isFinite(v);
const fx = (v, d) => (fin(v) ? v.toFixed(d == null ? 1 : d) : '–');
const uid = () => 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const WT = { F: 'Forewing', H: 'Hindwing' };
const SIDE = { L: 'left', R: 'right' };

// ------------------------------------------------------------------ state
const STAGE1 = Core.STAGE1;
const DEFAULTS = Object.assign({}, Core.DEFAULTS, { dpi: '', maxSide: 2400 });
const state = {
  specs: [], cur: null, settings: Object.assign({}, DEFAULTS), overlay: 'outlines', selWing: 0,
  heavy: null, busy: 0, view: 'specimen',
  cmp: { trait: 'H.eyeMax', by: 'pop', x: 'F.length', y: 'H.eyeMax', surface: 'all', scale: 'log', sizeCorr: false },
  asym: { trait: 'H.eyeMax' }, shape: { wing: 'F', exag: 3 }, maps: { wing: 'F', mode: 'colour', a: '', b: '' }
};
const settingsKey = () => JSON.stringify(Object.keys(Core.DEFAULTS).filter(k => k !== 'debug').map(k => state.settings[k]).concat([state.settings.maxSide]));
const coreOpts = () => { const o = {}; for (const k of Object.keys(Core.DEFAULTS)) o[k] = state.settings[k]; return o; };

// resolve a CSS colour (custom properties hold light-dark() tokens, so read them through an element)
let probe = null;
function cssRgb(expr) {
  if (!probe) { probe = document.createElement('i'); probe.style.display = 'none'; document.body.appendChild(probe); }
  probe.style.color = ''; probe.style.color = expr;
  const m = getComputedStyle(probe).color.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [128, 128, 128];
}

// ------------------------------------------------------------------ toast
let toastT = 0;
function toast(msg, ms, action) {
  const t = $('#toast'), b = $('#toastAct');
  $('#toastMsg').textContent = msg; t.style.display = 'block';
  b.hidden = !action; b.onclick = null;
  if (action) { b.textContent = action.label; b.onclick = () => { t.style.display = 'none'; action.fn(); }; }
  clearTimeout(toastT); toastT = setTimeout(() => { t.style.display = 'none'; }, ms || (action ? 7000 : 3200));
}

// ------------------------------------------------------------ file saving
let dlNs;
const dlReady = (async () => { try { if (window.claude && window.claude.use) dlNs = await window.claude.use('downloads'); } catch (e) { dlNs = null; } })();
async function saveFile(name, data) {
  await Promise.race([dlReady, sleep(1500)]);
  if (dlNs) {
    try { await dlNs.save({ filename: name, data }); toast('Saved ' + name); }
    catch (e) {
      const c = e && e.code;
      if (c === 'declined') toast('Download cancelled.');
      else if (c === 'rate_limited') toast('Another save is open — try again in a moment.');
      else if (c === 'host_unavailable') toast('This app cannot save files here — open it in a browser on a computer.');
      else toast('Could not save the file (' + (c || 'error') + '). Use “Copy individuals table” instead.');
    }
    return;
  }
  try {
    const blob = data instanceof Blob ? data : new Blob([data]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    toast('Download started: ' + name);
  } catch (e) { toast('Downloads are blocked here. Use “Copy individuals table”.'); }
}

// ------------------------------------------------------------- reading DPI
async function readDpi(file) {
  try {
    const b = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
    const u16 = (i, le) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
    const u32 = (i, le) => (le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);
    if (b[0] === 0xFF && b[1] === 0xD8) {
      let i = 2, jfif = null, exif = null, psd = null, xmp = null;
      while (i + 4 < b.length && b[i] === 0xFF) {
        const mk = b[i + 1], len = u16(i + 2);
        if (mk === 0xE0 && b[i + 4] === 0x4A && b[i + 5] === 0x46 && b[i + 6] === 0x49 && b[i + 7] === 0x46) {
          const unit = b[i + 11], xd = u16(i + 12);
          if (unit === 1) jfif = xd; else if (unit === 2) jfif = xd * 2.54;
        }
        if (mk === 0xE1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
          const t = i + 10, le = b[t] === 0x49, ifd = t + u32(t + 4, le), n = u16(ifd, le);
          let xr = null, unit = 2;
          for (let k = 0; k < n; k++) {
            const e = ifd + 2 + k * 12, tag = u16(e, le);
            if (tag === 0x011A) { const off = t + u32(e + 8, le); const num = u32(off, le), den = u32(off + 4, le); if (den) xr = num / den; }
            if (tag === 0x0128) unit = u16(e + 8, le);
          }
          if (xr) exif = unit === 3 ? xr * 2.54 : xr;
        }
        // Photoshop image resources: 8BIM block 0x03ED (ResolutionInfo, 16.16 fixed point)
        if (mk === 0xED) {
          const end = i + 2 + len;
          for (let k = i + 4; k + 12 < end; k++) {
            if (!(b[k] === 0x38 && b[k + 1] === 0x42 && b[k + 2] === 0x49 && b[k + 3] === 0x4D)) continue;
            const id = u16(k + 4), nl = b[k + 6], nameLen = (nl + 1) % 2 ? nl + 2 : nl + 1;
            const sz = u32(k + 6 + nameLen), d = k + 10 + nameLen;
            if (id === 0x03ED && d + 8 <= end) { const r = u32(d) / 65536, un = u16(d + 4); if (r > 0) psd = un === 2 ? r * 2.54 : r; }
            k = d + sz + (sz % 2) - 1;
          }
        }
        // XMP packet: tiff:XResolution / tiff:ResolutionUnit
        if (mk === 0xE1 && b[i + 4] === 0x68 && b[i + 5] === 0x74) {
          const txt = new TextDecoder().decode(b.subarray(i + 4, Math.min(b.length, i + 2 + len)));
          const m = txt.match(/tiff:XResolution(?:="|>)\s*([\d.]+)(?:\/([\d.]+))?/), u = txt.match(/tiff:ResolutionUnit(?:="|>)\s*(\d)/);
          if (m) { const r = +m[1] / (m[2] ? +m[2] : 1); if (r > 0) xmp = u && u[1] === '3' ? r * 2.54 : r; }
        }
        if (mk === 0xDA) break;
        i += 2 + len;
      }
      const found = [[exif, 'EXIF'], [psd, 'Photoshop'], [xmp, 'XMP'], [jfif, 'JFIF']].filter(x => x[0]);
      const good = found.find(x => x[0] >= 150) || found[0];
      return good ? { dpi: good[0], src: good[1] } : null;
    }
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) {
      let i = 8;
      while (i + 12 < b.length) {
        const len = u32(i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
        if (type === 'pHYs') { const ppx = u32(i + 8), unit = b[i + 16]; return unit === 1 ? { dpi: ppx * 0.0254, src: 'PNG' } : null; }
        if (type === 'IDAT') break;
        i += 12 + len;
      }
    }
  } catch (e) { /* unreadable header: no dpi */ }
  return null;
}

// ------------------------------------------------------- decode + analyse
async function decode(sp) {
  let bmp;
  try { bmp = await createImageBitmap(sp.file); }
  catch (e) { throw new Error('This browser cannot open the file (TIFF and RAW need converting to PNG or JPEG first).'); }
  sp.origW = bmp.width; sp.origH = bmp.height;
  const scale = Math.min(1, state.settings.maxSide / Math.max(bmp.width, bmp.height));
  const W = Math.max(1, Math.round(bmp.width * scale)), H = Math.max(1, Math.round(bmp.height * scale));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, W, H);
  if (!sp.thumb) {
    const t = document.createElement('canvas'), k = 104 / Math.max(W, H);
    t.width = Math.round(W * k); t.height = Math.round(H * k);
    t.getContext('2d').drawImage(cv, 0, 0, t.width, t.height);
    sp.thumb = t.toDataURL('image/jpeg', 0.8);
  }
  if (bmp.close) bmp.close();
  return { img: g.getImageData(0, 0, W, H), scale: W / sp.origW };
}
function manualFor(sp) {
  const s = sp.scale || 1;
  const anchors = {};
  for (const [o, a] of Object.entries(sp.manual.anchors || {})) anchors[o] = { base: a.base ? [a.base[0] * s, a.base[1] * s] : null, apex: a.apex ? [a.apex[0] * s, a.apex[1] * s] : null };
  return { anchors, underside: sp.surface === 'V', labels: sp.manual.labels, wingExcluded: sp.manual.wingExcluded, points: sp.manual.points.map(p => ({ x: p.x * s, y: p.y * s, r: (p.r || 0) * s, kind: p.kind })) };
}
function lighten(an) {
  return {
    warnings: an.ctx.warnings.slice(), bg: an.ctx.bg, W: an.ctx.W, H: an.ctx.H,
    wings: an.wings.map(r => {
      const a = r.aligned, L8 = new Uint8Array(a.L.length);
      for (let i = 0; i < a.L.length; i++) L8[i] = Math.max(0, Math.min(255, Math.round(a.L[i] * 2.55)));
      return { meas: r.meas, patches: r.patches, eyespots: r.eyespots, dots: r.dots || [], checks: r.checks || [], outline: r.outline ? { n: r.outline.n, glob: Array.from(r.outline.glob), norm: Array.from(r.outline.norm) } : null, aligned: { S: a.S, rgb: a.rgb, pres: a.pres, org: a.org, eye: a.eye, L8 } };
    })
  };
}
async function analyseSpec(sp, keepHeavy) {
  sp.status = 'running'; renderList();
  await sleep(16);
  try {
    const { img, scale } = await decode(sp);
    sp.scale = scale;
    const an = Core.analyze(img, coreOpts(), manualFor(sp));
    sp.res = lighten(an); sp.key = settingsKey(); sp.status = 'done'; sp.err = '';
    if (!an.wings.length) { sp.status = 'error'; sp.err = 'No wings found'; }
    if (keepHeavy) setHeavy(sp, an);
  } catch (e) {
    sp.status = 'error'; sp.err = e.message || String(e);
    console.error(e);
  }
}
function setHeavy(sp, an) { state.heavy = { id: sp.id, an, canv: {}, key: settingsKey() }; }
// re-run only what changed on the current specimen
async function rerunCurrent(stage) {
  const sp = cur(); if (!sp || !sp.file) return;
  const h = state.heavy;
  $('#viewer').classList.add('loading'); await sleep(16);
  try {
    if (!h || h.id !== sp.id || stage <= 1) { await analyseSpec(sp, true); }
    else {
      const an = Core.analyzeCtx(h.an.ctx, coreOpts(), manualFor(sp));
      sp.res = lighten(an); sp.key = settingsKey(); setHeavy(sp, an);
    }
  } finally { $('#viewer').classList.remove('loading'); }
  renderAll();
}
let queueRunning = false;
async function runQueue() {
  if (queueRunning) return; queueRunning = true;
  const prog = $('#prog'), bar = prog.firstElementChild;
  try {
    for (;;) {
      const todo = state.specs.filter(s => s.status === 'queued');
      if (!todo.length) break;
      const total = state.specs.filter(s => s.status !== 'noimage').length;
      prog.hidden = false;
      const sp = todo[0];
      $('#queueNote').textContent = `Analysing ${sp.name} (${total - todo.length + 1} of ${total})`;
      const isCur = sp.id === state.cur;
      await analyseSpec(sp, isCur);
      bar.style.width = (100 * (total - todo.length + 1) / total) + '%';
      if (isCur) renderAll(); else { renderList(); if (state.view !== 'specimen') renderView(); }
      await sleep(10);
    }
  } finally {
    queueRunning = false; prog.hidden = true; bar.style.width = '0';
    $('#queueNote').textContent = '';
    renderAll();
  }
}

// ------------------------------------------------------------- specimens
function cur() { return state.specs.find(s => s.id === state.cur) || null; }
function popFromName(name) { const b = name.replace(/\.[^.]+$/, ''); const i = b.search(/[_]/); return i > 0 ? b.slice(0, i) : ''; }
async function addFiles(files) {
  const imgs = Array.from(files).filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp|gif|tiff?)$/i.test(f.name));
  if (!imgs.length) { toast('No image files found.'); return; }
  let first = null;
  for (const f of imgs) {
    // a scan whose name matches a measurement-only specimen (from a project file) re-attaches to it
    const twin = state.specs.find(s => s.status === 'noimage' && s.name === f.name);
    if (twin) { twin.file = f; twin.status = 'queued'; first = first || twin; continue; }
    const d = await readDpi(f);
    const sp = { id: uid(), name: f.name, file: f, label: f.name.replace(/\.[^.]+$/, ''), pop: $('#popFromName').checked ? popFromName(f.name) : '', sex: '', notes: '',
      dpi: d && d.dpi >= 150 ? d.dpi : null, dpiSrc: d ? d.src : '', dpiRaw: d ? d.dpi : null, ppmmManual: null,
      manual: { points: [], labels: {}, wingExcluded: {} }, res: null, status: 'queued', scale: 1, thumb: null };
    state.specs.push(sp); first = first || sp;
  }
  if (!state.cur || !cur()) state.cur = first.id;
  renderAll(); runQueue();
}

// ------------------------------------------------------------- calibration
function pxPerMm(sp) { // pixels per mm at analysis resolution
  if (sp.ppmmManual) return sp.ppmmManual * (sp.scale || 1);
  const d = +sp.dpiOne || sp.dpi || +state.settings.dpi;
  return d > 0 ? d / 25.4 * (sp.scale || 1) : null;
}
function calSource(sp) {
  if (sp.ppmmManual) return 'scale bar';
  if (+sp.dpiOne) return `${sp.dpiOne} dpi (entered for this scan)`;
  if (sp.dpi) return `${Math.round(sp.dpi)} dpi from ${sp.dpiSrc}`;
  if (+state.settings.dpi > 0) return `${state.settings.dpi} dpi (entered)`;
  return '';
}
function unitMode() { return state.specs.some(s => s.res && pxPerMm(s)) ? 'mm' : 'px'; }
function lenK(sp, mode) { if (mode === 'px') return 1 / (sp.scale || 1); const p = pxPerMm(sp); return p ? 1 / p : NaN; }
const uLabel = (u, mode) => (u === 'L' ? mode : u === 'A' ? (mode === 'mm' ? 'mm²' : 'px²') : u === 'n' ? '' : u);

// ------------------------------------------------------------------ traits
const BASE = [
  ['length', 'length', 'L', 2], ['area', 'area', 'A', 1], ['aspect', 'aspect ratio (length/width)', '', 3], ['solidity', 'solidity (area/convex hull)', '', 3],
  ['nPatches', 'orange patches', 'n', 1], ['orangeArea', 'orange area', 'A', 2], ['orangeCover', 'orange cover', '%', 1], ['meanPatch', 'mean patch area', 'A', 3],
  ['nEyespots', 'eyespots', 'n', 1], ['eyeMax', 'largest eyespot diameter', 'L', 2], ['eyeRel', 'largest eyespot / wing length', '%', 2], ['eyeArea', 'total eyespot area', 'A', 3],
  ['nDots', 'reduced eyespots (dark dots in patches)', 'n', 1],
  ['eye1', 'eyespot 1 diameter (top)', 'L', 2], ['eye2', 'eyespot 2 diameter', 'L', 2], ['eye3', 'eyespot 3 diameter', 'L', 2],
  ['pupil', 'pupil diameter (largest eyespot)', 'L', 3], ['ring', 'orange surround diameter (largest eyespot)', 'L', 2],
  ['orangeL', 'orange lightness L*', '', 1], ['orangeC', 'orange chroma C*', '', 1], ['orangeH', 'orange hue angle', '°', 1],
  ['groundL', 'ground lightness L*', '', 1], ['groundC', 'ground chroma C*', '', 1], ['melanised', 'melanised area', '%', 1],
  ['meanL', 'whole-wing lightness L*', '', 1], ['basalL', 'basal-third lightness L*', '', 1], ['basalDark', 'basal-third melanised', '%', 1], ['distalL', 'distal-third lightness L*', '', 1]
].map(([k, label, u, d]) => ({ k, label, u, d }));
const TRAITS = [];
for (const t of ['F', 'H']) for (const b of BASE) TRAITS.push({ key: t + '.' + b.k, t, k: b.k, label: WT[t] + ' ' + b.label, short: (t === 'F' ? 'FW ' : 'HW ') + b.label, u: b.u, d: b.d });
const TRAIT = Object.fromEntries(TRAITS.map(t => [t.key, t]));
const FA_KEYS = ['length', 'area', 'orangeCover', 'nPatches', 'nEyespots', 'nDots', 'eyeMax', 'eye1', 'eye2', 'eye3', 'orangeC', 'groundL', 'melanised'];
function traitLabel(key, mode) { const t = TRAIT[key]; const u = uLabel(t.u, mode); return t.label + (u ? ` (${u})` : ''); }
const OUTLINE_TRAITS = ['length', 'area', 'aspect', 'solidity', 'nPatches', 'orangeArea', 'orangeCover', 'meanPatch', 'eyeRel', 'melanised', 'basalDark'];
const isDamaged = (sp, m) => !!(sp.manual.wingDamaged && sp.manual.wingDamaged[m.order]);
function wingTraits(r, sp, mode) {
  const t = wingTraits0(r, sp, mode);
  if (isDamaged(sp, r.meas)) for (const k of OUTLINE_TRAITS) t[k] = NaN; // outline incomplete: keep pattern and colour only
  return t;
}
function wingTraits0(r, sp, mode) {
  const m = r.meas, k = lenK(sp, mode), k2 = k * k;
  const E = r.eyespots.filter(e => !e.excluded), P = r.patches.filter(p => !p.excluded);
  const big = E.reduce((a, e) => (!a || e.areaPx > a.areaPx ? e : a), null);
  return {
    length: m.lengthPx * k, area: m.areaPx * k2, aspect: m.aspect, solidity: m.solidity,
    nPatches: P.length, orangeArea: m.orangeAreaPx * k2, orangeCover: 100 * m.orangeCover, meanPatch: P.length ? mean(P.map(p => p.areaPx)) * k2 : NaN,
    nEyespots: E.length, eyeMax: big ? Math.max(...E.map(e => e.diamPx)) * k : NaN, eyeRel: big ? 100 * Math.max(...E.map(e => e.diamPx)) / m.lengthPx : NaN,
    eyeArea: E.reduce((s, e) => s + e.areaPx, 0) * k2,
    nDots: (r.dots || []).filter(d => !d.excluded).length,
    eye1: E[0] ? E[0].diamPx * k : NaN, eye2: E[1] ? E[1].diamPx * k : NaN, eye3: E[2] ? E[2].diamPx * k : NaN,
    pupil: big ? big.pupilDiamPx * k : NaN, ring: big && fin(big.ringDiamPx) ? big.ringDiamPx * k : NaN,
    orangeL: m.orange.L, orangeC: m.orange.C, orangeH: m.orange.h, groundL: m.ground.L, groundC: m.ground.C,
    melanised: 100 * m.darkFrac, meanL: m.meanL, basalL: m.basalL, basalDark: 100 * m.basalDark, distalL: m.distalL
  };
}
function sides(sp, mode) {
  const o = { F: { L: null, R: null }, H: { L: null, R: null } };
  if (!sp.res) return o;
  for (const r of sp.res.wings) {
    const m = r.meas; if (m.excluded || !o[m.type] || o[m.type][m.side]) continue;
    o[m.type][m.side] = wingTraits(r, sp, mode);
  }
  return o;
}
function indiv(sp, mode) {
  const s = sides(sp, mode), out = {};
  for (const t of ['F', 'H']) for (const b of BASE) {
    const v = [s[t].L, s[t].R].filter(Boolean).map(x => x[b.k]).filter(fin);
    out[t + '.' + b.k] = v.length ? mean(v) : NaN;
  }
  return out;
}
function individuals() {
  const f = state.cmp.surface || 'all';
  return state.specs.filter(s => s.res && s.res.wings.some(w => !w.meas.excluded) && (f === 'all' || s.surface === f));
}
const SURF = { D: 'upperside', V: 'underside', '': '' };
function groupOf(sp, by) {
  const pop = sp.pop && sp.pop.trim() ? sp.pop.trim() : '(no population)';
  const sex = sp.sex === 'F' ? 'female' : sp.sex === 'M' ? 'male' : 'sex unknown';
  return by === 'sex' ? sex : by === 'popsex' ? `${pop} · ${sex}` : pop;
}
const SHAPES = ['circle', 'square', 'triangle', 'diamond'];
function groupsFor(list, by) {
  const names = Array.from(new Set(list.map(s => groupOf(s, by))));
  names.sort((a, b) => (a.startsWith('(') - b.startsWith('(')) || a.localeCompare(b, undefined, { numeric: true }));
  return names.map((name, i) => ({ name, color: i < 8 ? `var(--s${i + 1})` : 'var(--ink-2)', shape: SHAPES[i % 4] }));
}
const specLabel = sp => sp.label || sp.name;

// -------------------------------------------------------------- the list
function renderList() {
  const ul = $('#specList');
  ul.innerHTML = state.specs.map(sp => {
    const nW = sp.res ? sp.res.wings.length : 0;
    const stale = sp.res && sp.key !== settingsKey();
    const st = sp.status === 'queued' ? '<span class="badge">queued</span>' : sp.status === 'running' ? '<span class="badge">analysing…</span>'
      : sp.status === 'error' ? `<span class="badge warn" title="${esc(sp.err)}">error</span>` : sp.status === 'noimage' ? '<span class="badge" title="Measurements only — drop the scan again to view it">no image</span>'
      : stale ? '<span class="badge warn" title="Analysed with different settings">stale</span>' : '';
    const img = sp.thumb ? `<img src="${esc(sp.thumb)}" alt="">` : '<span class="ph"></span>';
    return `<li><button type="button" class="spec" data-id="${esc(sp.id)}" aria-current="${sp.id === state.cur}">${img}<span><b>${esc(specLabel(sp))}</b><small>${esc(sp.pop || 'no population')}${sp.sex ? ' · ' + (sp.sex === 'F' ? '♀' : '♂') : ''}${sp.surface ? ' · ' + SURF[sp.surface] : ''}${nW ? ` · ${nW} wings` : ''}</small></span>${st}</button></li>`;
  }).join('');
  const pops = Array.from(new Set(state.specs.map(s => s.pop).filter(Boolean)));
  $('#popList').innerHTML = pops.map(p => `<option value="${esc(p)}">`).join('');
}

// ============================================================ VIEWER
const V = { zoom: 1, cx: 0.5, cy: 0.5, map: null, hover: null, drag: null, measuring: null };
function overlayCanvas(mode) {
  const h = state.heavy; if (!h) return null;
  if (!h.canv[mode]) {
    const ctx = h.an.ctx;
    const buf = mode === 'photo' ? Core.renderPhoto(ctx) : mode === 'classes' ? Core.renderClasses(ctx, h.an) : mode === 'darkness' ? Core.renderDarkness(ctx, h.an) : Core.renderOutlines(ctx, h.an);
    const c = document.createElement('canvas'); c.width = ctx.W; c.height = ctx.H;
    c.getContext('2d').putImageData(new ImageData(buf, ctx.W, ctx.H), 0, 0);
    h.canv[mode] = c;
  }
  return h.canv[mode];
}
function drawViewer() {
  const cv = $('#vc'), g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1;
  const cw = cv.clientWidth, ch = cv.clientHeight;
  if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
  const h = state.heavy, sp = cur(), msg = $('#vmsg');
  if (!h || !sp || h.id !== sp.id) {
    V.map = null;
    const t = !sp ? '' : sp.status === 'noimage' ? 'Measurements loaded from the project file. Drop the scan “' + sp.name + '” to see it here.'
      : sp.status === 'error' ? 'Could not analyse this scan: ' + (sp.err || 'unknown error') : '';
    msg.textContent = t; msg.hidden = !t; return;
  }
  msg.hidden = true;
  const W = h.an.ctx.W, H = h.an.ctx.H, s = Math.min(cw / W, ch / H) * V.zoom;
  const ox = cw / 2 - V.cx * W * s, oy = ch / 2 - V.cy * H * s;
  V.map = { s, ox, oy, W, H };
  g.imageSmoothingEnabled = s < 1.5;
  g.drawImage(overlayCanvas(state.overlay), ox, oy, W * s, H * s);
  const P = (x, y) => [ox + x * s, oy + y * s];
  const pill = (txt, x, y, bg, fg) => {
    g.font = '600 12px "IBM Plex Sans", system-ui, sans-serif';
    const w = g.measureText(txt).width + 10;
    g.fillStyle = bg; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, 20, 6) : g.rect(x, y, w, 20); g.fill();
    g.fillStyle = fg; g.fillText(txt, x + 5, y + 14);
  };
  const halo = (txt, x, y, col) => {
    g.font = '600 11px "IBM Plex Sans", system-ui, sans-serif'; g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(txt, x, y); g.fillStyle = col; g.fillText(txt, x, y);
  };
  h.an.wings.forEach((r, wi) => {
    const m = r.meas, l = r.local;
    const [bx, by] = P(m.base[0], m.base[1]), [ax, ay] = P(m.apex[0], m.apex[1]);
    if (state.overlay !== 'photo') {
      g.strokeStyle = 'rgba(65,196,226,.9)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(bx, by); g.lineTo(ax, ay); g.stroke();
      g.fillStyle = '#41c4e2'; g.beginPath(); g.arc(bx, by, 4, 0, 7); g.fill(); g.beginPath(); g.arc(ax, ay, 3, 0, 7); g.fill();
    }
    if (state.overlay === 'outlines' && r.outline) {
      g.fillStyle = 'rgba(255,216,77,.95)';
      for (let i = 0; i < r.outline.glob.length; i += 2) { const [ox, oy] = P(r.outline.glob[i], r.outline.glob[i + 1]); g.fillRect(ox - 1.5, oy - 1.5, 3, 3); }
    }
    if (m.anchored) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(bx, by, 7, 0, 7); g.stroke(); g.beginPath(); g.arc(ax, ay, 7, 0, 7); g.stroke(); }
    const [lx, ly] = P(l.x0 + 6, l.y0 + 6);
    const sel = wi === state.selWing;
    pill(m.label + (m.excluded ? ' · excluded' : ''), Math.max(4, lx), Math.max(4, ly), sel ? '#d16f17' : 'rgba(20,16,12,.82)', '#fff');
    if (state.overlay === 'outlines' || state.overlay === 'classes') {
      const big = s * m.lengthPx > 260;
      if (big) for (const p of r.patches) { const [px, py] = P(p.cx, p.cy); halo(String(p.id), px - 4, py + 4, p.excluded ? '#bbb' : '#fff3a6'); }
      for (const e of r.eyespots) { const [ex, ey] = P(e.cx + e.diamPx * 0.38, e.cy - e.diamPx * 0.38); halo('E' + e.id + (e.manual ? '+' : ''), ex, ey, e.excluded ? '#bbb' : '#7ee7ff'); }
      for (const d of r.dots || []) { const [ex, ey] = P(d.cx + d.diamPx * 0.5 + 2, d.cy - d.diamPx * 0.5); halo('R' + d.id, ex, ey, d.excluded ? '#bbb' : '#ff9cf0'); }
      for (const c of r.checks || []) {
        const [cx1, cy1] = P(c.cx, c.cy); g.save(); g.setLineDash([4, 3]); g.strokeStyle = '#ffd84d'; g.lineWidth = 2;
        g.beginPath(); g.arc(cx1, cy1, c.diamPx / 2 * s + 6, 0, 7); g.stroke(); g.restore();
        halo('?', cx1 + c.diamPx / 2 * s + 6, cy1 - c.diamPx / 2 * s, '#ffd84d');
      }
    }
  });
  if (V.hover && V.hover.el) {
    const el = V.hover.el; g.strokeStyle = '#ffffff'; g.lineWidth = 2;
    if (V.hover.kind === 'eye') { const [ex, ey] = P(el.cx, el.cy); g.beginPath(); g.arc(ex, ey, el.diamPx / 2 * s + 5, 0, 7); g.stroke(); }
    else if (el.bbox) { const [x0, y0] = P(el.bbox[0], el.bbox[1]), [x1, y1] = P(el.bbox[2] + 1, el.bbox[3] + 1); g.strokeRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6); }
  }
  if (V.drawing && V.drawing.pts.length) {
    const [cx0, cy0] = P(V.drawing.pts[0][0], V.drawing.pts[0][1]);
    g.fillStyle = '#7ee7ff'; g.beginPath(); g.arc(cx0, cy0, 4, 0, 7); g.fill();
    if (V.hoverPt) { const [hx, hy] = P(V.hoverPt[0], V.hoverPt[1]); g.strokeStyle = '#7ee7ff'; g.lineWidth = 2; g.beginPath(); g.arc(cx0, cy0, Math.hypot(hx - cx0, hy - cy0), 0, 7); g.stroke(); }
  }
  if (V.measuring && V.measuring.pts.length) {
    g.strokeStyle = '#ffe14d'; g.fillStyle = '#ffe14d'; g.lineWidth = 2;
    const pts = V.measuring.pts.map(p => P(p[0], p[1]));
    g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
    pts.forEach(p => { g.beginPath(); g.arc(p[0], p[1], 4, 0, 7); g.fill(); });
  }
}
function hitTest(clientX, clientY) {
  const h = state.heavy; if (!V.map || !h) return null;
  const r = $('#vc').getBoundingClientRect();
  const X = (clientX - r.left - V.map.ox) / V.map.s, Y = (clientY - r.top - V.map.oy) / V.map.s;
  const xi = Math.floor(X), yi = Math.floor(Y);
  const out = { X, Y, inImg: xi >= 0 && yi >= 0 && xi < V.map.W && yi < V.map.H };
  if (!out.inImg) return out;
  const gi = yi * h.an.ctx.W + xi;
  out.L = h.an.ctx.L[gi]; out.a = h.an.ctx.A[gi]; out.b = h.an.ctx.B[gi];
  h.an.wings.forEach((w, wi) => {
    const l = w.local, lx = xi - l.x0, ly = yi - l.y0;
    if (lx < 0 || ly < 0 || lx >= l.w || ly >= l.h) return;
    const i = ly * l.w + lx; if (!l.cls[i]) return;
    out.wing = w; out.wi = wi; out.cls = l.cls[i];
    if (l.eyeLab[i]) { out.kind = 'eye'; out.el = w.eyespots[l.eyeLab[i] - 1]; }
    else if (l.dotLab && l.dotLab[i]) { out.kind = 'dot'; out.el = w.dots[l.dotLab[i] - 1]; }
    else if (l.patchLab[i]) { out.kind = 'patch'; out.el = w.patches[l.patchLab[i] - 1]; }
  });
  return out;
}
const CLASSN = { 1: 'ground', 2: 'orange patch', 3: 'eyespot disc', 4: 'pupil', 5: 'orange speck (below size threshold)', 7: 'reduced eyespot' };
function readoutFor(hit) {
  const sp = cur(); if (!hit || !hit.inImg) return 'Hover the scan for colour values. Click a patch or eyespot to exclude it; click again to restore. Shift-click the centre of a missed eyespot to measure it automatically, or use “Draw an eyespot” when its edge is unclear.';
  const C = Math.hypot(hit.a, hit.b); let hh = Math.atan2(hit.b, hit.a) * 180 / Math.PI; if (hh < 0) hh += 360;
  const col = `L* ${fx(hit.L)}  a* ${fx(hit.a)}  b* ${fx(hit.b)}  ·  C* ${fx(C)}  h ${fx(hh, 0)}°`;
  if (!hit.wing) return 'Background  ·  ' + col;
  const mode = unitMode(), k = lenK(sp, mode), u = mode;
  let what = `${hit.wing.meas.label} · ${CLASSN[hit.cls] || ''}`;
  const dA = u === 'mm' ? 3 : 0, dL = u === 'mm' ? 2 : 1;
  if (hit.kind === 'patch') what = `${hit.wing.meas.label} · patch ${hit.el.id}: ${fx(hit.el.areaPx * k * k, dA)} ${u === 'mm' ? 'mm²' : 'px²'}${hit.el.excluded ? ' (excluded — click to restore)' : ' — click to exclude'}`;
  if (hit.kind === 'dot') what = `${hit.wing.meas.label} · reduced eyespot R${hit.el.id}: Ø ${fx(hit.el.diamPx * k, dL)} ${u}, ${fx(hit.el.contrast, 0)} L* darker than its patch${hit.el.excluded ? ' (excluded — click to restore)' : ' — click to exclude'}`;
  if (hit.kind === 'eye') what = `${hit.wing.meas.label} · eyespot E${hit.el.id}: Ø ${fx(hit.el.diamPx * k, dL)} ${u}, pupil Ø ${fx(hit.el.pupilDiamPx * k, dL)} ${u}${hit.el.excluded ? ' (excluded — click to restore)' : hit.el.manual ? (hit.el.drawn ? ' (drawn by hand — click to remove)' : ' (added by hand — click to remove)') : ' — click to exclude'}`;
  return what + '  ·  ' + col;
}
function elementContains(w, el, kind, X, Y) {
  const l = w.local, lx = Math.floor(X) - l.x0, ly = Math.floor(Y) - l.y0;
  if (lx < 0 || ly < 0 || lx >= l.w || ly >= l.h) return false;
  const i = ly * l.w + lx;
  return kind === 'eye' ? l.eyeLab[i] === el.id : kind === 'dot' ? l.dotLab[i] === el.id : l.patchLab[i] === el.id;
}
function toggleElement(w, el, kind, X, Y) {
  const sp = cur(), s = sp.scale || 1;
  if (kind === 'eye' && el.manual) {
    sp.manual.points = sp.manual.points.filter(p => !((p.kind === 'add' || p.kind === 'circle') && Math.hypot(p.x * s - el.cx, p.y * s - el.cy) < el.diamPx * 0.75));
  } else if (el.excluded) {
    sp.manual.points = sp.manual.points.filter(p => !(p.kind === 'x' && elementContains(w, el, kind, p.x * s, p.y * s)));
  } else {
    sp.manual.points.push({ x: X / s, y: Y / s, kind: 'x' });
  }
  rerunCurrent(2);
}
function setupViewer() {
  const cv = $('#vc');
  new ResizeObserver(() => drawViewer()).observe(cv);
  cv.addEventListener('pointermove', e => {
    if (V.drag) {
      const dx = e.clientX - V.drag.x, dy = e.clientY - V.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) V.drag.moved = true;
      if (V.drag.moved && V.map) { V.cx = V.drag.cx - dx / (V.map.s * V.map.W); V.cy = V.drag.cy - dy / (V.map.s * V.map.H); drawViewer(); }
      return;
    }
    const hit = hitTest(e.clientX, e.clientY);
    V.hoverPt = hit && hit.inImg ? [hit.X, hit.Y] : null;
    V.hover = hit && hit.el ? { el: hit.el, kind: hit.kind } : null;
    $('#readout').textContent = readoutFor(hit);
    drawViewer();
  });
  cv.addEventListener('pointerleave', () => { V.hover = null; drawViewer(); });
  cv.addEventListener('pointerdown', e => { V.drag = { x: e.clientX, y: e.clientY, cx: V.cx, cy: V.cy, moved: false }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointerup', e => {
    const d = V.drag; V.drag = null; if (!d || d.moved) return;
    const hit = hitTest(e.clientX, e.clientY); if (!hit || !hit.inImg) return;
    if (V.anchoring) {
      const sp = cur(), which = V.anchoring; endAnchor();
      if (!hit.wing) { toast('Click on the wing itself.'); return; }
      const o = hit.wing.meas.order; sp.manual.anchors = sp.manual.anchors || {};
      sp.manual.anchors[o] = Object.assign({}, sp.manual.anchors[o], { [which]: [hit.X / sp.scale, hit.Y / sp.scale] });
      rerunCurrent(2).then(() => toast(`${which === 'base' ? 'Base' : 'Tip'} of ${hit.wing.meas.label} set — wing length and outline updated.`));
      return;
    }
    if (V.drawing) {
      V.drawing.pts.push([hit.X, hit.Y]);
      if (V.drawing.pts.length === 2) {
        const sp = cur(), [c, e2] = V.drawing.pts, r = Math.hypot(e2[0] - c[0], e2[1] - c[1]);
        endDraw();
        if (r > 2 && hit.wing !== undefined) { sp.manual.points.push({ x: c[0] / sp.scale, y: c[1] / sp.scale, r: r / sp.scale, kind: 'circle' }); rerunCurrent(2).then(() => toast('Eyespot drawn — click it to remove.')); }
      } else toast('Now click the edge of the black disc.');
      drawViewer(); return;
    }
    if (V.measuring) {
      V.measuring.pts.push([hit.X, hit.Y]);
      if (V.measuring.pts.length === 2) { $('#scaleForm').hidden = false; $('#scaleMm').focus(); }
      drawViewer(); return;
    }
    if (!hit.wing) return;
    if (e.shiftKey && hit.kind !== 'eye') {
      const sp = cur(), nMan = () => sp.res.wings.reduce((s, w) => s + w.eyespots.filter(x => x.manual).length, 0), before = nMan();
      sp.manual.points.push({ x: hit.X / sp.scale, y: hit.Y / sp.scale, kind: 'add' });
      rerunCurrent(2).then(() => { if (nMan() <= before) { sp.manual.points.pop(); toast('No eyespot ring found there.'); rerunCurrent(2); } else toast('Eyespot added.'); });
      return;
    }
    if (hit.el) toggleElement(hit.wing, hit.el, hit.kind, hit.X, hit.Y);
    else { state.selWing = hit.wi; renderSpecimen(); }
  });
  cv.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX, e.clientY);
  }, { passive: false });
  $('#zIn').onclick = () => zoomAt(1.5); $('#zOut').onclick = () => zoomAt(1 / 1.5);
  $('#zFit').onclick = () => { V.zoom = 1; V.cx = 0.5; V.cy = 0.5; drawViewer(); };
  $$('#ovSeg button').forEach(b => b.onclick = () => { state.overlay = b.dataset.ov; $$('#ovSeg button').forEach(x => x.setAttribute('aria-pressed', x === b)); renderLegend(); drawViewer(); });
  $('#baseBtn').onclick = () => { endDraw(); endMeasure(); V.anchoring = 'base'; $('#baseBtn').textContent = 'Click the wing base…'; toast('Click the base of a wing (where it joined the body).'); };
  $('#apexBtn').onclick = () => { endDraw(); endMeasure(); V.anchoring = 'apex'; $('#apexBtn').textContent = 'Click the wing tip…'; toast('Click the tip of a wing: the forewing apex, or the hindwing tornus/anal angle.'); };
  $('#drawBtn').onclick = () => { if (V.drawing) { endDraw(); return; } endMeasure(); V.drawing = { pts: [] }; $('#drawBtn').textContent = 'Cancel drawing'; toast('Click the centre of the eyespot disc, then its edge.'); };
  $('#scaleBtn').onclick = () => { V.measuring = { pts: [] }; $('#scaleBtn').textContent = 'Click both ends of the scale bar'; toast('Click the two ends of a scale bar or ruler on the scan.'); };
  $('#scaleCancel').onclick = endMeasure;
  $('#scaleOk').onclick = () => {
    const sp = cur(), mm = +$('#scaleMm').value, p = V.measuring && V.measuring.pts;
    if (!sp || !(mm > 0) || !p || p.length < 2) return;
    const dpx = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) / (sp.scale || 1);
    sp.ppmmManual = dpx / mm; endMeasure(); toast(`Scale set: ${fx(sp.ppmmManual, 2)} px/mm (${fx(sp.ppmmManual * 25.4, 0)} dpi).`); renderAll();
  };
  $('#scaleClear').onclick = () => { const sp = cur(); if (sp) { sp.ppmmManual = null; renderAll(); } };
}
function endAnchor() { V.anchoring = null; $('#baseBtn').textContent = 'Set wing base'; $('#apexBtn').textContent = 'Set wing tip'; }
function endDraw() { V.drawing = null; $('#drawBtn').textContent = 'Draw an eyespot'; drawViewer(); }
function endMeasure() { V.measuring = null; $('#scaleForm').hidden = true; $('#scaleBtn').textContent = 'Measure scale bar'; drawViewer(); }
function zoomAt(f, clientX, clientY) {
  if (!V.map) return;
  const r = $('#vc').getBoundingClientRect();
  const px = clientX != null ? clientX - r.left : r.width / 2, py = clientY != null ? clientY - r.top : r.height / 2;
  const X = (px - V.map.ox) / V.map.s / V.map.W, Y = (py - V.map.oy) / V.map.s / V.map.H;
  const nz = Math.max(1, Math.min(16, V.zoom * f)), k = V.zoom / nz;
  V.cx = X + (V.cx - X) * k; V.cy = Y + (V.cy - Y) * k; V.zoom = nz;
  if (nz === 1) { V.cx = 0.5; V.cy = 0.5; }
  drawViewer();
}
function renderLegend() {
  const items = state.overlay === 'darkness'
    ? `<span>Lightness L*</span><span style="display:inline-flex;align-items:center;gap:6px">0 <span class="ramp" style="width:140px;background:linear-gradient(90deg,${[0, .15, .3, .45, .6, .75, .9, 1].map(t => 'rgb(' + Core.ramp(t).map(Math.round).join(',') + ')').join(',')})"></span> 80</span><span>darker = more melanised</span>`
    : state.overlay === 'photo' ? '<span>Colour-normalised scan</span>'
    : `<span><i style="background:rgb(62,58,66)"></i>ground</span><span><i style="background:rgb(240,140,40)"></i>orange patch</span><span><i style="background:rgb(250,205,160)"></i>speck below size limit</span><span><i style="background:rgb(36,99,235)"></i>eyespot disc</span><span><i style="background:rgb(190,40,160)"></i>reduced eyespot</span><span><i style="background:transparent;border:2px dashed #e0b400"></i>possible eyespot — shift-click to measure</span><span><i style="background:#fff"></i>pupil</span><span><i style="background:#aaa"></i>excluded</span>`;
  $('#legend').innerHTML = items;
}

// ============================================================ SPECIMEN VIEW
function renderSpecimen() {
  const sp = cur();
  $('#specEmpty').hidden = !!sp; $('#specBody').hidden = !sp;
  if (!sp) return;
  if (document.activeElement !== $('#mId')) $('#mId').value = specLabel(sp);
  if (document.activeElement !== $('#mPop')) $('#mPop').value = sp.pop;
  $('#mSex').value = sp.sex; $('#mSurf').value = sp.surface || ''; $('#mWear').value = sp.wear || '';
  if (document.activeElement !== $('#dpiOne')) $('#dpiOne').value = sp.dpiOne || '';
  if (document.activeElement !== $('#mNotes')) $('#mNotes').value = sp.notes;
  if (document.activeElement !== $('#dpiIn')) $('#dpiIn').value = state.settings.dpi;
  const cs = calSource(sp), mode = unitMode();
  $('#calNote').innerHTML = cs ? `Using <b>${esc(cs)}</b>${sp.ppmmManual ? '' : '.'} Sizes in mm.`
    : (sp.dpiRaw ? `The file says ${Math.round(sp.dpiRaw)} dpi, which looks like a default rather than the scan resolution. ` : 'No resolution stored in this file. ') + 'Enter the scanner dpi (applies to every scan without its own) or measure a scale bar. Until then sizes are in pixels.';
  $('#scaleClear').hidden = !sp.ppmmManual;
  const k = lenK(sp, mode), r = sp.res;
  const kv = [];
  kv.push(['File', esc(sp.name)]);
  if (sp.origW) kv.push(['Image', `${sp.origW} × ${sp.origH} px${sp.scale < 1 ? ` (analysed at ${Math.round(sp.scale * 100)}%)` : ''}`]);
  if (r) {
    kv.push(['Wings found', r.wings.length]);
    kv.push(['Paper colour', `rgb(${r.bg.join(', ')})`]);
    const s = sides(sp, mode);
    const fl = [s.F.L, s.F.R].filter(Boolean).map(x => x.length);
    if (fl.length) kv.push(['Forewing length', `${fx(mean(fl), mode === 'mm' ? 2 : 0)} ${mode}`]);
    if (r.warnings.length) kv.push(['Warnings', esc(r.warnings.join(' '))]);
  }
  if (sp.status === 'error') kv.push(['Problem', `<span style="color:var(--bad)">${esc(sp.err)}</span>`]);
  if (sp.status === 'noimage') kv.push(['Scan', 'not loaded']);
  $('#specKv').innerHTML = kv.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  // wing cards
  const cards = $('#wingCards');
  if (!r) { cards.innerHTML = `<p class="muted">${sp.status === 'error' ? 'Analysis failed.' : 'Analysing…'}</p>`; $('#elTable').innerHTML = ''; drawViewer(); return; }
  if (state.selWing >= r.wings.length) state.selWing = 0;
  cards.innerHTML = r.wings.map((w, wi) => {
    const m = w.meas, t = wingTraits(w, sp, mode);
    const E = w.eyespots.filter(e => !e.excluded);
    const oc = Core.labToSrgb(m.orange.L, m.orange.a, m.orange.b), gc = Core.labToSrgb(m.ground.L, m.ground.a, m.ground.b);
    const lab = ['auto', 'LF', 'RF', 'LH', 'RH', 'ignore'];
    const cur0 = sp.manual.labels[m.order] || 'auto';
    return `<article class="wing${wi === state.selWing ? '' : ''}${m.excluded ? ' excl' : ''}" data-wi="${wi}" aria-selected="${wi === state.selWing}" tabindex="0">
      <header><b>${esc(m.label)}</b><span class="muted small">${SIDE[m.side]} ${WT[m.type].toLowerCase()}</span>
        <select data-relabel="${m.order}" aria-label="Wing label">${lab.map(x => `<option value="${x}"${x === cur0 ? ' selected' : ''}>${x === 'auto' ? 'Label: auto' : x === 'ignore' ? 'Not a wing' : x}</option>`).join('')}</select></header>
      <div class="stats3">
        <div><small>Length</small><span class="big">${fx(t.length, mode === 'mm' ? 2 : 0)}</span><small>${mode}</small></div>
        <div><small>Patches</small><span class="big">${t.nPatches}</span><small>${fx(t.orangeCover)} % orange</small></div>
        <div><small>Eyespots</small><span class="big">${t.nEyespots}</span><small>${E.length ? 'Ø ' + E.map(e => fx(e.diamPx * k, mode === 'mm' ? 2 : 0)).join(', ') : '—'}${t.nDots ? ` · +${t.nDots} reduced` : ''}</small></div>
      </div>
      <div class="chips">
        <span class="chip"><span class="sw" style="background:rgb(${oc.join(',')})"></span>orange L* ${fx(m.orange.L)} · C* ${fx(m.orange.C)} · h ${fx(m.orange.h, 0)}°</span>
        <span class="chip"><span class="sw" style="background:rgb(${gc.join(',')})"></span>ground L* ${fx(m.ground.L)}</span>
        <span class="chip">melanised ${fx(t.melanised)} %</span>
        <span class="chip">area ${fx(t.area, mode === 'mm' ? 1 : 0)} ${uLabel('A', mode)}</span>
        <span class="chip">basal third L* ${fx(m.basalL)}</span>
      </div>
      <div class="row" style="gap:8px;align-items:flex-end">${Ch.spark(m.profile.L, { w: 170, h: 44, lo: 10, hi: 70, color: 'var(--accent)' })}<span class="small muted">lightness L* from base to apex</span></div>
      ${(w.checks || []).length ? `<p class="small" style="margin:0;color:var(--warn)">${w.checks.length} possible eyespot${w.checks.length > 1 ? 's' : ''} not confirmed (dashed ring) — shift-click to measure, or ignore.</p>` : ''}
      ${dmgHint(sp, w, r)}
      ${m.anchored ? `<p class="small" style="margin:0">Base/tip set by hand. <button type="button" class="btn small ghost" data-unanchor="${m.order}">Use automatic</button></p>` : ''}
      <label class="check"><input type="checkbox" data-attack="${m.order}"${sp.manual.attack && sp.manual.attack[m.order] ? ' checked' : ''}><span>Attack mark (beak or bite: V-shaped notch or symmetric damage)</span></label>
      <label class="f">Use this wing for<select data-use="${m.order}"><option value="all"${!m.excluded && !isDamaged(sp, m) ? ' selected' : ''}>all measurements</option><option value="pattern"${!m.excluded && isDamaged(sp, m) ? ' selected' : ''}>pattern and colour only (outline damaged)</option><option value="none"${m.excluded ? ' selected' : ''}>nothing (exclude)</option></select></label>
    </article>`;
  }).join('');
  renderElements();
  drawViewer();
  renderHist();
}
// flag outlines that look damaged: notches lower solidity; a large left–right area difference too
function dmgHint(sp, w, r) {
  const m = w.meas; if (m.excluded || isDamaged(sp, m)) return '';
  const twin = r.wings.find(o => o !== w && o.meas.type === m.type && o.meas.side !== m.side);
  const why = [];
  if (m.solidity < 0.92) why.push(`notched outline (solidity ${m.solidity.toFixed(2)})`);
  if (twin && m.areaPx < 0.9 * twin.meas.areaPx) why.push(`${Math.round(100 * (1 - m.areaPx / twin.meas.areaPx))} % smaller than the other side`);
  return why.length ? `<p class="small" style="margin:0;color:var(--warn)">Looks damaged: ${why.join(', ')}. Consider “pattern and colour only”.</p>` : '';
}
function renderElements() {
  const sp = cur(); if (!sp || !sp.res) return;
  const w = sp.res.wings[state.selWing]; if (!w) { $('#elTable').innerHTML = ''; return; }
  const mode = unitMode(), k = lenK(sp, mode), u = mode, u2 = uLabel('A', mode), dA = mode === 'mm' ? 3 : 0, dL = mode === 'mm' ? 3 : 1;
  $('#elTitle').textContent = `Pattern elements — ${w.meas.label}`;
  const rowsE = w.eyespots.map(e => `<tr data-el="eye" data-id="${e.id}"><td><label class="check"><input type="checkbox" data-toggle="eye:${e.id}"${e.excluded ? '' : ' checked'}${e.manual ? ' disabled' : ''}> E${e.id}${e.manual ? ' (added)' : ''}</label></td><td>eyespot</td>
    <td class="n">${fx(e.areaPx * k * k, dA)}</td><td class="n">${fx(e.diamPx * k, dL)}</td><td class="n">${fx(e.pupilDiamPx * k, dL)}</td><td class="n">${fx(e.ringDiamPx * k, dL)}</td><td class="n">${fx(e.ringClosure * 100, 0)}%</td><td class="n">${fx(e.dist, 2)}</td><td class="n">${fx(e.discL)}</td><td class="n">–</td><td class="n">–</td></tr>`).join('');
  const rowsP = w.patches.map(p => { const C = Math.hypot(p.a, p.b); let hh = Math.atan2(p.b, p.a) * 180 / Math.PI; if (hh < 0) hh += 360;
    return `<tr data-el="patch" data-id="${p.id}"><td><label class="check"><input type="checkbox" data-toggle="patch:${p.id}"${p.excluded ? '' : ' checked'}> P${p.id}</label></td><td>orange patch${p.hasEyespot ? ' (eyespot surround)' : ''}</td>
    <td class="n">${fx(p.areaPx * k * k, dA)}</td><td class="n">–</td><td class="n">–</td><td class="n">–</td><td class="n">–</td><td class="n">${fx(p.dist, 2)}</td><td class="n">${fx(p.L)}</td><td class="n">${fx(C)}</td><td class="n">${fx(hh, 0)}</td></tr>`; }).join('');
  const rowsD = (w.dots || []).map(d => `<tr data-el="dot" data-id="${d.id}"><td><label class="check"><input type="checkbox" data-toggle="dot:${d.id}"${d.excluded ? '' : ' checked'}> R${d.id}</label></td><td>reduced eyespot (dark dot in patch P${d.patchId})</td>
    <td class="n">${fx(d.areaPx * k * k, dA)}</td><td class="n">${fx(d.diamPx * k, dL)}</td><td class="n">–</td><td class="n">–</td><td class="n">–</td><td class="n">–</td><td class="n">${fx(d.L)}</td><td class="n">–</td><td class="n">–</td></tr>`).join('')
    + (w.checks || []).map(c => `<tr><td>?</td><td style="color:var(--warn)">possible eyespot not confirmed — shift-click its centre to measure it</td><td class="n">${fx(c.areaPx * k * k, dA)}</td><td class="n">${fx(c.diamPx * k, dL)}</td><td class="n" colspan="7"></td></tr>`).join('');
  $('#elTable').innerHTML = `<thead><tr><th>Element</th><th>Type</th><th class="n">Area (${u2})</th><th class="n">Disc Ø (${u})</th><th class="n">Pupil Ø</th><th class="n">Surround Ø</th><th class="n">Ring found</th><th class="n">Distance from base</th><th class="n">L*</th><th class="n">C*</th><th class="n">h°</th></tr></thead><tbody>${rowsE}${rowsD}${rowsP}</tbody>`;
}
// ---- detection settings
const SLIDERS = [
  { k: 'bgDelta', label: 'Wing outline: colour distance from paper', min: 8, max: 50, step: 1, st: 1 },
  { k: 'orangeC', label: 'Orange: minimum chroma C*', min: 6, max: 60, step: 1, st: 2 },
  { k: 'orangeL', label: 'Orange: minimum lightness L*', min: 10, max: 80, step: 1, st: 2 },
  { k: 'hueMin', label: 'Orange: hue from (°)', min: 0, max: 120, step: 1, st: 2 },
  { k: 'hueMax', label: 'Orange: hue to (°)', min: 40, max: 200, step: 1, st: 2 },
  { k: 'minPatchFrac', label: 'Smallest patch counted (% of wing)', min: 0.0001, max: 0.01, step: 0.0001, st: 2, show: v => (v * 100).toFixed(2) + ' %' },
  { k: 'veinBridge', label: 'Merge patches split by veins (px)', min: 0, max: 8, step: 1, st: 2 },
  { k: 'eyeDarkL', label: 'Eyespot disc darker than L*', min: 8, max: 40, step: 1, st: 2 },
  { k: 'eyeMinRays', label: 'Eyespot ring coverage at least', min: 0.3, max: 1, step: 0.05, st: 2, show: v => Math.round(v * 100) + ' %' },
  { k: 'pupilDelta', label: 'Pupil lighter than the disc by L*', min: 4, max: 40, step: 1, st: 2 },
  { k: 'darkL', label: 'Melanised = L* below', min: 10, max: 50, step: 1, st: 2 },
  { k: 'maxSide', label: 'Analysis size (longest side, px)', min: 800, max: 6000, step: 100, st: 0 }
];
function renderSliders() {
  const S = state.settings;
  $('#sliders').innerHTML = SLIDERS.map(d => `<label class="sl"><span>${esc(d.label)}<output id="o-${d.k}">${d.show ? d.show(S[d.k]) : S[d.k]}</output></span><input type="range" data-k="${d.k}" min="${d.min}" max="${d.max}" step="${d.step}" value="${S[d.k]}"></label>`).join('')
    + `<label class="check" style="align-self:end"><input type="checkbox" data-k="whiteBalance"${S.whiteBalance ? ' checked' : ''}><span>Normalise colours to the paper (removes scanner colour casts)</span></label>`;
  updateStale();
}
function updateStale() {
  const key = settingsKey(), n = state.specs.filter(s => s.res && s.key !== key).length;
  const b = $('#staleBadge'); b.hidden = !n; b.textContent = `${n} specimen${n === 1 ? '' : 's'} use older settings`;
}
let slT = 0;
function onSlider(el) {
  const k = el.dataset.k, d = SLIDERS.find(x => x.k === k);
  const v = el.type === 'checkbox' ? el.checked : +el.value;
  state.settings[k] = v;
  if (d) $('#o-' + k).textContent = d.show ? d.show(v) : v;
  const stage = k === 'whiteBalance' ? 1 : d ? d.st : 2;
  clearTimeout(slT);
  slT = setTimeout(() => { rerunCurrent(stage); updateStale(); }, 220);
}
function renderHist() {
  const cv = $('#histCv'), h = state.heavy, sp = cur();
  const dpr = window.devicePixelRatio || 1, W = 360, H = 260;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  if (!h || !sp || h.id !== sp.id) return;
  const ml = 44, mb = 34, mt = 12, mr = 10, pw = W - ml - mr, ph = H - mt - mb, CMAX = 80, LMAX = 100;
  const nx = 80, ny = 100, bins = new Float32Array(nx * ny);
  const { L, A, B } = h.an.ctx;
  for (const w of h.an.wings) {
    const l = w.local;
    for (let y = 0; y < l.h; y += 2) for (let x = 0; x < l.w; x += 2) {
      const i = y * l.w + x; if (!l.cls[i]) continue;
      const gi = (l.y0 + y) * h.an.ctx.W + l.x0 + x, C = Math.hypot(A[gi], B[gi]);
      const bx = Math.min(nx - 1, Math.floor(C / CMAX * nx)), by = Math.min(ny - 1, Math.max(0, Math.floor(L[gi] / LMAX * ny)));
      bins[by * nx + bx]++;
    }
  }
  let mx = 0; for (const v of bins) if (v > mx) mx = v;
  const cw = pw / nx, chh = ph / ny;
  for (let by = 0; by < ny; by++) for (let bx = 0; bx < nx; bx++) {
    const v = bins[by * nx + bx]; if (!v) continue;
    const c = Ch.RAMPS.blue(0.15 + 0.85 * Math.log1p(v) / Math.log1p(mx));
    g.fillStyle = `rgb(${c.map(Math.round).join(',')})`;
    g.fillRect(ml + bx * cw, mt + ph - (by + 1) * chh, cw + 0.5, chh + 0.5);
  }
  const ink2 = `rgb(${cssRgb('var(--ink-2)').join(',')})`, axis = `rgb(${cssRgb('var(--axis)').join(',')})`;
  g.strokeStyle = axis; g.fillStyle = ink2; g.font = '11px "IBM Plex Sans", system-ui, sans-serif'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(ml, mt); g.lineTo(ml, mt + ph); g.lineTo(ml + pw, mt + ph); g.stroke();
  g.textAlign = 'center';
  for (let c = 0; c <= CMAX; c += 20) { const x = ml + c / CMAX * pw; g.fillText(String(c), x, mt + ph + 14); }
  g.textAlign = 'right';
  for (let l = 0; l <= LMAX; l += 20) { const y = mt + ph - l / LMAX * ph; g.fillText(String(l), ml - 6, y + 4); }
  g.fillText('chroma C* →', ml + pw, H - 3);
  g.save(); g.translate(11, mt + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('lightness L* →', 0, 0); g.restore();
  g.textAlign = 'start';
  const S = state.settings, X = c => ml + c / CMAX * pw, Y = l => mt + ph - l / LMAX * ph;
  g.lineWidth = 2;
  g.strokeStyle = '#e8892a'; g.beginPath(); g.moveTo(X(S.orangeC), Y(S.orangeL)); g.lineTo(X(S.orangeC), mt); g.moveTo(X(S.orangeC), Y(S.orangeL)); g.lineTo(ml + pw, Y(S.orangeL)); g.stroke();
  g.strokeStyle = '#0b8bab'; g.beginPath(); g.moveTo(ml, Y(S.eyeDarkL)); g.lineTo(ml + pw * 0.45, Y(S.eyeDarkL)); g.stroke();
  g.strokeStyle = '#8b847c'; g.setLineDash([]); g.beginPath(); g.moveTo(ml, Y(S.darkL)); g.lineTo(ml + pw * 0.3, Y(S.darkL)); g.stroke();
}

// ============================================================ POPULATIONS
function traitOptions(sel, filterFn) {
  const mode = unitMode();
  return ['F', 'H'].map(t => `<optgroup label="${WT[t]}">${TRAITS.filter(x => x.t === t && (!filterFn || filterFn(x))).map(x => `<option value="${x.key}"${x.key === sel ? ' selected' : ''}>${esc(traitLabel(x.key, mode))}</option>`).join('')}</optgroup>`).join('');
}
function statLine(vals) { // vals: arrays per group
  const gs = vals.filter(v => v.length >= 2);
  if (gs.length < 2) return { html: 'Need at least two groups with two or more specimens each for a test.', p: NaN };
  const perm = St.permutation(gs, 2999);
  if (gs.length === 2) {
    const w = St.welch(gs[0], gs[1]), g = St.hedgesG(gs[0], gs[1]);
    if (!w) return { html: 'No variation to test.', p: NaN };
    return { html: `Welch t = <b>${fx(w.t, 2)}</b>, df = ${fx(w.df, 1)}, p = <b>${fmtP(w.p)}</b> · permutation p = ${fmtP(perm)} · Hedges’ g = <b>${fx(g, 2)}</b>`, p: w.p };
  }
  const a = St.anovaF(gs);
  if (!a) return { html: 'No variation to test.', p: NaN };
  return { html: `One-way ANOVA F(${a.df1}, ${a.df2}) = <b>${fx(a.F, 2)}</b>, p = <b>${fmtP(a.p)}</b> · permutation p = ${fmtP(perm)} · η² = <b>${fx(a.eta2, 2)}</b>`, p: a.p };
}
const fmtP = p => (!fin(p) ? '–' : p < 0.001 ? '< 0.001' : p.toFixed(3));
function renderPopulations() {
  const list = individuals(), mode = unitMode(), by = state.cmp.by;
  $('#cTrait').innerHTML = traitOptions(state.cmp.trait);
  $('#aY').innerHTML = traitOptions(state.cmp.y, t => t.key !== state.cmp.x); $('#aScale').value = state.cmp.scale; $('#cSize').checked = state.cmp.sizeCorr;
  $('#cBy').value = by;
  const groups = groupsFor(list, by);
  const empty = $('#popEmpty');
  if (list.length < 2) { empty.hidden = false; empty.innerHTML = 'Add scans of at least two specimens, give each a population (in the Specimen tab, or Project → Import population table), and the comparisons appear here.'; }
  else if (groups.length < 2) { empty.hidden = false; empty.innerHTML = `All ${list.length} specimens are in one group. Give them population names to compare populations.`; }
  else empty.hidden = true;
  $('#cSurf').value = state.cmp.surface;
  const surfs = new Set(list.map(sp => sp.surface || ''));
  if (state.cmp.surface === 'all' && surfs.size > 1) { empty.hidden = false; empty.innerHTML = 'These specimens mix uppersides and undersides (or scans with no surface set). The two sides carry different patterns — choose one surface above before comparing.'; }
  const uncal = mode === 'mm' ? list.filter(sp => !pxPerMm(sp)) : [];
  if (uncal.length) { empty.hidden = false; empty.innerHTML = `${uncal.length} specimen${uncal.length === 1 ? ' has' : 's have'} no scale (${uncal.slice(0, 3).map(sp => esc(specLabel(sp))).join(', ')}${uncal.length > 3 ? '…' : ''}), so ${uncal.length === 1 ? 'it is' : 'they are'} left out of size traits (mm). Enter the scan dpi or measure a scale bar to include ${uncal.length === 1 ? 'it' : 'them'}.`; }
  const data = list.map(sp => ({ sp, g: groupOf(sp, by), t: Object.assign(indiv(sp, mode), covOf(sp)) }));
  const key = state.cmp.trait, T = TRAIT[key], u = uLabel(T.u, mode);
  $('#cTitle').textContent = traitLabel(key, mode);
  $('#cSchema').innerHTML = schemaSVG(key); $('#cDef').textContent = traitExplain(key);
  // optional allometric size correction (Lleonart et al. 2000): Y* = Y · (X̄ / X)^b, b = common within-group slope of log Y on log X
  let corr = null, corrNote = '';
  if (state.cmp.sizeCorr) {
    const sx = TRAIT[state.cmp.x] ? state.cmp.x : 'F.length';
    corr = sizeCorrection(data, groups, key, sx);
    corrNote = corr ? ` · <b>size-corrected</b> to ${esc(TRAIT[sx].short)} = ${fx(Math.exp(corr.lxbar), TRAIT[sx].d)} ${esc(uLabel(TRAIT[sx].u, mode))} with common slope b = ${fx(corr.b, 2)}`
      : ' · size correction not possible for this trait (needs positive values, a size measure different from the trait, and at least 3 specimens)';
  }
  const val = d => (corr ? corr.fn(d) : d.t[key]);
  const per = groups.map(g => ({ ...g, pts: data.filter(d => d.g === g.name && fin(val(d))).map(d => ({ v: val(d), id: d.sp.id, label: specLabel(d.sp) })) }));
  $('#cStats').innerHTML = statLine(per.map(g => g.pts.map(p => p.v))).html + corrNote;
  Ch.strip($('#stripFig'), { groups: per, unit: u, yLabel: traitLabel(key, mode) + (corr ? ', size-corrected' : ''), fmt: v => v.toFixed(T.d), aria: traitLabel(key, mode) + ' by group' });
  $('#cLegend').innerHTML = groups.length > 1 ? groups.map(g => `<span>${Ch.shape ? `<svg width="14" height="14" style="vertical-align:-2px;margin-right:5px">${Ch.shape(g.shape, 7, 7, 5, g.color, '')}</svg>` : ''}${esc(g.name)}</span>`).join('') : '';
  // trait table
  const rows = TRAITS.map(tr => {
    const gv = groups.map(g => data.filter(d => d.g === g.name).map(d => d.t[tr.key]).filter(fin));
    const okG = gv.filter(v => v.length >= 2);
    let p = NaN, eff = '';
    if (okG.length >= 2) {
      if (okG.length === 2) { const w = St.welch(okG[0], okG[1]); p = w ? w.p : NaN; const g = St.hedgesG(okG[0], okG[1]); eff = fin(g) ? 'g ' + fx(g, 2) : '–'; }
      else { const a = St.anovaF(okG); p = a ? a.p : NaN; eff = a && fin(a.eta2) ? 'η² ' + fx(a.eta2, 2) : '–'; }
    }
    return { tr, gv, p, eff };
  }).filter(r => r.gv.some(v => v.length));
  const q = St.bh(rows.map(r => r.p));
  $('#traitTable').innerHTML = `<thead><tr><th>Trait</th>${groups.map(g => `<th class="n"><svg width="12" height="12" style="vertical-align:-1px;margin-right:4px">${Ch.shape(g.shape, 6, 6, 4.5, g.color, '')}</svg>${esc(g.name)}</th>`).join('')}<th class="n">p</th><th class="n">q</th><th class="n">Effect</th></tr></thead><tbody>`
    + rows.map((r, i) => `<tr data-trait="${r.tr.key}" class="${r.tr.key === key ? 'sel' : ''}" style="cursor:pointer"><td>${esc(traitLabel(r.tr.key, mode))}</td>${r.gv.map(v => `<td class="n">${v.length ? fx(mean(v), r.tr.d) + (v.length > 1 ? ' ± ' + fx(St.sd(v), r.tr.d) : '') + ` <span class="muted">(${v.length})</span>` : '–'}</td>`).join('')}<td class="n">${fmtP(r.p)}</td><td class="n"${fin(q[i]) && q[i] < 0.05 ? ' style="font-weight:600"' : ''}>${fmtP(q[i])}</td><td class="n">${r.eff}</td></tr>`).join('') + '</tbody>';
  renderAllometry(data, groups, mode);
  renderShape(list, groups, mode);
  renderWearAttack(list, groups);
  renderSurfaces(mode);
  // PCA
  const PK = ['F.length', 'F.orangeCover', 'F.nPatches', 'F.eyeRel', 'F.orangeC', 'F.groundL', 'F.melanised', 'F.basalL', 'H.length', 'H.orangeCover', 'H.nEyespots', 'H.eyeRel', 'H.orangeC', 'H.groundL', 'H.melanised', 'H.basalL'];
  const X = data.map(d => PK.map(k => d.t[k]));
  const usable = PK.filter((k, j) => X.filter(r => fin(r[j])).length >= Math.max(3, data.length * 0.6) && St.sd(X.map(r => r[j]).filter(fin)) > 0);
  if (data.length >= 3 && usable.length >= 2) {
    const Xu = data.map(d => usable.map(k => d.t[k]));
    const P = St.pca(Xu);
    $('#pcaNote').textContent = `${data.length} specimens, ${usable.length} traits. PC1 explains ${fx(P.explained[0] * 100, 0)} %, PC2 ${fx(P.explained[1] * 100, 0)} % of the variance. Missing values are set to the trait mean.`;
    Ch.scatter($('#pcaFig'), { groups, zeroCross: true, pts: data.map((d, i) => ({ x: P.scores[i][0], y: P.scores[i][1], g: d.g, id: d.sp.id, label: specLabel(d.sp) })), xLabel: `PC1 (${fx(P.explained[0] * 100, 0)} %)`, yLabel: `PC2 (${fx(P.explained[1] * 100, 0)} %)`, xName: 'PC1', yName: 'PC2' });
    const top = pc => usable.map((k, j) => ({ k, v: P.loadings[pc][j] })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 4);
    $('#pcaTable').innerHTML = `<thead><tr><th>Strongest loadings</th><th class="n">PC1</th><th></th><th class="n">PC2</th></tr></thead><tbody>` + [0, 1, 2, 3].map(i => { const a = top(0)[i], b = top(1)[i]; return `<tr><td>${a ? esc(TRAIT[a.k].short) : ''}</td><td class="n">${a ? fx(a.v, 2) : ''}</td><td>${b ? esc(TRAIT[b.k].short) : ''}</td><td class="n">${b ? fx(b.v, 2) : ''}</td></tr>`; }).join('') + '</tbody>';
  } else {
    $('#pcaNote').textContent = 'Appears with three or more specimens.'; $('#pcaFig').innerHTML = ''; $('#pcaTable').innerHTML = '';
  }
}

// ============================================================ WING SHAPE (outline semilandmarks)
function shapeData(list, t) {
  const items = [];
  for (const sp of list) for (const w of sp.res.wings) {
    const m = w.meas; if (m.type !== t || m.excluded || isDamaged(sp, m) || !w.outline) continue;
    items.push({ sp, w, conf: w.outline.norm });
  }
  if (items.length < 2) return null;
  const G = St.gpa(items.map(i => i.conf));
  items.forEach((it, k) => { it.al = G.aligned[k]; it.cs = G.centroidSize[k]; });
  return { items, mean: G.mean, k: items[0].conf.length / 2 };
}
function renderShape(list, groups, mode) {
  const t = state.shape.wing, by = state.cmp.by;
  $$('#shWing button').forEach(b => b.setAttribute('aria-pressed', b.dataset.w === t));
  const D = shapeData(list, t), fig = $('#shapeFig');
  if (!D) { $('#shapeStats').innerHTML = 'Needs at least two undamaged wings of this type.'; fig.innerHTML = ''; $('#shapePca').innerHTML = ''; $('#shapeTable').innerHTML = ''; return; }
  // one configuration per specimen: mean of its left and right wings
  const bySp = new Map();
  for (const it of D.items) { if (!bySp.has(it.sp.id)) bySp.set(it.sp.id, { sp: it.sp, list: [] }); bySp.get(it.sp.id).list.push(it); }
  const specs = Array.from(bySp.values()).map(o => ({ sp: o.sp, g: groupOf(o.sp, by), conf: St.meanConf(o.list.map(i => i.al)),
    cs: St.mean(o.list.map(i => i.cs * lenK(o.sp, mode))), asym: o.list.length === 2 ? St.pdist(o.list[0].al, o.list[1].al) : NaN }));
  const gNames = groups.map(g => g.name).filter(n => specs.some(s0 => s0.g === n));
  const T = specs.length >= 4 && gNames.length >= 2 ? St.shapeTest(specs.map(s0 => s0.conf), specs.map(s0 => s0.g), 999) : null;
  $('#shapeStats').innerHTML = `${specs.length} specimens, ${D.items.length} ${WT[t].toLowerCase()}s, ${D.k} outline points. `
    + (T ? `Shape differs between groups? Share of shape variance explained R² = <b>${fx(T.r2, 3)}</b>, permutation p = <b>${fmtP(T.p)}</b> (999 permutations).` : 'Needs two groups and at least four specimens for a test.');
  // mean outlines, oriented with the base→tip axis horizontal, differences exaggerated
  const ex = state.shape.exag, grand = D.mean, k = D.k, n = k / 2;
  const ang = Math.atan2(grand[2 * n + 1] - grand[1], grand[2 * n] - grand[0]), ca = Math.cos(Math.PI - ang), sa = Math.sin(Math.PI - ang);
  const orient = c => { const o = []; for (let i = 0; i < k; i++) { const x = c[2 * i], y = c[2 * i + 1]; o.push(ca * x - sa * y, sa * x + ca * y); } return o; };
  const curves = [{ name: 'all specimens', color: 'var(--ink-2)', conf: orient(grand), w: 1.5 }];
  for (const g of groups) {
    const L = specs.filter(s0 => s0.g === g.name); if (!L.length) continue;
    const gm = St.meanConf(L.map(s0 => s0.conf)), e = Array.from(gm, (v, i) => grand[i] + ex * (v - grand[i]));
    curves.push({ name: g.name, color: g.color, conf: orient(e), w: 2.5 });
  }
  Ch.bindTips(fig);
  const draw = () => {
    const W = fig.clientWidth, H = fig.clientHeight || 320; if (W < 50) return;
    const all = curves.flatMap(c => c.conf); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < all.length; i += 2) { x0 = Math.min(x0, all[i]); x1 = Math.max(x1, all[i]); y0 = Math.min(y0, all[i + 1]); y1 = Math.max(y1, all[i + 1]); }
    const sc = Math.min((W - 24) / (x1 - x0), (H - 24) / (y1 - y0)), ox = (W - (x1 - x0) * sc) / 2 - x0 * sc, oy = (H - (y1 - y0) * sc) / 2 - y0 * sc;
    let svg = `<svg width="${W}" height="${H}" role="img" aria-label="Mean wing outlines by group">`;
    for (const c of curves) {
      const d = []; for (let i = 0; i < c.conf.length; i += 2) d.push((i ? 'L' : 'M') + (c.conf[i] * sc + ox).toFixed(1) + ',' + (c.conf[i + 1] * sc + oy).toFixed(1));
      svg += `<path d="${d.join('')}Z" fill="none" stroke="${c.color}" stroke-width="${c.w}" stroke-linejoin="round" data-tip="${esc('<b>' + esc(c.name) + '</b> mean outline')}"/>`;
    }
    const b0 = curves[0].conf; svg += `<circle cx="${b0[0] * sc + ox}" cy="${b0[1] * sc + oy}" r="4" fill="var(--eye)"/><circle cx="${b0[2 * n] * sc + ox}" cy="${b0[2 * n + 1] * sc + oy}" r="4" fill="var(--eye)"/>`;
    fig.innerHTML = svg + '</svg>';
  };
  if (fig._ro) fig._ro.disconnect(); fig._ro = new ResizeObserver(draw); fig._ro.observe(fig); draw();
  $('#shLegend').innerHTML = curves.map(c => `<span><i style="background:${c.color};height:3px;border:0;width:18px"></i>${esc(c.name)}</span>`).join('') + '<span><i style="background:var(--eye);border-radius:50%;width:9px;height:9px;border:0"></i>base and tip</span>';
  // PCA of shape
  if (specs.length >= 3) {
    const P = St.pcaCov(specs.map(s0 => Array.from(s0.conf)));
    Ch.scatter($('#shapePca'), { groups, zeroCross: true, pts: specs.map((s0, i) => ({ x: P.scores[i][0], y: P.scores[i][1], g: s0.g, id: s0.sp.id, label: specLabel(s0.sp) })),
      xLabel: `shape PC1 (${fx(P.explained[0] * 100, 0)} %)`, yLabel: `shape PC2 (${fx(P.explained[1] * 100, 0)} %)`, xName: 'PC1', yName: 'PC2', valX: v => v.toFixed(4), valY: v => v.toFixed(4) });
  } else $('#shapePca').innerHTML = '<p class="empty-fig">Needs three or more specimens.</p>';
  const cu = mode === 'mm' ? 'mm' : 'px';
  $('#shapeTable').innerHTML = `<thead><tr><th>Group</th><th class="n">Specimens</th><th class="n">Centroid size (${cu})</th><th class="n">Shape spread (mean Procrustes distance to group mean)</th><th class="n">Left–right shape asymmetry (Procrustes distance)</th></tr></thead><tbody>`
    + groups.map(g => { const L = specs.filter(s0 => s0.g === g.name); if (!L.length) return ''; const gm = St.meanConf(L.map(s0 => s0.conf));
      return `<tr><td>${esc(g.name)}</td><td class="n">${L.length}</td><td class="n">${fx(St.mean(L.map(s0 => s0.cs).filter(fin)), 2)}</td><td class="n">${fx(St.mean(L.map(s0 => St.pdist(s0.conf, gm))), 4)}</td><td class="n">${fx(St.mean(L.map(s0 => s0.asym).filter(fin)), 4)} <span class="muted">(${L.filter(s0 => fin(s0.asym)).length})</span></td></tr>`; }).join('') + '</tbody>';
}
function csvShape() {
  const mode = unitMode(), rows = []; let kmax = 0;
  for (const sp of state.specs) if (sp.res) for (const w of sp.res.wings) {
    if (!w.outline) continue; const k = lenK(sp, mode), c = w.outline.norm.map(v => v * k); kmax = Math.max(kmax, c.length / 2);
    rows.push([specLabel(sp), sp.name, sp.pop, sp.sex, SURF[sp.surface || ''], w.meas.label, w.meas.side, w.meas.type === 'F' ? 'forewing' : 'hindwing', w.meas.excluded ? 1 : 0, isDamaged(sp, w.meas) ? 1 : 0, w.meas.anchored ? 1 : 0, mode].concat(c));
  }
  const head = ['specimen', 'file', 'population', 'sex', 'surface', 'wing', 'side', 'type', 'excluded', 'pattern_only', 'anchors_by_hand', 'units'];
  for (let i = 1; i <= kmax; i++) head.push('x' + i, 'y' + i);
  return toCsv(head, rows);
}

// ============================================================ WEAR, ATTACK MARKS, SURFACES
function fisher2x2(a, b, c, d) { // two-sided Fisher exact test
  const n = a + b + c + d, r1 = a + b, c1 = a + c;
  const lf = k => St.lgamma(k + 1);
  const pr = x => Math.exp(lf(r1) + lf(n - r1) + lf(c1) + lf(n - c1) - lf(n) - lf(x) - lf(r1 - x) - lf(c1 - x) - lf(n - r1 - c1 + x));
  const p0 = pr(a); let p = 0;
  for (let x = Math.max(0, r1 + c1 - n); x <= Math.min(r1, c1); x++) { const q = pr(x); if (q <= p0 * (1 + 1e-7)) p += q; }
  return Math.min(1, p);
}
function renderWearAttack(list, groups) {
  const rows = groups.map(g => {
    const L = list.filter(sp => groupOf(sp, state.cmp.by) === g.name);
    const scored = L.filter(sp => sp.wear), hw = L.reduce((s, sp) => s + sp.res.wings.filter(w => w.meas.type === 'H' && !w.meas.excluded).length, 0);
    const hwA = L.reduce((s, sp) => s + sp.res.wings.filter(w => w.meas.type === 'H' && sp.manual.attack && sp.manual.attack[w.meas.order]).length, 0);
    const withA = L.filter(sp => attackCount(sp) > 0).length;
    return { g, n: L.length, wear: scored.length ? St.mean(scored.map(sp => sp.wear)) : NaN, nw: scored.length, withA, hw, hwA };
  });
  let test = '';
  const r2 = rows.filter(r => r.n);
  if (r2.length === 2) { const [A, B] = r2; test = `Specimens with attack marks, ${esc(A.g.name)} vs ${esc(B.g.name)}: Fisher’s exact p = <b>${fmtP(fisher2x2(A.withA, A.n - A.withA, B.withA, B.n - B.withA))}</b>.`; }
  else if (r2.length > 2) test = 'With more than two groups, compare the proportions in R (e.g. a binomial GLM with wear as covariate).';
  $('#waNote').innerHTML = test + ' Attack marks are scored by hand on each wing card; wear in the specimen fields (or a <code>wear</code> column in the specimen table). Older, more worn butterflies have had more time to be attacked, so compare marks at similar wear.';
  $('#waTable').innerHTML = `<thead><tr><th>Group</th><th class="n">Specimens</th><th class="n">Mean wear (scored)</th><th class="n">With an attack mark</th><th class="n">Hindwings marked</th></tr></thead><tbody>`
    + rows.filter(r => r.n).map(r => `<tr><td>${esc(r.g.name)}</td><td class="n">${r.n}</td><td class="n">${r.nw ? fx(r.wear, 2) + ` <span class="muted">(${r.nw})</span>` : '–'}</td><td class="n">${r.withA} <span class="muted">(${fx(100 * r.withA / r.n, 0)} %)</span></td><td class="n">${r.hwA} / ${r.hw}</td></tr>`).join('') + '</tbody>';
}
// Upperside and underside scans of the same specimen are paired by specimen ID (and population)
function renderSurfaces(mode) {
  const all = state.specs.filter(sp => sp.res && sp.res.wings.some(w => !w.meas.excluded));
  const key = sp => (specLabel(sp) + '|' + (sp.pop || '')).toLowerCase();
  const D = new Map(), Vv = new Map();
  for (const sp of all) { if (sp.surface === 'D') D.set(key(sp), sp); if (sp.surface === 'V') Vv.set(key(sp), sp); }
  const pairs = Array.from(D.keys()).filter(k => Vv.has(k)).map(k => ({ d: D.get(k), v: Vv.get(k) }));
  const card = $('#surfCard');
  if (!pairs.length) { $('#surfNote').innerHTML = 'Give the upperside and underside scans of a butterfly the same specimen ID (and population) and set their surfaces; the pairs appear here. ' + (all.some(sp => sp.surface) ? '' : 'No scan has a surface set yet.'); $('#surfFig').innerHTML = ''; $('#surfTable').innerHTML = ''; return; }
  const by = state.cmp.by, groups = groupsFor(pairs.map(p => p.d), by), tk = state.cmp.trait, T = TRAIT[tk];
  const P = pairs.map(p => ({ g: groupOf(p.d, by), id: p.d.id, label: specLabel(p.d), x: indiv(p.d, mode)[tk], y: indiv(p.v, mode)[tk] }));
  const ok = P.filter(p => fin(p.x) && fin(p.y));
  const r = ok.length >= 3 ? St.regress(ok.map(p => p.x), ok.map(p => p.y)) : null;
  $('#surfNote').innerHTML = `${pairs.length} specimen${pairs.length === 1 ? '' : 's'} scanned on both surfaces. Trait: <b>${esc(traitLabel(tk, mode))}</b> (chosen at the top of this tab)` + (r ? `; correlation between surfaces r = <b>${fx(Math.sign(r.b) * Math.sqrt(r.r2), 2)}</b> (n = ${r.n}).` : '.');
  Ch.scatter($('#surfFig'), { groups, pts: ok.map(p => ({ x: p.x, y: p.y, g: p.g, id: p.id, label: p.label })), xLabel: 'upperside', yLabel: 'underside', xName: 'upperside', yName: 'underside', empty: 'This trait is missing on one of the two surfaces for every pair.' });
  // which traits differ between populations on each surface? η² from one-way ANOVA
  const eta = (side) => tr => { const gv = groups.map(g => pairs.filter(p => groupOf(p.d, by) === g.name).map(p => indiv(side === 'd' ? p.d : p.v, mode)[tr.key]).filter(fin)).filter(v => v.length >= 2); const a = gv.length >= 2 ? St.anovaF(gv) : null; return a ? a.eta2 : NaN; };
  const rows = TRAITS.map(tr => { const xs = pairs.map(p => [indiv(p.d, mode)[tr.key], indiv(p.v, mode)[tr.key]]).filter(q => fin(q[0]) && fin(q[1])); const rr = xs.length >= 3 ? St.regress(xs.map(q => q[0]), xs.map(q => q[1])) : null; return { tr, n: xs.length, r: rr ? Math.sign(rr.b) * Math.sqrt(rr.r2) : NaN, ed: eta('d')(tr), ev: eta('v')(tr) }; }).filter(r0 => r0.n);
  $('#surfTable').innerHTML = `<thead><tr><th>Trait</th><th class="n">Pairs</th><th class="n">r between surfaces</th><th class="n">Population effect η², upperside</th><th class="n">η², underside</th></tr></thead><tbody>` + rows.map(r0 => `<tr><td>${esc(traitLabel(r0.tr.key, mode))}</td><td class="n">${r0.n}</td><td class="n">${fx(r0.r, 2)}</td><td class="n">${fx(r0.ed, 2)}</td><td class="n">${fx(r0.ev, 2)}</td></tr>`).join('') + '</tbody>';
}

// ============================================================ COVARIATES
function covOf(sp) {
  const o = { 'cov.wear': +sp.wear || NaN, 'cov.attack': attackCount(sp) };
  for (const [k, v] of Object.entries(sp.cov || {})) o['cov.' + k] = v;
  return o;
}
function attackCount(sp) { return sp.res ? sp.res.wings.filter(w => sp.manual.attack && sp.manual.attack[w.meas.order]).length : 0; }
function covNames() { const n = new Set(); for (const sp of state.specs) for (const k of Object.keys(sp.cov || {})) n.add(k); return Array.from(n).sort(); }
function info(key) { // trait or covariate description
  if (TRAIT[key]) return TRAIT[key];
  const nm = key.replace(/^cov\./, ''), lab = nm === 'wear' ? 'wear score (1–4)' : nm === 'attack' ? 'attack-marked wings' : nm;
  return { key, label: lab, short: lab, u: '', d: 2, cov: true };
}
const infoLabel = (key, mode) => (TRAIT[key] ? traitLabel(key, mode) : info(key).label);

// ============================================================ TRAIT DIAGRAM
// A schematic forewing and hindwing (traced from the example scan) with the part a trait measures highlighted.
const TRAIT_DEF = {
  length: 'Distance from the wing base (where it joined the body) to the farthest point of the wing — the apex on a forewing.',
  area: 'Area inside the wing outline, marginal fringe excluded.',
  aspect: 'Length divided by the widest extent across the base–tip axis: higher = narrower, more pointed wing.',
  solidity: 'Wing area divided by the area of its convex hull (dashed). Notches, tears and scalloping lower it.',
  nPatches: 'Number of separate orange patches above the size threshold (veins split spots into cell-wise patches).',
  orangeArea: 'Total area of the orange patches.',
  orangeCover: 'Orange patch area as a percentage of the wing area.',
  meanPatch: 'Average area of one orange patch.',
  nEyespots: 'Number of eyespots: black discs with a coloured ring (reduced dots and unconfirmed spots excluded).',
  eyeMax: 'Diameter of the largest eyespot’s black disc.',
  eyeRel: 'Largest eyespot diameter as a percentage of wing length — eyespot size relative to the wing.',
  eyeArea: 'Summed area of all eyespot discs.',
  nDots: 'Reduced eyespots: small, round dark dots lying inside an orange patch, counted apart from eyespots.',
  eye1: 'Disc diameter of the topmost eyespot in the image (anterior on a dorsal scan).',
  eye2: 'Disc diameter of the second eyespot from the top.',
  eye3: 'Disc diameter of the third eyespot from the top.',
  pupil: 'Diameter of the white pupil in the largest eyespot.',
  ring: 'Diameter of the orange surround of the largest eyespot (where the orange ends along the transects).',
  orangeL: 'Lightness (L*) of the orange patches: higher = paler orange.',
  orangeC: 'Chroma (C*) of the orange patches: colour saturation, higher = more intense orange.',
  orangeH: 'Hue angle of the orange patches: lower = redder, higher = yellower.',
  groundL: 'Lightness (L*) of the brown ground colour (everything that is not orange or eyespot): lower = darker, more melanised.',
  groundC: 'Chroma (C*) of the ground colour: how coloured rather than grey-black the brown is.',
  melanised: 'Share of the wing darker than the melanisation threshold (L* below the set value).',
  meanL: 'Average lightness of the whole wing.',
  basalL: 'Average lightness of the basal third of the wing (closest to the body) — the part that matters most for warming up.',
  basalDark: 'Share of the basal third of the wing that is darker than the melanisation threshold.',
  distalL: 'Average lightness of the distal third of the wing (farthest from the body).'
};
function schemaSVG(key, small) {
  const G = window.WING_SCHEMA; if (!G || !TRAIT[key]) return '';
  const T = TRAIT[key], k = T.k, tw = T.t;
  const P = pts => pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ',' + p[1]).join('') + 'Z';
  const hull = pts => { const a = pts.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]); const cr = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
    const lo = [], up = []; for (const p of a) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = a.length - 1; i >= 0; i--) { const p = a[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); } return lo.slice(0, -1).concat(up.slice(0, -1)); };
  const ORA = ['orangeArea', 'orangeCover', 'meanPatch', 'nPatches', 'orangeL', 'orangeC', 'orangeH'];
  const EYE = ['nEyespots', 'eyeMax', 'eyeRel', 'eyeArea', 'eye1', 'eye2', 'eye3', 'pupil', 'ring'];
  const GRD = ['groundL', 'groundC', 'melanised'];
  let svg = '', defs = '';
  for (const t of ['F', 'H']) {
    const g = G[t], on = t === tw, id = 'sw' + t + (small ? 's' : '');
    const eyes = g.eyes.slice().sort((a, b) => a.y - b.y), big = g.eyes.reduce((a, e) => (!a || e.r > a.r ? e : a), null);
    let sel = [];
    if (on && (k === 'eye1' || k === 'eye2' || k === 'eye3')) sel = eyes[+k.slice(3) - 1] ? [eyes[+k.slice(3) - 1]] : [];
    else if (on && (k === 'eyeMax' || k === 'eyeRel' || k === 'pupil' || k === 'ring')) sel = big ? [big] : [];
    else if (on && (k === 'nEyespots' || k === 'eyeArea')) sel = g.eyes;
    const wingOn = on && (['area', 'solidity', 'aspect', 'meanL', ...GRD].includes(k));
    const wingFill = wingOn ? 'var(--sch-ground)' : 'var(--sch-wing)';
    const patchFill = on && ORA.includes(k) ? '#e8892a' : on && GRD.includes(k) ? 'var(--sch-off)' : 'var(--sch-patch)';
    svg += `<g opacity="${on ? 1 : 0.4}"><clipPath id="${id}"><path d="${P(g.wing)}"/></clipPath>`;
    svg += `<path d="${P(g.wing)}" fill="${wingFill}" stroke="${on && (k === 'area' || k === 'solidity') ? 'var(--eye)' : 'var(--sch-edge)'}" stroke-width="${on && k === 'area' ? 2 : 1}"/>`;
    if (on && (k === 'basalL' || k === 'basalDark' || k === 'distalL')) {
      const R1 = g.len / 3, R2 = 2 * g.len / 3;
      svg += k === 'distalL'
        ? `<g clip-path="url(#${id})"><path d="M-500,-500H900V900H-500Z M${g.base[0] - R2},${g.base[1]}a${R2},${R2} 0 1,0 ${2 * R2},0a${R2},${R2} 0 1,0 ${-2 * R2},0Z" fill-rule="evenodd" fill="var(--sch-hi)"/></g>`
        : `<g clip-path="url(#${id})"><circle cx="${g.base[0]}" cy="${g.base[1]}" r="${R1}" fill="var(--sch-hi)"/></g>`;
    }
    for (const p of g.patches) svg += `<path d="${P(p)}" fill="${patchFill}"${on && ORA.includes(k) ? ' stroke="#9a4c0b" stroke-width=".6"' : ''}/>`;
    if (on && k === 'nPatches') g.patches.forEach((p, i) => { const c = p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]); svg += `<text x="${c[0].toFixed(1)}" y="${(c[1] + 3).toFixed(1)}" text-anchor="middle" class="sch-num">${i + 1}</text>`; });
    for (const e of g.eyes) {
      const hi = sel.includes(e), dim = on && GRD.includes(k);
      if (hi && k === 'ring') svg += `<circle cx="${e.x}" cy="${e.y}" r="${e.ring}" fill="none" stroke="var(--eye)" stroke-width="2"/>`;
      svg += `<circle cx="${e.x}" cy="${e.y}" r="${e.r}" fill="${dim ? 'var(--sch-off)' : hi || !on || !EYE.includes(k) ? 'var(--sch-disc)' : 'var(--sch-eyeoff)'}"${hi && k !== 'pupil' && k !== 'ring' ? ' stroke="var(--eye)" stroke-width="2"' : ''}/>`;
      svg += `<circle cx="${e.x}" cy="${e.y}" r="${hi && k === 'pupil' ? Math.max(1.6, e.p * 2) : Math.max(0.7, e.p)}" fill="#fff"${hi && k === 'pupil' ? ' stroke="var(--eye)" stroke-width="1.5"' : ''}/>`;
    }
    if (on && k === 'nDots') { const p = g.patches.slice().sort((a, b) => Math.min(...a.map(q => q[1])) - Math.min(...b.map(q => q[1])))[0]; const c = p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]); svg += `<circle cx="${c[0]}" cy="${c[1]}" r="2.6" fill="var(--sch-disc)" stroke="#d63bb8" stroke-width="1.5"/>`; }
    if (on && k === 'solidity') svg += `<path d="${P(hull(g.wing))}" fill="none" stroke="var(--eye)" stroke-width="1.2" stroke-dasharray="3 2"/>`;
    if (on && (k === 'length' || k === 'aspect' || k === 'eyeRel')) {
      svg += `<line x1="${g.base[0]}" y1="${g.base[1]}" x2="${g.apex[0]}" y2="${g.apex[1]}" stroke="var(--eye)" stroke-width="2"/><circle cx="${g.base[0]}" cy="${g.base[1]}" r="2.5" fill="var(--eye)"/><circle cx="${g.apex[0]}" cy="${g.apex[1]}" r="2.5" fill="var(--eye)"/>`;
      if (k === 'aspect') { // widest extent across the base–tip axis
        const ux = (g.apex[0] - g.base[0]) / g.len, uy = (g.apex[1] - g.base[1]) / g.len; let mn = Infinity, mx = -Infinity;
        for (const q of g.wing) { const pp = -(q[0] - g.base[0]) * uy + (q[1] - g.base[1]) * ux; mn = Math.min(mn, pp); mx = Math.max(mx, pp); }
        const mxp = [g.base[0] + ux * g.len / 2, g.base[1] + uy * g.len / 2];
        svg += `<line clip-path="url(#${id})" x1="${mxp[0] - uy * mn}" y1="${mxp[1] + ux * mn}" x2="${mxp[0] - uy * mx}" y2="${mxp[1] + ux * mx}" stroke="var(--eye)" stroke-width="2" stroke-dasharray="4 2"/>`;
      }
    }
    svg += `<text x="${(Math.min(...g.wing.map(q => q[0])) + Math.max(...g.wing.map(q => q[0]))) / 2}" y="${G.h + 13}" text-anchor="middle" class="sch-lab">${t === 'F' ? 'forewing' : 'hindwing'}</text></g>`;
  }
  return `<svg viewBox="-4 -4 ${G.W + 8} ${G.h + 22}" class="schema${small ? ' small' : ''}" role="img" aria-label="Diagram: what ${esc(T.label)} measures">${defs}${svg}</svg>`;
}
function traitExplain(key) { const T = TRAIT[key]; return T ? TRAIT_DEF[T.k] || '' : ''; }

// ============================================================ ALLOMETRY
const DIM = { L: 1, A: 2 };
function logPairs(data, ykey, xkey) {
  return data.filter(d => d.t[ykey] > 0 && d.t[xkey] > 0).map(d => ({ d, lx: Math.log(d.t[xkey]), ly: Math.log(d.t[ykey]) }));
}
function sizeCorrection(data, groups, ykey, xkey) {
  if (ykey === xkey) return null;
  const P = logPairs(data, ykey, xkey); if (P.length < 3) return null;
  const G = groups.map(g => P.filter(p => p.d.g === g.name)).filter(a => a.length >= 2);
  let b;
  if (G.length >= 2) { const a = St.ancova(G.map(a => ({ x: a.map(p => p.lx), y: a.map(p => p.ly) }))); if (!a) return null; b = a.commonSlope; }
  else { const r = St.regress(P.map(p => p.lx), P.map(p => p.ly)); if (!r) return null; b = r.b; }
  const lxbar = St.mean(P.map(p => p.lx));
  return { b, lxbar, fn: d => (d.t[ykey] > 0 && d.t[xkey] > 0 ? d.t[ykey] * Math.exp(b * (lxbar - Math.log(d.t[xkey]))) : NaN) };
}
function renderAllometry(data, groups, mode) {
  // x choices: wing size, plus wear and imported covariates (linear axes only)
  const xopts = [['F.length', 'Forewing length'], ['H.length', 'Hindwing length'], ['F.area', 'Forewing area'], ['H.area', 'Hindwing area'], ['cov.wear', 'Wear score'], ...covNames().map(c => ['cov.' + c, c])];
  if (!xopts.some(o => o[0] === state.cmp.x)) state.cmp.x = 'F.length';
  $('#aX').innerHTML = xopts.map(([k, l]) => `<option value="${esc(k)}"${k === state.cmp.x ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const xk = state.cmp.x, yk = state.cmp.y, TX = info(xk), TY = TRAIT[yk], log = state.cmp.scale === 'log' && !TX.cov;
  $('#aSchema').innerHTML = schemaSVG(yk, true); $('#aDef').textContent = traitExplain(yk);
  $('#aScale').disabled = !!TX.cov;
  const tr = v => (log ? Math.log(v) : v), un = v => (log ? Math.exp(v) : v);
  const pts = data.filter(d => (log ? d.t[xk] > 0 && d.t[yk] > 0 : fin(d.t[xk]) && fin(d.t[yk])))
    .map(d => ({ x: tr(d.t[xk]), y: tr(d.t[yk]), g: d.g, id: d.sp.id, label: specLabel(d.sp) }));
  const iso = TX.cov ? NaN : log && DIM[TY.u] && DIM[TX.u] ? DIM[TY.u] / DIM[TX.u] : log ? 0 : NaN;
  const per = groups.map(g => { const p = pts.filter(q => q.g === g.name); return { g, p, r: p.length >= 3 ? St.regress(p.map(q => q.x), p.map(q => q.y)) : null }; });
  const pooled = pts.length >= 3 ? St.regress(pts.map(q => q.x), pts.map(q => q.y)) : null;
  const lines = [];
  if (pooled && per.filter(q => q.r).length !== 1) lines.push({ x0: pooled.xmin, y0: pooled.a + pooled.b * pooled.xmin, x1: pooled.xmax, y1: pooled.a + pooled.b * pooled.xmax, color: 'var(--ink-2)', width: 1.5 });
  for (const q of per) if (q.r) lines.push({ x0: q.r.xmin, y0: q.r.a + q.r.b * q.r.xmin, x1: q.r.xmax, y1: q.r.a + q.r.b * q.r.xmax, color: q.g.color, width: 2.5 });
  const sig = v => { const a = Math.abs(v); return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toPrecision(2); };
  const xu = uLabel(TX.u, mode), yu = uLabel(TY.u, mode);
  Ch.scatter($('#scatFig'), { groups, pts, lines, xLabel: infoLabel(xk, mode) + (log ? ', log scale' : ''), yLabel: traitLabel(yk, mode) + (log ? ', log scale' : ''),
    xName: TX.short, yName: TY.short, tickX: t => sig(un(t)), tickY: t => sig(un(t)), valX: v => sig(un(v)) + (xu ? ' ' + xu : ''), valY: v => sig(un(v)) + (yu ? ' ' + yu : ''),
    empty: log ? 'Needs specimens with both values above zero.' : 'Needs specimens with both values measured.' });
  $('#aLegend').innerHTML = (groups.length > 1 ? groups.map(g => `<span><svg width="14" height="14" style="vertical-align:-2px;margin-right:5px">${Ch.shape(g.shape, 7, 7, 5, g.color, '')}</svg>${esc(g.name)}</span>`).join('') : '')
    + (pooled && per.filter(q => q.r).length !== 1 ? '<span><i style="background:var(--ink-2);height:2px;width:16px;border:0"></i>all specimens</span>' : '');
  // ANCOVA
  const G = per.filter(q => q.p.length >= 2).map(q => ({ x: q.p.map(p => p.x), y: q.p.map(p => p.y) }));
  const A = G.length >= 2 ? St.ancova(G) : null;
  let line = '';
  if (A) {
    line = `Slopes differ between groups? F(${A.slopeDf[0]}, ${A.slopeDf[1]}) = <b>${fx(A.slopeF, 2)}</b>, p = <b>${fmtP(A.slopeP)}</b>. `;
    line += A.slopeP < 0.05 ? 'Yes — the groups scale differently with size, so compare slopes rather than size-corrected means.'
      : `Common slope b = <b>${fx(A.commonSlope, 3)}</b> ± ${fx(A.commonSE, 3)}${fin(iso) ? ` (isometry ${iso})` : ''}. Groups differ at the same size? F(${A.groupDf[0]}, ${A.groupDf[1]}) = <b>${fx(A.groupF, 2)}</b>, p = <b>${fmtP(A.groupP)}</b>.`;
  } else if (pooled) line = `All specimens: slope b = <b>${fx(pooled.b, 3)}</b> (95 % CI ${fx(pooled.lo, 3)} to ${fx(pooled.hi, 3)}), r² = ${fx(pooled.r2, 2)}, n = ${pooled.n}. Groups with two or more specimens each are needed to compare slopes.`;
  else line = 'Needs at least three specimens with both measurements.';
  $('#aStatsA').innerHTML = line;
  const tcol = (r) => { if (!r || !fin(iso)) return '–'; const t = (r.b - iso) / r.se; return fmtP(St.tP(t, r.n - 2)); };
  const rowsH = per.concat(pooled && per.filter(q => q.r).length > 1 ? [{ g: { name: 'All specimens', shape: null }, p: pts, r: pooled }] : []).filter(q => q.p.length);
  const adjIdx = A ? per.filter(q => q.p.length >= 2) : [];
  $('#alloTable').innerHTML = `<thead><tr><th>Group</th><th class="n">n</th><th class="n">Slope (OLS)</th><th class="n">95 % CI</th><th class="n">p vs isometry${fin(iso) ? ` (${iso})` : ''}</th><th class="n">SMA slope</th><th class="n">r²</th><th class="n">${A && A.slopeP >= 0.05 ? 'Mean at common size' : ''}</th></tr></thead><tbody>`
    + rowsH.map(q => {
      const r = q.r, ai = adjIdx.indexOf(q);
      const adj = A && A.slopeP >= 0.05 && ai >= 0 ? sig(un(A.adjusted[ai])) + (yu ? ' ' + yu : '') : '';
      return `<tr><td>${q.g.shape ? `<svg width="12" height="12" style="vertical-align:-1px;margin-right:5px">${Ch.shape(q.g.shape, 6, 6, 4.5, q.g.color, '')}</svg>` : ''}${esc(q.g.name)}</td><td class="n">${q.p.length}</td>`
        + (r ? `<td class="n">${fx(r.b, 3)} ± ${fx(r.se, 3)}</td><td class="n">${fx(r.lo, 2)} to ${fx(r.hi, 2)}</td><td class="n">${tcol(r)}</td><td class="n">${fx(r.sma, 3)}</td><td class="n">${fx(r.r2, 2)}</td>` : '<td class="n" colspan="5">needs 3 or more</td>')
        + `<td class="n">${adj}</td></tr>`;
    }).join('') + '</tbody>';
  $('#alloNote').innerHTML = log
    ? `On log–log axes the slope is the allometric exponent: trait ∝ size<sup>b</sup>. ${fin(iso) ? `Isometry (shape unchanged with size) is b = ${iso} here${iso === 0 ? ' — a proportion or colour that does not depend on size' : iso === 2 ? ' — an area against a length' : ''}; b above it means the trait grows faster than the wing (positive allometry), below it slower.` : ''} OLS slopes are used for the tests; the SMA (standardised major axis) slope is the usual descriptive exponent when both variables carry measurement error, and is always at least as steep. Tick <i>Correct for wing size</i> above to compare groups at a common size.`
    : 'Linear axes: the slope is in trait units per unit of size. Use log–log axes for allometric exponents and tests of isometry.';
}

// ============================================================ ASYMMETRY
function drawPair(cv, aL, aR) { // overlap map of orange: both / left only / right only
  const S = aL ? aL.S : aR.S; cv.width = S; cv.height = S;
  const g = cv.getContext('2d'), id = g.createImageData(S, S), d = id.data;
  const cL = cssRgb('var(--s1)'), cR = cssRgb('var(--s8)'), cB = [232, 137, 42], cG = cssRgb('var(--line-2)');
  for (let i = 0; i < S * S; i++) {
    const pl = aL ? aL.pres[i] / 4 : 0, pr = aR ? aR.pres[i] / 4 : 0;
    if (pl < 0.5 && pr < 0.5) continue;
    const ol = aL && aL.pres[i] ? aL.org[i] / aL.pres[i] : 0, orr = aR && aR.pres[i] ? aR.org[i] / aR.pres[i] : 0;
    const L = ol >= 0.5, R = orr >= 0.5, c = L && R ? cB : L ? cL : R ? cR : cG;
    d[4 * i] = c[0]; d[4 * i + 1] = c[1]; d[4 * i + 2] = c[2]; d[4 * i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
}
const regCache = new Map();
function pairReg(sp, t, al, ar) {
  const key = 'pair|' + sp.id + '|' + t + '|' + sp.key + '|' + JSON.stringify(sp.manual);
  if (!regCache.has(key)) regCache.set(key, Core.registerAligned(al, ar).warped);
  return regCache.get(key);
}
function renderAsymmetry() {
  const sp = cur(), mode = unitMode();
  const box = $('#asymMaps');
  if (!sp || !sp.res) { box.innerHTML = '<p class="muted">Select an analysed specimen.</p>'; $('#asymTable').innerHTML = ''; }
  else {
    const find = (t, s) => sp.res.wings.find(w => w.meas.type === t && w.meas.side === s && !w.meas.excluded);
    box.innerHTML = ['F', 'H'].map(t => `<div class="mapc"><canvas data-pair="${t}"></canvas><span class="small"><b>${WT[t]}</b> · ${find(t, 'L') && find(t, 'R') ? 'left and right' : 'one side missing'}</span></div>`).join('');
    for (const t of ['F', 'H']) {
      const l = find(t, 'L'), r = find(t, 'R'), al = l && l.aligned; let ar = r && r.aligned;
      if (al && ar) ar = pairReg(sp, t, al, ar);
      if (al || ar) drawPair($(`canvas[data-pair="${t}"]`, box), al, ar);
    }
    const s = sides(sp, mode);
    const rows = [];
    for (const t of ['F', 'H']) for (const k of FA_KEYS) {
      const L = s[t].L && s[t].L[k], R = s[t].R && s[t].R[k]; if (!fin(L) && !fin(R)) continue;
      const tr = TRAIT[t + '.' + k];
      const rel = fin(L) && fin(R) && (L + R) ? 200 * Math.abs(L - R) / Math.abs(L + R) : NaN;
      rows.push(`<tr><td>${esc(traitLabel(t + '.' + k, mode))}</td><td class="n">${fx(L, tr.d)}</td><td class="n">${fx(R, tr.d)}</td><td class="n">${fin(L) && fin(R) ? fx(L - R, tr.d) : '–'}</td><td class="n">${fx(rel, 1)}</td></tr>`);
    }
    $('#asymTable').innerHTML = `<thead><tr><th>Trait</th><th class="n">Left</th><th class="n">Right</th><th class="n">L − R</th><th class="n">|L − R| / mean (%)</th></tr></thead><tbody>${rows.join('')}</tbody>`;
  }
  // population level
  const faT = TRAITS.filter(t => FA_KEYS.includes(t.k));
  if (!faT.some(t => t.key === state.asym.trait)) state.asym.trait = faT[0].key;
  $('#aTrait').innerHTML = traitOptions(state.asym.trait, t => FA_KEYS.includes(t.k));
  const key = state.asym.trait, T = TRAIT[key], list = individuals(), groups = groupsFor(list, state.cmp.by);
  const dd = list.map(x => { const s = sides(x, mode)[T.t]; const L = s.L && s.L[T.k], R = s.R && s.R[T.k]; return { sp: x, g: groupOf(x, state.cmp.by), d: fin(L) && fin(R) ? L - R : NaN, rel: fin(L) && fin(R) && (L + R) ? 200 * Math.abs(L - R) / Math.abs(L + R) : NaN }; });
  const per = groups.map(g => ({ ...g, pts: dd.filter(x => x.g === g.name && fin(x.d)).map(x => ({ v: x.d, id: x.sp.id, label: specLabel(x.sp) })) }));
  const uu = uLabel(T.u, mode);
  Ch.strip($('#asymFig'), { groups: per.filter(g => g.pts.length), zeroLine: true, unit: uu, yLabel: 'left − right' + (uu ? ` (${uu})` : ''), fmt: v => v.toFixed(T.d + 1), empty: 'Needs specimens with both left and right wings measured.' });
  const all = dd.map(x => x.d).filter(fin);
  if (all.length >= 3) { const t = St.mean(all) / (St.sd(all) / Math.sqrt(all.length)); $('#aStats').innerHTML = `All specimens: mean L − R = <b>${fx(St.mean(all), T.d + 1)}</b> (one-sample t = ${fx(t, 2)}, p = ${fmtP(St.tP(t, all.length - 1))}, n = ${all.length})`; }
  else $('#aStats').textContent = '';
  $('#faTable').innerHTML = `<thead><tr><th>Group</th><th class="n">n</th><th class="n">Mean L − R (DA)</th><th class="n">p (DA ≠ 0)</th><th class="n">FA1: mean |L − R|</th><th class="n">FA2: |L − R| / mean (%)</th></tr></thead><tbody>` + groups.filter(g => dd.some(x => x.g === g.name && fin(x.d))).map(g => {
    const v = dd.filter(x => x.g === g.name && fin(x.d)); const d = v.map(x => x.d);
    let p = NaN; if (d.length >= 3 && St.sd(d) > 0) { const t = St.mean(d) / (St.sd(d) / Math.sqrt(d.length)); p = St.tP(t, d.length - 1); }
    return `<tr><td>${esc(g.name)}</td><td class="n">${d.length}</td><td class="n">${fx(St.mean(d), T.d + 1)}</td><td class="n">${fmtP(p)}</td><td class="n">${fx(St.mean(d.map(Math.abs)), T.d + 1)}</td><td class="n">${fx(St.mean(v.map(x => x.rel).filter(fin)), 1)}</td></tr>`;
  }).join('') + '</tbody>';
}

// ============================================================ PATTERN MAPS
// all non-excluded wings of one type, registered to their common mean (cached)
function registeredWings(list, t) {
  const items = [];
  for (const sp of list) for (const w of sp.res.wings) if (w.meas.type === t && !w.meas.excluded && w.aligned) items.push({ sp, w });
  const key = 'set|' + t + '|' + items.map(i => i.sp.id + ':' + i.w.meas.order + ':' + i.sp.key + ':' + i.sp.manual.points.length).join(',');
  if (!regCache.has(key)) {
    const R = Core.registerSet(items.map(i => i.w.aligned));
    regCache.set(key, items.map((it, k) => ({ sp: it.sp, w: it.w, a: R.registered[k] })));
    if (regCache.size > 40) regCache.delete(regCache.keys().next().value);
  }
  return regCache.get(key);
}
function accumulate(items) {
  let S = 0, n = 0, rgb, pres, org, eye, L;
  for (const it of items) {
    const a = it.a;
    if (!S) { S = a.S; rgb = new Float32Array(S * S * 3); pres = new Float32Array(S * S); org = new Float32Array(S * S); eye = new Float32Array(S * S); L = new Float32Array(S * S); }
    if (a.S !== S) continue;
    n++;
    for (let i = 0; i < S * S; i++) {
      const p = a.pres[i]; if (!p) continue;
      pres[i] += p / 4; org[i] += a.org[i] / 4; eye[i] += a.eye[i] / 4;
      rgb[3 * i] += a.rgb[3 * i] * p / 4; rgb[3 * i + 1] += a.rgb[3 * i + 1] * p / 4; rgb[3 * i + 2] += a.rgb[3 * i + 2] * p / 4; L[i] += a.L8[i] / 2.55 * p / 4;
    }
  }
  return { S, n, rgb, pres, org, eye, L };
}
function paintMap(cv, M, mode) {
  cv.width = M.S || 1; cv.height = M.S || 1; if (!M.n) return;
  const g = cv.getContext('2d'), id = g.createImageData(M.S, M.S), d = id.data;
  for (let i = 0; i < M.S * M.S; i++) {
    const p = M.pres[i]; if (p < 0.5 * M.n) continue;
    let c;
    if (mode === 'colour') c = [M.rgb[3 * i] / p, M.rgb[3 * i + 1] / p, M.rgb[3 * i + 2] / p];
    else if (mode === 'orange') c = Ch.RAMPS.orange(M.org[i] / p);
    else if (mode === 'eye') c = Ch.RAMPS.blue(M.eye[i] / p);
    else c = Core.ramp((M.L[i] / p) / 80);
    d[4 * i] = c[0]; d[4 * i + 1] = c[1]; d[4 * i + 2] = c[2]; d[4 * i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
}
function renderMaps() {
  const list = individuals().filter(s => s.res.wings.some(w => w.aligned)), by = state.cmp.by, t = state.maps.wing, mode = state.maps.mode;
  $$('#mWing button').forEach(b => b.setAttribute('aria-pressed', b.dataset.w === t));
  $('#mMode').value = mode;
  const groups = groupsFor(list, by);
  const ramps = { orange: ['#fdeee0', '#f6a35c', '#b9540c', '#7a3606'], eye: ['#e6f0fd', '#6aabf1', '#1757ac', '#0e3d7e'] };
  $('#mRampRow').innerHTML = mode === 'orange' || mode === 'eye' ? `<span class="small muted">0 %</span><span class="ramp" style="background:linear-gradient(90deg,${ramps[mode].join(',')})"></span><span class="small muted">100 % of wings</span>`
    : mode === 'dark' ? `<span class="small muted">dark</span><span class="ramp" style="background:linear-gradient(90deg,${[0, .25, .5, .75, 1].map(x => 'rgb(' + Core.ramp(x).map(Math.round).join(',') + ')').join(',')})"></span><span class="small muted">light (L* 80)</span>` : '';
  if (!list.length) { $('#mapGrid').innerHTML = '<div class="empty">No registered wings yet.</div>'; $('#thumbs').innerHTML = ''; return; }
  const reg = registeredWings(list, t);
  const acc = groups.map(g => ({ g, M: accumulate(reg.filter(it => groupOf(it.sp, by) === g.name)) }));
  $('#mapGrid').innerHTML = acc.map((a, i) => `<div class="card mapc"><canvas data-map="${i}"></canvas><span><svg width="12" height="12" style="vertical-align:-1px;margin-right:5px">${Ch.shape(a.g.shape, 6, 6, 4.5, a.g.color, '')}</svg><b>${esc(a.g.name)}</b> <span class="muted small">${a.M.n} ${WT[t].toLowerCase()}s</span></span></div>`).join('');
  acc.forEach((a, i) => paintMap($(`canvas[data-map="${i}"]`), a.M, mode));
  // difference A − B (orange frequency)
  const names = groups.map(g => g.name);
  if (!names.includes(state.maps.a)) state.maps.a = names[0] || '';
  if (!names.includes(state.maps.b) || state.maps.b === state.maps.a) state.maps.b = names.find(n => n !== state.maps.a) || '';
  $('#mA').innerHTML = names.map(n => `<option${n === state.maps.a ? ' selected' : ''}>${esc(n)}</option>`).join('');
  $('#mB').innerHTML = names.map(n => `<option${n === state.maps.b ? ' selected' : ''}>${esc(n)}</option>`).join('');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light' || document.documentElement.dataset.theme === 'dark';
  const dr = dark ? Ch.RAMPS.divergingDark : Ch.RAMPS.diverging;
  $('#diffRamp').style.background = `linear-gradient(90deg,${[0, .25, .5, .75, 1].map(x => 'rgb(' + dr(x).map(Math.round).join(',') + ')').join(',')})`;
  const cv = $('#diffCv'), A = acc.find(a => a.g.name === state.maps.a), B = acc.find(a => a.g.name === state.maps.b);
  const field = mode === 'eye' ? 'eye' : 'org';
  if (A && B && A.M.n && B.M.n && A.M.S === B.M.S) {
    const S = A.M.S; cv.width = S; cv.height = S;
    const g = cv.getContext('2d'), id = g.createImageData(S, S), d = id.data;
    let maxd = 0, sum = 0, cnt = 0;
    for (let i = 0; i < S * S; i++) {
      const pa = A.M.pres[i], pb = B.M.pres[i];
      if (pa < 0.5 * A.M.n || pb < 0.5 * B.M.n) continue;
      const v = A.M[field][i] / pa - B.M[field][i] / pb;
      const c = dr(0.5 + v / 2); d[4 * i] = c[0]; d[4 * i + 1] = c[1]; d[4 * i + 2] = c[2]; d[4 * i + 3] = 255;
      maxd = Math.max(maxd, Math.abs(v)); sum += Math.abs(v); cnt++;
    }
    g.putImageData(id, 0, 0);
    $('#diffNote').textContent = `${field === 'eye' ? 'Eyespot' : 'Orange'} frequency, ${esc(state.maps.a)} minus ${esc(state.maps.b)}, on the ${WT[t].toLowerCase()} pixels both groups share. Largest local difference ${fx(maxd * 100, 0)} percentage points; mean absolute difference ${fx(cnt ? sum / cnt * 100 : NaN, 1)}. With small samples, shapes of individual patches dominate — read it as a guide to where to look, then test traits.`;
  } else { cv.width = 1; cv.height = 1; $('#diffNote').textContent = 'Needs two groups with registered wings.'; }
  // thumbnails
  $('#thumbs').innerHTML = reg.map((it, i) => `<figure><canvas data-th="${i}"></canvas><figcaption>${esc(specLabel(it.sp).slice(0, 14))} ${esc(it.w.meas.label)}</figcaption></figure>`).join('');
  reg.forEach((it, i) => { const c = $(`canvas[data-th="${i}"]`); if (c) paintMap(c, accumulate([it]), mode); });
}

// ============================================================ METHOD
function renderMethod() {
  const S = state.settings;
  $('#methodBody').innerHTML = `
<h2>How the measurements are made</h2>
<p>Everything is computed in your browser from the scan; nothing is uploaded. Colours are converted to CIELAB (D65), so L* is lightness (0 black – 100 white), C* is chroma (colour saturation) and h is hue angle (≈ 70–80° for this orange).</p>
<h3>1 · Wings</h3>
<ul><li>The paper colour is the median of a thin border band. With normalisation on (current: ${S.whiteBalance ? 'on' : 'off'}), each colour channel is rescaled in linear RGB so the paper becomes neutral grey — this removes scanner casts and exposure drift between sessions.</li>
<li>Wing pixels differ from the paper by more than ΔE*ab ${S.bgDelta}. Holes are filled and specks removed; each remaining blob is one wing.</li>
<li>Labels come from the layout: the upper row is forewings, the lower row hindwings, left and right as seen in the image (you can override each). The wing base is the wing pixel nearest the centre of the layout (where the body was); wing length is base to the farthest point (the apex for forewings).</li>
<li>Area excludes the pale marginal fringe. Solidity (area / convex-hull area) drops with notches, tears and wear — a quick damage flag.</li></ul>
<h3>2 · Orange patches</h3>
<ul><li>A pixel is orange when C* ≥ ${S.orangeC}, L* ≥ ${S.orangeL} and hue is ${S.hueMin}–${S.hueMax}°; a 3 × 3 majority filter removes speckle.</li>
<li>Patches are connected orange regions larger than ${(S.minPatchFrac * 100).toFixed(2)} % of the wing. Veins split spots into cell-wise pieces; “Merge patches split by veins” joins pieces separated by veins thinner than about twice that many pixels. Counts depend on this choice; cover (%) and area do not.</li></ul>
<h3>3 · Eyespots</h3>
<ul><li>Candidate discs are compact regions darker than L* ${S.eyeDarkL} (after light smoothing, thin vein connections cut).</li>
<li>Candidates come from three darkness levels (L* ${S.eyeDarkL}, ${S.eyeDarkL - 3}, ${S.eyeDarkL - 6}), so a disc that touches dark ground is still separated from it.</li>
<li>From each candidate 36 radial transects are cast. The disc edge on a transect is where lightness crosses halfway between the disc and the wing’s mean orange; a transect counts only if coloured scales lie just outside that edge. The centre is refined by fitting a circle to the edge points.</li>
<li>A disc is kept when ≥ ${Math.round(S.eyeMinRays * 100)} % of transects find a ring, the edge radii are regular (median absolute deviation ≤ ${Math.round(S.eyeMaxSpread * 100)} % of the radius) and the ring has few interruptions — two gaps facing each other mean dark ground squeezed between two patches, not an eyespot.</li>
<li>Diameter = twice the median edge radius. Pupil = central pixels lighter than the disc by ≥ ${S.pupilDelta} L*. “Orange surround” = median distance to where orange ends along the transects (in Pararge this is the cell-bound patch around the eyespot).</li>
<li>Hand corrections: shift-click a missed eyespot to measure it with the same transects (on sides without a coloured ring the edge is taken halfway to the ground just outside); “Draw an eyespot” records a circle you place, for discs too faded or too embedded in dark ground to measure. Both are marked in the exports.</li>
<li>Never counted as eyespots: anything under ${(S.eyeMinDiam * 100).toFixed(1)} % of wing length. Small, round spots at least ${S.dotContrast} L* darker than the orange patch that fully encloses them (small gaps such as a crossing vein are closed first), ${(S.dotMinDiam * 100).toFixed(1)}–${(S.dotMaxDiam * 100).toFixed(1)} % of wing length, are reported separately as <b>reduced eyespots</b> (R1, R2…); smaller dark specks are ignored. Larger enclosed dark spots that fail the eyespot test are only <b>flagged</b> as possible eyespots (dashed ring) and never counted unless you shift-click them.</li>
<li>Eyespots are numbered top to bottom in the image. If a specimen has an eyespot missing, numbering shifts — check eyespot counts before comparing eyespot 1, 2 and 3 between groups.</li></ul>
<h3>4 · Colour and melanin</h3>
<ul><li>Orange colour = mean L*, a*, b* of patch pixels (C* and h from the mean a*, b*). Ground = all wing pixels that are neither orange nor eyespot (includes basal hair and veins).</li>
<li>Melanised area = share of wing pixels darker than L* ${S.darkL}. Basal / distal thirds use distance from the wing base, the part of the wing that matters most for basking and heat gain.</li>
<li>RGB from a flatbed scanner is a proxy for pigment: it is device-dependent, blind to UV, and hairs on the wing base raise lightness. Treat colour as a relative measure within one scanner set-up.</li></ul>
<h3>5 · Comparisons</h3>
<ul><li>On underside scans the butterfly lies turned over, so its left wings appear on the right of the image; marking a scan “Underside” relabels the wings accordingly, so left and right always mean the butterfly’s own sides. Scans of both surfaces of one butterfly are paired by specimen ID (and population).</li>
<li>Wear (1 fresh – 4 very worn), attack marks (per wing) and any numeric column of the specimen table (altitude, latitude, temperature, capture date as day of year) can be compared between groups or used as x in the regression panel, e.g. basal lightness against altitude for thermal melanism.</li>
<li>Record which surface each scan shows: upperside and underside patterns are not comparable, so compare one surface at a time (Surface filter in Populations; it applies to every comparison tab).</li>
<li>A wing marked “pattern and colour only” keeps its eyespots and colours but drops outline-based traits (length, area, shape, patch count and area, % orange, % melanised), which a notch or tear would bias.</li>
<li>Specimen values are the mean of left and right wings (excluded wings left out). Tests are exploratory: Welch’s t (two groups) or one-way ANOVA, with a permutation p (2,999 shuffles) that does not assume normality, and Benjamini–Hochberg q across traits.</li>
<li>Wing shape: the smoothed outline (fringe hairs removed) carries 60 semilandmarks, 30 evenly spaced from the wing base to the tip along one margin and 30 back along the other; right-hand wings in the image are mirrored. Base and tip are found automatically (base = point nearest the body position, tip = farthest point from it) and can be set by hand; the forewing apex is a reliable anchor, the hindwing “tip” (farthest point) is not on damaged wings — check it. Configurations are superimposed by generalised Procrustes analysis; a specimen's shape is the mean of its two sides. The between-group test permutes group labels on the sum of squared Procrustes distances of group means to the grand mean (R² = share of shape variance). Left–right shape asymmetry is the Procrustes distance between the two sides; compare it with re-scans of the same wings, since outline digitising error is of the same order.</li>
<li>Allometry: ln(trait) regressed on ln(wing size) per group (OLS slope with 95 % CI and a t-test against the isometric slope — 1 for a length on a length, 2 for an area on a length, 0 for proportions and colours — plus the SMA slope). An ANCOVA tests whether slopes differ between groups (group × size interaction) and, if they do not, whether groups differ at the same size, giving group means at the common mean size. “Correct for wing size” rescales each value to the mean size with the common within-group slope (Y* = Y · (X̄/X)<sup>b</sup>, Lleonart et al. 2000).</li>
<li>Asymmetry: signed L − R per specimen; directional asymmetry tested against zero; FA1 = mean |L − R|, FA2 = |L − R| relative to trait size.</li>
<li>Pattern maps register each wing by a similarity transform (centroid, centroid→base direction, √area), mirror right wings, then refine rotation, scale and position by maximising overlap of outline and orange with the mean of all wings (two passes). Maps average the presence of orange or eyespot per pixel.</li></ul>
<h3>Scanning protocol that makes this reliable</h3>
<ul><li>Same scanner, resolution (≥ 1200 dpi for eyespot and pupil detail), and settings for every specimen; turn off automatic colour/exposure correction, sharpening and descreening.</li>
<li>Put a grey card or colour chart and a mm scale on every scan. Save as PNG or high-quality JPEG; keep the dpi in the file.</li>
<li>Same layout every time: forewings above hindwings, bases toward the centre, dorsal side up. Scan the ventral side separately — it is a different pattern.</li>
<li>Re-scan 10–20 specimens on another day and re-analyse them: the repeatability (ICC) sets the floor for detectable asymmetry and population differences.</li></ul>
<h3>Taking the data further</h3>
<p>Export “Individuals (.csv)” and fit models that respect the design, for example in R:</p>
<pre id="rcode">library(lme4)
d &lt;- read.csv("wing-individuals.csv")
# trait ~ population, controlling for sex and body size; sites nested in regions if you have them
m &lt;- lm(HW_eyeMax_mm ~ population + sex + FW_length_mm, data = d)
anova(m)
# allometry: does eyespot size scale with wing size differently between populations?
summary(lm(log(HW_eyeMax_mm) ~ log(FW_length_mm) * population, data = d))
# standardised major axis slopes and tests for a common slope / isometry
library(smatr)
summary(sma(HW_eyeMax_mm ~ FW_length_mm * population, data = d, log = "xy"))
summary(sma(HW_eyeMax_mm ~ FW_length_mm, data = d, log = "xy", slope.test = 1))
# wing shape from "Wing outline coordinates (.csv)": sliding semilandmarks with geomorph
library(geomorph)
o  &lt;- read.csv("wing-outlines.csv"); o &lt;- o[o$type == "forewing" &amp; o$excluded == 0 &amp; o$pattern_only == 0, ]
xy &lt;- arrayspecs(as.matrix(o[, grep("^[xy][0-9]+$", names(o))]), p = 60, k = 2)
curves &lt;- define.sliders(c(1:31), nsliders = 29)          # base→tip margin; add the return arc likewise
gpa &lt;- gpagen(xy, curves = curves, ProcD = FALSE)
summary(procD.lm(coords ~ log(Csize) + population, data = geomorph.data.frame(gpa, population = o$population)))</pre>
<button type="button" class="btn small" id="copyR">Copy R code</button>`;
  $('#copyR').onclick = async () => { try { await navigator.clipboard.writeText($('#rcode').textContent); toast('R code copied.'); } catch (e) { toast('Copy blocked — select the text instead.'); } };
}

// ============================================================ EXPORT / IMPORT
const csvCell = v => { if (v == null || (typeof v === 'number' && !isFinite(v))) return ''; const s = typeof v === 'number' ? String(+v.toFixed(5)) : String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (head, rows) => [head.join(',')].concat(rows.map(r => r.map(csvCell).join(','))).join('\n') + '\n';
function colName(t, k, mode) { const T = TRAIT[t + '.' + k], u = T.u === 'L' ? '_' + mode : T.u === 'A' ? '_' + mode + '2' : T.u === '%' ? '_pct' : T.u === '°' ? '_deg' : ''; return (t === 'F' ? 'FW_' : 'HW_') + k + u; }
function csvIndividuals() {
  const mode = unitMode(), list = state.specs.filter(s => s.res && s.res.wings.some(w => !w.meas.excluded)); // every specimen, whatever the surface filter
  const head = ['specimen', 'file', 'population', 'sex', 'surface', 'notes', 'units', 'px_per_mm', 'calibration', 'wings_used'];
  for (const t of ['F', 'H']) for (const b of BASE) head.push(colName(t, b.k, mode));
  for (const t of ['F', 'H']) for (const k of FA_KEYS) head.push(colName(t, k, mode).replace(/^(FW|HW)_/, '$1_LminusR_'));
  const cn = covNames(); head.push('wear', 'attack_marked_wings', ...cn);
  const rows = list.map(sp => {
    const v = indiv(sp, mode), s = sides(sp, mode);
    const used = sp.res.wings.filter(w => !w.meas.excluded).map(w => w.meas.label + (isDamaged(sp, w.meas) ? '(pattern only)' : '')).join(' ');
    const r = [specLabel(sp), sp.name, sp.pop, sp.sex, SURF[sp.surface || ''], sp.notes, mode, pxPerMm(sp) ? pxPerMm(sp) / (sp.scale || 1) : '', calSource(sp), used];
    for (const t of ['F', 'H']) for (const b of BASE) r.push(v[t + '.' + b.k]);
    for (const t of ['F', 'H']) for (const k of FA_KEYS) { const L = s[t].L && s[t].L[k], R = s[t].R && s[t].R[k]; r.push(fin(L) && fin(R) ? L - R : NaN); }
    r.push(sp.wear || '', attackCount(sp), ...cn.map(c => (sp.cov && fin(sp.cov[c]) ? sp.cov[c] : '')));
    return r;
  });
  return toCsv(head, rows);
}
function csvWings() {
  const mode = unitMode();
  const head = ['specimen', 'file', 'population', 'sex', 'surface', 'wing', 'side', 'type', 'excluded', 'pattern_only', 'attack_mark', 'units'].concat(BASE.map(b => colName('F', b.k, mode).replace(/^FW_/, '')));
  for (let i = 1; i <= 10; i++) head.push('profile_L_' + i); for (let i = 1; i <= 10; i++) head.push('profile_orange_' + i);
  const rows = [];
  for (const sp of state.specs) if (sp.res) for (const w of sp.res.wings) {
    const t = wingTraits(w, sp, mode), m = w.meas;
    rows.push([specLabel(sp), sp.name, sp.pop, sp.sex, SURF[sp.surface || ''], m.label, m.side, m.type === 'F' ? 'forewing' : 'hindwing', m.excluded ? 1 : 0, isDamaged(sp, m) ? 1 : 0, sp.manual.attack && sp.manual.attack[m.order] ? 1 : 0, mode].concat(BASE.map(b => t[b.k]), m.profile.L, m.profile.orange));
  }
  return toCsv(head, rows);
}
function csvElements() {
  const mode = unitMode(), u = mode, u2 = mode + '2';
  const head = ['specimen', 'population', 'sex', 'surface', 'wing', 'element', 'id', 'excluded', 'added_by_hand', 'area_' + u2, 'diameter_' + u, 'pupil_diameter_' + u, 'surround_diameter_' + u, 'ring_closure', 'dist_from_base_rel', 'x_px', 'y_px', 'L', 'a', 'b', 'C', 'h_deg'];
  const rows = [];
  for (const sp of state.specs) if (sp.res) {
    const k = lenK(sp, mode), s = sp.scale || 1;
    for (const w of sp.res.wings) {
      for (const e of w.eyespots) rows.push([specLabel(sp), sp.pop, sp.sex, SURF[sp.surface || ''], w.meas.label, 'eyespot', e.id, e.excluded ? 1 : 0, e.drawn ? 'drawn' : e.manual ? 1 : 0, e.areaPx * k * k, e.diamPx * k, e.pupilDiamPx * k, e.ringDiamPx * k, e.ringClosure, e.dist, e.cx / s, e.cy / s, e.discL, '', '', '', '']);
      for (const d of w.dots || []) rows.push([specLabel(sp), sp.pop, sp.sex, SURF[sp.surface || ''], w.meas.label, 'reduced_eyespot', d.id, d.excluded ? 1 : 0, 0, d.areaPx * k * k, d.diamPx * k, '', '', '', '', d.cx / s, d.cy / s, d.L, '', '', '', '']);
      for (const c of w.checks || []) rows.push([specLabel(sp), sp.pop, sp.sex, SURF[sp.surface || ''], w.meas.label, 'possible_eyespot_unconfirmed', '', 0, 0, c.areaPx * k * k, c.diamPx * k, '', '', '', '', c.cx / s, c.cy / s, c.L, '', '', '', '']);
      for (const p of w.patches) { const C = Math.hypot(p.a, p.b); let hh = Math.atan2(p.b, p.a) * 180 / Math.PI; if (hh < 0) hh += 360; rows.push([specLabel(sp), sp.pop, sp.sex, SURF[sp.surface || ''], w.meas.label, p.hasEyespot ? 'patch_eyespot_surround' : 'patch', p.id, p.excluded ? 1 : 0, 0, p.areaPx * k * k, '', '', '', '', p.dist, p.cx / s, p.cy / s, p.L, p.a, p.b, C, hh]); }
    }
  }
  return toCsv(head, rows);
}
function projectJson() {
  return JSON.stringify({
    app: 'wing-pattern-lab', version: 1, saved: new Date().toString(), settings: state.settings,
    specimens: state.specs.map(sp => ({ id: sp.id, name: sp.name, label: sp.label, pop: sp.pop, sex: sp.sex, surface: sp.surface || '', dpiOne: sp.dpiOne || '', wear: sp.wear || '', cov: sp.cov || {}, notes: sp.notes, dpi: sp.dpi, dpiSrc: sp.dpiSrc, dpiRaw: sp.dpiRaw, ppmmManual: sp.ppmmManual, manual: sp.manual, scale: sp.scale, origW: sp.origW, origH: sp.origH, thumb: sp.thumb, key: sp.key,
      res: sp.res ? { warnings: sp.res.warnings, bg: sp.res.bg, W: sp.res.W, H: sp.res.H, wings: sp.res.wings.map(w => ({ meas: w.meas, patches: w.patches, eyespots: w.eyespots, dots: w.dots, checks: w.checks, outline: w.outline })) } : null }))
  });
}
function loadProject(text) {
  let j; try { j = JSON.parse(text); } catch (e) { toast('That file is not valid JSON.'); return; }
  if (!j || j.app !== 'wing-pattern-lab' || !Array.isArray(j.specimens)) { toast('Not a Wing Pattern Lab project file.'); return; }
  Object.assign(state.settings, DEFAULTS, j.settings || {});
  let added = 0;
  for (const s of j.specimens) {
    if (state.specs.some(x => x.id === s.id)) continue;
    const res = s.res ? { warnings: s.res.warnings || [], bg: s.res.bg || [0, 0, 0], W: s.res.W, H: s.res.H, wings: (s.res.wings || []).map(w => Object.assign({ aligned: null }, w)) } : null;
    state.specs.push({ id: String(s.id), name: String(s.name || 'scan'), label: String(s.label || s.name || ''), pop: String(s.pop || ''), sex: s.sex === 'F' || s.sex === 'M' ? s.sex : '', surface: s.surface === 'D' || s.surface === 'V' ? s.surface : '', dpiOne: fin(+s.dpiOne) && +s.dpiOne > 0 ? +s.dpiOne : '', wear: +s.wear >= 1 && +s.wear <= 4 ? +s.wear : '', cov: s.cov && typeof s.cov === 'object' ? Object.fromEntries(Object.entries(s.cov).filter(([k, v]) => typeof v === 'number' && isFinite(v)).map(([k, v]) => [String(k), v])) : {}, notes: String(s.notes || ''),
      dpi: fin(s.dpi) ? s.dpi : null, dpiSrc: String(s.dpiSrc || ''), dpiRaw: fin(s.dpiRaw) ? s.dpiRaw : null, ppmmManual: fin(s.ppmmManual) ? s.ppmmManual : null,
      manual: s.manual && Array.isArray(s.manual.points) ? s.manual : { points: [], labels: {}, wingExcluded: {} }, scale: fin(s.scale) ? s.scale : 1, origW: s.origW, origH: s.origH,
      thumb: typeof s.thumb === 'string' && s.thumb.startsWith('data:image/') ? s.thumb : null, key: s.key, res, status: 'noimage', file: null });
    added++;
  }
  if (!state.cur && state.specs.length) state.cur = state.specs[0].id;
  renderSliders(); renderAll();
  toast(`Opened ${added} specimen${added === 1 ? '' : 's'}. Drop the matching scans to view them and refresh pattern maps.`, 5000);
}
function applyMeta(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return 'Paste a header row and at least one data row.';
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const split = l => { const out = []; let cur0 = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur0); cur0 = ''; } else cur0 += ch; } out.push(cur0); return out.map(s => s.trim()); };
  const head = split(lines[0]).map(h => h.toLowerCase());
  const ci = names => head.findIndex(h => names.includes(h));
  const iF = ci(['file', 'filename', 'file_name', 'image', 'name']), iP = ci(['population', 'pop', 'site', 'group']), iS = ci(['sex']), iI = ci(['id', 'specimen', 'specimen_id']), iU = ci(['surface', 'side', 'view']), iD = ci(['dpi', 'resolution']), iW = ci(['wear']);
  if (iF < 0) return 'No “file” column found.';
  const used = [iF, iP, iS, iI, iU, iD, iW].filter(j => j >= 0), covNames = new Set(); let requeue = false;
  const norm = s => s.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  let n = 0;
  for (const l of lines.slice(1)) {
    const c = split(l), key = norm(c[iF] || ''); if (!key) continue;
    const sp = state.specs.find(s => norm(s.name) === key); if (!sp) continue;
    if (iP >= 0) sp.pop = c[iP] || '';
    if (iS >= 0) { const v = (c[iS] || '').toUpperCase(); sp.sex = v.startsWith('F') || v === '♀' ? 'F' : v.startsWith('M') || v === '♂' ? 'M' : ''; }
    if (iI >= 0 && c[iI]) sp.label = c[iI];
    if (iU >= 0) { const v = (c[iU] || '').toLowerCase(), nv = /^(d|dors|up)/.test(v) ? 'D' : /^(v|vent|un)/.test(v) ? 'V' : '';
      if (nv !== (sp.surface || '') && sp.file && sp.res) { sp.status = 'queued'; requeue = true; } sp.surface = nv; }
    if (iD >= 0 && +c[iD] > 0) sp.dpiOne = +c[iD];
    if (iW >= 0 && +c[iW] >= 1 && +c[iW] <= 4) sp.wear = +c[iW];
    sp.cov = sp.cov || {};
    head.forEach((hd, j) => {
      if (used.includes(j) || !hd) return;
      const raw = (c[j] || '').trim(); let v = raw === '' ? NaN : +raw;
      const dm = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/); // dates → day of year
      if (dm) { const d0 = Date.UTC(+dm[1], 0, 1), d1 = Date.UTC(+dm[1], +dm[2] - 1, +dm[3]); v = Math.round((d1 - d0) / 864e5) + 1; }
      if (isFinite(v)) { sp.cov[hd] = v; covNames.add(hd); }
    });
    n++;
  }
  if (requeue) runQueue();
  renderAll();
  return `Updated ${n} of ${lines.length - 1} rows.` + (covNames.size ? ` Covariates: ${Array.from(covNames).join(', ')} (available as x in the regression panel).` : '');
}
async function exportPng() {
  const h = state.heavy, sp = cur(); if (!h || !sp || h.id !== sp.id) { toast('Select an analysed specimen first.'); return; }
  const src = overlayCanvas(state.overlay), c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const g = c.getContext('2d'); g.drawImage(src, 0, 0);
  g.font = `600 ${Math.max(14, Math.round(src.width / 90))}px "IBM Plex Sans", system-ui, sans-serif`;
  for (const w of h.an.wings) {
    const m = w.meas, l = w.local; g.fillStyle = 'rgba(20,16,12,.8)'; g.fillRect(l.x0 + 4, l.y0 + 4, g.measureText(m.label).width + 12, src.width / 60 + 8);
    g.fillStyle = '#fff'; g.fillText(m.label, l.x0 + 10, l.y0 + src.width / 60 + 4);
    for (const e of w.eyespots) { g.strokeStyle = e.excluded ? '#999' : '#41c4e2'; g.lineWidth = 2; g.beginPath(); g.arc(e.cx, e.cy, e.diamPx / 2, 0, 7); g.stroke(); }
  }
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  saveFile(`${specLabel(sp).replace(/[^\w.-]+/g, '_')}-${state.overlay}.png`, blob);
}

// ============================================================ RENDER / EVENTS
function renderView() {
  if (state.view === 'specimen') renderSpecimen();
  else if (state.view === 'populations') renderPopulations();
  else if (state.view === 'asymmetry') renderAsymmetry();
  else if (state.view === 'maps') renderMaps();
  else if (state.view === 'method') renderMethod();
}
function renderAll() { renderList(); renderView(); updateStale(); }
function showView(v) {
  if (!['specimen', 'populations', 'asymmetry', 'maps', 'method'].includes(v)) v = 'specimen';
  state.view = v;
  $$('.tab').forEach(t => t.setAttribute('aria-selected', t.dataset.v === v));
  $$('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  renderView();
}
async function selectSpec(id) {
  if (state.cur === id && state.heavy && state.heavy.id === id) return;
  state.cur = id; state.selWing = 0; V.zoom = 1; V.cx = 0.5; V.cy = 0.5; V.hover = null; endMeasure(); endDraw(); endAnchor();
  const sp = cur(); renderAll();
  if (sp && sp.file && sp.status !== 'queued' && sp.status !== 'running' && (!state.heavy || state.heavy.id !== id)) {
    $('#viewer').classList.add('loading');
    await analyseSpec(sp, true);
    $('#viewer').classList.remove('loading');
    renderAll();
  }
}
function bind() {
  $('#addBtn').onclick = () => $('#fileIn').click();
  $('#fileIn').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); drop.classList.add('over'); } }));
  ['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { if (t === 'dragleave' && e.relatedTarget) return; drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); const f = Array.from(e.dataTransfer.files); const js = f.find(x => /\.json$/i.test(x.name)); if (js) js.text().then(loadProject); const im = f.filter(x => !/\.json$/i.test(x.name)); if (im.length) addFiles(im); });
  $('#specList').addEventListener('click', e => { const b = e.target.closest('.spec'); if (b) selectSpec(b.dataset.id); });
  $$('.tab').forEach(t => t.onclick = () => { location.hash = t.dataset.v; showView(t.dataset.v); });
  window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
  // metadata inputs
  $('#mId').oninput = e => { const sp = cur(); if (sp) { sp.label = e.target.value; renderList(); } };
  $('#mPop').oninput = e => { const sp = cur(); if (sp) { sp.pop = e.target.value; renderList(); } };
  $('#mSex').onchange = e => { const sp = cur(); if (sp) { sp.sex = e.target.value; renderList(); } };
  $('#mSurf').onchange = e => { const sp = cur(); if (sp) { sp.surface = e.target.value; renderList(); rerunCurrent(2); toast(sp.surface === 'V' ? 'Underside: wings relabelled — the butterfly’s left wings are on the right of the image.' : 'Surface saved.'); } };
  $('#mWear').onchange = e => { const sp = cur(); if (sp) { sp.wear = +e.target.value || ''; renderList(); } };
  $('#dpiOne').onchange = e => { const sp = cur(); if (sp) { sp.dpiOne = +e.target.value > 0 ? +e.target.value : ''; renderAll(); } };
  $('#cSurf').onchange = e => { state.cmp.surface = e.target.value; renderView(); };
  $('#mNotes').oninput = e => { const sp = cur(); if (sp) sp.notes = e.target.value; };
  $('#rmSpec').onclick = () => {
    const sp = cur(); if (!sp) return;
    const i = state.specs.indexOf(sp);
    state.specs.splice(i, 1);
    if (state.heavy && state.heavy.id === sp.id) state.heavy = null;
    const next = state.specs[Math.min(i, state.specs.length - 1)];
    state.cur = null;
    if (next) selectSpec(next.id); else renderAll();
    toast(`Removed ${specLabel(sp)}.`, 7000, { label: 'Undo', fn: () => { state.specs.splice(Math.min(i, state.specs.length), 0, sp); selectSpec(sp.id); } });
  };
  $('#dpiIn').onchange = e => { state.settings.dpi = e.target.value; renderAll(); };
  // wing cards
  $('#wingCards').addEventListener('click', e => {
    const ua = e.target.closest('[data-unanchor]');
    if (ua) { const sp = cur(); if (sp && sp.manual.anchors) { delete sp.manual.anchors[ua.dataset.unanchor]; rerunCurrent(2); } return; }
    if (e.target.closest('select,input,label')) return;
    const a = e.target.closest('.wing'); if (!a) return; state.selWing = +a.dataset.wi; renderSpecimen();
  });
  $('#wingCards').addEventListener('change', e => {
    const sp = cur(); if (!sp) return;
    if (e.target.dataset.attack != null) { sp.manual.attack = sp.manual.attack || {}; sp.manual.attack[e.target.dataset.attack] = e.target.checked; renderList(); return; }
    if (e.target.dataset.use != null) {
      const o = e.target.dataset.use, v = e.target.value;
      sp.manual.wingDamaged = sp.manual.wingDamaged || {};
      sp.manual.wingExcluded[o] = v === 'none'; sp.manual.wingDamaged[o] = v === 'pattern';
      rerunCurrent(2);
    }
    if (e.target.dataset.relabel != null) { const v = e.target.value; if (v === 'auto') delete sp.manual.labels[e.target.dataset.relabel]; else sp.manual.labels[e.target.dataset.relabel] = v; rerunCurrent(2); }
  });
  $('#elTable').addEventListener('change', e => {
    const tg = e.target.dataset.toggle; if (!tg || !state.heavy) return;
    const [kind, id] = tg.split(':'), w = state.heavy.an.wings[state.selWing]; if (!w) return;
    const el = kind === 'eye' ? w.eyespots[+id - 1] : kind === 'dot' ? w.dots[+id - 1] : w.patches[+id - 1]; if (!el) return;
    const X = kind === 'patch' ? el.ix : el.cx, Y = kind === 'patch' ? el.iy : el.cy;
    toggleElement(w, el, kind, X + 0.5, Y + 0.5);
  });
  $('#elTable').addEventListener('pointerover', e => {
    const tr = e.target.closest('tr[data-el]'); if (!tr || !state.heavy) return;
    const w = state.heavy.an.wings[state.selWing]; if (!w) return;
    const kd = tr.dataset.el, el = kd === 'eye' ? w.eyespots[+tr.dataset.id - 1] : kd === 'dot' ? w.dots[+tr.dataset.id - 1] : w.patches[+tr.dataset.id - 1];
    V.hover = el ? { el, kind: kd === 'patch' ? 'patch' : 'eye' } : null; drawViewer();
  });
  $('#sliders').addEventListener('input', e => { if (e.target.dataset.k) onSlider(e.target); });
  $('#applyAll').onclick = () => {
    const key = settingsKey(); let n = 0;
    for (const sp of state.specs) if (sp.file && sp.key !== key) { sp.status = 'queued'; n++; }
    if (!n) { toast('Every specimen already uses these settings.'); return; }
    toast(`Re-analysing ${n} specimen${n === 1 ? '' : 's'}…`); renderList(); runQueue();
  };
  $('#resetSet').onclick = () => { const dpi = state.settings.dpi; Object.assign(state.settings, DEFAULTS, { dpi }); renderSliders(); rerunCurrent(0); };
  // populations
  $('#cTrait').onchange = e => { state.cmp.trait = e.target.value; renderPopulations(); };
  $('#cBy').onchange = e => { state.cmp.by = e.target.value; renderPopulations(); };
  $('#aX').onchange = e => { state.cmp.x = e.target.value; if (state.cmp.y === state.cmp.x) state.cmp.y = 'H.eyeMax'; renderPopulations(); };
  $('#aY').onchange = e => { state.cmp.y = e.target.value; renderPopulations(); };
  $('#aScale').onchange = e => { state.cmp.scale = e.target.value; renderPopulations(); };
  $('#cSize').onchange = e => { state.cmp.sizeCorr = e.target.checked; renderPopulations(); };
  $('#traitTable').addEventListener('click', e => { const tr = e.target.closest('tr[data-trait]'); if (tr) { state.cmp.trait = tr.dataset.trait; renderPopulations(); $('#popMain').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  $$('#shWing button').forEach(b => b.onclick = () => { state.shape.wing = b.dataset.w; renderPopulations(); });
  $('#shExag').oninput = e => { state.shape.exag = +e.target.value; $('#shExagOut').textContent = '×' + e.target.value; renderPopulations(); };
  $('#aTrait').onchange = e => { state.asym.trait = e.target.value; renderAsymmetry(); };
  $$('#mWing button').forEach(b => b.onclick = () => { state.maps.wing = b.dataset.w; renderMaps(); });
  $('#mMode').onchange = e => { state.maps.mode = e.target.value; renderMaps(); };
  $('#mA').onchange = e => { state.maps.a = e.target.value; renderMaps(); };
  $('#mB').onchange = e => { state.maps.b = e.target.value; renderMaps(); };
  // menus
  document.addEventListener('click', e => { $$('details.menu[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; }); });
  $$('.menu-pop button').forEach(b => b.onclick = async () => {
    b.closest('details').open = false;
    const a = b.dataset.act, stamp = new Date().toLocaleDateString('en-CA');
    if (a === 'save-json') saveFile(`wing-project-${stamp}.json`, projectJson());
    if (a === 'open-json') $('#projIn').click();
    if (a === 'meta') { $('#metaMsg').textContent = ''; $('#metaDlg').showModal(); }
    if (a === 'clear') { if (!state.specs.length) return; state.specs = []; state.cur = null; state.heavy = null; renderAll(); toast('All specimens removed.'); }
    if (a === 'csv-ind') saveFile(`wing-individuals-${stamp}.csv`, csvIndividuals());
    if (a === 'csv-wing') saveFile(`wing-wings-${stamp}.csv`, csvWings());
    if (a === 'csv-el') saveFile(`wing-elements-${stamp}.csv`, csvElements());
    if (a === 'csv-shape') saveFile(`wing-outlines-${stamp}.csv`, csvShape());
    if (a === 'png') exportPng();
    if (a === 'copy-ind') { try { await navigator.clipboard.writeText(csvIndividuals()); toast('Individuals table copied — paste it into a spreadsheet.'); } catch (e) { toast('Copy was blocked by the browser.'); } }
  });
  $('#projIn').onchange = e => { const f = e.target.files[0]; if (f) f.text().then(loadProject); e.target.value = ''; };
  $('#metaApply').onclick = () => { $('#metaMsg').textContent = applyMeta($('#metaText').value); };
  $('#popFromName').onchange = e => { if (e.target.checked) { let n = 0; for (const sp of state.specs) if (!sp.pop) { const p = popFromName(sp.name); if (p) { sp.pop = p; n++; } } if (n) { toast(`Set population for ${n} specimen${n === 1 ? '' : 's'} from file names.`); renderAll(); } } };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderView());
  new MutationObserver(() => renderView()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

// ------------------------------------------------------------------- start
async function loadExample() {
  try {
    const r = await fetch('example.jpg'); if (!r.ok) return;
    const b = await r.blob();
    const f = new File([b], 'example-speckled-wood.jpg', { type: 'image/jpeg' });
    const d = await readDpi(f);
    const sp = { id: uid(), name: f.name, file: f, label: 'Example scan', pop: '', sex: '', notes: 'bundled example', dpi: d && d.dpi >= 150 ? d.dpi : null, dpiSrc: d ? d.src : '', dpiRaw: d ? d.dpi : null, ppmmManual: null,
      manual: { points: [], labels: {}, wingExcluded: {} }, res: null, status: 'queued', scale: 1, thumb: null };
    if (state.specs.length) return;
    state.specs.push(sp); state.cur = sp.id; renderAll(); await runQueue();
  } catch (e) { /* no example available */ }
}
setupViewer(); bind(); renderSliders(); renderLegend(); renderMethod();
showView(location.hash.slice(1) || 'specimen');
window.WPL = { state, readDpi, addFiles, selectSpec, csvIndividuals, csvWings, csvElements, projectJson, loadProject, applyMeta, runQueue, showView };
loadExample();
}
