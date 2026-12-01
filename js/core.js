/* =============================================================
   core.js — document model, defaults, text resolution, storage
   ============================================================= */
window.APP = (function () {
  'use strict';

  const DATA = window.PROFILE_DATA;
  const SEED = window.PROFILE_SEED || {};
  const DOC_VERSION = 3;      // bump when the drawing data itself is re-issued
  const STORE_KEY = 'profile-editor-doc-v2';
  const OLD_KEY = 'profile-editor-doc-v1';

  /* pen styles for the generated geometry */
  const PENS = {
    frame: { color: '#1a1a1a', width: 0.7 },   // axis, ground line, masts
    fig:   { color: '#000000', width: 1.6 },   // thick table rules / outer frame
    line:  { color: '#3c3c3c', width: 0.35 },  // thin table rules
    thick: { color: '#000000', width: 1.2 },   // kept for older documents
    grid:  { color: '#c8c8c8', width: 0.2 },   // level rules (kept for old docs)
    gridV: { color: '#dcdcdc', width: 0.16 },  // station lines + hatching
    /* level grid: HORIZONTAL DOTTED lines; dash = [on, off, on, off] in pt */
    dash:     { color: '#9a9a9a', width: 0.35, dash: [1.1, 2.2] },
    dashZero: { color: '#555555', width: 0.5,  dash: [1.6, 1.9] },   // ±0.000 line
    lead:     { color: '#333333', width: 0.4,  dash: [1.0, 1.8] },   // utility leader
    dotm:     { color: '#3a3a3a', width: 0.7,  dash: [1.6, 1.6] },   // utility rail (dotted)
    white: { color: '#ffffff', width: 0.5 },   // mask: hides a rail behind text
    solid: { color: '#1a1a1a', width: 0.6 },   // filled arrow heads / solid marks
    red:   { color: '#e00000', width: 1.15 },  // pipe + invert band
    blue:  { color: '#0000ff', width: 0.9 }
  };
  const NS = 'http://www.w3.org/2000/svg';

  /* baseline offset inside a (line-height:1) text box, tuned for Arial/Times */
  const BASELINE = 0.845;

  const sheetNums = DATA.sheets.filter(s => s.num > 0).map(s => s.num);

  function pageIndexForSheet(num) {
    for (let i = 0; i < DATA.pages.length; i++) if (DATA.pages[i].sheet === num) return i;
    return 0;
  }

  /* ---------------- default document (built from the original PDF) ---------- */
  function buildDefaultDoc() {
    if (!DATA || !DATA.pages || !DATA.pages.length || !SEED) {
      throw new Error('drawing data missing — js/data.js / js/seed.js not loaded');
    }
    const pi = pageIndexForSheet(1);
    const d = DATA.pages[pi].defaults;
    const sheets = {};
    sheetNums.forEach(num => {
      const p = DATA.pages[pageIndexForSheet(num)];
      const x = p.defaults;
      sheets[num] = {
        title: (x.drawingTitle || []).slice(),
        number: (x.drawingNumber || [''])[0] || '',
        date: (x.date || [''])[0] || '',
        revision: (x.revision || [''])[0] || ''
      };
    });
    /* seed rows / utilities from the original drawing */
    const sheetsData = {};
    sheetNums.forEach(num => {
      const sd = SEED[num];
      if (!sd) return;
      const rows = sd.stations.map((st, i) => ({
        gl: st.gl, inv: st.inv,
        len: st.len !== undefined && st.len !== null ? st.len : '',
        dia: st.dia || 'DN1200',
        wall: '', mat: 'GRP', depth: ''
      }));
      sheetsData[num] = {
        rows: rows,
        utils: (sd.utils || []).map(u => ({
          type: u.type, text: u.text, station: u.station,
          dia: u.dia === null || u.dia === undefined ? null : u.dia,
          wall: '', off: u.off, level: u.level, gl: null
        }))
      };
    });
    const cover = DATA.pages[0].defaults || {};
    const sched = (DATA.pages[pi].fields._schedule.rows || []).map(r => ({
      rev: r.cells.rev || '', desc: r.cells.desc || '', date: r.cells.date || ''
    }));
    return {
      version: DOC_VERSION,
      useGenerator: true,
      project: {
        contractTitle: (d.contractTitle || []).slice(),
        contractNumber: (d.contractNumber || [''])[0] || '',
        employer: (d.employer || []).slice(),
        engineer: (d.engineer || [''])[0] || '',
        contractor: (d.contractor || [''])[0] || '',
        stage: (d.stage || [''])[0] || '',
        speciality: (d.speciality || [''])[0] || '',
        scale: (d.scale || [''])[0] || '',
        designedName: (d.designedName || [''])[0] || '',
        designedRole: (d.designedRole || [''])[0] || '',
        checkedName: (d.checkedName || [''])[0] || '',
        agreedName: (d.agreedName || [''])[0] || '',
        submittedName: (d.submittedName || [''])[0] || ''
      },
      cover: {
        title: (cover.coverTitle || []).slice(),
        date: (cover.coverDate || [''])[0] || ''
      },
      sheets: sheets,
      sheetData: sheetsData,
      schedule: sched,
      autoSyncRevision: true,
      overrides: {}
    };
  }

  /* ---------------- state ---------------- */
  const state = {
    doc: null,
    page: pageIndexForSheet(1),      // current page index
    zoom: 1,
    fitMode: true
  };

  /* a saved document can come from any older build: make sure every sheet
     really has rows / utils and that each row is an object (an undefined row or
     a row without `len` used to stop the whole app from starting)            */
  function sanitiseDoc(d, fresh) {
    d.project = Object.assign({}, fresh.project, d.project || {});
    d.cover = Object.assign({}, fresh.cover, d.cover || {});
    d.sheets = Object.assign({}, fresh.sheets, d.sheets || {});
    Object.keys(fresh.sheets).forEach(num => {
      d.sheets[num] = Object.assign({}, fresh.sheets[num], d.sheets[num] || {});
      if (!Array.isArray(d.sheets[num].title)) d.sheets[num].title = (fresh.sheets[num].title || []).slice();
    });
    if (!Array.isArray(d.schedule)) d.schedule = (fresh.schedule || []).slice();
    d.sheetData = d.sheetData || {};
    Object.keys(fresh.sheetData).forEach(num => {
      const good = fresh.sheetData[num];
      let sd = d.sheetData[num];
      if (!sd || typeof sd !== 'object') { d.sheetData[num] = good; return; }
      sd.rows = Array.isArray(sd.rows) ? sd.rows.filter(r => r && typeof r === 'object') : [];
      if (!sd.rows.length) sd.rows = good.rows;
      sd.rows.forEach(r => {
        if (r.len === undefined || r.len === null) r.len = '';
        if (r.gl === undefined) r.gl = '';
        if (r.inv === undefined) r.inv = '';
        if (r.wall === undefined) r.wall = '';
      });
      if (!Array.isArray(sd.utils)) sd.utils = [];
      sd.utils = sd.utils
        .filter(u => u && typeof u === 'object')
        .map(u => ({
          type: u.type === 'label' ? 'label' : 'conn',
          text: u.text === undefined || u.text === null ? '' : String(u.text),
          station: u.station,
          dia: u.dia === undefined || u.dia === null || u.dia === '' ? null : u.dia,
          wall: u.wall === undefined || u.wall === null || u.wall === '' ? '' : u.wall,
          off: u.off === undefined || u.off === null ? 0 : u.off,
          level: u.level === undefined || u.level === null || u.level === '' ? null : u.level,
          /* ground level is the other half of the invert (see utilEditor) */
          gl: u.gl === undefined || u.gl === null || u.gl === '' ? null : u.gl
        }));
    });
    d.useGenerator = true;            // the data table is the only source now
    d.version = DOC_VERSION;
    d.overrides = d.overrides && typeof d.overrides === 'object' ? d.overrides : {};
    return d;
  }

  /* Documents saved before the data update of rev. 3 keep their titles, cover
     and schedule, but their station / utility tables are rebuilt from the new
     drawing data (the rows and utilities of the project itself).            */
  function migrate(d) {
    const fresh = buildDefaultDoc();
    if (!d) return fresh;
    if (d.version === DOC_VERSION) return sanitiseDoc(d, fresh);
    if (d.version === 2) {
      const keep = { project: d.project, cover: d.cover, sheets: d.sheets,
        schedule: d.schedule, overrides: d.overrides, autoSyncRevision: d.autoSyncRevision };
      const kept = sanitiseDoc(fresh, fresh);
      Object.keys(keep).forEach(k => { if (keep[k] !== undefined) kept[k] = keep[k]; });
      return sanitiseDoc(kept, fresh);
    }
    /* v1 -> v2: keep the title-block / schedule edits, (re)build the data tables */
    fresh.project = d.project || fresh.project;
    fresh.cover = d.cover || fresh.cover;
    fresh.schedule = d.schedule || fresh.schedule;
    fresh.autoSyncRevision = d.autoSyncRevision !== false;
    fresh.sheets = Object.assign(fresh.sheets, d.sheets || {});
    return sanitiseDoc(fresh, fresh);
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(OLD_KEY);
      if (raw) { state.doc = migrate(JSON.parse(raw)); return; }
    } catch (e) {
      /* corrupt / half-written storage: start from the drawing itself */
      console.warn('stored edits could not be read, starting fresh', e);
      try { localStorage.removeItem(STORE_KEY); } catch (e2) {}
    }
    state.doc = buildDefaultDoc();
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state.doc)); } catch (e) {}
  }
  function resetDoc() {
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
    state.doc = buildDefaultDoc();
  }

  /* ---------------- fonts + measuring ---------------- */
  const FONT_STACK = {
    sans: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
    serif: '"Times New Roman", Times, serif'
  };
  function fontInfo(fontIdx) {
    const name = DATA.fonts[fontIdx] || 'ArialMT';
    const serif = /Times/i.test(name);
    const bold = /Bold/i.test(name) || /-Bd/i.test(name);
    return { serif, bold, css: (bold ? 'bold ' : '') + '' };
  }

  const mcan = document.createElement('canvas');
  const mctx = mcan.getContext('2d');
  function measure(text, size, fontIdx) {
    const f = fontInfo(fontIdx);
    mctx.font = (f.bold ? 'bold ' : '') + size + 'px ' + (f.serif ? FONT_STACK.serif : FONT_STACK.sans);
    return mctx.measureText(text).width;
  }

  /* ---- per-text width ratio: the source drawing squeezes/stretches some
     labels (AutoCAD width factor). We keep the same visual width ratio so an
     edited drawing looks exactly like the original. ---- */
  const ratioCache = new Map();
  function widthRatio(pageIdx, t) {
    const key = pageIdx + ':' + t.i;
    if (ratioCache.has(key)) return ratioCache.get(key);
    if (t.rot) { ratioCache.set(key, 1); return 1; }   // bbox of vertical text is its height
    const nat = measure(t.text, t.size, t.font);
    let r = nat > 0 ? t.w / nat : 1;
    if (!isFinite(r) || r <= 0 || r > 3 || t.text.trim().length < 2) r = 1;
    ratioCache.set(key, r);
    return r;
  }

  /* texts that were laid out centred inside table cells */
  const NUMERIC_RE = /^[+\-−]?[\d.,\s‰%Øø()x×\/]*$/;
  function isCellLike(txt, size) {
    const s = (txt || '').trim();
    if (!s) return true;
    if (size !== undefined && size <= 12.2) return true;   // drawing annotations are centred on their cell
    if (NUMERIC_RE.test(s)) return true;
    if (/^(DN|dn)\d+/.test(s)) return true;
    if (/^\d*HDPE/i.test(s)) return true;
    if (s === 'GRP') return true;
    return false;
  }

  /* ---------------- value lookup for keyed texts ---------------- */
  function fieldValue(pageIdx, key) {
    const page = DATA.pages[pageIdx];
    const doc = state.doc;
    const [name, slotStr] = key.split('#');
    const slot = parseInt(slotStr, 10) || 0;
    /* every lookup is defensive: a saved document from an older build may be
       missing whole blocks (cover / project / sheets) and must still open    */
    const project = doc.project || {};
    const cover = doc.cover || {};
    if (name === 'coverTitle') return (cover.title || [])[slot];
    if (name === 'coverDate') return cover.date;
    if (page.sheet === null) return null;
    const sh = (doc.sheets || {})[page.sheet] || {};
    switch (name) {
      case 'contractTitle': return Array.isArray(project.contractTitle) ? project.contractTitle[slot] : project.contractTitle;
      case 'employer': return Array.isArray(project.employer) ? project.employer[slot] : project.employer;
      case 'drawingTitle': return Array.isArray(sh.title) ? sh.title[slot] : sh.title;
      case 'drawingNumber': return sh.number === undefined ? '' : sh.number;
      case 'date': return sh.date === undefined ? '' : sh.date;
      case 'revision': return sh.revision === undefined ? '' : sh.revision;
      default: return project[name];
    }
  }

  /* ---------------- resolve every text of a page for the current doc -------- */
  function resolveTexts(pageIdx) {
    const page = DATA.pages[pageIdx];
    const ov = (state.doc.overrides || {})[pageIdx] || {};
    const out = [];
    for (const t of page.texts) {
      let text = t.text;
      let align = null;          // null => derive from geometry
      let anchor = t.x;          // left edge or centre
      if (t.key) {
        if (t.key.indexOf('schedule#') === 0) {
          const parts = t.key.split('#');      // schedule#row#col
          const row = (state.doc.schedule || [])[parseInt(parts[1], 10)];
          if (!row) continue;                  // row removed -> hide
          text = row[parts[2]] !== undefined ? String(row[parts[2]]) : '';
          align = 'center'; anchor = t.cx;
        } else {
          const v = fieldValue(pageIdx, t.key);
          if (v === undefined || v === null) continue;
          text = String(v);          // alignment decided below
        }
      }
      if (ov[t.i] !== undefined) text = ov[t.i];
      if (text === '') continue;
      if (t.rot) {                     // vertical lettering: anchor on its baseline
        align = 'left'; anchor = t.x;
      } else if (!align) {
        // an edited value takes the alignment of the sample it replaces
        const sample = t.key && t.key.indexOf('schedule#') === 0
          ? (state.doc.schedule[parseInt(t.key.split('#')[1], 10)] || {})[t.key.split('#')[2]] || ''
          : t.text;
        if (isCellLike(sample, t.size)) { align = 'center'; anchor = t.cx; }
        else { align = 'left'; anchor = t.x; }
      }
      const ratio = widthRatio(pageIdx, t);
      const natW = measure(text, t.size, t.font);
      out.push({
        i: t.i, x: t.x, y: t.y, cx: t.cx, size: t.size, rot: t.rot, ow: t.w,
        ratio: ratio, tw: Math.max(1, natW * ratio),
        color: t.color, font: t.font, text: text, align: align, anchor: anchor,
        key: t.key || null
      });
    }
    return out;
  }

  /* ---------------- per-sheet input data ---------------- */
  function getSheetData(num) {
    const d = (state.doc.sheetData || {})[num];
    const sd = SEED[num];
    if (!d || !sd) return null;
    return {
      rows: d.rows || [],
      utils: d.utils || [],
      stations: sd.stations,
      box: sd.box, rowsY: sd.rows, ymin: sd.ymin, ymax: sd.ymax,
      lengths: sd.lengths, pxPerM: sd.pxPerM
    };
  }

  /* ---------------- page geometry (original minus regenerated + generated) -- */
  function filterOriginal(draws, box) {
    const hits = (x, y) => box && x >= box[0] - 2 && x <= box[2] + 2 && y >= box[1] - 2 && y <= box[3] + 2;
    const out = [];
    for (const [st, items] of draws) {
      const keep = [];
      for (const it of items) {
        let pts;
        if (it[0] === 0) pts = [[it[1], it[2]], [it[3], it[4]]];
        else if (it[0] === 1) pts = [[it[1], it[2]], [it[1] + it[3], it[2] + it[4]]];
        else if (it[0] === 2) pts = [[it[1], it[2]], [it[3], it[4]], [it[5], it[6]], [it[7], it[8]]];
        else if (it[0] === 3) pts = [[it[1], it[2]], [it[3], it[4]], [it[5], it[6]], [it[7], it[8]]];
        else continue;
        if (!pts.some(p => hits(p[0], p[1]))) keep.push(it);
      }
      if (keep.length) out.push([st, keep]);
    }
    return out;
  }

  function pageGeometry(pageIdx) {
    const page = DATA.pages[pageIdx];
    let gen = null;
    if (window.GEOM && page.sheet !== null) {
      try {
        gen = window.GEOM.build(pageIdx);
      } catch (e) {
        /* one bad sheet must never stop the program: fall back to the original
           drawing of that page and say why (console + a toast)             */
        console.error('sheet ' + page.sheet + ': profile could not be drawn —', e);
        gen = null;
        if (window.toast) window.toast('Sheet ' + page.sheet + ': ' + e.message, 5000);
      }
    }
    if (!gen) return { gen: null, draws: page.draw, texts: resolveTexts(pageIdx) };
    const box = window.GEOM.REGEN;
    const inside = (x, y) => x >= box[0] - 1 && x <= box[2] + 1 && y >= box[1] - 1 && y <= box[3] + 1;
    const texts = resolveTexts(pageIdx).filter(t => !inside(t.x, t.y));
    gen.text.forEach((t, i) => {
      if (!t.text) return;
      /* generated labels always keep their natural size (no squeezing) */
      const natW = Math.max(measure(t.text, t.size, t.font), t.rot ? t.size * 0.62 : 1);
      /* honour the alignment of generated labels (anchor = baseline start).
         PDF/DXF keep their own native alignment, so the request is kept in
         `galign` and the SVG-friendly form is left in `align`. */
      const ax = t.rot ? t.x
        : t.align === 'right' ? t.x - natW
        : t.align === 'center' ? t.x - natW / 2 : t.x;
      texts.push({
        i: 100000 + i, x: t.x, y: t.y, cx: t.x, size: t.size, rot: t.rot, ow: natW,
        ratio: 1, tw: natW, color: t.color, font: t.font, text: t.text,
        align: (t.rot ? 'left' : t.align), galign: (t.rot ? 'left' : t.align),
        gx: t.x, anchor: ax, key: null, weight: t.weight,
        tpad: t.rot ? t.size * 1.45 : null
      });
    });
    return { gen: gen, draws: filterOriginal(page.draw, box), texts: texts };
  }

  /* ---------------- mutation helpers ---------------- */
  function setSheetField(num, field, value) {
    const sh = state.doc.sheets[num];
    if (!sh) return;
    sh[field] = value;
  }
  function setTitleLine(num, idx, value) {
    const sh = state.doc.sheets[num];
    if (!sh) return;
    while (sh.title.length <= idx) sh.title.push('');
    sh.title[idx] = value;
  }
  function setOverride(pageIdx, textIdx, value) {
    const ov = state.doc.overrides = state.doc.overrides || {};
    const p = ov[pageIdx] = ov[pageIdx] || {};
    if (value === null) delete p[textIdx]; else p[textIdx] = value;
  }
  function syncScheduleToSheets() {
    if (!state.doc.autoSyncRevision) return;
    const rows = state.doc.schedule || [];
    if (!rows.length) return;
    const last = rows[rows.length - 1];
    sheetNums.forEach(num => {
      const sh = state.doc.sheets[num];
      if (!sh) return;
      if (String(last.rev || '').trim() !== '') sh.revision = String(last.rev);
      if (String(last.date || '').trim() !== '') sh.date = String(last.date);
    });
  }

  return {
    DATA, NS, BASELINE, FONT_STACK, sheetNums,
    state, load, save, resetDoc, buildDefaultDoc,
    pageIndexForSheet, resolveTexts, measure, fontInfo, isCellLike, widthRatio,
    PENS, SEED, getSheetData, buildDefaultDoc, pageGeometry, filterOriginal,
    setSheetField, setTitleLine, setOverride, syncScheduleToSheets,
    get doc() { return state.doc; }
  };
})();
