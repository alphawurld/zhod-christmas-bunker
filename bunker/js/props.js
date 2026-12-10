// props.js — the yard around the cabin: the dock and its lantern, the swim buoys, the stone path, the fire pit and its
// chairs, the woodpile and chopping block, the hot tub, the bird feeder, the shoreline boulders and the lily pads.
// Everything is built in code (no models, no image files): rounded, tapered, irregular shapes only.
// Rule of this file: every height comes from heightAt(x, z) (the ground) or FLOOR (the deck). Nothing that belongs on
// land may sit in the water, and nothing that floats may sit on the ground.
import * as THREE from 'three';
import { G, Q, U } from './globals.js';
import { register } from './registry.js';
import { PROPS, FLOOR, HX } from './layout.js';
import { heightAt, lakeDist, normalAt, pathX } from './heightfield.js';
import { textures } from './textures.js';
import { surface } from './surface.js';
import { lights } from './lights.js';
import { addBox, addCyl, addPlatform } from './colliders.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { rng, fbm3, sat, lerp, TAU } from './util.js';
import { smoothNormals, lathe } from './models.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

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

// Merge geometries that share one material.
function merge(list) {
  if (!list.length) return new THREE.BufferGeometry();
  const geos = list.map(prep);
  const out = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return out;
}

// Merge parts that use different materials into one geometry with groups (one draw call per material).
// Parts that use the same material are joined into a single group.
function combine(parts) {
  const geos = parts.map((p) => prep(p.geo));
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let vo = 0, start = 0;
  const groups = [];
  geos.forEach((g, i) => {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    uv.set(g.attributes.uv.array, vo * 2);
    const mat = parts[i].mat;
    const last = groups[groups.length - 1];
    if (last && last.mat === mat) last.count += c;
    else groups.push({ start, count: c, mat });
    start += c; vo += c;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (const gr of groups) out.addGroup(gr.start, gr.count, gr.mat);
  geos.forEach((g) => g.dispose());
  return out;
}

// A box with every edge bevelled: nothing in the yard reads as a raw primitive.
function rbox(w, h, d, r = 0.014, seg = 1) {
  const rr = Math.max(0.004, Math.min(r, Math.min(w, h, d) * 0.45));
  return metreUV(new RoundedBoxGeometry(w, h, d, seg, rr));
}

// A board: a bevelled plank, a little warped so no two are identical.
function board(len, wid, thick, seed = 0, warp = 0.004) {
  const g = rbox(len, thick, wid, Math.min(thick, wid) * 0.3);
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

// A pole between two points (poles, dowels, hoops, rope).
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

// A rounded, noise-displaced boulder. Different every time (seeded), never a sphere.
function rock(r, seed, squash = 0.72, detail = 1, rough = 0.26) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  const o = (seed * 13.77) % 97;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const n = fbm3(x * 1.5 + o, y * 1.5 - o, z * 1.5 + o * 0.5, 3);
    const k = 1 + n * rough;
    p.setXYZ(i, (x / l) * r * k, (y / l) * r * k * squash, (z / l) * r * k);
  }
  smoothNormals(g);
  return metreUV(g);
}

// A slightly irregular post or piling: a tapered cylinder with a rough surface.
function post(r0, r1, h, seg = 10, seed = 0) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 3, false);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const rr = Math.hypot(x, z);
    if (rr < 1e-5) continue;
    const a = Math.atan2(z, x);
    const n = fbm3(Math.cos(a) * 2.4 + seed, y * 1.7, Math.sin(a) * 2.4 - seed, 2);
    const k = 1 + n * 0.07;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return metreUV(g);
}

// ---------------------------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------------------------

export const props = {
  anchors: [],            // { name, x, z, base, ground, sink, lakeDist, wet } for the automated check
  buoys: [],
  pads: [],
  woodpileMax: 0,
  woodpileShown: -1,
  lilyScale: 0,
  ready: false,
  update(dt, t) { updateProps(dt, t); },
};

const M = {};              // materials
const B = {};              // geometry buckets, merged per material at the end
const meshes = [];         // every mesh this module adds (for the NaN check)

function bucket(name) { if (!B[name]) B[name] = []; return B[name]; }

// Record where a prop meets the ground, so the check can tell floating from sinking.
//   base: the lowest point of the prop; top: its highest point (when it matters);
//   ground: the surface it stands on (the deck, not the ground, for the things on the porch);
//   sink: how far it is allowed to be buried; wet: it belongs to the water, so the lake test does not apply.
function anchor(name, x, z, base, sink = 0.08, float = 0.06, wet = false, groundY = null, top = null, topMin = null, topMax = null) {
  props.anchors.push({
    name, x, z, base, top, topMin, topMax,
    ground: groundY === null ? heightAt(x, z) : groundY,
    sink, float, wet, lakeDist: lakeDist(x, z),
  });
}
function anchorGeo(name, x, z, geo, sink = 0.08, float = 0.06, wet = false, groundY = null, topMin = null, topMax = null) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  anchor(name, x, z, bb.min.y, sink, float, wet, groundY, bb.max.y, topMin, topMax);
}
// Sit a shape on the ground: its top ends up at (ground + proud) and the rest follows.
function seatTop(geo, ground, proud) {
  geo.computeBoundingBox();
  geo.translate(0, ground + proud - geo.boundingBox.max.y, 0);
  geo.computeBoundingBox();
  return geo;
}
// Or bed it into the ground: its lowest point ends up at (ground - bury).
function seatBottom(geo, ground, bury) {
  geo.computeBoundingBox();
  geo.translate(0, ground - bury - geo.boundingBox.min.y, 0);
  geo.computeBoundingBox();
  return geo;
}

