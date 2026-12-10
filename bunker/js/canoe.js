// canoe.js — the 16 ft wood-canvas canoe moored at the end of the dock.
//
// The boat is built entirely in code: the hull is lofted through 29 cross-sections (the brief asks for about 24), each a shallow
// rounded arch; the width follows a smooth plan curve with a fine entry at the bow and a fuller stern; the sheer line sweeps up
// toward both stems. An outer skin of red canvas sits over an inner skin of cedar planking 8 mm inside it, with about 40 half-round
// cedar ribs, inwales, an outwale, fore and aft decks, two thwarts, a carved centre yoke, two woven cane seats, brass stem bands
// and a paddle stowed inside.
//
// The physics follows the brief: wind drag on the topsides, water drag on the hull, a 3.2 m bow line to the dock cleat that goes
// slack and sags and then goes taut without stretching, four-point buoyancy (bow, stern, both sides) driving heave, pitch and roll
// as damped springs, and a winter haul-out onto the shore when the lake freezes.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
import { surface } from './surface.js';
import { heightFieldTextures } from './proc.js';
import { heightAt } from './heightfield.js';
import { PROPS } from './layout.js';
import { clamp, sat, lerp, smoothstep, damp, rng, TAU } from './util.js';

// ---- the boat's real dimensions (a 16 ft wood-canvas canoe) ------------------------------------------------------
const LOA = 4.88;             // length over all (m)
const HALF = LOA / 2;         // 2.44
const BEAM = 0.86;            // maximum beam (m)
const HB = BEAM / 2;          // 0.43
const DEPTH = 0.33;           // depth amidships: the sheer down to the keel (m)
const SHEER_END = 0.55;       // the sheer at the stems, above the keel's lowest point (m)
const ROCKER = 0.20;          // how far the keel's line rises at the stems (m)
const SKIN = 0.008;           // the canvas skin: the inner skin sits 8 mm inside it (m)
const MASS = 30;              // kg
const RHO_W = 1000, RHO_A = 1.225, GRAV = 9.81;

// The drag numbers from the brief: wind on the topsides (A = 0.8 m^2), water on the hull (A = 0.15 m^2).
// The two balance at a drift speed of sqrt(rho_a Cd_a A_a / (rho_w Cd_w A_w)) * u = 8.0 % of the wind speed.
const CD_A = 1.0, AREA_A = 0.80, CD_W = 1.0, AREA_W = 0.153;

// The mooring: a 3.2 m bow line to the cleat on the dock.
const LINE_LEN = PROPS.canoeLine;                                  // 3.2 m
const TIE = new THREE.Vector3(PROPS.cleat.x, 0.62, PROPS.cleat.z);  // the cleat on the dock (0.75, 0.62, 38.2)
const DOCK = PROPS.dock;                                             // { x: 0, z0: 24.2, z1: 38.6, w: 1.8, y: 0.55 }

// Where the canoe is put down for the winter: upturned on its gunwales on the shore near the start of the dock.
const BEACH = { x: 3.0, z: 22.5 };

// The vertical modes the brief asks for, as damped springs (Hz).
// The vertical modes the brief asks for, as damped springs. The heave, pitch and roll are coupled through the water, so the
// springs are set a little above the target so that the boat's measured modes come out at 1.0, 0.9 and 0.7 Hz.
const F_HEAVE = 1.0, F_PITCH = 1.03, F_ROLL = 0.805;
const Z_HEAVE = 0.18, Z_PITCH = 0.16, Z_ROLL = 0.12;   // the damping ratios of the three modes

// Where the bow line is made fast: the stem head, just under the tip.
const TIE_LOCAL = new THREE.Vector3(HALF - 0.05, SHEER_END - 0.05, 0);

// -----------------------------------------------------------------------------------------------------------------------------
// A monotone cubic (Fritsch-Carlson) through the control points: the plan curve never overshoots and never wiggles.
function spline(pts) {
  const n = pts.length, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const d = new Array(n - 1), m = new Array(n);
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = (d[i - 1] * d[i] <= 0) ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = Math.hypot(a, b);
    if (h > 3) { m[i] = 3 * a / h * d[i]; m[i + 1] = 3 * b / h * d[i]; }
  }
  return (x) => {
    if (!(x > xs[0])) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// The plan curve: the half-beam at a station. The bow has a fine entry, the stern is fuller, and the widest point sits a
// little forward of the middle (x = +0.25).
const PLAN_BOW = spline([[0, 0], [0.15, 0.030], [0.35, 0.065], [0.60, 0.112], [0.90, 0.168], [1.25, 0.235], [1.60, 0.300], [1.90, 0.360], [2.19, 0.430]]);
const PLAN_STERN = spline([[0, 0], [0.15, 0.032], [0.35, 0.072], [0.60, 0.125], [0.90, 0.190], [1.25, 0.262], [1.65, 0.330], [2.05, 0.390], [2.69, 0.430]]);
function halfBeam(x) { return x >= 0.25 ? PLAN_BOW(HALF - x) : PLAN_STERN(x + HALF); }
// The sheer line sweeps up toward the stems; the keel's line (the rocker) lifts the ends out of the water.
function sheerY(x) { const u = Math.abs(x) / HALF; return DEPTH + (SHEER_END - DEPTH) * Math.pow(u, 2.6); }
function keelY(x) { const u = Math.abs(x) / HALF; return ROCKER * Math.pow(u, 2.5); }
// The section: a shallow rounded arch. The width grows quickly out of the keel (FLAT = 0.55 keeps the bottom nearly flat over
// half the beam, the way a cedar strip canoe is built) and then the topsides stand almost vertical. DEADRISE is the small share
// of the depth that rises linearly: it is the keel angle, so the hull is not dead flat underneath.
const DEADRISE = 0.06, FLAT = 0.40;
function sectionPoints(b, y0, D, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const th = (i / (n - 1)) * (Math.PI / 2);
    const z = b * Math.pow(Math.sin(th), FLAT);
    const t = (1 - DEADRISE) * (1 - Math.cos(th)) + DEADRISE * (2 * th / Math.PI);
    pts.push([z, y0 + D * t]);
  }
  return pts;
}
// The inner skin: the same section pushed 8 mm along the inward normal (the tangent turned by +90 degrees in the section plane).
function inwardNormal(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  let tz = b[0] - a[0], ty = b[1] - a[1];
  const l = Math.hypot(tz, ty) || 1; tz /= l; ty /= l;
  return [-ty, tz];                                  // (z, y)
}

// The stations along the hull: clustered a little toward the ends, where the plan curve turns hardest.
const NS = Q.low ? 21 : 29;      // the number of cross-sections (the brief asks for about 24)
const NP = Q.low ? 10 : 13;      // the samples per half section
function stationX(i) {
  const t = i / (NS - 1);
  const s = 0.55 * t + 0.45 * (0.5 - 0.5 * Math.cos(Math.PI * t));
  return -HALF + LOA * s;
}

// -----------------------------------------------------------------------------------------------------------------------------
// The geometry helpers.

