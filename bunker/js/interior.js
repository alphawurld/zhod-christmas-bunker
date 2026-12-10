// interior.js — the inside of the cabin: the floors, the partitions, the stair, the doors, the furniture,
// the lamps and the colliders the walker needs.
//
// The numbers all come from layout.js; nothing here invents a position. The walker contract:
//   interior.floorAt(x, y, z)  the height of the walkable surface under a walker, or null outside
//   interior.doors            the hinged partition doors (they open when you come near)
//   interior.update(dt, t)    the per-frame work (the doors, the lamp glow, the steam, the season)
//
// The finished floor (planks, stone in the bathroom), the loft floor and its log joists, the
// partitions, the stair with its twig railing, the balcony railing, every piece of furniture and
// every lamp live here. The shell (walls, glass, roof, fireplace stone, side door, slider) is
// cabin.js's and is never touched.

import * as THREE from 'three';
import { G, U, Q, INDOOR_GAIN } from './globals.js';
import { register } from './registry.js';
import { lights } from './lights.js';
import { textures } from './textures.js';
import { surface } from './surface.js';
import { addBox, addCyl, addPlatform, colliders } from './colliders.js';
import { events } from './events.js';
import { makeCanvas, canvasTexture, heightFieldTextures, tileFbm, tileVoronoi, radialTexture, drawTexture } from './proc.js';
import { rng, clamp, sat, lerp, smoothstep, damp, TAU } from './util.js';
import { FLOOR, LOFT, LOFT_T, EAVE, HX, HZ, GABLE_GLASS_X, ROOMS, PARTITIONS, MUD_PARTITION, DOOR_H, DOOR_W,
  STAIR, BALCONY, FIREPLACE, SLIDER, WINDOWS, PROPS, roofUnderY, roomAt } from './layout.js';
import { models } from './models.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------------------------
// Constants taken from the plan
// ---------------------------------------------------------------------------------------------
const IN_X = 6.7, IN_Z = 5.2;            // the inner faces of the log walls
const RISE = (LOFT - FLOOR) / STAIR.risers;   // 0.18125 m: 16 risers reach the loft exactly
const TREAD = STAIR.tread;
const ROOM_KEYS = ['great', 'dining', 'kitchen', 'bath', 'bedroom', 'bunk', 'nook'];
const MUD_WALL = { x0: 3.5, x1: 4.5 };   // the half wall of the mudroom (the opening is x 4.5..5.7)

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------------------------
// The public interface
// ---------------------------------------------------------------------------------------------
export const interior = {
  ready: false,
  doors: [],
  floorAt(x, y, z) {
    if (!(x >= -IN_X && x <= IN_X && z >= -IN_Z && z <= IN_Z)) return null;
    // the stair band: the exact riser profile, so the walker's feet land on the treads
    if (x >= STAIR.x0 && x <= STAIR.x1 && z >= STAIR.zTop && z <= STAIR.zBottom) return stairY(z);
    // the loft
    if (z < BALCONY.z && y > LOFT - 0.6) return LOFT;
    return FLOOR;
  },
  update(dt, t) { updateInterior(dt, t); },
  // what the check and the walk-mode start button use
  stairY,
};

// The height of the stair surface at a given z: 16 risers of RISE, 15 treads of TREAD.
export function stairY(z) {
  if (z >= STAIR.zBottom) return FLOOR;
  const i = Math.min(STAIR.risers, Math.floor((STAIR.zBottom - z) / TREAD) + 1);
  return FLOOR + i * RISE;
}

// ---------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------
const M = {};          // the palette the furniture builders draw from
const B = {};          // geometry buckets, one per material
const meshes = [];     // every mesh this module adds (for the NaN scan)
const anchors = [];    // every piece of furniture: its lowest point and the floor it stands on
let levelCanvas = null, levelCtx = null, levelTex = null;
const lastLevels = {};

function bucket(name) { if (!B[name]) B[name] = []; return B[name]; }

// A drawn material: colour + normal (+ roughness) from one height field.
function drawn(size, height, colour, opts = {}) {
  const t = heightFieldTextures(size, height, colour, { bump: opts.bump || 2.0, rough: opts.rough || null, seed: opts.seed || 0 });
  if (opts.repeat) for (const tx of [t.map, t.normalMap, t.roughnessMap]) if (tx) tx.repeat.set(opts.repeat, opts.repeat);      // the UVs are in metres: how many tiles to the metre
  const p = { map: t.map, normalMap: t.normalMap, roughness: opts.roughness === undefined ? 0.85 : opts.roughness, metalness: 0, vertexColors: true };
  if (t.roughnessMap) p.roughnessMap = t.roughnessMap;
  const mat = new THREE.MeshStandardMaterial(p);
  mat.name = opts.name || 'drawn';
  return surface(mat, { indoor: true, id: opts.id || opts.name || 'drawn', vertexHook: opts.hook || '' });
}

// The pool of light: one texture whose columns carry the level of each room, so every lamp shade
// and bulb in the scene glows with its own room's light and still costs one draw call.
function buildLevelTexture() {
  levelCanvas = makeCanvas(16, 4);
  levelCtx = levelCanvas.getContext('2d');
  levelTex = canvasTexture(levelCanvas, { srgb: false, wrap: false, mip: false });
  levelTex.channel = 1;                 // the room code rides in the uv1 channel
  for (let i = 0; i < ROOM_KEYS.length; i++) {
    levelCtx.fillStyle = '#000000';
    levelCtx.fillRect(i * 2, 0, 2, 4);
  }
  levelTex.needsUpdate = true;
}

