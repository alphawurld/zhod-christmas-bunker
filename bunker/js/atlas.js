// atlas.js — the foliage atlas, rendered at load time from twigs, needles and leaves built in code (section 16.2).
// Sixteen cells in a 4 x 4 grid: fir and spruce sprays, pine tufts, leaf clusters (maple, birch, aspen), blossom, bare twigs, young leaves,
// and two solid cells (the dark core inside a conifer crown, and bark for far trees). Each cell is drawn with an orthographic camera into
// a two-target buffer: colour + alpha, and normals (with the material kind in alpha). A last pass softens the alpha and bleeds the colour
// into the transparent texels, so mipmaps never pick up dark fringes.
import * as THREE from 'three';
import { Q } from './globals.js';
import { rng, DEG } from './util.js';

export const ATLAS_N = 4;
export const CELL = { firA: 0, firB: 1, spruceA: 2, spruceB: 3, pineA: 4, pineB: 5, maple: 6, birch: 7, aspen: 8, blossom: 9, twigA: 10, twigB: 11, young: 12, core: 13, bark: 14, spare: 15 };
export const KIND = { needle: 0, leaf: 1, wood: 2, blossom: 3, core: 4, bark: 5 };
export const LAYERS = 16;
// Each cell is one layer of a 16-layer array texture (16 x 512² = the 2048² of the brief, 16 x 256² in low quality).

// ---- a soup of coloured triangles (cell space: x along the twig from its base, y across, z toward the camera) ----------------
class Soup {
  constructor() { this.p = []; this.n = []; this.c = []; this.k = []; }
  v(p, c, kind, n) { this.p.push(p[0], p[1], p[2]); this.c.push(c[0], c[1], c[2]); this.k.push(kind); this.n.push(n[0], n[1], n[2]); }
  tri(a, b, c, ca, cb, cc, kind, n) { this.v(a, ca, kind, n); this.v(b, cb, kind, n); this.v(c, cc, kind, n); }
  quad(a, b, c, d, col, kind, n) { this.tri(a, b, c, col, col, col, kind, n); this.tri(a, c, d, col, col, col, kind, n); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.k, 1));
    return g;
  }
}
const UP = [0, 0, 1];
const shade = (c, r, k = 0.3) => { const m = 1 - k * 0.5 + k * r(); return [c[0] * m, c[1] * m, c[2] * m]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// A tapered twig segment.
function seg(s, x0, y0, x1, y1, w0, w1, col, z = 0, kind = KIND.wood) {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
  s.quad([x0 + nx * w0, y0 + ny * w0, z], [x1 + nx * w1, y1 + ny * w1, z], [x1 - nx * w1, y1 - ny * w1, z], [x0 - nx * w0, y0 - ny * w0, z], col, kind, UP);
}
// One needle: a thin triangle from (x, y), leaning by tilt (its normal turns with it).
function needle(s, x, y, ang, len, wid, c0, c1, z, tilt) {
  const ca = Math.cos(ang), sa = Math.sin(ang), px = -sa * wid * 0.5, py = ca * wid * 0.5;
  s.tri([x + px, y + py, z], [x - px, y - py, z], [x + ca * len, y + sa * len, z], c0, c0, c1, KIND.needle, [ca * tilt, sa * tilt, 1]);
}

// ---- conifer sprays ---------------------------------------------------------------------------------------------------
// Balsam fir: flat, two-ranked needles on a stem, side twigs in one plane.  White spruce: stiff needles all round the stem, twigs that turn up at the tips.
function coniferSpray(s, r, kind) {
  const fir = kind === 'fir';
  const N0 = fir ? [0.22, 0.31, 0.27] : [0.25, 0.34, 0.35], N1 = fir ? [0.46, 0.58, 0.50] : [0.52, 0.66, 0.64];
  const W = [0.33, 0.28, 0.24];
  // Half width of the spray along the branch: it opens quickly from the base, is widest at a third of the length and runs out
  // to the tip. The side twigs are close enough that their needles overlap into a continuous fan, so a card reads as a branch
  // full of needles and not as a bare stem with a few spikes.
  const env = (t) => Math.min(1, 0.30 + t / 0.28) * Math.pow(1 - t, 0.72) + 0.045;
  const twig = (x0, y0, ang, len, w, depth) => {
    const K = Math.max(1, Math.round(len / 0.06)); let x = x0, y = y0, a = ang;
    for (let k = 0; k < K; k++) {
      const x1 = x + Math.cos(a) * len / K, y1 = y + Math.sin(a) * len / K, w0 = w * (1 - 0.5 * k / K), w1 = w * (1 - 0.5 * (k + 1) / K);
      seg(s, x, y, x1, y1, w0, w1, W, 0.001);
      const n = Math.max(2, Math.round((len / K) / (fir ? 0.0075 : 0.0070)));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, bx = x + (x1 - x) * t, by = y + (y1 - y) * t, c0 = shade(N0, r), c1 = shade(N1, r);
        if (fir) {
          for (const sd of [-1, 1]) needle(s, bx, by, a + sd * (58 + (r() - 0.5) * 0.3), 0.036 * (0.8 + 0.4 * r()), 0.0085, c0, c1, 0.002 + r() * 0.004, sd * 0.3);
        } else {
          for (let q = 0; q < 4; q++) { const an = a + (q / 4) * TAU_ + (r() - 0.5) * 0.8; needle(s, bx, by, an, 0.030 * (0.75 + 0.5 * r()), 0.0080, c0, c1, 0.002 + r() * 0.006, 0.7 * Math.sin(an - a)); }
        }
      }
      x = x1; y = y1;
      if (!fir && depth < 2) a -= Math.sign(a - ang) * 0.10;      // spruce: the side twigs sag and their tips turn back toward the stem direction
    }
  };
  twig(0.03, 0.5, 0, 0.94, 0.016, 2);
  const m = 30;
  for (let i = 0; i < m; i++) {
    const t = 0.04 + 0.93 * (i + 0.5) / m, bx = 0.03 + 0.94 * t, L = 0.47 * env(t) * (0.85 + 0.3 * r());
    for (const sd of [-1, 1]) twig(bx + (r() - 0.5) * 0.01, 0.5, sd * (fir ? 58 - 14 * t : 60 - 10 * t) * DEG + (r() - 0.5) * 0.16, L, 0.007, 1);
  }
}
const TAU_ = Math.PI * 2;

