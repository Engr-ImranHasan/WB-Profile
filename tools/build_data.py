import json, re, os

# ---------------------------------------------------------------
# 2) turns tools/out/drawing.json into js/data.js (title block fields,
#    revision schedule grid, editable text keys)
#    usage:  python3 tools/build_data.py tools/out/drawing.json .
# ---------------------------------------------------------------
import sys, os, json, re
SRC = sys.argv[1] if len(sys.argv) > 1 else 'tools/out/drawing.json'
OUT = sys.argv[2] if len(sys.argv) > 2 else '.'
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
D = json.load(open(SRC))
os.makedirs(OUT + '/js', exist_ok=True)

pages = D['pages']


def sheet_no(p):
    for t in p['text']:
        m = re.match(r'Profile of Trunk Main \((\d+)\)', t[6])
        if m:
            return int(m.group(1))
    return None


def near(v, target, tol=2.5):
    return abs(v - target) <= tol


FIELD_DEFS = [
    ('contractTitle',   [60.1, 74.3, 88.7], 14.2, 1005),
    ('contractNumber',  [124.2],            12.0, 1005),
    ('employer',        [195.3, 209.5],     14.2, 1005),
    ('engineer',        [275.0],            12.0, 1005),
    ('contractor',      [344.7],            12.0, 1005),
    ('drawingTitle',    [384.3, 399.0],     14.7, 1005),
    ('drawingNumber',   [434.3],            12.0, 1005),
    ('designedName',    [613.6],            12.0, 1040),
    ('designedRole',    [624.2],            12.0, 1040),
    ('checkedName',     [641.7],            12.0, 1040),
    ('agreedName',      [670.1],            12.0, 1040),
    ('submittedName',   [698.2],            12.0, 1040),
    ('stage',           [753.4],            12.0, 1040),
    ('speciality',      [767.7],            12.0, 1040),
    ('scale',           [781.2],            12.0, 1040),
    ('date',            [795.7],            12.0, 1040),
    ('revision',        [809.4],            12.0, 1040),
]
SKIP_LABELS = {'DESIGNED', 'CHECKED', 'AGREED', 'SUBMITTED', 'APPROVED',
               'STAGE', 'SPECIALITY', 'SCALE', 'DATE', 'REVISION', 'BY'}

SCHED_TOP = 485.1
SCHED_ROW_H = 19.25
SCHED_BOTTOM = 582.1
SCHED_X0, SCHED_X1 = 1005.1, 1162.1
SCHED_XREV, SCHED_XDESC = 1043.6, 1115.5
SCHED_CX = {'rev': 1024.3, 'desc': 1079.5, 'date': 1138.7}

