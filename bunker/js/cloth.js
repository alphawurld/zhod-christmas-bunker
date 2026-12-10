// cloth.js — the clothesline with simulated laundry on the east lawn, and the flag on its pole by the shore.
//
// ONE cloth model for everything (the two towels, the two shirts, the blanket and the flag):
//
//   * A mass-spring sheet. Structural (neighbour), shear (diagonal) and bend (skip-one) constraints, solved by position
//     projection (PBD) at a fixed substep of 1/120 s with a bounded number of substeps per frame, so the behaviour does not
//     depend on the frame rate.
//   * Aerodynamic cloth: the pressure drag on every patch acts along the patch's normal and is proportional to
//     (v_rel . n) * |v_rel . n|, plus a little skin friction along the surface. v_rel is the LOCAL WIND (G.wind.windAt at
//     the particle) minus the cloth's own velocity, so a flag flutters by its own instability - nothing here is animated
//     by a sine wave.
//   * Cotton: wet cotton holds about twice its weight in water. A soaked towel is heavy, barely lifts, darkens (darker and a
//     little more saturated) and drips from its lower edge. Rain wets it; it dries by evaporation (faster with warmth, wind
//     and dry air, slower in humid air). Below 0 C the water in it freezes: the cloth stops flapping and holds its shape,
//     rigid like a board, and still dries slowly by sublimation.
//
// The laundry and the flag share one mesh, one material and one code-drawn fabric atlas: 3 draw calls for the whole system
// (cloth + wooden posts and pegs + the metal line, pole and fittings).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
import { events } from './events.js';
import { surface } from './surface.js';
import { PROPS } from './layout.js';
import { groundAt } from './terrain.js';
import { clamp, sat, lerp, damp, angDiff, rng, hash2i } from './util.js';
import { drawTexture, makeCanvas, canvasTexture, tileVoronoi } from './proc.js';

// ---- constants -------------------------------------------------------------------------------------------------
const RHO = 1.2;           // air density, kg/m^3
const CD = 1.28;           // pressure drag coefficient of a flat plate (a shirt catches the wind like a sail)
const CF = 0.018;          // skin friction coefficient along the surface
const GRAV = 9.81;         // m/s^2
const SUBSTEP = 1 / 120;   // the fixed integration step, s
const MAX_SUBSTEPS = 4;    // the bounded number of substeps per frame
const DAMP = 0.45;         // the cloth's own viscous damping, 1/s
const CLOTH_SPEED = 60;    // the world's weather speed-up: one simulated hour per 60 real seconds
const MAX_STRETCH = 1.035; // a constraint is never allowed to be longer than this times its rest length
const VEL_MAX = 40;        // a guard against a runaway velocity (m/s)
const PIN_TOL = 0.02;      // a pinned particle must stay within 2 cm of the line / hoist

// -----------------------------------------------------------------------------------------------------------------
// A piece of cloth: a grid of particles with structural, shear and bend constraints between them.
// -----------------------------------------------------------------------------------------------------------------
export class ClothPiece {
  constructor(o) {
    this.name = o.name || '';
    this.nx = o.nx; this.ny = o.ny;
    this.n = this.nx * this.ny;
    this.pos = new Float32Array(this.n * 3);
    this.prev = new Float32Array(this.n * 3);
    this.vel = new Float32Array(this.n * 3);
    this.acc = new Float32Array(this.n * 3);
    this.wind = new Float32Array(this.n * 3);   // the local wind, sampled once per frame
    this.rel = new Float32Array(this.n * 3);    // the relative wind: the local wind minus the cloth's own velocity
    this.col = new Float32Array(this.n * 3);    // the vertex colour: the tint times the wetness
    this.im = new Float32Array(this.n);         // the inverse mass; 0 = pinned
    this.pins = o.pins || [];                  // the pinned particle indices
    this.pinPos = new Float32Array(this.n * 3); // where the pins are (the flag's hoist follows the halyard)
    this.movingPin = !!o.movingPin;            // the flag's hoist slides around the pole with the wind
    this.density = o.density;                  // kg/m^2 of dry fabric
    this.cf = o.cf || CF;                      // the drag along the surface: a flag is pulled downwind by the flow that follows it, a towel is not
    this.tint = o.tint || [1, 1, 1];
    this.region = o.region;
    this.wet = o.wet || 0;                     // 0..1 of the maximum water the cotton can hold
    this.ice = 0;                              // the fraction of the water that is frozen
    this.floorY = 0;                           // the ground under the piece
    this.v0 = 0;                               // the first vertex in the merged geometry
    this.area = 0;
    // the constraint lists
    this.ci = new Int32Array(0); this.cj = new Int32Array(0);
    this.crest = new Float32Array(0); this.ck = new Float32Array(0);
    this.tri = new Uint32Array(0);
    this.dripAcc = 0;
    // The long-range attachment: every particle is tethered to its anchor (the peg or the halyard it hangs from),
    // so the cloth can never be stretched away from where it is pinned.
    this.anchor = new Int32Array(this.n).fill(-1);
    this.maxD = new Float32Array(this.n);
    this.useLra = o.useLra !== false;
    this.viol = new Int32Array(1024);
    this.nViol = 0;
  }

  // The dry mass of the whole piece, kg.
  get dryMass() { return this.density * this.area; }
  // Wet cotton holds about twice its weight in water: the mass ratio runs from 1 (dry) to 3 (soaked).
  get wetMassRatio() { return 1 + 2 * this.wet; }
  get mass() { return this.dryMass * this.wetMassRatio; }

  index(i, j) { return j * this.nx + i; }

  // Build the constraint and triangle lists from the current positions.
  // rough: the fabric is never perfectly uniform, so the rest lengths vary a little. The small wrinkles and folds that
  // a hanging sheet really has come from exactly this.
  buildTopology() {
    const nx = this.nx, ny = this.ny, n = this.n;
    // the inverse masses first: a pinned particle has infinite mass
    const m = this.mass / n;
    for (let i = 0; i < n; i++) this.im[i] = 1 / Math.max(m, 1e-6);
    for (const p of this.pins) this.im[p] = 0;
    const ci = [], cj = [], crest = [], ck = [];
    const rest = (a, b) => {
      const ax = this.pos[a * 3], ay = this.pos[a * 3 + 1], az = this.pos[a * 3 + 2];
      const bx = this.pos[b * 3], by = this.pos[b * 3 + 1], bz = this.pos[b * 3 + 2];
      return Math.hypot(bx - ax, by - ay, bz - az);
    };
    const rough = this.rough || 0;
    const add = (a, b, k) => {
      let r = rest(a, b);
      if (rough) {
        // a constraint between two pinned particles cannot be shortened, so it keeps its exact length
        const pinned = this.im[a] === 0 && this.im[b] === 0;
        if (!pinned) r *= 1 + rough * (hash2i(a, b * 7 + 3) - 0.5) * 2;
      }
      ci.push(a); cj.push(b); crest.push(r); ck.push(k);
    };
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = this.index(i, j);
        if (i + 1 < nx) add(a, this.index(i + 1, j), 0.92);   // structural
        if (j + 1 < ny) add(a, this.index(i, j + 1), 0.92);   // structural
        if (i + 1 < nx && j + 1 < ny) {                         // shear
          add(a, this.index(i + 1, j + 1), 0.45);
          add(this.index(i + 1, j), this.index(i, j + 1), 0.45);
        }
        if (i + 2 < nx) add(a, this.index(i + 2, j), 0.12);     // bend
        if (j + 2 < ny) add(a, this.index(i, j + 2), 0.12);     // bend
      }
    }
    this.ci = new Int32Array(ci); this.cj = new Int32Array(cj);
    this.crest = new Float32Array(crest); this.ck = new Float32Array(ck);
    // the triangles (two per quad, with alternating diagonals so the sheet has no directional bias)
    const t = [];
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = this.index(i, j), b = this.index(i + 1, j), c = this.index(i, j + 1), d = this.index(i + 1, j + 1);
        if (((i + j) & 1) === 0) { t.push(a, c, b, b, c, d); } else { t.push(a, c, d, a, d, b); }
      }
    }
    this.tri = new Uint32Array(t);
    // the anchors: the peg (or the halyard) each particle hangs from
    if (this.pins.length) {
      for (let i = 0; i < n; i++) {
        let best = this.pins[0], bd = Infinity;
        for (const pin of this.pins) {
          const dx = this.pos[pin * 3] - this.pos[i * 3], dy = this.pos[pin * 3 + 1] - this.pos[i * 3 + 1], dz = this.pos[pin * 3 + 2] - this.pos[i * 3 + 2];
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bd) { bd = d; best = pin; }
        }
        this.anchor[i] = best;
        this.maxD[i] = Math.sqrt(bd) * MAX_STRETCH;
      }
    }
  }

  // Put the pinned particles where they belong.
  applyPins() {
    for (const p of this.pins) {
      const p3 = p * 3;
      this.pos[p3] = this.pinPos[p3]; this.pos[p3 + 1] = this.pinPos[p3 + 1]; this.pos[p3 + 2] = this.pinPos[p3 + 2];
      this.prev[p3] = this.pos[p3]; this.prev[p3 + 1] = this.pos[p3 + 1]; this.prev[p3 + 2] = this.pos[p3 + 2];
      this.vel[p3] = 0; this.vel[p3 + 1] = 0; this.vel[p3 + 2] = 0;
    }
  }
}

