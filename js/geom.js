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
    const tblX0 = REGEN[0] + 118;           // room for the row titles on the left
    const tblX1 = Math.round(bx1);

    /* ---- vertical layout of the value table: pinned to the bottom of the
       regenerated area, so the drawing never floats in the middle ---------- */
    const TITLE = 10.6, VAL = 8.28, ROT = 7.8;
    const ROWS_DEF = [
      { label: 'Ground Level',      rot: true,  thick: false },
      { label: 'Pipe Invert Level', rot: true,  thick: false },
      { label: 'Cover Depth',       rot: true,  thick: true },
      { label: 'Diameter',          rot: false, thick: false },
      { label: 'Slope',             rot: false, thick: false },
      { label: 'Pipe Length',       rot: false, thick: false },
      { label: 'Pipe Material',     rot: false, thick: true }
    ];
    const rowVal = (k, r, i) => {
      if (k === 0) return f3(num(r.gl));
      if (k === 1) return f3(num(r.inv));
      if (k === 2) return f3(depthOf(r));
      if (k === 3) return r.dia || '';
      if (k === 4) { const sl = slopeOf(r, rows[i + 1]); return sl === null ? '' : (sl >= 0 ? '+' : '') + sl.toFixed(2) + '\u2030'; }
      if (k === 5) return f1(num(r.len));
      return r.mat || '';
    };
    const rowH = ROWS_DEF.map((rw, k) => {
      if (!rw.rot) return 17.5;
      let longest = 0;
      rows.forEach((r, i) => { const g = rowVal(k, r, i); if (g) longest = Math.max(longest, String(g).length); });
      return Math.max(30, longest * 4.9 + 12);
    });
    const tLayout = (() => {
      const chY = REGEN[3] - 16;
      const tBot = chY - 20;
      const total = rowH.reduce((a, b) => a + b, 0);
      const top = tBot - total;
      const tops = [];
      let cur = top;
      rowH.forEach(h => { tops.push(cur); cur += h; });
      return { top, tTop: top, tBot, chY, tops };
    })();
    /* one fixed layout for every sheet: profile on top, value table below it,
       the drawing fills the full width of the regenerated area              */
    const hasLabels = (sheet.utils || []).some(u => u.type === 'label');
    const plotTop = REGEN[1] + (hasLabels ? 74 : 56);
    const plotBottom = tLayout.top - 46;               // value table sits below
    const plotLeft = REGEN[0] + 166;                    // left band: titles + legend
    const plotRight = REGEN[2] - 26;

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
    /* level axis bar + caption */
    LINE('frame', plotLeft - 12, yFor(vmax), plotLeft - 12, yFor(vmin));
    txt(plotLeft - 24, plotTop - 22, 'Level (m)', { size: 9.5, align: 'right', weight: 'bold' });

    /* ---------------- left band: scales + legend (fills the free margin) */
    const bandX = REGEN[0] + 16;
    const scaleY = plotTop + 40;
    txt(bandX, scaleY - 6, 'SCALES', { size: 7.2, color: '#555555', weight: 'bold' });
    /* vertical scale: short bar + caption beside it */
    LINE('frame', bandX + 6, scaleY + 14, bandX + 6, scaleY + 44);
    txt(bandX + 16, scaleY + 33, 'V  1 : 100', { size: 7.6 });
    /* horizontal scale: bar below the caption */
    LINE('frame', bandX, scaleY + 62, bandX + 34, scaleY + 62);
    txt(bandX, scaleY + 74, 'H  1 : 1000', { size: 7.6 });

    const legY = plotTop + 132;
    txt(bandX, legY, 'LEGEND', { size: 7.2, color: '#555555', weight: 'bold' });
    LINE('frame', bandX, legY + 16, bandX + 26, legY + 16);
    txt(bandX + 32, legY + 19, 'Ground level', { size: 7.6 });
    const legBand = 0.9;
    LINE('red', bandX, legY + 32, bandX + 26, legY + 32);
    LINE('red', bandX, legY + 32 - legBand * 5, bandX + 26, legY + 32 - legBand * 5);
    txt(bandX + 32, legY + 35, 'Pipe', { size: 7.6 });
    txt(bandX + 32, legY + 45, (rows[0] && rows[0].dia ? String(rows[0].dia) : 'DN'), { size: 7 });
    LINE('grid', bandX, legY + 58, bandX + 26, legY + 58);
    txt(bandX + 32, legY + 61, 'Level grid', { size: 7.6 });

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
    /* stubs that share a station get spread sideways so the labels stay apart */
    const seenAt = {};
    let rightStack = 0;
    const stubXs = [];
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
      /* never land on a station mast / level-axis value; keep stubs apart too */
      for (let guard = 0; guard < 12; guard++) {
        const nearMast = cols.some(cx => Math.abs(cx - x) < 14);
        const nearStub = stubXs.some(px => Math.abs(px - x) < 18);
        if (!nearMast && !nearStub) break;
        x += 18;
      }
      if (x > plotRight - 16) x = plotRight - 30;
      const lvl = num(u.level);
      /* ground level at that station (for the stub's top) */
      const gi2 = stIdx(Number(u.station));
      const glv = gi2 >= 0 ? num(rows[gi2].gl) : null;
      const yTop = glv !== null ? yFor(glv) : plotTop;
      const yBot = lvl !== null ? yFor(lvl) : yTop + 46;
      stubXs.push(x);
      LINE('frame', x, yTop, x, yBot);
      /* the call-out label hangs from the ground line (like the source drawing) */
      const labLen = (String(u.text).length + 1) * 4.7;
      vcell(x + 9, yTop + 9 + labLen, ' ' + u.text, { size: 8.28 });
      if (lvl !== null) {
        pen('frame', [x, yBot, x + 4, yBot + 7, x - 4, yBot + 7, x, yBot]);
        txt(x - 7, yBot - 1, f3(lvl), { size: 8.28, align: 'right' });
      }
    });
    labRows.forEach((l, i) => txt(l.x, labelY - 36 - (i % 3) * 11, l.text, { size: 9.2, align: 'center' }));

    /* ------------------------------------------------ value table */
    const bounds = cols.slice();
    const slopeTxt = (r, i) => {
      const sl = slopeOf(r, rows[i + 1]);
      return sl === null ? '' : (sl >= 0 ? '+' : '') + sl.toFixed(2) + '\u2030';
    };

    const tblRight = Math.round(plotRight + 8);
    /* vertical rules */
    LINE('fig', tblX0, tLayout.tTop, tblRight, tLayout.tTop);
    ROWS_DEF.forEach((rw, k) => {
      const y = tLayout.tops[k] + rowH[k];
      LINE(rw.thick ? 'fig' : 'line', tblX0, y, tblRight, y);
    });
    /* row titles */
    ROWS_DEF.forEach((rw, k) => {
      const base = tLayout.tops[k] + (rw.rot ? 13 : 12.2);
      txt(tblX0 - 8, base, rw.label, { size: TITLE, align: 'right', weight: 'bold' });
    });
    /* values */
    ROWS_DEF.forEach((rw, k) => {
      const top = tLayout.tops[k], bot = top + rowH[k];
      rows.forEach((r, i) => {
        const g = rowVal(k, r, i);
        if (!g) return;
        const x = bounds[i] + (i === 0 ? 5 : 3);
        if (rw.rot) vcell(x, bot - 5, g, { size: ROT });
      });
    });
    for (let i = 0; i < rows.length - 1; i++) {
      const mid = (bounds[i] + bounds[i + 1]) / 2;
      ROWS_DEF.forEach((rw, k) => {
        if (rw.rot) return;
        const g = rowVal(k, rows[i], i);
        if (g) cell(mid, tLayout.tops[k] + rowH[k] - 6, g, { size: VAL });
      });
    }

    /* ------------------------------------------------ chainage row */
    const chY = tLayout.chY;
    txt(tblX0 - 8, chY, 'Distance (m)', { size: TITLE, align: 'right', weight: 'bold' });
    LINE('fig', tblX0, chY + 7, tblRight, chY + 7);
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
    const STEP = [0.5, 1, 2, 2.5, 5];
    for (let k = 0; k < STEP.length; k++) {
      const st = STEP[k];
      const start = Math.floor(lo / st) * st;
      const end = Math.ceil(hi / st) * st;
      const n = Math.round((end - start) / st) + 1;
      if (n >= 5 && n <= 11) {
        const out = [];
        for (let i = 0; i < n; i++) out.push(+(start + i * st).toFixed(6));
        return out;
      }
    }
    /* fallback: plain integers, every other one if there are too many */
    const start = Math.floor(lo), end = Math.ceil(hi);
    const out = [];
    for (let v = start; v <= end + 1e-9; v++) out.push(v);
    while (out.length > 12) out.splice(out.length - 2, 1);
    return out;
  }

  return { build, chainage, num, depthOf, slopeOf, f3, f1, diaMM, REGEN };
})();