// Eastern white pine: long soft needles in bundles of five, set all round the twig like a bottle brush. The card shows the end
// of a branchlet about a metre and a half long (two to three metres on the tree), so a needle is about a tenth of the cell.
// Nine broad needles a tenth of the cell long read as the lobes of a leaf at 15 m and as a pale blob at 3 m (lookdev pass 03:
// the pine was the one conifer that did not read as a conifer). The tuft is fifteen needles half as wide instead, which keeps
// about the same cover (a minified spray must not thin out) and reads as a brush.
function pineSpray(s, r) {
  const N0 = [0.22, 0.32, 0.27], N1 = [0.50, 0.66, 0.56], W = [0.36, 0.30, 0.24];
  const tuft = (x, y, ang) => {
    const c0 = shade(N0, r), c1 = shade(N1, r);
    for (let i = 0; i < 15; i++) {
      const a = ang + (i - 7) * 0.13 + (r() - 0.5) * 0.12, L = 0.095 * (0.72 + 0.50 * r());
      needle(s, x, y, a, L, 0.0052, c0, c1, 0.004 + r() * 0.012, (i - 7) * 0.085);
    }
  };
  const twig = (x0, y0, ang, len, w) => {
    const n = Math.max(1, Math.round(len / 0.026));
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, xa = x0 + Math.cos(ang) * len * t0, ya = y0 + Math.sin(ang) * len * t0, xb = x0 + Math.cos(ang) * len * t1, yb = y0 + Math.sin(ang) * len * t1;
      seg(s, xa, ya, xb, yb, w * (1 - 0.5 * t0), w * (1 - 0.5 * t1), W, 0.001);
      tuft(xa + (xb - xa) * 0.5, ya + (yb - ya) * 0.5, ang + (r() - 0.5) * 0.3);
    }
    tuft(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len, ang);
  };
  twig(0.03, 0.5, 0, 0.80, 0.016);
  // side twigs alternate left and right and fan out toward the tip, so the brushes touch near the stem and part toward the edge
  // (a spray of thin single needles covers only a tenth of its cell, and a card that thin vanishes as soon as it is minified:
  // the brush is drawn dense enough that about half of the cell is covered, as it is on the tree)
  const m = 16;
  for (let i = 0; i < m; i++) {
    const t = 0.08 + 0.84 * (i + 0.5) / m, sd = i % 2 ? 1 : -1;
    twig(0.03 + 0.80 * t, 0.5, sd * (64 - 30 * t + (r() - 0.5) * 8) * DEG, 0.34 * (1 - 0.50 * t) * (0.75 + 0.5 * r()), 0.008);
  }
}

