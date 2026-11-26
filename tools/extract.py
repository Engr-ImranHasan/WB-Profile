import pymupdf, json, os, base64

# ---------------------------------------------------------------
# 1) reads the source PDF and dumps pure vector/text data
#    usage:  python3 tools/extract.py "source.pdf" tools/out
# ---------------------------------------------------------------
import sys, pathlib
SRC = sys.argv[1] if len(sys.argv) > 1 else 'V4 Profile of Trunk Main WB Section 20260729.pdf'
OUTDIR = sys.argv[2] if len(sys.argv) > 2 else 'tools/out'
os.makedirs(OUTDIR, exist_ok=True)
doc = pymupdf.open(SRC)

def c3(c):
    if c is None:
        return None
    if isinstance(c, (int, float)):
        v = int(c)
        return '#%02x%02x%02x' % ((v >> 16) & 255, (v >> 8) & 255, v & 255)
    return '#%02x%02x%02x' % tuple(int(round(v * 255)) for v in c)

styles = []
def sid(st):
    if st not in styles:
        styles.append(st)
    return styles.index(st)

fonts = {}
def fid(name):
    if name not in fonts:
        fonts[name] = len(fonts)
    return fonts[name]

imgcache = {}   # xref -> data uri
pages = []
for pno, page in enumerate(doc):
    W, H = page.rect.width, page.rect.height
    imgs = []
    for im in page.get_images(full=True):
        xref = im[0]
        if xref not in imgcache:
            info = doc.extract_image(xref)
            ext = info['ext']
            mime = 'image/jpeg' if ext in ('jpg', 'jpeg') else 'image/' + ext
            imgcache[xref] = 'data:%s;base64,%s' % (mime, base64.b64encode(info['image']).decode())
        for r in page.get_image_rects(xref):
            imgs.append([round(r.x0, 1), round(r.y0, 1), round(r.width, 1), round(r.height, 1), xref])

    draws = []
    for dr in page.get_drawings():
        dash = dr.get('dashes')
        if dash in ('[] 0', '', '[]0'):
            dash = None
        st = sid([c3(dr.get('color')), c3(dr.get('fill')),
                  round(dr.get('width') or 0, 2),
                  dr['type'], bool(dr.get('closePath')), dash])
        items = []
        for it in dr['items']:
            k = it[0]
            if k == 'l':
                items.append([0, round(it[1].x, 1), round(it[1].y, 1), round(it[2].x, 1), round(it[2].y, 1)])
            elif k == 're':
                r = it[1]
                items.append([1, round(r.x0, 1), round(r.y0, 1), round(r.width, 1), round(r.height, 1)])
            elif k == 'qu':
                q = it[1]
                items.append([2] + [round(v, 1) for pt in (q.ul, q.ur, q.lr, q.ll) for v in (pt.x, pt.y)])
            elif k == 'c':
                items.append([3] + [round(v, 1) for pt in (it[1], it[2], it[3], it[4]) for v in (pt.x, pt.y)])
        if items:
            draws.append([st, items])

    texts = []
    for b in page.get_text('dict')['blocks']:
        if b['type'] != 0:
            continue
        for l in b['lines']:
            rot = -90 if l['dir'][1] < -0.5 else (90 if l['dir'][1] > 0.5 else 0)
            for s in l['spans']:
                t = s['text']
                if not t.strip():
                    continue
                ox, oy = s['origin']
                texts.append([round(ox, 2), round(oy, 2), round(s['size'], 2), rot,
                              fid(s['font']), c3(s['color']), t,
                              round(s['bbox'][2] - s['bbox'][0], 2)])

    pages.append({'n': pno + 1, 'w': round(W, 1), 'h': round(H, 1),
                  'draw': draws, 'text': texts, 'img': imgs})

image_map = {str(k): v for k, v in imgcache.items()}
data = {'w': pages[0]['w'], 'h': pages[0]['h'], 'styles': styles,
        'fonts': list(fonts.keys()), 'images': image_map, 'pages': pages}

out = os.path.join(OUTDIR, 'drawing.json')
json.dump(data, open(out, 'w'), separators=(',', ':'))
print('json size MB', round(os.path.getsize(out) / 1e6, 2))
print('styles', len(styles))
print('fonts', fonts, [c3(x) for x in ()])
for pg in pages:
    print(pg['n'], 'draws', len(pg['draw']), 'texts', len(pg['text']), 'imgs', len(pg['img']))
# report text colors / fonts used
import collections
cc = collections.Counter()
for pg in pages:
    for t in pg['text']:
        cc[(data['fonts'][t[4]], t[5])] += 1
print(cc)
print(collections.Counter(s[5] for s in styles), collections.Counter((s[2], s[3]) for s in styles))
