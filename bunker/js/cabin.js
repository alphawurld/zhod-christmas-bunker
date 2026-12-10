// cabin.js — the cabin shell: the honey-coloured log walls with their chinking, the big A-frame glass gable that faces the lake,
// the slate roof, the river-stone foundation and chimney, the fireplace breast, the wraparound porch with its rails and steps,
// and the snow and icicles that settle on all of it.
//
// Rules of this file:
//   * every shape is built in code (no models, no image files) and every edge is bevelled or rounded;
//   * every log is tapered, slightly bowed and notched at the corners, so nothing reads as a cylinder on a row;
//   * a member that is seen from both sides (a log, a gable timber, the fireplace) is split into an outdoor half and an indoor
//     half, so nothing inside the cabin ever collects snow, rain or frost;
//   * the glass does not cast shadows (so the sun draws real patches on the floor) and the shell does.
// Axes: +x east, +y up, +z south (toward the lake). Units: metres.
import * as THREE from 'three';
import { G, U, Q, INDOOR_GAIN } from './globals.js';
import { register } from './registry.js';
import { events } from './events.js';
import { lights } from './lights.js';
import { addBox, addCyl, addPlatform, colliders, platforms } from './colliders.js';
import { surface } from './surface.js';
import { textures } from './textures.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { rng, fbm3, clamp, sat, lerp, smoothstep, damp, TAU } from './util.js';
import { smoothNormals } from './models.js';
import { heightAt } from './heightfield.js';
import {
  FLOOR, GROUND, HX, HZ, WALL_T, LOG_D, EAVE, PITCH, RIDGE, LOFT, GABLE_GLASS_X, GABLE_POSTS, COLLAR_TIE_Y,
  ROOF, roofUnderY, DECK, DECKS, RAIL, RAILS, STEPS, LEANTO, CHIMNEY, FIREPLACE, SLIDER, SIDE_DOOR, WINDOWS, PROPS,
} from './layout.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const LOG_R = LOG_D / 2;          // 0.15: the radius of a log
const CH_H = 0.13;                // the half height of a log's flat top: the 0.04 m chinking gap shows between the courses
const COURSE = LOG_D;             // 0.30: the height of one course of logs
const TAN_P = Math.tan(PITCH);
const UP = V3(0, 1, 0);

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

// UVs in metres (the photo scans tile in metres), taken from the dominant normal axis.
function metreUV(geo) {
  const p = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    let u, v;
    if (nx >= ny && nx >= nz) { u = p.getZ(i); v = p.getY(i); }
    else if (ny >= nz) { u = p.getX(i); v = p.getZ(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Strip everything but position/normal/uv and make the geometry non-indexed, so merges never fail.
function prep(g) {
  if (!g || !g.attributes || !g.attributes.position) return new THREE.BufferGeometry();
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) metreUV(geo);
  geo.clearGroups();
  return geo;
}

// Merge geometries that share one material into one draw call.
function merge(list) {
  if (!list.length) return new THREE.BufferGeometry();
  const geos = list.map(prep);
  const out = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return out;
}

// Split a geometry's triangles into two by the direction of their face normal (a triangle whose normal passes the test goes to
// the first geometry). Used for members that are seen from both sides, so each side can have its own material.
function splitByNormal(geo, test) {
  const g = prep(geo);
  const p = g.attributes.position.array, n = g.attributes.normal.array, uv = g.attributes.uv.array;
  const A = { p: [], n: [], u: [] }, B = { p: [], n: [], u: [] };
  for (let t = 0; t < p.length / 9; t++) {
    const o = t * 9;
    // the face normal from the triangle's own winding
    const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
    const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
    let fx = ay * bz - az * by, fy = az * bx - ax * bz, fz = ax * by - ay * bx;
    const l = Math.hypot(fx, fy, fz) || 1;
    fx /= l; fy /= l; fz /= l;
    const d = test(fx, fy, fz) ? A : B;
    for (let k = 0; k < 3; k++) {
      d.p.push(p[o + k * 3], p[o + k * 3 + 1], p[o + k * 3 + 2]);
      d.n.push(n[o + k * 3], n[o + k * 3 + 1], n[o + k * 3 + 2]);
      d.u.push(uv[(t * 3 + k) * 2], uv[(t * 3 + k) * 2 + 1]);
    }
  }
  const make = (d) => {
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(d.p), 3));
    out.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(d.n), 3));
    out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(d.u), 2));
    return out;
  };
  return [make(A), make(B)];
}

// A box with every edge bevelled: nothing in this file reads as a raw primitive.
function rbox(w, h, d, r = 0.014, seg = 1) {
  const rr = Math.max(0.004, Math.min(r, Math.min(w, h, d) * 0.45));
  return metreUV(new RoundedBoxGeometry(w, h, d, seg, rr));
}

// A board: a bevelled plank, a little warped so no two are identical.
function plank(len, wid, thick, seed = 0, warp = 0.005) {
  const g = rbox(len, thick, wid, Math.min(thick, wid) * 0.32);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const w = fbm3(x * 2.7 + seed * 3.1, y * 1.9, z * 2.7 + seed * 1.7, 2) * warp;
    p.setY(i, y + w);
  }
  g.computeVertexNormals();
  return metreUV(g);
}

// A board running from A to B (its length lies along the segment).
function strut(ax, ay, az, bx, by, bz, w, t, r = 0.012) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1e-5;
  const g = rbox(w, t, len, r);
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), V3(dx, dy, dz).divideScalar(len));
  const m = new THREE.Matrix4().compose(V3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, V3(1, 1, 1));
  g.applyMatrix4(m);
  return metreUV(g);
}

// A round pole between two points.
function pole(ax, ay, az, bx, by, bz, r0, r1 = r0, seg = 8) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1e-5;
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(dx, dy, dz).divideScalar(len));
  const m = new THREE.Matrix4().compose(V3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, V3(1, 1, 1));
  g.applyMatrix4(m);
  return metreUV(g);
}

// Rotate first, then move: the transform order matters for rings and discs.
function place(geo, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  m.setPosition(x, y, z);
  geo.applyMatrix4(m);
  return geo;
}

// Move a geometry into world space (yaw only).
function at(geo, x, y, z, ry = 0) {
  const m = new THREE.Matrix4().makeRotationY(ry);
  m.setPosition(x, y, z);
  geo.applyMatrix4(m);
  return geo;
}

// A rounded, noise-displaced stone. Different every time (seeded), never a sphere.
function stone(r, seed, squash = 0.7, detail = 1, rough = 0.3) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  const o = (seed * 13.77) % 97;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const n = fbm3(x * 1.6 + o, y * 1.6 - o, z * 1.6 + o * 0.5, 3);
    const k = 1 + n * rough;
    p.setXYZ(i, (x / l) * r * k, (y / l) * r * k * squash, (z / l) * r * k);
  }
  smoothNormals(g);
  return metreUV(g);
}