function buildMaterials() {
  // the scans, dry copies
  M.floor = textures.material('floor', { indoor: true, vertexColors: true, roughness: 0.8 });
  M.wood = textures.material('logs', { indoor: true, vertexColors: true, roughness: 0.85 });
  M.stone = textures.material('stone', { indoor: true, vertexColors: true, roughness: 0.9 });

  const S = Q.low ? 256 : 512;

  // leather: a fine grain with the creases and the lighter wear on the raised parts
  const leatherH = (u, v) => {
    const d = tileVoronoi(u, v, 32, 7);
    const cell = smoothstep(0.02, 0.30, d[1] - d[0]);
    const crease = Math.pow(1 - Math.abs(tileFbm(u, v, 4, 4, 11) * 2 - 1), 4);
    return cell * 0.32 + crease * 0.68;                 // the creases carry the leather; the grain is a fine pebble, not scales
  };
  const leatherC = (u, v, h) => {
    const wear = tileFbm(u, v, 3, 3, 23);
    const k = 0.62 + h * 0.55 + wear * 0.25;
    return [Math.min(255, 108 * k), Math.min(255, 55 * k), Math.min(255, 34 * k)];
  };
  M.leather = drawn(S, leatherH, leatherC, { bump: 1.3, roughness: 0.62, name: 'leather', id: 'leather', repeat: 2 });

  // wool: a woven weave with a little slub in the thread
  const weaveH = (u, v) => {
    const a = Math.sin(u * Math.PI * 2 * 32) * 0.5 + 0.5;      // 32 threads to the tile: a power of two, so every mip level holds whole threads
    const b = Math.sin(v * Math.PI * 2 * 32) * 0.5 + 0.5;
    const slub = tileFbm(u, v, 10, 3, 5);
    return (a * 0.5 + b * 0.5) * 0.65 + slub * 0.35;
  };
  const weaveC = (u, v, h) => {
    const k = 0.80 + h * 0.30;
    return [Math.min(255, 214 * k), Math.min(255, 208 * k), Math.min(255, 198 * k)];
  };
  M.fabric = drawn(S, weaveH, weaveC, { bump: 1.5, roughness: 0.92, name: 'fabric', id: 'fabric', repeat: 4 });      // four tiles to the metre: about 130 threads to the metre
  M.coatCloth = drawn(S, weaveH, weaveC, { bump: 0.7, roughness: 0.95, name: 'coatcloth', id: 'fabric', repeat: 12 });      // the coats: 2.6 mm threads, too fine to read as a grid (same shader as the wool)

  // wicker: a drawn over-under weave
  M.wicker = (() => {
    const c = makeCanvas(S, S);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#9d7c4c'; ctx.fillRect(0, 0, S, S);
    const n = 11, cell = S / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const over = (i + j) % 2 === 0;
      const g = ctx.createLinearGradient(i * cell, j * cell, over ? (i + 1) * cell : i * cell, over ? j * cell : (j + 1) * cell);
      g.addColorStop(0, '#7d5f37'); g.addColorStop(0.5, '#c9a268'); g.addColorStop(1, '#7d5f37');
      ctx.fillStyle = g;
      if (over) ctx.fillRect(i * cell, j * cell + cell * 0.12, cell, cell * 0.76);
      else ctx.fillRect(i * cell + cell * 0.12, j * cell, cell * 0.76, cell);
    }
    const tex = canvasTexture(c);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, vertexColors: true });
    mat.name = 'wicker';
    return surface(mat, { indoor: true, id: 'wicker' });
  })();

  // the rug: a woven kilim with a border and a simple motif
  M.rug = (() => {
    const c = makeCanvas(S, S);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#7a3f32'; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = '#2f4356'; ctx.lineWidth = S * 0.06;
    ctx.strokeRect(S * 0.09, S * 0.09, S * 0.82, S * 0.82);
    ctx.strokeStyle = '#c8a05a'; ctx.lineWidth = S * 0.02;
    ctx.strokeRect(S * 0.16, S * 0.16, S * 0.68, S * 0.68);
    ctx.fillStyle = '#b8553f';
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const x = S * (0.26 + i * 0.24), y = S * (0.26 + j * 0.24);
      ctx.beginPath(); ctx.moveTo(x, y - S * 0.07); ctx.lineTo(x + S * 0.07, y); ctx.lineTo(x, y + S * 0.07); ctx.lineTo(x - S * 0.07, y);
      ctx.closePath(); ctx.fill();
    }
    const tex = canvasTexture(c);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 });
    mat.name = 'rug';
    return surface(mat, { indoor: true, id: 'rug' });
  })();

  // the dog's coat: golden strands, darker along the back
  const furH = (u, v) => {
    const s = tileFbm(u * 0.35, v * 3.0, 26, 3, 31);
    const s2 = tileFbm(u * 0.35 + 3.1, v * 3.0, 26, 3, 37);
    return Math.abs(s - s2) * 1.4;
  };
  const furC = (u, v, h) => {
    const k = 0.72 + h * 0.5;
    return [Math.min(255, 190 * k), Math.min(255, 140 * k), Math.min(255, 74 * k)];
  };
  // the dog breathes about twenty times a minute (one cycle every three seconds) and sighs now and then.
  // The hook works in the dog's own frame: the ribcage lifts and the flank follows.
  const BREATH = [
    'float br = 0.5 + 0.5 * sin(uTime * 2.0943951);',
    'float sigh = pow(max(0.0, sin(uTime * 0.31 + 1.7)), 8.0);',
    'float kk = 1.0 + (br * 0.016 + sigh * 0.030);',
    'vec2 dd = transformed.xy - vec2(0.0, 0.215);',
    'float rr = length(dd);',
    'float aa = atan(dd.y, dd.x);',
    'float chest = smoothstep(1.30, 1.95, aa) * (1.0 - smoothstep(2.30, 2.85, aa)) * smoothstep(0.10, 0.20, rr);',
    'vec3 before = transformed;',
    'transformed.xy += (dd / max(rr, 0.001)) * (rr * (kk - 1.0) * chest);',
    'sWP.xyz += mat3(modelMatrix) * (transformed.xyz - before);',
  ].join('\n');
  M.fur = drawn(S, furH, furC, { bump: 2.6, roughness: 0.95, name: 'fur', id: 'fur', hook: BREATH });

  // plain materials
  M.metal = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.86, vertexColors: true }), { indoor: true, id: 'metal' });
  M.ceramic = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.0, vertexColors: true }), { indoor: true, id: 'ceramic' });
  M.paper = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0, vertexColors: true }), { indoor: true, id: 'paper' });
  M.book = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0, vertexColors: true }), { indoor: true, id: 'book' });
  M.leaf = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0, vertexColors: true, side: THREE.DoubleSide }), { indoor: true, id: 'leaf' });
  M.mirror = surface(new THREE.MeshStandardMaterial({ color: 0x9fb2bd, roughness: 0.09, metalness: 1.0, envMapIntensity: 0.5 }), { indoor: true, id: 'mirror' });
  M.glass = surface(new THREE.MeshStandardMaterial({ color: 0xdfeaee, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }), { indoor: true, id: 'glass' });

  // the lamps: the glow follows the room level through the emissive map
  buildLevelTexture();
  // the shade is a thin fabric cone: its inside is seen through the open top, lit by the bulb
  M.shade = surface(new THREE.MeshStandardMaterial({ color: 0xf1e6cf, roughness: 0.92, metalness: 0, emissive: 0xffb877, emissiveIntensity: 0.9 * INDOOR_GAIN, emissiveMap: levelTex, side: THREE.DoubleSide }), { indoor: true, id: 'shade' });
  M.bulb = surface(new THREE.MeshStandardMaterial({ color: 0xfff0d2, roughness: 0.4, metalness: 0, emissive: 0xffd9a0, emissiveIntensity: 2.4 * INDOOR_GAIN, emissiveMap: levelTex }), { indoor: true, id: 'bulb' });

  // the contact shadow decal
  const shadowTex = radialTexture(128, 0.12, 1.5, [0, 0, 0]);
  M.shadow = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.42, depthWrite: false, color: 0x0a0705 });
  M.shadow.name = 'contact';
}

// ---------------------------------------------------------------------------------------------
// Placing things
// ---------------------------------------------------------------------------------------------

// Drop a builder's group onto a floor: the piece's base sits on y, it is turned by ry, the colour
// darkens towards the base and the geometry goes into the bucket of its material.
function place(grp, x, y, z, ry = 0, opt = {}) {
  grp.position.set(x, y, z);
  grp.rotation.y = ry;
  grp.updateMatrixWorld(true);
  let low = Infinity, top = -Infinity, hx = 0, hz = 0;
  const v = new THREE.Vector3();
  grp.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox;
    // the piece's own footprint, measured in its own frame
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
      v.applyMatrix4(o.matrix);
      hx = Math.max(hx, Math.abs(v.x)); hz = Math.max(hz, Math.abs(v.z));
      low = Math.min(low, v.y); top = Math.max(top, v.y);
    }
    const g = models.prep(o.geometry.clone());
    g.applyMatrix4(o.matrixWorld);
    if (o.material === M.shade || o.material === M.bulb) setRoomUV(g, o.userData.room || 0);
    models.shade(g, y, opt.fade === undefined ? 0.28 : opt.fade, opt.amount === undefined ? 0.38 : opt.amount);
    bucket(o.material.uuid).push(g);
    bucket(o.material.uuid).mat = o.material;
  });
  if (opt.collide !== false) addBox(x, z, Math.max(hx, 0.05), Math.max(hz, 0.05), y, Math.max(y + top, y + 0.05), ry, opt.name || 'furniture');
  // The anchor remembers what the piece rests on. Usually that is the height the piece was placed at (its origin is its base);
  // opt.floor says otherwise (a box placed by its centre, a pillow on a cushion), and opt.kind says how it is held up:
  // 'floor' stands on it, 'soft' sinks a little into a cushion, 'hung' hangs from it.
  if (opt.anchor !== false) anchors.push({ name: opt.name || 'piece', x, z, base: y + low, top: y + top, floor: opt.floor !== undefined ? opt.floor : y, kind: opt.kind || 'floor' });
  return y + low;
}

// Put the room code in the uv1 channel so the emissive map can pick the right column.
function setRoomUV(geo, room) {
  const n = geo.attributes.position.count;
  const uv = new Float32Array(n * 2);
  const u = (2 * room + 1) / 16, v = 0.5;        // the middle of the room's two-pixel column
  for (let i = 0; i < n; i++) { uv[i * 2] = u; uv[i * 2 + 1] = v; }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
}

// A contact shadow on the floor under a piece.
function shadow(x, y, z, w, d, ry = 0) {
  const g = models.contactShadow(M, { w, d });
  g.position.set(x, y + 0.006, z);
  g.rotation.y = ry;
  g.updateMatrixWorld(true);
  g.traverse((o) => { if (o.isMesh) { const geo = models.prep(o.geometry.clone()); geo.applyMatrix4(o.matrixWorld); bucket(M.shadow.uuid).push(geo); bucket(M.shadow.uuid).mat = M.shadow; } });
}


// ---------------------------------------------------------------------------------------------
// The floors
// ---------------------------------------------------------------------------------------------

// One floor board: the scan's grain is offset per board so no two are alike.
function floorBoard(x0, x1, z0, z1, seed) {
  const g = models.chamfer(x1 - x0, 0.05, z1 - z0, 0.005);
  g.translate((x0 + x1) / 2, FLOOR - 0.025, (z0 + z1) / 2);
  models.metreUV(g);
  const r = rng(seed);
  const offU = r.range(0, 2.0), offV = r.range(0, 0.18);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + offU, uv.getY(i) + offV);
  const k = r.range(0.80, 1.14);
  models.tint(g, k, k * 0.985, k * 0.955);
  return g;
}

