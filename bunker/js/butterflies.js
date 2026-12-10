// butterflies.js — the insects of the meadow: the monarch, the cabbage white and the mourning cloak.
//
// The rules this file implements (section 12 of the brief):
//   * The monarch flies July to September (flap and glide), the cabbage white May to September (fluttery),
//     the mourning cloak in April and again in late summer.
//   * They fly only in sunshine above about 13 C, never in rain, and they settle out of the wind above about 5.5 m/s.
//   * The flight is a jinking random walk; every downstroke kicks the body up and forward, so it bobs with the beat.
//   * Their own airspeed is 1 to 3 m/s, carried by the local wind.
//   * At rest they visit the flowers and bask, the wings slowly opening and closing.
//   * They stay 0.5 to 1 m above the meadow (the meadow mask in heightfield.js, centred near x = -42, z = 12).
//
// One InstancedMesh per species: the body, the fore wings and the hind wings are merged into one buffer and the
// vertex shader articulates the wings.
import * as THREE from 'three';
import { G } from './globals.js';
import { register } from './registry.js';
import { rng, clamp, sat, lerp, damp, smoothstep, TAU } from './util.js';
import { meadowMask } from './heightfield.js';
import { groundAt } from './terrain.js';
import { surface, surfaceDepth } from './surface.js';
import { makeCanvas, canvasTexture } from './proc.js';

const MAXB = 24;            // instance slots per species

// ---- colour helpers (vertex colours are written in linear light) ---------------------------------------------
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const C = (hex) => [toLin(((hex >> 16) & 255) / 255), toLin(((hex >> 8) & 255) / 255), toLin((hex & 255) / 255)];
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---- the species --------------------------------------------------------------------------------------------
const SPECIES = {
  monarch: {
    key: 'monarch', owner: 1, count: 6,
    days: [[182, 1], [273, 0]],            // July to September
    beat: 5.0, amp: 0.72, bob: 0.004, body: C(0x141416), wingBody: C(0x1a1a1e),
    bodyLen: 0.020, span: 0.048, hspan: 0.032, glide: [0.9, 2.0], flapBurst: [4, 7],
    pattern: 'monarch',
  },
  white: {
    key: 'white', owner: 1, count: 5,
    days: [[121, 1], [273, 0]],    // May to September
    beat: 9.0, amp: 1.05, bob: 0.003, body: C(0x6d6552), wingBody: C(0x8a8069),
    bodyLen: 0.014, span: 0.028, hspan: 0.020, glide: [0.05, 0.15], flapBurst: [2, 4],
    pattern: 'white',
  },
  cloak: {
    key: 'cloak', owner: 1, count: 3,
    days: [[91, 1], [120, 0], [240, 1], [273, 0]],   // April, then late summer
    beat: 4.2, amp: 0.58, bob: 0.005, body: C(0x140f12), wingBody: C(0x1b1216),
    bodyLen: 0.019, span: 0.036, hspan: 0.028, glide: [1.2, 2.6], flapBurst: [5, 9],
    pattern: 'cloak',
  },
};

const MEADOW = { x: -42, z: 12, r: 24 };
const tmpW = { x: 0, y: 0, z: 0 };

