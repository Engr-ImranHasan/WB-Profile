/* =============================================================
   render.js — draws one sheet of the drawing into an <svg>
   ============================================================= */
window.RENDER = (function () {
  'use strict';
  const { DATA, NS, BASELINE, FONT_STACK, fontInfo } = window.APP;

  function el(name, attrs) {
    const e = document.createElementNS(NS, name);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  /* ---- convert one pymupdf drawing item to SVG path commands ---- */
  function itemPath(it) {
    switch (it[0]) {
      case 0: // line
        return 'M' + it[1] + ' ' + it[2] + 'L' + it[3] + ' ' + it[4];
      case 1: // rect
        return 'M' + it[1] + ' ' + it[2] + 'h' + it[3] + 'v' + it[4] + 'h' + (-it[3]) + 'Z';
      case 2: // quad
        return 'M' + it[1] + ' ' + it[2] + 'L' + it[3] + ' ' + it[4] +
               'L' + it[5] + ' ' + it[6] + 'L' + it[7] + ' ' + it[8] + 'Z';
      case 3: // cubic
        return 'M' + it[1] + ' ' + it[2] + 'C' + it[3] + ' ' + it[4] + ' ' +
               it[5] + ' ' + it[6] + ' ' + it[7] + ' ' + it[8];
      default:
        return '';
    }
  }

  function drawLines(g, page, box) {
    const styles = DATA.styles;
    for (let si = 0; si < styles.length; si++) {
      const st = styles[si];
      let d = '';
      for (const [sti, items] of page.draw) {
        if (sti !== si) continue;
        for (const it of items) d += itemPath(it);
      }
      if (!d) continue;
      const p = el('path', { d: d, fill: st[1] || 'none' });
      if (st[0]) {
        p.setAttribute('stroke', st[0]);
        p.setAttribute('stroke-width', st[2] > 0 ? st[2] : 0.3);
        p.setAttribute('stroke-linejoin', 'round');
      }
      g.appendChild(p);
    }
  }

  /* generated geometry (one path per pen) */
  function drawGenerated(g, gen) {
    if (!gen) return;
    Object.keys(gen.draw).forEach(penName => {
      const pst = window.APP.PENS[penName] || window.APP.PENS.frame;
      let d = '';
      gen.draw[penName].forEach(p => {
        d += 'M' + p[0] + ' ' + p[1];
        for (let i = 2; i < p.length; i += 2) d += 'L' + p[i] + ' ' + p[i + 1];
      });
      if (!d) return;
      /* a mask pen is a filled white patch (hides whatever is under it) */
      const filled = (penName === 'white' || penName === 'solid');
      const p = el('path', { d: d, fill: filled ? pst.color : 'none',
        stroke: filled ? 'none' : pst.color, 'stroke-width': pst.width,
        'stroke-linejoin': 'round' });
      if (pst.dash) p.setAttribute('stroke-dasharray', pst.dash.join(' '));
      g.appendChild(p);
    });
  }

  function drawImages(g, page) {
    for (const [x, y, w, h, xref] of page.img) {
      const href = DATA.images[String(xref)];
      if (!href) continue;
      g.appendChild(el('image', { x: x, y: y, width: w, height: h, href: href,
        preserveAspectRatio: 'none' }));
    }
  }

  function textEl(t) {
    const f = fontInfo(t.font);
    const e = el('text', {
      x: t.anchor, y: t.y,
      'font-size': t.size,
      'font-family': f.serif ? FONT_STACK.serif : FONT_STACK.sans,
      'font-weight': t.weight || (f.bold ? 'bold' : 'normal'),
      fill: t.color || '#000000',
      'text-anchor': t.align === 'center' ? 'middle' : 'start',
      'xml:space': 'preserve'
    });
    if (t.ratio && Math.abs(t.ratio - 1) > 0.02) {
      const sx = t.rot ? 1 : t.ratio;      // vertical labels keep a clean scale
      const sy = t.rot ? t.ratio : 1;
      e.setAttribute('transform', 'translate(' + t.anchor + ' ' + t.y + ') scale(' + sx + ' ' + sy + ')' +
        (t.rot ? ' rotate(' + t.rot + ')' : '') + ' translate(' + (-t.anchor) + ' ' + (-t.y) + ')');
    } else if (t.rot) {
      e.setAttribute('transform', 'rotate(' + t.rot + ' ' + t.anchor + ' ' + t.y + ')');
    }
    e.textContent = t.text;
    return e;
  }

  /* ---- main entry: paint a page into an svg ---- */
  function paint(svg, pageIdx, opts) {
    opts = opts || {};
    const page = DATA.pages[pageIdx];
    const geo = window.APP.pageGeometry(pageIdx);
    const gen = geo.gen;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute('viewBox', '0 0 ' + page.w + ' ' + page.h);
    svg.setAttribute('width', page.w);
    svg.setAttribute('height', page.h);

    const bg = el('rect', { x: 0, y: 0, width: page.w, height: page.h, fill: '#ffffff' });
    svg.appendChild(bg);

    const gLines = el('g', { 'shape-rendering': 'geometricPrecision' });
    drawLines(gLines, { draw: geo.draws }, null);
    if (gen) drawGenerated(gLines, gen);
    svg.appendChild(gLines);

    const gImg = el('g');
    drawImages(gImg, page);
    svg.appendChild(gImg);

    const texts = geo.texts;
    const gText = el('text', {}); // dummy -> replaced below
    const tg = el('g', { 'font-kerning': 'none' });
    texts.forEach(t => tg.appendChild(textEl(t)));
    svg.appendChild(tg);

    if (opts.edit) {
      const hs = el('g', { class: 'hotspots' });
      const sel = window.APP.state.selected;
      texts.forEach(t => {
        const wid = Math.max(t.tw || window.APP.measure(t.text, t.size, t.font), 6);
        const hh = t.size * 1.35;
        let rect;
        if (t.rot) {
          const boxW = t.tpad || hh;
          rect = el('rect', { x: t.x - (t.tpad ? 0 : hh / 2) - (t.tpad ? 4 : 0), y: t.y - wid,
            width: boxW + (t.tpad ? 6 : 0), height: wid });
        } else {
          rect = el('rect', {
            x: (t.align === 'center' ? t.anchor - wid / 2 : t.anchor) - 1.5,
            y: t.y - t.size * 0.95, width: wid + 3, height: hh
          });
        }
        rect.setAttribute('fill', 'transparent');
        rect.setAttribute('class', 'hotspot');
        rect.setAttribute('data-i', t.i);
        rect.setAttribute('data-key', t.key || '');
        if (sel && sel.page === pageIdx && sel.i === t.i) rect.setAttribute('class', 'hotspot selected');
        hs.appendChild(rect);
      });
      svg.appendChild(hs);
    }
    return texts;
  }

  /* ---- main entry: paint a page into an svg ---- */
  function paint(svg, pageIdx, opts) {
    opts = opts || {};
    const page = DATA.pages[pageIdx];
    const geo = window.APP.pageGeometry(pageIdx);
    const gen = geo.gen;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute('viewBox', '0 0 ' + page.w + ' ' + page.h);
    svg.setAttribute('width', page.w);
    svg.setAttribute('height', page.h);

    const bg = el('rect', { x: 0, y: 0, width: page.w, height: page.h, fill: '#ffffff' });
    svg.appendChild(bg);

    const gLines = el('g', { 'shape-rendering': 'geometricPrecision' });
    drawLines(gLines, { draw: geo.draws }, null);
    if (gen) drawGenerated(gLines, gen);
    svg.appendChild(gLines);

    const gImg = el('g');
    drawImages(gImg, page);
    svg.appendChild(gImg);

    const texts = geo.texts;
    const gText = el('text', {}); // dummy -> replaced below
    const tg = el('g', { 'font-kerning': 'none' });
    texts.forEach(t => tg.appendChild(textEl(t)));
    svg.appendChild(tg);

    if (opts.edit) {
      const hs = el('g', { class: 'hotspots' });
      const sel = window.APP.state.selected;
      texts.forEach(t => {
        const wid = Math.max(t.tw || window.APP.measure(t.text, t.size, t.font), 6);
        const hh = t.size * 1.35;
        let rect;
        if (t.rot) {
          const boxW = t.tpad || hh;
          rect = el('rect', { x: t.x - (t.tpad ? 0 : hh / 2) - (t.tpad ? 4 : 0), y: t.y - wid,
            width: boxW + (t.tpad ? 6 : 0), height: wid });
        } else {
          rect = el('rect', {
            x: (t.align === 'center' ? t.anchor - wid / 2 : t.anchor) - 1.5,
            y: t.y - t.size * 0.95, width: wid + 3, height: hh
          });
        }
        rect.setAttribute('fill', 'transparent');
        rect.setAttribute('class', 'hotspot');
        rect.setAttribute('data-i', t.i);
        rect.setAttribute('data-key', t.key || '');
        if (sel && sel.page === pageIdx && sel.i === t.i) rect.setAttribute('class', 'hotspot selected');
        hs.appendChild(rect);
      });
      svg.appendChild(hs);
    }
    return texts;
  }

  return { paint, el };
})();
