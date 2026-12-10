// models.js — the furniture and soft furnishings of the cabin, built in code.
//
// Nothing in this file registers anything or touches the scene: every builder is a pure function
// that returns a THREE.Group (or a BufferGeometry) of meshes. The materials always come from the
// palette P that the caller passes in, so this module can be used by anything and never has to
// know when the texture scans have finished loading.
//
// THE PALETTE (P) — the keys the builders look for:
//   wood     timber (logs scan, vertex colours)      floor    floor planks (floor scan, vertex colours)
//   stone    river stone (stone scan)                  leather  drawn leather (vertex colours)
//   fabric   drawn wool weave (vertex colours)         rug      drawn rug pattern
//   wicker   drawn wicker                              metal    iron / brass / copper (vertex colours)
//   ceramic  white glaze                               glass    glass
//   paper    book pages (vertex colours)               book     book spines (vertex colours)
//   shade    lamp shade (emissive)                      bulb     lamp bulb (emissive)
//   fur      dog coat (vertex colours)                  leaf     plant leaves (vertex colours)
//   mirror   mirror face                               shadow   contact-shadow decal
//
// THE SIGNATURES
//   models.rbox(w, h, d, r, seg)                     -> BufferGeometry  a bevelled box
//   models.chamfer(w, h, d, c)                       -> BufferGeometry  a cheap chamfered box (44 tris)
//   models.plank(len, wid, thick, seed)               -> BufferGeometry  a warped board
//   models.pole(a, b, r0, r1, seg)                    -> BufferGeometry  a tapered pole between two points
//   models.tube(points, r0, r1, seg, radial)         -> BufferGeometry  a swept tube along a polyline
//   models.lathe(profile, seg)                       -> BufferGeometry  a surface of revolution
//   models.tint(geo, r, g, b)                         -> BufferGeometry  adds a vertex-colour attribute
//   models.shade(geo, baseY, fade, amount)            -> BufferGeometry  darkens the colour near the base
//   models.puff(w, h, d, bulge, seg)                  -> BufferGeometry  a soft pillow shape
//   models.tufted(w, h, depth, cols, rows)            -> BufferGeometry  a deep-buttoned leather panel
//   models.chesterfield(P, opts)                     -> Group
//   models.wingChair(P, opts)                        -> Group
//   models.rocker(P, opts)                           -> Group
//   models.officeChair(P, opts)                      -> Group
//   models.stool(P, opts)                            -> Group
//   models.logTable(P, opts)                         -> Group
//   models.bench(P, opts)                            -> Group
//   models.coffeeTable(P, opts)                      -> Group
//   models.sideTable(P, opts)                        -> Group
//   models.nightstand(P, opts)                       -> Group
//   models.dresser(P, opts)                          -> Group
//   models.desk(P, opts)                             -> Group
//   models.bookcase(P, opts)                         -> Group
//   models.books(P, opts)                            -> Group   merged books, vertex coloured
//   models.cabinetRun(P, opts)                       -> Group
//   models.island(P, opts)                           -> Group
//   models.counterTop(P, opts)                       -> Group
//   models.copperHood(P, opts)                       -> Group
//   models.fridge(P, opts)                           -> Group
//   models.vesselSink(P, opts)                       -> Group
//   models.vanity(P, opts)                           -> Group
//   models.mirror(P, opts)                           -> Group
//   models.sconce(P, opts)                           -> Group
//   models.tub(P, opts)                              -> Group
//   models.shower(P, opts)                           -> Group
//   models.toilet(P, opts)                           -> Group
//   models.towels(P, opts)                           -> Group
//   models.plant(P, opts)                            -> Group
//   models.bed(P, opts)                              -> Group
//   models.bunkBed(P, opts)                          -> Group
//   models.rug(P, opts)                              -> Group
//   models.blanket(P, opts)                          -> Group
//   models.pillow(P, opts)                           -> Group
//   models.duvet(P, opts)                            -> Group
//   models.quilt(P, opts)                            -> Group
//   models.wickerBasket(P, opts)                     -> Group
//   models.basketLogs(P, opts)                       -> Group
//   models.mug(P, opts)                              -> Group
//   models.tableLamp(P, opts)                        -> Group
//   models.floorLamp(P, opts)                        -> Group
//   models.chandelier(P, opts)                       -> Group
//   models.pendant(P, opts)                          -> Group
//   models.candle(P, opts)                           -> Group
//   models.lantern(P, opts)                          -> Group
//   models.teddyBear(P, opts)                        -> Group
//   models.coat(P, opts)                             -> Group
//   models.boot(P, opts)                             -> Group
//   models.mantel(P, opts)                           -> Group
//   models.dog(P, opts)                              -> Group   the sleeping golden retriever
//   models.contactShadow(w, d, opts)                 -> Group   a soft decal on the floor
//
// Every builder puts the piece's base at y = 0 and its centre at x = z = 0, so the caller can
// drop it straight onto a floor with position.set(x, floorY, z) and rotation.y.

import * as THREE from 'three';
import { Q } from './globals.js';
import { rng, lerp, sat, clamp, smoothstep, TAU, fbm3 } from './util.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const SEG = () => (Q.low ? 8 : 16);          // lathe / cylinder segments

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

// UVs in metres, projected from the dominant normal axis (the photo scans tile in metres).
export function metreUV(geo) {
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

// Strip everything but position/normal/uv/colour and make the geometry non-indexed, so merges never fail.
export function prep(g) {
  if (!g || !g.attributes || !g.attributes.position) return new THREE.BufferGeometry();
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'uv1' && k !== 'color') geo.deleteAttribute(k);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) metreUV(geo);
  if (!geo.attributes.color) tint(geo, 1, 1, 1);
  geo.clearGroups();
  return geo;
}

// Give a geometry a flat vertex colour (so one material can serve many colours).
export function tint(geo, r, g, b) {
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

// Darken the colour of the geometry near its base: the cheap half of a contact shadow.
export function shade(geo, baseY, fade = 0.30, amount = 0.42) {
  const p = geo.attributes.position;
  if (!geo.attributes.color) tint(geo, 1, 1, 1);
  const c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const h = p.getY(i) - baseY;
    const k = 1 - amount * (1 - smoothstep(0, fade, h));
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return geo;
}

// Smooth normals for a non-indexed, displaced blob (an icosphere and the like): every vertex takes the area-weighted average
// of the face normals that meet at its position. computeVertexNormals() gives each triangle its own flat normal, which reads
// as a faceted ball.
export function smoothNormals(geo) {
  const p = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const n = geo.attributes.normal, acc = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3();
  const key = (i) => Math.round(p.getX(i) * 2e4) + ',' + Math.round(p.getY(i) * 2e4) + ',' + Math.round(p.getZ(i) * 2e4);
  for (let i = 0; i + 2 < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    fn.subVectors(b, a).cross(c.sub(a));                      // length = twice the triangle's area
    for (let k = 0; k < 3; k++) { const id = key(i + k), e = acc.get(id); if (e) e.add(fn); else acc.set(id, fn.clone()); }
  }
  for (let i = 0; i < p.count; i++) { const e = acc.get(key(i)); if (e) n.setXYZ(i, e.x, e.y, e.z); }
  geo.normalizeNormals();
  return geo;
}

// A bevelled box: every hard edge rounded so it catches a highlight.
export function rbox(w, h, d, r = 0.012, seg = 1) {
  const rr = Math.max(0.003, Math.min(r, Math.min(w, h, d) * 0.45));
  return metreUV(new RoundedBoxGeometry(w, h, d, seg, rr));
}

// A chamfered box: 44 triangles instead of RoundedBoxGeometry's 108, for the many small parts
// that are only seen edge-on (floor boards, shelves, panels).
export function chamfer(w, h, d, c = 0.006) {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const cx = Math.min(c, hx * 0.8), cy = Math.min(c, hy * 0.8), cz = Math.min(c, hz * 0.8);
  const pos = [], nor = [];
  const push = (v, n) => { pos.push(v[0], v[1], v[2]); nor.push(n[0], n[1], n[2]); };
  // wind the triangle so its front face looks along n
  const out = (a, b, c2, n) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]];
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0;
  };
  const quad = (a, b, c2, d2, n) => {
    if (out(a, b, c2, n)) { push(a, n); push(b, n); push(c2, n); push(a, n); push(c2, n); push(d2, n); }
    else { push(a, n); push(c2, n); push(b, n); push(a, n); push(d2, n); push(c2, n); }
  };
  const tri = (a, b, c2, n) => {
    if (out(a, b, c2, n)) { push(a, n); push(b, n); push(c2, n); }
    else { push(a, n); push(c2, n); push(b, n); }
  };
  const S = [-1, 1];
  const nrm = (a, b, c) => { const l = Math.hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };
  for (const s of S) {
    quad([s * hx, -hy + cy, -hz + cz], [s * hx, -hy + cy, hz - cz], [s * hx, hy - cy, hz - cz], [s * hx, hy - cy, -hz + cz], [s, 0, 0]);
    quad([-hx + cx, s * hy, -hz + cz], [hx - cx, s * hy, -hz + cz], [hx - cx, s * hy, hz - cz], [-hx + cx, s * hy, hz - cz], [0, s, 0]);
    quad([-hx + cx, -hy + cy, s * hz], [hx - cx, -hy + cy, s * hz], [hx - cx, hy - cy, s * hz], [-hx + cx, hy - cy, s * hz], [0, 0, s]);
  }
  for (const sx of S) for (const sy of S) {
    quad([sx * hx, sy * (hy - cy), hz - cz], [sx * hx, sy * (hy - cy), -hz + cz], [sx * (hx - cx), sy * hy, -hz + cz], [sx * (hx - cx), sy * hy, hz - cz], nrm(sx, sy, 0));
  }
  for (const sx of S) for (const sz of S) {
    quad([sx * hx, hy - cy, sz * (hz - cz)], [sx * hx, -hy + cy, sz * (hz - cz)], [sx * (hx - cx), -hy + cy, sz * hz], [sx * (hx - cx), hy - cy, sz * hz], nrm(sx, 0, sz));
  }
  for (const sy of S) for (const sz of S) {
    quad([-hx + cx, sy * hy, sz * (hz - cz)], [hx - cx, sy * hy, sz * (hz - cz)], [hx - cx, sy * (hy - cy), sz * hz], [-hx + cx, sy * (hy - cy), sz * hz], nrm(0, sy, sz));
  }
  for (const sx of S) for (const sy of S) for (const sz of S) {
    tri([sx * hx, sy * (hy - cy), sz * (hz - cz)], [sx * (hx - cx), sy * hy, sz * (hz - cz)], [sx * (hx - cx), sy * (hy - cy), sz * hz], nrm(sx, sy, sz));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return metreUV(g);
}

// A board: a plank, a little warped so no two are identical.
export function plank(len, wid, thick, seed = 0, warp = 0.004) {
  const g = chamfer(len, thick, wid, Math.min(thick, wid) * 0.3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const w = fbm3(x * 2.7 + seed * 3.1, y * 1.9, z * 2.7 + seed * 1.7, 2) * warp;
    p.setY(i, y + w);
  }
  g.computeVertexNormals();
  return g;
}

// A tapered pole between two points (legs, spindles, hoops, rails).
export function pole(ax, ay, az, bx, by, bz, r0, r1 = r0, seg = 8) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1e-5;
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(dx, dy, dz).divideScalar(len));
  g.applyMatrix4(new THREE.Matrix4().compose(V3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, V3(1, 1, 1)));
  return metreUV(g);
}

// A swept tube along a polyline (crooked twigs, ropes, curved rockers).
export function tube(points, r0, r1 = r0, seg = 7, radial = 6) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => V3(p[0], p[1], p[2])));
  const g = new THREE.TubeGeometry(curve, Math.max(seg, points.length * 3), r0, radial, false);
  // taper the radius along the sweep
  const p = g.attributes.position, n = g.attributes.normal;
  const rows = seg + 1, cols = radial + 1;
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const rr = lerp(r0, r1, t);
    const c = curve.getPointAt(Math.min(1, t));
    for (let j = 0; j < cols; j++) {
      const k = i * cols + j;
      const dx = p.getX(k) - c.x, dy = p.getY(k) - c.y, dz = p.getZ(k) - c.z;
      const l = Math.hypot(dx, dy, dz) || 1;
      p.setXYZ(k, c.x + dx / l * rr, c.y + dy / l * rr, c.z + dz / l * rr);
    }
  }
  g.computeVertexNormals();
  return metreUV(g);
}