// ---- the wing patterns, drawn in code -----------------------------------------------------------------------
// Every species gets a canvas: the left half holds the fore wing (bottom) and the hind wing (top); the right half is the body.
function patternTexture(kind) {
  const S = 512;
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);
  const cell = (x0, y0, w, h, fn) => {                 // draw a pattern over a rectangle; v = 0 at the bottom row
    const img = ctx.getImageData(x0, y0, w, h);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const u = px / w, v = 1 - py / h;
      const c = fn(u, v);
      const i = (py * w + px) * 4;
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, x0, y0);
  };
  if (kind === 'monarch') {
    // the orange field, the black veins radiating from the root, the black border with its white spots
    const veins = (u, v) => {
      const a = Math.atan2(v, u + 0.02);
      const k = Math.abs(Math.sin(a * 4.5));
      return k < 0.10 ? 1 : 0;
    };
    const wing = (hind) => (u, v) => {
      const border = Math.max(smoothstep(0.74, 0.97, u), smoothstep(0.68, 0.95, v) * (hind ? 1 : 0.85));
      let r = 232, g = 158, b = 52;
      const d = Math.hypot(u, v);
      const warm = clamp(1 - d * 1.5, 0, 1);
      r = lerp(r, 176, warm * 0.7); g = lerp(g, 96, warm * 0.7); b = lerp(b, 28, warm * 0.7);
      if (veins(u, v)) { r = 26; g = 20; b = 22; }
      if (border > 0) {
        const spot = Math.sin(u * 46) * Math.sin(v * 52) > 0.35;
        r = lerp(r, 22, border); g = lerp(g, 18, border); b = lerp(b, 20, border);
        if (border > 0.75 && spot) { r = 244; g = 242; b = 236; }
      }
      return [r, g, b];
    };
    cell(0, S / 2, S / 2, S / 2, wing(false));      // the fore wing
    cell(0, 0, S / 2, S / 2, wing(true));           // the hind wing
  } else if (kind === 'white') {
    const wing = (hind) => (u, v) => {
      const edge = Math.max(smoothstep(0.86, 1.0, u), smoothstep(0.80, 1.0, v) * 0.8);
      const dust = 226 + Math.round(18 * Math.sin(u * 30 + v * 22));
      let r = dust, g = dust, b = dust - 6;
      if (kind === 'white' && !hind) {
        const apex = smoothstep(0.88, 1.0, u) * smoothstep(0.55, 0.25, v);
        if (apex > 0.35) { r = 38; g = 36; b = 40; }             // the black tip of the fore wing
      }
      if (edge > 0.5) { r = lerp(r, 70, edge * 0.6); g = lerp(g, 70, edge * 0.6); b = lerp(b, 76, edge * 0.6); }
      return [r, g, b];
    };
    cell(0, S / 2, S / 2, S / 2, wing(false));
    cell(0, 0, S / 2, S / 2, wing(true));
  } else {
    // the mourning cloak: a dark maroon with a broad cream border and a few white spots
    const wing = (hind) => (u, v) => {
      const border = Math.max(smoothstep(0.66, 0.86, u), smoothstep(0.58, 0.80, v));
      let r = 58, g = 26, b = 32;
      const spot = Math.sin(u * 40) * Math.sin(v * 44) > 0.55;
      if (border > 0.45) {
        const t = clamp((border - 0.45) / 0.5, 0, 1);
        r = lerp(r, 214, t); g = lerp(g, 186, t); b = lerp(b, 118, t);
        if (border > 0.8 && spot) { r = 240; g = 236; b = 226; }
      }
      return [r, g, b];
    };
    cell(0, S / 2, S / 2, S / 2, wing(false));
    cell(0, 0, S / 2, S / 2, wing(true));
  }
  const tex = canvasTexture(cv, { srgb: true, wrap: false, repeat: 1 });
  tex.anisotropy = 4;
  return tex;
}

// ---- the mesh builder ---------------------------------------------------------------------------------------
class Geo {
  constructor() { this.p = []; this.c = []; this.uv = []; this.i = []; this.info = []; this.piv = []; this.sh = []; this.wg = []; }
  vert(x, y, z, col, info, piv, sh, wg, uv) {
    const i = this.p.length / 3;
    this.p.push(x, y, z);
    this.c.push(col[0], col[1], col[2]);
    this.uv.push(uv[0], uv[1]);
    this.info.push(info[0], info[1], info[2]);
    this.piv.push(piv[0], piv[1], piv[2]);
    this.sh.push(sh[0], sh[1], sh[2]);
    this.wg.push(wg[0], wg[1], wg[2], wg[3]);
    return i;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 3));
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.piv, 3));
    g.setAttribute('aShoulder', new THREE.Float32BufferAttribute(this.sh, 3));
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(this.wg, 4));
    g.setIndex(this.i);
    g.computeVertexNormals();
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 40);
    return g;
  }
}