out_pages = []
for p in pages:
    sn = sheet_no(p)
    texts = p['text']
    keys = [None] * len(texts)
    fields = {}
    if sn is not None:
        for key, ys, ls, minx in FIELD_DEFS:
            for slot, y in enumerate(ys):
                best = None
                for i, t in enumerate(texts):
                    if keys[i] is not None:
                        continue
                    if t[0] >= minx and near(t[1], y) and t[6].strip() not in SKIP_LABELS:
                        best = i
                        break
                if best is not None:
                    keys[best] = '%s#%d' % (key, slot)
            fields[key] = {'ys': ys, 'ls': ls,
                           'x': [texts[i][0] for i, k in enumerate(keys) if k and k.startswith(key + '#')],
                           'cx': [round(texts[i][0] + texts[i][7] / 2.0, 2)
                                  for i, k in enumerate(keys) if k and k.startswith(key + '#')],
                           'size': [texts[i][2] for i, k in enumerate(keys) if k and k.startswith(key + '#')],
                           'color': [texts[i][5] for i, k in enumerate(keys) if k and k.startswith(key + '#')]}

        # revision schedule rows
        rows = {}
        for i, t in enumerate(texts):
            if keys[i] is not None or t[0] < 1005 or not (SCHED_TOP - 1 < t[1] < 606):
                continue
            r = int(round((t[1] - 498.4) / SCHED_ROW_H))
            col = 'rev' if t[0] < SCHED_XREV else ('desc' if t[0] < SCHED_XDESC else 'date')
            rows.setdefault(r, {})[col] = i
        schedule = []
        for r in sorted(rows):
            row = {'y': round(498.4 + r * SCHED_ROW_H, 2), 'cells': {}}
            for col in ('rev', 'desc', 'date'):
                i = rows[r].get(col)
                if i is not None:
                    keys[i] = 'schedule#%d#%s' % (r, col)
                    row['cells'][col] = texts[i][6]
                else:
                    row['cells'][col] = ''
            schedule.append(row)
        fields['_schedule'] = {'top': SCHED_TOP, 'rowH': SCHED_ROW_H, 'bottom': SCHED_BOTTOM,
                               'x0': SCHED_X0, 'x1': SCHED_X1,
                               'xrev': SCHED_XREV, 'xdesc': SCHED_XDESC,
                               'cx': SCHED_CX, 'size': 8.28, 'color': '#000000',
                               'maxRows': int(round((SCHED_BOTTOM - SCHED_TOP) / SCHED_ROW_H)),
                               'rows': schedule}

    # cover page: expose its three texts as editable fields
    if sn is None:
        real = [(i, t) for i, t in enumerate(texts) if t[6].strip()]
        for slot, (i, t) in enumerate(real[:2]):
            keys[i] = 'coverTitle#%d' % slot
        if len(real) > 2:
            keys[real[2][0]] = 'coverDate#0'
        ys = [t[1] for i, t in real[:2]]
        fields['coverTitle'] = {'ys': ys, 'ls': (ys[1] - ys[0]) if len(ys) > 1 else 150,
                                'x': [t[0] for i, t in real[:2]],
                                'cx': [round(t[0] + t[7] / 2.0, 2) for i, t in real[:2]],
                                'size': [t[2] for i, t in real[:2]],
                                'color': [t[5] for i, t in real[:2]]}
        if len(real) > 2:
            i, t = real[2]
            fields['coverDate'] = {'ys': [t[1]], 'ls': 12, 'x': [t[0]],
                                   'cx': [round(t[0] + t[7] / 2.0, 2)],
                                   'size': [t[2]], 'color': [t[5]]}

    texts_out = []
    for i, t in enumerate(texts):
        texts_out.append({'i': i, 'x': t[0], 'y': t[1], 'size': t[2], 'rot': t[3], 'font': t[4],
                          'color': t[5], 'text': t[6], 'w': t[7],
                          'cx': round(t[0] + t[7] / 2.0, 2), 'key': keys[i]})

    # default values that came out of the pdf
    defaults = {}
    if True:
        bykey = {}
        for t in texts_out:
            if t['key'] and not t['key'].startswith('schedule#'):
                bykey[t['key']] = t['text']
        for key, ys, ls, minx in FIELD_DEFS:
            vals = [bykey.get('%s#%d' % (key, s), '') for s in range(len(ys))]
            while vals and vals[-1] == '':
                vals.pop()
            defaults[key] = vals
        if sn is None:
            ncov = len(fields.get('coverTitle', {}).get('ys', []))
            defaults['coverTitle'] = [bykey.get('coverTitle#%d' % i, '') for i in range(ncov)]
            defaults['coverDate'] = [bykey.get('coverDate#0', '')]

    out_pages.append({'n': p['n'], 'w': p['w'], 'h': p['h'], 'sheet': sn,
                      'draw': p['draw'], 'texts': texts_out, 'img': p['img'],
                      'fields': fields, 'defaults': defaults})

sheets = []
for idx, p in enumerate(out_pages):
    if p['sheet'] is None:
        sheets.append({'page': idx, 'num': 0, 'title': 'Cover', 'dwg': '',
                       'schedule': []})
        continue
    d = p['defaults']
    sheets.append({
        'page': idx,
        'num': p['sheet'],
        'dwg': d.get('drawingNumber', [''])[0] if d.get('drawingNumber') else '',
        'title': ' '.join(d.get('drawingTitle', [])),
        'schedule': [r['cells'] for r in p['fields']['_schedule']['rows']],
    })

for p in out_pages:
    pass

data = {'w': D['w'], 'h': D['h'], 'styles': D['styles'], 'fonts': D['fonts'],
        'images': D['images'], 'sheets': sheets, 'pages': out_pages}

js = '/* Auto-generated from the source PDFs (Profile of Trunk Main WB, rev 2, 26/11/2026). */\n'
js += 'window.PROFILE_DATA=' + json.dumps(data, separators=(',', ':')) + ';\n'
open(OUT + '/js/data.js', 'w').write(js)

print('size MB', round(len(js) / 1e6, 2))
for p in out_pages[:3]:
    print(p['n'], p['sheet'], p['defaults'])
print(sheets)
