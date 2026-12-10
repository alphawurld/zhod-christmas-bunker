// heightfield.js — the one deterministic height function shared by the terrain mesh, object placement, shaders' bake and the physics.
// Pure math (no three.js) so it can also be imported by Node tests.  Units: metres. +x east, +y up, +z south (toward the lake).
import { noise2, fbm2, ridged2, smoothstep, smin, clamp, lerp, sat } from './util.js';

export const FLOOR = 3.2;    // cabin and porch floor height
export const GROUND = 2.2;   // ground height of the clearing
export const WATER = 0;      // lake surface height
export const LAKE = { cx: 0, cz: 88, rx: 90, rz: 56 };   // the lake ellipse from the spec
export const COVE = { cx: 0, cz: 38.6, rx: 17, rz: 12.9 }; // a small cove that brings the water to ~15 m from the porch steps

// Approximate signed distance (m) to the shoreline: negative inside the water, positive on land.
export function lakeDist(x, z) {
  const u = (x - LAKE.cx) / LAKE.rx, v = (z - LAKE.cz) / LAKE.rz;
  const r = Math.hypot(u, v);
  // (r-1) * R(theta): the ellipse radius in this direction; exact on the axes, a good estimate near the shore.
  let d = r > 1e-6 ? (r - 1) * r / Math.hypot(u / LAKE.rx, v / LAKE.rz) : -Math.min(LAKE.rx, LAKE.rz);
  const u2 = (x - COVE.cx) / COVE.rx, v2 = (z - COVE.cz) / COVE.rz;
  const r2 = Math.hypot(u2, v2);
  const d2 = r2 > 1e-6 ? (r2 - 1) * r2 / Math.hypot(u2 / COVE.rx, v2 / COVE.rz) : -Math.min(COVE.rx, COVE.rz);
  d = smin(d, d2, 7);
  // Irregular shoreline: two octaves of noise, quiet right in front of the cabin so the dock and the lawn stay where planned.
  const quiet = 0.35 + 0.65 * smoothstep(8, 34, Math.abs(x));
  d += quiet * (3.4 * fbm2(x * 0.019 + 11.3, z * 0.019 - 4.7, 3) + 0.9 * fbm2(x * 0.085 - 3.1, z * 0.085 + 8.2, 2));
  return d;
}

// Distance (m) from the flattened clearing around the cabin and porch (0 inside).
export function clearingDist(x, z) {
  const bx = Math.max(Math.abs(x) - 10.5, 0), bz = Math.max(Math.abs(z - 1.5) - 12.5, 0);
  return Math.hypot(bx, bz);
}

// The terrain height. One function, used everywhere.
export function heightAt(x, z) {
  const d = lakeDist(x, z);
  if (d < 0) {
    // Lake bed: a shallow shelf (lily pads, cattails) that falls away to ~6 m.
    const shelf = 0.5 * (1 - Math.exp(d / 2.4));
    const deep = 5.7 * (1 - Math.exp(d / 24));
    const bed = shelf + deep + 0.22 * fbm2(x * 0.07, z * 0.07, 3) * smoothstep(-2, -12, d);
    return WATER - bed;
  }
  const m = clearingDist(x, z);
  const inland = Math.min(d, m);                       // metres from both the shore and the clearing
  const r = Math.hypot(x, z - 40);
  const north = smoothstep(10, 260, -z);               // the valley rises behind the cabin
  let h = GROUND;
  h += 16 * smoothstep(10, 110, inland);               // wooded hills around the lake
  h += 26 * north;
  h += 60 * smoothstep(150, 700, inland);
  // Far mountains: ridged noise, only far away so the near field stays gentle.
  const mt = smoothstep(260, 1000, r);
  h += 210 * mt * Math.pow(ridged2(x / 560 + 3.3, z / 560 - 1.7, 5), 1.25);
  h += 34 * mt * fbm2(x / 190 + 9.1, z / 190 + 2.4, 3);
  // Rolling detail: meadow swells, hummocks in the forest.
  h += 2.3 * fbm2(x / 38 + 5.5, z / 38 + 1.1, 4) * smoothstep(6, 60, inland);
  h += 0.45 * fbm2(x / 8.5 - 2.2, z / 8.5 + 6.6, 3) * smoothstep(3, 28, inland);
  // Shore: the land falls to the waterline.
  h *= 1 - Math.exp(-d / 6.5);
  // The clearing is exactly GROUND (porch steps land on it).
  const clear = 1 - smoothstep(0, 9, m);
  h = lerp(h, GROUND, clear);
  return h;
}

