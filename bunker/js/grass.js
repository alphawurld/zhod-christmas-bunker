// grass.js — the lawn and the meadow: eleven real plants, each on its own calendar, all instanced, all bending in the local wind.
//
// Plants (a tuft is one small merged mesh in "tuft space": root at the origin, y up, metres; one InstancedBufferGeometry per
// species and 14 m tile, instances in random order so a tile can be thinned with distance by drawing fewer of them):
//   lawn    Kentucky bluegrass, red fescue, dandelion
//   meadow  timothy, meadow foxtail, switchgrass, lupine, goldenrod, New England aster
//   shore   cattail, sedge
//
// Physics of a stem in the wind (vertex shader, VERT_HOOK):
//   * every stem is a cantilever under a drag load ∝ u|u|: tip angle  th = thRef * (u/uRef)^2 * (L/H)^3  (a short stem is far
//     stiffer than a long one) and it saturates at 1.5 rad as the stem lies flat;
//   * u is the one shared wind field (wind.js / glsl.js) read at the plant's own height above the ground: log profile + gusts;
//   * the stem bends with constant curvature, so its length is kept and a bent blade gets lower instead of longer;
//   * flutter: the fine layer of the same gust field, magnified to tuft scale and carried by the wind. Its frequency is
//     speed / wavelength, so it quickens as the wind rises, and it is amplified around the stem's natural frequency (ringing);
//   * snow buries the plants: the terrain's snowpack rises over them and the snow load flattens what still stands.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
import { surface } from './surface.js';
import { GLSL_WIND } from './glsl.js';
import { heightAt, lakeDist, meadowMask, lawnMask, dirtMask, yardMask, pathX, PATH } from './heightfield.js';
import { climate } from './climate.js';
import { DECKS, STEPS, PROPS } from './layout.js';
import { rng, tableYear, sat, smoothstep, fbm2, TAU } from './util.js';

const TILE = 14;
const uPix = { value: 0.001 };          // metres per pixel at 1 m (set every frame from the lens and the canvas height)

// ---- tuft geometry -------------------------------------------------------------------------------------------------
// Vertex attributes
//   aB  = (fraction along the stem, half width of a blade | length of the stem, random, part)
//         part: 0 blade from the ground, 1 stalk, 2 head, 3 seed head, 4 leaf on a stem
//   aA  = (root of a blade + side sign | anchor of a head + head parameter)
//   aCol = colour of the part when it is in full bloom
class Tuft {
  constructor() { this.p = []; this.n = []; this.b = []; this.a = []; this.c = []; this.i = []; }
  get count() { return this.p.length / 3; }
  v(px, py, pz, nx, ny, nz, t, w, rnd, part, ax, ay, az, aw, col) {
    const k = this.count;
    this.p.push(px, py, pz); this.n.push(nx, ny, nz); this.b.push(t, w, rnd, part); this.a.push(ax, ay, az, aw); this.c.push(col[0], col[1], col[2]);
    return k;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aB', new THREE.Float32BufferAttribute(this.b, 4));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(this.a, 4));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return g;
  }
}

// A blade: a tapered strip that arches outward (lean = rest tip angle from vertical).
function blade(T, r, o) {
  const { x = 0, z = 0, yaw = 0, lean = 0.3, len = 0.2, hw = 0.004, seg = 3, col, taper = 1.6 } = o;
  const dx = Math.cos(yaw), dz = Math.sin(yaw), sx = -dz, sz = dx, rnd = r();
  const k0 = lean / len;
  let pl = -1, pr = -1;
  for (let k = 0; k <= seg; k++) {
    const t = k / seg, a = lean * t;
    const reach = lean > 1e-3 ? (1 - Math.cos(a)) / k0 : 0, y = lean > 1e-3 ? Math.sin(a) / k0 : len * t;
    const px = x + dx * reach, pz = z + dz * reach;
    const nx = -Math.sin(a) * dx, ny = Math.cos(a), nz = -Math.sin(a) * dz;
    if (k === seg) { const v = T.v(px, y, pz, nx, ny, nz, 1, 0, rnd, 0, x, 0, z, 0, col); T.tri(pl, pr, v); continue; }
    const w = hw * (1 - 0.9 * Math.pow(t, taper));
    const l = T.v(px + sx * w, y, pz + sz * w, nx, ny, nz, t, hw, rnd, 0, x, 0, z, -1, col);
    const rr = T.v(px - sx * w, y, pz - sz * w, nx, ny, nz, t, hw, rnd, 0, x, 0, z, 1, col);
    if (k > 0) { T.tri(pl, pr, rr); T.tri(pl, rr, l); }
    pl = l; pr = rr;
  }
}

// A straight stem as a thin three-sided prism. Returns its frame: tip, axis, and two perpendiculars s and u.
function stalk(T, r, o) {
  const { x = 0, z = 0, yaw = 0, lean = 0.05, len = 0.8, rad = 0.003, col } = o;
  const dx = Math.cos(yaw), dz = Math.sin(yaw), rnd = r();
  const ax = Math.sin(lean) * dx, ay = Math.cos(lean), az = Math.sin(lean) * dz;
  const sx = -dz, sz = dx;
  const ux = ay * sz, uy = az * sx - ax * sz, uz = -ay * sx;
  const base = [], top = [];
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * TAU, c = Math.cos(a), s = Math.sin(a);
    const nx = sx * c + ux * s, ny = uy * s, nz = sz * c + uz * s;
    base.push(T.v(x + nx * rad, ny * rad, z + nz * rad, nx, ny, nz, 0, len, rnd, 1, x, 0, z, 0, col));
    top.push(T.v(x + ax * len + nx * rad * 0.7, ay * len + ny * rad * 0.7, z + az * len + nz * rad * 0.7, nx, ny, nz, 1, len, rnd, 1, x, 0, z, 0, col));
  }
  for (let k = 0; k < 3; k++) { const j = (k + 1) % 3; T.tri(base[k], base[j], top[j]); T.tri(base[k], top[j], top[k]); }
  return { x: x + ax * len, y: ay * len, z: z + az * len, ax, ay, az, sx, sz, ux, uy, uz, len, rnd, bx: x, bz: z };
}
const stemPoint = (st, ts) => [st.bx + st.ax * st.len * ts, st.ay * st.len * ts, st.bz + st.az * st.len * ts];