// ---- leaves -----------------------------------------------------------------------------------------------------------
// A leaf with its base at (bx, by), pointing along ang. 'maple' is five-lobed, 'birch' ovate and serrated, 'aspen' round with a short point.
function leaf(s, bx, by, ang, size, cA, cB, vein, z, shape) {
  const cx = bx + Math.cos(ang) * size * 0.30, cy = by + Math.sin(ang) * size * 0.30, N = 30, pts = [];
  for (let i = 0; i <= N; i++) {
    const th = (-142 + 284 * i / N) * DEG, d = th / DEG; let rr;
    if (shape === 'maple') {
      // five broad lobes with pointed tips and shallow rounded sinuses (sugar maple), a toothed edge
      rr = 0.27;
      for (const [la, ll, lw] of [[0, 0.76, 40], [57, 0.62, 38], [-57, 0.62, 38], [116, 0.38, 36], [-116, 0.38, 36]]) rr = Math.max(rr, ll * Math.pow(Math.max(0, 1 - Math.abs(d - la) / lw), 0.42));
      rr *= 1 + 0.06 * Math.sin(th * 31);
    } else if (shape === 'birch') rr = 0.34 * Math.pow(Math.max(Math.cos(th * 0.62), 0), 0.8) * (1 + 0.09 * Math.sin(th * 23));
    else rr = 0.34 * Math.pow(Math.max(Math.cos(th * 0.64), 0), 0.42) * (1 + 0.05 * Math.sin(th * 19));
    const a = ang + th; pts.push([cx + Math.cos(a) * rr * size, cy + Math.sin(a) * rr * size, z]);
  }
  const c = [cx, cy, z];
  for (let i = 0; i < N; i++) s.tri(c, pts[i], pts[i + 1], cA, cB, cB, KIND.leaf, UP);
  const tip = shape === 'maple' ? 1.04 : 0.64;
  seg(s, bx, by, bx + Math.cos(ang) * size * tip, by + Math.sin(ang) * size * tip, size * 0.014, size * 0.006, vein, z + 0.001, KIND.leaf);
  const nv = shape === 'maple' ? [57, -57, 116, -116] : [35, -35, 75, -75];
  for (const d of nv) {
    const a = ang + d * DEG, L = shape === 'maple' ? (Math.abs(d) < 60 ? 0.58 : 0.33) : (Math.abs(d) < 50 ? 0.42 : 0.3);
    seg(s, cx, cy, cx + Math.cos(a) * size * L, cy + Math.sin(a) * size * L, size * 0.01, size * 0.004, vein, z + 0.001, KIND.leaf);
  }
}

