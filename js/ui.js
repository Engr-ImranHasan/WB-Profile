/* =============================================================
   ui.js — sidebar, sheet tabs, inline editing, zoom
   ============================================================= */
window.UI = (function () {
  'use strict';
  const A = window.APP, R = window.RENDER, D = A.DATA;

  const $ = s => document.querySelector(s);
  let svg, stage, textsByKey = {}, textsByIndex = {};

  /* ------------------------------------------------------------------ boot */
  function boot() {
    A.load();
    svg = $('#sheet');
    stage = $('#stage');
    A.state.selected = null;
    buildLeadSelect();
    buildTabs();
    bindGlobal();
    A.state.page = firstSheetPage();
    selectSheet(D.pages[A.state.page].sheet);
    fitToWindow();
  }

  function firstSheetPage() { return A.pageIndexForSheet(1); }

  /* ------------------------------------------------------------- sidebar */
  function input(attrs, oninput) {
    const el = document.createElement('input');
    for (const k in attrs) {
      if (k === 'value' && (attrs[k] === undefined || attrs[k] === null)) continue;
      el.setAttribute(k, attrs[k]);
    }
    if (attrs && attrs.value !== undefined && attrs.value !== null) el.value = attrs.value;
    el.addEventListener('input', () => { oninput(el.value); commit(); });
    return el;
  }
  function textarea(attrs, oninput) {
    const el = document.createElement('textarea');
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    el.addEventListener('input', () => { oninput(el.value); commit(); });
    return el;
  }
  function row(label, node) {
    const w = document.createElement('label');
    w.className = 'field';
    const s = document.createElement('span');
    s.textContent = label;
    w.appendChild(s); w.appendChild(node);
    return w;
  }
  function sectionRaw(title, open) {
    const d = document.createElement('details');
    d.className = 'sec';
    d.open = !!open;
    const sm = document.createElement('summary');
    sm.textContent = title;
    d.appendChild(sm);
    return d;
  }
  function multiLines(values, n, onchange, placeholder) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < n; i++) {
      frag.appendChild(input({ value: values[i] || '', placeholder: placeholder || '' },
        v => onchange(i, v)));
    }
    return frag;
  }


  /* ==================================================================
     DATA PANELS — what the whole sheet is generated from
     ================================================================== */
  const COLS = [
    { k: 'name', label: 'Stn', w: 52, kind: 'text', readOnly: true },
    { k: 'gl', label: 'GL', w: 52, kind: 'num' },
    { k: 'inv', label: 'Invert', w: 54, kind: 'num' },
    { k: 'depth', label: 'Depth', w: 50, kind: 'num' },
    { k: 'len', label: 'Length (m)', w: 60, kind: 'num' },
    { k: 'dia', label: 'Dia', w: 52, kind: 'text' },
    { k: 'wall', label: 'Wall', w: 40, kind: 'num' },
    { k: 'mat', label: 'Mat', w: 38, kind: 'text' },
    { k: 'dist', label: 'Dist', w: 44, kind: 'num', auto: true }
  ];

  function buildDataPanels(host) {
    const doc = A.doc;
    const page = D.pages[A.state.page];
    if (page.sheet === null) return;
    const sd = doc.sheetData[page.sheet];
    if (!sd) return;

    /* ---------- header with row tools ---------- */
    const sec = section('Input data — this sheet', true);

    const bar = document.createElement('div');
    bar.className = 'rowbar';
    const pasteBtn = document.createElement('button');
    pasteBtn.className = 'btn ghost small';
    pasteBtn.textContent = 'Paste from Excel';
    pasteBtn.addEventListener('click', () => openPaste(sd));
    const csvBtn = document.createElement('button');
    csvBtn.className = 'btn ghost small';
    csvBtn.textContent = 'CSV';
    csvBtn.addEventListener('click', () => downloadCSV(page.sheet, sd));
    const addBtn = document.createElement('button');
    addBtn.className = 'btn small';
    addBtn.textContent = '+ Add station';
    addBtn.title = 'Add the next WB station to this sheet — GL, invert, diameter, ' +
      'wall, material, pipe length and the distance row are all filled in automatically';
    addBtn.addEventListener('click', () => addStation(page.sheet));
    bar.appendChild(pasteBtn); bar.appendChild(csvBtn); bar.appendChild(addBtn);
    sec.appendChild(bar);

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'GL, Invert, Length, Dia (+ optional Wall, Depth, Material). ' +
      'Cover Depth = GL − Invert − 1.206 (Ø outside) is calculated automatically and ' +
      'the pipe is drawn to scale from the same numbers.';
    sec.appendChild(hint);

    /* ---------- table ---------- */
    const wrap = document.createElement('div');
    wrap.className = 'tblwrap data';
    const tbl = document.createElement('table');
    tbl.className = 'data';
    const thead = document.createElement('thead');
    const trh = document.createElement('tr');
    COLS.forEach(c => {
      const th = document.createElement('th');
      th.textContent = c.label;
      th.style.width = c.w + 'px';
      trh.appendChild(th);
    });
    thead.appendChild(trh);
    tbl.appendChild(thead);

    const tb = document.createElement('tbody');
    const distInps = [], lenInps = [];
    /* Either box can be typed in: the pipe length gives the chainage, or the
       chainage gives the length of the reach that ends on that station.      */
    const syncChain = () => {
      const data = A.getSheetData(page.sheet);
      if (!data) return;
      distInps.forEach((el, k) => {
        const ch = window.GEOM.chainage(data, k);
        if (document.activeElement !== el && isFinite(ch)) el.value = +ch.toFixed(1);
      });
      lenInps.forEach((el, k) => {
        const v = sd.rows[k] && sd.rows[k].len;
        if (document.activeElement !== el && v !== '' && v !== null && v !== undefined &&
            isFinite(+v)) el.value = (+v).toFixed(1);
      });
    };
    sd.rows.forEach((r, i) => {
      const tr = document.createElement('tr');
      COLS.forEach(c => {
        const td = document.createElement('td');
        const inp = document.createElement('input');
        if (c.readOnly) {
          inp.value = 'WB-' + stationNo(page.sheet, i);
          inp.readOnly = true;
          inp.classList.add('auto');
          inp.tabIndex = -1;
        } else if (c.k === 'dist') {
          const ch = window.GEOM.chainage(A.getSheetData(page.sheet), i);
          inp.value = (+ch.toFixed(1));
        } else {
          inp.value = (r[c.k] === undefined || r[c.k] === null) ? '' : r[c.k];
        }
        inp.setAttribute('inputmode', c.kind === 'num' ? 'decimal' : 'text');
        if (c.kind === 'num') inp.classList.add('num');
        if (c.k === 'depth') inp.placeholder = autoDepth(r, sd, i);
        if (c.k === 'wall') inp.placeholder = '30';
        if (c.k === 'dist') distInps[i] = inp;
        if (c.k === 'len') lenInps[i] = inp;
        inp.addEventListener('input', () => {
          if (c.k === 'dist') {
            /* distance drives the previous pipe length */
            const d = window.GEOM.num(inp.value);
            if (d !== null && i > 0) {
              const prev = window.GEOM.chainage(A.getSheetData(page.sheet), i - 1);
              r.len = +(d - prev).toFixed(1);
              const lenInp = inp.parentNode.parentNode.children[4].querySelector('input');  // Length
              if (lenInp) lenInp.value = r.len;
              syncChain();
              A.save(); repaint();
            }
            return;
          }
          r[c.k] = inp.value;
          if (c.k === 'len') syncChain();      // distance row follows the length
          /* the greyed depth hint follows every GL / invert / dia / wall edit */
          if (c.k !== 'depth') {
            const dp2 = inp.parentNode.parentNode.children[3].querySelector('input');
            if (dp2) dp2.placeholder = autoDepth(r, sd, i);
          }
          /* depth is linked to GL/invert: whichever was typed last wins */
          if (c.k === 'depth') {
            const gl = window.GEOM.num(r.gl), d = window.GEOM.num(inp.value);
            if (gl !== null && d !== null) {
              const od = window.GEOM.outerCoverM(r);      // GL − depth − 1.206
              r.inv = +(gl - d - od).toFixed(3);
              const invInp = inp.parentNode.parentNode.children[2].querySelector('input');
              if (invInp && invInp !== document.activeElement) invInp.value = r.inv;
            }
          }
          A.save();
          repaint();
        });
        inp.addEventListener('change', () => {
          if (c.kind === 'num' && inp.value !== '') {
            const n = window.GEOM.num(inp.value);
            if (n !== null) inp.value = (c.k === 'len' || c.k === 'dist') ? n.toFixed(1) : n.toFixed(3);
          }
          r[c.k] = inp.value;
          if (c.k === 'len' || c.k === 'dist') syncChain();
          const dp = inp.parentNode.parentNode.children[3].querySelector('input');
          if (dp && c.k !== 'depth') dp.placeholder = autoDepth(r, sd, i);
          commit();
        });
        td.appendChild(inp);
        tr.appendChild(td);
      });

      /* utilities under each row (only when present) */
      const myUtils = (sd.utils || []).filter(u => String(u.station) === String(stationNo(page.sheet, i)));
      if (!myUtils.length) { tb.appendChild(tr); return; }
      const trU = document.createElement('tr');
      trU.className = 'utils';
      const tdU = document.createElement('td');
      tdU.colSpan = COLS.length;
      const list = document.createElement('div');
      list.className = 'utils';
      (sd.utils || []).forEach((u, j) => {
        if (String(u.station) !== String(stationNo(page.sheet, i))) return;
        list.appendChild(utilChip(u, () => { sd.utils.splice(j, 1); commit(); buildSidebar(); }));
      });
      const addU = document.createElement('button');
      addU.className = 'chip add';
      addU.textContent = '+ utility';
      addU.addEventListener('click', () => addUtility(page.sheet, stationNo(page.sheet, i)));
      list.appendChild(addU);
      tdU.appendChild(list);
      trU.appendChild(tdU);
      tb.appendChild(tr);
      tb.appendChild(trU);
    });
    tbl.appendChild(tb);
    wrap.appendChild(tbl);
    sec.appendChild(wrap);

    /* (the old "Auto-generate the profile…" checkbox is gone: the profile is
       always generated from this table — the original sheet stays underneath
       for reference and the drawing is rebuilt from these numbers)          */

    host.appendChild(sec);

    /* ---------- utilities panel ---------- */
    const us = section('Utilities / connections', false);
    const uh = document.createElement('p');
    uh.className = 'hint';
    uh.textContent = 'Name + dia (mm) + the shaft it belongs to (WB-x) and how far ahead of ' +
      'that shaft it crosses. Then give EITHER the pipe invert level (PI) OR the ground level — ' +
      'the other one is calculated for you (GL = PI + Ø, PI = GL − Ø) and the grey line shows ' +
      'the result. The crossing is drawn at that invert, at its own size (1:100), with a dotted ' +
      'rail down to ±0.000; its name, PI and GL are written vertically on the rail.';
    us.appendChild(uh);
    (sd.utils || []).forEach((u, j) => us.appendChild(utilEditor(u, sd, j, page.sheet)));
    const addUtil = document.createElement('button');
    addUtil.className = 'btn ghost small';
    addUtil.textContent = '+ Add utility';
    addUtil.addEventListener('click', () => addUtility(page.sheet, stationNo(page.sheet, 0)));
    us.appendChild(addUtil);
    host.appendChild(us);
  }

  /* ---------------------------------------------------- add a utility
     The utilities panel is opened and scrolled to the new box, so a click on
     "+ Add utility" (or "+ utility" in the table) always shows the new form
     right away — on every browser, without typing anything first.          */
  function addUtility(sheetNum, station) {
    const sd = A.getSheetData(sheetNum);
    if (!sd) return;
    sd.utils = sd.utils || [];
    sd.utils.push({ type: 'conn', text: '', dia: '', station: station,
      off: 0, level: null, gl: null });
    openState['Utilities / connections'] = true;
    commit();
    buildSidebar();
    /* find the box of the utility we just added (the last one) and show it */
    const boxes = document.querySelectorAll('#panels .utilbox');
    const box = boxes[boxes.length - 1];
    if (box) {
      box.classList.add('fresh');
      box.scrollIntoView({ block: 'center' });
      const first = box.querySelector('input');
      if (first) first.focus({ preventScroll: true });
      setTimeout(() => box.classList.remove('fresh'), 1600);
    }
  }

  /* ---------------------------------------------------- add a station
     A new WB point is added after the last one of this sheet.  Every value it
     needs is copied / worked out the same way the drawing does it, so the new
     station behaves exactly like the ones that came from the original sheet:
       GL      kept on the line from the previous station
       invert  continued with the slope of the last reach
       dia     diameter of the previous reach (DN1200 by default)
       wall    the 30 mm default
       length  10 m (editable — distance follows it)
       dist    read back from the chainage, like every other row            */
  const ADD_LEN = 10;
  function addStation(sheetNum) {
    const sd = A.getSheetData(sheetNum);
    if (!sd) return;
    const rows = sd.rows;
    const last = rows[rows.length - 1] || {};
    const num2 = v => window.GEOM.num(v);
    const len = ADD_LEN;
    const sl = (() => {                       // m of fall per m, last real reach
      for (let k = rows.length - 1; k > 0; k--) {
        const a = rows[k - 1], b = rows[k];
        const la = num2(a.inv), lb = num2(b.inv), ll = num2(b.len);
        if (la === null || lb === null || !ll) continue;
        return (la - lb) / ll;                // inverted: the pipe falls forward
      }
      return 0;
    })();
    const newRow = {
      gl: last.gl === undefined || last.gl === '' ? '' : last.gl,
      inv: num2(last.inv) === null ? '' : +(num2(last.inv) - sl * len).toFixed(3),
      len: len,
      dia: last.dia || 'DN1200',
      wall: last.wall === undefined ? '' : last.wall,
      mat: last.mat || 'GRP',
      depth: ''
    };
    /* if the last station had no pipe length, the new reach takes 10 m and the
       old last row is closed with it, so the chainage keeps growing          */
    if (num2(last.len) === null) last.len = len;
    rows.push(newRow);
    /* the new station number: WB-<last no + 1> */
    const seed = A.SEED[sheetNum];
    if (seed && seed.stations) {
      const nos = seed.stations.map(s => s.no);
      const lastNo = nos.length ? nos[nos.length - 1] : '0';
      const m2 = /^(\d+)([A-Za-z]?)$/.exec(String(lastNo));
      const nxt = m2 ? String(Number(m2[1]) + 1) : String(nos.length + 1);
      seed.stations.push({ no: nxt });        // name only — the values live in the row
    }
    commit();
    buildSidebar();
    /* show the new row and put the cursor on its ground level */
    const tbls = document.querySelectorAll('table.data');
    const tb2 = tbls.length ? tbls[tbls.length - 1].querySelector('tbody') : null;
    if (tb2) {
      const trs = tb2.querySelectorAll('tr');
      const tr = trs[trs.length - 1];
      if (tr) {
        tr.classList.add('fresh');
        tr.scrollIntoView({ block: 'center' });
        setTimeout(() => tr.classList.remove('fresh'), 1600);
      }
    }
  }

  /* every station number this sheet can use (rows may exceed the seed list) */
  function stationList(sheetNum, count) {
    const seed = A.SEED[sheetNum] || { stations: [] };
    const nums = seed.stations.map(s => s.no);
    let last = nums.length ? nums[nums.length - 1] : 0;
    while (nums.length < count) { last += 1; nums.push(last); }
    return nums;
  }

  function stationNo(sheetNum, i) {
    const seed = A.SEED[sheetNum];
    return seed && seed.stations[i] ? seed.stations[i].no : i + 1;
  }

  /* depth hint = GL − invert (shown greyed when the box is empty) */
  function autoDepth(r, sd, i) {
    const d = window.GEOM.depthOf(r);
    return d === null ? 'auto' : d.toFixed(3);
  }

  function utilChip(u, onDel) {
    const c = document.createElement('span');
    c.className = 'chip';
    const txt = document.createElement('span');
    txt.textContent = (u.type === 'label' ? '\u25A0 ' : '\u22A5 ') + u.text +
      (u.level !== null && u.level !== undefined && u.level !== '' ? ' @' + u.level : '');
    c.appendChild(txt);
    const x = document.createElement('button');
    x.className = 'chip-x';
    x.textContent = '✕';
    x.title = 'Remove';
    x.addEventListener('click', onDel);
    c.appendChild(x);
    return c;
  }

  /* what the drawing will do with this utility (shown live in the panel) —
     the level comes from either the entered INVERT or the entered GROUND
     LEVEL; the missing half is derived with the pipe's outside diameter, so
     the sidebar, the drawing and the export can never disagree             */
  function utilInfo(u, sheetNum) {
    const sd = A.getSheetData(sheetNum);
    const rows0 = (sd && sd.rows) || [];
    const nums = stationList(sheetNum, rows0.length);
    const i = Math.max(0, nums.findIndex(n => String(n) === String(u.station)));
    const glHere = window.GEOM.levelAtOff(rows0, i, u.off);
    const lv = window.GEOM.num(u.level);
    const gl = window.GEOM.num(u.gl);
    const dia = window.GEOM.diaMM(u.dia || u.text, 300);
    /* the wall of a utility is never part of the drawing or the arithmetic:
       the pipe is its own diameter, nothing more                           */
    const od = dia / 1000;
    const inv = lv !== null ? lv : (gl !== null ? gl - od : (glHere !== null ? glHere - 1.5 : null));
    const gTop = gl !== null ? gl : (inv !== null && glHere !== null ? inv + od : glHere);
    if (inv === null) return 'GL unknown — fill the station levels or type an invert / ground level';
    const gTxt = (gTop !== null ? gTop.toFixed(3) + ' m' : '?') +
      (lv === null && gl === null ? '   (auto: 1.500 under GL)' : '');
    return 'PI ' + inv.toFixed(3) + ' m   ·   GL ' + gTxt + '   ·   Ø' + dia +
      ' mm   ·   drawn ' + dia + ' mm at 1:100';
  }

  /* one utility / connection row:
       name | dia (mm) | shaft WB-x | distance ahead (m) | invert OR ground level
     typing one of the last two fills the other in straight away            */
  function utilEditor(u, sd, j, sheetNum) {
    const box = document.createElement('div');
    box.className = 'utilbox';

    /* ---- big heading: the utility name ---- */
    const row1 = document.createElement('div');
    row1.className = 'urow';
    const nameWrap = document.createElement('div');
    nameWrap.className = 'ufield grow';
    const nl = document.createElement('label');
    nl.textContent = 'UTILITY NAME';
    const tag = input({ value: u.text || '', placeholder: 'dn300 / 1HDPEØ110 / Air Valve-4' },
      v => { u.text = v; });
    tag.className = 'grow';
    nameWrap.appendChild(nl); nameWrap.appendChild(tag);
    row1.appendChild(nameWrap);
    const del = document.createElement('button');
    del.className = 'icon'; del.textContent = '✕'; del.title = 'Delete';
    del.addEventListener('click', () => { sd.utils.splice(j, 1); commit(); buildSidebar(); });
    row1.appendChild(del);
    box.appendChild(row1);

    /* ---- second row: dia | shaft | distance ahead ---- */
    const row2 = document.createElement('div');
    row2.className = 'urow';
    const field = (labelText, el, flex, host) => {
      const d = document.createElement('div');
      d.className = 'ufield';
      const l = document.createElement('label');
      l.textContent = labelText;
      d.appendChild(l); d.appendChild(el);
      if (flex) d.style.flex = flex;
      (host || row2).appendChild(d);
      return d;
    };
    /* which half of the pair did the user type? 'inv' = pipe invert level,
       'gl' = ground level (kept in sync when the diameter changes)          */
    let link = window.GEOM.num(u.level) !== null ? 'inv'
      : (window.GEOM.num(u.gl) !== null ? 'gl' : null);
    const reLink = () => {
      const od = window.GEOM.diaMM(u.dia || u.text, 300) / 1000;
      if (link === 'inv' && window.GEOM.num(u.level) !== null) {
        u.gl = +(window.GEOM.num(u.level) + od).toFixed(3);
        glInp.value = u.gl;
      } else if (link === 'gl' && window.GEOM.num(u.gl) !== null) {
        u.level = +(window.GEOM.num(u.gl) - od).toFixed(3);
        lvl.value = u.level;
      }
    };
    const dia = input({ value: u.dia === undefined || u.dia === null ? '' : u.dia,
      placeholder: 'mm', class: 'num' }, v => { u.dia = v === '' ? null : v; reLink(); });
    dia.title = 'Pipe diameter in mm — the section is drawn at 1:100 from this';
    field('DIA (mm)', dia, '0 0 64px');

    const stSel = document.createElement('select');
    const nums = stationList(sheetNum, ((A.getSheetData(sheetNum) || {}).rows || []).length);
    if (!nums.some(n => String(n) === String(u.station))) nums.push(u.station);
    nums.forEach(n => {
      const o = document.createElement('option');
      o.value = n; o.textContent = 'WB-' + n;
      if (String(n) === String(u.station)) o.selected = true;
      stSel.appendChild(o);
    });
    stSel.addEventListener('change', () => { u.station = parseInt(stSel.value, 10); commit(); });
    stSel.title = 'The shaft this utility is measured from';
    field('SHAFT', stSel, '0 0 74px');

    const off = input({ value: u.off === undefined || u.off === null ? '' : u.off,
      placeholder: '+m', class: 'num' }, v => { u.off = v; });
    off.title = 'How far ahead of that shaft it crosses the main (metres, + = forward)';
    field('AHEAD OF SHAFT (m)', off, '1 1 60px');
    box.appendChild(row2);

    /* ---- third row: invert ⇄ ground level (either one fills the other) ---- */
    const row3 = document.createElement('div');
    row3.className = 'urow';
    const lvl = input({ value: u.level === null || u.level === undefined ? '' : u.level,
      placeholder: 'or type GL →', class: 'num' }, v => {
        u.level = v === '' ? null : v;
        link = v === '' ? link : 'inv';
        const n = window.GEOM.num(v);
        if (n !== null) {
          const od = window.GEOM.diaMM(u.dia || u.text, 300) / 1000;
          u.gl = +(n + od).toFixed(3);
          glInp.value = u.gl;
        }
      });
    lvl.title = 'Invert level of the utility pipe — the ground level is then calculated';
    field('PIPE INVERT LEVEL', lvl, '1 1 62px', row3);

    const glInp = input({ value: u.gl === null || u.gl === undefined ? '' : u.gl,
      placeholder: 'or type invert →', class: 'num' }, v => {
        u.gl = v === '' ? null : v;
        link = v === '' ? link : 'gl';
        const n = window.GEOM.num(v);
        if (n !== null) {
          const od = window.GEOM.diaMM(u.dia || u.text, 300) / 1000;
          u.level = +(n - od).toFixed(3);
          lvl.value = u.level;
        }
      });
    glInp.title = 'Ground level above the crossing — the invert is then calculated';
    field('GROUND LEVEL', glInp, '1 1 62px', row3);
    box.appendChild(row3);

    /* ---- fourth row: wall + the calculation that will be drawn ---- */
    const row4 = document.createElement('div');
    row4.className = 'urow';
    const info = document.createElement('div');
    info.className = 'uinfo';
    info.textContent = utilInfo(u, sheetNum);
    row4.appendChild(info);
    box.appendChild(row4);

    const refreshInfo = () => { info.textContent = utilInfo(u, sheetNum); };
    [tag, dia, off, lvl, glInp].forEach(el => el.addEventListener('input', refreshInfo));
    stSel.addEventListener('change', refreshInfo);

    /* empty invert + empty ground level: show the automatic value as a hint */
    if (u.type !== 'label' && window.GEOM.num(u.level) === null && window.GEOM.num(u.gl) === null) {
      const rows0 = (sd && sd.rows) || [];
      const k = Math.max(0, stationList(sheetNum, rows0.length)
        .findIndex(n => String(n) === String(u.station)));
      const g = window.GEOM.levelAtOff(rows0, k, u.off);
      if (g !== null) lvl.placeholder = (g - 1.5).toFixed(3);
    }
    return box;
  }

  /* ---------------------------------------------------- paste from Excel */
  function openPaste(sd) {
    const dlg = document.getElementById('pasteDlg');
    const ta = dlg.querySelector('textarea');
    ta.value = '';
    dlg.hidden = false;
    ta.focus();
    dlg.querySelector('.ok').onclick = () => {
      const rows = ta.value.trim().split(/\r?\n/).filter(Boolean).map(line =>
        line.split(/\t|,|;|\s{2,}/).map(s => s.trim()));
      const parsed = [];
      rows.forEach(cells => {
        if (!cells.length) return;
        if (/[a-z]/i.test(cells[0]) && !/^\d+$/.test(cells[0])) {          // header line
          if (/gl|level|invert|length/i.test(cells.join(' '))) return;
        }
        const nums = cells.map(c => c.replace(',', '.')).filter(c => c !== '');
        if (nums.length < 2) return;
        parsed.push({
          gl: nums[0], inv: nums[1],
          len: nums[3] !== undefined ? nums[3] : (nums[2] !== undefined ? nums[2] : ''),
          dia: /DN|dn|mm/i.test(cells.join(' ')) ? (cells.find(c => /DN|dn/i.test(c)) || 'DN1200') : 'DN1200',
          mat: 'GRP', depth: ''
        });
      });
      if (parsed.length) { sd.rows = parsed; commit(); buildSidebar(); }
      dlg.hidden = true;
    };
    dlg.querySelector('.cancel').onclick = () => { dlg.hidden = true; };
  }

  function downloadCSV(sheetNum, sd) {
    const lines = ['Station,GL,Invert,Depth,Length,Dia,Material'];
    sd.rows.forEach((r, i) => {
      lines.push([stationNo(sheetNum, i), r.gl, r.inv, window.GEOM.depthOf(r) || '', r.len, r.dia, r.mat].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'WB-sheet' + sheetNum + '-input.csv';
    a.click();
  }

  /* keep sections the user opened open across rebuilds */
  const openState = {};
  function section(title, open) {
    const d = sectionRaw(title, open);
    if (title in openState) d.open = openState[title];
    return d;
  }
  function buildSidebar() {
    try {
      buildSidebarInner();
    } catch (e) {
      /* a broken panel must not take the drawing down with it */
      console.error('sidebar:', e);
      if (window.toast) window.toast('Panel error: ' + e.message, 5000);
    }
  }

  function buildSidebarInner() {
    const host = $('#panels');
    [...host.querySelectorAll('details.sec')].forEach(d => {
      const t = (d.querySelector('summary') || {}).textContent || '';
      openState[t] = d.open;
    });
    host.innerHTML = '';
    const doc = A.doc;

    buildDataPanels(host);

    /* ---------- per-sheet ---------- */
    const sh = section('This sheet', true);
    const sn = D.pages[A.state.page].sheet;
    if (sn !== null && sn !== undefined) {
      const sheet = doc.sheets[sn];
      sh.appendChild(row('Title line 1', input({ value: (sheet.title || [])[0] || '' },
        v => A.setTitleLine(sn, 0, v))));
      sh.appendChild(row('Title line 2', input({ value: (sheet.title || [])[1] || '' },
        v => A.setTitleLine(sn, 1, v))));
      sh.appendChild(row('Drawing number', input({ value: sheet.number || '' },
        v => A.setSheetField(sn, 'number', v))));
      sh.appendChild(row('Sheet date', input({ value: sheet.date || '' },
        v => A.setSheetField(sn, 'date', v))));
      sh.appendChild(row('Sheet revision', input({ value: sheet.revision || '' },
        v => A.setSheetField(sn, 'revision', v))));
    } else {
      const cov = doc.cover;
      sh.appendChild(row('Cover title line 1', input({ value: (cov.title || [])[0] || '' },
        v => { cov.title[0] = v; })));
      sh.appendChild(row('Cover title line 2', input({ value: (cov.title || [])[1] || '' },
        v => { cov.title[1] = v; })));
      sh.appendChild(row('Cover date', input({ value: cov.date || '' },
        v => { cov.date = v; })));
    }
    host.appendChild(sh);

    /* ---------- revision schedule ---------- */
    const rs = section('Revision schedule', true);
    const tblWrap = document.createElement('div');
    tblWrap.className = 'tblwrap';
    const tbl = document.createElement('table');
    tbl.className = 'sched';
    tbl.innerHTML = '<thead><tr><th>Rev</th><th>Description</th><th>Date</th><th></th></tr></thead>';
    const tb = document.createElement('tbody');
    const maxRows = (D.pages[firstSheetPage()].fields._schedule || {}).maxRows || 5;

    doc.schedule.forEach((r, idx) => {
      const tr = document.createElement('tr');
      const mk = (key, ph, w) => {
        const td = document.createElement('td');
        const inp = input({ value: r[key] || '', placeholder: ph, class: 'tiny' }, v => {
          r[key] = v;
          if (key === 'rev' || key === 'date') A.syncScheduleToSheets();
          syncSheetPreview();
        });
        td.appendChild(inp);
        return td;
      };
      tr.appendChild(mk('rev', '0'));
      tr.appendChild(mk('desc', 'Description'));
      tr.appendChild(mk('date', 'dd/mm/yyyy'));
      const td = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'icon'; del.title = 'Delete row'; del.textContent = '✕';
      del.addEventListener('click', () => {
        doc.schedule.splice(idx, 1); commit(); buildSidebar();
      });
      td.appendChild(del);
      tr.appendChild(td);
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    tblWrap.appendChild(tbl);
    rs.appendChild(tblWrap);

    const add = document.createElement('button');
    add.className = 'btn ghost small';
    add.textContent = '+ Add revision row';
    add.disabled = doc.schedule.length >= maxRows;
    add.addEventListener('click', () => {
      const last = doc.schedule[doc.schedule.length - 1] || { rev: '', date: '' };
      const nrev = String((parseInt(last.rev, 10) || doc.schedule.length - 1) + 1);
      doc.schedule.push({ rev: nrev, desc: 'Revised Drawing', date: '' });
      A.syncScheduleToSheets();
      commit(); buildSidebar();
    });
    rs.appendChild(add);
    if (doc.schedule.length >= maxRows) {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Maximum ' + maxRows + ' rows fit in the title block.';
      rs.appendChild(hint);
    }

    const sync = document.createElement('label');
    sync.className = 'check';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = !!doc.autoSyncRevision;
    cb.addEventListener('change', () => {
      doc.autoSyncRevision = cb.checked;
      if (cb.checked) { A.syncScheduleToSheets(); commit(); refreshSidebarSoft(); }
      else A.save();
    });
    sync.appendChild(cb);
    const span = document.createElement('span');
    span.textContent = 'Auto-set every sheet’s DATE + REVISION to the latest schedule row';
    sync.appendChild(span);
    rs.appendChild(sync);
    host.appendChild(rs);

    /* ---------- project fields ---------- */
    const pj = section('Title block — project', false);
    const P = doc.project;
    pj.appendChild(row('Contract title (3 lines)', multiLines(P.contractTitle || [], 3,
      (i, v) => { P.contractTitle[i] = v; }, 'contract title')));
    pj.appendChild(row('Contract number', input({ value: P.contractNumber || '' },
      v => { P.contractNumber = v; })));
    pj.appendChild(row('Employer (2 lines)', multiLines(P.employer || [], 2,
      (i, v) => { P.employer[i] = v; }, 'employer')));
    pj.appendChild(row('Engineer', input({ value: P.engineer || '' }, v => { P.engineer = v; })));
    pj.appendChild(row('Contractor', input({ value: P.contractor || '' }, v => { P.contractor = v; })));
    pj.appendChild(row('Stage', input({ value: P.stage || '' }, v => { P.stage = v; })));
    pj.appendChild(row('Speciality', input({ value: P.speciality || '' }, v => { P.speciality = v; })));
    pj.appendChild(row('Scale', input({ value: P.scale || '' }, v => { P.scale = v; })));
    host.appendChild(pj);

    /* ---------- signatures ---------- */
    const sg = section('Signatures', false);
    sg.appendChild(row('Designed by', input({ value: P.designedName || '' }, v => { P.designedName = v; })));
    sg.appendChild(row('(role)', input({ value: P.designedRole || '' }, v => { P.designedRole = v; })));
    sg.appendChild(row('Checked by', input({ value: P.checkedName || '' }, v => { P.checkedName = v; })));
    sg.appendChild(row('Agreed by', input({ value: P.agreedName || '' }, v => { P.agreedName = v; })));
    sg.appendChild(row('Submitted by', input({ value: P.submittedName || '' }, v => { P.submittedName = v; })));
    host.appendChild(sg);

    /* ---------- selected text ---------- */
    const sel = A.state.selected;
    if (sel && sel.page === A.state.page) {
      const t = textsByIndex[sel.i];
      const box = section('Selected text', true);
      const big = textarea({ rows: 2 }, v => {
        applyText(sel.i, v);
      });
      big.value = t ? t.text : '';
      box.appendChild(big);
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Double-click any text on the drawing to edit it in place. ' +
        'Empty text hides that item.';
      box.appendChild(hint);
      const clear = document.createElement('button');
      clear.className = 'btn ghost small';
      clear.textContent = 'Revert this text';
      clear.addEventListener('click', () => {
        const t0 = textsByIndex[sel.i];
        if (!t0) return;
        if (t0.key) {
          if (t0.key.indexOf('schedule#') === 0) {
            const [, r, c] = t0.key.split('#');
            A.doc.schedule[parseInt(r, 10)][c] = origText(t0.i);
          } else A.setOverride(A.state.page, sel.i, null);
        } else A.setOverride(A.state.page, sel.i, null);
        commit(); buildSidebar();
      });
      box.appendChild(clear);
      host.appendChild(box);
    }
  }

  /* the original (PDF) text of a text item */
  function origText(i) {
    const p = D.pages[A.state.page];
    const t = p.texts.find(x => x.i === i);
    return t ? t.text : '';
  }

  /* write a value coming from the sheet / selected panel */
  function applyText(i, value) {
    const t = textsByIndex[i];
    if (!t) return;
    if (t.key && t.key.indexOf('schedule#') === 0) {
      const [, r, c] = t.key.split('#');
      A.doc.schedule[parseInt(r, 10)][c] = value;
      if (c === 'rev' || c === 'date') A.syncScheduleToSheets();
    } else if (t.key && t.key.indexOf('coverTitle') === 0) {
      A.doc.cover.title[parseInt(t.key.split('#')[1], 10)] = value;
    } else if (t.key === 'coverDate#0') {
      A.doc.cover.date = value;
    } else if (t.key && t.key.indexOf('drawingTitle') === 0) {
      A.setTitleLine(D.pages[A.state.page].sheet, parseInt(t.key.split('#')[1], 10), value);
    } else if (t.key && (t.key.indexOf('contractTitle') === 0 || t.key.indexOf('employer') === 0)) {
      A.doc.project[t.key.split('#')[0]][parseInt(t.key.split('#')[1], 10)] = value;
    } else if (t.key && ['drawingNumber', 'date', 'revision'].indexOf(t.key.split('#')[0]) >= 0) {
      A.setSheetField(D.pages[A.state.page].sheet, t.key.split('#')[0], value);
    } else if (t.key) {
      A.doc.project[t.key.split('#')[0]] = value;
    } else {
      A.setOverride(A.state.page, i, value);
    }
    commit();
  }

  /* cheap refresh used while typing in the schedule table */
  function syncSheetPreview() {
    A.save();
    repaintTextsOnly();
  }

  /* rebuild without losing the panel state too much */
  function refreshSidebarSoft() {
    const sc = $('#panels').scrollTop;
    buildSidebar();
    $('#panels').scrollTop = sc;
  }

  /* ---------------------------------------------------------- sheet tabs */
  function buildTabs() {
    const host = $('#tabs');
    host.innerHTML = '';
    D.sheets.forEach(s => {
      const b = document.createElement('button');
      b.className = 'tab';
      b.dataset.page = s.page;
      b.textContent = s.num === 0 ? 'Cover' : 'Sheet ' + s.num;
      b.title = s.num === 0 ? 'Cover page' : (s.title + ' — ' + s.dwg);
      b.addEventListener('click', () => selectSheet(s.num));
      host.appendChild(b);
    });
  }

  function selectSheet(num) {
    A.state.page = num === 0 ? 0 : A.pageIndexForSheet(num);
    document.querySelectorAll('#tabs .tab').forEach(t => {
      t.classList.toggle('active', parseInt(t.dataset.page, 10) === A.state.page);
    });
    A.state.selected = null;
    paint();
    buildSidebar();
    const s = D.sheets.find(x => x.page === A.state.page);
    $('#sheetLabel').textContent = s && s.num ? ('Sheet ' + s.num + ' · ' + s.dwg) : 'Cover';
  }

  function firstSheetPageForLead() { return firstSheetPage(); }

  /* ------------------------------------------------------------ painting */
  function paint() {
    const texts = R.paint(svg, A.state.page, { edit: true });
    textsByKey = {}; textsByIndex = {};
    texts.forEach(t => { textsByIndex[t.i] = t; if (t.key) textsByKey[t.key] = t; });
  }

  function repaintTextsOnly() {
    paint();
    applyZoom();
  }

  function repaint() { paint(); }

  function commit() {
    A.save();
    repaintTextsOnly();
    if (document.activeElement && document.activeElement.tagName === 'SELECT') return;
    // keep the thin "This sheet" previews in sync
    document.querySelectorAll('.live-preview').forEach(e => { e.textContent = e.dataset.value || ''; });
  }

  /* --------------------------------------------------------------- zoom */
  function fitToWindow() {
    A.state.fitMode = true;
    A.state.zoom = currentScale();
    applyZoom();
  }
  function applyZoom() {
    const page = D.pages[A.state.page];
    const wrap = $('#stagewrap');
    const availW = wrap.clientWidth - 32;
    const availH = wrap.clientHeight - 32;
    let z = A.state.zoom;
    if (A.state.fitMode) {
      z = Math.min(availW / page.w, availH / page.h);
    }
    stage.style.width = (page.w * z) + 'px';
    stage.style.height = (page.h * z) + 'px';
    svg.setAttribute('width', page.w * z);
    svg.setAttribute('height', page.h * z);
    $('#zoomLabel').textContent = Math.round(z * 100) + '%';
  }
  function currentScale() {
    const page = D.pages[A.state.page];
    const wrap = $('#stagewrap');
    return Math.min((wrap.clientWidth - 34) / page.w, (wrap.clientHeight - 84) / page.h);
  }
  function zoomBy(f) {
    const page = D.pages[A.state.page];
    const wrap = $('#stagewrap');
    const cur = A.state.fitMode ? currentScale() : (A.state.zoom || currentScale());
    A.state.fitMode = false;
    A.state.zoom = Math.max(0.12, Math.min(4, cur * f));
    applyZoom();
  }

  /* ------------------------------------------------------ inline editing */
  function startInlineEdit(rectEl, i) {
    const page = D.pages[A.state.page];
    const bbox = rectEl.getBoundingClientRect();
    const svgBox = svg.getBoundingClientRect();
    const scale = svgBox.width / page.w;
    const t = textsByIndex[i] || { size: 8, text: '' };
    const ta = document.createElement('textarea');
    ta.className = 'inline-edit';
    ta.value = t.text;
    const left = Math.min(bbox.left + window.scrollX, window.innerWidth - 200);
    ta.style.left = left + 'px';
    ta.style.top = (bbox.top + window.scrollY - 3) + 'px';
    ta.style.width = Math.max(bbox.width + 60, 130) + 'px';
    ta.style.height = Math.max(bbox.height + 12, 24) + 'px';
    ta.style.fontSize = Math.max(11, Math.min(22, t.size * scale * 1.15)) + 'px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let closed = false;
    const finish = cancel => {
      if (closed) return;
      closed = true;
      const val = ta.value;
      ta.remove();
      if (!cancel) { applyText(i, val); buildSidebar(); }
    };
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(false); }
      if (e.key === 'Escape') { e.preventDefault(); finish(true); }
    });
    ta.addEventListener('blur', () => finish(false));
  }

  /* ---------------------------------------------------------- global bind */
  function bindGlobal() {
    document.addEventListener('click', e => {
      const hs = e.target.closest('.hotspot');
      if (hs) {
        A.state.selected = { page: A.state.page, i: parseInt(hs.dataset.i, 10) };
        // no re-render here: the node must survive so dblclick can fire
        svg.querySelectorAll('.hotspot.selected').forEach(r => r.classList.remove('selected'));
        hs.classList.add('selected');
        buildSidebar();
        return;
      }
    });

    svg.addEventListener('dblclick', e => {
      const hs = e.target.closest('.hotspot');
      if (!hs) return;
      e.preventDefault();
      startInlineEdit(hs, parseInt(hs.dataset.i, 10));
    });

    $('#zoomIn').addEventListener('click', () => zoomBy(1.25));
    $('#zoomOut').addEventListener('click', () => zoomBy(1 / 1.25));
    $('#zoomFit').addEventListener('click', fitToWindow);
    $('#zoom100').addEventListener('click', () => {
      A.state.fitMode = false;
      A.state.zoom = 1;
      applyZoom();
    });
    // ctrl + wheel zoom
    $('#stagewrap').addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });
    window.addEventListener('resize', () => { if (A.state.fitMode) applyZoom(); });

    $('#prevSheet').addEventListener('click', () => step(-1));
    $('#nextSheet').addEventListener('click', () => step(1));
    document.addEventListener('keydown', e => {
      if (e.target.matches('input,textarea,select')) return;
      if (e.key === 'PageDown') { step(1); e.preventDefault(); }
      if (e.key === 'PageUp') { step(-1); e.preventDefault(); }
    });
  }

  function step(d) {
    const pages = D.pages.map(p => p.n - 1);
    let idx = pages.indexOf(A.state.page) + d;
    idx = Math.max(0, Math.min(D.pages.length - 1, idx));
    const s = D.sheets.find(x => x.page === idx);
    if (s) selectSheet(s.num);
  }

  function buildLeadSelect() { /* reserved */ }

  return { boot, paint, repaint, buildSidebar, refreshSidebarSoft, selectSheet, fitToWindow, applyZoom, commit, syncSheetPreview };
})();