// ---------------------------------------------------------------------------------------------
// The dock: planks on joists and pilings, a lantern post at the end and a cleat for the bow line.
// ---------------------------------------------------------------------------------------------
function buildDock() {
  const D = PROPS.dock;
  const deckTop = D.y;                 // 0.55: the deck stands 55 cm above the lake surface
  const halfW = D.w / 2;               // 1.8 m wide
  const plankT = 0.055, plankW = 0.165, pitch = 0.2;
  const r = rng(9101);
  let z = D.z0 + 0.07;
  while (z < D.z1 - 0.06) {
    const g = board(D.w + 0.05, plankW, plankT, r() * 10, 0.003);
    at(g, D.x + (r() - 0.5) * 0.02, deckTop - plankT / 2 + (r() - 0.5) * 0.004, z + plankW / 2, (r() - 0.5) * 0.012);
    bucket('deck').push(g);
    z += pitch;
  }

  // the rim boards along the edges of the deck
  for (const sx of [-1, 1]) {
    bucket('logDock').push(at(rbox(0.05, 0.17, D.z1 - D.z0 - 0.02, 0.012), D.x + sx * (halfW + 0.012), deckTop - 0.085, (D.z0 + D.z1) / 2));
  }
  bucket('logDock').push(at(rbox(D.w + 0.09, 0.17, 0.05, 0.012), D.x, deckTop - 0.085, D.z1 - 0.01));
  bucket('logDock').push(at(rbox(D.w + 0.09, 0.17, 0.05, 0.012), D.x, deckTop - 0.085, D.z0 + 0.01));

  // joists and cross braces
  const joistTop = deckTop - plankT;
  for (const sx of [-1, 1]) {
    bucket('logDock').push(at(rbox(0.16, 0.19, D.z1 - D.z0 - 0.1, 0.02), D.x + sx * 0.72, joistTop - 0.095, (D.z0 + D.z1) / 2));
  }
  bucket('logDock').push(at(rbox(0.12, 0.14, D.z1 - D.z0 - 0.1, 0.02), D.x, joistTop - 0.13, (D.z0 + D.z1) / 2));

  // pilings: driven into the lake bed, in pairs under the joists
  const pileZ = [24.5, 25.9, 28.6, 31.3, 34.0, 36.7, 38.1];
  for (const pz of pileZ) {
    for (const sx of [-1, 1]) {
      const px = D.x + sx * 0.72;
      const bed = heightAt(px, pz);
      const bottom = bed - 0.75, top = joistTop - 0.05;
      const g = post(0.115, 0.098, top - bottom, 10, pz * 3.1 + sx);
      at(g, px, (bottom + top) / 2, pz);
      bucket('barkDock').push(g);
    }
    bucket('logDock').push(at(rbox(1.46, 0.11, 0.11, 0.018), D.x, 0.12, pz));
  }
  // diagonal braces between the bays (a braced dock does not rack)
  for (let i = 0; i < pileZ.length - 1; i++) {
    const za = pileZ[i], zb = pileZ[i + 1];
    const up = i % 2 === 0;
    bucket('logDock').push(strut(D.x - 0.72, up ? 0.16 : joistTop - 0.2, za, D.x + 0.72, up ? joistTop - 0.2 : 0.16, zb, 0.09, 0.09));
  }

  // ---- the lantern post at the end of the dock
  const lp = V3(D.x - 0.64, deckTop, D.z1 - 0.75);
  bucket('logDock').push(at(rbox(0.14, 2.0, 0.14, 0.022), lp.x, lp.y + 1.0, lp.z));
  bucket('logDock').push(at(rbox(0.2, 0.07, 0.2, 0.02), lp.x, lp.y + 2.02, lp.z));      // cap
  bucket('iron').push(pole(lp.x, lp.y + 1.78, lp.z, lp.x + 0.02, lp.y + 1.78, lp.z, 0.011, 0.011, 6));
  // the lantern: a little iron cage with a glass box and a warm core
  const lx = lp.x + 0.02, ly = lp.y + 1.56, lz = lp.z;
  bucket('iron').push(at(rbox(0.185, 0.022, 0.185, 0.007), lx, ly + 0.135, lz));
  bucket('iron').push(at(rbox(0.16, 0.02, 0.16, 0.007), lx, ly - 0.135, lz));
  for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    bucket('iron').push(at(rbox(0.013, 0.27, 0.013, 0.004), lx + ox * 0.072, ly, lz + oz * 0.072));
  }
  bucket('iron').push(place(new THREE.ConeGeometry(0.125, 0.085, 4), lx, ly + 0.19, lz, 0, Math.PI / 4, 0));

  // ---- the cleat the canoe ties to: the tie point is (0.75, 0.62, 38.2)
  const C = PROPS.cleat;
  bucket('iron').push(pole(C.x, deckTop, C.z, C.x, 0.605, C.z, 0.026, 0.024, 8));
  bucket('iron').push(pole(C.x - 0.11, 0.618, C.z, C.x + 0.11, 0.618, C.z, 0.019, 0.019, 8));
  bucket('iron').push(pole(C.x - 0.11, 0.618, C.z, C.x - 0.135, 0.665, C.z, 0.016, 0.014, 6));
  bucket('iron').push(pole(C.x + 0.11, 0.618, C.z, C.x + 0.135, 0.665, C.z, 0.016, 0.014, 6));
  bucket('iron').push(at(new THREE.CylinderGeometry(0.06, 0.07, 0.02, 10), C.x, deckTop + 0.01, C.z));

  // the glass box and the flame inside it
  const glassGeo = at(rbox(0.135, 0.25, 0.135, 0.01), lx, ly, lz);
  const coreGeo = at(new THREE.SphereGeometry(0.026, 10, 8), lx, ly - 0.02, lz);

  // the lamp itself: an outdoor lamp that comes on at dusk
  lights.add({
    pos: [lx, ly, lz], color: 0xffb070, intensity: 2.4, range: 9.5,
    night: true, indoor: false, on: () => 1,
  });
  addCyl(lp.x, lp.z, 0.1, deckTop, deckTop + 2.05, 'dock.post');

  // the dock is walkable
  addPlatform(D.x - halfW, D.z0, D.x + halfW, D.z1, deckTop, 'dock');

  anchor('dock', D.x, D.z0 + 0.05, heightAt(D.x, D.z0 + 0.05) - 0.45, 0.7);
  return { glassGeo, coreGeo };
}

// ---------------------------------------------------------------------------------------------
// Swim buoys: they ride the real waves and tug at their anchor lines.
// ---------------------------------------------------------------------------------------------
function buildBuoys() {
  const r = rng(3311);
  const capGeo = new THREE.SphereGeometry(0.19, 18, 9, 0, TAU, 0, Math.PI / 2);
  capGeo.scale(1, 1.06, 1); metreUV(capGeo);
  const lowGeo = new THREE.SphereGeometry(0.19, 18, 9, 0, TAU, Math.PI / 2, Math.PI / 2);
  lowGeo.scale(1, 1.06, 1); metreUV(lowGeo);
  // the mast and the flag ride along with the buoy
  const mastGeo = pole(0, 0.16, 0, 0, 0.46, 0, 0.012, 0.009, 6);
  const flag = new THREE.BufferGeometry();
  flag.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0.012, 0.42, 0, 0.15, 0.385, 0.012, 0.012, 0.335, 0,
  ]), 3));
  flag.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  flag.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 0.14, 0, 0, 0.09]), 2));

  const n = PROPS.buoys.length;
  const red = new THREE.InstancedMesh(merge([capGeo, flag]), M.buoyRed, n);
  const white = new THREE.InstancedMesh(merge([lowGeo, mastGeo]), M.buoyWhite, n);
  const ropeGeo = metreUV(new THREE.CylinderGeometry(0.013, 0.013, 1, 6, 1, true));
  const rope = new THREE.InstancedMesh(ropeGeo, M.rope, n);
  for (const m of [red, white, rope]) {
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    meshes.push(m); G.scene.add(m);
  }

  PROPS.buoys.forEach((p, i) => {
    props.buoys.push({ x: p[0], z: p[1], bed: heightAt(p[0], p[1]), yaw: r() * TAU, red, white, rope, idx: i });
  });
}

// ---------------------------------------------------------------------------------------------
// The stone path: flat rounded stepping stones, set a little into the ground.
// ---------------------------------------------------------------------------------------------
function buildPath() {
  const P = PROPS.path;
  const r = rng(777);
  let z = P.z0 + 0.55;
  let i = 0;
  while (z < P.z1 - 0.3) {
    const cx = pathX(z) + (r() - 0.5) * 0.42;
    const sz = 0.26 + r() * 0.17;                 // half-size 0.26..0.43 -> 0.5..0.85 m across
    const g = rock(sz, 200 + i * 7, 0.30 + r() * 0.10, 1, 0.3);
    const gy = heightAt(cx, z);
    const nrm = normalAt(cx, z);
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(nrm[0], nrm[1], nrm[2]).normalize());
    const m = new THREE.Matrix4().compose(V3(cx, gy, z), q, V3(1, 1, 1));
    m.multiply(new THREE.Matrix4().makeRotationY(r() * TAU));
    g.applyMatrix4(m);
    // set the stone into the slope: its top stands about 7 cm proud of the ground
    seatTop(g, gy, 0.09);
    bucket('granite').push(g);
    anchorGeo('path.stone' + i, cx, z, g, sz * 0.8 + 0.12, 0.06, false, null, 0.02, 0.45);
    z += 0.78 + r() * 0.42;
    i++;
  }
}

