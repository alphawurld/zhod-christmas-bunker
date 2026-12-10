#!/usr/bin/env python3
# tools/tone.py - the final pass of bunker/js/post.js (three.js r170 AgX, the "punchy" grade, vignette, sRGB) in numpy, run on the
# HDR buffers tools/multi.mjs writes for a view with hdr: 1 (A as rendered, B with the sun casting no shadows, C with the sun off).
# It answers, without a browser: does the replica reproduce the browser frame, and what would another sun / fill balance or
# another highlight curve do to the numbers the look add-on asks for (snow 215-245 in sun, shadows 2-3 stops, clipping, blacks).
#   python3 tools/tone.py DIR [--fill K] [--sun S] [--exposure E] [--out SUFFIX]      (writes DIR/sim/NAME_SUFFIX.png)
import sys, os, json
import numpy as np
from PIL import Image

# GLSL mat3(a, b, c) is column-major: a, b, c are the columns.
M_SRGB_TO_2020 = np.array([[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0113], [0.0164, 0.0880, 0.8956]])
M_2020_TO_SRGB = np.array([[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]])
INSET = np.array([[0.856627153315983, 0.0951212405381588, 0.0482516061458583],
                  [0.137318972929847, 0.761241990602591, 0.101439036467562],
                  [0.11189821299995, 0.0767994186031903, 0.811302368396859]])
OUTSET = np.array([[1.1271005818144368, -0.11060664309660323, -0.016493938717834573],
                   [-0.1413297634984383, 1.157823702216272, -0.016493938717834257],
                   [-0.14132976349843826, -0.11060664309660294, 1.2519364065950405]])
MIN_EV, MAX_EV = -12.47393, 4.026069
LUMA = np.array([0.2126, 0.7152, 0.0722])


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def agx(c, min_ev=MIN_EV, max_ev=MAX_EV):
    """three.js r170 AgXToneMapping, toneMappingExposure = 1."""
    c = c @ M_SRGB_TO_2020.T
    c = c @ INSET.T
    c = np.maximum(c, 1e-10)
    t = np.clip((np.log2(c) - min_ev) / (max_ev - min_ev), 0.0, 1.0)
    x2 = t * t
    x4 = x2 * x2
    s = 15.5 * x4 * x2 - 40.14 * x4 * t + 31.96 * x4 - 6.868 * x2 * t + 0.4298 * x2 + 0.1191 * t - 0.00232
    s = s @ OUTSET.T
    s = np.maximum(s, 0.0) ** 2.2
    s = s @ M_2020_TO_SRGB.T
    return np.clip(s, 0.0, 1.0)


def to_srgb(c):
    return np.where(c < 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-12), 1.0 / 2.4) - 0.055)


def final(rgb, alpha, u, curve=None):
    """The FINAL shader of post.js. rgb: (h, w, 3) linear scene light, alpha: (h, w) shaft amount. Returns display values 0..1."""
    h, w = rgb.shape[:2]
    c = (rgb + np.asarray(u["shaft"], dtype=np.float64) * alpha[..., None]) * u["exposure"]
    c = agx(c)
    if curve is not None:
        c = curve(c)
    l = c @ LUMA
    c = l[..., None] + (c - l[..., None]) * u["sat"]
    t = smoothstep(0.02, 0.65, l) * (1.0 - smoothstep(0.72, 0.98, l))
    cool = np.array([0.95, 0.985, 1.07])
    warm = np.array([1.045, 1.0, 0.945])
    c = c * (cool + (warm - cool) * t[..., None])
    c = np.clip(c, 0.0, 1.0)
    c = c + (c * c * (3.0 - 2.0 * c) - c) * (0.32 * u["grade"])
    xs = (np.arange(w) + 0.5) / w - 0.5
    ys = (np.arange(h) + 0.5) / h - 0.5
    qx = xs[None, :] * min(1.0, w / h * 0.62)
    qy = ys[:, None]
    c = c * (1.0 - u["vignette"] * smoothstep(0.18, 0.95, (qx * qx + qy * qy) * 1.9))[..., None]
    return to_srgb(np.clip(c * u["fade"], 0.0, 1.0))


HI_Y0, HI_K, HI_CAP, HI_SAT0, HI_SAT1 = 0.14, 10.0, 0.90, 0.12, 0.40      # the constants of hiExpand in bunker/js/post.js