// A surface of revolution from a profile of [radius, y] pairs.
export function lathe(profile, seg = 20) {
  const pts = profile.map((p) => new THREE.Vector2(Math.max(1e-4, p[0]), p[1]));
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return metreUV(g);
}

// A soft pillow: a rounded box, puffed in the middle and pinched at the corners.
export function puff(w, h, d, bulge = 0.09, seg = 3) {
  const g = rbox(w, h, d, Math.min(w, h, d) * 0.44, seg);
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(x) / (w / 2), ay = Math.abs(y) / (h / 2), az = Math.abs(z) / (d / 2);
    const edge = Math.max(ax, ay, az);
    const out = bulge * (1 - edge * edge);
    const corner = smoothstep(0.62, 1.0, Math.min(ax, ay, az));
    const k = 1 - corner * 0.30;
    p.setXYZ(i, x * k + n.getX(i) * out, y * k + n.getY(i) * out, z * k + n.getZ(i) * out);
  }
  g.computeVertexNormals();
  return g;
}

// A deep-buttoned leather panel: a diamond lattice of buttons with the leather puffing between them.
export function tufted(w, h, depth = 0.07, cols = 4, rows = 3) {
  const g = new THREE.PlaneGeometry(w, h, cols * 5, rows * 5);
  const p = g.attributes.position;
  const puffs = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const u = x / w + 0.5, v = y / h + 0.5;
    const s = (u + v) * cols, t = (u - v) * rows;
    const ds = Math.abs(s - Math.round(s)), dt = Math.abs(t - Math.round(t));
    const dn = clamp(Math.hypot(ds, dt) / 0.707, 0, 1);
    const lift = Math.pow(1 - dn * dn, 0.55) * depth - (1 - Math.pow(1 - dn * dn, 0.55)) * depth * 0.45;
    p.setZ(i, lift);
    puffs.push(lift);
  }
  g.computeVertexNormals();
  const buttons = [];
  for (let i = 0; i <= cols; i++) for (let j = 0; j <= rows; j++) {
    const s = i, t = j;
    const u = (s + t) / (2 * cols), v = (s - t) / (2 * rows);
    if (u < -0.02 || u > 1.02 || v < -0.02 || v > 1.02) continue;
    buttons.push([(u - 0.5) * w, (v - 0.5) * h]);
  }
  return { geo: g, buttons };
}

// A small mesh helper.
function part(geo, mat, x = 0, y = 0, z = 0, ry = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  return m;
}


// A capsule (a cylinder with rounded ends): rolled sofa arms, bed posts, lamp stems.
export function capsule(r, len, seg = 12) {
  const n = 4, pts = [];
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI / 2; pts.push([r * Math.cos(a), -len / 2 + r * Math.sin(a)]); }
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push([r * Math.cos(a), len / 2 + r * Math.sin(a)]); }
  return lathe(pts, seg);
}

export function sph(r, wSeg = 12, hSeg = 8) {
  return metreUV(new THREE.SphereGeometry(r, wSeg, hSeg));
}

// ---------------------------------------------------------------------------------------------
// Seating
// ---------------------------------------------------------------------------------------------

// The chesterfield: a rounded body, deep diamond tufting with buttons, rolled arms, bun feet.
export function chesterfield(P, o = {}) {
  const w = o.w || 2.06, d = o.d || 0.94, g = new THREE.Group();
  const leather = P.leather, dark = o.dark || 1.0;
  const footH = 0.075, baseTop = 0.34, seatTop = 0.47, armW = 0.19, backTop = 0.88;
  const col = (c) => tint(c, dark, dark * 0.97, dark * 0.94);
  // bun feet
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const f = sph(0.055, 10, 7); f.scale(1, 0.62, 1);
    g.add(part(col(f), leather, sx * (w / 2 - 0.14), footH * 0.62, sz * (d / 2 - 0.14)));
  }
  // the body: a rounded box between the arms
  const body = rbox(w - armW * 2 + 0.02, baseTop - footH + 0.02, d - 0.06, 0.035);
  g.add(part(col(body), leather, 0, (footH + baseTop) / 2 - 0.005, 0));
  // the rolled front rail
  const rail = capsule(0.085, w - armW * 2 + 0.02, 12); rail.rotateX(Math.PI / 2);
  g.add(part(col(rail), leather, 0, baseTop - 0.02, d / 2 - 0.10));
  // the arms: a rolled cylinder along z with a scroll at the front
  for (const sx of [-1, 1]) {
    const arm = capsule(armW / 2 + 0.012, d - 0.02, 14); arm.rotateX(Math.PI / 2);
    g.add(part(col(arm), leather, sx * (w / 2 - armW / 2), 0.58, 0));
    const armBox = rbox(armW, 0.30, d - 0.04, 0.05);
    g.add(part(col(armBox), leather, sx * (w / 2 - armW / 2), 0.40, 0));
    // the scroll: a small spiral at the front of the arm
    const scroll = [];
    for (let i = 0; i <= 26; i++) {
      const t = i / 26, a = t * Math.PI * 2.6, r = 0.075 * (1 - t * 0.82);
      scroll.push([sx * (w / 2 - armW / 2) + Math.cos(a) * r * 0.55, 0.50 + Math.sin(a) * r, d / 2 - 0.06 - t * 0.02]);
    }
    g.add(part(col(tube(scroll, 0.028, 0.010, 30, 6)), leather));
  }
  // the tufted back
  const backW = w - armW * 2 - 0.02, backH = backTop - seatTop + 0.06;
  const tb = tufted(backW, backH, 0.055, Math.max(3, Math.round(backW / 0.34)), 3);
  const back = tb.geo; back.rotateX(-0.13); back.translate(0, seatTop + backH / 2 - 0.03, -d / 2 + 0.10);
  g.add(part(col(back), leather));
  const backFrame = rbox(backW + 0.02, backH + 0.04, 0.14, 0.04);
  backFrame.rotateX(-0.13); backFrame.translate(0, seatTop + backH / 2 - 0.03, -d / 2 + 0.04);
  g.add(part(col(backFrame), leather));
  for (const b of tb.buttons) {
    const bg = sph(0.013, 8, 6); bg.scale(1, 1, 0.6);
    const y = seatTop + backH / 2 - 0.03 + b[1], z = -d / 2 + 0.10 + 0.05 * Math.sin(0.13) + 0.030;
    g.add(part(col(bg), leather, b[0], y, z));
  }
  // the seat cushions: deep, tufted, two of them
  const cw = (w - armW * 2 - 0.03) / 2;
  for (const sx of [-1, 1]) {
    const cush = puff(cw - 0.015, 0.16, d - 0.16, 0.035, 3);
    cush.translate(sx * (cw / 2 + 0.007), seatTop - 0.07, 0.02);
    g.add(part(col(cush), leather));
  }
  return g;
}

// A big green wingback chair with an ottoman.
export function wingChair(P, o = {}) {
  const w = o.w || 0.86, d = o.d || 0.88, g = new THREE.Group();
  const cloth = P.fabric, col = (c) => tint(c, o.r || 0.20, o.g || 0.34, o.b || 0.19);
  const legH = 0.20, seatTop = 0.44, backTop = 1.16;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(part(col(pole(sx * (w / 2 - 0.09), 0, sz * (d / 2 - 0.09), sx * (w / 2 - 0.13), legH, sz * (d / 2 - 0.13), 0.030, 0.022, 8)), P.wood));
  }
  const seat = puff(w - 0.14, 0.17, d - 0.20, 0.05, 3);
  seat.translate(0, seatTop - 0.085, 0.02);
  g.add(part(col(seat), cloth));
  const seatBox = rbox(w - 0.10, 0.22, d - 0.16, 0.05);
  seatBox.translate(0, seatTop - 0.20, 0.02);
  g.add(part(col(seatBox), cloth));
  // the high back
  const back = rbox(w - 0.12, backTop - seatTop + 0.1, 0.17, 0.06, 2);
  back.rotateX(-0.10); back.translate(0, (backTop + seatTop) / 2 - 0.02, -d / 2 + 0.13);
  g.add(part(col(back), cloth));
  const backPad = puff(w - 0.18, backTop - seatTop - 0.02, 0.11, 0.03, 2);
  backPad.rotateX(-0.10); backPad.translate(0, (backTop + seatTop) / 2 - 0.04, -d / 2 + 0.22);
  g.add(part(col(backPad), cloth));
  // the wings
  for (const sx of [-1, 1]) {
    const wing = rbox(0.07, 0.42, 0.30, 0.035, 2);
    wing.rotateZ(sx * 0.12); wing.rotateX(-0.10);
    wing.translate(sx * (w / 2 - 0.07), backTop - 0.22, -d / 2 + 0.24);
    g.add(part(col(wing), cloth));
    // the arm pad
    const arm = puff(0.16, 0.10, d - 0.24, 0.03, 2);
    arm.translate(sx * (w / 2 - 0.10), seatTop + 0.20, 0.03);
    g.add(part(col(arm), cloth));
    const armSide = rbox(0.10, 0.26, d - 0.20, 0.04);
    armSide.translate(sx * (w / 2 - 0.06), seatTop + 0.06, 0.02);
    g.add(part(col(armSide), cloth));
  }
  return g;
}

// A rocking chair: spindles and curved rockers.
export function rocker(P, o = {}) {
  const g = new THREE.Group(), wood = P.wood;
  const w = 0.52, d = 0.62, seatH = 0.44, backH = 0.94;
  const col = (c) => tint(c, 1, 1, 1);
  for (const sx of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, a = (t - 0.5) * 2.0;
      pts.push([sx * (w / 2 - 0.05), 0.055 + (1 - Math.cos(a)) * 0.055, (t - 0.5) * (d + 0.12)]);
    }
    g.add(part(col(tube(pts, 0.026, 0.022, 26, 6)), wood));
  }
  for (const sx of [-1, 1]) {
    const leg = pole(sx * (w / 2 - 0.05), 0.10, -d / 2 + 0.08, sx * (w / 2 - 0.05), seatH, -d / 2 + 0.06, 0.026, 0.022, 8);
    g.add(part(col(leg), wood));
    const post = pole(sx * (w / 2 - 0.05), 0.10, d / 2 - 0.08, sx * (w / 2 - 0.05), seatH + backH - seatH, d / 2 - 0.16, 0.026, 0.020, 8);
    g.add(part(col(post), wood));
  }
  const seat = plank(w, d - 0.10, 0.035, 3);
  seat.rotateX(Math.PI / 2); seat.translate(0, seatH, 0);
  g.add(part(col(seat), wood));
  for (let i = 0; i < 4; i++) {
    const x = -w / 2 + 0.09 + i * (w - 0.18) / 3;
    const sp = pole(x, seatH, d / 2 - 0.16, x, backH - 0.06, d / 2 - 0.22, 0.011, 0.009, 6);
    g.add(part(col(sp), wood));
  }
  const crest = pole(-w / 2 + 0.03, backH - 0.02, d / 2 - 0.21, w / 2 - 0.03, backH - 0.02, d / 2 - 0.21, 0.020, 0.020, 8);
  g.add(part(col(crest), wood));
  const armPts = [[-w / 2 + 0.04, seatH + 0.22, d / 2 - 0.10], [w / 2 - 0.04, seatH + 0.22, d / 2 - 0.10]];
  g.add(part(col(pole(armPts[0][0], armPts[0][1], armPts[0][2], armPts[1][0], armPts[1][1], armPts[1][2], 0.020, 0.020, 8)), wood));
  for (const sx of [-1, 1]) {
    const p = pole(sx * (w / 2 - 0.04), seatH + 0.02, d / 2 - 0.10, sx * (w / 2 - 0.04), seatH + 0.22, d / 2 - 0.10, 0.016, 0.014, 6);
    g.add(part(col(p), wood));
  }
  return g;
}

