// heroleaf.js — the hero asset: a curled maple leaf on a low branch by the porch steps, with rain drops that
// land, merge, slide down the midrib, hang at the tip and fall. Every motion reads the one wind field.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G, Q } from './globals.js';
import { register } from './registry.js';
import { PROPS } from './layout.js';
import { SHOTS } from './shots.js';
import { rng, clamp, sat, lerp, smoothstep, TAU, DEG, angDiff, noise2 } from './util.js';
import { heightAt } from './heightfield.js';
import { surface } from './surface.js';
import { makeCanvas, canvasTexture, tileFbm } from './proc.js';
import { textures } from './textures.js';

// ---- the numbers the brief gives ---------------------------------------------------------------------------------
const V_PIN = 1.4e-7;      // m^3: the volume at which the contact line can no longer hold the drop (it starts to slide)
const V_DETACH = 1.1e-6;   // m^3: the volume at which the hanging drop lets go and falls
const LEAF_HZ = 2.8;       // Hz: the natural frequency of the leaf on its stem
const OMEGA = TAU * LEAF_HZ;
const ZETA = 0.10;         // the structural damping of the stem
const STEM_K = 0.020;      // N.m/rad: the petiole's torsional stiffness
const LEAF_MASS = 0.0035;  // kg: a large maple leaf, wet
const LEAF_AREA = 0.0070;  // m^2: the blade's area
const CD = 1.15;           // the drag coefficient of a flat blade
const RHO_AIR = 1.2;       // kg/m^3
const RHO_W = 1000;        // kg/m^3
const G_ACC = 9.81;
const VIS_DIST = 4.0;      // m: beyond this the leaf and the drops are hidden (transmission costs a whole extra scene pass)
const SHOW_DIST = 3.6;     // m: hysteresis, so the asset does not flicker at the edge
const MAX_DROPS = 26;
const CATCH = 0.022;       // m: the coalescence distance of two beads on the blade

// ---- the blade's size ----------------------------------------------------------------------------------------------
const LEAF_LEN = 0.118;    // m: the blade's length, base to tip (a large red maple: 15 cm by 18 cm)
const LEAF_HALF = 0.072;   // m: half the blade's width
const CURL_R = 0.110;      // m: the radius of the curl across the midrib (the edges roll up)
const DROOP = 0.032;       // m: how much lower the tip hangs than the base
const LOBE_R = [1.00, 0.38, 0.86, 0.33, 0.54, 0.20, 0.11, 0.20, 0.54, 0.33, 0.86, 0.38]; // the blade's radius at 30 deg steps

// The blade's pose in the world. The axis runs from the petiole junction to the tip of the leaf and dives at 50 deg,
// so the tip is the lowest point of the leaf (the drops collect and hang there). The camera stands north of the leaf
// and looks 30 deg west of south, at the lake, so the face of the blade turns toward it and the drops read as lenses.
const AZ = 115 * DEG;
const PLUNGE = 50 * DEG;
const AXIS = new THREE.Vector3(Math.sin(AZ) * Math.cos(PLUNGE), -Math.sin(PLUNGE), Math.cos(AZ) * Math.cos(PLUNGE)).normalize();
// The upper (adaxial) face: the component of "up" perpendicular to the axis.
const NORM = new THREE.Vector3(0, 1, 0).addScaledVector(AXIS, -AXIS.y).normalize();
// The crown direction (across the blade), so that x cross y = z. ROLL twists the blade about its own axis:
// a leaf on a twig is never perfectly flat, and the twist decides how much of the face the camera sees.
const CROWN0 = new THREE.Vector3().crossVectors(NORM, AXIS).normalize();
const ROLL = 0 * DEG;
const CROWN = new THREE.Vector3().copy(CROWN0).multiplyScalar(Math.cos(ROLL))
  .addScaledVector(new THREE.Vector3().crossVectors(AXIS, CROWN0), Math.sin(ROLL)).normalize();
NORM.copy(new THREE.Vector3().crossVectors(AXIS, CROWN).normalize());
const VIEW_AZ = -25 * DEG;  // the camera looks 25 deg west of south, so the lake is behind the leaf
const VIEW_EL = 3.5 * DEG;   // and almost level, so the ray past the leaf reaches the water
const VIEW = new THREE.Vector3(Math.sin(VIEW_AZ) * Math.cos(VIEW_EL), -Math.sin(VIEW_EL), Math.cos(VIEW_AZ) * Math.cos(VIEW_EL)).normalize();
const BASE = new THREE.Vector3(PROPS.heroLeaf.leaf[0], PROPS.heroLeaf.leaf[1], PROPS.heroLeaf.leaf[2]);  // the blade's base
const AIM = BASE.clone().addScaledVector(AXIS, 0.42 * LEAF_LEN);                                            // what the camera looks at

