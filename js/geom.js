/* =============================================================
   geom.js — turns the INPUT data of a sheet into the whole profile
   sheet: level axis, ground line, pipe invert line, the value table,
   station masts and utility call-outs.  The "Revised Drawing" block
   of the old drawing is gone — the table *is* the revision.
   ============================================================= */
window.GEOM = (function () {
  'use strict';
  const A = window.APP, SEED = window.PROFILE_SEED;

  const FONT = 1;                 // ArialMT (index into DATA.fonts)
  const K = (s) => String(s);
  const C = { black: '#000000', grey: '#808080', blue: '#0000ff' };

  /* the area we rebuild completely (everything else stays as in the PDF) */
  const REGEN = [44, 44, 1002, 802];

  const f3 = v => (v === null || v === undefined || v === '' || isNaN(v)) ? '' : (+v).toFixed(3);
  const f1 = v => (v === null || v === undefined || v === '' || isNaN(v)) ? '' : (+v).toFixed(1);

  function num(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).trim().replace(',', '.');
    if (!s) return null;
    const n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  function depthOf(r) {
    const d = num(r.depth);
    if (d !== null) return d;
    const gl = num(r.gl), inv = num(r.inv);
    return (gl !== null && inv !== null) ? gl - inv : null;
  }
  function diaMM(s) {
    const m = /(\d+)/.exec(String(s || ''));
    return m ? +m[1] : 1200;
  }
  function slopeOf(r, next) {
    const s = num(r.slope);
    if (s !== null) return s;
    const L = num(r.len);
    const a = num(r.inv), b = next ? num(next.inv) : null;
    if (L && a !== null && b !== null) return (a - b) / L * 1000;
    return null;
  }

  /* ------------------------------------------------------------ main */
  function build(pidx) {
    const page = A.DATA.pages[pidx];
    if (page.sheet === null) return null;
    if (A.state.doc && A.state.doc.useGenerator === false) return null;
    const seed = SEED[page.sheet];
    const sheet = A.getSheetData(page.sheet);
    if (!seed || !sheet || !sheet.stations || !sheet.stations.length) return null;

    const draw = {};                       // pen -> [flat polylines]
    const text = [];
    const pen = (k, pts) => { (draw[k] = draw[k] || []).push(pts); };
    const LINE = (k, x1, y1, x2, y2) => { if (ok(x1, y1) && ok(x2, y2)) pen(k, [x1, y1, x2, y2]); };
    const ok = (x, y) => isFinite(x) && isFinite(y);
    const txt = (x, y, s, o) => {
      if (!ok(x, y) || s === '' || s === null || s === undefined) return;
      o = o || {};
      text.push({ x: x, y: y, text: K(s), size: o.size || 8.28, rot: o.rot || 0,
        font: FONT, color: o.color || C.black, align: o.align || 'left',
        weight: o.weight || 'normal' });
    };
    const cell = (x, y, s, o) => txt(x, y, s, Object.assign({ align: 'center' }, o || {}));
    const vcell = (x, y, s, o) => txt(x, y, s, Object.assign({ rot: -90, align: 'left' }, o || {}));

    const sts = seed.stations.slice();
    /* extra stations typed in by the user get the next free WB number */
    for (let i = sts.length; i < 40; i++) {
      const prev = sts[i - 1];
      if (!prev) break;
      sts.push({ no: prev.no + 1, x: prev.x + 60 });
    }
    const stNo = i => (sts[i] ? sts[i].no : i + 1);
    const stIdx = no => { const k = sts.findIndex(s => s.no === no); return k < 0 ? 0 : k; };
    const rows = sheet.rows;
    const ry = seed.rows || {};
    const bx0 = seed.box[0], by0 = seed.box[1], bx1 = seed.box[2];

    /* ------------------------------------------------ level range + scale */
    const pool = [];
    rows.forEach(r => {
      const gl = num(r.gl), inv = num(r.inv), d = depthOf(r);
      if (gl !== null) pool.push(gl);
      if (inv !== null) pool.push(inv);
      if (d !== null && inv !== null) pool.push(inv);
    });
    const ticks = niceTicks(pool.length ? pool : [1, 8]);
    const vmin = ticks[0], vmax = ticks[ticks.length - 1];

    /* ------------------------------------------------ layout */
    const tblX0 = Math.round(bx0) + 74;     // room for the row titles on the left
    const tblX1 = Math.round(bx1);
    const plotTop = Math.round(by0) - ((sheet.utils || []).some(u => u.type === 'label') ? 96 : 78);
    const plotBottom = Math.round((ry.gl || by0 + 300) - 44);
    const plotLeft = tblX0 + 48, plotRight = tblX1;   // first station line clears the row titles

    const yFor = v => plotTop + (vmax - v) / (vmax - vmin || 1) * (plotBottom - plotTop);

    /* x positions: proportional to the pipe lengths (chainage), but every
       station keeps a minimum column width so the table stays readable      */
    const chain = [];
    let acc = 0;
    rows.forEach((r, i) => { chain.push(acc); acc += (num(r.len) || 0); });
    const totalM = acc || (rows.length - 1) || 1;
    const avail = plotRight - plotLeft;
    let gapsPx = [];
    for (let i = 1; i < rows.length; i++) {
      gapsPx.push(Math.max(52, (chain[i] - chain[i - 1]) / totalM * avail));
    }
    let sumGap = gapsPx.reduce((a, b) => a + b, 0) || 1;
    const k = avail / sumGap;
    const cols = [plotLeft];
    gapsPx.forEach(g => cols.push(cols[cols.length - 1] + g * k));

    /* ------------------------------------------------ axis + grid */
    ticks.forEach(v => {
      const y = yFor(v);
      LINE('grid', plotLeft - 18, y, plotRight, y);
      txt(plotLeft - 24, y + 3, v.toFixed(3), { size: 8.8, align: 'right' });
    });
    /* station vertical grid lines */
    cols.forEach(x => LINE('gridV', x, plotTop, x, plotBottom));
    /* level axis bar + scale symbol */
    LINE('frame', plotLeft - 12, yFor(vmax), plotLeft - 12, yFor(vmin));
    txt(plotLeft - 24, plotTop - 26, 'Level (m)', { size: 9.5, align: 'right' });
    /* scale symbol, tucked under the level axis (nothing else lives there) */
    const scY = plotTop + 52, scX = Math.max(REGEN[0] + 6, plotLeft - 176);
    LINE('frame', scX, scY, scX + 32, scY);
    txt(scX, scY + 11, 'H 1:1000', { size: 8 });
    LINE('frame', scX + 16, scY - 20, scX + 16, scY);
    txt(scX, scY - 24, 'V 1:100', { size: 8 });

    /* ------------------------------------------------ ground + pipe */
    const glPts = [], invPts = [];
    rows.forEach((r, i) => {
      const x = cols[i];
      const gl = num(r.gl), inv = num(r.inv);
      if (gl !== null) glPts.push([x, yFor(gl)]);
      if (inv !== null) invPts.push([x, yFor(inv)]);
    });
    const poly = (k, pts) => {
      for (let i = 1; i < pts.length; i++) LINE(k, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    };
    poly('frame', glPts);
    /* ground hatching (small ticks above the line, like the source drawing) */
    for (let i = 1; i < glPts.length; i++) {
      const [xa, ya] = glPts[i - 1], [xb, yb] = glPts[i];
      const n = Math.max(2, Math.round(Math.abs(xb - xa) / 14));
      for (let t = 1; t < n; t++) {
        const x = xa + (xb - xa) * t / n, y = ya + (yb - ya) * t / n;
        LINE('gridV', x, y, x + 3.5, y - 3.5);
        LINE('gridV', x + 3.5, y - 3.5, x + 5, y);
      }
    }
    if (invPts.length > 1) {
      poly('red', invPts);
      /* pipe band: bottom line offset by the diameter */
      const dia = diaMM(rows[0].dia) / 1000;
      const dy = Math.abs(yFor(0) - yFor(1)) * dia;
      poly('red', invPts.map(p => [p[0], p[1] - dy]));
    }

    /* ------------------------------------------------ station masts */
    const labelY = plotTop - 14;
    let lastInv = -1e9;
    rows.forEach((r, i) => {
      const st = sts[i];
      const x = cols[i];
      const gl = num(r.gl);
      txt(x - 7, labelY - (i % 2 ? 11 : 0), 'WB-' + stNo(i), { size: 8.28 });
      LINE('frame', x, labelY + 4, x, gl !== null ? yFor(gl) : plotBottom);
      const inv = num(r.inv);
      if (inv !== null) {
        /* keep the invert tags from colliding when columns are narrow */
        const w = 8.28 * 0.52 * f3(inv).length, yv = yFor(inv) - 7;
        let left = (i === 0) ? x + 4 : x - w / 2;
        if (left < lastInv + 5) left = lastInv + 5;
        txt(left, yv, f3(inv), { size: 8.28 });
        lastInv = left + w;
      }
    });

    /* ------------------------------------------------ utilities */
    const spanM = totalM;
    const pxPerM = avail / spanM;
    const labRows = [];
    const hasLabels = (sheet.utils || []).some(u => u.type === 'label');
    /* stubs that share a station get spread sideways so the labels stay apart */
    const seenAt = {};
    let rightStack = 0;
    (sheet.utils || []).forEach((u, idx) => {
      const key = String(u.station) + '|' + (u.type === 'label' ? 'L' : 'C');
      const k2 = String(u.station);
      seenAt[k2] = (seenAt[k2] || 0) + (u.type === 'label' ? 0 : 1);
      const uidx = seenAt[k2] - 1;
      void key;
      const i = Math.max(0, stIdx(Number(u.station)));
      let x = cols[i] + (num(u.off) || 0) * pxPerM + (u.type === 'label' ? 0 : uidx * 17);
      /* never leave the plot: stack call-outs that would fall outside */
      const lim = plotRight - 16;
      if (x > lim) { x = Math.max(plotLeft + 6, lim - rightStack * 17); rightStack++; }
      if (x < plotLeft + 6) x = plotLeft + 6;
      if (!ok(x, labelY)) return;
      if (u.type === 'label') {
        labRows.push({ x: x, text: u.text });
        return;
      }
      const lvl = num(u.level);
      /* ground level at that station (for the stub's top) */
      const gi2 = stIdx(Number(u.station));
      const glv = gi2 >= 0 ? num(rows[gi2].gl) : null;
      const yTop = glv !== null ? yFor(glv) : plotTop;
      const yBot = lvl !== null ? yFor(lvl) : yTop + 46;
      LINE('frame', x, yTop, x, yBot);
      vcell(x + 9, yBot, ' ' + u.text, { size: 8.28 });
      if (lvl !== null) {
        pen('frame', [x, yBot, x + 4, yBot + 7, x - 4, yBot + 7, x, yBot]);
        txt(x + 8, yBot - 4, f3(lvl), { size: 8.28 });
      }
    });
    labRows.forEach((l, i) => txt(l.x, labelY - 36 - (i % 3) * 11, l.text, { size: 9.2, align: 'center' }));

    /* ------------------------------------------------ value table */
    const bounds = cols.slice();
    const TITLE = 10.6, VAL = 8.28, ROT = 7.8;
    const slopeTxt = (r, i) => {
      const sl = slopeOf(r, rows[i + 1]);
      return sl === null ? '' : (sl >= 0 ? '+' : '') + sl.toFixed(2) + '\u2030';
    };
    const ROWS = [
      { label: 'Ground Level',      rot: true,  thick: false, v: (r) => f3(num(r.gl)) },
      { label: 'Pipe Invert Level', rot: true,  thick: false, v: (r) => f3(num(r.inv)) },
      { label: 'Cover Depth',       rot: true,  thick: true,  v: (r) => f3(depthOf(r)) },
      { label: 'Diameter',          rot: false, thick: false, v: (r) => r.dia || '' },
      { label: 'Slope',             rot: false, thick: false, v: (r, i) => slopeTxt(r, i) },
      { label: 'Pipe Length',       rot: false, thick: false, v: (r) => f1(num(r.len)) },
      { label: 'Pipe Material',     rot: false, thick: true,  v: (r) => r.mat || '' }
    ];
    /* row heights: a rotated value must fit inside its row                     */
    const tTop = ry.gl;
    let yCur = tTop;
    const info = ROWS.map(rw => {
      let longest = 0;
      rows.forEach((r, i) => { const g = rw.v(r, i); if (g) longest = Math.max(longest, String(g).length); });
      const h = rw.rot ? Math.max(30, longest * 4.9 + 12) : 17.5;
      const o = { label: rw.label, rot: rw.rot, thick: rw.thick, v: rw.v,
        top: yCur, bot: yCur + h, base: yCur + (rw.rot ? 13 : 12.2) };
      yCur += h;
      return o;
    });
    const tBot = yCur;

    /* rules */
    LINE('thick', tblX0, tTop, tblX1, tTop);
    info.forEach(rw => LINE(rw.thick ? 'thick' : 'frame', tblX0, rw.bot, tblX1, rw.bot));
    info.forEach(rw => txt(tblX0 - 8, rw.base, rw.label, { size: TITLE, align: 'right' }));

    /* values: rotated at every station line, horizontal between stations */
    rows.forEach((r, i) => {
      const x = bounds[i] + (i === 0 ? 5 : 3);
      info.forEach(rw => {
        const g = rw.v(r, i);
        if (rw.rot && g) vcell(x, rw.bot - 5, g, { size: ROT });
      });
    });
    for (let i = 0; i < rows.length - 1; i++) {
      const mid = (bounds[i] + bounds[i + 1]) / 2;
      info.forEach(rw => {
        if (rw.rot) return;
        const g = rw.v(rows[i], i);
        if (g) cell(mid, rw.base - 1, g, { size: VAL });
      });
    }

    /* ------------------------------------------------ chainage row */
    const chY = tBot + 20;
    txt(tblX0 - 8, chY, 'Distance (m)', { size: TITLE, align: 'right' });
    LINE('frame', tblX0, chY + 7, tblX1, chY + 7);
    rows.forEach((r, i) => {
      cell(bounds[i], chY - 1, i === 0 ? '0' : f1(chainage(sheet, i)), { size: VAL });
    });

    return {
      draw: draw, text: text, regen: REGEN,
      box: [Math.min(REGEN[0], bx0 - 60), REGEN[1], REGEN[2], REGEN[3]],
      plot: [plotLeft, plotTop, plotRight, plotBottom],
      ticks: ticks, vmin: vmin, vmax: vmax,
      slopeOf: slopeOf, depthOf: depthOf, f3: f3, f1: f1, num: num
    };
  }

  function chainage(sheet, i) {
    let s = 0;
    for (let k = 0; k < i; k++) s += (num(sheet.rows[k].len) || 0);
    return s;
  }

  function niceTicks(vals) {
    const lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    let step = 1;
    const span = hi - lo;
    if (span > 11) step = 2;
    if (span > 22) step = 5;
    const start = Math.floor(lo) - (span < 7 ? 1 : 0);
    const end = Math.ceil(hi) + (span < 7 ? 1 : 0);
    const out = [];
    for (let v = start; v <= end + 1e-9; v += step) out.push(+v.toFixed(6));
    if (out.length > 16) {                       // keep it readable
      const out2 = [];
      for (let i = 0; i < out.length; i += 2) out2.push(out[i]);
      return out2;
    }
    return out;
  }

  return { build, chainage, num, depthOf, slopeOf, f3, f1, diaMM, REGEN };
})();