// A surface lofted through rings of points.
function loft(rings, outwardRef) {
  const n = rings.length, m = rings[0].length;
  const pos = new Float32Array(n * m * 3), uvs = new Float32Array(n * m * 2);
  for (let i = 0; i < n; i++) {
    let u = 0;
    for (let j = 0; j < m; j++) {
      const p = rings[i][j], k = (i * m + j) * 3, k2 = (i * m + j) * 2;
      pos[k] = p[0]; pos[k + 1] = p[1]; pos[k + 2] = p[2];
      if (j > 0) { const q = rings[i][j - 1]; u += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
      uvs[k2] = u; uvs[k2 + 1] = p[0];              // the UVs are in metres: u along the section, v along the boat
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m - 1; j++) {
    const a = i * m + j, b = a + 1, c = a + m, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (outwardRef) {
    const nrm = g.attributes.normal.array, p = g.attributes.position.array;
    let dot = 0;
    for (let i = 0; i < n; i += 3) for (let j = 0; j < m; j += 3) {
      const k = (i * m + j) * 3, r = outwardRef(p[k], p[k + 1], p[k + 2]);
      dot += r[0] * nrm[k] + r[1] * nrm[k + 1] + r[2] * nrm[k + 2];
    }
    if (dot < 0) {
      for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      g.setIndex(idx); g.computeVertexNormals();
    }
  }
  return g;
}

// A profile swept along a path that runs along the length of the boat. The profile lives in the boat's section plane:
// each entry is [dz, dy, u] relative to the path point, so the trim follows the hull's curve exactly.
function sweepSection(path, profile, closed) {
  const n = path.length, m = profile.length;
  const pos = new Float32Array(n * m * 3), uvs = new Float32Array(n * m * 2);
  let run = 0;
  for (let i = 0; i < n; i++) {
    const P = path[i];
    if (i > 0) run += Math.hypot(P[0] - path[i - 1][0], P[1] - path[i - 1][1], P[2] - path[i - 1][2]);
    for (let j = 0; j < m; j++) {
      const pr = profile[j], k = (i * m + j) * 3, k2 = (i * m + j) * 2;
      pos[k] = P[0]; pos[k + 1] = P[1] + pr[1]; pos[k + 2] = P[2] + pr[0];
      uvs[k2] = run; uvs[k2 + 1] = pr[2] !== undefined ? pr[2] : j / (m - 1);
    }
  }
  const idx = [];
  const jMax = closed ? m : m - 1;
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < jMax; j++) {
    const j2 = (j + 1) % m;
    const a = i * m + j, b = i * m + j2, c = (i + 1) * m + j, d = (i + 1) * m + j2;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A closed profile swept along an arbitrary path. The profile is a closed loop in the frame of the path: each entry is
// [n, b, u], where n is along the frame's normal and b along its binormal (so a rectangle becomes a plank, a circle a tube).
function sweepClosed(path, profile, upHint) {
  const n = path.length, m = profile.length;
  const pos = new Float32Array(n * m * 3), uvs = new Float32Array(n * m * 2);
  const t = new THREE.Vector3(), nv = new THREE.Vector3(), bn = new THREE.Vector3();
  const up = new THREE.Vector3().copy(upHint || new THREE.Vector3(0, 1, 0));
  let run = 0;
  for (let i = 0; i < n; i++) {
    const P = path[i];
    const A = path[Math.max(0, i - 1)], B = path[Math.min(n - 1, i + 1)];
    t.set(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    if (t.lengthSq() < 1e-12) t.set(1, 0, 0); else t.normalize();
    nv.copy(up).cross(t);
    if (nv.lengthSq() < 1e-8) nv.set(0, 0, 1).cross(t);
    nv.normalize();
    bn.copy(t).cross(nv).normalize();
    if (i > 0) run += Math.hypot(P[0] - path[i - 1][0], P[1] - path[i - 1][1], P[2] - path[i - 1][2]);
    for (let j = 0; j < m; j++) {
      const pr = profile[j], k = (i * m + j) * 3, k2 = (i * m + j) * 2;
      pos[k] = P[0] + nv.x * pr[0] + bn.x * pr[1];
      pos[k + 1] = P[1] + nv.y * pr[0] + bn.y * pr[1];
      pos[k + 2] = P[2] + nv.z * pr[0] + bn.z * pr[1];
      uvs[k2] = run; uvs[k2 + 1] = pr[2] !== undefined ? pr[2] : j / m;
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m; j++) {
    const j2 = (j + 1) % m;
    const a = i * m + j, b = i * m + j2, c = (i + 1) * m + j, d = (i + 1) * m + j2;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the profile's orientation decides which way the normals face: check them against the profile's centre and flip if needed
  let cn = 0, cb = 0;
  for (const pr of profile) { cn += pr[0]; cb += pr[1]; }
  cn /= m; cb /= m;
  const nr = g.attributes.normal.array;
  let dot = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const pr = profile[j], k = (i * m + j) * 3;
    const dn = pr[0] - cn, db = pr[1] - cb;
    const l = Math.hypot(dn, db) || 1;
    dot += (dn / l) * nr[k] + (db / l) * nr[k + 1];
  }
  if (dot < 0) {
    for (let i = 0; i < idx.length; i += 3) { const tmp = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = tmp; }
    g.setIndex(idx); g.computeVertexNormals();
  }
  return g;
}

// A circular profile swept along an arbitrary path (the rope, the paddle's shaft).
function sweepTube(path, radius, sides, upHint) {
  const prof = [];
  for (let j = 0; j < sides; j++) { const a = j / sides * TAU; prof.push([Math.cos(a) * radius, Math.sin(a) * radius, j / sides]); }
  return sweepClosed(path, prof, upHint);
}

// Swap the UVs of a geometry: the sweep puts the arc length along the path in u, but the grain has to run along the part,
// so for the small parts u and v change places.
function swapUV(geo) {
  const uv = geo.attributes.uv.array;
  for (let i = 0; i < uv.length; i += 2) { const t = uv[i]; uv[i] = uv[i + 1]; uv[i + 1] = t; }
  geo.attributes.uv.needsUpdate = true;
  return geo;
}

// Merge a list of geometries that share a material (one draw call at most).
function mergeGeoms(list) {
  const geos = list.filter(Boolean);
  if (!geos.length) return null;
  if (geos.length === 1) return geos[0];
  let vcount = 0, icount = 0;
  for (const g of geos) { vcount += g.attributes.position.count; icount += g.index.count; }
  const pos = new Float32Array(vcount * 3), nor = new Float32Array(vcount * 3), uv = new Float32Array(vcount * 2);
  const idx = new Uint32Array(icount);
  let vo = 0, io = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
    const gi = g.index.array;
    for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
    vo += g.attributes.position.count; io += gi.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// -----------------------------------------------------------------------------------------------------------------------------
// The textures, drawn in code (proc.js).
function tiled(t, set) {
  for (const k of ['map', 'normalMap', 'roughnessMap']) {
    if (set[k]) { set[k].wrapS = set[k].wrapT = THREE.RepeatWrapping; set[k].repeat.set(1 / t, 1 / t); set[k].needsUpdate = true; }
  }
  return set;
}

// Red cotton duck: a plain over-under weave of fine threads.
function canvasTexture() {
  const size = Q.low ? 256 : 512;
  const threads = 96;
  const height = (u, v) => {
    const fu = u * threads, fv = v * threads;
    const iu = Math.floor(fu), iv = Math.floor(fv);
    const a = fu - iu, b = fv - iv;
    const over = ((iu + iv) & 1) === 0;
    const pa = Math.pow(Math.sin(a * Math.PI), 0.5), pb = Math.pow(Math.sin(b * Math.PI), 0.5);
    return (over ? pa * 0.62 + pb * 0.22 : pb * 0.62 + pa * 0.22) + 0.04 * Math.sin(u * 311.7 + v * 97.3);
  };
  const color = (u, v, h) => {
    const wear = 0.88 + 0.12 * h + 0.05 * Math.sin(u * 9.1 + v * 3.7);
    return [clamp(158 * wear, 0, 255), clamp(40 * wear, 0, 255), clamp(32 * wear, 0, 255)];
  };
  return tiled(0.34, heightFieldTextures(size, height, color, { bump: 1.7, seed: 11 }));
}

// Cedar planking: narrow strips running along the boat, each with its own tone, the grain drawn along the strip.
// The grain lines run in the v direction (the texture is used with v along the length of the part), so both the strips and the
// grain lie the way the wood actually runs.
function cedarTexture() {
  const size = Q.low ? 256 : 512;
  const planks = 9;
  const height = (u, v) => {
    const fu = u * planks, fv = v;
    const iu = Math.floor(fu), a = fu - iu;
    const edge = Math.min(a, 1 - a);
    const seam = smoothstep(0.0, 0.055, edge);
    const g = 0.5 + 0.5 * Math.sin((fu * 84 + 2.4 * Math.sin(fv * 15 + iu * 2.3) + iu * 3.1) * Math.PI);
    return seam * 0.74 + g * 0.26;
  };
  const color = (u, v, h) => {
    const iu = Math.floor(u * planks);
    const tone = 0.80 + 0.20 * Math.abs(Math.sin(iu * 12.9898 + 4.1));
    const w = 0.62 + 0.38 * h;
    return [clamp(196 * tone * w, 0, 255), clamp(142 * tone * w, 0, 255), clamp(88 * tone * w, 0, 255)];
  };
  return tiled(0.50, heightFieldTextures(size, height, color, { bump: 2.2, seed: 5 }));
}

// The trim (the ribs, the thwarts, the yoke, the frames) is clear cedar: the same grain, without the plank seams.
function trimTexture() {
  const size = Q.low ? 256 : 512;
  const height = (u, v) => {
    const g = 0.5 + 0.5 * Math.sin((u * 74 + 2.2 * Math.sin(v * 13 + 4.7)) * Math.PI);
    const fine = 0.5 + 0.5 * Math.sin((u * 190 + v * 3) * Math.PI);
    return g * 0.72 + fine * 0.28;
  };
  const color = (u, v, h) => {
    const w = 0.60 + 0.40 * h;
    return [clamp(188 * w, 0, 255), clamp(136 * w, 0, 255), clamp(84 * w, 0, 255)];
  };
  return tiled(0.36, heightFieldTextures(size, height, color, { bump: 1.9, seed: 29 }));
}

// Cane: a hand-woven panel, the strands passing over and under each other.
function caneTexture() {
  const size = Q.low ? 256 : 512;
  const strands = 30;
  const height = (u, v) => {
    const fu = u * strands, fv = v * strands;
    const iu = Math.floor(fu), iv = Math.floor(fv);
    const a = fu - iu, b = fv - iv;
    const over = ((iu + iv) & 1) === 0;
    const pa = Math.pow(Math.sin(a * Math.PI), 0.45), pb = Math.pow(Math.sin(b * Math.PI), 0.45);
    return over ? pa * 0.78 + pb * 0.26 : pb * 0.78 + pa * 0.26;
  };
  const color = (u, v, h) => {
    const w = 0.55 + 0.45 * h;
    return [clamp(214 * w, 0, 255), clamp(168 * w, 0, 255), clamp(96 * w, 0, 255)];
  };
  return tiled(0.24, heightFieldTextures(size, height, color, { bump: 2.4, seed: 17 }));
}

// Manila rope: three strands laid up with a right-hand twist.
function ropeTexture() {
  const size = Q.low ? 128 : 256;
  const lay = 7;
  const height = (u, v) => {
    const s = (u * 3 + v * lay) % 1;
    const f = Math.abs(s - 0.5) * 2;
    return Math.pow(1 - f, 0.55) * 0.9 + 0.12 * Math.sin(v * 420 + u * 90);
  };
  const color = (u, v, h) => {
    const w = 0.5 + 0.5 * h;
    return [clamp(196 * w, 0, 255), clamp(168 * w, 0, 255), clamp(112 * w, 0, 255)];
  };
  return tiled(0.10, heightFieldTextures(size, height, color, { bump: 2.6, seed: 23 }));
}

// -----------------------------------------------------------------------------------------------------------------------------
// The hydrostatics. The hull's sections are clipped by the waterline, so the boat really does float on its own shape: the ends
// lift out of the water as the boat trims, and the beam goes under as she heels.

// A polygon clipped to the half plane below the waterline, which is tilted by the boat's roll.
function clipWater(poly, wl0, tanp) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], c = poly[(i + 1) % poly.length];
    const da = a[1] - (wl0 + tanp * a[0]), dc = c[1] - (wl0 + tanp * c[0]);
    const ai = da <= 0, ci = dc <= 0;
    if (ai) out.push(a);
    if (ai !== ci) {
      const f = da / ((da - dc) || 1e-9);
      out.push([a[0] + f * (c[0] - a[0]), a[1] + f * (c[1] - a[1])]);
    }
  }
  return out;
}
// A polygon clipped to one side of the centreline (the boat's beam).
function clipSide(poly, sign) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], c = poly[(i + 1) % poly.length];
    const ai = a[0] * sign >= 0, ci = c[0] * sign >= 0;
    if (ai) out.push(a);
    if (ai !== ci) {
      const f = a[0] / ((a[0] - c[0]) || 1e-9);
      out.push([0, a[1] + f * (c[1] - a[1])]);
    }
  }
  return out;
}
// The area and the centre of a polygon (in the section plane: z across, y up).
function polyMoments(poly) {
  let area = 0, mz = 0, zmax = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], c = poly[(i + 1) % poly.length];
    const cr = a[0] * c[1] - c[0] * a[1];
    area += 0.5 * cr;
    mz += (a[0] + c[0]) * cr / 6;
    if (Math.abs(a[0]) > zmax) zmax = Math.abs(a[0]);
  }
  const A = Math.abs(area);
  return { area: A, zc: A > 1e-9 ? mz / area : 0, zmax };
}