function push(mat, geo) { bucket(mat.uuid).push(geo); bucket(mat.uuid).mat = mat; }

// The floor runs TUCK under the first log of every wall. A log's flat bottom is only 15 cm wide and its inner edge lies 22.5 cm
// behind the room's nominal face (the wall's centre line is at HX / HZ, the flat reaches 7.5 cm either side of it), so without
// the floor under its belly a slot opens between the floor's edge and the wall and the stone foundation outside shows through
// it, lit by the sky. TUCK = 0.30 puts the floor's edge on the wall's centre line, under the log, which rests on the boards.
const TUCK = 0.30;

// The ground floor: planks everywhere, stone flags in the bathroom.
function buildGroundFloor() {
  const bw = 0.235;
  let seed = 101;
  for (let z = -IN_Z - TUCK; z < IN_Z - 0.001; ) {
    const z1 = Math.min(z + bw, IN_Z);
    const inBath = z1 <= 0.201;
    const xEnd = inBath ? 3.4 : IN_X + TUCK;
    let x = -IN_X - TUCK;
    while (x < xEnd - 0.001) {
      const len = 2.1 + ((seed * 37) % 7) * 0.41;
      const xe = Math.min(x + len, xEnd);
      push(M.floor, floorBoard(x, xe, z, z1, seed));
      x = xe; seed++;
    }
    z = z1;
  }
  // under the front wall's log bays (the glass bays stand on their sills, the slider on its threshold): the floor runs to the
  // wall's centre line, under the first log
  push(M.floor, floorBoard(-IN_X - TUCK, -GABLE_GLASS_X - 0.1, IN_Z, IN_Z + TUCK, seed++));
  push(M.floor, floorBoard(GABLE_GLASS_X + 0.1, IN_X + TUCK, IN_Z, IN_Z + TUCK, seed++));
  // the bathroom: stone flags
  const t = 0.55;
  let s = 7;
  for (let x = 3.4; x < IN_X + TUCK - 0.001; x += t) {
    for (let z = -IN_Z - TUCK; z < 0.2 - 0.001; z += t) {
      const x1 = Math.min(x + t, IN_X + TUCK), z1 = Math.min(z + t, 0.2);
      const g = models.chamfer(x1 - x - 0.014, 0.05, z1 - z - 0.014, 0.007);
      g.translate((x + x1) / 2, FLOOR - 0.025, (z + z1) / 2);
      models.metreUV(g);
      const r = rng(s++);
      const k = r.range(0.78, 1.16);
      models.tint(g, k, k * 1.01, k * 1.02);
      push(M.stone, g);
    }
  }
}

// The loft floor: boards over log joists, seen from the great room below.
function buildLoftFloor() {
  const under = LOFT - LOFT_T;                 // 5.85: the underside of the loft
  // the joists, running north-south, every 62 cm
  for (let x = -IN_X + 0.34; x <= IN_X - 0.34; x += 0.62) {
    const g = models.pole(x, under + 0.10, -IN_Z - 0.25, x, under + 0.10, BALCONY.z, 0.10, 0.10, 9);      // the north ends run into the log wall
    models.metreUV(g);
    const r = rng(Math.round((x + 10) * 97));
    const k = r.range(0.86, 1.1);
    models.tint(g, k, k * 0.97, k * 0.93);
    push(M.wood, g);
  }
  // the rim beam along the balcony edge
  const beam = models.pole(-IN_X - 0.25, under + 0.10, BALCONY.z, IN_X + 0.25, under + 0.10, BALCONY.z, 0.10, 0.10, 9);      // ...and so do the beam's ends
  models.metreUV(beam); models.tint(beam, 1, 0.98, 0.94);
  push(M.wood, beam);
  // the boards (they run under the log above the loft, like the ground floor)
  const bw = 0.235;
  let seed = 401;
  for (let z = -IN_Z - TUCK; z < BALCONY.z - 0.001; ) {
    const z1 = Math.min(z + bw, BALCONY.z);
    let x = -IN_X - TUCK;
    while (x < IN_X + TUCK - 0.001) {
      const len = 2.3 + ((seed * 29) % 6) * 0.45;
      const xe = Math.min(x + len, IN_X + TUCK);
      const g = models.chamfer(xe - x, 0.05, z1 - z, 0.005);
      g.translate((x + xe) / 2, LOFT - 0.025, (z + z1) / 2);
      models.metreUV(g);
      const r = rng(seed);
      const offU = r.range(0, 2.0), offV = r.range(0, 0.18);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + offU, uv.getY(i) + offV);
      const k = r.range(0.84, 1.12);
      models.tint(g, k, k * 0.99, k * 0.96);
      push(M.floor, g);
      x = xe; seed++;
    }
    z = z1;
  }
}

// ---------------------------------------------------------------------------------------------
// The partitions and the doors
// ---------------------------------------------------------------------------------------------

// A wall panel between two points: a core, a facing and a collider.
function wallPanel(x0, z0, x1, z1, y0, y1, face, tag) {
  const w = Math.abs(x1 - x0), d = Math.abs(z1 - z0);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const g = models.chamfer(w, y1 - y0, d, 0.008);
  g.translate(cx, (y0 + y1) / 2, cz);
  models.metreUV(g);
  models.tint(g, 1, 0.97, 0.92);
  push(M.wood, g);
  if (face) {
    const fg = models.chamfer(face.w, y1 - y0 - 0.02, face.d, 0.006);
    fg.translate(face.x, (y0 + y1) / 2, face.z);
    models.metreUV(fg);
    models.tint(fg, 0.95, 0.94, 0.92);
    push(M.stone, fg);
  }
  addBox(cx, cz, w / 2, d / 2, y0, y1, 0, tag);
}

function buildPartitions() {
  for (const p of PARTITIONS) {
    const alongZ = (p.z1 - p.z0) > (p.x1 - p.x0);
    const y0 = p.level === 0 ? FLOOR : LOFT;
    const y1 = p.level === 0 ? LOFT - LOFT_T : LOFT + 2.55;
    const bath = (p.id === 'bathW' || p.id === 'bathS');
    const segs = [];
    if (p.door) {
      const a = alongZ ? p.z0 : p.x0, b = alongZ ? p.z1 : p.x1;
      const g0 = alongZ ? p.door.z0 : p.door.x0, g1 = alongZ ? p.door.z1 : p.door.x1;
      segs.push([a, g0], [g1, b]);
    } else segs.push([alongZ ? p.z0 : p.x0, alongZ ? p.z1 : p.x1]);
    for (const [s0, s1] of segs) {
      if (s1 - s0 < 0.005) continue;
      const x0 = alongZ ? p.x0 : s0, x1 = alongZ ? p.x1 : s1;
      const z0 = alongZ ? s0 : p.z0, z1 = alongZ ? s1 : p.z1;
      let face = null;
      if (p.id === 'bathW') face = { x: 3.375, z: (z0 + z1) / 2, w: 0.05, d: z1 - z0 };
      if (p.id === 'bathS') face = { x: (x0 + x1) / 2, z: 0.225, w: x1 - x0, d: 0.05 };
      wallPanel(x0, z0, x1, z1, y0, y1, face, 'partition.' + p.id);
    }
  }
  // the half-height log wall of the mudroom (the opening at x 4.5..5.7 is the way through)
  const n = 5;
  for (let i = 0; i < n; i++) {
    const y = FLOOR + 0.11 + i * 0.215;
    const g = models.pole(MUD_WALL.x0, y, 2.6, MUD_WALL.x1, y, 2.6, 0.108, 0.108, 10);
    models.metreUV(g);
    const k = 0.92 + (i % 2) * 0.08;
    models.tint(g, k, k * 0.98, k * 0.94);
    push(M.wood, g);
  }
  addBox((MUD_WALL.x0 + MUD_WALL.x1) / 2, 2.6, (MUD_WALL.x1 - MUD_WALL.x0) / 2, 0.11, FLOOR, FLOOR + 1.1, 0, 'partition.mud');
}