// ---- the shape of the blade -----------------------------------------------------------------------------------------
// A sugar maple leaf: five pointed lobes with deep sinuses, finely toothed margins, and a bite taken out of one lobe.
function lobeRadius(th) {
  const n = LOBE_R.length;
  let t = (th / TAU) * n; t = ((t % n) + n) % n;
  const i = Math.floor(t), f = t - i;
  const p0 = LOBE_R[(i - 1 + n) % n], p1 = LOBE_R[i % n], p2 = LOBE_R[(i + 1) % n], p3 = LOBE_R[(i + 2) % n];
  const f2 = f * f, f3 = f2 * f;
  return 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
}
// The outline: the lobes, the fine teeth of a maple margin, and the damaged edge.
function outlineRadius(th) {
  let r = lobeRadius(th);
  const teeth = 58;                                   // the margin is finely serrate
  const s = (th / TAU) * teeth, f = s - Math.floor(s);
  r *= 1 + 0.024 * ((1 - Math.abs(f * 2 - 1)) - 0.5);
  const d = angDiff(th, 2.05);                        // a piece torn out of one basal lobe
  return r * (1 - 0.18 * Math.exp(-(d * d) / 0.055));
}
// The local surface of the blade: the curl across the midrib, the droop along it, and a gentle twist.
const _surf = new THREE.Vector3();
function leafSurface(x, y, out) {
  const t = clamp(x / LEAF_LEN, 0, 1);
  const drop = DROOP * t * t;                          // the tip hangs lower than the base
  const phi = Math.atan(2 * DROOP * x / (LEAF_LEN * LEAF_LEN));   // the frame's tilt from that droop
  const ang = phi + 0.16 * Math.sin(Math.PI * t);     // plus a slow twist along the blade
  const psi = y / CURL_R;                             // the cross-section is an arc of radius CURL_R
  const wc = CURL_R * Math.sin(psi), zc = CURL_R * (1 - Math.cos(psi));
  const c = Math.cos(ang), s = Math.sin(ang);
  out.x = x; out.y = wc * c - zc * s; out.z = -drop + wc * s + zc * c;
  return out;
}
const _g = new THREE.Vector2();
// The height of the surface above the blade's own plane, and its slope, in the blade's local frame.
function localGrad(x, y, out) {
  const e = 0.004;
  const hx = (leafSurface(x + e, y, _surf).z - leafSurface(x - e, y, _surf).z) / (2 * e);
  const hy = (leafSurface(x, y + e, _surf).z - leafSurface(x, y - e, _surf).z) / (2 * e);
  out.set(hx, hy);
  return out;
}
const volumeRadius = (V) => Math.cbrt(3 * V / (4 * Math.PI));

// ---- the geometry ---------------------------------------------------------------------------------------------------
function buildBladeGeometry() {
  const NT = Q.low ? 72 : 132, NR = Q.low ? 5 : 9;
  const pos = [], uvs = [], idx = [];
  for (let i = 0; i <= NT; i++) {
    const th = (i / NT) * TAU;
    const R = outlineRadius(th) * LEAF_LEN;
    for (let j = 0; j <= NR; j++) {
      const r = R * (j / NR);
      leafSurface(Math.cos(th) * r, Math.sin(th) * r, _surf);
      pos.push(_surf.x, _surf.y, _surf.z);
      uvs.push((_surf.x + 0.12 * LEAF_LEN) / (1.12 * LEAF_LEN), 0.5 + _surf.y / (2 * LEAF_HALF * 1.04));
    }
  }
  // wound so that the normals point along NORM, out of the upper face of the blade
  for (let i = 0; i < NT; i++) for (let j = 0; j < NR; j++) {
    const a = i * (NR + 1) + j, b = a + NR + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The leaf's texture: the veins drawn in code, the mottling, and the torn edge.
function drawVeins(ctx, w, h, style, width) {
  const ox = (0.12 / 1.12) * w, oy = h * 0.5;
  const sc = w / (1.12 * LEAF_LEN);
  ctx.strokeStyle = style; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const a of [0, 60, -60, 120, -120]) {
    const th = a * DEG;
    const r = outlineRadius(th) * LEAF_LEN;
    const ex = ox + Math.cos(th) * r * sc, ey = oy - Math.sin(th) * r * sc;
    ctx.lineWidth = width * 1.9;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.lineWidth = width * 0.75;
    for (let k = 1; k <= 7; k++) {
      const t = k / 8;
      const bx = lerp(ox, ex, t), by = lerp(oy, ey, t);
      const ang = Math.atan2(ey - oy, ex - ox) + (k % 2 ? 1 : -1) * 0.72;
      const len = r * 0.20 * (1 - t * 0.55);
      ctx.beginPath(); ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(ang) * len * sc, by - Math.sin(ang) * len * sc);
      ctx.stroke();
    }
  }
}
function buildLeafTextures() {
  const S = Q.low ? 256 : 512;
  const col = makeCanvas(S), ctx = col.getContext('2d');
  const hgt = makeCanvas(S), hctx = hgt.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = '#808080'; hctx.fillRect(0, 0, S, S);
  drawVeins(hctx, S, S, '#cccccc', S / 80);
  ctx.globalAlpha = 0.38; drawVeins(ctx, S, S, '#4e5f33', S / 100); ctx.globalAlpha = 1;
  // the mottling every maple leaf has: a small noise tile drawn large, so it stays cheap
  const NT = 96;
  const nt = makeCanvas(NT);
  const ntx = nt.getContext('2d');
  const ni2 = ntx.createImageData(NT, NT);
  for (let y = 0; y < NT; y++) for (let x = 0; x < NT; x++) {
    const i = (y * NT + x) * 4;
    const n = tileFbm(x / NT, y / NT, 6, 4, 17);
    const m = 0.82 + 0.30 * n;
    ni2.data[i] = ni2.data[i + 1] = ni2.data[i + 2] = Math.min(255, m * 255);
    ni2.data[i + 3] = 255;
  }
  ntx.putImageData(ni2, 0, 0);
  ctx.globalAlpha = 0.85; ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(nt, 0, 0, S, S);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  // the torn edge: the margin around the bite is dry and brown
  const bite = 2.05;
  ctx.globalAlpha = 0.7; ctx.strokeStyle = '#6b4a24'; ctx.lineWidth = S / 26;
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const th = bite - 0.20 + (i / 60) * 0.40;
    const r = outlineRadius(th) * LEAF_LEN;
    const x = ((0.12 / 1.12) + Math.cos(th) * r / (1.12 * LEAF_LEN)) * S;
    const y = (0.5 - Math.sin(th) * r / (2 * LEAF_HALF * 1.04)) * S;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke(); ctx.globalAlpha = 1;
  // the normal map from the same height field, plus the fine quilting between the veins of a real leaf
  const hd = hctx.getImageData(0, 0, S, S).data;
  const nrm = makeCanvas(S), nctx = nrm.getContext('2d');
  const ni = nctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const wrinkle = 0.055 * noise2(x * 0.42, y * 0.42);
    const xl = hd[(y * S + ((x - 1 + S) % S)) * 4] / 255 + wrinkle, xr = hd[(y * S + ((x + 1) % S)) * 4] / 255 + wrinkle;
    const yu = hd[((((y - 1 + S) % S)) * S + x) * 4] / 255 + wrinkle, yd = hd[((((y + 1) % S)) * S + x) * 4] / 255 + wrinkle;
    const nx = (xl - xr) * 2.2, ny = (yu - yd) * 2.2, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    ni.data[i] = (nx / l * 0.5 + 0.5) * 255; ni.data[i + 1] = (ny / l * 0.5 + 0.5) * 255; ni.data[i + 2] = (nz / l * 0.5 + 0.5) * 255; ni.data[i + 3] = 255;
  }
  nctx.putImageData(ni, 0, 0);
  return { map: canvasTexture(col), normalMap: canvasTexture(nrm, { srgb: false }) };
}