// A plain wooden chair (the desk chair, the dining chairs).
export function chair(P, o = {}) {
  const g = new THREE.Group(), wood = P.wood;
  const w = 0.44, d = 0.44, seatH = 0.45, backH = 0.86;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(part(pole(sx * (w / 2 - 0.03), 0, sz * (d / 2 - 0.03), sx * (w / 2 - 0.03), seatH, sz * (d / 2 - 0.03), 0.024, 0.020, 7), wood));
  }
  const seat = plank(w, d, 0.032, 7); seat.rotateX(Math.PI / 2); seat.translate(0, seatH, 0);
  g.add(part(seat, wood));
  for (const sx of [-1, 1]) g.add(part(pole(sx * (w / 2 - 0.03), seatH, -d / 2 + 0.03, sx * (w / 2 - 0.03), backH, -d / 2 + 0.06, 0.021, 0.017, 7), wood));
  const crest = plank(w - 0.04, 0.09, 0.028, 9); crest.rotateX(Math.PI / 2); crest.translate(0, backH - 0.04, -d / 2 + 0.06);
  g.add(part(crest, wood));
  for (let i = 0; i < 3; i++) {
    const x = -0.11 + i * 0.11;
    g.add(part(pole(x, seatH, -d / 2 + 0.03, x, backH - 0.08, -d / 2 + 0.05, 0.010, 0.009, 5), wood));
  }
  return g;
}

// A round stool with three splayed legs.
export function stool(P, o = {}) {
  const g = new THREE.Group(), h = o.h || 0.66;
  const seat = lathe([[0, 0], [0.15, 0], [0.16, 0.012], [0.155, 0.045], [0, 0.05]], 16);
  seat.translate(0, h - 0.05, 0);
  g.add(part(tint(seat, 1, 1, 1), P.wood));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.4;
    g.add(part(pole(Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16, Math.cos(a) * 0.10, h - 0.05, Math.sin(a) * 0.10, 0.022, 0.017, 7), P.wood));
  }
  const ring = new THREE.TorusGeometry(0.13, 0.011, 6, 18); ring.rotateX(Math.PI / 2); ring.translate(0, h * 0.38, 0);
  g.add(part(metreUV(ring), P.metal));
  return g;
}

// ---------------------------------------------------------------------------------------------
// Tables, benches, storage
// ---------------------------------------------------------------------------------------------

// A log table: a thick slab on four log legs.
export function logTable(P, o = {}) {
  const g = new THREE.Group(), wood = P.wood;
  const w = o.w || 1.85, d = o.d || 0.92, h = o.h || 0.75;
  const top = rbox(w, 0.075, d, 0.018, 2); top.translate(0, h - 0.037, 0);
  g.add(part(top, wood));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const lx = sx * (w / 2 - 0.20), lz = sz * (d / 2 - 0.16);
    g.add(part(pole(lx, 0, lz, lx, h - 0.07, lz, 0.075, 0.062, 9), wood));
  }
  for (const sz of [-1, 1]) g.add(part(pole(-w / 2 + 0.20, 0.22, sz * (d / 2 - 0.16), w / 2 - 0.20, 0.22, sz * (d / 2 - 0.16), 0.045, 0.045, 7), wood));
  return g;
}

// A bench: a plank seat on log legs.
export function bench(P, o = {}) {
  const g = new THREE.Group(), wood = P.wood;
  const w = o.w || 1.7, d = o.d || 0.34, h = o.h || 0.45;
  const seat = rbox(w, 0.06, d, 0.016, 2); seat.translate(0, h - 0.03, 0);
  g.add(part(seat, wood));
  for (const sx of [-1, 1]) {
    const lx = sx * (w / 2 - 0.22);
    g.add(part(pole(lx, 0, -d / 2 + 0.09, lx, h - 0.06, -d / 2 + 0.09, 0.062, 0.055, 8), wood));
    g.add(part(pole(lx, 0, d / 2 - 0.09, lx, h - 0.06, d / 2 - 0.09, 0.062, 0.055, 8), wood));
    g.add(part(pole(lx, 0.20, -d / 2 + 0.09, lx, 0.20, d / 2 - 0.09, 0.040, 0.040, 6), wood));
  }
  return g;
}

// A coffee table: a plank top on iron legs, with a lower shelf.
export function coffeeTable(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.12, d = o.d || 0.62, h = o.h || 0.44;
  const top = rbox(w, 0.045, d, 0.014, 2); top.translate(0, h - 0.022, 0);
  g.add(part(top, P.wood));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const lx = sx * (w / 2 - 0.07), lz = sz * (d / 2 - 0.07);
    g.add(part(pole(lx, 0, lz, lx, h - 0.045, lz, 0.020, 0.016, 6), P.metal));
  }
  const shelf = plank(w - 0.20, d - 0.16, 0.024, 11); shelf.translate(0, 0.14, 0);      // a plank already lies flat: thickness along y
  g.add(part(shelf, P.wood));
  return g;
}

// A small round side table.
export function sideTable(P, o = {}) {
  const g = new THREE.Group();
  const r = o.r || 0.28, h = o.h || 0.58;
  const top = lathe([[0, 0], [r - 0.01, 0], [r, 0.012], [r, 0.030], [r - 0.012, 0.040], [0, 0.040]], 18);
  top.translate(0, h - 0.04, 0);
  g.add(part(top, P.wood));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    g.add(part(pole(Math.cos(a) * (r - 0.05), 0, Math.sin(a) * (r - 0.05), Math.cos(a) * (r - 0.08), h - 0.04, Math.sin(a) * (r - 0.08), 0.020, 0.015, 7), P.wood));
  }
  return g;
}

// A nightstand with one drawer.
export function nightstand(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.46, d = o.d || 0.40, h = o.h || 0.56;
  const body = rbox(w, h - 0.10, d, 0.014, 2); body.translate(0, 0.10 + (h - 0.10) / 2, 0);
  g.add(part(body, P.wood));
  const top = rbox(w + 0.03, 0.028, d + 0.03, 0.010, 2); top.translate(0, h, 0);
  g.add(part(top, P.wood));
  const drawer = rbox(w - 0.06, 0.16, 0.02, 0.008); drawer.translate(0, h - 0.16, d / 2 + 0.002);
  g.add(part(drawer, P.wood));
  const knob = sph(0.017, 8, 6); knob.translate(0, h - 0.16, d / 2 + 0.022);
  g.add(part(tint(knob, 1, 1, 1), P.metal));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const l = pole(sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05), sx * (w / 2 - 0.04), 0.11, sz * (d / 2 - 0.04), 0.022, 0.018, 6);
    g.add(part(l, P.wood));
  }
  return g;
}

// A chest of drawers with brass pulls.
export function dresser(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.24, d = o.d || 0.48, h = o.h || 0.84, rows = o.rows || 3;
  const body = rbox(w, h - 0.12, d, 0.016, 2); body.translate(0, 0.12 + (h - 0.12) / 2, 0);
  g.add(part(body, P.wood));
  const top = rbox(w + 0.04, 0.032, d + 0.03, 0.012, 2); top.translate(0, h, 0);
  g.add(part(top, P.wood));
  const dh = (h - 0.22) / rows;
  for (let i = 0; i < rows; i++) {
    const y = 0.14 + dh * (i + 0.5);
    const face = rbox(w - 0.07, dh - 0.03, 0.018, 0.008); face.translate(0, y, d / 2 + 0.004);
    g.add(part(face, P.wood));
    for (const sx of [-1, 1]) {
      const pull = new THREE.TorusGeometry(0.035, 0.007, 5, 12, Math.PI); pull.rotateX(Math.PI / 2); pull.translate(sx * 0.14, y - 0.03, d / 2 + 0.03);
      g.add(part(metreUV(pull), P.metal));
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(part(pole(sx * (w / 2 - 0.06), 0, sz * (d / 2 - 0.06), sx * (w / 2 - 0.05), 0.13, sz * (d / 2 - 0.05), 0.026, 0.020, 7), P.wood));
  }
  return g;
}

// A writing desk.
export function desk(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.18, d = o.d || 0.58, h = o.h || 0.75;
  const top = rbox(w, 0.042, d, 0.012, 2); top.translate(0, h - 0.021, 0);
  g.add(part(top, P.wood));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(part(pole(sx * (w / 2 - 0.06), 0, sz * (d / 2 - 0.06), sx * (w / 2 - 0.05), h - 0.042, sz * (d / 2 - 0.05), 0.028, 0.022, 7), P.wood));
  }
  const drawer = rbox(w * 0.42, 0.13, 0.02, 0.008); drawer.translate(0, h - 0.10, d / 2 - 0.06);
  g.add(part(drawer, P.wood));
  const knob = sph(0.016, 8, 6); knob.translate(0, h - 0.10, d / 2 - 0.04);
  g.add(part(tint(knob, 1, 1, 1), P.metal));
  return g;
}

// A bookcase: a carcass of boards with shelves.
export function bookcase(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.92, d = o.d || 0.30, h = o.h || 1.95, shelves = o.shelves || 5;
  const t = 0.032;
  for (const sx of [-1, 1]) {
    const side = rbox(t, h, d, 0.008); side.translate(sx * (w / 2 - t / 2), h / 2, 0);
    g.add(part(side, P.wood));
  }
  const back = rbox(w - t, h, 0.014, 0.005); back.translate(0, h / 2, -d / 2 + 0.008);
  g.add(part(back, P.wood));
  for (let i = 0; i <= shelves; i++) {
    const y = 0.04 + (h - 0.08) * (i / shelves);
    const sh = rbox(w - t * 2, t, d - 0.02, 0.006); sh.translate(0, y, 0);
    g.add(part(sh, P.wood));
  }
  return g;
}

// A run of books on a shelf: spines in many colours, a few leaning.
export function books(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.8, h = o.h || 0.26, seed = o.seed || 1;
  const r = rng(seed);
  const palette = o.palette || [[0.42, 0.13, 0.12], [0.16, 0.22, 0.30], [0.30, 0.26, 0.14], [0.20, 0.28, 0.20], [0.52, 0.40, 0.20], [0.34, 0.16, 0.26], [0.60, 0.52, 0.38]];
  let x = -w / 2;
  let lean = 0;
  while (x < w / 2 - 0.03) {
    const bw = r.range(0.028, 0.058), bh = h * r.range(0.72, 0.99), bd = r.range(0.14, 0.22);
    if (r() < 0.10 && x < w / 2 - 0.12) { lean = 0.20; }
    const b = chamfer(bw, bh, bd, 0.004);
    const c = r.pick(palette);
    tint(b, c[0], c[1], c[2]);
    const m = new THREE.Matrix4().makeRotationZ(lean);
    m.setPosition(x + bw / 2, bh / 2, 0);
    b.applyMatrix4(m);
    g.add(part(b, P.book));
    x += bw + 0.004 + (lean ? 0.03 : 0);
    if (lean) lean = 0;
  }
  return g;
}


// ---------------------------------------------------------------------------------------------
// Kitchen
// ---------------------------------------------------------------------------------------------

// A run of sage-green base cabinets with a worktop and brass knobs.
export function cabinetRun(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 2.4, d = o.d || 0.62, h = o.h || 0.91, doors = o.doors || 4;
  const sage = o.sage || [0.30, 0.36, 0.22];
  const col = (c) => tint(c, sage[0], sage[1], sage[2]);
  const body = rbox(w, h - 0.12, d, 0.010, 1); body.translate(0, 0.10 + (h - 0.12) / 2, 0);
  g.add(part(col(body), P.wood));
  const kick = rbox(w, 0.10, d - 0.06, 0.006); kick.translate(0, 0.05, -0.03);
  g.add(part(tint(kick, 0.22, 0.22, 0.22), P.wood));
  const dw = w / doors;
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + dw * (i + 0.5);
    const face = rbox(dw - 0.035, h - 0.22, 0.020, 0.006); face.translate(x, 0.14 + (h - 0.22) / 2, d / 2 + 0.006);
    g.add(part(col(face), P.wood));
    const inner = rbox(dw - 0.13, h - 0.34, 0.012, 0.005); inner.translate(x, 0.16 + (h - 0.34) / 2, d / 2 + 0.014);
    g.add(part(tint(inner, sage[0] * 0.92, sage[1] * 0.92, sage[2] * 0.92), P.wood));
    const knob = sph(0.016, 8, 6); knob.translate(x + dw / 2 - 0.06, h - 0.20, d / 2 + 0.028);
    g.add(part(tint(knob, 1, 1, 1), P.metal));
  }
  const top = rbox(w + 0.04, 0.045, d + 0.035, 0.010, 2); top.translate(0, h + 0.022, 0.012);
  g.add(part(tint(top, 0.42, 0.36, 0.30), P.wood));
  return g;
}

