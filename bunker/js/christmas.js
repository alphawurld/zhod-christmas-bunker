// christmas.js — the Christmas decorations: the string lights along the eaves and the rails, the snowman, the garland,
// the wreaths, the luminarias, the sled, the two Christmas trees and the stockings on the mantel.
//
// The rules this file follows:
//   * Everything Christmas exists only while climate.christmas is true (days 330..5) and comes and goes with a short
//     smooth transition: every vertex carries an anchor (aPivot) and shrinks toward it, so nothing ever pops.
//   * The outdoor tree sways in the shared wind field with the same rule trees.js uses: the drag on the crown is
//     proportional to u|u| and every point of the tree moves by (y/h)^2 of the top's displacement.
//   * Only two real lights are registered (the outdoor tree and the indoor tree). Everything else is emissive: an
//     over-lit interior is a failure.
//   * Deterministic: a seeded rng from util.js, never Math.random and never Date.now.
//   * Every integrator is guarded against NaN, and Q.low cuts the counts and the segments.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G, U, Q, INDOOR_GAIN } from './globals.js';
import { register } from './registry.js';
import { lights } from './lights.js';
import { addCyl, addBox, colliders } from './colliders.js';
import { surface, surfaceDepth } from './surface.js';
import { textures } from './textures.js';
import { pathX } from './heightfield.js';
import { groundAt } from './terrain.js';
import { rng, hash2i, clamp, lerp, smoothstep, damp, TAU, fbm3 } from './util.js';
import { FLOOR, GROUND, HX, HZ, EAVE, RIDGE, PITCH, ROOF, RAILS, RAIL, STEPS, LEANTO, WINDOWS, SIDE_DOOR, FIREPLACE, PROPS } from './layout.js';
import { rbox, plank, pole, lathe, sph, metreUV } from './models.js';
import { heightFieldTextures, tileFbm, drawTexture, radialTexture } from './proc.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const TAN_P = Math.tan(PITCH);
const ROOF_X = HX + ROOF.over;                        // 7.5: the eave edge
const ROOF_Z = HZ + ROOF.rake;                        // 6.05: the rake overhang
const roofTopY = (x) => RIDGE - Math.abs(x) * TAN_P;
const EAVE_Y = roofTopY(ROOF_X) - 0.13;               // 8.05: the eave line the string lights follow
const RAIL_TOP = FLOOR + RAIL.h;                     // 4.2: the top of the railing cap board
const LEANTO_EDGE_Y = LEANTO.edgeY - 0.12;           // 5.48: the outer edge of the lean-to roof
const MANTEL_X = -5.72;                              // the front edge of the log mantel
const DOOR_BASE = Math.PI / 2;                        // the side door's angle when it is shut

// ---- the uniforms the patched materials share -------------------------------------------------------
const UX = { value: 1 };                  // uXmas: the Christmas transition, 0..1
const UY = { value: new THREE.Vector2() };// uSway: the outdoor tree's top displacement (x,z)
const UG = { value: 0 };                  // uSnowDrop: how far the snow level moved since the build
const UD = { value: 0 };                  // uDoorRot: the side door's angle beyond its shut position
const UH = { value: new THREE.Vector3(SIDE_DOOR.face, 0, SIDE_DOOR.z0 + SIDE_DOOR.jamb + 0.004) };   // uHinge: the door's hinge line
const UB = { value: 0 };                  // uBulb: how strongly the bulbs burn (the dusk factor)
const UGL = { value: 0 };                 // uGlowLevel: the paper and the star

// The vertex hook every Christmas piece shares:
//   * the tree sways: every point moves by (y/h)^2 of the top's displacement (aMod.x),
//   * the piece rides the snow level (aMod.y),
//   * the door wreath swings with the door (aMod.z),
//   * and the piece shrinks toward its own anchor as the season turns (aPivot).
const MAIN_PARS = `
attribute vec3 aPivot;
attribute vec4 aMod;
varying float vGlow;
uniform float uXmas;
uniform vec2 uSway;
uniform float uSnowDrop;
uniform float uDoorRot;
uniform vec3 uHinge;
`;
const MAIN_HOOK = `
vGlow = aMod.w;
sWP.xz += uSway * aMod.x;
sWP.y += uSnowDrop * aMod.y;
if (aMod.z > 0.5) {
  vec3 hp = sWP.xyz - uHinge;
  float cr = cos(uDoorRot), sr = sin(uDoorRot);
  sWP.x = uHinge.x + hp.x * cr + hp.z * sr;
  sWP.z = uHinge.z - hp.x * sr + hp.z * cr;
}
sWP.xyz = mix((modelMatrix * vec4(aPivot, 1.0)).xyz, sWP.xyz, uXmas);
`;
const MAIN_UNIFORMS = { uXmas: UX, uSway: UY, uSnowDrop: UG, uDoorRot: UD, uHinge: UH };

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

// Strip a geometry to position/normal/uv/colour, then add the anchor and the modifier attributes.
function prep(g, pivot, mod) {
  if (!g || !g.attributes || !g.attributes.position) return null;
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') geo.deleteAttribute(k);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) metreUV(geo);
  if (!geo.attributes.color) {
    const c = new Float32Array(geo.attributes.position.count * 3); c.fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  geo.clearGroups();
  const n = geo.attributes.position.count;
  const piv = new Float32Array(n * 3), md = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    piv[i * 3] = pivot[0]; piv[i * 3 + 1] = pivot[1]; piv[i * 3 + 2] = pivot[2];
    md[i * 4] = mod[0]; md[i * 4 + 1] = mod[1]; md[i * 4 + 2] = mod[2]; md[i * 4 + 3] = mod[3];
  }
  geo.setAttribute('aPivot', new THREE.BufferAttribute(piv, 3));
  geo.setAttribute('aMod', new THREE.BufferAttribute(md, 4));
  return geo;
}

// Give a geometry a flat colour (so one material can serve many colours).
function tint(g, r, gg, b) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gg; c[i * 3 + 2] = b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

// Move a geometry into place: yaw first, then translate.
function place(g, x, y, z, ry = 0, rx = 0, rz = 0) {
  const m = new THREE.Matrix4().makeRotationY(ry);
  if (rx) m.multiply(new THREE.Matrix4().makeRotationX(rx));
  if (rz) m.multiply(new THREE.Matrix4().makeRotationZ(rz));
  m.setPosition(x, y, z);
  g.applyMatrix4(m);
  return g;
}

// Merge a list of prepared geometries into one.
function mergeGeos(list, pivot, mod) {
  const prepared = [];
  for (const g of list) { const p = prep(g, pivot, mod); if (p) prepared.push(p); }
  if (!prepared.length) return null;
  if (prepared.length === 1) return prepared[0];
  const out = mergeGeometries(prepared, false);
  prepared.forEach((g) => g.dispose());
  return out;
}

