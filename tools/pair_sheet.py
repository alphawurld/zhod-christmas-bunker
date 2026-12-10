#!/usr/bin/env python3
# tools/pair_sheet.py - the final contact sheet of the look-dev add-on as one image: every frame of the first pass next to the same
# frame of the last pass, with the measured numbers under each pair. (tools/contact_sheet.py writes the HTML version with the
# previous pass beside the newer one.)
#   python3 tools/pair_sheet.py 01 03        -> lookdev/contact_03_01.png
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def font(size=11):
    try:
        return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)
    except Exception:
        return ImageFont.load_default()


def label(p):
    return 'the composite of the latest frames' if p == 'final' else 'pass ' + p


def metrics(p):
    p = os.path.join(ROOT, 'lookdev', 'pass-' + p, 'metrics.json')
    return json.load(open(p))['frames'] if os.path.exists(p) else {}


def line(m):
    if not m:
        return 'no numbers'
    s = m.get('snow')
    t = 'clip {} %  crushed {} %  mean {} %'.format(m.get('clipPct'), m.get('crushedPct'), m.get('meanPct'))
    if s:
        t += '  snow sun {} shade {}'.format(s.get('sun'), s.get('shade') if s.get('shade') is not None else '-')
        if s.get('stops') is not None:
            t += ' ({} stops)'.format(s['stops'])
    return t


def main(first, last):
    df, dl = os.path.join(ROOT, 'lookdev', 'pass-' + first), os.path.join(ROOT, 'lookdev', 'pass-' + last)
    mf, ml = metrics(first), metrics(last)
    names = [f[:-4] for f in sorted(os.listdir(dl)) if f.endswith('.png') and not f.startswith('sheet')]
    tw, th, pad, cap, cols = 320, 180, 8, 34, 3
    cw = 2 * tw + 4
    rows = (len(names) + cols - 1) // cols
    W = cols * (cw + pad) + pad
    head = 46
    H = head + rows * (th + cap + pad) + pad
    canvas = Image.new('RGB', (W, H), (18, 18, 20))
    d = ImageDraw.Draw(canvas)
    d.text((pad, 8), 'Zhod Christmas Bunker - look-dev: ' + label(first) + ' (left) next to ' + label(last) + ' (right)', fill=(236, 228, 210), font=font(17))
    d.text((pad, 30), '640x360 frames rendered headlessly (Chromium, software renderer). Numbers are measured on the 8-bit frames by tools/metrics.py.', fill=(160, 154, 140), font=font(11))
    for i, n in enumerate(names):
        x = pad + (i % cols) * (cw + pad)
        y = head + (i // cols) * (th + cap + pad)
        for k, (dd, lab) in enumerate(((df, label(first)), (dl, label(last)))):
            f = os.path.join(dd, n + '.png')
            xx = x + k * (tw + 4)
            if os.path.exists(f):
                canvas.paste(Image.open(f).convert('RGB').resize((tw, th), Image.LANCZOS), (xx, y))
            else:
                d.rectangle([xx, y, xx + tw - 1, y + th - 1], outline=(70, 70, 74))
                d.text((xx + 8, y + 8), lab + ': not rendered', fill=(140, 136, 126), font=font())
        d.text((x, y + th + 2), n, fill=(232, 226, 212), font=font(11))
        d.text((x, y + th + 17), line(ml.get(n)), fill=(168, 162, 148), font=font(10))
    out = os.path.join(ROOT, 'lookdev', 'contact_' + last + '_' + first + '.png')
    canvas.save(out)
    print(out, canvas.size, len(names), 'frames')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
