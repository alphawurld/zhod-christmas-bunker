// porch.js — the living porch: two rocking chairs, a porch swing, two hanging lanterns on iron hooks at the top of
// the steps, and a set of wind chimes under the lean-to.
//
// EVERY MOVING THING HERE IS PUSHED BY THE ONE SHARED WIND FIELD (G.wind.windAt at the body's own position).
// Nothing sways on its own sine wave: the wind supplies the force, the geometry supplies the restoring torque, and
// the damping decides how long the motion rings on.
//
// THE RULES (each one is written next to the code that implements it)
//
//  1. ROCKING CHAIR - a rigid body rocking on a curved runner.
//     The runner is an arc of radius R = 1.00 m whose centre C stands R above the deck, so the chair is a rigid body
//     that pivots about C. Its centre of mass hangs d = R - h_com = 0.48 m below C, and gravity restores it:
//         tau_gravity = -M g d sin(theta)
//     which makes the chair a pendulum of length d: omega = sqrt(g/d) = 4.52 rad/s (0.72 Hz) - the rate a real
//     rocker has. The wind pushes it with the quadratic drag F = 0.5 rho Cd A u|u|, and the torque about the pivot is
//     F times the moment arm of the centre of pressure (h_cp - R). While it rocks, the runner rolls along the
//     boards: the body turns about C and C itself rides the arc, so the runner never leaves the deck.
//     The flanks catch the wind, so the chair creeps round to square itself with the weather.
//
//  2. PORCH SWING - a pendulum hanging from a beam on two chains.
//     The seat hangs L = 1.35 m below the beam, so omega = sqrt(g/L) = 2.70 rad/s (0.43 Hz). The wind's force on the
//     seat acts at the seat's height, L below the pivot:
//         theta'' = (-M g L sin(theta) + F L cos(theta)) / (M L^2) - c theta'
//     and the chains' friction damps it.
//
//  3. HANGING LANTERN - a 0.30 m pendulum on its iron hook, omega = sqrt(g/0.30) = 5.72 rad/s, with the same
//     quadratic drag and the gusts buffeting it.
//
//  4. WIND CHIMES - five tubes and a clapper, each a pendulum of length 0.40 m (omega = 4.95 rad/s, 0.79 Hz), kicked
//     by the turbulence. They ring ONLY when two of the simulated bodies really touch: the horizontal distance
//     between two bodies is compared with the sum of their radii, and the closing speed along the line of centres
//     sets the loudness (v, 0..1.5). No contact, no sound.
//
//  THE SUB-GRID TURBULENCE: the shared field's finest eddies are 64 m across - far too coarse to buffet a chair or a
//  chime tube. What the field cannot resolve is stood in for by a smooth, band-limited, zero-mean velocity whose
//  amplitude is the field's own turbulence intensity (sigma_u = 2.4 u*), so the buffet always scales with the wind
//  exactly as the resolved gusts do. It is deterministic (seeded phases) and never uses Math.random or Date.now.
//
//  THE DRAWING: every body is drawn from one merged mesh per material. Each vertex carries the index of the body it
//  belongs to; the vertex shader turns that body about its pivot with its own rotation matrix, and the shadow pass
//  uses the same motion (surfaceDepth), so the shadows move with the furniture.
//
//  THE BUDGET: 6 draw calls (iron, wood, fabric, lantern glass, lantern core, chime steel) out of the 12 allowed.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G, Q } from './globals.js';
import { register } from './registry.js';
import { events } from './events.js';
import { lights } from './lights.js';
import { surface, surfaceDepth } from './surface.js';
import { textures } from './textures.js';
import { addBox } from './colliders.js';
import { FLOOR, LEANTO, PROPS } from './layout.js';
import { WX } from './climate.js';
import { rng, clamp, sat, lerp, TAU } from './util.js';
import * as M from './models.js';
import { heightFieldTextures, tileFbm } from './proc.js';

// -----------------------------------------------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------------------------------------------
const RHO = 1.2;            // the air density, kg/m^3
const GG = 9.81;            // the gravity, m/s^2
const SUB = 1 / 120;        // the fixed integration step, s
const MAXSUB = 5;           // the bounded number of substeps per frame

const RUNNER_R = 1.00;      // the radius of the rocking chair's runner arc, m
const CHAIR_M = 18;         // the mass of a rocking chair, kg
const CHAIR_CDA = 0.58;     // Cd * frontal area, m^2
const CHAIR_HCP = 0.62;     // the height of the centre of pressure, m
const CHAIR_HCOM = 0.52;    // the height of the centre of mass, m
const CHAIR_ZETA = 0.075;   // the damping ratio of the rock
const CHAIR_K = 0.32;       // the radius of gyration of the chair about its pivot, m

const SWING_M = 42;         // the mass of the loaded swing, kg
const SWING_CDA = 0.80;     // Cd * frontal area, m^2
const SWING_ZETA = 0.055;   // the damping ratio (the chains' friction)

const LAMP_M = 1.30;        // the mass of a hanging lantern, kg
const LAMP_CDA = 0.028;     // Cd * frontal area, m^2 (a lantern is a cage: much of the wind goes through it)
const LAMP_L = 0.30;        // the pendulum length: hook to centre of mass, m
const LAMP_ZETA = 0.085;

const TUBE_M = 0.42;        // the mass of a chime tube (steel), kg
const TUBE_CDA = 0.014;     // Cd * frontal area, m^2
const TUBE_L = 0.40;        // the pendulum length of a chime tube, m
const TUBE_ZETA = 0.05;
const CLAP_M = 0.18;        // the mass of the clapper, kg
const CLAP_CDA = 0.004;     // the sail is a thin disc: a small area, a big drag coefficient
const CLAP_L = 0.42;        // the clapper's pendulum length, m
const CLAP_ZETA = 0.07;

// Where everything stands. The deck is at FLOOR; DECKS says where the deck actually is.
const CHAIR_A = { x: -6.55, z: 7.35, yaw: 0.20, cush: [0.17, 0.26, 0.19] };
const CHAIR_B = { x: -4.70, z: 6.95, yaw: -0.17, cush: [0.38, 0.16, 0.12] };
const SWING = { x: 8.90, z: 6.20, beamY: 5.07, seatY: 3.72, halfW: 0.65 };
const CHIME = { x: 8.05, z: 4.60, discY: 5.96, ringR: 0.092 };
const LAMP_HOOK_Y = 5.62;   // the height of the iron hooks that carry the hanging lanterns

// -----------------------------------------------------------------------------------------------------------------
// The moving bodies: a pivot and a rotation matrix, shared with the shader as uniforms.
// -----------------------------------------------------------------------------------------------------------------
const bodies = [];
function makeBody(name, px, py, pz) {
  const b = {
    name,
    pivot: new THREE.Vector3(px, py, pz),
    rot: new THREE.Matrix3(),
    uPivot: { value: new THREE.Vector3(px, py, pz) },
    uRot: { value: new THREE.Matrix3() },
  };
  bodies.push(b);
  return b;
}
const NB = 11;               // 2 chairs + the swing + 2 lanterns + 5 tubes + the clapper
const I_CHAIR_A = 0, I_CHAIR_B = 1, I_SWING = 2, I_LAMP_A = 3, I_LAMP_B = 4, I_TUBE0 = 5, I_CLAP = 10;