// The kitchen island with panelled sides.
export function island(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.85, d = o.d || 0.92, h = o.h || 0.91;
  const sage = o.sage || [0.30, 0.36, 0.22];
  const col = (c) => tint(c, sage[0], sage[1], sage[2]);
  const body = rbox(w - 0.10, h - 0.16, d - 0.10, 0.012, 1); body.translate(0, 0.10 + (h - 0.16) / 2, 0);
  g.add(part(col(body), P.wood));
  const kick = rbox(w - 0.16, 0.10, d - 0.22, 0.006); kick.translate(0, 0.05, 0);
  g.add(part(tint(kick, 0.22, 0.22, 0.22), P.wood));
  for (const sx of [-1, 1]) {
    const face = rbox(w * 0.42, h - 0.34, 0.018, 0.006); face.translate(sx * w * 0.22, 0.18 + (h - 0.34) / 2, (d - 0.10) / 2 + 0.008);
    g.add(part(col(face), P.wood));
    const inner = rbox(w * 0.30, h - 0.46, 0.010, 0.004); inner.translate(sx * w * 0.22, 0.22 + (h - 0.46) / 2, (d - 0.10) / 2 + 0.015);
    g.add(part(tint(inner, sage[0] * 0.92, sage[1] * 0.92, sage[2] * 0.92), P.wood));
  }
  const top = rbox(w, 0.055, d, 0.012, 2); top.translate(0, h + 0.027, 0);
  g.add(part(tint(top, 0.44, 0.38, 0.32), P.wood));
  return g;
}

// A copper range hood: a tapered box with a collar.
export function copperHood(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.30, h = o.h || 0.62, d = o.d || 0.66;
  const top = w * 0.42;
  const prof = [
    [-w / 2, 0], [w / 2, 0], [w / 2, 0.05], [top / 2, h - 0.10], [top / 2, h], [-top / 2, h], [-top / 2, h - 0.10], [-w / 2, 0.05],
  ];
  const shape = new THREE.Shape();
  shape.moveTo(prof[0][0], prof[0][1]);
  for (let i = 1; i < prof.length; i++) shape.lineTo(prof[i][0], prof[i][1]);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, steps: 1 });
  geo.translate(0, 0, -d / 2);
  g.add(part(metreUV(geo), P.metal));
  const collar = rbox(top + 0.06, 0.10, d * 0.5, 0.012); collar.translate(0, h + 0.05, -d * 0.18);
  g.add(part(tint(collar, 0.80, 0.46, 0.24), P.metal));
  const rim = rbox(w + 0.05, 0.05, d + 0.05, 0.014); rim.translate(0, 0.02, 0);
  g.add(part(tint(rim, 0.86, 0.50, 0.26), P.metal));
  return g;
}

// A retro fridge: a rounded body, a chrome handle and a round badge.
export function fridge(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.70, h = o.h || 1.84, d = o.d || 0.68;
  const body = rbox(w, h, d, 0.055, 3); body.translate(0, h / 2, 0);
  g.add(part(tint(body, 0.86, 0.87, 0.84), P.metal));
  const door = rbox(w - 0.03, h * 0.68 - 0.03, 0.03, 0.02, 2); door.translate(0, h - h * 0.34 - 0.02, d / 2 + 0.004);
  g.add(part(tint(door, 0.90, 0.91, 0.88), P.metal));
  const freezer = rbox(w - 0.03, h * 0.30 - 0.03, 0.03, 0.02, 2); freezer.translate(0, h - h * 0.85 + 0.02, d / 2 + 0.004);
  g.add(part(tint(freezer, 0.90, 0.91, 0.88), P.metal));
  const handle = pole(w / 2 - 0.12, h * 0.40, d / 2 + 0.05, w / 2 - 0.12, h * 0.66, d / 2 + 0.05, 0.014, 0.014, 8);
  g.add(part(tint(handle, 0.95, 0.95, 0.95), P.metal));
  const h2 = pole(w / 2 - 0.12, h - h * 0.80, d / 2 + 0.05, w / 2 - 0.12, h - h * 0.70, d / 2 + 0.05, 0.014, 0.014, 8);
  g.add(part(tint(h2, 0.95, 0.95, 0.95), P.metal));
  const badge = new THREE.TorusGeometry(0.055, 0.010, 6, 16); badge.translate(0, h - 0.30, d / 2 + 0.02);
  g.add(part(tint(metreUV(badge), 0.95, 0.88, 0.60), P.metal));
  return g;
}

// ---------------------------------------------------------------------------------------------
// Bathroom
// ---------------------------------------------------------------------------------------------

// A vessel sink: a bowl that stands on the counter.
export function vesselSink(P, o = {}) {
  const g = new THREE.Group();
  const r = o.r || 0.19, h = o.h || 0.14;
  const prof = [[0, 0], [r * 0.42, 0], [r * 0.52, 0.012], [r * 0.62, 0.03], [r * 0.90, h * 0.72], [r, h * 0.94], [r, h], [r * 0.93, h], [r * 0.82, h * 0.72], [r * 0.55, 0.035], [r * 0.42, 0.02], [0, 0.018]];
  const bowl = lathe(prof, 22);
  g.add(part(tint(bowl, 0.90, 0.89, 0.86), P.ceramic));
  const hole = new THREE.CylinderGeometry(0.028, 0.028, 0.01, 10); hole.translate(0, 0.020, 0);
  g.add(part(tint(hole, 0.2, 0.2, 0.2), P.ceramic));
  return g;
}

// A live-edge double vanity: a thick slab on log legs, two vessel sinks, a tap and a mirror.
export function vanity(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.62, d = o.d || 0.56, h = o.h || 0.88;
  // the live edge: an irregular slab
  const shape = new THREE.Shape();
  const n = 22, r = rng(o.seed || 5);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = i / n * TAU;
    const edge = (t < Math.PI / 2 || t > Math.PI * 1.5) ? 1 : 0.86;
    const rr = (Math.abs(Math.cos(t)) > 0.72 ? w / 2 : d / 2) * edge * (0.94 + r() * 0.12);
    pts.push([Math.cos(t) * rr, Math.sin(t) * rr * 0.98]);
  }
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.085, bevelEnabled: true, bevelSize: 0.010, bevelThickness: 0.008, bevelSegments: 2, steps: 1 });
  slab.rotateX(-Math.PI / 2); slab.translate(0, h, 0);
  g.add(part(metreUV(slab), P.wood));
  for (const sx of [-1, 1]) {
    g.add(part(pole(sx * (w / 2 - 0.16), 0, 0, sx * (w / 2 - 0.20), h - 0.08, 0, 0.065, 0.055, 9), P.wood));
  }
  const sink = vesselSink(P, {});
  g.add(part(sink.children[0].geometry.clone(), P.ceramic, -w / 4, h + 0.09, 0));
  const sink2 = vesselSink(P, {});
  g.add(part(sink2.children[0].geometry.clone(), P.ceramic, w / 4, h + 0.09, 0));
  for (const sx of [-1, 1]) {
    const tap = pole(sx * w / 4, h + 0.09, -0.20, sx * w / 4, h + 0.30, -0.20, 0.016, 0.014, 8);
    g.add(part(tint(tap, 0.85, 0.85, 0.85), P.metal));
    const spout = pole(sx * w / 4, h + 0.30, -0.20, sx * w / 4, h + 0.30, -0.12, 0.013, 0.012, 8);
    g.add(part(tint(spout, 0.85, 0.85, 0.85), P.metal));
  }
  return g;
}

// A mirror with a wooden frame.
export function mirror(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.05, h = o.h || 0.78;
  const frame = rbox(w, h, 0.045, 0.014, 2); frame.translate(0, h / 2, 0);
  g.add(part(tint(frame, 0.55, 0.42, 0.28), P.wood));
  const glass = rbox(w - 0.09, h - 0.09, 0.012, 0.005); glass.translate(0, h / 2, 0.024);
  g.add(part(tint(glass, 1, 1, 1), P.mirror));
  return g;
}

// A wall sconce: a brass arm with a small shade.
export function sconce(P, o = {}) {
  const g = new THREE.Group();
  const arm = pole(0, 0, 0, 0, 0, 0.16, 0.016, 0.014, 8);
  g.add(part(tint(arm, 0.86, 0.70, 0.36), P.metal));
  const shade = lathe([[0.055, 0], [0.085, 0.16]], 14);
  shade.translate(0, 0.02, 0.16);
  g.add(part(tint(shade, 0.95, 0.88, 0.74), P.shade));
  const bulb = sph(0.032, 8, 6); bulb.translate(0, 0.07, 0.16);
  g.add(part(tint(bulb, 1, 0.95, 0.85), P.bulb));
  return g;
}

// A freestanding soaking tub.
export function tub(P, o = {}) {
  const g = new THREE.Group();
  const L = o.l || 1.58, W = o.w || 0.78, H = o.h || 0.58;
  const prof = [[0, 0], [W * 0.30, 0], [W * 0.46, 0.03], [W * 0.50, H * 0.45], [W * 0.50, H], [W * 0.44, H], [W * 0.42, H * 0.5], [W * 0.28, 0.06], [0, 0.05]];
  const bowl = lathe(prof, 24); bowl.scale(L / W, 1, 1);
  g.add(part(tint(bowl, 0.90, 0.89, 0.86), P.ceramic));
  const inner = lathe([[W * 0.40, H * 0.98], [W * 0.40, H * 0.98]], 24); inner.scale(L / W, 1, 1);
  g.add(part(tint(inner, 0.82, 0.88, 0.90), P.ceramic));
  const tap = pole(L * 0.40, H, -W * 0.55, L * 0.40, H + 0.26, -W * 0.55, 0.020, 0.016, 8);
  g.add(part(tint(tap, 0.86, 0.70, 0.36), P.metal));
  const spout = pole(L * 0.40, H + 0.26, -W * 0.55, L * 0.40, H + 0.26, -W * 0.35, 0.016, 0.015, 8);
  g.add(part(tint(spout, 0.86, 0.70, 0.36), P.metal));
  return g;
}

// A glass shower with a brass rain head.
export function shower(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.30, d = o.d || 1.20, h = o.h || 2.05;
  const panel = rbox(0.012, h, d, 0.004); panel.translate(w / 2, h / 2, 0);
  g.add(part(tint(panel, 1, 1, 1), P.glass));
  const post = rbox(0.03, h, 0.03, 0.008); post.translate(w / 2, h / 2, d / 2);
  g.add(part(tint(post, 0.80, 0.80, 0.82), P.metal));
  const riser = pole(-w / 2 + 0.10, 0.2, -d / 2 + 0.10, -w / 2 + 0.10, h - 0.22, -d / 2 + 0.10, 0.018, 0.018, 8);
  g.add(part(tint(riser, 0.86, 0.70, 0.36), P.metal));
  const arm = pole(-w / 2 + 0.10, h - 0.22, -d / 2 + 0.10, -w / 2 + 0.10, h - 0.22, -d / 2 + 0.42, 0.018, 0.018, 8);
  g.add(part(tint(arm, 0.86, 0.70, 0.36), P.metal));
  const head = lathe([[0, 0], [0.12, 0], [0.12, 0.02], [0.02, 0.035], [0, 0.035]], 16);
  head.translate(-w / 2 + 0.10, h - 0.25, -d / 2 + 0.42);
  g.add(part(tint(head, 0.88, 0.72, 0.38), P.metal));
  const valve = pole(-w / 2 + 0.10, 1.05, -d / 2 + 0.08, -w / 2 + 0.10, 1.05, -d / 2 + 0.22, 0.022, 0.022, 8);
  g.add(part(tint(valve, 0.86, 0.70, 0.36), P.metal));
  return g;
}

// A toilet.
export function toilet(P, o = {}) {
  const g = new THREE.Group();
  const bowl = lathe([[0, 0], [0.19, 0.01], [0.20, 0.16], [0.21, 0.36], [0.17, 0.40], [0.16, 0.37], [0.15, 0.10], [0, 0.08]], 18);
  bowl.scale(1, 1, 1.25);
  g.add(part(tint(bowl, 0.91, 0.90, 0.87), P.ceramic));
  const seat = new THREE.TorusGeometry(0.175, 0.030, 6, 20); seat.rotateX(Math.PI / 2); seat.scale(1, 1, 1.25); seat.translate(0, 0.41, 0);
  g.add(part(tint(metreUV(seat), 0.94, 0.93, 0.90), P.ceramic));
  const tank = rbox(0.38, 0.42, 0.20, 0.035, 2); tank.translate(0, 0.62, -0.28);
  g.add(part(tint(tank, 0.91, 0.90, 0.87), P.ceramic));
  const btn = sph(0.035, 10, 8); btn.scale(1, 0.4, 1); btn.translate(0, 0.84, -0.28);
  g.add(part(tint(btn, 0.88, 0.72, 0.38), P.metal));
  return g;
}