// -----------------------------------------------------------------------------------------------------------------
// The solver: one substep of the mass-spring cloth.
// -----------------------------------------------------------------------------------------------------------------
const _w = { x: 0, y: 0, z: 0 };

// Sample the one wind field at every particle (once per frame - the field changes far slower than the substep).
function sampleWind(piece) {
  const pos = piece.pos, w = piece.wind;
  for (let i = 0; i < piece.n; i++) {
    const i3 = i * 3;
    G.wind.windAt(pos[i3], pos[i3 + 1], pos[i3 + 2], _w);
    w[i3] = _w.x; w[i3 + 1] = _w.y; w[i3 + 2] = _w.z;
  }
}

// One fixed substep: forces, integration, the constraint projection, the collisions, then the velocities.
function substep(p, h, ctx) {
  const pos = p.pos, prev = p.prev, vel = p.vel, acc = p.acc, im = p.im, w = p.wind, rel = p.rel;
  const n = p.n;
  const mass = Math.max(p.mass / n, 1e-5);

  // gravity, and the relative wind (the local wind minus the cloth's own velocity)
  for (let i = 0; i < n; i++) {
    const i3 = i * 3;
    acc[i3] = 0; acc[i3 + 1] = -GRAV; acc[i3 + 2] = 0;
    if (im[i] === 0) { rel[i3] = 0; rel[i3 + 1] = 0; rel[i3 + 2] = 0; continue; }
    rel[i3] = w[i3] - vel[i3]; rel[i3 + 1] = w[i3 + 1] - vel[i3 + 1]; rel[i3 + 2] = w[i3 + 2] - vel[i3 + 2];
  }

  // Aerodynamics: the pressure drag along each patch's normal, proportional to (v_rel . n)|v_rel . n|, plus skin friction.
  // A cloth that is freezing stops catching the wind: the ice makes it stiff and it stops flapping.
  const aero = 1 - p.ice;
  const tri = p.tri;
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 1e-10) continue;
    const area = 0.5 * len;
    const ux = nx / len, uy = ny / len, uz = nz / len;
    const rx = (rel[a] + rel[b] + rel[c]) / 3, ry = (rel[a + 1] + rel[b + 1] + rel[c + 1]) / 3, rz = (rel[a + 2] + rel[b + 2] + rel[c + 2]) / 3;
    const vn = rx * ux + ry * uy + rz * uz;
    const fp = 0.5 * RHO * CD * area * vn * Math.abs(vn) * aero;  // the pressure drag
    const sp = Math.sqrt(rx * rx + ry * ry + rz * rz);
    const ff = 0.5 * RHO * p.cf * area * sp * aero;                 // the drag along the surface (skin friction for cotton, the streaming pull for the flag)
    const fx = fp * ux + ff * (rx - vn * ux);
    const fy = fp * uy + ff * (ry - vn * uy);
    const fz = fp * uz + ff * (rz - vn * uz);
    const k = 1 / (3 * mass);
    acc[a] += fx * k; acc[a + 1] += fy * k; acc[a + 2] += fz * k;
    acc[b] += fx * k; acc[b + 1] += fy * k; acc[b + 2] += fz * k;
    acc[c] += fx * k; acc[c + 1] += fy * k; acc[c + 2] += fz * k;
  }

  // integrate (semi-implicit Euler)
  const d = Math.exp(-DAMP * h);
  for (let i = 0; i < n; i++) {
    if (im[i] === 0) continue;
    const i3 = i * 3;
    vel[i3] = (vel[i3] + acc[i3] * h) * d;
    vel[i3 + 1] = (vel[i3 + 1] + acc[i3 + 1] * h) * d;
    vel[i3 + 2] = (vel[i3 + 2] + acc[i3 + 2] * h) * d;
    prev[i3] = pos[i3]; prev[i3 + 1] = pos[i3 + 1]; prev[i3 + 2] = pos[i3 + 2];
    pos[i3] += vel[i3] * h; pos[i3 + 1] += vel[i3 + 1] * h; pos[i3 + 2] += vel[i3 + 2] * h;
  }

  // The collisions come first: a cloth pushed out of a post or a pole must be able to pull itself together again.
  collide(p, ctx);

  // The constraint projection: structural, shear and bend.
  const ci = p.ci, cj = p.cj, crest = p.crest, ck = p.ck;
  for (let it = 0; it < 2; it++) {
    for (let c = 0; c < ci.length; c++) {
      const i = ci[c], j = cj[c];
      const wi = im[i], wj = im[j], wt = wi + wj;
      if (wt <= 0) continue;
      const i3 = i * 3, j3 = j * 3;
      const dx = pos[j3] - pos[i3], dy = pos[j3 + 1] - pos[i3 + 1], dz = pos[j3 + 2] - pos[i3 + 2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-9) continue;
      const rest = crest[c];
      let C = len - rest, k = ck[c];
      // a hard limit: the cloth must not stretch like rubber
      if (len > rest * MAX_STRETCH) { C = len - rest * MAX_STRETCH; k = 1; }
      const s = (C / len) * k / wt;
      pos[i3] += dx * s * wi; pos[i3 + 1] += dy * s * wi; pos[i3 + 2] += dz * s * wi;
      pos[j3] -= dx * s * wj; pos[j3 + 1] -= dy * s * wj; pos[j3 + 2] -= dz * s * wj;
    }
  }
  // The length limit, enforced again on its own: every projection above can re-stretch its neighbours,
  // so the sheet is pulled back inside the limit until nothing violates it any more.
  for (let it = 0; it < 2; it++) {
    let over = 0;
    p.nViol = 0;
    for (let c = 0; c < ci.length; c++) {
      const i = ci[c], j = cj[c];
      const wi = im[i], wj = im[j], wt = wi + wj;
      if (wt <= 0) continue;
      const i3 = i * 3, j3 = j * 3;
      const dx = pos[j3] - pos[i3], dy = pos[j3 + 1] - pos[i3 + 1], dz = pos[j3 + 2] - pos[i3 + 2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-9) continue;
      const rest = crest[c];
      if (len <= rest * MAX_STRETCH) continue;
      over++;
      if (p.nViol < p.viol.length) p.viol[p.nViol++] = c;
      const s = ((len - rest * MAX_STRETCH) / len) / wt;
      pos[i3] += dx * s * wi; pos[i3 + 1] += dy * s * wi; pos[i3 + 2] += dz * s * wi;
      pos[j3] -= dx * s * wj; pos[j3 + 1] -= dy * s * wj; pos[j3 + 2] -= dz * s * wj;
    }
    if (!over) break;
  }
  // The long-range attachments: a particle that has been dragged too far from its peg (or its hoist) is pulled back.
  const anc = p.anchor, maxD = p.maxD;
  for (let i = 0; i < n && p.useLra; i++) {
    const a = anc[i];
    if (a < 0 || im[i] === 0) continue;
    const i3 = i * 3, a3 = a * 3;
    const dx = pos[i3] - pos[a3], dy = pos[i3 + 1] - pos[a3 + 1], dz = pos[i3 + 2] - pos[a3 + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const lim = maxD[i];
    if (d > lim && d > 1e-9) {
      const s = (d - lim) / d;
      pos[i3] -= dx * s; pos[i3 + 1] -= dy * s; pos[i3 + 2] -= dz * s;
    }
  }

  // the velocities follow the corrected positions
  for (let i = 0; i < n; i++) {
    if (im[i] === 0) continue;
    const i3 = i * 3;
    let vx = (pos[i3] - prev[i3]) / h, vy = (pos[i3 + 1] - prev[i3 + 1]) / h, vz = (pos[i3 + 2] - prev[i3 + 2]) / h;
    const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (sp > VEL_MAX) { const k = VEL_MAX / sp; vx *= k; vy *= k; vz *= k; }
    vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
  }
  // The velocity level: a constraint that is already at its limit must not pull itself further apart next substep.
  const viol = p.viol;
  for (let q = 0; q < p.nViol; q++) {
    const c = viol[q];
    const i = ci[c], j = cj[c];
    const wi = im[i], wj = im[j], wt = wi + wj;
    if (wt <= 0) continue;
    const i3 = i * 3, j3 = j * 3;
    const dx = pos[j3] - pos[i3], dy = pos[j3 + 1] - pos[i3 + 1], dz = pos[j3 + 2] - pos[i3 + 2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-9) continue;
    const nx = dx / len, ny = dy / len, nz = dz / len;
    const rel = (vel[j3] - vel[i3]) * nx + (vel[j3 + 1] - vel[i3 + 1]) * ny + (vel[j3 + 2] - vel[i3 + 2]) * nz;
    if (rel <= 0) continue;                     // it is not pulling apart
    const corr = rel / wt;
    vel[i3] += nx * corr * wi; vel[i3 + 1] += ny * corr * wi; vel[i3 + 2] += nz * corr * wi;
    vel[j3] -= nx * corr * wj; vel[j3 + 1] -= ny * corr * wj; vel[j3 + 2] -= nz * corr * wj;
  }
}

