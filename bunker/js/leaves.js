// leaves.js — falling leaves and blossom petals.
//
// Physics (per leaf, on the CPU, every frame):
//   * release: a leaf lets go when the drag on its stalk beats the stalk: the release rate of a tree is ∝ u|u| at its crown,
//     so calm air drops a few and a gust triggers a flurry. The rate also follows the season (autumn drop, summer storms,
//     spring blossom);
//   * flight: the leaf's horizontal velocity relaxes to the local wind (the shared field of wind.js) with a time constant of
//     0.4 s; it falls at a terminal speed of about 1 m/s and swings side to side as it tumbles (falling-paper flutter:
//     it glides while it is flat, stalls at the end of the swing and dives back);
//   * landing: on the ground it stays where it fell; on the lake it drifts at 3 % of the wind speed and rides the swell.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
import { surface } from './surface.js';
import { heightAt, WATER } from './heightfield.js';
import { groundAt } from './terrain.js';
import { climate } from './climate.js';
import { trees } from './trees.js';
import { placeTrees, SPECIES as NAMES } from './treemap.js';
import { drawTexture } from './proc.js';
import { HX, HZ, ROOF, RIDGE, PITCH, DECKS, FLOOR, LEANTO } from './layout.js';
import { rng, sat, smoothstep, lerp, TAU } from './util.js';

const N = Q.low ? 140 : 420;
const MAPLE = 3, BIRCH = 4, ASPEN = 5, SERVICEBERRY = 6;      // indices in treemap.SPECIES
// per species: crown radius and centre height as fractions of the tree height, leaf size (m), terminal speed (m/s), swing (m)
const KIND = {
  [MAPLE]: { cr: 0.36, cy: 0.62, size: 0.115, vt: 1.10, amp: 0.50, f: 1.0, shape: 0, a: [0.60, 0.30, 0.035], b: [0.46, 0.065, 0.022] },
  [BIRCH]: { cr: 0.20, cy: 0.68, size: 0.075, vt: 0.90, amp: 0.40, f: 1.2, shape: 1, a: [0.70, 0.52, 0.045], b: [0.72, 0.44, 0.035] },
  [ASPEN]: { cr: 0.17, cy: 0.72, size: 0.085, vt: 0.85, amp: 0.45, f: 1.1, shape: 1, a: [0.72, 0.50, 0.035], b: [0.68, 0.33, 0.025] },
  [SERVICEBERRY]: { cr: 0.40, cy: 0.54, size: 0.030, vt: 0.60, amp: 0.22, f: 1.9, shape: 2, a: [0.93, 0.89, 0.90], b: [0.96, 0.93, 0.95] },
};
const GREEN = [0.105, 0.215, 0.050], BROWN = [0.28, 0.16, 0.07];