// A spike (timothy, foxtail, cattail, lupine, sedge): a many-sided column along the stem, from its tip.
function spike(T, st, o) {
  const { len = 0.08, rad = 0.008, sides = 5, rings = 2, col, part = 2, profile } = o;
  const rows = [];
  for (let j = 0; j <= rings; j++) {
    const hp = j / rings, rr = rad * (profile ? profile(hp) : (j === 0 ? 0.75 : j === rings ? 0.55 : 1));
    const row = [];
    for (let k = 0; k < sides; k++) {
      const a = k / sides * TAU, c = Math.cos(a), s = Math.sin(a);
      const nx = st.sx * c + st.ux * s, ny = st.uy * s, nz = st.sz * c + st.uz * s;
      const cc = typeof col === 'function' ? col(hp) : col;
      row.push(T.v(st.x + st.ax * len * hp + nx * rr, st.y + st.ay * len * hp + ny * rr, st.z + st.az * len * hp + nz * rr, nx, ny, nz, 1 + len * hp / st.len, st.len, st.rnd, part, st.x, st.y, st.z, hp, cc));
    }
    rows.push(row);
  }
  for (let j = 0; j < rings; j++) for (let k = 0; k < sides; k++) { const k2 = (k + 1) % sides; T.tri(rows[j][k], rows[j][k2], rows[j + 1][k2]); T.tri(rows[j][k], rows[j + 1][k2], rows[j + 1][k]); }
  const top = rows[rings], cc = typeof col === 'function' ? col(1) : col;
  const ctr = T.v(st.x + st.ax * len * 1.04, st.y + st.ay * len * 1.04, st.z + st.az * len * 1.04, st.ax, st.ay, st.az, 1 + len * 1.04 / st.len, st.len, st.rnd, part, st.x, st.y, st.z, 1, cc);
  for (let k = 0; k < sides; k++) T.tri(top[k], top[(k + 1) % sides], ctr);
}

// A flat flower (dandelion, aster): ray florets around a raised centre. It sits at fraction ts of the stem, pushed out by off.
function flower(T, st, o) {
  const { ts = 1, off = 0, yaw = 0, rad = 0.02, rays = 8, rayW = 0.006, centre = 0.35, colRay, colCentre, lift = 0.2 } = o;
  const p0 = stemPoint(st, ts);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const ox = (st.sx * cy + st.ux * sy) * off, oy = st.uy * sy * off, oz = (st.sz * cy + st.uz * sy) * off;
  const P = (a, b, c) => [p0[0] + ox + st.sx * a + st.ux * b + st.ax * c, p0[1] + oy + st.uy * b + st.ay * c, p0[2] + oz + st.sz * a + st.uz * b + st.az * c];
  const V = (q, hp, col) => T.v(q[0], q[1], q[2], st.ax, st.ay, st.az, ts, st.len, st.rnd, 2, p0[0], p0[1], p0[2], hp, col);
  const ctr = V(P(0, 0, rad * centre * 0.6), 0.2, colCentre);
  const ring = [];
  for (let k = 0; k < rays; k++) {
    const a = k / rays * TAU, c = Math.cos(a), s = Math.sin(a), cr = rad * centre, h = rad * lift;
    const b0 = V(P(c * cr, s * cr, 0), 0.3, colCentre);
    const b1 = V(P(c * rad * 0.62 - s * rayW * 0.5, s * rad * 0.62 + c * rayW * 0.5, h * 0.6), 0.6, colRay);
    const b2 = V(P(c * rad * 0.62 + s * rayW * 0.5, s * rad * 0.62 - c * rayW * 0.5, h * 0.6), 0.6, colRay);
    const tip = V(P(c * rad, s * rad, h), 1, colRay);
    T.tri(b0, b1, b2); T.tri(b1, tip, b2);
    ring.push(b0);
  }
  for (let k = 0; k < rays; k++) T.tri(ctr, ring[k], ring[(k + 1) % rays]);
}

// A dandelion clock: fine rays all over a sphere, from the stem tip.
function clock(T, st, o) {
  const { rad = 0.03, rays = 26, col } = o;
  for (let k = 0; k < rays; k++) {
    const y = 1 - (k + 0.5) / rays * 1.7, rr = Math.sqrt(Math.max(0, 1 - y * y)), a = k * 2.399963;
    const dx = Math.cos(a) * rr, dy = y, dz = Math.sin(a) * rr, px = -dz, pz = dx, w = 0.0028;
    const v0 = T.v(st.x, st.y, st.z, dx, dy, dz, 1, st.len, st.rnd, 3, st.x, st.y, st.z, 0.2, col);
    const v1 = T.v(st.x + dx * rad + px * w, st.y + dy * rad, st.z + dz * rad + pz * w, dx, dy, dz, 1, st.len, st.rnd, 3, st.x, st.y, st.z, 1, col);
    const v2 = T.v(st.x + dx * rad - px * w, st.y + dy * rad, st.z + dz * rad - pz * w, dx, dy, dz, 1, st.len, st.rnd, 3, st.x, st.y, st.z, 1, col);
    T.tri(v0, v1, v2);
  }
}

// A flat leaflet, frond or branch: a triangle that starts at p (on a stem, at fraction ts) and points along d.
// side = the direction of its half width (default: perpendicular to d and to the stem).
function leaflet(T, st, ts, p, d, l, w, col, part, side) {
  let qx, qy, qz;
  if (side) { qx = side[0]; qy = side[1]; qz = side[2]; }
  else { qx = d[1] * st.az - d[2] * st.ay; qy = d[2] * st.ax - d[0] * st.az; qz = d[0] * st.ay - d[1] * st.ax; const ql = Math.hypot(qx, qy, qz) || 1; qx /= ql; qy /= ql; qz /= ql; }
  const nx = qy * d[2] - qz * d[1], ny = qz * d[0] - qx * d[2], nz = qx * d[1] - qy * d[0];
  const v0 = T.v(p[0] + qx * w, p[1] + qy * w, p[2] + qz * w, nx, ny, nz, ts, st.len, st.rnd, part, p[0], p[1], p[2], 0.3, col);
  const v1 = T.v(p[0] - qx * w, p[1] - qy * w, p[2] - qz * w, nx, ny, nz, ts, st.len, st.rnd, part, p[0], p[1], p[2], 0.3, col);
  const v2 = T.v(p[0] + d[0] * l, p[1] + d[1] * l, p[2] + d[2] * l, nx, ny, nz, ts, st.len, st.rnd, part, p[0], p[1], p[2], 1, col);
  T.tri(v0, v1, v2);
}

// A palmate leaf (lupine): leaflets radiating in the plane of the petiole's tip.
function palmate(T, st, o) {
  for (let k = 0; k < o.n; k++) {
    const a = k / o.n * TAU, c = Math.cos(a), s = Math.sin(a);
    leaflet(T, st, 1, [st.x, st.y, st.z], [st.sx * c + st.ux * s, st.uy * s, st.sz * c + st.uz * s], o.len, o.w, o.col, 4, [st.ax, st.ay, st.az]);
  }
}

// n blades from a small crown.
function tuftBlades(T, r, n, o) {
  for (let i = 0; i < n; i++) {
    const yaw = (i + r()) / n * TAU, rad = o.spread * Math.sqrt(r());
    blade(T, r, { x: Math.cos(yaw) * rad, z: Math.sin(yaw) * rad, yaw: yaw + r.range(-0.7, 0.7), lean: r.range(o.lean[0], o.lean[1]), len: r.range(o.len[0], o.len[1]), hw: o.hw * r.range(0.8, 1.2), seg: o.seg, col: o.col });
  }
}