// A swept tube along a polyline whose radius may vary: the light wire, the garland, the scarf, the bows.
function sweepTube(pts, rfn, radial = 6) {
  const n = pts.length;
  const cols = radial + 1;
  const pos = new Float32Array(n * cols * 3), uv = new Float32Array(n * cols * 2);
  const t = new THREE.Vector3(), nv = new THREE.Vector3(), bv = new THREE.Vector3(), up = V3(0, 1, 0);
  let vi = 0, ui = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    nv.crossVectors(up, t);
    if (nv.lengthSq() < 1e-8) nv.set(1, 0, 0);
    nv.normalize();
    bv.crossVectors(t, nv).normalize();
    const r = rfn(i / (n - 1), i);
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU, cs = Math.cos(a), sn = Math.sin(a);
      pos[vi++] = p.x + (nv.x * cs + bv.x * sn) * r;
      pos[vi++] = p.y + (nv.y * cs + bv.y * sn) * r;
      pos[vi++] = p.z + (nv.z * cs + bv.z * sn) * r;
      uv[ui++] = j / radial * 0.25; uv[ui++] = i * 0.25;
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * cols + j, b = (i + 1) * cols + j, c = (i + 1) * cols + j + 1, d = i * cols + j + 1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A flat board swept along a path in the y-z plane (the sled's runners).
function sweepFlat(pts, halfW, halfT) {
  const n = pts.length, cols = 4;
  const pos = new Float32Array(n * cols * 3), uv = new Float32Array(n * cols * 2);
  const t = new THREE.Vector3();
  let vi = 0, ui = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    const nx = 0, ny = t.z, nz = -t.y;
    const l = Math.hypot(ny, nz) || 1;
    const uy = ny / l, uz = nz / l;
    const corners = [[-halfW, -halfT], [halfW, -halfT], [halfW, halfT], [-halfW, halfT]];
    for (const c of corners) {
      pos[vi++] = p.x + c[0];
      pos[vi++] = p.y + uy * c[1];
      pos[vi++] = p.z + uz * c[1];
      uv[ui++] = c[0] + halfW; uv[ui++] = i * 0.25;
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < 4; j++) {
    const j1 = (j + 1) % 4;
    const a = i * cols + j, b = (i + 1) * cols + j, c = (i + 1) * cols + j1, d = i * cols + j1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// One whorl of a fir: a ring of drooping branches with scalloped, pointed edges (never a flat card).
function firSkirt(r0, droop, lobes, seed) {
  const r = rng(seed);
  const n = lobes * (Q.low ? 3 : 4);
  const pos = [], uvs = [], idx = [];
  const phase = r() * TAU;
  const edgeR = [], edgeY = [];
  for (let i = 0; i < n; i++) {
    const per = Q.low ? 3 : 4;
    const lobe = Math.floor(i / per), f = (i % per) / per;
    const bump = Math.pow(Math.sin(f * Math.PI), 0.5);
    const wob = 0.90 + 0.20 * hash2i(lobe, seed);
    edgeR.push(r0 * (0.74 + 0.26 * bump) * wob);
    edgeY.push(-droop * (0.30 + 0.70 * bump) * (0.75 + 0.5 * hash2i(lobe + 7, seed)));
  }
  const rings = [[0.06, 0.0], [0.44, 0.32], [0.78, 0.72]];
  for (let ri = 0; ri < rings.length; ri++) {
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + phase;
      const last = ri === rings.length - 1;
      const rr = last ? edgeR[i] : r0 * rings[ri][0] * (0.92 + 0.16 * Math.sin(a * 5 + phase * 3));
      const yy = last ? edgeY[i] : -droop * rings[ri][1];
      pos.push(Math.cos(a) * rr, yy, Math.sin(a) * rr);
      uvs.push(a * r0 * 0.6, rr);
    }
  }
  for (let ri = 0; ri < rings.length - 1; ri++) for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    const a = ri * n + i, b = ri * n + i2, c = (ri + 1) * n + i2, d = (ri + 1) * n + i;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// One fir spray: a flat, drooping branch with a scalloped edge and a shallow keel (never a flat card).
function firSpray(len, wid, droop, curl, seed) {
  const r = rng(seed);
  const nSeg = Q.low ? 4 : 6, nCol = 3;
  const pos = [], uvs = [], idx = [];
  const phase = r() * TAU, scal = 5 + Math.floor(r() * 3);
  for (let i = 0; i <= nSeg; i++) {
    const t = i / nSeg;
    let w = wid * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.55) * (1 - 0.25 * t);
    w *= 1 + 0.14 * Math.sin(t * scal * TAU + phase);
    const x = t * len;
    const y = -droop * t * t + curl * t * t * t;
    for (let j = 0; j < nCol; j++) {
      const u = j / (nCol - 1) * 2 - 1;
      pos.push(x, y - Math.abs(u) * 0.10 * w - 0.02 * w * u * u, u * w * 0.5);
      uvs.push(t * len, (u + 1) * 0.5 * wid);
    }
  }
  for (let i = 0; i < nSeg; i++) for (let j = 0; j < nCol - 1; j++) {
    const a = i * nCol + j, b = (i + 1) * nCol + j, c = (i + 1) * nCol + j + 1, d = i * nCol + j + 1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A five-pointed star, extruded and bevelled.
function starGeo(rOut, rIn, thick) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? rIn : rOut;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelSize: thick * 0.3, bevelThickness: thick * 0.28, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -thick / 2);
  return metreUV(g);
}

// ---------------------------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------------------------

export const christmas = {
  ready: false,
  xmas: 1,          // the Christmas transition, 0..1
  glow: 0,          // how strongly the string lights burn (the dusk factor)
  bulbs: 0,         // how many bulbs there are
  treeSway: 0,      // the outdoor tree's top displacement (m)
  hatFall: 0,       // 0: the hat is on the head, 1: it lies in the snow
  snowAmt: 0,       // the snowman's presence
  slump: 0,         // the snowman's slump in a thaw
  treeSpot: null,   // where the indoor tree actually stands
};

const M = {};
const meshes = [];
const buckets = {};
const rnd = rng(20251224);
let bulbMesh = null, bulbCol = null, bulbMod = null, bulbList = null;
let doorGroup = null;
const anchors = [];
let snowGroup = null, snowHat = null;
let treeLight = null, treeInLight = null;
let lastDay = -1, lastHour = -1;
let snowBuild = 0;

function bucket(n) { if (!buckets[n]) buckets[n] = []; return buckets[n]; }

// ---------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------

function buildMaterials() {
  // A scan material with this module's own vertex hooks. The id must be unique: the surface patch keys its shader
  // program on it, and every different hook set needs its own program.
  const scan = (name, opts) => {
    const { id, vertexPars, vertexHook, fragPars, fragEnd, emissiveHook, colorHook, uniforms, ...matOpts } = opts;
    const m = textures.material(name, matOpts);
    surface(m, {
      id, indoor: !!matOpts.indoor, snow: matOpts.snow ?? 1, wet: matOpts.wet ?? 1, frost: matOpts.frost ?? 1,
      vertexPars, vertexHook, fragPars, fragEnd, emissiveHook, colorHook, uniforms,
    });
    return m;
  };
  const main = { vertexPars: MAIN_PARS, vertexHook: MAIN_HOOK, uniforms: MAIN_UNIFORMS };

  // The fir: needles drawn in code as a tileable height field, so the branches, the garland and the wreaths all
  // carry a real texture instead of a flat green card.
  const needle = heightFieldTextures(Q.low ? 128 : 256,
    (u, v) => {
      let a = 0;
      for (let k = 0; k < 3; k++) {
        const p = u * 7 + v * 2.6 + k * 0.41;
        const f = Math.abs(p - Math.round(p)) * 2;
        a = Math.max(a, Math.exp(-f * f * 12));
      }
      return 0.30 + 0.70 * a * (0.55 + 0.45 * tileFbm(u, v, 8, 3, 17));
    },
    (u, v, h) => {
      const g = 96 + 96 * h + 26 * tileFbm(u, v, 4, 2, 5);
      return [g * 0.60, g, g * 0.50];
    }, { bump: 2.4, seed: 3 });

  needle.map.repeat.set(4, 4); needle.normalMap.repeat.set(4, 4);
  M.firOut = scan('floor', {
    id: 'xmas-fir-out', repeat: 1.6, snow: 0.22, wet: 0.6, frost: 0.3, vertexColors: true, side: THREE.DoubleSide,
    color: 0xffffff, roughness: 0.92, ...main,
  });
  M.firOut.map = needle.map; M.firOut.normalMap = needle.normalMap; M.firOut.needsUpdate = true;

  M.firIn = scan('floor', {
    id: 'xmas-fir-in', repeat: 1.6, indoor: true, vertexColors: true, side: THREE.DoubleSide,
    color: 0xffffff, roughness: 0.92, ...main,
  });
  M.firIn.map = needle.map; M.firIn.normalMap = needle.normalMap; M.firIn.needsUpdate = true;

  M.woodOut = scan('floor', { id: 'xmas-wood-out', repeat: 1.4, snow: 0.9, wet: 0.8, frost: 0.5, vertexColors: true, ...main });
  M.woodIn = scan('floor', { id: 'xmas-wood-in', repeat: 1.4, indoor: true, vertexColors: true, ...main });

  // The cloth: a knitted weave drawn in code, tinted per piece.
  const knit = drawTexture(128, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = Math.sin((x * 0.9 + (y & 3) * 0.5) * 1.05) * 0.5 + 0.5;
      const n = tileFbm(x / w, y / h, 6, 3, 23);
      const c = 206 + 40 * v * (0.6 + 0.4 * n);
      img.data[i] = c; img.data[i + 1] = c * 0.985; img.data[i + 2] = c * 0.96; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, { repeat: 3 });

  M.clothOut = scan('floor', { id: 'xmas-cloth-out', repeat: 0.30, snow: 0.85, wet: 0.8, frost: 0.6, vertexColors: true, ...main });
  M.clothOut.map = knit; M.clothOut.normalMap = null; M.clothOut.needsUpdate = true;
  M.clothIn = scan('floor', { id: 'xmas-cloth-in', repeat: 0.30, indoor: true, vertexColors: true, ...main });
  M.clothIn.map = knit; M.clothIn.normalMap = null; M.clothIn.needsUpdate = true;

  // The snowman's snow: packed, never a flat white ball.
  M.snow = scan('floor', { id: 'xmas-snow', repeat: 0.9, snow: 0.25, wet: 0.55, frost: 0.3, vertexColors: true });
  M.snow.map = null; M.snow.normalMap = null; M.snow.needsUpdate = true;

  // The coal, the hat and the twigs: dark and matte.
  M.snowDark = scan('floor', { id: 'xmas-dark', repeat: 0.5, snow: 0.4, wet: 0.6, frost: 0.4, vertexColors: true });
  M.snowDark.map = null; M.snowDark.normalMap = null; M.snowDark.needsUpdate = true;

  // The scarf.
  M.snowScarf = scan('floor', { id: 'xmas-scarf', repeat: 0.30, snow: 0.8, wet: 0.8, frost: 0.6, vertexColors: true });
  M.snowScarf.map = knit; M.snowScarf.normalMap = null; M.snowScarf.needsUpdate = true;

  // The bulbs: a glass envelope with a coloured emissive core. Never a white block.
  M.bulb = scan('floor', {
    id: 'xmas-bulb', repeat: 0.3, snow: 0.6, wet: 0.5, frost: 0.3, roughness: 0.30, metalness: 0,
    vertexPars: 'attribute vec4 aBulb; attribute vec4 aMod; varying vec3 vCol; varying float vTw; varying float vIn; uniform float uBulb; uniform float uXmas; uniform vec2 uSway;',
    vertexHook: `
vCol = aBulb.rgb;
vIn = aMod.y;                    // 1 on the indoor tree: its bulbs burn as bright in absolute terms as the lamps (globals.js)
vTw = mix(1.0, 0.68 + 0.48 * sin(uTime * 2.3 + aMod.w * 6.2832), aBulb.w);
vec3 bctr = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
float bk = mix(1.0, uXmas, aBulb.w);
sWP.xz += uSway * aMod.x;
sWP.xyz = mix(bctr, sWP.xyz, bk);
`,
    fragPars: 'varying vec3 vCol; varying float vTw; varying float vIn; uniform float uBulb;',
    colorHook: 'diffuseColor.rgb = vCol * 0.20;',
    emissiveHook: 'totalEmissiveRadiance = vCol * uBulb * vTw * 1.25 * mix(1.0, ' + INDOOR_GAIN.toFixed(1) + ', vIn);',
    uniforms: { uBulb: UB, uXmas: UX, uSway: UY },
  });
  M.bulb.map = null; M.bulb.normalMap = null; M.bulb.needsUpdate = true;

  // The wire: dark, thin, almost invisible by day.
  M.wire = scan('floor', { id: 'xmas-wire', repeat: 0.4, snow: 0.5, wet: 0.6, frost: 0.3, roughness: 0.55, metalness: 0.25 });
  M.wire.map = null; M.wire.normalMap = null; M.wire.color.setRGB(0.030, 0.034, 0.038); M.wire.needsUpdate = true;      // the scan's colour would make it a white line

  // The paper bags of the luminarias and the star on the tree: emissive, but limited.
  // The glow takes the piece's own colour, not the colour the weather has washed over it.
  M.glow = scan('floor', {
    id: 'xmas-glow', repeat: 0.5, snow: 0.35, wet: 0.5, frost: 0.2, vertexColors: true, roughness: 0.85,
    vertexPars: MAIN_PARS + '\nvarying vec3 vTint;',
    vertexHook: 'vTint = color;\n' + MAIN_HOOK,
    fragPars: 'varying float vGlow; varying vec3 vTint; uniform float uGlowLevel;',
    emissiveHook: 'totalEmissiveRadiance = vTint * uGlowLevel * (1.25 + 1.25 * vGlow);',
    uniforms: Object.assign({}, MAIN_UNIFORMS, { uGlowLevel: UGL }),
  });
  M.glow.map = null; M.glow.normalMap = null; M.glow.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------
// The string lights: the eave lines and the deck rails
// ---------------------------------------------------------------------------------------------

// The lines the string lights follow: the eaves, the gable rakes and the lean-to edge, then the railing cap lines.
// The wires sit just outside the timber they are fixed to, so they read as strung along the building.
const RAIL_OUT = [[0, 1], [0, 1], [-1, 0], [0, -1], [1, 0], [0, -1]];

function lightRuns() {
  const runs = [];
  for (const s of [-1, 1]) {
    runs.push([V3(s * (ROOF_X + 0.08), EAVE_Y, -ROOF_Z), V3(s * (ROOF_X + 0.08), EAVE_Y, ROOF_Z)]);
    for (const gz of [-1, 1]) runs.push([V3(s * (ROOF_X + 0.08), EAVE_Y, gz * (ROOF_Z + 0.01)), V3(0, RIDGE - 0.13, gz * (ROOF_Z + 0.01))]);
  }
  runs.push([V3(LEANTO.x1 + 0.08, LEANTO_EDGE_Y, LEANTO.z0), V3(LEANTO.x1 + 0.08, LEANTO_EDGE_Y, LEANTO.z1)]);
  for (let i = 0; i < RAILS.length; i++) {
    const r = RAILS[i], o = RAIL_OUT[i] || [0, 1];
    runs.push([V3(r[0] + o[0] * 0.16, RAIL_TOP - 0.08, r[1] + o[1] * 0.16), V3(r[2] + o[0] * 0.16, RAIL_TOP - 0.08, r[3] + o[1] * 0.16)]);
  }
  for (const sx of [STEPS.x0 - 0.16, STEPS.x1 + 0.16]) {
    const o = sx < 0 ? -0.12 : 0.12;
    runs.push([V3(sx + o, RAIL_TOP, STEPS.z0 - 0.1), V3(sx + o, GROUND + 0.95, STEPS.z1 + 0.05)]);
  }
  return runs;
}

// The wire between the fixing points sags like a catenary; the bulbs hang from it.
function catenary(a, b, span, sag) {
  const len = a.distanceTo(b);
  const n = Math.max(2, Math.round(len / span));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = a.clone().lerp(b, t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  return pts;
}

function collectStringLights() {
  const spacing = Q.low ? 0.95 : 0.46;
  const sag = Q.low ? 0.10 : 0.13;
  const runs = lightRuns();
  const bulbs = [];
  for (const run of runs) {
    const a = run[0], b = run[1];
    const len = a.distanceTo(b);
    const span = Math.max(1.6, Math.min(3.2, len / 3));
    const pts = catenary(a, b, span, sag);
    const segs = Math.max(2, Math.round(len / span));
    const segLen = len / segs;
    // one tube per run: a single polyline through all the runs strung a wire from the end of each run to the start of the next
    bucket('wire').push(prep(sweepTube(pts, () => 0.011, Q.low ? 4 : 5), [0, 0, 0], [0, 0, 0, 0]));
    const n = Math.max(2, Math.floor(len / spacing));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = a.clone().lerp(b, t);
      // the same parabola the wire hangs in, so every bulb hangs exactly on the wire
      const u = ((t * len) % segLen) / segLen;
      p.y -= sag * 4 * u * (1 - u);
      bulbs.push({ p, xmas: 0 });
    }
  }

  bulbList = bulbs;
  christmas.bulbs = bulbs.length;
}

// ---------------------------------------------------------------------------------------------
// The snowman
// ---------------------------------------------------------------------------------------------

function buildSnowman() {
  const P = PROPS.snowman;
  const gy = groundAt(P.x, P.z, G.climate.snow / 100);
  const grp = new THREE.Group();
  grp.name = 'christmas.snowman';
  grp.position.set(P.x, gy, P.z);
  grp.rotation.y = 0.40;                       // it faces the porch and the lake
  G.scene.add(grp);

  // The body: one lumpy lathe with three lobes (never three plain spheres), packed by hand.
  const profile = [
    [0.46, 0.00], [0.53, 0.05], [0.56, 0.15], [0.52, 0.31], [0.43, 0.46], [0.40, 0.55],
    [0.47, 0.63], [0.52, 0.77], [0.48, 0.90], [0.38, 0.99], [0.36, 1.05],
    [0.44, 1.13], [0.46, 1.25], [0.42, 1.36], [0.34, 1.46], [0.22, 1.54], [0.08, 1.59], [0.002, 1.61],
  ];
  const body = lathe(profile, Q.low ? 14 : 24);
  {
    const p = body.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = fbm3(x * 3.1 + 4.2, y * 3.4, z * 3.1 - 1.7, 3) * 0.055 + fbm3(x * 9, y * 9, z * 9, 2) * 0.018;
      const l = Math.hypot(x, z) || 1;
      p.setXYZ(i, x + (x / l) * k, y + k * 0.4, z + (z / l) * k);
    }
    body.computeVertexNormals();
  }
  const bodyMesh = new THREE.Mesh(prep(tint(body, 1, 1, 1), [0, 0, 0], [0, 0, 0, 0]), M.snow);
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  grp.add(bodyMesh); meshes.push(bodyMesh);

  // The coal eyes and buttons, the carrot nose and the twig arms.
  const dark = [];
  const coal = (x, y, z, r) => { const g = sph(r, Q.low ? 6 : 10, Q.low ? 4 : 7); g.translate(x, y, z); dark.push(tint(g, 0.055, 0.055, 0.06)); };
  coal(-0.13, 1.38, 0.40, 0.048);
  coal(0.13, 1.38, 0.40, 0.048);
  coal(0, 0.72, 0.50, 0.052);
  coal(0, 0.88, 0.47, 0.050);
  coal(0, 1.03, 0.41, 0.046);
  {
    const pts = [V3(0, 1.320, 0.36), V3(0, 1.310, 0.50), V3(0.008, 1.288, 0.66), V3(0.018, 1.252, 0.78)];
    dark.push(tint(sweepTube(pts, (t) => 0.075 * (1 - t) * (1 - t * 0.30) + 0.006, Q.low ? 7 : 9), 0.95, 0.44, 0.08));
  }
  for (const s of [-1, 1]) {
    const pts = [V3(s * 0.36, 0.86, 0.02), V3(s * 0.62, 0.94, 0.05), V3(s * 0.82, 1.03, 0.08), V3(s * 0.98, 1.07, 0.10)];
    dark.push(tint(sweepTube(pts, (t) => 0.040 * (1 - 0.50 * t), Q.low ? 5 : 6), 0.40, 0.28, 0.17));
    for (let k = 0; k < 3; k++) {
      const base = pts[3].clone();
      const tip = base.clone().add(V3(s * (0.10 + 0.05 * k), 0.15 + 0.04 * k, 0.02 * (k - 1)));
      dark.push(tint(sweepTube([base, base.clone().lerp(tip, 0.5), tip], (t) => 0.020 * (1 - 0.65 * t), 4), 0.40, 0.28, 0.17));
    }
  }
  const darkMesh = new THREE.Mesh(mergeGeos(dark, [0, 0, 0], [0, 0, 0, 0]), M.snowDark);
  darkMesh.castShadow = true; darkMesh.receiveShadow = true;
  grp.add(darkMesh); meshes.push(darkMesh);

  // The scarf: a knitted ring round the neck with two ends hanging down the front.
  {
    const ring = [];
    const n = Q.low ? 14 : 20;
    for (let i = 0; i <= n; i++) {
      const a = i / n * TAU;
      const r = 0.425 + Math.sin(a * 5) * 0.014;
      ring.push(V3(Math.cos(a) * r, 0.98 + Math.sin(a * 3) * 0.014, Math.sin(a) * r));
    }
    const sc = [tint(sweepTube(ring, (t) => 0.100 + 0.016 * Math.sin(t * 21), Q.low ? 5 : 7), 0.74, 0.12, 0.12)];
    sc.push(tint(sweepTube([V3(0.16, 1.00, 0.32), V3(0.19, 0.86, 0.38), V3(0.21, 0.70, 0.42), V3(0.22, 0.60, 0.43)], (t) => 0.058 - 0.016 * t, 6), 0.74, 0.12, 0.12));
    sc.push(tint(sweepTube([V3(-0.10, 1.00, 0.35), V3(-0.14, 0.88, 0.41), V3(-0.17, 0.76, 0.44)], (t) => 0.055 - 0.014 * t, 6), 0.74, 0.12, 0.12));
    const mesh = new THREE.Mesh(mergeGeos(sc, [0, 0, 0], [0, 0, 0, 0]), M.snowScarf);
    mesh.castShadow = true; mesh.receiveShadow = true;
    grp.add(mesh); meshes.push(mesh);
  }

  // The hat: it stays on the head until a thaw, when it slides off and lands in the snow.
  {
    const hp = [[0.002, 0], [0.30, 0.006], [0.335, 0.028], [0.315, 0.052], [0.205, 0.058], [0.198, 0.30], [0.185, 0.365], [0.002, 0.375]];
    const g = lathe(hp, Q.low ? 12 : 20);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 1 + fbm3(x * 6, y * 6, z * 6, 2) * 0.05;
      p.setXYZ(i, x * k, y, z * k);
    }
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(prep(tint(g, 0.11, 0.11, 0.13), [0, 0, 0], [0, 0, 0, 0]), M.snowDark);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.position.set(0, 1.50, 0);
    grp.add(mesh); meshes.push(mesh);
    snowHat = mesh;
  }
  grp.userData.baseY = gy;
  snowGroup = grp;
  addCyl(P.x, P.z, 0.55, gy - 0.15, gy + 1.6, 'snowman');
  anchors.push({ name: 'snowman', x: P.x, z: P.z, base: gy, floor: false });
}

// ---------------------------------------------------------------------------------------------
// The garland, the wreaths and the bows
// ---------------------------------------------------------------------------------------------

function buildGarland() {
  const runs = [RAILS[0], RAILS[1], RAILS[4]];
  const out = [];
  for (const r of runs) {
    const a = V3(r[0], RAIL_TOP + 0.07, r[1]), b = V3(r[2], RAIL_TOP + 0.07, r[3]);
    const len = a.distanceTo(b);
    const n = Math.max(6, Math.round(len / 0.34));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = a.clone().lerp(b, t);
      p.y += Math.sin(t * len * 3.1) * 0.018 + Math.sin(t * len * 7.7) * 0.008;
      pts.push(p);
    }
    out.push(prep(sweepTube(pts, (t) => 0.085 + 0.028 * Math.sin(t * 47) + 0.016 * Math.sin(t * 113 + 1.3), Q.low ? 5 : 7), [0, 4.2, 9.0], [0, 0, 0, 0]));
    // fir tips sticking out of the garland
    const ns = Math.floor(len / (Q.low ? 0.85 : 0.55));
    for (let i = 0; i < ns; i++) {
      const t = (i + 0.5) / ns;
      const p = a.clone().lerp(b, t);
      const g = firSpray(0.20 + 0.06 * Math.sin(i * 1.7), 0.085, 0.05, 0.02, 900 + i * 7 + Math.round(r[0]));
      const m = new THREE.Matrix4().makeRotationY(i * 2.4);
      m.setPosition(p.x, p.y, p.z);
      g.applyMatrix4(m);
      out.push(prep(g, [0, 4.2, 9.0], [0, 0, 0, 0]));
    }
  }
  for (const g of out) bucket('firOut').push(g);
}

// A bow: two loops and a knot, laid flat against whatever it decorates.
function bowGeo(seed) {
  const parts = [];
  for (const s of [-1, 1]) {
    const pts = [];
    const n = 11;
    for (let i = 0; i <= n; i++) {
      const a = Math.PI + (i / n) * TAU * 0.98;
      const rx = 0.085, ry = 0.052;
      pts.push(V3(s * (0.016 + Math.cos(a) * rx * 0.95), Math.sin(a) * ry * (s < 0 ? -1 : 1), 0));
    }
    parts.push(tint(sweepTube(pts, (t) => 0.021 * (1 - 0.45 * Math.sin(t * Math.PI)), Q.low ? 4 : 5), 0.86, 0.13, 0.13));
  }
  const knot = sph(0.032, Q.low ? 6 : 8, Q.low ? 4 : 6);
  knot.scale(1, 0.9, 0.8);
  parts.push(tint(knot, 0.78, 0.10, 0.11));
  for (const s of [-1, 1]) {
    const pts = [V3(s * 0.012, -0.012, 0), V3(s * 0.035, -0.075, 0.004), V3(s * 0.05, -0.135, 0.006)];
    parts.push(tint(sweepTube(pts, (t) => 0.022 - 0.009 * t, 4), 0.78, 0.10, 0.10));
  }
  void seed;
  return parts;
}

// A wreath: a lumpy ring of fir with tips, and a bow at the bottom.
function wreathGeo(cx, cy, cz, R, axis, seed) {
  const parts = [];
  const n = Q.low ? 14 : 20;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = i / n * TAU;
    const rr = R * (1 + 0.05 * Math.sin(a * 5 + seed) + 0.035 * Math.sin(a * 11));
    if (axis === 'x') pts.push(V3(cx, cy + Math.sin(a) * rr, cz + Math.cos(a) * rr));
    else pts.push(V3(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, cz));
  }
  parts.push(sweepTube(pts, (t) => 0.062 + 0.022 * Math.sin(t * 37 + seed), Q.low ? 5 : 7));
  const nt = Q.low ? 4 : 8;
  for (let i = 0; i < nt; i++) {
    const a = (i + 0.3) / nt * TAU + seed;
    const g = firSpray(0.20, 0.085, 0.06, 0.03, 700 + i * 13 + Math.round(seed * 31));
    const m = new THREE.Matrix4();
    if (axis === 'x') m.makeRotationY(-Math.PI / 2).multiply(new THREE.Matrix4().makeRotationZ(a));
    else m.makeRotationX(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationZ(a));
    const px = axis === 'x' ? cx : cx + Math.cos(a) * R * 0.85;
    const py = cy + Math.sin(a) * R * 0.85;
    const pz = axis === 'x' ? cz + Math.cos(a) * R * 0.85 : cz;
    m.setPosition(px, py, pz);
    g.applyMatrix4(m);
    parts.push(g);
  }
  return parts;
}