// A twig carrying leaves (or blossom) along it and on two side twigs.
function leafCluster(s, r, o) {
  const W = [0.36, 0.30, 0.25];
  const twig = (x0, y0, ang, len, w, depth) => {
    const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
    seg(s, x0, y0, x1, y1, w, w * 0.6, W, 0.001);
    const nodes = Math.max(2, Math.round(len / o.gap));
    for (let i = 0; i < nodes; i++) {
      const t = (i + 0.35 + 0.3 * r()) / nodes, bx = x0 + (x1 - x0) * t, by = y0 + (y1 - y0) * t;
      const sd = (i % 2 ? 1 : -1) * (r() < 0.86 ? 1 : -1), a = ang + sd * o.spread * (0.55 + 0.75 * r());
      const px = bx + Math.cos(a) * o.pet, py = by + Math.sin(a) * o.pet;
      seg(s, bx, by, px, py, 0.0045, 0.003, W, 0.002);
      const k = 0.8 + 0.4 * r(), z = 0.004 + r() * 0.02;
      if (o.flower && r() < o.flower) flower(s, px, py, o.fsize * k, z + 0.004, r);
      else leaf(s, px, py, a + (r() - 0.5) * 0.6, o.size * k, shade(o.cA, r), shade(o.cB, r), o.vein, z, o.shape);
    }
    if (depth > 0) for (const sd of [-1, 1]) { const t = 0.28 + 0.42 * r(); twig(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ang + sd * (0.5 + 0.45 * r()), len * 0.5, w * 0.6, depth - 1); }
  };
  twig(0.03, 0.5, 0, 0.82, 0.012, 1);
}
// A five-petalled blossom.
function flower(s, x, y, R, z, r) {
  const a0 = r() * TAU_, P0 = [0.78, 0.76, 0.70], P1 = [0.93, 0.93, 0.90], c = [x, y, z];
  for (let k = 0; k < 5; k++) {
    const a = a0 + k * TAU_ / 5, p1 = [x + Math.cos(a - 0.34) * R * 0.62, y + Math.sin(a - 0.34) * R * 0.62, z], pm = [x + Math.cos(a) * R, y + Math.sin(a) * R, z], p2 = [x + Math.cos(a + 0.34) * R * 0.62, y + Math.sin(a + 0.34) * R * 0.62, z];
    s.tri(c, p1, pm, P0, P1, P1, KIND.blossom, UP); s.tri(c, pm, p2, P0, P1, P1, KIND.blossom, UP);
  }
  for (let k = 0; k < 5; k++) { const a = a0 + k * TAU_ / 5, a2 = a + TAU_ / 5; s.tri(c, [x + Math.cos(a) * R * 0.2, y + Math.sin(a) * R * 0.2, z + 0.001], [x + Math.cos(a2) * R * 0.2, y + Math.sin(a2) * R * 0.2, z + 0.001], [0.80, 0.58, 0.10], [0.80, 0.58, 0.10], [0.80, 0.58, 0.10], KIND.blossom, UP); }
}
// Bare winter twigs (a small L-system).
function bareTwig(s, r) {
  const W = [0.40, 0.34, 0.29];
  const grow = (x, y, ang, len, w, d) => {
    const x1 = x + Math.cos(ang) * len, y1 = y + Math.sin(ang) * len;
    seg(s, x, y, x1, y1, w, w * 0.7, W, 0.001);
    if (d <= 0) { seg(s, x1, y1, x1 + Math.cos(ang) * 0.012, y1 + Math.sin(ang) * 0.012, w * 0.9, w * 0.2, shade(W, r, 0.5), 0.002); return; }
    const k = d > 2 ? 2 : (r() < 0.55 ? 2 : 3);
    for (let i = 0; i < k; i++) grow(x1, y1, ang + (i - (k - 1) / 2) * 0.55 + (r() - 0.5) * 0.5, len * (0.6 + 0.22 * r()), w * 0.66, d - 1);
    if (r() < 0.75) grow(x + (x1 - x) * 0.55, y + (y1 - y) * 0.55, ang + (r() < 0.5 ? -1 : 1) * (0.6 + 0.4 * r()), len * 0.5, w * 0.5, d - 1);
  };
  grow(0.03, 0.5, 0, 0.25, 0.017, 5);
}
// Solid cells.
function solid(s, r, kind, base, streak) {
  const N = 40;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x0 = i / N, y0 = j / N, x1 = (i + 1) / N, y1 = (j + 1) / N;
    const col = shade(base, r, 0.5), m = streak ? shade(base, r, 0.6) : col;
    s.quad([x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], streak ? m : col, kind, UP);
  }
}