// The boat's buoyancy: the four points, the total force and the moments about the hull's axes.
function hydrostatics(env) {
  const ax = headingAxes(st.a);
  const tanp = Math.tan(st.r);
  const G4 = [0, 0, 0, 0], X4 = [0, 0, 0, 0], Z4 = [0, 0, 0, 0], W4 = [0, 0, 0, 0];
  let kW = 0, kP = 0, kR = 0;
  const n = 36, dx = LOA / n;
  for (let i = 0; i < n; i++) {
    const x = -HALF + dx * (i + 0.5);
    const b = Math.max(0.004, halfBeam(x)), y0 = keelY(x), y1 = sheerY(x), D = y1 - y0;
    const half = sectionPoints(b, y0, D, 20);
    const poly = [];
    for (let k = 0; k < half.length; k++) poly.push([half[k][0], half[k][1]]);
    for (let k = half.length - 2; k >= 1; k--) poly.push([-half[k][0], half[k][1]]);
    // the waterline's height above this station's keel, in the boat's own frame
    const wx = st.x + x * ax.ux, wz = st.z + x * ax.uz;
    const wl0 = waveHeightAt(wx, wz, env) - st.y - (x * Math.sin(st.p) + y0);
    const below = clipWater(poly, wl0, tanp);
    if (below.length < 3) continue;
    const whole = polyMoments(below);
    if (whole.area <= 1e-9) continue;
    const w = whole.zmax * 2;                            // the waterline's width of this section
    kW += w * dx; kP += w * dx * x * x; kR += w * w * w * dx / 12;
    if (x > 0.6) { G4[0] += whole.area * dx; X4[0] += whole.area * dx * x; Z4[0] += whole.area * dx * whole.zc; W4[0] += w * dx; }
    else if (x < -0.6) { G4[1] += whole.area * dx; X4[1] += whole.area * dx * x; Z4[1] += whole.area * dx * whole.zc; W4[1] += w * dx; }
    else {
      const port = polyMoments(clipSide(below, 1)), star = polyMoments(clipSide(below, -1));
      G4[2] += port.area * dx; Z4[2] += port.area * dx * port.zc; W4[2] += port.zmax * 2 * dx;
      G4[3] += star.area * dx; Z4[3] += star.area * dx * star.zc; W4[3] += star.zmax * 2 * dx;
    }
  }
  const V = G4[0] + G4[1] + G4[2] + G4[3];
  const Fb = RHO_W * GRAV * V;                           // the buoyant force (N)
  const Mz = RHO_W * GRAV * (X4[0] + X4[1]);             // about the transverse axis: a positive moment lifts the bow
  const Mx = -RHO_W * GRAV * (Z4[2] + Z4[3]);            // about the long axis: a positive moment puts the port side down
  for (let i = 0; i < 4; i++) {
    PROBES[i].vol = G4[i]; PROBES[i].area = W4[i];
    PROBES[i].x = G4[i] > 1e-9 ? X4[i] / G4[i] : 0;
    PROBES[i].z = G4[i] > 1e-9 ? Z4[i] / G4[i] : 0;
  }
  return { Fb, Mz, Mx, Ky: RHO_W * GRAV * kW, Kp: RHO_W * GRAV * kP, Kr: RHO_W * GRAV * kR, V };
}

// -----------------------------------------------------------------------------------------------------------------------------
// The state.
const st = {
  x: 0, y: 0, z: 0,          // the hull's origin: the keel's lowest point, amidships
  a: 0, p: 0, r: 0,          // the heading (in the x-z plane), the pitch (nose up), the roll (about the bow axis)
  vx: 0, vy: 0, vz: 0,       // the velocities
  ap: 0, ar: 0, wa: 0,       // the pitch, roll and yaw rates
  mode: 'float',             // 'float' | 'toBeach' | 'beach' | 'toFloat'
  tr: 0, trFrom: null, trTo: null, trCtrl: null,
  lineOn: true,              // the bow line is made fast
  ropeFade: 1,               // the rope's opacity while the boat is being hauled out
  resets: 0,                 // how often the guard below had to put the boat back (it must stay 0)
  t: 0,
};

const root = new THREE.Group();
root.name = 'canoe';
const meshes = {};

// The four buoyancy points: bow, stern and both sides. The hull's sections are divided between them, and each point carries
// its share of the displaced water, applied at that share's centre. The numbers are filled in by hydrostatics() every step.
const PROBES = [
  { name: 'bow', x: 0, z: 0, vol: 0, area: 0 },
  { name: 'stern', x: 0, z: 0, vol: 0, area: 0 },
  { name: 'port', x: 0, z: 0, vol: 0, area: 0 },
  { name: 'starboard', x: 0, z: 0, vol: 0, area: 0 },
];
const CP_X = 0.25, CR_X = 0.0;          // the centre of lateral area and of the hull's drag
const I_YAW = MASS * LOA * LOA / 12;    // the yaw inertia
const YAW_DAMP = 40;                   // the water's yaw damping (N m s / rad)

// The boat's transform, rebuilt from the state every frame.
const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qr = new THREE.Quaternion();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _axY = new THREE.Vector3(0, 1, 0), _axX = new THREE.Vector3(1, 0, 0), _axZ = new THREE.Vector3(0, 0, 1);

function headingAxes(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { ux: c, uz: s, nx: -s, nz: c };      // the bow direction and its left-hand normal in the x-z plane
}

function buildTransform() {
  _qr.setFromAxisAngle(_axX, st.r);
  _qp.setFromAxisAngle(_axZ, st.p);
  _q.setFromAxisAngle(_axY, -st.a);
  _q.multiply(_qp).multiply(_qr);
  root.quaternion.copy(_q);
  root.position.set(st.x, st.y, st.z);
  root.updateMatrixWorld(true);
}

// A point given in the hull's local frame, in world coordinates.
function localToWorld(lx, ly, lz, out) {
  out.set(lx, ly, lz).applyQuaternion(_q);
  return out.add(_v4.set(st.x, st.y, st.z));
}

// The bow's tie point in world coordinates, computed straight from the state. The mooring constraint needs this because it
// changes the heading inside its own loop, and the boat's matrix is only rebuilt once a frame.
function tiePoint(out) {
  const cp = Math.cos(st.p), sp = Math.sin(st.p), cr = Math.cos(st.r), sr = Math.sin(st.r);
  const x = TIE_LOCAL.x, y = TIE_LOCAL.y, z = TIE_LOCAL.z;
  const y1 = y * cr - z * sr, z1 = y * sr + z * cr;      // the roll about the boat's long axis
  const x2 = x * cp - y1 * sp, y2 = x * sp + y1 * cp;   // the pitch about the transverse axis
  const ca = Math.cos(st.a), sa = Math.sin(st.a);
  return out.set(st.x + x2 * ca - z1 * sa, st.y + y2, st.z + x2 * sa + z1 * ca);
}