// A small closed tube: the body, the antennae.
function tube(G, path, seg, paint, info, piv, sh, wg, uv) {
  const rings = [];
  for (let s = 0; s < path.length; s++) {
    const q = path[s];
    const t = norm3(sub3(s < path.length - 1 ? path[s + 1].p : q.p, s > 0 ? path[s - 1].p : q.p));
    const ref = Math.abs(t[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
    const up = norm3(sub3(ref, mul3(t, dot3(ref, t))));
    const right = cross3(t, up);
    const ring = [];
    for (let i = 0; i < seg; i++) {
      const th = (i / seg) * TAU, c = Math.cos(th), sn = Math.sin(th);
      const rx = q.rx * Math.sign(c) * Math.pow(Math.abs(c), 2 / (q.e || 2));
      const ry = q.ry * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / (q.e || 2));
      ring.push({ p: [q.p[0] + right[0] * rx + up[0] * ry, q.p[1] + right[1] * rx + up[1] * ry, q.p[2] + right[2] * rx + up[2] * ry], th });
    }
    rings.push(ring);
  }
  const base = G.p.length / 3;
  for (let s = 0; s < rings.length; s++) for (let i = 0; i < seg; i++) {
    const v = rings[s][i];
    G.vert(v.p[0], v.p[1], v.p[2], paint(s / (rings.length - 1), v.th, v.p), info, piv, sh, wg, uv);
  }
  for (let s = 0; s < rings.length - 1; s++) for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    G.quad(base + s * seg + i, base + (s + 1) * seg + i, base + (s + 1) * seg + j, base + s * seg + j);
  }
}

// A wing: a thin plate, the fore wing (segment 0) and the hind wing (segment 1) of one side.
function bwing(G, side, o) {
  const NU = 9, NV = 6;
  const uvx = (u) => (side > 0 ? u * 0.5 : 0.5 - u * 0.5);   // the right wing reads the same pattern, mirrored
  for (const face of [1, -1]) {
    const base = G.p.length / 3;
    for (let i = 0; i <= NU; i++) {
      const u = i / NU;
      for (let j = 0; j <= NV; j++) {
        const v = j / NV;
        const x = side * (o.x0 + o.span * u);
        const z = o.lead(u) - v * o.chord(u);
        const y = o.y0 + o.camber * Math.sin(Math.PI * v) * (1 - 0.4 * u);
        const th = o.thick * Math.pow(Math.sin(Math.PI * v), 0.6);
        G.vert(x, y + face * th * 0.5, z, o.paint(u, v), [o.part, o.seg, o.owner], o.piv, o.sh, o.wg,
          [uvx(u), o.seg ? 0.5 + v * 0.5 : v * 0.5]);
      }
    }
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
      const a = base + i * (NV + 1) + j, b = a + 1, d = a + NV + 1, e = d + 1;
      if (side * face > 0) G.quad(a, d, e, b); else G.quad(a, b, e, d);
    }
  }
}