// ---- the plants ----------------------------------------------------------------------------------------------------
// cal: calendar rows [day of year, height factor, head scale, dryness (0 green .. 1 straw), bloom, seed head].
// th / uref: tip angle (rad) of a stem of nominal height H in a wind of uref m/s.  f0: natural frequency (Hz).
// snow: how much of its height the plant keeps under a full snow load.  headDry: how much the heads bleach with the season.
const GREEN = [0.118, 0.205, 0.042];
const LAWN = [-17, 17, -11, 29], MEADOW = [-72, -12, -14, 40], SHORE = [-80, 44, 16, 52], BOTH = [-72, 17, -14, 40];
const S = { d: 0, m: 0, l: 0, g: 0 };
function site(x, z) {
  const d = lakeDist(x, z); if (d < 2.2) return false;
  const m = meadowMask(x, z), l = lawnMask(x, z);
  const g = Math.max(Math.max(m, l), 0.6 * yardMask(x, z)) * (1 - sat(dirtMask(x, z) * 1.25)) * smoothstep(2.2, 4.2, d);
  if (g <= 0.004) return false;
  S.d = d; S.m = m; S.l = l; S.g = g; return true;
}
const edge = (m) => smoothstep(0.1, 0.35, m) * (1 - smoothstep(0.75, 1.0, m));
const patch = (x, z, fx, fz, ox, oz, a, b) => smoothstep(a, b, fbm2(x * fx + ox, z * fz + oz, 3));
const W = {
  bluegrass(x, z) { return site(x, z) ? S.g * patch(x, z, 0.21, 0.21, 4.0, -2.0, -0.15, 0.15) : 0; },
  fescue(x, z) { return site(x, z) ? S.g * (1 - patch(x, z, 0.21, 0.21, 4.0, -2.0, -0.15, 0.15)) : 0; },
  dandelion(x, z) { return site(x, z) ? S.g * (S.l * patch(x, z, 0.13, 0.13, 1.7, 6.1, 0.05, 0.3) + 0.5 * S.m * patch(x, z, 0.1, 0.1, -3.3, 2.2, 0.15, 0.4)) : 0; },
  timothy(x, z) { return site(x, z) ? S.g * S.m * patch(x, z, 0.08, 0.08, 3.1, -1.7, -0.25, 0.2) : 0; },
  foxtail(x, z) { return site(x, z) ? S.g * edge(S.m) * patch(x, z, 0.09, 0.09, -5.5, 7.1, -0.2, 0.2) : 0; },
  switchgrass(x, z) { return site(x, z) ? S.g * edge(S.m) * patch(x, z, 0.07, 0.07, 8.4, 1.9, 0.0, 0.35) : 0; },
  lupine(x, z) { return site(x, z) ? S.g * S.m * patch(x, z, 0.055, 0.055, 9.2, 4.4, 0.08, 0.32) : 0; },
  goldenrod(x, z) { return site(x, z) ? S.g * S.m * Math.max(patch(x, z, 0.06, 0.06, -7.7, 2.9, 0.02, 0.3), 0.6 * edge(S.m)) : 0; },
  aster(x, z) { return site(x, z) ? S.g * S.m * patch(x, z, 0.09, 0.09, 1.3, 8.8, 0.1, 0.38) : 0; },
  cattail(x, z) {
    const d = lakeDist(x, z); if (d < -1.2 || d > 1.9) return 0;
    return smoothstep(-1.15, -0.6, d) * (1 - smoothstep(0.8, 1.8, d)) * patch(x, z, 0.12, 0.12, 2.2, -6.6, -0.2, 0.15);
  },
  sedge(x, z) {
    const d = lakeDist(x, z); if (d < -0.4 || d > 3.1) return 0;
    return smoothstep(-0.35, 0.2, d) * (1 - smoothstep(1.6, 3.0, d)) * patch(x, z, 0.15, 0.15, -1.1, 3.7, -0.25, 0.2);
  },
};