// A hinged door in a gap. axis 'z': the wall runs along z; axis 'x': the wall runs along x.
// The leaf hangs on a hinge at one end of the gap and swings away from whoever walks up to it.
function addDoor(id, axis, cx, cz, level, y, w, h) {
  const leaf = models.doorLeaf(M, { w, h });
  const grp = new THREE.Group();
  const base = axis === 'z' ? -Math.PI / 2 : 0;
  // the hinge is at the start of the gap; the leaf runs along +z (axis 'z') or +x (axis 'x')
  const off = -w / 2;
  grp.position.set(cx + (axis === 'x' ? off : 0), y, cz + (axis === 'z' ? off : 0));
  grp.rotation.y = base;
  for (const ch of leaf.children) {
    const m = new THREE.Mesh(ch.geometry.clone(), ch.material);
    m.position.copy(ch.position); m.rotation.copy(ch.rotation); m.scale.copy(ch.scale);
    grp.add(m);
  }
  grp.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  grp.name = 'interior.door.' + id;
  meshes.push(grp);
  G.scene.add(grp);
  const d = { id, x: cx, y, z: cz, w, h, axis, level, open: 0, swing: 1, target: 0, grp, base };
  interior.doors.push(d);
  return d;
}

function buildDoors() {
  for (const p of PARTITIONS) {
    if (!p.door) continue;
    const alongZ = (p.z1 - p.z0) > (p.x1 - p.x0);
    const y = p.level === 0 ? FLOOR : LOFT;
    const w = alongZ ? (p.door.z1 - p.door.z0) : (p.door.x1 - p.door.x0);
    const cx = alongZ ? (p.x0 + p.x1) / 2 : (p.door.x0 + p.door.x1) / 2;
    const cz = alongZ ? (p.door.z0 + p.door.z1) / 2 : (p.z0 + p.z1) / 2;
    addDoor(p.id, alongZ ? 'z' : 'x', cx, cz, p.level, y, w, DOOR_H);
  }
}

// ---------------------------------------------------------------------------------------------
// The stair and the railings
// ---------------------------------------------------------------------------------------------

function buildStair() {
  const g = models.stairFlight(M, { x0: STAIR.x0, x1: STAIR.x1, zBottom: STAIR.zBottom, zTop: STAIR.zTop, risers: STAIR.risers, tread: TREAD, rise: RISE, y0: FLOOR });
  const gl = new THREE.Group();
  gl.add(g);
  // the stair and the two railings are built in place, at the origin: their colliders are the ones added below, not a box around
  // the origin (which would wall off the middle of the kitchen and the whole line under the balcony)
  const low = place(gl, 0, 0, 0, 0, { name: 'stair', anchor: false, collide: false });
  void low;
  // the twig railing along the open (west) side of the stair
  const rail = models.railing(M, { a: [STAIR.x0 + 0.02, FLOOR, STAIR.zBottom], b: [STAIR.x0 + 0.02, LOFT, STAIR.zTop], h: 0.98, bays: 6, seed: 9 });
  const rg = new THREE.Group(); rg.add(rail);
  place(rg, 0, 0, 0, 0, { name: 'stairrail', anchor: false, collide: false });
  // the collider: a thin fence along the stair's west edge, stepped with the flight
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const z1 = STAIR.zBottom - (STAIR.zBottom - STAIR.zTop) * (i / steps);
    const z2 = STAIR.zBottom - (STAIR.zBottom - STAIR.zTop) * ((i + 1) / steps);
    const y = stairY((z1 + z2) / 2);
    addBox(STAIR.x0 + 0.015, (z1 + z2) / 2, 0.03, (z1 - z2) / 2, y + 0.05, y + 1.02, 0, 'stair.rail');
  }
  // the loft balcony railing, with the gap at the top of the stair
  const bal = models.railing(M, { a: [-IN_X + 0.05, LOFT, BALCONY.z], b: [BALCONY.x1, LOFT, BALCONY.z], h: 1.0, bays: 11, seed: 4 });
  const bg = new THREE.Group(); bg.add(bal);
  place(bg, 0, 0, 0, 0, { name: 'balcony', anchor: false, collide: false });
  addBox((-IN_X + BALCONY.x1) / 2, BALCONY.z, (BALCONY.x1 + IN_X) / 2, 0.05, LOFT, LOFT + 1.04, 0, 'balcony.rail');
}


// ---------------------------------------------------------------------------------------------
// The furniture
// ---------------------------------------------------------------------------------------------

// Place a piece, give it a contact shadow, and register it with the walker.
function put(grp, x, y, z, ry, name, sh, opt) {
  place(grp, x, y, z, ry, Object.assign({ name: name }, opt || {}));
  if (sh) shadow(x, y, z, sh[0], sh[1], ry);
}
const SOFT = (floor) => ({ kind: 'soft', floor });          // a pillow or a quilt: it rests on a cushion and sinks into it a little
const HUNG = { kind: 'hung', collide: false };               // a lamp that hangs from the ceiling: too high to walk into

// A piece that changes with the season: it keeps its own mesh so it can be shown or hidden.
function seasonal(grp, x, y, z, ry, seasons, name) {
  grp.position.set(x, y, z);
  grp.rotation.y = ry;
  grp.updateMatrixWorld(true);
  const holder = new THREE.Group();
  holder.name = 'interior.' + name;
  grp.traverse((o) => {
    if (!o.isMesh) return;
    const g = models.prep(o.geometry.clone());
    g.applyMatrix4(o.matrixWorld);
    models.shade(g, y, 0.25, 0.35);
    const m = new THREE.Mesh(g, o.material);
    m.castShadow = true; m.receiveShadow = true;
    holder.add(m);
  });
  holder.userData.seasons = seasons;
  G.scene.add(holder);
  meshes.push(holder);
  seasonalPieces.push(holder);
  return holder;
}
const seasonalPieces = [];

// A piece that keeps its own mesh (so it can move or animate in its own frame).
function dynamic(grp, x, y, z, ry, name) {
  grp.position.set(x, y, z);
  grp.rotation.y = ry;
  grp.updateMatrixWorld(true);
  const holder = new THREE.Group();
  holder.name = 'interior.' + name;
  for (const ch of grp.children) {
    if (!ch.isMesh) continue;
    const m = new THREE.Mesh(ch.geometry.clone(), ch.material);
    m.position.copy(ch.position); m.rotation.copy(ch.rotation); m.scale.copy(ch.scale);
    m.castShadow = true; m.receiveShadow = true;
    holder.add(m);
  }
  G.scene.add(holder);
  meshes.push(holder);
  return holder;
}

// A lamp: the piece, its shadow, the glow (through the emissive map) and the real light.
// LAMP_GAIN scales every lamp: a 60 W bulb is about 70 cd, and the pools had to read as light on the walls at the exposure the
// night scenes use (lookdev pass 01: the lit rooms were 2 to 3 times too dark).
const LAMP_GAIN = 2.2 * INDOOR_GAIN;
function lamp(grp, x, y, z, ry, room, bulbY, light, name, sh, opt) {
  put(grp, x, y, z, ry, name, sh, opt);
  if (light) lights.add({ pos: [x, y + bulbY, z], color: light.color || 0xffb070, intensity: light.i * LAMP_GAIN, range: light.r, room: ROOM_KEYS[room], indoor: true });
}