// ---------------------------------------------------------------------------------------------
// The fire pit: a ring of rounded fieldstones, and Adirondack chairs around it.
// ---------------------------------------------------------------------------------------------
function adirondackChair() {
  const parts = [];
  const seatBack = -0.26, seatFront = 0.30, yBack = 0.30, yFront = 0.41;
  // seat slats, fanning from a narrow back to a wide front
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    parts.push(strut(lerp(-0.15, 0.15, t), yBack, seatBack, lerp(-0.30, 0.30, t), yFront, seatFront, 0.085, 0.036, 0.01));
  }
  // back slats, leaning back
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const y = lerp(0.36, 0.84, t);
    const z = seatBack - (y - 0.30) * 0.46;
    const w = lerp(0.54, 0.44, t);
    parts.push(strut(-w / 2, y, z, w / 2, y, z, 0.032, 0.1, 0.01));
  }
  // arms, legs and the rear rail
  for (const sx of [-1, 1]) {
    parts.push(strut(sx * 0.30, 0.63, -0.31, sx * 0.30, 0.615, 0.27, 0.2, 0.045, 0.012));
    parts.push(strut(sx * 0.29, 0.40, 0.25, sx * 0.30, 0.60, 0.24, 0.075, 0.055, 0.012));
    parts.push(strut(sx * 0.28, 0.0, 0.245, sx * 0.29, 0.40, 0.26, 0.08, 0.07, 0.014));
    parts.push(strut(sx * 0.25, 0.0, -0.19, sx * 0.21, 0.34, -0.29, 0.09, 0.07, 0.014));
  }
  parts.push(strut(-0.24, 0.14, -0.215, 0.24, 0.14, -0.215, 0.05, 0.06, 0.01));
  return merge(parts);
}

function buildFirePit() {
  const F = PROPS.firePit;
  const r = rng(5150);
  const stones = 13;
  for (let i = 0; i < stones; i++) {
    const a = (i / stones) * TAU + (r() - 0.5) * 0.12;
    const rad = F.r * (0.94 + r() * 0.14);
    const x = F.x + Math.cos(a) * rad, z = F.z + Math.sin(a) * rad;
    const sz = 0.19 + r() * 0.07;
    const g = rock(sz, 300 + i * 13, 0.72 + r() * 0.2, 1, 0.3);
    const gy = heightAt(x, z);
    at(g, x, gy, z, r() * TAU);
    seatBottom(g, gy, sz * 0.3);      // the stones are bedded into the lawn
    bucket('stone').push(g);
  }
  const gy = heightAt(F.x, F.z);
  anchor('firepit', F.x, F.z, gy - 0.1, 0.3);
  addCyl(F.x, F.z, F.r * 1.05, gy - 0.2, gy + 0.42, 'firepit');

  // chairs around the fire, on the lawn, each turned towards the flames
  const chairGeo = adirondackChair();
  const angles = [0.55, 2.05, 3.6, 5.1];
  angles.forEach((a, i) => {
    const rad = 2.35 + (i % 2) * 0.16;
    const x = F.x + Math.cos(a) * rad, z = F.z + Math.sin(a) * rad;
    const gy2 = heightAt(x, z);
    const yaw = Math.atan2(F.x - x, F.z - z);
    const g = chairGeo.clone();
    at(g, x, gy2, z, yaw);
    bucket('logYard').push(g);
    addBox(x, z, 0.36, 0.4, gy2 - 0.05, gy2 + 0.9, yaw, 'chair' + i);
    anchor('firepit.chair' + i, x, z, gy2, 0.12);
  });
}

// ---------------------------------------------------------------------------------------------
// The woodpile against the west wall, the chopping block with the axe in it, a bucket and a stump.
// ---------------------------------------------------------------------------------------------

// The split log: a half round. Group 0 = the curved bark back, group 1 = the flat split face and the ends.
function buildLogGeometry(rad, len, seg) {
  const shell = new THREE.CylinderGeometry(rad, rad * 0.94, len, seg, 1, true, Math.PI, Math.PI);
  shell.rotateZ(Math.PI / 2);                       // axis along x, the flat face up
  const flat = new THREE.PlaneGeometry(len, rad * 2, 1, 1);
  flat.rotateX(-Math.PI / 2);                       // the split face, pointing up
  const endA = new THREE.CircleGeometry(rad * 0.97, seg, Math.PI, Math.PI);
  endA.rotateY(-Math.PI / 2); endA.translate(-len / 2, 0, 0);
  const endB = new THREE.CircleGeometry(rad * 0.91, seg, Math.PI, Math.PI);
  endB.rotateY(Math.PI / 2); endB.translate(len / 2, 0, 0);
  const bark = prep(shell);
  const wood = combine([{ geo: prep(flat), mat: 1 }, { geo: merge([endA, endB]), mat: 1 }]);
  const geo = combine([{ geo: bark, mat: 0 }, { geo: wood, mat: 1 }]);
  wood.dispose();
  return geo;
}

function buildWoodpile() {
  const W = PROPS.woodpile;
  const gy = heightAt((W.x0 + W.x1) / 2, (W.z0 + W.z1) / 2);
  const r = rng(8802);
  // the rack: two uprights, a top beam and two rails holding the front of the pile
  const ux = W.x0 + 0.09;
  for (const z of [W.z0 + 0.12, W.z1 - 0.12]) {
    bucket('barkDock').push(at(rbox(0.075, 1.42, 0.075, 0.012), ux, gy + 0.71, z));
  }
  bucket('barkDock').push(at(rbox(0.085, 0.075, W.z1 - W.z0 - 0.2, 0.014), ux, gy + 1.36, (W.z0 + W.z1) / 2));
  for (const y of [0.34, 0.86]) {
    bucket('barkDock').push(at(rbox(0.065, 0.065, W.z1 - W.z0 - 0.2, 0.012), ux, gy + y, (W.z0 + W.z1) / 2));
  }
  for (const z of [W.z0 + 0.35, (W.z0 + W.z1) / 2, W.z1 - 0.35]) {
    bucket('barkDock').push(at(rbox(W.x1 - W.x0 - 0.16, 0.08, 0.12, 0.014), (W.x0 + W.x1) / 2 - 0.02, gy + 0.05, z));
  }
  anchor('woodpile', (W.x0 + W.x1) / 2, (W.z0 + W.z1) / 2, gy + 0.01, 0.12);
  addBox((W.x0 + W.x1) / 2, (W.z0 + W.z1) / 2, (W.x1 - W.x0) / 2 + 0.06, (W.z1 - W.z0) / 2, gy - 0.1, gy + 1.4, 0, 'woodpile');

  // the split logs: half rounds stacked in courses, the flat split face up
  const rad = 0.145, len = 0.42, layers = 7, slots = 12, depth = 2;
  const seg = Q.low ? 8 : 12;
  const geo = buildLogGeometry(rad, len, seg);
  props.woodpileMax = layers * slots * depth;
  const inst = new THREE.InstancedMesh(geo, [M.bark, M.log], props.woodpileMax);
  inst.castShadow = true; inst.receiveShadow = true; inst.frustumCulled = false;
  inst.layers.enable(1);
  meshes.push(inst); G.scene.add(inst);
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion(), sc = V3(1, 1, 1), pos = V3(0, 0, 0), eul = new THREE.Euler();
  let n = 0;
  // fill order: bottom course first, then northwards along the wall
  for (let li = 0; li < layers; li++) {
    for (let zi = 0; zi < slots; zi++) {
      for (let di = 0; di < depth; di++) {
        const x = di === 0 ? W.x0 + 0.1 + len / 2 : W.x0 + 0.12 + len + len / 2;
        const z = W.z0 + 0.16 + zi * 0.29 + (r() - 0.5) * 0.035;
        const y = gy + 0.1 + rad + li * rad;
        eul.set((r() - 0.5) * 0.02, (r() - 0.5) * 0.07, (r() - 0.5) * 0.02);
        q.setFromEuler(eul);
        sc.set(0.9 + r() * 0.18, 0.94 + r() * 0.06, 0.9 + r() * 0.18);
        pos.set(x, y, z);
        mtx.compose(pos, q, sc);
        inst.setMatrixAt(n++, mtx);
      }
    }
  }
  inst.count = 0;
  inst.instanceMatrix.needsUpdate = true;
  props.woodpileMesh = inst;
  return inst;
}

