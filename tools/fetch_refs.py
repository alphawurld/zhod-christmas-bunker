#!/usr/bin/env python3
# tools/fetch_refs.py — look-dev reference photos (the look add-on asks for real photos next to the frames).
#
#   python3 tools/fetch_refs.py            -> lookdev/refs/<key>_<n>.jpg, lookdev/refs/candidates.json, lookdev/refs/candidates.jpg
#   python3 tools/fetch_refs.py pick       -> lookdev/refs/picked.json (the chosen photo per subject, edited by hand)
#
# The photos come from Wikimedia Commons through its API. They are used only to judge the look; nothing in bunker/ uses them.
# Each candidate's title, author and licence are written to candidates.json, and the chosen ones are credited in
# lookdev/refs/README.md.
import json, os, re, subprocess, sys, time, urllib.parse
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'lookdev', 'refs')
UA = 'zhod-christmas-bunker lookdev reference fetch'

SUBJECTS = [
    ('fir', 'Abies balsamea tree', 'Abies balsamea'),
    ('spruce', 'Picea glauca tree', 'Picea glauca'),
    ('pine', 'Pinus strobus tree', 'Pinus strobus'),
    ('maple', 'Acer saccharum autumn', 'Acer saccharum'),
    ('birch', 'Betula papyrifera', 'Betula papyrifera'),
    ('aspen', 'Populus tremuloides', 'Populus tremuloides'),
    ('serviceberry', 'Amelanchier blossom', 'Amelanchier'),
    ('cabin', 'log cabin interior fireplace', 'fireplace'),
    ('frozenlake', 'frozen lake dusk', 'lake'),
    ('summerlake', 'lake golden hour summer', 'lake'),
    ('wetporch', 'wet wooden porch rain', 'porch'),
]
BAD = re.compile(r'map|drawing|illustrat|herbarium|stamp|coin|diagram|chart|logo|flag|seal|engraving|plate|specimen|scan|cover|poster', re.I)
GOOD_LIC = re.compile(r'^(cc0|public domain|cc by|cc-by|pd)', re.I)


def api(params):
    url = 'https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode(params)
    for i in range(4):
        r = subprocess.run(['curl', '-s', '-m', '40', '-A', UA, url], capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip().startswith('{'):
            try:
                return json.loads(r.stdout)
            except Exception:
                pass
        time.sleep(1.5 * (i + 1))
    return {}


def strip_html(s):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', str(s or ''))).strip()


def candidates(key, query, must):
    j = api({'action': 'query', 'format': 'json', 'generator': 'search', 'gsrsearch': query, 'gsrnamespace': 6, 'gsrlimit': 30,
             'prop': 'imageinfo', 'iiprop': 'url|extmetadata|size', 'iiurlwidth': 900})
    pages = ((j.get('query') or {}).get('pages') or {})
    rows = []
    for p in pages.values():
        title = p.get('title', '')
        ii = (p.get('imageinfo') or [{}])[0]
        em = ii.get('extmetadata') or {}
        lic = (em.get('LicenseShortName') or {}).get('value', '')
        if not re.search(r'\.(jpe?g|png)$', title, re.I):
            continue
        if BAD.search(title):
            continue
        if not GOOD_LIC.search(lic):
            continue
        w, h = ii.get('width', 0), ii.get('height', 0)
        if w < 700 or h < 500:
            continue
        rows.append({'key': key, 'title': title, 'licence': lic, 'author': strip_html((em.get('Artist') or {}).get('value', ''))[:120],
                     'page': ii.get('descriptionurl', ''), 'thumb': ii.get('thumburl', ''), 'w': w, 'h': h,
                     'score': (2 if must.lower() in title.lower() else 0) + (1 if 0.6 < w / max(h, 1) < 1.9 else 0) + min(1.0, w / 4000.0)})
    rows.sort(key=lambda r: -r['score'])
    return rows[:3]


def download(row, path):
    for i in range(3):
        r = subprocess.run(['curl', '-s', '-L', '-m', '90', '-A', UA, '-o', path, row['thumb']], capture_output=True)
        if r.returncode == 0 and os.path.exists(path) and os.path.getsize(path) > 8000:
            try:
                Image.open(path).verify()
                return True
            except Exception:
                pass
        time.sleep(2 * (i + 1))
    return False


def font(size=12):
    try:
        return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)
    except Exception:
        return ImageFont.load_default()


def sheet(rows):
    cols, tw, th, pad, cap = 4, 300, 225, 6, 30
    n = len(rows)
    rws = (n + cols - 1) // cols
    canvas = Image.new('RGB', (cols * (tw + pad) + pad, rws * (th + cap + pad) + pad), (18, 18, 20))
    d = ImageDraw.Draw(canvas)
    for i, row in enumerate(rows):
        p = os.path.join(OUT, row['file'])
        if not os.path.exists(p):
            continue
        im = Image.open(p).convert('RGB')
        im.thumbnail((tw, th), Image.LANCZOS)
        x, y = pad + (i % cols) * (tw + pad), pad + (i // cols) * (th + cap + pad)
        canvas.paste(im, (x + (tw - im.width) // 2, y + (th - im.height) // 2))
        d.text((x + 2, y + th + 2), row['file'], fill=(230, 230, 230), font=font())
        d.text((x + 2, y + th + 16), (row['licence'] + ' ' + row['author'])[:48], fill=(170, 170, 170), font=font(10))
    out = os.path.join(OUT, 'candidates.jpg')
    canvas.save(out, quality=88)
    print(out)


def main():
    os.makedirs(OUT, exist_ok=True)
    if sys.argv[1:] and sys.argv[1] == 'pick':
        cands = json.load(open(os.path.join(OUT, 'candidates.json')))
        picked = {}
        for row in cands:
            if row.get('pick'):
                picked[row['key']] = row
        json.dump(picked, open(os.path.join(OUT, 'picked.json'), 'w'), indent=1)
        print('picked', sorted(picked))
        return
    allrows = []
    for key, query, must in SUBJECTS:
        rows = candidates(key, query, must)
        for i, row in enumerate(rows):
            row['file'] = '{}_{}.jpg'.format(key, i)
            p = os.path.join(OUT, row['file'])
            if not os.path.exists(p):
                ok = download(row, p)
                time.sleep(0.6)
                if not ok:
                    print('failed', row['title'])
                    continue
            allrows.append(row)
        print(key, len(rows), 'candidates')
    json.dump(allrows, open(os.path.join(OUT, 'candidates.json'), 'w'), indent=1)
    sheet(allrows)


if __name__ == '__main__':
    main()