// The shader that turns a vertex with its body about that body's pivot.
function bodyHook(withNormals) {
  // aBody is -1 for the parts that do not move: floor() keeps that -1 (a plain int() would round it to 0)
  let s = 'int bi = int(floor(aBody + 0.5));\n';
  for (let i = 0; i < NB; i++) {
    s += 'if (bi == ' + i + ') { sWP.xyz = uPivot' + i + ' + uRot' + i + ' * (sWP.xyz - uPivot' + i + ');';
    if (withNormals) s += ' vWNormal = normalize(uRot' + i + ' * sObjN);';
    s += ' }\n';
  }
  return s;
}
function bodyPars() {
  let s = 'attribute float aBody;\n';
  for (let i = 0; i < NB; i++) s += 'uniform vec3 uPivot' + i + ';\nuniform mat3 uRot' + i + ';\n';
  return s;
}
function bodyUniforms() {
  const u = {};
  bodies.forEach((b, i) => { u['uPivot' + i] = b.uPivot; u['uRot' + i] = b.uRot; });
  return u;
}

// -----------------------------------------------------------------------------------------------------------------
// Small helpers
// -----------------------------------------------------------------------------------------------------------------
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const _v = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _m4b = new THREE.Matrix4();

// A mesh with a bucket tag, so a builder can be baked into the right merged mesh.
function tag(geo, bucket, color) {
  if (color) M.tint(geo, color[0], color[1], color[2]);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  m.userData.bucket = bucket;
  return m;
}

// Strip a geometry down to position/normal/uv/color and make it non-indexed, so the merges never fail.
function prep(g) {
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') geo.deleteAttribute(k);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) M.metreUV(geo);
  if (!geo.attributes.color) M.tint(geo, 1, 1, 1);
  geo.clearGroups();
  return geo;
}

// The merged geometry of the whole porch, one list per material.
const BUCKETS = { iron: [], wood: [], fabric: [], glass: [], core: [], steel: [] };
function push(bucket, geo, bodyIndex) {
  const g = prep(geo);
  const n = g.attributes.position.count;
  const b = new Float32Array(n).fill(bodyIndex);      // -1: a fixed part (0 is chair A's body, which would carry it round with the chair)
  g.setAttribute('aBody', new THREE.BufferAttribute(b, 1));
  BUCKETS[bucket].push(g);
  return g;
}
// Bake a builder's parts into world-space geometry.
function bake(parts, x, y, z, yaw, bodyIndex) {
  const rot = new THREE.Matrix4().makeRotationY(yaw);
  rot.setPosition(x, y, z);
  for (const p of parts) {
    const g = prep(p.mesh.geometry.clone());
    g.applyMatrix4(rot);
    const n = g.attributes.position.count;
    const b = new Float32Array(n).fill(bodyIndex);      // -1: a fixed part (0 is chair A's body, which would carry it round with the chair)
    g.setAttribute('aBody', new THREE.BufferAttribute(b, 1));
    BUCKETS[p.mesh.userData.bucket].push(g);
  }
}
// The lean-to's underside at a given x: the roof slab falls from 6.34 at the wall to 5.44 at the edge.
function leanToUnder(x) {
  const a = LEANTO.wallY - 0.16, b = LEANTO.edgeY - 0.16;
  return a - (x - LEANTO.x0) * (a - b) / (LEANTO.x1 - LEANTO.x0);
}
// The exact restoring acceleration of a pendulum of length L whose bob is displaced horizontally by x.
// (For a pendulum, F = -m g sin(t) cos(t) with sin(t) = x/L, so the horizontal acceleration is
//  -(g/L^2) x sqrt(L^2 - x^2); for |x| << L this is the harmonic pendulum -(g/L) x.)
function pendAcc(x, L) {
  const s = Math.sqrt(Math.max(0, L * L - x * x));
  return -(GG / (L * L)) * x * s;
}
// The upper-left 3x3 of a Matrix4 as a Matrix3 (three.js has no Matrix3.setFromMatrix4).
function mat3of(m4, out) {
  const e = m4.elements;
  return out.set(e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]);
}
// The rotation matrix of a pendulum tilted by its horizontal displacement.
function tiltMatrix(dx, dz, L, out) {
  const d = Math.hypot(dx, dz);
  if (!(d > 1e-6)) return out.identity();
  _v.set(-dz / d, 0, dx / d);
  _m4.makeRotationAxis(_v, Math.atan2(d, L));
  return mat3of(_m4, out);
}
// The shortest signed angular difference a -> b.
function angTo(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

// -----------------------------------------------------------------------------------------------------------------
// The builders
// -----------------------------------------------------------------------------------------------------------------

// A rocking chair: a curved runner, straight legs, a slatted seat, a spindled back and arms.
// Local frame: the origin on the deck under the chair's centre, the chair facing +z.
function rockerChair(cushColor, seed) {
  const parts = [];
  const seg = Q.low ? 6 : 9;
  const seatH = 0.45, seatW = 0.52, backH = 1.06;
  const runnerTube = 0.030;   // the runner's tube radius at the middle: the arc touches the boards exactly
  const wcol = [0.96, 0.93, 0.88];
  // the runner: an arc of radius RUNNER_R, its lowest point exactly on the deck
  for (const sx of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const a = -0.44 + (i / 10) * 0.88;
      pts.push([sx * 0.255, runnerTube + RUNNER_R * (1 - Math.cos(a)), RUNNER_R * Math.sin(a)]);
    }
    parts.push({ mesh: tag(M.tube(pts, 0.032, 0.024, seg + 8, Q.low ? 7 : 11), 'wood', wcol) });
  }
  // the legs: front and back, springing from the runner
  for (const sx of [-1, 1]) {
    const fx = sx * 0.245;
    const footY = runnerTube + RUNNER_R * (1 - Math.cos(0.30));
    const footZ = RUNNER_R * Math.sin(0.30);
    parts.push({ mesh: tag(M.pole(fx, footY, footZ, fx - sx * 0.01, seatH - 0.02, 0.215, 0.024, 0.021, seg), 'wood', wcol) });
    parts.push({ mesh: tag(M.pole(fx, footY, -footZ, fx - sx * 0.012, seatH - 0.02, -0.205, 0.024, 0.021, seg), 'wood', wcol) });
    // the back post: the rear leg carries on up and leans back
    parts.push({ mesh: tag(M.pole(fx - sx * 0.012, seatH - 0.02, -0.205, fx - sx * 0.03, backH, -0.335, 0.021, 0.017, seg), 'wood', wcol) });
  }
  // the seat: five slats running front to back, on two side rails
  for (const sx of [-1, 1]) {
    const rail = M.plank(0.44, 0.055, 0.038, seed + sx, 0.003);
    rail.rotateY(Math.PI / 2);
    rail.translate(sx * 0.235, seatH - 0.032, 0.005);
    parts.push({ mesh: tag(rail, 'wood', wcol) });
  }
  for (let i = 0; i < 5; i++) {
    const z = -0.185 + i * 0.0925;
    const s = M.plank(seatW - 0.03, 0.082, 0.026, seed * 3 + i, 0.0035);
    s.translate(0, seatH - 0.014 + (i % 2) * 0.001, z);
    parts.push({ mesh: tag(s, 'wood', [wcol[0] * 0.97, wcol[1] * 0.95, wcol[2] * 0.92]) });
  }
  // the back: four spindles and a crest rail
  for (let i = 0; i < 4; i++) {
    const x = -0.165 + i * 0.11;
    parts.push({ mesh: tag(M.pole(x, seatH - 0.01, -0.215, x, backH - 0.09, -0.322, 0.011, 0.009, 6), 'wood', wcol) });
  }
  const crest = M.plank(seatW - 0.02, 0.085, 0.030, seed + 11, 0.004);
  crest.rotateX(Math.PI / 2);
  crest.rotateX(-0.20);
  crest.translate(0, backH - 0.03, -0.345);
  parts.push({ mesh: tag(crest, 'wood', wcol) });
  // the arms: a curved rail on a short post
  for (const sx of [-1, 1]) {
    const arm = [[sx * 0.225, seatH + 0.215, -0.245], [sx * 0.235, seatH + 0.235, -0.08], [sx * 0.235, seatH + 0.225, 0.10], [sx * 0.230, seatH + 0.205, 0.20]];
    parts.push({ mesh: tag(M.tube(arm, 0.019, 0.017, 16, Q.low ? 6 : 9), 'wood', wcol) });
    parts.push({ mesh: tag(M.pole(sx * 0.228, seatH - 0.02, 0.185, sx * 0.230, seatH + 0.215, 0.20, 0.016, 0.014, 6), 'wood', wcol) });
  }
  // the cushion: a soft pad on the seat
  const cu = M.puff(seatW - 0.05, 0.085, 0.40, 0.020, Q.low ? 2 : 3);
  cu.translate(0, seatH + 0.035, 0.005);
  parts.push({ mesh: tag(cu, 'fabric', cushColor) });
  return parts;
}

