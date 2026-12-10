// treegeo.js — tree templates built in code: trunks and branches as tapered tubes, foliage as cards that each carry one atlas cell.
// Every template is generated twice from the same random stream: LOD0 (separate wood and foliage meshes, scan bark, every branch)
// and LOD1 (one merged mesh, bark from the atlas, two cards of every three made a little larger) for the middle distance.
import * as THREE from 'three';
import { rng, TAU, DEG, lerp, sat, smoothstep } from './util.js';
import { Q } from './globals.js';
import { CELL, KIND } from './atlas.js';

export const SPECIES = {
  fir: {
    type: 'conifer', H: 15, variants: 2, R: 0.145, crownBase: 0.05, shape: 0.92, whorl: 0.40, perWhorl: 6, droop: -0.20, upturn: 0.36, dihedral: 0.40, widthK: 0.80, coreK: 0.36, curtain: 0.30,
    cells: [CELL.firA, CELL.firB], bark: 'barkFir', barkTint: [0.150, 0.115, 0.085], trunkR: 0.0105, lean: 0.004,
    tint: [0.080, 0.180, 0.088], wood: [0.13, 0.095, 0.07], transl: 0.40, flutter: [0.0040, 9.0, 13.0], bend: 0.040, branchFlex: 0.10, conifer: 1,
  },
  spruce: {
    type: 'conifer', H: 17, variants: 2, R: 0.200, crownBase: 0.10, shape: 0.84, whorl: 0.50, perWhorl: 6, droop: -0.36, upturn: 0.62, dihedral: 0.58, widthK: 0.78, coreK: 0.32, curtain: 0.34,
    cells: [CELL.spruceA, CELL.spruceB], bark: 'barkFir', barkTint: [0.150, 0.115, 0.085], trunkR: 0.011, lean: 0.005,
    tint: [0.084, 0.192, 0.120], wood: [0.14, 0.10, 0.07], transl: 0.38, flutter: [0.0040, 8.0, 12.0], bend: 0.045, branchFlex: 0.12, conifer: 1,
  },
  pine: {
    type: 'pine', H: 22, variants: 2, R: 0.26, crownBase: 0.42, whorl: 1.05, perWhorl: 4, droop: -0.14, upturn: 0.28,      // R: the base limb is 0.26 H long, the broad crown of a mature white pine (0.20 left a sapling's crown)
    cells: [CELL.pineA, CELL.pineB], bark: 'barkPine', barkTint: [0.230, 0.145, 0.095], trunkR: 0.0105, lean: 0.012,
    tint: [0.076, 0.182, 0.116], wood: [0.17, 0.11, 0.075], transl: 0.40, flutter: [0.0065, 6.0, 9.0], bend: 0.050, branchFlex: 0.16, conifer: 1,
  },
  maple: {
    type: 'deciduous', H: 15, variants: 2, stems: [1, 1], trunkH: 0.25, crownBaseY: 0.24, limbs: 4, limbAngle: 40 * DEG, limbLen: 0.42, levels: 3, side: [1, 1], sideProb: 0.80, end: [2, 2],
    angle: [50 * DEG, 46 * DEG, 40 * DEG], lenRatio: [0.50, 0.50, 0.50], radRatio: [0.62, 0.62, 0.60], up: [0, 0.16, 0.10, 0.02], wander: [0.10, 0.22, 0.30, 0.36],
    taper: [0.35, 0.50, 0.55, 0.60], flexRate: [0, 0.17, 0.30, 0.50], card: 1.55, cards: 300, centreY: 0.62, crownR: 0.36,
    cells: [CELL.maple, CELL.twigA, CELL.blossom, CELL.young], bark: 'barkMaple', barkTint: [0.190, 0.155, 0.125], trunkR: 0.014,
    tint: [0.095, 0.185, 0.045], autumnA: [0.60, 0.30, 0.035], autumnB: [0.46, 0.065, 0.022], wood: [0.15, 0.115, 0.085], transl: 0.55, flutter: [0.010, 5.0, 8.0], bend: 0.030, branchFlex: 0.20, conifer: 0, blossom: 0, birch: 0,
  },
  birch: {
    type: 'deciduous', H: 14, variants: 2, stems: [1, 2], trunkH: 0.40, crownBaseY: 0.36, limbs: 5, limbAngle: 30 * DEG, limbLen: 0.46, levels: 3, side: [1, 1], sideProb: 0.75, end: [2, 2],
    angle: [42 * DEG, 40 * DEG, 38 * DEG], lenRatio: [0.50, 0.50, 0.50], radRatio: [0.55, 0.60, 0.60], up: [0, 0.12, 0.02, -0.16], wander: [0.08, 0.20, 0.28, 0.34],
    taper: [0.30, 0.50, 0.55, 0.60], flexRate: [0, 0.20, 0.34, 0.55], card: 1.25, cards: 300, centreY: 0.68, crownR: 0.20,
    cells: [CELL.birch, CELL.twigB, CELL.blossom, CELL.young], bark: 'barkBirch', barkTint: [0.78, 0.76, 0.72], trunkR: 0.0105,
    tint: [0.125, 0.225, 0.055], autumnA: [0.70, 0.52, 0.045], autumnB: [0.72, 0.44, 0.035], wood: [0.13, 0.085, 0.065], transl: 0.60, flutter: [0.012, 6.0, 9.0], bend: 0.050, branchFlex: 0.26, conifer: 0, blossom: 0, birch: 1,
  },
  aspen: {
    type: 'deciduous', H: 16, variants: 2, stems: [1, 1], trunkH: 0.46, crownBaseY: 0.44, limbs: 5, limbAngle: 32 * DEG, limbLen: 0.42, levels: 3, side: [1, 1], sideProb: 0.80, end: [2, 2],
    angle: [40 * DEG, 40 * DEG, 36 * DEG], lenRatio: [0.50, 0.50, 0.50], radRatio: [0.58, 0.60, 0.60], up: [0, 0.18, 0.08, 0.0], wander: [0.06, 0.18, 0.26, 0.32],
    taper: [0.30, 0.50, 0.55, 0.60], flexRate: [0, 0.18, 0.32, 0.50], card: 1.15, cards: 280, centreY: 0.72, crownR: 0.17,
    cells: [CELL.aspen, CELL.twigA, CELL.blossom, CELL.young], bark: 'barkBirch', barkTint: [0.50, 0.52, 0.45], trunkR: 0.010,
    tint: [0.115, 0.205, 0.055], autumnA: [0.72, 0.50, 0.035], autumnB: [0.68, 0.33, 0.025], wood: [0.19, 0.18, 0.15], transl: 0.60, flutter: [0.020, 11.0, 17.0], bend: 0.055, branchFlex: 0.24, conifer: 0, blossom: 0, birch: 0,
  },
  serviceberry: {
    type: 'deciduous', H: 4.5, variants: 1, stems: [2, 3], trunkH: 0.10, crownBaseY: 0.08, limbs: 2, limbAngle: 26 * DEG, limbLen: 0.70, levels: 2, side: [1], sideProb: 0.80, end: [2],
    angle: [40 * DEG, 40 * DEG], lenRatio: [0.55, 0.55], radRatio: [0.60, 0.60], up: [0, 0.12, 0.06], wander: [0.10, 0.24, 0.30],
    taper: [0.25, 0.50, 0.55], flexRate: [0, 0.30, 0.50], card: 0.9, cards: 110, centreY: 0.54, crownR: 0.40,
    cells: [CELL.birch, CELL.twigB, CELL.blossom, CELL.young], bark: 'barkMaple', barkTint: [0.19, 0.155, 0.125], trunkR: 0.02,
    tint: [0.105, 0.185, 0.055], autumnA: [0.58, 0.20, 0.04], autumnB: [0.46, 0.075, 0.035], wood: [0.15, 0.12, 0.10], transl: 0.55, flutter: [0.010, 7.0, 10.0], bend: 0.040, branchFlex: 0.20, conifer: 0, blossom: 1, birch: 0,
  },
};
export const SPECIES_IDS = ['fir', 'spruce', 'pine', 'maple', 'birch', 'aspen', 'serviceberry'];