const _n = [0, 0, 0];
export function normalAt(x, z, e = 0.25) {
  const hx = heightAt(x + e, z) - heightAt(x - e, z), hz = heightAt(x, z + e) - heightAt(x, z - e);
  const nx = -hx, ny = 2 * e, nz = -hz; const l = Math.hypot(nx, ny, nz);
  _n[0] = nx / l; _n[1] = ny / l; _n[2] = nz / l; return _n;
}
export function slopeAt(x, z) { const n = normalAt(x, z); return Math.sqrt(1 - n[1] * n[1]) / Math.max(n[1], 1e-3); }

// ---- vegetation masks (0..1) -------------------------------------------------------------------------
// West meadow: an open, gently rolling field (butterflies, wildflowers).
export function meadowMask(x, z) {
  const dx = (x + 42) / 27, dz = (z - 12) / 23;
  const e = dx * dx + dz * dz;
  return sat(1 - smoothstep(0.55, 1.0, e + 0.22 * fbm2(x * 0.05, z * 0.05, 2)));
}
// The mown lawn between the porch and the water.
export function lawnMask(x, z) {
  const a = smoothstep(15, 9, Math.abs(x)) * smoothstep(-9, -3, z) * smoothstep(27, 22, z);
  return a * (1 - meadowMask(x, z));
}
// Forest density: trees grow away from the clearing, the lawn, the meadow and the beach, below the tree line.
// `pre` may carry already-computed values { d, h, slope } (the terrain builder passes them to avoid recomputing).
export function forestMask(x, z, pre) {
  const d = pre ? pre.d : lakeDist(x, z); if (d < 2.5) return 0;
  const m = clearingDist(x, z);
  let f = smoothstep(4, 16, m);
  f *= 1 - 0.92 * lawnMask(x, z);
  f *= 1 - 0.97 * meadowMask(x, z);
  f *= smoothstep(2.5, 9, d);
  if (f <= 0) return 0;                                   // nothing grows here: skip the height and the slope
  const h = pre ? pre.h : heightAt(x, z);
  f *= 1 - smoothstep(95, 135, h);                     // tree line: the forest thins out and stops
  if (f <= 0) return 0;
  f *= 1 - smoothstep(0.75, 1.15, pre ? pre.slope : slopeAt(x, z));     // not on cliffs
  return sat(f);
}
// Worn dirt: around the cabin, under the porch, along the path to the dock.
export function dirtMask(x, z) {
  // the footprint of the cabin and its decks (x -7.6..10.2, z -5.5..9.0): the ground is worn bare within a couple of metres of it
  const bx = Math.max(Math.max(-7.9 - x, x - 10.5), 0), bz = Math.max(Math.max(-5.8 - z, z - 9.3), 0);
  const m = Math.hypot(bx, bz);
  let a = 1 - smoothstep(0.5, 2.4, m);
  // path from the porch steps to the dock (x ~ 0, z 9..25.5)
  const pz = clamp(z, 9.0, 25.5); const px = 1.1 * Math.sin((pz - 10) * 0.36);
  const pd = Math.hypot(x - px, z - pz);
  a = Math.max(a, 1 - smoothstep(0.5, 1.6, pd));
  return sat(a);
}
// The yard: the open ground around the cabin, short trodden grass between the lawn and the trees (1 inside the clearing).
export function yardMask(x, z) { return 1 - smoothstep(0, 6, clearingDist(x, z)); }
// The stone path's centre line.
export function pathX(z) { return 1.1 * Math.sin((z - 10) * 0.36); }
export const PATH = { z0: 10.6, z1: 24.6 };