// The chopping block with the axe stuck in it, a bucket and a tree stump.
function buildChoppingArea() {
  const Bp = PROPS.choppingBlock;
  const gy = heightAt(Bp.x, Bp.z);
  const r = rng(2244);

  // the block: a big round of a log, bark on the side, sawn on top
  const blockR = 0.31, blockH = 0.44;
  const side = metreUV(new THREE.CylinderGeometry(blockR * 0.97, blockR, blockH, 16, 2, true));
  const top = metreUV(new THREE.CircleGeometry(blockR * 0.97, 16));
  top.rotateX(-Math.PI / 2); top.translate(0, blockH / 2, 0);
  at(side, Bp.x, gy + blockH / 2, Bp.z, 0.3);
  at(top, Bp.x, gy + blockH / 2, Bp.z, 0.3);
  bucket('barkYard').push(side);
  bucket('logYard').push(top);

  // the axe: a wooden handle and an iron head, buried in the block
  const hx = Bp.x - 0.06, hz = Bp.z + 0.04;
  const tipX = hx + 0.17, tipZ = hz - 0.05;
  bucket('logYard').push(strut(hx, gy + blockH - 0.24, hz, tipX, gy + blockH + 0.44, tipZ, 0.038, 0.03, 0.012));
  const hp = V3(tipX, gy + blockH + 0.44, tipZ);
  bucket('iron').push(at(rbox(0.185, 0.07, 0.032, 0.012), hp.x + 0.05, hp.y + 0.028, hp.z));   // the blade
  bucket('iron').push(at(rbox(0.022, 0.078, 0.036, 0.006), hp.x + 0.142, hp.y + 0.028, hp.z)); // the cutting edge
  bucket('iron').push(at(rbox(0.062, 0.115, 0.05, 0.012), hp.x - 0.048, hp.y, hp.z));        // the eye, over the handle

  // the bucket: a tapered pail with a rim and a wire handle
  const bx = Bp.x - 0.72, bz = Bp.z + 0.42;
  const bgy = heightAt(bx, bz);
  const pail = metreUV(new THREE.CylinderGeometry(0.155, 0.125, 0.3, 14, 1, true));
  at(pail, bx, bgy + 0.15, bz);
  bucket('iron').push(pail);
  bucket('iron').push(place(new THREE.TorusGeometry(0.156, 0.012, 6, 16), bx, bgy + 0.3, bz, Math.PI / 2, 0, 0));
  bucket('iron').push(place(new THREE.CircleGeometry(0.128, 14), bx, bgy + 0.02, bz, -Math.PI / 2, 0, 0));
  bucket('iron').push(place(new THREE.TorusGeometry(0.15, 0.008, 5, 14, Math.PI), bx, bgy + 0.3, bz, 0, Math.PI / 2, 0));

  // the stump: a cut tree stump with root flares
  const sx = Bp.x - 0.95, sz = Bp.z - 0.72;
  const sgy = heightAt(sx, sz);
  const stumpR = 0.3, stumpH = 0.42;
  const sSide = metreUV(new THREE.CylinderGeometry(stumpR * 0.95, stumpR * 1.06, stumpH, 14, 2, true));
  const sTop = metreUV(new THREE.CircleGeometry(stumpR * 0.95, 14));
  sTop.rotateX(-Math.PI / 2); sTop.translate(0, stumpH / 2, 0);
  at(sSide, sx, sgy + stumpH / 2 - 0.03, sz, 0.6);
  at(sTop, sx, sgy + stumpH / 2 - 0.03, sz, 0.6);
  bucket('barkYard').push(sSide);
  bucket('logYard').push(sTop);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.4;
    bucket('barkYard').push(strut(sx + Math.cos(a) * stumpR * 0.8, sgy + 0.02, sz + Math.sin(a) * stumpR * 0.8,
      sx + Math.cos(a) * stumpR * 1.45, sgy - 0.06, sz + Math.sin(a) * stumpR * 1.45, 0.1, 0.09, 0.02));
  }

  anchor('choppingBlock', Bp.x, Bp.z, gy, 0.1);
  anchor('stump', sx, sz, sgy - 0.06, 0.25);
  addCyl(Bp.x, Bp.z, blockR + 0.04, gy, gy + blockH, 'choppingblock');
  addCyl(sx, sz, stumpR + 0.1, sgy - 0.2, sgy + stumpH, 'stump');
}

// ---------------------------------------------------------------------------------------------
// The hot tub on the east deck.
// ---------------------------------------------------------------------------------------------
function buildHotTub() {
  const H = PROPS.hotTub;
  const base = FLOOR;                     // the deck top
  const R = H.r, tubH = 0.78;
  const seg = Q.low ? 24 : 48;
  // the stave wall: a cylinder with a groove between every stave
  const wall = new THREE.CylinderGeometry(R, R * 0.985, tubH, seg, 1, true);
  const p = wall.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const groove = 1 - 0.5 * (1 - Math.cos(24 * a));
    const k = 1 - groove * 0.022;
    p.setXYZ(i, x * k, y, z * k);
  }
  wall.computeVertexNormals(); metreUV(wall);
  bucket('tubStaves').push(wall);
  const floor = metreUV(new THREE.CircleGeometry(R * 0.985, seg));
  floor.rotateX(-Math.PI / 2); floor.translate(0, -tubH / 2 + 0.02, 0);
  bucket('tubStaves').push(floor);
  const rim = metreUV(new THREE.TorusGeometry(R * 0.995, 0.035, 7, seg));
  rim.rotateX(Math.PI / 2); rim.translate(0, tubH / 2, 0);
  bucket('tubStaves').push(rim);

  // iron hoops
  for (const hy of [-tubH / 2 + 0.09, 0.04, tubH / 2 - 0.07]) {
    const t = metreUV(new THREE.TorusGeometry(R * 1.012, 0.018, 6, seg));
    t.rotateX(Math.PI / 2); t.translate(0, hy, 0);
    bucket('hoops').push(t);
  }

  // the step: two boards up to the rim on the lake side
  bucket('logYard').push(at(rbox(0.62, 0.06, 0.34, 0.015), H.x, base + 0.22, H.z + R + 0.42));
  bucket('logYard').push(at(rbox(0.62, 0.06, 0.34, 0.015), H.x, base + 0.44, H.z + R + 0.14));
  bucket('logYard').push(strut(H.x - 0.26, base, H.z + R + 0.5, H.x - 0.26, base + 0.22, H.z + R + 0.5, 0.06, 0.06, 0.012));
  bucket('logYard').push(strut(H.x + 0.26, base, H.z + R + 0.5, H.x + 0.26, base + 0.22, H.z + R + 0.5, 0.06, 0.06, 0.012));

  // the water surface: a disc with rings, rippled by the local wind
  const wr = R * 0.955, rings = [0, 0.35, 0.65, 0.86, 1.0], segs = 30;
  const wpos = [], wuv = [], widx = [];
  for (let ri = 0; ri < rings.length; ri++) {
    for (let si = 0; si <= segs; si++) {
      const a = (si / segs) * TAU;
      const rr = rings[ri] * wr;
      wpos.push(Math.cos(a) * rr, 0, Math.sin(a) * rr);
      wuv.push(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let si = 0; si < segs; si++) {
      const a = ri * (segs + 1) + si, b = a + 1, c = a + segs + 1, d = c + 1;
      widx.push(a, c, b, b, c, d);
    }
  }
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wpos), 3));
  wgeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(wuv), 2));
  wgeo.setIndex(widx);
  wgeo.computeVertexNormals();
  const level = base + tubH * 0.74;
  props.tubWater = { geo: wgeo, base, level, wr, rings, segs, x: H.x, z: H.z };

  // steam: the colder the air, the more the tub steams
  G.emitters.push({
    kind: 'steam', x: H.x, y: level, z: H.z, r: 0.9, rate: 7,
    on: () => (G.climate ? G.climate.steam : 0),
  });

  addCyl(H.x, H.z, R + 0.08, base, base + tubH + 0.05, 'hottub');
  anchor('hotTub', H.x, H.z, base, 0.02, 0.06, false, base);   // it stands on the deck, not on the ground
}

