# -*- coding: utf-8 -*-
"""Seed builder for the NEW 8 sheets (rev 2, 26/11/2026).

Reads, per sheet:
  * the level axis  (y = a + b*level, b < 0, |b| = pt per metre)
  * the plot box and the value-table band of every row (read from y, never assumed)
  * every station  (name + x + GL / Invert / Depth / Dia / Length)
  * every utility  (rotated pipe name, its level number, its x -> station + offset)
  * call-out labels (air valve / washout / bridge)
"""
import pymupdf, re, json, sys, os

SRC = sys.argv[1] if len(sys.argv) > 1 else '/home/user/work/newsrc/all.pdf'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/home/user/profile-editor/js/seed.js'
doc = pymupdf.open(SRC)

NUM = re.compile(r'^-?\d+(\.\d+)?$')
DIA = re.compile(r'(?i)dn\s*\d+')
MAT = re.compile(r'^(GRP|DI|MS|HDPE|RCC|CI|PVC|PCC|SS)$')

def spans(page):
    out = []
    for b in page.get_text('dict')['blocks']:
        if b['type'] != 0: continue
        for l in b['lines']:
            rot = 90 if abs(l['dir'][1]) > 0.5 else 0
            for s in l['spans']:
                t = s['text'].strip()
                if not t: continue
                bb = s['bbox']
                out.append(dict(x=s['origin'][0], y=s['origin'][1], x0=bb[0], y0=bb[1],
                                x1=bb[2], y1=bb[3], cx=(bb[0]+bb[2])/2.0,
                                cy=(bb[1]+bb[3])/2.0, size=s['size'], rot=rot, text=t))
    return out

def rules(page):
    hs, vs = [], []
    for dr in page.get_drawings():
        for it in dr['items']:
            if it[0] != 'l': continue
            x1, y1, x2, y2 = it[1].x, it[1].y, it[2].x, it[2].y
            if abs(y1-y2) < 0.6 and abs(x2-x1) > 250:
                hs.append((round(min(y1, y2), 1), round(min(x1, x2), 1), round(max(x1, x2), 1)))
            if abs(x1-x2) < 0.6 and abs(y2-y1) > 15 and min(y1, y2) > 200:
                vs.append(round(min(x1, x2), 1))
    return sorted(set(hs)), sorted(set(vs))

LAB = ['Ground Level', 'Pipe Invert Level', 'Cover Depth', 'Diameter', 'Slope', 'Pipe Length', 'Pipe Material']