// ---- small vector helpers ----------------------------------------------------------------------------------------------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
// rotate v about the unit axis k by the angle a
const rot = (v, k, a) => { const c = Math.cos(a), s = Math.sin(a), d = dot(k, v) * (1 - c), x = cross(k, v); return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d]; };
const perp = (d) => norm(Math.abs(d[1]) < 0.9 ? cross(d, [0, 1, 0]) : cross(d, [1, 0, 0]));
// a direction that leaves d at the angle a, turned by az around d
const branchDir = (d, a, az) => { const p = perp(d), q = cross(d, p); return norm(add(add(mul(d, Math.cos(a)), mul(p, Math.sin(a) * Math.cos(az))), mul(q, Math.sin(a) * Math.sin(az)))); };

const ZERO = [0, 0, 0];
// Which kind of atlas cell a layer is (stored per vertex, so the shader tells needles from leaves from bark).
const kindOf = (layer) => (layer === CELL.core ? KIND.core : layer === CELL.bark ? KIND.bark : layer === CELL.blossom ? KIND.blossom
  : (layer === CELL.twigA || layer === CELL.twigB) ? KIND.wood : (layer === CELL.maple || layer === CELL.birch || layer === CELL.aspen || layer === CELL.young) ? KIND.leaf : KIND.needle);

class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.flex = []; this.fol = []; this.cn = []; this.idx = []; this.nv = 0; }
  // cn: the card's sky-side normal (the side snow settles on); zero for wood and the core.
  v(p, n, u, v, flex, fol, cn = ZERO) {
    this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.uv.push(u, v);
    this.flex.push(flex[0], flex[1], flex[2], flex[3]); this.fol.push(fol[0], fol[1], fol[2], fol[3]); this.cn.push(cn[0], cn[1], cn[2]);
    return this.nv++;
  }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  get tris() { return this.idx.length / 3; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aFlex', new THREE.Float32BufferAttribute(this.flex, 4));     // branch bend weight, branch phase, flutter weight, card random
    g.setAttribute('aFol', new THREE.Float32BufferAttribute(this.fol, 4));       // atlas layer, ambient occlusion, tip lightness, cell kind
    g.setAttribute('aCardN', new THREE.Float32BufferAttribute(this.cn, 3));      // sky-side normal of the card (0 for wood)
    g.setIndex(this.nv > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    return g;
  }
}