// ---------------------------------------------------------------------------------------------
// The bath stove on the east deck: a wood-fired stove with a cauldron of boiling water on top.
// ---------------------------------------------------------------------------------------------
const STOVE_FLAME_VS = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// Flames in the fire door: a noise field scrolled upward, pinched to a tongue that narrows as it rises.
const STOVE_FLAME_FS = `
uniform float uTime;
varying vec2 vUv;
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  vec2 p = vUv;
  float t = uTime * 2.4;
  float lick = vn(vec2(p.x * 5.0, p.y * 3.2 - t * 1.5)) * 0.6 + vn(vec2(p.x * 11.0, p.y * 7.0 - t * 2.3)) * 0.4;
  float x = (p.x - 0.5) + (vn(vec2(p.y * 3.0 - t * 0.8, 1.7)) - 0.5) * 0.24 * p.y;
  float w = 0.36 * (1.0 - p.y) + 0.05;
  float a = smoothstep(w, w * 0.2, abs(x)) * smoothstep(1.0, 0.1, p.y + (1.0 - lick) * 0.6) * smoothstep(0.0, 0.06, p.y);
  vec3 col = mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.78, 0.30), smoothstep(0.15, 0.85, a * (1.15 - p.y)));
  gl_FragColor = vec4(col * 5.0, a);
}`;
const stoveRnd = rng(913);
const stoveFlicker = () => {
  const t = G.time;
  return 0.86 + 0.10 * Math.sin(t * 11.3) * Math.sin(t * 7.1 + 1.3) + 0.06 * Math.sin(t * 23.7 + 0.5) + 0.05 * Math.sin(t * 3.9);
};

function buildBathStove() {
  const S = PROPS.bathStove, base = FLOOR;
  const R = 0.30, bodyH = 0.62, legH = 0.16, seg = Q.low ? 20 : 32;
  const y0 = base + 0.05;                                   // the feet stand on the hearth slab
  const yb = y0 + legH;                                     // the underside of the body
  // the hearth slab, and three legs
  bucket('granite').push(at(rbox(0.90, 0.05, 0.90, 0.012), S.x, base + 0.025, S.z));
  for (let i = 0; i < 3; i++) {
    const a = i * TAU / 3 + Math.PI / 6;
    bucket('iron').push(pole(S.x + Math.cos(a) * (R - 0.06), y0, S.z + Math.sin(a) * (R - 0.06), S.x + Math.cos(a) * (R - 0.04), yb + 0.02, S.z + Math.sin(a) * (R - 0.04), 0.024, 0.032, 8));
  }
  // the body: a pot-bellied drum with a top plate that has a shallow seat for the cauldron
  const body = lathe([[0.001, 0], [R * 0.80, 0], [R * 0.95, 0.04], [R, 0.18], [R * 0.985, 0.40], [R * 0.92, bodyH - 0.05], [R * 0.95, bodyH - 0.03], [R * 0.95, bodyH], [R * 0.82, bodyH], [R * 0.80, bodyH - 0.04], [0.001, bodyH - 0.04]], seg);
  bucket('iron').push(at(body, S.x, yb, S.z));
  // the fire door on the south side: an open-fronted iron box with a bed of coals in it, and an ash door under it
  const fw = 0.27, fh = 0.25, fd = 0.11, fz = S.z + R - 0.035, fy = yb + 0.16;
  const fb = (w, h, d, x, y, z) => bucket('iron').push(at(rbox(w, h, d, 0.006), S.x + x, fy + y, fz + z));
  fb(fw, 0.018, fd, 0, 0.009, fd / 2); fb(fw, 0.018, fd, 0, fh - 0.009, fd / 2);
  fb(0.018, fh, fd, -fw / 2 + 0.009, fh / 2, fd / 2); fb(0.018, fh, fd, fw / 2 - 0.009, fh / 2, fd / 2);
  fb(0.20, 0.07, 0.02, 0, -0.06, 0.02);
  const coals = new THREE.SphereGeometry(0.115, 12, 6);
  coals.scale(1, 0.32, 0.42);
  const coalMesh = new THREE.Mesh(at(metreUV(coals), S.x, fy + 0.045, fz + 0.05), M.flame);
  coalMesh.name = 'props.stove.coals';
  G.scene.add(coalMesh); meshes.push(coalMesh);
  // the flame stands on the coal bed and stays inside the firebox: its plane is as tall as the box's inside, and its foot is
  // 3 cm above the box's floor (the tongue is widest and brightest at its foot)
  const flame = new THREE.Mesh(new THREE.PlaneGeometry(fw - 0.04, fh - 0.05), new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime }, vertexShader: STOVE_FLAME_VS, fragmentShader: STOVE_FLAME_FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  flame.geometry.translate(0, (fh - 0.05) / 2, 0);              // the foot stays on the coals when the flame is scaled by its level
  flame.position.set(S.x, fy + 0.03, fz + fd - 0.012);
  flame.name = 'props.stove.flame'; flame.renderOrder = 3;
  G.scene.add(flame); meshes.push(flame);
  // the stovepipe out of the back, with a rain cap
  const pz = S.z - R - 0.09, py = yb + 0.42, pipeH = 2.3;
  bucket('iron').push(pole(S.x, py, S.z - R + 0.04, S.x, py, pz - 0.06, 0.06, 0.06, 12));
  bucket('iron').push(pole(S.x, py - 0.06, pz, S.x, py + pipeH, pz, 0.06, 0.06, 12));
  bucket('iron').push(at(metreUV(new THREE.ConeGeometry(0.14, 0.09, 14)), S.x, py + pipeH + 0.075, pz));
  // the cauldron, with two ring handles
  const cr = 0.26, ch = 0.30, cy = yb + bodyH - 0.035;
  const pot = lathe([[0.001, 0], [cr * 0.60, 0], [cr * 0.86, 0.035], [cr * 0.98, 0.13], [cr, 0.23], [cr * 0.965, ch - 0.025], [cr * 1.05, ch - 0.005], [cr * 1.05, ch + 0.012], [cr * 0.93, ch + 0.012], [cr * 0.90, ch - 0.03]], seg);
  bucket('iron').push(at(pot, S.x, cy, S.z));
  for (const s of [-1, 1]) bucket('iron').push(place(metreUV(new THREE.TorusGeometry(0.04, 0.009, 6, 14)), S.x + s * (cr + 0.015), cy + ch * 0.70, S.z, 0, Math.PI / 2, 0));
  // the water: a disc with rings, thrown about by the boil
  const wr = cr * 0.895, level = cy + ch - 0.055, rings = [0, 0.3, 0.55, 0.78, 0.93, 1.0], segs = 24;
  const wpos = [], wuv = [], widx = [];
  for (let ri = 0; ri < rings.length; ri++) {
    for (let si = 0; si <= segs; si++) {
      const a = (si / segs) * TAU, rr = rings[ri] * wr;
      wpos.push(Math.cos(a) * rr, 0, Math.sin(a) * rr);
      wuv.push(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let si = 0; si < segs; si++) {
      const a = ri * (segs + 1) + si, b = a + 1, c = a + segs + 1, d = c + 1;
      widx.push(a, c, b, b, c, d);
    }
  }
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wpos), 3));
  wgeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(wuv), 2));
  wgeo.setIndex(widx);
  wgeo.computeVertexNormals();
  const water = new THREE.Mesh(wgeo, M.tubWater);
  water.position.set(S.x, level, S.z);
  water.name = 'props.stove.water';
  G.scene.add(water); meshes.push(water);
  // the bubbles: domes that swell on the surface and burst
  const NB = Q.low ? 10 : 18;
  const bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 5, 0, TAU, 0, Math.PI / 2), M.tubBubble, NB);
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.frustumCulled = false; bubbles.name = 'props.stove.bubbles';
  bubbles.position.set(S.x, level, S.z);                       // the instance matrices are local to the cauldron's water
  G.scene.add(bubbles); meshes.push(bubbles);
  props.stove = {
    x: S.x, z: S.z, wgeo, wr, level, bubbles, rnd: stoveRnd, flame, coals: coalMesh,
    bx: new Float32Array(NB), bz: new Float32Array(NB), bAge: new Float32Array(NB).fill(1), bLife: new Float32Array(NB).fill(0.01), bR: new Float32Array(NB).fill(0.02),
  };
  // the fire's light (it does not shine through the cabin's east wall), the steam off the cauldron and the smoke from the pipe
  lights.add({
    pos: [S.x, fy + fh * 0.55, fz + fd + 0.12], color: 0xff8a3c, intensity: 5.0, range: 7,
    on: () => (G.climate ? G.climate.stoveFire : 1), flicker: stoveFlicker, indoor: false, clip: [1, 0, 0, HX],      // the fire in its box (science.js)
  });
  G.emitters.push({ kind: 'steam', x: S.x, y: level, z: S.z, r: 0.2, rate: 16, gain: 2.6, on: () => (G.science ? G.science.S.stove.steam : 1) });
  G.emitters.push({ kind: 'smoke', x: S.x, y: py + pipeH + 0.12, z: pz, r: 0.04, rate: 5, on: () => (G.climate ? G.climate.stoveFire : 1) });
  addCyl(S.x, S.z, 0.42, base, base + 1.2, 'stove');
  anchor('bathStove', S.x, S.z, base, 0.02, 0.06, false, base);      // it stands on the deck, not on the ground
}

