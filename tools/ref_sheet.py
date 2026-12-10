#!/usr/bin/env python3
# tools/ref_sheet.py - the reference photos of the look-dev add-on next to the frames they were compared with.
#
#   python3 tools/ref_sheet.py        -> lookdev/refs/index.html (photos beside frames), lookdev/refs/sheet.png (montage),
#                                        lookdev/refs/README.md (every photo with author, licence and source page)
#
# The photos are only used for comparison; none of them is shipped in the site. A frame that has not been rendered yet is
# listed as missing, so the sheet can be built at any time and rebuilt when a pass or the turntable is finished.
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
L = os.path.join(ROOT, 'lookdev')
REFS = os.path.join(L, 'refs')
PASSES = ['pass-final', 'pass-03', 'pass-02', 'pass-01']      # pass-final holds the latest version of every frame


def font(size=12):
    try:
        return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)
    except Exception:
        return ImageFont.load_default()


def pass_frame(name):
    for p in PASSES:
        f = os.path.join(L, p, name + '.png')
        if os.path.exists(f):
            return os.path.relpath(f, REFS).replace(os.sep, '/'), p
    return None, None


def turn(species, name):
    for d in ('turntable', 'turntable-test'):
        f = os.path.join(L, d, species, name + '.png')
        if os.path.exists(f):
            return os.path.relpath(f, REFS).replace(os.sep, '/'), d
    return None, None


def tree(species, seasons):
    out = [('noon15_k0_eye', 'noon, sun side, 15 m'), ('golden15_b0', 'golden hour, backlit'), ('noon3_eye', 'noon, 3 m'), ('noon60_eye', 'noon, 60 m')]
    for s in seasons:
        out.append(('season_' + s + '_front', s + ', front-lit'))
    return [('turn:' + species + ':' + n, c) for n, c in out]


PAIRS = {
    'fir': tree('fir', ['summer', 'winter']),
    'spruce': tree('spruce', ['summer', 'winter']),
    'pine': tree('pine', ['summer', 'winter']),
    'aspen': tree('aspen', ['summer', 'autumn', 'winter']),
    'birch': tree('birch', ['summer', 'autumn', 'winter']),
    'maple': tree('maple', ['summer', 'autumn', 'winter']),
    'serviceberry': tree('serviceberry', ['summer', 'autumn']),
    'cabin': [('pass:f01_lake_winter_1630', 'the hero frame'), ('pass:f02_lake_summer_1100', 'summer, 11:00'), ('pass:f05_lake_winter_2100', 'night, neon and fire')],
    'frozenlake': [('pass:f01_lake_winter_1630', 'the hero frame'), ('pass:x08_snow_noon_lake', 'winter noon'), ('pass:f06_lake_winter_storm', 'blizzard')],
    'summerlake': [('pass:f02_lake_summer_1100', 'summer, 11:00'), ('pass:f07_water_summer_1930', 'waterline, 19:30'), ('pass:f04_lake_spring_1800_rain', 'spring rain')],
    'wetdeck': [('pass:f08_porch_winter_1700_snow', 'porch, light snow'), ('pass:f04_lake_spring_1800_rain', 'spring rain')],
}
ORDER = ['fir', 'spruce', 'pine', 'aspen', 'birch', 'maple', 'serviceberry', 'cabin', 'frozenlake', 'summerlake', 'wetdeck']


def resolve(spec):
    kind, _, rest = spec.partition(':')
    if kind == 'turn':
        sp, _, n = rest.partition(':')
        return turn(sp, n)
    return pass_frame(rest)