// The cloth collides with the line, the posts, the flagpole and the ground.
function collide(p, ctx) {
  const pos = p.pos, im = p.im, n = p.n;
  const line = ctx.line, posts = ctx.posts, pole = ctx.pole;
  for (let i = 0; i < n; i++) {
    if (im[i] === 0) continue;
    const i3 = i * 3;
    let x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];

    if (p.collideLine && line) {
      // the distance to the (sagging) line, approximated by the closest point on the parabola
      const t = clamp(((x - line.ax) * line.dx + (z - line.az) * line.dz) / line.dl2, 0, 1);
      const qx = line.ax + line.dx * t, qy = line.ay + line.dy * t - line.sag * 4 * t * (1 - t), qz = line.az + line.dz * t;
      let ex = x - qx, ey = y - qy, ez = z - qz;
      const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
      const r = 0.012;
      if (d < r) {
        if (d > 1e-6) { const k = (r - d) / d; x += ex * k; y += ey * k; z += ez * k; }
        else { x = qx + r; y = qy; }
      }
    }
    // the posts
    for (let k = 0; k < posts.length; k++) {
      const po = posts[k];
      if (y > po.y1 + 0.15 || y < po.y0) continue;
      const dx = x - po.x, dz = z - po.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const r = po.r + 0.012;
      if (d < r && d > 1e-6) { const s = (r - d) / d; x = po.x + dx * s; z = po.z + dz * s; }
    }
    // the flagpole
    if (pole && y > pole.y0 && y < pole.y1) {
      const dx = x - pole.x, dz = z - pole.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const r = pole.r + 0.012;
      if (d < r && d > 1e-6) { const s = (r - d) / d; x = pole.x + dx * s; z = pole.z + dz * s; }
    }
    // the ground
    if (y < p.floorY) y = p.floorY;
    pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
  }
}

// -----------------------------------------------------------------------------------------------------------------
// The fabrics, drawn in code into one atlas (a colour map and a normal map).
// -----------------------------------------------------------------------------------------------------------------
const POLY_SHIRT = [
  [0.00, 0.40], [0.26, 0.33], [0.28, 1.00], [0.72, 1.00], [0.74, 0.33], [1.00, 0.40],
  [0.88, 0.12], [0.60, 0.05], [0.50, 0.13], [0.40, 0.05], [0.12, 0.12],
];

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// A plain over-under weave. u and v are already scaled so the threads stay square on the piece.
function fabWeave(u, v, out, aw, fq) {
  const N = 42;
  const fu = u * fq * N, fv = v * N;
  const iu = Math.floor(fu), iv = Math.floor(fv);
  const odd = ((iu + iv) & 1) === 1;
  const tu = fu - iu, tv = fv - iv;
  const pu = Math.sin(Math.PI * tu), pv = Math.sin(Math.PI * tv);
  const h = odd ? 0.66 * pu + 0.16 : 0.66 * pv + 0.16;
  const k = hash2i(iu, iv);
  const s = 0.90 + 0.12 * k;
  out[0] = s; out[1] = s; out[2] = s; out[3] = h; out[4] = 1;
}

// Terry: loops of cotton on a woven ground. The towel's border is a woven band with two stripes.
function fabTerry(u, v, out, aw, fq) {
  const N = 20;
  const [f1] = tileVoronoi(u * fq, v, N, 7);
  const loop = Math.pow(Math.max(0, 1 - f1 / 0.8), 0.55);
  const N2 = 56;
  const fu = u * fq * N2, fv = v * N2;
  const iu = Math.floor(fu), iv = Math.floor(fv);
  const odd = ((iu + iv) & 1) === 1;
  const tu = fu - iu, tv = fv - iv;
  const w = odd ? Math.sin(Math.PI * tu) : Math.sin(Math.PI * tv);
  const h = 0.16 + 0.62 * loop + 0.12 * w;
  // the border: a woven band a little in from the edge, with a stripe in it
  const e = Math.min(u, 1 - u, v, 1 - v);
  let s = 0.93 + 0.07 * loop - 0.02 * (1 - loop);
  if (e < 0.075) {
    const band = e < 0.016 ? 0.74 : (e < 0.030 ? 0.88 : 0.80);
    s = band * (0.96 + 0.06 * w);
    out[3] = 0.30 + 0.22 * w;
  }
  out[0] = s; out[1] = s; out[2] = s; out[4] = 1;
}

// A tartan blanket: bands in both directions, multiplied where they cross.
const TARTAN = [
  [0.34, 0.50, 0.45, 0.37], [0.10, 0.14, 0.24, 0.16], [0.045, 0.60, 0.56, 0.49],
  [0.055, 0.42, 0.13, 0.11], [0.022, 0.64, 0.60, 0.53], [0.055, 0.42, 0.13, 0.11],
  [0.045, 0.60, 0.56, 0.49], [0.10, 0.14, 0.24, 0.16], [0.175, 0.50, 0.45, 0.37],
];
function tartanBand(x, reps) {
  let t = (x * reps) % 1;
  if (t < 0) t += 1;
  for (const b of TARTAN) { if (t < b[0]) return b; t -= b[0]; }
  return TARTAN[TARTAN.length - 1];
}
function fabPlaid(u, v, out, aw, fq) {
  const hband = tartanBand(u * fq, 2.0), vband = tartanBand(v, 2.0);
  // where a warp and a weft cross, the colours mix (the geometric mean keeps the cloth from going black)
  let r = Math.sqrt(hband[1] * vband[1]), g = Math.sqrt(hband[2] * vband[2]), b = Math.sqrt(hband[3] * vband[3]);
  // a wool nap on top
  const n = hash2i(Math.floor(u * 900), Math.floor(v * 900));
  const s = 0.90 + 0.16 * n;
  out[0] = r * s; out[1] = g * s; out[2] = b * s;
  out[3] = 0.45 + 0.22 * n; out[4] = 1;
}