const SPECIES = [
  { id: 'bluegrass', name: 'Kentucky bluegrass', seed: 11, dens: 20, range: 44, region: LAWN, weight: W.bluegrass, H: 0.22, th: 0.9, uref: 3.5, flut: 1.0, f0: 3.2,
    green: GREEN, straw: [0.36, 0.33, 0.15], stalk: [0.16, 0.24, 0.07], snow: 1.0, headDry: 0,
    cal: [[1, 0.42, 0, 0.75, 0, 0], [100, 0.42, 0, 0.70, 0, 0], [125, 0.85, 0, 0.15, 0, 0], [150, 1.0, 0, 0, 0, 0], [200, 1.0, 0, 0, 0, 0], [250, 0.95, 0, 0.25, 0, 0], [290, 0.8, 0, 0.45, 0, 0], [330, 0.5, 0, 0.7, 0, 0], [365, 0.42, 0, 0.75, 0, 0]],
    build(T, r) { tuftBlades(T, r, 8, { spread: 0.035, len: [0.10, 0.22], hw: 0.0042, lean: [0.15, 0.7], seg: 3, col: GREEN }); } },
  { id: 'fescue', name: 'red fescue', seed: 12, dens: 20, range: 44, region: LAWN, weight: W.fescue, H: 0.30, th: 1.0, uref: 3.5, flut: 1.0, f0: 2.6,
    green: [0.085, 0.175, 0.052], straw: [0.34, 0.31, 0.15], stalk: [0.13, 0.21, 0.07], snow: 1.0, headDry: 0,
    cal: [[1, 0.4, 0, 0.7, 0, 0], [105, 0.4, 0, 0.65, 0, 0], [130, 0.85, 0, 0.1, 0, 0], [155, 1, 0, 0, 0, 0], [215, 1, 0, 0, 0, 0], [255, 0.95, 0, 0.15, 0, 0], [295, 0.8, 0, 0.4, 0, 0], [335, 0.5, 0, 0.65, 0, 0], [365, 0.4, 0, 0.7, 0, 0]],
    build(T, r) { tuftBlades(T, r, 8, { spread: 0.04, len: [0.16, 0.30], hw: 0.0036, lean: [0.4, 1.15], seg: 3, col: GREEN }); } },
  { id: 'dandelion', name: 'dandelion', seed: 13, dens: 0.55, range: 40, region: BOTH, weight: W.dandelion, H: 0.26, th: 0.7, uref: 4.5, flut: 0.8, f0: 3.0,
    green: [0.110, 0.210, 0.045], straw: [0.33, 0.30, 0.14], stalk: [0.30, 0.36, 0.16], snow: 1.0, headDry: 0,
    cal: [[1, 0.5, 0, 0.8, 0, 0], [100, 0.5, 0, 0.7, 0, 0], [116, 0.9, 0.3, 0.1, 0, 0], [128, 1, 1, 0, 1, 0], [150, 1, 1, 0, 1, 0], [160, 1, 0.25, 0, 0.2, 1], [200, 1, 0, 0, 0, 1], [216, 1, 0, 0.1, 0, 0], [270, 0.9, 0, 0.3, 0, 0], [320, 0.6, 0, 0.6, 0, 0], [365, 0.5, 0, 0.8, 0, 0]],
    build(T, r) {
      for (let i = 0; i < 7; i++) { const yaw = (i + r()) / 7 * TAU; blade(T, r, { x: Math.cos(yaw) * 0.01, z: Math.sin(yaw) * 0.01, yaw, lean: r.range(1.0, 1.45), len: r.range(0.08, 0.14), hw: r.range(0.009, 0.013), seg: 2, col: GREEN, taper: 3 }); }
      for (let i = 0; i < 2; i++) {
        const st = stalk(T, r, { x: r.range(-0.02, 0.02), z: r.range(-0.02, 0.02), yaw: r() * TAU, lean: r.range(0.05, 0.3), len: r.range(0.16, 0.26), rad: 0.0022, col: [0.30, 0.36, 0.16] });
        flower(T, st, { rad: 0.024, rays: 12, rayW: 0.007, centre: 0.34, colRay: [0.95, 0.70, 0.03], colCentre: [0.85, 0.48, 0.02], lift: 0.25 });
        clock(T, st, { rad: 0.03, rays: 26, col: [0.86, 0.86, 0.80] });
      }
    } },
  { id: 'timothy', name: 'timothy', seed: 14, dens: 1.3, range: 80, region: MEADOW, weight: W.timothy, H: 0.95, th: 1.15, uref: 6, flut: 1.0, f0: 1.7,
    green: [0.120, 0.215, 0.055], straw: [0.42, 0.36, 0.17], stalk: [0.26, 0.30, 0.12], snow: 0.5, headDry: 1,
    cal: [[1, 0.22, 0.1, 1, 1, 0], [105, 0.22, 0.05, 0.9, 1, 0], [140, 0.75, 0, 0.2, 0, 0], [152, 0.95, 0.3, 0.05, 1, 0], [168, 1, 1, 0, 1, 0], [243, 1, 1, 0.75, 1, 0], [265, 0.98, 0.8, 0.95, 1, 0], [292, 0.9, 0.45, 1, 1, 0], [332, 0.4, 0.2, 1, 1, 0], [365, 0.22, 0.1, 1, 1, 0]],
    build(T, r) {
      tuftBlades(T, r, 5, { spread: 0.03, len: [0.25, 0.45], hw: 0.004, lean: [0.2, 0.7], seg: 3, col: GREEN });
      const n = 2 + (r() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const st = stalk(T, r, { x: r.range(-0.04, 0.04), z: r.range(-0.04, 0.04), yaw: r() * TAU, lean: r.range(0.02, 0.14), len: r.range(0.72, 0.95), rad: 0.0026, col: [0.26, 0.30, 0.12] });
        spike(T, st, { len: r.range(0.07, 0.10), rad: 0.0075, sides: 5, rings: 2, col: [0.30, 0.38, 0.14] });
      }
    } },
  { id: 'foxtail', name: 'meadow foxtail', seed: 15, dens: 0.9, range: 80, region: MEADOW, weight: W.foxtail, H: 0.80, th: 1.15, uref: 6, flut: 1.0, f0: 1.9,
    green: [0.135, 0.225, 0.065], straw: [0.40, 0.36, 0.18], stalk: [0.26, 0.31, 0.13], snow: 0.5, headDry: 0.8,
    cal: [[1, 0.25, 0.05, 0.9, 1, 0], [100, 0.25, 0, 0.8, 0, 0], [130, 0.8, 0, 0.1, 0, 0], [135, 0.9, 0.3, 0.05, 1, 0], [150, 1, 1, 0, 1, 0], [200, 1, 1, 0.1, 1, 0], [225, 0.98, 0.6, 0.5, 1, 0], [260, 0.9, 0.2, 0.8, 1, 0], [290, 0.8, 0.05, 0.9, 1, 0], [335, 0.35, 0, 0.9, 1, 0], [365, 0.25, 0.05, 0.9, 1, 0]],
    build(T, r) {
      tuftBlades(T, r, 5, { spread: 0.035, len: [0.25, 0.5], hw: 0.0045, lean: [0.25, 0.8], seg: 3, col: GREEN });
      for (let i = 0; i < 2; i++) {
        const st = stalk(T, r, { x: r.range(-0.04, 0.04), z: r.range(-0.04, 0.04), yaw: r() * TAU, lean: r.range(0.05, 0.25), len: r.range(0.55, 0.8), rad: 0.0026, col: [0.26, 0.31, 0.13] });
        spike(T, st, { len: r.range(0.055, 0.07), rad: 0.011, sides: 5, rings: 2, col: [0.60, 0.64, 0.40] });
      }
    } },
  { id: 'switchgrass', name: 'switchgrass', seed: 16, dens: 0.5, range: 85, region: MEADOW, weight: W.switchgrass, H: 1.35, th: 1.2, uref: 7, flut: 1.0, f0: 1.4,
    green: [0.130, 0.220, 0.060], straw: [0.50, 0.40, 0.13], stalk: [0.34, 0.33, 0.14], snow: 0.45, headDry: 0.6,
    cal: [[1, 0.2, 0.2, 1, 1, 0], [110, 0.2, 0.1, 0.9, 1, 0], [150, 0.7, 0, 0.1, 0, 0], [185, 1, 0, 0, 0, 0], [205, 1, 0.2, 0, 1, 0], [232, 1, 1, 0.05, 1, 0], [270, 1, 1, 0.5, 1, 0], [304, 0.95, 1, 0.95, 1, 0], [330, 0.85, 0.5, 1, 1, 0], [350, 0.4, 0.2, 1, 1, 0], [365, 0.2, 0.2, 1, 1, 0]],
    build(T, r) {
      tuftBlades(T, r, 7, { spread: 0.05, len: [0.6, 1.1], hw: 0.006, lean: [0.2, 0.9], seg: 3, col: GREEN });
      for (let i = 0; i < 3; i++) {
        const st = stalk(T, r, { x: r.range(-0.06, 0.06), z: r.range(-0.06, 0.06), yaw: r() * TAU, lean: r.range(0.05, 0.2), len: r.range(1.0, 1.35), rad: 0.003, col: [0.34, 0.33, 0.14] });
        for (let k = 0; k < 6; k++) {                                   // the airy panicle: thin branches from the top of the stem
          const ts = 0.84 + 0.16 * k / 5, a = k * 2.4 + i, c = Math.cos(a), s = Math.sin(a);
          const rx = st.sx * c + st.ux * s, ry = st.uy * s, rz = st.sz * c + st.uz * s;
          leaflet(T, st, ts, stemPoint(st, ts), [st.ax * 0.72 + rx * 0.69, st.ay * 0.72 + ry * 0.69, st.az * 0.72 + rz * 0.69], r.range(0.11, 0.17) * (1.15 - 0.5 * (ts - 0.84) / 0.16), 0.007, [0.55, 0.47, 0.25], 2);
        }
      }
    } },
  { id: 'lupine', name: 'lupine', seed: 17, dens: 0.3, range: 70, region: MEADOW, weight: W.lupine, H: 0.85, th: 0.9, uref: 6.5, flut: 0.7, f0: 2.0,
    green: [0.080, 0.170, 0.065], straw: [0.36, 0.32, 0.16], stalk: [0.10, 0.19, 0.07], snow: 0.6, headDry: 0.25,
    cal: [[1, 0.3, 0, 0.9, 0, 0], [105, 0.3, 0, 0.8, 0, 0], [135, 0.85, 0, 0, 0, 0], [142, 0.9, 0.3, 0, 0, 0], [158, 1, 1, 0, 1, 0], [181, 1, 1, 0, 1, 0], [200, 1, 0.7, 0.05, 0, 0], [240, 0.95, 0.3, 0.15, 0, 0], [270, 0.85, 0, 0.4, 0, 0], [320, 0.4, 0, 0.9, 0, 0], [365, 0.3, 0, 0.9, 0, 0]],
    build(T, r) {
      for (let i = 0; i < 6; i++) {
        const st = stalk(T, r, { x: r.range(-0.03, 0.03), z: r.range(-0.03, 0.03), yaw: (i + r()) / 6 * TAU, lean: r.range(0.3, 0.95), len: r.range(0.22, 0.4), rad: 0.0022, col: [0.10, 0.19, 0.07] });
        palmate(T, st, { n: 6, len: r.range(0.055, 0.075), w: 0.009, col: [0.080, 0.170, 0.065] });
      }
      for (let i = 0; i < 2; i++) {
        const st = stalk(T, r, { x: r.range(-0.03, 0.03), z: r.range(-0.03, 0.03), yaw: r() * TAU, lean: r.range(0.02, 0.12), len: r.range(0.55, 0.8), rad: 0.003, col: [0.10, 0.19, 0.07] });
        spike(T, st, { len: r.range(0.18, 0.26), rad: 0.026, sides: 4, rings: 4, col: (hp) => [0.20 + 0.38 * hp, 0.15 + 0.22 * hp, 0.62 + 0.08 * hp],
          profile: (hp) => (0.45 + 0.55 * (1 - hp)) * (0.86 + 0.14 * Math.cos(hp * 18)) });
      }
    } },
  { id: 'goldenrod', name: 'goldenrod', seed: 18, dens: 0.4, range: 75, region: MEADOW, weight: W.goldenrod, H: 1.0, th: 1.0, uref: 6.5, flut: 0.8, f0: 1.8,
    green: [0.105, 0.195, 0.050], straw: [0.40, 0.34, 0.16], stalk: [0.22, 0.26, 0.10], snow: 0.5, headDry: 0.3,
    cal: [[1, 0.25, 0.1, 1, 0, 0], [110, 0.25, 0, 0.9, 0, 0], [150, 0.8, 0, 0, 0, 0], [200, 1, 0, 0, 0, 0], [207, 1, 0.3, 0, 0.3, 0], [225, 1, 1, 0, 1, 0], [273, 1, 1, 0.1, 1, 0], [290, 0.95, 0.7, 0.4, 0.4, 0], [320, 0.8, 0.3, 0.7, 0, 0], [345, 0.35, 0.1, 0.95, 0, 0], [365, 0.25, 0.1, 1, 0, 0]],
    build(T, r) {
      const n = 3 + (r() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const st = stalk(T, r, { x: r.range(-0.06, 0.06), z: r.range(-0.06, 0.06), yaw: r() * TAU, lean: r.range(0.03, 0.15), len: r.range(0.7, 1.0), rad: 0.003, col: [0.22, 0.26, 0.10] });
        for (let k = 0; k < 6; k++) {                                   // lance leaves up the stem
          const ts = 0.16 + 0.56 * k / 5, a = k * 2.4 + i, c = Math.cos(a), s = Math.sin(a);
          const rx = st.sx * c + st.ux * s, ry = st.uy * s, rz = st.sz * c + st.uz * s;
          leaflet(T, st, ts, stemPoint(st, ts), [st.ax * 0.55 + rx * 0.83, st.ay * 0.55 + ry * 0.83, st.az * 0.55 + rz * 0.83], r.range(0.07, 0.11), 0.009, [0.105, 0.195, 0.050], 4);
        }
        for (let k = 0; k < 8; k++) {                                   // the plume: arching fronds at the top
          const ts = 0.78 + 0.22 * k / 7, a = k * 2.4 + i * 1.7, c = Math.cos(a), s = Math.sin(a);
          const rx = st.sx * c + st.ux * s, ry = st.uy * s, rz = st.sz * c + st.uz * s;
          leaflet(T, st, ts, stemPoint(st, ts), [st.ax * 0.45 + rx * 0.89, st.ay * 0.45 + ry * 0.89, st.az * 0.45 + rz * 0.89], r.range(0.06, 0.10), 0.013, [0.85, 0.60, 0.04], 2);
        }
      }
    } },
  { id: 'aster', name: 'New England aster', seed: 19, dens: 0.35, range: 75, region: MEADOW, weight: W.aster, H: 1.0, th: 1.0, uref: 6.5, flut: 0.8, f0: 1.8,
    green: [0.090, 0.170, 0.055], straw: [0.38, 0.33, 0.17], stalk: [0.20, 0.22, 0.11], snow: 0.5, headDry: 0.2,
    cal: [[1, 0.25, 0.05, 1, 0, 0], [115, 0.25, 0, 0.9, 0, 0], [160, 0.8, 0, 0, 0, 0], [215, 1, 0, 0, 0, 0], [238, 1, 0.3, 0, 0.2, 0], [252, 1, 1, 0, 1, 0], [304, 1, 1, 0.1, 1, 0], [320, 0.9, 0.5, 0.4, 0.5, 0], [345, 0.7, 0.15, 0.7, 0, 0], [365, 0.25, 0.05, 1, 0, 0]],
    build(T, r) {
      for (let i = 0; i < 3; i++) {
        const st = stalk(T, r, { x: r.range(-0.05, 0.05), z: r.range(-0.05, 0.05), yaw: r() * TAU, lean: r.range(0.05, 0.22), len: r.range(0.65, 0.95), rad: 0.003, col: [0.20, 0.22, 0.11] });
        for (let k = 0; k < 5; k++) {                                   // narrow leaves
          const ts = 0.15 + 0.5 * k / 4, a = k * 2.4 + i, c = Math.cos(a), s = Math.sin(a);
          const rx = st.sx * c + st.ux * s, ry = st.uy * s, rz = st.sz * c + st.uz * s;
          leaflet(T, st, ts, stemPoint(st, ts), [st.ax * 0.6 + rx * 0.8, st.ay * 0.6 + ry * 0.8, st.az * 0.6 + rz * 0.8], r.range(0.06, 0.09), 0.007, [0.090, 0.170, 0.055], 4);
        }
        for (let k = 0; k < 4; k++) {                                   // flowers on short pedicels
          const ts = 0.72 + 0.28 * k / 3, yaw = r() * TAU, off = k === 3 ? 0 : r.range(0.03, 0.07);
          if (off > 0) {
            const c = Math.cos(yaw), s = Math.sin(yaw), rx = st.sx * c + st.ux * s, ry = st.uy * s, rz = st.sz * c + st.uz * s;
            leaflet(T, st, ts, stemPoint(st, ts), [rx, ry, rz], off, 0.0016, [0.20, 0.22, 0.11], 4);
          }
          flower(T, st, { ts, off, yaw, rad: r.range(0.016, 0.022), rays: 7, rayW: 0.006, centre: 0.3, colRay: [0.42, 0.20, 0.62], colCentre: [0.85, 0.58, 0.06], lift: 0.15 });
        }
      }
    } },
  { id: 'cattail', name: 'cattail', seed: 20, dens: 0.55, range: 80, region: SHORE, weight: W.cattail, H: 1.7, th: 0.75, uref: 9, flut: 0.8, f0: 1.2,
    green: [0.115, 0.200, 0.060], straw: [0.44, 0.37, 0.19], stalk: [0.24, 0.27, 0.12], snow: 0.8, headDry: 0,
    cal: [[1, 0.5, 0.6, 0.85, 1, 0], [100, 0.5, 0.6, 0.8, 1, 0], [130, 0.9, 0.6, 0, 1, 0], [160, 1, 0.7, 0, 1, 0], [178, 1, 1, 0, 1, 0], [280, 1, 1, 0.1, 1, 0], [330, 0.85, 0.9, 0.6, 1, 0], [365, 0.5, 0.6, 0.85, 1, 0]],
    build(T, r) {
      tuftBlades(T, r, 6, { spread: 0.05, len: [1.1, 1.6], hw: 0.007, lean: [0.05, 0.35], seg: 4, col: GREEN });
      for (let i = 0; i < 2; i++) {
        const st = stalk(T, r, { x: r.range(-0.05, 0.05), z: r.range(-0.05, 0.05), yaw: r() * TAU, lean: r.range(0, 0.06), len: r.range(1.5, 1.7), rad: 0.004, col: [0.24, 0.27, 0.12] });
        spike(T, st, { len: 0.15, rad: 0.014, sides: 6, rings: 3, col: [0.19, 0.10, 0.045], profile: (hp) => 0.35 + 0.65 * smoothstep(0, 0.18, hp) * (1 - 0.75 * smoothstep(0.8, 1, hp)) });
      }
    } },
  { id: 'sedge', name: 'sedge', seed: 21, dens: 1.3, range: 60, region: SHORE, weight: W.sedge, H: 0.6, th: 1.1, uref: 5, flut: 1.0, f0: 2.2,
    green: [0.125, 0.215, 0.060], straw: [0.40, 0.35, 0.18], stalk: [0.24, 0.26, 0.11], snow: 0.6, headDry: 0,
    cal: [[1, 0.45, 0.3, 0.7, 1, 0], [100, 0.45, 0.2, 0.65, 1, 0], [135, 1, 0.3, 0, 1, 0], [156, 1, 1, 0, 1, 0], [240, 1, 1, 0.1, 1, 0], [280, 0.95, 0.5, 0.35, 1, 0], [320, 0.8, 0.3, 0.5, 1, 0], [365, 0.45, 0.3, 0.7, 1, 0]],
    build(T, r) {
      tuftBlades(T, r, 10, { spread: 0.05, len: [0.35, 0.65], hw: 0.0035, lean: [0.4, 1.3], seg: 3, col: GREEN });
      for (let i = 0; i < 3; i++) {
        const st = stalk(T, r, { x: r.range(-0.04, 0.04), z: r.range(-0.04, 0.04), yaw: r() * TAU, lean: r.range(0.1, 0.4), len: r.range(0.45, 0.6), rad: 0.002, col: [0.24, 0.26, 0.11] });
        spike(T, st, { len: 0.03, rad: 0.005, sides: 3, rings: 1, col: [0.30, 0.20, 0.09] });
      }
    } },
];