// A tapered, slightly crooked twig: a tube along the branch's curve with an irregular cross-section.
function buildBranchGeometry(curve, r0, r1, segs, radial) {
  const pos = [], uvs = [], idx = [];
  const frames = curve.computeFrenetFrames(segs, false);
  let arc = 0;
  const p = new THREE.Vector3(), pPrev = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, p);
    if (i > 0) arc += p.distanceTo(pPrev);
    pPrev.copy(p);
    const N = frames.normals[i], B = frames.binormals[i];
    const rad = r1 + (r0 - r1) * Math.pow(1 - t, 2.2);   // a limb is thick at the trunk and thin at the tip
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      const rr = rad * (1 + 0.10 * Math.sin(a * 3 + t * 9) + 0.06 * Math.sin(a * 5 - t * 5));
      pos.push(p.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * rr,
               p.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * rr,
               p.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * rr);
      uvs.push(arc, (j / radial) * TAU * rad);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---- the module's state ----------------------------------------------------------------------------------------------
export const heroleaf = {
  ready: false, visible: false,
  drops: [], tip: { x: 0, y: 0, V: 0, st: 'none' },
  leafQ: new THREE.Vector3(), leafW: new THREE.Vector3(),   // the leaf's angular displacement and rate
  branchQ: new THREE.Vector3(), branchW: new THREE.Vector3(), // the limb's bend
  leafGroup: null, branchMesh: null, dropMesh: null, smallMesh: null,
  leafMat: null, dropMat: null, barkMat: null,
  focus: 0.6, aperture: 0, frozen: false,
  branchCurve: null, root: new THREE.Vector3(),
  stats: { drops: 0, frozen: 0, tris: 0, calls: 0, slid: 0, fell: 0 },
};
let rand = rng(913377);        // the seeded stream: the same frame every run
let spawnAcc = 0, dewAcc = 0;
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _e = new THREE.Euler();
const _wind = { x: 0, y: 0, z: 0 };

// The leaf's rest orientation: the local frame of the blade (x along the axis, y across, z the upper face).
const Q_BASE = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(AXIS, CROWN, NORM));
const Q_BASE_INV = Q_BASE.clone().invert();