function buildWreaths() {
  const bows = [];
  const fir = [];
  const win = WINDOWS.filter((w) => w.y0 < 6.2);          // the ground-floor windows
  for (const w of win) {
    const y = (w.y0 + w.y1) * 0.5;
    let cx, cy, cz, axis;
    if (w.wall === 'W') { cx = -HX - 0.19; cy = y; cz = w.c; axis = 'x'; }
    else if (w.wall === 'E') { cx = HX + 0.19; cy = y; cz = w.c; axis = 'x'; }
    else if (w.wall === 'N') { cx = w.c; cy = y; cz = -HZ - 0.19; axis = 'z'; }
    else { cx = w.c; cy = y; cz = HZ + 0.19; axis = 'z'; }
    const R = Math.min(0.30, w.w * 0.28);
    for (const g of wreathGeo(cx, cy, cz, R, axis, w.c * 3.1)) fir.push(prep(g, [cx, cy, cz], [0, 0, 0, 0]));
    const m = new THREE.Matrix4();
    if (axis === 'x') m.makeRotationY(-Math.PI / 2); else m.makeRotationX(Math.PI / 2);
    m.setPosition(cx + (axis === 'x' ? -0.03 : 0), cy - R * 0.95, cz + (axis === 'z' ? 0.03 : 0));
    for (const b of bowGeo(w.c * 11 + 3)) { b.applyMatrix4(m); bows.push(b); }
  }
  // The wreath on the side door, with its bow: both swing with the door (aMod.z).
  const doorC = [SIDE_DOOR.face + 0.05, FLOOR + 1.24, (SIDE_DOOR.z0 + SIDE_DOOR.z1) / 2], doorBow = [];
  for (const g of wreathGeo(doorC[0], doorC[1], doorC[2], 0.30, 'x', 4.7)) fir.push(prep(g, doorC, [0, 0, 1, 0]));
  {
    const m = new THREE.Matrix4().makeRotationY(Math.PI / 2);        // the bow lies flat on the door, facing east
    m.setPosition(doorC[0] + 0.04, doorC[1] - 0.29, doorC[2]);
    for (const b of bowGeo(77)) { b.applyMatrix4(m); doorBow.push(b); }
  }
  // A bow every few metres along the garland.
  for (const r of [RAILS[0], RAILS[1], RAILS[4]]) {
    const len = Math.hypot(r[2] - r[0], r[3] - r[1]);
    const n = Math.max(1, Math.floor(len / (Q.low ? 4.6 : 3.4)));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const px = lerp(r[0], r[2], t), pz = lerp(r[1], r[3], t);
      const yaw = Math.atan2(r[3] - r[1], r[2] - r[0]);
      const m = new THREE.Matrix4().makeRotationY(yaw + Math.PI / 2);
      m.setPosition(px, RAIL_TOP + 0.12, pz);
      for (const b of bowGeo(Math.round(px * 17 + pz * 29) + 5)) { b.applyMatrix4(m); bows.push(b); }
    }
  }
  for (const g of fir) bucket('firOut').push(g);
  for (const b of bows) bucket('clothOut').push(prep(b, [0, 4.2, 9.0], [0, 0, 0, 0]));
  for (const b of doorBow) bucket('clothOut').push(prep(b, doorC, [0, 0, 1, 0]));
}