// ---- placement ------------------------------------------------------------------------------------------------------
// Nothing grows on the decks, the steps, the stone path, under the dock or inside the props.
function blocked(x, z, tall) {
  for (const d of DECKS) if (x > d[0] - 0.25 && x < d[2] + 0.25 && z > d[1] - 0.25 && z < d[3] + 0.25) return true;
  if (x > STEPS.x0 - 0.3 && x < STEPS.x1 + 0.3 && z > STEPS.z0 - 0.3 && z < STEPS.z1 + 0.5) return true;
  if (z > PATH.z0 - 0.4 && z < PATH.z1 + 0.4 && Math.abs(x - pathX(z)) < 0.8) return true;
  const P = PROPS;
  if (Math.hypot(x - P.firePit.x, z - P.firePit.z) < P.firePit.r + (tall ? 2.4 : 0.45)) return true;
  if (Math.hypot(x - P.flagpole.x, z - P.flagpole.z) < 0.4) return true;
  if (Math.hypot(x - P.birdFeeder.x, z - P.birdFeeder.z) < 0.45) return true;
  if (Math.hypot(x - P.snowman.x, z - P.snowman.z) < 0.8) return true;
  if (Math.hypot(x - P.xmasTreeOutdoor.x, z - P.xmasTreeOutdoor.z) < 0.9) return true;
  if (Math.hypot(x - P.sled.x, z - P.sled.z) < 0.8) return true;
  if (x > P.woodpile.x0 - 0.6 && x < P.woodpile.x1 + 0.6 && z > P.woodpile.z0 - 0.4 && z < P.woodpile.z1 + 0.4) return true;
  if (Math.hypot(x - P.choppingBlock.x, z - P.choppingBlock.z) < 0.8) return true;
  for (const c of [P.clothesline.a, P.clothesline.b]) if (Math.hypot(x - c[0], z - c[1]) < 0.35) return true;
  if (Math.abs(x - P.dock.x) < P.dock.w / 2 + 0.5 && z > P.dock.z0 - 0.5) return true;
  return false;
}

