#!/usr/bin/env python3
# tools/strips.py — the view lists for the day-cycle strips and the motion clips, and the sheets that assemble their frames.
#
#   python3 tools/strips.py day winter|summer       -> lookdev/tmp/day_<season>.json   24 views, one per hour, the lake shot at t = 6 s
#   python3 tools/strips.py clip calm|breezy|storm   -> lookdev/tmp/clip_<name>.json    18 views, 1/6 s apart, one still camera
#   python3 tools/strips.py day_sheet <season> <dir> -> lookdev/day/<season>_strip.png
#   python3 tools/strips.py clip_sheet <name> <dir>  -> lookdev/clips/<name>_sheet.png
#   python3 tools/strips.py video <name> <dir>       -> lookdev/clips/<name>.mp4 (6 frames per second, 3 s)
#
# The frames are rendered by tools/multi.mjs, for example
#   LIVE=1 node tools/multi.mjs --size 640x360 --warm 2 --timeout 900 --views lookdev/tmp/day_winter.json --outdir lookdev/day/winter
import json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = os.path.join(ROOT, 'lookdev', 'tmp')

CLIP_CAMERA = [-3.0, 3.4, 36.0]      # on the water, looking at the shore, the yard, the cabin and the trees around it
CLIP_LOOK = [-4.0, 3.2, 14.0]
CLIP_FOV = 50
CLIP_FRAMES = 18                    # 3 s at 6 frames per second
CLIP_STEP = 5                       # simulation steps of 1/30 s between two frames
CLIP_WIND = {'calm': ('clear', 2.2), 'breezy': ('clear', 7.0), 'storm': ('storm', 13.0)}

def day(season):
    views = [{'name': f'{season}_h{h:02d}', 'shot': 'lake', 't': 6, 'season': season, 'hour': h, 'wx': 'clear'} for h in range(24)]
    p = os.path.join(TMP, f'day_{season}.json')
    json.dump(views, open(p, 'w'), indent=1)
    print(p)

def clip(name):
    wx, wind = CLIP_WIND[name]
    views = []
    for i in range(CLIP_FRAMES):
        v = {'name': f'{name}_{i:02d}', 'camera': CLIP_CAMERA, 'look': CLIP_LOOK, 'fov': CLIP_FOV, 'warm': CLIP_STEP}
        if i == 0: v.update({'season': 'summer', 'hour': 15, 'wx': wx, 'wind': wind, 'settle': True})
        else: v['settle'] = False          # carry the simulation on from the previous frame
        views.append(v)
    p = os.path.join(TMP, f'clip_{name}.json')
    json.dump(views, open(p, 'w'), indent=1)
    print(p)

def font(size=12):
    try: return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)
    except Exception: return ImageFont.load_default()

def sheet(out, cols, labels, files, scale=0.5):
    ims = [Image.open(f).convert('RGB') for f in files]
    w, h = ims[0].size
    tw, th = int(w * scale), int(h * scale)
    rows = (len(ims) + cols - 1) // cols
    pad, cap = 6, 18
    canvas = Image.new('RGB', (cols * (tw + pad) + pad, rows * (th + cap + pad) + pad), (18, 18, 20))
    d = ImageDraw.Draw(canvas)
    for i, (im, lab) in enumerate(zip(ims, labels)):
        x = pad + (i % cols) * (tw + pad); y = pad + (i // cols) * (th + cap + pad)
        canvas.paste(im.resize((tw, th), Image.LANCZOS), (x, y))
        d.text((x + 2, y + th + 2), lab, fill=(220, 220, 220), font=font())
    os.makedirs(os.path.dirname(out), exist_ok=True)
    canvas.save(out)
    print(out)

def day_sheet(season, d):
    files = [os.path.join(d, f'{season}_h{h:02d}.png') for h in range(24)]
    sheet(os.path.join(ROOT, 'lookdev', 'day', f'{season}_strip.png'), 6, [f'{h:02d}:00' for h in range(24)], files, 0.5)

def clip_sheet(name, d):
    idx = [0, 3, 6, 9, 12, 15, 17]
    files = [os.path.join(d, f'{name}_{i:02d}.png') for i in idx]
    sheet(os.path.join(ROOT, 'lookdev', 'clips', f'{name}_sheet.png'), 4, [f'{i / 6:.2f} s' for i in idx], files, 0.5)

def video(name, d):
    out = os.path.join(ROOT, 'lookdev', 'clips', f'{name}.mp4')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', '6', '-i', os.path.join(d, f'{name}_%02d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', out], check=True)
    print(out)

if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'day': day(sys.argv[2])
    elif cmd == 'clip': clip(sys.argv[2])
    elif cmd == 'day_sheet': day_sheet(sys.argv[2], sys.argv[3])
    elif cmd == 'clip_sheet': clip_sheet(sys.argv[2], sys.argv[3])
    elif cmd == 'video': video(sys.argv[2], sys.argv[3])
    else: sys.exit('unknown command ' + cmd)