// A tapered tube along a polyline (frames by parallel transport). The bark texture wraps a whole number of tiles around the
// stem, so there is no seam; for LOD1 the bark comes from the atlas instead (u around, v along).
function tube(g, pts, rads, sides, flex, fol, tile, atlasBark) {
  const n = pts.length, wraps = Math.max(1, Math.round(TAU * rads[0] / tile)), base = g.nv;
  let T = norm(sub(pts[1], pts[0])), N = Math.abs(T[1]) < 0.9 ? norm(cross(T, [0, 1, 0])) : norm(cross(T, [1, 0, 0])), len = 0;
  for (let i = 0; i < n; i++) {
    const t = norm(sub(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)]));
    if (i > 0) { T = norm(add(T, t)); N = norm(sub(N, mul(T, dot(N, T)))); len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]); }
    const B = cross(T, N);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * TAU, c = Math.cos(a), sn = Math.sin(a), nx = N[0] * c + B[0] * sn, ny = N[1] * c + B[1] * sn, nz = N[2] * c + B[2] * sn;
      const u = atlasBark ? s / sides : (s / sides) * wraps * tile, v = atlasBark ? (len * 0.7) % 1 : len;
      g.v([pts[i][0] + nx * rads[i], pts[i][1] + ny * rads[i], pts[i][2] + nz * rads[i]], [nx, ny, nz], u, v, flex[i], [fol[0], fol[1], fol[2], kindOf(fol[0])]);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < sides; s++) { const a = base + i * (sides + 1) + s, b = a + 1, c = a + sides + 1, d = c + 1; g.quad(a, b, d, c); }
}

// The shading normal of a foliage card: mostly the direction that leaves the crown, a little of the card's own facing.
function softNormal(p, cardN, soft) {
  const o = soft(p), cn = dot(cardN, o) < 0 ? mul(cardN, -1) : cardN;
  return norm(add(mul(cn, 0.35), mul(o, 0.85)));
}

// A foliage card: a strip from base along dir, size long, width wide, rolled about its axis, sagging by droop toward the tip.
// The winding puts the front face on the side of the shading normal (outward from the crown), so two-sided lighting is consistent.
function card(g, base, dir, size, width, roll, droop, o) {
  const side = rot(perp(dir), dir, roll), up = cross(dir, side), b0 = g.nv, segs = o.segs || 1, sky = up[1] >= 0 ? up : mul(up, -1);
  let p = base.slice(), d = dir.slice();
  for (let i = 0; i <= segs; i++) {
    const s = i / segs, u = 0.012 + 0.976 * s, n = softNormal(p, up, o.soft);
    const f = [lerp(o.flex0, o.flex1, s), o.phase, s, o.rnd], fol = [o.layer, lerp(o.ao0, o.ao1, s), lerp(o.tip0, o.tip1, s), kindOf(o.layer)];
    g.v(add(p, mul(side, -width * 0.5)), n, u, 0.012, f, fol, sky);
    g.v(add(p, mul(side, width * 0.5)), n, u, 0.988, f, fol, sky);
    if (i < segs) { d = norm(add(d, [0, -droop / segs, 0])); p = add(p, mul(d, size / segs)); }
  }
  for (let i = 0; i < segs; i++) { const a = b0 + i * 2; g.quad(a, a + 2, a + 3, a + 1); }
}

// A conifer branch: a spray card folded along its stem into a shallow roof (the side twigs hang down by the dihedral angle),
// drooping first and turning up toward the tip.
function coniferBranch(g, o) {
  if (o.twigs) return twigSprays(g, o);
  const dh = [Math.cos(o.az), 0, Math.sin(o.az)], s0 = [-dh[2], 0, dh[0]], K = o.segs, b0 = g.nv;
  const roll = o.roll || 0, cr = Math.cos(roll), sr = Math.sin(roll);
  const sd = [s0[0] * cr, sr, s0[2] * cr], dn = [-s0[0] * sr, cr, -s0[2] * sr];      // across the spray, and its "down", after the roll
  let p = o.base.slice();
  const stem = [p.slice()];
  for (let i = 0; i <= K; i++) {
    const s = i / K, pitch = lerp(o.pitch0, o.pitch1, Math.pow(s, 1.5));
    const hw = o.width * 0.5 * (0.15 + 0.85 * Math.exp(-Math.pow((s - 0.3) / 0.33, 2)));
    const drop = hw * Math.tan(o.dihedral), back = hw * 0.25, u = 0.012 + 0.976 * s, n = o.soft(p);
    const f = [s, o.phase, s, o.rnd], fol = [o.layer, 0.35 + 0.65 * s, s, kindOf(o.layer)];
    // each half of the folded spray has its own sky-side normal
    const t3 = [dh[0] * Math.cos(pitch), Math.sin(pitch), dh[2] * Math.cos(pitch)];
    const sky = (e) => { const c = cross(t3, e); return norm(c[1] >= 0 ? c : mul(c, -1)); };
    const eL = [-sd[0] * hw - dn[0] * drop, -sd[1] * hw - dn[1] * drop, -sd[2] * hw - dn[2] * drop];
    const eR = [sd[0] * hw - dn[0] * drop, sd[1] * hw - dn[1] * drop, sd[2] * hw - dn[2] * drop];
    const nL = sky(eL), nR = sky(eR), nC = norm(add(nL, nR));
    g.v([p[0] + eL[0] - dh[0] * back, p[1] + eL[1], p[2] + eL[2] - dh[2] * back], n, u, 0.012, f, fol, nL);
    g.v(p, n, u, 0.5, f, fol, nC);
    g.v([p[0] + eR[0] - dh[0] * back, p[1] + eR[1], p[2] + eR[2] - dh[2] * back], n, u, 0.988, f, fol, nR);
    if (i < K) { const st = o.len / K; p = [p[0] + dh[0] * Math.cos(pitch) * st, p[1] + Math.sin(pitch) * st, p[2] + dh[2] * Math.cos(pitch) * st]; stem.push(p.slice()); }
  }
  for (let i = 0; i < K; i++) { const a = b0 + i * 3; g.quad(a, a + 1, a + 4, a + 3); g.quad(a + 1, a + 2, a + 5, a + 4); }
  if (o.curtain > 0) curtain(g, o, stem, s0);
}

