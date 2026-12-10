// birds.js — the wildlife of the lake: Canada geese in formation, dabbling mallards, a diving loon, wheeling gulls,
// chickadees and cardinals at the bird feeder.
//
// The rules this file implements (section 12 of the brief):
//   * Every bird flies through the air: its ground velocity is its own airspeed plus the local wind (G.wind.windAt).
//   * Coordinated turns: the bank angle is phi = atan(V * omega / g), with V the airspeed and omega the turn rate.
//   * The wing has two segments (arm and hand). The downstroke takes 60 % of the beat; the hand folds and sweeps back on the upstroke.
//   * Landing: the bird flares (the nose pitches up, the wings spread, the beats become fast and shallow).
//   * Canada geese fly in a V: the followers ride the leader's wingtip upwash at about 35 degrees back, one wingspan to the side.
//   * The mallards bob on the real waves (G.waves.heightAt / normalAt) and tip up to feed.
//   * The loon rides low mid-lake, dives for about 30 s and surfaces somewhere else; it wails at dusk.
//   * The gulls wheel over the lake; in strong wind they hang over the shore, beak into the wind, airspeed matching the wind.
//   * The chickadees fly in bounding flight (flap bursts, closed-wing glides) and visit the feeder, hopping and turning.
//   * The cardinals (a red male and a buff female) stay all winter and visit the feeder too.
//   * One bird per feeder perch: every perch is reserved, so two birds never share one.
//
// Everything is drawn with one InstancedMesh: the parts (body, left wing, right wing) of every species are merged into one
// buffer; the vertex shader picks the species of each instance and articulates the wings.
import * as THREE from 'three';
import { G, Q } from './globals.js';
import { register } from './registry.js';
import { events } from './events.js';
import { rng, clamp, sat, lerp, damp, smoothstep, angDiff, TAU } from './util.js';
import { lakeDist } from './heightfield.js';
import { groundAt } from './terrain.js';
import { PROPS } from './layout.js';
import { surface, surfaceDepth } from './surface.js';

const GRAV = 9.81;          // m/s^2
const MAXB = 96;            // instance slots
const DOWN = 0.6;           // the downstroke takes 60 % of the beat

// ---- small maths -------------------------------------------------------------------------------------------
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a) => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Vertex colours are written in linear light.
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const C = (hex) => [toLin(((hex >> 16) & 255) / 255), toLin(((hex >> 8) & 255) / 255), toLin((hex & 255) / 255)];
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---- one mesh builder: positions, colours and the articulation attributes share one buffer ---------------------
class Geo {
  constructor() { this.p = []; this.c = []; this.i = []; this.info = []; this.piv = []; this.sh = []; this.wg = []; }
  vert(x, y, z, col, info, piv, sh, wg) {
    const i = this.p.length / 3;
    this.p.push(x, y, z);
    this.c.push(col[0], col[1], col[2]);
    this.info.push(info[0], info[1], info[2]);
    this.piv.push(piv[0], piv[1], piv[2]);
    this.sh.push(sh[0], sh[1], sh[2]);
    // the wing parameters arrive either as a species record ({ amp, fold, gamma, bob }) or as a plain array
    if (Array.isArray(wg)) this.wg.push(wg[0], wg[1], wg[2], wg[3]);
    else this.wg.push(wg.amp, wg.fold, wg.gamma, wg.bob);
    return i;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 3));      // (part, segment, owner)
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.piv, 3));      // the joint this vertex turns about
    g.setAttribute('aShoulder', new THREE.Float32BufferAttribute(this.sh, 3));   // where the wing is attached
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(this.wg, 4));        // (beat amplitude, hand fold, hand lift, body bob)
    g.setIndex(this.i);
    g.computeVertexNormals();
    // a non-finite vertex would make the whole bird vanish (the shader adds the wing bob to every part), so say so at once
    const finite = (a) => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; };
    if (!finite(this.p) || !finite(this.wg)) console.warn('birds: a species mesh has non-finite values');
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 200);
    return g;
  }
}

// A closed tube lofted through a path. The rings advance along the path; the frame is (right, up, tangent) with right x up = -tangent.
function tube(G, path, seg, paint, info, piv, sh, wg) {
  const rings = [];
  for (let s = 0; s < path.length; s++) {
    const q = path[s];
    const t = norm3(s < path.length - 1 ? sub3(path[s + 1].p, q.p) : sub3(q.p, path[s - 1].p));
    const ref = Math.abs(t[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
    const up = norm3(sub3(ref, mul3(t, dot3(ref, t))));
    const right = cross3(t, up);
    const ring = [];
    for (let i = 0; i < seg; i++) {
      const th = (i / seg) * TAU, c = Math.cos(th), sn = Math.sin(th);
      const e = q.e || 2, k = 2 / e;
      const rx = q.rx * Math.sign(c) * Math.pow(Math.abs(c), k);
      const ry = q.ry * Math.sign(sn) * Math.pow(Math.abs(sn), k);
      const p = [q.p[0] + right[0] * rx + up[0] * ry, q.p[1] + right[1] * rx + up[1] * ry, q.p[2] + right[2] * rx + up[2] * ry];
      ring.push({ p, th, u: path.length > 1 ? s / (path.length - 1) : 0 });
    }
    rings.push(ring);
  }
  const base = G.p.length / 3;
  for (let s = 0; s < rings.length; s++) for (let i = 0; i < seg; i++) {
    const v = rings[s][i];
    G.vert(v.p[0], v.p[1], v.p[2], paint(v.u, v.th, v.p), info, piv, sh, wg);
  }
  for (let s = 0; s < rings.length - 1; s++) for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    const a = base + s * seg + i, b = base + s * seg + j, d = base + (s + 1) * seg + i, e = base + (s + 1) * seg + j;
    G.quad(a, d, e, b);
  }
}

// A wing: a thin cambered plate with an arm (inner) and a hand (outer) that can fold against each other.
function wing(G, side, o) {
  const NU = o.nu, NV = o.nv, sx = side, sh = o.shoulder;
  const elbow = [sh[0] + sx * o.span * o.uArm, sh[1], sh[2]];
  const parts = [[0, o.uArm, 0], [o.uArm, 1, 1]];                     // the arm and the hand, as separate grids
  for (const [u0, u1, seg] of parts) {
    for (const face of [1, -1]) {
      const base = G.p.length / 3;
      for (let i = 0; i <= NU; i++) {
        const u = lerp(u0, u1, i / NU);
        for (let j = 0; j <= NV; j++) {
          const v = j / NV;
          const chord = o.chord(u), lead = o.lead(u);
          const x = sh[0] + sx * o.span * u;
          const z = lead - v * chord;
          const cam = o.camber * Math.sin(Math.PI * v) * (1 - 0.55 * u);
          const th = o.thick * Math.pow(Math.sin(Math.PI * v), 0.6) * (1 - 0.85 * u * u);
          const y = sh[1] + cam + face * th * 0.5;
          G.vert(x, y, z, o.paint(u, v, face), [o.part, seg, o.owner], seg ? elbow : sh, sh, o.wg);
        }
      }
      for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
        const a = base + i * (NV + 1) + j, b = a + 1, d = a + NV + 1, e = d + 1;
        if (sx * face > 0) G.quad(a, d, e, b); else G.quad(a, b, e, d);
      }
    }
  }
}

// A primitive (the eyes) merged into the same buffer.
function addPrim(G, geo, mtx, col, info, piv, sh, wg) {
  const pos = geo.attributes.position, idx = geo.index;
  const base = G.p.length / 3;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mtx);
    G.vert(v.x, v.y, v.z, col, info, piv, sh, wg);
  }
  if (idx) for (let i = 0; i < idx.count; i += 3) G.tri(base + idx.getX(i), base + idx.getX(i + 1), base + idx.getX(i + 2));
  else for (let i = 0; i < pos.count; i += 3) G.tri(base + i, base + i + 1, base + i + 2);
}

// ---- the species -------------------------------------------------------------------------------------------
// The body profile (a fraction of the body's length from the breast to the tail) and the radii as a fraction of the body radius.
const PROFILE = [[0, 0.16], [0.10, 0.60], [0.26, 0.92], [0.46, 1.0], [0.66, 0.88], [0.84, 0.52], [1, 0.12]];
function profileAt(t) {
  for (let i = 0; i < PROFILE.length - 1; i++) {
    if (t <= PROFILE[i + 1][0]) {
      const k = (t - PROFILE[i][0]) / (PROFILE[i + 1][0] - PROFILE[i][0]);
      return lerp(PROFILE[i][1], PROFILE[i + 1][1], k);
    }
  }
  return PROFILE[PROFILE.length - 1][1];
}