// ---------------------------------------------------------------------------------------------
// The luminarias along the path, the sled by the steps
// ---------------------------------------------------------------------------------------------

function buildLuminarias() {
  const P = PROPS.path;
  const n = 7;
  for (let i = 0; i < n; i++) {
    const z = lerp(P.z0 + 1.1, P.z1 - 1.4, i / (n - 1));
    const x = pathX(z) + (i % 2 ? 0.98 : -0.98);
    const y = groundAt(x, z, G.climate.snow / 100);
    // a paper bag: a tapered, slightly crumpled octagon with a folded top
    const prof = [[0.082, 0], [0.094, 0.02], [0.104, 0.11], [0.112, 0.235], [0.104, 0.255]];
    const g = lathe(prof, 8);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const px = p.getX(k), py = p.getY(k), pz = p.getZ(k);
      const n2 = fbm3(px * 9, py * 7, pz * 9, 2) * 0.011;
      const l = Math.hypot(px, pz) || 1;
      p.setXYZ(k, px + (px / l) * n2, py, pz + (pz / l) * n2);
    }
    g.computeVertexNormals();
    place(g, x, y, z, rnd() * TAU);
    bucket('glow').push(prep(tint(g, 1.0, 0.70, 0.36), [x, y, z], [0, 1, 0, 0]));
    anchors.push({ name: 'luminaria', x, z, base: y, floor: false });
  }
}