// Hanging twigs under the stem: a strip that uses the lower half of the spray cell, with the stem along its top edge.
function curtain(g, o, stem, s0) {
  const K = stem.length - 1, Kc = Math.max(1, K - 1), c0 = g.nv, lean = (o.rnd < 0.5 ? 1 : -1) * 0.22, k = kindOf(o.layer);
  for (let i = 0; i <= Kc; i++) {
    const s = 0.08 + 0.88 * i / Kc, fk = Math.min(K - 1e-4, s * K), i0 = Math.floor(fk), q = mix3(stem[i0], stem[i0 + 1], fk - i0);
    const hgt = o.curtain * o.len * (0.30 + 0.70 * Math.sin(Math.PI * s)), u = 0.012 + 0.976 * s, n = o.soft(q);
    const f = [s, o.phase, 0.6 * s, o.rnd];
    g.v([q[0], q[1] - 0.03, q[2]], n, u, 0.5, f, [o.layer, 0.30 + 0.30 * s, 0.35, k]);
    g.v([q[0] + s0[0] * lean * hgt, q[1] - 0.03 - hgt, q[2] + s0[2] * lean * hgt], n, u, 0.012, f, [o.layer, 0.45 + 0.35 * s, 0.8, k]);
  }
  for (let i = 0; i < Kc; i++) { const a = c0 + i * 2; g.quad(a, a + 1, a + 3, a + 2); }
}

// The same branch at twig scale (LOD0): the stem carries a pair of side sprays at every node, fanned out and drooping like the
// branchlets of a real spruce, with a spray along the stem and one leading the branch. Every spray is a card of the same atlas
// cell, so the needles come out at about a third of the size they have on one big sheet, and the branch no longer reads as a
// plate at arm's length. The random numbers come from a stream of their own, so the middle-distance template is the same tree.
function twigSprays(g, o) {
  const r = o.twigs, K = o.segs, dh = [Math.cos(o.az), 0, Math.sin(o.az)], s0 = [-dh[2], 0, dh[0]];
  const stem = [o.base.slice()];
  let p = o.base.slice();
  for (let i = 0; i < K; i++) {
    const s = (i + 0.5) / K, pitch = lerp(o.pitch0, o.pitch1, Math.pow(s, 1.5)), st = o.len / K;
    p = [p[0] + dh[0] * Math.cos(pitch) * st, p[1] + Math.sin(pitch) * st, p[2] + dh[2] * Math.cos(pitch) * st];
    stem.push(p.slice());
  }
  const at = (s) => { const fk = Math.min(K - 1e-4, Math.max(0, s * K)), i0 = Math.floor(fk); return mix3(stem[i0], stem[i0 + 1], fk - i0); };
  const along = (s) => { const pt = lerp(o.pitch0, o.pitch1, Math.pow(s, 1.5)); return norm([dh[0] * Math.cos(pt), Math.sin(pt), dh[2] * Math.cos(pt)]); };
  const half = (s) => o.width * 0.5 * (0.15 + 0.85 * Math.exp(-Math.pow((s - 0.3) / 0.33, 2)));      // the envelope of the folded sheet
  const M = Math.max(3, Math.min(6, 3 + Math.floor(o.len / 1.1)));
  for (let j = 0; j < M; j++) {
    const s = 0.10 + 0.74 * (j + 0.6 * r()) / M, q = at(s), ao = 0.35 + 0.65 * s;
    for (const side of [-1, 1]) {
      const yaw = 1.0 + 0.35 * r(), d = o.dihedral * (0.75 + 0.5 * r()), len = half(s) / Math.sin(yaw) * (0.85 + 0.3 * r());
      const hx = dh[0] * Math.cos(yaw) + s0[0] * side * Math.sin(yaw), hz = dh[2] * Math.cos(yaw) + s0[2] * side * Math.sin(yaw);
      const dir = norm([hx * Math.cos(d), -Math.sin(d), hz * Math.cos(d)]);
      card(g, [q[0], q[1] - 0.015, q[2]], dir, len, len * (0.48 + 0.14 * r()), (r() - 0.5) * 0.6, 0.12,
        { layer: o.layer, phase: o.phase, rnd: o.rnd, flex0: s, flex1: s, ao0: ao, ao1: Math.min(1, ao + 0.3), tip0: 0.6 * s, tip1: Math.min(1, s + 0.4), soft: o.soft, segs: 1 });
    }
  }
  card(g, at(0.04), along(0.3), o.len * 0.66, o.width * 0.30, (r() - 0.5) * 0.4, 0,
    { layer: o.layer, phase: o.phase, rnd: o.rnd, flex0: 0.04, flex1: 0.66, ao0: 0.35, ao1: 0.78, tip0: 0, tip1: 0.4, soft: o.soft, segs: 2 });
  card(g, at(0.66), along(0.7), o.len * 0.42, o.width * 0.26, (r() - 0.5) * 0.4, 0,
    { layer: o.layer, phase: o.phase, rnd: o.rnd, flex0: 0.66, flex1: 1, ao0: 0.78, ao1: 1, tip0: 0.4, tip1: 1, soft: o.soft, segs: 1 });
  if (o.curtain > 0) curtain(g, o, stem, s0);
}

const softConifer = (p) => norm([p[0], 0.45 * Math.hypot(p[0], p[2]) + 0.2, p[2]]);