// -----------------------------------------------------------------------------------------------------------------------------
// The hull.
function buildHull() {
  const outer = [], inner = [];
  for (let i = 0; i < NS; i++) {
    const x = stationX(i);
    const b = Math.max(0.004, halfBeam(x)), y0 = keelY(x), y1 = sheerY(x), D = y1 - y0;
    const half = sectionPoints(b, y0, D, NP);
    const off = SKIN * smoothstep(0.015, 0.075, b);      // the offset fades out where the section is too small to take it
    const halfIn = half.map((p, k) => {
      const n = inwardNormal(half, k);
      return [p[0] + n[0] * off, p[1] + n[1] * off];
    });
    const ro = [], ri = [];
    for (let k = half.length - 1; k >= 0; k--) { ro.push([x, half[k][1], -half[k][0]]); ri.push([x, halfIn[k][1], -halfIn[k][0]]); }
    for (let k = 1; k < half.length; k++) { ro.push([x, half[k][1], half[k][0]]); ri.push([x, halfIn[k][1], halfIn[k][0]]); }
    outer.push(ro); inner.push(ri);
  }
  const gOut = loft(outer, (x, y, z) => [0, y - 0.16, z]);
  const gIn = loft(inner, (x, y, z) => [0, -(y - 0.16), -z]);
  return { gOut, gIn, outer, inner };
}

// The ribs: half-round cedar strips on the inside of the planking, following the inner section.
function buildRibs(inner) {
  const parts = [];
  const nRibs = Q.low ? 26 : 41;
  const R = 0.011;
  const NA = 6;
  for (let r = 0; r < nRibs; r++) {
    const f = 0.035 + 0.93 * (r / (nRibs - 1));
    const idx = f * (NS - 1);
    const i0 = Math.min(NS - 1, Math.floor(idx)), i1 = Math.min(NS - 1, i0 + 1), t = idx - i0;
    const ring = [];
    for (let k = 0; k < inner[i0].length; k++) {
      const p0 = inner[i0][k], p1 = inner[i1][k];
      ring.push([lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t), lerp(p0[2], p1[2], t)]);
    }
    // the inward normal along the ring, in the section plane
    const secs = ring.map(p => [p[2], p[1]]);
    const pos = [], uvs = [], idxs = [];
    let run = 0;
    for (let k = 0; k < ring.length; k++) {
      const nrm = inwardNormal(secs, k);
      if (k > 0) run += Math.hypot(ring[k][0] - ring[k - 1][0], ring[k][1] - ring[k - 1][1], ring[k][2] - ring[k - 1][2]);
      for (let j = 0; j <= NA; j++) {
        const a = -Math.PI / 2 + (j / NA) * Math.PI;
        const c = Math.cos(a), s2 = Math.sin(a);
        // the crown of the rib bulges into the boat; its edges lie flat on the planking
        pos.push(ring[k][0] + s2 * R, ring[k][1] + c * R * nrm[1], ring[k][2] + c * R * nrm[0]);
        uvs.push(run, j / NA);
      }
    }
    const stride = NA + 1;
    for (let k = 0; k < ring.length - 1; k++) for (let j = 0; j < NA; j++) {
      const a = k * stride + j, b = a + 1, c = a + stride, d = c + 1;
      idxs.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    g.setIndex(idxs); g.computeVertexNormals();
    parts.push(swapUV(g));
  }
  return parts;
}

// The inwales (inside) and the outwale (outside): the trim that runs the length of the sheer.
function buildSheerTrim(outer) {
  const parts = [];
  for (const side of [1, -1]) {
    // the inwale: a flat strip on the inside of the gunwale
    const path = [];
    for (let i = 0; i < NS; i++) {
      const ring = outer[i], x = ring[0][0];
      const g = side > 0 ? ring[ring.length - 1] : ring[0];
      const k = smoothstep(0.02, 0.09, halfBeam(x));
      path.push([x, g[1] - 0.010 * k, g[2] - side * 0.004 * k]);
    }
    const s = side;
    const profIn = [[0, 0.002], [-s * 0.004, 0], [-s * 0.011, -0.005], [-s * 0.011, -0.019], [-s * 0.005, -0.024], [0, -0.024]];
    parts.push(sweepSection(path, profIn.map((p, j) => [p[0], p[1], j / 6]), false));
    // the outwale: a rubbing strake on the outside of the sheer
    const path2 = [];
    for (let i = 0; i < NS; i++) {
      const ring = outer[i], x = ring[0][0];
      const g = side > 0 ? ring[ring.length - 1] : ring[0];
      const k = smoothstep(0.02, 0.09, halfBeam(x));
      path2.push([x, g[1] - 0.004 * k, g[2] + side * 0.002 * k]);
    }
    const profOut = [[0, 0.002], [s * 0.017, -0.005], [s * 0.017, -0.034], [s * 0.008, -0.043], [0, -0.041]];
    parts.push(sweepSection(path2, profOut.map((p, j) => [p[0], p[1], j / 5]), false));
  }
  return parts;
}