function buildSled() {
  const P = PROPS.sled;
  const gy = groundAt(P.x, P.z, G.climate.snow / 100);
  const parts = [];
  // the runners: flat boards that curve up at the front
  for (const s of [-1, 1]) {
    const pts = [];
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const z = lerp(-0.62, 0.74, t);
      const y = 0.016 + (t > 0.62 ? Math.pow((t - 0.62) / 0.38, 1.8) * 0.30 : 0);
      pts.push(V3(s * 0.16, y, z));
    }
    parts.push(tint(sweepFlat(pts, 0.045, 0.014), 0.62, 0.40, 0.26));
  }
  // the slats
  for (const z of [-0.44, -0.10, 0.24, 0.52]) {
    const g = plank(0.50, 0.10, 0.022, Math.round(z * 100), 0.003);
    g.translate(0, 0.062, z);
    parts.push(tint(g, 0.66, 0.42, 0.24));
  }
  // the steering handle
  for (const s of [-1, 1]) {
    const pts = [V3(s * 0.16, 0.062, 0.52), V3(s * 0.16, 0.30, 0.60), V3(s * 0.16, 0.44, 0.62)];
    parts.push(tint(sweepTube(pts, (t) => 0.022 - 0.006 * t, 5), 0.62, 0.40, 0.23));
  }
  {
    const g = pole(-0.16, 0.44, 0.62, 0.16, 0.44, 0.62, 0.020, 0.020, 6);
    parts.push(tint(g, 0.62, 0.40, 0.23));
  }
  // a coil of rope
  {
    const pts = [];
    for (let i = 0; i <= 26; i++) {
      const t = i / 26, a = t * TAU * 2.6, r = 0.10 - t * 0.03;
      pts.push(V3(Math.cos(a) * r + 0.02, 0.03 + t * 0.05, Math.sin(a) * r - 0.30));
    }
    parts.push(tint(sweepTube(pts, () => 0.014, 4), 0.72, 0.62, 0.42));
  }
  const geo = mergeGeos(parts, [0, 0, 0], [0, 0, 0, 0]);
  place(geo, P.x, gy, P.z, 0.9, 0);
  bucket('woodOut').push(geo);
  addBox(P.x, P.z, 0.34, 0.72, gy - 0.05, gy + 0.45, 0.9, 'sled');
  anchors.push({ name: 'sled', x: P.x, z: P.z, base: gy, floor: false });
}

// ---------------------------------------------------------------------------------------------
// The two Christmas trees
// ---------------------------------------------------------------------------------------------

const treeState = { ax: 0, az: 0, vx: 0, vz: 0, om: 1, bendK: 1, x: 0, y: 0, z: 0, H: 1 };
const _w = { x: 0, y: 0, z: 0 };
const ZETA = 0.09;

// Set the per-vertex sway factor: every point of the tree moves by (y/h)^2 of the top's displacement.
function setSway(geo, baseY, H) {
  const p = geo.attributes.position, md = geo.attributes.aMod.array;
  for (let i = 0; i < p.count; i++) {
    const t = clamp((p.getY(i) - baseY) / H, 0, 1);
    md[i * 4] = t * t;
  }
  geo.attributes.aMod.needsUpdate = true;
  return geo;
}