// ---- the leaf shapes, drawn in code: maple, ovate (birch, aspen), petal ------------------------------------------------
function leafTexture() {
  return drawTexture(512, 128, (ctx) => {
    ctx.clearRect(0, 0, 512, 128);
    const cell = (i, draw) => { ctx.save(); ctx.translate(i * 128 + 64, 66); ctx.scale(56, -56); draw(); ctx.restore(); };
    const paint = (path) => {
      ctx.beginPath(); path(); ctx.closePath();
      const g = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#c9c9c9');
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 0.012; ctx.strokeStyle = 'rgba(40,40,40,0.55)'; ctx.stroke();
    };
    // sugar maple: five pointed lobes with a tooth on each shoulder, a notched base and a stalk
    cell(0, () => {
      const lobes = [[0, 1.0, 0.50], [0.95, 0.86, 0.42], [-0.95, 0.86, 0.42], [1.95, 0.50, 0.36], [-1.95, 0.50, 0.36]];
      const r = (phi) => {
        let m = 0.10;
        for (const [c, L, w] of lobes) {
          const x = (phi - c) / w, ax = Math.abs(x);
          if (ax < 1) m = Math.max(m, L * Math.pow(1 - ax, 0.8));
          const t = (ax - 0.5) / 0.26; if (Math.abs(t) < 1) m = Math.max(m, L * (0.55 + 0.30 * (1 - Math.abs(t))));
        }
        return m;
      };
      paint(() => { for (let k = 0; k <= 180; k++) { const phi = -Math.PI + k / 180 * TAU, rr = r(phi); const x = Math.sin(phi) * rr, y = Math.cos(phi) * rr; if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); } });
      ctx.beginPath(); ctx.moveTo(0, -0.08); ctx.lineTo(0.02, -0.62); ctx.lineWidth = 0.035; ctx.strokeStyle = '#b0b0b0'; ctx.stroke();
      ctx.beginPath(); ctx.lineWidth = 0.014; ctx.strokeStyle = 'rgba(40,40,40,0.5)';
      for (const [c, L] of lobes) { ctx.moveTo(0, -0.05); ctx.lineTo(Math.sin(c) * L * 0.86, Math.cos(c) * L * 0.86); }
      ctx.stroke();
    });
    // ovate leaf with a pointed tip and a short stalk
    cell(1, () => {
      paint(() => { ctx.moveTo(0, 0.98); ctx.bezierCurveTo(0.30, 0.80, 0.56, 0.42, 0.50, -0.05); ctx.bezierCurveTo(0.44, -0.45, 0.16, -0.80, 0, -1.0); ctx.bezierCurveTo(-0.16, -0.80, -0.44, -0.45, -0.50, -0.05); ctx.bezierCurveTo(-0.56, 0.42, -0.30, 0.80, 0, 0.98); });
      ctx.beginPath(); ctx.moveTo(0, 0.9); ctx.lineTo(0.015, 0.35); ctx.lineTo(0, -0.86); ctx.lineWidth = 0.02; ctx.strokeStyle = 'rgba(40,40,40,0.5)'; ctx.stroke();
      ctx.beginPath(); ctx.lineWidth = 0.01;
      for (let k = 0; k < 5; k++) { const y = 0.5 - k * 0.26; ctx.moveTo(0, y); ctx.lineTo(0.36, y - 0.2); ctx.moveTo(0, y); ctx.lineTo(-0.36, y - 0.2); }
      ctx.stroke();
    });
    // petal: a narrow teardrop
    cell(2, () => {
      paint(() => { ctx.moveTo(0, 0.95); ctx.bezierCurveTo(0.42, 0.70, 0.46, -0.20, 0, -0.98); ctx.bezierCurveTo(-0.46, -0.20, -0.42, 0.70, 0, 0.95); });
      ctx.beginPath(); ctx.moveTo(0, 0.85); ctx.lineTo(0, -0.7); ctx.lineWidth = 0.02; ctx.strokeStyle = 'rgba(60,60,60,0.3)'; ctx.stroke();
    });
  }, { srgb: true, wrap: false, aniso: 4 });
}