const SPECIES = {
  goose: {
    owner: 1, call: 'goose', callEvery: [8, 16], air: 14.0, turn: 0.30, beat: 2.6, span: 1.78,
    wing: { amp: 0.60, fold: 0.62, gamma: 0.30, bob: 0.055 }, size: 1.0, lift: 0.0,
  },
  mallardM: {
    owner: 2, call: 'mallard', callEvery: [6, 14], air: 6.0, turn: 0.7, beat: 5.2, span: 0.82,
    wing: { amp: 0.85, fold: 0.75, gamma: 0.35, bob: 0.02 }, size: 1.0, lift: 0.0,
  },
  mallardF: {
    owner: 3, call: 'mallard', callEvery: [9, 18], air: 6.0, turn: 0.7, beat: 5.2, span: 0.78,
    wing: { amp: 0.85, fold: 0.75, gamma: 0.35, bob: 0.02 }, size: 1.0, lift: 0.0,
  },
  loon: {
    owner: 4, call: 'loon', callEvery: [22, 48], air: 0, turn: 0.4, beat: 3.4, span: 1.06,
    wing: { amp: 0.55, fold: 0.55, gamma: 0.25, bob: 0.02 }, size: 1.0, lift: 0.0,
  },
  gull: {
    owner: 5, call: 'gull', callEvery: [10, 26], air: 11.0, turn: 0.55, beat: 2.5, span: 1.38,
    wing: { amp: 0.52, fold: 0.55, gamma: 0.22, bob: 0.03 }, size: 1.0, lift: 0.0,
  },
  chickadee: {
    owner: 6, call: 'chickadee', callEvery: [7, 15], air: 8.5, turn: 1.5, beat: 11.0, span: 0.22,
    wing: { amp: 1.05, fold: 0.95, gamma: 0.45, bob: 0.012 }, size: 1.0, lift: 0.0,
  },
  cardinalM: {
    owner: 7, call: 'cardinal', callEvery: [9, 20], air: 9.5, turn: 1.3, beat: 6.0, span: 0.32,
    wing: { amp: 0.80, fold: 0.80, gamma: 0.40, bob: 0.016 }, size: 1.0, lift: 0.0,
  },
  cardinalF: {
    owner: 8, call: 'cardinal', callEvery: [12, 24], air: 9.5, turn: 1.3, beat: 6.0, span: 0.30,
    wing: { amp: 0.80, fold: 0.80, gamma: 0.40, bob: 0.016 }, size: 1.0, lift: 0.0,
  },
};