// Folded towels on a brass rail.
export function towels(P, o = {}) {
  const g = new THREE.Group();
  const bar = pole(-0.28, 0, 0, 0.28, 0, 0, 0.012, 0.012, 8);
  g.add(part(tint(bar, 0.86, 0.70, 0.36), P.metal));
  const cols = o.colors || [[0.86, 0.84, 0.78], [0.55, 0.62, 0.66], [0.80, 0.60, 0.48]];
  for (let i = 0; i < (o.n || 2); i++) {
    const c = cols[i % cols.length];
    const t = puff(0.30, 0.055, 0.42, 0.012, 2);
    t.translate(-0.10 + i * 0.20, 0.03, 0);
    g.add(part(tint(t, c[0], c[1], c[2]), P.fabric));
  }
  return g;
}

// A potted plant.
export function plant(P, o = {}) {
  const g = new THREE.Group();
  const h = o.h || 0.85;
  const pot = lathe([[0, 0], [0.13, 0], [0.14, 0.02], [0.15, 0.20], [0.16, 0.24], [0.145, 0.245], [0.135, 0.22], [0.125, 0.04], [0, 0.03]], 18);
  g.add(part(tint(pot, 0.52, 0.36, 0.26), P.ceramic));
  const r = rng(o.seed || 12), n = o.n || 11;
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, len = h * r.range(0.55, 1.0), lean = r.range(0.15, 0.55);
    const tipx = Math.cos(a) * lean * len * 0.5, tipz = Math.sin(a) * lean * len * 0.5;
    const stem = tube([[0, 0.22, 0], [tipx * 0.4, 0.22 + len * 0.5, tipz * 0.4], [tipx, 0.22 + len, tipz]], 0.008, 0.004, 8, 5);
    g.add(part(tint(stem, 0.26, 0.36, 0.18), P.leaf));
    for (let k = 0; k < 3; k++) {
      const lf = new THREE.PlaneGeometry(0.20, 0.10, 3, 2);
      const p = lf.attributes.position;
      for (let j = 0; j < p.count; j++) {
        const x = p.getX(j), y = p.getY(j);
        p.setZ(j, Math.sin((x / 0.10 + 0.5) * Math.PI) * 0.03);
        p.setY(j, y * (1 - Math.abs(x) * 0.6));
      }
      lf.computeVertexNormals();
      const f = 0.82 + r() * 0.3;
      lf.rotateX(-1.0 + r() * 0.5); lf.rotateY(a + k * 2.1 + r());
      lf.translate(tipx * (0.6 + k * 0.15), 0.22 + len * (0.75 + k * 0.08), tipz * (0.6 + k * 0.15));
      g.add(part(tint(lf, 0.22 * f, 0.40 * f, 0.16 * f), P.leaf));
    }
  }
  return g;
}


// ---------------------------------------------------------------------------------------------
// Loft: the bed, the bunks
// ---------------------------------------------------------------------------------------------

// A log bed with a headboard of logs.
export function bed(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.62, l = o.l || 2.06, frameH = o.frameH || 0.30;
  const log = P.wood, col = (c) => tint(c, 1, 1, 1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (w / 2 - 0.07), z = sz * (l / 2 - 0.07);
    g.add(part(col(pole(x, 0, z, x, o.headH || 0.98, z, 0.075, 0.068, 9)), log));
  }
  // the headboard: three vertical logs
  for (let i = -1; i <= 1; i++) {
    const x = i * (w / 2 - 0.07);
    g.add(part(col(pole(x, frameH, -l / 2 + 0.07, x, (o.headH || 0.98) + 0.04, -l / 2 + 0.07, 0.048, 0.044, 8)), log));
  }
  // the footboard log and the side rails
  g.add(part(col(pole(-w / 2 + 0.07, frameH + 0.22, l / 2 - 0.07, w / 2 - 0.07, frameH + 0.22, l / 2 - 0.07, 0.050, 0.046, 8)), log));
  for (const sx of [-1, 1]) g.add(part(col(pole(sx * (w / 2 - 0.07), frameH, -l / 2 + 0.07, sx * (w / 2 - 0.07), frameH, l / 2 - 0.07, 0.042, 0.042, 7)), log));
  // the slats
  for (let i = 0; i < 9; i++) {
    const z = -l / 2 + 0.16 + i * (l - 0.32) / 8;
    g.add(part(col(pole(-w / 2 + 0.09, frameH - 0.02, z, w / 2 - 0.09, frameH - 0.02, z, 0.022, 0.022, 5)), log));
  }
  // the mattress
  const mat = puff(w - 0.10, 0.24, l - 0.10, 0.02, 2); mat.translate(0, frameH + 0.12, 0);
  g.add(part(tint(mat, 0.86, 0.84, 0.79), P.fabric));
  return g;
}

// Log bunk beds with a ladder.
export function bunkBed(P, o = {}) {
  const g = new THREE.Group(), log = P.wood;
  const w = o.w || 1.02, l = o.l || 2.02, low = o.low || 0.42, high = o.high || 1.42;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (w / 2 - 0.06), z = sz * (l / 2 - 0.06);
    g.add(part(pole(x, 0, z, x, high + 0.62, z, 0.070, 0.062, 9), log));
  }
  for (const y of [low, high]) {
    for (const sx of [-1, 1]) g.add(part(pole(sx * (w / 2 - 0.06), y, -l / 2 + 0.06, sx * (w / 2 - 0.06), y, l / 2 - 0.06, 0.040, 0.040, 7), log));
    for (let i = 0; i < 7; i++) {
      const z = -l / 2 + 0.18 + i * (l - 0.36) / 6;
      g.add(part(pole(-w / 2 + 0.08, y, z, w / 2 - 0.08, y, z, 0.020, 0.020, 5), log));
    }
    const m = puff(w - 0.08, 0.18, l - 0.10, 0.018, 2); m.translate(0, y + 0.10, 0);
    g.add(part(tint(m, 0.84, 0.82, 0.77), P.fabric));
  }
  // the ladder
  for (const sx of [-1, 1]) {
    g.add(part(pole(sx * 0.20, 0, l / 2 + 0.06, sx * 0.20, high + 0.16, l / 2 - 0.10, 0.028, 0.024, 7), log));
  }
  for (let i = 0; i < 5; i++) {
    const y = 0.22 + i * (high - 0.06) / 5;
    const z = l / 2 + 0.06 - (y / (high + 0.16)) * 0.16;
    g.add(part(pole(-0.20, y, z, 0.20, y, z, 0.020, 0.020, 6), log));
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Soft goods
// ---------------------------------------------------------------------------------------------

// A rug: a rounded rectangle with a woven pile, lying flat on the floor.
export function rug(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 3.0, d = o.d || 2.4, r = o.r || 0.18, th = o.th || 0.012;
  const s = new THREE.Shape();
  const x0 = -w / 2 + r, x1 = w / 2 - r, z0 = -d / 2 + r, z1 = d / 2 - r;
  s.moveTo(x0, z0 - r);
  s.lineTo(x1, z0 - r); s.quadraticCurveTo(w / 2, z0 - r, w / 2, z0);
  s.lineTo(w / 2, z1); s.quadraticCurveTo(w / 2, z1 + r, x1, z1 + r);
  s.lineTo(x0, z1 + r); s.quadraticCurveTo(-w / 2, z1 + r, -w / 2, z1);
  s.lineTo(-w / 2, z0); s.quadraticCurveTo(-w / 2, z0 - r, x0, z0 - r);
  const geo = new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: false, curveSegments: Q.low ? 3 : 6 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, th, 0);
  g.add(part(metreUV(geo), P.rug));
  return g;
}

// A pillow: a soft, slightly dented cushion.
export function pillow(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.62, h = o.h || 0.16, d = o.d || 0.42;
  const c = o.color || [0.80, 0.76, 0.70];
  const p = puff(w, h, d, 0.055, 3);
  g.add(part(tint(p, c[0], c[1], c[2]), P.fabric));
  return g;
}

// A duvet: a puffy quilted volume. The top is a grid of soft baffles between stitched seams, with slow wrinkles; the edge rolls
// down over the rim of the mattress (a superellipse profile, so it is flat on top and steep at the sides). The head end is turned
// back, showing the sheet.
export function duvet(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.75, l = o.l || 1.55, h = o.h || 0.20, drop = o.drop === undefined ? 0.03 : o.drop;
  const c = o.color || [0.86, 0.84, 0.78], sheet = o.sheet || [0.90, 0.87, 0.80];
  const cols = o.cols || 4, rows = o.rows || 3;
  const nx = cols * (Q.low ? 4 : 8), nz = rows * (Q.low ? 4 : 8);
  const geo = new THREE.PlaneGeometry(w, l, nx, nz); geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3), uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const u = x / (w / 2), v = z / (l / 2);                                   // -1..1 across the duvet
    const prof = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 8)), 0.40) * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v), 8)), 0.40);
    // the baffles: the down puffs up between the seams, which run along the grid lines
    const su = (u * 0.5 + 0.5) * cols, sv = (v * 0.5 + 0.5) * rows;
    const seam = Math.min(Math.abs(su - Math.round(su)), Math.abs(sv - Math.round(sv)));   // 0 on a seam, 0.5 mid-baffle
    const fill = 1 - Math.pow(1 - Math.min(1, seam * 2), 2.2);
    const wr = Math.sin(x * 6.1 + z * 2.7 + 0.6) * Math.sin(z * 4.9 - x * 1.9) * 0.014;   // slow wrinkles
    p.setY(i, -drop + prof * ((h + drop) * (0.72 + 0.28 * fill) + wr * (0.3 + 0.7 * fill)));
    const k = 0.80 + 0.20 * fill;                                              // the stitching is a shade darker
    col[i * 3] = c[0] * k; col[i * 3 + 1] = c[1] * k; col[i * 3 + 2] = c[2] * k;
    uv[i * 2] = x; uv[i * 2 + 1] = z;                                           // the weave runs in metres
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  g.add(part(geo, P.fabric));
  // the turned-back top edge: a roll of sheet across the head end
  const r = Math.min(0.085, h * 0.46);
  const fold = capsule(r, w * 0.96, 12); fold.rotateZ(Math.PI / 2); fold.translate(0, h - r * 0.5, -l / 2 + r * 0.7);
  g.add(part(metreUV(tint(fold, sheet[0], sheet[1], sheet[2])), P.fabric));
  return g;
}

// A quilt: thinner, with a folded corner.
export function quilt(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1.30, l = o.l || 1.90, h = o.h || 0.12;
  const c = o.color || [0.52, 0.20, 0.18];
  const b = puff(w, h, l, 0.05, 3); b.translate(0, h / 2 - 0.01, 0);
  g.add(part(tint(b, c[0], c[1], c[2]), P.fabric));
  const band = rbox(w * 0.99, 0.012, 0.10, 0.005); band.translate(0, h * 0.92, -l * 0.22);
  g.add(part(tint(band, c[0] * 1.5 + 0.12, c[1] * 1.5 + 0.12, c[2] * 1.5 + 0.12), P.fabric));
  return g;
}

