#!/usr/bin/env python3
# tools/crop.py - crop and enlarge a region of a PNG so small details can be judged.
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
x, y, w, h = [float(v) for v in sys.argv[3:7]]
scale = float(sys.argv[7]) if len(sys.argv) > 7 else 2.0
im = Image.open(src).convert("RGB")
c = im.crop((int(x), int(y), int(x + w), int(y + h)))
c = c.resize((int(c.width * scale), int(c.height * scale)), Image.LANCZOS)
c.save(dst)
print(dst, c.size)