// Root flare: the trunk widens toward the ground (a buttress) and its foot is carried below the surface, so a tree on a slope
// neither floats nor shows a cut end. at(y) gives the trunk's centre at height y.
function flare(pts, rads, fl, at, r0, lod) {
  const seq = lod ? [[-0.3, 1.55], [0.45, 1.14]] : [[-0.4, 1.9], [0.0, 1.66], [0.25, 1.34], [0.7, 1.13], [1.5, 1.02]];
  const P = [], R = [], F = [];
  for (const [y, k] of seq) { P.push(at(y)); R.push(r0 * k); F.push([0, 0, 0, 0]); }
  for (let i = 1; i < pts.length; i++) { P.push(pts[i]); R.push(rads[i]); F.push(fl[i]); }
  pts.length = rads.length = fl.length = 0;
  for (let i = 0; i < P.length; i++) { pts.push(P[i]); rads.push(R[i]); fl.push(F[i]); }
}
// A few surface roots leaving the foot of the trunk and diving into the soil (LOD0 only).
function roots(g, base, r0, seed, layer) {
  const r = rng(seed * 31 + 77), n = 4 + Math.floor(r() * 2);
  for (let k = 0; k < n; k++) {
    const a = (k + r() * 0.7) / n * TAU, len = r0 * (2.4 + 2.2 * r()), c = Math.cos(a), s = Math.sin(a), bend = (r() - 0.5) * 0.5;
    const pts = [], rads = [], fl = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4, d = r0 * 0.5 + len * t, aa = a + bend * t * t;
      pts.push([base[0] + Math.cos(aa) * d, base[1] + 0.34 * (1 - t) * (1 - t) - 0.2 * t, base[2] + Math.sin(aa) * d]);
      rads.push(r0 * (0.44 - 0.36 * t)); fl.push([0, 0, 0, 0]);
    }
    tube(g, pts, rads, 5, fl, [layer, 0.7, 0, 0], 1.0, false);
  }
}

// ---- fir and spruce ----------------------------------------------------------------------------------------------------
function genConifer(P, seed, lod, T) {
  const r = rng(seed), rt = rng(seed * 7919 + 13), H = P.H, r0 = P.trunkR * H, cb = P.crownBase * H;
  const W = (fn) => (lod ? fn(T.m, CELL.bark) : fn(T.wood, 0)), F = (fn) => (lod ? fn(T.m) : fn(T.fol));
  const lx = Math.cos(seed) * P.lean * H, lz = Math.sin(seed) * P.lean * H;
  const at = (y) => { const t = y / H; return [lx * t * t, y, lz * t * t]; };
  // trunk
  const TS = lod ? 2 : 5, pts = [], rads = [], fl = [];
  for (let i = 0; i <= TS; i++) { const t = i / TS; pts.push(at(H * t)); rads.push(r0 * (1 - 0.93 * Math.pow(t, 0.85)) + 0.012); fl.push([0, 0, 0, 0]); }
  flare(pts, rads, fl, at, rads[0], lod);
  W((g, layer) => tube(g, pts, rads, lod ? 5 : 8, fl, [layer, 0.85, 0, 0], 1.0, lod > 0));
  if (lod === 0) W((g, layer) => roots(g, [0, 0, 0], rads[0], seed, layer));
  // whorls of branches, shorter toward the top
  let y = cb, wi = 0;
  while (y < H - 0.6) {
    const t = (y - cb) / (H - cb), n = t > 0.82 ? 3 : P.perWhorl;
    const L0 = P.R * H * Math.pow(1 - t, P.shape) * (0.82 + 0.36 * r()) + 0.28, ph = r() * TAU;
    for (let k = 0; k < n; k++) {
      const az = ph + (k / n) * TAU + (r() - 0.5) * 0.55, L = L0 * (0.84 + 0.32 * r()), yy = y + (r() - 0.5) * P.whorl * 0.5;
      const pitch0 = P.droop * (0.6 + 0.8 * r()) * (1 - 0.55 * t), pitch1 = P.upturn * (0.7 + 0.6 * r());
      const layer = r() < 0.5 ? P.cells[0] : P.cells[1], phase = r(), rnd = r(), roll = (r() - 0.5) * 0.5;
      if (lod === 0 || (wi * P.perWhorl + k) % 2 === 0) {
        F((g) => coniferBranch(g, { base: at(yy), az, len: L * (lod ? 1.05 : 1), pitch0, pitch1, width: P.widthK * L * (lod ? 1.45 : 1), dihedral: P.dihedral, layer, phase, rnd, roll, curtain: P.curtain * (1 - 0.35 * t), segs: lod ? 2 : 3, soft: softConifer, twigs: lod === 0 && !Q.low ? rt : null }));
      }
    }
    y += P.whorl * (0.85 + 0.3 * r()) * (1 - 0.3 * t); wi++;
  }
  // the leader
  const top = at(H - 1.45);
  for (let k = 0; k < 2; k++) {
    F((g) => card(g, top, [0, 1, 0], 1.6, 0.8, k * Math.PI * 0.5 + 0.3, 0, { layer: P.cells[0], phase: 0.5, rnd: 0.5 + k * 0.1, flex0: 0, flex1: 0.25, ao0: 0.8, ao1: 1, tip0: 0.4, tip1: 1, soft: softConifer, segs: 1 }));
  }
  // the dark core inside the crown, so the branches read as depth rather than as see-through cards
  const cs = lod ? 8 : 20, cseg = lod ? 2 : 6;
  F((g) => {
    const b0 = g.nv;
    for (let i = 0; i <= cseg; i++) {
      const t = i / cseg, yy = lerp(cb + 0.4, H * 0.93, t), rr = (P.R * H * Math.pow(1 - t, P.shape) * P.coreK + 0.06) * (1 + 0.08 * Math.sin(i * 2.3 + seed)), c = at(yy);
      for (let s = 0; s <= cs; s++) {
        const a = (s / cs) * TAU, nx = Math.cos(a), nz = Math.sin(a);
        g.v([c[0] + nx * rr, yy, c[2] + nz * rr], [nx, 0.35, nz], (s / cs) * 2, t, [0, 0, 0, 0.5], [CELL.core, 0.3, 0, KIND.core]);
      }
    }
    for (let i = 0; i < cseg; i++) for (let s = 0; s < cs; s++) { const a = b0 + i * (cs + 1) + s, b = a + 1, c = a + cs + 1, d = c + 1; g.quad(a, c, d, b); }
  });
}