// A blanket thrown over a chair arm: a cloth grid bent over an edge.
export function blanket(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.62, l = o.l || 0.90, drop = o.drop || 0.55;
  const c = o.color || [0.42, 0.18, 0.12];
  const nx = 9, np = 12;
  const pos = [], idx = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < np; j++) {
    const u = i / (nx - 1), v = j / (np - 1);
    // the path: flat on the arm, then curving down
    let x = (u - 0.5) * w, y = 0, z = 0;
    if (v < 0.45) { y = 0; z = (v / 0.45) * l * 0.55 - l * 0.22; }
    else {
      const t = (v - 0.45) / 0.55;
      const a = t * Math.PI * 0.62;
      y = -Math.sin(a) * drop; z = l * 0.33 + Math.sin(a) * 0.12;
    }
    const fold = Math.sin(u * 9.0) * 0.012 * (0.3 + v);
    pos.push(x + fold, y + Math.sin(u * 7.0 + v * 3.0) * 0.008, z);
  }
  for (let i = 0; i < nx - 1; i++) for (let j = 0; j < np - 1; j++) {
    const a = i * np + j, b = a + 1, c2 = a + np, d = c2 + 1;
    idx.push(a, c2, b, b, c2, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  g.add(part(tint(metreUV(geo), c[0], c[1], c[2]), P.fabric));
  return g;
}

// ---------------------------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------------------------

// A wicker basket for firewood.
export function wickerBasket(P, o = {}) {
  const g = new THREE.Group();
  const r = o.r || 0.26, h = o.h || 0.34;
  const prof = [[r * 0.72, 0], [r * 0.80, 0.02], [r * 0.92, h * 0.35], [r, h * 0.80], [r * 1.04, h], [r * 0.96, h], [r * 0.92, h * 0.80], [r * 0.84, h * 0.35], [r * 0.70, 0.05], [0, 0.04]];
  g.add(part(tint(lathe(prof, 20), 1, 1, 1), P.wicker));
  const rim = new THREE.TorusGeometry(r * 1.02, 0.018, 6, 20); rim.rotateX(Math.PI / 2); rim.translate(0, h, 0);
  g.add(part(tint(metreUV(rim), 0.92, 0.90, 0.86), P.wicker));
  return g;
}

// Split logs stacked in the basket.
export function basketLogs(P, o = {}) {
  const g = new THREE.Group();
  const r = rng(o.seed || 21);
  const n = o.n || 7;
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, rr = r.range(0, 0.10);
    const len = r.range(0.34, 0.46), rad = r.range(0.045, 0.075);
    const lg = pole(Math.cos(a) * rr - Math.sin(a) * len / 2, r.range(0.02, 0.10), Math.sin(a) * rr + Math.cos(a) * len / 2,
      Math.cos(a) * rr + Math.sin(a) * len / 2, r.range(0.05, 0.13), Math.sin(a) * rr - Math.cos(a) * len / 2, rad, rad * 0.92, 8);
    g.add(part(tint(lg, 0.62, 0.50, 0.38), P.wood));
  }
  return g;
}

// A mug.
export function mug(P, o = {}) {
  const g = new THREE.Group();
  const r = o.r || 0.042, h = o.h || 0.095;
  const c = o.color || [0.86, 0.84, 0.80];
  const prof = [[0, 0], [r * 0.85, 0], [r * 0.88, 0.01], [r, h * 0.55], [r, h], [r * 0.93, h], [r * 0.93, 0.02], [0, 0.015]];
  g.add(part(tint(lathe(prof, 14), c[0], c[1], c[2]), P.ceramic));
  const handle = new THREE.TorusGeometry(r * 0.62, r * 0.16, 5, 10, Math.PI * 1.3);
  handle.rotateY(Math.PI / 2); handle.translate(r * 1.02, h * 0.55, 0);
  g.add(part(tint(metreUV(handle), c[0], c[1], c[2]), P.ceramic));
  return g;
}

// A table lamp: a turned base, a stem, a fabric shade and the bulb inside it.
export function tableLamp(P, o = {}) {
  const g = new THREE.Group();
  const h = o.h || 0.52, room = o.room || 0;
  const base = lathe([[0, 0], [0.085, 0], [0.09, 0.015], [0.06, 0.05], [0.045, 0.12], [0.03, 0.16], [0.02, 0.16], [0.03, 0.10], [0.05, 0.03], [0, 0.0]], 16);
  g.add(part(tint(base, 0.52, 0.34, 0.20), P.ceramic));
  const stem = pole(0, 0.14, 0, 0, h - 0.18, 0, 0.012, 0.011, 8);
  g.add(part(tint(stem, 0.85, 0.70, 0.36), P.metal));
  const shade = lathe([[0.10, 0], [0.135, 0.19]], 20);
  shade.translate(0, h - 0.18, 0);
  const sm = part(tint(shade, 0.94, 0.88, 0.76), P.shade);
  sm.userData.room = room;
  g.add(sm);
  const bulb = sph(0.038, 10, 7); bulb.translate(0, h - 0.10, 0);
  const bm = part(tint(bulb, 1, 0.94, 0.82), P.bulb);
  bm.userData.room = room;
  g.add(bm);
  return g;
}

// A floor lamp: a slim stem with a wide shade.
export function floorLamp(P, o = {}) {
  const g = new THREE.Group();
  const h = o.h || 1.52, room = o.room || 0;
  const base = lathe([[0, 0], [0.15, 0], [0.155, 0.018], [0.05, 0.03], [0.022, 0.05], [0, 0.05]], 18);
  g.add(part(tint(base, 0.30, 0.26, 0.22), P.metal));
  const stem = pole(0, 0.04, 0, 0, h - 0.24, 0, 0.014, 0.012, 8);
  g.add(part(tint(stem, 0.85, 0.70, 0.36), P.metal));
  const shade = lathe([[0.155, 0], [0.20, 0.24]], 20);
  shade.translate(0, h - 0.24, 0);
  const sm = part(tint(shade, 0.94, 0.88, 0.76), P.shade);
  sm.userData.room = room;
  g.add(sm);
  const bulb = sph(0.042, 10, 7); bulb.translate(0, h - 0.14, 0);
  const bm = part(tint(bulb, 1, 0.94, 0.82), P.bulb);
  bm.userData.room = room;
  g.add(bm);
  return g;
}

// An iron chandelier: a ring of candles on a chain.
export function chandelier(P, o = {}) {
  const g = new THREE.Group();
  const r = o.r || 0.42, n = o.n || 8, drop = o.drop || 0.9, room = o.room || 0;
  const chain = pole(0, 0, 0, 0, -drop, 0, 0.010, 0.010, 6);
  g.add(part(tint(chain, 0.26, 0.24, 0.22), P.metal));
  const hub = lathe([[0, -drop], [0.06, -drop], [0.075, -drop - 0.05], [0.05, -drop - 0.12], [0, -drop - 0.12]], 14);
  g.add(part(tint(hub, 0.26, 0.24, 0.22), P.metal));
  const ring = new THREE.TorusGeometry(r, 0.016, 6, 28); ring.rotateX(Math.PI / 2); ring.translate(0, -drop - 0.12, 0);
  g.add(part(tint(metreUV(ring), 0.26, 0.24, 0.22), P.metal));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    g.add(part(tint(pole(x, -drop - 0.12, z, x, -drop - 0.02, z, 0.014, 0.014, 6), 0.26, 0.24, 0.22), P.metal));
    const cup = lathe([[0, 0], [0.045, 0], [0.05, 0.02], [0.02, 0.03], [0, 0.03]], 12);
    cup.translate(x, -drop - 0.12, z);
    g.add(part(tint(cup, 0.85, 0.70, 0.36), P.metal));
    const wax = pole(x, -drop - 0.12, z, x, -drop + 0.02, z, 0.016, 0.014, 8);
    g.add(part(tint(wax, 0.92, 0.88, 0.78), P.ceramic));
    const fl = sph(0.016, 8, 6); fl.scale(0.6, 1.5, 0.6); fl.translate(x, -drop + 0.04, z);
    const fm = part(tint(fl, 1, 0.72, 0.34), P.bulb);
    fm.userData.room = room;
    g.add(fm);
  }
  return g;
}

// A pendant lamp over the island.
export function pendant(P, o = {}) {
  const g = new THREE.Group();
  const drop = o.drop || 0.9, room = o.room || 0;
  const cord = pole(0, 0, 0, 0, -drop, 0, 0.008, 0.008, 6);
  g.add(part(tint(cord, 0.22, 0.20, 0.18), P.metal));
  const dome = lathe([[0.02, 0], [0.16, -0.02], [0.185, -0.12], [0.19, -0.20], [0.175, -0.20], [0.17, -0.12], [0.145, -0.03], [0.02, -0.01]], 20);
  dome.translate(0, -drop, 0);
  const dm = part(tint(dome, 0.90, 0.86, 0.78), P.shade);
  dm.userData.room = room;
  g.add(dm);
  const bulb = sph(0.04, 10, 7); bulb.translate(0, -drop - 0.13, 0);
  const bm = part(tint(bulb, 1, 0.94, 0.82), P.bulb);
  bm.userData.room = room;
  g.add(bm);
  return g;
}

// A candle in a holder.
export function candle(P, o = {}) {
  const g = new THREE.Group();
  const h = o.h || 0.18, room = o.room || 0;
  const holder = lathe([[0, 0], [0.045, 0], [0.048, 0.012], [0.030, 0.03], [0.028, 0.02], [0, 0.02]], 12);
  g.add(part(tint(holder, 0.85, 0.70, 0.36), P.metal));
  const wax = pole(0, 0.018, 0, 0, 0.018 + h, 0, 0.019, 0.017, 10);
  g.add(part(tint(wax, 0.93, 0.89, 0.79), P.ceramic));
  const fl = sph(0.013, 8, 6); fl.scale(0.55, 1.8, 0.55); fl.translate(0, 0.018 + h + 0.016, 0);
  const fm = part(tint(fl, 1, 0.70, 0.32), P.bulb);
  fm.userData.room = room;
  g.add(fm);
  return g;
}

// A small hurricane lantern.
export function lantern(P, o = {}) {
  const g = new THREE.Group();
  const h = o.h || 0.30, room = o.room || 0;
  const base = lathe([[0, 0], [0.085, 0], [0.09, 0.02], [0.07, 0.035], [0.055, 0.04], [0.05, 0.03], [0, 0.02]], 14);
  g.add(part(tint(base, 0.28, 0.26, 0.24), P.metal));
  const glass = lathe([[0.055, 0], [0.058, h * 0.8], [0.05, h]], 12);
  glass.translate(0, 0.035, 0);
  g.add(part(tint(glass, 1, 1, 1), P.glass));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    g.add(part(tint(pole(Math.cos(a) * 0.055, 0.03, Math.sin(a) * 0.055, Math.cos(a) * 0.055, 0.035 + h, Math.sin(a) * 0.055, 0.005, 0.005, 5), 0.28, 0.26, 0.24), P.metal));
  }
  const top = lathe([[0.055, 0], [0.085, 0.02], [0.05, 0.055], [0.02, 0.06], [0.018, 0.05], [0.045, 0.05], [0.075, 0.018], [0.05, 0]], 14);
  top.translate(0, 0.035 + h, 0);
  g.add(part(tint(top, 0.28, 0.26, 0.24), P.metal));
  const ring = new THREE.TorusGeometry(0.022, 0.005, 5, 10); ring.rotateY(Math.PI / 2); ring.translate(0, 0.035 + h + 0.085, 0);
  g.add(part(tint(metreUV(ring), 0.28, 0.26, 0.24), P.metal));
  const fl = sph(0.017, 8, 6); fl.scale(0.7, 1.5, 0.7); fl.translate(0, 0.075, 0);
  const fm = part(tint(fl, 1, 0.70, 0.32), P.bulb);
  fm.userData.room = room;
  g.add(fm);
  return g;
}

// A little teddy bear.
export function teddyBear(P, o = {}) {
  const g = new THREE.Group();
  const s = o.s || 0.30, c = o.color || [0.52, 0.36, 0.20];
  const put = (geo, x, y, z, sc) => { const gg = geo.clone(); if (sc) gg.scale(sc[0], sc[1], sc[2]); gg.translate(x, y, z); g.add(part(tint(gg, c[0], c[1], c[2]), P.fabric)); };
  put(sph(0.11, 10, 8), 0, 0.12, 0, [1, 1.15, 0.85]);
  put(sph(0.075, 10, 8), 0, 0.245, 0.012, [1, 0.95, 0.9]);
  for (const sx of [-1, 1]) {
    put(sph(0.040, 8, 6), sx * 0.062, 0.305, 0, [1, 1, 0.5]);
    put(capsule(0.030, 0.11, 8), sx * 0.105, 0.145, 0.01, [1, 1, 1]);
    put(sph(0.042, 8, 6), sx * 0.062, 0.045, 0.03, [1, 0.9, 1.2]);
    const eye = sph(0.009, 6, 5); eye.translate(sx * 0.028, 0.262, 0.062);
    g.add(part(tint(eye, 0.08, 0.06, 0.05), P.fabric));
  }
  const muzzle = sph(0.040, 8, 6); muzzle.scale(1, 0.8, 0.7); muzzle.translate(0, 0.222, 0.062);
  g.add(part(tint(muzzle, 0.80, 0.70, 0.56), P.fabric));
  const nose = sph(0.014, 6, 5); nose.translate(0, 0.238, 0.082);
  g.add(part(tint(nose, 0.12, 0.09, 0.08), P.fabric));
  g.scale.setScalar(s / 0.30);
  return g;
}