// A shirt: a fine cotton weave, a collar band and a silhouette cut out of the alpha channel.
function fabShirt(u, v, out, aw, fq) {
  const x = 0.5 + (u - 0.5) * aw;   // the shape is drawn in the piece's own proportions
  let a = 0;
  // 2x2 supersampling gives the alpha test a soft edge
  let hits = 0;
  for (let sy = 0; sy < 2; sy++) {
    for (let sx = 0; sx < 2; sx++) {
      const px = 0.5 + (u + (sx - 0.5) / 512 - 0.5) * aw;
      const py = v + (sy - 0.5) / 512;
      if (pointInPoly(px, py, POLY_SHIRT)) hits++;
    }
  }
  a = hits / 4;
  const N = 54;
  const fu = u * fq * N, fv = v * N;
  const iu = Math.floor(fu), iv = Math.floor(fv);
  const odd = ((iu + iv) & 1) === 1;
  const tu = fu - iu, tv = fv - iv;
  const pu = Math.sin(Math.PI * tu), pv = Math.sin(Math.PI * tv);
  const h = odd ? 0.52 * pu + 0.14 : 0.52 * pv + 0.14;
  let s = 0.93 + 0.09 * hash2i(iu, iv);
  // the collar and a placket line
  const collar = pointInPoly(x, v, [[0.40, 0.05], [0.60, 0.05], [0.56, 0.14], [0.44, 0.14]]);
  if (collar) s *= 0.80;
  if (Math.abs(x - 0.5) < 0.006 && v > 0.16) s *= 0.86;
  out[0] = s; out[1] = s; out[2] = s; out[3] = h; out[4] = a;
}

// The flag: heavy canvas, a darker hem and hoist band, and a faded emblem.
function fabFlag(u, v, out, aw, fq) {
  const N = 30;
  const fu = u * fq * N, fv = v * N;
  const iu = Math.floor(fu), iv = Math.floor(fv);
  const odd = ((iu + iv) & 1) === 1;
  const tu = fu - iu, tv = fv - iv;
  const pu = Math.sin(Math.PI * tu), pv = Math.sin(Math.PI * tv);
  const h = odd ? 0.60 * pu + 0.14 : 0.60 * pv + 0.14;
  const n = hash2i(Math.floor(u * 700), Math.floor(v * 700));
  let s = 0.94 + 0.08 * n;
  // the emblem: a faded ringed disc, which reads the same whatever way the flag hangs
  const x = 0.5 + (u - 0.5) * aw;
  const ddx = x - 0.5, ddy = v - 0.5;
  const dr = Math.sqrt(ddx * ddx + ddy * ddy);
  if (dr < 0.20) {
    const ring = (dr > 0.135 && dr < 0.175) ? 0.45 : 1.0;
    out[0] = 0.40 * ring + 0.10; out[1] = 0.19 * ring + 0.05; out[2] = 0.13 * ring + 0.04;
    out[3] = h * 0.85; out[4] = 1; return;
  }
  // the hem and the hoist band
  const e = Math.min(u, 1 - u, v, 1 - v);
  if (e < 0.035) s *= 0.80;
  if (u < 0.055) s *= 0.72;
  out[0] = s; out[1] = s; out[2] = s; out[3] = h; out[4] = 1;
}

// -----------------------------------------------------------------------------------------------------------------
// The fabric atlas: one colour map and one normal map, 4x2 square cells - two towels, two shirts, the blanket and the flag.
// -----------------------------------------------------------------------------------------------------------------
const REGIONS = {
  towelA: { col: 0, row: 0, fab: fabTerry, aw: 0.62 },
  towelB: { col: 1, row: 0, fab: fabTerry, aw: 0.62 },
  shirtA: { col: 2, row: 0, fab: fabShirt, aw: 0.814 },
  shirtB: { col: 3, row: 0, fab: fabShirt, aw: 0.814 },
  plaid: { col: 0, row: 1, fab: fabPlaid, aw: 1.13 },
  flag: { col: 1, row: 1, fab: fabFlag, aw: 0.6 },
};

function buildAtlas(cell) {
  const W = cell * 4, H = cell * 2;
  const colC = makeCanvas(W, H), nrmC = makeCanvas(W, H);
  const cctx = colC.getContext('2d'), nctx = nrmC.getContext('2d');
  const ci = cctx.createImageData(W, H), ni = nctx.createImageData(W, H);
  const hgt = new Float32Array(W * H);
  const o = [0, 0, 0, 0, 0];
  for (const key in REGIONS) {
    const reg = REGIONS[key];
    const x0 = reg.col * cell, y0 = reg.row * cell;
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        reg.fab((x + 0.5) / cell, (y + 0.5) / cell, o, reg.aw, 1 / reg.aw);
        const i = (y0 + y) * W + (x0 + x);
        ci.data[i * 4] = clamp(o[0], 0, 1) * 255;
        ci.data[i * 4 + 1] = clamp(o[1], 0, 1) * 255;
        ci.data[i * 4 + 2] = clamp(o[2], 0, 1) * 255;
        ci.data[i * 4 + 3] = clamp(o[4], 0, 1) * 255;
        hgt[i] = o[3];
      }
    }
  }
  // The normals come from the same height field. The gradient never crosses a cell, so the cells do not bleed into each other.
  const BUMP = 2.4;
  for (const key in REGIONS) {
    const reg = REGIONS[key];
    const x0 = reg.col * cell, y0 = reg.row * cell;
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const xl = hgt[(y0 + y) * W + x0 + Math.max(0, x - 1)];
        const xr = hgt[(y0 + y) * W + x0 + Math.min(cell - 1, x + 1)];
        const yu = hgt[(y0 + Math.max(0, y - 1)) * W + x0 + x];
        const yd = hgt[(y0 + Math.min(cell - 1, y + 1)) * W + x0 + x];
        const nx = (xl - xr) * BUMP, ny = (yu - yd) * BUMP;
        const l = Math.hypot(nx, ny, 1);
        const i = (y0 + y) * W + x0 + x;
        ni.data[i * 4] = (nx / l * 0.5 + 0.5) * 255;
        ni.data[i * 4 + 1] = (ny / l * 0.5 + 0.5) * 255;
        ni.data[i * 4 + 2] = (1 / l * 0.5 + 0.5) * 255;
        ni.data[i * 4 + 3] = 255;
      }
    }
  }
  cctx.putImageData(ci, 0, 0); nctx.putImageData(ni, 0, 0);
  const map = canvasTexture(colC, { srgb: true, aniso: Q.low ? 2 : 8 });
  const normalMap = canvasTexture(nrmC, { srgb: false, aniso: Q.low ? 2 : 8 });
  const uv = {};
  for (const key in REGIONS) {
    const reg = REGIONS[key];
    uv[key] = {
      u0: reg.col * cell / W, u1: (reg.col + 1) * cell / W,
      v0: 1 - (reg.row + 1) * cell / H, v1: 1 - reg.row * cell / H,
    };
  }
  return { map, normalMap, uv };
}

