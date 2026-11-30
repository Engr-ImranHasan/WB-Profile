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

  /* ---- pipe wall: every diameter carries 30 mm of wall by default -------- */
  const WALL_MM = 30;
  function wallMM(r) {
    const w = num(r && r.wall);
    return w === null ? WALL_MM : w;
  }
  /* outside diameter of the main pipe, in metres (used for the cover depth) */
  function outerM(r) {
    if (!r) return 0;
    return (diaMM(r.dia, 1200) + 2 * wallMM(r)) / 1000;
  }
  /* Cover depth = GL − Invert − (Dia + 2 × wall).
     e.g. GL 6.222, IL 3.100, DN1200 + 30 mm wall → 6.222 − 3.100 − 1.260 = 1.862 m.
     A hand-typed depth still wins (it then re-computes the invert).          */
  function depthOf(r) {
    const d = num(r.depth);
    if (d !== null) return d;
    const gl = num(r.gl), inv = num(r.inv);
    return (gl !== null && inv !== null) ? gl - inv - outerM(r) : null;
  }
  /* true pipe depth (no reduction) — used for the summary line "Pipe depth"  */
  function glInvOf(r) {
    const gl = num(r.gl), inv = num(r.inv);
    return (gl !== null && inv !== null) ? gl - inv : null;
  }
  function diaMM(s, dflt) {
    const all = String(s || '').match(/\d{2,4}/g);
    if (!all) return dflt === undefined ? 1200 : dflt;
    const nums = all.map(Number).filter(n => n >= 50 && n <= 4000);
    if (!nums.length) return dflt === undefined ? 1200 : dflt;
    return Math.max.apply(null, nums);         // "2x1HDPEØ110" -> 110
  }
  /* ground level at (station index + offset in m), ignoring the drawing:
     used by the sidebar to show the automatic utility level before rendering */
  function levelAtOff(rows, i, off) {
    if (!rows || !rows.length) return null;
    rows = rows.filter(r => r && typeof r === 'object');
    let j = Math.min(Math.max(0, i), rows.length - 1);
    let rest = num(off) || 0;
    for (let guard = 0; guard < 64; guard++) {
      const L = num(rows[j] && rows[j].len) || 0;
      if (rest > L && j < rows.length - 1) { rest -= L; j += 1; continue; }
      break;
    }
    for (let guard = 0; guard < 64; guard++) {
      if (rest >= 0 || j <= 0) break;
      j -= 1;
      rest += num(rows[j] && rows[j].len) || 0;
    }
    const a = num(rows[j] && rows[j].gl);
    const b = num(rows[j + 1] && rows[j + 1].gl);
    const L = num(rows[j] && rows[j].len) || 0;
    if (a === null) return null;
    if (b === null || !L) return a;
    const u = Math.min(1, Math.max(0, rest / L));
    return a + (b - a) * u;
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
    /* the profile is always generated from the data table (no switch any more) */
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
    const stIdx = no => { const k = sts.findIndex(s => String(s.no) === String(no)); return k < 0 ? 0 : k; };
    const rows = sheet.rows;
    const utils = sheet.utils || [];

    /* ------------------------------------------------ geometry of the sheet
       The vertical scale is the drawing scale itself: 1 : 100, i.e. 28.35 pt
       for every metre of LEVEL and exactly the same 28.35 pt for every metre of
       pipe diameter — a DN1200 + 30 mm wall is 35.7 pt thick, a DN300 10.2 pt.
       The level range therefore follows the data (never a fixed −2…+8 window)
       and the plot is made tall enough to hold it without moving the scale.  */
    const PT_PER_M = 28.35;                     // 1 : 100 on a 1/72" grid
    /* level range of the data (ground, invert, pipe soffit, ±0.000, and every
       utility level) → whole-metre rulings for the axis                    */
    const lvls = [];
    rows.forEach(r => {
      const g = num(r.gl), iv = num(r.inv);
      if (g !== null) lvls.push(g);
      if (iv !== null) { lvls.push(iv); lvls.push(iv - outerM(r)); }
    });
    utils.forEach(u => { const v = num(u.level); if (v !== null) lvls.push(v - 0.6); });
    lvls.push(0);
    const topLvl = Math.ceil(Math.max.apply(null, lvls));
    const botLvl = Math.floor(Math.min.apply(null, lvls));
    const ticks = [];
    for (let v = botLvl; v <= topLvl + 1e-9; v++) ticks.push(+v.toFixed(3));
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
    const tTotal = rowH.reduce((a, b) => a + b, 0);

    /* ---- plot area ------------------------------------------------------- */
    const capY = REGEN[1] + 13;                       // sheet caption
    const callY = capY + 13;                          // air valve / washout labels
    const nameY = callY + 22;                         // WB-x names
    const plotTop = nameY + 6;
    const plotLeft = REGEN[0] + 150;                  // room for table titles
    const plotRight = REGEN[2] - 20;
    const axisX = plotLeft - 30;                      // level axis
    const tblX0 = plotLeft;                           // table starts under the plot
    const tblRight = plotRight + 6;
    /* ONE scale for levels and pipes: 28.35 pt per metre (1 : 100) — a metre of
       level and a metre of pipe diameter are the same length on paper.       */
    const yFor = v => plotTop + (vmax - v) * PT_PER_M;
    const plotH = (vmax - vmin) * PT_PER_M;
    /* a ruling (horizontal dotted line + level label) for EVERY metre */
    const tickStep = 1;
    const tickList = ticks.slice();
    /* the value table keeps its place at the bottom of the sheet (like the
       original drawing); the legend and the summary then use the free band
       between the profile and the table                                  */
    let tTop = REGEN[3] - 52 - tTotal;
    const tMin = plotTop + plotH + 30;                // never on top of the profile
    if (tTop < tMin) tTop = Math.min(tMin, REGEN[3] - 52 - tTotal);
    const tBot = tTop + tTotal;
    const matRow = tBot + 15;                         // extra "Material" line
    const chY = tBot + 26;                            // chainage row
    const tops = [];
    let cur0 = tTop;
    rowH.forEach(h => { tops.push(cur0); cur0 += h; });
    const plotBottom = tTop - 22;                     // above the table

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
    const ptPerM = PT_PER_M;                                  // 1 m on paper (1 : 100)
    /* the band is DRAWN TO SCALE: outside dia (dia + 2 × wall) × the vertical
       scale of the plot, so a DN1200 + 30 mm wall really is 1.26 m thick on
       paper and a DN300 is only 0.36 m thick                            */
    const sizeOf = (diaStr, dflt, wall) => {
      const mm = diaMM(diaStr, dflt) + 2 * (num(wall) === null ? WALL_MM : num(wall));
      /* true vertical scale of the sheet (V 1:100): 1 m = 28.35 pt, so the
         band is exactly as thick as the pipe would be at 1:100             */
      return Math.max(1.2, (mm / 1000) * PT_PER_M);
    };
    /* utility crossings are drawn at the SAME 1 : 100 scale as everything
       else: a DN1800 is 51 pt across, a DN110 only 4.8 pt (with a small floor
       so that a single Ø100 pipe stays visible)                             */
    const radOf = (diaStr, dflt, wall) => {
      const od = (diaMM(diaStr, dflt) + 2 * (num(wall) === null ? WALL_MM : num(wall))) / 1000;
      return Math.max(2.6, od * ptPerM / 2);
    };
    /* caption / legend text: the diameters actually used on this sheet */
    const diaList = (() => {
      const out = [];
      rows.forEach(r => { const d = String(r.dia || '').trim(); if (d && out.indexOf(d) < 0) out.push(d); });
      return out;
    })();
    const diaText = diaList.length ? diaList.join(' / ') : 'DN';

    /* ================================================ sheet frame + caption (legend lower down) */
    txt(REGEN[0] + 16, capY, 'PROFILE', { size: 10.5, weight: 'bold' });
    txt(REGEN[0] + 96, capY, 'SECTION WB', { size: 8.4, color: '#444444' });
    txt(REGEN[2] - 18, capY, 'V  1:100     H  1:1000',
      { size: 8, align: 'right', color: '#444444' });

    /* ================================================ level scale + grid
       every level is drawn as a HORIZONTAL DOTTED line across the plot (the
       zero line heavier, since the utilities are annotated down to it)      */
    tickList.forEach(v => {
      const y = yFor(v);
      LINE(Math.abs(v) < 1e-9 ? 'dashZero' : 'dash', plotLeft, y, plotRight, y);
      txt(axisX - 7, y + 3, (v > 0 ? '+' : '') + v.toFixed(3),
        { size: 8.4, align: 'right', weight: (v === vmax || v === vmin || Math.abs(v) < 1e-9) ? 'bold' : 'normal' });
    });
    /* the ruling of the axis labels themselves (thin, dotted) */
    LINE('dash', axisX + 4, yFor(vmax), axisX + 4, yFor(vmin));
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

    /* ================================================ pipe (invert + band)
       the band thickness follows the diameter of every reach: a DN1400 pipe is
       drawn visibly thicker than a DN300 one (minimum so it stays readable)   */
    if (invPts.length > 1) {
      poly('red', invPts);                                  // crown / invert line
      const crown = [], soffit = [];
      rows.forEach((r, i) => {
        const inv = num(r.inv);
        if (inv === null) return;
        const dy = sizeOf(r.dia, 1200, r.wall);
        crown.push([cols[i], yFor(inv)]);
        soffit.push([cols[i], yFor(inv) - dy]);
      });
      poly('red', soffit);
      /* close both ends of the band */
      if (crown.length) {
        LINE('red', crown[0][0], crown[0][1], soffit[0][0], soffit[0][1]);
        LINE('red', crown[crown.length - 1][0], crown[crown.length - 1][1],
          soffit[soffit.length - 1][0], soffit[soffit.length - 1][1]);
      }
      var dyMaxBand = rows.reduce((m, r) => Math.max(m, sizeOf(r.dia, 1200, r.wall)), 0);
      /* invert tags: parked on the flattest spot of each reach (a steeply rising
         pipe must not slice through the number) and dropped when neighbours
         crowd (short reaches all on one level).                               */
      const xsTag = (i) => {
        if (i + 1 >= rows.length) return cols[i];
        const a = yFor(num(rows[i].inv)), b = yFor(num(rows[i + 1].inv));
        if (a === null || b === null) return cols[i];
        if (b < a - 14) return cols[i] + (cols[i + 1] - cols[i]) * 0.42;   // rise
        return cols[i];
      };
      let lastRight = -1e9;
      rows.forEach((r, i) => {
        const inv = num(r.inv);
        if (inv === null) return;
        const s2 = f3(inv), w = tw(s2, 8.4);
        const x = xsTag(i);
        const yTag = yFor(inv) - sizeOf(r.dia, 1200, r.wall) - 6;   // clear of the band
        /* to the right of the marker, flipping left near the plot edge */
        let left = (x + 8 + w > plotRight - 2) ? x - w - 8 : x + 8;
        if (left < lastRight + 7) {
          if (left + w < x + 2) return;                        // too tight, skip
          left = lastRight + 7;
        }
        txt(left, yTag, s2, { size: 8.4 });
        reserve([left, yTag - 8, left + w, yTag + 2]);
        lastRight = left + w;
      });
    }

    /* ================================================ utilities */
    const LABEL_SZ = 8.4;
    const callouts = [];

    /* ground level interpolated anywhere along the chainage */
    const glAt = x => {
      if (!rows.length) return null;
      if (x <= cols[0]) return num(rows[0].gl);
      for (let i = 1; i < rows.length; i++) {
        if (x <= cols[i]) {
          const a = num(rows[i - 1].gl), b = num(rows[i].gl);
          if (a === null || b === null) return a === null ? b : a;
          const u = (x - cols[i - 1]) / ((cols[i] - cols[i - 1]) || 1);
          return a + (b - a) * u;
        }
      }
      return num(rows[rows.length - 1].gl);
    };

    /* --- order of work: first every utility gets its exact chainage position,
       then the levels are solved so that nothing overlaps (a crossing pipe can
       never be pushed sideways without showing that it moved)                */
    const place = x => Math.min(Math.max(x, plotLeft + 6), plotRight - 6);
    /* x of a chainage offset: interpolated ON the station grid (a 10 m reach is
       15–45 pt wide, so rounding to the nearest station would move a utility by
       several metres) — the same grid the depth takes its length from         */
    const rowLen = k => (rows[k] ? (num(rows[k].len) || 0) : 0);
    const xOfOff = (i, off) => {
      if (num(off) === null || !rows.length) return cols[i] || plotLeft;
      if (!rowLen(i)) return cols[i];                // a zero/blank reach has no width
      let j = Math.max(0, Math.min(i, rows.length - 1));
      let rest = num(off);
      while (rest < 0 && j > 0) { j -= 1; rest += rowLen(j); }
      while (rest > rowLen(j) && j < rows.length - 1) { rest -= rowLen(j); j += 1; }
      const L = rowLen(j) || 1;
      const span = (cols[j + 1] !== undefined) ? (cols[j + 1] - cols[j])
        : (j > 0 ? (cols[j] - cols[j - 1]) : 0);
      return cols[j] + (rest / L) * span;
    };
    const items = utils.filter(u => u && typeof u === 'object').map(u => {
      const i = rows.length
        ? Math.min(rows.length - 1, Math.max(0, stIdx(Number(u.station)))) : 0;
      return { u: u, x: place(xOfOff(i, u.off)) };
    });
    /* call-outs (air valve, washout, bridge) are placed first: they live above */
    items.filter(it => it.u.type === 'label').forEach(it => {
      callouts.push({ x: it.x, text: it.u.text });
    });

    const taken = [];                     // [x0, y0, x1, y1] of the drawn pipes
    const clash = (x, y, R) => taken.some(b =>
      Math.abs(x - (b[0] + b[2]) / 2) < (R + (b[2] - b[0]) / 2) + 3 &&
      Math.abs(y - (b[1] + b[3]) / 2) < (R + (b[3] - b[1]) / 2) + 5);

    const zeroY = yFor(0);                 // the ±0.000 level of the sheet
    const pipes = items.filter(it => it.u.type !== 'label')
      .sort((a, b) => diaMM(b.u.dia || b.u.text, 300) - diaMM(a.u.dia || a.u.text, 300));

    /* ---------------- pass 1: where does every crossing pipe sit? ----------
       the utility section is drawn AT ITS OWN INVERT LEVEL (exact, 1 : 100);
       only when two of them would collide are they nudged apart.            */
    pipes.forEach(it => {
      const u = it.u, x = it.x;
      const glv = glAt(x);
      const yTop = glv !== null ? yFor(glv) : plotTop;
      const R = radOf(u.dia || u.text, 300, u.wall);
      const lvl = num(u.level);
      const autoLvl = glv !== null ? glv - 1.5 : null;   // nothing entered: 1.5 m under GL
      const useLvl = lvl !== null ? lvl : autoLvl;
      const yC = useLvl !== null ? yFor(useLvl) : yTop + 26;
      const yMin = plotTop + R + 4;                  // stays inside the plot
      const yMax = plotBottom - R - 4;
      let sy = Math.min(Math.max(yC, yMin), yMax);
      for (let g = 0; g < 8 && clash(x, sy, R); g++) sy = Math.min(sy + 2 * R + 5, yMax);
      taken.push([x - R, sy - R, x + R, sy + R]);
      it.sy = sy; it.R = R; it.useLvl = useLvl; it.glv = glv;
      it.glY = glv !== null ? yFor(glv) : yTop;
    });

    /* ---------------- pass 2: the dotted rail + the notes at 0.000 --------
       From the ground level the rail runs straight down through the invert of
       the utility pipe and stops on the ±0.000 line, where the invert level and
       the utility name are written (clear of the main pipe band if possible). */
    const bandLow = (() => {
      const invs = rows.map(r => num(r.inv)).filter(v => v !== null);
      if (!invs.length) return null;
      const lowest = Math.min.apply(null, invs);
      const r0 = rows.find(r => num(r.inv) === lowest) || rows[0];
      return yFor(lowest) - sizeOf(r0.dia, 1200, r0.wall);
    })();
    /* stack of reserved note rows: keeps two notes from landing on each other */
    pipes.forEach(it => {
      const u = it.u, x = it.x, sy = it.sy, R = it.R, useLvl = it.useLvl;
      const glYv = it.glY;
      const railTop = Math.min(glYv, sy - R) - 0;      // start at the ground level
      /* dotted leader: ground level -> the pipe -> ±0.000 */
      LINE('lead', x, glYv, x, Math.max(sy + R, zeroY + 2));
      LINE('dotm', x, Math.min(glYv, sy - R), x, Math.max(sy + R, zeroY + 2));
      /* the pipe section, drawn to the same 1 : 100 scale as the main band */
      POLY('fig', arcPts(x, sy, R, 0, Math.PI * 2, 20), true);
      POLY('line', arcPts(x, sy, Math.max(1.2, R - 3.4), 0, Math.PI * 2, 16), true);
      reserve([x - R - 1, sy - R - 1, x + R + 1, sy + R + 1]);
      /* invert level of the utility, right on the pipe it belongs to */
      if (useLvl !== null) {
        const t = f3(useLvl), w = tw(t, 7.0);
        const left = (x - R - 4 - w > plotLeft + 2);
        txt(left ? x - R - 4 : x + R + 4, sy + 2.6, t,
          { size: 7.0, align: left ? 'right' : 'left', color: '#3a3a3a' });
      }
    });
    /* ---- the notes at ±0.000 ------------------------------------------
       Every crossing writes "<invert> <name>" beside the zero line.  The notes
       are packed into two rows (just above and just below ±0.000 with a short
       leader from each crossing to its own note) and the left→right cursor of
       each row guarantees they can never overlap.                          */
    const noteW = str => String(str).length * 8.2 * 0.60 + 6;
    /* two note rows: just above and just below the zero line (kept inside
       the plot when the sheet has no space under ±0.000)                  */
    const noteY1 = zeroY - 12;
    let noteY2 = Math.min(zeroY + 14, plotBottom - 9);
    if (noteY2 < zeroY + 5) noteY2 = zeroY - 26;
    const nRows = [{ y: noteY1, cur: plotLeft + 2 }, { y: noteY2, cur: plotLeft + 2 }];
    const noteOrder = pipes.slice().sort((a, b) => a.x - b.x);
    noteOrder.forEach(it => {
      const u = it.u, x = it.x, useLvl = it.useLvl;
      const t = (useLvl !== null ? f3(useLvl) + ' ' : '') + (u.text || 'utility');
      const w = noteW(t);
      POLY('fig', arcPts(x, zeroY, 1.3, 0, Math.PI * 2, 8), true);   // chainage dot
      /* the row whose free cursor is closest to the crossing and can hold it */
      let best = null;
      nRows.forEach(r => {
        const a = Math.max(r.cur + 4, x + 4);
        if (a + w > plotRight - 2) return;
        const cost = Math.abs(a - (x + 4));
        if (!best || cost < best.cost) best = { r: r, a: a, cost: cost };
      });
      if (!best) {
        /* the sheet is crowded: use the row (or a third row further out) that
           still has the most room and clamp the note into the plot         */
        const extra = { y: noteY1 - 14, cur: plotLeft + 2 };
        const pool = nRows.concat([extra]).sort((q1, q2) => q2.cur - q1.cur);
        const r = pool[0];
        if (pool.indexOf(extra) >= 0) nRows.push(extra);
        const a = Math.max(plotLeft + 2, Math.min(r.cur + 4, plotRight - 2 - w));
        r.cur = a + w;
        LINE('line', x, zeroY, a - 1.5, r.y + 2.6);
        txt(a, r.y, t, { size: 6.8, weight: 'bold' });
        return;
      }
      best.r.cur = best.a + w;
      LINE('line', x, zeroY, best.a - 1.5, best.r.y + 2.6);
      txt(best.a, best.r.y, t, { size: 7.4, weight: 'bold' });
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

    /* ---- the notes strip (legend + summary) lives UNDER the value table:
       it never covers the profile, whatever the levels of the sheet are     */
    const notesH = 140;
    const notesTop = plotTop + plotH + 16;            // below the lowest level inked
    /* prefer the band just above the value table (as the original sheet does),
       fall back to right under the profile when the table is high up        */
    let notesY = tTop - notesH - 18;
    if (notesY < notesTop) notesY = Math.min(notesTop, tTop - notesH - 8);
    const notesFit = (notesY + notesH) < tTop - 4;

    /* ================================================ legend + data summary
       the band under the pipe is free: fill it with the legend (left) and a
       short data summary (right) instead of leaving the sheet empty          */
    (function notes() {
      if (!notesFit) return;
      const by = notesY, bh = notesH;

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

      LINE('red', c1, r2 - 2.5, c1 + 26, r2 - 2.5);
      LINE('red', c1, r2 + 2.5, c1 + 26, r2 + 2.5);
      txt(c1 + 34, r2 + 3, 'Main pipe — band = dia', { size: 7.8 });

      const sx0 = c1 + 12, sy0 = r3;
      POLY('fig', arcPts(sx0, sy0, 5, 0, Math.PI * 2, 16), true);
      POLY('line', arcPts(sx0, sy0, 2.6, 0, Math.PI * 2, 12), true);
      LINE('dotm', sx0, r3 - 12, sx0, r3 - 7);
      LINE('dotm', sx0, r3 + 7, sx0, r3 + 13);
      txt(c1 + 34, r3 + 3, 'Utility pipe + rail to 0.000', { size: 7.8 });

      LINE('frame', c2, r1, c2, r1 + 11);
      txt(c2 + 24, r1 + 3, 'Station (WB)', { size: 7.8 });
      LINE('dash', c2, r2 - 2, c2 + 22, r2 - 2);
      txt(c2 + 24, r2 + 3, 'Level grid (dotted)', { size: 7.8 });
      txt(c2, r3 + 3, 'V 1:100   H 1:1000', { size: 7.8 });

      /* ---------- data summary (right) ---------- */
      const gls = [], invs = [], dps = [], gis = [], wa = [], od = [];
      rows.forEach(r => {
        const g = num(r.gl), iv = num(r.inv), d = depthOf(r);
        if (g !== null) gls.push(g);
        if (iv !== null) invs.push(iv);
        if (d !== null) dps.push(d);
        if (g !== null && iv !== null) gis.push(g - iv);
        wa.push(wallMM(r) / 1000); od.push(outerM(r));
      });
      const mn = a => a.length ? Math.min.apply(null, a) : null;
      const mx = a => a.length ? Math.max.apply(null, a) : null;
      const nSt = rows.length;
      const totL = chainage(sheet, nSt - 1) + (nSt ? (num(rows[nSt - 1].len) || 0) : 0);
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
        ['Pipe depth (GL-Invert)', f3(mn(gis)) + ' … ' + f3(mx(gis)) + ' m'],
        ['Cover depth', f3(mn(dps)) + ' … ' + f3(mx(dps)) + ' m'],
        ['Wall / outside Ø', (mn(wa) === mx(wa) ? String(Math.round(mn(wa) * 1000)) :
          Math.round(mn(wa) * 1000) + '…' + Math.round(mx(wa) * 1000)) + ' mm   Ø' +
          (mn(od) === mx(od) ? String(Math.round(mn(od) * 1000)) :
            Math.round(mn(od) * 1000) + '…' + Math.round(mx(od) * 1000))]
      ];
      items.forEach((it, i) => {
        const yy = by + 34 + i * 14.0;
        txt(sx + 12, yy, it[0], { size: 7.8, color: '#555555' });
        txt(sx + sw - 12, yy, it[1], { size: 7.8, align: 'right', weight: 'bold' });
      });
    })();

    /* ================================================ diameter schedule
       shows, reach by reach, which pipe is used and how thick it is drawn —
       the band in the profile follows exactly this diameter                */
    (function diameterSchedule() {
      const items = [];
      rows.forEach((r, i) => {
        const d = String(r.dia || '').trim() || diaText;
        const from = stNo(i);
        const to = stNo(Math.min(i + 1, rows.length - 1));
        const len = num(r.len) || 0;
        const key = from + '-' + to + '|' + d;
        const last = items[items.length - 1];
        if (last && last.dia === d) { last.to = to; last.len += len; last.key += key; }
        else items.push({ from: from, to: to, dia: d, len: len, key: key });
      });
      /* widths are the DRAWN thickness (scale rule: 1 m = H 1000 → 0.5 pt)  */
      const swatchPt = mm => Math.max(2, Math.min(46, mm / 2000));
      if (items.length < 2) return;                      // one diameter: no need

      const bw = 300, bh = 20 + items.length * 11.5;
      const bx = plotRight - bw;
      if (!notesFit) return;
      if (items.length > 6) return;                        // keep the strip tidy
      const by = notesY + notesH + 10;                     // under the notes strip
      if (by + bh > tTop - 4) return;                      // no room, skip
      LINE('line', bx, by, bx + bw, by);
      LINE('line', bx, by + bh, bx + bw, by + bh);
      LINE('line', bx, by, bx, by + bh);
      LINE('line', bx + bw, by, bx + bw, by + bh);
      txt(bx + 12, by + 14, 'DIAMETER SCHEDULE', { size: 7.4, weight: 'bold', color: '#555555' });
      txt(bx + bw - 12, by + 14, 'mm', { size: 7.2, align: 'right', color: '#777777' });
      items.forEach((it, k) => {
        const y = by + 30 + k * 11.5;
        const dia = diaMM(it.dia, 1200);
        txt(bx + 12, y, 'WB-' + it.from + ' – WB-' + it.to, { size: 7.6, color: '#555555' });
        txt(bx + 132, y, it.dia, { size: 7.8, weight: 'bold' });
        txt(bx + bw - 12, y, String(Math.round(dia)), { size: 7.6, align: 'right' });
        /* little swatch showing the drawn thickness (same scale as the band) */
        const th = swatchPt(dia + 60);
        LINE('red', bx + 200, y - 4 - th / 2, bx + 232, y - 4 - th / 2);
        LINE('red', bx + 200, y - 4 + th / 2, bx + 232, y - 4 + th / 2);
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
    const rr = (sheet && sheet.rows) || [];
    for (let k = 0; k < i && k < rr.length; k++) s += (num(rr[k] && rr[k].len) || 0);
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

  return { build, chainage, num, depthOf, slopeOf, f3, f1, diaMM, REGEN,
           levelAtOff: levelAtOff, outerM: outerM, wallMM: wallMM };
})();