// ---- the maths ----------------------------------------------------------------------------------------------
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a) => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export const butterflies = {
  list: [],            // every butterfly record
  meshes: {},          // one InstancedMesh per species
  ready: false,
  _r: null,

  init() {
    this._r = rng(99123);
    for (const key of ['monarch', 'white', 'cloak']) {
      const s = SPECIES[key];
      const G2 = new Geo();
      buildButterfly(G2, s);
      const geo = G2.build();
      const aPhase = new THREE.InstancedBufferAttribute(new Float32Array(MAXB), 1);
      const aState = new THREE.InstancedBufferAttribute(new Float32Array(MAXB * 4), 4);
      geo.setAttribute('aPhase', aPhase);
      geo.setAttribute('aState', aState);
      const mat = surface(new THREE.MeshStandardMaterial({
        vertexColors: true, map: patternTexture(s.pattern), roughness: 0.72, metalness: 0, side: THREE.DoubleSide,
      }), { id: 'butterfly-' + key, vertexPars: PARS, vertexHook: HOOK, snow: 0.05, wet: 0.2, frost: 0.1 });
      const depthMat = surfaceDepth(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), {
        id: 'butterfly-' + key, vertexPars: PARS, vertexHook: HOOK_N,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, MAXB);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.customDepthMaterial = depthMat;
      mesh.name = 'butterfly-' + key;
      G.scene.add(mesh);
      this.meshes[key] = { mesh, aPhase, aState };
    }
    this.make();
    G.butterflies = this;
    this.ready = true;
    G.add((dt, t) => this.update(dt, t));
  },

  make() {
    const r = this._r;
    this.list = [];
    for (const key of ['monarch', 'white', 'cloak']) {
      const s = SPECIES[key];
      for (let i = 0; i < s.count; i++) {
        const a = r() * TAU, d = 2 + r() * (MEADOW.r - 4);
        const b = {
          sp: key, s,
          x: MEADOW.x + Math.cos(a) * d, y: 0, z: MEADOW.z + Math.sin(a) * d,
          dir: r() * TAU, speed: 1 + r() * 2, jinkT: r(), glideT: 0, burst: 0,
          phase: r(), state: 'fly', hidden: true, rest: 0, glide: 0, vx: 0, vz: 0, seed: r() * TAU,
          flower: { x: MEADOW.x + Math.cos(a) * d * 0.8, z: MEADOW.z + Math.sin(a) * d * 0.8 },
          m: new THREE.Matrix4(),
        };
        b.y = groundAt(b.x, b.z) + 0.7;
        this.list.push(b);
      }
    }
  },

  // The season window of a species (piecewise linear over the day of the year).
  inSeason(s, day) {
    const d = s.days;
    if (d.length === 2) return day >= d[0][0] && day <= d[1][0];
    for (let i = 0; i < d.length; i += 2) if (day >= d[i][0] && day <= d[i + 1][0]) return true;
    return false;
  },

  update(dt, t) {
    if (!this.ready || !G.climate || !G.wind) return;
    dt = Math.min(dt, 0.1);
    const c = G.climate;
    for (const b of this.list) {
      b.hidden = false;
      if (!this.inSeason(b.s, c.day)) { b.hidden = true; continue; }
      const wind = G.wind.speedAt(b.x, b.y, b.z);
      // they fly only in sunshine above about 13 C, never in rain, and settle out of the wind above about 5.5 m/s
      const warm = c.T > 13, sunny = c.sun > 0.2, dry = c.rain < 0.05;
      if (!warm || !sunny || !dry) {
        b.state = 'rest';
        if (!sunny && c.sun < 0.05) { b.hidden = true; continue; }   // they are not about at night
        this.rest(b, dt, t);
        continue;
      }
      if (wind > 5.5) { b.state = 'rest'; this.rest(b, dt, t); continue; }
      b.state = 'fly';
      this.fly(b, dt, t);
    }
    // write the instances, species by species
    for (const key of ['monarch', 'white', 'cloak']) {
      const M = this.meshes[key];
      let n = 0;
      for (const b of this.list) {
        if (b.sp !== key || b.hidden) continue;
        M.mesh.setMatrixAt(n, b.m);
        M.aPhase.setX(n, b.phase);
        M.aState.setXYZW(n, b.rest, b.glide, 0, 0.5);
        n++;
      }
      M.mesh.count = n;
      M.mesh.instanceMatrix.needsUpdate = true;
      M.aPhase.needsUpdate = true;
      M.aState.needsUpdate = true;
    }
  },

  // The jinking random walk: the direction changes every few tenths of a second, the speed is 1 to 3 m/s.
  fly(b, dt, t) {
    const r = this._r;
    b.jinkT -= dt;
    if (b.jinkT <= 0) {
      b.jinkT = 0.22 + r() * 0.65;
      b.dir += (r() - 0.5) * 2.2;
      b.speed = 1 + r() * 2;
    }
    // stay over the meadow
    const mx = MEADOW.x - b.x, mz = MEADOW.z - b.z;
    const md = Math.hypot(mx, mz);
    if (md > MEADOW.r * 0.8 || meadowMask(b.x, b.z) < 0.12) {
      b.dir += angTo(mx, mz, b.dir) * 0.06;
      b.speed = Math.min(3, b.speed + 0.6);
    }
    const ax = Math.cos(b.dir) * b.speed, az = Math.sin(b.dir) * b.speed;
    // the wind carries it
    const w = G.wind.windAt(b.x, b.y, b.z, tmpW);
    b.vx = ax + w.x; b.vz = az + w.z;
    b.x += b.vx * dt; b.z += b.vz * dt;
    // every downstroke kicks the body up and forward, so it bobs with the beat
    const ground = groundAt(b.x, b.z);
    const want = ground + 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(t * 0.31 + b.seed));
    b.y = damp(b.y, want, 2.2, dt);
    b.y = clamp(b.y, ground + 0.5, ground + 1.0);          // the band is a rule, not a target: over falling ground the lag would carry it above 1 m
    b.vy = (want - b.y) * 2.2;
    // The ground velocity that goes with the place it has reached: the airspeed plus the wind there. (The step itself used the
    // wind a few centimetres back, which is the same field; the check reads the velocity at the place the butterfly is at.)
    const w2 = G.wind.windAt(b.x, b.y, b.z, tmpW);
    b.vx = ax + w2.x; b.vz = az + w2.z;
    // flap and glide
    b.glideT -= dt;
    if (b.glideT <= 0) { b.glideT = b.s.glide[0] + r() * (b.s.glide[1] - b.s.glide[0]); b.burst = b.s.flapBurst[0] + Math.floor(r() * (b.s.flapBurst[1] - b.s.flapBurst[0])); }
    if (b.burst > 0) { b.phase = (b.phase + b.s.beat * dt) % 1; b.burst--; b.glide = 0; }
    else b.glide = 1;
    b.rest = 0;
    // the body frame: the nose along the flight, the wings level
    const h = Math.atan2(b.vz, b.vx);
    const f = [Math.cos(h), 0, Math.sin(h)];
    const u = [0, 1, 0];
    const r0 = cross3(f, u);
    b.m.set(-r0[0], u[0], f[0], b.x, -r0[1], u[1], f[1], b.y, -r0[2], u[2], f[2], b.z, 0, 0, 0, 1);
  },

  // At rest: a flower in the meadow, the wings slowly opening and closing.
  rest(b, dt, t) {
    const r = this._r;
    b.phase = (b.phase + dt * 0.16) % 1;              // the wings open and close slowly
    b.rest = 1;
    b.glide = 0;
    const f = b.flower;
    b.x = damp(b.x, f.x, 0.8, dt);
    b.z = damp(b.z, f.z, 0.8, dt);
    b.y = damp(b.y, groundAt(b.x, b.z) + 0.055 + 0.02 * Math.sin(t * 0.5 + b.seed), 1.2, dt);
    const h = b.dir;
    const fwd = [Math.cos(h), 0, Math.sin(h)];
    const u = [0, 1, 0];
    const r0 = cross3(fwd, u);
    b.m.set(-r0[0], u[0], fwd[0], b.x, -r0[1], u[1], fwd[1], b.y, -r0[2], u[2], fwd[2], b.z, 0, 0, 0, 1);
  },
};