// ---- eastern white pine -----------------------------------------------------------------------------------------------
function genPine(P, seed, lod, T) {
  const r = rng(seed), H = P.H, r0 = P.trunkR * H, cb = P.crownBase * H;
  const W = (fn) => (lod ? fn(T.m, CELL.bark) : fn(T.wood, 0)), F = (fn) => (lod ? fn(T.m) : fn(T.fol));
  const lean = P.lean * H, laz = seed * 1.7;
  const at = (y) => { const t = y / H; return [Math.cos(laz) * lean * t * t, y, Math.sin(laz) * lean * t * t]; };
  const TS = lod ? 3 : 6, pts = [], rads = [], fl = [];
  for (let i = 0; i <= TS; i++) { const t = i / TS; pts.push(at(H * t)); rads.push(r0 * (1 - 0.9 * Math.pow(t, 0.9)) + 0.02); fl.push([0, 0, 0, 0]); }
  flare(pts, rads, fl, at, rads[0], lod);
  W((g, layer) => tube(g, pts, rads, lod ? 5 : 8, fl, [layer, 0.9, 0, 0], 1.2, lod > 0));
  if (lod === 0) W((g, layer) => roots(g, [0, 0, 0], rads[0], seed, layer));
  // irregular whorls of long, nearly level limbs; each limb carries short side branchlets, and a brush of needle tufts ends
  // every branchlet: the foliage of a white pine sits in soft horizontal plates at the ends of the branches
  let y = cb;
  while (y < H - 1.2) {
    const t = (y - cb) / (H - cb), prof = (1 - 0.48 * Math.pow(t, 0.85)) * (0.72 + 0.56 * r()), n = 4, ph = r() * TAU;      // the crown keeps half its width to the top
    for (let k = 0; k < n; k++) {
      const az = ph + (k / n) * TAU + (r() - 0.5) * 0.9, L = P.R * H * prof * (0.6 + 0.75 * r()), yy = y + (r() - 0.5) * 0.7;
      const pitch0 = P.droop * (0.5 + r()), pitch1 = P.upturn * (0.5 + r()), phase = r();
      const K = lod ? 1 : 3, bp = [at(yy)], bf = [[0, phase, 0, 0]], br = [Math.max(0.025, r0 * 0.26 * (1 - t * 0.6))];
      let p = bp[0].slice(), az2 = az;
      for (let i = 1; i <= K; i++) {
        const s = i / K, pitch = lerp(pitch0, pitch1, s * s), st = L / K; az2 += (r() - 0.5) * 0.25;
        p = [p[0] + Math.cos(az2) * Math.cos(pitch) * st, p[1] + Math.sin(pitch) * st, p[2] + Math.sin(az2) * Math.cos(pitch) * st];
        bp.push(p.slice()); bf.push([s, phase, 0, 0]); br.push(br[0] * (1 - 0.8 * s));
      }
      W((g, layer) => tube(g, bp, br, lod ? 3 : 4, bf, [layer, 0.8, 0, 0], 1.2, lod > 0));
      const onLimb = (s) => { const fk = Math.min(K - 1e-4, Math.max(0, s * K)), i0 = Math.floor(fk); return { p: mix3(bp[i0], bp[i0 + 1], fk - i0), d: norm(sub(bp[i0 + 1], bp[i0])), rad: lerp(br[i0], br[i0 + 1], fk - i0) }; };
      // a direction that leaves d at the yaw angle (turned about the vertical) and climbs by the angle up
      const leave = (d, yaw, up) => { const hl = Math.hypot(d[0], d[2]) || 1, hx = d[0] / hl, hz = d[2] / hl, c = Math.cos(yaw), sn = Math.sin(yaw); return norm([(hx * c - hz * sn) * Math.cos(up), Math.sin(up), (hx * sn + hz * c) * Math.cos(up)]); };
      // one spray: a card whose twig (drawn in the cell) runs from base along d, with the needles of a white pine on it. The
      // random numbers are drawn in the same order for both levels of detail, so the simplified tree keeps the sprays of the full one.
      const spray = (base, d, s, len, keep) => {
        const layer = r() < 0.5 ? P.cells[0] : P.cells[1], rnd = r(), ph2 = r(), k = 0.85 + 0.4 * r(), roll = (r() - 0.5) * (lod ? 0.7 : 1.2), size = len * k * (lod ? 0.96 : 0.8);
        if (keep) F((g) => card(g, base, d, size, size * (lod ? 0.80 : 0.62), roll, 0.10, { layer, phase: ph2, rnd, flex0: s, flex1: s + 0.5, ao0: 0.55 + 0.45 * s, ao1: 1, tip0: 0.5, tip1: 1, soft: softConifer, segs: 1 }));
      };
      // side branchlets along the outer three quarters of the limb: five sprays fanned out from each node. A card shows a
      // branchlet a metre and a half long and is kept near that size: cards of 2 to 3 m (three per node until pass 05) show
      // their needles as the lobes of a leaf at 15 m, and the crown reads as a broadleaf's.
      const nb = 5 + Math.floor(r() * 2);
      for (let j = 0; j < nb; j++) {
        const s = 0.22 + 0.74 * (j + r() * 0.8) / nb, q = onLimb(s), side = j % 2 ? 1 : -1;
        const yaw = side * (0.45 + 0.45 * r()), up = 0.05 + 0.25 * r(), bl = L * (0.22 + 0.16 * r()) * (1.15 - 0.55 * s) + 0.55;
        for (let m = 0; m < 5; m++) spray(q.p, leave(q.d, yaw + (m - 2) * 0.42 + (r() - 0.5) * 0.3, up + (m - 2) * 0.20 + 0.2 * r()), s, bl * (m === 2 ? 1 : 0.8), lod === 0 || m === 2 || m === 0 || (j % 2 === 0 && m === 4));
      }
      const e = onLimb(1);
      for (let m = 0; m < 5; m++) spray(e.p, leave(e.d, (m - 2) * 0.6 + (r() - 0.5) * 0.3, 0.05 + 0.4 * r()), 1, 1.0, lod === 0 || (m !== 1 && m !== 3));
    }
    y += P.whorl * (0.75 + 0.5 * r()) * (1 - 0.25 * t);
  }
  // the top of the crown: a few tufts reaching up
  const top = at(H - 1.7);
  for (let k = 0; k < 8; k++) {
    const a = k * 2.4 + 0.4, d = norm([Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5]), size = 0.9 * (lod ? 1.5 : 1);
    if (lod === 0 || k % 2 === 0) F((g) => card(g, top, d, size, size * 0.9, a, 0.1, { layer: P.cells[k % 2], phase: 0.3 + k * 0.2, rnd: 0.2 + k * 0.17, flex0: 0, flex1: 0.4, ao0: 0.8, ao1: 1, tip0: 0.6, tip1: 1, soft: softConifer, segs: 1 }));
  }
}