// Jittered grid, one candidate per cell, kept with probability weight(x, z).
function scatter(sp, r, dens) {
  const cell = 1 / Math.sqrt(dens), out = [];
  const [x0, x1, z0, z1] = sp.region;
  for (let j = Math.floor(z0 / cell); j < Math.ceil(z1 / cell); j++) for (let i = Math.floor(x0 / cell); i < Math.ceil(x1 / cell); i++) {
    const x = (i + r()) * cell, z = (j + r()) * cell;
    const w = sp.weight(x, z);
    if (w <= 0 || r() >= w) continue;
    if (blocked(x, z, sp.H > 0.4)) continue;
    out.push([x, heightAt(x, z) - 0.012, z, r.range(0.75, 1.25), r() * TAU, r(), r()]);
  }
  return out;
}

// ---- shaders --------------------------------------------------------------------------------------------------------
const VERT_PARS = /* glsl */`
attribute vec4 aB;        // fraction along the stem, half width (blade) or stem length (stalk, head), random, part
attribute vec4 aA;        // blades: root (xyz) and side (-1, 0, 1); heads: anchor (xyz) and head parameter
attribute vec3 aCol;      // colour of the part in full bloom
attribute vec4 iPos;      // x, y, z, scale
attribute vec4 iRot;      // cos, sin, random, tint
uniform vec4 uPA;         // height factor, head scale, dryness, bloom
uniform vec4 uPB;         // tip angle at the reference wind (rad), reference wind (m/s), flutter share, natural frequency (Hz)
uniform vec4 uPC;         // green (rgb), how much height the plant keeps under snow
uniform vec4 uPD;         // straw (rgb), seed-head scale
uniform vec4 uPE;         // stalk colour (rgb)
uniform vec4 uPF;         // fade start, fade end (m), how much the heads bleach
uniform float uPH;        // nominal height (m)
uniform float uPix;       // metres per pixel at 1 m
uniform vec3 uSeason;
varying vec3 vCol; varying float vT;
`;

