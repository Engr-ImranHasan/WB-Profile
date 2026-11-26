/* =============================================================
   app.js — wiring, export buttons, JSON save / load
   ============================================================= */
(function () {
  'use strict';
  const A = window.APP;

  function toast(msg, ms) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), ms || 2600);
  }

  function busy(on, msg) {
    const l = document.getElementById('loading');
    if (msg) l.querySelector('p').textContent = msg;
    l.classList.toggle('on', !!on);
  }

  function afterPaint(fn) {
    // let the spinner render before we block the thread
    busy(true);
    setTimeout(() => {
      try { fn(); } catch (e) {
        console.error(e);
        toast('Export failed: ' + e.message, 5000);
      } finally { busy(false); }
    }, 60);
  }

  document.getElementById('btnPdf').addEventListener('click', () => {
    afterPaint(() => {
      busy(true, 'Building PDF…');
      window.EXPORTER.exportPDF();
      toast('PDF downloaded (editable vector, A1 landscape).');
    });
  });

  /* DXF: which sheets? */
  const dxfBtn = document.getElementById('btnDxf');
  const dxfMenu = document.getElementById('dxfMenu');
  document.getElementById('btnDxfMore').addEventListener('click', e => {
    e.stopPropagation();
    dxfMenu.hidden = !dxfMenu.hidden;
  });
  dxfBtn.addEventListener('click', () => {
    dxfMenu.hidden = true;
    runDxf(false);
  });
  dxfMenu.addEventListener('click', e => {
    const which = e.target.dataset.sheet;
    if (!which) return;
    dxfMenu.hidden = true;
    if (which === 'current') runDxf(false);
    if (which === 'all') runDxf(true);
  });

  function runDxf(allSheets) {
    afterPaint(() => {
      busy(true, 'Building DXF…');
      window.EXPORTER.exportDXF({ allSheets: allSheets });
      toast(allSheets ? 'DXF downloaded — every sheet side by side.' :
        'DXF downloaded (R12, polylines + TEXT on layers).');
    });
  }

  /* ---------------------------------------------------- more menu */
  const more = document.getElementById('btnMore');
  const menu = document.getElementById('moreMenu');
  more.addEventListener('click', e => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    more.setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('click', () => { menu.hidden = true; });

  menu.addEventListener('click', e => {
    const act = e.target.dataset.act;
    if (!act) return;
    menu.hidden = true;
    if (act === 'save') {
      const blob = new Blob([JSON.stringify(A.doc, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'profile-edits.json';
      a.click();
      toast('JSON copy saved — keep it with the repo if you like.');
    }
    if (act === 'load') document.getElementById('fileInput').click();
    if (act === 'reset') {
      if (confirm('Reset every edit and go back to the original PDF content?')) {
        A.resetDoc();
        window.UI.buildSidebar();
        window.UI.selectSheet(A.DATA.pages[A.state.page].sheet);
        toast('Reset to the original drawing.');
      }
    }
  });

  document.getElementById('fileInput').addEventListener('change', e => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(r.result);
        if (!d || d.version !== 1) throw new Error('not an editor JSON file');
        A.state.doc = d;
        A.save();
        window.UI.buildSidebar();
        window.UI.selectSheet(A.DATA.pages[A.state.page].sheet);
        toast('Edits loaded.');
      } catch (err) { toast('Could not load that file.'); }
    };
    r.readAsText(f);
    e.target.value = '';
  });

  /* --------------------------------------------------------- boot */
  document.addEventListener('DOMContentLoaded', () => {
    try {
      window.UI.boot();
      const n = A.DATA.pages.length;
      setTimeout(() => toast(n + ' sheets ready — edit the title block or double-click any text.', 3400), 500);
    } catch (e) {
      console.error(e);
      document.body.innerHTML =
        '<div style="padding:24px;font:13px/1.6 monospace;color:#b00">' +
        '<b>Failed to start:</b> ' + (e && e.message ? e.message : e) + '</div>' +
        '<p style="padding:0 24px;font:13px monospace;color:#555">' +
        'If this happened after an update, the edits saved in this browser may come from an ' +
        'older version. Resetting them loads the original drawing again (nothing is uploaded ' +
        'anywhere).</p>' +
        '<p style="padding:0 24px"><button id="hardReset" style="font:13px monospace;' +
        'padding:8px 14px;cursor:pointer">Reset saved edits and reload</button></p>';
      const btn = document.getElementById('hardReset');
      if (btn) btn.addEventListener('click', () => {
        try { localStorage.clear(); } catch (e2) {}
        location.reload();
      });
    }
  });

  window.toast = toast;
})();