def hi_expand(u_hi=1.0, y0=HI_Y0, k=HI_K, cap=HI_CAP, s0=HI_SAT0, s1=HI_SAT1):
    """The highlight expansion of post.js on the display-linear output of AgX: a curve passed to final()."""
    def f(c):
        l = c @ LUMA
        u = np.clip((l - y0) / (1 - y0), 0, 1)
        g = y0 + (1 - y0) * (1 - (1 - u) ** k * (1 + (k - 1) * u))
        ratio = np.where(l > y0, g / np.maximum(l, 1e-6), 1.0)
        mx, mn = c.max(axis=-1), c.min(axis=-1)
        t = np.clip((mx - mn) / np.maximum(mx, 1e-4) - s0, 0, s1 - s0) / (s1 - s0)
        amt = u_hi * (1.0 - t * t * (3 - 2 * t))
        o = c * (1 + (ratio - 1) * amt)[..., None]
        m = o.max(axis=-1, keepdims=True)
        return np.where(m > cap, o * (cap / np.maximum(m, 1e-6)), o)
    return f


def load(d, name):
    """The HDR buffers of one frame, top row first: A, B, C (h, w, 4) float64 and the browser display frame (h, w, 3) uint8."""
    side = json.load(open(os.path.join(d, name + ".json")))
    hdr = side["hdr"]
    w, h = hdr["w"], hdr["h"]
    out = {"u": hdr["u"], "side": side}
    for k in ("A", "B", "C"):
        f = os.path.join(d, name + ".hdr" + k + ".bin")
        out[k] = np.fromfile(f, dtype=np.float16).astype(np.float64).reshape(h, w, 4)[::-1] if os.path.exists(f) else None
    f = os.path.join(d, name + ".hdrdisplay.bin")
    out["display"] = np.fromfile(f, dtype=np.uint8).reshape(h, w, 4)[::-1, :, :3] if os.path.exists(f) else None
    return out


def relight(F, fill=1.0, sun=1.0):
    """A with the fill (sky and hemisphere light: C) scaled by fill and the sun (A - C) scaled by sun. Needs B and C."""
    A, C = F["A"], F["C"]
    out = dict(F)
    out["A"] = fill * C + sun * (A - C)
    out["B"] = fill * C + sun * (F["B"] - C)
    out["C"] = fill * C
    return out