const VERT_HOOK = /* glsl */`
{
  float part = aB.w, rnd = aB.z, sc = iPos.w;
  float dist = distance(iPos.xyz, cameraPosition);
  float fade = 1.0 - smoothstep(uPF.x, uPF.y, dist);
  float hf = uPA.x * uPC.w * fade;                          // height now: season, snow load and the far edge of the range
  float px = dist * uPix;
  // ---- the wind at the plant: the one shared field, at the plant's own height above the ground
  vec3 g = gustXZ(iPos.xz);
  float m = windMean(max(position.y * sc * hf, 0.0) + 0.12);
  vec2 wc = vec2(-uWindDir.y, uWindDir.x);
  vec2 al = vec2(dot(iPos.xz, uWindDir), dot(iPos.xz, wc)) + (iRot.z - 0.5) * 1.4;
  vec2 fuv = vec2(al.x - uWindOff2.x, al.y) / WIND_L2;
  // flutter: the fine layer of the gust field at tuft scale (wavelengths of 3.2 m and 1.4 m), carried at 0.55 U10, amplified near the natural frequency
  float fm = 0.55 * uWindU10;
  float r1 = log2(max(fm * 20.0 / 64.0 / uPB.w, 1e-3)), r2 = log2(max(fm * 45.0 / 64.0 / uPB.w, 1e-3));
  float g1 = 1.0 + 1.6 * exp(-r1 * r1 / 0.5), g2 = 1.0 + 1.6 * exp(-r2 * r2 / 0.5);
  float fine = (0.5 * g1 * texture(uWindTex, fuv * 4.0).z + 0.5 * g2 * texture(uWindTex, fuv * 9.0 + 0.37).z) * uWindSigma.x * uPB.z;
  vec2 wv = uWindDir * (m + g.x + fine) + wc * g.y;
  float u2 = dot(wv, wv);
  vec2 wd = wv * inversesqrt(max(u2, 1e-6));
  vec3 w3 = vec3(wd.x, 0.0, wd.y);
  vec3 k = vec3(w3.z, 0.0, -w3.x);                         // the axis that turns "up" toward the wind
  // ---- the stem: a cantilever under a drag load ∝ u|u|, bent with constant curvature
  bool ground = part < 0.5;
  float L0 = ground ? distance(position, aA.xyz) : aB.y;
  float L = L0 * sc * hf;
  float th = min(uPB.x * u2 / (uPB.y * uPB.y) * pow(L0 / uPH, 3.0) * (0.75 + 0.5 * rnd), 1.5);
  float kap = th / max(L, 1e-4);
  float sArc = aB.x * L, ks = kap * sArc;
  vec3 lp = position, ln = normal;
  if (part > 1.5 && part < 3.5) {                          // a head: it grows out of the stem tip and turns with it
    vec3 rel = (lp - aA.xyz) * (part > 2.5 ? uPD.w : uPA.y);
    vec3 rr = vec3(rel.x, 0.0, rel.z);
    rr *= max(1.0, 0.75 * px / max(length(rr), 1e-4));     // never thinner than a pixel and a half
    rel = vec3(rr.x, rel.y, rr.z);
    float c = cos(th), s = sin(th);
    rel = rel * c + cross(k, rel) * s + k * dot(k, rel) * (1.0 - c);
    ln = ln * c + cross(k, ln) * s + k * dot(k, ln) * (1.0 - c);
    lp = aA.xyz + rel;
  }
  float cs = iRot.x, sn = iRot.y;
  lp.xz = vec2(cs * lp.x - sn * lp.z, sn * lp.x + cs * lp.z);
  ln.xz = vec2(cs * ln.x - sn * ln.z, sn * ln.x + cs * ln.z);
  if (ground) {                                            // blades widen with distance so they never get thinner than a pixel
    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), ln) + vec3(1e-4, 0.0, 0.0));
    lp += side * (aA.w * aB.y * (max(1.0, 1.25 * px / max(2.0 * aB.y * sc, 1e-5)) - 1.0));
  }
  lp *= sc; lp.y *= hf;
  float dh = abs(ks) > 1e-3 ? (1.0 - cos(ks)) / kap : 0.5 * kap * sArc * sArc;
  float dv = abs(ks) > 1e-3 ? sArc - sin(ks) / kap : 0.0;
  lp += w3 * dh; lp.y -= dv;
  float c2 = cos(ks), s2 = sin(ks);
  ln = ln * c2 + cross(k, ln) * s2 + k * dot(k, ln) * (1.0 - c2);
  sWP = vec4(iPos.xyz + lp, 1.0);
  vec3 nW = normalize(mix(ln, vec3(0.0, 1.0, 0.0), 0.55));
  vWNormal = nW;
  vNormal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
  // ---- colour: the season's green or straw, with the same dry patches as the ground under it (terrain.js)
  float dryP = smoothstep(0.42, 0.78, fbm(iPos.xz * 0.31) * 0.6 + fbm(iPos.xz * 0.035) * 0.5 + uSeason.z * 0.35 - 0.08);
  float dry = clamp(uPA.z * 1.25 + (dryP - 0.5) * 0.8 * (0.3 + uPA.z) + (iRot.z - 0.5) * 0.3 - 0.08, 0.0, 1.0);
  vec3 leaf = mix(uPC.rgb, uPD.rgb, dry) * (0.78 + 0.44 * iRot.w) * mix(0.50, 1.12, smoothstep(0.0, 0.9, aB.x));
  vec3 col = leaf;
  if (part > 0.5 && part < 1.5) col = mix(leaf, uPE.rgb, 0.6);
  else if (part > 1.5 && part < 2.5) col = mix(mix(leaf, aCol, uPA.w), uPD.rgb * 1.08, dry * uPF.z) * (0.85 + 0.3 * iRot.w);
  else if (part > 2.5 && part < 3.5) col = aCol;
  vCol = col; vT = aB.x;
}
`;

const FRAG_PARS = /* glsl */`
varying vec3 vCol; varying float vT;
`;
const COLOR_HOOK = /* glsl */`
{
  diffuseColor.rgb = vCol;
  // snow sticks to the blades
  float sn = vnoise(vWPos.xz * 9.0 + vWPos.y * 5.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.85, 0.92), uSnowCover * smoothstep(0.2, 0.8, sn + (1.0 - vT) * 0.4) * 0.85);
}
`;
// thin two-sided leaves: one soft normal for both faces
const NORMAL_HOOK = /* glsl */`
normal = normalize(vNormal);
`;

// ---- build ----------------------------------------------------------------------------------------------------------
const list = [];          // one record per species
const tiles = [];         // every tile of every species
const row = [0, 0, 0, 0, 0];