def main():
    cands = json.load(open(os.path.join(REFS, 'candidates.json')))
    by = {}
    for e in cands:
        by.setdefault(e['key'], []).append(e)
    html = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Zhod Christmas Bunker - reference photos beside the frames</title>',
            '<style>body{background:#141416;color:#e8e2d4;font:14px/1.45 Inter,system-ui,sans-serif;margin:24px}h1{font:600 22px Fraunces,Georgia,serif}h2{font:600 17px Fraunces,Georgia,serif;margin:30px 0 8px}',
            '.row{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;margin:0 0 10px}.row img{width:100%;display:block;border-radius:6px;background:#000}',
            '.cap{color:#bdb6a6;font-size:12px;margin:3px 0 0}.ref{border:1px solid #5a4a2a}.miss{color:#8a8474;font-size:12px;padding:8px;border:1px dashed #444;border-radius:6px}</style></head><body>',
            '<h1>Reference photos beside the frames</h1>',
            '<p>Real photographs the look was compared against. They are shown for comparison only; none is shipped in the site. '
            'Every photo is linked to its source page, with author and licence in <a href="README.md">README.md</a>.</p>']
    montage = []
    for key in ORDER:
        refs = [e for e in by.get(key, []) if os.path.exists(os.path.join(REFS, e.get('file', '')))]
        if not refs:
            continue
        html.append('<h2>' + key + '</h2>')
        for e in refs:
            html.append('<div class="row"><div><img class="ref" loading="lazy" src="' + e['file'] + '" alt="' + e['title'] + '"><p class="cap">' + e['title'] + ' - ' + e.get('author', '') + ', ' + e.get('licence', '') +
                        ' - <a href="' + e['page'] + '">source</a></p></div>')
            for spec, cap in PAIRS.get(key, []):
                rel, src = resolve(spec)
                if rel:
                    html.append('<div><img loading="lazy" src="' + rel + '" alt="' + cap + '"><p class="cap">' + cap + ' (' + src + ')</p></div>')
                else:
                    html.append('<div class="miss">' + cap + ': not rendered yet</div>')
            html.append('</div>')
            montage.append((e['file'], e['key'] + ' reference'))
            for spec, cap in PAIRS.get(key, []):
                rel, src = resolve(spec)
                if rel:
                    montage.append((rel, key + ': ' + cap))
    html.append('</body></html>')
    open(os.path.join(REFS, 'index.html'), 'w').write('\n'.join(html))
    # the montage: reference and frames in one row per reference photo
    tw, th, pad, cap, cols = 320, 180, 6, 16, 5
    rows = (len(montage) + cols - 1) // cols
    canvas = Image.new('RGB', (cols * (tw + pad) + pad, rows * (th + cap + pad) + pad), (18, 18, 20))
    d = ImageDraw.Draw(canvas)
    for i, (rel, label) in enumerate(montage):
        try:
            im = Image.open(os.path.join(REFS, rel)).convert('RGB')
        except Exception:
            continue
        im.thumbnail((tw, th), Image.LANCZOS)
        x, y = pad + (i % cols) * (tw + pad), pad + (i // cols) * (th + cap + pad)
        canvas.paste(im, (x + (tw - im.width) // 2, y + (th - im.height) // 2))
        d.text((x + 2, y + th + 2), label[:52], fill=(220, 220, 220), font=font())
    canvas.save(os.path.join(REFS, 'sheet.jpg'), quality=88)
    # the licence list
    md = ['# Reference photos', '',
          'Real photographs the look was compared against (look-dev add-on: "find real photos to compare against ... put them next to your frames").',
          'They are used for comparison only: none of them is shipped in the site, and no pixel of them is used in a texture or a shader.',
          'All of them come from Wikimedia Commons; the licence and the author are taken from each file page. `index.html` shows every photo beside the frames it was compared with.', '',
          '| key | file | title | author | licence | source |', '|---|---|---|---|---|---|']
    for e in cands:
        md.append('| ' + e['key'] + ' | ' + e.get('file', '') + ' | ' + e['title'] + ' | ' + e.get('author', '') + ' | ' + e.get('licence', '') + ' | ' + e['page'] + ' |')
    md += ['', 'The thumbnails are the 960 px versions served by Wikimedia Commons.', '']
    open(os.path.join(REFS, 'README.md'), 'w').write('\n'.join(md))
    print(os.path.join(REFS, 'index.html'), len(montage), 'images in the montage')


if __name__ == '__main__':
    main()