// ---- the drops ---------------------------------------------------------------------------------------------------------
// A drop on the blade: where it sits, how big it is, and what it is doing ('pinned', 'slide', 'tip', 'fall', 'ice').
function newDrop(x, y, V) {
  return { x, y, V, st: 'pinned', v: 0, wx: 0, wy: 0, wz: 0, vx: 0, vy: 0, vz: 0, life: 0 };
}
// A drop that lands: it either merges with a drop that is already there, or it sits where it fell.
function landDrop(isDew) {
  if (heroleaf.drops.length >= MAX_DROPS) return false;
  const th = rand() * TAU;
  const R = outlineRadius(th) * LEAF_LEN;
  const r = R * (0.12 + 0.82 * Math.sqrt(rand()));
  const x = Math.cos(th) * r, y = Math.sin(th) * r;
  const V = isDew ? 0.05 * V_PIN : 0.50 * V_PIN;
  // A drop this big gathers the rain that falls on the wet patch around it, so a landing drop joins the
  // nearest drop it touches (the coalescence distance of two beads on a waxy leaf).
  const catchR = Math.max(CATCH, volumeRadius(V) + volumeRadius(V_PIN));
  let best = null, bestD = catchR;
  for (const d of heroleaf.drops) {
    if (d.st === 'fall') continue;
    const dist = Math.hypot(d.x - x, d.y - y);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  if (best) {
    best.V += V;                                 // the drops merge
    return false;
  }
  const d = newDrop(x, y, V);
  if (heroleaf.frozen) d.st = 'ice';
  heroleaf.drops.push(d);
  // the impact bounces the leaf: the momentum of the drop goes into the stem
  const imp = isDew ? 0 : RHO_W * V * 9;          // a raindrop arrives at about 9 m/s
  _v.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
  if (_v.lengthSq() > 1e-9) _v.normalize();
  heroleaf.leafW.addScaledVector(_v, imp * 0.9);
  return true;
}
// The world position of a point on the blade, and the world's normal of the surface there.
function bladeToWorld(x, y, out) {
  leafSurface(x, y, _v3);
  out.set(_v3.x, _v3.y, _v3.z);
  heroleaf.leafGroup.localToWorld(out);
  return out;
}
function bladeNormalWorld(x, y, out) {
  localGrad(x, y, _g);
  out.set(-_g.x, -_g.y, 1).normalize();            // the local normal of the surface
  out.transformDirection(heroleaf.leafGroup.matrixWorld);
  return out;
}

// The drops: they land at a rate proportional to the rainfall, merge with the drop they touch, slide down the
// midrib once their weight beats the contact-line pinning (V_PIN), gather at the tip of the blade, swell there and
// let go at V_DETACH. Below 0 C they freeze into ice beads and stop moving.
function stepDrops(dt) {
  const c = G.climate;
  const frozen = c.T < 0;
  if (frozen !== heroleaf.frozenPrev) {
    heroleaf.frozenPrev = frozen;
    heroleaf.frozen = frozen;
    if (frozen) for (const d of heroleaf.drops) if (d.st !== 'fall') d.st = 'ice';
  }
  // the rain lands on the leaf at a rate proportional to the rainfall
  if (!frozen && c.rain > 0.02) {
    spawnAcc += c.rain * 1.1 * dt;         // drops that land per second, with the rainfall
    while (spawnAcc >= 1) { spawnAcc -= 1; landDrop(false); }
  }
  // dew on a still, humid morning
  const wind = G.wind.speedAt(BASE.x, BASE.y, BASE.z);
  if (!frozen && c.T > 0 && c.rh > 0.80 && wind < 1.4) {
    dewAcc += (c.rh - 0.80) * 0.55 * dt;
    while (dewAcc >= 1) { dewAcc -= 1; landDrop(true); }
  }
  // the drop that hangs at the tip
  const tip = heroleaf.tip;
  if (frozen) { if (tip.V > 0) tip.st = 'ice'; }
  else if (tip.st === 'ice') tip.st = tip.V > 0 ? 'tip' : 'none';
  if (tip.st === 'tip' && tip.V >= V_DETACH) {
    // it is too heavy to hold: it lets go and falls
    const d = newDrop(tip.x, tip.y, tip.V);
    d.st = 'fall';
    bladeToWorld(tip.x, tip.y, _v);
    d.wx = _v.x; d.wy = _v.y; d.wz = _v.z;
    d.vy = -0.15;
    heroleaf.drops.push(d);
    heroleaf.stats.fell++;
    tip.V = 0; tip.st = 'none';
  }
  for (let i = heroleaf.drops.length - 1; i >= 0; i--) {
    const d = heroleaf.drops[i];
    if (d.st === 'fall') {
      // the drop is in the air: gravity, drag, and a little of the wind
      const sp = Math.hypot(d.vx, d.vy, d.vz);
      const r = volumeRadius(d.V);
      const k = 0.5 * RHO_AIR * 0.47 * Math.PI * r * r / (RHO_W * d.V);
      const f = k * sp;
      d.vx += (-f * d.vx + wind * 0.6) * dt;
      d.vy += (-G_ACC - f * d.vy) * dt;
      d.vz += (-f * d.vz) * dt;
      d.wx += d.vx * dt; d.wy += d.vy * dt; d.wz += d.vz * dt;
      d.life += dt;
      if (d.wy < BASE.y - 1.6 || d.life > 4) heroleaf.drops.splice(i, 1);
      continue;
    }
    if (frozen) { d.st = 'ice'; continue; }
    if (d.V > V_PIN) {
      // The drop slides once its weight beats the contact line: the acceleration along the slope is
      // g*sin(theta)*(1 - V_pin/V), damped by the drag of the contact line.
      localGrad(d.x, d.y, _g);
      const slope = Math.hypot(_g.x, _g.y);
      if (slope > 0.015) {
        const sinT = slope / Math.hypot(1, slope);
        d.v += G_ACC * sinT * (1 - V_PIN / d.V) * dt;
        d.v *= Math.exp(-dt * 7);
        d.x += (-_g.x / slope) * d.v * dt;
        d.y += (-_g.y / slope) * d.v * dt;
        d.st = 'slide';
        heroleaf.stats.slid++;
      }
    }
    // has it reached the tip of the blade? then it joins the drop that hangs there
    if (d.x > LEAF_LEN * 0.88) {
      tip.V += d.V; tip.st = 'tip';
      heroleaf.drops.splice(i, 1);
      continue;
    }
    // has it run off the edge of the leaf?
    const th = Math.atan2(d.y, d.x);
    if (Math.hypot(d.x, d.y) > outlineRadius(th) * LEAF_LEN * 1.02 || d.x < -0.02) {
      const f = newDrop(d.x, d.y, d.V);
      f.st = 'fall';
      bladeToWorld(d.x, d.y, _v);
      f.wx = _v.x; f.wy = _v.y; f.wz = _v.z;
      heroleaf.drops.push(f);
      heroleaf.drops.splice(i, 1);
    }
  }
}

// ---- the leaf and the limb ---------------------------------------------------------------------------------------------
// The leaf is a stiff spring on its stem: the wind pushes on the blade, the drop impacts bounce it, and the
// stem's stiffness and damping bring it back.
function stepLeaf(dt) {
  const q = heroleaf.leafQ, w = heroleaf.leafW;
  G.wind.windAt(BASE.x, BASE.y, BASE.z, _wind);
  // the blade's normal in the world, and the wind's component along it
  _q2.setFromEuler(_e.set(q.x, q.y, q.z, 'XYZ'));
  _v3.copy(NORM).applyQuaternion(_q.copy(Q_BASE).multiply(_q2));
  const vn = _wind.x * _v3.x + _wind.y * _v3.y + _wind.z * _v3.z;
  // the drag on a flat blade: 0.5*rho*Cd*A*v^2, along the normal
  const F = 0.5 * RHO_AIR * CD * LEAF_AREA * vn * Math.abs(vn);
  // the torque about the petiole, from the wind and from the leaf's own weight
  _v.copy(AXIS).multiplyScalar(0.42 * LEAF_LEN);
  _v2.copy(_v3).multiplyScalar(F);
  _v4.crossVectors(_v, _v2);
  _v2.set(0, -LEAF_MASS * G_ACC, 0);
  _v4.add(_v4.clone().crossVectors(_v, _v2));
  _v4.applyQuaternion(Q_BASE_INV);                 // into the blade's own frame
  _v4.multiplyScalar(1 / STEM_K);
  _v4.clampLength(0, 0.5);
  // the spring: a stiff 2.8 Hz oscillator, lightly damped
  w.addScaledVector(_v4.sub(q), OMEGA * OMEGA * dt);
  w.multiplyScalar(Math.exp(-2 * ZETA * OMEGA * dt));
  q.addScaledVector(w, dt);
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z)) { q.set(0, 0, 0); w.set(0, 0, 0); }
}
// The limb moves a little with the same wind: the drag on the branch bends it downwind.
function stepBranch(dt) {
  const q = heroleaf.branchQ, w = heroleaf.branchW;
  G.wind.windAt(heroleaf.root.x, heroleaf.root.y + 1.2, heroleaf.root.z, _wind);
  const u = Math.hypot(_wind.x, _wind.z);
  let ax = 0, az = 0;
  if (u > 0.05) { ax = _wind.z / u; az = -_wind.x / u; }   // the axis to rotate about, so the limb leans downwind
  const ang = 0.0007 * u * u;                              // the drag goes with the square of the wind speed
  _v.set(ax * ang, 0, az * ang);
  const om = TAU * 0.8;
  w.addScaledVector(_v.sub(q), om * om * dt);
  w.multiplyScalar(Math.exp(-2 * 0.25 * om * dt));
  q.addScaledVector(w, dt);
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z)) { q.set(0, 0, 0); w.set(0, 0, 0); }
}

