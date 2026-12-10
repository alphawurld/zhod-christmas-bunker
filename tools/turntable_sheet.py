#!/usr/bin/env python3
# tools/turntable_sheet.py — contact sheets of the tree turntable frames in lookdev/turntable/<species>/, and the measured
# difference between the two sides of the impostor switch (lookdev/turntable/swap.json).
#
#   python3 tools/turntable_sheet.py [root]          (root defaults to lookdev/turntable)
#
# Per species three sheets of 400x225 thumbnails, four columns:
#   <species>_dirs.png   the 8 directions at 15 m, noon
#   <species>_dist.png   the 8 directions at 3 m and at 60 m, noon
#   <species>_light.png  golden hour (4 directions), the seasons (front and back), the impostor swap pair
# and group.png for the mixed group. Missing frames are left out, so the sheets can be built while a render is still running.
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

KINDS = ['eye', 'below', 'eye', 'above', 'eye', 'below', 'eye', 'above']
TW, TH, COLS = 400, 225, 4


def font(size=11):
    try:
        return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)
    except Exception:
        return ImageFont.load_default()


def thumb(path, label):
    im = Image.open(path).convert('RGB').resize((TW, TH), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 8 + 7 * len(label), 14), fill=(0, 0, 0))
    d.text((3, 1), label, fill=(255, 255, 0), font=font())
    return im


def sheet(out, items):
    items = [(p, l) for p, l in items if os.path.exists(p)]
    if not items:
        return
    rows = (len(items) + COLS - 1) // COLS
    canvas = Image.new('RGB', (COLS * TW, rows * TH), (20, 20, 20))
    for i, (p, l) in enumerate(items):
        canvas.paste(thumb(p, l), ((i % COLS) * TW, (i // COLS) * TH))
    canvas.save(out)
    print(out, len(items), 'frames')


def swap(d):
    """The same tree half a metre inside and half a metre outside the impostor switch, same pixels: how different is it?"""
    a, b = os.path.join(d, 'swap_near.png'), os.path.join(d, 'swap_far.png')
    if not (os.path.exists(a) and os.path.exists(b)):
        return None
    A = np.asarray(Image.open(a).convert('RGB')).astype(np.int16)
    B = np.asarray(Image.open(b).convert('RGB')).astype(np.int16)
    h, w = A.shape[:2]
    diff = np.abs(A - B).max(axis=2)
    roi = diff[int(0.08 * h):int(0.92 * h), int(0.30 * w):int(0.70 * w)]        # the tree
    bg = np.concatenate([diff[:, :int(0.18 * w)].ravel(), diff[:, int(0.82 * w):].ravel()])   # sky and ground beside it
    return {
        'roiMeanAbs': round(float(roi.mean()), 3), 'roiP95': int(np.percentile(roi, 95)),
        'roiOver16Pct': round(100 * float((roi > 16).mean()), 3), 'roiOver40Pct': round(100 * float((roi > 40).mean()), 3),
        'bgMeanAbs': round(float(bg.mean()), 3), 'bgP95': int(np.percentile(bg, 95)),
        'meanLumaNear': round(float((0.2126 * A[..., 0] + 0.7152 * A[..., 1] + 0.0722 * A[..., 2]).mean()), 2),
        'meanLumaFar': round(float((0.2126 * B[..., 0] + 0.7152 * B[..., 1] + 0.0722 * B[..., 2]).mean()), 2),
    }


def main(root):
    swaps = {}
    for sp in sorted(os.listdir(root)):
        d = os.path.join(root, sp)
        if not os.path.isdir(d):
            continue
        if sp == 'group':
            items = [(os.path.join(d, f), f[:-4]) for f in sorted(os.listdir(d)) if f.endswith('.png')]
            sheet(os.path.join(root, 'group.png'), items)
            continue
        P = lambda n: os.path.join(d, n + '.png')
        dirs = [(P('noon15_k%d_%s' % (k, KINDS[k])), '15 m k%d %s' % (k, KINDS[k])) for k in range(8)]
        sheet(os.path.join(root, sp + '_dirs.png'), dirs)
        dist = [(P('noon3_eye'), '3 m k0 eye')] + [(P('noon3_k%d_%s' % (k, KINDS[k])), '3 m k%d %s' % (k, KINDS[k])) for k in range(1, 8)]
        dist += [(P('noon60_eye'), '60 m k0 eye')] + [(P('noon60_k%d_%s' % (k, KINDS[k])), '60 m k%d %s' % (k, KINDS[k])) for k in range(1, 8)]
        sheet(os.path.join(root, sp + '_dist.png'), dist)
        light = [(P('golden15_b%d' % i), 'golden b%d' % i) for i in range(4)]
        seasons = sorted(f[:-4] for f in os.listdir(d) if f.startswith('season_'))
        light += [(P(s), s.replace('season_', '')) for s in seasons]
        light += [(P('swap_near'), 'before the switch'), (P('swap_far'), 'after the switch')]
        sheet(os.path.join(root, sp + '_light.png'), light)
        s = swap(d)
        if s:
            swaps[sp] = s
    if swaps:
        json.dump(swaps, open(os.path.join(root, 'swap.json'), 'w'), indent=1)
        for sp, s in swaps.items():
            print('impostor swap', sp, s)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'lookdev/turntable')