// The crown of a fir: whorls of drooping sprays, and the bulbs that spiral up through it.
function buildCrown(bucketName, x, baseY, z, H, R, seed, indoors) {
  const out = [];
  const whorls = indoors ? (Q.low ? 12 : 17) : (Q.low ? 13 : 18);
  const radiusAt = (t) => R * Math.pow(Math.max(0, 1 - t), 0.80) * (0.34 + 0.66 * Math.min(1, t / 0.10));
  for (let w = 0; w < whorls; w++) {
    const t = 0.035 + 0.955 * (w / (whorls - 1));
    const y = baseY + t * H;
    const rr = radiusAt(t);
    const lobes = indoors ? 8 : 9 + (w % 3);
    const droop = rr * (indoors ? 0.34 : 0.40);
    const g = firSkirt(rr, droop, lobes, seed * 131 + w * 37);
    // the whorls further up are lighter and yellower, like a fir that has been standing in the sun
    const k = 0.55 + 0.45 * t;
    tint(g, k, k * 1.02, k * 0.86);
    g.translate(x, y, z);
    out.push(prep(g, [x, baseY, z], [0, indoors ? 0 : 1, 0, 0]));
    // needle sprays at the edge of the whorl: they break the silhouette
    const ns = indoors ? (Q.low ? 2 : 3) : (Q.low ? 3 : 5);
    for (let i = 0; i < ns; i++) {
      const a = (i + 0.35 * w) / ns * TAU + w * 0.7;
      const sg = firSpray(rr * (0.30 + 0.12 * Math.sin(i * 2.7 + w)), rr * 0.20, rr * 0.10, rr * 0.03, seed * 97 + w * 31 + i * 7);
      const m = new THREE.Matrix4().makeRotationY(-a);
      m.multiply(new THREE.Matrix4().makeRotationZ(-(0.30 + 0.12 * Math.sin(i * 2.3))));
      m.setPosition(x + Math.cos(a) * rr * 0.80, y - droop * 0.55, z + Math.sin(a) * rr * 0.80);
      sg.applyMatrix4(m);
      tint(sg, k * 0.95, k, k * 0.85);
      out.push(prep(sg, [x, baseY, z], [0, indoors ? 0 : 1, 0, 0]));
    }
  }
  for (const g of out) {
    if (!indoors) setSway(g, baseY, H);
    bucket(bucketName).push(g);
  }
  return radiusAt;
}

function buildOutdoorTree() {
  const P = PROPS.xmasTreeOutdoor;
  const gy = groundAt(P.x, P.z, G.climate.snow / 100);
  const H = 4.6, R = 1.32;
  // the trunk
  const trunk = pole(P.x, gy - 0.12, P.z, P.x, gy + H * 0.955, P.z, 0.105, 0.022, Q.low ? 7 : 10);
  bucket('woodOut').push(setSway(prep(tint(trunk, 0.40, 0.28, 0.19), [P.x, gy, P.z], [0, 1, 0, 0]), gy, H));
  const radiusAt = buildCrown('firOut', P.x, gy, P.z, H, R, 3.7, false);
  // the bulbs spiralling up through the tree
  const nb = Q.low ? 40 : 68;
  for (let i = 0; i < nb; i++) {
    const t = i / nb;
    const y = gy + 0.42 + t * (H - 0.75);
    const rr = radiusAt((y - gy) / H) * 0.80;
    const a = t * TAU * 6.2 + 0.7;
    const sway = Math.pow(clamp((y - gy) / H, 0, 1), 2);
    bulbList.push({ p: V3(P.x + Math.cos(a) * rr, y, P.z + Math.sin(a) * rr), xmas: 1, sway });
  }
  // the star on top
  {
    const g = starGeo(0.26, 0.105, 0.05);
    place(g, P.x, gy + H * 0.985, P.z, 0, 0, 0);
    const geo = prep(tint(g, 1.0, 0.86, 0.48), [P.x, gy, P.z], [0, 1, 0, 1]);
    setSway(geo, gy, H);
    bucket('glow').push(geo);
  }
  // the stand: a few boards around the foot
  for (let i = 0; i < 4; i++) {
    const g = plank(0.42, 0.09, 0.03, 300 + i, 0.004);
    place(g, P.x, gy + 0.02, P.z, i * Math.PI / 2 + 0.4);
    bucket('woodOut').push(setSway(prep(tint(g, 0.58, 0.40, 0.24), [P.x, gy, P.z], [0, 1, 0, 0]), gy, H));
  }
  treeState.x = P.x; treeState.y = gy; treeState.z = P.z; treeState.H = H;
  treeState.om = TAU * clamp(0.3 * Math.pow(18 / H, 1.2), 0.32, 1.7);
  treeState.bendK = 0.045 * H;                 // a cut tree in a stand is floppier than a standing spruce
  treeState.ax = treeState.az = treeState.vx = treeState.vz = 0;
  addCyl(P.x, P.z, 0.55, gy - 0.2, gy + H * 0.8, 'xmastree');
  anchors.push({ name: 'xmasTreeOutdoor', x: P.x, z: P.z, base: gy, floor: false });
}

// Is this spot free of furniture? (the walker and the tree must not stand in the sofa)
function spotFree(x, z, r) {
  for (const c of colliders) {
    if (c.type === 'box') {
      const dx = Math.abs(x - c.x), dz = Math.abs(z - c.z);
      if (dx < c.hx + r && dz < c.hz + r && c.y1 > FLOOR + 0.05) return false;
    } else if (c.type === 'cyl') {
      if (Math.hypot(x - c.x, z - c.z) < c.r + r && c.y1 > FLOOR + 0.05) return false;
    }
  }
  return true;
}

function buildIndoorTree() {
  const P = PROPS.xmasTreeIndoor;
  let x = P.x, z = P.z, moved = false;
  if (!spotFree(x, z, 0.55)) {
    // the nearest free spot within a metre
    for (let r = 0.2; r <= 1.0 && !spotFree(x, z, 0.55); r += 0.2) {
      for (let a = 0; a < 12; a++) {
        const ang = a / 12 * TAU;
        const nx = P.x + Math.cos(ang) * r, nz = P.z + Math.sin(ang) * r;
        if (nx > -6.4 && nx < 3.0 && nz > 0.6 && nz < 5.0 && spotFree(nx, nz, 0.55)) { x = nx; z = nz; moved = true; break; }
      }
      if (moved) break;
    }
  }
  christmas.treeSpot = { x, z, moved, asked: { x: P.x, z: P.z } };
  const H = 1.95, R = 0.66;
  const trunk = pole(x, FLOOR - 0.02, z, x, FLOOR + H * 0.98, z, 0.055, 0.016, Q.low ? 6 : 8);
  bucket('woodIn').push(prep(tint(trunk, 0.42, 0.30, 0.20), [x, FLOOR, z], [0, 0, 0, 0]));
  const radiusAt = buildCrown('firIn', x, FLOOR, z, H, R, 1.3, true);
  const nb = Q.low ? 26 : 44;
  for (let i = 0; i < nb; i++) {
    const t = i / nb;
    const y = FLOOR + 0.30 + t * (H - 0.55);
    const rr = radiusAt((y - FLOOR) / H) * 0.82;
    const a = t * TAU * 5.0 + 0.4;
    bulbList.push({ p: V3(x + Math.cos(a) * rr, y, z + Math.sin(a) * rr), xmas: 1, sway: 0, warm: 1, indoor: 1 });
  }
  // the presents around the foot
  const r = rng(5150);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU + r() * 0.5;
    const rr = 0.42 + r() * 0.30;
    const w = 0.16 + r() * 0.14, h = 0.12 + r() * 0.12, d = 0.14 + r() * 0.12;
    const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
    const g = rbox(w, h, d, 0.012);
    g.translate(px, FLOOR + h / 2, pz);
    const col = [[0.72, 0.16, 0.14], [0.14, 0.30, 0.52], [0.20, 0.46, 0.24], [0.74, 0.56, 0.16], [0.52, 0.20, 0.46], [0.78, 0.74, 0.66]][i];
    bucket('woodIn').push(prep(tint(g, col[0], col[1], col[2]), [x, FLOOR, z], [0, 0, 0, 0]));
    // the ribbon
    const rb = rbox(w * 1.02, 0.012, d * 0.22, 0.004);
    rb.translate(px, FLOOR + h + 0.004, pz);
    bucket('clothIn').push(prep(tint(rb, 0.86, 0.80, 0.62), [x, FLOOR, z], [0, 0, 0, 0]));
    if (!Q.low) {
      const rb2 = rbox(w * 0.20, 0.012, d * 1.02, 0.004);
      rb2.translate(px, FLOOR + h + 0.008, pz);
      bucket('clothIn').push(prep(tint(rb2, 0.86, 0.80, 0.62), [x, FLOOR, z], [0, 0, 0, 0]));
    }
  }
  addCyl(x, z, 0.42, FLOOR, FLOOR + H * 0.85, 'xmastree');
  anchors.push({ name: 'xmasTreeIndoor', x, z, base: FLOOR, floor: true });
}