// A coat on a hook: a flattened tube of cloth hanging from its collar, with sleeves, a placket, buttons and patch pockets.
// The origin is the hook, at the back of the collar; the front faces +z; the cloth hangs down to y = -len.
export function coat(P, o = {}) {
  const g = new THREE.Group();
  const len = o.len || 0.95, c = o.color || [0.22, 0.26, 0.30];
  const cloth = P.coatCloth || P.fabric;
  const N = 28, E = 2 / 2.8;                                   // vertices round a ring; the superellipse exponent (a boxy tube)
  const S = [0, 0.035, 0.07, 0.105, 0.16, 0.24, 0.34, 0.46, 0.58, 0.70, 0.82, 0.92, 1.0];   // the rings, from the collar (0) to the hem (1)
  const prof = (s) => [                                       // half width and half depth at s
    s < 0.105 ? lerp(0.062, 0.200, smoothstep(0, 0.105, s)) : lerp(0.200, 0.214, smoothstep(0.105, 1, s)),
    s < 0.105 ? lerp(0.028, 0.056, smoothstep(0, 0.105, s)) : lerp(0.056, 0.072, smoothstep(0.105, 1, s)),
  ];
  const pos = [], col = [], idx = [];
  const ring = (s, k) => {
    const [a, b] = prof(s), f = smoothstep(0.12, 0.62, s);     // the folds deepen towards the hem
    const base = pos.length / 3;
    for (let i = 0; i < N; i++) {
      const t = (i / N) * Math.PI * 2, ct = Math.cos(t), st = Math.sin(t);
      let x = a * Math.sign(ct) * Math.pow(Math.abs(ct), E), z = b * Math.sign(st) * Math.pow(Math.abs(st), E);
      const d = (x - 0.012) / 0.05, w = 1 - Math.exp(-d * d);  // the cloth lies flat along the placket
      x *= 1 + 0.030 * f * Math.sin(3 * t + 0.7);
      z *= 1 + f * w * (st > 0 ? 0.07 : 0.15) * Math.sin(4 * t + 1.9 + 1.5 * s);
      pos.push(x, -s * len, z); col.push(c[0] * k, c[1] * k, c[2] * k);
    }
    return base;
  };
  const rings = S.map((s) => ring(s, 1));
  for (let j = 0; j + 1 < rings.length; j++) {
    const r0 = rings[j], r1 = rings[j + 1];
    for (let i = 0; i < N; i++) {
      const a = r0 + i, b = r0 + (i + 1) % N, c2 = r1 + i, d = r1 + (i + 1) % N;
      idx.push(a, b, c2, b, d, c2);                            // outward winding
    }
  }
  const cap = (s, up) => {                                     // the inside of the collar and of the hem, in the lining's dark
    const base = ring(s, 0.30), cen = pos.length / 3;
    pos.push(0, -s * len, 0); col.push(c[0] * 0.30, c[1] * 0.30, c[2] * 0.30);
    for (let i = 0; i < N; i++) { const a = base + i, b = base + (i + 1) % N; if (up) idx.push(cen, b, a); else idx.push(cen, a, b); }
  };
  cap(0, true); cap(1, false);
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  body.setIndex(idx);
  body.computeVertexNormals();
  g.add(part(metreUV(body), cloth));

  // the collar, and the hood bunched behind it on the winter coats
  const colr = new THREE.TorusGeometry(0.066, 0.023, 8, 20); colr.rotateX(Math.PI / 2); colr.scale(1.18, 1, 0.66); colr.translate(0, -0.012, 0.002);
  g.add(part(tint(metreUV(colr), c[0] * 0.82, c[1] * 0.82, c[2] * 0.82), cloth));
  if (o.hood) {
    const hood = sph(0.105, 14, 10); hood.scale(1.12, 0.95, 0.50); hood.translate(0, -0.085, -0.008);
    g.add(part(tint(hood, c[0] * 0.90, c[1] * 0.90, c[2] * 0.90), cloth));
  }

  // the sleeves: two segments that hang from the shoulder tips, a cuff band at the end
  const ys = -0.105 * len, arm = Math.min(0.57, len + ys - 0.05);
  for (const sx of [-1, 1]) {
    const sh = [sx * 0.168, ys - 0.004, 0.0], el = [sx * 0.222, ys - arm * 0.53, 0.010], cf = [sx * 0.212, ys - arm, 0.022];
    const sl = tube([sh, el, cf], 0.054, 0.044, 10, 10); sl.scale(1, 1, 0.80);
    g.add(part(tint(sl, c[0] * 0.96, c[1] * 0.96, c[2] * 0.96), cloth));
    const cuff = pole(cf[0], cf[1] + 0.045, cf[2], cf[0], cf[1] - 0.004, cf[2], 0.048, 0.047, 10); cuff.scale(1, 1, 0.80);
    g.add(part(tint(cuff, c[0] * 0.80, c[1] * 0.80, c[2] * 0.80), cloth));
  }

  // the placket down the front, a little off centre, with five buttons
  const sTop = 0.115, sBot = 0.955, hP = (sBot - sTop) * len;
  const zTop = prof(sTop)[1] + 0.0045, zBot = prof(sBot)[1] + 0.0045;
  const pl = rbox(0.034, hP, 0.011, 0.004, 1);
  pl.rotateX(-Math.atan2(zBot - zTop, hP));
  pl.translate(0.012, -(sTop + sBot) / 2 * len, (zTop + zBot) / 2);
  g.add(part(tint(pl, c[0] * 0.86, c[1] * 0.86, c[2] * 0.86), cloth));
  const btn = o.button || [0.07, 0.06, 0.05];
  for (let k = 0; k < 5; k++) {
    const s = lerp(0.20, 0.86, k / 4), z = lerp(zTop, zBot, (s - sTop) / (sBot - sTop)) + 0.004;
    const b = sph(0.0105, 8, 6); b.scale(1, 1, 0.55); b.translate(0.012, -s * len, z);
    g.add(part(tint(b, btn[0], btn[1], btn[2]), cloth));
  }

  // two patch pockets with flaps, turned to lie on the cloth
  const sPk = 0.60, [ap, bp] = prof(sPk);
  for (const sx of [-1, 1]) {
    const px = sx * 0.108, zf = bp * Math.pow(1 - Math.pow(Math.abs(px / ap), 2.8), 1 / 2.8);
    g.add(part(tint(rbox(0.098, 0.115, 0.014, 0.005, 1), c[0] * 0.90, c[1] * 0.90, c[2] * 0.90), cloth, px, -sPk * len, zf * 1.03 + 0.003, sx * 0.12));
    g.add(part(tint(rbox(0.104, 0.030, 0.017, 0.005, 1), c[0] * 0.80, c[1] * 0.80, c[2] * 0.80), cloth, px, -sPk * len + 0.058, zf * 1.03 + 0.005, sx * 0.12));
  }
  return g;
}

// A pair of boots.
export function boot(P, o = {}) {
  const g = new THREE.Group();
  const c = o.color || [0.24, 0.20, 0.17];
  const foot = rbox(0.11, 0.07, 0.27, 0.03, 2); foot.translate(0, 0.035, 0.04);
  g.add(part(tint(foot, c[0], c[1], c[2]), P.fabric));
  const shaft = rbox(0.105, 0.20, 0.115, 0.035, 2); shaft.translate(0, 0.155, -0.03);
  g.add(part(tint(shaft, c[0], c[1], c[2]), P.fabric));
  const cuff = new THREE.TorusGeometry(0.058, 0.016, 5, 12); cuff.rotateX(Math.PI / 2); cuff.scale(1, 1, 0.95); cuff.translate(0, 0.25, -0.03);
  g.add(part(tint(metreUV(cuff), c[0] * 1.2, c[1] * 1.2, c[2] * 1.2), P.fabric));
  return g;
}

// The log mantel over the fireplace.
export function mantel(P, o = {}) {
  const g = new THREE.Group();
  const len = o.len || 3.0, r = o.r || 0.14;
  const log = pole(0, 0, -len / 2, 0, 0, len / 2, r, r * 0.97, 12);
  g.add(part(tint(log, 1, 1, 1), P.wood));
  for (const sz of [-1, 1]) {
    const cb = rbox(0.10, 0.26, 0.12, 0.02, 2); cb.translate(0.06, -r - 0.13, sz * (len / 2 - 0.34));
    g.add(part(tint(cb, 0.92, 0.90, 0.86), P.wood));
  }
  return g;
}


// ---------------------------------------------------------------------------------------------
// The stair and the twig railings
// ---------------------------------------------------------------------------------------------

// A flight of stairs: treads, risers and the two stringers.
export function stairFlight(P, o = {}) {
  const g = new THREE.Group();
  const x0 = o.x0, x1 = o.x1, zBot = o.zBottom, zTop = o.zTop;
  const risers = o.risers, tread = o.tread, rise = o.rise, y0 = o.y0;
  const col = (c) => tint(c, 1, 1, 1);
  for (let i = 0; i < risers - 1; i++) {
    const z = zBot - i * tread;
    const y = y0 + (i + 1) * rise;
    const t = rbox(x1 - x0 - 0.04, 0.045, tread, 0.008, 1); t.translate((x0 + x1) / 2, y - 0.022, z - tread / 2);
    g.add(part(col(t), P.wood));
    const r = rbox(x1 - x0 - 0.06, rise - 0.045, 0.028, 0.006); r.translate((x0 + x1) / 2, y - rise / 2 - 0.02, z - 0.012);
    g.add(part(col(r), P.wood));
  }
  // the stringers: a board under the treads on each side
  const len = Math.hypot(zBot - zTop, (risers - 1) * rise);
  for (const x of [x0 + 0.03, x1 - 0.03]) {
    const s = rbox(0.05, 0.30, len, 0.01, 1);
    s.rotateX(Math.atan2((risers - 1) * rise, zBot - zTop));
    s.translate(x, y0 + (risers - 1) * rise / 2 - 0.16, (zBot + zTop) / 2);
    g.add(part(col(s), P.wood));
  }
  return g;
}

// A crooked twig: a bent, tapering branch.
export function twig(P, o = {}) {
  const h = o.h || 0.95, seed = o.seed || 3, r = o.r || 0.022;
  const rr = rng(seed);
  const pts = [];
  const n = 7;
  const lean = rr.range(-0.09, 0.09), lean2 = rr.range(-0.07, 0.07);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([Math.sin(t * 2.4 + seed) * r * 1.6 + lean * t * t * h, t * h, Math.cos(t * 1.7 + seed * 1.3) * r * 1.4 + lean2 * t * t * h]);
  }
  return tube(pts, r, r * 0.62, 16, 6);
}

// A log handrail between two points.
export function handrail(P, o = {}) {
  const a = o.a, b = o.b, r = o.r || 0.055;
  const g = pole(a[0], a[1], a[2], b[0], b[1], b[2], r, r * 0.94, 10);
  return g;
}

// A flat cap board along a run (the board that caps the twig balusters).
export function capBoard(P, o = {}) {
  const a = o.a, b = o.b, w = o.w || 0.13, t = o.t || 0.028;
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz) || 1e-4;
  const geo = rbox(w, t, len, 0.008, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), V3(dx, dy, dz).divideScalar(len));
  geo.applyMatrix4(new THREE.Matrix4().compose(V3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), q, V3(1, 1, 1)));
  return geo;
}