// The great room: the fire, the leather, the wingback, the rug, the tree spot left clear.
function buildGreatRoom() {
  const R = 0;   // the index of the great room in ROOM_KEYS
  // the rug in front of the fire
  put(models.rug(M, { w: 3.3, d: 2.7, r: 0.22 }), -3.75, FLOOR, 2.9, 0, 'rug.great', null, { collide: false });
  // the chesterfield, facing the fire
  put(models.chesterfield(M, { w: 2.06, d: 0.94 }), -2.95, FLOOR, 2.9, -Math.PI / 2, 'chesterfield', [2.3, 1.2]);
  // the pillows lie on the seat (0.47 above the floor) and sink a centimetre or two into the leather
  put(models.pillow(M, { w: 0.44, h: 0.15, d: 0.34, color: [0.55, 0.20, 0.16] }), -2.72, FLOOR + 0.53, 2.35, -Math.PI / 2 + 0.3, 'pillow.1', null, SOFT(FLOOR + 0.47));
  put(models.pillow(M, { w: 0.40, h: 0.14, d: 0.32, color: [0.72, 0.66, 0.54] }), -2.70, FLOOR + 0.53, 3.42, -Math.PI / 2 - 0.25, 'pillow.2', null, SOFT(FLOOR + 0.47));
  // the coffee table with the mugs that steam
  put(models.coffeeTable(M, { w: 1.12, d: 0.62, h: 0.44 }), -4.35, FLOOR, 2.9, Math.PI / 2, 'coffeetable', [1.3, 0.9]);
  const mugA = models.mug(M, { color: [0.84, 0.82, 0.78] });
  put(mugA, -4.35, FLOOR + 0.44, 2.62, 0.4, 'mug.1');
  steam(-4.35, FLOOR + 0.55, 2.62, 0.035);
  const mugB = models.mug(M, { color: [0.30, 0.40, 0.46] });
  put(mugB, -4.42, FLOOR + 0.44, 3.16, 1.9, 'mug.2');
  steam(-4.42, FLOOR + 0.55, 3.16, 0.035);
  put(models.openBook(M, { w: 0.30, h: 0.03, d: 0.22 }), -4.30, FLOOR + 0.455, 3.55, 0.25, 'book.open');
  // the wingback chair by the glass, with its ottoman and a blanket
  put(models.wingChair(M, { w: 0.88, d: 0.9, r: 0.16, g: 0.30, b: 0.17 }), -2.25, FLOOR, 4.45, -2.30, 'wingchair', [1.0, 1.1]);
  put(models.ottoman(M, { w: 0.58, d: 0.48, h: 0.40 }), -2.90, FLOOR, 3.95, -2.30, 'ottoman', [0.7, 0.6]);
  const blanket = models.blanket(M, { w: 0.62, l: 0.92, drop: 0.55, color: [0.45, 0.20, 0.13] });
  const bg = new THREE.Group(); bg.add(blanket);
  put(bg, -2.02, FLOOR + 0.72, 4.30, -2.30 + Math.PI / 2, 'blanket', null, { kind: 'soft', floor: FLOOR });      // thrown over the arm: it hangs down
  // the floor lamp beside it
  lamp(models.floorLamp(M, { h: 1.52, room: R }), -1.42, FLOOR, 4.72, 0, R, 1.38, { i: 2.3, r: 5.2 }, 'floorlamp', [0.4, 0.4]);
  // the side table and its lamp, at the north end of the sofa
  put(models.sideTable(M, { r: 0.28, h: 0.58 }), -2.95, FLOOR, 1.32, 0, 'sidetable', [0.6, 0.6]);
  lamp(models.tableLamp(M, { h: 0.52, room: R }), -2.95, FLOOR + 0.60, 1.32, 0, R, 0.48, { i: 1.7, r: 4.0 }, 'tablelamp', [0.35, 0.35]);
  // the rocking chair by the fire
  put(models.rocker(M, {}), -4.72, FLOOR, 1.42, -0.72, 'rocker', [0.8, 0.9]);
  // the wicker basket of logs on the hearth
  put(models.wickerBasket(M, { r: 0.26, h: 0.34 }), -5.68, FLOOR + 0.35, 3.62, 0.3, 'basket', [0.6, 0.6]);
  put(models.basketLogs(M, { n: 7, seed: 33 }), -5.68, FLOOR + 0.42, 3.62, 0.3, 'basketlogs');
  // the log mantel and what stands on it
  put(models.mantel(M, { len: 3.0, r: 0.14 }), -5.86, FLOOR + 1.5, 2.8, 0, 'mantel', [0.4, 3.0], { floor: FLOOR });      // a shelf on the wall: its origin is the log's centre line
  lamp(models.candle(M, { h: 0.22, room: R }), -5.86, FLOOR + 1.64, 1.62, 0, R, 0.26, { i: 0.55, r: 1.9, color: 0xffc487 }, 'mantel.candle1');
  lamp(models.candle(M, { h: 0.16, room: R }), -5.86, FLOOR + 1.64, 2.05, 0, R, 0.20, null, 'mantel.candle2');
  lamp(models.lantern(M, { h: 0.30, room: R }), -5.86, FLOOR + 1.64, 3.95, 0.4, R, 0.14, { i: 1.1, r: 2.6, color: 0xffbb70 }, 'mantel.lantern', [0.25, 0.25]);
  // the iron chandelier over the seating
  lamp(models.chandelier(M, { r: 0.44, n: 8, drop: 5.4, room: R }), -3.75, 11.0, 2.9, 0, R, -5.35, { i: 3.4, r: 7.0 }, 'chandelier.great', null, HUNG);
  // the bookcase tucked under the stair
  // the bookcase tucked under the top of the flight: it stands on the floor, its south end just clear of the stringer
  put(models.bookcase(M, { w: 0.86, d: 0.30, h: 1.92, shelves: 5 }), 6.49, FLOOR, 0.75, -Math.PI / 2, 'bookcase.stair', [0.4, 1.0]);
  put(models.books(M, { w: 0.74, h: 0.26, seed: 12 }), 6.46, FLOOR + 0.056, 0.75, -Math.PI / 2, 'books.1');
  put(models.books(M, { w: 0.74, h: 0.24, seed: 15 }), 6.46, FLOOR + 0.424, 0.75, -Math.PI / 2, 'books.2');
  // the sleeping dog on the rug (its own mesh: it breathes)
  dynamic(models.dog(M, { s: 1.0, ry: 0.0 }), -4.62, FLOOR + 0.02, 2.62, 0.9, 'dog');
  shadow(-4.62, FLOOR, 2.62, 1.05, 0.85, 0.9);
}

// The dining room: a log table with benches under an iron chandelier.
function buildDining() {
  const R = 1;
  put(models.logTable(M, { w: 1.9, d: 0.95, h: 0.75 }), -4.55, FLOOR, -2.65, 0, 'diningtable', [2.1, 1.2]);
  put(models.bench(M, { w: 1.85, d: 0.34, h: 0.45 }), -4.55, FLOOR, -3.42, 0, 'bench.1', [2.0, 0.5]);
  put(models.bench(M, { w: 1.85, d: 0.34, h: 0.45 }), -4.55, FLOOR, -1.88, 0, 'bench.2', [2.0, 0.5]);
  lamp(models.chandelier(M, { r: 0.36, n: 6, drop: 1.05, room: R }), -4.55, LOFT - LOFT_T, -2.65, 0, R, -1.0, { i: 2.6, r: 5.4 }, 'chandelier.dining', null, HUNG);
  // a bowl and two candles on the table
  put(models.vesselSink(M, { r: 0.17, h: 0.09 }), -4.55, FLOOR + 0.75, -2.65, 0, 'bowl');
  lamp(models.candle(M, { h: 0.2, room: R }), -4.10, FLOOR + 0.75, -2.95, 0, R, 0.24, null, 'dining.candle');
}

// The kitchen: sage cabinets, a copper hood, a retro fridge and an island with stools.
function buildKitchen() {
  const R = 2;
  put(models.cabinetRun(M, { w: 2.6, d: 0.62, h: 0.91, doors: 4 }), -1.15, FLOOR, -4.87, 0, 'cabinets.n', [2.7, 0.8]);
  put(models.cabinetRun(M, { w: 2.0, d: 0.62, h: 0.91, doors: 3 }), 2.86, FLOOR, -3.1, -Math.PI / 2, 'cabinets.e', [0.8, 2.1]);
  put(models.copperHood(M, { w: 1.25, h: 0.62, d: 0.64 }), -1.15, FLOOR + 1.52, -4.72, 0, 'hood', [1.4, 0.8]);
  // the range under the hood
  put(models.piece(models.rbox(0.9, 0.86, 0.6, 0.02, 1), M.metal), -1.15, FLOOR + 0.43, -4.85, 0, 'range', null, { floor: FLOOR });      // a box placed by its centre
  put(models.fridge(M, { w: 0.72, h: 1.86, d: 0.68 }), 2.72, FLOOR, -4.83, 0, 'fridge', [0.9, 0.9]);
  // the island with its stools
  put(models.island(M, { w: 1.9, d: 0.95, h: 0.91 }), 0.25, FLOOR, -2.25, 0, 'island', [2.0, 1.1]);
  put(models.stool(M, { h: 0.66 }), -0.25, FLOOR, -1.42, 0, 'stool.1', [0.4, 0.4]);
  put(models.stool(M, { h: 0.66 }), 0.75, FLOOR, -1.42, 0, 'stool.2', [0.4, 0.4]);
  lamp(models.pendant(M, { drop: 0.95, room: R }), -0.25, LOFT - LOFT_T, -2.25, 0, R, -1.05, { i: 2.0, r: 4.2 }, 'pendant.1', null, HUNG);
  lamp(models.pendant(M, { drop: 0.95, room: R }), 0.75, LOFT - LOFT_T, -2.25, 0, R, -1.05, { i: 2.0, r: 4.2 }, 'pendant.2', null, HUNG);
  // a kettle and a board on the counter
  put(models.vesselSink(M, { r: 0.13, h: 0.16 }), -1.9, FLOOR + 0.955, -4.8, 0, 'kettle');
  put(models.books(M, { w: 0.5, h: 0.05, seed: 41 }), -0.55, FLOOR + 0.95, -4.78, 0, 'recipebook');
}