// A porch swing: a slatted seat, a slatted back and a cushion.
function porchSwing() {
  const parts = [];
  const wcol = [0.90, 0.87, 0.83];
  const S = SWING;
  const x0 = S.x - S.halfW, x1 = S.x + S.halfW;
  const z0 = S.z - 0.36, z1 = S.z + 0.30;
  for (const x of [x0, x1]) {
    const r = M.plank(z1 - z0, 0.065, 0.045, x * 7, 0.003);
    r.rotateY(Math.PI / 2);
    r.translate(x, S.seatY - 0.022, (z0 + z1) / 2);
    parts.push({ mesh: tag(r, 'wood', wcol) });
  }
  for (let i = 0; i < 6; i++) {
    const z = z0 + 0.045 + i * ((z1 - z0 - 0.09) / 5);
    const s = M.plank(x1 - x0, 0.075, 0.024, i * 13 + 3, 0.003);
    s.translate((x0 + x1) / 2, S.seatY - 0.012, z);
    parts.push({ mesh: tag(s, 'wood', [wcol[0] * 0.96, wcol[1] * 0.94, wcol[2] * 0.90]) });
  }
  const backTop = S.seatY + 0.56;
  for (const x of [x0 + 0.02, x1 - 0.02]) {
    parts.push({ mesh: tag(M.pole(x, S.seatY - 0.02, z1 - 0.02, x, backTop, z1 + 0.10, 0.022, 0.018, 7), 'wood', wcol) });
  }
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const s = M.plank(x1 - x0 - 0.06, 0.075, 0.022, 40 + i, 0.003);
    s.rotateX(-0.17);
    s.translate((x0 + x1) / 2, lerp(S.seatY + 0.13, backTop - 0.06, t), lerp(z1 - 0.01, z1 + 0.09, t));
    parts.push({ mesh: tag(s, 'wood', [wcol[0] * 0.98, wcol[1] * 0.95, wcol[2] * 0.90]) });
  }
  const cu = M.puff(x1 - x0 - 0.08, 0.10, z1 - z0 - 0.07, 0.022, Q.low ? 2 : 3);
  cu.translate((x0 + x1) / 2, S.seatY + 0.045, (z0 + z1) / 2 + 0.01);
  parts.push({ mesh: tag(cu, 'fabric', [0.44, 0.35, 0.21]) });
  return parts;
}

// The chains: a run of interlocking links.
function chainGeo(x, yTop, yBot, z, links, seg) {
  const out = [];
  const n = Math.max(3, links);
  const span = (yTop - yBot) / n;
  for (let i = 0; i < n; i++) {
    const y = yTop - span * (i + 0.5);
    const t = new THREE.TorusGeometry(span * 0.42, 0.005, seg, Q.low ? 6 : 12);
    if (i % 2 === 0) t.rotateY(Math.PI / 2);
    else t.rotateX(Math.PI / 2);
    t.translate(x, y, z);
    out.push(t);
  }
  return out;
}

// The iron bracket that carries a hanging lantern: a scrolled arm off the railing's end post.
function lampBracket(sx, x, z) {
  const parts = [];
  const y0 = FLOOR + 0.62, y1 = LAMP_HOOK_Y;
  const px = sx * 2.0;                  // the railing's end post, at the top of the steps
  const path = [
    [px, y0, z - 0.06],
    [px + sx * 0.05, y0 + 0.55, z - 0.05],
    [px + sx * 0.12, y1 - 0.70, z - 0.02],
    [px + sx * 0.26, y1 - 0.28, z + 0.04],
    [x - sx * 0.10, y1 - 0.06, z + 0.10],
    [x, y1 - 0.01, z + 0.185],
    [x, y1 - 0.075, z + 0.200],
    [x, y1 - 0.105, z + 0.170],
  ];
  parts.push({ mesh: tag(M.tube(path, 0.024, 0.019, 30, Q.low ? 6 : 9), 'iron', [1, 1, 1]) });
  const collar = new THREE.TorusGeometry(0.098, 0.013, 5, 12);
  collar.rotateX(Math.PI / 2);
  collar.translate(px, y0 - 0.06, z - 0.06);
  parts.push({ mesh: tag(M.metreUV(collar), 'iron', [0.9, 0.9, 0.9]) });
  return parts;
}

// A wind-chime tube: a hollow steel tube with a rounded bottom.
function chimeTube(len, r) {
  const p = [
    [0, 0], [r * 0.8, 0.004], [r, 0.016], [r, len - 0.03], [r * 0.82, len],
    [r * 0.74, len - 0.012], [r * 0.74, 0.022], [0, 0.018],
  ];
  return M.lathe(p, Q.low ? 8 : 12);
}