// The bird feeder: a platform on a post with a roof and four perches.
// ---------------------------------------------------------------------------------------------
function buildFeeder() {
  const F = PROPS.birdFeeder;
  const gy = heightAt(F.x, F.z);
  const postH = F.h;
  bucket('logYard').push(at(rbox(0.12, postH, 0.12, 0.018), F.x, gy + postH / 2, F.z));
  const platY = gy + postH;
  bucket('logYard').push(at(rbox(0.5, 0.035, 0.44, 0.01), F.x, platY, F.z));
  bucket('logYard').push(at(rbox(0.5, 0.03, 0.06, 0.008), F.x, platY - 0.03, F.z - 0.19));
  bucket('logYard').push(at(rbox(0.5, 0.03, 0.06, 0.008), F.x, platY - 0.03, F.z + 0.19));
  // a small shingled roof on two brackets
  const ridge = platY + 0.34;
  for (const sx of [-1, 1]) {
    bucket('logYard').push(strut(F.x + sx * 0.28, platY + 0.04, F.z, F.x, ridge, F.z, 0.3, 0.025, 0.008));
    bucket('logYard').push(strut(F.x + sx * 0.22, platY + 0.02, F.z, F.x + sx * 0.24, platY + 0.2, F.z, 0.05, 0.02, 0.006));
  }
  bucket('logYard').push(at(rbox(0.09, 0.035, 0.62, 0.008), F.x, ridge + 0.015, F.z));
  // four perches
  const perches = [];
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const px = F.x + dx * 0.25, pz = F.z + dz * 0.22;
    const py = platY + 0.02;
    bucket('logYard').push(pole(px - dx * 0.1, py, pz - dz * 0.1, px + dx * 0.05, py, pz + dz * 0.05, 0.013, 0.013, 6));
    perches.push({ x: px + dx * 0.05, y: py + 0.012, z: pz + dz * 0.05 });
  }
  anchor('feeder', F.x, F.z, gy, 0.1);
  addBox(F.x, F.z, 0.09, 0.09, gy, gy + postH, 0, 'feederpost');
  G.feeder = { x: F.x, y: platY, z: F.z, perches };
}

// ---------------------------------------------------------------------------------------------
// The shoreline: granite boulders on the beach and in the shallows.
// ---------------------------------------------------------------------------------------------
function buildBoulders() {
  const r = rng(9090);
  const want = Q.low ? 18 : 26;
  let tries = 0;
  const placed = [];
  while (placed.length < want && tries < 3000) {
    tries++;
    const x = -26 + r() * 52;
    const z = 22 + r() * 30;
    const d = lakeDist(x, z);
    if (d > 3.2 || d < -5.5) continue;                       // on the beach and in the shallows
    if (Math.abs(x) < 2.6 && z < 40) continue;               // clear of the dock
    if (Math.abs(x - pathX(z)) < 2.0 && z < 26) continue;    // clear of the path
    let clash = false;
    for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < 1.6) { clash = true; break; }
    if (clash) continue;
    // big stones near the water, small ones up the beach
    const size = 0.4 + Math.pow(r(), 1.7) * 2.1;
    const rad = size / 2;
    const g = rock(rad, 400 + placed.length * 17, 0.62 + r() * 0.32, rad > 0.5 ? 2 : 1, 0.3);
    const bed = heightAt(x, z);
    at(g, x, bed, z, r() * TAU);
    seatBottom(g, bed, rad * 0.22);    // each boulder beds itself into the shore
    bucket('granite').push(g);
    placed.push({ x, z, rad });
    if (rad > 0.85) addCyl(x, z, rad * 0.8, bed - 0.4, bed + rad * 1.4, 'boulder');
    anchorGeo('boulder' + placed.length, x, z, g, rad * 0.3, 0.06, d < 1.0);
  }
}

