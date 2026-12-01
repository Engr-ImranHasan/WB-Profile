/* =============================================================
   exporter.js — PDF (vector) + DXF export
   =============================================================
   PDF : drawn through jsPDF, same geometry as the on-screen SVG.
   DXF : R12 ASCII — polylines for the linework, TEXT/MTEXT for
         annotations, IMAGE-linked references for the logos.
   ============================================================= */
window.EXPORTER = (function () {
  'use strict';
  const A = window.APP, D = A.DATA;

  /* ------------------------------------------------------------ helpers */
  function download(name, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function baseName() {
    const d = A.doc;
    const t = (d.project.contractTitle || []).join(' ');
    let s = t ? 'Profile of Trunk Main WB Section' : 'Profile';
    const sh = d.sheets[1];
    const rev = sh && sh.revision ? ' R' + sh.revision : '';
    const date = (sh && sh.date ? ' ' + sh.date.replace(/[\/\\]/g, '-') : '');
    return s + rev + date;
  }

  /* =========================================================== PDF */
  function pageSize() {
    return { w: D.w, h: D.h };   // A1 landscape in pt (1190.52 x 841.92)
  }

  function drawTextPDF(pdf, t) {
    if (!t.text) return;
    const f = A.fontInfo(t.font);
    const style = (t.weight === 'bold' || f.bold) ? 'bold' : 'normal';
    pdf.setFont(f.serif ? 'times' : 'helvetica', style);
    pdf.setFontSize(t.size);
    const c = t.color || '#000000';
    pdf.setTextColor(parseInt(c.substr(1, 2), 16), parseInt(c.substr(3, 2), 16), parseInt(c.substr(5, 2), 16));

    /* width factor: the source drawing squeezes some labels; jsPDF has no
       width factor, so draw with a horizontal scale matrix instead */
    const ratio = t.ratio || 1;
    if (ratio < 0.97 || ratio > 1.03) {
      const sx = t.rot ? 1 : ratio;
      const sy = t.rot ? ratio : 1;
      pdf.saveGraphicsState();
      pdf.internal.write(sx + ' 0 0 ' + sy + ' ' +
        (t.anchor - t.anchor * sx) + ' ' + (t.y - t.y * sy) + ' cm');
      if (t.rot) pdf.text(t.text, t.anchor, t.y, { align: 'left', angle: -t.rot, baseline: 'alphabetic' });
      else pdf.text(t.text, anchorOf(t), t.y, { align: pdfAlign(t), baseline: 'alphabetic' });
      pdf.restoreGraphicsState();
      return;
    }
    if (t.rot) {
      pdf.text(t.text, t.anchor, t.y, { align: 'left', angle: -t.rot, baseline: 'alphabetic' });
    } else {
      pdf.text(t.text, anchorOf(t), t.y,
        { align: pdfAlign(t), baseline: 'alphabetic' });
    }
  }

  /* alignment: original PDF text keeps `align`; generated text carries the
     native alignment in `galign` while its anchor is already shifted */
  /* generated text: right/centre aligned text is placed at its alignment point */
  function anchorOf(t) {
    const ga = t.galign;
    return (ga && ga !== 'left' && !t.rot) ? t.gx : t.anchor;
  }

  function pdfAlign(t) {
    const a = t.galign || t.align || 'left';
    return a === 'center' ? 'center' : (a === 'right' ? 'right' : 'left');
  }

  function drawImagesPDF(pdf, page) {
    for (const [x, y, w, h, xref] of page.img) {
      const href = D.images[String(xref)];
      if (!href) continue;
      try {
        pdf.addImage(href, 'JPEG', x, y, w, h, undefined, 'FAST');
      } catch (e) { /* skip broken image */ }
    }
  }

  function exportPDF() {
    const { jsPDF } = window.jspdf;
    const sz = pageSize();
    const pdf = new jsPDF({
      orientation: 'landscape', unit: 'pt', format: [sz.w, sz.h],
      compress: true, putOnlyUsedFonts: true
    });
    const styles = D.styles;

    D.pages.forEach((page, idx) => {
      if (idx > 0) pdf.addPage([sz.w, sz.h], 'landscape');
      const geo = A.pageGeometry(idx);
      const pageDraws = geo.draws;

      /* ---- linework, grouped exactly like the source drawing ---- */
      for (let si = 0; si < styles.length; si++) {
        const st = styles[si];
        const fillOnly = st[3] === 'f';
        const strokeOnly = st[3] === 's';
        const mode = fillOnly ? 'F' : (strokeOnly ? 'S' : 'FD');
        const lw = st[2] > 0 ? st[2] : (strokeOnly ? 0.5 : 0.15);
        if (st[0]) pdf.setDrawColor.apply(pdf, hex2rgb(st[0]));
        if (st[1]) pdf.setFillColor.apply(pdf, hex2rgb(st[1]));
        pdf.setLineWidth(lw);

        for (const [sti, items] of pageDraws) {
          if (sti !== si) continue;
          let run = [];      // current polyline [[x,y],...]
          const flush = closed => {
            if (run.length > 1) {
              const deltas = [];
              for (let k = 1; k < run.length; k++) deltas.push([run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]]);
              try { pdf.lines(deltas, run[0][0], run[0][1], [1, 1], mode, closed); } catch (e) {}
            }
            run = [];
          };
          for (const it of items) {
            if (it[0] === 0) {                        // straight line
              const a = [it[1], it[2]], b = [it[3], it[4]];
              if (run.length && (Math.abs(run[run.length - 1][0] - a[0]) > 0.01 || Math.abs(run[run.length - 1][1] - a[1]) > 0.01)) flush(false);
              if (!run.length) run.push(a);
              run.push(b);
            } else if (it[0] === 1) {                 // rectangle
              flush(false);
              const x = it[1], y = it[2], w = it[3], h = it[4];
              if (mode === 'S') pdf.rect(x, y, w, h, 'S');
              else pdf.rect(x, y, w, h, mode);
            } else if (it[0] === 2) {                 // quad
              flush(false);
              run = [[it[1], it[2]], [it[3], it[4]], [it[5], it[6]], [it[7], it[8]]];
              flush(true);
            } else if (it[0] === 3) {                 // cubic -> flatten
              flush(false);
              const p0 = [it[1], it[2]], c1 = [it[3], it[4]], c2 = [it[5], it[6]], p1 = [it[7], it[8]];
              let prev = p0;
              run = [p0];
              for (let k = 1; k <= 8; k++) {
                const u = k / 8, m = 1 - u;
                const x = m * m * m * p0[0] + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * p1[0];
                const y = m * m * m * p0[1] + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * p1[1];
                run.push([x, y]);
                prev = [x, y];
              }
              flush(false);
            }
          }
          flush(false);
        }
      }

      /* generated profile geometry */
      if (geo.gen) {
        Object.keys(geo.gen.draw).forEach(pen => {
          const pst = A.PENS[pen] || A.PENS.frame;
          const rgb = hex2rgb(pst.color);
          const isMask = (pen === 'white' || pen === 'solid');   // a filled patch
          if (isMask) { pdf.setFillColor(rgb[0], rgb[1], rgb[2]); }
          pdf.setDrawColor(rgb[0], rgb[1], rgb[2]);
          pdf.setLineWidth(pst.width);
          /* dotted level lines / leaders keep their dash pattern in the PDF */
          if (pst.dash && pdf.setLineDashPattern) {
            try { pdf.setLineDashPattern(pst.dash, 0); } catch (e) {}
          } else if (pdf.setLineDashPattern) {
            try { pdf.setLineDashPattern([], 0); } catch (e) {}
          }
          geo.gen.draw[pen].forEach(poly => {
            const pts = [];
            for (let i = 0; i + 1 < poly.length; i += 2) pts.push([poly[i], poly[i + 1]]);
            if (pts.length < 2) return;
            const deltas = [];
            for (let k = 1; k < pts.length; k++) deltas.push([pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]]);
            try {
              pdf.lines(deltas, pts[0][0], pts[0][1], [1, 1], isMask ? 'F' : 'S', !!isMask);
            } catch (e) {}
          });
        });
      }

      drawImagesPDF(pdf, page);

      geo.texts.forEach(t => drawTextPDF(pdf, t));
    });

    pdf.save(baseName() + '.pdf');
  }

  function hex2rgb(h) {
    return [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)];
  }

  /* =========================================================== DXF */
  const DXF_COLORS = { '#000000': 7, '#ffffff': 7, '#ff0000': 1, '#0000ff': 5, '#808080': 8 };

  function dxfColor(hex) { return DXF_COLORS[(hex || '#000000').toLowerCase()] || 7; }
  function dxfText(s) {
    let out = String(s).replace(/\\/g, '\\\\').replace(/\r/g, '')
      .replace(/\n/g, '\\P').replace(/%%/g, '%');
    /* non-ASCII (Ø, ·, ‰ …) is written as the DXF unicode escape so every CAD
       reads it correctly, whatever the file code page is                    */
    out = out.replace(/[^\x00-\x7F]/g, '?');
    return out;
  }

  /* DXF text: nudge so it sits on the same baseline as the drawing */
  /* plain-ASCII fallbacks: R12 readers render these everywhere (the arc
     symbols use the %%c / %%d codes, the rest is spelled out)            */
  function dxfEscape(s) {
    return String(s)
      .replace(/\u00d8|Ø/g, '%%c')                        // diameter
      .replace(/\u2030/g, 'o/oo')                          // per mille
      .replace(/\u00b0/g, '%%d')                           // degree
      .replace(/\u00b1/g, '+/-')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\u00b7|\u2022|\u00b0/g, '-')             // middle dot / bullet
      .replace(/\u2026/g, '...')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/\u00a0/g, ' ')
      .replace(/\\/g, '\\\\');
  }

  /* generated pens carry their own line weight */
  function penWeight(layer) {
    if (!A.PENS) return null;
    if (layer.indexOf('GEN-') === 0) {
      const key = layer.slice(4).replace(/-DASH$/, '').toLowerCase();
      const p = A.PENS[key];
      if (p && p.width) return Math.max(0, Math.round((p.width - 0.25) * 100));
    }
    return null;
  }
  /* dashed pens get a real DASHED linetype on their own layer */
  function layerNameFor(penName) {
    const pst = A.PENS[penName];
    return 'GEN-' + penName.toUpperCase() + (pst && pst.dash ? '-DASH' : '');
  }

  function polylineEnt(out, pts, layer, closed, color) {
    const w = penWeight(layer);
    out.push('0', 'POLYLINE', '8', layer, '66', '1', '70', closed ? '1' : '0', '62', String(color),
      '370', String(w === null ? 25 : w));
    if (/-DASH$/.test(layer)) out.push('6', 'DASHED');
    out.push('10', '0', '20', '0', '30', '0');
    for (const [x, y] of pts) out.push('0', 'VERTEX', '8', layer, '10', fmt(x), '20', fmt(y), '30', '0');
    out.push('0', 'SEQEND', '8', layer);
  }
  function lineEnt(out, x1, y1, x2, y2, layer, color) {
    out.push('0', 'LINE', '8', layer, '62', String(color),
      '10', fmt(x1), '20', fmt(y1), '30', '0',
      '11', fmt(x2), '21', fmt(y2), '31', '0');
  }
  function textEnt(out, t) {
    const h = (+t.size || 8);
    const x = +t.anchor, y = +t.y;      // already converted to DXF coordinates
    if (t.rot) {
      out.push('0', 'TEXT', '8', 'TEXT', '62', String(dxfColor(t.color)),
        '10', fmt(x), '20', fmt(y), '30', '0', '40', fmt(h),
        '1', dxfText(dxfEscape(t.text)),
        '50', fmt(t.rot), '72', '0', '41', fmt(t.ratio || 1),
        '11', fmt(x), '21', fmt(y), '31', '0', '73', '2');
    } else {
      const ga = t.galign || t.align;
      const align = ga === 'center' ? '1' : (ga === 'right' ? '2' : '0');
      out.push('0', 'TEXT', '8', 'TEXT', '62', String(dxfColor(t.color)),
        '10', fmt(x), '20', fmt(y), '30', '0', '40', fmt(h),
        '1', dxfText(dxfEscape(t.text)),
        '50', '0', '72', align, '41', fmt(t.ratio || 1),
        '11', fmt(x), '21', fmt(y), '31', '0', '73', '2');
    }
  }
  function fmt(v) { return (Math.round(v * 1000) / 1000).toString(); }

  /* map pdf y (top-down) to dxf y (bottom-up) so the drawing is upright */
  function toDXF(x, y, h) { return [x, h - y]; }

  function exportDXF(opts) {
    opts = opts || {};
    let sheets;
    if (opts.allSheets) sheets = D.pages.map((p, i) => i).filter(i => D.pages[i].sheet !== null);
    else sheets = [A.state.page];

    /* when more than one sheet goes into a single DXF, lay them out side by side */
    const gap = 120;
    const offsets = {};
    let ox = 0;
    sheets.forEach(i => { offsets[i] = ox; ox += D.pages[i].w + gap; });
    const out = [];
    const push = (...a) => out.push(...a);

    /* header ------------------------------------------------------- */
    push('0', 'SECTION', '2', 'HEADER');
    push('9', '$ACADVER', '1', 'AC1009');
    push('9', '$DWGCODEPAGE', '3', 'ANSI_1252');
    push('9', '$INSBASE', '10', '0', '20', '0', '30', '0');
    push('9', '$EXTMIN', '10', '0', '20', '0', '30', '0');
    push('9', '$EXTMAX', '10', fmt(ox), '20', fmt(D.h + 40), '30', '0');
    push('0', 'ENDSEC');

    /* tables: layers + linetypes -------------------------------- */
    push('0', 'SECTION', '2', 'TABLES');
    const layers = {};
    const styles = D.styles;
    styles.forEach((st, i) => {
      const name = styleLayerName(i, st);
      layers[name] = dxfColor(st[0] || st[1] || '#000000');
    });
    layers['TEXT'] = 7;
    layers['BORDER'] = 7;
    /* every generated pen gets its own layer (dotted ones end in -DASH) */
    Object.keys(A.PENS).forEach(penName => {
      const pst = A.PENS[penName];
      layers[layerNameFor(penName)] = dxfColor(pst.color);
    });

    push('0', 'TABLE', '2', 'LTYPE', '70', '2');
    push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0');
    push('0', 'LTYPE', '2', 'DASHED', '70', '0', '3', 'Dashed __ __ __', '72', '65', '73', '2',
      '40', '4.0', '49', '2.0', '49', '-2.0');
    push('0', 'ENDTAB');

    push('0', 'TABLE', '2', 'LAYER', '70', String(Object.keys(layers).length));
    Object.keys(layers).forEach(name => {
      push('0', 'LAYER', '2', name, '70', '0', '62', String(layers[name]),
        '6', /-DASH$/.test(name) ? 'DASHED' : 'CONTINUOUS');
    });
    push('0', 'ENDTAB');

    /* text style: Arial (falls back to the CAD default) with the Western code
       page, so %%c / %%p / %%d and non-ASCII text read correctly             */
    push('0', 'TABLE', '2', 'STYLE', '70', '1');
    push('0', 'STYLE', '2', 'STANDARD', '70', '0', '40', '0', '41', '1',
      '50', '0', '71', '0', '42', '2.5', '3', 'arial.ttf', '4', '');
    push('0', 'ENDTAB');
    push('0', 'ENDSEC');

    /* entities -------------------------------------------------- */
    push('0', 'SECTION', '2', 'ENTITIES');

    sheets.forEach(idx => {
      const page = D.pages[idx];
      const H = page.h;
      const geo = A.pageGeometry(idx);
      const xoff = offsets[idx] || 0;
      /* linework */
      for (let si = 0; si < styles.length; si++) {
        const st = styles[si];
        const layer = styleLayerName(si, st);
        const color = dxfColor(st[0] || st[1] || '#000000');
        for (const [sti, items] of geo.draws) {
          if (sti !== si) continue;
          let run = [];
          const flush = () => {
            if (run.length > 1) polylineEnt(out, run, layer, false, color);
            run = [];
          };
          const off = pts => pts.map(p => [p[0] + xoff, p[1]]);
          for (const it of items) {
            if (it[0] === 0) {
              const p1 = toDXF(it[1], it[2], H), p2 = toDXF(it[3], it[4], H);
              if (run.length && (Math.abs(run[run.length - 1][0] - (p1[0] + xoff)) > 0.01 ||
                  Math.abs(run[run.length - 1][1] - p1[1]) > 0.01)) flush();
              if (!run.length) run.push([p1[0] + xoff, p1[1]]);
              run.push([p2[0] + xoff, p2[1]]);
            } else if (it[0] === 1) {
              flush();
              const [x, y, w, hh] = it.slice(1);
              const pts = [toDXF(x, y, H), toDXF(x + w, y, H), toDXF(x + w, y + hh, H), toDXF(x, y + hh, H)];
              polylineEnt(out, off(pts), layer, true, color);
            } else if (it[0] === 2) {
              flush();
              const p = it.slice(1);
              const pts = [toDXF(p[0], p[1], H), toDXF(p[2], p[3], H), toDXF(p[4], p[5], H), toDXF(p[6], p[7], H)];
              polylineEnt(out, off(pts), layer, true, color);
            } else if (it[0] === 3) {
              flush();
              /* flatten the arc into 8 segments so plain R12 readers show it */
              const p0 = toDXF(it[1], it[2], H);
              const c1 = toDXF(it[3], it[4], H), c2 = toDXF(it[5], it[6], H), p1 = toDXF(it[7], it[8], H);
              let prev = p0;
              for (let k = 1; k <= 8; k++) {
                const u = k / 8, m = 1 - u;
                const x = m * m * m * p0[0] + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * p1[0];
                const y = m * m * m * p0[1] + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * p1[1];
                lineEnt(out, prev[0] + xoff, prev[1], x + xoff, y, layer, color);
                prev = [x, y];
              }
            }
          }
          flush();
        }
      }
      /* generated geometry: one layer per pen */
      if (geo.gen) {
        Object.keys(geo.gen.draw).forEach(penName => {
          if (penName === 'white') return;   // on-screen masks have no place in CAD
          const pst = A.PENS[penName] || A.PENS.frame;
          const layer = layerNameFor(penName);
          const color = dxfColor(pst.color);
          geo.gen.draw[penName].forEach(poly => {
            const pts = [];
            for (let i = 0; i + 1 < poly.length; i += 2) pts.push([poly[i] + xoff, H - poly[i + 1]]);
            if (pts.length > 1) polylineEnt(out, pts, layer, false, color);   // y flipped once, here
          });
        });
      }
      /* texts */
      geo.texts.forEach(t => {
        textEnt(out, Object.assign({}, t, {
          anchor: anchorOf(t) + xoff,
          y: page.h - t.y,                      // pdf y grows downwards, dxf y grows upwards
          rot: t.rot ? 90 : 0                   // vertical lettering reads bottom -> top
        }));
      });
    });

    push('0', 'ENDSEC');

    push('0', 'EOF');

    const name = opts.allSheets ? baseName() + ' (all sheets).dxf'
      : baseName() + ' sheet ' + (D.pages[A.state.page].sheet || 0) + '.dxf';
    download(name, out.join('\r\n'), 'application/dxf');
  }

  function styleLayerName(i, st) {
    if (st[5]) return 'HIDDEN';
    if (st[0] === '#ff0000') return 'PIPE-RED';
    if (st[0] === '#0000ff') return 'REVISED-BLUE';
    if (st[0] === '#808080') return 'GRID';
    if (st[2] >= 0.9) return 'FRAME';
    return 'DRAWING-' + i;
  }

  return { exportPDF, exportDXF, baseName };
})();