// The bathroom: stone, a soaking tub, a glass shower, a live-edge vanity.
function buildBathroom() {
  const R = 3;
  put(models.tub(M, { l: 1.60, w: 0.80, h: 0.58 }), 5.18, FLOOR, -4.72, 0, 'tub', [1.7, 0.9]);
  put(models.vanity(M, { w: 1.62, d: 0.56, h: 0.88, seed: 5 }), 3.70, FLOOR, -2.62, Math.PI / 2, 'vanity', [0.7, 1.7]);
  put(models.mirror(M, { w: 1.02, h: 0.76 }), 3.43, FLOOR + 1.12, -2.62, Math.PI / 2, 'mirror');
  lamp(models.sconce(M, { room: R }), 3.42, FLOOR + 1.66, -3.22, Math.PI / 2, R, 0.10, { i: 2.6, r: 3.6 }, 'sconce.1');      // a small room with no ceiling lamp: the sconces carry it
  lamp(models.sconce(M, { room: R }), 3.42, FLOOR + 1.66, -2.02, Math.PI / 2, R, 0.10, { i: 2.1, r: 3.4 }, 'sconce.2');
  put(models.shower(M, { w: 1.3, d: 1.2, h: 2.05 }), 6.0, FLOOR, -0.95, Math.PI, 'shower', [1.4, 1.3]);
  put(models.toilet(M, {}), 6.28, FLOOR, -3.78, -Math.PI / 2, 'toilet', [0.6, 0.8]);
  put(models.rug(M, { w: 1.3, d: 0.8, r: 0.12 }), 4.55, FLOOR, -2.62, 0, 'rug.bath', null, { collide: false });
  put(models.towels(M, { n: 2 }), 3.44, FLOOR + 1.15, -1.35, Math.PI / 2, 'towels');
  put(models.plant(M, { h: 0.72, n: 9, seed: 18 }), 3.86, FLOOR, -4.82, 0, 'plant.bath', [0.4, 0.4]);
}

// The mudroom by the stair: a bench, and coats and boots that change with the season.
function buildMudroom() {
  // the bench stands against the half wall, under the coats (the east wall is the stair's)
  put(models.bench(M, { w: 1.0, d: 0.36, h: 0.45 }), 4.0, FLOOR, 2.93, 0, 'bench.mud', [1.1, 0.5]);
  // the hook rail on the half wall
  put(models.piece(models.rbox(1.0, 0.10, 0.05, 0.008, 1), M.wood), 4.0, FLOOR + 1.62, 2.72, 0, 'hookrail', null, { floor: FLOOR, collide: false });      // a rail on the wall: the half wall below it is the obstacle
  for (let i = 0; i < 4; i++) {
    const hook = models.pole(3.62 + i * 0.25, FLOOR + 1.62, 2.74, 3.62 + i * 0.25, FLOOR + 1.50, 2.80, 0.012, 0.010, 6);
    const hg = new THREE.Group(); hg.add(models.piece(hook, M.metal));      // a Group takes objects, not geometry
    put(hg, 0, 0, 0, 0, 'hook.' + i, null, { anchor: false, collide: false });
  }
  // the coats: a heavy one for the cold seasons, a light one for the warm ones
  const heavy = new THREE.Group();
  heavy.add(models.coat(M, { len: 1.05, color: [0.23, 0.28, 0.34], hood: true }));
  heavy.add(models.coat(M, { len: 0.92, color: [0.40, 0.25, 0.17], hood: true }));
  heavy.children[1].position.set(0.75, 0, 0.012);      // the second coat hangs on the fourth hook, clear of the first
  seasonal(heavy, 3.62, FLOOR + 1.52, 2.80, 0, ['winter', 'autumn'], 'coats.heavy');
  const light = new THREE.Group();
  light.add(models.coat(M, { len: 0.72, color: [0.55, 0.58, 0.50] }));
  light.add(models.coat(M, { len: 0.66, color: [0.62, 0.44, 0.30] }));
  light.children[1].position.set(0.75, 0, 0.012);
  seasonal(light, 3.62, FLOOR + 1.52, 2.80, 0, ['spring', 'summer'], 'coats.light');
  // the boots
  const bootsW = new THREE.Group();
  bootsW.add(models.boot(M, { color: [0.22, 0.18, 0.15] }));
  bootsW.add(models.boot(M, { color: [0.22, 0.18, 0.15] }));
  bootsW.children[0].position.set(-0.10, 0, 0); bootsW.children[1].position.set(0.10, 0, 0.02);      // a pair, side by side, in front of the bench
  seasonal(bootsW, 3.95, FLOOR, 3.34, 0.3, ['winter', 'autumn'], 'boots.winter');
  const bootsS = new THREE.Group();
  bootsS.add(models.boot(M, { color: [0.46, 0.38, 0.30] }));
  bootsS.add(models.boot(M, { color: [0.46, 0.38, 0.30] }));
  bootsS.children[0].position.set(-0.10, 0, 0); bootsS.children[1].position.set(0.10, 0, 0.02);
  seasonal(bootsS, 3.95, FLOOR, 3.34, 0.3, ['spring', 'summer'], 'boots.summer');
  // a little shelf with the keys, on the south wall (clear of the way to the stair)
  put(models.piece(models.rbox(0.36, 0.04, 0.22, 0.006, 1), M.wood), 4.55, FLOOR + 1.35, 5.08, 0, 'mud.shelf', null, { floor: FLOOR });
}


