#!/usr/bin/env python3
# tools/contact_sheet.py — the contact sheet of the look-dev add-on: every frame of a pass next to the same frame of another pass,
# with the measured numbers under each pair, as an HTML page (and a PNG montage of the newer pass).
#
#   python3 tools/contact_sheet.py 01 00        -> lookdev/contact_01_00.html  and  lookdev/pass-01/sheet.png
#   python3 tools/contact_sheet.py 01           -> lookdev/contact_01.html      (one column, when there is no earlier pass)
#
# The frames are linked, not copied, so the page can be opened from the workspace root (python3 -m http.server).
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def font(size=12):
    try:
        return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)
    except Exception:
        return ImageFont.load_default()


def label(p):
    return 'the composite of the latest frames' if p == 'final' else 'pass ' + p


def load(passdir):
    p = os.path.join(ROOT, 'lookdev', 'pass-' + passdir, 'metrics.json')
    return json.load(open(p)) if os.path.exists(p) else {'frames': {}, 'pairs': {}}


def main(new, old=None):
    dn = os.path.join(ROOT, 'lookdev', 'pass-' + new)
    do = os.path.join(ROOT, 'lookdev', 'pass-' + old) if old else None
    mn, mo = load(new), load(old) if old else {'frames': {}}
    names = [f[:-4] for f in sorted(os.listdir(dn)) if f.endswith('.png') and not f.startswith('sheet')]
    rel = lambda d, n: os.path.relpath(os.path.join(d, n + '.png'), os.path.join(ROOT, 'lookdev')).replace(os.sep, '/')
    html = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Zhod Christmas Bunker - look-dev: ' + label(new) + (' against ' + label(old) if old else '') + '</title>',
            '<style>body{background:#141416;color:#e8e2d4;font:14px/1.45 Inter,system-ui,sans-serif;margin:24px}h1{font:600 22px Fraunces,Georgia,serif}',
            '.row{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0 0 22px}.row img{width:100%;display:block;border-radius:6px;background:#000}',
            '.cap{grid-column:1/-1;color:#bdb6a6;font-size:12px}.name{grid-column:1/-1;font-weight:600;margin-top:8px}',
            'table{border-collapse:collapse;font-size:12px;margin:0 0 30px}td,th{border:1px solid #333;padding:3px 8px;text-align:right}td:first-child,th:first-child{text-align:left}</style></head><body>',
            '<h1>Look-dev: ' + label(new) + (' next to ' + label(old) if old else '') + '</h1>',
            '<p>Every frame of ' + label(new) + (' is shown next to the same frame of ' + label(old) + '.' if old else '.') + ' The numbers are measured on the 8-bit frames by tools/metrics.py.</p>']
    for n in names:
        html.append('<div class="row"><div class="name">' + n + '</div>')
        for d, lab in ((do, label(old)) if old else (), (dn, label(new))):
            if d and os.path.exists(os.path.join(d, n + '.png')):
                html.append('<div><img loading="lazy" src="' + rel(d, n) + '" alt="' + n + ' ' + lab + '"><div class="cap">' + lab + '</div></div>')
            elif old:
                html.append('<div><div class="cap">' + lab + ': not rendered</div></div>')
        html.append('</div>')
    html.append('<h2>Numbers</h2><table><tr><th>frame</th><th>clip %</th><th>clip area %</th><th>crushed %</th><th>crushed, no sky %</th><th>mean %</th><th>mean sat</th><th>snow sun / shade</th><th>shadow stops</th><th>bright CCT</th><th>mean CCT</th><th>sky flat %</th></tr>')
    for n in names:
        for lab, m in ((label(old), mo['frames'].get(n)), (label(new), mn['frames'].get(n))):
            if not m:
                continue
            s = m.get('snow')
            html.append('<tr><td>' + n + ' (' + lab + ')</td><td>' + str(m['clipPct']) + '</td><td>' + str(m['clipAreaPct']) + '</td><td>' + str(m['crushedPct']) + '</td><td>' + str(m['crushedNonSkyPct']) + '</td><td>' + str(m['meanPct']) + '</td><td>' + str(m['meanSat']) + '</td><td>' + (str(s['sun']) + ' / ' + str(s['shade']) if s else '-') + '</td><td>' + str(m.get('shadowStops', '-')) + '</td><td>' + str(m.get('brightCCT', '-')) + '</td><td>' + str(m.get('meanCCT', '-')) + '</td><td>' + str(m['skyFlatPct']) + '</td></tr>')
    html.append('</table><h2>Pairs</h2><table><tr><th>check</th><th>mean abs</th><th>max abs</th><th>differing pixels %</th><th>mean luminance</th></tr>')
    for k, p in mn.get('pairs', {}).items():
        if p:
            html.append('<tr><td>' + k + '</td><td>' + str(p['meanAbs']) + '</td><td>' + str(p['maxAbs']) + '</td><td>' + str(p['diffPixelsPct']) + '</td><td>' + str(p['meanLumaA']) + ' to ' + str(p['meanLumaB']) + '</td></tr>')
    html.append('</table></body></html>')
    out = os.path.join(ROOT, 'lookdev', 'contact_' + new + ('_' + old if old else '') + '.html')
    open(out, 'w').write('\n'.join(html))
    print(out)
    # a PNG montage of the newer pass, four columns
    files = [os.path.join(dn, n + '.png') for n in names]
    ims = [Image.open(f).convert('RGB') for f in files]
    w, h = ims[0].size
    tw, th, pad, cap, cols = int(w * 0.5), int(h * 0.5), 6, 18, 4
    rows = (len(ims) + cols - 1) // cols
    canvas = Image.new('RGB', (cols * (tw + pad) + pad, rows * (th + cap + pad) + pad), (18, 18, 20))
    d = ImageDraw.Draw(canvas)
    for i, (im, n) in enumerate(zip(ims, names)):
        x, y = pad + (i % cols) * (tw + pad), pad + (i // cols) * (th + cap + pad)
        canvas.paste(im.resize((tw, th), Image.LANCZOS), (x, y))
        d.text((x + 2, y + th + 2), n, fill=(220, 220, 220), font=font())
    sp = os.path.join(dn, 'sheet.png')
    canvas.save(sp)
    print(sp)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