const CELL_FN = {
  firA: (s, r) => coniferSpray(s, r, 'fir'), firB: (s, r) => coniferSpray(s, r, 'fir'),
  spruceA: (s, r) => coniferSpray(s, r, 'spruce'), spruceB: (s, r) => coniferSpray(s, r, 'spruce'),
  pineA: pineSpray, pineB: pineSpray,
  maple: (s, r) => leafCluster(s, r, { shape: 'maple', gap: 0.075, spread: 1.05, pet: 0.035, size: 0.21, cA: [0.34, 0.44, 0.28], cB: [0.46, 0.56, 0.36], vein: [0.62, 0.70, 0.48] }),
  birch: (s, r) => leafCluster(s, r, { shape: 'birch', gap: 0.046, spread: 0.95, pet: 0.022, size: 0.17, cA: [0.38, 0.48, 0.30], cB: [0.50, 0.60, 0.38], vein: [0.66, 0.72, 0.50] }),
  aspen: (s, r) => leafCluster(s, r, { shape: 'aspen', gap: 0.052, spread: 1.0, pet: 0.06, size: 0.16, cA: [0.36, 0.46, 0.30], cB: [0.48, 0.58, 0.38], vein: [0.64, 0.70, 0.50] }),
  blossom: (s, r) => leafCluster(s, r, { shape: 'birch', gap: 0.05, spread: 1.0, pet: 0.03, size: 0.10, cA: [0.40, 0.50, 0.30], cB: [0.50, 0.60, 0.38], vein: [0.62, 0.70, 0.48], flower: 0.8, fsize: 0.052 }),
  twigA: bareTwig, twigB: bareTwig,
  young: (s, r) => leafCluster(s, r, { shape: 'maple', gap: 0.085, spread: 0.9, pet: 0.02, size: 0.11, cA: [0.50, 0.58, 0.30], cB: [0.62, 0.70, 0.38], vein: [0.72, 0.78, 0.50] }),
  core: (s, r) => solid(s, r, KIND.core, [0.36, 0.40, 0.36], false),
  bark: (s, r) => solid(s, r, KIND.bark, [0.46, 0.42, 0.38], true),
  spare: () => {},
};