out = {}
for pno in range(doc.page_count):
    page = doc[pno]
    sp = spans(page)
    sn = None
    for s in sp:
        m = re.match(r'Profile of Trunk Main \((\d+)\)', s['text'])
        if m: sn = int(m.group(1))
    if sn is None: continue

    lab = {}
    for s in sp:
        if s['text'] in LAB and s['text'] not in lab: lab[s['text']] = s
    if len(lab) < 5:
        print('sheet? page', pno+1, 'labels missing', list(lab)); continue
    labX = min(lab[k]['x0'] for k in lab)

    # ---------- level axis: numbers left of the labels, above the table
    axis = [(float(s['text']), s['y']) for s in sp
            if NUM.match(s['text']) and s['text'].endswith('.000')
            and s['x1'] < labX + 100 and s['y'] < lab['Ground Level']['y0'] - 3]
    axis = sorted(set(axis), key=lambda t: -t[0])
    if len(axis) < 2:
        print('sheet', sn, 'NO AXIS', axis); continue
    (v0, y0), (v1, y1) = axis[0], axis[-1]
    b = (y1 - y0) / (v1 - v0); a = y0 - b * v0
    ptPerM = -b
    yOf = lambda lv: a + b * lv
    lvAt = lambda y: (y - a) / b

    # ---------- table rows: the rules of the table give the bands, each label
    # sits inside its own band (the layout shifts from sheet to sheet)
    hs, vsx = rules(page)
    glY = lab['Ground Level']['y0']
    tblRules = [h[0] for h in hs if h[0] > glY - 30]
    tblRules = sorted(set(tblRules))
    bandOf = {}
    for name, sp_ in lab.items():
        y = sp_['y0']
        for k in range(len(tblRules) - 1):
            if tblRules[k] - 1.5 <= y <= tblRules[k + 1] + 1.5:
                bandOf[name] = (tblRules[k], tblRules[k + 1]); break
    if 'Ground Level' not in bandOf:
        print('sheet', sn, 'NO BAND'); continue
    KEY = {'Ground Level': 'gl', 'Pipe Invert Level': 'inv', 'Cover Depth': 'depth',
           'Diameter': 'dia', 'Slope': 'slope', 'Pipe Length': 'len', 'Pipe Material': 'mat'}
    B = {KEY[k]: v for k, v in bandOf.items() if k in KEY}
    valX = min(lab[k]['x1'] for k in lab) + 4
    cellText = {}
    for s_ in sp:
        if s_['x0'] < valX or s_['x0'] > 1000: continue
        for key, (y1_, y2_) in B.items():
            if y1_ - 0.8 <= s_['y0'] <= y2_ + 0.8:
                cellText.setdefault(key, []).append(s_)
                break
    if 'gl' not in cellText or 'inv' not in cellText:
        print('sheet', sn, 'NO CELLS', list(cellText)); continue

    # ---------- stations
    sts = []
    for s in sp:
        if re.match(r'^WB-\d+[A-Z]?$', s['text']) and s['x0'] < 1000 and s['y0'] < glY - 60:
            sts.append(s)
    sts.sort(key=lambda s: s['x0'])
    uniq = []
    for s in sts:
        if uniq and abs(s['x0'] - uniq[-1]['x0']) < 4: continue
        uniq.append(s)
    sts = uniq

    # ---------- assign table values to stations --------------------------
    # rotated rows (GL / invert / depth): one value per station, printed ~5.7 pt
    # left of its mast.  horizontal rows (dia / length / slope): one value per
    # REACH, printed between two masts.  Both are matched, never assumed.
    OROT = 5.7
    stations = [{'no': st['text'].replace('WB-', ''), 'x': round(st['x'], 1)} for st in sts]
    for key in ('gl', 'inv', 'depth'):
        cells = [c for c in cellText.get(key, []) if NUM.match(c['text'])]
        used = set()
        for st in stations:
            best = None
            for k, c in enumerate(cells):
                if k in used: continue
                d = abs((c['x0'] + OROT) - st['x'])
                if d < 4.0 and (best is None or d < best[0]): best = (d, k, c)
            if best:
                used.add(best[1]); st[key] = float(best[2]['text'])
            else:
                st[key] = None
    # horizontal rows: sort by x and by segment centre, then pair up in order
    seg_mid = [(stations[i]['x'] + stations[i+1]['x']) / 2.0 for i in range(len(stations) - 1)]
    def horiz(key, test):
        cells = sorted([c for c in cellText.get(key, []) if test(c['text'])], key=lambda c: c['cx'])
        out = [None] * (len(stations) - 1)
        if not cells: return out
        if len(cells) == len(out):
            for i, c in enumerate(cells): out[i] = c['text']
            return out
        for c in cells:                        # unequal count: nearest centre wins
            k = min(range(len(out)), key=lambda i: abs(seg_mid[i] - c['cx']))
            if out[k] is None: out[k] = c['text']
        return out
    dias = horiz('dia', lambda t: bool(DIA.match(t)))
    lens = horiz('len', lambda t: bool(NUM.match(t)))
    slopes = horiz('slope', lambda t: bool(re.search(r'[\d.]', t)))
    from collections import Counter
    common = Counter([d for d in dias if d]).most_common(1)[0][0] if any(dias) else 'DN1200'
    for i, st in enumerate(stations):
        st['dia'] = (dias[i] or common) if i < len(dias) else common
        try: st['len'] = float(lens[i]) if i < len(lens) and lens[i] else None
        except: st['len'] = None
        st['slope'] = slopes[i] if i < len(slopes) else None
        st['mat'] = 'GRP'
        if st.get('depth') is None and st.get('gl') is not None and st.get('inv') is not None:
            st['depth'] = round(st['gl'] - st['inv'], 3)
    # chainage: px per metre from the reaches that carry a printed length
    dx = [(stations[i+1]['x'] - stations[i]['x']) / stations[i]['len']
          for i in range(len(stations) - 1) if stations[i].get('len')]
    pxm = sorted(dx)[len(dx)//2] if len(dx) >= 2 else 2.835
    for i in range(len(stations) - 1):
        if not stations[i].get('len'):
            stations[i]['len'] = round((stations[i+1]['x'] - stations[i]['x']) / pxm, 1)

    # ---------- plot box: the level-axis line on the left, the table on the
    # bottom, the table's right edge — never a guess from the stations
    hs, vsx = rules(page)
    tblTop = min(h[0] for h in hs if h[0] > glY - 40)
    axisX = max([v for v in vsx if v < labX], default=labX - 40)
    plotX0 = axisX + 1
    plotX1 = max(h[2] for h in hs if h[0] > glY - 40)
    plotTop = yOf(max(v for v, _ in axis)) - 2
    plotBot = tblTop - 4

    # ---------- utilities: every crossing is drawn on a mast with its pipe
    # name (rotated) and its invert level (rotated) printed on that mast
    utils = []
    pipeNames = [s for s in sp if s['rot'] == 90 and re.search(r'(?i)(dn\s*\d|hdpe|ø)', s['text'])
                 and s['y0'] < glY - 6 and plotX0 - 30 < s['x0'] < plotX1 + 200]
    rotNums = [s for s in sp if s['rot'] == 90 and NUM.match(s['text'])
               and s['y0'] < glY - 6 and s['y0'] > plotBot - 120]
    # every upright 3-decimal number printed inside the plot is a utility
    # invert level; each one is matched to the nearest pipe name, one to one
    inplot = [t for t in sp if t['rot'] == 0 and NUM.match(t['text'])
              and t['text'].count('.') == 1 and len(t['text'].split('.')[1]) == 3
              and plotX0 + 25 < t['cx'] < plotX1 - 4 and t['y0'] < glY - 10
              and t['y0'] > plotTop + 10]
    names = sorted(pipeNames, key=lambda t: t['x0'])
    # greedy one-to-one matching on 2D distance (a number belongs to one pipe)
    pairs = []
    for i, n in enumerate(names):
        for j, t in enumerate(inplot):
            dxm = abs((n['x0'] + 4) - t['cx'])
            if dxm > 22: continue                 # must sit on the same mast
            if t['y0'] > n['y0'] - 20: continue   # printed above its own name
            pairs.append((dxm * 1000 + abs(n['y0'] - t['y0']), i, j))
    pairs.sort()
    gotName, gotNum = {}, {}
    for d, i, j in pairs:
        if i in gotName or j in gotNum: continue
        gotName[i] = j; gotNum[j] = i
    for i, s in enumerate(names):
        x = s['x0']
        k0 = min(range(len(stations)), key=lambda k: abs(stations[k]['x'] - x))
        # always measured AHEAD of a shaft: never a negative distance
        if x < stations[k0]['x'] and k0 > 0: k0 -= 1
        if x > stations[min(len(stations) - 1, k0 + 1)]['x'] if k0 + 1 < len(stations) else False:
            k0 += 1
        best = k0
        off = (x - stations[best]['x']) / (pxm or 2.835)
        lv = None
        if i in gotName:
            try: lv = float(inplot[gotName[i]]['text'])
            except: lv = None
        m = re.search(r'(\d{2,4})', s['text'])
        utils.append({'type': 'conn', 'text': s['text'],
                      'dia': int(m.group(1)) if m else None,
                      'station': stations[best]['no'],
                      'off': round(off, 1), 'level': lv})
    # call-out labels (air valve, washout, bridge) printed above the plot:
    # one per mast, the longest / most specific name wins
    labels = {}
    for s in sp:
        if s['x0'] > 1000: continue
        if not re.search(r'(?i)(air ?valve|airvalve|wash ?out|washout|railway|flyover|bridge)', s['text']):
            continue
        if NUM.match(s['text']) or DIA.match(s['text']): continue
        best = min(range(len(stations)), key=lambda i: abs(stations[i]['x'] - s['x0']))
        key = stations[best]['no']
        cur = labels.get(key)
        if cur is None or len(s['text']) > len(cur['text']):
            labels[key] = {'type': 'label', 'text': s['text'], 'dia': None,
                           'station': key, 'off': 0.0, 'level': None}
    utils.extend(labels.values())

    # dedupe identical utilities
    seen = set(); uu = []
    for u in utils:
        k = (u['type'], u['text'], u['station'], round(u['off'], 0), u['level'])
        if k in seen: continue
        seen.add(k); uu.append(u)

    out[sn] = {
        'sheet': sn,
        'w': page.rect.width, 'h': page.rect.height,
        'ptPerM': round(ptPerM, 3),
        'axisA': round(a, 3), 'axisB': round(b, 4),
        'levelMin': min(v for v, _ in axis), 'levelMax': max(v for v, _ in axis),
        'plot': [round(plotX0, 1), round(plotTop, 1), round(plotX1, 1), round(plotBot, 1)],
        'tableTop': round(tblTop, 1),
        'labelY': {k: round(lab[k]['y0'], 1) for k in lab},
        'bandY': {k: v[1] for k, v in B.items()},
        'pxPerM': round(pxm or 2.835, 3),
        'stations': stations,
        'utils': uu,
    }
    print('sheet %d  axis %.0f..%.0f  ptPerM %.2f  px/m %.2f  utils %d' %
          (sn, out[sn]['levelMin'], out[sn]['levelMax'], ptPerM, pxm or 2.835, len(uu)))
    print('   ', [(r['no'], r['gl'], r['inv'], r['len'], r['dia']) for r in stations])
    print('   ', [(u['type'], u['text'], u['station'], u['off'], u['level']) for u in uu])

js = ("/* Seed data read from the NEW source drawings (rev 2, 26/11/2026).\n"
      "   Per sheet: level axis, plot box, table band, stations, utilities. */\n")
js += 'window.PROFILE_SEED=' + json.dumps(out, separators=(',', ':')) + ';\n'
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, 'w').write(js)
print('wrote', OUT, round(len(js) / 1024.0, 1), 'kB')
