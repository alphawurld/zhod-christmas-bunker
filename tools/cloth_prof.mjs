// tools/cloth_prof.mjs — profile the cloth solver: the cost of one frame of physics.
import * as THREE from 'three';
import { G } from '../bunker/js/globals.js';
import { physics, ClothPiece } from '../bunker/js/cloth.js';

let t = 0;
G.wind = {
  angle: 0.9, update() {},
  windAt(x, y, z, out) { const s = 6 + 3 * Math.sin(t * 1.7 + x * 0.4); out.x = Math.cos(0.9) * s; out.y = 0.1 * Math.sin(t * 2); out.z = Math.sin(0.9) * s; return out; },
};

// the same six pieces as the scene: two towels, two shirts, a blanket and the flag
const defs = [
  { nx: 7, ny: 11, w: 0.62, h: 1.0, d: 0.42, pins: [0, 3, 6] },
  { nx: 9, ny: 11, w: 0.70, h: 0.86, d: 0.16, pins: [2, 6] },
  { nx: 11, ny: 10, w: 1.30, h: 1.15, d: 0.55, pins: [1, 5, 10] },
  { nx: 9, ny: 11, w: 0.70, h: 0.86, d: 0.16, pins: [2, 6] },
  { nx: 7, ny: 11, w: 0.62, h: 1.0, d: 0.42, pins: [0, 3, 6] },
  { nx: 12, ny: 8, w: 1.5, h: 0.9, d: 0.19, pins: null },
];
const pieces = [];
for (const d of defs) {
  const p = new ClothPiece({ name: 'p', nx: d.nx, ny: d.ny, density: d.d, tint: [1, 1, 1], region: 'towelA' });
  p.area = d.w * d.h;
  for (let j = 0; j < d.ny; j++) for (let i = 0; i < d.nx; i++) {
    const k = p.index(i, j) * 3;
    p.pos[k] = (i - (d.nx - 1) / 2) * (d.w / (d.nx - 1));
    p.pos[k + 1] = 2.2 - j * (d.h / (d.ny - 1));
    p.pos[k + 2] = 0;
  }
  p.pins = d.pins ? d.pins.map((i) => p.index(i, 0)) : [p.index(0, d.ny >> 1)];
  for (const pi of p.pins) { const k = pi * 3; p.pinPos[k] = p.pos[k]; p.pinPos[k+1] = p.pos[k+1]; p.pinPos[k+2] = p.pos[k+2]; }
  p.floorY = 0;
  p.buildTopology();
  pieces.push(p);
}
let vTotal = 0, iTotal = 0;
for (const p of pieces) { vTotal += p.n; iTotal += p.tri.length; }
const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vTotal * 3), 3));
geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vTotal * 3), 3));
geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vTotal * 3), 3));
geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vTotal * 2), 2));
geo.setIndex(new THREE.BufferAttribute(new Uint32Array(iTotal), 1));
let vo = 0, io = 0;
for (const p of pieces) { p.v0 = vo; for (let i = 0; i < p.tri.length; i++) geo.index.array[io + i] = p.tri[i] + vo; vo += p.n; io += p.tri.length; }

const ctx = { line: null, posts: [], pole: null };
const h = physics.SUBSTEP;
let constraints = 0;
for (const p of pieces) constraints += p.ci.length;

// warm up
for (let s = 0; s < 50; s++) { t += h; for (const p of pieces) physics.sampleWind(p); for (const p of pieces) physics.substep(p, h, ctx); }

// The box this runs on is often oversubscribed by other work, so the CPU time is the honest number.
const cpu = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };
let tWind = 0, tSub = 0, tNorm = 0;
const N = 300;
let c0 = cpu(), a0 = performance.now();
for (let s = 0; s < N; s++) {
  t += h;
  for (const p of pieces) physics.sampleWind(p);
  let b = cpu(); tWind += b - c0; c0 = b;
  for (let k = 0; k < 2; k++) { for (const p of pieces) physics.substep(p, h, ctx); }
  b = cpu(); tSub += b - c0; c0 = b;
  physics.computeNormals(geo);
  b = cpu(); tNorm += b - c0; c0 = b;
}
const wall = (performance.now() - a0) / N;
console.log('particles', vTotal, 'triangles', iTotal / 3, 'constraints', constraints);
console.log('per frame CPU (ms): wind', (tWind / N).toFixed(3), ' substeps(2)', (tSub / N).toFixed(3), ' normals', (tNorm / N).toFixed(3),
  ' total', ((tWind + tSub + tNorm) / N).toFixed(3), ' wall', wall.toFixed(2));