// ---- rendering ---------------------------------------------------------------------------------------------------------
const VS = `
attribute vec3 color; attribute float aKind;
varying vec3 vC; varying vec3 vN; varying float vK;
void main() { vC = color; vN = normal; vK = aKind; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const FS = `
layout(location = 0) out highp vec4 gColor;
uniform float uMode;
varying vec3 vC; varying vec3 vN; varying float vK;
void main() {
  if (uMode < 0.5) gColor = vec4(vC, 1.0);
  else gColor = vec4(normalize(vN) * 0.5 + 0.5, vK / 8.0);
}
`;

// Fill the transparent texels of an RGBA image with the colour of the nearest opaque texels (push-pull pyramid), so that
// mipmaps and bilinear filtering never pull in a dark fringe. Alpha is left alone.
export function bleed(px, w, h) {
  const N = w * h;
  const p0 = { w, h, a: new Float32Array(N), r: new Float32Array(N), g: new Float32Array(N), b: new Float32Array(N) };
  for (let i = 0, j = 0; i < N; i++, j += 4) { const al = px[j + 3]; p0.a[i] = al; p0.r[i] = px[j] * al; p0.g[i] = px[j + 1] * al; p0.b[i] = px[j + 2] * al; }
  const L = [p0];
  for (;;) {
    const p = L[L.length - 1]; if (p.w === 1 && p.h === 1) break;
    const qw = Math.max(1, p.w >> 1), qh = Math.max(1, p.h >> 1), M = qw * qh;
    const q = { w: qw, h: qh, a: new Float32Array(M), r: new Float32Array(M), g: new Float32Array(M), b: new Float32Array(M) };
    for (let y = 0; y < qh; y++) for (let x = 0; x < qw; x++) {
      const i0 = (y * 2) * p.w + x * 2, i1 = i0 + 1, i2 = Math.min(p.h - 1, y * 2 + 1) * p.w + x * 2, i3 = i2 + 1, o = y * qw + x;
      q.a[o] = p.a[i0] + p.a[i1] + p.a[i2] + p.a[i3]; q.r[o] = p.r[i0] + p.r[i1] + p.r[i2] + p.r[i3];
      q.g[o] = p.g[i0] + p.g[i1] + p.g[i2] + p.g[i3]; q.b[o] = p.b[i0] + p.b[i1] + p.b[i2] + p.b[i3];
    }
    L.push(q);
  }
  for (let l = L.length - 2; l >= 1; l--) {
    const p = L[l], q = L[l + 1];
    for (let y = 0; y < p.h; y++) { const row = (y >> 1) * q.w; for (let x = 0; x < p.w; x++) {
      const i = y * p.w + x; if (p.a[i] > 0) continue;
      const j = row + (x >> 1), qa = q.a[j]; if (qa <= 0) continue;
      p.a[i] = 1e-3; p.r[i] = q.r[j] / qa; p.g[i] = q.g[j] / qa; p.b[i] = q.b[j] / qa;
    } }
  }
  const q = L[1];
  for (let y = 0; y < h; y++) { const row = (y >> 1) * q.w; for (let x = 0; x < w; x++) {
    const i = y * w + x; if (p0.a[i] >= 12) continue;
    const j = row + (x >> 1), qa = q.a[j]; if (qa <= 0) continue;
    const o = i * 4;
    px[o] = Math.min(255, p0.r[i] / qa + 0.5) | 0; px[o + 1] = Math.min(255, p0.g[i] / qa + 0.5) | 0; px[o + 2] = Math.min(255, p0.b[i] / qa + 0.5) | 0;
  } }
}

// Render 'count' layers of size x size and return them as one mip-mapped array texture.
// draw(i) draws layer i into the bound target, which is a 4x MSAA target of the right size, already cleared to transparent
// black with autoClear switched off (so draw may render several times). Each layer is read back, bled, and uploaded.
// Because every cell is its own layer, no mip level ever mixes two cells.
// The work is done one layer per step() call (it returns true when the texture is ready in job.texture), so a bake that must
// not stall a frame can be spread over several frames; bakeArray runs a job to the end. opts.avg: also measure the average
// colour of the opaque texels of each layer (the tree shaders divide by it, so a cell becomes a neutral detail pattern).
export function bakeJob(renderer, count, size, draw, opts = {}) {
  const srgb = opts.srgb !== false, aniso = opts.aniso || 1, wantAvg = opts.avg !== false;
  const rt = new THREE.WebGLRenderTarget(size, size, { samples: opts.samples === undefined ? 4 : opts.samples, depthBuffer: true, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace });
  const n = size * size * 4, data = new Uint8Array(n * count);
  const prevColor = new THREE.Color();
  const blank = new THREE.Scene(), blankCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const tDraw = [0, 0];                        // [drawing, read-back] in ms, for the capture log
  let i = 0;
  const job = {
    texture: null, done: false, log: opts.log || '',
    step() {
      if (job.done) return true;
      const prevTarget = renderer.getRenderTarget(), prevAlpha = renderer.getClearAlpha(), prevAuto = renderer.autoClear;
      renderer.getClearColor(prevColor);
      renderer.setClearColor(0x000000, 0); renderer.autoClear = false;
      renderer.setRenderTarget(rt);
      renderer.clear(true, true, true);
      const t0 = performance.now();
      draw(i);
      renderer.setRenderTarget(rt);
      renderer.render(blank, blankCam);          // resolves the multisampled buffer even when the layer drew nothing
      const t1 = performance.now();
      renderer.readRenderTargetPixels(rt, 0, 0, size, size, new Uint8Array(data.buffer, i * n, n));
      tDraw[0] += t1 - t0; tDraw[1] += performance.now() - t1;
      renderer.setRenderTarget(prevTarget); renderer.setClearColor(prevColor, prevAlpha); renderer.autoClear = prevAuto;
      if (++i < count) return false;
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      const avg = [];
      if (wantAvg) for (let k = 0; k < count; k++) {
        let r = 0, g = 0, b = 0, w = 0; const o = k * n;
        for (let j = 0; j < n; j += 4) { const a = data[o + j + 3]; if (a < 128) continue; r += lin(data[o + j]); g += lin(data[o + j + 1]); b += lin(data[o + j + 2]); w++; }
        avg.push(w ? [r / w, g / w, b / w] : [0.3, 0.3, 0.3]);
      }
      rt.dispose();
      if (job.log) console.info('[trees] bake ' + job.log + ': ' + count + ' layers of ' + size + ', draw ' + Math.round(tDraw[0]) + ' ms, read-back ' + Math.round(tDraw[1]) + ' ms');
      const tex = new THREE.DataArrayTexture(data, size, size, count);
      tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType;
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true; tex.anisotropy = aniso; tex.needsUpdate = true;
      tex.userData.avg = avg;
      job.texture = tex; job.done = true;
      return true;
    },
    dispose() { if (!job.done) { rt.dispose(); job.done = true; } },
  };
  return job;
}
export function bakeArray(renderer, count, size, draw, opts = {}) {
  const job = bakeJob(renderer, count, size, draw, opts);
  while (!job.step());
  return job.texture;
}

export const atlas = {
  size: 0, layers: LAYERS, color: null, normal: null, ready: false,
  build(renderer) {
    const size = this.size = Q.low ? 256 : 512;
    const fns = []; for (const k in CELL) fns[CELL[k]] = CELL_FN[k];
    const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(0, 1, 1, 0, 0.01, 4);
    cam.position.set(0, 0, 2);
    const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: false, uniforms: { uMode: { value: 0 } } });
    const draw = (i) => {
      const r = rng(9001 + i * 131), soup = new Soup(); fns[i](soup, r);
      if (!soup.p.length) return;
      const mesh = new THREE.Mesh(soup.geometry(), mat); mesh.frustumCulled = false; scene.add(mesh);
      renderer.render(scene, cam); scene.remove(mesh); mesh.geometry.dispose();
    };
    const aniso = Math.min(Q.low ? 2 : 4, renderer.capabilities.getMaxAnisotropy());
    mat.uniforms.uMode.value = 0; this.color = bakeArray(renderer, LAYERS, size, draw, { srgb: true, aniso });
    mat.uniforms.uMode.value = 1; this.normal = bakeArray(renderer, LAYERS, size, draw, { srgb: false, aniso });
    this.avg = this.color.userData.avg;
    mat.dispose();
    this.ready = true;
    return this;
  },
  // Debug: the atlas as a PNG data URL ('color' or 'normal'), transparent texels shown on a checkerboard. 'only' shows one cell.
  dump(which = 'color', size = 1024, only = -1) {
    const tex = which === 'normal' ? this.normal : this.color, n = this.size, cols = 4, rows = Math.ceil(LAYERS / cols);
    const c = document.createElement('canvas'); c.width = cols * n; c.height = rows * n;
    const ctx = c.getContext('2d'), img = ctx.createImageData(n, n), src = tex.image.data;
    for (let l = 0; l < LAYERS; l++) {
      if (only >= 0 && l !== only) continue;
      const base = l * n * n * 4;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const i = base + ((n - 1 - y) * n + x) * 4, o = (y * n + x) * 4, a = src[i + 3] / 255, bg = ((x >> 4) + (y >> 4)) & 1 ? 110 : 70;
        img.data[o] = src[i] * a + bg * (1 - a); img.data[o + 1] = src[i + 1] * a + bg * (1 - a); img.data[o + 2] = src[i + 2] * a + bg * (1 - a); img.data[o + 3] = 255;
      }
      ctx.putImageData(img, (l % cols) * n, Math.floor(l / cols) * n);
    }
    const s = document.createElement('canvas');
    if (only >= 0) { s.width = s.height = size; s.getContext('2d').drawImage(c, (only % cols) * n, Math.floor(only / cols) * n, n, n, 0, 0, size, size); }
    else { s.width = size; s.height = size * rows / cols; s.getContext('2d').drawImage(c, 0, 0, s.width, s.height); }
    return s.toDataURL('image/png');
  },
};