// A weathered grey wood grain (the colour comes from the vertex colours).
function makeWoodTexture() {
  return drawTexture(128, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const g = Math.sin(x * 0.52 + Math.sin(y * 0.07) * 2.6 + Math.sin(x * 0.09 + y * 0.04) * 2.0);
        const f = 0.5 + 0.5 * Math.sin(x * 1.9 + y * 0.015);
        const s = 0.70 + 0.18 * g * f + 0.08 * Math.sin(x * 5.3 + y * 0.1);
        const i = (y * w + x) * 4;
        const c = clamp(s, 0, 1) * 255;
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

// A mottled, chalky metal (the colour comes from the vertex colours).
function makeMetalTexture() {
  return drawTexture(128, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n = hash2i(Math.floor(x * 0.9), Math.floor(y * 0.9)) * 0.5 + hash2i(x >> 1, y >> 1) * 0.5;
        const s = 0.62 + 0.30 * n;
        const i = (y * w + x) * 4;
        const c = clamp(s, 0, 1) * 255;
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

// Give a geometry a flat vertex colour, so one merged mesh can hold wood, rope and steel.
function tintGeo(g, r, gg, b) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gg; c[i * 3 + 2] = b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

// -----------------------------------------------------------------------------------------------------------------
// The state and the frame work.
// -----------------------------------------------------------------------------------------------------------------
export const cloth = {
  ready: false,
  pieces: [],
  flag: null,
  ctx: null,
  acc: 0,
  simMs: 0,
  hoistAngle: 0,
  rng: rng(20261224),
  meshes: [],
  drawCalls: 0,

  // ---- the build ---------------------------------------------------------------------------
  init() {
    if (this.ready) return;
    G.cloth = this;                      // the UI and the checks can reach the washing
    const atlas = buildAtlas(Q.low ? 128 : 256);
    this.atlas = atlas;
    this.buildLaundry();
    this.buildFlag();
    this.buildProps();
    this.buildMesh(atlas);
    this.hoistAngle = G.wind.angle + Math.PI;
    this.updateHoist(0.016);
    for (const p of this.pieces) p.applyPins();
    // let the laundry settle before the first frame is drawn
    this.presettle(2.2);
    G.add((dt) => this.update(dt));
    G.tests.cloth = () => this.test();
    this.ready = true;
  },

  // The clothesline: two posts, a line with a slight sag between their tops, and the laundry pinned to it.
  buildLaundry() {
    const C = PROPS.clothesline;
    const gy = groundAt(C.a[0], C.a[1]);
    const gz = groundAt(C.b[0], C.b[1]);
    const A = new THREE.Vector3(C.a[0], gy + C.h, C.a[1]);
    const B = new THREE.Vector3(C.b[0], gz + C.h, C.b[1]);
    const span = A.distanceTo(B);
    const sag = Math.min(0.40, 0.032 * span);          // a real line sags about 3 % of its span
    const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z;
    this.ctx = {
      line: { ax: A.x, ay: A.y, az: A.z, dx, dy, dz, dl2: dx * dx + dz * dz, sag },
      posts: [
        { x: C.a[0], z: C.a[1], r: 0.05, y0: gy, y1: gy + 2.45 },
        { x: C.b[0], z: C.b[1], r: 0.05, y0: gz, y1: gz + 2.45 },
      ],
      pole: null,
      span,
    };
    this.A = A; this.B = B; this.span = span;

    // the five pieces on the line: two towels, two shirts and a blanket
    const s = Q.low ? 0.72 : 1;
    const defs = [
      { name: 'towelA', kind: 'towel', region: 'towelA', w: 0.62, h: 1.00, t: 0.13, tint: [0.90, 0.88, 0.81], density: 0.42, nx: 7, ny: 11, pins: [0, 3, 6] },
      { name: 'shirtA', kind: 'shirt', region: 'shirtA', w: 0.70, h: 0.86, t: 0.29, tint: [0.84, 0.88, 0.94], density: 0.16, nx: 9, ny: 11, pins: [2, 6] },
      { name: 'blanket', kind: 'blanket', region: 'plaid', w: 1.30, h: 1.15, t: 0.48, tint: [1.00, 1.00, 1.00], density: 0.55, nx: 11, ny: 10, pins: [1, 5, 10] },
      { name: 'shirtB', kind: 'shirt', region: 'shirtB', w: 0.70, h: 0.86, t: 0.69, tint: [0.96, 0.92, 0.82], density: 0.16, nx: 9, ny: 11, pins: [2, 6] },
      { name: 'towelB', kind: 'towel', region: 'towelB', w: 0.62, h: 1.00, t: 0.86, tint: [0.74, 0.81, 0.88], density: 0.42, nx: 7, ny: 11, pins: [0, 3, 6] },
    ];
    const ux = dx / span, uz = dz / span;              // along the line
    const nxw = -uz, nzw = ux;                         // the horizontal normal to the line
    for (const d of defs) {
      const nx = Math.max(4, Math.round(d.nx * s)), ny = Math.max(5, Math.round(d.ny * s));
      const p = new ClothPiece({ name: d.name, nx, ny, density: d.density, tint: d.tint, region: d.region });
      p.kind = d.kind;
      p.area = d.w * d.h;
      p.collideLine = true;
      p.rough = 0.016;          // the cotton is not perfectly uniform: this is where the folds come from
      const dxw = d.w / (nx - 1), dyw = d.h / (ny - 1);
      const pins = d.pins.map((i) => Math.min(nx - 1, Math.round(i * (nx - 1) / (d.nx - 1))));
      // the top edge sags between the pegs: the line is straight, the cloth is not
      const sagOf = (i) => {
        let k = 0;
        while (k + 1 < pins.length && pins[k + 1] < i) k++;
        if (k + 1 >= pins.length) return 0;
        const a = pins[k], b = pins[k + 1];
        if (i <= a || i >= b) return 0;
        const t = (i - a) / (b - a);
        return 0.028 * 4 * t * (1 - t);
      };
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const u = (i - (nx - 1) / 2) * dxw;
          const t = clamp(d.t + u / span, 0, 1);
          const P = this.linePoint(t);
          const hem = j === ny - 1 ? 1 : 0;             // a soft, rounded hem: the bottom edge curls in and up a little
          const fold = 0.030 * Math.sin(i * 1.27 + j * 0.55) * (j / (ny - 1));
          const inw = hem * (u > 0 ? -1 : 1) * 0.012;
          const k = p.index(i, j) * 3;
          p.pos[k] = P.x + nxw * fold + ux * inw;
          p.pos[k + 1] = P.y - j * dyw + hem * 0.006 - (j === 0 ? sagOf(i) : 0);
          p.pos[k + 2] = P.z + nzw * fold + uz * inw;
        }
      }
      p.pins = pins.map((i) => p.index(i, 0));
      for (const pi of p.pins) {
        const k = pi * 3;
        p.pinPos[k] = p.pos[k]; p.pinPos[k + 1] = p.pos[k + 1]; p.pinPos[k + 2] = p.pos[k + 2];
      }
      p.floorY = groundAt((A.x + B.x) / 2, (A.z + B.z) / 2);
      p.gx = (A.x + B.x) / 2; p.gz = (A.z + B.z) / 2;
      // the particle system can also pick the drips up from here
      p.emitter = { kind: 'drip', x: 0, y: 0, z: 0, r: 0.3, rate: 0, spawn: false, on: () => (p.wet > 0.22 && p.ice < 0.35 ? 1 : 0) };      // spawn: false — the drips are sent as 'drip' events
      G.emitters.push(p.emitter);
      p.buildTopology();
      this.pieces.push(p);
    }
  },

  // The flag on its pole: 1.5 x 0.9 m, attached along its hoist edge to the halyard.
  buildFlag() {
    const F = PROPS.flagpole;
    const gy = groundAt(F.x, F.z);
    const top = gy + F.h;
    const poleR = 0.055;
    const Rc = poleR + 0.022;                          // the flag rides clear of the pole
    const w = 1.5, h = 0.9;
    const s = Q.low ? 0.72 : 1;
    const nx = Math.max(8, Math.round(12 * s)), ny = Math.max(6, Math.round(8 * s));
    // A flag streams because the flow that follows its surface pulls it downwind; pressure on the patches alone leaves it hanging
    // edge-on to the wind, limp along the pole. cf is that pull (a flag's drag coefficient is about 0.1), and the cloth is light.
    const p = new ClothPiece({ name: 'flag', nx, ny, density: 0.12, cf: 0.08, tint: [0.95, 0.93, 0.87], region: 'flag', movingPin: true });
    p.kind = 'flag';
    p.area = w * h;
    p.collideLine = false;
    p.useLra = false;          // the halyard holds the flag: a straight tether would drag it across the pole
    p.poleR = poleR;
    p.Rc = Rc;
    p.pole = { x: F.x, z: F.z, r: poleR, y0: gy, y1: top };
    this.ctx.pole = p.pole;
    this.flag = p;
    this.poleTop = top;
    this.poleBase = gy;

    const bottom = top - 1.45;
    const dxw = w / (nx - 1), dyw = h / (ny - 1);
    const th = this.hoistAngle;
    const ux = Math.cos(th), uz = Math.sin(th);         // the hoist sits on the upwind side of the pole
    const wx = -ux, wz = -uz;                           // the wind direction: the flag streams this way
    const sWrap = (Math.PI / 2) * Rc;                   // the first quarter turn wraps around the pole
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const s2 = i * dxw;
        let px, pz;
        if (s2 <= sWrap) {
          const a = s2 / Rc, ca = Math.cos(a), sa = Math.sin(a);
          px = F.x + Rc * (ux * ca + uz * sa);
          pz = F.z + Rc * (-ux * sa + uz * ca);
        } else {
          const tail = s2 - sWrap;
          px = F.x + Rc * uz + tail * wx;
          pz = F.z + Rc * (-ux) + tail * wz;
        }
        const k = p.index(i, j) * 3;
        p.pos[k] = px; p.pos[k + 1] = bottom + j * dyw; p.pos[k + 2] = pz;
      }
    }
    // the whole hoist edge is attached to the halyard
    p.pins = [];
    for (let j = 0; j < ny; j++) p.pins.push(p.index(0, j));
    for (const pi of p.pins) {
      const k = pi * 3;
      p.pinPos[k] = p.pos[k]; p.pinPos[k + 1] = p.pos[k + 1]; p.pinPos[k + 2] = p.pos[k + 2];
    }
    p.floorY = gy;
    p.gx = F.x; p.gz = F.z;
    p.buildTopology();
    this.pieces.push(p);
  },

  linePoint(t, out) {
    const L = this.ctx.line;
    out = out || new THREE.Vector3();
    out.set(L.ax + L.dx * t, L.ay + L.dy * t - L.sag * 4 * t * (1 - t), L.az + L.dz * t);
    return out;
  },

  // The posts, the line, the pegs, the pole, the halyard: one wooden mesh, one metal mesh, one rope mesh.
  buildProps() {
    const C = PROPS.clothesline;
    const wood = [], metal = [];
    const woodTex = makeWoodTexture(), metalTex = makeMetalTexture();
    const L = this.ctx.line;

    // the two posts
    for (const po of this.ctx.posts) {
      const h = po.y1 - po.y0;
      const prof = [
        new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.056, 0.0), new THREE.Vector2(0.056, 0.05),
        new THREE.Vector2(0.052, h * 0.30), new THREE.Vector2(0.048, h * 0.70), new THREE.Vector2(0.046, h - 0.13),
        new THREE.Vector2(0.043, h - 0.055), new THREE.Vector2(0.031, h - 0.014), new THREE.Vector2(0.0, h),
      ];
      wood.push(tintGeo(new THREE.LatheGeometry(prof, Q.low ? 10 : 16).translate(po.x, po.y0, po.z), 0.74, 0.65, 0.52));
    }
    // the eyelet that holds the line on each post
    for (const po of this.ctx.posts) {
      const t = po === this.ctx.posts[0] ? 0 : 1;
      const P = this.linePoint(t);
      const ring = new THREE.CylinderGeometry(0.017, 0.017, 0.022, 8, 1, true);
      const dir = new THREE.Vector3(L.dx, 0, L.dz).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      ring.applyQuaternion(q); ring.translate(P.x, P.y, P.z);
      metal.push(tintGeo(ring, 0.34, 0.34, 0.36));
    }
    // the line itself
    const pts = [];
    for (let i = 0; i <= 18; i++) { const t = i / 18; pts.push(this.linePoint(t, new THREE.Vector3())); }
    metal.push(tintGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 26, 0.005, 5, false), 0.52, 0.53, 0.55));

    // the clothespins on the line
    for (const p of this.pieces) {
      if (p.kind === 'flag') continue;
      for (const pi of p.pins) {
        const k = pi * 3;
        const peg = new THREE.CylinderGeometry(0.0062, 0.0095, 0.055, 6, 1);
        peg.translate(p.pos[k], p.pos[k + 1] - 0.022, p.pos[k + 2]);
        wood.push(tintGeo(peg, 0.80, 0.71, 0.55));
        const band = new THREE.TorusGeometry(0.0092, 0.0018, 4, 8);
        band.rotateX(Math.PI / 2);
        band.translate(p.pos[k], p.pos[k + 1] - 0.012, p.pos[k + 2]);
        metal.push(tintGeo(band, 0.40, 0.40, 0.42));
      }
    }

    // the flagpole: a tapered mast with a rounded finial, and a cleat
    const F = PROPS.flagpole;
    const ph = this.poleTop - this.poleBase;
    const prof = [
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.072, 0.0), new THREE.Vector2(0.070, 0.07),
      new THREE.Vector2(0.060, 0.55), new THREE.Vector2(0.052, ph * 0.5), new THREE.Vector2(0.045, ph - 0.30),
      new THREE.Vector2(0.042, ph - 0.10), new THREE.Vector2(0.052, ph - 0.055), new THREE.Vector2(0.058, ph - 0.012),
      new THREE.Vector2(0.044, ph + 0.035), new THREE.Vector2(0.0, ph + 0.05),
    ];
    metal.push(tintGeo(new THREE.LatheGeometry(prof, Q.low ? 12 : 18).translate(F.x, this.poleBase, F.z), 0.60, 0.61, 0.63));
    const cleat = new THREE.CylinderGeometry(0.020, 0.020, 0.15, 8, 1);
    cleat.rotateZ(Math.PI / 2);
    cleat.translate(F.x, this.poleBase + 0.9, F.z);
    metal.push(tintGeo(cleat, 0.42, 0.43, 0.45));

    // the halyard: a rope from the finial down to the cleat, riding on the pole's surface
    const ropeR = 0.046;
    const rope = new THREE.CylinderGeometry(0.0045, 0.0045, ph - 0.95, 5, 1);
    rope.translate(ropeR, this.poleBase + 0.92 + (ph - 0.95) / 2, 0);
    const loop = new THREE.TorusGeometry(0.02, 0.0045, 4, 10);
    loop.rotateY(Math.PI / 2);
    loop.translate(ropeR, this.poleBase + 0.95, 0);
    const ropeGeo = mergeGeometries([tintGeo(rope, 0.78, 0.71, 0.54), tintGeo(loop, 0.78, 0.71, 0.54)]);

    const woodMat = surface(new THREE.MeshStandardMaterial({
      map: woodTex, color: 0xffffff, roughness: 0.92, metalness: 0, vertexColors: true,
    }), { id: 'clothwood', snow: 0.9, wet: 0.8, frost: 0.6 });
    const metalMat = surface(new THREE.MeshStandardMaterial({
      map: metalTex, color: 0xffffff, roughness: 0.52, metalness: 0.55, vertexColors: true,
    }), { id: 'clothmetal', snow: 0.7, wet: 0.7, frost: 0.7 });

    const woodMesh = new THREE.Mesh(mergeGeometries(wood), woodMat);
    woodMesh.castShadow = true; woodMesh.receiveShadow = true;
    const metalMesh = new THREE.Mesh(mergeGeometries(metal), metalMat);
    metalMesh.castShadow = true; metalMesh.receiveShadow = true;
    const ropeMesh = new THREE.Mesh(ropeGeo, woodMat);
    ropeMesh.castShadow = true;
    ropeMesh.position.set(F.x, 0, F.z);
    G.scene.add(woodMesh, metalMesh, ropeMesh);
    this.ropeMesh = ropeMesh;
    this.meshes.push(woodMesh, metalMesh, ropeMesh);
  },

  // One mesh for all the cloth: the towels, the shirts, the blanket and the flag.
  buildMesh(atlas) {
    let vTotal = 0, iTotal = 0;
    for (const p of this.pieces) { vTotal += p.n; iTotal += p.tri.length; }
    const pos = new Float32Array(vTotal * 3), nor = new Float32Array(vTotal * 3);
    const col = new Float32Array(vTotal * 3), uv = new Float32Array(vTotal * 2);
    const idx = new Uint32Array(iTotal);
    let vo = 0, io = 0;
    for (const p of this.pieces) {
      p.v0 = vo;
      const R = atlas.uv[p.region];
      for (let j = 0; j < p.ny; j++) {
        for (let i = 0; i < p.nx; i++) {
          const k = vo + p.index(i, j);
          uv[k * 2] = lerp(R.u0, R.u1, i / (p.nx - 1));
          uv[k * 2 + 1] = lerp(R.v1, R.v0, j / (p.ny - 1));   // the top of the piece is the top of the cell
        }
      }
      for (let i = 0; i < p.tri.length; i++) idx[io + i] = p.tri[i] + vo;
      vo += p.n; io += p.tri.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(16, 5, 12), 24);
    const mat = surface(new THREE.MeshStandardMaterial({
      map: atlas.map, normalMap: atlas.normalMap, color: 0xffffff, roughness: 0.93, metalness: 0,
      side: THREE.DoubleSide, vertexColors: true, alphaTest: 0.5, alphaToCoverage: true,
      normalScale: new THREE.Vector2(0.75, 0.75),
    }), { id: 'cloth', snow: 0.85, wet: 0.5, frost: 0.45 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'cloth';
    // the shadow pass needs the same alpha cut-out (the shirts are a silhouette)
    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking, map: atlas.map, alphaTest: 0.5, alphaToCoverage: true,
    });
    G.scene.add(mesh);
    this.geo = geo; this.mesh = mesh; this.meshes.push(mesh);
    this.writeGeometry();
  },

  // ---- the frame work -----------------------------------------------------------------------
  // The halyard (and with it the flag's hoist) slides round the pole, so the flag always flies downwind.
  updateHoist(dt) {
    const target = G.wind.angle + Math.PI;
    this.hoistAngle += angDiff(target, this.hoistAngle) * (1 - Math.exp(-2.2 * dt));
    const f = this.flag;
    const ux = Math.cos(this.hoistAngle), uz = Math.sin(this.hoistAngle);
    for (const pi of f.pins) {
      const k = pi * 3;
      f.pinPos[k] = f.pole.x + ux * f.Rc;
      f.pinPos[k + 1] = f.pos[k + 1];
      f.pinPos[k + 2] = f.pole.z + uz * f.Rc;
    }
    if (this.ropeMesh) this.ropeMesh.rotation.y = -this.hoistAngle;
  },

  // The physics only: the wind, the substeps and the geometry.
  stepPhysics(dt) {
    this.updateHoist(dt);
    for (const p of this.pieces) {
      if (p.ice >= 0.85) continue;      // frozen stiff: the cloth holds its shape
      sampleWind(p);
    }
    this.acc += Math.min(dt, 0.1);
    let steps = 0;
    while (this.acc >= SUBSTEP && steps < MAX_SUBSTEPS) {
      for (const p of this.pieces) {
        if (p.ice >= 0.85) continue;
        p.applyPins();
        substep(p, SUBSTEP, this.ctx);
      }
      this.acc -= SUBSTEP; steps++;
    }
    if (this.acc > SUBSTEP * MAX_SUBSTEPS) this.acc = 0;   // never build up a backlog
    this.writeGeometry();
    return steps;
  },

  update(dt) {
    const t0 = performance.now();
    this.updateGround();
    this.stepPhysics(dt);
    this.updateWetness(dt);
    this.updateDrips(dt);
    const ms = performance.now() - t0;
    this.simMs = this.simMs * 0.88 + ms * 0.12;
  },

  // The ground under the laundry rises with the snowpack, so the floor the cloth rests on is refreshed when it changes.
  updateGround() {
    const sd = U.uSnowDepth.value;
    if (this.lastSnow !== undefined && Math.abs(sd - this.lastSnow) < 0.01) return;
    this.lastSnow = sd;
    for (const p of this.pieces) p.floorY = groundAt(p.gx, p.gz);
  },

  // Wet cotton holds about twice its weight in water. Rain soaks it; it dries by evaporation, faster with warmth,
  // wind and sun, slower in humid air. Below 0 C the water freezes: the cloth goes stiff and dries by sublimation.
  updateWetness(dt) {
    const c = G.climate;
    if (!c) return;
    const T = c.T, rh = c.rh, wnd = c.wind, sun = c.sun;
    const hrs = dt / CLOTH_SPEED;            // the simulated hours that pass (the world's weather speed-up)
    const water = c.rain + c.snowfall * sat(T / 2);   // rain, and snow that melts on the cloth
    for (const p of this.pieces) {
      if (p.kind === 'flag') continue;       // the flag is a nylon flag: it never soaks
      // wetting: a towel in 7 mm/h of rain is soaked in about ten minutes
      const gain = 6.0 * (water / 7) * hrs * (1 - p.wet) * (1 - p.ice);
      p.wet = sat(p.wet + gain);
      // drying: evaporation, or slow sublimation when the water is frozen
      const evap = (0.05 + 0.012 * Math.max(T, 0) + 0.03 * wnd + 0.25 * sun) * (1 - 0.8 * rh);
      p.wet = sat(p.wet - evap * hrs * (p.ice > 0.3 ? 0.2 : 1) * p.wet);
      // freezing: below 0 C the water turns to ice and the cloth goes rigid
      if (T < 0 && p.wet > 0.02) p.ice = Math.min(1, p.ice + 6.0 * (-T) / 10 * hrs);
      else if (T > 0) p.ice = Math.max(0, p.ice - 6.0 * T / 10 * hrs);
    }
  },

  // A soaked towel drips from its lower edge: the rate follows the wetness and the temperature.
  updateDrips(dt) {
    const c = G.climate;
    if (!c) return;
    const T = c.T;
    for (const p of this.pieces) {
      if (p.kind === 'flag') continue;
      if (p.wet < 0.22 || p.ice > 0.35) { p.dripAcc = 0; continue; }
      const rate = 2.2 * p.wet * sat((T + 2) / 10) * (1 - p.ice);
      p.dripAcc += rate * dt;
      if (p.emitter) {
        const e = p.emitter;
        e.rate = rate;
        let sx = 0, sy = 0, sz = 0;
        for (let i = 0; i < p.nx; i++) { const k = p.index(i, p.ny - 1) * 3; sx += p.pos[k]; sy += p.pos[k+1]; sz += p.pos[k+2]; }
        e.x = sx / p.nx; e.y = sy / p.nx; e.z = sz / p.nx;
      }
      while (p.dripAcc >= 1) {
        p.dripAcc -= 1;
        const i = this.rng.int(0, p.nx - 1);
        const k = p.index(i, p.ny - 1) * 3;
        events.emit('drip', { x: p.pos[k], y: p.pos[k + 1] - 0.02, z: p.pos[k + 2], v: p.vel[k + 1] - 0.05 });
      }
    }
  },

  // The merged geometry: the positions, the normals (recomputed every frame) and the colours (the wetness).
  writeGeometry() {
    const pos = this.geo.attributes.position.array;
    const col = this.geo.attributes.color.array;
    for (const p of this.pieces) {
      let r = p.tint[0], g = p.tint[1], b = p.tint[2];
      if (p.ice > 0.02) {
        const k = p.ice * 0.55;                     // frozen: a pale, chalky frost
        r = lerp(r, 0.82, k); g = lerp(g, 0.87, k); b = lerp(b, 0.93, k);
      } else if (p.wet > 0.02) {
        // wet cotton is darker and a little more saturated
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const k = 1 + 0.5 * p.wet, f = 1 - 0.42 * p.wet;
        r = clamp((l + (r - l) * k) * f, 0, 1);
        g = clamp((l + (g - l) * k) * f, 0, 1);
        b = clamp((l + (b - l) * k) * f, 0, 1);
      }
      for (let i = 0; i < p.n; i++) {
        const a = (p.v0 + i) * 3, c = i * 3;
        pos[a] = p.pos[c]; pos[a + 1] = p.pos[c + 1]; pos[a + 2] = p.pos[c + 2];
        col[a] = r; col[a + 1] = g; col[a + 2] = b;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    computeNormals(this.geo);
  },

  // Run the simulation for a while without drawing, so the cloth is settled when the scene appears.
  presettle(seconds) {
    const n = Math.round(seconds / SUBSTEP);
    for (let i = 0; i < n; i++) {
      for (const p of this.pieces) sampleWind(p);
      for (const p of this.pieces) substep(p, SUBSTEP, this.ctx);
    }
    this.writeGeometry();
  },

  // ---- the checks ---------------------------------------------------------------------------
  // The distance from a pinned particle to the line (or to the flag's hoist).
  pinError(p, i) {
    const k = i * 3;
    const x = p.pos[k], y = p.pos[k + 1], z = p.pos[k + 2];
    if (p.kind === 'flag') {
      // the hoist is the vertical line on the pole's surface
      const ux = Math.cos(this.hoistAngle), uz = Math.sin(this.hoistAngle);
      const hx = p.pole.x + ux * p.Rc, hz = p.pole.z + uz * p.Rc;
      return Math.hypot(x - hx, z - hz);
    }
    const L = this.ctx.line;
    const t = clamp(((x - L.ax) * L.dx + (z - L.az) * L.dz) / L.dl2, 0, 1);
    const qx = L.ax + L.dx * t, qy = L.ay + L.dy * t - L.sag * 4 * t * (1 - t), qz = L.az + L.dz * t;
    return Math.hypot(x - qx, y - qy, z - qz);
  },

  test() {
    const out = { ok: false, pieces: this.pieces.length, drawCalls: this.meshes.length };
    // 1. no NaN
    let nan = 0;
    for (const p of this.pieces) for (let i = 0; i < p.pos.length; i++) if (!Number.isFinite(p.pos[i])) nan++;
    out.nan = nan;
    // 2. every pinned particle is within 2 cm of the line (or of the hoist)
    let pinErr = 0;
    for (const p of this.pieces) for (const i of p.pins) {
      const d = this.pinError(p, i);
      if (d > pinErr) pinErr = d;
    }
    out.pinError = +pinErr.toFixed(4);
    // 3. the cloth never goes below the ground
    let below = 0, minGap = 99;
    for (const p of this.pieces) {
      for (let i = 0; i < p.n; i++) {
        const g = groundAt(p.pos[i * 3], p.pos[i * 3 + 2]);
        const gap = p.pos[i * 3 + 1] - g;
        if (gap < minGap) minGap = gap;
        if (gap < -0.02) below++;
      }
    }
    out.belowGround = below;
    out.minGroundGap = +minGap.toFixed(3);
    // 4. the stretch is bounded
    let maxStretch = 1, worst = '';
    const byPiece = {};
    for (const p of this.pieces) {
      let pm = 1;
      for (let c = 0; c < p.ci.length; c++) {
        const i = p.ci[c] * 3, j = p.cj[c] * 3;
        const len = Math.hypot(p.pos[j] - p.pos[i], p.pos[j + 1] - p.pos[i + 1], p.pos[j + 2] - p.pos[i + 2]);
        const r = len / p.crest[c];
        if (r > pm) pm = r;
        if (r > maxStretch) { maxStretch = r; worst = p.name; }
      }
      byPiece[p.name] = +pm.toFixed(3);
    }
    out.maxStretch = +maxStretch.toFixed(3);
    out.worstPiece = worst;
    out.stretchByPiece = byPiece;
    // 5. the wet mass ratio (wet mass / dry mass, up to about 3)
    let wm = 1, wetPieces = 0;
    for (const p of this.pieces) { wm = Math.max(wm, p.wetMassRatio); if (p.wet > 0.02) wetPieces++; }
    out.wetMassRatio = +wm.toFixed(3);
    out.wetPieces = wetPieces;
    // 6. the flag's mean direction against the wind at 8 m/s
    const w = G.wind;
    const save = { U10: w.U10, baseAngle: w.baseAngle, angle: w.angle, off1: w.off1, off2: w.off2, veer: w.veer, veerV: w.veerV };
    w.U10 = 8; w.baseAngle = w.angle; w.veer = 0; w.veerV = 0;
    const t0 = performance.now();
    const frames = 130;
    let msMin = 1e9;
    for (let i = 0; i < frames; i++) {
      const f0 = performance.now();
      w.update(1 / 60, 8, w.angle); this.stepPhysics(1 / 60);
      const fm = performance.now() - f0;
      if (fm < msMin) msMin = fm;
    }
    const ms = (performance.now() - t0) / frames;
    const f = this.flag;
    let sx = 0, sz = 0;
    const hj = f.ny >> 1;
    const hx = f.pos[f.index(0, hj) * 3], hz = f.pos[f.index(0, hj) * 3 + 2];
    for (let j = 0; j < f.ny; j++) {
      const k = f.index(f.nx - 1, j) * 3;
      sx += f.pos[k] - hx; sz += f.pos[k + 2] - hz;
    }
    const flagAngle = Math.atan2(sz, sx);
    const windAngle = w.angle;
    out.flagAngle = +(flagAngle * 180 / Math.PI).toFixed(1);
    out.windAngle = +(windAngle * 180 / Math.PI).toFixed(1);
    out.flagError = +(Math.abs(angDiff(flagAngle, windAngle)) * 180 / Math.PI).toFixed(1);
    out.simMs = +ms.toFixed(3);
    out.simMsMin = +msMin.toFixed(3);   // the least contended frame: the honest cost of the simulation
    // put the wind back and let the cloth fall back
    w.U10 = save.U10; w.baseAngle = save.baseAngle; w.angle = save.angle;
    w.veer = save.veer; w.veerV = save.veerV; w.off1 = save.off1; w.off2 = save.off2;
    w.update(1 / 60, G.climate.wind, G.climate.wxDir);
    for (let i = 0; i < 45; i++) this.stepPhysics(1 / 60);

    out.ok = nan === 0 && pinErr <= PIN_TOL && below === 0 && maxStretch <= 1.15
      && wm <= 3.02 && out.flagError <= 25 && msMin < 1.5;
    return out;
  },
};

// The vertex normals of the merged cloth, computed from the faces (much quicker than three's own helper).
function computeNormals(geo) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, idx = geo.index.array;
  nor.fill(0);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    nor[a] += nx; nor[a + 1] += ny; nor[a + 2] += nz;
    nor[b] += nx; nor[b + 1] += ny; nor[b + 2] += nz;
    nor[c] += nx; nor[c + 1] += ny; nor[c + 2] += nz;
  }
  for (let i = 0; i < nor.length; i += 3) {
    const l = Math.sqrt(nor[i] * nor[i] + nor[i + 1] * nor[i + 1] + nor[i + 2] * nor[i + 2]);
    if (l > 1e-12) { nor[i] /= l; nor[i + 1] /= l; nor[i + 2] /= l; }
    else { nor[i] = 0; nor[i + 1] = 1; nor[i + 2] = 0; }
  }
  geo.attributes.normal.needsUpdate = true;
}

// The solver and the wet/dry rules, exposed so the headless checks can run without a GPU.
export const physics = { substep, sampleWind, collide, computeNormals, SUBSTEP, MAX_SUBSTEPS, CLOTH_SPEED };

register('cloth', async (progress) => {
  progress(0.15, 'Weaving the laundry');
  cloth.init();
  progress(1, 'Hanging the washing');
});