def measure(F, curve=None, exposure=None):
    """The probe numbers of multi.mjs on the display frame of A, plus the shadow depth on clearly sun-facing surfaces."""
    u = dict(F["u"])
    if exposure is not None:
        u["exposure"] = u["exposure"] * exposure
    A, B, C = F["A"], F["B"], F["C"]
    d = final(A[..., :3], A[..., 3], u, curve)
    d8 = np.clip(np.round(d * 255.0), 0, 255)
    h, w = d8.shape[:2]
    mx = d8.max(axis=2)
    mn = d8.min(axis=2)
    res = {"meanPct": round(100.0 * float((d8 @ LUMA).mean()) / 255.0, 2),
           "clipPct": round(100.0 * float((mx >= 255).mean()), 3),
           "crushedPct": round(100.0 * float((mx < 4).mean()), 3)}
    if B is None or C is None:
        return res, d8
    lum = lambda X: X[..., :3] @ LUMA
    a, b, c = lum(A), lum(B), lum(C)
    direct = b - c
    facing = (b > 0) & (direct > 0.05 * b)
    shadow = facing & ((b - a) > 0.5 * direct)
    snow = (mx > 110) & ((mx - mn) / np.maximum(mx, 1) < 0.18)
    centre = np.zeros((h, w), dtype=bool)
    centre[h // 5: h - h // 5, w // 5: w - w // 5] = True
    stops = np.log2(b[shadow] / np.maximum(a[shadow], 1e-7)) if shadow.any() else np.array([])
    clear = shadow & (direct > 2 * c)                      # the sun is the key light there: twice the sky's light or more
    stops_clear = np.log2(b[clear] / np.maximum(a[clear], 1e-7)) if clear.any() else np.array([])
    snow_sh = snow & shadow                                # cast shadows on snow: bare lake ice keeps its sky reflection in shadow
    stops_snow = np.log2(b[snow_sh] / np.maximum(a[snow_sh], 1e-7)) if snow_sh.any() else np.array([])
    key = shadow & (direct > 0.5 * b)                       # the sun gives more than half the light there: a diffuse, sun-lit surface (snow), not reflective ice
    stops_key = np.log2(b[key] / np.maximum(a[key], 1e-7)) if key.any() else np.array([])
    q = lambda v, p: round(float(np.quantile(v, p)), 2) if len(v) else None
    mean_rgb = lambda m: [int(round(float(x))) for x in d8[m].mean(axis=0)] if m.any() else None
    res.update({
        "sunFacingPct": round(100.0 * float(facing.mean()), 2),
        "shadowPct": round(100.0 * float(shadow.mean()), 2),
        "stopsMedian": q(stops, 0.5), "stopsP10": q(stops, 0.1), "stopsP90": q(stops, 0.9),
        "stopsClearMedian": q(stops_clear, 0.5), "stopsClearP10": q(stops_clear, 0.1), "stopsClearP90": q(stops_clear, 0.9),
        "stopsSnowMedian": q(stops_snow, 0.5), "stopsSnowP10": q(stops_snow, 0.1), "stopsSnowP90": q(stops_snow, 0.9),
        "snowShadowPct": round(100.0 * float(snow_sh.sum() / max(int(shadow.sum()), 1)), 1) if shadow.any() else None,
        "stopsKeyMedian": q(stops_key, 0.5), "stopsKeyP10": q(stops_key, 0.1), "stopsKeyP90": q(stops_key, 0.9),
        "keyShadowPct": round(100.0 * float(key.sum() / max(int(shadow.sum()), 1)), 1) if shadow.any() else None,
        "retain": [round(float(A[..., i][shadow].sum() / max(B[..., i][shadow].sum(), 1e-9)), 3) for i in range(3)] if shadow.any() else None,
        "snowSun": mean_rgb(snow & facing & ~shadow), "snowShade": mean_rgb(snow & shadow),
        "snowSunCentre": mean_rgb(snow & facing & ~shadow & centre), "snowShadeCentre": mean_rgb(snow & shadow & centre),
        "snowSunN": int((snow & facing & ~shadow).sum()), "snowShadeN": int((snow & shadow).sum()),
    })
    return res, d8


def main(argv):
    d = argv[1]
    opt = lambda k, dv=None: (argv[argv.index(k) + 1] if k in argv else dv)
    fill, sun, expo, out = float(opt("--fill", 1)), float(opt("--sun", 1)), float(opt("--exposure", 1)), opt("--out")
    names = sorted(f[:-5] for f in os.listdir(d) if f.endswith(".json") and "hdr" in json.load(open(os.path.join(d, f))))
    if out:
        os.makedirs(os.path.join(d, "sim"), exist_ok=True)
    print("frame | replica vs browser (mean / max abs, 8-bit) | mean % | clip % | crushed % | snow sun centre | snow shade centre | stops all (P10..P90) | stops clear-sun | retain")
    for n in names:
        F = load(d, n)
        rep = "-"
        if F["display"] is not None:
            d0 = np.clip(np.round(final(F["A"][..., :3], F["A"][..., 3], F["u"]) * 255.0), 0, 255)
            e = np.abs(d0 - F["display"].astype(np.float64))
            rep = "{:.2f} / {}".format(float(e.mean()), int(e.max()))
        if F["B"] is not None and (fill != 1 or sun != 1):
            F = relight(F, fill, sun)
        m, d8 = measure(F, exposure=expo)
        rgb = lambda v: ",".join(str(x) for x in v) if v else "-"
        print("{} | {} | {} | {} | {} | {} | {} | {} ({}..{}) | {} ({}..{}) | {}".format(n, rep, m["meanPct"], m["clipPct"], m["crushedPct"],
              rgb(m.get("snowSunCentre")), rgb(m.get("snowShadeCentre")), m.get("stopsMedian"), m.get("stopsP10"), m.get("stopsP90"),
              m.get("stopsClearMedian"), m.get("stopsClearP10"), m.get("stopsClearP90"), m.get("retain")))
        if out:
            Image.fromarray(d8.astype(np.uint8)).save(os.path.join(d, "sim", n + "_" + out + ".png"))


if __name__ == "__main__":
    main(sys.argv)