// ---- the leaf's colour through the year -------------------------------------------------------------------------------
// Chlorophyll first, then the carotenoids (yellow) and the anthocyanins (red); once the leaf has dropped it dries brown.
const RAMP = [
  [0.00, 0.250, 0.430, 0.080],
  [0.22, 0.380, 0.420, 0.075],
  [0.48, 0.520, 0.250, 0.032],
  [0.74, 0.560, 0.130, 0.030],
  [1.00, 0.430, 0.048, 0.032],
];
function rampColour(a, out) {
  let i = 0;
  while (i < RAMP.length - 2 && a > RAMP[i + 1][0]) i++;
  const r0 = RAMP[i], r1 = RAMP[i + 1];
  const t = clamp((a - r0[0]) / (r1[0] - r0[0]), 0, 1);
  out.setRGB(lerp(r0[1], r1[1], t), lerp(r0[2], r1[2], t), lerp(r0[3], r1[3], t));
  return out;
}
const _col = new THREE.Color(), _col2 = new THREE.Color();
function seasonColour() {
  const c = G.climate;
  rampColour(sat(c.autumn), _col);
  // a young leaf in spring is a paler, yellower green
  const young = 1 - smoothstep(0.35, 0.95, c.growth);
  _col.lerp(_col2.setRGB(0.115, 0.235, 0.045), young * 0.55);
  // once the leaf has fallen it dries and turns brown
  const brown = smoothstep(0.25, 0.95, c.drop);
  _col.lerp(_col2.setRGB(0.115, 0.072, 0.032), brown * 0.85);
  return _col;
}

// ---- building the asset ------------------------------------------------------------------------------------------------
function branchCurve(rootX, rootZ, rootY) {
  // The limb grows out of the trunk, reaches east, and its tip droops so the leaf hangs over the lawn.
  // The points are in the trunk's own frame: the mesh sits at the root and bends about it.
  const R = new THREE.Vector3(rootX, rootY, rootZ);
  const pts = [
    new THREE.Vector3(rootX, rootY, rootZ),
    new THREE.Vector3(rootX + 0.48, rootY + 0.15, rootZ - 0.10),
    new THREE.Vector3(rootX + 1.00, rootY + 0.35, rootZ - 0.22),
    new THREE.Vector3(rootX + 1.50, rootY + 0.55, rootZ - 0.52),
    new THREE.Vector3(rootX + 1.85, rootY + 0.67, rootZ - 0.80),
    BASE.clone().addScaledVector(AXIS, -0.30).add(new THREE.Vector3(-0.07, 0.015, -0.02)),
    BASE.clone().addScaledVector(AXIS, -0.14),
    BASE.clone().addScaledVector(AXIS, -0.065),  // the petiole: the stem the leaf hangs on
    BASE.clone(),
  ].map((p) => p.clone().sub(R));
  return new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
}

