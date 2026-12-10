#!/usr/bin/env python3
# tools/optimize_textures.py [source_dir] [dest_dir]
# Writes the scans the site ships from the Poly Haven 2k originals (tools/fetch_textures.mjs downloads those).
#   - the eight sets the loader never uses above 1024 px are resized to 1024 (Lanczos);
#   - JPEG quality: diffuse 93 (4:2:0), normal 95 (4:4:4; 97 for the snow relief), ARM 93 (4:4:4).
# 100.1 MB -> 34.5 MB. Measured on rendered frames (640x360, porch and dock, same code): mean difference 0.11 and 0.03 grey
# levels, largest single difference 8 of 255.
# Needs Pillow. Run it only from the originals: running it on its own output would compress a second time.
# Defaults: source lookdev/tmp/textures_orig, destination bunker/textures.
import os, sys, glob
from PIL import Image, ImageFile
ImageFile.MAXBLOCK = 2048 * 2048 * 4          # optimised progressive JPEG needs the whole scan in one buffer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'lookdev', 'tmp', 'textures_orig')
DST = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'bunker', 'textures')
HERO = {'logs', 'floor', 'deck', 'slate', 'stone'}
Q = {'diff': (93, 2), 'nor': (95, 0), 'arm': (93, 0)}

files = sorted(glob.glob(os.path.join(SRC, '*', '*.jpg')))
if not files:
    sys.exit('no scans found in ' + SRC)
for p in files:
    base = os.path.basename(p); s = base.split('_')[0]; kind = base.split('_')[1].split('.')[0]
    im = Image.open(p).convert('RGB')
    if s not in HERO: im = im.resize((1024, 1024), Image.LANCZOS)
    q, sub = (97, 0) if base == 'snow_nor.jpg' else Q[kind]
    out = os.path.join(DST, s, base)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    im.save(out, 'JPEG', quality=q, subsampling=sub, optimize=True, progressive=True)
    print(base.ljust(22), im.size[0], f'{os.path.getsize(p)/1048576:.2f} -> {os.path.getsize(out)/1048576:.2f} MB')
tot = sum(os.path.getsize(p) for p in glob.glob(os.path.join(DST, '*', '*.jpg')))
print('shipped total', round(tot / 1048576, 1), 'MB; files', len(glob.glob(os.path.join(DST, '*', '*.jpg'))))