function build(progress) {
  const kd = Q.low ? 0.5 : 1, kr = Q.low ? 0.75 : 1;
  let n = 0;
  for (const sp of SPECIES) {
    const r = rng(sp.seed * 7919 + 13);
    const T = new Tuft(); sp.build(T, r);
    const geo = T.geometry();
    const inst = scatter(sp, r, sp.dens * kd);
    const groups = new Map();
    for (const it of inst) { const key = Math.floor(it[0] / TILE) + ',' + Math.floor(it[2] / TILE); let g = groups.get(key); if (!g) groups.set(key, g = []); g.push(it); }
    const u = {
      uPA: { value: new THREE.Vector4(1, 0, 0, 0) },
      uPB: { value: new THREE.Vector4(sp.th, sp.uref, sp.flut, sp.f0) },
      uPC: { value: new THREE.Vector4(sp.green[0], sp.green[1], sp.green[2], sp.snow) },
      uPD: { value: new THREE.Vector4(sp.straw[0], sp.straw[1], sp.straw[2], 0) },
      uPE: { value: new THREE.Vector4(sp.stalk[0], sp.stalk[1], sp.stalk[2], 0) },
      uPF: { value: new THREE.Vector4(sp.range * 0.72 * kr, sp.range * kr, sp.headDry, 0) },
      uPH: { value: sp.H }, uPix,
    };
    const mat = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0, side: THREE.DoubleSide }),
      { id: 'grass', snow: 0, wet: 0.8, frost: 0.7, vertexNoise: true, vertexPars: GLSL_WIND + VERT_PARS, vertexHook: VERT_HOOK, fragPars: FRAG_PARS, colorHook: COLOR_HOOK, normalHook: NORMAL_HOOK, uniforms: u });
    const rec = { sp, u, mat, count: inst.length, tris: T.i.length / 3, verts: T.count, tiles: [] };
    for (const g of groups.values()) {
      for (let i = g.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = g[i]; g[i] = g[j]; g[j] = t; }      // random order: a tile thins out by drawing fewer
      const ip = new Float32Array(g.length * 4), ir = new Float32Array(g.length * 4);
      let ymin = 1e9, ymax = -1e9;
      for (let i = 0; i < g.length; i++) {
        const it = g[i]; ip[i * 4] = it[0]; ip[i * 4 + 1] = it[1]; ip[i * 4 + 2] = it[2]; ip[i * 4 + 3] = it[3];
        ir[i * 4] = Math.cos(it[4]); ir[i * 4 + 1] = Math.sin(it[4]); ir[i * 4 + 2] = it[5]; ir[i * 4 + 3] = it[6];
        ymin = Math.min(ymin, it[1]); ymax = Math.max(ymax, it[1]);
      }
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = geo.index;
      for (const name of ['position', 'normal', 'aB', 'aA', 'aCol']) ig.setAttribute(name, geo.attributes[name]);
      ig.setAttribute('iPos', new THREE.InstancedBufferAttribute(ip, 4));
      ig.setAttribute('iRot', new THREE.InstancedBufferAttribute(ir, 4));
      ig.instanceCount = g.length;
      const cx = (Math.floor(g[0][0] / TILE) + 0.5) * TILE, cz = (Math.floor(g[0][2] / TILE) + 0.5) * TILE;
      ig.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, (ymin + ymax) / 2, cz), TILE * 0.7072 + (ymax - ymin) / 2 + sp.H * 1.4 + 0.5);
      const mesh = new THREE.Mesh(ig, mat);
      mesh.name = 'grass:' + sp.id; mesh.matrixAutoUpdate = false; mesh.receiveShadow = true; mesh.castShadow = false;
      G.scene.add(mesh);
      const tile = { mesh, n: g.length, cx, cz, range: sp.range * kr, ip, ir };
      rec.tiles.push(tile); tiles.push(tile);
    }
    list.push(rec);
    if (progress) progress(++n / SPECIES.length, 'Sowing the meadow');
  }
  // where the flowers are (for the butterflies)
  G.plants = {};
  for (const rec of list) {
    if (!['dandelion', 'lupine', 'goldenrod', 'aster'].includes(rec.sp.id)) continue;
    const out = [];
    for (const t of rec.tiles) for (let i = 0; i < t.n && out.length < 160; i++) out.push({ x: t.ip[i * 4], y: t.ip[i * 4 + 1], z: t.ip[i * 4 + 2], h: rec.sp.H * t.ip[i * 4 + 3], kind: rec.sp.id });
    G.plants[rec.sp.id] = out;
  }
}

function update() {
  const cam = G.camera;
  uPix.value = 2 * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, G.height);
  let day = ((climate.day % 365) + 365) % 365; if (day < 1) day += 365;
  for (const rec of list) {
    tableYear(rec.sp.cal, day, row);
    rec.u.uPA.value.set(row[0], row[1], row[2], row[3]);
    rec.u.uPD.value.w = row[4];
  }
  const cx = cam.position.x, cz = cam.position.z;
  for (const t of tiles) {
    const d = Math.hypot(t.cx - cx, t.cz - cz);
    const vis = d < t.range + TILE * 0.71;
    t.mesh.visible = vis;
    if (vis) t.mesh.geometry.instanceCount = Math.max(1, Math.round(t.n * (1 - 0.6 * smoothstep(t.range * 0.3, t.range, d))));
  }
}

export const grass = {
  list, tiles, update, build,
  get stats() { return list.map((rec) => ({ id: rec.sp.id, tufts: rec.count, tiles: rec.tiles.length, trisPerTuft: rec.tris, vertsPerTuft: rec.verts })); },
};

register('grass', async (progress) => { build(progress); });
G.add(update);

// Automated check: every species is present, its instances are finite, and the calendars do what the brief says.
G.tests.grass = () => {
  const out = { ok: true, species: {}, tufts: 0, triangles: 0, problems: [] };
  for (const rec of list) {
    let bad = 0;
    for (const t of rec.tiles) for (let i = 0; i < t.n * 4; i++) if (!Number.isFinite(t.ip[i]) || !Number.isFinite(t.ir[i])) bad++;
    for (const name of ['position', 'aB', 'aA', 'aCol']) { const a = rec.tiles[0].mesh.geometry.attributes[name].array; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { bad++; break; } }
    out.species[rec.sp.id] = { tufts: rec.count, tiles: rec.tiles.length, trisPerTuft: rec.tris };
    out.tufts += rec.count; out.triangles += rec.count * rec.tris;
    if (!rec.count) { out.ok = false; out.problems.push(rec.sp.id + ': no tufts'); }
    if (bad) { out.ok = false; out.problems.push(rec.sp.id + ': ' + bad + ' non-finite values'); }
  }
  const cal = (id, day) => { const o = []; tableYear(SPECIES.find((s) => s.id === id).cal, day, o); return o; };
  const want = (cond, msg) => { if (!cond) { out.ok = false; out.problems.push(msg); } };
  want(cal('timothy', 200)[1] > 0.95 && cal('timothy', 130)[1] < 0.05, 'timothy spikes must be out in June-August and absent in spring');
  want(cal('timothy', 270)[2] > 0.9, 'timothy must be straw by late August');
  want(cal('dandelion', 135)[3] > 0.95 && cal('dandelion', 175)[4] > 0.95 && cal('dandelion', 135)[4] < 0.05, 'dandelion: flowers in May, then seed clocks');
  want(cal('lupine', 170)[3] > 0.95 && cal('lupine', 100)[3] < 0.05, 'lupine must bloom in June');
  want(cal('goldenrod', 250)[3] > 0.95 && cal('goldenrod', 150)[3] < 0.05, 'goldenrod must bloom in August-September');
  want(cal('aster', 280)[3] > 0.95 && cal('aster', 200)[3] < 0.05, 'aster must bloom in September-October');
  want(cal('bluegrass', 200)[0] > 0.95 && cal('bluegrass', 20)[0] < 0.5, 'grass height must follow the season');
  return out;
};