// ---------------------------------------------------------------------------------------------
// The stockings on the mantel
// ---------------------------------------------------------------------------------------------

function buildStockings() {
  const zs = [2.48, 2.84, 3.20, 3.56];
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    const parts = [];
    // the leg down the front of the mantel, then the foot along the shelf
    const pts = [
      V3(MANTEL_X - 0.12, FLOOR + 1.60, z),
      V3(MANTEL_X + 0.02, FLOOR + 1.58, z),
      V3(MANTEL_X + 0.05, FLOOR + 1.42, z),
      V3(MANTEL_X + 0.05, FLOOR + 1.24, z),
      V3(MANTEL_X + 0.06, FLOOR + 1.16, z),
      V3(MANTEL_X + 0.05, FLOOR + 1.12, z - 0.13),
      V3(MANTEL_X + 0.04, FLOOR + 1.12, z - 0.24),
    ];
    const col = [[0.72, 0.13, 0.12], [0.16, 0.34, 0.20], [0.72, 0.13, 0.12], [0.16, 0.34, 0.20]][i];
    parts.push(tint(sweepTube(pts, (t) => 0.062 - 0.016 * Math.max(0, t - 0.55) - 0.006 * t, Q.low ? 6 : 8), col[0], col[1], col[2]));
    // the cuff
    const cuff = sweepTube([
      V3(MANTEL_X - 0.11, FLOOR + 1.63, z), V3(MANTEL_X - 0.02, FLOOR + 1.64, z),
      V3(MANTEL_X + 0.06, FLOOR + 1.60, z),
    ], () => 0.072, Q.low ? 6 : 8);
    parts.push(tint(cuff, 0.88, 0.84, 0.74));
    bucket('clothIn').push(mergeGeos(parts, [MANTEL_X, FLOOR + 1.5, z], [0, 0, 0, 0]));
  }
}

// ---------------------------------------------------------------------------------------------
// The bulbs: one instanced mesh for the whole scene
// ---------------------------------------------------------------------------------------------

const WARM = [1.0, 0.78, 0.52];
const XCOL = [[0.88, 0.13, 0.10], [1.0, 0.68, 0.20], [0.22, 0.46, 1.0], [0.20, 0.78, 0.34]];

function createBulbs() {
  const list = bulbList;
  const profile = Q.low
    ? [[0.004, 0], [0.0105, -0.008], [0.013, -0.019], [0.008, -0.030], [0.001, -0.036]]
    : [[0.003, 0], [0.0062, -0.006], [0.0135, -0.017], [0.0145, -0.025], [0.0105, -0.037], [0.001, -0.047]];      // a 3 cm bulb: five rings and five sides are enough
  const bg = lathe(profile, Q.low ? 4 : 5);
  const n = list.length;
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = bg.index;
  for (const k in bg.attributes) geo.setAttribute(k, bg.attributes[k]);
  const aBulb = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  const aMod = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  geo.setAttribute('aBulb', aBulb);
  geo.setAttribute('aMod', aMod);
  geo.instanceCount = n;
  const mesh = new THREE.InstancedMesh(geo, M.bulb, n);
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.name = 'christmas.bulbs';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = V3(1, 1, 1);
  list.forEach((b, i) => {
    m.compose(b.p, q, sc);
    mesh.setMatrixAt(i, m);
    const c = b.christmas || XCOL[(i * 7 + 3) % 4];
    aBulb.setXYZW(i, c[0], c[1], c[2], b.xmas);
    aMod.setXYZW(i, b.sway || 0, 0, 0, (i * 0.618) % 1);
  });
  mesh.instanceMatrix.needsUpdate = true;
  G.scene.add(mesh);
  meshes.push(mesh);
  bulbMesh = mesh; bulbCol = aBulb; bulbMod = aMod;
  christmas.bulbs = n;
}

// The contact shadows under the trees: without them the trunks float at night, when the sun casts nothing.
function buildContactShadows() {
  const tex = radialTexture(128, 0.05, 1.7, [0, 0, 0]);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.55, depthWrite: false, color: 0x1a1a22 });
  const parts = [];
  const I = christmas.treeSpot;
  const g1 = new THREE.PlaneGeometry(1.5, 1.5);
  g1.rotateX(-Math.PI / 2);
  g1.translate(I.x, FLOOR + 0.006, I.z);
  parts.push(g1);
  const mesh = new THREE.Mesh(mergeGeometries(parts.map((g) => g.toNonIndexed()), false), mat);
  mesh.renderOrder = 2;
  mesh.name = 'christmas.contactshadow';
  G.scene.add(mesh);
  meshes.push(mesh);
}

// ---------------------------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------------------------

function depthMaterial() {
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  surfaceDepth(d, { id: 'xmas-depth', vertexPars: MAIN_PARS, vertexHook: MAIN_HOOK });
  const orig = d.onBeforeCompile;
  d.onBeforeCompile = (shader) => { orig(shader); Object.assign(shader.uniforms, MAIN_UNIFORMS); };
  return d;
}

function assemble() {
  const matOf = { wire: 'wire', firOut: 'firOut', firIn: 'firIn', woodOut: 'woodOut', woodIn: 'woodIn', clothOut: 'clothOut', clothIn: 'clothIn', glow: 'glow' };
  for (const key in matOf) {
    const list = buckets[key];
    if (!list || !list.length) continue;
    const geo = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, M[matOf[key]]);
    const indoor = key === 'firIn' || key === 'woodIn' || key === 'clothIn';
    mesh.castShadow = !indoor && key !== 'glow' && key !== 'wire';
    mesh.receiveShadow = true;
    mesh.name = 'christmas.' + key;
    if (key === 'firOut' || key === 'woodOut' || key === 'glow') mesh.customDepthMaterial = depthMaterial();
    G.scene.add(mesh);
    meshes.push(mesh);
  }
}

function registerLights() {
  const P = PROPS.xmasTreeOutdoor;
  const gy = groundAt(P.x, P.z, G.climate.snow / 100);
  treeLight = lights.add({
    // the tree's own light stands just outside the canopy: inside it, the inverse-square falloff would scorch the branches
    pos: [P.x, gy + 2.0, P.z + 1.6], color: 0xffc98a, intensity: 1.0, range: 8, indoor: false, night: true,
    on: () => christmas.xmas,
  });
  const I = christmas.treeSpot;
  treeInLight = lights.add({
    pos: [I.x, FLOOR + 1.5, I.z], color: 0xffcf95, intensity: 1.0 * INDOOR_GAIN, range: 4.6, indoor: true,
    on: () => christmas.xmas * lights.roomLevel('great'),
  });
}

// ---------------------------------------------------------------------------------------------
// The frame update
// ---------------------------------------------------------------------------------------------

let lastColourXmas = -1;