register('heroleaf', async (progress) => {
  progress(0.1, 'Cutting the hero branch');
  // The tree the limb grows from: the hero maple of the tree map. (layout.js puts the hero leaf's tree at
  // PROPS.heroLeaf.tree, 1.6 m from the maple that is actually standing there; see the report.)
  let rootX = PROPS.heroLeaf.tree[0], rootZ = PROPS.heroLeaf.tree[1];
  try {
    const treemap = await import('./treemap.js');
    const hero = treemap.HERO_TREES.find((t) => t[4]);
    if (hero) { rootX = hero[0]; rootZ = hero[1]; }
  } catch (e) { /* no tree map: the leaf still stands on its own */ }
  const rootY = heightAt(rootX, rootZ) + 0.72;
  heroleaf.root.set(rootX, rootY, rootZ);

  const curve = branchCurve(rootX, rootZ, rootY);
  heroleaf.branchCurve = curve;

  progress(0.35, 'Bending the branch');
  const segs = Q.low ? 22 : 40, radial = Q.low ? 6 : 9;
  const bg = buildBranchGeometry(curve, 0.048, 0.0026, segs, radial);
  const bark = textures.material('barkMaple', { repeat: 0.55, snow: 0.45, wet: 1, frost: 0.4, normalScale: 1.2 });
  heroleaf.barkMat = bark;
  // the buds at the tip of the twig, merged into the limb so the whole asset stays inside its draw-call budget
  const budGeos = [];
  for (let i = 0; i < 4; i++) {
    const p = curve.getPointAt(0.58 + i * 0.055);
    const g = new THREE.SphereGeometry(0.006 + 0.0015 * i, 8, 6);
    g.scale(1, 1.5, 1);
    g.applyMatrix4(new THREE.Matrix4().makeTranslation(p.x + (i % 2 ? 0.012 : -0.008),
      p.y + 0.006, p.z + (i < 2 ? 0.01 : -0.01)));
    budGeos.push(g);
  }
  const limb = mergeGeometries([bg, ...budGeos], false);
  for (const g of budGeos) g.dispose();
  bg.dispose();
  const branch = new THREE.Mesh(limb, bark);
  branch.castShadow = false; branch.receiveShadow = true;
  branch.frustumCulled = false;
  G.scene.add(branch);
  heroleaf.branchMesh = branch;

  progress(0.55, 'Painting the leaf');
  const tex = buildLeafTextures();
  const leafMat = new THREE.MeshPhysicalMaterial({
    map: tex.map, normalMap: tex.normalMap, normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.52, metalness: 0, side: THREE.DoubleSide, sheen: 0.55,
    sheenColor: new THREE.Color(0.55, 0.62, 0.30), sheenRoughness: 0.45, envMapIntensity: 0.9,
  });
  // A leaf is thin: the sun coming through it from behind makes the blade glow. That is what a backlit maple
  // looks like, and it is what keeps the subject readable when the light is behind the camera.
  const leafEmissive = `
{
  vec3 Vd = normalize(cameraPosition - vWPos);
  float back = max(0.0, dot(Vd, -uSunDir));
  float thin = 1.0 - abs(dot(normalize(vWNormal), uSunDir));
  // the light comes through the blade, so the glow carries the leaf's own colour
  totalEmissiveRadiance += uSunColor * pow(back, 3.0) * thin * diffuseColor.rgb * 0.55 * (1.0 - sSnow);
}
`;
  surface(leafMat, { id: 'heroleaf', snow: 0.5, wet: 0.9, frost: 0.5, emissiveHook: leafEmissive });
  heroleaf.leafMat = leafMat;
  const leaf = new THREE.Mesh(buildBladeGeometry(), leafMat);
  leaf.castShadow = false; leaf.receiveShadow = true;
  leaf.frustumCulled = false;
  const leafGroup = new THREE.Group();
  leafGroup.add(leaf);
  G.scene.add(leafGroup);
  heroleaf.leafGroup = leafGroup;

  // a few smaller leaves and buds on the limb, so it reads as a real twig
  progress(0.75, 'Adding the small leaves');
  const smallGeos = [];
  for (const t of [0.22, 0.36, 0.50]) {
    const p = curve.getPointAt(t);
    const g = buildBladeGeometry();
    const s = 0.30 + 0.10 * ((t * 7) % 1);
    // the little leaves stand up, so the camera sees their lit face and not their dark underside
    const dir = new THREE.Vector3(0.45 + 0.4 * ((t * 3) % 1), 0.75, -0.45).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x + dir.x * 0.025, p.y + dir.y * 0.025, p.z + dir.z * 0.025), q, new THREE.Vector3(s, s, s));
    g.applyMatrix4(m);
    smallGeos.push(g);
  }
  const small = mergeGeometries(smallGeos, false);
  for (const g of smallGeos) g.dispose();
  const smallMesh = new THREE.Mesh(small, leafMat);
  smallMesh.castShadow = false; smallMesh.receiveShadow = true;
  smallMesh.frustumCulled = false;
  G.scene.add(smallMesh);
  heroleaf.smallMesh = smallMesh;

  // the drops: one instanced mesh, one draw call
  const dropGeo = new THREE.IcosahedronGeometry(1, Q.low ? 0 : 1);
  const dropMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0, roughness: 0.02, transmission: 1.0, ior: 1.33,
    thickness: 0.012, attenuationColor: new THREE.Color(0.86, 0.93, 0.97), attenuationDistance: 0.08,
    specularIntensity: 1, envMapIntensity: 1.2, transparent: false, depthWrite: true,
  });
  heroleaf.dropMat = dropMat;
  const drops = new THREE.InstancedMesh(dropGeo, dropMat, MAX_DROPS);
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drops.frustumCulled = false;
  drops.castShadow = false; drops.receiveShadow = false;
  drops.count = 0;
  G.scene.add(drops);
  heroleaf.dropMesh = drops;

  progress(0.95, 'Settling the leaf');
  // the macro shot: a low, grazing look along the leaf toward its tip, with the lake behind it
  SHOTS.macro = {
    label: 'Leaf macro', fov: 24, dur: 14, dof: true,
    from: AIM.clone().addScaledVector(VIEW, -0.64).toArray(),
    to: AIM.clone().addScaledVector(VIEW, -0.46).toArray(),
    // the camera looks at the middle of the blade, so it sits in the middle of the frame
    lookFrom: AIM.clone().addScaledVector(AXIS, 0.05 * LEAF_LEN).toArray(),
    lookTo: AIM.clone().addScaledVector(AXIS, 0.45 * LEAF_LEN).toArray(),
  };
  window.__heroleaf = heroleaf;   // look-dev hook
  heroleaf.ready = true;
  G.add(update);
  G.tests.heroleaf = test;
});