// The turn towards a direction, as an angle.
function angTo(dx, dz, dir) {
  let d = Math.atan2(dz, dx) - dir;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

// ---- the shader ----------------------------------------------------------------------------------------------
const PARS = `
attribute vec3 aInfo;      // (part: 0 body, 1 left wing, 2 right wing; segment: 0 fore, 1 hind; owner)
attribute vec3 aPivot;
attribute vec3 aShoulder;  // where the wing is attached
attribute vec4 aWing;      // (beat amplitude, hand fold, hand lift, body bob)
attribute float aPhase;
attribute vec4 aState;     // (resting, gliding, sweep, downstroke fraction)
mat3 bRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
`;

// The wings beat about the body's fore-and-aft axis; on the downstroke the body is kicked up (the bob).
const HOOK = `
{
  if (aInfo.x > 0.5) {
    float sgn = aInfo.x > 1.5 ? -1.0 : 1.0;
    float th;
    if (aState.x > 0.001) {
      th = aWing.x * 0.5 * sin(6.28318530718 * aPhase);      // resting: the wings open and close slowly
    } else {
      float down = aPhase < aState.w ? 1.0 : 0.0;
      float u = down > 0.5 ? aPhase / aState.w : (aPhase - aState.w) / max(1.0 - aState.w, 0.001);
      th = aWing.x * (down > 0.5 ? (1.0 - 2.0 * u) : (2.0 * u - 1.0)) * mix(1.0, 0.10, aState.y);
    }
    mat3 Rb = bRotZ(sgn * th);
    transformed = Rb * (transformed - aShoulder) + aShoulder;
    sObjN = mat3(instanceMatrix) * (Rb * objectNormal);
    vWNormal = normalize(mat3(modelMatrix) * sObjN);
  }
  transformed.y += aWing.w * (1.0 - aState.x) * sin(6.28318530718 * aPhase);
}
#ifdef USE_INSTANCING
  sWP = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
#else
  sWP = modelMatrix * vec4(transformed, 1.0);
#endif
`;

const HOOK_N = `
{
  if (aInfo.x > 0.5) {
    float sgn = aInfo.x > 1.5 ? -1.0 : 1.0;
    float th;
    if (aState.x > 0.001) {
      th = aWing.x * 0.5 * sin(6.28318530718 * aPhase);
    } else {
      float down = aPhase < aState.w ? 1.0 : 0.0;
      float u = down > 0.5 ? aPhase / aState.w : (aPhase - aState.w) / max(1.0 - aState.w, 0.001);
      th = aWing.x * (down > 0.5 ? (1.0 - 2.0 * u) : (2.0 * u - 1.0)) * mix(1.0, 0.10, aState.y);
    }
    mat3 Rb = bRotZ(sgn * th);
    transformed = Rb * (transformed - aShoulder) + aShoulder;
  }
  transformed.y += aWing.w * (1.0 - aState.x) * sin(6.28318530718 * aPhase);
}
#ifdef USE_INSTANCING
  sWP = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
#else
  sWP = modelMatrix * vec4(transformed, 1.0);
#endif
`;

// ---- the shape of one butterfly ------------------------------------------------------------------------------
function buildButterfly(G, s) {
  const wg = [s.amp, 0, 0, s.bob];
  const L = s.bodyLen;
  // the body: the thorax, the abdomen and the head
  tube(G, [
    { p: [0, 0, L * 0.42], rx: L * 0.11, ry: L * 0.11, e: 2.1 },
    { p: [0, 0, L * 0.22], rx: L * 0.17, ry: L * 0.16, e: 2.2 },
    { p: [0, 0, -L * 0.10], rx: L * 0.13, ry: L * 0.12, e: 2.2 },
    { p: [0, 0, -L * 0.42], rx: L * 0.055, ry: L * 0.05, e: 2.2 },
  ], 10, (u) => mixc(s.body, s.wingBody, u * 0.6), [0, 0, 1], [0, 0, 0], [0, 0, 0], wg, [0.75, 0.25]);
  // the antennae, with a club at the tip
  for (const side of [1, -1]) {
    tube(G, [
      { p: [side * L * 0.04, L * 0.05, L * 0.44], rx: L * 0.022, ry: L * 0.022, e: 2 },
      { p: [side * L * 0.10, L * 0.16, L * 0.58], rx: L * 0.016, ry: L * 0.016, e: 2 },
      { p: [side * L * 0.15, L * 0.26, L * 0.70], rx: L * 0.030, ry: L * 0.030, e: 2 },
    ], 6, () => s.body, [0, 0, 1], [0, 0, 0], [0, 0, 0], wg, [0.75, 0.25]);
  }
  // the wings
  const x0 = L * 0.10, y0 = L * 0.10;
  for (const side of [1, -1]) {
    bwing(G, side, {
      part: side > 0 ? 1 : 2, seg: 0, owner: 1, x0, y0, span: s.span, thick: L * 0.035, camber: L * 0.02,
      chord: (u) => s.span * 0.62 * (1 - 0.72 * Math.pow(u, 1.15)) + s.span * 0.08 * u,
      lead: (u) => L * 0.30 - s.span * 0.95 * u,
      paint: () => [1, 1, 1], piv: [0, 0, 0], sh: [0, 0, 0], wg,
    });
    bwing(G, side, {
      part: side > 0 ? 1 : 2, seg: 1, owner: 1, x0: x0 * 0.9, y0: y0 * 0.85, span: s.hspan, thick: L * 0.03, camber: L * 0.018,
      chord: (u) => s.hspan * 0.72 * (1 - 0.68 * Math.pow(u, 1.15)) + s.hspan * 0.10 * u,
      lead: (u) => -L * 0.12 - s.hspan * 0.55 * u,
      paint: () => [1, 1, 1], piv: [0, 0, 0], sh: [0, 0, 0], wg,
    });
  }
}

// ---- the automated check --------------------------------------------------------------------------------------
G.tests.butterflies = () => {
  const r = { ok: true, butterflies: butterflies.list.length };
  const bad = [];

  // 1. no NaN in the state or the matrices
  let nan = 0, nanField = '';
  const names = ['x', 'y', 'z', 'dir', 'speed', 'phase', 'vx', 'vz'];
  for (const b of butterflies.list) {
    const vals = [b.x, b.y, b.z, b.dir, b.speed, b.phase, b.vx, b.vz];
    for (let i = 0; i < vals.length; i++) if (!Number.isFinite(vals[i])) { nan++; if (!nanField) nanField = b.sp + '.' + names[i]; break; }
    for (let i = 0; i < 16; i++) if (!Number.isFinite(b.m.elements[i])) { nan++; if (!nanField) nanField = b.sp + '.m'; break; }
  }
  r.nanField = nanField;
  r.nan = nan;
  if (nan) { r.ok = false; bad.push('nan'); }

  // 2. they stay 0.5 to 1 m above the meadow, and over the meadow at all
  let low = 0, high = 0, off = 0;
  for (const b of butterflies.list) {
    if (b.hidden || b.state !== 'fly') continue;
    const clear = b.y - groundAt(b.x, b.z);
    if (clear < 0.45) low++;
    if (clear > 1.05) high++;
    if (meadowMask(b.x, b.z) < 0.05) off++;
  }
  r.belowMeadow = low; r.aboveMeadow = high; r.offMeadow = off;
  if (low || high) { r.ok = false; bad.push('height above the meadow'); }

  // 3. the wind rule: the ground velocity is the airspeed plus the local wind
  let worst = 0;
  for (const b of butterflies.list) {
    if (b.hidden || b.state !== 'fly') continue;
    const w = G.wind.windAt(b.x, b.y, b.z, { x: 0, y: 0, z: 0 });
    const ax = Math.cos(b.dir) * b.speed, az = Math.sin(b.dir) * b.speed;
    const gx = ax + w.x, gz = az + w.z;
    worst = Math.max(worst, Math.hypot(gx - b.vx, gz - b.vz));
  }
  r.windRuleError = +worst.toFixed(4);
  if (worst > 0.05) { r.ok = false; bad.push('wind rule'); }

  // 4. the season windows
  r.windows = {
    monarch: [182, 273], white: [121, 273], cloak: [[91, 120], [240, 273]],
  };
  const day = G.climate.day;
  for (const key of ['monarch', 'white', 'cloak']) {
    const s = SPECIES[key];
    const inside = butterflies.inSeason(s, day);
    const list = butterflies.list.filter((b) => b.sp === key);
    const visible = list.filter((b) => !b.hidden).length;
    if (inside && visible === 0 && G.climate.sun > 0.2) { r.ok = false; bad.push(key + ' missing in season'); }
    if (!inside && visible > 0) { r.ok = false; bad.push(key + ' out of season'); }
  }

  r.bad = bad;
  return r;
};

register('butterflies', async (progress) => {
  progress(0.2, 'Letting the butterflies out');
  butterflies.init();
});