// ---- the geometry of every species -------------------------------------------------------------------------
// Each builder writes one body (with its neck, head, bill and markings) and both wings into the shared buffer.
function buildBody(G, d) {
  const seg = d.seg || 20, stations = 11;
  const path = [];
  for (let i = 0; i < stations; i++) {
    const t = i / (stations - 1);
    const r = profileAt(t) * d.rad;
    path.push({
      p: [0, d.belly * d.rad * Math.sin(Math.PI * t) * -1, lerp(d.len * 0.40, -d.len * 0.60, t)],
      rx: r, ry: r * (d.flat ? 0.78 : 0.92), e: d.e || 2.3,
    });
  }
  tube(G, path, seg, (u, th, p) => d.paint(u, th, p), [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
}

// A generic head: a small rounded blob, optionally with a crest and a bill.
function buildHead(G, d) {
  const seg = d.seg || 16, h = d.head;      // the head's measurements live in d.head
  const path = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const r = h.headR * (0.62 + 0.38 * Math.sin(Math.PI * (0.25 + 0.75 * t))) * (1 - 0.30 * t);
    path.push({ p: [0, h.headY + h.headTilt * t, h.headZ + h.headLen * t], rx: r, ry: r * 0.92, e: 2.1 });
  }
  tube(G, path, seg, (u, th, p) => d.paintHead(u, th, p), [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
  if (d.crest) {
    // the crest: a narrow cone leaning back off the crown
    const cp = [];
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      cp.push({ p: [0, h.headY + h.headR * 0.75 + t * d.crestH, h.headZ + h.headLen * 0.42 - t * d.crestH * 0.85], rx: d.crestR * (1 - t * 0.92), ry: d.crestR * 0.42 * (1 - t * 0.92), e: 2.0 });
    }
    tube(G, cp, 8, () => d.crestCol, [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
  }
}

// A bill: a flattened wedge that tapers to a point.
function buildBill(G, d) {
  const b = d.bill;                           // the bill's measurements live in d.bill
  const path = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const w = b.billW * (1 - t * 0.88);
    path.push({
      p: [0, b.billY + b.billDrop * t * t, b.billZ + b.billLen * t],
      rx: w, ry: w * (b.billFlat || 0.42), e: 2.6,
    });
  }
  tube(G, path, 12, (u, th, p) => (d.paintBill ? d.paintBill(u, th, p) : d.bill.billCol), [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
}

// The tail: a flat wedge that lifts the rear of the body.
function buildTail(G, d) {
  const tl = d.tail;                          // the tail's measurements live in d.tail
  const path = [];
  const n = 4;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    path.push({
      p: [0, tl.tailY + t * tl.tailUp, tl.tailZ - t * tl.tailLen],
      rx: tl.tailW * (1 - t * 0.55), ry: tl.tailT * (1 - t * 0.5), e: 2.4,
    });
  }
  tube(G, path, 10, () => d.tail.tailCol, [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
}

function buildEyes(G, d) {
  if (!d.eye) return;
  const g = new THREE.SphereGeometry(d.eye, 7, 5);
  for (const s of [1, -1]) {
    const m = new THREE.Matrix4().makeTranslation(s * d.eyeX, d.eyeY, d.eyeZ);
    addPrim(G, g, m, C(0x0b0b10), [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
  }
}

// The wing planform of a species.
function wingDef(d, side) {
  const sh = [side * d.wingX, d.wingY, d.wingZ];
  return {
    part: side > 0 ? 1 : 2, owner: d.owner, nu: d.nu || 12, nv: d.nv || 5, uArm: d.uArm || 0.45,
    span: d.spanHalf, thick: d.thick, camber: d.camber, shoulder: sh, wg: d.wing,
    chord: d.chord, lead: d.lead, paint: d.paintWing,
  };
}

export const birds = {
  list: [],            // every bird record
  flock: [],          // the geese, leader first
  mallards: [],
  loon: null,
  gulls: [],
  feederBirds: [],
  feeder: null,       // the feeder we use (G.feeder, or the fallback)
  perches: [],        // the reserved perches
  loonDives: [],      // the measured dive times, for the test
  flockT: 0,          // seconds since the current skein of geese set off (the wander of the flight line is measured from it)
  mesh: null, ready: false,
  _r: null,

  init() {
    this._r = rng(20240711);
    const mat = surface(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.0 }), {
      id: 'birds', vertexPars: PARS, vertexHook: HOOK, snow: 0.22, wet: 0.5, frost: 0.3,
    });
    const depthMat = surfaceDepth(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), {
      id: 'birds', vertexPars: PARS, vertexHook: HOOK_N,
    });

    // One instanced mesh per species. (The first version merged the parts of all eight species into one buffer and let the
    // shader collapse the seven that did not belong to an instance: every bird cost the triangles of all eight, about
    // 2,900, of which seven eighths were degenerate.)
    this.meshes = {};
    for (const name of Object.keys(SPECIES)) {
      const G2 = new Geo();
      buildSpecies(G2, name);
      const geo = G2.build();
      const aPhase = new THREE.InstancedBufferAttribute(new Float32Array(MAXB), 1);
      const aState = new THREE.InstancedBufferAttribute(new Float32Array(MAXB * 4), 4);
      geo.setAttribute('aPhase', aPhase);
      geo.setAttribute('aState', aState);
      const mesh = new THREE.InstancedMesh(geo, mat, MAXB);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = false;          // wings in the sun shadow map are not worth it (the lake shows no shadows either)
      mesh.customDepthMaterial = depthMat;
      mesh.name = 'birds.' + name;
      G.scene.add(mesh);
      this.meshes[name] = { mesh, aPhase, aState, n: 0 };
    }
    this.mesh = this.meshes.goose.mesh;      // the old single-mesh handle (look-dev tools)

    this.makeBirds();
    this.syncFeeder(true);
    G.birds = this;
    this.ready = true;
    G.add((dt, t) => this.update(dt, t));
  },
};

// ---- the shader: variant selection and the wing articulation ----------------------------------------------
const PARS = `
attribute vec3 aInfo;      // (part: 0 body, 1 left wing, 2 right wing; segment: 0 arm, 1 hand; owner: species)
attribute vec3 aPivot;     // the joint this vertex turns about (the elbow for the hand)
attribute vec3 aShoulder;  // where the wing is attached to the body
attribute vec4 aWing;      // (beat amplitude, hand fold back, hand lift, body bob)
attribute float aPhase;    // the wing beat phase, 0..1
attribute vec4 aState;     // (tuck, flare, sweep, downstroke fraction)
mat3 bRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 bRotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 bRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
`;

// The downstroke takes aState.w of the beat (60 % for a bird); the hand folds on the upstroke and sweeps back.
const HOOK = `
// The species of an instance rides in the length of the first instance-matrix column, so the shader can tell the
// species of every instance without depending on a custom instanced attribute.
float owner = floor((length(instanceMatrix[0].xyz) - 1.0) * 1000.0 + 0.5);
if (owner > 0.5 && abs(aInfo.z - owner) > 0.5) {
  transformed = vec3(0.0);                       // a vertex of another species: collapse it away
} else {
  float bob = aWing.w * (1.0 - aState.x);
  if (aInfo.x > 0.5) {
    float sgn = aInfo.x > 1.5 ? -1.0 : 1.0;      // the right wing is the mirror of the left
    float ph = aPhase;
    float down = ph < aState.w ? 1.0 : 0.0;
    float u = down > 0.5 ? ph / aState.w : (ph - aState.w) / max(1.0 - aState.w, 0.001);
    float th = aWing.x * (down > 0.5 ? (1.0 - 2.0 * u) : (2.0 * u - 1.0));
    th *= mix(1.0, 0.5, aState.y) * (1.0 - aState.x);   // a flare spreads the wings; a tuck holds them still
    float fold = down > 0.5 ? (1.0 - u) : u;           // the hand is folded at the top and extends on the downstroke
    fold = max(fold, aState.x);                        // a tucked wing keeps its hand folded
    mat3 Rf = bRotY(sgn * aWing.y * fold) * bRotX(aWing.z * fold);
    mat3 Rs = bRotY(sgn * (aState.z + aState.x * 1.35));
    mat3 Rb = bRotZ(sgn * th);
    mat3 R = Rb * Rs * Rf;
    vec3 piv = aInfo.y > 0.5 ? aPivot : aShoulder;
    vec3 q = Rf * (transformed - piv) + piv;           // the hand folds against the arm
    q = Rs * (q - aShoulder) + aShoulder;              // the whole wing sweeps back
    q = Rb * (q - aShoulder) + aShoulder;              // the arm beats about the shoulder
    q = aShoulder + (q - aShoulder) * mix(1.0, 0.36, aState.x);   // a tucked wing (swimming, perched, roosting) lies small against the body
    transformed = q;
    sObjN = mat3(instanceMatrix) * (R * objectNormal);
    vWNormal = normalize(mat3(modelMatrix) * sObjN);
  }
  transformed.y += bob * sin(6.28318530718 * aPhase);
}
#ifdef USE_INSTANCING
  sWP = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
#else
  sWP = modelMatrix * vec4(transformed, 1.0);
#endif
`;

// ---- the palettes ------------------------------------------------------------------------------------------
const GOOSE = { body: C(0x8d7c62), back: C(0x6d5f4c), belly: C(0xc0b39a), black: C(0x15161b), white: C(0xf3f0e7), bill: C(0x1d1d23) };
const DRAKE = { green: C(0x1d6b47), ring: C(0xf4f2ea), chest: C(0x7f4b2c), grey: C(0xa79a86), spec: C(0x41598a), white: C(0xebe6d7), bill: C(0xdcb53c), tail: C(0x17171c) };
const HEN = { body: C(0x8c6b47), head: C(0x9b7c58), spec: C(0x41598a), white: C(0xebe6d7), bill: C(0xcb8b3d), tail: C(0x4c3b2c), dark: C(0x5b432c) };
const LOONC = { black: C(0x16171d), white: C(0xeeeade), checkA: C(0x2c2d34), checkB: C(0xd9d5ca), bill: C(0x24252c), eye: C(0x8e3022) };
const GULLC = { white: C(0xf3f2ec), grey: C(0x99a1aa), pale: C(0xb8bec3), dark: C(0x20222b), bill: C(0xd8b13b), ring: C(0x1b1c23), leg: C(0x2c2c33) };
const CHICKC = { cap: C(0x15181d), cheek: C(0xf5f3ec), back: C(0x8d96a0), flank: C(0xc5af84), bill: C(0x1c1c22) };
const CARDM = { body: C(0xb3261e), back: C(0x8d1a16), belly: C(0xc4382c), mask: C(0x1b1619), bill: C(0xdf7c2b) };
const CARDF = { body: C(0xb18b62), back: C(0x8d6244), belly: C(0xc09b73), mask: C(0x6c4a37), bill: C(0xc6502d) };

// ---- one bird's shape ---------------------------------------------------------------------------------------
function assemble(G, d) {
  buildBody(G, d);
  buildTail(G, d);
  if (d.neck) tube(G, d.neck.path, d.neck.seg || 12, d.neck.paint, [0, 0, d.owner], [0, 0, 0], [0, 0, 0], d.wing);
  buildHead(G, d);
  if (d.bill) buildBill(G, d);
  buildEyes(G, d);
  wing(G, 1, wingDef(d, 1));
  wing(G, -1, wingDef(d, -1));
}

// Canada goose: a plump grey-brown body, a long black neck and a white chinstrap.
function buildGoose(G) {
  assemble(G, {
    owner: 1, seg: 20, len: 0.74, rad: 0.145, belly: 0.18, e: 2.3, wing: SPECIES.goose.wing,
    paint: (u, th) => {
      let c = mixc(GOOSE.body, GOOSE.back, smoothstep(0.25, 0.95, u));
      return mixc(c, GOOSE.belly, Math.max(0, -Math.sin(th)) * 0.7);
    },
    neck: {
      path: [
        { p: [0, 0.05, 0.20], rx: 0.078, ry: 0.082, e: 2.2 },
        { p: [0, 0.15, 0.265], rx: 0.060, ry: 0.064, e: 2.2 },
        { p: [0, 0.26, 0.315], rx: 0.051, ry: 0.053, e: 2.2 },
        { p: [0, 0.355, 0.360], rx: 0.046, ry: 0.048, e: 2.2 },
      ],
      seg: 14, paint: () => GOOSE.black,
    },
    head: { headR: 0.052, headY: 0.375, headZ: 0.360, headLen: 0.080, headTilt: 0.035 },
    paintHead: (u, th, p) => (Math.abs(p[0]) > 0.024 && p[1] < 0.372 ? GOOSE.white : GOOSE.black),
    bill: { billZ: 0.432, billLen: 0.078, billW: 0.037, billY: 0.366, billDrop: -0.014, billFlat: 0.44, billCol: GOOSE.black },
    tail: { tailZ: -0.42, tailLen: 0.18, tailW: 0.078, tailT: 0.016, tailY: 0.010, tailUp: 0.028, tailCol: GOOSE.black },
    eye: 0.0075, eyeX: 0.037, eyeY: 0.392, eyeZ: 0.398,
    wingX: 0.126, wingY: 0.058, wingZ: 0.0, spanHalf: 0.865, uArm: 0.42, thick: 0.055, camber: 0.022,
    chord: (u) => 0.30 * (1 - 0.72 * Math.pow(u, 1.35)) + 0.07 * u,
    lead: (u) => 0.11 - 0.30 * u,
    paintWing: (u) => mixc(GOOSE.body, GOOSE.black, Math.pow(u, 2.4) * 0.9),
  });
}

// Mallard: a drake (green head, yellow bill, chestnut breast) or a hen (brown, blue speculum).
function buildMallard(G, drake) {
  const P = drake ? DRAKE : HEN;
  assemble(G, {
    owner: drake ? 2 : 3, seg: 18, len: 0.44, rad: 0.108, belly: 0.24, e: 2.3, wing: drake ? SPECIES.mallardM.wing : SPECIES.mallardF.wing,
    paint: (u, th) => {
      let c = drake ? mixc(P.chest, P.grey, smoothstep(0.18, 0.55, u)) : mixc(P.body, P.dark, smoothstep(0.3, 0.95, u));
      return mixc(c, P.white, Math.max(0, -Math.sin(th)) * 0.55);
    },
    neck: {
      path: [
        { p: [0, 0.055, 0.135], rx: 0.062, ry: 0.068, e: 2.2 },
        { p: [0, 0.115, 0.165], rx: 0.046, ry: 0.050, e: 2.2 },
        { p: [0, 0.150, 0.185], rx: 0.042, ry: 0.045, e: 2.2 },
      ],
      seg: 12,
      paint: (u) => (drake ? (u < 0.45 ? P.ring : P.green) : P.head),
    },
    head: { headR: 0.043, headY: 0.165, headZ: 0.185, headLen: 0.062, headTilt: 0.018 },
    paintHead: (u, th, p) => (drake ? P.green : mixc(P.head, P.dark, smoothstep(0.1, 0.8, u))),
    bill: { billZ: 0.240, billLen: 0.062, billW: 0.033, billY: 0.158, billDrop: -0.010, billFlat: 0.40, billCol: P.bill },
    tail: { tailZ: -0.255, tailLen: 0.10, tailW: 0.052, tailT: 0.014, tailY: 0.030, tailUp: 0.030, tailCol: drake ? P.tail : P.tail },
    eye: 0.0055, eyeX: 0.031, eyeY: 0.178, eyeZ: 0.205,
    wingX: 0.093, wingY: 0.052, wingZ: 0.005, spanHalf: 0.395, uArm: 0.44, thick: 0.040, camber: 0.016,
    chord: (u) => 0.185 * (1 - 0.70 * Math.pow(u, 1.3)) + 0.055 * u,
    lead: (u) => 0.075 - 0.155 * u,
    paintWing: (u, v) => {
      const spec = (u > 0.30 && u < 0.62 && v > 0.45) ? 1 : 0;     // the blue speculum
      let c = drake ? P.grey : P.body;
      c = mixc(c, P.spec, spec);
      return mixc(c, P.white, (u > 0.28 && u < 0.66 && (v < 0.16 || v > 0.9)) ? 0.8 : 0);
    },
  });
}

// Common loon: a black head and neck, a checkered back, a white underside and a long pointed bill.
function buildLoon(G) {
  assemble(G, {
    owner: 4, seg: 18, len: 0.52, rad: 0.115, belly: 0.22, e: 2.3, wing: SPECIES.loon.wing,
    paint: (u, th, p) => {
      const back = Math.max(0, Math.sin(th));
      const belly = Math.max(0, -Math.sin(th));
      // the checkered back: a grid of black and white squares
      const cx = Math.floor(p[0] / 0.030), cz = Math.floor((p[2] + 0.3) / 0.030);
      const chk = ((cx + cz) & 1) ? LOONC.checkA : LOONC.checkB;
      let c = mixc(chk, LOONC.black, smoothstep(0.55, 0.95, back) * 0.55);
      return mixc(c, LOONC.white, belly * 0.92);
    },
    neck: {
      path: [
        { p: [0, 0.07, 0.165], rx: 0.062, ry: 0.070, e: 2.2 },
        { p: [0, 0.145, 0.205], rx: 0.044, ry: 0.048, e: 2.2 },
        { p: [0, 0.195, 0.235], rx: 0.039, ry: 0.042, e: 2.2 },
      ],
      seg: 12, paint: () => LOONC.black,
    },
    head: { headR: 0.042, headY: 0.215, headZ: 0.235, headLen: 0.058, headTilt: 0.012 },
    paintHead: (u, th, p) => (Math.abs(p[0]) > 0.020 && p[1] < 0.222 && p[1] > 0.198 ? LOONC.eye : LOONC.black),
    bill: { billZ: 0.288, billLen: 0.085, billW: 0.026, billY: 0.212, billDrop: -0.006, billFlat: 0.40, billCol: LOONC.bill },
    tail: { tailZ: -0.305, tailLen: 0.09, tailW: 0.040, tailT: 0.012, tailY: 0.012, tailUp: 0.018, tailCol: LOONC.black },
    eye: 0.0055, eyeX: 0.030, eyeY: 0.226, eyeZ: 0.252,
    wingX: 0.098, wingY: 0.058, wingZ: 0.0, spanHalf: 0.50, uArm: 0.45, thick: 0.042, camber: 0.018,
    chord: (u) => 0.20 * (1 - 0.72 * Math.pow(u, 1.3)) + 0.05 * u,
    lead: (u) => 0.08 - 0.175 * u,
    paintWing: (u, v) => {
      const chk = (Math.floor(u / 0.16) + Math.floor(v / 0.5)) & 1;
      return chk ? LOONC.checkB : LOONC.checkA;
    },
  });
}

// Ring-billed gull: a white head and underbody, a grey mantle, black wingtips and a yellow bill with a black ring.
function buildGull(G) {
  assemble(G, {
    owner: 5, seg: 18, len: 0.44, rad: 0.098, belly: 0.20, e: 2.3, wing: SPECIES.gull.wing,
    paint: (u, th) => {
      const back = Math.max(0, Math.sin(th)), belly = Math.max(0, -Math.sin(th));
      let c = mixc(GULLC.white, GULLC.grey, back * smoothstep(0.15, 0.6, u) * 0.9);
      return mixc(c, GULLC.white, belly);
    },
    neck: {
      path: [
        { p: [0, 0.055, 0.140], rx: 0.058, ry: 0.062, e: 2.2 },
        { p: [0, 0.115, 0.175], rx: 0.042, ry: 0.046, e: 2.2 },
        { p: [0, 0.155, 0.195], rx: 0.038, ry: 0.041, e: 2.2 },
      ],
      seg: 12, paint: () => GULLC.white,
    },
    head: { headR: 0.040, headY: 0.172, headZ: 0.195, headLen: 0.058, headTilt: 0.010 },
    paintHead: () => GULLC.white,
    bill: { billZ: 0.245, billLen: 0.068, billW: 0.027, billY: 0.168, billDrop: -0.010, billFlat: 0.44, billCol: GULLC.bill },
    tail: { tailZ: -0.255, tailLen: 0.11, tailW: 0.056, tailT: 0.013, tailY: 0.016, tailUp: 0.022, tailCol: GULLC.white },
    eye: 0.0055, eyeX: 0.029, eyeY: 0.182, eyeZ: 0.212,
    wingX: 0.086, wingY: 0.050, wingZ: 0.0, spanHalf: 0.665, uArm: 0.42, thick: 0.038, camber: 0.014,
    chord: (u) => 0.215 * (1 - 0.74 * Math.pow(u, 1.4)) + 0.045 * u,
    lead: (u) => 0.085 - 0.235 * u,
    paintWing: (u, v) => {
      let c = mixc(GULLC.pale, GULLC.grey, smoothstep(0.1, 0.5, u) * 0.8);
      c = mixc(c, GULLC.dark, smoothstep(0.82, 0.97, u));
      return mixc(c, GULLC.white, (u > 0.86 && u < 0.93 && v > 0.35 && v < 0.7) ? 0.9 : 0);
    },
  });
}

// Black-capped chickadee: a black cap and bib, white cheeks, a grey back and buff flanks.
function buildChickadee(G) {
  assemble(G, {
    owner: 6, seg: 14, len: 0.118, rad: 0.033, belly: 0.22, e: 2.3, wing: SPECIES.chickadee.wing,
    paint: (u, th) => {
      const back = Math.max(0, Math.sin(th)), belly = Math.max(0, -Math.sin(th));
      let c = mixc(CHICKC.back, CHICKC.flank, smoothstep(0.2, 0.8, u));
      c = mixc(c, CHICKC.cap, smoothstep(0.55, 0.95, u) * 0.9);
      return mixc(c, CHICKC.cheek, belly * 0.75);
    },
    neck: {
      path: [
        { p: [0, 0.024, 0.040], rx: 0.028, ry: 0.030, e: 2.2 },
        { p: [0, 0.044, 0.056], rx: 0.024, ry: 0.026, e: 2.2 },
      ],
      seg: 10, paint: (u) => (u < 0.4 ? CHICKC.cap : CHICKC.back),
    },
    head: { headR: 0.026, headY: 0.056, headZ: 0.056, headLen: 0.030, headTilt: 0.006 },
    paintHead: (u, th, p) => {
      const top = Math.max(0, Math.sin(th));
      if (top > 0.45) return CHICKC.cap;                       // the black cap
      if (Math.abs(p[0]) > 0.013 && p[1] < 0.050) return CHICKC.cap;   // the black bib
      return CHICKC.cheek;                                     // the white cheeks
    },
    bill: { billZ: 0.086, billLen: 0.020, billW: 0.008, billY: 0.054, billDrop: -0.002, billFlat: 0.5, billCol: CHICKC.bill },
    tail: { tailZ: -0.066, tailLen: 0.045, tailW: 0.022, tailT: 0.006, tailY: 0.008, tailUp: 0.008, tailCol: CHICKC.back },
    eye: 0.0028, eyeX: 0.018, eyeY: 0.060, eyeZ: 0.066,
    wingX: 0.029, wingY: 0.022, wingZ: 0.0, spanHalf: 0.105, uArm: 0.45, thick: 0.012, camber: 0.005,
    chord: (u) => 0.072 * (1 - 0.66 * Math.pow(u, 1.3)) + 0.018 * u,
    lead: (u) => 0.026 - 0.048 * u,
    paintWing: (u, v) => mixc(CHICKC.back, CHICKC.cheek, (u > 0.24 && u < 0.52 && v > 0.4 && v < 0.75) ? 0.85 : 0),
  });
}

// Northern cardinal: a red male with a black mask and a crest, or a buff female.
function buildCardinal(G, male) {
  const P = male ? CARDM : CARDF;
  assemble(G, {
    owner: male ? 7 : 8, seg: 16, len: 0.175, rad: 0.050, belly: 0.22, e: 2.3, wing: male ? SPECIES.cardinalM.wing : SPECIES.cardinalF.wing,
    paint: (u, th) => {
      const back = Math.max(0, Math.sin(th)), belly = Math.max(0, -Math.sin(th));
      let c = mixc(P.body, P.back, back * smoothstep(0.1, 0.7, u) * 0.8);
      return mixc(c, P.belly, belly * 0.6);
    },
    neck: {
      path: [
        { p: [0, 0.052, 0.058], rx: 0.040, ry: 0.044, e: 2.2 },
        { p: [0, 0.078, 0.076], rx: 0.033, ry: 0.036, e: 2.2 },
      ],
      seg: 10, paint: () => P.body,
    },
    head: { headR: 0.030, headY: 0.092, headZ: 0.078, headLen: 0.036, headTilt: 0.010 },
    paintHead: (u, th, p) => {
      const top = Math.max(0, Math.sin(th));
      if (top > 0.62 && u > 0.15) return P.mask;              // the mask around the bill
      return P.body;
    },
    bill: { billZ: 0.112, billLen: 0.030, billW: 0.013, billY: 0.088, billDrop: -0.004, billFlat: 0.55, billCol: P.bill },
    crest: true, crestH: 0.052, crestR: 0.016,
    crestCol: P.body,
    tail: { tailZ: -0.108, tailLen: 0.085, tailW: 0.034, tailT: 0.008, tailY: 0.014, tailUp: 0.018, tailCol: P.back },
    eye: 0.0032, eyeX: 0.021, eyeY: 0.098, eyeZ: 0.092,
    wingX: 0.044, wingY: 0.038, wingZ: 0.0, spanHalf: 0.152, uArm: 0.45, thick: 0.016, camber: 0.007,
    chord: (u) => 0.104 * (1 - 0.68 * Math.pow(u, 1.3)) + 0.026 * u,
    lead: (u) => 0.038 - 0.068 * u,
    paintWing: (u, v) => mixc(P.back, P.body, u * 0.6),
  });
}

function buildSpecies(G, name) {
  if (name === 'goose') return buildGoose(G);
  if (name === 'mallardM') return buildMallard(G, true);
  if (name === 'mallardF') return buildMallard(G, false);
  if (name === 'loon') return buildLoon(G);
  if (name === 'gull') return buildGull(G);
  if (name === 'chickadee') return buildChickadee(G);
  if (name === 'cardinalM') return buildCardinal(G, true);
  if (name === 'cardinalF') return buildCardinal(G, false);
}

// ---- the flight model --------------------------------------------------------------------------------------
// A bird steers towards a target. Its own velocity is the airspeed along that line; the wind is added to it, so the ground
// velocity is the airspeed plus the local wind. The bank angle follows the coordinated turn: phi = atan(V * omega / g).
function flyTo(b, tx, ty, tz, dt, wantH) {
  const dx = tx - b.x, dy = ty - b.y, dz = tz - b.z;
  const d = Math.hypot(dx, dy, dz) || 1e-6;
  const want = wantH === undefined ? Math.atan2(dz, dx) : wantH;
  const step = clamp(angDiff(want, b.h), -b.turn * dt, b.turn * dt);
  b.h += step;
  b.om = dt > 1e-6 ? step / dt : 0;
  b.p = damp(b.p, Math.asin(clamp(dy / d, -1, 1)), 2.5, dt);
  const cp = Math.cos(b.p), sp = Math.sin(b.p);
  b.ax = Math.cos(b.h) * cp * b.air;
  b.ay = sp * b.air;
  b.az = Math.sin(b.h) * cp * b.air;
}

// The ground velocity: the airspeed plus the local wind.
function integrate(b, dt) {
  const w = G.wind.windAt(b.x, b.y, b.z, tmpW);
  b.vx = b.ax + w.x; b.vy = b.ay + w.y; b.vz = b.az + w.z;
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
  // It follows the ground: a bird does not fly into a hillside. (The wind can carry it over rising ground, and a gale can carry
  // it a long way from home.)
  const floor = groundAt(b.x, b.z) + 0.5;
  if (b.y < floor) { b.y = floor; if (b.vy < 0) b.vy = 0; }
  b.phi = clamp(Math.atan(b.air * b.om / GRAV), -1.25, 1.25);   // the coordinated turn
}

// The body frame: forward, up and the banked right vector.
function setFrame(b, f, u, phi) {
  const uu = norm3(sub3(u, mul3(f, dot3(f, u))));
  const r = cross3(f, uu);
  const cb = Math.cos(phi), sb = Math.sin(phi);
  b.f = f;
  b.u = add3(mul3(uu, cb), mul3(r, sb));
  b.r = add3(mul3(r, cb), mul3(uu, -sb));
}

function flightFrame(b) {
  const cp = Math.cos(b.p), sp = Math.sin(b.p);
  const f = [Math.cos(b.h) * cp, sp, Math.sin(b.h) * cp];
  const r0 = [-Math.sin(b.h), 0, Math.cos(b.h)];
  const u0 = norm3(cross3(r0, f));
  const cb = Math.cos(b.phi), sb = Math.sin(b.phi);
  b.f = f;
  b.u = add3(mul3(u0, cb), mul3(r0, sb));
  b.r = add3(mul3(r0, cb), mul3(u0, -sb));
}

// ---- the birds and their behaviour --------------------------------------------------------------------------
const tmpW = { x: 0, y: 0, z: 0 };
const tmpW2 = { x: 0, y: 0, z: 0 };
const tmpN = { x: 0, y: 1, z: 0 };

function newBird(sp, extra) {
  const s = SPECIES[sp];
  const b = Object.assign({
    sp, owner: s.owner, s,
    x: 0, y: 0, z: 0, h: 0, p: 0, phi: 0, om: 0,
    ax: 0, ay: 0, az: 0, vx: 0, vy: 0, vz: 0,
    f: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0],
    phase: 0, beat: s.beat, air: s.air, turn: s.turn,
    state: 'idle', perch: -1, tuck: 0, flare: 0, hidden: true,
    m: new THREE.Matrix4(),
  }, extra || {});
  return b;
}

// Where the water reaches the shore: the mallards dabble just off it.
function shoreZ(x) {
  let prev = lakeDist(x, 4), pz = 4;
  for (let z = 4; z < 80; z += 0.5) {
    const d = lakeDist(x, z);
    if (prev < 0 && d >= 0) return pz + (z - pz) * (-prev) / (d - prev);
    prev = d; pz = z;
  }
  return 30;
}

Object.assign(birds, {
  makeBirds() {
    const r = this._r;
    this.list = [];
    // the geese: a leader and three ranks of two, one wingspan to the side and 35 degrees back
    this.geeseLateral = SPECIES.goose.span;                         // one wingspan to the side
    this.geeseBehind = this.geeseLateral / Math.tan(35 * Math.PI / 180);
    const flock = this.flock = [];
    for (let i = 0; i < 7; i++) {
      const leader = i === 0;
      const rank = leader ? 0 : Math.ceil(i / 2);
      const vrank = leader ? 0 : (i % 2 ? 1 : -1);
      const b = newBird('goose', { rank, vrank, leader, dir: 0 });
      b.h = leader ? -Math.PI / 2 : 0;
      flock.push(b);
      this.list.push(b);
    }
    // the mallards: a drake and two hens dabbling along the shore
    this.mallards = [];
    const mall = [['mallardM', -5.5], ['mallardF', -1.8], ['mallardF', 3.2]];
    for (const [sp, x] of mall) {
      const b = newBird(sp, { swimT: 2 + r() * 8, dabble: 2 + r() * 6, dabbling: false });
      b.x = x; b.z = shoreZ(x) + 3.4 + r() * 1.2;
      b.h = r() * TAU;
      b.y = G.waves ? G.waves.heightAt(b.x, b.z) + 0.015 : 0.015;
      this.mallards.push(b);
      this.list.push(b);
    }
    // the loon: low on the middle of the lake
    const loon = this.loon = newBird('loon', { state: 'swim', tgt: { x: 6, z: 62 } });
    loon.x = 6; loon.z = 62; loon.h = 0.4;
    this.list.push(loon);
    // the gulls: wheeling over the lake
    this.gulls = [];
    const gullSpots = [[-16, 58, 22, 16], [14, 74, 26, 21], [-2, 84, 19, 24], [26, 64, 24, 14]];
    for (const [cx, cz, rad, alt] of gullSpots) {
      const b = newBird('gull', {
        center: { x: cx, z: cz, y: alt }, radius: rad, dirSign: r() < 0.5 ? 1 : -1,
        omega: 11 / rad, anchor: { x: (r() - 0.5) * 22, y: 7 + r() * 4, z: shoreZ((r() - 0.5) * 22) + 5 },
      });
      b.x = cx + rad; b.z = cz; b.y = alt;
      this.gulls.push(b);
      this.list.push(b);
    }
    // the feeder birds: chickadees and cardinals
    this.feederBirds = [];
    const fb = [['chickadee', 0], ['chickadee', 1], ['chickadee', 2], ['cardinalM', 0], ['cardinalF', 1]];
    for (const [sp, i] of fb) {
      const b = newBird(sp, {
        state: 'waiting', sitT: 4 + r() * 14, hopT: 1 + r() * 2, hop: 0, glideT: r() * 1.2, burst: 0,
        perchOff: [(r() - 0.5) * 0.06, (r() - 0.5) * 0.06], lift: sp === 'chickadee' ? 0.030 : 0.045,
        roost: { x: 13 + (r() - 0.5) * 6, y: groundAt(13, 17) + 7 + r() * 4, z: 17 + (r() - 0.5) * 6 },
        tgt: { x: 0, y: 0, z: 0 },
      });
      b.x = b.roost.x + (r() - 0.5) * 2; b.y = b.roost.y; b.z = b.roost.z;
      this.feederBirds.push(b);
      this.list.push(b);
    }
  },

  // The goose flock turns with the season: north in spring, south in autumn. Each skein crosses the whole scene: it comes in over
  // the hills, passes over the cabin and the lake, and leaves over the hills on the other side. The first skein of the season starts
  // close in (it is there as soon as the season turns); every later one starts far out, so it arrives as a few specks over the hills.
  resetFlock(dir, far = false) {
    const lead = this.flock[0];
    lead.h = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    lead.x = -24; lead.z = dir > 0 ? (far ? -420 : -78) : (far ? 420 : 116);
    lead.y = far ? Math.max(60, groundAt(lead.x, lead.z) + 40) : 30;
    lead.ax = 0; lead.az = 0; lead.p = 0; lead.phi = 0; lead.om = 0;
    this.flockT = 0;
    // the followers start on their stations, one wingspan to the side and 35 degrees back
    const back = [-Math.cos(lead.h), 0, -Math.sin(lead.h)];      // the leader's backwards
    const right = [-Math.sin(lead.h), 0, Math.cos(lead.h)];        // the leader's right
    for (const b of this.flock) {
      b.state = 'cruise'; b.dir = dir;
      if (b.leader) continue;
      const behind = b.rank * this.geeseBehind;
      const lateral = b.rank * this.geeseLateral * b.vrank;
      b.x = lead.x + back[0] * behind + right[0] * lateral;
      b.z = lead.z + back[2] * behind + right[2] * lateral;
      b.y = lead.y + 0.3 * b.rank;
      b.h = lead.h;
      b.air = SPECIES.goose.air;
    }
  },

  // The feeder: props.js publishes G.feeder; without it we fall back to the post in PROPS.birdFeeder (ground height + 2 m).
  syncFeeder(force) {
    const f = G.feeder;
    let perches, key;
    if (f && f.perches && f.perches.length) {
      perches = f.perches;
      key = 'g' + perches.length + ':' + perches[0].x.toFixed(3) + ',' + perches[0].y.toFixed(3) + ',' + perches[0].z.toFixed(3);
    } else {
      const p = PROPS.birdFeeder;
      const y = groundAt(p.x, p.z) + p.h;
      perches = [];
      for (let i = 0; i < 4; i++) {
        const a = i * TAU / 4 + 0.7;
        perches.push({ x: p.x + Math.cos(a) * 0.24, y: y + 0.02, z: p.z + Math.sin(a) * 0.24 });
      }
      key = 'f' + p.x.toFixed(2) + ',' + p.z.toFixed(2) + ',' + y.toFixed(2);
    }
    if (key !== this.feederKey || force) {
      this.feederKey = key;
      this.perches = perches;
      this.perchOwner = perches.map(() => -1);
      for (const b of this.feederBirds) {
        if (b.perch >= 0) this.perchOwner[b.perch] = -1;
        b.perch = -1;
        if (b.state === 'perched' || b.state === 'approach') b.state = 'waiting';
      }
    }
    this.feeder = {
      x: f && f.x !== undefined ? f.x : perches[0].x,
      y: f && f.y !== undefined ? f.y : perches[0].y,
      z: f && f.z !== undefined ? f.z : perches[0].z,
    };
  },

  // Reserve a perch: one bird at a time, never two on the same one.
  claimPerch(b) {
    if (!this.perchOwner) return -1;
    for (let i = 0; i < this.perchOwner.length; i++) {
      if (this.perchOwner[i] === -1) { this.perchOwner[i] = b.i; return i; }
    }
    return -1;
  },
  releasePerch(b) {
    if (b.perch >= 0 && this.perchOwner && this.perchOwner[b.perch] === b.i) this.perchOwner[b.perch] = -1;
    b.perch = -1;
  },

  // ---- the behaviour of each species ----
  stepGoose(b, dt, t) {
    const lead = this.flock[0];
    const dir = G.climate.season === 'spring' ? -1 : 1;      // north in spring, south in autumn
    if (lead.dir !== dir) this.resetFlock(dir);
    const h = lead.h;
    const back = [-Math.cos(h), 0, -Math.sin(h)];
    const right = [-Math.sin(h), 0, Math.cos(h)];
    if (b.leader) {
      // the leader flies a long line along the migration route (north in spring, south in autumn) with a slow
      // lateral wander; the target is measured from the flight line, not from the bird's own heading, so the heading
      // does not wander off
      const wander = 9 * Math.sin(this.flockT * 0.045) + 4 * Math.sin(this.flockT * 0.113);       // measured from the start of this skein, so a frame does not depend on what was shown before it
      const ahead = dir > 0 ? 140 : -140;
      const ty = Math.max(34, groundAt(b.x + wander, b.z + ahead) + 34);   // they climb over the hills
      flyTo(b, b.x + wander, ty, b.z + ahead, dt);
    } else {
      // The followers hold their station: they fly parallel to the leader and close the gap with a small heading change and a
      // speed change, because a goose cannot turn tightly enough to chase a moving station. The heading change is taken from the
      // sideways error alone (a goose cannot turn tightly, and a bearing to a station that is abeam would have it circle):
      // sideways speed = 1.2 x the sideways error, at most a third of the airspeed.
      const behind = b.rank * this.geeseBehind;
      const lateral = b.rank * this.geeseLateral * b.vrank;
      // (the leader is stepped first, so its station is taken where it was when this step began: measured against the leader's
      // new position every follower would ride half a metre ahead of its station for good)
      const tx = lead.x - lead.vx * dt + back[0] * behind + right[0] * lateral;
      const tz = lead.z - lead.vz * dt + back[2] * behind + right[2] * lateral;
      const dirx = Math.cos(h), dirz = Math.sin(h);
      const errLong = (tx - b.x) * dirx + (tz - b.z) * dirz;         // positive: the station is ahead of us
      const errLat = (tx - b.x) * right[0] + (tz - b.z) * right[2];  // positive: the station is on our right
      // a gust that reaches the leader and not the follower (or the other way round) is fed forward, so it does not open the V
      const wl = G.wind.windAt(lead.x, lead.y, lead.z, tmpW), wf = G.wind.windAt(b.x, b.y, b.z, tmpW2);
      const dwx = wl.x - wf.x, dwz = wl.z - wf.z;
      const want = h + Math.asin(clamp((errLat * 1.2 + (dwx * right[0] + dwz * right[2])) / SPECIES.goose.air, -0.33, 0.33));
      b.air = clamp(lead.air + (dwx * dirx + dwz * dirz) + errLong * 2.0, lead.air - 2.5, lead.air + 2.5);
      flyTo(b, tx, lead.y + 0.3 * b.rank, tz, dt, want);
    }
    integrate(b, dt);
    flightFrame(b);
    b.phase = (b.phase + b.beat * dt) % 1;
    b.tuck = 0; b.flare = 0;
    b.state = 'cruise';
  },

  stepMallard(b, dt, t) {
    const w = G.waves;
    b.y = w.heightAt(b.x, b.z) + 0.015;
    w.normalAt(b.x, b.z, tmpN);
    b.swimT -= dt;
    if (b.swimT <= 0) { b.swimT = 5 + this._r() * 11; b.h += (this._r() - 0.5) * 1.4; }
    const sp = 0.20 + 0.12 * this._r();
    b.x += Math.cos(b.h) * sp * dt;
    b.z += Math.sin(b.h) * sp * dt;
    if (w.depthAt(b.x, b.z) < 0.4) {                        // do not wade onto the sand
      b.h += Math.PI * 0.9;
      b.x += Math.cos(b.h) * 0.8;
      b.z += Math.sin(b.h) * 0.8;
    }
    b.dabble -= dt;
    if (b.dabble <= 0) { b.dabble = 4 + this._r() * 8; b.dabbling = !b.dabbling; }
    const tip = b.dabbling ? 0.8 : 0;                       // tipping up to feed: the head goes under, the tail lifts
    const cp = Math.cos(tip);
    setFrame(b, [Math.cos(b.h) * cp, -Math.sin(tip), Math.sin(b.h) * cp], [tmpN.x, tmpN.y, tmpN.z], 0);
    b.tuck = 1; b.flare = 0; b.om = 0;                 // a swimming duck keeps its wings folded against its body
    b.state = b.dabbling ? 'dabbling' : 'swim';
  },

  stepLoon(b, dt, t) {
    const w = G.waves;
    if (b.state === 'dive') {
      b.diveT -= dt;
      const p = clamp(1 - b.diveT / b.diveLen, 0, 1);
      if (p < 0.12) {
        b.sub = -(p / 0.12) * 0.9;                          // slipping under
      } else if (p < 0.88) {
        b.sub = -0.9;                                       // travelling under the surface
        const dx = b.diveTo.x - b.x, dz = b.diveTo.z - b.z;
        const d = Math.hypot(dx, dz) || 1;
        b.x += (dx / d) * b.diveSpeed * dt;
        b.z += (dz / d) * b.diveSpeed * dt;
        b.h = Math.atan2(dz, dx);
      } else {
        b.sub = -((1 - p) / 0.12) * 0.9;                    // coming up
      }
      b.y = w.heightAt(b.x, b.z) + b.sub;
      b.hidden = b.sub < -0.06;                             // under the water it is out of sight
      b.tuck = 1; b.flare = 0; b.om = 0;                 // wings folded, under water and on the surface alike
      if (b.diveT <= 0) {
        b.state = 'swim'; b.hidden = false; b.sub = 0;
        this.loonDives.push(G.time - b.diveStart);           // the measured dive time
      }
      setFrame(b, [Math.cos(b.h), 0, Math.sin(b.h)], [0, 1, 0], 0);
      return;
    }
    b.y = w.heightAt(b.x, b.z) + 0.012;
    const dx = b.tgt.x - b.x, dz = b.tgt.z - b.z;
    const d = Math.hypot(dx, dz);
    if (d < 3.5) {                                          // dive: about 30 s, surfacing somewhere else
      b.state = 'dive';
      b.diveLen = 30; b.diveT = 30; b.diveSpeed = 1.5;
      b.diveStart = G.time;
      const a = this._r() * TAU;
      b.diveTo = { x: clamp(b.x + Math.cos(a) * 38, -52, 52), z: clamp(b.z + Math.sin(a) * 38, 36, 130) };
    } else {
      b.h = Math.atan2(dz, dx);
      b.x += (dx / d) * 0.85 * dt;
      b.z += (dz / d) * 0.85 * dt;
    }
    b.tuck = 1; b.flare = 0; b.om = 0;
    setFrame(b, [Math.cos(b.h), 0, Math.sin(b.h)], [0, 1, 0], 0);
  },

  stepGull(b, dt, t) {
    const wind = G.wind.speedAt(b.x, b.y, b.z);
    if (wind > 6.5 || b.forceHover) {
      const a = b.anchor;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      // To reach the shore against a gale it has to fly faster than the gale, or it is carried away downwind for as long as
      // the gale lasts. (A gull can; the cruising speed is its own.)
      b.air = Math.max(SPECIES.gull.air, wind * 1.15);
      if (d > 3.5) {
        flyTo(b, a.x, a.y, a.z, dt);
        integrate(b, dt);
        b.state = 'toShore';
      } else {
        // hanging over the shore, beak into the wind, the airspeed matching the wind
        const w = G.wind.windAt(b.x, b.y, b.z, tmpW);
        b.h = Math.atan2(-w.z, -w.x);
        b.p = clamp(Math.atan2(-w.y, Math.hypot(w.x, w.z) || 1), -0.5, 0.5);
        b.ax = -w.x; b.ay = -w.y; b.az = -w.z;
        b.vx = b.ax + w.x; b.vy = b.ay + w.y; b.vz = b.az + w.z;   // the ground velocity is zero
        b.air = Math.hypot(w.x, w.y, w.z);
        b.om = 0; b.phi = 0;
        b.state = 'hover';
      }
    } else {
      b.air = SPECIES.gull.air;                             // back to the cruising speed once the wind has dropped
      const c = b.center;
      const ang = Math.atan2(b.z - c.z, b.x - c.x) + b.dirSign * b.omega * dt;
      flyTo(b, c.x + Math.cos(ang) * b.radius, c.y, c.z + Math.sin(ang) * b.radius, dt);
      integrate(b, dt);
      b.state = 'soar';
    }
    flightFrame(b);
    b.phase = (b.phase + b.beat * dt) % 1;
    b.tuck = 0; b.flare = 0;
  },

  stepFeederBird(b, dt, t) {
    const r = this._r;
    if (b.state === 'perched') {
      const p = this.perches[b.perch];
      if (!p) { b.state = 'waiting'; return; }
      b.x = p.x + b.perchOff[0];
      b.y = Math.max(p.y + b.lift, groundAt(b.x, b.z) + 0.015);
      b.z = p.z + b.perchOff[1];
      b.hopT -= dt;
      if (b.hopT <= 0) {
        b.hopT = 1.4 + r() * 2.8;                            // hop and turn
        b.h += (r() - 0.5) * 2.4;
        b.perchOff[0] = clamp(b.perchOff[0] + (r() - 0.5) * 0.05, -0.07, 0.07);
        b.perchOff[1] = clamp(b.perchOff[1] + (r() - 0.5) * 0.05, -0.07, 0.07);
        b.hop = 1;
      }
      b.hop = Math.max(0, b.hop - dt * 3.2);
      b.p = Math.sin(b.hop * Math.PI) * 0.16;
      b.phi = 0; b.om = 0;
      b.tuck = 1; b.flare = 0;
      b.phase = (b.phase + b.beat * dt * 0.18) % 1;
      setFrame(b, [Math.cos(b.h), 0, Math.sin(b.h)], [0, 1, 0], 0);
      b.sitT -= dt;
      if (b.sitT <= 0) {
        b.sitT = 7 + r() * 13;
        b.state = 'leaving';
        this.releasePerch(b);
        b.tgt = b.roost;
      }
      return;
    }
    if (b.state === 'waiting') {
      const p = this.claimPerch(b);
      if (p >= 0) {
        b.perch = p;
        b.state = 'approach';
        const q = this.perches[p];
        b.tgt = { x: q.x, y: q.y + b.lift, z: q.z };
      } else {
        // no free perch: wait in a tree nearby
        b.x = damp(b.x, b.roost.x, 0.4, dt);
        b.y = damp(b.y, b.roost.y, 0.4, dt);
        b.z = damp(b.z, b.roost.z, 0.4, dt);
        b.tuck = 1;
        setFrame(b, [Math.cos(b.h), 0, Math.sin(b.h)], [0, 1, 0], 0);
        b.phase = (b.phase + b.beat * dt * 0.18) % 1;
        return;
      }
    }
    // flying: the bounding flight of a chickadee (a burst of flaps, then a glide with the wings closed)
    const dist = Math.hypot(b.tgt.x - b.x, b.tgt.z - b.z);
    b.flare = b.state === 'approach' ? clamp(1 - (dist - 0.35) / 1.6, 0, 1) : 0;
    flyTo(b, b.tgt.x, b.tgt.y + b.flare * 0.22, b.tgt.z, dt);
    integrate(b, dt);
    flightFrame(b);
    b.glideT -= dt;
    if (b.glideT <= 0) { b.glideT = 0.9 + r() * 0.9; b.burst = 3 + Math.floor(r() * 3); }
    if (b.burst > 0) { b.phase = (b.phase + b.beat * (1 + 0.7 * b.flare) * dt) % 1; b.burst--; b.tuck = 0; }
    else b.tuck = 1;
    if (b.state === 'approach' && dist < 0.30) {
      b.state = 'perched';
      b.sitT = 6 + r() * 14;
      b.flare = 0;
      b.hopT = 0.5 + r() * 1.5;
    } else if (b.state === 'leaving' && dist < 1.2) {
      b.state = 'roosting';
      b.roostT = 8 + r() * 16;
      b.tuck = 1;
    } else if (b.state === 'roosting') {
      b.roostT -= dt;
      if (b.roostT <= 0) b.state = 'waiting';
    }
  },

  // ---- the calls ----
  call(b, t) {
    events.emit('bird', { species: b.s.call, x: b.x, y: b.y, z: b.z });
  },

  update(dt, t) {
    if (!this.ready || !G.climate || !G.wind || !G.waves) return;
    dt = Math.min(dt, 0.1);
    this.syncFeeder(false);
    const iceFree = G.climate.cover < 0.5;
    const geeseHere = G.climate.season === 'spring' || G.climate.season === 'autumn';
    if (geeseHere) {
      // the skeins: the first comes through as soon as the season turns; when one has left over the far hills, the next sets out
      const dir = G.climate.season === 'spring' ? -1 : 1, lead = this.flock[0];
      if (lead.dir !== dir) this.resetFlock(dir, false);
      else { this.flockT += dt; if (lead.z * dir > 330) this.resetFlock(dir, true); }
    }
    for (const k in this.meshes) this.meshes[k].n = 0;
    for (const b of this.list) {
      b.i = this.list.indexOf(b);
      b.hidden = false;
      if (b.sp === 'goose') { if (!geeseHere) { b.hidden = true; continue; } }
      else if (b.sp !== 'chickadee' && b.sp !== 'cardinalM' && b.sp !== 'cardinalF') {
        if (!iceFree) {
          if (b.sp === 'loon' && b.state === 'dive') { b.state = 'swim'; b.sub = 0; b.diveT = 0; }      // it left when the lake froze: no half-finished dive is kept under the ice
          b.hidden = true; continue;
        }
      }
      if (b.sp === 'goose') this.stepGoose(b, dt, t);
      else if (b.sp === 'mallardM' || b.sp === 'mallardF') this.stepMallard(b, dt, t);
      else if (b.sp === 'loon') this.stepLoon(b, dt, t);
      else if (b.sp === 'gull') this.stepGull(b, dt, t);
      else this.stepFeederBird(b, dt, t);
      if (b.hidden) continue;
      // the call
      b.callT -= dt;
      if (b.callT <= 0) {
        b.callT = b.s.callEvery[0] + this._r() * (b.s.callEvery[1] - b.s.callEvery[0]);
        if (b.sp === 'loon') {
          const hour = G.climate.hour;
          if (hour > 18.5 || hour < 6.5) this.call(b, t);     // the loon wails at dusk
        } else this.call(b, t);
      }
      this.writeInstance(b, this.meshes[b.sp].n++);
    }
    for (const k in this.meshes) {
      const m = this.meshes[k];
      m.mesh.count = m.n;
      m.mesh.instanceMatrix.needsUpdate = true;
      m.aPhase.needsUpdate = true;
      m.aState.needsUpdate = true;
    }
  },

  writeInstance(b, slot) {
    const m = b.m;
    // the species id is carried by the length of the first column (1 + owner/1000), which the shader reads back
    const sc = 1 + b.owner * 0.001;
    m.set(-b.r[0] * sc, b.u[0], b.f[0], b.x,
          -b.r[1] * sc, b.u[1], b.f[1], b.y,
          -b.r[2] * sc, b.u[2], b.f[2], b.z,
          0, 0, 0, 1);
    const M = this.meshes[b.sp];
    M.mesh.setMatrixAt(slot, m);
    M.aPhase.setX(slot, b.phase);
    M.aState.setXYZW(slot, b.tuck, b.flare, 0, DOWN);
  },
});

// ---- the automated check --------------------------------------------------------------------------------------
G.tests.birds = () => {
  const r = { ok: true, birds: birds.list.length, geese: birds.flock.length, perches: birds.perches.length };
  const bad = [];

  // 1. no NaN in any state or matrix
  let nan = 0;
  for (const b of birds.list) {
    const vals = [b.x, b.y, b.z, b.h, b.p, b.phi, b.om, b.ax, b.ay, b.az, b.vx, b.vy, b.vz, b.phase];
    for (const v of vals) if (!Number.isFinite(v)) { nan++; break; }
    for (let i = 0; i < 16; i++) if (!Number.isFinite(b.m.elements[i])) { nan++; break; }
  }
  r.nan = nan;
  if (nan) { r.ok = false; bad.push('nan'); }

  // 2. no bird below the ground or the water surface
  let below = 0, lowest = 999;
  for (const b of birds.list) {
    if (b.hidden || b.state === 'dive') continue;           // a diving loon is under the water by design
    const water = G.waves.depthAt(b.x, b.z) > 0.05;
    const floor = water ? G.waves.heightAt(b.x, b.z) : groundAt(b.x, b.z);
    const clear = b.y - floor;
    if (clear < lowest) lowest = clear;
    if (clear < -0.03) below++;
  }
  r.belowGround = below;
  r.lowestClearance = +lowest.toFixed(3);
  if (below) { r.ok = false; bad.push('below ground'); }

  // 3. one bird per perch, and no perch held by two birds
  const seen = {};
  let dup = 0, badPerch = 0, onPerch = 0;
  for (const b of birds.feederBirds) {
    if (b.perch < 0) continue;
    onPerch++;
    if (b.perch >= birds.perches.length) { badPerch++; continue; }
    if (seen[b.perch] !== undefined) dup++;
    seen[b.perch] = b.sp;
  }
  r.birdsOnPerches = onPerch;
  r.duplicatePerch = dup;
  r.badPerch = badPerch;
  if (dup || badPerch) { r.ok = false; bad.push('perch conflict'); }

  // 4. the V of the geese: the followers about 35 degrees back, one wingspan to the side. The skeins only fly in spring and autumn:
  //    in summer and winter update() hides them and leaves them where they were, so the V is checked only while they are here.
  const flock = birds.flock;
  const geeseHere = G.climate.season === 'spring' || G.climate.season === 'autumn';
  r.geeseHere = geeseHere;
  if (geeseHere && flock.length > 2) {
    const lead = flock[0];
    const back = [-Math.cos(lead.h), 0, -Math.sin(lead.h)];      // the leader's backwards
    const right = [-Math.sin(lead.h), 0, Math.cos(lead.h)];        // the leader's right
    let maxAng = 0, minAng = 180, spacing = [];
    for (const b of flock.slice(1)) {
      const dx = b.x - lead.x, dz = b.z - lead.z;
      const behind = dx * back[0] + dz * back[2];                  // positive: behind the leader
      const lateral = Math.abs(dx * right[0] + dz * right[2]);
      const ang = Math.atan2(lateral, Math.max(behind, 0.01)) * 180 / Math.PI;
      maxAng = Math.max(maxAng, ang);
      minAng = Math.min(minAng, ang);
      if (b.vrank > 0 && b.rank === 1) spacing.push(lateral);
    }
    const sameBranch = flock.filter((b) => b.vrank > 0).sort((a, c) => a.rank - c.rank);
    const lat = (b) => Math.abs((b.x - lead.x) * right[0] + (b.z - lead.z) * right[2]);
    let step = 0;
    for (let i = 1; i < sameBranch.length; i++) step = Math.max(step, lat(sameBranch[i]) - lat(sameBranch[i - 1]));
    r.vAngleMin = +minAng.toFixed(1);
    r.vAngleMax = +maxAng.toFixed(1);
    r.vLateralSpacing = +step.toFixed(2);          // the ranks sit one wingspan apart, sideways
    r.wingspan = SPECIES.goose.span;
    if (minAng < 29 || maxAng > 41) { r.ok = false; bad.push('V angle'); }
    if (Math.abs(step - SPECIES.goose.span) > 0.8) { r.ok = false; bad.push('V spacing'); }
  }

  // 5. the bank angle against atan(V * omega / g) on a turn
  let maxBankErr = 0, turning = 0;
  for (const b of birds.list) {
    if (b.hidden || Math.abs(b.om) < 0.03) continue;
    if (Math.abs(b.phi) > 1.24) continue;                     // the bank is clamped at the limit
    const want = Math.atan(b.air * b.om / GRAV);
    maxBankErr = Math.max(maxBankErr, Math.abs(b.phi - want));
    turning++;
  }
  r.turningBirds = turning;
  r.bankError = +maxBankErr.toFixed(5);
  if (maxBankErr > 0.005) { r.ok = false; bad.push('bank'); }

  // 6. the loon dives for about 30 s
  if (!birds.loonDives.length && typeof window !== 'undefined' && window.__advance) {
    window.__advance(1 / 30, 34 * 30);                        // let the loon complete a dive
  }
  const dives = birds.loonDives;
  r.loonDives = dives.length;
  r.loonDiveTime = dives.length ? +(dives.reduce((s, v) => s + v, 0) / dives.length).toFixed(1) : null;
  if (dives.length) {
    const last = dives[dives.length - 1];
    r.loonDiveLast = +last.toFixed(1);
    if (Math.abs(r.loonDiveTime - 30) > 3) { r.ok = false; bad.push('loon dive'); }
  }

  // 7. the wind rule: a gull hanging in a strong wind has no ground speed, and its airspeed is the wind
  const g = birds.gulls[0];
  if (g) {
    const save = { x: g.x, y: g.y, z: g.z, state: g.state };
    g.x = g.anchor.x; g.y = g.anchor.y; g.z = g.anchor.z;
    g.state = 'hover';
    g.forceHover = true;
    // a gull that has left for the winter is not stepped by update(): step this one directly, so the rule is tested in any season
    if (g.hidden) birds.stepGull(g, 1 / 60, G.time); else birds.update(1 / 60, G.time);
    const w = G.wind.windAt(g.x, g.y, g.z, { x: 0, y: 0, z: 0 });
    r.hoverGround = +Math.hypot(g.vx, g.vy, g.vz).toFixed(3);
    r.hoverAirspeed = +Math.hypot(g.ax, g.ay, g.az).toFixed(3);
    r.hoverWind = +Math.hypot(w.x, w.y, w.z).toFixed(3);
    g.x = save.x; g.y = save.y; g.z = save.z; g.state = save.state;
    g.forceHover = false;
    birds.update(1 / 60, G.time);
    if (r.hoverGround > 0.35) { r.ok = false; bad.push('hover ground speed'); }
    if (Math.abs(r.hoverAirspeed - r.hoverWind) > 0.4) { r.ok = false; bad.push('hover airspeed'); }
  }

  r.bad = bad;
  return r;
};

register('birds', async (progress) => {
  progress(0.2, 'Shaping the birds');
  birds.init();
});

// The same articulation in the shadow pass (no normals there).
const HOOK_N = `
float owner = floor((length(instanceMatrix[0].xyz) - 1.0) * 1000.0 + 0.5);
if (owner > 0.5 && abs(aInfo.z - owner) > 0.5) {
  transformed = vec3(0.0);
} else {
  float bob = aWing.w * (1.0 - aState.x);
  if (aInfo.x > 0.5) {
    float sgn = aInfo.x > 1.5 ? -1.0 : 1.0;
    float ph = aPhase;
    float down = ph < aState.w ? 1.0 : 0.0;
    float u = down > 0.5 ? ph / aState.w : (ph - aState.w) / max(1.0 - aState.w, 0.001);
    float th = aWing.x * (down > 0.5 ? (1.0 - 2.0 * u) : (2.0 * u - 1.0));
    th *= mix(1.0, 0.5, aState.y) * (1.0 - aState.x);
    float fold = down > 0.5 ? (1.0 - u) : u;
    mat3 Rf = bRotY(sgn * aWing.y * fold) * bRotX(aWing.z * fold);
    mat3 Rs = bRotY(sgn * (aState.z + aState.x * 1.35));
    mat3 Rb = bRotZ(sgn * th);
    vec3 piv = aInfo.y > 0.5 ? aPivot : aShoulder;
    vec3 q = Rf * (transformed - piv) + piv;
    q = Rs * (q - aShoulder) + aShoulder;
    q = Rb * (q - aShoulder) + aShoulder;
    transformed = q;
  }
  transformed.y += bob * sin(6.28318530718 * aPhase);
}
#ifdef USE_INSTANCING
  sWP = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
#else
  sWP = modelMatrix * vec4(transformed, 1.0);
#endif
`;