// Sweep a 2D profile along a path.
//   profile: [[a, b], ...] a = outward across the member, b = up (both in metres);
//   path: [{ p: Vector3, s: scale }, ...] the centre line and the local scale;
//   outDir: the outward unit vector; upDir: the up unit vector.
// Returns an indexed geometry with metre UVs (u = around the profile, v = along the path).
function sweep(profile, path, outDir, upDir, uOff = 0, vOff = 0) {
  const K = profile.length, P = path.length;
  const nSide = P * K, nCap = 2 * (K + 1);
  const pos = new Float32Array((nSide + nCap) * 3);
  const uvs = new Float32Array((nSide + nCap) * 2);
  const sArc = new Float32Array(P);
  for (let i = 1; i < P; i++) sArc[i] = sArc[i - 1] + path[i].p.distanceTo(path[i - 1].p);
  const pArc = new Float32Array(K);
  for (let j = 1; j < K; j++) pArc[j] = pArc[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]);
  let ca = 0, cb = 0;
  for (let j = 0; j < K; j++) { ca += profile[j][0]; cb += profile[j][1]; }
  ca /= K; cb /= K;
  const tmp = new THREE.Vector3();
  let o = 0, uo = 0;
  const put = (p, a, b, u, v) => {
    tmp.copy(p).addScaledVector(outDir, a).addScaledVector(upDir, b);
    pos[o++] = tmp.x; pos[o++] = tmp.y; pos[o++] = tmp.z;
    uvs[uo++] = u + uOff; uvs[uo++] = v + vOff;
  };
  for (let i = 0; i < P; i++) {
    const s = path[i].s;
    for (let j = 0; j < K; j++) put(path[i].p, profile[j][0] * s, profile[j][1] * s, pArc[j], sArc[i]);
  }
  for (let e = 0; e < 2; e++) {
    const i = e === 0 ? 0 : P - 1;
    const s = path[i].s;
    put(path[i].p, ca * s, cb * s, ca, sArc[i]);
    for (let j = 0; j < K; j++) put(path[i].p, profile[j][0] * s, profile[j][1] * s, pArc[j], sArc[i]);
  }
  const idx = [];
  const sideCount = (P - 1) * (K - 1) * 6;
  for (let i = 0; i < P - 1; i++) {
    for (let j = 0; j < K - 1; j++) {
      const a = i * K + j, b = (i + 1) * K + j, c = (i + 1) * K + j + 1, d = i * K + j + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  // ---- the shell must face outwards: compare the first side quad with the direction from the log's axis to its surface
  const corner = (i, j) => {
    const p = path[i].p, s = path[i].s;
    return V3(
      p.x + (outDir.x * profile[j][0] + upDir.x * profile[j][1]) * s,
      p.y + (outDir.y * profile[j][0] + upDir.y * profile[j][1]) * s,
      p.z + (outDir.z * profile[j][0] + upDir.z * profile[j][1]) * s);
  };
  const c0 = corner(0, 0), c1 = corner(0, 1), c2 = corner(1, 0), c3 = corner(1, 1);
  const mid = c0.clone().add(c1).add(c2).add(c3).multiplyScalar(0.25);
  const axis = path[1].p.clone().sub(path[0].p).normalize();
  // ...from the middle of the profile, not from the axis: a bead that sits above the axis (the chinking in its groove) was
  // otherwise wound inside out, so each side of the wall showed the other side's bead
  const cen = path[0].p.clone().addScaledVector(outDir, ca * path[0].s).addScaledVector(upDir, cb * path[0].s);
  const want = mid.clone().sub(cen);
  want.addScaledVector(axis, -want.dot(axis));
  if (want.lengthSq() < 1e-12) want.copy(outDir);
  want.normalize();
  const nrm = c2.clone().sub(c0).cross(c3.clone().sub(c2)).normalize();   // the face normal of the first quad
  if (nrm.dot(want) < 0) {
    for (let i = 0; i < sideCount; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
  // ---- the caps: the start cap faces back along the path, the end cap faces forward
  const capStart = nSide, capEnd = nSide + K + 1;
  const cenV = V3(pos[capStart * 3], pos[capStart * 3 + 1], pos[capStart * 3 + 2]);
  const pj = V3(pos[(capStart + 1) * 3], pos[(capStart + 1) * 3 + 1], pos[(capStart + 1) * 3 + 2]);
  const pj1 = V3(pos[(capStart + 2) * 3], pos[(capStart + 2) * 3 + 1], pos[(capStart + 2) * 3 + 2]);
  const capN = pj.clone().sub(cenV).cross(pj1.clone().sub(pj)).normalize();
  const axisFull = path[P - 1].p.clone().sub(path[0].p).normalize();
  const startFlip = capN.dot(axisFull) > 0;
  const endFlip = capN.dot(axisFull) < 0;
  for (let j = 0; j < K; j++) {
    const j1 = (j + 1) % K;
    if (startFlip) idx.push(capStart, capStart + 1 + j, capStart + 1 + j1);
    else idx.push(capStart, capStart + 1 + j1, capStart + 1 + j);
    if (endFlip) idx.push(capEnd, capEnd + 1 + j1, capEnd + 1 + j);
    else idx.push(capEnd, capEnd + 1 + j, capEnd + 1 + j1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// The cross-section of a log, split at the wall's centre line: a = outward across the wall, b = up.
// A round log with a flat top and bottom, so a pale chinking line shows between the courses.
function logProfile(R = LOG_R, hb = CH_H, arc = 4) {
  const s = Math.sqrt(R * R - hb * hb);
  const pts = [[0, -hb], [s, -hb]];
  for (let i = 0; i <= arc; i++) {
    const ph = (-45 + 90 * i / arc) * Math.PI / 180;
    pts.push([R * Math.cos(ph), R * Math.sin(ph)]);
  }
  pts.push([s, hb]);
  pts.push([0, hb]);
  return pts;
}

// The inner half of the same log (mirrored).
function logProfileIn(R = LOG_R, hb = CH_H, arc = 4) {
  const p = logProfile(R, hb, arc);
  const m = [];
  for (let i = p.length - 1; i >= 0; i--) m.push([-p[i][0], p[i][1]]);
  return m;
}

// The chinking bead between two courses: the outer half of the mortar in the groove.
// The bead is swept along the axis of the log BELOW it and is made taller than the groove by 'pad' on both sides: every log
// has its own bow (up to 2.75 cm), so the groove between two courses wanders and the mortar has to reach into both logs to
// stay closed. The surplus is hidden inside the logs.
function chinkProfile(s = 0.075, hb = CH_H, gap = 0.04, pad = 0) {
  const b0 = hb - pad, b1 = hb + gap + pad;
  return [[0, b0], [s * 0.92, b0 + 0.002], [s, b0 + gap * 0.35], [s, b1 - gap * 0.35], [s * 0.92, b1 - 0.002], [0, b1]];
}
function chinkProfileIn(s = 0.075, hb = CH_H, gap = 0.04, pad = 0) {
  const p = chinkProfile(s, hb, gap, pad);
  const m = [];
  for (let i = p.length - 1; i >= 0; i--) m.push([-p[i][0], p[i][1]]);
  return m;
}

// ---------------------------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------------------------

export const cabin = {
  ready: false,
  door: null,          // the hinged side door (its origin is the hinge line)
  slider: null,        // the sliding glass leaf
  eaves: [],           // polylines of the eave lines, the gable rakes and the lean-to edge
  rails: [],           // polylines of the railing cap lines (y = FLOOR + RAIL.h)
  update(dt, t) { updateCabin(dt, t); },
};

const M = {};              // materials
const cabinAnchors = [];   // { name, base, ground, sink }: where every part meets the ground
const B = {};              // geometry buckets, merged per material at the end
const meshes = [];         // every mesh this module adds (for the NaN check)
const rnd = rng(20251203);

function bucket(n) { if (!B[n]) B[n] = []; return B[n]; }

// ---------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------

function buildMaterials() {
  M.log = textures.material('logs', { repeat: 2.2 });
  M.logIn = textures.material('logs', { repeat: 2.2, indoor: true });
  M.chink = surface(new THREE.MeshStandardMaterial({ color: 0xb9ae9a, roughness: 0.94 }), { id: 'chink', snow: 0.55, wet: 0.9, frost: 0.7 });
  M.chinkIn = surface(new THREE.MeshStandardMaterial({ color: 0xb9ae9a, roughness: 0.94 }), { id: 'chinkin', indoor: true });
  M.deck = textures.material('deck', { repeat: 2.0 });
  M.deckIn = textures.material('deck', { repeat: 2.0, indoor: true });
  M.timber = textures.material('floor', { repeat: 2.0 });
  M.timberIn = textures.material('floor', { repeat: 2.0, indoor: true });
  M.slate = textures.material('slate', { repeat: 2.4, snow: 0.30, wet: 0.9, frost: 0.5 });
  M.stone = textures.material('stone', { repeat: 1.8 });
  M.stoneIn = textures.material('stone', { repeat: 1.8, indoor: true });
  // The lining of the firebox: the same stone under a century of soot (about a fifth of its brightness)
  M.soot = textures.material('stone', { repeat: 1.8, indoor: true, color: new THREE.Color(0.085, 0.075, 0.07) });
  M.iron = surface(new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.48, metalness: 0.72 }), { id: 'iron', snow: 0.30, wet: 0.6, frost: 0.3 });
  M.snow = surface(new THREE.MeshStandardMaterial({ color: 0xdde5ee, roughness: 0.66 }), { id: 'snowcap', snow: 0, wet: 0.30, frost: 0.25 });
  M.ice = surface(new THREE.MeshStandardMaterial({
    color: 0xcfe2f0, roughness: 0.14, metalness: 0.0, transparent: true, opacity: 0.80, depthWrite: false,
  }), { id: 'ice', snow: 0, wet: 0.15, frost: 0.1 });
  // the glass: a fresnel reflection with no transmission pass (too expensive), and frost that creeps in from the pane's edges
  M.glass = surface(new THREE.MeshStandardMaterial({
    color: 0xa9c6d4, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 1.0,
    depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 2.4, map: whiteMap(),
  }), {
    id: 'glass', snow: 0.06, wet: 0.55, frost: 0,
    vertexPars: 'varying vec2 vPaneUv;',
    vertexHook: 'vPaneUv = uv;',
    fragPars: 'varying vec2 vPaneUv; uniform vec4 uRoomBox[9]; uniform vec4 uRoomInfo[9];',
    colorHook: GLASS_HOOK,
    emissiveHook: GLASS_EMISSIVE,
  });
  M.frosted = surface(new THREE.MeshStandardMaterial({
    color: 0xd6e2e8, roughness: 0.55, metalness: 0, transparent: true, opacity: 1.0,
    depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.1, map: whiteMap(),
  }), {
    id: 'frostedglass', snow: 0.10, wet: 0.5, frost: 0,
    vertexPars: 'varying vec2 vPaneUv;',
    vertexHook: 'vPaneUv = uv;',
    fragPars: 'varying vec2 vPaneUv;',
    colorHook: FROST_HOOK,
  });
  M.lanternGlass = surface(new THREE.MeshStandardMaterial({
    color: 0xffdcae, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.26, emissive: 0xffb060, emissiveIntensity: 0.10, depthWrite: false,
  }), { id: 'lanternglass', snow: 0.1, wet: 0.4, frost: 0.1 });
  M.flame = surface(new THREE.MeshStandardMaterial({
    color: 0xffd7a0, roughness: 0.6, emissive: 0xffa040, emissiveIntensity: 0.55,
  }), { id: 'lanterncore', snow: 0, wet: 0, frost: 0 });
}

// ---------------------------------------------------------------------------------------------
// The log walls
// ---------------------------------------------------------------------------------------------

// The four walls. The logs run along the wall; the outer face is at the fixed coordinate.
// 'gable' walls continue up to the roof line and narrow with it.
const WALLS = [
  { id: 'F', axis: 'x', out: 1, fixed: HZ, span: [-HX, HX], bays: [[-GABLE_GLASS_X, GABLE_GLASS_X]], gable: true },
  { id: 'N', axis: 'x', out: -1, fixed: -HZ, span: [-HX, HX], bays: null, gable: true },
  { id: 'W', axis: 'z', out: -1, fixed: -HX, span: [-HZ, HZ], bays: null, gable: false },
  { id: 'E', axis: 'z', out: 1, fixed: HX, span: [-HZ, HZ], bays: null, gable: false },
];

// The openings cut out of each wall, in (along the wall, height) coordinates.
function wallOpenings() {
  const ops = { F: [], N: [], W: [], E: [] };
  for (const w of WINDOWS) {
    const o = { a0: w.c - w.w / 2, a1: w.c + w.w / 2, y0: w.y0, y1: w.y1, win: w };
    if (w.wall === 'F') ops.F.push(o);
    else if (w.wall === 'N') ops.N.push(o);
    else if (w.wall === 'W') ops.W.push(o);
    else if (w.wall === 'E') ops.E.push(o);
  }
  // the side door in the east wall (the bathroom), opening onto the east deck
  ops.E.push({ a0: SIDE_DOOR.z0, a1: SIDE_DOOR.z1, y0: FLOOR, y1: FLOOR + SIDE_DOOR.h, door: true });
  return ops;
}

// Subtract a span from a list of spans.
function subtract(spans, a0, a1) {
  const out = [];
  for (const s of spans) {
    if (a1 <= s[0] || a0 >= s[1]) { out.push(s); continue; }
    if (a0 > s[0]) out.push([s[0], a0]);
    if (a1 < s[1]) out.push([a1, s[1]]);
  }
  return out;
}

// The solid stretches of one course: the wall's extent, minus the glass bay, minus the openings.
function spansFor(wall, y, ops) {
  const top = y + CH_H;
  let base = [wall.span[0], wall.span[1]];
  if (wall.gable && top > EAVE) {
    const w = (RIDGE - top) / TAN_P;                 // the gable narrows with the roof line
    base = [Math.max(base[0], -w), Math.min(base[1], w)];
    if (base[1] <= base[0]) return [];
  }
  let spans = [base];
  if (wall.bays) for (const b of wall.bays) spans = subtract(spans, b[0], b[1]);
  for (const o of ops) {
    const lo = Math.max(y - CH_H, o.y0), hi = Math.min(y + CH_H, o.y1);
    if (hi - lo > 0.06) spans = subtract(spans, o.a0, o.a1);
  }
  return spans.filter((s) => s[1] - s[0] > 0.05);
}

// The path of a log: from a to b along the wall, with a little bow and a slight taper at the ends.
function logPath(wall, a0, a1, y, seed) {
  const r = rng(seed);
  const len = a1 - a0;
  const n = len > 7 ? 5 : (len > 3 ? 4 : 3);
  // the first course rests on the floor: its bow can press it into the boards, never lift it off them
  const bow = (y - CH_H < FLOOR + 0.01) ? -Math.abs(r() - 0.5) * 0.055 : (r() - 0.5) * 0.055;
  const out = V3(wall.axis === 'x' ? 0 : wall.out, 0, wall.axis === 'x' ? wall.out : 0);
  const path = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const a = lerp(a0, a1, t);
    const p = wall.axis === 'x' ? V3(a, y, wall.fixed) : V3(wall.fixed, y, a);
    p.y += bow * Math.sin(Math.PI * t);
    p.addScaledVector(out, (r() - 0.5) * 0.012 * Math.sin(Math.PI * t));
    const e = Math.max(0, (Math.abs(2 * t - 1) - 0.86) / 0.14);
    path.push({ p, s: 1 - 0.035 * e * e });
  }
  return path;
}

// One log course (and the chinking above it) on one wall.
function buildCourse(wall, y, a0, a1, k, seed, above) {
  const r = rng(seed);
  const prof = logProfile(LOG_R, CH_H, Q.low ? 3 : 5);
  const profIn = logProfileIn(LOG_R, CH_H, Q.low ? 3 : 5);
  const chOut = chinkProfile(0.075, CH_H, COURSE - 2 * CH_H, 0.055);
  const chIn = chinkProfileIn(0.075, CH_H, COURSE - 2 * CH_H, 0.055);
  const out = V3(wall.axis === 'x' ? 0 : wall.out, 0, wall.axis === 'x' ? wall.out : 0);
  const path = logPath(wall, a0, a1, y, seed);
  const uo = r() * 2.0, vo = r() * 6.0;
  bucket('logOut').push(sweep(prof, path, out, UP, uo, vo));
  bucket('logIn').push(sweep(profIn, path, out, UP, uo + 3.0, vo));
  // the chinking in the groove above this course (only where a course follows)
  for (const ab of above) {
    const lo = Math.max(a0, ab[0]), hi = Math.min(a1, ab[1]);
    if (hi - lo < 0.06) continue;
    const cpath = logPath(wall, lo, hi, y, seed);          // the axis of the log below, so the bead follows its bow
    bucket('chinkOut').push(sweep(chOut, cpath, out, UP, uo, vo));
    bucket('chinkIn').push(sweep(chIn, cpath, out, UP, uo + 3.0, vo));
  }
}

function buildWalls() {
  const ops = wallOpenings();
  for (const wall of WALLS) {
    const o = ops[wall.id];
    for (let k = 0; ; k++) {
      // the corners are notched: the two walls that meet there take turns overhanging
      const ext = (wall.axis === 'x') ? (k % 2 === 0) : (k % 2 === 1);
      const y = FLOOR + CH_H + k * COURSE;                 // the first log's flat bottom rests on the floor
      const top = y + CH_H;
      if (top > (wall.gable ? RIDGE : EAVE) + 0.001) break;
      const spans = spansFor(wall, y, o);
      const wallTop = wall.gable ? RIDGE : EAVE;
      const above = (y + COURSE + CH_H <= wallTop + 0.001) ? spansFor(wall, y + COURSE, o) : [];
      for (const s of spans) {
        let a0 = s[0], a1 = s[1];
        // the corner ends overhang and are notched over the log below
        if (a0 <= wall.span[0] + 1e-6 && ext) a0 -= 0.20 + rnd() * 0.09;
        if (a1 >= wall.span[1] - 1e-6 && ext) a1 += 0.20 + rnd() * 0.09;
        if (a1 - a0 < 0.08) continue;
        buildCourse(wall, y, a0, a1, k, (wall.id.charCodeAt(0) * 977 + k * 131 + 17) | 0, above);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The A-frame glass gable (the front wall) and the timber frame that holds it
// ---------------------------------------------------------------------------------------------

const FRAME_OUT = HZ - 0.09;     // 5.41: the outer face of the gable's timber frame
const FRAME_IN = HZ - 0.30;      // 5.20: its inner face (the wall's inner face)
const GLASS_Z = HZ - 0.06;       // 5.44: the panes sit just inside the outer face, the frame behind them

// A rectangle in the plane of a wall, split into an outdoor half and an indoor half.
//   t0, t1: the depth from the outer face (metres, inward).
function wallBox(wall, a, y, w, h, t0, t1, matOut, matIn, bevel = 0.012) {
  const d = Math.max(0.004, t1 - t0);
  const g = rbox(w, h, d, bevel);
  const mid = (t0 + t1) / 2;
  const out = V3(wall.axis === 'x' ? 0 : wall.out, 0, wall.axis === 'x' ? wall.out : 0);
  const c = wall.axis === 'x' ? V3(a, y, wall.fixed) : V3(wall.fixed, y, a);
  c.addScaledVector(out, -mid);
  if (wall.axis === 'x') g.rotateY(0); else g.rotateY(Math.PI / 2);
  g.translate(c.x, c.y, c.z);
  if (matOut) bucket(matOut).push(g);
  if (matIn) bucket(matIn).push(g);
}

// A glass pane in the plane of the front wall, with 0..1 UVs (so the frost can creep in from its edges).
function pane(w, h, x, y, z) {
  const g = new THREE.PlaneGeometry(w, h, 1, 1);
  g.translate(x, y, z);
  return g;
}
// A glass pane of any shape in the plane of the front wall (the UVs run 0..1 over its bounds, so the frost creeps in from its edges).
function polyPane(pts, z) {
  const g = new THREE.BufferGeometry();
  const n = pts.length;
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (const p of pts) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); }
  for (let i = 0; i < n; i++) {
    pos[i * 3] = pts[i][0]; pos[i * 3 + 1] = pts[i][1]; pos[i * 3 + 2] = z;
    uv[i * 2] = (pts[i][0] - minx) / Math.max(1e-6, maxx - minx);
    uv[i * 2 + 1] = (pts[i][1] - miny) / Math.max(1e-6, maxy - miny);
  }
  const idx = [];
  for (let i = 1; i < n - 1; i++) idx.push(0, i, i + 1);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The soffit of the roof over the gable: the timber frame stops there, so nothing pokes through the roof.
const gableSoffit = (x) => roofUnderY(x) + 0.05;

// The timber frame of the glass gable: the posts, the collar tie, the king post and the plates that follow the roof line.
// The whole frame stands under the roof's overhang, so it is dry: nothing inside the cabin ever collects snow or rain.
function buildGableFrame() {
  const PW = 0.20;                       // the post's width across the wall
  const zc = (FRAME_IN + FRAME_OUT) / 2;
  const PD = FRAME_OUT - FRAME_IN;
  // the posts, their tops raked to the roof line
  for (const x of GABLE_POSTS) {
    const x0 = x - PW / 2, x1 = x + PW / 2;
    bucket('timberIn').push(rakedBox(x0, x1, FRAME_IN, FRAME_OUT, FLOOR, gableSoffit(x0), gableSoffit(x1)));
  }
  // the collar tie between the inner posts and the king post up to the ridge
  const tie = rbox(SLIDER.x1 - SLIDER.x0, 0.18, PD, 0.016);
  tie.translate(0, COLLAR_TIE_Y, zc);
  bucket('timberIn').push(tie);
  const kp = rbox(0.20, gableSoffit(0) - COLLAR_TIE_Y, PD, 0.016);
  kp.translate(0, (COLLAR_TIE_Y + gableSoffit(0)) / 2, zc);
  bucket('timberIn').push(kp);
  // the head of the sliding door and the sills under the two side bays
  const head = rbox(SLIDER.x1 - SLIDER.x0 + 0.3, 0.20, PD, 0.016);
  head.translate(0, FLOOR + SLIDER.h + 0.10, zc);
  bucket('timberIn').push(head);
  for (const s of [[-GABLE_GLASS_X - 0.1, SLIDER.x0 + 0.1], [SLIDER.x1 - 0.1, GABLE_GLASS_X + 0.1]]) {
    const sill = rbox(s[1] - s[0], 0.18, PD, 0.016);
    sill.translate((s[0] + s[1]) / 2, FLOOR + 0.09, zc);
    bucket('timberIn').push(sill);
  }
  // the plates that follow the roof line (the gable rafters)
  for (const s of [-1, 1]) {
    const x0 = s * GABLE_GLASS_X, x1 = 0;
    bucket('timberIn').push(slopedBox(x0, x1, FRAME_IN, FRAME_OUT, gableSoffit(x0) - 0.20, gableSoffit(x1) - 0.20, 0.20));
  }
}

// The fixed glass of the gable: the two tall side bays, the panel over the sliding door and the two panes under the ridge.
// Their tops follow the roof line, so the gable reads as one big A-frame of glass.
function buildGableGlass() {
  const z = GLASS_Z;
  const y0 = FLOOR + 0.18;                    // the top of the sills
  const ct = COLLAR_TIE_Y;
  // the side bays
  bucket('glass').push(polyPane([
    [-GABLE_GLASS_X + 0.10, y0], [SLIDER.x0 + 0.10, y0],
    [SLIDER.x0 + 0.10, gableSoffit(SLIDER.x0 + 0.10) - 0.01], [-GABLE_GLASS_X + 0.10, gableSoffit(-GABLE_GLASS_X + 0.10) - 0.01],
  ], z));
  bucket('glass').push(polyPane([
    [SLIDER.x1 - 0.10, y0], [GABLE_GLASS_X - 0.10, y0],
    [GABLE_GLASS_X - 0.10, gableSoffit(GABLE_GLASS_X - 0.10) - 0.01], [SLIDER.x1 - 0.10, gableSoffit(SLIDER.x1 - 0.10) - 0.01],
  ], z));
  // over the sliding door
  bucket('glass').push(polyPane([
    [SLIDER.x0 + 0.10, FLOOR + SLIDER.h + 0.20], [SLIDER.x1 - 0.10, FLOOR + SLIDER.h + 0.20],
    [SLIDER.x1 - 0.10, ct - 0.09], [SLIDER.x0 + 0.10, ct - 0.09],
  ], z));
  // under the ridge, either side of the king post
  bucket('glass').push(polyPane([
    [SLIDER.x0 + 0.10, ct + 0.09], [-0.12, ct + 0.09],
    [-0.12, gableSoffit(0) - 0.01], [SLIDER.x0 + 0.10, gableSoffit(SLIDER.x0 + 0.10) - 0.01],
  ], z));
  bucket('glass').push(polyPane([
    [0.12, ct + 0.09], [SLIDER.x1 - 0.10, ct + 0.09],
    [SLIDER.x1 - 0.10, gableSoffit(SLIDER.x1 - 0.10) - 0.01], [0.12, gableSoffit(0) - 0.01],
  ], z));
}

// ---------------------------------------------------------------------------------------------
// The sliding glass door: two leaves, the east one rolls behind the west one
// ---------------------------------------------------------------------------------------------

function buildSlider() {
  const w = (SLIDER.x1 - SLIDER.x0) / 2, h = SLIDER.h;   // each leaf is half the opening
  const leaf = (zOut, zIn, group) => {
    const st = 0.09, rl = 0.13;
    const parts = [];
    // the stiles and rails (split into an outdoor and an indoor half)
    const pieces = [
      [w / 2, h / 2, st, h],                  // the hinge stile (at x = -w/2 of the leaf)
      [-w / 2, h / 2, st, h],                 // the closing stile
      [0, h - rl / 2, w, rl],                 // the top rail
      [0, rl / 2, w, rl],                     // the bottom rail
    ];
    // the leaves stand under the roof's overhang, so the whole frame is dry
    for (const p of pieces) {
      const g = rbox(p[2], p[3], zOut - zIn, 0.012);
      g.translate(p[0], p[1], (zOut + zIn) / 2);
      bucket('timberIn').push(g);
      const gi = rbox(p[2] * 0.999, p[3] * 0.999, (zOut - zIn) * 0.5, 0.012);
      gi.translate(p[0], p[1], zIn + (zOut - zIn) * 0.25);
      bucket('timberIn').push(gi);
    }
    // the glass
    const g = pane(w - st * 2, h - rl * 2, 0, 0, (zOut + zIn) / 2);
    bucket('glass').push(g);
    if (group) {
      // move everything into the leaf's own group (the origin is the leaf's west edge, on the floor)
      for (const key of ['timberIn', 'glass']) {
        const list = bucket(key);
        const n = key === 'glass' ? 1 : 8;
        const mine = list.splice(list.length - n, n);
        const merged = merge(mine);
        const mesh = new THREE.Mesh(merged, M[key]);
        mesh.castShadow = key !== 'glass';
        mesh.receiveShadow = true;
        mesh.name = 'cabin.slider.' + key;
        group.add(mesh);
        meshes.push(mesh);
      }
    }
  };
  // the west leaf stays; the east leaf slides behind it
  const west = new THREE.Group();
  west.name = 'cabin.slider.west';
  leaf(FRAME_OUT + 0.17, FRAME_OUT + 0.09, west);
  west.position.set(SLIDER.x0 + w / 2, FLOOR, 0);
  G.scene.add(west);

  const east = new THREE.Group();
  east.name = 'cabin.slider.east';
  leaf(FRAME_OUT + 0.09, FRAME_OUT + 0.01, east);
  east.position.set(SLIDER.x1 - w / 2, FLOOR, 0);
  G.scene.add(east);
  cabin.slider = east;
}

// ---------------------------------------------------------------------------------------------
// The side door: the wooden door in the east wall of the bathroom, opening onto the east deck
// ---------------------------------------------------------------------------------------------
// The leaf is built in its own frame: the hinge line is the local z axis (x = 0), the leaf reaches to x = -w, its outer face is
// the plane z = 0 and its body lies behind that (z < 0). On the east wall the group is turned by +90 degrees, so the leaf runs
// south from the north jamb and its outer face looks east; opening turns it a further SIDE_DOOR.open out over the deck.
function buildSideDoor() {
  const D = SIDE_DOOR, J = D.jamb, gap = 0.004, lift = 0.012;
  const w = D.z1 - D.z0 - 2 * J - 2 * gap, h = D.h - J - gap - lift, T = 0.06;
  const grp = new THREE.Group();
  grp.name = 'cabin.door';
  const parts = [];
  // the door's frame: two stiles, three rails and two raised panels
  const st = 0.11, rl = 0.13;
  const frame = [
    [-st / 2, h / 2, st, h],
    [-w + st / 2, h / 2, st, h],
    [-w / 2, h - rl / 2, w, rl],
    [-w / 2, rl / 2, w, rl],
    [-w / 2, h * 0.52, w, rl * 0.9],
  ];
  for (const p of frame) {
    const g = rbox(p[2], p[3], T, 0.012);
    g.translate(p[0], p[1], -T / 2);
    parts.push(g);
  }
  // the two panels fill the openings between the rails; each overlaps its rails by 2 cm, so no slit shows through the door
  const mid = h * 0.52, midH = rl * 0.9;
  for (const [ya, yb] of [[rl, mid - midH / 2], [mid + midH / 2, h - rl]]) {
    const pw = w - st * 2 + 0.04, ph = yb - ya + 0.04, y = (ya + yb) / 2;
    const g = rbox(pw, ph, 0.036, 0.010);
    g.translate(-w / 2, y, -T / 2);
    parts.push(g);
    const g2 = rbox(pw - 0.10, ph - 0.10, 0.050, 0.012);
    g2.translate(-w / 2, y, -T / 2);
    parts.push(g2);
  }
  // The leaf is seen from both sides: the outer face and the edges take the weather, while the inner face (and the bevels that
  // turn toward the room) stay dry, so the bathroom never sees snow, frost or wet on its door.
  const [leafOut, leafIn] = splitByNormal(merge(parts), (nx, ny, nz) => nz >= -0.3);
  const woodMesh = new THREE.Mesh(leafOut, M.timber);
  woodMesh.castShadow = true; woodMesh.receiveShadow = true;
  woodMesh.name = 'cabin.door.leaf';
  grp.add(woodMesh);
  meshes.push(woodMesh);
  const woodIn = new THREE.Mesh(leafIn, M.timberIn);
  woodIn.castShadow = true; woodIn.receiveShadow = true;
  woodIn.name = 'cabin.door.leafIn';
  grp.add(woodIn);
  meshes.push(woodIn);
  // the ironwork: two strap hinges on the outside, a handle on each face
  const iron = [];
  for (const y of [h * 0.16, h * 0.84]) {
    const g = rbox(0.18, 0.05, 0.022, 0.008);
    g.translate(-0.06, y, 0.005);
    iron.push(g);
  }
  for (const s of [1, -1]) {
    const z = s > 0 ? 0.012 : -T - 0.012;
    const hg = rbox(0.10, 0.028, 0.028, 0.010);
    hg.translate(-w + 0.12, h * 0.46, z);
    iron.push(hg);
    const knob = new THREE.SphereGeometry(0.028, 10, 8);
    knob.translate(-w + 0.12, h * 0.46 - 0.05, z);
    iron.push(metreUV(knob));
  }
  const ironMesh = new THREE.Mesh(merge(iron), M.iron);
  ironMesh.castShadow = true; ironMesh.receiveShadow = true;
  ironMesh.name = 'cabin.door.iron';
  grp.add(ironMesh);
  meshes.push(ironMesh);
  grp.position.set(D.face, FLOOR + lift, D.z0 + J + gap);
  grp.rotation.y = Math.PI / 2;
  G.scene.add(grp);
  cabin.door = grp;
  // the lining of the opening (two jambs and a head, each split into an indoor and an outdoor half), the casing on the logs
  // outside, and the threshold
  const x0 = HX - 0.16, x1 = D.face + 0.01, yh = FLOOR + D.h;
  const slab = (bucketName, xa, xb, ya, yb, za, zb, rad) => {
    const g = rbox(xb - xa, yb - ya, zb - za, rad);
    g.translate((xa + xb) / 2, (ya + yb) / 2, (za + zb) / 2);
    bucket(bucketName).push(g);
  };
  for (const [za, zb, ya, yb] of [[D.z0, D.z0 + J, FLOOR, yh], [D.z1 - J, D.z1, FLOOR, yh], [D.z0, D.z1, yh - J, yh]]) {
    slab('timberIn', x0, HX, ya, yb, za, zb, 0.005);
    slab('timber', HX, x1, ya, yb, za, zb, 0.005);
  }
  slab('timber', HX + 0.02, x1, FLOOR, yh + 0.10, D.z0 - 0.10, D.z0, 0.008);
  slab('timber', HX + 0.02, x1, FLOOR, yh + 0.10, D.z1, D.z1 + 0.10, 0.008);
  slab('timber', HX + 0.02, x1, yh, yh + 0.10, D.z0 - 0.10, D.z1 + 0.10, 0.008);
  // the threshold: an indoor board from the room to the back of the leaf (the reveal must stay dry), and the outdoor deck
  // material from there outward, which may carry snow
  slab('timberIn', x0, D.face - 0.06, FLOOR - 0.02, FLOOR + 0.006, D.z0, D.z1, 0.004);
  slab('deck', D.face - 0.06, x1 + 0.01, FLOOR - 0.02, FLOOR + 0.006, D.z0, D.z1, 0.004);
}

// ---------------------------------------------------------------------------------------------
// The windows: the openings are already cut out of the logs; here come the frames, sills and glass
// ---------------------------------------------------------------------------------------------

function buildWindows() {
  for (const w of WINDOWS) {
    const wall = WALLS.find((x) => x.id === w.wall);
    const a0 = w.c - w.w / 2, a1 = w.c + w.w / 2;
    const y0 = w.y0, y1 = w.y1;
    const PD = 0.30;                         // the wall's thickness
    // the reveal lining (the boards that line the opening): dry, they are inside the room
    wallBox(wall, a0 - 0.012, (y0 + y1) / 2, 0.024, y1 - y0 + 0.05, 0.01, PD - 0.01, null, 'timberIn', 0.006);
    wallBox(wall, a1 + 0.012, (y0 + y1) / 2, 0.024, y1 - y0 + 0.05, 0.01, PD - 0.01, null, 'timberIn', 0.006);
    wallBox(wall, w.c, y1 + 0.012, w.w + 0.05, 0.024, 0.01, PD - 0.01, null, 'timberIn', 0.006);
    wallBox(wall, w.c, y0 - 0.012, w.w + 0.05, 0.024, 0.01, PD - 0.01, null, 'timberIn', 0.006);
    // the exterior casing (it may take snow) and the sill board
    const cw = 0.085, ct = 0.03;
    wallBox(wall, a0 - cw / 2, (y0 + y1) / 2, cw, y1 - y0 + cw * 2, -ct, 0, 'timber', null, 0.008);
    wallBox(wall, a1 + cw / 2, (y0 + y1) / 2, cw, y1 - y0 + cw * 2, -ct, 0, 'timber', null, 0.008);
    wallBox(wall, w.c, y1 + cw / 2, w.w + cw * 2, cw, -ct, 0, 'timber', null, 0.008);
    const sill = rbox(w.w + cw * 2.4, 0.05, 0.16, 0.012);
    const out = V3(wall.axis === 'x' ? 0 : wall.out, 0, wall.axis === 'x' ? wall.out : 0);
    const c = wall.axis === 'x' ? V3(w.c, y0 - cw / 2, wall.fixed) : V3(wall.fixed, y0 - cw / 2, w.c);
    c.addScaledVector(out, 0.05);
    if (wall.axis === 'z') sill.rotateY(Math.PI / 2);
    sill.translate(c.x, c.y, c.z);
    bucket('timber').push(sill);
    // the glass (it stands in the plane of its wall)
    const glass = pane(w.w - 0.03, y1 - y0 - 0.03, 0, 0, 0);
    if (wall.axis === 'z') glass.rotateY(Math.PI / 2);
    const gc = wall.axis === 'x' ? V3(w.c, (y0 + y1) / 2, wall.fixed) : V3(wall.fixed, (y0 + y1) / 2, w.c);
    gc.addScaledVector(out, -PD * 0.55);
    glass.translate(gc.x, gc.y, gc.z);
    if (w.frosted) bucket('frosted').push(glass); else bucket('glass').push(glass);
  }
}

// ---------------------------------------------------------------------------------------------
// The roof: slate on the outside, a plank deck and rafters on the inside
// ---------------------------------------------------------------------------------------------

const ROOF_X = HX + ROOF.over;        // 7.5: the eave edge
const ROOF_Z = HZ + ROOF.rake;        // 6.05: the rake overhang
const roofTopY = (x) => RIDGE - Math.abs(x) * TAN_P;

// A box whose bottom face follows a straight line in the x-y plane (a sloped board), extruded along z.
function slopedBox(x0, x1, z0, z1, y0, y1, thick) {
  const v = [
    x0, y0, z0, x1, y1, z0, x1, y1 + thick, z0, x0, y0 + thick, z0,
    x0, y0, z1, x1, y1, z1, x1, y1 + thick, z1, x0, y0 + thick, z1,
  ];
  const idx = [
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7,
    0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return metreUV(g);
}

// A box whose top edge follows a straight line in the x-y plane (a post raked to meet the roof).
function rakedBox(x0, x1, z0, z1, yBase, yTop0, yTop1) {
  const v = [
    x0, yBase, z0, x1, yBase, z0, x1, yTop1, z0, x0, yTop0, z0,
    x0, yBase, z1, x1, yBase, z1, x1, yTop1, z1, x0, yTop0, z1,
  ];
  const idx = [
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7,
    0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return metreUV(g);
}

// A closed slab over a grid whose top follows the roof line, with a rim.
function roofSlab(sign) {
  const nx = Q.low ? 10 : 16, nz = Q.low ? 8 : 14;
  const x0 = 0, x1 = sign * ROOF_X;
  const pts = [];
  for (let i = 0; i <= nx; i++) {
    const t = i / nx;
    const x = lerp(x0, x1, t);
    const y = roofTopY(x);
    for (let j = 0; j <= nz; j++) {
      const z = lerp(-ROOF_Z, ROOF_Z, j / nz);
      const n = fbm3(x * 0.7, z * 0.7, 3.1, 3) * 0.012;
      pts.push([x, y + n, z]);
    }
  }
  const n1 = nz + 1;
  const top = [], bot = [];
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const p = pts[i * n1 + j];
      top.push(p[0], p[1], p[2]);
      bot.push(p[0], p[1] - 0.25, p[2]);
    }
  }
  const v = top.concat(bot);
  const idx = [];
  const off = (nx + 1) * n1;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const a = i * n1 + j, b = a + 1, c = a + n1, d = c + 1;
      idx.push(a, c, b, b, c, d);
      idx.push(off + a, off + b, off + c, off + b, off + d, off + c);
    }
  }
  for (let j = 0; j < nz; j++) {
    const a = nx * n1 + j, b = a + 1;
    idx.push(a, b, off + a, b, off + b, off + a);
    const c = j, d = j + 1;
    idx.push(c, off + c, d, d, off + c, off + d);
  }
  for (let i = 0; i < nx; i++) {
    const a = i * n1, b = (i + 1) * n1;
    idx.push(a, off + a, b, b, off + a, off + b);
    const c = i * n1 + nz, d = (i + 1) * n1 + nz;
    idx.push(c, b, off + c, d, off + c, off + b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const slope = Math.abs(x) / Math.cos(PITCH);
    uv[i * 2] = z + 3.7;
    uv[i * 2 + 1] = slope + 0.033;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// The slate roof, the barge boards, the eave fascia and the ridge cap.
function buildRoof() {
  for (const s of [-1, 1]) bucket('slate').push(roofSlab(s));
  // the barge boards on both gables, under the rake overhang
  for (const gz of [-1, 1]) {
    for (const s of [-1, 1]) {
      const x0 = s * ROOF_X, y0 = roofTopY(ROOF_X) - 0.02, x1 = 0, y1 = RIDGE;
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      const g = rbox(len + 0.12, 0.20, 0.05, 0.012);
      const m = new THREE.Matrix4().makeRotationZ(Math.atan2(dy, dx));
      m.setPosition((x0 + x1) / 2, (y0 + y1) / 2 - 0.12, gz * (ROOF_Z - 0.04));
      g.applyMatrix4(m);
      bucket('timber').push(g);
    }
  }
  // the eave fascia along both side eaves
  for (const s of [-1, 1]) {
    const g = rbox(0.06, 0.22, ROOF_Z * 2, 0.012);
    g.translate(s * (ROOF_X + 0.02), roofTopY(ROOF_X) - 0.12, 0);
    bucket('timber').push(g);
  }
  // the starter course at the eaves: a row of small slates that hang a little proud
  for (const s of [-1, 1]) {
    const n = Q.low ? 14 : 26;
    for (let i = 0; i < n; i++) {
      const z = lerp(-ROOF_Z + 0.1, ROOF_Z - 0.1, (i + 0.5) / n);
      const g = rbox(0.42, 0.10, 0.20, 0.012);
      g.rotateZ(s > 0 ? -PITCH : PITCH);
      g.translate(s * (ROOF_X - 0.02), roofTopY(ROOF_X) + 0.01, z);
      bucket('slate').push(g);
    }
  }
  // the ridge cap: a run of half-round tiles along the ridge
  {
    const n = Q.low ? 16 : 34;
    for (let i = 0; i < n; i++) {
      const z = lerp(-ROOF_Z, ROOF_Z, (i + 0.5) / n);
      const g = new THREE.CylinderGeometry(0.15, 0.15, (ROOF_Z * 2) / n * 1.06, 8, 1, false, 0, Math.PI);
      g.rotateX(Math.PI / 2);
      g.rotateY(Math.PI / 2);
      g.translate(0, RIDGE - 0.02, z);
      bucket('slate').push(metreUV(g));
    }
  }
}

// The ceiling: the plank deck whose bare underside is roofUnderY(x), with rafters and purlins below it.
// It reaches the inner faces of the walls: the gable frame stands in the wall plane and the roof's overhang is outboard of it.
function buildCeiling() {
  const bw = 0.23, gap = 0.012;
  const zEnd = HZ - 0.30;              // 5.20: the wall's inner face: the rafters and purlins stop here
  const zDeck = HZ - 0.02;             // 5.48: the deck runs over the thickness of the gable walls. Without it the grooves between
                                       //       their courses end under the slate, as black notches along the roof line.
  for (const s of [-1, 1]) {
    const x0 = 0, x1 = s * ROOF_X;
    const y0 = roofUnderY(0), y1 = roofUnderY(ROOF_X);
    const n = Math.floor((zDeck * 2 + gap) / (bw + gap));
    const zA = -(n * (bw + gap) - gap) / 2;
    for (let i = 0; i < n; i++) {
      const z0 = zA + i * (bw + gap), z1 = z0 + bw;
      const g = slopedBox(x0, x1, z0, z1, y0, y1, 0.05);
      bucket('timberIn').push(g);
    }
    const nr = Q.low ? 10 : 19;
    for (let i = 0; i <= nr; i++) {
      const z = lerp(-zEnd + 0.2, zEnd - 0.2, i / nr);
      const g = slopedBox(x0, x1, z - 0.05, z + 0.05, y0 - 0.18, y1 - 0.18, 0.18);
      bucket('timberIn').push(g);
    }
    for (const px of [2.0, 4.4]) {
      const x = s * px;
      const g = rbox(0.12, 0.12, zEnd * 2 - 0.4, 0.012);
      g.translate(x, roofUnderY(x) - 0.06, 0);
      bucket('timberIn').push(g);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The river-stone foundation and the chimney
// ---------------------------------------------------------------------------------------------

// A box with a rough, noisy surface: a stone mass, not a primitive.
function roughBox(w, h, d, seed, amp = 0.035) {
  const g = rbox(w, h, d, 0.05, 2);
  const p = g.attributes.position;
  const r = rng(seed);
  const o = r() * 20;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = fbm3(x * 1.5 + o, y * 1.5 - o, z * 1.5 + o * 0.5, 3);
    const k = 1 + n * amp;
    p.setXYZ(i, x * k, y * (1 + n * amp * 0.5), z * k);
  }
  g.computeVertexNormals();
  return metreUV(g);
}

function buildFoundation() {
  const w = (HX + 0.06) * 2, d = (HZ + 0.06) * 2;
  const g = roughBox(w, 1.5, d, 91, 0.02);
  g.translate(0, (FLOOR - 0.03) - 0.75, 0);
  bucket('stone').push(g);
  cabinAnchors.push({ name: 'foundation', base: (FLOOR - 0.03) - 1.5, ground: GROUND, sink: 0.6 });
  const r = rng(4242);
  for (let i = 0; i < (Q.low ? 26 : 54); i++) {
    const side = r.int(0, 3);
    const t = r();
    let x = 0, z = 0, nx = 0, nz = 0;
    if (side === 0) { x = lerp(-HX, HX, t); z = HZ + 0.06; nz = 1; }
    else if (side === 1) { x = lerp(-HX, HX, t); z = -HZ - 0.06; nz = -1; }
    else if (side === 2) { x = HX + 0.06; z = lerp(-HZ, HZ, t); nx = 1; }
    else { x = -HX - 0.06; z = lerp(-HZ, HZ, t); nx = -1; }
    const s = stone(0.10 + r() * 0.07, i * 17 + 3, 0.8, 1, 0.3);
    s.translate(x + nx * 0.02, 2.35 + r() * 0.7, z + nz * 0.02);
    bucket('stone').push(s);
  }
}

function buildChimney() {
  const w = CHIMNEY.x1 - CHIMNEY.x0, d = CHIMNEY.z1 - CHIMNEY.z0;
  const cx = (CHIMNEY.x0 + CHIMNEY.x1) / 2, cz = (CHIMNEY.z0 + CHIMNEY.z1) / 2;
  const base = GROUND - 0.3, top = CHIMNEY.top;
  const g = roughBox(w, top - base, d, 777, 0.022);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = sat((y + (top - base) / 2) / (top - base));
    p.setX(i, p.getX(i) * lerp(1.03, 0.9, t));
    p.setZ(i, p.getZ(i) * lerp(1.03, 0.94, t));
  }
  g.computeVertexNormals();
  g.translate(cx, (base + top) / 2, cz);
  bucket('stone').push(g);
  cabinAnchors.push({ name: 'chimney', base: base, ground: GROUND, sink: 0.4 });
  const r = rng(31337);
  for (let i = 0; i < (Q.low ? 24 : 48); i++) {
    const t = r();
    const y = base + 0.4 + t * (top - base - 0.8);
    const face = r.int(0, 3);
    let x = 0, z = 0, nx = 0, nz = 0;
    const bw = w * lerp(1.03, 0.9, (y - base) / (top - base)) / 2;
    const bd = d * lerp(1.03, 0.94, (y - base) / (top - base)) / 2;
    if (face === 0) { x = lerp(-bw, bw, r()); z = bd; nz = 1; }
    else if (face === 1) { x = lerp(-bw, bw, r()); z = -bd; nz = -1; }
    else if (face === 2) { x = bw; z = lerp(-bd, bd, r()); nx = 1; }
    else { x = -bw; z = lerp(-bd, bd, r()); nx = -1; }
    const s = stone(0.11 + r() * 0.08, i * 23 + 7, 0.85, 1, 0.32);
    s.translate(cx + x + nx * 0.03, y, cz + z + nz * 0.03);
    bucket('stone').push(s);
  }
  const cap = roughBox(w * 1.06 + 0.22, 0.16, d * 1.02 + 0.22, 991, 0.012);
  cap.translate(cx, top + 0.08, cz);
  bucket('stone').push(cap);
}

// ---------------------------------------------------------------------------------------------
// The fireplace: the breast, the firebox cavity and the raised hearth (the mantel is the interior's)
// ---------------------------------------------------------------------------------------------

function buildFireplace() {
  const F = FIREPLACE;
  const px0 = -6.7, px1 = F.x + F.depth;
  const openY0 = FLOOR + F.hearthH, openY1 = openY0 + F.openH;
  const zl = F.zc - F.openW / 2, zr = F.zc + F.openW / 2;
  const piers = [
    [(F.z0 + zl) / 2, zl - F.z0, FLOOR, FLOOR + F.hearthH + 2.3],
    [(zr + F.z1) / 2, F.z1 - zr, FLOOR, FLOOR + F.hearthH + 2.3],
    [F.zc, zr - zl, openY1, FLOOR + F.hearthH + 2.3],
  ];
  for (const p of piers) {
    const g = roughBox(px1 - px0, p[3] - p[2], p[1], 555 + p[0] * 13, 0.03);
    g.translate((px0 + px1) / 2, (p[2] + p[3]) / 2, p[0]);
    bucket('stoneIn').push(g);
  }
  {
    const y0 = FLOOR + F.hearthH + 2.3;
    const y1 = roofUnderY(px1);
    const g = roughBox(px1 - px0, y1 - y0, F.z1 - F.z0 - 0.8, 616, 0.03);
    g.translate((px0 + px1) / 2, (y0 + y1) / 2, F.zc);
    bucket('stoneIn').push(g);
  }
  {
    // The lining of the firebox: sooty stone. The cavity is the space between the breast and the log wall (the wall's inner face is
    // at x = -6.7 and its logs bow by up to 3 cm), so the fireback is a slab standing just in front of the logs. Every slab stands
    // 2 cm proud of the pier or lintel it lines, so that no two faces are coplanar, and the floor lies 5 mm below the hearth's top.
    // (The lengths are positive: a negative width makes RoundedBoxGeometry clamp its radius to a negative number and the slab
    // turns into a twisted, inside-out blob that fills the opening.)
    const back = roughBox(0.05, openY1 - openY0 + 0.2, (zr - zl) + 0.24, 717, 0.02);
    back.translate(px0 + 0.015, (openY0 + openY1) / 2, F.zc);
    bucket('soot').push(back);
    const top = roughBox(px1 - px0, 0.12, zr - zl, 818, 0.02);
    top.translate((px0 + px1) / 2, openY1 + 0.04, F.zc);
    bucket('soot').push(top);
    for (const s of [-1, 1]) {
      const side = roughBox(px1 - px0, openY1 - openY0, 0.12, 919 + s, 0.02);
      side.translate((px0 + px1) / 2, (openY0 + openY1) / 2, F.zc + s * ((zr - zl) / 2 + 0.04));
      bucket('soot').push(side);
    }
    const fl = roughBox(px1 - px0, 0.1, (zr - zl) + 0.24, 1010, 0.02);
    fl.translate((px0 + px1) / 2, openY0 - 0.055, F.zc);
    bucket('soot').push(fl);
  }
  {
    const g = roughBox(F.hearthD, F.hearthH, F.z1 - F.z0 + 0.4, 1212, 0.02);
    g.translate(px1 + F.hearthD / 2, FLOOR + F.hearthH / 2, (F.z0 + F.z1) / 2);
    bucket('stoneIn').push(g);
  }
}

// ---------------------------------------------------------------------------------------------
// The porch: the deck, its piers, the rails, the steps and the lean-to
// ---------------------------------------------------------------------------------------------

const DECK_TOP = FLOOR;              // 3.2: the deck's walking surface
const RAIL_TOP = FLOOR + RAIL.h;     // 4.2: the top of the railing cap board
const balusters = [];                // the instanced twig balusters

// The thresholds of the front wall: deck boards between the cabin floor and the deck, in the slider's opening (the walker's
// physics has them too, walk.js), and the strip under the glass of the side bays, outside their sills. (The side door's
// threshold is built with the door.)
function buildThresholds() {
  const zIn = HZ - WALL_T;                                        // 5.20: the wall's inner face
  const board = (xa, xb, za, zb, seed) => {
    const g = plank(xb - xa - 0.012, zb - za - 0.012, 0.042, seed, 0.004);
    g.translate((xa + xb) / 2, DECK_TOP - 0.021, (za + zb) / 2);
    bucket('deck').push(g);
  };
  board(SLIDER.x0, SLIDER.x1, zIn, zIn + 0.144, 912);
  board(SLIDER.x0, SLIDER.x1, zIn + 0.156, HZ, 913);
  board(-GABLE_GLASS_X, SLIDER.x0, FRAME_OUT, HZ, 914);           // outside the sills of the two side bays
  board(SLIDER.x1, GABLE_GLASS_X, FRAME_OUT, HZ, 915);
}

// The deck's boards, joists, rim and piers.
function buildDeck() {
  const bw = 0.145, gap = 0.010;
  cabinAnchors.push({ name: 'deck', base: DECK_TOP - 0.26, ground: GROUND, sink: 0.02 });
  for (const d of DECKS) {
    const [x0, z0, x1, z1] = d;
    const wide = (x1 - x0) > (z1 - z0);
    // the boards
    if (wide) {
      const n = Math.floor((z1 - z0) / (bw + gap));
      for (let i = 0; i < n; i++) {
        const bz0 = z0 + i * (bw + gap), bz1 = bz0 + bw;
        // long boards are broken into lengths with a staggered butt joint
        const cuts = [x0, x0 + (x1 - x0) * (0.30 + rnd() * 0.12), x0 + (x1 - x0) * (0.66 + rnd() * 0.12), x1];
        for (let k = 0; k < cuts.length - 1; k++) {
          const g = plank(cuts[k + 1] - cuts[k] - 0.012, bw, 0.042, i * 31 + k * 7, 0.004);
          g.translate((cuts[k] + cuts[k + 1]) / 2, DECK_TOP - 0.021, (bz0 + bz1) / 2);
          bucket('deck').push(g);
        }
      }
      // the joists run across the deck
      const nj = Math.floor((x1 - x0) / 0.78);
      for (let i = 0; i <= nj; i++) {
        const x = lerp(x0 + 0.2, x1 - 0.2, i / nj);
        const g = rbox(0.09, 0.17, z1 - z0, 0.012);
        g.translate(x, DECK_TOP - 0.13, (z0 + z1) / 2);
        bucket('deck').push(g);
      }
    } else {
      const n = Math.floor((x1 - x0) / (bw + gap));
      for (let i = 0; i < n; i++) {
        const bx0 = x0 + i * (bw + gap), bx1 = bx0 + bw;
        const cuts = [z0, z0 + (z1 - z0) * (0.42 + rnd() * 0.14), z1];
        for (let k = 0; k < cuts.length - 1; k++) {
          const g = plank(cuts[k + 1] - cuts[k] - 0.012, bw, 0.042, i * 17 + k * 5, 0.004);
          g.rotateY(Math.PI / 2);
          g.translate((bx0 + bx1) / 2, DECK_TOP - 0.021, (cuts[k] + cuts[k + 1]) / 2);
          bucket('deck').push(g);
        }
      }
      const nj = Math.floor((z1 - z0) / 0.78);
      for (let i = 0; i <= nj; i++) {
        const z = lerp(z0 + 0.2, z1 - 0.2, i / nj);
        const g = rbox(x1 - x0, 0.17, 0.09, 0.012);
        g.translate((x0 + x1) / 2, DECK_TOP - 0.13, z);
        bucket('deck').push(g);
      }
    }
  }
  // the rim beam and the skirt boards along the open edges
  const edges = [
    [-7.6, 9.0, 10.2, 9.0], [10.2, 9.0, 10.2, -5.5], [10.2, -5.5, 7.0, -5.5], [-7.6, 5.5, -7.6, 9.0],
  ];
  for (const e of edges) {
    const len = Math.hypot(e[2] - e[0], e[3] - e[1]);
    const yaw = Math.atan2(e[3] - e[1], e[2] - e[0]);
    const rim = rbox(len, 0.19, 0.10, 0.012);
    rim.rotateY(-yaw);
    rim.translate((e[0] + e[2]) / 2, DECK_TOP - 0.115, (e[1] + e[3]) / 2);
    bucket('deck').push(rim);
    const sk = rbox(len, 0.22, 0.035, 0.008);
    sk.rotateY(-yaw);
    sk.translate((e[0] + e[2]) / 2, DECK_TOP - 0.30, (e[1] + e[3]) / 2);
    bucket('deck').push(sk);
  }
  // the piers: chunky logs from the ground up to the deck
  const piers = [
    [-7.6, 9.0], [-4.8, 9.0], [-2.0, 9.0], [2.0, 9.0], [6.1, 9.0], [10.2, 9.0],
    [10.2, 5.6], [10.2, 2.2], [10.2, -1.2], [10.2, -5.5], [8.6, -5.5], [7.0, -5.5],
    [-7.6, 5.5], [-7.0, 5.5],
  ];
  for (let i = 0; i < piers.length; i++) {
    const [x, z] = piers[i];
    const g = postGeo(0.15, 0.13, DECK_TOP - 0.19 - GROUND + 0.35, i);
    g.translate(x, GROUND - 0.35 + (DECK_TOP - 0.19 - GROUND + 0.35) / 2, z);
    bucket('logOut').push(g);
    // the rounded cap it carries
    const cap = new THREE.SphereGeometry(0.135, 10, 6, 0, TAU, 0, Math.PI / 2);
    cap.scale(1, 0.7, 1);
    cap.translate(x, DECK_TOP - 0.19, z);
    bucket('logOut').push(metreUV(cap));
    addCyl(x, z, 0.16, GROUND - 0.4, DECK_TOP, 'post');
    cabinAnchors.push({ name: 'pier', base: GROUND - 0.35, ground: GROUND, sink: 0.4 });
  }
}

// A slightly irregular log post.
function postGeo(r0, r1, h, seed) {
  const seg = Q.low ? 6 : 9;
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 3, false);
  const p = g.attributes.position;
  const r = rng(seed * 131 + 7);
  const o = r() * 9;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const rr = Math.hypot(x, z);
    if (rr < 1e-5) continue;
    const a = Math.atan2(z, x);
    const n = fbm3(Math.cos(a) * 2.2 + o, y * 1.5, Math.sin(a) * 2.2 - o, 2);
    const k = 1 + n * 0.08;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return metreUV(g);
}

// The lean-to roof over the east porch.
function buildLeanto() {
  const L = LEANTO;
  const x0 = L.x0, x1 = L.x1, y0 = L.wallY, y1 = L.edgeY;
  const z0 = L.z0, z1 = L.z1;
  const n = Math.floor((z1 - z0) / 0.26);
  for (let i = 0; i < n; i++) {
    const bz0 = z0 + i * 0.26, bz1 = bz0 + 0.25;
    const g = slopedBox(x0, x1, bz0, bz1, y0, y1, 0.05);
    bucket('deck').push(g);
  }
  // the beams that carry it and the posts that stand on the deck
  const beam = slopedBox(x0, x1, -0.1, z1 + 0.1, y0 - 0.16, y1 - 0.16, 0.16);
  bucket('timber').push(beam);
  for (const z of [0.2, 3.2, 6.2, 8.9]) {
    const h = L.edgeY - 0.18 - DECK_TOP;
    const g = postGeo(0.13, 0.11, h, 500 + z * 13);
    g.translate(x1 - 0.25, DECK_TOP + h / 2, z);
    bucket('logOut').push(g);
    const cap = new THREE.SphereGeometry(0.115, 10, 6, 0, TAU, 0, Math.PI / 2);
    cap.scale(1, 0.7, 1);
    cap.translate(x1 - 0.25, DECK_TOP + h, z);
    bucket('logOut').push(metreUV(cap));
    addCyl(x1 - 0.25, z, 0.14, DECK_TOP, DECK_TOP + h, 'post');
    cabinAnchors.push({ name: 'leantopost', base: DECK_TOP, ground: GROUND, sink: 0.02 });
  }
}

// ---------------------------------------------------------------------------------------------
// The rails: a log handrail under a flat cap board, with crooked twig balusters in an X
// ---------------------------------------------------------------------------------------------

function buildRails() {
  for (const run of RAILS) {
    const [x0, z0, x1, z1] = run;
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(dz, dx);
    const ux = dx / len, uz = dz / len;
    // the cap board: its top is RAIL_TOP
    const cap = rbox(len + 0.1, 0.055, 0.19, 0.012);
    cap.rotateY(-yaw);
    cap.translate((x0 + x1) / 2, RAIL_TOP - 0.0275, (z0 + z1) / 2);
    bucket('deck').push(cap);
    // the log handrail under it
    const hr = 0.075;
    const hand = pole(x0, RAIL_TOP - 0.055 - hr, z0, x1, RAIL_TOP - 0.055 - hr, z1, hr, hr, Q.low ? 7 : 10);
    bucket('logOut').push(hand);
    // the railing posts
    const np = Math.max(1, Math.round(len / 2.2));
    for (let i = 0; i <= np; i++) {
      const t = i / np;
      const px = lerp(x0, x1, t), pz = lerp(z0, z1, t);
      const g = postGeo(0.095, 0.085, RAIL_TOP - DECK_TOP + 0.05, Math.round(px * 13 + pz * 7) + 900);
      g.translate(px, DECK_TOP + (RAIL_TOP - DECK_TOP + 0.05) / 2 - 0.05, pz);
      bucket('logOut').push(g);
      const cap = new THREE.SphereGeometry(0.095, 10, 6, 0, TAU, 0, Math.PI / 2);
      cap.scale(1, 0.7, 1);
      cap.translate(px, RAIL_TOP - 0.02, pz);
      bucket('logOut').push(metreUV(cap));
      addBox(px, pz, 0.11, 0.11, DECK_TOP, RAIL_TOP, 0, 'rail');
      cabinAnchors.push({ name: 'railpost', base: DECK_TOP, ground: GROUND, sink: 0.02 });
    }
    // the crooked twig balusters, crossed in an X
    const step = 0.46;
    const n = Math.max(2, Math.round(len / step));
    for (let i = 0; i <= n; i++) {
      const t = (i + 0.5) / (n + 0.5);
      const px = lerp(x0, x1, t) + (rnd() - 0.5) * 0.02;
      const pz = lerp(z0, z1, t) + (rnd() - 0.5) * 0.02;
      const h = RAIL_TOP - 0.055 - 0.075 - DECK_TOP;
      const tilt = 0.30 + rnd() * 0.14;
      const v = rnd.int(0, 2);
      balusters.push({ x: px, y: DECK_TOP + h / 2, z: pz, yaw: yaw + Math.PI / 2, tilt: tilt, len: h * 1.06, v });
      balusters.push({ x: px, y: DECK_TOP, z: pz, yaw: yaw + Math.PI / 2, tilt: -tilt, len: h * 1.06, v: (v + 1) % 3 });
    }
    cabin.rails.push([x0, RAIL_TOP, z0, x1, RAIL_TOP, z1]);
    addBox((x0 + x1) / 2, (z0 + z1) / 2, Math.abs(dx) / 2 + 0.1, Math.abs(dz) / 2 + 0.1, DECK_TOP, RAIL_TOP, 0, 'rail');
  }
}

// The steps down to the lawn: five risers of 0.2 m, with a railing on each side.
function buildSteps() {
  const S = STEPS;
  const n = S.risers;
  const depth = (S.z1 - S.z0) / n;
  for (let i = 0; i < n; i++) {
    const y = DECK_TOP - (i + 1) * 0.2;
    const z0 = S.z0 + i * depth, z1 = z0 + depth;
    // the tread (a board with a nosing) and the riser board
    const tread = plank(S.x1 - S.x0 + 0.24, depth + 0.06, 0.06, i * 19 + 3, 0.004);
    tread.translate((S.x0 + S.x1) / 2, y - 0.03, (z0 + z1) / 2 + 0.03);
    bucket('deck').push(tread);
    const riser = rbox(S.x1 - S.x0 + 0.2, 0.2, 0.045, 0.01);
    riser.translate((S.x0 + S.x1) / 2, y + 0.1, z0 + 0.02);
    bucket('deck').push(riser);
    addPlatform(S.x0 - 0.12, z0, S.x1 + 0.12, z1, y, 'step');
    cabinAnchors.push({ name: 'step', base: y - 0.06, ground: GROUND, sink: 0.12 });
  }
  // the stringers
  for (const sx of [S.x0 - 0.12, S.x1 + 0.12]) {
    const len = Math.hypot(S.z1 - S.z0, DECK_TOP - GROUND);
    const box = rbox(0.08, 0.28, len + 0.1, 0.012);
    box.rotateX(-Math.atan2(DECK_TOP - GROUND, S.z1 - S.z0));
    box.translate(sx, (DECK_TOP + GROUND) / 2 - 0.1, (S.z0 + S.z1) / 2);
    bucket('deck').push(box);
  }
  // the railings on both sides
  for (const sx of [S.x0 - 0.16, S.x1 + 0.16]) {
    const topY = RAIL_TOP, botY = GROUND + 0.95;
    const hand = pole(sx, topY - 0.06, S.z0 - 0.1, sx, botY, S.z1 + 0.05, 0.065, 0.065, Q.low ? 7 : 9);
    bucket('logOut').push(hand);
    for (const p of [[sx, topY - 0.1, S.z0 - 0.1], [sx, botY + 0.02, S.z1 + 0.05]]) {
      const g = postGeo(0.09, 0.08, 1.0, Math.round(p[2] * 11) + 700);
      g.translate(p[0], p[1] - 0.5, p[2]);
      bucket('logOut').push(g);
      addCyl(p[0], p[2], 0.09, GROUND, p[1], 'rail');
    }
    // a few crossed twigs on the slope
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4;
      const z = lerp(S.z0 - 0.05, S.z1, t);
      const y = lerp(topY - 0.12, botY, t);
      const h = 0.95;
      balusters.push({ x: sx, y: y - h / 2, z: z, yaw: Math.PI / 2, tilt: 0.22, len: h * 1.08, v: 0 });
      balusters.push({ x: sx, y: y - h / 2, z: z, yaw: Math.PI / 2, tilt: -0.22, len: h * 1.08, v: 0 });
    }
    cabin.rails.push([sx, topY, S.z0 - 0.1, sx, botY, S.z1 + 0.05]);
    addBox(sx, (S.z0 + S.z1) / 2, 0.1, (S.z1 - S.z0) / 2 + 0.2, GROUND, topY, 0, 'rail');
  }
}

// The twig balusters are drawn with a few instanced crooked twigs.
function buildBalusters() {
  if (!balusters.length) return;
  const variants = [];
  for (let v = 0; v < 3; v++) {
    const r = rng(5000 + v * 97);
    const h = 1.0;
    const g = new THREE.CylinderGeometry(0.016, 0.026, h, 6, 4, false);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const t = (y + h / 2) / h;
      p.setX(i, x + (r() - 0.5) * 0.012 + t * t * 0.035);
      p.setZ(i, z + (r() - 0.5) * 0.012);
      const k = 1 + (r() - 0.5) * 0.12;
      p.setXYZ(i, p.getX(i) * k, y, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    variants.push(metreUV(g));
  }
  const groups = [[], [], []];
  for (const b of balusters) groups[b.v % 3].push(b);
  for (let v = 0; v < 3; v++) {
    if (!groups[v].length) continue;
    const mesh = new THREE.InstancedMesh(variants[v], M.log, groups[v].length);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'cabin.baluster' + v;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = V3(1, 1, 1);
    groups[v].forEach((b, i) => {
      e.set(b.tilt, b.yaw, (i % 3 - 1) * 0.05, 'YXZ');
      q.setFromEuler(e);
      sc.set(1, b.len, 1);
      m.compose(V3(b.x, b.y, b.z), q, sc);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    G.scene.add(mesh);
    meshes.push(mesh);
  }
}

// ---------------------------------------------------------------------------------------------
// The light posts and the door lanterns
// ---------------------------------------------------------------------------------------------

function buildLanterns() {
  // two tall light posts at the front corners of the deck
  for (const p of PROPS.lightPosts) {
    const [x, z] = p;
    const top = DECK_TOP + 2.55;
    const g = rbox(0.17, top - DECK_TOP, 0.17, 0.02);
    g.translate(x, (top + DECK_TOP) / 2, z);
    bucket('timber').push(g);
    // a cross brace and a little roof over the lantern
    const brace = rbox(0.5, 0.09, 0.09, 0.012);
    brace.rotateY(0.6);
    brace.translate(x, DECK_TOP + 2.25, z);
    bucket('timber').push(brace);
    const roof = rbox(0.34, 0.05, 0.34, 0.02);
    roof.rotateX(0.12);
    roof.translate(x, top + 0.16, z);
    bucket('timber').push(roof);
    const hood = new THREE.ConeGeometry(0.19, 0.16, 4, 1);
    hood.rotateY(Math.PI / 4);
    hood.translate(x, top + 0.06, z);
    bucket('iron').push(metreUV(hood));
    // the lantern's glass and its flame
    const glass = rbox(0.22, 0.30, 0.22, 0.02);
    glass.translate(x, top - 0.08, z);
    bucket('lanternGlass').push(glass);
    const core = new THREE.SphereGeometry(0.055, 8, 6);
    core.scale(1, 1.5, 1);
    core.translate(x, top - 0.10, z);
    bucket('flame').push(metreUV(core));
    addCyl(x, z, 0.12, DECK_TOP, top, 'post');
    cabinAnchors.push({ name: 'lightpost', base: DECK_TOP, ground: GROUND, sink: 0.02 });
  }
  // two lanterns by the side door, on the east wall
  for (const p of PROPS.doorLanterns) {
    const [x, z] = p;
    const y = FLOOR + 1.9;
    const br = rbox(0.16, 0.05, 0.05, 0.01);
    br.translate(x - 0.06, y + 0.16, z);
    bucket('iron').push(br);
    const hood = new THREE.ConeGeometry(0.13, 0.12, 4, 1);
    hood.rotateY(Math.PI / 4);
    hood.translate(x, y + 0.17, z);
    bucket('iron').push(metreUV(hood));
    const glass = rbox(0.16, 0.22, 0.16, 0.018);
    glass.translate(x, y - 0.02, z);
    bucket('lanternGlass').push(glass);
    const core = new THREE.SphereGeometry(0.042, 8, 6);
    core.scale(1, 1.5, 1);
    core.translate(x, y - 0.04, z);
    bucket('flame').push(metreUV(core));
  }
}

// ---------------------------------------------------------------------------------------------
// Snow on the cabin: the roof pillows, the rail caps, the post caps, the treads and the chimney
// ---------------------------------------------------------------------------------------------

const snowParts = [];       // { mesh, kind }   the lumps whose height follows the snowpack
const roofSnow = [];        // { mesh, geo, side, nx, nz, xs, zs, n }  the pillows on the roof

// A pillow: a squashed, lumpy blob whose height is 1 in local space (the mesh's scale.y is the depth).
function pillow(rx, rz, seed, lumps = 3) {
  const r = rng(seed);
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = fbm3(x * 2.4 + seed, y * 2.4, z * 2.4 - seed, 2);
    p.setXYZ(i, x * (1 + n * 0.28), Math.max(0, y) * (1 + n * 0.2), z * (1 + n * 0.28));
  }
  g.computeVertexNormals();
  g.scale(rx, 1, rz);
  void lumps; void r;
  return metreUV(g);
}

// A continuous ridge of snow along a rail cap: unit height like the pillows (the mesh's scale.y is the depth), a little wider
// than the 14 cm cap board, lumpy along its length and thinned out at both ends. Separate lumps on a rail read as a row of
// marshmallows; snow lies on a board as one rounded strip.
function railSnowStrip(x0, z0, x1, z1, seed) {
  const len = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / len, dz = (z1 - z0) / len;
  const n = Math.max(3, Math.round(len / 0.28)), m = 6, hw = 0.082;
  const pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * len;
    const end = Math.min(1, Math.min(s, len - s) / 0.16);                 // 0 at the very end, 1 after 16 cm
    const lump = 0.72 + 0.28 * (0.5 + 0.5 * fbm3(s * 1.7 + seed, seed * 0.37, 1.3, 2));
    const wide = 0.9 + 0.2 * (0.5 + 0.5 * fbm3(s * 1.1 - seed, 4.2, seed * 0.11, 2));
    for (let j = 0; j <= m; j++) {
      const u = (j / m) * 2 - 1;                                         // -1 .. 1 across the board
      const y = Math.pow(Math.max(0, 1 - u * u), 0.55) * lump * end;
      const off = u * hw * wide * (0.4 + 0.6 * end);
      pos.push(x0 + dx * s - dz * off, y, z0 + dz * s + dx * off);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * (m + 1) + j, b = a + 1, c = a + m + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);                                         // (d x p) = up: the faces look outward
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return metreUV(g);
}

// The pillows on the roof: a slab over each roof plane that overhangs the eaves a little.
function buildRoofSnow() {
  for (const side of [-1, 1]) {
    const nx = Q.low ? 8 : 14, nz = Q.low ? 6 : 12;
    const lip = 2;                                   // two rows that droop over the eave
    const rows = nx + lip + 1;
    const n1 = nz + 1;
    const xs = [], zs = [], nn = [];
    for (let i = 0; i < rows; i++) {
      const t = Math.min(i, nx) / nx;
      const x = side * t * ROOF_X;
      const over = i > nx ? (i - nx) / lip : 0;
      for (let j = 0; j <= nz; j++) {
        const z = lerp(-ROOF_Z - 0.08, ROOF_Z + 0.08, j / nz);
        xs.push(x + side * over * 0.12);
        zs.push(z);
        nn.push(fbm3(x * 0.55, z * 0.55, side * 3.3, 3) * 0.5 + 0.5);
      }
    }
    const cnt = xs.length;
    const pos = new Float32Array(cnt * 2 * 3);
    const uv = new Float32Array(cnt * 2 * 2);
    for (let i = 0; i < cnt; i++) {
      uv[i * 2] = zs[i]; uv[i * 2 + 1] = xs[i] * 0.9;
      uv[(cnt + i) * 2] = zs[i]; uv[(cnt + i) * 2 + 1] = xs[i] * 0.9;
    }
    const idx = [];
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < nz; j++) {
        const a = i * n1 + j, b = a + 1, c = a + n1, d = c + 1;
        idx.push(a, c, b, b, c, d);
        idx.push(cnt + a, cnt + b, cnt + c, cnt + b, cnt + d, cnt + c);
      }
    }
    // the rim
    for (let j = 0; j < nz; j++) {
      const a = (rows - 1) * n1 + j, b = a + 1;
      idx.push(a, b, cnt + a, b, cnt + b, cnt + a);
      const c = j, d = j + 1;
      idx.push(c, cnt + c, d, d, cnt + c, cnt + d);
    }
    for (let i = 0; i < rows - 1; i++) {
      const a = i * n1, b = (i + 1) * n1;
      idx.push(a, cnt + a, b, b, cnt + a, cnt + b);
      const c = i * n1 + nz, d = (i + 1) * n1 + nz;
      idx.push(c, b, cnt + c, d, cnt + c, cnt + b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, M.snow);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'cabin.roofsnow' + (side > 0 ? 'E' : 'W');
    G.scene.add(mesh);
    meshes.push(mesh);
    roofSnow.push({ mesh, geo: g, xs, zs, nn, cnt, side, nx, lip });
  }
}

// The pillows along the rail caps, on the post caps, on the treads and on the chimney cap.
function buildSnowCaps() {
  const parts = [];
  // along every railing cap: one continuous ridge
  for (const run of RAILS) {
    const [x0, z0, x1, z1] = run;
    parts.push({ key: 'rail', g: railSnowStrip(x0, z0, x1, z1, 700 + Math.round(x0 * 7 + z0 * 3)), y: RAIL_TOP - 0.012, k: 0.42 });
  }
  // on the tops of the railing posts and the lean-to posts
  for (const run of RAILS) {
    const [x0, z0, x1, z1] = run;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const np = Math.max(1, Math.round(len / 2.2));
    for (let i = 0; i <= np; i++) {
      const t = i / np;
      const g = pillow(0.105, 0.105, 900 + i * 17 + Math.round(x0 * 5 + z0 * 11));
      g.translate(lerp(x0, x1, t), 0, lerp(z0, z1, t));
      parts.push({ key: 'post', g, y: RAIL_TOP - 0.012, k: 0.5 });
    }
  }
  // on the step treads
  const S = STEPS, depth = (S.z1 - S.z0) / S.risers;
  for (let i = 0; i < S.risers; i++) {
    const y = DECK_TOP - (i + 1) * 0.2;
    const z0 = S.z0 + i * depth;
    const g = pillow(0.13, depth * 0.55, 1300 + i * 29);
    g.scale((S.x1 - S.x0) / 2 / 0.13, 1, 1);
    g.translate((S.x0 + S.x1) / 2, 0, z0 + depth * 0.5);
    parts.push({ key: 'step', g, y: y + 0.005, k: 0.55 });
  }
  // on the chimney cap
  {
    const w = CHIMNEY.x1 - CHIMNEY.x0, d = CHIMNEY.z1 - CHIMNEY.z0;
    const g = pillow(w * 0.62, d * 0.62, 1700);
    g.translate((CHIMNEY.x0 + CHIMNEY.x1) / 2, 0, (CHIMNEY.z0 + CHIMNEY.z1) / 2);
    parts.push({ key: 'chim', g, y: CHIMNEY.top + 0.16, k: 1.0 });
  }
  // one mesh for all the pillows; the geometry lives in world space and every vertex remembers the base it grows from
  for (const p of parts) { p.g.scale(1, p.k, 1); p.g.translate(0, p.y, 0); }
  const geos = parts.map((p) => prep(p.g));
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  const base = new Float32Array(total);
  let o = 0;
  for (let i = 0; i < geos.length; i++) {
    const g = geos[i], c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    base.fill(parts[i].y, o, o + c);
    o += c;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  smoothNormals(geo);                 // the merged triangles are not indexed: without this every face is flat-shaded
  const mesh = new THREE.Mesh(geo, M.snow);
  mesh.castShadow = false; mesh.receiveShadow = true;
  mesh.name = 'cabin.snow';
  mesh.visible = false;
  G.scene.add(mesh);
  meshes.push(mesh);
  snowParts.push({ mesh, geo, base, top: Float32Array.from(pos.filter((_, i) => i % 3 === 1)), n: total });
}

// Update the snow: the depth follows G.climate.snow (cm).
let lastSnow = -1;
function updateSnow() {
  const c = G.climate;
  const depth = clamp((c ? c.snow : 0) / 100, 0, 0.42);      // metres on the roof
  if (Math.abs(depth - lastSnow) < 0.004) return;
  lastSnow = depth;
  // the roof pillows
  for (const r of roofSnow) {
    const p = r.geo.attributes.position.array;
    for (let i = 0; i < r.cnt; i++) {
      const x = r.xs[i], z = r.zs[i];
      const base = roofTopY(x) + 0.02;
      const over = Math.abs(x) > ROOF_X - 1e-6 ? (Math.abs(x) - ROOF_X) : 0;
      const thick = depth * (0.45 + 0.8 * r.nn[i]) * (1 - Math.min(1, over * 4));
      let top = base + thick;
      let bot = base - 0.02;
      if (over > 0) {
        top = roofTopY(ROOF_X) - over * 0.85 + depth * 0.22 * r.nn[i];
        bot = top - 0.02 - depth * 0.1;
      }
      p[i * 3 + 1] = top;
      p[(r.cnt + i) * 3 + 1] = bot;
    }
    r.geo.attributes.position.needsUpdate = true;
    r.geo.computeVertexNormals();
    r.mesh.visible = depth > 0.006;
  }
  // the small pillows: every vertex grows from the base it was built on
  for (const s of snowParts) {
    s.mesh.visible = depth > 0.006;
    const p = s.geo.attributes.position.array;
    for (let i = 0; i < s.n; i++) {
      const b = s.base[i];
      p[i * 3 + 1] = b + (s.top[i] - b) * depth;
    }
    s.geo.attributes.position.needsUpdate = true;
    smoothNormals(s.geo);
  }
}

// ---------------------------------------------------------------------------------------------
// The icicles along the eaves
// ---------------------------------------------------------------------------------------------

const icicleMesh = { mesh: null, items: [] };

function icicleGeo() {
  // a spike that is round at the root and tapers to a blunt point
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const r = 0.038 * Math.pow(1 - t, 0.62) * (1 - 0.15 * t);
    pts.push(new THREE.Vector2(Math.max(0.0015, r), -t));
  }
  const g = new THREE.LatheGeometry(pts, 8);
  g.computeVertexNormals();
  return metreUV(g);
}

function buildIcicles() {
  const items = [];
  const r = rng(8800);
  // the two side eaves
  for (const s of [-1, 1]) {
    const n = Q.low ? 20 : 38;
    for (let i = 0; i < n; i++) {
      const z = lerp(-ROOF_Z + 0.3, ROOF_Z - 0.3, (i + 0.5) / n);
      items.push({ x: s * (ROOF_X - 0.03), y: roofTopY(ROOF_X) - 0.23, z, max: 0.16 + r() * 0.34, yaw: r() * TAU, seed: r() });
    }
  }
  // the gable rakes
  for (const gz of [-1, 1]) {
    const n = Q.low ? 10 : 18;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = lerp(ROOF_X - 0.4, 0.6, t) * (r() > 0.5 ? 1 : -1);
      const y = roofTopY(x) - 0.22;
      items.push({ x, y, z: gz * (ROOF_Z - 0.02), max: 0.12 + r() * 0.26, yaw: r() * TAU, seed: r() });
    }
  }
  const mesh = new THREE.InstancedMesh(icicleGeo(), M.ice, items.length);
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.name = 'cabin.icicles';
  icicleMesh.mesh = mesh;
  icicleMesh.items = items;
  G.scene.add(mesh);
  meshes.push(mesh);
  updateIcicles();
  // the drips: a few of the icicles let go when the air warms above freezing
  for (let i = 0; i < Math.min(10, items.length); i++) {
    const it = items[Math.floor(i * items.length / 10)];
    const em = { kind: 'drip', x: it.x, y: it.y, z: it.z, r: 0.05, rate: 0.2, on: () => 0 };
    em.on = () => {
      const c = G.climate;
      if (!c) return 0;
      return sat(c.icicleDrip * 1.4) * (0.35 + 0.65 * Math.abs(Math.sin(G.time * 0.7 + it.seed * 9)));
    };
    G.emitters.push(em);
    icicleMesh.emitters = icicleMesh.emitters || [];
    icicleMesh.emitters.push(em);
  }
}

function updateIcicles() {
  const c = G.climate;
  const amount = c ? clamp(c.icicles, 0, 1.1) : 0;
  const mesh = icicleMesh.mesh;
  if (!mesh) return;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = V3(1, 1, 1), p = V3();
  mesh.visible = amount > 0.01;
  icicleMesh.items.forEach((it, i) => {
    const L = it.max * amount;
    const k = 0.5 + 0.5 * Math.sqrt(Math.max(0.001, L / it.max));
    e.set(0, it.yaw, 0, 'YXZ');
    q.setFromEuler(e);
    sc.set(k, Math.max(0.001, L), k);
    p.set(it.x, it.y, it.z);
    m.compose(p, q, sc);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (icicleMesh.emitters) {
    for (const em of icicleMesh.emitters) {
      const it = icicleMesh.items.find((x) => Math.abs(x.x - em.x) < 1e-6 && Math.abs(x.z - em.z) < 1e-6);
      if (it) em.y = it.y - it.max * amount;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The colliders, the lights and the doors
// ---------------------------------------------------------------------------------------------

function registerColliders() {
  // the walls, with gaps at the slider (front) and at the side door (east)
  const wallY0 = GROUND - 0.6, wallY1 = EAVE + 0.4;
  addBox((-HX + -1.4) / 2, HZ, (-1.4 - -HX) / 2, 0.15, wallY0, wallY1, 0, 'wall');
  addBox((1.4 + HX) / 2, HZ, (HX - 1.4) / 2, 0.15, wallY0, wallY1, 0, 'wall');
  addBox(0, -HZ, HX, 0.15, wallY0, wallY1, 0, 'wall');
  addBox(-HX, 0, 0.15, HZ, wallY0, wallY1, 0, 'wall');
  addBox(HX, (-HZ + SIDE_DOOR.z0) / 2, 0.15, (SIDE_DOOR.z0 + HZ) / 2, wallY0, wallY1, 0, 'wall');
  addBox(HX, (SIDE_DOOR.z1 + HZ) / 2, 0.15, (HZ - SIDE_DOOR.z1) / 2, wallY0, wallY1, 0, 'wall');
  // the chimney
  addBox((CHIMNEY.x0 + CHIMNEY.x1) / 2, (CHIMNEY.z0 + CHIMNEY.z1) / 2, (CHIMNEY.x1 - CHIMNEY.x0) / 2 + 0.05, (CHIMNEY.z1 - CHIMNEY.z0) / 2, GROUND - 0.5, CHIMNEY.top, 0, 'chimney');
  // the deck edge: nobody walks under the porch
  addBox((-7.6 + -2.0) / 2, 9.0, (-2.0 + 7.6) / 2, 0.15, GROUND - 0.6, DECK_TOP, 0, 'deck');
  addBox((2.0 + 10.2) / 2, 9.0, (10.2 - 2.0) / 2, 0.15, GROUND - 0.6, DECK_TOP, 0, 'deck');
  addBox(10.2, (9.0 + -5.5) / 2, 0.15, (9.0 + 5.5) / 2, GROUND - 0.6, DECK_TOP, 0, 'deck');
  addBox((10.2 + 7.0) / 2, -5.5, (10.2 - 7.0) / 2, 0.15, GROUND - 0.6, DECK_TOP, 0, 'deck');
  addBox(-7.6, (5.5 + 9.0) / 2, 0.15, (9.0 - 5.5) / 2, GROUND - 0.6, DECK_TOP, 0, 'deck');
  // the walkable decks
  for (const d of DECKS) addPlatform(d[0], d[1], d[2], d[3], DECK_TOP, 'deck');
  // the doors: their blockers are switched off while they stand open
  cabin.doorBlock = addBox(HX, (SIDE_DOOR.z0 + SIDE_DOOR.z1) / 2, 0.12, (SIDE_DOOR.z1 - SIDE_DOOR.z0) / 2, GROUND - 0.6, FLOOR + SIDE_DOOR.h, 0, 'door');
  cabin.sliderBlock = addBox(0, HZ, (SLIDER.x1 - SLIDER.x0) / 2, 0.12, GROUND - 0.6, FLOOR + SLIDER.h, 0, 'slider');
}

function registerLights() {
  for (const p of PROPS.lightPosts) {
    const [x, z] = p;
    lights.add({
      pos: [x, DECK_TOP + 2.45, z], color: 0xffb673, intensity: 2.6, range: 9, indoor: false, night: true,
    });
  }
  for (const p of PROPS.doorLanterns) {
    const [x, z] = p;
    lights.add({
      pos: [x, FLOOR + 1.86, z], color: 0xffb066, intensity: 1.5, range: 5.5, indoor: false, night: true,
    });
  }
}

// The doors open for the walker: the side door swings out over the deck, the slider's east leaf rolls behind the west one.
const doorState = { front: 0, slider: 0, frontTarget: 0, sliderTarget: 0 };
// the test hook __set shuts both doors again, so a captured frame does not depend on the views rendered before it
G.resets.push(() => {
  doorState.front = doorState.slider = doorState.frontTarget = doorState.sliderTarget = 0;
  if (cabin.door) cabin.door.rotation.y = Math.PI / 2;
  if (cabin.slider) cabin.slider.position.x = SLIDER.x1 - (SLIDER.x1 - SLIDER.x0) / 4;
  if (cabin.doorBlock) { cabin.doorBlock.y0 = GROUND - 0.6; cabin.doorBlock.y1 = FLOOR + SIDE_DOOR.h; }
  if (cabin.sliderBlock) { cabin.sliderBlock.y0 = GROUND - 0.6; cabin.sliderBlock.y1 = FLOOR + SLIDER.h; }
});

function updateCabin(dt, t) {
  const cam = G.camera ? G.camera.position : null;
  if (cam) {
    const dxD = cam.x - HX, dzD = cam.z - (SIDE_DOOR.z0 + SIDE_DOOR.z1) / 2;
    const near = Math.hypot(dxD, dzD) < 1.8 && cam.y > FLOOR - 1.6 && cam.y < FLOOR + 4.5;
    doorState.frontTarget = near ? 1 : 0;
    const dxS = cam.x, dzS = cam.z - HZ;
    const nearS = Math.hypot(dxS, dzS) < 2.2 && cam.y > FLOOR - 1.6 && cam.y < FLOOR + 4.5;
    doorState.sliderTarget = nearS ? 1 : 0;
  }
  // the side door swings out over the deck about its north jamb
  if (doorState.frontTarget !== doorState.front) {
    events.emit('door', { id: 'front', open: doorState.frontTarget });
    doorState.front = doorState.frontTarget;
  }
  if (doorState.sliderTarget !== doorState.slider) {
    events.emit('door', { id: 'slider', open: doorState.sliderTarget });
    doorState.slider = doorState.sliderTarget;
  }
  const fo = damp(doorState.front, doorState.frontTarget, 4.2, dt);
  const so = damp(doorState.slider, doorState.sliderTarget, 4.6, dt);
  if (cabin.door) cabin.door.rotation.y = Math.PI / 2 + fo * SIDE_DOOR.open;
  if (cabin.slider) cabin.slider.position.x = lerp(SLIDER.x1 - (SLIDER.x1 - SLIDER.x0) / 4, SLIDER.x0 + (SLIDER.x1 - SLIDER.x0) / 4, so);
  // the blockers follow the doors
  if (cabin.doorBlock) {
    const open = fo > 0.35;
    cabin.doorBlock.y0 = open ? 900 : GROUND - 0.6;
    cabin.doorBlock.y1 = open ? 901 : FLOOR + SIDE_DOOR.h;
  }
  if (cabin.sliderBlock) {
    const open = so > 0.35;
    cabin.sliderBlock.y0 = open ? 900 : GROUND - 0.6;
    cabin.sliderBlock.y1 = open ? 901 : FLOOR + SLIDER.h;
  }
  updateSnow();
  updateIcicles();
  void t;
}

// ---------------------------------------------------------------------------------------------
// The glass materials (a fresnel reflection, no transmission pass: the windows stay cheap)
// ---------------------------------------------------------------------------------------------

let whiteTex = null;
function whiteMap() {
  if (!whiteTex) {
    whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    whiteTex.colorSpace = THREE.SRGBColorSpace;
    whiteTex.needsUpdate = true;
  }
  return whiteTex;
}

const GLASS_HOOK = [
  'vec3 Vg = normalize(cameraPosition - vWPos);',
  'float ndv = clamp(abs(dot(normalize(vWNormal), Vg)), 0.0, 1.0);',
  'float fres = pow(1.0 - ndv, 3.0);',
  'diffuseColor.a = clamp(0.10 + 0.78 * fres, 0.03, 0.94);',
  'vec2 pv = vPaneUv;',
  'float edge = min(min(pv.x, 1.0 - pv.x), min(pv.y, 1.0 - pv.y));',
  'float fn = vnoise(vWPos.xz * 19.0 + vWPos.y * 11.0);',
  'float fr = uFrost * smoothstep(0.34, 0.02, edge) * (0.5 + 0.5 * fn);',
  'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.88, 0.94), fr * 0.9);',
].join('\n');

// At night the panes mirror the lit room faintly: the warm walls as a soft sheen, and every lamp of the light pool as a blurred
// disc where the mirrored view ray meets it. By day the room's lamps are off and the reflection is lost against the outdoors.
// The room's level is looked up with a tolerance, because a pane stands in the wall, a little outside its room's box.
const GLASS_EMISSIVE = [
  '{',
  '  vec3 Pv = -vViewPosition;',
  '  vec3 Vv = normalize(vViewPosition);',
  '  vec3 Rv = reflect(-Vv, normal);',
  '  float roomLv = 0.0;',
  '  for (int i = 0; i < 9; i++) {',
  '    vec4 b = uRoomBox[i], inf = uRoomInfo[i];',
  '    if (vWPos.x >= b.x - 0.45 && vWPos.x <= b.z + 0.45 && vWPos.z >= b.y - 0.45 && vWPos.z <= b.w + 0.45 && vWPos.y >= inf.z && vWPos.y < inf.w) roomLv = max(roomLv, inf.y);',
  '  }',
  '  float inside = step(dot(cameraPosition - vWPos, normalize(vWNormal)), 0.0);',
  '  float fr = 0.08 + 0.92 * pow(1.0 - clamp(dot(Vv, normal), 0.0, 1.0), 4.0);',
  '  vec3 refl = vec3(1.0, 0.60, 0.33) * roomLv * ' + (0.020 * INDOOR_GAIN).toFixed(3) + ' * inside;',      // the lit walls are as bright in absolute terms as the lamps
  '#if NUM_POINT_LIGHTS > 0',
  '  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {',
  '    vec3 Ld = pointLights[i].position - Pv;',
  '    float d2 = dot(Ld, Ld);',
  '    float s = max(dot(Rv, Ld * inversesqrt(d2)), 0.0);',
  '    refl += pointLights[i].color * uLampMask[i] * (pow(s, 900.0) * 2.6 + pow(s, 80.0) * 0.10) / (' + INDOOR_GAIN.toFixed(1) + ' * max(d2, 0.6));',
  '  }',
  '#endif',
  '  totalEmissiveRadiance += refl * fr / max(diffuseColor.a, 0.06);',
  '}',
].join('\n');

const FROST_HOOK = [
  'float fn = vnoise(vWPos.xz * 24.0 + vWPos.y * 15.0);',
  'float fn2 = vnoise(vWPos.xz * 90.0 + 4.0);',
  'diffuseColor.rgb = mix(vec3(0.74, 0.82, 0.87), vec3(0.96, 0.98, 1.0), fn * 0.6 + fn2 * 0.4);',
  'diffuseColor.a = clamp(0.86 + 0.12 * fn, 0.0, 1.0);',
].join('\n');

// ---------------------------------------------------------------------------------------------
// Assembly: one mesh per material
// ---------------------------------------------------------------------------------------------

const MAT_OF = {
  logOut: 'log', logIn: 'logIn', chinkOut: 'chink', chinkIn: 'chinkIn',
  deck: 'deck', timber: 'timber', timberIn: 'timberIn', slate: 'slate',
  stone: 'stone', stoneIn: 'stoneIn', soot: 'soot', iron: 'iron', glass: 'glass',
  frosted: 'frosted', snow: 'snow', ice: 'ice', lanternGlass: 'lanternGlass', flame: 'flame',
};
const NO_SHADOW = { glass: 1, frosted: 1, ice: 1, lanternGlass: 1, flame: 1, logIn: 1 };
const REFLECT = { logOut: 1, timber: 1, timberIn: 1, slate: 1, stone: 1, stoneIn: 1, deck: 1 };

function assemble() {
  for (const key in MAT_OF) {
    const list = B[key];
    if (!list || !list.length) continue;
    const geo = merge(list);
    const mesh = new THREE.Mesh(geo, M[MAT_OF[key]]);
    mesh.castShadow = !NO_SHADOW[key];
    mesh.receiveShadow = !NO_SHADOW[key];
    mesh.name = 'cabin.' + key;
    if (REFLECT[key]) mesh.layers.enable(1);
    if (key === 'glass' || key === 'frosted') mesh.renderOrder = 1;
    G.scene.add(mesh);
    meshes.push(mesh);
  }
  // the sliding leaves: the east one is behind the west one, so it draws first
  if (cabin.slider) {
    cabin.slider.traverse((o) => { if (o.material === M.glass) o.renderOrder = 2; });
    const west = G.scene.getObjectByName('cabin.slider.west');
    if (west) west.traverse((o) => { if (o.material === M.glass) o.renderOrder = 3; });
  }
}

// The lines the string lights follow: the eaves, the gable rakes and the lean-to edge.
function buildEaveLines() {
  const ey = roofTopY(ROOF_X) - 0.13;
  for (const s of [-1, 1]) {
    cabin.eaves.push([s * ROOF_X, ey, -ROOF_Z, s * ROOF_X, ey, ROOF_Z]);
    for (const gz of [-1, 1]) {
      cabin.eaves.push([s * ROOF_X, ey, gz * ROOF_Z, 0, RIDGE - 0.13, gz * ROOF_Z]);
    }
  }
  cabin.eaves.push([LEANTO.x1, LEANTO.edgeY - 0.12, LEANTO.z0, LEANTO.x1, LEANTO.edgeY - 0.12, LEANTO.z1]);
}

// ---------------------------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------------------------

register('cabin', async (progress) => {
  progress(0.04, 'Reading the weather');
  buildMaterials();
  progress(0.12, 'Laying the log courses');
  buildWalls();
  progress(0.34, 'Raising the glass gable');
  buildGableFrame();
  buildGableGlass();
  buildSlider();
  buildSideDoor();
  buildWindows();
  progress(0.48, 'Slating the roof');
  buildRoof();
  buildCeiling();
  progress(0.60, 'Setting the stone');
  buildFoundation();
  buildChimney();
  buildFireplace();
  progress(0.72, 'Building the porch');
  buildDeck();
  buildThresholds();
  buildLeanto();
  buildRails();
  buildSteps();
  buildBalusters();
  buildLanterns();
  progress(0.86, 'Waiting for the snow');
  buildRoofSnow();
  buildSnowCaps();
  buildIcicles();
  buildEaveLines();
  assemble();
  registerColliders();
  registerLights();
  G.cabin = cabin;                 // the look-dev tools drive the doors through this
  G.add((dt, t) => cabin.update(dt, t));
  cabin.ready = true;
  progress(1, 'The cabin is ready');
});

// The plan, exported so the numbers can be checked without a browser.
export const cabinPlan = { WALLS, wallOpenings, spansFor, logProfile, logProfileIn, chinkProfile, sweep, ROOF_X, ROOF_Z, UP };

// ---------------------------------------------------------------------------------------------
// The automated check
// ---------------------------------------------------------------------------------------------

G.tests.cabin = () => {
  const res = { ok: true, bad: [], draws: 0, tris: 0, moduleDraws: 0, moduleTris: 0 };
  const bad = res.bad;
  // 1. no NaN or invalid matrices anywhere in the scene
  let nan = 0;
  G.scene.traverse((o) => {
    if (!o.matrix) return;
    const e = o.matrix.elements;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) { nan++; break; }
  });
  res.nan = nan;
  if (nan) bad.push(nan + ' objects have NaN matrices');
  // 2. nothing of the cabin is under the ground (except the foundation and the piers, which are bedded in)
  let below = 0;
  for (const a of cabinAnchors) {
    if (a.base < a.ground - a.sink - 0.002) {
      below++;
      if (bad.length < 8) bad.push(a.name + ' is under the ground (' + a.base.toFixed(2) + ' < ' + a.ground.toFixed(2) + ')');
    }
  }
  res.below = below;
  if (below) bad.push(below + ' parts of the cabin are below the ground');
  // 3. the budget
  const info = G.renderer ? G.renderer.info.render : null;
  res.draws = info ? info.calls : 0;
  res.tris = info ? info.triangles : 0;
  let md = 0, mt = 0;
  for (const m of meshes) {
    md += Array.isArray(m.material) ? m.material.length : 1;
    const g = m.geometry;
    const n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
    mt += (n / 3) * (m.isInstancedMesh ? m.count : 1);
  }
  res.moduleDraws = md;
  res.moduleTris = Math.round(mt);
  res.budget = { draws: 60, tris: 260000, lowDraws: 30, lowTris: 120000 };
  if (!Q.low) {
    if (md > 60) bad.push('the cabin uses ' + md + ' draw calls (the budget is 60)');
    if (mt > 260000) bad.push('the cabin uses ' + Math.round(mt) + ' triangles (the budget is 260000)');
  } else {
    if (md > 30) bad.push('the cabin uses ' + md + ' draw calls in low quality (the budget is 30)');
    if (mt > 120000) bad.push('the cabin uses ' + Math.round(mt) + ' triangles in low quality (the budget is 120000)');
  }
  // 4. the doors open and close when the camera comes close
  const cam = G.camera;
  if (cam && cabin.door && cabin.slider) {
    const keep = cam.position.clone();
    const saveF = doorState.front, saveS = doorState.slider;
    const drive = (x, y, z, n) => { cam.position.set(x, y, z); for (let i = 0; i < n; i++) cabin.update(1 / 30, G.time); };
    drive(HX + 1.0, FLOOR + 1.6, (SIDE_DOOR.z0 + SIDE_DOOR.z1) / 2, 40);
    res.doorOpen = +(cabin.door.rotation.y - Math.PI / 2).toFixed(3);
    res.doorBlockOff = cabin.doorBlock.y0 > 500;
    drive(0, FLOOR + 1.6, HZ + 1.2, 40);
    res.sliderOpen = +(cabin.slider.position.x).toFixed(3);
    res.sliderBlockOff = cabin.sliderBlock.y0 > 500;
    drive(-20, 12, -20, 60);
    res.doorShut = +(cabin.door.rotation.y - Math.PI / 2).toFixed(3);
    res.sliderShut = +(cabin.slider.position.x).toFixed(3);
    if (res.doorOpen < 0.9) bad.push('the side door did not open (rotation ' + res.doorOpen + ')');
    if (res.doorShut > 0.15) bad.push('the side door did not close (rotation ' + res.doorShut + ')');
    if (res.sliderOpen > -0.6) bad.push('the slider did not open (x ' + res.sliderOpen + ')');
    if (res.sliderShut < 0.6) bad.push('the slider did not close (x ' + res.sliderShut + ')');
    if (!res.doorBlockOff) bad.push('the side door still blocks the walker while it is open');
    if (!res.sliderBlockOff) bad.push('the slider still blocks the walker while it is open');
    cam.position.copy(keep);
    doorState.front = saveF; doorState.slider = saveS;
  }
  // 5. the deck, the steps and the door gaps are in the colliders
  const plat = platforms;
  res.platforms = plat.length;
  const tags = {};
  for (const p of plat) tags[p.tag] = (tags[p.tag] || 0) + 1;
  res.deckPlatforms = tags.deck || 0;
  res.stepPlatforms = tags.step || 0;
  if (!res.deckPlatforms) bad.push('the deck is not registered as a platform');
  if (!res.stepPlatforms) bad.push('the steps are not registered as platforms');
  const cols = colliders;
  const wallGaps = [];
  for (const c of cols) {
    if (c.tag === 'door' || c.tag === 'slider') wallGaps.push(c.tag);
  }
  res.doorColliders = wallGaps;
  if (wallGaps.length < 2) bad.push('the side door and the slider are not registered as gaps');
  res.ok = bad.length === 0;
  return res;
};