// The loft: the bedroom, the bunks, the landing and the reading nook.
function buildLoft() {
  const R = 4;
  // the main bedroom
  // the bed's head is against the west wall, between the two windows; the door on the east side opens onto its foot
  put(models.rug(M, { w: 2.1, d: 2.1, r: 1.05 }), -3.9, LOFT, -2.5, 0, 'rug.bed', null, { collide: false });
  put(models.bed(M, { w: 1.62, l: 2.06 }), -5.61, LOFT, -2.5, Math.PI / 2, 'bed', [2.3, 1.8]);
  put(models.duvet(M, { w: 1.60, l: 1.35, h: 0.17, color: [0.33, 0.44, 0.38] }), -5.175, LOFT + 0.55, -2.5, Math.PI / 2, 'duvet', null, SOFT(LOFT + 0.54));
  put(models.pillow(M, { w: 0.56, h: 0.15, d: 0.40, color: [0.88, 0.85, 0.79] }), -6.29, LOFT + 0.605, -2.88, Math.PI / 2, 'pillow.bed.1', null, SOFT(LOFT + 0.54));
  put(models.pillow(M, { w: 0.56, h: 0.15, d: 0.40, color: [0.88, 0.85, 0.79] }), -6.29, LOFT + 0.605, -2.12, Math.PI / 2, 'pillow.bed.2', null, SOFT(LOFT + 0.54));
  put(models.nightstand(M, { w: 0.46, d: 0.40, h: 0.56 }), -6.38, LOFT, -3.60, Math.PI / 2, 'nightstand.1', [0.5, 0.5]);
  lamp(models.tableLamp(M, { h: 0.50, room: R }), -6.38, LOFT + 0.56, -3.60, 0, R, 0.46, { i: 2.2, r: 4.2 }, 'lamp.bed');
  put(models.nightstand(M, { w: 0.46, d: 0.40, h: 0.56 }), -6.38, LOFT, -1.40, Math.PI / 2, 'nightstand.2', [0.5, 0.5]);
  lamp(models.tableLamp(M, { h: 0.50, room: R }), -6.38, LOFT + 0.56, -1.33, 0, R, 0.46, { i: 1.5, r: 3.6 }, 'lamp.bed2');
  put(models.books(M, { w: 0.16, h: 0.05, seed: 61 }), -6.34, LOFT + 0.58, -1.53, 0.2, 'books.bed');
  put(models.dresser(M, { w: 1.24, d: 0.48, h: 0.84, rows: 3 }), -5.70, LOFT, -4.94, 0, 'dresser', [1.4, 0.6]);
  put(models.rug(M, { w: 0.9, d: 0.6, r: 0.1 }), -5.70, LOFT + 0.86, -4.94, 0, 'runner.bed', null, { collide: false });

  // the bunk room
  const R2 = 5;
  put(models.bunkBed(M, { w: 1.02, l: 2.02, low: 0.42, high: 1.42 }), 2.36, LOFT, -3.35, 0, 'bunk', [1.2, 2.2]);
  put(models.quilt(M, { w: 1.0, l: 1.4, h: 0.12, color: [0.48, 0.19, 0.16] }), 2.36, LOFT + 0.62, -3.10, 0, 'quilt.1', null, SOFT(LOFT + 0.61));      // on the mattresses (their tops are at 0.61 and 1.61)
  put(models.quilt(M, { w: 1.0, l: 1.4, h: 0.12, color: [0.26, 0.32, 0.40] }), 2.36, LOFT + 1.62, -3.10, 0, 'quilt.2', null, SOFT(LOFT + 1.61));
  put(models.desk(M, { w: 1.18, d: 0.58, h: 0.75 }), 3.86, LOFT, -4.86, 0, 'desk', [1.3, 0.7]);
  put(models.chair(M, {}), 3.86, LOFT, -4.20, Math.PI, 'deskchair', [0.6, 0.6]);
  lamp(models.tableLamp(M, { h: 0.44, room: R2 }), 4.28, LOFT + 0.75, -4.86, 0, R2, 0.40, { i: 2.0, r: 3.8 }, 'lamp.bunk');
  put(models.teddyBear(M, { s: 0.30 }), 3.44, LOFT + 0.78, -4.80, 0.6, 'teddy');
  put(models.books(M, { w: 0.3, h: 0.06, seed: 77 }), 3.42, LOFT + 0.77, -4.94, 0.2, 'books.bunk');

  // the landing
  put(models.rug(M, { w: 1.0, d: 2.6, r: 0.12 }), 0.0, LOFT, -2.6, 0, 'rug.landing', null, { collide: false });
  put(models.bench(M, { w: 0.9, d: 0.32, h: 0.44 }), -1.18, LOFT, -4.90, 0, 'bench.landing', [1.0, 0.5]);
  put(models.plant(M, { h: 0.85, n: 11, seed: 26 }), 1.24, LOFT, -4.86, 0, 'plant.landing', [0.4, 0.4]);
  put(models.piece(models.rbox(0.44, 0.36, 0.34, 0.02, 1), M.wood), 1.28, LOFT + 0.18, -3.30, 0.2, 'trunk', null, { floor: LOFT });      // a box placed by its centre

  // the reading nook by the east window
  const R3 = 6;
  put(models.rug(M, { w: 1.6, d: 1.6, r: 0.8 }), 5.6, LOFT, -2.9, 0, 'rug.nook', null, { collide: false });
  put(models.wingChair(M, { w: 0.80, d: 0.84, r: 0.30, g: 0.26, b: 0.24 }), 5.60, LOFT, -2.90, -Math.PI / 2, 'nookchair', [1.0, 1.0]);
  put(models.sideTable(M, { r: 0.26, h: 0.56 }), 4.86, LOFT, -2.90, 0, 'nooktable', [0.6, 0.6]);
  lamp(models.tableLamp(M, { h: 0.46, room: R3 }), 4.86, LOFT + 0.58, -2.90, 0, R3, 0.42, { i: 1.7, r: 3.6 }, 'lamp.nook');
  lamp(models.floorLamp(M, { h: 1.45, room: R3 }), 6.34, LOFT, -1.70, 0, R3, 1.30, { i: 1.9, r: 4.4 }, 'floorlamp.nook');
  put(models.bookcase(M, { w: 0.92, d: 0.28, h: 1.70, shelves: 4 }), 5.55, LOFT, -5.02, 0, 'bookcase.nook', [1.0, 0.4]);
  put(models.books(M, { w: 0.78, h: 0.24, seed: 91 }), 5.55, LOFT + 0.14, -4.88, 0, 'books.nook');
  put(models.books(M, { w: 0.78, h: 0.22, seed: 95 }), 5.55, LOFT + 0.55, -4.88, 0, 'books.nook.2');
}

// The lights that are not attached to a piece of furniture.
function buildLights() {
  // the hearth: the fire lights the whole room
  lights.add({
    pos: [-5.6, FLOOR + 0.9, 2.8], color: 0xff8a3c, intensity: 7 * INDOOR_GAIN, range: 11,
    on: () => (G.fire ? G.fire.hearth : 0), flicker: () => (G.fire ? G.fire.flicker : 1), indoor: true,
  });
}

// The steam over the mugs: more of it when it is colder outside.
function steam(x, y, z, r) {
  G.emitters.push({
    kind: 'steam', x, y, z, r, rate: 1.0,
    on: () => {
      const T = G.climate ? G.climate.T : 12;
      return sat((10 - T) / 10) * 0.85;
    },
  });
}

// ---------------------------------------------------------------------------------------------
// The per-frame work
// ---------------------------------------------------------------------------------------------

function updateInterior(dt, t) {
  const cam = G.camera.position;
  // the doors open for whoever walks up to them
  for (const d of interior.doors) {
    const onLevel = d.level === 0 ? cam.y < LOFT - 0.6 : cam.y >= LOFT - 0.6;
    const dist = Math.hypot(cam.x - d.x, cam.z - d.z);
    const want = (onLevel && dist < 1.8) ? 1 : 0;
    if (want !== d.target) {
      d.target = want;
      if (want === 1) d.swing = d.axis === 'z' ? (cam.x < d.x ? 1 : -1) : (cam.z > d.z ? -1 : 1);
      events.emit('door', { id: d.id, open: want });
    }
    d.open = damp(d.open, d.target, d.target > d.open ? 5.0 : 3.6, dt);
    d.grp.rotation.y = d.base + d.swing * d.open * (Math.PI / 2);
  }
  updateLevels();
  // the coats and the boots follow the season
  const season = G.climate ? G.climate.season : 'winter';
  for (const p of seasonalPieces) p.visible = p.userData.seasons.indexOf(season) >= 0;
}

// The lamp shades and bulbs glow with their own room's light.
function updateLevels() {
  let dirty = false;
  for (let i = 0; i < ROOM_KEYS.length; i++) {
    const k = ROOM_KEYS[i];
    const lv = lights.roomLevel(k);
    if (lastLevels[k] === undefined || Math.abs(lastLevels[k] - lv) > 0.012) dirty = true;
    lastLevels[k] = lv;
  }
  if (!dirty) return;
  for (let i = 0; i < ROOM_KEYS.length; i++) {
    const lv = Math.round(sat(lastLevels[ROOM_KEYS[i]]) * 255);
    levelCtx.fillStyle = 'rgb(' + lv + ',' + lv + ',' + lv + ')';
    levelCtx.fillRect(i * 2, 0, 2, 4);
  }
  levelTex.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------
// The automated check
// ---------------------------------------------------------------------------------------------

// Is the point free for the walker? (a circle of radius 0.3 m, 1.7 m tall)
function blocked(x, z, y) {
  for (const c of colliders) {
    if (c.y1 <= y + 0.05 || c.y0 >= y + 1.7) continue;
    if (c.type === 'box') {
      const dx = x - c.x, dz = z - c.z;
      const lx = dx * Math.cos(c.rot) - dz * Math.sin(c.rot);
      const lz = dx * Math.sin(c.rot) + dz * Math.cos(c.rot);
      if (Math.abs(lx) < c.hx + 0.3 && Math.abs(lz) < c.hz + 0.3) return true;
    } else if (c.type === 'cyl') {
      const dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz < (c.r + 0.3) * (c.r + 0.3)) return true;
    }
  }
  return false;
}

// The ceiling above a walkable surface.
function ceilingAt(x, z, y) {
  if (z < BALCONY.z && y < LOFT - LOFT_T - 0.05) return LOFT - LOFT_T;   // under the loft
  return roofUnderY(x);
}