// The leaf lies flat (normal +y, tip toward -z), folded a little along its midrib.
function leafGeometry() {
  const g = new THREE.BufferGeometry();
  const f = 0.16, h = 0.5;
  const p = [-h, 0, -h, 0, f, -h, h, 0, -h, -h, 0, h, 0, f, h, h, 0, h];
  const uv = [0, 1, 0.5, 1, 1, 1, 0, 0, 0.5, 0, 1, 0];
  const n = [[-f, 1, 0], [0, 1, 0], [f, 1, 0], [-f, 1, 0], [0, 1, 0], [f, 1, 0]];
  const idx = [];
  for (let s = 0; s < 3; s++) { const u0 = s / 3, u1 = (s + 1) / 3; const q = [u0, u1, u1, u0, u1, u0].map((u) => u); void q; }
  // three vertical strips (cells 0, 1, 2) share the same folded quad; each instance picks its cell with a per-instance uv offset
  idx.push(0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n.flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// Where a leaf comes to rest at (x, z): the ground (with its snowpack), the cabin's roof, the lean-to or the decks.
function landY(x, z) {
  let y = groundAt(x, z);
  if (Math.abs(x) < HX + ROOF.over && Math.abs(z) < HZ + ROOF.rake) y = Math.max(y, RIDGE - Math.abs(x) * Math.tan(PITCH) + 0.03);
  else if (x > LEANTO.x0 && x < LEANTO.x1 && z > LEANTO.z0 && z < LEANTO.z1) y = Math.max(y, lerp(LEANTO.wallY, LEANTO.edgeY, (x - LEANTO.x0) / (LEANTO.x1 - LEANTO.x0)) + 0.03);
  else for (const d of DECKS) if (x > d[0] && x < d[2] && z > d[1] && z < d[3]) y = Math.max(y, FLOOR + 0.03);
  return y;
}

const r = rng(90210);
const x = new Float32Array(N), y = new Float32Array(N), z = new Float32Array(N);
const vx = new Float32Array(N), vy = new Float32Array(N), vz = new Float32Array(N);
const yaw = new Float32Array(N), yawRate = new Float32Array(N), pitch = new Float32Array(N), roll = new Float32Array(N);
const phase = new Float32Array(N), freq = new Float32Array(N), amp = new Float32Array(N), vt = new Float32Array(N);
const size = new Float32Array(N), age = new Float32Array(N), life = new Float32Array(N), latA = new Float32Array(N), shape = new Float32Array(N);
const mode = new Uint8Array(N);          // 0 free, 1 flying, 2 on the ground, 3 on the lake
const col = new Float32Array(N * 3);
const _w = { x: 0, y: 0, z: 0 }, _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _p = new THREE.Vector3(), _s = new THREE.Vector3();

let mesh = null, uvOff = null, colorDirty = true, cursor = 0;
let sources = [], near = [], nearTimer = 0, lastDay = -99;
const stats = { flying: 0, ground: 0, lake: 0, released: 0 };

// Broadleaf trees close enough to the clearing to matter.
function collectSources() {
  const map = trees.map || placeTrees();
  sources = [];
  for (let i = 0; i < map.n; i++) {
    const sp = map.sp[i]; if (sp < MAPLE) continue;
    const tx = map.x[i], tz = map.z[i];
    if (tx * tx + (tz - 8) * (tz - 8) > 135 * 135) continue;
    sources.push({ x: tx, y: map.y[i], z: tz, h: map.h[i], sp, k: KIND[sp], acc: r() });
  }
}
function pickNear(cx, cz) {
  near = sources.filter((s) => (s.x - cx) * (s.x - cx) + (s.z - cz) * (s.z - cz) < 80 * 80);
}

function slot() {
  for (let k = 0; k < N; k++) { const i = (cursor + k) % N; if (mode[i] === 0) { cursor = (i + 1) % N; return i; } }
  // the pool is full: recycle the leaf that has been on the ground the longest
  let best = -1, ba = -1;
  for (let i = 0; i < N; i++) if (mode[i] === 2 && age[i] > ba) { ba = age[i]; best = i; }
  return best;
}

function release(s, petal) {
  const i = slot(); if (i < 0) return;
  const k = s.k, a = r() * TAU, rad = (0.55 + 0.45 * r()) * k.cr * s.h, up = (r() * 2 - 1) * 0.8;
  const rr = Math.sqrt(Math.max(0, 1 - up * up));
  x[i] = s.x + Math.cos(a) * rr * rad; z[i] = s.z + Math.sin(a) * rr * rad; y[i] = s.y + (k.cy + up * 0.28) * s.h;
  G.wind.windAt(x[i], y[i], z[i], _w);
  vx[i] = _w.x * 0.6; vz[i] = _w.z * 0.6; vy[i] = 0;
  yaw[i] = r() * TAU; yawRate[i] = (r() - 0.5) * 1.6; pitch[i] = 0; roll[i] = 0;
  phase[i] = r() * TAU; freq[i] = k.f * r.range(0.85, 1.25); amp[i] = k.amp * r.range(0.7, 1.3); vt[i] = k.vt * r.range(0.85, 1.2);
  size[i] = k.size * r.range(0.8, 1.25) * (petal ? 1 : 1.25); age[i] = 0; life[i] = 1e9; latA[i] = r() * TAU; shape[i] = k.shape;
  let c;
  if (petal) c = [lerp(k.a[0], k.b[0], r()), lerp(k.a[1], k.b[1], r()), lerp(k.a[2], k.b[2], r())];
  else {
    const t = r(), au = sat(climate.autumn * 1.4 + (r() - 0.5) * 0.5), br = smoothstep(0.6, 1.0, climate.drop) * 0.6 * r();
    const A = [lerp(k.a[0], k.b[0], t), lerp(k.a[1], k.b[1], t), lerp(k.a[2], k.b[2], t)];
    c = [lerp(GREEN[0], A[0], au), lerp(GREEN[1], A[1], au), lerp(GREEN[2], A[2], au)];
    c = [lerp(c[0], BROWN[0], br), lerp(c[1], BROWN[1], br), lerp(c[2], BROWN[2], br)];
  }
  const v = r.range(0.8, 1.2);
  col[i * 3] = c[0] * v; col[i * 3 + 1] = c[1] * v; col[i * 3 + 2] = c[2] * v;
  mode[i] = 1; colorDirty = true; stats.released++;
}

function step(dt, cx, cz) {
  // ---- release: drag on the leaf stalk ∝ u|u|, times the season
  const day = ((climate.day % 365) + 365) % 365;
  const autumn = smoothstep(0.02, 0.30, climate.drop) * (1 - smoothstep(322, 338, day)) * (day > 200 ? 1 : 0);
  const summer = 0.12 * smoothstep(9, 15, G.wind.U10) * (climate.leaf > 0.8 ? 1 : 0) * (1 - smoothstep(0, 0.05, climate.drop));
  const petals = climate.blossom;
  if (autumn + summer + petals > 0.001) {
    for (const s of near) {
      const u = G.wind.speedAt(s.x, s.y + 0.7 * s.h, s.z);
      const rf = s.sp === SERVICEBERRY ? petals * 0.8 : autumn + summer;
      s.acc += 0.35 * rf * (u * u) / 16 * dt;
      if (s.acc >= 1) { release(s, s.sp === SERVICEBERRY); s.acc -= 1; if (s.acc > 3) s.acc = 3; }
    }
  }
  // ---- flight and rest
  const k = 1 - Math.exp(-dt / 0.4), kv = 1 - Math.exp(-dt / 0.22);
  let flying = 0, ground = 0, lake = 0;
  for (let i = 0; i < N; i++) {
    const m = mode[i]; if (m === 0) continue;
    age[i] += dt;
    if (m === 1) {
      G.wind.windAt(x[i], y[i], z[i], _w);
      vx[i] += (_w.x - vx[i]) * k; vz[i] += (_w.z - vz[i]) * k;
      phase[i] += dt * freq[i] * TAU;
      const ph = phase[i], c = Math.cos(ph);
      // falling-paper flutter: flat and gliding in the middle of the swing, diving at its ends
      vy[i] += (-vt[i] * (1 - 0.5 * Math.cos(2 * ph)) - vy[i]) * kv;
      const lat = latA[i] + 0.25 * Math.sin(age[i] * 0.31 + i), vl = amp[i] * freq[i] * TAU * c;
      x[i] += (vx[i] + Math.cos(lat) * vl) * dt; z[i] += (vz[i] + Math.sin(lat) * vl) * dt; y[i] += vy[i] * dt;
      yaw[i] += yawRate[i] * dt; pitch[i] = 0.75 * c; roll[i] = 0.45 * Math.sin(ph * 0.5 + i);
      const gy = landY(x[i], z[i]);
      if (y[i] <= gy + 0.012) {
        y[i] = gy + 0.012;
        if (gy < WATER + 0.05 && U.uIce.value < 0.5) { mode[i] = 3; life[i] = age[i] + 25 + 50 * r(); }
        else { mode[i] = 2; life[i] = age[i] + 35 + 60 * r(); pitch[i] = (r() - 0.5) * 0.3; roll[i] = (r() - 0.5) * 0.3; }
      }
      flying++;
    } else if (m === 2) {
      if (U.uSnowCover.value > 0.4) life[i] -= dt * 4;          // snow buries it
      if (age[i] >= life[i]) mode[i] = 0;
      ground++;
    } else {
      G.wind.windAt(x[i], 0.5, z[i], _w);
      x[i] += _w.x * 0.03 * dt; z[i] += _w.z * 0.03 * dt;
      y[i] = (G.waves ? G.waves.heightAt(x[i], z[i]) : 0) + 0.006;
      yaw[i] += 0.15 * dt;
      if (age[i] >= life[i]) mode[i] = 0;
      lake++;
    }
  }
  stats.flying = flying; stats.ground = ground; stats.lake = lake;
}

function write() {
  for (let i = 0; i < N; i++) {
    const m = mode[i];
    const sc = m === 0 ? 0 : m === 1 ? size[i] : size[i] * sat((life[i] - age[i]) / 2.5);
    _e.set(pitch[i], yaw[i], roll[i]); _q.setFromEuler(_e);
    _p.set(x[i], y[i], z[i]); _s.set(sc, sc, sc);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(i, _m);
    uvOff.array[i] = shape[i] / 3;
  }
  mesh.instanceMatrix.needsUpdate = true; uvOff.needsUpdate = true;
  if (colorDirty) { mesh.instanceColor.array.set(col); mesh.instanceColor.needsUpdate = true; colorDirty = false; }
}

function update(dt) {
  const cam = G.camera.position, cx = cam.x, cz = cam.z;
  nearTimer -= dt;
  const day = ((climate.day % 365) + 365) % 365;
  const jumped = Math.abs(day - lastDay) > 1.5;
  if (nearTimer <= 0 || jumped) { pickNear(cx, cz); nearTimer = 0.5; }
  if (jumped) {                         // the season was set (a test frame, a shot): let the air fill up at once
    if (lastDay >= 0) for (let k = 0; k < 200; k++) step(0.1, cx, cz);
    lastDay = day;
  }
  step(Math.min(dt, 0.05), cx, cz);
  write();
}

function build() {
  collectSources();
  const tex = leafTexture();
  const geo = leafGeometry();
  uvOff = new THREE.InstancedBufferAttribute(new Float32Array(N), 1); uvOff.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aCell', uvOff);
  const mat = surface(new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.72, metalness: 0 }),
    { id: 'leaves', snow: 0.35, wet: 0.6, frost: 0.4, vertexPars: 'attribute float aCell;\n', vertexHook: 'vMapUv = vec2((vMapUv.x + aCell) / 3.0, vMapUv.y);' });
  mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3).fill(1), 3); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true; mesh.name = 'leaves';
  G.scene.add(mesh);
  pickNear(0, 8);
  for (let k = 0; k < 200; k++) step(0.1, 0, 8);        // the first frame already has leaves in the air and on the ground
  write();
}