// ---------------------------------------------------------------------------------------------
// Lily pads with white flowers: they float in the cove shallows, in summer only.
// ---------------------------------------------------------------------------------------------
function padGeometry(r) {
  const seg = 20, notch = 0.40;
  const pos = [], uv = [], idx = [];
  pos.push(0, 0.012, 0); uv.push(0, 0);
  const ringStart = 1;
  for (const k of [0.55, 1.0]) {
    for (let i = 0; i <= seg; i++) {
      const a = notch / 2 + (i / seg) * (TAU - notch);
      const x = Math.cos(a) * r * k, z = Math.sin(a) * r * k;
      pos.push(x, k === 1 ? 0 : 0.008, z);
      uv.push(x, z);
    }
  }
  const s1 = ringStart, s2 = ringStart + seg + 1;
  for (let i = 0; i < seg; i++) idx.push(0, s1 + i + 1, s1 + i);
  for (let i = 0; i < seg; i++) idx.push(s1 + i, s1 + i + 1, s2 + i + 1, s1 + i, s2 + i + 1, s2 + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function flowerGeometry() {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    const g = new THREE.IcosahedronGeometry(0.036, 0);
    g.scale(0.62, 0.32, 1.5);
    const m = new THREE.Matrix4().makeRotationY(-a);
    m.setPosition(Math.cos(a) * 0.05, 0.012, Math.sin(a) * 0.05);
    g.applyMatrix4(m);
    parts.push(g);
  }
  const centre = new THREE.IcosahedronGeometry(0.016, 0);
  centre.translate(0, 0.016, 0);
  parts.push(centre);
  return merge(parts);
}

function buildLilyPads() {
  const r = rng(4747);
  const spots = [];
  let tries = 0;
  while (spots.length < (Q.low ? 34 : 58) && tries < 8000) {
    tries++;
    const x = -17 + r() * 34;
    const z = 25.5 + r() * 15;
    const depth = -heightAt(x, z);
    if (depth < 0.3 || depth > 1.5) continue;
    if (Math.abs(x) < 1.7 && z < 39.5) continue;              // not under the dock
    let clash = false;
    for (const p of spots) if (Math.hypot(p.x - x, p.z - z) < 0.52) { clash = true; break; }
    if (clash) continue;
    spots.push({ x, z, r: 0.2 + r() * 0.13, yaw: r() * TAU, flower: r() < 0.45 });
  }
  props.pads = spots;
  const pads = new THREE.InstancedMesh(padGeometry(1), M.pad, Math.max(1, spots.length));
  pads.castShadow = false; pads.receiveShadow = true; pads.frustumCulled = false;
  pads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  meshes.push(pads); G.scene.add(pads);
  const nFlowers = spots.filter((s) => s.flower).length;
  const flowers = new THREE.InstancedMesh(flowerGeometry(), M.flower, Math.max(1, nFlowers));
  flowers.castShadow = false; flowers.receiveShadow = false; flowers.frustumCulled = false;
  flowers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  meshes.push(flowers); G.scene.add(flowers);
  props.padMesh = pads; props.flowerMesh = flowers;
}

// ---------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------
// The ARM scan packs occlusion, roughness and metalness in one image; the metalness channel of a wood or stone
// scan is not a real metalness, so it is dropped here and the occlusion is softened a little.
function matte(mat) {
  mat.metalness = 0;
  mat.metalnessMap = null;
  mat.aoMapIntensity = 0.6;
  mat.needsUpdate = true;
  return mat;
}
function buildMaterials() {
  // No "repeat" option here on purpose: it clones the recoloured map and forces three to upload the render-target
  // texture again, which fails and leaves the material black. The shared scans already carry their tile size.
  M.deck = matte(textures.material('deck', { snow: 1, wet: 0.9, frost: 0.7 }));
  M.log = matte(textures.material('logs', { snow: 0.95, wet: 0.9, frost: 0.6 }));
  M.bark = matte(textures.material('barkPine', { snow: 0.35, wet: 0.9, frost: 0.5 }));
  M.granite = matte(textures.material('granite', { snow: 1, wet: 0.85, frost: 0.8 }));
  M.stone = matte(textures.material('stone', { snow: 1, wet: 0.85, frost: 0.8 }));
  M.iron = surface(new THREE.MeshStandardMaterial({ color: 0x2f3034, roughness: 0.52, metalness: 0.8 }), { id: 'iron', snow: 0.35, wet: 0.5, frost: 0.3 });
  M.glass = surface(new THREE.MeshStandardMaterial({ color: 0xffe2b4, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.18, emissive: 0xffb060, emissiveIntensity: 0.12 }), { id: 'lanternglass', snow: 0.1, wet: 0.4, frost: 0.1 });
  M.flame = surface(new THREE.MeshStandardMaterial({ color: 0xffcf90, roughness: 0.5, emissive: 0xffa040, emissiveIntensity: 3.0 }), { id: 'lanterncore', snow: 0, wet: 0, frost: 0 });
  M.buoyRed = surface(new THREE.MeshStandardMaterial({ color: 0xc23a2c, roughness: 0.42 }), { id: 'buoyred', snow: 0.5, wet: 0.6, frost: 0.4 });
  M.buoyWhite = surface(new THREE.MeshStandardMaterial({ color: 0xece7db, roughness: 0.42 }), { id: 'buoywhite', snow: 0.5, wet: 0.6, frost: 0.4 });
  M.rope = surface(new THREE.MeshStandardMaterial({ color: 0x9c8560, roughness: 0.95 }), { id: 'rope', snow: 0.2, wet: 0.7, frost: 0.3 });
  M.pad = surface(new THREE.MeshStandardMaterial({ color: 0x2f5a28, roughness: 0.5, side: THREE.DoubleSide }), { id: 'lilypad', snow: 0.25, wet: 0.5, frost: 0.2 });
  M.flower = surface(new THREE.MeshStandardMaterial({ color: 0xf6f1e2, roughness: 0.55, side: THREE.DoubleSide }), { id: 'lilyflower', snow: 0.25, wet: 0.5, frost: 0.2 });
  M.tubWater = surface(new THREE.MeshStandardMaterial({ color: 0x27505a, roughness: 0.07, metalness: 0.05, transparent: true, opacity: 0.9, envMapIntensity: 1.6 }), { id: 'tubwater', snow: 0, wet: 0.2, frost: 0 });
  // the bubbles of the boiling cauldron: pale, thin domes, so they show against the dark water
  M.tubBubble = surface(new THREE.MeshStandardMaterial({ color: 0xcfe0e6, roughness: 0.04, metalness: 0.0, transparent: true, opacity: 0.5, envMapIntensity: 2.0 }), { id: 'tubbubble', snow: 0, wet: 0, frost: 0 });
}

// ---------------------------------------------------------------------------------------------
// The per-frame update: the buoys and the pads ride the waves, the pile follows the season.
// ---------------------------------------------------------------------------------------------
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1), _n = new THREE.Vector3(), _up = V3(0, 1, 0);

function updateProps(dt, t) {
  const W = G.waves;
  const c = G.climate;
  if (!W || !c) return;

  // ---- buoys: they ride the real wave surface and tug at their anchor lines
  const frozen = c.cover > 0.9;
  const sink = frozen ? 0.1 : 0;                 // frozen in, they sit lower in the ice
  for (const b of props.buoys) {
    const h = W.heightAt(b.x, b.z);
    W.normalAt(b.x, b.z, _n);
    _q.setFromUnitVectors(_up, _n);
    _q2.setFromAxisAngle(_up, b.yaw);
    _q.multiply(_q2);
    _p.set(b.x, h - sink, b.z);
    _m.compose(_p, _q, _s);
    b.red.setMatrixAt(b.idx, _m);
    b.white.setMatrixAt(b.idx, _m);
    // the anchor line runs from the buoy down to its anchor on the bed
    const ay = h - sink - 0.17, by = b.bed + 0.05;
    const len = Math.max(0.05, ay - by);
    _p.set(b.x, (ay + by) / 2, b.z);
    _s.set(1, len, 1);
    _m.compose(_p, _q.identity(), _s);
    b.rope.setMatrixAt(b.idx, _m);
    _s.set(1, 1, 1);
  }
  for (const b of props.buoys) {
    b.red.instanceMatrix.needsUpdate = true;
    b.white.instanceMatrix.needsUpdate = true;
    b.rope.instanceMatrix.needsUpdate = true;
  }

  // ---- the woodpile: the visible count follows the season (it is burned down over the winter)
  const want = Math.round(props.woodpileMax * sat(c.woodpile));
  if (want !== props.woodpileShown) {
    props.woodpileShown = want;
    const inst = props.woodpileMesh;
    if (inst) { inst.count = want; inst.instanceMatrix.needsUpdate = true; }
  }

  // ---- lily pads: they are there in high summer only, and never under the ice
  const inSeason = c.day >= 140 && c.day <= 270 && c.cover <= 0.1;
  props.lilyScale += ((inSeason ? 1 : 0) - props.lilyScale) * (1 - Math.exp(-1.6 * dt));
  const sc = props.lilyScale;
  if (props.padMesh) {
    props.padMesh.visible = sc > 0.01;
    props.flowerMesh.visible = sc > 0.01;
    if (sc > 0.01) {
      let fi = 0;
      props.pads.forEach((p, i) => {
        const h = W.heightAt(p.x, p.z);
        W.normalAt(p.x, p.z, _n);
        _q.setFromUnitVectors(_up, _n);
        _p.set(p.x, h + 0.004, p.z);
        _s.set(p.r * sc, sc, p.r * sc);
        _m.compose(_p, _q, _s);
        props.padMesh.setMatrixAt(i, _m);
        if (p.flower) {
          const fs = sc * (0.85 + 0.15 * Math.sin(t * 0.7 + i));
          _s.set(fs, fs, fs);
          _m.compose(_p, _q, _s);
          props.flowerMesh.setMatrixAt(fi++, _m);
        }
      });
      props.padMesh.instanceMatrix.needsUpdate = true;
      props.flowerMesh.instanceMatrix.needsUpdate = true;
      props.flowerMesh.count = fi;
    }
  }

  // ---- the bath stove: the cauldron boils, the bubbles swell and burst
  const sv = props.stove;
  if (sv) {
    // the fire, the steam and the bubbles follow the cauldron's water (science.js): cold water lies still, boiling water throws bubbles
    const sc = G.science ? G.science.S : null, boil = sc ? sc.stove.boil : 1, fl = sc ? sc.fire.stove.level : 1, hot = sc ? sat((sc.stove.T - 55) / 40) : 1;
    sv.flame.visible = fl > 0.01; sv.flame.scale.set(1, 0.3 + 0.7 * fl, 1); sv.coals.visible = fl > 0.01;
    const pos = sv.wgeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), e = 1 - Math.min(1, (x * x + z * z) / (sv.wr * sv.wr));
      pos.setY(i, (Math.sin(x * 33 + t * 9.3) + Math.sin(z * 29 - t * 7.9) + Math.sin((x + z) * 21 + t * 12.1)) * 0.0055 * e * (0.15 + 0.85 * boil));
    }
    pos.needsUpdate = true;
    sv.wgeo.computeVertexNormals();
    const b = sv.bubbles;
    for (let i = 0; i < b.count; i++) {
      sv.bAge[i] += dt;
      if (sv.bAge[i] >= sv.bLife[i]) {
        const a = sv.rnd() * TAU, d = sv.wr * 0.82 * Math.sqrt(sv.rnd());
        sv.bx[i] = Math.cos(a) * d; sv.bz[i] = Math.sin(a) * d;
        sv.bAge[i] = 0; sv.bLife[i] = 0.22 + sv.rnd() * 0.5; sv.bR[i] = 0.012 + sv.rnd() * 0.022;
      }
      const k = Math.min(1, sv.bAge[i] / sv.bLife[i]), s = sv.bR[i] * Math.sqrt(Math.sin(Math.PI * k)) * hot * (0.25 + 0.75 * boil);
      _m.compose(_p.set(sv.bx[i], 0.002, sv.bz[i]), _q.identity(), _s.set(s, s * 0.85, s));
      b.setMatrixAt(i, _m);
    }
    b.instanceMatrix.needsUpdate = true;
  }

  // ---- the hot tub water: the local wind makes rings on the surface
  const tw = props.tubWater;
  if (tw && G.wind) {
    const w = G.wind.windAt(tw.x, tw.level, tw.z, { x: 0, y: 0, z: 0 });
    const speed = Math.hypot(w.x, w.z);
    const amp = Math.min(0.012, 0.0035 * speed);
    const pos = tw.geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const r = Math.hypot(x, z);
      pos.setY(i, Math.sin(r * 9.0 - t * 2.4) * amp * r * 0.9 + Math.sin(x * 7.0 + z * 5.0 - t * 1.7) * amp * 0.5);
    }
    pos.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------------------------
