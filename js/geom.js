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

  /* ---------------------------------------------------------- profile layout
     one fixed, clean layout for every sheet:

        +-----------------------------------------------+  <- REGEN top
        |  L E V E L   S C A L E   +  legend             |
        |  +------------------------------------------+  |
        |  |  air valves / washouts (call-out labels)  |  |
        |  |  WB-9      WB-10      WB-11      WB-12    |  |
        |  |  masts + ground line + hatching           |  |
        |  |  red pipe band, invert tags               |  |
        |  |  utility stubs with pipe-end symbols      |  |
        |  +------------------------------------------+  |
        |  value table (GL / invert / depth / dia /     |
        |  slope / length / material / distance)        |
        +-----------------------------------------------+  <- REGEN bottom

     The level axis is ALWAYS −2.000 … +8.000 m, so successive revisions and
     all eight sheets compare like-for-like.                              */
  const LEVEL_MIN = -2, LEVEL_MAX = 8;
  const LVL = [];
  for (let v = LEVEL_MIN; v <= LEVEL_MAX + 1e-9; v++) LVL.push(v);   // −2 … +8, 1 m steps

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
    const ok = (x, y) => isFinite(x) && isFinite(y);
    const LINE = (k, x1, y1, x2, y2) => { if (ok(x1, y1) && ok(x2, y2)) pen(k, [x1, y1, x2, y2]); };
    const POLY = (k, pts, close) => {
      if (!pts.length) return;
      const flat = [];
      pts.forEach(p => { if (ok(p[0], p[1])) flat.push(p[0], p[1]); });
      if (close && flat.length > 3) { flat.push(flat[0], flat[1]); }
      if (flat.length > 3) pen(k, flat);
    };
    const txt = (x, y, s, o) => {
      if (!ok(x, y) || s === '' || s === null || s === undefined) return;
      o = o || {};
      text.push({ x: x, y: y, text: K(s), size: o.size || 9, rot: o.rot || 0,
        font: FONT, color: o.color || C.black, align: o.align || 'left',
        weight: o.weight || 'normal' });
    };
    const cell = (x, y, s, o) => txt(x, y, s, Object.assign({ align: 'center' }, o || {}));
    const vcell = (x, y, s, o) => txt(x, y, s, Object.assign({ rot: -90, align: 'left' }, o || {}));
    /* small helper: rectangle around a centre (used for the pipe-end tunnels) */
    const arcPts = (cx, cy, r, a0, a1, n) => {
      const out = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + (a1 - a0) * i / n;
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      return out;
    };

    /* ---- tiny label placer: keeps generated text from overlapping -------- */
    const placed = [];
    const hits = b => placed.some(p =>
      !(b[0] > p[2] + 2 || b[2] < p[0] - 2 || b[1] > p[3] + 2 || b[3] < p[1] - 2));
    const reserve = b => { placed.push(b); return b; };
    /* text width estimate for Arial-ish lettering */
    const tw = (str, sz) => String(str).length * sz * 0.52;

    const sts = seed.stations.slice();
    for (let i = sts.length; i < 40; i++) {
      const prev = sts[i - 1];
      if (!prev) break;
      sts.push({ no: prev.no + 1, x: prev.x + 60 });
    }
    const stNo = i => (sts[i] ? sts[i].no : i + 1);
    const stIdx = no => { const k = sts.findIndex(s => s.no === no); return k < 0 ? 0 : k; };
    const rows = sheet.rows;
    const utils = sheet.utils || [];

    /* ------------------------------------------------ geometry of the sheet
       the scale is fixed at −2.000 … +8.000; only if a sheet really carries
       levels above +8 does it extend upwards in whole metres               */
    const dataHi = rows.reduce((m, r) => {
      const g = num(r.gl), iv = num(r.inv);
      return Math.max(m, g === null ? -99 : g, iv === null ? -99 : iv);
    }, -99);
    const topLvl = Math.max(LEVEL_MAX, Math.ceil(dataHi + 0.0001));
    const ticks = [];
    for (let v = LEVEL_MIN; v <= topLvl + 1e-9; v++) ticks.push(v);
    const vmin = ticks[0], vmax = ticks[ticks.length - 1];
    const hasLabels = utils.some(u => u.type === 'label');

    /* ---- value table, pinned to the bottom of the regenerated area ------- */
    const TITLE = 10.2, VAL = 8.4, ROT = 8.0;
    const ROW_H = 16, ROT_H = 34;
    const ROWS_DEF = [
      { label: 'Ground Level',      rot: true,  thick: false },
      { label: 'Pipe Invert Level', rot: true,  thick: false },
      { label: 'Cover Depth',       rot: true,  thick: true },
      { label: 'Diameter',          rot: false, thick: false },
      { label: 'Slope',             rot: false, thick: false },
      { label: 'Pipe Length',       rot: false, thick: true }
    ];
    const rowVal = (k, r, i) => {
      if (k === 0) return f3(num(r.gl));
      if (k === 1) return f3(num(r.inv));
      if (k === 2) return f3(depthOf(r));
      if (k === 3) return r.dia || '';
      if (k === 4) {
        const sl = slopeOf(r, rows[i + 1]);
        return sl === null ? '' : (sl >= 0 ? '+' : '') + sl.toFixed(2) + '\u2030';
      }
      return f1(num(r.len));                      // k === 5
    };
    /* material(s) of the reach, printed once in the material row */
    const materials = (() => {
      const seen = [];
      rows.forEach(r => {
        const m = String(r.mat || '').trim();
        if (m && seen.indexOf(m) < 0) seen.push(m);
      });
      return seen;
    })();
    const rowH = ROWS_DEF.map(rw => rw.rot ? ROT_H : ROW_H);
    const tBot = REGEN[3] - 40;                       // bottom rule of "Pipe Length"
    const matRow = tBot + 17;                         // extra "Material" line
    const tTotal = rowH.reduce((a, b) => a + b, 0);
    const tTop = tBot - tTotal;
    const tops = [];
    let cur = tTop;
    rowH.forEach(h => { tops.push(cur); cur += h; });
    const chY = REGEN[3] - 10;                        // chainage row

    /* ---- plot area ------------------------------------------------------- */
    const capY = REGEN[1] + 13;                        // sheet caption
    const callY = capY + 14;                           // air valve / washout labels
    const nameY = callY + 26;                          // WB-x names (3 levels available)
    const plotTop = nameY + 7;
    const plotBottom = tTop - 30;                      // above the table
    const plotLeft = REGEN[0] + 160;                   // room for table titles
    const plotRight = REGEN[2] - 20;
    const axisX = plotLeft - 34;                       // level axis
    const tblX0 = plotLeft;                            // table starts under the plot
    const tblRight = plotRight + 6;
    const yFor = v => plotTop + (vmax - v) / (vmax - vmin) * (plotBottom - plotTop);

    /* ---- x positions: chainage-proportional, readable minimum width ------ */
    const chain = [];
    let acc = 0;
    rows.forEach(r => { chain.push(acc); acc += (num(r.len) || 0); });
    const totalM = acc || (rows.length - 1) || 1;
    const avail = plotRight - plotLeft;
    const gaps = [];
    for (let i = 1; i < rows.length; i++) {
      gaps.push(Math.max(58, (chain[i] - chain[i - 1]) / totalM * avail));
    }
    const sumGap = gaps.reduce((a, b) => a + b, 0) || 1;
    const kk = avail / sumGap;
    const cols = [plotLeft];
    gaps.forEach(g => cols.push(cols[cols.length - 1] + g * kk));
    const pxPerM = avail / totalM;

    /* ================================================ sheet frame + caption (legend lower down) */
    txt(REGEN[0] + 16, capY, 'PROFILE', { size: 10.5, weight: 'bold' });
    txt(REGEN[0] + 96, capY, 'SECTION WB', { size: 8.4, color: '#444444' });
    txt(REGEN[2] - 18, capY, 'V  1:100     H  1:1000',
      { size: 8, align: 'right', color: '#444444' });

    /* ================================================ level scale + grid */
    ticks.forEach(v => {
      const y = yFor(v);
      const major = Math.abs(v % 5) < 1e-9 || v === vmax || v === vmin;
      LINE(major ? 'grid' : 'gridV', plotLeft, y, plotRight, y);
      txt(axisX - 8, y + 3, (v > 0 ? '+' : '') + v.toFixed(3),
        { size: 8.6, align: 'right', weight: (v === vmax || v === vmin) ? 'bold' : 'normal' });
    });
    /* axis bar */
    LINE('fig', axisX, yFor(vmax), axisX, yFor(vmin));
    /* axis title: right-aligned in the axis gutter, above the top tick */
    txt(axisX - 8, plotTop - 12, 'LEVEL (m)',
      { size: 8.6, align: 'right', weight: 'bold', color: '#333333' });

    /* station grid lines (thin) */
    cols.forEach(x => LINE('gridV', x, plotTop, plotBottom));

    /* ================================================ ground line + hatching */
    const glPts = [], invPts = [];
    rows.forEach((r, i) => {
      const gl = num(r.gl), inv = num(r.inv);
      if (gl !== null) glPts.push([cols[i], yFor(gl)]);
      if (inv !== null) invPts.push([cols[i], yFor(inv)]);
    });
    const poly = (k, pts) => {
      for (let i = 1; i < pts.length; i++) LINE(k, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    };
    poly('frame', glPts);
    for (let i = 1; i < glPts.length; i++) {
      const [xa, ya] = glPts[i - 1], [xb, yb] = glPts[i];
      const n = Math.max(2, Math.round(Math.abs(xb - xa) / 13));
      for (let t = 1; t < n; t++) {
        const x = xa + (xb - xa) * t / n, y = ya + (yb - ya) * t / n;
        LINE('line', x, y, x + 2.6, y - 3.2);          // single ground hatch tick
      }
    }

    /* ================================================ pipe (invert + band) */
    const diaText = rows[0] && rows[0].dia ? String(rows[0].dia) : 'DN';
    if (invPts.length > 1) {
      poly('red', invPts);
      const dia = diaMM(rows[0].dia) / 1000;
      const dy = Math.max(2.5, Math.abs(yFor(0) - yFor(1)) * dia);
      poly('red', invPts.map(p => [p[0], p[1] - dy]));
      /* invert tags: right under the crown line, never clipped by a mast */
      let lastRight = -1e9;
      rows.forEach((r, i) => {
        const inv = num(r.inv);
        if (inv === null) return;
        const s = f3(inv), w = 9 * 0.52 * s.length;
        const x = cols[i];
        let left = i === 0 ? x + 5 : x - w / 2;
        if (left < lastRight + 6) left = lastRight + 6;
        txt(left, yFor(inv) - 8, s, { size: 8.4 });
        reserve([left, yFor(inv) - 13, left + w, yFor(inv) - 2]);
        lastRight = left + w;
      });
    }

    /* ================================================ utilities */
    const LABEL_SZ = 8.4;
    const stubXs = [];
    const callouts = [];
    utils.forEach(u => {
      /* utilities may point at a station that no longer has a row */
      const i = Math.min(rows.length - 1, Math.max(0, stIdx(Number(u.station))));
      let x = cols[i] + (num(u.off) || 0) * pxPerM;
      if (u.type === 'label') { callouts.push({ x: x, text: u.text }); return; }
      /* keep clear of masts, of other stubs and of the plot edges */
      for (let guard = 0; guard < 16; guard++) {
        const nearMast = cols.some(cx => Math.abs(cx - x) < 16);
        const nearStub = stubXs.some(px => Math.abs(px - x) < 24);
        if (!nearMast && !nearStub) break;
        x += 22;
      }
      x = Math.min(x, plotRight - 26);
      stubXs.push(x);

      const glv = num(rows[i].gl);
      const yTop = glv !== null ? yFor(glv) : plotTop;
      const lvl = num(u.level);
      const R = 5.4, H = 4;                              // pipe radius / connector
      const bandTop = invPts.length
        ? yFor(num(rows[0].inv) - diaMM(rows[0].dia) / 1000) : plotBottom;
      const sy = Math.min(yTop + R + 9, Math.max(plotTop + 26, bandTop - 24));
      if (sy - R > yTop + 2) LINE('frame', x, yTop, x, sy - R);   // connector

      /* --- utility pipe, drawn as a section: outer wall + bore (annulus) --- */
      POLY('fig', arcPts(x, sy, R, 0, Math.PI * 2, 18), true);
      POLY('line', arcPts(x, sy, R * 0.52, 0, Math.PI * 2, 14), true);
      reserve([x - R, sy - R, x + R, sy + R]);
      /* label hangs below the pipe, reading bottom-up (never across it) */
      const wLab = tw(u.text, 8.2) + 3;
      let yEnd = sy + R + wLab + 6;
      const lx = x + R + 4;
      for (let g2 = 0; g2 < 8; g2++) {
        const box = [lx, yEnd - wLab, lx + 8.6, yEnd];
        if (!hits(box)) { reserve(box); break; }
        yEnd += 22;
      }
      vcell(lx, yEnd, u.text, { size: 8.2, weight: 'bold' });
      if (lvl !== null) txt(x - R - 3, sy + 3, f3(lvl), { size: 7.8, align: 'right' });
    });
    /* air valves / washouts / bridge names above the masts */
    callouts.forEach(c => {
      const w = tw(c.text, 8.4) + 8;
      const left = Math.min(Math.max(c.x - w / 2, plotLeft), plotRight - w);
      reserve([left, callY - 8, left + w, callY + 2]);
      txt(left + w / 2, callY, c.text, { size: 8.4, align: 'center', weight: 'bold' });
      LINE('line', c.x, callY + 3, c.x, plotTop - 2);
    });

    /* ================================================ station masts + names */
    rows.forEach((r, i) => {
      const x = cols[i];
      const gl = num(r.gl);
      const glY = gl !== null ? yFor(gl) : plotBottom;
      LINE('frame', x, plotTop, x, glY);
    });
    rows.forEach((r, i) => {
      const x = cols[i];
      const label = 'WB-' + stNo(i);
      const w = tw(label, 8.4);
      const last = i === rows.length - 1;
      const centre = Math.min(Math.max(x, plotLeft + w / 2), plotRight - w / 2);
      let bx = Math.max(plotLeft, Math.min(centre - w / 2, plotRight - w));
      let y = nameY;
      for (const cand of [nameY - 9, nameY, nameY - 18]) {
        y = cand;
        if (!hits([bx, cand - 8, bx + w, cand + 2])) break;
      }
      reserve([bx, y - 8, bx + w, y + 2]);
      txt(bx, y, label, { size: 8.4, weight: 'bold' });
    });

    /* ================================================ legend + data summary
       the band under the pipe is free: fill it with the legend (left) and a
       short data summary (right) instead of leaving the sheet empty          */
    (function notes() {
      /* tuck the strip directly under the pipe; if the pipe is deep, keep it
         clear of the value table */
      const invsAll = rows.map(r => num(r.inv)).filter(v => v !== null);
      const bandLow = invsAll.length
        ? yFor(Math.min.apply(null, invsAll) - diaMM(rows[0].dia) / 1000) : plotTop + 80;
      const by = Math.min(plotBottom - 104, Math.max(bandLow + 34, plotTop + 130));
      const bh = 84;

      /* ---------- legend (left) ---------- */
      const bx = plotLeft + 10, bw = 330;
      LINE('line', bx, by, bx + bw, by);
      LINE('line', bx, by + bh, bx + bw, by + bh);
      LINE('line', bx, by, bx, by + bh);
      LINE('line', bx + bw, by, bx + bw, by + bh);
      txt(bx + 12, by + 15, 'LEGEND', { size: 7.4, weight: 'bold', color: '#555555' });

      const c1 = bx + 12, c2 = bx + 186, r1 = by + 32, r2 = by + 53, r3 = by + 74;
      LINE('frame', c1, r1, c1 + 26, r1);
      for (let i = 0; i < 4; i++) LINE('line', c1 + 4 + i * 6, r1, c1 + 5.6 + i * 6, r1 - 3.4);
      txt(c1 + 34, r1 + 3, 'Ground level', { size: 7.8 });

      LINE('red', c1, r2 - 2, c1 + 26, r2 - 2);
      LINE('red', c1, r2 + 2, c1 + 26, r2 + 2);
      txt(c1 + 34, r2 + 3, 'Main pipe  ' + diaText, { size: 7.8 });

      const sx0 = c1 + 12, sy0 = r3;
      POLY('fig', arcPts(sx0, sy0, 5, 0, Math.PI * 2, 16), true);
      POLY('line', arcPts(sx0, sy0, 2.6, 0, Math.PI * 2, 12), true);
      txt(c1 + 34, r3 + 3, 'Utility pipe', { size: 7.8 });

      LINE('frame', c2, r1, c2, r1 + 11);
      txt(c2 + 24, r1 + 3, 'Station (WB)', { size: 7.8 });
      LINE('grid', c2, r2 - 2, c2 + 22, r2 - 2);
      txt(c2 + 24, r2 + 3, 'Level grid', { size: 7.8 });
      txt(c2, r3 + 3, 'V 1:100   H 1:1000', { size: 7.8 });

      /* ---------- data summary (right) ---------- */
      const gls = [], invs = [], dps = [];
      rows.forEach(r => {
        const g = num(r.gl), iv = num(r.inv), d = depthOf(r);
        if (g !== null) gls.push(g);
        if (iv !== null) invs.push(iv);
        if (d !== null) dps.push(d);
      });
      const mn = a => a.length ? Math.min.apply(null, a) : null;
      const mx = a => a.length ? Math.max.apply(null, a) : null;
      const nSt = rows.length;
      const totL = chainage(sheet, nSt - 1) + (num(rows[nSt - 1].len) || 0);
      const sw = 300, sx = plotRight - sw;
      LINE('line', sx, by, sx + sw, by);
      LINE('line', sx, by + bh, sx + sw, by + bh);
      LINE('line', sx, by, sx, by + bh);
      LINE('line', sx + sw, by, sx + sw, by + bh);
      txt(sx + 12, by + 15, 'SUMMARY', { size: 7.4, weight: 'bold', color: '#555555' });
      const items = [
        ['Stations', nSt + '   (WB-' + stNo(0) + ' … WB-' + stNo(nSt - 1) + ')'],
        ['Total length', f1(totL) + ' m'],
        ['Ground level', f3(mn(gls)) + ' … ' + f3(mx(gls)) + ' m'],
        ['Invert level', f3(mn(invs)) + ' … ' + f3(mx(invs)) + ' m'],
        ['Cover depth', f3(mn(dps)) + ' … ' + f3(mx(dps)) + ' m']
      ];
      items.forEach((it, i) => {
        const yy = by + 32 + i * 12.5;
        txt(sx + 12, yy, it[0], { size: 7.8, color: '#555555' });
        txt(sx + sw - 12, yy, it[1], { size: 7.8, align: 'right', weight: 'bold' });
      });
    })();

    /* ================================================ value table */
    LINE('fig', tblX0, tTop, tblRight, tTop);
    ROWS_DEF.forEach((rw, k) => {
      LINE(rw.thick ? 'fig' : 'line', tblX0, tops[k] + rowH[k], tblRight, tops[k] + rowH[k]);
    });
    LINE('line', tblX0, matRow + 5, tblRight, matRow + 5);
    ROWS_DEF.forEach((rw, k) => {
      const base = tops[k] + (rw.rot ? 12.5 : 11.6);
      txt(tblX0 - 8, base, rw.label, { size: TITLE, align: 'right', weight: 'bold' });
    });
    txt(tblX0 - 8, matRow, 'Material', { size: TITLE, align: 'right', weight: 'bold' });
    ROWS_DEF.forEach((rw, k) => {
      rows.forEach((r, i) => {
        const g = rowVal(k, r, i);
        if (!g) return;
        if (rw.rot) {
          /* rotated values keep 3 pt clear of the rules above/below their row */
          const wv = tw(g, ROT);
          let sz = ROT;
          if (wv > rowH[k] - 7) sz = Math.max(6.4, ROT * (rowH[k] - 7) / wv);
          const wv2 = tw(g, sz);
          vcell(cols[i] + (i === 0 ? 9 : 3), tops[k] + Math.min(rowH[k] - 4, wv2 + 4), g, { size: sz });
        }
      });
    });
    for (let i = 0; i < rows.length - 1; i++) {
      const mid = (cols[i] + cols[i + 1]) / 2 + (i === 0 ? 9 : 0);   // clear of the row titles
      const room = cols[i + 1] - cols[i] - 12;
      ROWS_DEF.forEach((rw, k) => {
        if (rw.rot) return;
        const g = rowVal(k, rows[i], i);
        if (!g) return;
        const est = String(g).length * VAL * 0.5;            // rough text width
        if (est > room) cell(mid, tops[k] + rowH[k] - 5.5, g, { size: Math.max(6.6, VAL * room / est) });
        else cell(mid, tops[k] + rowH[k] - 5.5, g, { size: VAL });
      });
    }
    /* one material line for the whole reach */
    if (materials.length) {
      txt(tblX0 + 6, matRow, materials.join('   ·   '), { size: VAL });
    }
    txt(tblX0 - 8, chY, 'Distance (m)', { size: TITLE, align: 'right', weight: 'bold' });
    LINE('fig', tblX0, chY + 7, tblRight, chY + 7);
    rows.forEach((r, i) => {
      const t = i === 0 ? '0' : f1(chainage(sheet, i));
      if (i === 0) txt(cols[i] + 4, chY - 1, t, { size: VAL });
      else cell(cols[i], chY - 1, t, { size: VAL });
    });

    return {
      draw: draw, text: text, regen: REGEN,
      box: [REGEN[0], REGEN[1], REGEN[2], REGEN[3]],
      plot: [plotLeft, plotTop, plotRight, plotBottom],
      ticks: ticks, vmin: vmin, vmax: vmax, rowTitles: [],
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
