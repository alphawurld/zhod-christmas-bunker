#!/usr/bin/env python3
# tools/metrics.py — the numeric checks of the look-dev add-on, measured on the rendered frames (8-bit display values, after the
# whole post-processing chain) and written to <pass>/metrics.json and <pass>/metrics.md.
#
#   python3 tools/metrics.py lookdev/pass-03
#
# Per frame: clipping, crushed blacks, mean brightness, saturation, snow in sun and in shade, daylight shadow contrast, the colour
# temperature of the brightest light, sky banding, and the shadow probe where a frame was rendered with probe: true.
# Pairs: exposure steadiness (x03_steady_a/b), determinism with the wind off (x04_det_a against its own re-render and against
# x04_det_b one second later), sun shafts on and off (x09_shafts_golden_on/off, x10_shafts_mist_on/off; x01 and x02 in pass 03).
#
# What is measured, and what is not:
#   * Clipping counts pixels with any channel at 255. The add-on does not count the sun, flames, bulbs, neon and tiny glints, so a
#     second figure counts only clipped pixels whose 3x3 neighbourhood is clipped as well (an area, not a point).
#   * Crushed blacks count pixels with every channel under 4. The night sky is not counted: it is found as the dark, flat region
#     that is connected to the top edge of the frame.
#   * Snow in sun and in shade: with the shadow probe, the display values of the snow pixels the sun falls on, split into those in
#     cast shadow (more than half of their direct light removed) and those in the sun. Without a probe, the 90th and the 15th
#     percentile of the luminance of the bright, nearly neutral pixels of an outdoor winter frame: a percentile split, not a mask
#     of lit and shaded snow, so on a frame whose snow is all in sun the shade figure is sunlit snow too.
#   * Daylight shadow contrast: with the shadow probe, log2 of the unshadowed over the shadowed linear radiance of the same pixel
#     (read from the HDR scene buffer, before exposure and the tone curve), median over the pixels that are in cast shadow and
#     face the sun; "retain" is the share of each channel's sunlit light that is left in shadow (blue > red: tinted by the sky).
#     Without a probe, log2 of the 95th over the 20th luminance percentile of the display frame: an estimate, not a measurement.
#   * Colour temperature is McCamy's approximation from the mean linear RGB of the brightest 8 % of the unclipped pixels (the light
#     that falls on the brightest surfaces) and of the whole frame.
#   * Banding is the share of horizontally adjacent, identical pixel pairs in the top quarter of the frame, and the number of
#     distinct luminance levels there.
import json, math, os, sys
import numpy as np
from PIL import Image


def srgb_to_lin(c):
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def cct(lin):
    r, g, b = [float(v) for v in lin]
    X = 0.4124 * r + 0.3576 * g + 0.1805 * b
    Y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    Z = 0.0193 * r + 0.1192 * g + 0.9505 * b
    if X + Y + Z <= 0 or Y <= 0:
        return None
    x, y = X / (X + Y + Z), Y / (X + Y + Z)
    if abs(0.1858 - y) < 1e-6:
        return None
    n = (x - 0.3320) / (0.1858 - y)
    return round(449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33)


def sky_mask(im):
    # the dark, flat region connected to the top edge, found on a quarter-size copy
    ds = 4
    small = im[::ds, ::ds]
    smx = small.max(axis=2)
    flat = np.abs(np.diff(small, axis=1)).max(axis=2) < 3
    mask = (smx[:, :-1] < 40) & flat
    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    stack = [(0, x) for x in range(w) if mask[0, x]]
    for x in range(w):
        if mask[0, x]:
            seen[0, x] = True
    while stack:
        y, x = stack.pop()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            yy, xx = y + dy, x + dx
            if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not seen[yy, xx]:
                seen[yy, xx] = True
                stack.append((yy, xx))
    full = np.repeat(np.repeat(seen, ds, axis=0), ds, axis=1)
    out = np.zeros(im.shape[:2], dtype=bool)
    hh, ww = full.shape
    out[:min(hh, im.shape[0]), :min(ww, im.shape[1])] = full[:im.shape[0], :im.shape[1]]
    return out