// A run of railing: a log handrail under a flat cap board, with crooked twig balusters in an X.
export function railing(P, o = {}) {
  const g = new THREE.Group();
  const a = o.a, b = o.b;                       // the foot of the run
  const h = o.h || 1.0, bays = o.bays || 4, seed = o.seed || 1;
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz) || 1e-4;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  // the handrail and the cap board follow the top of the run
  const topA = [a[0], a[1] + h, a[2]], topB = [b[0], b[1] + h, b[2]];
  g.add(part(tint(handrail(P, { a: topA, b: topB, r: o.railR || 0.052 }), 1, 1, 1), P.wood));
  g.add(part(tint(capBoard(P, { a: [topA[0], topA[1] + 0.075, topA[2]], b: [topB[0], topB[1] + 0.075, topB[2]], w: o.capW || 0.14, t: 0.026 }), 1, 1, 1), P.wood));
  // a bottom rail
  g.add(part(tint(pole(a[0], a[1] + 0.10, a[2], b[0], b[1] + 0.10, b[2], 0.032, 0.032, 8), 1, 1, 1), P.wood));
  // the X of crooked twigs in every bay
  const rr = rng(seed);
  for (let i = 0; i < bays; i++) {
    const t0 = i / bays, t1 = (i + 1) / bays;
    const p0 = [a[0] + dx * t0, a[1] + dy * t0 + 0.10, a[2] + dz * t0];
    const p1 = [a[0] + dx * t1, a[1] + dy * t1 + 0.10, a[2] + dz * t1];
    const q0 = [p0[0], p0[1] + h - 0.12, p0[2]], q1 = [p1[0], p1[1] + h - 0.12, p1[2]];
    const bow = 0.055;
    const nx = -uz, nz = ux;
    const m0 = [(p0[0] + q1[0]) / 2 + nx * bow, (p0[1] + q1[1]) / 2, (p0[2] + q1[2]) / 2 + nz * bow];
    const m1 = [(q0[0] + p1[0]) / 2 - nx * bow, (q0[1] + p1[1]) / 2, (q0[2] + p1[2]) / 2 - nz * bow];
    const tA = tube([[p0[0], p0[1], p0[2]], [m0[0], m0[1], m0[2]], [q1[0], q1[1], q1[2]]], 0.021, 0.017, 14, 6);
    const tB = tube([[q0[0], q0[1], q0[2]], [m1[0], m1[1], m1[2]], [p1[0], p1[1], p1[2]]], 0.021, 0.017, 14, 6);
    g.add(part(tint(tA, 0.92, 0.88, 0.82), P.wood));
    g.add(part(tint(tB, 0.90, 0.86, 0.80), P.wood));
    void rr;
  }
  // the end posts
  for (const p of [a, b]) {
    g.add(part(tint(pole(p[0], p[1], p[2], p[0], p[1] + h + 0.02, p[2], 0.055, 0.048, 9), 1, 1, 1), P.wood));
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// The dog
// ---------------------------------------------------------------------------------------------

// A tube lofted along a spine with a varying radius (the dog's body).
export function loft(points, radii, radial = 10) {
  const n = points.length;
  const T = [], N = [], B = [];
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a);
    if (t.lengthSq() < 1e-12) t.set(0, 1, 0);
    T.push(t.normalize());
  }
  let nrm = new THREE.Vector3(0, 0, 1);
  if (Math.abs(T[0].dot(nrm)) > 0.9) nrm.set(1, 0, 0);
  nrm = new THREE.Vector3().crossVectors(nrm, T[0]).normalize();
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const v = new THREE.Vector3().crossVectors(T[i - 1], T[i]);
      if (v.lengthSq() > 1e-12) {
        v.normalize();
        const ang = Math.acos(clamp(T[i - 1].dot(T[i]), -1, 1));
        nrm.applyAxisAngle(v, ang);
      }
      nrm.addScaledVector(T[i], -nrm.dot(T[i])).normalize();
    }
    N.push(nrm.clone());
    B.push(new THREE.Vector3().crossVectors(T[i], nrm).normalize());
  }
  const pos = [], idx = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < radial; j++) {
    const a = (j / radial) * TAU;
    const p = points[i].clone().addScaledVector(N[i], Math.cos(a) * radii[i]).addScaledVector(B[i], Math.sin(a) * radii[i]);
    pos.push(p.x, p.y, p.z);
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const j2 = (j + 1) % radial;
    const a = i * radial + j, b = i * radial + j2, c = (i + 1) * radial + j, d = (i + 1) * radial + j2;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return metreUV(g);
}

// The sleeping golden retriever: curled on its side, nose near its tail.
export function dog(P, o = {}) {
  const g = new THREE.Group();
  const s = o.s || 1.0;
  const cx = 0, cy = 0.215, R = 0.225;
  const a0 = 2.35, a1 = -1.25;                  // the arc of the spine (radians)
  const N = 16;
  const pts = [], radii = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const a = lerp(a0, a1, t);
    pts.push(V3(cx + Math.cos(a) * R, cy + Math.sin(a) * R, 0));
    // the chest is deep, the waist narrow, the hips full again
    const k = Math.sin(t * Math.PI);
    radii.push(0.098 + 0.046 * Math.pow(k, 0.7) + 0.012 * Math.sin(t * 9.0));
  }
  const body = loft(pts, radii, 12);
  const pos = body.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const d = Math.hypot(x - cx, y - cy);
    const outer = smoothstep(0.02, 0.13, d - R);         // the back is darker
    const belly = smoothstep(0.02, 0.12, R - d);          // the underside is cream
    let r = lerp(0.86, 0.52, outer), gg = lerp(0.66, 0.36, outer), b = lerp(0.36, 0.16, outer);
    r = lerp(r, 0.95, belly * 0.7); gg = lerp(gg, 0.86, belly * 0.7); b = lerp(b, 0.70, belly * 0.7);
    col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = b;
  }
  body.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.add(part(body, P.fur));

  // the head: a skull, a short muzzle, two floppy ears
  const hx = cx + Math.cos(a0) * R, hy = cy + Math.sin(a0) * R;
  const dir = V3(Math.cos(a0 + 1.2), Math.sin(a0 + 1.2), 0).normalize();
  const skull = sph(0.098, 12, 9); skull.translate(hx, hy, 0);
  g.add(part(tint(skull, 0.84, 0.64, 0.34), P.fur));
  const muzzle = loft([V3(hx, hy, 0), V3(hx + dir.x * 0.07, hy + dir.y * 0.07, 0), V3(hx + dir.x * 0.135, hy + dir.y * 0.135, 0)], [0.070, 0.058, 0.044], 10);
  g.add(part(tint(muzzle, 0.86, 0.68, 0.40), P.fur));
  const nose = sph(0.026, 8, 6); nose.translate(hx + dir.x * 0.145, hy + dir.y * 0.145, 0);
  g.add(part(tint(nose, 0.12, 0.10, 0.09), P.fur));
  for (const sz of [-1, 1]) {
    const ear = puff(0.075, 0.125, 0.035, 0.02, 2);
    ear.rotateZ(0.5); ear.rotateY(sz * 0.5);
    ear.translate(hx - dir.x * 0.03 + 0.03 * sz, hy - 0.02, sz * 0.072);
    g.add(part(tint(ear, 0.62, 0.44, 0.22), P.fur));
  }
  // the tucked front legs
  for (const sz of [-1, 1]) {
    const leg = loft([V3(hx - dir.x * 0.06, hy - 0.05, sz * 0.05), V3(hx - dir.x * 0.13, hy - 0.11, sz * 0.085), V3(hx - dir.x * 0.17, hy - 0.135, sz * 0.04)], [0.045, 0.038, 0.030], 8);
    g.add(part(tint(leg, 0.92, 0.78, 0.52), P.fur));
  }
  // the feathered tail, curling round to the nose
  const tp = [];
  for (let i = 0; i <= 9; i++) {
    const t = i / 9;
    const a = lerp(a1, a1 - 1.5, t);
    const rr = R * (1 - t * 0.55);
    tp.push(V3(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr - 0.01, -0.02 + Math.sin(t * 3.1) * 0.03));
  }
  const tail = loft(tp, [0.050, 0.058, 0.062, 0.060, 0.055, 0.048, 0.040, 0.032, 0.024, 0.014], 9);
  g.add(part(tint(tail, 0.88, 0.70, 0.38), P.fur));
  g.scale.setScalar(s);
  g.rotation.y = o.ry || 0;
  return g;
}

// A soft contact shadow decal on the floor.
export function contactShadow(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 1, d = o.d || 1;
  const geo = new THREE.PlaneGeometry(w, d); geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, P.shadow);
  m.renderOrder = 2;
  g.add(m);
  return g;
}

// ---------------------------------------------------------------------------------------------
// The public table
// ---------------------------------------------------------------------------------------------

// An ottoman: a soft pad on four turned legs.
export function ottoman(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.58, d = o.d || 0.48, h = o.h || 0.40;
  const c = o.color || [0.24, 0.30, 0.22];
  const pad = puff(w, 0.17, d, 0.035, 3); pad.translate(0, h - 0.085, 0);
  g.add(part(tint(pad, c[0], c[1], c[2]), P.fabric));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(part(pole(sx * (w / 2 - 0.07), 0, sz * (d / 2 - 0.07), sx * (w / 2 - 0.06), h - 0.14, sz * (d / 2 - 0.06), 0.022, 0.017, 7), P.wood));
  }
  return g;
}

// A book left open on a table.
export function openBook(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.30, d = o.d || 0.22, th = o.th || 0.022;
  for (const sx of [-1, 1]) {
    const p = rbox(w / 2 - 0.004, th, d, 0.003);
    p.rotateZ(sx * 0.07);
    p.translate(sx * (w / 4), th / 2, 0);
    g.add(part(tint(p, 0.88, 0.86, 0.80), P.paper));
  }
  const spine = rbox(0.02, th * 0.9, d, 0.004); spine.translate(0, th * 0.45, 0);
  g.add(part(tint(spine, 0.72, 0.24, 0.20), P.book));
  return g;
}

// Wrap a single geometry in a group (so it can be placed like the other pieces).
export function piece(geo, mat) {
  const g = new THREE.Group();
  g.add(part(geo, mat));
  return g;
}

// A plank door leaf: the hinge is at the origin and the leaf runs along +x.
export function doorLeaf(P, o = {}) {
  const g = new THREE.Group();
  const w = o.w || 0.9, h = o.h || 2.03, t = o.t || 0.045, n = o.boards || 5;
  const bw = (w - 0.02) / n;
  for (let i = 0; i < n; i++) {
    const b = plank(w / n - 0.004, h, t, 40 + i);
    b.rotateX(Math.PI / 2);
    b.translate(i * bw + bw / 2 + 0.01, h / 2, 0);
    g.add(part(tint(b, 1, 1, 1), P.wood));
  }
  for (const y of [h * 0.18, h * 0.82]) {
    const r = rbox(w - 0.06, 0.13, 0.022, 0.006); r.translate(w / 2, y, -t / 2 - 0.011);
    g.add(part(tint(r, 0.92, 0.90, 0.86), P.wood));
  }
  const knob = sph(0.032, 10, 7); knob.scale(1, 1, 0.7); knob.translate(w - 0.10, h * 0.46, t / 2 + 0.022);
  g.add(part(tint(knob, 0.86, 0.70, 0.36), P.metal));
  const plate = rbox(0.05, 0.16, 0.008, 0.003); plate.translate(w - 0.10, h * 0.46, t / 2 + 0.004);
  g.add(part(tint(plate, 0.86, 0.70, 0.36), P.metal));
  for (const y of [h * 0.15, h * 0.85]) {
    const hg = new THREE.CylinderGeometry(0.017, 0.017, 0.09, 8); hg.translate(0.006, y, 0);
    g.add(part(tint(metreUV(hg), 0.60, 0.58, 0.55), P.metal));
  }
  return g;
}

export const models = {
  // helpers
  rbox, chamfer, plank, pole, tube, lathe, loft, capsule, sph, tint, shade, smoothNormals, metreUV, prep, puff, tufted,
  // seating
  chesterfield, wingChair, rocker, chair, stool,
  // tables and storage
  logTable, bench, coffeeTable, sideTable, nightstand, dresser, desk, bookcase, books,
  // kitchen
  cabinetRun, island, copperHood, fridge,
  // bathroom
  vesselSink, vanity, mirror, sconce, tub, shower, toilet, towels, plant,
  // loft
  bed, bunkBed,
  // soft goods
  rug, blanket, pillow, duvet, quilt,
  // props
  wickerBasket, basketLogs, mug, tableLamp, floorLamp, chandelier, pendant, candle, lantern,
  teddyBear, coat, boot, mantel,
  // structure
  stairFlight, twig, handrail, capBoard, railing,
  // the dog and the shadows
  dog, contactShadow, doorLeaf, ottoman, openBook, piece,
};