function update(dt, t) {
  const c = G.climate, sky = G.sky;
  const step = Math.min(dt, 0.1);
  // A calendar or clock jump (the harness moves the day): the state must be settled on the very first frame after it.
  let jump = false;
  if (lastDay >= 0) {
    let dd = Math.abs(c.day - lastDay); if (dd > 182) dd = 365 - dd;
    if ((dd > 1.5 || Math.abs(c.hour - lastHour) > 0.6) && c.settleT <= 0 && !c.sweep) jump = true;
  }
  lastDay = c.day; lastHour = c.hour;

  const wantXmas = c.christmas ? 1 : 0;
  christmas.xmas = jump ? wantXmas : damp(christmas.xmas, wantXmas, 1.1, step);
  UX.value = christmas.xmas;      // the decorations grow out of, and shrink back into, the scene

  // Dusk: the lights come on as the sun goes down and go off at dawn.
  const dusk = 1 - smoothstep(-2.5, 2.0, sky.elev);
  christmas.glow = jump ? dusk : damp(christmas.glow, dusk, 1.7, step);
  UB.value = christmas.glow;
  UGL.value = christmas.glow;

  // The pieces that stand outdoors ride the snow level.
  UG.value = U.uSnowDepth.value - snowBuild;

  // The side door's angle beyond its shut position, so the wreath on it swings with the door.
  const door = doorGroup || (doorGroup = G.scene.getObjectByName('cabin.door'));
  UD.value = door && Number.isFinite(door.rotation.y) ? door.rotation.y - DOOR_BASE : 0;

  // The snowman: it appears after a good snowfall (climate.snowman), and in a thaw it slumps and loses its hat.
  // The climate's own numbers are the target; after a calendar jump the rule is applied at once, so the first frame is settled.
  const wantSnow = (c.christmas && c.snow > 12 && c.T < 1) ? 1 : 0;
  const wantSlump = c.T > 1.5 ? 1 : 0;
  christmas.snowAmt = jump ? wantSnow : damp(christmas.snowAmt, c.snowman, 0.6, step);
  christmas.slump = jump ? wantSlump : damp(christmas.slump, c.snowmanSlump, 0.4, step);
  const wantFall = c.snowmanHat ? 0 : 1;
  christmas.hatFall = jump ? wantFall : damp(christmas.hatFall, wantFall, 0.6, step);
  if (snowGroup) {
    const s = christmas.snowAmt * christmas.xmas;
    snowGroup.scale.set(s * (1 + 0.15 * christmas.slump), s * (1 - 0.24 * christmas.slump), s * (1 + 0.15 * christmas.slump));
    snowGroup.rotation.z = 0.24 * christmas.slump;
    snowGroup.position.y = snowGroup.userData.baseY + UG.value;
  }
  if (snowHat) {
    const f = christmas.hatFall;
    snowHat.position.set(lerp(0, 0.82, f), lerp(1.50, 0.06, f), lerp(0, 0.36, f));
    snowHat.rotation.set(lerp(0, 1.42, f), lerp(0, 0.5, f), lerp(0, 0.30, f));
  }

  // The outdoor tree: a damped oscillator. Drag on the crown is proportional to u|u|; the natural frequency grows as the
  // tree gets shorter; every point moves by (y/h)^2 of the top's displacement.
  const w = G.wind;
  if (w) {
    w.windAt(treeState.x, treeState.y + 0.7 * treeState.H, treeState.z, _w);
    const h = Math.min(step, 0.05);
    const om = treeState.om, bk = treeState.bendK;
    const rx = _w.x - treeState.vx, rz = _w.z - treeState.vz;
    const k2 = bk * Math.hypot(rx, rz) / 169;
    treeState.vx += (om * om * (k2 * rx - treeState.ax) - 2 * ZETA * om * treeState.vx) * h;
    treeState.vz += (om * om * (k2 * rz - treeState.az) - 2 * ZETA * om * treeState.vz) * h;
    treeState.ax += treeState.vx * h;
    treeState.az += treeState.vz * h;
    if (!Number.isFinite(treeState.ax) || !Number.isFinite(treeState.az) || Math.abs(treeState.ax) > 3 || Math.abs(treeState.az) > 3) {
      treeState.ax = treeState.az = treeState.vx = treeState.vz = 0;
    }
    UY.value.set(treeState.ax, treeState.az);
    christmas.treeSway = Math.hypot(treeState.ax, treeState.az);
  }

  // The bulbs: warm white all year, red, gold, blue and green at Christmas; the tree's ones twinkle.
  if (Math.abs(christmas.xmas - lastColourXmas) > 0.004 && bulbCol) {
    lastColourXmas = christmas.xmas;
    const x = christmas.xmas;
    for (let i = 0; i < bulbList.length; i++) {
      const b = bulbList[i];
      const c = b.christmas || XCOL[(i * 7 + 3) % 4];
      const r = b.warm ? WARM[0] : lerp(WARM[0], c[0], x);
      const gg = b.warm ? WARM[1] : lerp(WARM[1], c[1], x);
      const bl = b.warm ? WARM[2] : lerp(WARM[2], c[2], x);
      bulbCol.setXYZW(i, r, gg, bl, b.xmas);
      bulbMod.setXYZW(i, b.sway || 0, b.indoor || 0, 0, (i * 0.618) % 1);
    }
    bulbCol.needsUpdate = true;
    bulbMod.needsUpdate = true;
  }
  void t;
}

// ---------------------------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------------------------

register('christmas', async (progress) => {
  progress(0.08, 'Hanging the lights');
  buildMaterials();
  snowBuild = G.climate.snow / 100;
  collectStringLights();
  progress(0.26, 'Rolling the snowman');
  buildSnowman();
  progress(0.42, 'Dressing the porch');
  buildGarland();
  buildWreaths();
  progress(0.56, 'Lighting the path');
  buildLuminarias();
  buildSled();
  progress(0.70, 'Growing the Christmas tree');
  buildOutdoorTree();
  buildIndoorTree();
  progress(0.84, 'Hanging the stockings');
  buildStockings();
  createBulbs();
  buildContactShadows();
  progress(0.92, 'Folding the lights');
  assemble();
  registerLights();
  christmas.xmas = G.climate.christmas ? 1 : 0;
  christmas.glow = 1 - smoothstep(-2.5, 2.0, G.sky.elev);
  UB.value = christmas.glow;
  UGL.value = christmas.glow;
  UG.value = 0;
  christmas.snowAmt = (G.climate.christmas && G.climate.snow > 12 && G.climate.T < 1) ? 1 : 0;
  christmas.slump = G.climate.T > 1.5 ? 1 : 0;
  christmas.hatFall = christmas.slump > 0.5 ? 1 : 0;
  lastDay = G.climate.day; lastHour = G.climate.hour;
  G.add((dt, t) => update(dt, t));
  christmas.ready = true;
  progress(1, 'The Christmas is ready');

  // ---- the automated check ---------------------------------------------------------------------------
  G.tests.christmas = () => {
    const res = { ok: true, bad: [] };
    const bad = res.bad;
    // 1. nothing is NaN
    let nan = 0;
    for (const m of meshes) {
      if (m.matrix) for (let i = 0; i < 16; i++) if (!Number.isFinite(m.matrix.elements[i])) { nan++; break; }
      const g = m.geometry;
      for (const k in g.attributes) {
        const a = g.attributes[k].array;
        for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { nan++; break; }
      }
      if (m.isInstancedMesh) {
        const im = m.instanceMatrix.array;
        for (let i = 0; i < im.length; i++) if (!Number.isFinite(im[i])) { nan++; break; }
      }
    }
    res.nan = nan;
    if (nan) bad.push(nan + ' meshes hold NaN values');
    // 2. every base stands on the ground or on the floor
    let off = 0;
    for (const a of anchors) {
      const g = a.floor ? FLOOR : groundAt(a.x, a.z, G.climate.snow / 100);
      const base = a.base + (a.floor ? 0 : UG.value);
      if (base < g - 0.10 || base > g + 0.80) { off++; if (bad.length < 8) bad.push(a.name + ' is not on the ground (' + base.toFixed(2) + ' vs ' + g.toFixed(2) + ')'); }
    }
    res.anchors = anchors.length; res.offGround = off;
    // 3. the budget
    let draws = 0, tris = 0;
    for (const m of meshes) {
      draws++;
      const g = m.geometry;
      const n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
      tris += (n / 3) * (m.isInstancedMesh ? m.count : 1);
    }
    res.draws = draws; res.tris = Math.round(tris);
    res.budget = { draws: 14, tris: Q.low ? 30000 : 90000 };
    if (draws > 14) bad.push('the Christmas uses ' + draws + ' draw calls (the budget is 14)');
    if (tris > (Q.low ? 30000 : 90000)) bad.push('the Christmas uses ' + Math.round(tris) + ' triangles (the budget is ' + (Q.low ? 30000 : 90000) + ')');
    // 4. the state settles on the first frame after a calendar jump
    const c = G.climate;
    const keepDay = c.day, keepHour = c.hour;
    c.day = 200; c.compute(0);
    update(1 / 30, G.time);
    res.summerXmas = +christmas.xmas.toFixed(3);
    c.day = 355; c.compute(0);
    update(1 / 30, G.time);
    res.winterXmas = +christmas.xmas.toFixed(3);
    c.day = keepDay; c.hour = keepHour; c.compute(0);
    update(1 / 30, G.time);
    if (res.summerXmas > 0.001) bad.push('the decorations did not go away in summer (' + res.summerXmas + ')');
    if (res.winterXmas < 0.999) bad.push('the decorations did not settle on the first frame after a jump (' + res.winterXmas + ')');
    // 5. the state that matters
    res.xmas = +christmas.xmas.toFixed(3);
    res.glow = +christmas.glow.toFixed(3);
    res.bulbs = christmas.bulbs;
    res.bulbInstances = bulbMesh ? bulbMesh.count : 0;
    if (res.bulbInstances !== christmas.bulbs) bad.push('the bulb mesh has ' + res.bulbInstances + ' instances but ' + christmas.bulbs + ' were placed');
    res.snowman = +christmas.snowAmt.toFixed(3);
    res.slump = +christmas.slump.toFixed(3);
    res.treeSway = +christmas.treeSway.toFixed(4);
    res.treeSpot = christmas.treeSpot;
    res.ok = bad.length === 0;
    return res;
  };
});