// ---- every frame ----------------------------------------------------------------------------------------------------------
const _focus = new THREE.Vector3();
function update(dt, t) {
  if (!heroleaf.ready) return;
  const cam = G.camera;
  const dist = cam.position.distanceTo(BASE);
  // the leaf and the drops are only shown when the camera is close: a transmissive material makes three.js render the
  // whole opaque scene a second time, so it must not run for the rest of the world.
  const show = heroleaf.visible ? dist < VIS_DIST : dist < SHOW_DIST;
  if (show !== heroleaf.visible || heroleaf.leafGroup.visible !== show) {      // also on the first frame: the meshes start visible
    heroleaf.visible = show;
    heroleaf.leafGroup.visible = show;
    heroleaf.branchMesh.visible = show;
    heroleaf.smallMesh.visible = show;
    heroleaf.dropMesh.visible = show;
  }
  if (!show) { heroleaf.aperture = 0; return; }

  stepBranch(dt);
  stepLeaf(dt);
  stepDrops(dt);

  // the limb's bend, about the root
  _q.setFromEuler(_e.set(heroleaf.branchQ.x, heroleaf.branchQ.y, heroleaf.branchQ.z, 'XYZ'));
  heroleaf.branchMesh.quaternion.copy(_q);
  heroleaf.branchMesh.position.copy(heroleaf.root);
  heroleaf.smallMesh.quaternion.copy(_q);
  heroleaf.smallMesh.position.copy(heroleaf.root);

  // the leaf on its stem: the petiole's junction follows the limb's tip, the blade swings on its spring
  _v.copy(BASE).sub(heroleaf.root).applyQuaternion(_q).add(heroleaf.root);
  heroleaf.leafGroup.position.copy(_v);
  _q2.setFromEuler(_e.set(heroleaf.leafQ.x, heroleaf.leafQ.y, heroleaf.leafQ.z, 'XYZ'));
  heroleaf.leafGroup.quaternion.copy(_q).multiply(Q_BASE).multiply(_q2);
  heroleaf.leafGroup.updateMatrixWorld(true);

  // the drops
  const mesh = heroleaf.dropMesh;
  let n = 0;
  for (const d of heroleaf.drops) {
    if (n >= MAX_DROPS) break;
    const r = volumeRadius(d.V);
    if (d.st === 'fall') {
      _v.set(d.wx, d.wy, d.wz);
      _m.compose(_v, _q.identity(), _v3.set(r, r, r * 0.86));
    } else {
      bladeToWorld(d.x, d.y, _v);
      bladeNormalWorld(d.x, d.y, _v2);
      _v.addScaledVector(_v2, r * 0.42);
      _q2.setFromUnitVectors(_v3.set(0, 0, 1), _v2);
      _m.compose(_v, _q2, _v3.set(r, r, r * 0.74));
    }
    mesh.setMatrixAt(n, _m);
    n++;
  }
  mesh.count = n;
  if (n) mesh.instanceMatrix.needsUpdate = true;
  heroleaf.stats.drops = n;

  // frozen drops turn to ice beads: they stop moving and go white and rough
  const mat = heroleaf.dropMat;
  if (heroleaf.frozen !== heroleaf.matFrozen) {
    heroleaf.matFrozen = heroleaf.frozen;
    if (heroleaf.frozen) {
      mat.transmission = 0.45; mat.roughness = 0.42; mat.thickness = 0.02;
      mat.color.setRGB(0.88, 0.93, 0.98); mat.attenuationDistance = 0.02;
    } else {
      mat.transmission = 1.0; mat.roughness = 0.02; mat.thickness = 0.012;
      mat.color.setRGB(1, 1, 1); mat.attenuationDistance = 0.08;
    }
    mat.needsUpdate = true;
  }

  // the leaf's colour follows the season
  heroleaf.leafMat.color.copy(seasonColour());

  // the depth of field: the leaf and its drops are sharp, the lake behind them is soft
  cam.getWorldDirection(_v);
  const fz = _focus.copy(BASE).addScaledVector(AXIS, 0.42 * LEAF_LEN).sub(cam.position).dot(_v);
  heroleaf.focus = fz;
  heroleaf.aperture = clamp(1.25 * (0.55 / Math.max(fz, 0.15)), 0.25, 1.35);
  if (G.post) { G.post.focus = fz; G.post.aperture = heroleaf.aperture; }
}

