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
  const REGEN = [44, 44, 990, 802];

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
  /* outside diameter of the main pipe, in metres (the pipe itself) */
  function outerM(r) {
    if (!r) return 0;
    return (diaMM(r.dia, 1200) + 2 * wallMM(r)) / 1000;
  }
  /* Cover depth = GL − PI − OD, where OD is the 1.206 m the DN1200 main pipe
     really occupies on this job (drawing DC101D): 1.2 m bore + 2 × 3 mm of
     wall / lining.  The wall box (30 mm) stays an input of the band and the
     summary, but the COVER is measured on the drawing's outer Ø.
     A hand-typed depth still wins (it then re-computes the invert).          */
  const OD_COVER_M = 1.206;
  function outerCoverM(r) {
    if (!r) return OD_COVER_M;
    const dn = diaMM(r.dia, 1200);
    /* other sizes keep the same relationship (bore + 6 mm of wall) */
    return dn === 1200 ? OD_COVER_M : (dn + 2 * wallMM(r)) / 1000;
  }
  /* Cover depth = GL − Invert − OD  (e.g. 6.222 − 3.100 − 1.206 = 1.916 m)    */
  function depthOf(r) {
    const d = num(r.depth);
    if (d !== null) return d;
    const gl = num(r.gl), inv = num(r.inv);
    return (gl !== null && inv !== null) ? gl - inv - outerCoverM(r) : null;
  }
  /* true pipe depth (no reduction) — used for the summary line "Pipe depth"  */
  function glInvOf(r) {
    const gl = num(r.gl), inv = num(r.inv);
    return (gl !== null && inv !== null) ? gl - inv : null;
  }
  function diaMM(s, dflt) {
    const all = String(s || '').match(/\d{1,4}/g);
    if (!all) return dflt === undefined ? 1200 : dflt;
    /* every realistic pipe size counts — a Ø40 house connection is just as
       valid as a DN1800 trunk (the old floor of 50 mm silently turned a small
       diameter into the 300 mm default, which is why the shape never changed) */
    const nums = all.map(Number).filter(n => n >= 10 && n <= 4000);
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
    /* PT_PER_M is the sheet's 1 : 100 scale (declared above the plot layout) */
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
    /* the axis starts 2.000 m BELOW the lowest thing on the sheet (normally the
       ±0.000 line), so the profile sits as high on the page as it can and every
       sheet shows the same 2 m of margin under its lowest level             */
    /* the axis starts at −2.000 (as asked) and only reaches lower when a pipe
       of the sheet really runs below −2.000                                  */
    const lowInked = Math.min.apply(null, lvls);
    const botLvl = Math.min(-2, Math.floor(lowInked));
    const ticks = [];
    for (let v = botLvl; v <= topLvl + 1e-9; v++) ticks.push(+v.toFixed(3));
    const vmin = ticks[0], vmax = ticks[ticks.length - 1];
    const hasLabels = utils.some(u => u.type === 'label');

    /* ---- value table, pinned to the bottom of the regenerated area ------- */
    const TITLE = 9.2, VAL = 8.0, ROT = 7.6;
    const ROW_H = 17, ROT_H = 38;
    const ROWS_DEF = [
      { label: 'Ground Level',      rot: true,  thick: false },
      { label: 'Pipe Invert Level', rot: true,  thick: false },
      { label: 'Cover Depth',       rot: true,  thick: true },
      { label: 'Diameter',          rot: false, thick: false },
      { label: 'Slope',             rot: false, thick: false },
      { label: 'Pipe Length (m)',   rot: false, thick: true }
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

    /* ---- plot area -------------------------------------------------------
       The profile is drawn as HIGH on the sheet as the data allows: the top of
       the plot is the highest ground level + 1 m, and the axis starts 2 m under
       the lowest level.  Nothing above the pipe is fixed any more, so the band
       between the profile and the value table is as large as it can be.      */
    const AIR_TOP = 1;                                // metres shown above the GL
    /* the plot band is worked out AFTER the table (which stays pinned to the
       bottom of the sheet), so the profile can be centred in whatever space is
       left over instead of hugging the caption                              */
    const bandTop = REGEN[1] + 30;                    // just under the caption row
    let plotTop = bandTop;                            // final value set below
    /* the utility notes near ±0.000 need free columns; place the profile a
       little further in when that costs the plot almost nothing (a wide sheet
       has spare width, a tight one keeps its room)                        */
    const wideLeft = (REGEN[2] - REGEN[0]) > 640 ? 244 : 204;
    const plotLeft = REGEN[0] + wideLeft;             // room for table titles
    const plotRight = REGEN[2] - 16;
    const axisX = plotLeft - 30;                      // level axis
    const tblX0 = plotLeft;                           // table starts under the plot
    const tblRight = plotRight + 6;
    /* ONE scale for levels and pipes: 28.35 pt per metre (1 : 100) — a metre of
       level and a metre of pipe diameter are the same length on paper.       */
    const PT_PER_M = 28.35;
    const yFor = v => plotTop + (vmax - v) * PT_PER_M;
    const plotH = (vmax - vmin) * PT_PER_M;
    const totalM = rows.reduce((a, r) => a + (num(r.len) || 0), 0) ||
      Math.max(1, rows.length - 1);                   // chainage of the sheet
    const plotW = plotRight - plotLeft;               // the chainage fills the sheet
    /* header rows (assigned after the plot is centred, below):
         PROFILE / SECTION WB / scale   ← caption row
         Air valve, Washout …           ← call-out row
         WB-1  WB-2 …   LEVEL (m)       ← names, on ONE line with the axis title */
    let capY = plotTop - 34, callY = plotTop - 21, nameY = plotTop - 10;
    /* a ruling (horizontal dotted line + level label) for EVERY metre */
    const tickStep = 1;
    const tickList = ticks.slice();
    /* keep the station names off the profile: the top strip of the plot is
       reserved before anything else is placed                              */
    reserve([plotLeft - 4, nameY - 28, plotRight + 4, nameY + 2]);
    /* the value table keeps its place at the bottom of the sheet (like the
       original drawing); the profile is then centred in the band above it so
       the sheet never looks top-heavy                                       */
    let tTop = REGEN[3] - 52 - tTotal;
    plotTop = bandTop;
    const slack = (tTop - 18) - bandTop - plotH;
    if (slack > 60) plotTop = bandTop + Math.min(Math.round(slack * 0.40), 120);
    if (plotTop + plotH > tTop - 16) plotTop = Math.max(bandTop, tTop - 16 - plotH);
    capY = plotTop - 34; callY = plotTop - 21; nameY = plotTop - 10;
    const tBot = tTop + tTotal;
    const matRow = tBot + 15;                         // extra "Material" line
    const chY = tBot + 30;                            // chainage row (clear of the rule)
    const tops = [];
    let cur0 = tTop;
    rowH.forEach(h => { tops.push(cur0); cur0 += h; });
    /* the plot really ends on the lowest level of the data (normally the
       ±0.000 line) — not on the table rule, which would leave a phantom band */
    const plotBottom = Math.min(yFor(vmin) + 2, tTop - 18);
    /* ---- the notes strip (legend + summary) lives UNDER the profile:
       it never covers the drawing, whatever the levels of the sheet are, and
       the utility notes are given the free band above it                     */
    const notesH = 104;                                // compact legend + summary
    const notesTop = plotTop + plotH + 16;            // below the lowest level inked
    let notesY = tTop - notesH - 18;
    if (notesY < notesTop) notesY = Math.min(notesTop, tTop - notesH - 8);
    const notesFit = (notesY + notesH) < tTop - 4;

    /* ---- x positions: EXACTLY 1 m = 28.35 pt, the same as the levels -------
       A profile drawn 1 : 100 is as long on paper as its chainage: a 222.8 m
       sheet becomes 6 315 pt, which does not fit, so the drawn length is capped
       and the whole profile is squeezed horizontally as one piece (the same
       factor for every reach — nothing is moved out of order).             */
    const avail = plotW;                              // chainage fills the sheet
    const chain = [];
    let acc = 0;
    rows.forEach(r => { chain.push(acc); acc += (num(r.len) || 0); });
    /* every reach keeps ITS OWN length: x = chainage × (pt per metre).  A 2.5 m
       reach really is a quarter of a 10 m reach on paper — no minimum spacing,
       so the station columns, the Distance row and the pipe slopes all carry
       the exact distances of the data.                                      */
    const pxPerM = avail / totalM;
    const cols = rows.map((r, i) => plotLeft + chain[i] * pxPerM);
    const hDenom = Math.round(PT_PER_M / pxPerM);     // horizontal scale of this sheet
    const ptPerM = PT_PER_M;                          // vertical 1 m on paper (1 : 100)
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
       else, and their SHAPE never changes: a Ø40 is a 1.1 pt circle, a Ø1800 a
       51 pt circle.  The wall is NOT added for a utility — only the diameter
       counts (it never enters the drawing, the notes or the arithmetic).
       (A tiny floor keeps a hairline pipe from vanishing.)                  */
    const UDIA_DEF = 300;                     // diameter assumed when the box is empty
    const uOD = (diaStr) => diaMM(diaStr, UDIA_DEF) / 1000;   // outside Ø = Ø
    const radOf = (diaStr, dflt) => {
      const od = diaMM(diaStr, dflt === undefined ? UDIA_DEF : dflt) / 1000;
      return Math.max(1.1, od * ptPerM / 2);
    };
    /* caption / legend text: the diameters actually used on this sheet */
    const diaList = (() => {
      const out = [];
      rows.forEach(r => { const d = String(r.dia || '').trim(); if (d && out.indexOf(d) < 0) out.push(d); });
      return out;
    })();
    const diaText = diaList.length ? diaList.join(' / ') : 'DN';

    /* ================================================ sheet frame + caption (legend lower down) */
    txt(REGEN[0] + 18, capY, 'PROFILE', { size: 11.5, weight: 'bold' });
    txt(REGEN[0] + 18 + tw('PROFILE', 11.5) + 14, capY, 'SECTION WB',
      { size: 9, color: '#444444' });
    txt(REGEN[2] - 18, capY, 'V 1:100   H 1:' + hDenom,
      { size: 8, align: 'right', color: '#444444' });
    txt(REGEN[2] - 18, capY + 10, 'V = levels & pipe Ø (1 m = 10 mm paper)   H = chainage (1 m = ' +
      (100 / hDenom * 0.1).toFixed(1) + ' mm paper)',
      { size: 6.6, align: 'right', color: '#666666' });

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
    txt(axisX - 8, nameY, 'LEVEL (m)',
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

    const tagBoxes = [];                        // invert numbers: keep notes off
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
      /* ---- every station: the invert value is written VERTICALLY inside the
         pipe, exactly under its own WB name, ON the dotted line that marks the
         station point.  The pipe takes its slope from that same point and the
         distance row of the table sits on the same column: one vertical line
         carries WB name → dotted station line → invert value → chainage.    */
      let prevTagX = -1e9, tagFlip = 0;
      rows.forEach((r, i) => {
        const inv = num(r.inv);
        if (inv === null) return;
        const x = cols[i];
        const bandPt = sizeOf(r.dia, 1200, r.wall);
        const invY = yFor(inv);                 // invert = bottom edge of the band
        const crownY = invY - bandPt;           // crown = top edge
        /* two stations a couple of metres apart would print their PI on top of
           each other, so the closer one takes the lower half of the band     */
        if (x - prevTagX < 11) tagFlip = 1 - tagFlip; else tagFlip = 0;
        prevTagX = x;
        /* the WB point: one dotted vertical line through the pipe            */
        LINE('dotm', x, crownY, x, invY);
        /* the invert level: simple vertical lettering, on the LEFT of that line
           (a clear gap, nothing written on top of the dotted line)           */
        const s2 = 'PI=' + f3(inv);
        const sz = 6.6, wv = tw(s2, sz);
        const tx = x - 3.6;
        const yMid = tagFlip ? (invY - 1.5) : (crownY + bandPt * 0.5 + wv / 2);
        txt(tx, yMid, s2, { size: sz, rot: -90, align: 'left', color: '#8a0000' });
        reserve([tx - 6, crownY - 2, x + 2, invY + 2]);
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
    const obstacles = [];                  // rings / notes the masts must dodge
    const noteBoxes = [];                  // utility notes already written
    const pipes = items.filter(it => it.u.type !== 'label')
      .sort((a, b) => diaMM(b.u.dia || b.u.text, 300) - diaMM(a.u.dia || a.u.text, 300));

    /* ---------------- pass 1: where does every crossing pipe sit? ----------
       the utility section is drawn AT ITS OWN INVERT LEVEL (exact, 1 : 100);
       only when two of them would collide are they nudged apart.            */
    pipes.forEach(it => {
      const u = it.u;
      let x = it.x;
      const R = radOf(u.dia || u.text, 300);
      /* keep a big section inside the sheet: it may slide off its rail a little
         rather than run over the level axis or off the page                 */
      x = Math.min(Math.max(x, axisX + R + 5), REGEN[2] - R - 4);
      it.x = x;
      const glv = glAt(x);
      const yTop = glv !== null ? yFor(glv) : plotTop;
      const lvl = num(u.level);
      const autoLvl = glv !== null ? glv - 1.5 : null;   // nothing entered: 1.5 m under GL
      const useLvl = lvl !== null ? lvl : autoLvl;
      /* the pipe sits ON its invert: the bottom of the ring is the invert level
         (that is what PI means), so the ring grows upwards from there        */
      const yC = useLvl !== null ? (yFor(useLvl) - R) : yTop + 26;
      const yMin = plotTop + R + 4;                  // stays inside the plot
      const yMax = plotBottom - R - 4;
      let sy = Math.min(Math.max(yC, yMin), yMax);
      for (let g = 0; g < 8 && clash(x, sy, R); g++) sy = Math.min(sy + 2 * R + 5, yMax);
      taken.push([x - R, sy - R, x + R, sy + R]);
      it.sy = sy; it.R = R; it.useLvl = useLvl; it.glv = glv;
      it.glY = glv !== null ? yFor(glv) : yTop;
      obstacles.push([x - R - 1, sy - R - 1, x + R + 1, sy + R + 1]);
    });

    /* ---------------- pass 2: the dotted rail + the note ON the rail ------
       The dotted rail starts at the ground level, runs down through the pipe
       section and stops on the ±0.000 line.  The note of that crossing is
       written VERTICALLY, straight on top of the rail:
           PI=<invert of the utility>       (level above ±0.000)
           <name>
           GL=<ground level>                (level above the top of the pipe)
       Two crossings whose rails are too close simply write on two columns.  */
    /* a sheet where the vertical notes cannot all fit (many crossings jammed
       together) switches to flat labels in a clean row under the profile —
       decided per sheet so one sheet never mixes both styles                */
    const xsSorted = pipes.map(q => q.x).sort((a, b) => a - b);
    let minGap = 1e9;
    for (let i = 1; i < xsSorted.length; i++) minGap = Math.min(minGap, xsSorted[i] - xsSorted[i - 1]);
    /* only a genuinely jammed pair (a couple of metres apart) forces the whole
       sheet to flat labels — otherwise the notes stay vertical and the column
       search below shifts the crowded ones sideways                     */
    const horizontal = pipes.length >= 3 && minGap < 7;
    const rails = [];                        // drawn once the notes are placed
    pipes.forEach(it => {
      const u = it.u, x = it.x, sy = it.sy, R = it.R, useLvl = it.useLvl;
      const glYv = it.glY;
      /* the pipe section: a CIRCLE whose size is the pipe's own size at 1 : 100
         (the shape never changes, only the diameter does)                    */
      POLY('frame', arcPts(x, sy, R, 0, Math.PI * 2, 24), true);
      if (R >= 4.6) POLY('line', arcPts(x, sy, R - 2.2, 0, Math.PI * 2, 20), true);
      reserve([x - R - 1, sy - R - 1, x + R + 1, sy + R + 1]);

      /* ---- the note, written VERTICALLY straight on the rail ------------
         ONE line of vertical lettering, read bottom → top:
             <name>   PI=<invert>   GL=<ground level>
         and it starts a little ABOVE the ±0.000 line, so the dotted rail is
         clearly seen running up to the text.  The rail is masked behind the
         letters.  Let the wall go: only the diameter is ever used.         */
      const nm = String(u.text || '').trim() || 'utility';
      const glShown = it.glv !== null ? it.glv : num(u.gl);
      const piTxt = useLvl !== null ? 'PI=' + f3(useLvl) : '';
      const glTxt = glShown !== null ? 'GL=' + f3(glShown) : '';
      /* the dotted rail is drawn to a stop we choose here, so it can end just
         under the note instead of running behind the lettering              */
      let railGap = null;      // [yTop, yBottom] of the lettering, kept free of dots

      /* what is NOT free along a column: the main pipe band, other rings,
         invert tags and the station names at the top                       */
      const blocked = (xa, ya, xb, yb) => {
        if (ya > yb) { const t2 = ya; ya = yb; yb = t2; }
        for (let i = 0; i < rows.length; i++) {
          const iv = num(rows[i].inv);
          if (iv === null) continue;
          const a = yFor(iv), b = a - sizeOf(rows[i].dia, 1200, rows[i].wall);
          const xi = cols[i];
          const xj = (cols[i + 1] !== undefined) ? cols[i + 1] : xi + 60;
          if (xb < xi - 2 || xa > xj + 2) continue;
          if (yb > Math.min(a, b) - 3 && ya < Math.max(a, b) + 3) return true;
        }
        for (const q of pipes) {
          if (q === it) continue;
          if (xb < q.x - q.R - 3 || xa > q.x + q.R + 3) continue;
          if (yb > q.sy - q.R - 3 && ya < q.sy + q.R + 3) return true;
        }
        for (const b of tagBoxes) {
          if (xb < b[0] - 1 || xa > b[2] + 1) continue;
          if (yb > b[1] - 1 && ya < b[3] + 1) return true;
        }
        for (const b of noteBoxes) {
          if (xb < b[0] - 6 || xa > b[2] + 6) continue;
          if (yb > b[1] - 3 && ya < b[3] + 3) return true;
        }
        return false;
      };
      /* why a column is not free: 'band' (the main pipe / invert tag),
         'ring' (another utility section) or 'note' (already written text)   */
      const blockedBy = (xa, ya, xb, yb) => {
        if (ya > yb) { const t2 = ya; ya = yb; yb = t2; }
        for (let i = 0; i < rows.length; i++) {
          const iv = num(rows[i].inv);
          if (iv === null) continue;
          const a = yFor(iv), b = a - sizeOf(rows[i].dia, 1200, rows[i].wall);
          const xi = cols[i];
          const xj = (cols[i + 1] !== undefined) ? cols[i + 1] : xi + 60;
          if (xb < xi - 2 || xa > xj + 2) continue;
          if (yb > Math.min(a, b) - 3 && ya < Math.max(a, b) + 3) return 'band';
        }
        for (const b of tagBoxes) {
          if (xb < b[0] - 1 || xa > b[2] + 1) continue;
          if (yb > b[1] - 1 && ya < b[3] + 1) return 'band';
        }
        for (const q of pipes) {
          if (q === it) continue;
          if (xb < q.x - q.R - 3 || xa > q.x + q.R + 3) continue;
          if (yb > q.sy - q.R - 3 && ya < q.sy + q.R + 3) return 'ring';
        }
        for (const b of noteBoxes) {
          if (xb < b[0] - 6 || xa > b[2] + 6) continue;   // clear air between notes
          if (yb > b[1] - 3 && ya < b[3] + 3) return 'note';
        }
        return null;
      };
      const freeSpans = (xc, ya, yb) => {
        const out = [];
        let startY = ya;
        const step = 1.5;
        for (let yy = ya; yy <= yb + 1e-6; yy += step) {
          if (blocked(xc - 2, yy - step, xc + 2, yy)) {
            if (yy - step - startY > 5) out.push([startY, yy - step, blockedBy(xc - 2, yy - step, xc + 2, yy)]);
            startY = yy;
          }
        }
        if (yb - startY > 5) out.push([startY, yb, null]);
        return out;
      };
      /* TWO vertical columns side by side on the rail, both starting a little
         above the ±0.000 line:  the name (left) and PI + GL (right).  That is
         the pairing the drawing needs, and it keeps every line short enough to
         sit in the clear band between 0.000 and the pipe band.             */
      const SZ = 6.5;
      const yZeroTop = yFor(0) - 6;                  // just above the zero line
      const nameCol = x - 7.6;
      const levCol = x + 4.4;
      const wName = tw(nm, SZ);
      const levStr = [piTxt, glTxt].filter(Boolean).join('   ') || piTxt || '';
      const wLev = tw(levStr, SZ);
      /* the room between ±0.000 and the lowest thing above it in each column */
      /* the free strip that contains the ±0.000 line, and where its top is: the
         text starts 6 pt above 0.000, or lower if the band is close above    */
      /* the best free strip of this column: the one that carries the ±0.000
         line is preferred (that is where the note belongs); when the pipe band
         comes too close to 0.000 the note still stays VERTICAL — it moves into
         the nearest clear strip and the rail is masked around it.          */
      const stripAt = (xc, need) => {
        const spans = freeSpans(xc, plotTop + 3, plotBottom - 3)
          .filter(q => (q[1] - q[0]) >= need);
        if (!spans.length) return null;
        const zeroSp = spans.filter(q => q[1] >= yZeroTop - 2 && q[0] <= yZeroTop)
          .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
        if (zeroSp) return { yb: Math.min(yZeroTop, zeroSp[1] - 1), sp: zeroSp, score: 0 };
        const near = spans.map(q => ({ q: q, d: Math.min(Math.abs(q[1] - yZeroTop), Math.abs(q[0] - yZeroTop)) }))
          .sort((a, b) => a.d - b.d)[0];
        return { yb: near.q[1] - 1, sp: near.q, score: 1 + near.d / 1000 };
      };
      const need = Math.max(wName, wLev);
      /* the note keeps its two columns ON the rail when the rail is free just
         above ±0.000.  If a big section (a Ø1800, say) sits there, the pair of
         columns is shifted sideways — only for its own length — and a short
         leader ties it back to its rail, so nothing is lost or overprinted. */
      let nameAt = nameCol, levAt = levCol, best = null;
      let why = null;
      const offsets = [0, 26, -26, 52, -52, 78, -78, 104, -104, 130, -130];
      /* the pair is tested as ONE block (name column + level column), so two
         neighbouring notes can never be shifted into each other            */
      for (const dx of offsets) {
        const nc = nameCol + dx, lc = levCol + dx;
        if (nc - 4 < plotLeft || lc + 4 > plotRight) continue;
        /* first just above ±0.000 (where the note belongs); when the main pipe
           is too close to zero, the pair hangs UNDER the zero line instead —
           exactly how the source drawing writes these labels                */
        /* the note lives UNDER the ±0.000 line: name in the first column and
           PI / GL in the second, both reading upwards from just below zero, so
           the dotted rails down to 0.000 stay perfectly visible above it.  */
        const startY = zeroY + 7 + need;           // whole note below ±0.000
        for (let k = 0; k < 4; k++) {
          const yb = startY + k * (need + 7);
          if (yb + 2 > notesY - 6) break;           // clear of the legend box
          why = blockedBy(nc - 5, yb - need, lc + 5, yb);
          if (why && why !== 'note') continue;
          if (blocked(nc - 5, yb - need, lc + 5, yb)) continue;
          if (lc + 5 > plotRight || nc - 5 < plotLeft) continue;
          /* no other rail may run through the pair of columns               */
          const railIn = pipes.some(q => q !== it &&
            (q.x > nc - 6 && q.x < lc + 6) &&
            (q.sy + q.R > yb - need - 2) && (q.sy - q.R < yb + 2));
          if (railIn) continue;
          const pen = Math.min(Math.abs(dx), 24) / 12;
          if (!best || pen < best.pen) best = { dx: dx, yb: yb, pen: pen };
          break;
        }
      }
      let drawn = false;
      /* a sheet with a single crossing (or two) is never crowded: if the column
         search found nothing free, write that one note anyway under ±0.000 so
         the information is never lost                                          */
      if (!best && pipes.length <= 2) {
        best = { dx: 0, yb: zeroY + 7 + need, pen: 99 };
      }

      if (best) {
        nameAt = nameCol + best.dx; levAt = levCol + best.dx;
        const yb = best.yb;
        txt(nameAt, yb, nm, { size: SZ, rot: -90, align: 'left', color: '#1c1c1c', weight: 'bold' });
        txt(levAt, yb, levStr, { size: SZ, rot: -90, align: 'left', color: '#1c1c1c' });
        railGap = [yb - Math.max(wName, wLev) - 4, yb + 9];   // clear of the letters
        /* the black station line steps aside for the same strip             */
        const noteW = Math.max(wName, wLev);
        const noteBox = [nameAt - 4, yb - noteW - 1, levAt + 4, yb + 1];
        obstacles.push(noteBox);
        noteBoxes.push(noteBox);
        /* a short leader when the note had to leave its own rail            */
        if (Math.abs(best.dx) > 2) {
          const yLead = Math.min(railGap[1] + 2, plotBottom - 2);
          LINE('lead', x, yLead, (best.dx < 0 ? levAt + 3 : nameAt - 3), yLead);
        }
        it.noteAt = [nameAt, levAt, railGap[0], railGap[1]];
        drawn = true;
      }
      /* remember the rail: ground level → the pipe → ±0.000, with a gap where
         the note is written so no dotted line ever crosses the lettering   */
      rails.push({ x: x, top: Math.min(glYv, sy - R), bottom: Math.max(sy + R, zeroY + 2),
        gap: railGap });

      /* nothing free near the rail: write the note in three short VERTICAL
         columns (name / PI / GL) just under the ±0.000 line — a short string
         always fits where a long one cannot                              */
      if (!drawn) {
        const s3 = 6.4;
        const strs = [nm, piTxt, glTxt].filter(Boolean);
        const need3 = Math.max.apply(null, strs.map(q => tw(q, s3)));
        const yb3 = zeroY + 6 + need3;
        if (yb3 < tTop - 6) {
          const xs3 = [x - 9.5, x + 2.5, x + 14.5];
          strs.forEach((q, k) => txt(xs3[k], yb3, q, { size: s3, rot: -90, align: 'left',
            color: '#1c1c1c', weight: k === 0 ? 'bold' : 'normal' }));
          /* a short leader from the rail down to the little block */
          LINE('lead', x, yFor(0) + 2, x, yb3 - need3 - 2);
          it.noteAt = [xs3[0], xs3[2], yb3 - need3, yb3];
          drawn = true;
        }
      }
    });

    /* the dotted rails (drawn now so they can stop under their own note) */
    rails.forEach(r => {
      if (r.gap) {
        const g0 = r.gap[0], g1 = r.gap[1];            // top / bottom of the note
        if (r.top < g0 - 2) LINE('dotm', r.x, r.top, r.x, g0 - 2);   // upper piece
        if (g1 + 2 < r.bottom - 8) LINE('dotm', r.x, g1 + 2, r.x, r.bottom); // zero piece
      } else if (r.top < r.bottom) {
        LINE('dotm', r.x, r.top, r.x, r.bottom);
      }
    });

    /* air valves / washouts / bridge names above the masts */
    callouts.forEach(c => {
      /* call-outs sit one row above the station names, on their own mast */
      const w = tw(c.text, 7.8) + 6;
      const left = Math.min(Math.max(c.x - w / 2, plotLeft), plotRight - w);
      reserve([left, callY - 8, left + w, callY + 2]);
      txt(left + w / 2, callY, c.text, { size: 7.8, align: 'center', weight: 'bold' });
      LINE('line', c.x, callY + 3, c.x, plotTop - 1);
    });

    /* ================================================ station masts + names */
    rows.forEach((r, i) => {
      const x = cols[i];
      const gl = num(r.gl);
      const glY = gl !== null ? yFor(gl) : plotBottom;
      LINE('frame', x, plotTop, x, glY);
    });
    /* ---- every WB point gets ONE black vertical line straight down to the
       ±0.000 level (it also carries the ground level down to the invert and
       the chainage, which is what a station line is for on a profile).  Where
       a utility ring or its note sits on that line, the line steps aside for
       the glyph and carries on underneath.                               */
    {
      rows.forEach((r, i) => {
        const x = cols[i];
        if (x === undefined) return;
        const gl0 = num(r.gl);
        const yTopS = gl0 !== null ? yFor(gl0) : plotTop;
        const yEnd = zeroY;
        const hit = (ya, yb) => obstacles.some(b =>
          x > b[0] - 1.4 && x < b[2] + 1.4 && yb > b[1] && ya < b[3]);
        let y = yTopS, guard = 0;
        while (y < yEnd - 0.6 && guard++ < 60) {
          /* is anything in the way in the next 1 pt? walk down to it */
          let block = null;
          obstacles.forEach(b => {
            if (x > b[0] - 1.4 && x < b[2] + 1.4 && b[3] > y && b[1] < yEnd) {
              if (!block || b[1] < block[1]) block = b;
            }
          });
          if (!block) break;
          const stop = Math.max(y, block[1] - 1.2);
          if (stop > y + 0.4) LINE('frame', x, y, x, stop);
          y = Math.max(stop, block[3] + 1.2);
        }
        if (y < yEnd - 0.4) LINE('frame', x, y, x, yEnd);
      });
    }
    {
      const SZN = 7.8;
      /* three name rows: stations a couple of metres apart (WB-2 → WB-3 is
         2.5 m) are written on the next row up instead of on top of each other */
      const rowsY = [nameY, nameY - 9.5, nameY - 19];
      const lastRight = [-1e9, -1e9, -1e9];
      rows.forEach((r, i) => {
        const x = cols[i];
        const label = 'WB-' + stNo(i);
        const w = tw(label, SZN);
        for (let rw = 0; rw < rowsY.length; rw++) {
          const bx = Math.min(Math.max(x - w / 2, plotLeft), plotRight - w);
          if (bx < lastRight[rw] + 4) continue;
          if (bx + w > plotRight) return;            // no room: leave it off
          txt(bx, rowsY[rw], label, { size: SZN, weight: 'bold' });
          LINE('line', x, rowsY[rw] + 2, x, plotTop - 1);  // leader down to the mast
          lastRight[rw] = bx + w;
          return;
        }
      });
    }


    /* ================================================ legend + data summary
       the band under the pipe is free: fill it with the legend (left) and a
       short data summary (right) instead of leaving the sheet empty          */
    (function notes() {
      if (!notesFit) return;
      const by = notesY, bh = notesH;

      /* ---------- legend (left) — kept small and out of the way ---------- */
      const bx = plotLeft + 10, bw = 268;
      LINE('line', bx, by, bx + bw, by);
      LINE('line', bx, by + bh, bx + bw, by + bh);
      LINE('line', bx, by, bx, by + bh);
      LINE('line', bx + bw, by, bx + bw, by + bh);
      txt(bx + 8, by + 12, 'LEGEND', { size: 6.8, weight: 'bold', color: '#555555' });

      const c1 = bx + 8, c2 = bx + 142, r1 = by + 26, r2 = by + 44, r3 = by + 62;
      LINE('frame', c1, r1, c1 + 18, r1);
      for (let i = 0; i < 3; i++) LINE('line', c1 + 3 + i * 5, r1, c1 + 4.4 + i * 5, r1 - 2.8);
      txt(c1 + 24, r1 + 2.6, 'Ground level', { size: 6.6 });

      LINE('red', c1, r2 - 2, c1 + 18, r2 - 2);
      LINE('red', c1, r2 + 2, c1 + 18, r2 + 2);
      txt(c1 + 24, r2 + 2.6, 'Main pipe — band = dia', { size: 6.6 });

      const sx0 = c1 + 9, sy0 = r3 - 1;
      POLY('frame', arcPts(sx0, sy0, 3.6, 0, Math.PI * 2, 16), true);
      LINE('dotm', sx0, r3 - 8, sx0, r3 - 5);
      LINE('dotm', sx0, r3 + 3, sx0, r3 + 6);
      txt(c1 + 24, r3 + 2.6, 'Utility pipe + rail to 0.000', { size: 6.6 });

      LINE('frame', c2, r1, c2, r1 + 8);
      txt(c2 + 16, r1 + 2.6, 'Station (WB)', { size: 6.6 });
      LINE('dash', c2, r2 - 2, c2 + 16, r2 - 2);
      txt(c2 + 16, r2 + 2.6, 'Level grid (dotted)', { size: 6.6 });
      txt(c2, r3 + 2.6, 'V 1:100   H 1:' + hDenom, { size: 6.6 });
      /* the arithmetic of the drawing, spelled out under the legend rows  */
      txt(c1, r3 + 15, 'PI = invert level    GL = ground level',
        { size: 6.4, color: '#555555' });
      txt(c1, r3 + 23, 'CV = cover = GL - PI - 1.206 m  (outside Ø of DN1200)',
        { size: 6.4, color: '#555555' });
      txt(c2, r3 + 15, 'Length = distance - previous distance',
        { size: 6.4, color: '#555555' });

      /* ---------- data summary (right) ---------- */
      const gls = [], invs = [], dps = [], gis = [], wa = [], od = [];
      rows.forEach(r => {
        const g = num(r.gl), iv = num(r.inv), d = depthOf(r);
        if (g !== null) gls.push(g);
        if (iv !== null) invs.push(iv);
        if (d !== null) dps.push(d);
        if (g !== null && iv !== null) gis.push(g - iv);
        wa.push(wallMM(r) / 1000); od.push(outerCoverM(r));
      });
      const mn = a => a.length ? Math.min.apply(null, a) : null;
      const mx = a => a.length ? Math.max.apply(null, a) : null;
      const nSt = rows.length;
      const totL = chainage(sheet, nSt - 1) + (nSt ? (num(rows[nSt - 1].len) || 0) : 0);
      const sw = 262, sx = plotRight - sw;
      LINE('line', sx, by, sx + sw, by);
      LINE('line', sx, by + bh, sx + sw, by + bh);
      LINE('line', sx, by, sx, by + bh);
      LINE('line', sx + sw, by, sx + sw, by + bh);
      txt(sx + 8, by + 12, 'SUMMARY', { size: 6.8, weight: 'bold', color: '#555555' });
      const items = [
        ['Stations', nSt + '   (WB-' + stNo(0) + ' … WB-' + stNo(nSt - 1) + ')'],
        ['Total length', f1(totL) + ' m'],
        ['Ground level', f3(mn(gls)) + ' … ' + f3(mx(gls)) + ' m'],
        ['Invert level', f3(mn(invs)) + ' … ' + f3(mx(invs)) + ' m'],
        ['Pipe depth (GL-Invert)', f3(mn(gis)) + ' … ' + f3(mx(gis)) + ' m'],
        ['Cover depth', f3(mn(dps)) + ' … ' + f3(mx(dps)) + ' m'],
        ['Outside Ø (for cover)', 'Ø' + (mn(od) === mx(od) ? String(Math.round(mn(od) * 1000)) :
          Math.round(mn(od) * 1000) + '…' + Math.round(mx(od) * 1000))],
        ['Wall / lining', (mn(wa) === mx(wa) ? String(Math.round(mn(wa) * 1000)) :
          Math.round(mn(wa) * 1000) + '…' + Math.round(mx(wa) * 1000)) + ' mm']
      ];
      items.forEach((it, i) => {
        const yy = by + 26 + i * 9.6;
        txt(sx + 8, yy, it[0], { size: 6.6, color: '#555555' });
        txt(sx + sw - 8, yy, it[1], { size: 6.6, align: 'right', weight: 'bold' });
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
      const by = notesY + notesH + 6;                      // under the notes strip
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
    /* the row titles sit on the LEFT, in the gutter, right-aligned against the
       table edge — a little tighter than the drawing's old labels so the whole
       block reads as one column                                          */
    ROWS_DEF.forEach((rw, k) => {
      const base = tops[k] + (rw.rot ? 13.6 : 12.4);   // baselines far enough apart
      txt(tblX0 - 15, base, rw.label, { size: TITLE, align: 'right', weight: 'bold' });
    });
    txt(tblX0 - 15, matRow, 'Material', { size: TITLE, align: 'right', weight: 'bold' });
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
          vcell(cols[i] + 3, tops[k] + Math.min(rowH[k] - 4, wv2 + 4), g, { size: sz });
        }
      });
    });
    for (let i = 0; i < rows.length - 1; i++) {
      const mid = (cols[i] + cols[i + 1]) / 2;   // centred in its own reach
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
      slopeOf: slopeOf, depthOf: depthOf, outerCoverM: outerCoverM, f3: f3, f1: f1, num: num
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

  return { build, chainage, num, depthOf, outerCoverM, OD_COVER_M, slopeOf, f3, f1, diaMM, REGEN,
           levelAtOff: levelAtOff, outerM: outerM, wallMM: wallMM };
})();