def frame(png, side):
    im = np.asarray(Image.open(png).convert('RGB')).astype(np.float32)
    h, w, _ = im.shape
    n = w * h
    mx, mn = im.max(axis=2), im.min(axis=2)
    luma = 0.2126 * im[..., 0] + 0.7152 * im[..., 1] + 0.0722 * im[..., 2]
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1), 0)
    clip = mx >= 255
    crushed = mx < 4
    c = clip.astype(np.uint8)
    solid = c.copy()
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            solid = solid & np.roll(np.roll(c, dy, axis=0), dx, axis=1)
    sky = sky_mask(im)
    st = (side or {}).get('state') or {}
    clim = st.get('climate') or {}
    m = {
        'size': [w, h],
        'clipPct': round(100 * float(clip.mean()), 3),
        'clipAreaPct': round(100 * float(solid.mean()), 3),
        'crushedPct': round(100 * float(crushed.mean()), 3),
        'crushedNonSkyPct': round(100 * float((crushed & ~sky).mean()), 3),
        'skyPct': round(100 * float(sky.mean()), 2),
        'meanPct': round(100 * float(luma.mean()) / 255, 2),
        'meanSat': round(float(sat.mean()), 3),
        'p99Sat': round(float(np.percentile(sat, 99)), 3),
        'neonPct': round(100 * float(((sat > 0.85) & (mx > 128)).mean()), 3),
        'elev': st.get('elev'), 'exposure': st.get('exposure'), 'inside': st.get('inside'),
        'season': clim.get('season'), 'hour': clim.get('hour'), 'wx': clim.get('wx'), 'T': clim.get('T'),
        'snowCm': clim.get('snow'), 'iceCm': clim.get('ice'), 'wet': clim.get('wet'),
        'wind': (st.get('wind') or {}).get('U10'),
        'tris': (st.get('info') or {}).get('tris'), 'calls': (st.get('info') or {}).get('calls'),
        'probe': (side or {}).get('probe'),
    }
    # ---- snow in sun and in shade (a percentile split; the probe's own figures are in m['probe'])
    snow_cm = clim.get('snow') or 0
    outdoors = not st.get('inside')
    snowmask = (sat < 0.12) & (mx > 140)
    frac = float(snowmask.mean())
    if snow_cm > 3 and outdoors and frac > 0.03:
        v = luma[snowmask]
        p90, p15 = [float(x) for x in np.percentile(v, [90, 15])]
        hi = snowmask & (luma >= p90)
        lo = snowmask & (luma <= p15)
        bh, bl = im[hi].mean(axis=0), im[lo].mean(axis=0)
        m['snow'] = {
            'fracPct': round(100 * frac, 1), 'sun': round(p90, 1), 'shade': round(p15, 1),
            'stops': round(math.log2(max(p90, 1) / max(p15, 1)), 2),
            'sunBlueOverRed': round(float(bh[2] / max(bh[0], 1)), 3), 'shadeBlueOverRed': round(float(bl[2] / max(bl[0], 1)), 3),
            'sunMax': round(float(mx[hi].mean()), 1), 'shadeMax': round(float(mx[lo].mean()), 1),
        }
    else:
        m['snow'] = None
    # ---- daylight shadow contrast (an estimate; the probe's own figure is in m['probe'])
    elev = st.get('elev')
    if elev is not None and elev > 8:
        v = luma[(~clip) & (mx > 8)]
        if v.size > 100:
            p95, p20 = [float(x) for x in np.percentile(v, [95, 20])]
            m['p95p20Stops'] = round(math.log2(max(p95, 1) / max(p20, 1)), 2)
    # ---- colour temperature
    lin = srgb_to_lin(im)
    ok = ~clip
    if ok.any():
        thr = float(np.percentile(luma[ok], 92))
        sel = ok & (luma >= thr)
        m['brightCCT'] = cct(lin[sel].mean(axis=0))
        m['meanCCT'] = cct(lin[ok].mean(axis=0))
    # ---- banding in the top quarter
    top = im[:max(2, h // 4)]
    same = np.abs(np.diff(top, axis=1)).max(axis=2) == 0
    tl = np.round(0.2126 * top[..., 0] + 0.7152 * top[..., 1] + 0.0722 * top[..., 2]).astype(np.int32)
    m['skyFlatPct'] = round(100 * float(same.mean()), 1)
    m['skyLevels'] = int(len(np.unique(tl)))
    return m


def pair(a, b, roi=None):
    if not (a and b and os.path.exists(a) and os.path.exists(b)):
        return None
    A = np.asarray(Image.open(a).convert('RGB')).astype(np.int16)
    B = np.asarray(Image.open(b).convert('RGB')).astype(np.int16)
    d = np.abs(A - B)
    h = d.shape[0]
    out = {
        'meanAbs': round(float(d.mean()), 3), 'maxAbs': int(d.max()),
        'diffPixelsPct': round(100 * float((d.max(axis=2) > 0).mean()), 3),
        'meanLumaA': round(float((0.2126 * A[..., 0] + 0.7152 * A[..., 1] + 0.0722 * A[..., 2]).mean()), 2),
        'meanLumaB': round(float((0.2126 * B[..., 0] + 0.7152 * B[..., 1] + 0.0722 * B[..., 2]).mean()), 2),
        'topHalfMeanAbs': round(float(d[:h // 2].mean()), 3),
    }
    if roi:
        x0, y0, x1, y1 = roi
        r = d[y0:y1, x0:x1]
        out.update({'roi': roi, 'roiMeanAbs': round(float(r.mean()), 3), 'roiMaxAbs': int(r.max()),
                    'roiDiffPixelsPct': round(100 * float((r.max(axis=2) > 0).mean()), 3)})
    return out


# Regions a view does not carry itself. x09 was rendered without one; rows 0-289 are everything above the water line of the lake.
REGION = {'x09_shafts_golden_on': [0, 0, 640, 290]}


def main(d):
    out = {'frames': {}, 'pairs': {}}
    sides = {}
    for f in sorted(os.listdir(d)):
        if not f.endswith('.png'):
            continue
        name = f[:-4]
        sp = os.path.join(d, name + '.json')
        side = json.load(open(sp)) if os.path.exists(sp) else None
        sides[name] = side
        out['frames'][name] = frame(os.path.join(d, f), side)
    P = lambda n: os.path.join(d, n + '.png') if n and os.path.exists(os.path.join(d, n + '.png')) else None
    first = lambda *names: next((P(n) for n in names if P(n)), None)
    expo = lambda n: (((sides.get(n) or {}).get('state') or {}).get('exposure'))
    view = lambda n: ((sides.get(n) or {}).get('view') or {})

    se = pair(first('x03_steady_a'), first('x03_steady_b'))
    if se:
        ea, eb = expo('x03_steady_a'), expo('x03_steady_b')
        if ea and eb:
            se.update({'exposureA': round(ea, 5), 'exposureB': round(eb, 5), 'exposureChangePct': round(100 * (eb - ea) / ea, 3)})
        out['pairs']['steadyExposure'] = se
    same = pair(first('x04_det_a'), first('x04_det_a_rep'))
    if same:
        out['pairs']['determinismSameInstant'] = same
    later = pair(first('x04_det_a'), first('x04_det_b'), view('x04_det_a').get('roi'))
    if later:
        later['windA'] = (((sides.get('x04_det_a') or {}).get('state') or {}).get('wind') or {}).get('U10')
        later['windB'] = (((sides.get('x04_det_b') or {}).get('state') or {}).get('wind') or {}).get('U10')
        out['pairs']['determinismCrown1sLater'] = later
    if not same and later:
        out['pairs']['determinismWindOff'] = dict(later)        # the older check: two separate views, no re-render
    # shafts: x09 (golden hour, from the lake toward the sun) and x10 (mist, from the meadow toward the sun) are the pairs of pass 05;
    # x11 (summer noon, under the west-shore pine) and x12 (winter noon, across the lake) are the pairs of pass 07, both with the sun in
    # the frame and drawn at the same instant; x01 and x02 were the pairs of pass 03 (dusk and noon, the sun out of the frame).
    # REGION keeps the lake out of the golden pair: its ripple map advances on every drawn frame, so the water differs between the two
    # frames of a pair whatever the shafts do (the full-frame maximum of 143 levels of x09 is a sparkle on the water, not a shaft).
    region = lambda n: view(n).get('roi') or REGION.get(n)
    out['pairs']['shaftsGolden'] = pair(first('x09_shafts_golden_on', 'x01_shafts_on', 'f01_lake_winter_1630'), first('x09_shafts_golden_off', 'x01_shafts_off', 'x01_noshaft_golden'), region('x09_shafts_golden_on'))
    out['pairs']['shaftsMist'] = pair(first('x10_shafts_mist_on'), first('x10_shafts_mist_off'), region('x10_shafts_mist_on'))
    out['pairs']['shaftsNoon'] = pair(first('x11_shafts_noon_on', 'x02_shafts_on', 'f02_lake_summer_1100'), first('x11_shafts_noon_off', 'x02_shafts_off', 'x02_noshaft_noon'), region('x11_shafts_noon_on'))
    out['pairs']['shaftsNoonWinter'] = pair(first('x12_shafts_noon_winter_on'), first('x12_shafts_noon_winter_off'), region('x12_shafts_noon_winter_on'))
    json.dump(out, open(os.path.join(d, 'metrics.json'), 'w'), indent=1)
    rows = ['| frame | size | clip % | clip area % | crushed % | crushed, no sky % | mean % | mean sat | snow sun / shade | shadow stops (probe) | p95/p20 (est.) | bright CCT | mean CCT | sky flat % |',
            '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|']
    rgb = lambda v: ','.join(str(int(round(x))) for x in v)
    for k, m in out['frames'].items():
        s, pr = m['snow'], m.get('probe') or {}
        if pr.get('snowSun') and pr.get('snowShade'):
            snow = '{} / {}'.format(rgb(pr['snowSun']), rgb(pr['snowShade']))
        elif s:
            snow = '{} / {} (p90/p15)'.format(s['sun'], s['shade'])
        else:
            snow = '-'
        if pr.get('stopsMedian') is not None:
            shadow = '{} (retain {}/{}/{}, black {} %)'.format(pr['stopsMedian'], *(pr.get('retain') or ['-', '-', '-']), pr.get('shadowBlackPct'))
        else:
            shadow = '-'
        rows.append('| {} | {}x{} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |'.format(
            k, m['size'][0], m['size'][1], m['clipPct'], m['clipAreaPct'], m['crushedPct'], m['crushedNonSkyPct'], m['meanPct'], m['meanSat'],
            snow, shadow, m.get('p95p20Stops', '-'), m.get('brightCCT', '-'), m.get('meanCCT', '-'), m['skyFlatPct']))
    for k, p in out['pairs'].items():
        if p:
            rows.append('')
            line = '{}: mean abs difference {}, maximum {}, differing pixels {} %, mean luminance {} -> {}'.format(k, p['meanAbs'], p['maxAbs'], p['diffPixelsPct'], p['meanLumaA'], p['meanLumaB'])
            if 'exposureA' in p:
                line += ', exposure {} -> {} ({} %)'.format(p['exposureA'], p['exposureB'], p['exposureChangePct'])
            if 'roi' in p:
                line += ', {} {}: mean abs difference {}, maximum {}, differing pixels {} %'.format('crown region' if k.startswith('determinismCrown') else 'region', p['roi'], p['roiMeanAbs'], p['roiMaxAbs'], p['roiDiffPixelsPct'])
                if k.startswith('determinismCrown'):
                    line += ', wind {} -> {} m/s'.format(p.get('windA'), p.get('windB'))
            rows.append(line)
    open(os.path.join(d, 'metrics.md'), 'w').write('\n'.join(rows) + '\n')
    print('\n'.join(rows))


if __name__ == '__main__':
    main(sys.argv[1])