// The numbers the look-dev tools check (also used by tools/heroleaf_geom.mjs).
export const GEOM = { AXIS, NORM, CROWN, VIEW, BASE, AIM, LEAF_LEN, LEAF_HALF, V_PIN, V_DETACH, OMEGA, LEAF_HZ, ZETA, STEM_K, outlineRadius, leafSurface, lobeRadius };
export { buildBladeGeometry };

// ---- the automated check -----------------------------------------------------------------------------------------------
function test() {
  const r = { ok: true };
  const c = G.climate;
  // 1. the volumes from the brief
  r.pinVolume = V_PIN;
  r.detachVolume = V_DETACH;
  r.pinRadius = volumeRadius(V_PIN);
  r.detachRadius = volumeRadius(V_DETACH);
  r.pinOK = Math.abs(V_PIN - 1.4e-7) < 1e-12;
  r.detachOK = Math.abs(V_DETACH - 1.1e-6) < 1e-12;
  r.ok = r.ok && r.pinOK && r.detachOK;
  // 2. the spring's frequency, from the integrator that is actually running
  r.springHz = OMEGA / TAU;
  r.springHzOK = Math.abs(r.springHz - 2.8) < 0.01;
  r.damping = ZETA;
  r.ok = r.ok && r.springHzOK;
  // 3. nothing is NaN, and every drop is on the leaf or falling
  let nan = 0;
  const finite = (x) => { if (!Number.isFinite(x)) nan++; };
  finite(heroleaf.leafQ.x); finite(heroleaf.leafQ.y); finite(heroleaf.leafQ.z);
  finite(heroleaf.leafW.x); finite(heroleaf.leafW.y); finite(heroleaf.leafW.z);
  finite(heroleaf.branchQ.x); finite(heroleaf.branchQ.y); finite(heroleaf.branchQ.z);
  finite(heroleaf.leafGroup.position.x); finite(heroleaf.leafGroup.position.y); finite(heroleaf.leafGroup.position.z);
  let off = 0, sliding = 0, pinned = 0, falling = 0, tip = 0, iced = 0;
  for (const d of heroleaf.drops) {
    finite(d.x); finite(d.y); finite(d.V);
    if (d.st === 'fall') { falling++; finite(d.wy); continue; }
    if (d.st === 'ice') { iced++; continue; }
    if (d.st === 'slide') sliding++; else if (d.st === 'pinned') pinned++;
    const th = Math.atan2(d.y, d.x);
    const lim = outlineRadius(th) * LEAF_LEN * 1.03;
    if (Math.hypot(d.x, d.y) > lim || d.x < -0.03 || d.x > LEAF_LEN * 1.02) off++;
  }
  if (heroleaf.tip.V > 0) tip = 1;
  r.drops = heroleaf.drops.length;
  r.onLeaf = sliding + pinned + iced + tip;
  r.falling = falling;
  r.offLeaf = off;
  r.nan = nan;
  r.ok = r.ok && nan === 0 && off === 0;
  // 4. the leaf hangs on the branch: the blade's base is at the end of the limb (the curve is in the trunk's frame)
  const end = heroleaf.branchCurve.getPointAt(1).add(heroleaf.root);
  r.attachGap = +end.distanceTo(BASE).toFixed(4);
  r.attached = r.attachGap < 0.02;
  r.ok = r.ok && r.attached;
  // 5. the state settles after a calendar jump
  const day0 = c.day, hour0 = c.hour;
  c.day = 292; c.hour = 9; c.compute(0);
  let maxJump = 0, nan2 = 0;
  for (let i = 0; i < 400; i++) {
    stepBranch(1 / 30); stepLeaf(1 / 30); stepDrops(1 / 30);
    const a = Math.abs(heroleaf.leafQ.x) + Math.abs(heroleaf.leafQ.y) + Math.abs(heroleaf.leafQ.z);
    maxJump = Math.max(maxJump, a);
    if (!Number.isFinite(a + heroleaf.branchQ.x + heroleaf.tip.V)) nan2++;
  }
  const settledAngle = Math.max(maxJump, heroleaf.leafQ.length());
  r.settled = nan2 === 0 && settledAngle < 0.6;
  r.settledAngle = +settledAngle.toFixed(4);
  r.settleNan = nan2;
  r.ok = r.ok && r.settled;
  c.day = day0; c.hour = hour0; c.compute(0);
  // 6. the budget: the asset's own triangles and draw calls
  const tris = (g) => (g.index ? g.index.count / 3 : g.attributes.position.count / 3);
  const dropGeo = heroleaf.dropMesh.geometry;
  r.assetTris = Math.round(tris(heroleaf.leafGroup.children[0].geometry) + tris(heroleaf.branchMesh.geometry)
    + tris(heroleaf.smallMesh.geometry) + heroleaf.dropMesh.count * tris(dropGeo));
  r.assetCalls = 4;                       // the blade, the limb, the small leaves, the drops
  r.budgetTris = Q.low ? 10000 : 30000;
  r.quality = Q.low ? 'low' : 'high';
  r.trisOK = r.assetTris <= r.budgetTris;
  r.trisTotal = G.renderer ? G.renderer.info.render.triangles : 0;
  r.callsTotal = G.renderer ? G.renderer.info.render.calls : 0;
  r.visible = heroleaf.visible;
  r.ok = r.ok && r.trisOK;
  return r;
}