// ---- maple, birch, aspen, serviceberry --------------------------------------------------------------------------------
function genDeciduous(P, seed, lod, T) {
  const r = rng(seed), H = P.H, r0 = P.trunkR * H, centre = [0, H * P.centreY, 0];
  const W = (fn) => (lod ? fn(T.m, CELL.bark) : fn(T.wood, 0)), F = (fn) => (lod ? fn(T.m) : fn(T.fol));
  const soft = (p) => norm(sub(p, centre)), tips = [];
  // the crown envelope: an ellipsoid no branch may leave, so the twigs (and the leaf cards on them) end on its surface
  // (the wood fills the inner two thirds; the leaf cards make up the rest of the crown's radius)
  const y0 = P.crownBaseY * H, cy = (y0 + 0.93 * H) / 2, ay = (0.93 * H - y0) / 2, ER = Math.max(0.6, P.crownR * H * 0.66);
  const reach = (o, d) => {
    const ox = o[0] / ER, oy = (o[1] - cy) / ay, oz = o[2] / ER, dx = d[0] / ER, dy = d[1] / ay, dz = d[2] / ER;
    const a = dx * dx + dy * dy + dz * dz, b = ox * dx + oy * dy + oz * dz, c = ox * ox + oy * oy + oz * oz - 1, disc = b * b - a * c;
    return disc <= 0 ? 0 : (-b + Math.sqrt(disc)) / a;
  };
  const clip = (o, d, len) => Math.min(len, Math.max(0.35, 0.92 * reach(o, d)));
  let limbsN = P.limbs;
  const limb = (p, d, length, rad, level, flex0, phase) => {
    const K = level === 0 ? 5 : level === 1 ? 4 : level === 2 ? 3 : 2, w = P.wander[level];
    const pts = [p.slice()], rads = [rad], fl = [[flex0, phase, 0, 0]], seg = length / K;
    let dd = d.slice(), pp = p.slice(), f = flex0;
    for (let k = 0; k < K; k++) {
      // steer: wander, seek the light, sag under the leaves
      dd = norm([dd[0] + (r() - 0.5) * w, dd[1] + (r() - 0.5) * w * 0.6 + P.up[level], dd[2] + (r() - 0.5) * w]);
      pp = add(pp, mul(dd, seg)); f = Math.min(f + P.flexRate[level] * seg, 1.25);
      pts.push(pp.slice()); rads.push(rad * (1 - P.taper[level] * (k + 1) / K)); fl.push([f, phase, 0, 0]);
      if (level >= 1 && level < P.levels && k >= 1) {
        for (let j = 0; j < P.side[level - 1]; j++) {
          const u1 = r(), u2 = r(), u3 = r(), u4 = r(), u5 = r();
          if (u1 < P.sideProb) {
            const sd = branchDir(dd, P.angle[level - 1] * (0.75 + 0.5 * u2), u3 * TAU);
            limb(pp.slice(), sd, clip(pp, sd, length * P.lenRatio[level - 1] * (0.7 + 0.5 * u4) * (1 - 0.4 * k / K)), rads[k + 1] * P.radRatio[level - 1], level + 1, f, u5);
          }
        }
      }
    }
    if (level === 0) {
      const t0 = pts[0].slice(), td = norm(sub(pts[1], pts[0]));
      flare(pts, rads, fl, (y) => add(t0, mul(td, y)), rad, lod);
      if (lod === 0) W((g, layer) => roots(g, t0, rad, seed + Math.round(t0[0] * 100), layer));
    }
    if (lod === 0 || level <= 1) W((g, layer) => tube(g, pts, rads, lod ? (level === 0 ? 5 : 4) : (rad > 0.11 ? 8 : rad > 0.045 ? 6 : rad > 0.018 ? 4 : 3), fl, [layer, 0.85, 0, 0], 1.0, lod > 0));
    if (level < P.levels) {
      if (level === 0) {
        // the trunk divides into main limbs and a leader
        const nl = limbsN;
        for (let j = 0; j < nl; j++) {
          const u1 = r(), u2 = r(), u3 = r();
          const sd = branchDir(dd, P.limbAngle * (0.75 + 0.5 * u1), (j + 0.3 * u2) / nl * TAU);
          limb(pp.slice(), sd, clip(pp, sd, H * P.limbLen * (0.8 + 0.4 * u3)), rads[K] * P.radRatio[0] * (0.85 + 0.3 * u2), 1, f, u2);
        }
        const u4 = r(), u5 = r();
        const ld = norm([dd[0] * 0.35 + (u4 - 0.5) * 0.2, 1, dd[2] * 0.35 + (u5 - 0.5) * 0.2]);
        limb(pp.slice(), ld, clip(pp, ld, H * P.limbLen), rads[K] * P.radRatio[0], 1, f, u4);
      } else {
        const n = P.end[level - 1];
        for (let j = 0; j < n; j++) {
          const u1 = r(), u2 = r(), u3 = r(), u4 = r();
          const sd = branchDir(dd, P.angle[level - 1] * (0.7 + 0.5 * u1), (j + 0.6 * u2) / n * TAU);
          limb(pp.slice(), sd, clip(pp, sd, length * P.lenRatio[level - 1] * (0.75 + 0.4 * u3)), rads[K] * P.radRatio[level - 1] * 1.1, level + 1, f, u4);
        }
      }
    }
    // the last two levels carry the leaves: a spray at the tip and along the twig
    if (level >= P.levels - 1) {
      tips.push({ p: pp.slice(), d: dd.slice(), f, phase });
      for (let k = 1; k < K; k++) tips.push({ p: pts[k].slice(), d: norm(sub(pts[k + 1], pts[k - 1])), f: fl[k][0], phase });
    }
  };
  const stems = P.stems[0] + Math.floor(r() * (P.stems[1] - P.stems[0] + 1));
  for (let s = 0; s < stems; s++) {
    const a = r() * TAU, spread = stems > 1 ? 0.06 + 0.12 * r() : 0.02 * r(), multi = stems > 1;
    const u1 = r(), u2 = r();
    limbsN = multi ? Math.max(2, P.limbs - 2) : P.limbs;
    limb(multi ? [Math.cos(a) * 0.18, 0, Math.sin(a) * 0.18] : [0, 0, 0], norm([Math.cos(a) * spread, 1, Math.sin(a) * spread]),
      H * P.trunkH * (multi ? 0.85 + 0.3 * u1 : 1), r0 * (multi ? 0.8 : 1), 0, 0, u2);
  }
  // leaf cards: one along every twig, then side sprays dealt round-robin until the budget is used
  const budget = Math.max(P.cards, tips.length), ao = (p) => 0.35 + 0.65 * smoothstep(0.25, 0.95, Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]) / (P.crownR * H));
  let made = 0;
  const emit = (tip, kind) => {
    const idx = made++, h1 = (idx * 0.61803398875) % 1, h2 = (idx * 0.7548776662) % 1, h3 = (idx * 0.5698402910) % 1;
    if (lod && idx % 3 === 2) return;
    const out = norm(add(mul(norm(sub(tip.p, centre)), 0.6), [0, 0.35, 0]));
    const d = kind === 0 ? norm(add(mul(tip.d, 0.75), mul(out, 0.5))) : norm(add(mul(tip.d, 0.35), mul(rot(out, [0, 1, 0], h2 * TAU), 0.9)));
    const size = P.card * (0.8 + 0.5 * h1) * (lod ? 1.15 : 1);
    F((g) => card(g, tip.p, d, size, size * 0.92, h3 * TAU + kind, 0.10, { layer: P.cells[0], phase: tip.phase, rnd: h1, flex0: tip.f, flex1: Math.min(tip.f + 0.45, 1.4), ao0: ao(tip.p), ao1: 1, tip0: 0.5, tip1: 1, soft, segs: 1 }));
  };
  for (let i = 0; i < tips.length && made < budget; i++) emit(tips[i], 0);
  for (let kind = 1; kind <= 2 && made < budget; kind++) for (let i = 0; i < tips.length && made < budget; i++) emit(tips[i], kind);
  return tips.length;
}