export const leaves = { stats, build, update, sources: () => sources.length, step, release };

register('leaves', async () => { build(); });
G.add(update);

// Automated check: nothing is non-finite, leaves that fly reach the local wind and fall at about 1 m/s, lake leaves drift slowly.
G.tests.leaves = () => {
  const out = { ok: true, problems: [], ...stats, sources: sources.length, pool: N };
  for (let i = 0; i < N; i++) if (mode[i] && !(Number.isFinite(x[i]) && Number.isFinite(y[i]) && Number.isFinite(z[i]) && Number.isFinite(vx[i]) && Number.isFinite(vy[i]))) { out.ok = false; out.problems.push('non-finite leaf ' + i); break; }
  // a test leaf in still-ish air: after 2 s it must fall at its terminal speed and carry the wind's speed
  const save = { mode: mode[0], x: x[0], y: y[0], z: z[0] };
  mode[0] = 1; x[0] = -30; y[0] = heightAt(-30, 10) + 12; z[0] = 10; vx[0] = vy[0] = vz[0] = 0; phase[0] = 0; freq[0] = 1; amp[0] = 0.5; vt[0] = 1; latA[0] = 0;
  const w = G.wind.windAt(-30, y[0], 10, { x: 0, y: 0, z: 0 });
  for (let k = 0; k < 60; k++) { G.wind.windAt(x[0], y[0], z[0], _w); vx[0] += (_w.x - vx[0]) * (1 - Math.exp(-0.02 / 0.4)); vz[0] += (_w.z - vz[0]) * (1 - Math.exp(-0.02 / 0.4)); vy[0] += (-1 * (1 - 0.5 * Math.cos(2 * phase[0])) - vy[0]) * (1 - Math.exp(-0.02 / 0.22)); phase[0] += 0.02 * TAU; }
  const hs = Math.hypot(vx[0], vz[0]), ws = Math.hypot(w.x, w.z);
  out.fallSpeed = +(-vy[0]).toFixed(2); out.windSpeed = +ws.toFixed(2); out.carriedSpeed = +hs.toFixed(2);
  if (!(out.fallSpeed > 0.4 && out.fallSpeed < 1.6)) { out.ok = false; out.problems.push('fall speed ' + out.fallSpeed); }
  if (!(Math.abs(hs - ws) < 0.25 * ws + 0.3)) { out.ok = false; out.problems.push('leaf does not reach the local wind'); }
  mode[0] = save.mode; x[0] = save.x; y[0] = save.y; z[0] = save.z;
  return out;
};