register('props', async (progress) => {
  progress(0.05, 'Building the dock');
  buildMaterials();
  const dock = buildDock();
  progress(0.3, 'Setting the buoys');
  buildBuoys();
  progress(0.45, 'Laying the stone path');
  buildPath();
  progress(0.58, 'Ringing the fire pit');
  buildFirePit();
  progress(0.7, 'Stacking the woodpile');
  buildWoodpile();
  buildChoppingArea();
  progress(0.84, 'Filling the hot tub');
  buildHotTub();
  buildBathStove();
  buildFeeder();
  buildBoulders();
  buildLilyPads();

  // ---- merge each bucket into one mesh (one draw call per material)
  const bucketMat = {
    deck: M.deck, logDock: M.log, barkDock: M.bark, logYard: M.log, barkYard: M.bark,
    iron: M.iron, granite: M.granite, stone: M.stone, tubStaves: M.log, hoops: M.iron,
  };
  const reflect = { deck: 1, logDock: 1, barkDock: 1, granite: 1, tubStaves: 1, hoops: 1 };
  for (const key in bucketMat) {
    const list = B[key];
    if (!list || !list.length) continue;
    const geo = merge(list);
    const mesh = new THREE.Mesh(geo, bucketMat[key]);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'props.' + key;
    if (reflect[key]) mesh.layers.enable(1);
    meshes.push(mesh);
    G.scene.add(mesh);
  }
  // the lantern glass and the flame inside it
  const glass = new THREE.Mesh(dock.glassGeo, M.glass);
  glass.castShadow = false; glass.receiveShadow = false; glass.name = 'props.lantern.glass';
  meshes.push(glass); G.scene.add(glass);
  const core = new THREE.Mesh(dock.coreGeo, M.flame);
  core.castShadow = false; core.receiveShadow = false; core.name = 'props.lantern.core';
  meshes.push(core); G.scene.add(core);
  // the tub water
  const tw = props.tubWater;
  const water = new THREE.Mesh(tw.geo, M.tubWater);
  water.position.set(tw.x, tw.level, tw.z);
  water.castShadow = false; water.receiveShadow = false; water.layers.enable(1);
  water.name = 'props.hottub.water';
  meshes.push(water); G.scene.add(water);

  G.add((dt, t) => props.update(dt, t));

  // ---- the automated check
  G.tests.props = () => {
    const res = { ok: true, anchors: props.anchors.length, draws: 0, tris: 0, bad: [] };
    const bad = res.bad;
    for (const a of props.anchors) {
      if (!a.wet && !(a.lakeDist > 0.5)) bad.push(a.name + ' is in the water (lakeDist ' + a.lakeDist.toFixed(2) + ')');
      if (a.base < a.ground - a.sink - 0.002) bad.push(a.name + ' is sunk (' + a.base.toFixed(2) + ' < ' + a.ground.toFixed(2) + ')');
      if (a.base > a.ground + a.float) bad.push(a.name + ' is floating (' + a.base.toFixed(2) + ' > ' + a.ground.toFixed(2) + ')');
      if (a.topMin !== null && a.top !== null) {
        if (a.top < a.ground + a.topMin - 0.01) bad.push(a.name + ' is buried (' + a.top.toFixed(2) + ' < ' + a.ground.toFixed(2) + ')');
        if (a.top > a.ground + a.topMax) bad.push(a.name + ' stands too proud (' + a.top.toFixed(2) + ' > ' + a.ground.toFixed(2) + ')');
      }
    }
    // the floating things sit on the water surface
    let maxBuoy = 0, maxPad = 0;
    const W = G.waves;
    const mtx = new THREE.Matrix4(), v = new THREE.Vector3();
    if (W) {
      const sink = G.climate && G.climate.cover > 0.9 ? 0.1 : 0;
      props.buoys.forEach((b, i) => {
        b.red.getMatrixAt(i, mtx); v.setFromMatrixPosition(mtx);
        maxBuoy = Math.max(maxBuoy, Math.abs(v.y - (W.heightAt(b.x, b.z) - sink)));
      });
      props.pads.forEach((p, i) => {
        if (!props.padMesh || !props.padMesh.visible) return;
        props.padMesh.getMatrixAt(i, mtx); v.setFromMatrixPosition(mtx);
        maxPad = Math.max(maxPad, Math.abs(v.y - W.heightAt(p.x, p.z)));
      });
    }
    res.buoyError = +maxBuoy.toFixed(4);
    res.padError = +maxPad.toFixed(4);
    if (maxBuoy > 0.02) bad.push('a buoy is ' + maxBuoy.toFixed(3) + ' m off the water surface');
    if (maxPad > 0.02) bad.push('a lily pad is ' + maxPad.toFixed(3) + ' m off the water surface');
    // the woodpile follows the season
    const wp = G.climate ? sat(G.climate.woodpile) : 0;
    const wantCount = Math.round(props.woodpileMax * wp);
    const shown = props.woodpileMesh ? props.woodpileMesh.count : -1;
    res.woodpile = shown + '/' + props.woodpileMax + ' (fill ' + wp.toFixed(2) + ')';
    if (shown !== wantCount) bad.push('the woodpile shows ' + shown + ' logs, the season wants ' + wantCount);
    // no NaN in any matrix
    let nan = 0;
    G.scene.traverse((o) => {
      if (!o.matrix) return;
      const e = o.matrix.elements;
      for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) { nan++; break; }
    });
    if (nan) bad.push(nan + ' objects have NaN matrices');
    const info = G.renderer ? G.renderer.info.render : null;
    res.draws = info ? info.calls : 0;
    res.tris = info ? info.triangles : 0;
    // this module's own share: one draw call per mesh, one per material in a multi-material mesh
    let md = 0, mt = 0;
    for (const m of meshes) {
      md += Array.isArray(m.material) ? m.material.length : 1;
      const g = m.geometry;
      const n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
      mt += (n / 3) * (m.isInstancedMesh ? m.count : 1);
    }
    res.moduleDraws = md;
    res.moduleTris = Math.round(mt);
    res.pads = props.pads.length;
    res.buoys = props.buoys.length;
    res.feederPerches = G.feeder ? G.feeder.perches.length : 0;
    res.ok = bad.length === 0;
    return res;
  };

  props.ready = true;
  progress(1, 'The yard is ready');
});