G.tests.interior = () => {
  const res = { ok: true, bad: [], rooms: {}, lights: lights.cands.length, draws: 0, tris: 0, moduleDraws: 0, moduleTris: 0, minHeadroom: 0, doors: interior.doors.length, pieces: anchors.length };
  const bad = res.bad;
  // 1. no NaN in any matrix or vertex we added
  let nan = 0;
  for (const m of meshes) {
    m.updateMatrixWorld(true);
    const e = m.matrixWorld.elements;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) { nan++; break; }
  }
  for (const key in B) {
    for (const g of B[key]) {
      const p = g.attributes.position.array;
      for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) { nan++; break; }
      break;
    }
  }
  if (nan) bad.push(nan + ' objects have NaN in them');
  res.nan = nan;
  // 2. nothing sinks below the surface it rests on (a pillow may sink a little into a cushion; a hanging lamp has to hang from
  //    its hook and stay well above the floor)
  let sunk = 0;
  for (const a of anchors) {
    let why = null;
    if (a.kind === 'hung') {
      if (a.top > a.floor + 0.05) why = a.name + ' does not hang from its hook (' + a.top.toFixed(3) + ' > ' + a.floor.toFixed(2) + ')';
      else if (a.base < FLOOR + 1.2) why = a.name + ' hangs too low (' + a.base.toFixed(3) + ')';
    } else if (a.base < a.floor - (a.kind === 'soft' ? 0.09 : 0.03)) why = a.name + ' is sunk into the floor (' + a.base.toFixed(3) + ' < ' + a.floor.toFixed(2) + ')';
    if (why) { sunk++; bad.push(why); }
  }
  res.sunk = sunk;
  // 3. the flood fill: from just inside the front door to every room, the stair foot and the stair top
  const CELL = 0.15, R = 0.3;
  const nx = Math.ceil((IN_X * 2) / CELL), nz = Math.ceil((IN_Z * 2) / CELL);
  const keyOf = (i, j, k) => (i * nz + j) * 2 + k;
  const open = new Set(), seen = new Set();
  const head = new Float32Array(nx * nz * 2).fill(-1);
  const surf = new Float32Array(nx * nz * 2);
  const queue = [];
  const cellX = (i) => -IN_X + (i + 0.5) * CELL, cellZ = (j) => -IN_Z + (j + 0.5) * CELL;
  const surfacesAt = (x, z) => {
    const s0 = interior.floorAt(x, FLOOR, z), s1 = interior.floorAt(x, LOFT, z);
    const out = [];
    if (s0 === null) return out;
    out.push({ y: s0, k: 0 });
    if (s1 !== null && Math.abs(s1 - s0) > 0.01) out.push({ y: s1, k: 1 });
    return out;
  };
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = cellX(i), z = cellZ(j);
    for (const s of surfacesAt(x, z)) {
      const h = ceilingAt(x, z, s.y) - s.y;
      const id = keyOf(i, j, s.k);
      surf[id] = s.y; head[id] = h;
      if (h >= 2.1 && !blocked(x, z, s.y)) open.add(id);
    }
  }
  // the start: just inside the sliding door (the front door of the cabin), in the middle of the leaf that slides
  const si = Math.floor((0.7 + IN_X) / CELL), sj = Math.floor((5.05 + IN_Z) / CELL);
  const startK = surfacesAt(cellX(si), cellZ(sj)).map((s) => s.k);
  for (const k of startK) {
    const id = keyOf(si, sj, k);
    if (open.has(id)) { queue.push(id); seen.add(id); }
  }
  let minHead = Infinity;
  while (queue.length) {
    const id = queue.pop();
    const k = id % 2, r = Math.floor(id / 2), j = r % nz, i = Math.floor(r / nz);
    minHead = Math.min(minHead, head[id]);
    const x = cellX(i), z = cellZ(j);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
      for (const s of surfacesAt(cellX(ni), cellZ(nj))) {
        const nid = keyOf(ni, nj, s.k);
        if (seen.has(nid) || !open.has(nid)) continue;
        // the step between the two surfaces has to be climbable
        if (Math.abs(surf[nid] - surf[id]) > 0.45) continue;
        seen.add(nid); queue.push(nid);
      }
    }
  }
  res.minHeadroom = +(minHead === Infinity ? 0 : minHead).toFixed(2);
  if (res.minHeadroom < 2.1) bad.push('the headroom along the walk is only ' + res.minHeadroom + ' m');
  // the rooms it reaches
  const reached = {};
  for (const id of seen) {
    const r = Math.floor(id / 2), j = r % nz, i = Math.floor(r / nz);
    const x = cellX(i), z = cellZ(j);
    const rm = roomAt(x, surf[id], z);
    const rb = ROOMS[rm];
    // the cell has to be inside the room's own box, not just in its fallback
    if (rb && x >= rb.x0 && x <= rb.x1 && z >= rb.z0 && z <= rb.z1) reached[rm] = true;
  }
  for (const k in ROOMS) {
    res.rooms[k] = !!reached[k];
    if (!reached[k]) bad.push('the walker cannot reach the ' + k);
  }
  // the stair foot and the stair top
  const at = (x, z, y) => {
    const i = Math.floor((x + IN_X) / CELL), j = Math.floor((z + IN_Z) / CELL);
    for (const s of surfacesAt(cellX(i), cellZ(j))) if (Math.abs(s.y - y) < 0.25) return seen.has(keyOf(i, j, s.k));
    return false;
  };
  res.stairFoot = at(6.25, 4.15, stairY(4.15));
  res.stairTop = at(6.25, 0.55, stairY(0.55));
  if (!res.stairFoot) bad.push('the walker cannot reach the foot of the stair');
  if (!res.stairTop) bad.push('the walker cannot reach the top of the stair');
  // when a room or the stair cannot be reached, a map of the floor shows why: north at the top, west on the left, one character
  // per 15 cm cell ('o' reached, '.' free but not reached, 's' a stair tread, '#' blocked or too low)
  if (Object.keys(res.rooms).some((k) => !res.rooms[k]) || !res.stairFoot || !res.stairTop) {
    const mapOf = (k) => {
      const rows = [];
      for (let j = 0; j < nz; j++) {
        let s = '';
        for (let i = 0; i < nx; i++) { const id = keyOf(i, j, k); s += seen.has(id) ? 'o' : (open.has(id) ? '.' : (k === 0 && surf[id] > FLOOR + 0.01 ? 's' : '#')); }
        rows.push(s);
      }
      return rows;
    };
    res.map = { ground: mapOf(0), loft: mapOf(1) };
  }
  // 4. the lights, the draw calls and the triangles
  // Every lamp in the house is a candidate, so that whichever room the camera is in can be given real lights; the pool itself
  // is the brief's handful of real lights, and only the candidates that matter most to the camera are ever handed one.
  if (lights.cands.length > 32) bad.push(lights.cands.length + ' light candidates (the limit is 32)');
  let md = 0, mt = 0;
  for (const m of meshes) {
    if (m.isMesh) { md += 1; mt += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; }
    else {
      m.traverse((o) => { if (o.isMesh) { md += 1; mt += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; } });
    }
  }
  for (const key in B) {
    md += 1;
    let n = 0;
    for (const g of B[key]) n += g.attributes.position.count;
    mt += n / 3;
  }
  res.moduleDraws = md;
  res.moduleTris = Math.round(mt);
  const info = G.renderer ? G.renderer.info.render : null;
  res.draws = info ? info.calls : 0;
  res.tris = info ? info.triangles : 0;
  res.ok = bad.length === 0;
  return res;
};


function buildFurniture() {
  buildGreatRoom();
  buildDining();
  buildKitchen();
  buildBathroom();
  buildMudroom();
  buildLoft();
}

// Merge every bucket into one mesh: one draw call per material.
function flushBuckets() {
  for (const key in B) {
    const list = B[key];
    if (!list || !list.length) continue;
    const mat = list.mat;
    const geos = list.map((g) => models.prep(g));
    const geo = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!geo) { console.warn('interior: could not merge', mat && mat.name); continue; }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'interior.' + (mat && mat.name ? mat.name : key);
    if (mat === M.glass) { mesh.castShadow = false; mesh.renderOrder = 3; }
    if (mat === M.shadow) { mesh.castShadow = false; mesh.receiveShadow = false; mesh.renderOrder = 2; }
    // the inner faces of the logs and the floor lie against the outer logs and the ground: they receive the sun's patches, they need not cast
    if (mat && (mat.name === 'scan:logs:indoor' || mat.name === 'scan:floor:indoor')) mesh.castShadow = false;
    meshes.push(mesh);
    G.scene.add(mesh);
  }
}

// ---------------------------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------------------------
register('interior', async (progress) => {
  progress(0.04, 'Mixing the paint');
  buildMaterials();
  progress(0.12, 'Laying the floor');
  buildGroundFloor();
  progress(0.24, 'Raising the loft');
  buildLoftFloor();
  progress(0.34, 'Walling the rooms');
  buildPartitions();
  buildDoors();
  // a door remembers which way it was pushed open; a captured frame must not depend on the views rendered before it
  G.resets.push(() => { for (const d of interior.doors) { d.open = 0; d.target = 0; d.swing = 1; d.grp.rotation.y = d.base; } });
  progress(0.44, 'Building the stair');
  buildStair();
  progress(0.56, 'Furnishing the rooms');
  buildFurniture();
  progress(0.82, 'Lighting the lamps');
  buildLights();
  progress(0.9, 'Sweeping up');
  flushBuckets();
  G.add((dt, t) => interior.update(dt, t));
  interior.ready = true;
  progress(1, 'The interior is ready');
});