// The fore and aft decks: a small platform across the boat at each end, with a coaming.
function buildDecks(inner) {
  const parts = [];
  for (const dir of [1, -1]) {
    const idxs = [];
    for (let i = 0; i < NS; i++) { const x = inner[i][0][0]; if (dir > 0 ? x > 1.86 : x < -1.90) idxs.push(i); }
    if (idxs.length < 2) continue;
    idxs.sort((a, b) => (dir > 0 ? a - b : b - a));
    const pos = [], uvs = [], idx = [];
    const rings = [];
    for (const i of idxs) {
      const ring = inner[i], x = ring[0][0];
      const gp = ring[0], gs = ring[ring.length - 1];
      const y = Math.min(gp[1], gs[1]) - 0.004;
      rings.push([[x, y, gp[2]], [x, y, gs[2]]]);
      pos.push(x, y, gp[2], x, y, gs[2]);
      uvs.push(0, x, 0.4, x);
    }
    for (let i = 0; i < rings.length - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    g.setIndex(idx); g.computeVertexNormals();
    parts.push(g);
    // the coaming along the deck's outer edge
    const path = [];
    for (let i = 0; i < rings.length; i++) { const p = rings[i][1]; path.push([p[0], p[1] + 0.013, p[2] * 0.93]); }
    const prof = [];
    for (let j = 0; j <= 4; j++) { const a = -Math.PI / 2 + (j / 4) * Math.PI; prof.push([-Math.cos(a) * 0.009, Math.sin(a) * 0.009, j / 4]); }
    parts.push(sweepTube(path, 0.009, 6, new THREE.Vector3(0, 1, 0)));
  }
  return parts;
}

// A thwart: a plank across the boat with the classic shallow curve. The path runs across the boat and the profile is the
// plank's section, so the frame of the sweep puts the width along the boat and the thickness up.
function buildThwart(x, width, thick, drop) {
  const b = halfBeam(x) * 0.985, y0 = keelY(x), y1 = sheerY(x);
  const yTop = y0 + (y1 - y0) * drop;
  const path = [];
  const NL = 9;
  for (let i = 0; i <= NL; i++) {
    const z = lerp(-b, b, i / NL);
    path.push([x, yTop + 0.026 * (1 - Math.pow(z / b, 2)), z]);
  }
  const w = width * 0.5, h = thick;
  const prof = [
    [-w + 0.007, -h], [w - 0.007, -h], [w, -h + 0.006], [w, -0.004],
    [w - 0.007, 0], [-w + 0.007, 0], [-w, -0.004], [-w, -h + 0.006],
  ].map(p => [p[0], p[1], 0]);
  return swapUV(sweepClosed(path, prof, new THREE.Vector3(0, 1, 0)));
}

// The centre yoke: a carved wooden saddle, dished in the middle and rising to meet the gunwales at the ends.
function buildYoke() {
  const b = halfBeam(0) * 0.965;
  const path = [];
  const NL = 15;
  for (let i = 0; i <= NL; i++) {
    const z = lerp(-b, b, i / NL), t = z / b;
    // the middle is dished, the ends rise to the sheer
    const y = 0.24 + 0.09 * t * t - 0.016 * (1 - t * t);
    path.push([0, y, z]);
  }
  const w = 0.21, h = 0.032;
  const prof = [
    [-w + 0.010, -h], [w - 0.010, -h], [w, -h + 0.010], [w, -0.006],
    [w - 0.010, 0], [-w + 0.010, 0], [-w, -0.006], [-w, -h + 0.010],
  ].map(p => [p[0], p[1], 0]);
  return swapUV(sweepClosed(path, prof, new THREE.Vector3(0, 1, 0)));
}

// A cane seat: a woven panel in a thin wooden frame, spanning the boat.
function buildSeat(x) {
  const panel = [], frames = [];
  const b = halfBeam(x) * 0.92, y = keelY(x) + 0.175;
  const path = [];
  const NL = 10;
  for (let i = 0; i <= NL; i++) {
    const z = lerp(-b, b, i / NL);
    path.push([0, y + 0.010 * (1 - Math.pow(z / b, 2)), z]);
  }
  // the panel: a thin strip, 0.38 m wide, with a soft dome across the boat
  const w = 0.19, h = 0.008;
  const prof = [
    [-w + 0.006, -h], [w - 0.006, -h], [w, -h + 0.003], [w, -0.001],
    [w - 0.008, 0.003], [-w + 0.008, 0.003], [-w, -0.001], [-w, -h + 0.003],
  ].map(p => [p[0], p[1], 0]);
  panel.push(swapUV(sweepClosed(path, prof, new THREE.Vector3(0, 1, 0))));
  // the frame: a bead around the panel's edge
  const frame = [];
  for (let j = 0; j <= NL; j++) { const t = j / NL; frame.push([0, y + 0.010 * (1 - Math.pow(t * 2 - 1, 2)) + 0.002, lerp(-b, b, t)]); }
  frames.push(sweepTube(frame, 0.009, 6, new THREE.Vector3(0, 1, 0)));
  const f2 = [], f3 = [];
  for (let i = 0; i <= 8; i++) { const xx = lerp(-w, w, i / 8); f2.push([xx, y + 0.002, b]); f3.push([xx, y + 0.002, -b]); }
  frames.push(sweepTube(f2, 0.008, 6, new THREE.Vector3(0, 1, 0)));
  frames.push(sweepTube(f3, 0.008, 6, new THREE.Vector3(0, 1, 0)));
  return { panel, frames };
}

// The brass stem bands: a strip of metal wrapped around each stem.
function buildBrass() {
  const parts = [];
  for (const dir of [1, -1]) {
    const x0 = dir * (HALF - 0.002);
    const yA = keelY(dir * HALF) + 0.030, yB = sheerY(dir * HALF) - 0.012;
    const NA = 9, NY = 5;
    const pos = [], uvs = [], idx = [];
    for (let j = 0; j <= NY; j++) {
      const y = lerp(yA, yB, j / NY);
      for (let i = 0; i <= NA; i++) {
        const a = -Math.PI / 2 + (i / NA) * Math.PI;
        const r = 0.013;
        pos.push(x0 + dir * Math.cos(a) * r * 0.8, y, Math.sin(a) * r);
        uvs.push(i / NA, y);
      }
    }
    const stride = NA + 1;
    for (let j = 0; j < NY; j++) for (let i = 0; i < NA; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    g.setIndex(idx); g.computeVertexNormals();
    parts.push(g);
  }
  return parts;
}

// The paddle stowed inside: a single-blade cedar paddle lying along the boat.
function buildPaddle() {
  const parts = [];
  const shaft = [];
  for (let i = 0; i <= 8; i++) shaft.push([lerp(-0.60, 0.72, i / 8), 0, 0]);
  parts.push(sweepTube(shaft, 0.016, 8, new THREE.Vector3(0, 1, 0)));
  // the blade: a flat, slightly dished spoon shape
  const pos = [], uvs = [], idx = [];
  const NL = 12, NB = 5;
  for (let i = 0; i <= NB; i++) {
    const t = i / NB;
    const w = 0.088 * Math.sin(Math.pow(t, 0.72) * Math.PI) + 0.005;
    const th = 0.0055 * Math.sin(t * Math.PI);
    for (let j = 0; j <= NL; j++) {
      const s2 = j / NL, x = lerp(0.72, 1.17, t), z = lerp(-w, w, s2);
      const dish = -0.010 * (1 - Math.pow(s2 * 2 - 1, 2)) * Math.sin(t * Math.PI);
      pos.push(x, dish + th, z); uvs.push(x, z);
      pos.push(x, dish - th, z); uvs.push(x, z);
    }
  }
  const stride = (NL + 1) * 2;
  for (let i = 0; i < NB; i++) for (let j = 0; j < NL; j++) {
    const a = i * stride + j * 2, b = a + 1, c = a + stride, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  bg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  bg.setIndex(idx); bg.computeVertexNormals();
  parts.push(bg);
  // the T grip
  const grip = [];
  for (let i = 0; i <= 6; i++) grip.push([-0.60 - 0.02 * Math.sin(i / 6 * Math.PI), 0, lerp(-0.062, 0.062, i / 6)]);
  parts.push(sweepTube(grip, 0.013, 8, new THREE.Vector3(0, 1, 0)));
  const g = mergeGeoms(parts);
  g.rotateZ(0.014);                       // the blade end rides the rocker's rise
  g.rotateY(0.16);
  g.translate(0.02, keelY(0.02) + 0.027, 0.09);      // it rests on the floor, not in it
  return g;
}

// -----------------------------------------------------------------------------------------------------------------------------
// The materials.
function makeMaterials() {
  const canvasSet = canvasTexture(), cedarSet = cedarTexture(), trimSet = trimTexture(), caneSet = caneTexture(), ropeSet = ropeTexture();
  const m = {};
  // the drawn textures have no roughness map, so none is set (three would warn about an undefined parameter)
  const rough = (set) => (set.roughnessMap ? { roughnessMap: set.roughnessMap } : {});
  m.canvas = surface(new THREE.MeshStandardMaterial({
    map: canvasSet.map, normalMap: canvasSet.normalMap, ...rough(canvasSet),
    roughness: 0.60, metalness: 0.0, normalScale: new THREE.Vector2(0.7, 0.7),
  }), { id: 'canoe-canvas', snow: 0.55, wet: 0.9, frost: 0.4 });
  m.cedar = surface(new THREE.MeshStandardMaterial({
    map: cedarSet.map, normalMap: cedarSet.normalMap, ...rough(cedarSet),
    roughness: 0.78, metalness: 0.0, normalScale: new THREE.Vector2(0.9, 0.9),
  }), { id: 'canoe-cedar', snow: 0.85, wet: 0.7, frost: 0.5 });
  m.trim = surface(new THREE.MeshStandardMaterial({
    map: trimSet.map, normalMap: trimSet.normalMap, ...rough(trimSet),
    roughness: 0.80, metalness: 0.0, normalScale: new THREE.Vector2(0.9, 0.9),
  }), { id: 'canoe-trim', snow: 0.85, wet: 0.7, frost: 0.5 });
  m.cane = surface(new THREE.MeshStandardMaterial({
    map: caneSet.map, normalMap: caneSet.normalMap, ...rough(caneSet),
    roughness: 0.66, metalness: 0.0, normalScale: new THREE.Vector2(1.1, 1.1),
  }), { id: 'canoe-cane', snow: 0.5, wet: 0.8, frost: 0.4 });
  m.brass = surface(new THREE.MeshStandardMaterial({
    color: 0xb08d3c, roughness: 0.34, metalness: 0.9,
  }), { id: 'canoe-brass', snow: 0.5, wet: 0.9, frost: 0.3 });
  m.paddle = surface(new THREE.MeshStandardMaterial({
    map: cedarSet.map, normalMap: cedarSet.normalMap,
    color: 0xd8b98c, roughness: 0.72, metalness: 0.0, normalScale: new THREE.Vector2(0.8, 0.8),
  }), { id: 'canoe-paddle', snow: 0.6, wet: 0.8, frost: 0.4 });
  m.rope = surface(new THREE.MeshStandardMaterial({
    map: ropeSet.map, normalMap: ropeSet.normalMap,
    roughness: 0.92, metalness: 0.0, normalScale: new THREE.Vector2(1.2, 1.2),
  }), { id: 'canoe-rope', snow: 0.4, wet: 0.9, frost: 0.3 });
  return m;
}

// -----------------------------------------------------------------------------------------------------------------------------
// The bow line: a tube rebuilt every frame between the stem and the cleat.
const ROPE_SEG = Q.low ? 20 : 32, ROPE_SIDES = 7;
let ropeGeo = null, ropeMesh = null;

function updateRope() {
  const bow = localToWorld(TIE_LOCAL.x, TIE_LOCAL.y, TIE_LOCAL.z, _v);
  const bx = bow.x, by = bow.y, bz = bow.z;
  const dx = bx - TIE.x, dy = by - TIE.y, dz = bz - TIE.z;
  const d = Math.hypot(dx, dy, dz);
  // a slack rope sags: the parabolic approximation s ~ sqrt(3 d (L - d) / 8)
  const slack = Math.max(0, LINE_LEN - d);
  const sag = Math.min(1.4, Math.sqrt(Math.max(0, 3 * d * slack / 8)));
  const pos = ropeGeo.attributes.position.array;
  const m = ROPE_SIDES;
  const tang = new THREE.Vector3(), nv = new THREE.Vector3(), bn = new THREE.Vector3();
  const cy = (t) => lerp(by, TIE.y, t) - sag * 4 * t * (1 - t);
  const cx = (t) => lerp(bx, TIE.x, t), cz = (t) => lerp(bz, TIE.z, t);
  for (let i = 0; i <= ROPE_SEG; i++) {
    const t = i / ROPE_SEG, t0 = Math.max(0, t - 0.02), t1 = Math.min(1, t + 0.02);
    tang.set(cx(t1) - cx(t0), cy(t1) - cy(t0), cz(t1) - cz(t0));
    if (tang.lengthSq() < 1e-10) tang.set(1, 0, 0); else tang.normalize();
    nv.set(0, 1, 0).cross(tang); if (nv.lengthSq() < 1e-8) nv.set(1, 0, 0).cross(tang); nv.normalize();
    bn.copy(tang).cross(nv).normalize();
    for (let j = 0; j < m; j++) {
      // the rope's thickness shrinks to nothing as the line is let go, so it coils away instead of popping
      const a = j / m * TAU, r = 0.007 * st.ropeFade, k = (i * m + j) * 3;
      pos[k] = cx(t) + nv.x * Math.cos(a) * r + bn.x * Math.sin(a) * r;
      pos[k + 1] = cy(t) + nv.y * Math.cos(a) * r + bn.y * Math.sin(a) * r;
      pos[k + 2] = cz(t) + nv.z * Math.cos(a) * r + bn.z * Math.sin(a) * r;
    }
  }
  ropeGeo.attributes.position.needsUpdate = true;
  ropeGeo.computeVertexNormals();
  ropeGeo.computeBoundingSphere();
}

// -----------------------------------------------------------------------------------------------------------------------------
// The physics.

// The environment the boat feels: the wind at the hull's centre and the local wave plane.
function blankEnv() {
  return { wind: { x: 0, y: 0, z: 0 }, waveH: 0, nx: 0, ny: 1, nz: 0 };
}
function readEnv(out) {
  if (G.wind) G.wind.windAt(st.x, 0.28, st.z, out.wind);
  else { out.wind.x = 0; out.wind.y = 0; out.wind.z = 0; }
  if (G.waves) {
    out.waveH = G.waves.heightAt(st.x, st.z);
    const n = G.waves.normalAt(st.x, st.z, {});
    out.nx = n.x; out.ny = n.y || 1; out.nz = n.z;
  } else { out.waveH = 0; out.nx = 0; out.ny = 1; out.nz = 0; }
  return out;
}
// The water surface near the boat: the wave height at its centre, tilted by the wave's slope.
function waveHeightAt(x, z, env) {
  if (!env.ny) return env.waveH;
  return env.waveH - (env.nx / env.ny) * (x - st.x) - (env.nz / env.ny) * (z - st.z);
}

// The area of the hull's section below a waterline at the height wl (the shoelace area of the clipped section).
function sectionAreaBelow(x, wl) {
  const b = Math.max(0.004, halfBeam(x)), y0 = keelY(x), y1 = sheerY(x);
  const half = sectionPoints(b, y0, y1 - y0, 40);
  const poly = [];
  for (let i = 0; i < half.length; i++) poly.push([half[i][0], half[i][1]]);
  for (let i = half.length - 2; i >= 1; i--) poly.push([-half[i][0], half[i][1]]);
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], c = poly[(i + 1) % poly.length];
    const ain = a[1] <= wl, cin = c[1] <= wl;
    if (ain && cin) area += 0.5 * (a[0] * c[1] - c[0] * a[1]);
    else if (ain !== cin) {
      const f = (wl - a[1]) / ((c[1] - a[1]) || 1);
      const ix = a[0] + f * (c[0] - a[0]);
      if (ain) area += 0.5 * (a[0] * wl - ix * a[1]); else area += 0.5 * (ix * wl - c[0] * a[1]);
    }
  }
  return Math.abs(area);
}

// The displaced volume of the hull for a given draft: the sections integrated along the boat.
function displacedVolume(draft) {
  let v = 0;
  const n = 120, dx = LOA / n;
  for (let i = 0; i < n; i++) {
    const x = -HALF + dx * (i + 0.5);
    v += sectionAreaBelow(x, keelY(x) + draft) * dx;
  }
  return v;
}

// The draft at which the displaced volume equals the boat's weight: the waterline it floats on.
function designDraft() {
  const target = MASS / RHO_W;
  let lo = 0, hi = 0.35;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (displacedVolume(mid) < target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

function stepPhysics(dt, env) {
  const ax = headingAxes(st.a);
  // ---- the four-point buoyancy -------------------------------------------------------------------------
  // The hull's sections are clipped by the waterline and divided between the four points (bow, stern, both sides). Each point's
  // share of the displaced water is applied at that share's centre, so the boat finds its waterline and its trim on its own.
  const hyd = hydrostatics(env);
  const Fb = hyd.Fb, momentPitch = hyd.Mz, momentRoll = hyd.Mx;
  // A hull that is clear of the water (a trough deeper than the draft) displaces nothing, so the waterplane stiffness is zero:
  // the heave spring then holds the boat's weight (it falls under gravity) and the pitch and roll springs simply do nothing.
  const Ky = Math.max(hyd.Ky, MASS * GRAV / (GRAV / (TAU * F_HEAVE) ** 2)), Kp = Math.max(hyd.Kp, 50), Kr = Math.max(hyd.Kr, 5);

  // ---- the horizontal forces ---------------------------------------------------------------------------
  // Wind drag on the topsides: 0.5 rho Cd A u|u| with u the local wind speed (the brief's form); the water drag on the
  // hull is 0.5 rho Cd A v|v| with v the boat's own speed. The two balance at 8 % of the wind speed:
  //   v/u = sqrt(rho_a Cd_a A_a / (rho_w Cd_w A_w)) = sqrt(0.98 / 153) = 0.080.
  const rvx = env.wind.x - st.vx, rvz = env.wind.z - st.vz;      // the wind relative to the boat (used for the heel)
  const ws = Math.hypot(env.wind.x, env.wind.z);
  const kw = 0.5 * RHO_A * CD_A * AREA_A;
  const Fwx = kw * ws * env.wind.x, Fwz = kw * ws * env.wind.z;
  // Water drag on the hull: 0.5 rho Cd A v|v|.
  const vs = Math.hypot(st.vx, st.vz);
  const kd = 0.5 * RHO_W * CD_W * AREA_W;
  const Fdx = -kd * vs * st.vx, Fdz = -kd * vs * st.vz;

  // ---- the soft constraints: the dock and the shallows --------------------------------------------------
  let Fex = 0, Fez = 0;
  const NSAMP = 11;
  for (let i = 0; i <= NSAMP; i++) {
    const lx = -HALF + LOA * i / NSAMP;
    const p = localToWorld(lx, 0, 0, _v3);
    // the dock: push the hull out of the dock's footprint
    const dx0 = DOCK.x - DOCK.w / 2, dx1 = DOCK.x + DOCK.w / 2;
    if (p.x > dx0 - 0.06 && p.x < dx1 + 0.06 && p.z > DOCK.z0 - 0.06 && p.z < DOCK.z1 + 0.06) {
      const penX = Math.min(p.x - dx0, dx1 - p.x), penZ = Math.min(p.z - DOCK.z0, DOCK.z1 - p.z);
      if (penX < penZ) Fex += (p.x < DOCK.x ? -1 : 1) * penX * 900;
      else Fez += (p.z < (DOCK.z0 + DOCK.z1) / 2 ? -1 : 1) * penZ * 900;
    }
  }
  // the shallows: keep the hull over water deep enough to float in. The bed's slope points uphill (towards the shore), so
  // the boat is pushed down it, out into deeper water.
  const bedC = heightAt(st.x, st.z);
  if (bedC > -0.8) {
    const e = 1.5;
    const gx = (heightAt(st.x + e, st.z) - heightAt(st.x - e, st.z)) / (2 * e);
    const gz = (heightAt(st.x, st.z + e) - heightAt(st.x, st.z - e)) / (2 * e);
    const pen = bedC + 0.8;
    Fex += -gx * pen * 1200;
    Fez += -gz * pen * 1200;
  }

  st.vx += ((Fwx + Fdx + Fex) / MASS) * dt;
  st.vz += ((Fwz + Fdz + Fez) / MASS) * dt;

  // ---- the yaw -------------------------------------------------------------------------------------------
  // The wind acts on the centre of lateral area (a little forward of the middle) and the hull's drag at its centre of
  // resistance; the difference is the weathercock moment that swings the boat's head into the wind.
  const Ma = (CP_X - CR_X) * (ax.ux * Fwz - ax.uz * Fwx) - YAW_DAMP * st.wa;
  st.wa += (Ma / I_YAW) * dt;

  // ---- the mooring line: an inextensible constraint --------------------------------------------------------
  // The rope is solved as a position constraint (it cannot stretch and cannot pop): if the bow is further from the cleat than
  // the line's length, the boat is moved back along the line and the outward velocity is taken away.
  if (st.lineOn) {
    for (let it = 0; it < 4; it++) {
      const a2 = headingAxes(st.a);
      const B = tiePoint(_v2);
      const dx = B.x - TIE.x, dy = B.y - TIE.y, dz = B.z - TIE.z;
      const d = Math.hypot(dx, dy, dz);
      if (!(d > LINE_LEN)) break;
      const nx = dx / d, nz = dz / d;
      const err = d - LINE_LEN;
      // the bow has to move by -err * n: a slide along the boat plus a swing of the boat
      const along = (-err * nx) * a2.ux + (-err * nz) * a2.uz;
      const perp = (-err * nx) * a2.nx + (-err * nz) * a2.nz;
      st.x += along * a2.ux; st.z += along * a2.uz;
      st.a += perp / HALF;
      // and the velocity: the bow must not keep moving away from the cleat
      const vbx = st.vx + st.wa * HALF * a2.nx, vbz = st.vz + st.wa * HALF * a2.nz;
      const out = vbx * nx + vbz * nz;
      if (out > 0) {
        const jx = -out * nx, jz = -out * nz;
        st.vx += jx; st.vz += jz;
        st.wa += MASS * (HALF * a2.ux * jz - HALF * a2.uz * jx) / I_YAW;
      }
    }
  }

  // ---- integrate ------------------------------------------------------------------------------------------
  st.x += st.vx * dt; st.z += st.vz * dt;
  st.a += st.wa * dt;

  // ---- the vertical modes as damped springs ----------------------------------------------------------------
  // Heave: the buoyancy pushes the hull to the waterline where the displaced volume equals the boat's weight. The buoyancy
  // falls as the hull rises (Ky N/m), so the equilibrium is where Fb = weight.
  const yEq = st.y + (Fb - MASS * GRAV) / Ky;
  const wh = TAU * F_HEAVE, wp = TAU * F_PITCH, wr = TAU * F_ROLL;
  st.vy += (wh * wh * (yEq - st.y) - 2 * Z_HEAVE * wh * st.vy) * dt;
  st.y += st.vy * dt;
  // Pitch: the bow and stern probes' moments balance. A moment that lifts the bow (the bow is the deeper end) raises the
  // nose, and the buoyancy rights it again with the stiffness Kp.
  const pEq = st.p + momentPitch / Kp;
  st.ap += (wp * wp * (pEq - st.p) - 2 * Z_PITCH * wp * st.ap) * dt;
  st.p += st.ap * dt;
  // Roll: the beam gusts heel the boat over. The heel moment from the crosswind acts on the topsides a fifth of a metre
  // above the water; the gain is raised so a gust reads on camera (a bare hull's waterplane is stiff).
  const cross = rvx * ax.nx + rvz * ax.nz;
  const heel = 0.5 * RHO_A * CD_A * AREA_A * cross * Math.abs(cross) * 0.22 * 4.0;
  // Roll: the same for the beam: the buoyancy's moment and the wind's heel have to cancel.
  const rEq = st.r + (momentRoll + heel) / Kr;
  st.ar += (wr * wr * (rEq - st.r) - 2 * Z_ROLL * wr * st.ar) * dt;
  st.r += st.ar * dt;

  // ---- the guards ------------------------------------------------------------------------------------------
  if (!isFinite(st.x + st.y + st.z + st.a + st.p + st.r + st.vx + st.vz + st.vy + st.wa)) { st.resets++; resetFloat(); }
  st.x = clamp(st.x, -60, 60); st.z = clamp(st.z, 14, 72);
  st.y = clamp(st.y, -1.2, 1.2); st.p = clamp(st.p, -0.6, 0.6); st.r = clamp(st.r, -0.9, 0.9);
}

// -----------------------------------------------------------------------------------------------------------------------------
// The winter haul-out.
function beachPose() {
  // The canoe lies upside down on its gunwales on the shore, along the shoreline near the start of the dock.
  const x = BEACH.x, z = BEACH.z;
  const e = 1.2;
  const hx = heightAt(x + e, z) - heightAt(x - e, z);
  const hz = heightAt(x, z + e) - heightAt(x, z - e);
  let a = Math.atan2(-hx, hz);                      // the tangent of the contour line
  if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI;
  const ux = Math.cos(a), uz = Math.sin(a);
  const gb = heightAt(x + ux * HALF, z + uz * HALF), gs = heightAt(x - ux * HALF, z - uz * HALF);
  const p = clamp(Math.asin(clamp((gb - gs) / (2 * HALF), -0.6, 0.6)), -0.3, 0.3);
  const y = (gb + gs) / 2 + SHEER_END * Math.cos(p) + 0.005;
  return { x, y, z, a, p, r: Math.PI };
}
function floatPose() {
  // The boat streams downwind of the cleat with its bow to windward: the bow is at the end of the taut line and the hull
  // extends downwind of it, so the centre lies (line + half length) downwind of the cleat.
  const ang = G.wind ? G.wind.angle : 0;
  const L = LINE_LEN + (HALF - 0.05);
  return { x: TIE.x + L * Math.cos(ang), y: -0.03, z: TIE.z + L * Math.sin(ang), a: ang + Math.PI, p: 0, r: 0 };
}
function resetFloat() {
  const f = floatPose();
  st.x = f.x; st.y = f.y; st.z = f.z; st.a = f.a; st.p = 0; st.r = 0;
  st.vx = 0; st.vy = 0; st.vz = 0; st.ap = 0; st.ar = 0; st.wa = 0;
  st.lineOn = true; st.mode = 'float'; st.ropeFade = 1;
}
function snapBeach() {
  const b = beachPose();
  st.x = b.x; st.y = b.y; st.z = b.z; st.a = b.a; st.p = b.p; st.r = b.r;
  st.vx = 0; st.vy = 0; st.vz = 0; st.ap = 0; st.ar = 0; st.wa = 0;
  st.lineOn = false; st.mode = 'beach'; st.ropeFade = 0;
}

// The haul-out: a smooth arc between the two states, over four seconds.
function startTransition(toBeach) {
  const from = { x: st.x, y: st.y, z: st.z, a: st.a, p: st.p, r: st.r };
  const to = toBeach ? beachPose() : floatPose();
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, z: (from.z + to.z) / 2 };
  const lift = 1.0 + 0.20 * Math.hypot(to.x - from.x, to.z - from.z);
  st.tr = 0;
  st.trFrom = from; st.trTo = to;
  st.trCtrl = { x: mid.x, y: mid.y + lift, z: mid.z + (toBeach ? -1.0 : 0.8) };
  st.mode = toBeach ? 'toBeach' : 'toFloat';
}
function updateTransition(dt) {
  st.tr += dt;
  const k = sat(st.tr / 4.0);
  const e = k * k * (3 - 2 * k);
  const f = st.trFrom, t = st.trTo, c = st.trCtrl;
  const u = 1 - e;
  st.x = u * u * f.x + 2 * u * e * c.x + e * e * t.x;
  st.y = u * u * f.y + 2 * u * e * c.y + e * e * t.y;
  st.z = u * u * f.z + 2 * u * e * c.z + e * e * t.z;
  let da = t.a - f.a;
  while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
  st.a = f.a + da * e;
  st.p = lerp(f.p, t.p, e);
  st.r = lerp(f.r, t.r, e);
  // the bow line is let go as the boat is carried ashore
  st.ropeFade = 1 - sat(k / 0.3);
  if (k >= 1) {
    st.mode = st.mode === 'toBeach' ? 'beach' : 'float';
    st.ropeFade = st.mode === 'beach' ? 0 : 1;
    st.lineOn = st.mode === 'float';
    if (st.mode === 'float') { st.vx = 0; st.vy = 0; st.vz = 0; st.wa = 0; st.ap = 0; st.ar = 0; }
  }
}

// -----------------------------------------------------------------------------------------------------------------------------
// The published state for the cameras.
G.canoe = { center: new THREE.Vector3(), bow: new THREE.Vector3(), heading: 0 };

// -----------------------------------------------------------------------------------------------------------------------------
export const canoe = {
  st, root, meshes, mats: null,
  draft: 0, freeboard: 0,
  // The hull's shape, so the numbers can be checked from Node without a browser.
  shape: { LOA, BEAM, DEPTH, SHEER_END, ROCKER, halfBeam, sheerY, keelY, sectionPoints, stationX, NS },
  // The geometry builders, so the triangle budget can be checked from Node too.
  parts: { buildHull, buildRibs, buildSheerTrim, buildDecks, buildThwart, buildYoke, buildSeat, buildBrass, buildPaddle, mergeGeoms },
  // The physics, so it can be checked in Node without a browser: stepPhysics(dt, env) with a synthetic environment.
  sim: { stepPhysics, blankEnv, resetFloat, floatPose, beachPose, headingAxes, waveHeightAt, tiePoint, designDraft, displacedVolume, TIE, LINE_LEN },

  init(progress) {
    progress(0.15, 'Lofting the hull');
    const mats = makeMaterials();
    this.mats = mats;
    const { gOut, gIn, outer, inner } = buildHull();

    progress(0.4, 'Fitting the ribs');
    const ribs = buildRibs(inner);
    const trim = buildSheerTrim(outer);

    progress(0.6, 'Laying the decks and thwarts');
    const decks = buildDecks(inner);
    const thwarts = [buildThwart(1.44, 0.21, 0.020, 0.60), buildThwart(-1.44, 0.21, 0.020, 0.60)];
    const yoke = buildYoke();
    const seatA = buildSeat(0.98), seatB = buildSeat(-0.98);
    const brass = buildBrass();
    const paddle = buildPaddle();

    progress(0.8, 'Rigging the bow line');
    const mk = (geo, mat, name) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true; m.receiveShadow = true; m.name = name;
      m.layers.enable(1);                     // the lake reflects the boat
      root.add(m);
      return m;
    };
    // one mesh per material: seven draw calls for the whole boat
    meshes.hull = mk(gOut, mats.canvas, 'canoe-hull');
    meshes.lining = mk(gIn, mats.cedar, 'canoe-lining');
    meshes.wood = mk(mergeGeoms([...ribs, ...trim, ...decks, ...thwarts, yoke, ...seatA.frames, ...seatB.frames]), mats.trim, 'canoe-wood');
    meshes.seats = mk(mergeGeoms([...seatA.panel, ...seatB.panel]), mats.cane, 'canoe-seats');
    meshes.brass = mk(mergeGeoms(brass), mats.brass, 'canoe-brass');
    meshes.paddle = mk(paddle, mats.paddle, 'canoe-paddle');

    const rpath = [];
    for (let i = 0; i <= ROPE_SEG; i++) rpath.push([0, 0, 0]);
    ropeGeo = sweepTube(rpath, 0.007, ROPE_SIDES, new THREE.Vector3(0, 1, 0));
    ropeMesh = new THREE.Mesh(ropeGeo, mats.rope);
    ropeMesh.castShadow = true; ropeMesh.frustumCulled = false; ropeMesh.name = 'canoe-rope';
    ropeMesh.layers.enable(1);            // the line shows in the lake's reflection too
    root.add(ropeMesh);
    meshes.rope = ropeMesh;

    G.scene.add(root);
    resetFloat();
    buildTransform();

    progress(0.95, 'Making fast');
    G.add((dt, t) => canoe.update(dt, t));
    G.tests.canoe = () => canoe.test();
  },

  update(dt, t) {
    dt = clamp(dt, 0, 0.05);
    st.t = t;
    // the lake's ice decides whether the boat is in the water or on the shore (with a little hysteresis)
    const ice = G.climate ? G.climate.cover * 4 : 0;
    if (G.climate && G.climate.cut) {
      // a cut of the date (a season button, the day slider, "Today"): the boat is simply where the season has it
      if (ice > 3.7 && st.mode !== 'beach') snapBeach();
      else if (ice < 2.7 && st.mode !== 'float') resetFloat();
    } else if (st.mode === 'float' && ice > 3.7) startTransition(true);
    else if (st.mode === 'beach' && ice < 2.7) startTransition(false);

    const env = readEnv(blankEnv());
    if (st.mode === 'toBeach' || st.mode === 'toFloat') {
      updateTransition(dt);
    } else if (st.mode === 'float') {
      stepPhysics(dt, env);
    } else {
      // lying on the shore: settle it onto the ground
      const bp = beachPose();
      st.x = damp(st.x, bp.x, 4, dt); st.z = damp(st.z, bp.z, 4, dt); st.y = damp(st.y, bp.y, 4, dt);
      let da = bp.a - st.a; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      st.a += da * (1 - Math.exp(-4 * dt));
      st.p = damp(st.p, bp.p, 4, dt); st.r = damp(st.r, bp.r, 4, dt);
    }

    buildTransform();
    if (st.mode !== 'beach' && ropeGeo) updateRope();
    if (ropeMesh) ropeMesh.visible = st.ropeFade > 0.03;

    // publish the state for the cameras: the hull's centre at the waterline, the bow, and the heading
    const c = G.canoe;
    c.center.set(st.x, st.mode === 'beach' ? st.y : waveHeightAt(st.x, st.z, env), st.z);
    c.bow.copy(localToWorld(HALF - 0.02, SHEER_END - 0.05, 0, _v));
    c.heading = st.a;

    // the measured waterline
    const w = waveHeightAt(st.x, st.z, env);
    canoe.draft = w - (st.y + keelY(0));
    canoe.freeboard = (st.y + sheerY(0)) - w;
  },

  // The automated check (see the brief): the draft from the displaced volume, the freeboard, the drift as a fraction of the
  // wind speed, the three natural frequencies from a small impulse, the bow-to-cleat distance, and the proof that the hull is
  // never out of the water and never under it.
  test() {
    const save = Object.assign({}, st);
    const resets0 = st.resets;
    // the measurements below are made over deep water north-east of the cleat, whatever the wind is doing at this moment
    const angle0 = G.wind ? G.wind.angle : 0;
    if (G.wind) G.wind.angle = 0.6;
    const out = {
      ok: false, draft: 0, freeboard: 0, driftFraction: 0, driftSpeed: 0,
      fHeave: 0, fPitch: 0, fRoll: 0, lineMin: 0, lineMax: 0, maxDraft: 0, minFreeboard: 0, nan: false, resets: 0,
    };
    try {
      // ---- 1. the draft from the displaced volume -------------------------------------------------------
      const dDraft = designDraft();
      out.draft = +dDraft.toFixed(4);
      out.freeboard = +(DEPTH - dDraft).toFixed(4);
      out.displaced = +displacedVolume(dDraft).toFixed(5);
      out.probes = PROBES.map(p => [+p.x.toFixed(2), +p.z.toFixed(2), +p.area.toFixed(3)]);

      // ---- 2. the free drift: the line let go in a steady breeze --------------------------------------------
      resetFloat();
      st.lineOn = false;
      const env = blankEnv();
      const uSteady = 4.0;                        // m/s at the hull's centre (a steady breeze)
      env.wind.x = uSteady; env.wind.y = 0; env.wind.z = 0;
      const dt = 1 / 60;
      for (let i = 0; i < 60 * 30; i++) stepPhysics(dt, env);
      const x0 = st.x, z0 = st.z;
      for (let i = 0; i < 60 * 10; i++) stepPhysics(dt, env);
      const drift = Math.hypot(st.x - x0, st.z - z0) / 10;
      out.driftSpeed = +drift.toFixed(4);
      out.driftFraction = +(drift / uSteady).toFixed(4);

      // ---- 3. the moored state: the line, the waterline, no NaN ---------------------------------------------
      resetFloat();
      st.lineOn = true;
      let lineMin = 99, lineMax = 0, maxDraft = 0, minFree = 99;
      for (let i = 0; i < 60 * 40; i++) {
        const e2 = readEnv(blankEnv());
        stepPhysics(dt, e2);
        const B = tiePoint(_v2);          // straight from the state: the drawn transform is only rebuilt once a frame
        const d = Math.hypot(B.x - TIE.x, B.y - TIE.y, B.z - TIE.z);
        lineMin = Math.min(lineMin, d); lineMax = Math.max(lineMax, d);
        const w = waveHeightAt(st.x, st.z, e2);
        maxDraft = Math.max(maxDraft, w - (st.y + keelY(0)));
        minFree = Math.min(minFree, (st.y + sheerY(0)) - w);
        if (!isFinite(st.x + st.y + st.z + st.a + st.p + st.r)) out.nan = true;
      }
      out.lineMin = +lineMin.toFixed(3); out.lineMax = +lineMax.toFixed(3);
      out.maxDraft = +maxDraft.toFixed(4); out.minFreeboard = +minFree.toFixed(4);
      out.measuredDraft = +canoe.draft.toFixed(4);
      out.measuredFreeboard = +canoe.freeboard.toFixed(4);
      out.mooredHeading = +st.a.toFixed(3);
      out.mooredCentre = [+st.x.toFixed(2), +st.y.toFixed(2), +st.z.toFixed(2)];

      // ---- 4. the natural frequencies from a small impulse -------------------------------------------------
      // The natural frequency of a mode: the boat is nudged and the period is measured between the peaks. The line is
      // let go for the test, because a taut mooring line damps the boat's own motion.
      const measure = (getter, kick, seconds) => {
        resetFloat();
        st.lineOn = false;
        const e3 = blankEnv();
        for (let i = 0; i < 240; i++) stepPhysics(1 / 120, e3);   // let it settle first
        kick();
        const dt2 = 1 / 120, n = Math.round(seconds / dt2);
        const peaks = [];
        let prev = getter(), last = getter();
        for (let i = 1; i <= n; i++) {
          stepPhysics(dt2, e3);
          const v = getter();
          if (last > prev && last > v) peaks.push(i * dt2);
          prev = last; last = v;
        }
        if (peaks.length < 2) return 0;
        const period = (peaks[peaks.length - 1] - peaks[0]) / (peaks.length - 1);
        return period > 0 ? 1 / period : 0;
      };
      out.fHeave = +measure(() => st.y, () => { st.vy += 0.03; }, 8).toFixed(3);
      out.fPitch = +measure(() => st.p, () => { st.ap += 0.06; }, 8).toFixed(3);
      out.fRoll = +measure(() => st.r, () => { st.ar += 0.06; }, 8).toFixed(3);

      // ---- 5. the verdict -------------------------------------------------------------------------------------
      out.resets = st.resets - resets0;      // the guard hides a blow-up by putting the boat back: count that as a failure too
      if (out.resets) out.nan = true;
      out.ok = !out.nan
        && out.draft > 0.02 && out.draft < 0.12
        && out.freeboard > 0.15
        && out.driftFraction > 0.05 && out.driftFraction < 0.11
        && out.fHeave > 0.75 && out.fHeave < 1.3
        && out.fPitch > 0.7 && out.fPitch < 1.15
        && out.fRoll > 0.5 && out.fRoll < 0.95
        && out.lineMax <= 3.25 && out.lineMin > 0.9
        && out.maxDraft > 0 && out.minFreeboard > 0;
    } catch (e) {
      out.error = String((e && e.stack) || e);
    }
    Object.assign(st, save);
    if (G.wind) G.wind.angle = angle0;
    buildTransform();
    return out;
  },
};

register('canoe', async (progress) => { canoe.init(progress); });