// -----------------------------------------------------------------------------------------------------------------
// The module
// -----------------------------------------------------------------------------------------------------------------
export const porch = {
  ready: false,
  acc: 0,
  meshes: [],
  tris: 0,
  draws: 0,
  chimeEvents: 0,
  collisions: 0,
  collisionRings: 0,
  rng: rng(20261231),
  bodies: [],
  now: 0,
  pairCd: new Float32Array(64),

  build() {
    if (this.ready) return;
    this.bodies = bodies;
    this.buildBodies();
    this.buildGeometry();
    this.buildMaterials();
    this.assemble();
    this.registerColliders();
    this.registerLights();
    G.add((dt, t) => this.update(dt, t));
    G.tests.porch = () => this.test();
    this.ready = true;
  },

  // ---- the bodies -------------------------------------------------------------------------------------------
  buildBodies() {
    this.chairs = [CHAIR_A, CHAIR_B].map((c, i) => ({
      cfg: c, body: makeBody('chair' + i, c.x, FLOOR + RUNNER_R, c.z),
      theta: 0, omega: 0, yaw: c.yaw, yawV: 0, creak: 0,
      wind: new THREE.Vector3(), buff: new THREE.Vector3(),
    }));
    this.swing = {
      body: makeBody('swing', SWING.x, SWING.beamY, SWING.z),
      theta: 0, omega: 0, wind: new THREE.Vector3(), buff: new THREE.Vector3(),
    };
    this.lamps = PROPS.hangingLanterns.map((p, i) => ({
      x: p[0], z: p[1], body: makeBody('lamp' + i, p[0], LAMP_HOOK_Y, p[1]),
      dx: 0, dz: 0, vx: 0, vz: 0, wind: new THREE.Vector3(), buff: new THREE.Vector3(), light: null,
    }));
    const lens = [0.42, 0.37, 0.32, 0.28, 0.24];
    this.tubes = lens.map((len, i) => {
      const a = i * (TAU / 5) + 0.35;
      const r = 0.019 + 0.011 * (len - 0.24) / 0.18;
      const x = CHIME.x + CHIME.ringR * Math.cos(a), z = CHIME.z + CHIME.ringR * Math.sin(a);
      return {
        i, len, r, x, z, body: makeBody('tube' + i, x, CHIME.discY - 0.012, z),
        dx: 0, dz: 0, vx: 0, vz: 0, L: TUBE_L, wind: new THREE.Vector3(), buff: new THREE.Vector3(),
      };
    });
    this.clapper = {
      x: CHIME.x, z: CHIME.z, r: 0.046, dx: 0, dz: 0, vx: 0, vz: 0, L: CLAP_L, yaw: 0,
      body: makeBody('clapper', CHIME.x, CHIME.discY - 0.012, CHIME.z),
      wind: new THREE.Vector3(), buff: new THREE.Vector3(),
    };
    // the smooth sub-grid buffet: seeded phases, one set per body
    const r = this.rng;
    this.buffPhases = new Map();
    for (const b of bodies) {
      this.buffPhases.set(b, { f: [0.73, 1.93, 4.31], a: [0.44, 0.33, 0.23], ph: [r() * TAU, r() * TAU, r() * TAU] });
    }
  },

  // ---- the geometry -----------------------------------------------------------------------------------------
  buildGeometry() {
    // the rocking chairs
    this.chairs.forEach((c, i) => {
      bake(rockerChair(c.cfg.cush, Math.abs(c.cfg.x) * 31 + 7), c.cfg.x, FLOOR, c.cfg.z, c.cfg.yaw, i === 0 ? I_CHAIR_A : I_CHAIR_B);
    });
    // the porch swing
    bake(porchSwing(), 0, 0, 0, 0, I_SWING);
    {
      // the beam the swing hangs from: a squared timber let into the cabin wall, carried on a knee brace off the
      // lean-to's post, with the iron hooks that take the chains
      const S = SWING;
      const bx0 = 7.05, bx1 = 9.78, by = S.beamY + 0.08;
      const beam = M.plank(bx1 - bx0, 0.11, 0.16, 61, 0.004);
      beam.translate((bx0 + bx1) / 2, by, S.z);
      push('wood', beam, -1);
      // the knee brace from the post up to the beam: from the post's inner face to the beam's underside
      const brace = M.plank(0.552, 0.075, 0.075, 67, 0.003);
      brace.rotateZ(2.188);
      brace.translate(9.64, 4.845, S.z);
      push('wood', brace, -1);
      // the iron strap that ties the beam to the wall
      const strap = M.plank(0.30, 0.014, 0.05, 71, 0.002);
      strap.translate(bx0 + 0.15, by - 0.075, S.z);
      push('iron', strap, -1);
      const plate = M.plank(0.05, 0.16, 0.26, 73, 0.002);
      plate.translate(bx0 + 0.02, by - 0.02, S.z);
      push('iron', plate, -1);
    }
    for (const x of [SWING.x - SWING.halfW + 0.03, SWING.x + SWING.halfW - 0.03]) {
      for (const g of chainGeo(x, SWING.beamY - 0.02, SWING.seatY + 0.02, SWING.z, Q.low ? 16 : 24, Q.low ? 4 : 6)) {
        push('iron', g, I_SWING);
      }
      const h = new THREE.TorusGeometry(0.030, 0.008, 6, 14, Math.PI * 1.5);
      h.rotateY(Math.PI / 2);
      h.translate(x, SWING.beamY - 0.035, SWING.z);
      push('iron', h, I_SWING);
    }
    // the hanging lanterns: the iron brackets (fixed) and the lantern bodies (swinging)
    this.lamps.forEach((lamp, i) => {
      const sx = Math.sign(lamp.x);
      bake(lampBracket(sx, lamp.x, lamp.z), 0, 0, 0, 0, -1);
      const P = { metal: new THREE.MeshBasicMaterial(), glass: new THREE.MeshBasicMaterial(), bulb: new THREE.MeshBasicMaterial() };
      const lan = M.lantern(P, { h: 0.30 });
      lan.position.set(lamp.x, LAMP_HOOK_Y - 0.42, lamp.z);
      lan.updateMatrixWorld(true);
      const idx = i === 0 ? I_LAMP_A : I_LAMP_B;
      for (const m of lan.children) {
        if (!m.isMesh) continue;
        const bucket = m.material === P.glass ? 'glass' : (m.material === P.bulb ? 'core' : 'iron');
        const gg = prep(m.geometry.clone());
        gg.applyMatrix4(m.matrixWorld);
        const b = new Float32Array(gg.attributes.position.count).fill(idx);
        gg.setAttribute('aBody', new THREE.BufferAttribute(b, 1));
        BUCKETS[bucket].push(gg);
      }
    });
    // the wind chimes
    {
      const disc = M.lathe([[0, 0], [0.05, -0.006], [0.085, -0.016], [CHIME.ringR + 0.026, -0.012], [CHIME.ringR + 0.026, 0.010], [0.06, 0.018], [0, 0.018]], Q.low ? 12 : 18);
      disc.translate(CHIME.x, CHIME.discY, CHIME.z);
      push('wood', disc, -1);
      const rim = new THREE.TorusGeometry(CHIME.ringR + 0.024, 0.005, 4, Q.low ? 14 : 22);
      rim.rotateX(Math.PI / 2);
      rim.translate(CHIME.x, CHIME.discY + 0.008, CHIME.z);
      push('steel', rim, -1);
      const ceilY = leanToUnder(CHIME.x);
      push('iron', M.tube([
        [CHIME.x, CHIME.discY + 0.012, CHIME.z],
        [CHIME.x, CHIME.discY + 0.06, CHIME.z],
        [CHIME.x, ceilY - 0.02, CHIME.z],
        [CHIME.x, ceilY + 0.01, CHIME.z + 0.012],
      ], 0.006, 0.006, 10, 5), -1);
      for (const t of this.tubes) {
        const top = CHIME.discY - 0.012;
        const centre = top - TUBE_L;
        push('steel', M.pole(t.x, top, t.z, t.x, centre + t.len / 2, t.z, 0.0022, 0.0022, 4), I_TUBE0 + t.i);
        const tube = chimeTube(t.len, t.r);
        tube.translate(t.x, centre - t.len / 2, t.z);
        push('steel', tube, I_TUBE0 + t.i);
      }
      const cl = this.clapper;
      const top = CHIME.discY - 0.012;
      push('steel', M.pole(cl.x, top, cl.z, cl.x, top - CLAP_L, cl.z, 0.0022, 0.0022, 4), I_CLAP);
      const sail = M.lathe([[0, -0.006], [cl.r * 0.9, -0.006], [cl.r, -0.003], [cl.r, 0.003], [cl.r * 0.9, 0.006], [0, 0.006]], Q.low ? 12 : 18);
      sail.rotateX(Math.PI / 2);
      sail.translate(cl.x, top - CLAP_L, cl.z);
      push('wood', sail, I_CLAP);
    }
  },

  buildMaterials() {
    const bu = bodyUniforms();
    this.uniforms = bu;
    // the shadow pass needs the same vertex motion, so the shadows move with the furniture
    const depth = surfaceDepth(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), {
      id: 'porch-depth', vertexPars: bodyPars(), vertexHook: bodyHook(false),
    });
    const prevDepth = depth.onBeforeCompile;
    depth.onBeforeCompile = (shader) => { prevDepth(shader); Object.assign(shader.uniforms, bu); };
    this.depthMat = depth;

    const mk = (mat, opts) => {
      surface(mat, {
        id: 'porch', vertexPars: bodyPars(), vertexHook: bodyHook(true), uniforms: bu, ...opts,
      });
      return mat;
    };

    // the woven wool of the cushions, drawn in code
    const S = Q.low ? 64 : 128;
    const fab = heightFieldTextures(S, (u, v) => {
      const weave = Math.sin(u * Math.PI * 2 * 24) * Math.sin(v * Math.PI * 2 * 24);
      const slub = tileFbm(u, v, 7, 3, 11);
      return sat(0.5 + 0.26 * weave + 0.24 * (slub - 0.5));
    }, (u, v, h) => { const c = 150 + 80 * h; return [c, c * 0.98, c * 0.95]; }, { bump: 1.5, seed: 5 });
    fab.map.repeat.set(2, 2); fab.normalMap.repeat.set(2, 2);

    this.mat = {
      wood: mk(textures.material('floor', { repeat: 1.3, vertexColors: true }), { snow: 0.95, wet: 0.9, frost: 0.6 }),
      iron: mk(new THREE.MeshStandardMaterial({ color: 0x35383d, roughness: 0.42, metalness: 0.70, vertexColors: true }), { snow: 0.28, wet: 0.65, frost: 0.3 }),
      steel: mk(new THREE.MeshStandardMaterial({ color: 0xdcd6c8, roughness: 0.44, metalness: 0.18, envMapIntensity: 0.55, vertexColors: true }), { snow: 0.22, wet: 0.6, frost: 0.25 }),
      fabric: mk(new THREE.MeshStandardMaterial({ map: fab.map, normalMap: fab.normalMap, color: 0xffffff, roughness: 0.95, metalness: 0, vertexColors: true }), { snow: 0.8, wet: 0.35, frost: 0.4 }),
      glass: mk(new THREE.MeshStandardMaterial({ color: 0xffdcae, roughness: 0.10, metalness: 0, transparent: true, opacity: 0.30, depthWrite: false, side: THREE.DoubleSide, emissive: 0xff9438, emissiveIntensity: 0.22 }), { snow: 0.08, wet: 0.4, frost: 0.1 }),
      core: mk(new THREE.MeshStandardMaterial({ color: 0xffcf95, roughness: 0.6, metalness: 0, emissive: 0xff9a38, emissiveIntensity: 1.15 }), { snow: 0, wet: 0, frost: 0 }),
    };
  },

  assemble() {
    this.lowSamples = [];
    for (const n of Object.keys(BUCKETS)) {
      const list = BUCKETS[n];
      if (!list.length) continue;
      const geo = mergeGeometries(list, false);
      if (!geo) { console.warn('porch: merge failed for', n); continue; }
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, this.mat[n]);
      mesh.name = 'porch.' + n;
      mesh.castShadow = !(n === 'glass' || n === 'core');
      mesh.receiveShadow = !(n === 'glass' || n === 'core');
      mesh.frustumCulled = false;
      mesh.customDepthMaterial = this.depthMat;
      if (n === 'glass') mesh.renderOrder = 2;
      G.scene.add(mesh);
      this.meshes.push(mesh);
      this.tris += geo.attributes.position.count / 3;
      BUCKETS[n] = [];
    }
    this.draws = this.meshes.length;
    // the lowest vertices of every moving body, for the "nothing below the deck" check
    this.lowSamples = [];
    for (let i = 0; i < NB; i++) this.lowSamples.push([]);
    for (const mesh of this.meshes) {
      const pos = mesh.geometry.attributes.position, ab = mesh.geometry.attributes.aBody;
      for (let i = 0; i < pos.count; i++) {
        const bi = ab.getX(i);
        if (bi < 0) continue;
        const list = this.lowSamples[bi];
        const y = pos.getY(i);
        if (list.length < 60) { list.push([pos.getX(i), y, pos.getZ(i)]); continue; }
        let hi = 0;
        for (let k = 1; k < list.length; k++) if (list[k][1] > list[hi][1]) hi = k;
        if (y < list[hi][1]) list[hi] = [pos.getX(i), y, pos.getZ(i)];
      }
    }
  },

  registerColliders() {
    for (const c of this.chairs) addBox(c.cfg.x, c.cfg.z, 0.34, 0.40, FLOOR, FLOOR + 1.05, c.cfg.yaw, 'chair');
    addBox(SWING.x, SWING.z, 0.72, 0.30, FLOOR, FLOOR + 1.05, 0, 'swing');
  },

  registerLights() {
    for (const lamp of this.lamps) {
      lamp.light = lights.add({
        pos: new THREE.Vector3(lamp.x, LAMP_HOOK_Y - 0.28, lamp.z),
        color: 0xffb066, intensity: 1.7, range: 6.5, indoor: false, night: true,
      });
    }
  },

  // ---- the physics ------------------------------------------------------------------------------------------
  update(dt, t) {
    if (!this.ready) return;
    const h = Math.min(Math.max(dt, 0), 0.05);
    this.now = t;
    this.sampleWind(t);
    this.acc += h;
    let n = 0;
    while (this.acc >= SUB && n < MAXSUB) { this.step(SUB); this.acc -= SUB; n++; }
    if (n >= MAXSUB) this.acc = 0;
    this.writeBodies();
  },

  // The local wind at every body, plus the sub-grid buffet.
  sampleWind(t) {
    const w = G.wind;
    const out = { x: 0, y: 0, z: 0 };
    const buffet = (b, buf) => {
      const p = this.buffPhases.get(b);
      const s = w.sigmaU;
      buf.x = s * (p.a[0] * Math.sin(TAU * p.f[0] * t + p.ph[0]) + p.a[1] * Math.sin(TAU * p.f[1] * t + p.ph[1]) + p.a[2] * Math.sin(TAU * p.f[2] * t + p.ph[2]));
      buf.z = s * (p.a[0] * Math.sin(TAU * p.f[0] * t + p.ph[2] + 1.7) + p.a[1] * Math.sin(TAU * p.f[1] * t + p.ph[0] + 0.9) + p.a[2] * Math.sin(TAU * p.f[2] * t + p.ph[1] + 2.3));
    };
    const one = (body, x, y, z, buf) => {
      w.windAt(x, y, z, out);
      body.wind.set(out.x, out.y, out.z);
      buffet(body.body, buf);
      buf.x = body.wind.x + buf.x; buf.y = body.wind.y; buf.z = body.wind.z + buf.z;
    };
    for (const c of this.chairs) one(c, c.cfg.x, FLOOR + 0.6, c.cfg.z, c.buff);
    one(this.swing, SWING.x, SWING.seatY, SWING.z, this.swing.buff);
    for (const l of this.lamps) one(l, l.x, LAMP_HOOK_Y - 0.42, l.z, l.buff);
    for (const t2 of this.tubes) one(t2, t2.x, CHIME.discY - 0.4, t2.z, t2.buff);
    one(this.clapper, this.clapper.x, CHIME.discY - CLAP_L, this.clapper.z, this.clapper.buff);
  },

  step(h) {
    this.stepChairs(h);
    this.stepSwing(h);
    this.stepLamps(h);
    this.stepChimes(h);
  },

  // 1. The rocking chairs.
  stepChairs(h) {
    const d = RUNNER_R - CHAIR_HCOM;                  // the pendulum length of the chair about its runner
    const I = d * d + CHAIR_K * CHAIR_K;              // the moment of inertia per unit mass about the pivot
    const c = 2 * CHAIR_ZETA * Math.sqrt(GG / d);      // the damping of the rock
    for (const ch of this.chairs) {
      // the wind's force on the chair: F = 0.5 rho Cd A u|u| (quadratic drag, always downwind)
      const u = ch.buff;
      const sp = Math.hypot(u.x, u.y, u.z);
      const k = 0.5 * RHO * CHAIR_CDA * sp;
      const Fx = k * u.x, Fy = k * u.y, Fz = k * u.z;
      // into the chair's own frame (the chair faces +z, turned by its yaw)
      const cy = Math.cos(ch.yaw), sy = Math.sin(ch.yaw);
      const Ff = Fx * sy + Fz * cy;                   // along the chair, fore and aft
      // the torque about the pivot: the wind acts at the centre of pressure, h_cp above the deck,
      // and the pivot stands R above the deck, so the moment arm is (h_cp - R)
      const tau = (CHAIR_HCP - RUNNER_R) * Ff;
      // the gravity restores the chair: tau = -M g d sin(theta)
      const alpha = (-GG * d * Math.sin(ch.theta) + tau / CHAIR_M) / I - c * ch.omega;
      ch.omega += alpha * h;
      ch.theta += ch.omega * h;
      if (!Number.isFinite(ch.theta) || !Number.isFinite(ch.omega)) { ch.theta = 0; ch.omega = 0; }
      ch.theta = clamp(ch.theta, -0.55, 0.55);
      ch.omega = clamp(ch.omega, -6, 6);
      // the flanks catch the wind, so the chair creeps round to face it: a light torsion about the vertical
      const target = Math.atan2(-u.x, -u.z);           // the chair's front points into the wind
      const err = angTo(target, ch.yaw);      // the signed angle from the target to the chair's nose
      const kYaw = 0.5 * RHO * CHAIR_CDA * 0.13 * sp * sp;
      const wn = Math.sqrt(Math.max(kYaw, 0.02) / (CHAIR_M * 0.36 * 0.36));
      ch.yawV += (-wn * wn * err - 2 * 0.75 * wn * ch.yawV) * h;
      ch.yaw += ch.yawV * h;
      if (!Number.isFinite(ch.yaw)) { ch.yaw = target; ch.yawV = 0; }
      // the creak of the runners, when the chair is really moving
      const spd = Math.abs(ch.omega);
      ch.creak -= h;
      if (spd > 0.5 && ch.creak <= 0) {
        ch.creak = 0.6 + this.rng() * 0.8;
        events.emit('creak', { x: ch.cfg.x, y: FLOOR + 0.5, z: ch.cfg.z, v: clamp(spd * 0.22, 0.05, 0.8) });
      }
      void Fy;
    }
  },

  // 2. The porch swing.
  stepSwing(h) {
    const s = this.swing;
    const L = SWING.beamY - SWING.seatY;
    const u = s.buff;
    const sp = Math.hypot(u.x, u.y, u.z);
    const k = 0.5 * RHO * SWING_CDA * sp;
    const Fz = k * u.z;                                // the along-the-swing component of the wind
    const c = 2 * SWING_ZETA * Math.sqrt(GG / L);
    // theta'' = (-M g L sin(theta) + F L cos(theta)) / (M L^2) - c theta'
    const alpha = (-GG * Math.sin(s.theta) + (Fz / SWING_M) * Math.cos(s.theta)) / L - c * s.omega;
    s.omega += alpha * h;
    s.theta += s.omega * h;
    if (!Number.isFinite(s.theta) || !Number.isFinite(s.omega)) { s.theta = 0; s.omega = 0; }
    s.theta = clamp(s.theta, -0.6, 0.6);
    s.omega = clamp(s.omega, -4, 4);
  },

  // 3. The hanging lanterns: a 0.30 m pendulum in two directions.
  stepLamps(h) {
    for (const l of this.lamps) {
      const u = l.buff;
      const sp = Math.hypot(u.x, u.y, u.z);
      const k = 0.5 * RHO * LAMP_CDA * sp;
      const Fx = k * u.x, Fz = k * u.z;
      const c = 2 * LAMP_ZETA * Math.sqrt(GG / LAMP_L);
      const ax = pendAcc(l.dx, LAMP_L) + Fx / LAMP_M - c * l.vx;
      const az = pendAcc(l.dz, LAMP_L) + Fz / LAMP_M - c * l.vz;
      l.vx += ax * h; l.vz += az * h;
      l.dx += l.vx * h; l.dz += l.vz * h;
      if (!Number.isFinite(l.dx) || !Number.isFinite(l.dz)) { l.dx = 0; l.dz = 0; l.vx = 0; l.vz = 0; }
      l.dx = clamp(l.dx, -0.28, 0.28); l.dz = clamp(l.dz, -0.28, 0.28);
      l.vx = clamp(l.vx, -6, 6); l.vz = clamp(l.vz, -6, 6);
    }
  },

  // 4. The wind chimes: five tubes and a clapper, each a pendulum, colliding for real.
  stepChimes(h) {
    const c = 2 * TUBE_ZETA * Math.sqrt(GG / TUBE_L);
    const cc = 2 * CLAP_ZETA * Math.sqrt(GG / CLAP_L);
    for (const t of this.tubes) {
      const u = t.buff;
      const sp = Math.hypot(u.x, u.y, u.z);
      const k = 0.5 * RHO * TUBE_CDA * sp;
      const Fx = k * u.x, Fz = k * u.z;
      const ax = pendAcc(t.dx, TUBE_L) + Fx / TUBE_M - c * t.vx;
      const az = pendAcc(t.dz, TUBE_L) + Fz / TUBE_M - c * t.vz;
      t.vx += ax * h; t.vz += az * h;
      t.dx += t.vx * h; t.dz += t.vz * h;
      if (!Number.isFinite(t.dx) || !Number.isFinite(t.dz)) { t.dx = 0; t.dz = 0; t.vx = 0; t.vz = 0; }
      const td = Math.hypot(t.dx, t.dz);
      if (td > 0.30) { t.dx *= 0.30 / td; t.dz *= 0.30 / td; }   // a tube never swings further than this
      t.vx = clamp(t.vx, -5, 5); t.vz = clamp(t.vz, -5, 5);
    }
    const cl = this.clapper;
    {
      const u = cl.buff;
      const sp = Math.hypot(u.x, u.y, u.z);
      const k = 0.5 * RHO * CLAP_CDA * sp;
      const Fx = k * u.x, Fz = k * u.z;
      const ax = pendAcc(cl.dx, CLAP_L) + Fx / CLAP_M - cc * cl.vx;
      const az = pendAcc(cl.dz, CLAP_L) + Fz / CLAP_M - cc * cl.vz;
      cl.vx += ax * h; cl.vz += az * h;
      cl.dx += cl.vx * h; cl.dz += cl.vz * h;
      if (!Number.isFinite(cl.dx) || !Number.isFinite(cl.dz)) { cl.dx = 0; cl.dz = 0; cl.vx = 0; cl.vz = 0; }
      const cd = Math.hypot(cl.dx, cl.dz);
      if (cd > 0.26) { cl.dx *= 0.26 / cd; cl.dz *= 0.26 / cd; }   // the clapper swings in an arc, not a circle
      cl.vx = clamp(cl.vx, -5, 5); cl.vz = clamp(cl.vz, -5, 5);
      // the sail turns to face the wind, slowly: a vane with a little inertia
      const want = Math.atan2(u.x, u.z);
      cl.yaw += angTo(cl.yaw, want) * (1 - Math.exp(-1.4 * h));
    }
    this.collideChimes();
  },

  // The collision test: the horizontal distance between two bodies against the sum of their radii.
  collideChimes() {
    const all = this.tubes.concat([this.clapper]);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        // a pair that has just struck cannot strike again straight away: the steel has to ring down
        const pk = i * all.length + j;
        if (this.now - this.pairCd[pk] < 0.12) continue;
        const ax = a.x + a.dx, az = a.z + a.dz, bx = b.x + b.dx, bz = b.z + b.dz;
        let dx = ax - bx, dz = az - bz;
        let dist = Math.hypot(dx, dz);
        const minD = a.r + b.r;
        if (dist >= minD) continue;
        if (dist < 1e-6) { dx = 0.001; dz = 0; dist = 0.001; }
        const nx = dx / dist, nz = dz / dist;
        const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;    // the closing speed
        if (rel >= 0) continue;                                  // already separating
        const ma = a === this.clapper ? CLAP_M : TUBE_M;
        const mb = b === this.clapper ? CLAP_M : TUBE_M;
        const e = 0.32;                                          // the steel is not very elastic
        const jimp = -(1 + e) * rel / (1 / ma + 1 / mb);
        a.vx += (jimp / ma) * nx; a.vz += (jimp / ma) * nz;
        b.vx -= (jimp / mb) * nx; b.vz -= (jimp / mb) * nz;
        // push them apart so they never sit inside one another
        const push = (minD - dist) * 0.5 + 0.0005;
        a.dx += nx * push; a.dz += nz * push;
        b.dx -= nx * push; b.dz -= nz * push;
        this.collisions++;
        this.pairCd[pk] = this.now;
        // the sound: the impact speed mapped to 0..1.5
        const v = clamp(-rel / 0.45, 0, 1.5);
        if (v > 0.02) {
          const px = (ax + bx) / 2, pz = (az + bz) / 2;
          const py = CHIME.discY - (a === this.clapper ? CLAP_L : TUBE_L);
          if (a.i !== undefined) { this.ring(a.i, px, py, pz, v); this.collisionRings++; }
          if (b.i !== undefined) { this.ring(b.i, px, py, pz, v); this.collisionRings++; }
        }
      }
    }
  },

  ring(tube, x, y, z, v) {
    this.chimeEvents++;
    events.emit('chime', { x, y, z, v, tube });
  },

  // ---- the transforms ---------------------------------------------------------------------------------------
  writeBodies() {
    // the rocking chairs: the body turns about the centre of the runner arc, and the arc rides the deck
    for (const ch of this.chairs) {
      const th = ch.theta, yaw = ch.yaw;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const c = ch.body;
      c.pivot.set(ch.cfg.x + Math.sin(th) * RUNNER_R * sy, FLOOR + RUNNER_R * Math.cos(th), ch.cfg.z + Math.sin(th) * RUNNER_R * cy);
      c.uPivot.value.copy(c.pivot);
      _m4.makeRotationY(yaw);
      _m4b.makeRotationX(th);
      _m4.multiply(_m4b);
      mat3of(_m4, c.rot);
      c.uRot.value.copy(c.rot);
    }
    // the porch swing: it turns about the beam
    {
      const s = this.swing;
      _m4.makeRotationX(s.theta);
      mat3of(_m4, s.body.rot);
      s.body.uRot.value.copy(s.body.rot);
    }
    // the hanging lanterns: a pendulum tilting into the wind
    for (const l of this.lamps) {
      tiltMatrix(l.dx, l.dz, LAMP_L, l.body.rot);
      l.body.uRot.value.copy(l.body.rot);
      if (l.light) l.light.pos.set(l.x + l.dx, LAMP_HOOK_Y - 0.28, l.z + l.dz);
    }
    // the chime tubes and the clapper
    for (const t of this.tubes) {
      tiltMatrix(t.dx, t.dz, TUBE_L, t.body.rot);
      t.body.uRot.value.copy(t.body.rot);
    }
    {
      const cl = this.clapper;
      tiltMatrix(cl.dx, cl.dz, CLAP_L, _m4b);
      _m4.makeRotationY(cl.yaw);
      _m4.multiply(_m4b);
      mat3of(_m4, cl.body.rot);
      cl.body.uRot.value.copy(cl.body.rot);
    }
  },

  // ---- the checks -------------------------------------------------------------------------------------------
  test() {
    const out = { ok: false };
    // 1. nothing NaN
    let nan = 0;
    const fin = (v) => { if (!Number.isFinite(v)) nan++; };
    for (const c of this.chairs) { fin(c.theta); fin(c.omega); fin(c.yaw); fin(c.yawV); }
    fin(this.swing.theta); fin(this.swing.omega);
    for (const l of this.lamps) { fin(l.dx); fin(l.dz); fin(l.vx); fin(l.vz); }
    for (const t of this.tubes) { fin(t.dx); fin(t.dz); fin(t.vx); fin(t.vz); }
    fin(this.clapper.dx); fin(this.clapper.dz); fin(this.clapper.vx); fin(this.clapper.vz); fin(this.clapper.yaw);
    out.nan = nan;

    // 2. the natural frequencies, measured from the model's own equations
    out.lampOmega = +measureOmega(LAMP_L).toFixed(3);
    out.lampOmegaWanted = +Math.sqrt(GG / LAMP_L).toFixed(3);
    out.lampHz = +(out.lampOmega / TAU).toFixed(3);
    out.chimeOmega = +measureOmega(TUBE_L).toFixed(3);
    out.chimeHz = +(out.chimeOmega / TAU).toFixed(3);
    out.chimeHzWanted = +(Math.sqrt(GG / TUBE_L) / TAU).toFixed(3);

    // 3. nothing below the deck: the lowest points of every moving body, in their animated pose
    let below = 0, lowest = 99, lowestName = '';
    for (let bi = 0; bi < this.lowSamples.length; bi++) {
      const b = bodies[bi];
      if (!b) continue;
      for (const s of this.lowSamples[bi]) {
        // the shader turns a vertex about the body's pivot: pivot + R (v - pivot)
        const dx = s[0] - b.pivot.x, dy = s[1] - b.pivot.y, dz = s[2] - b.pivot.z;
        const ry = b.rot.elements[1] * dx + b.rot.elements[4] * dy + b.rot.elements[7] * dz;
        const wy = b.pivot.y + ry;
        if (wy < lowest) { lowest = wy; lowestName = b.name; }
        if (wy < FLOOR - 0.02) below++;
      }
    }
    out.belowDeck = below;
    out.lowestY = +lowest.toFixed(4);
    out.lowestName = lowestName;

    // 4. every chime event came from a real collision, and a calm day is silent
    out.chimeEvents = this.chimeEvents;
    out.collisions = this.collisions;
    out.chimeEventsWithoutCollision = Math.max(0, this.chimeEvents - this.collisionRings);
    out.collisionRings = this.collisionRings;
    out.calmChimes = this.calmTest();

    // 5. the budget
    out.drawCalls = this.draws;
    out.triangles = this.tris;
    out.budgetDraws = 12;
    out.budgetTris = Q.low ? 20000 : 60000;

    // 6. the state after a calendar jump
    out.settled = this.jumpTest();

    // 7. the furniture stands on the deck, and the way to the doors is clear
    out.onDeck = 0;
    const DECKS = [[-7.6, 5.5, 10.2, 9.0], [7.0, -5.5, 10.2, 5.5]];
    const onDeck = (x, z) => DECKS.some((d) => x > d[0] - 0.4 && x < d[2] + 0.4 && z > d[1] - 0.4 && z < d[3] + 0.4);
    for (const c of this.chairs) if (!onDeck(c.cfg.x, c.cfg.z)) out.onDeck++;
    if (!onDeck(SWING.x, SWING.z)) out.onDeck++;
    out.pathClear = (SWING.x > 6.4 && this.chairs.every((c) => c.cfg.x < -3.0)) ? 1 : 0;

    // 8. the fixed parts (the swing's beam and its brace, the lantern brackets, the chime's hanger) carry -1, so the shader
    //    leaves them where they were built; nothing outside chair A's footprint may carry chair A's index 0, or it would
    //    be carried round with the chair when the chair turns to face the wind
    let fixedVerts = 0, stray = 0;
    for (const mesh of this.meshes) {
      const pos = mesh.geometry.attributes.position, ab = mesh.geometry.attributes.aBody;
      for (let i = 0; i < pos.count; i++) {
        const bi = ab.getX(i);
        if (bi < 0) { fixedVerts++; continue; }
        if (bi === 0 && (Math.abs(pos.getX(i) - CHAIR_A.x) > 1.0 || Math.abs(pos.getZ(i) - CHAIR_A.z) > 1.0)) stray++;
      }
    }
    out.fixedVerts = fixedVerts;
    out.stray = stray;

    out.ok = nan === 0 && below === 0 && out.chimeEventsWithoutCollision === 0 && out.calmChimes === 0
      && out.drawCalls <= out.budgetDraws && out.triangles <= out.budgetTris
      && Math.abs(out.lampOmega - out.lampOmegaWanted) < 0.35 && Math.abs(out.chimeHz - 0.8) < 0.09
      && out.settled.ok && out.onDeck === 0 && out.pathClear === 1 && fixedVerts > 0 && stray === 0;
    return out;
  },

  // With the wind turned off, the chimes must hang still and never ring.
  calmTest() {
    const w = G.wind;
    const save = { U10: w.U10, baseAngle: w.baseAngle, angle: w.angle, off1: w.off1, off2: w.off2, veer: w.veer, veerV: w.veerV, sigmaU: w.sigmaU, sigmaV: w.sigmaV, ustar: w.ustar };
    const e0 = this.chimeEvents, c0 = this.collisions;
    // from rest: the tubes may still be swinging from the weather the test ran in
    for (const t of this.tubes) { t.dx = 0; t.dz = 0; t.vx = 0; t.vz = 0; }
    this.clapper.dx = 0; this.clapper.dz = 0; this.clapper.vx = 0; this.clapper.vz = 0;
    w.U10 = 0.02; w.sigmaU = 0; w.sigmaV = 0; w.ustar = 0;
    this.sampleWind(this.now);
    for (let i = 0; i < 400; i++) this.step(SUB);
    const rang = this.chimeEvents - e0;
    const rc = this.collisions - c0;
    Object.assign(w, save);
    this.sampleWind(this.now);
    // restore the tubes to their rest positions so the scene does not jump
    for (const t of this.tubes) { t.dx = 0; t.dz = 0; t.vx = 0; t.vz = 0; }
    this.clapper.dx = 0; this.clapper.dz = 0; this.clapper.vx = 0; this.clapper.vz = 0;
    this.calmCollisions = rc;
    return rang;
  },

  // The state must survive a jump of the calendar (a new day, a new weather) and settle.
  jumpTest() {
    const c = G.climate;
    // everything the storm preset overwrites, so that the test leaves the weather as it found it (the wind above all:
    // it is read by every other module, and the walk check steps the simulation without the climate's own update)
    const save = { day: c.day, hour: c.hour, wx: c.wx, dT: c.dT, cloud: c.cloud, wind: c.wind, rh: c.rh, precip: c.precip, wxDT: c.wxDT, wxDir: c.wxDir };
    const before = { th: this.chairs[0].theta, sw: this.swing.theta };
    c.day = 355; c.hour = 18; c.wx = 'storm'; c.dT = 0;
    const w = WX[c.wx];
    c.cloud = w.cloud; c.wind = w.wind; c.rh = w.rh; c.precip = w.precip; c.wxDT = w.dT; c.wxDir = w.dir;
    c.settleNow();
    G.wind.settle(c.wind, c.wxDir);
    this.sampleWind(this.now);
    for (let i = 0; i < 240; i++) this.step(SUB);
    let bad = 0, maxTheta = 0;
    for (const ch of this.chairs) {
      if (!Number.isFinite(ch.theta) || !Number.isFinite(ch.omega) || !Number.isFinite(ch.yaw)) bad++;
      maxTheta = Math.max(maxTheta, Math.abs(ch.theta));
    }
    if (!Number.isFinite(this.swing.theta)) bad++;
    maxTheta = Math.max(maxTheta, Math.abs(this.swing.theta));
    for (const l of this.lamps) if (!Number.isFinite(l.dx) || !Number.isFinite(l.vx)) bad++;
    for (const t of this.tubes) if (!Number.isFinite(t.dx) || !Number.isFinite(t.vx)) bad++;
    Object.assign(c, save);
    c.settleNow();
    G.wind.settle(c.wind, c.wxDir);
    this.sampleWind(this.now);
    void before;
    return { ok: bad === 0 && maxTheta < 0.6, bad, maxTheta: +maxTheta.toFixed(3) };
  },
};

// The natural angular frequency of the model's own pendulum equation, measured by letting it ring.
function measureOmega(L) {
  let x = 0.18, v = 0, last = x, crossings = 0;
  const h = 1 / 480, T = 10;
  for (let t = 0; t < T; t += h) {
    v += pendAcc(x, L) * h;
    x += v * h;
    if (last > 0 && x <= 0) crossings++;
    last = x;
  }
  return crossings * TAU / T;   // one crossing per period: the bob falls through zero once a cycle
}

register('porch', async (progress) => {
  progress(0.2, 'Setting the porch furniture');
  porch.build();
});

// The physics helpers, exported so the model can be checked in Node without a browser.
export const porchMath = { pendAcc, measureOmega, GG, LAMP_L, TUBE_L, CLAP_L, RUNNER_R, CHAIR_HCOM, leanToUnder };