const GEN = { conifer: genConifer, pine: genPine, deciduous: genDeciduous };

/** Build one template. Returns { H, R, wood, fol, merged, tris } (wood/fol are null for LOD1, merged is null for LOD0). */
export function buildTemplate(id, variant, lod) {
  const P = SPECIES[id], seed = 1000 + SPECIES_IDS.indexOf(id) * 97 + variant * 13;
  const T = lod ? { m: new Geo() } : { wood: new Geo(), fol: new Geo() };
  const tips = GEN[P.type](P, seed, lod, T);
  const all = lod ? T.m : T.wood, H = P.H;
  let R = 0, top = 0;
  for (let i = 0; i < all.p.length; i += 3) { R = Math.max(R, Math.hypot(all.p[i], all.p[i + 2])); top = Math.max(top, all.p[i + 1]); }
  if (!lod) for (let i = 0; i < T.fol.p.length; i += 3) { R = Math.max(R, Math.hypot(T.fol.p[i], T.fol.p[i + 2])); top = Math.max(top, T.fol.p[i + 1]); }
  return {
    id, variant, lod, H, R, top, tips: tips || 0,
    wood: lod ? null : T.wood.geometry(), fol: lod ? null : T.fol.geometry(), merged: lod ? T.m.geometry() : null,
    tris: lod ? T.m.tris : T.wood.tris + T.fol.tris, woodTris: lod ? 0 : T.wood.tris, folTris: lod ? 0 : T.fol.tris,
  };
}
