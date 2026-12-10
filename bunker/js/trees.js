// trees.js — the forest. About ten thousand trees, each an instance of one of thirteen code-built templates, drawn in three levels of
// detail (full mesh, simplified mesh, baked impostor) and moved by the one wind field.
//
// Wind on a tree (the rules the code follows):
//   * A tree is a damped oscillator. Drag on the crown is proportional to u|u| (u = the wind relative to the moving crown), so the
//     equilibrium deflection of the top is bend * h * (u/13)^2, and the crown's own velocity is what damps the motion.
//   * Natural frequency f0 = 0.3 Hz * (18 m / h)^1.2, clamped to 0.32..1.7 Hz (an 18 m spruce: 0.3 Hz). Structural damping ratio 0.09,
//     plus the aerodynamic damping that comes from using the relative wind.
//   * Every point moves by (y/h)^2 of the top's displacement (the shape of a bending cantilever).
//   * Branches and leaves follow the gust field directly in the vertex shader (treegfx.js); nothing sways on a sine wave of its own.
import * as THREE from 'three';
import { G, Q } from './globals.js';
import { register } from './registry.js';
import { atlas, bakeJob } from './atlas.js';
import { SPECIES as SP, SPECIES_IDS, buildTemplate } from './treegeo.js';
import { placeTrees, SPECIES as NAMES } from './treemap.js';
import { heightAt } from './heightfield.js';
import { colliders, addCyl } from './colliders.js';
import { clamp, smoothstep, TAU } from './util.js';
import { TREE, bindAtlas, speciesUniforms, makeWoodMaterial, makeFoliageMaterial, makeFoliagePrepassMaterial, makeDepthMaterial, makeImpostorMaterial, makeBakeMaterial } from './treegfx.js';

const R0 = Q.low ? 20 : 34;        // full-detail trees inside this distance from the camera (m)
const R1 = Q.low ? 50 : 80;        // simplified trees inside this distance; impostors beyond
const BAND0 = 0.02, BAND1 = 0.02;  // the levels of detail meet at a hard edge: a dithered cross-fade shows as dots in a still and sparkles in a pan
const DYN = R1 + 12;               // impostors this close still get their motion from the CPU oscillator
const CAPS = 220;                  // instance capacity of one template for trees drawn into the sun's shadow map only
const CAP_R = 72;                  // shadow casters come no farther than this from the cabin: a low sun would ask for the whole forest
const CAP0 = 200, CAP1 = 420;      // instance capacity of one template at each level
const PRE_ORDER = -50;             // the depth-only twins of the foliage draw before everything else
const ZETA = 0.09;                 // structural damping ratio of a tree
const NS = SPECIES_IDS.length;
const tick = () => new Promise((r) => setTimeout(r, 0));

export const trees = { ready: false, count: 0, map: null, R0, R1, stats: { lod0: 0, lod1: 0, impostors: 0, dynamic: 0, bakes: 0, casters: 0 }, debug: { lod0: true, lod1: true, imp: true } };

let T = null, N = 0;
let scale, cr, sr, baseY, rad, om, bendK, dx, dz, vx, vz, dist, variant, kind, slot, impSlot, dyn, nDyn = 0;
const tpl = [], groups = [], imps = [], bakeMeshes = [], bakeMats = [], owned = [];
const bakeScene = new THREE.Scene(), bakeCam = new THREE.OrthographicCamera(-1, 1, 1, 0, 1, 200);
bakeCam.position.set(0, 0, 100);                 // looks along -z: the picture shows the tree from the side, x to the right
let bakeKey = -1, bakeT = -99, impCon = null, impBroad = null, forceClass = true, seasonJob = null;
const lastPos = new THREE.Vector3(1e9, 0, 0), lastDir = new THREE.Vector3(), camDir = new THREE.Vector3(), lastSun = new THREE.Vector3();
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sphere = new THREE.Sphere(), _w = { x: 0, y: 0, z: 0 };

// A twin that shares the geometry and the instance buffers and draws depth only (see treegfx.js): the colour pass then shades
// each visible pixel of the foliage once instead of once per overlapping card.
function depthTwin(g, material, layer = 0) {
  const pre = new THREE.Mesh(g, material);
  pre.frustumCulled = false; pre.matrixAutoUpdate = false; pre.castShadow = false; pre.receiveShadow = false; pre.renderOrder = PRE_ORDER;      // the depth pre-pass is for the main view
  if (layer) pre.layers.set(layer);
  G.scene.add(pre); owned.push(pre);
  return pre;
}

// One instanced draw of a template. The instance buffers are shared by passes that each want a different share of them: the
// main view draws all of it, the sun's shadow map only the instances that can cast into its box (they are written first),
// and a shadow-only record draws nothing at all outside the shadow pass. onBeforeRender and onBeforeShadow run immediately
// before the draw, so the instance count is set per pass. The meshes are not on layer 1: the lake reflects the forest as cards.
function instanced(src, cap, material, depthMat, preMat, shadowOnly = false) {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(src.index);
  for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
  const attrs = ['iPos', 'iRot', 'iSway'].map((name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; });
  g.instanceCount = 0;
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.customDepthMaterial = depthMat;
  G.scene.add(mesh); owned.push(mesh);
  const rec = { g, mesh, pre: preMat ? depthTwin(g, preMat) : null, attrs, pos: attrs[0].array, rot: attrs[1].array, sway: attrs[2].array, n: 0, nc: 0, cap };
  if (shadowOnly) {
    mesh.onBeforeRender = () => { g.instanceCount = 0; };
    mesh.onBeforeShadow = () => { g.instanceCount = rec.n; };
    mesh.onAfterShadow = () => { g.instanceCount = 0; };
  } else {
    mesh.onBeforeRender = () => { g.instanceCount = rec.n; };
    mesh.onBeforeShadow = () => { g.instanceCount = rec.nc; };
    mesh.onAfterShadow = () => { g.instanceCount = rec.n; };
    if (rec.pre) rec.pre.onBeforeRender = () => { g.instanceCount = rec.n; };
  }
  return rec;
}

function impostorMesh(cap, material, reflMaterial) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const attrs = ['iPos', 'iRot', 'iSway'].map((name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; });
  g.instanceCount = cap;
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.castShadow = false; mesh.receiveShadow = false;
  G.scene.add(mesh); owned.push(mesh);
  // The lake's reflection draws the whole forest as cards (layer 1 only), each behind its own depth-only twin.
  const refl = new THREE.Mesh(g, reflMaterial);
  refl.frustumCulled = false; refl.matrixAutoUpdate = false; refl.castShadow = false; refl.receiveShadow = false; refl.layers.set(1);
  G.scene.add(refl); owned.push(refl);
  return { g, mesh, refl, pre: depthTwin(g, material.userData.pre), rpre: depthTwin(g, reflMaterial.userData.pre, 1), attrs, pos: attrs[0].array, rot: attrs[1].array, sway: attrs[2].array, cap };
}

// Geometry for the impostor bake: the template itself with ONE instance at the origin, calm, of average tint. The instance data must be
// instanced attributes; as ordinary attributes of a single element the other vertices would read undefined memory.
function bakeGeometry(src) {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(src.index);
  for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 0, 1]), 4));
  g.setAttribute('iRot', new THREE.InstancedBufferAttribute(new Float32Array([1, 0, 0, 0.5, 0.5]), 4));
  g.setAttribute('iSway', new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 1, 0]), 4));
  g.instanceCount = 1;
  return g;
}

function build(map) {
  T = map; N = T.n; trees.count = N; trees.map = map;
  const F = () => new Float32Array(N);
  scale = F(); cr = F(); sr = F(); baseY = F(); rad = F(); om = F(); bendK = F(); dx = F(); dz = F(); vx = F(); vz = F(); dist = F();
  variant = new Uint8Array(N); kind = new Uint8Array(N); slot = new Int32Array(N); impSlot = new Int32Array(N); dyn = new Int32Array(N); nDyn = 0;
  const counts = new Int32Array(NS);
  for (let i = 0; i < N; i++) {
    const s = T.sp[i], P = SP[NAMES[s]], h = T.h[i], x = T.x[i], z = T.z[i];
    scale[i] = h / P.H; cr[i] = Math.cos(T.rot[i]); sr[i] = Math.sin(T.rot[i]);
    variant[i] = Math.min(P.variants - 1, Math.floor(T.seed[i] * P.variants));
    counts[s]++;
    // the foot of the tree follows the ground: on a slope the downhill side is carried down, so no root hangs in the air
    const r0 = P.trunkR * h, near = x * x + (z - 8) * (z - 8) < 150 * 150;
    let lo = T.y[i];
    if (near) for (let k = 0; k < 4; k++) lo = Math.min(lo, heightAt(x + Math.cos(k * 1.5708) * r0 * 4, z + Math.sin(k * 1.5708) * r0 * 4));
    baseY[i] = (T.y[i] * 0.55 + lo * 0.45) - 0.07;
    rad[i] = Math.max(0.9, 0.72 * h);
    om[i] = TAU * clamp(0.3 * Math.pow(18 / h, 1.2), 0.32, 1.7);
    bendK[i] = P.bend * h;
  }
  for (let s = 0; s < NS; s++) {
    const id = SPECIES_IDS[s], P = SP[id], su = speciesUniforms(id);
    const woodMat = makeWoodMaterial(id, su), fol3 = makeFoliageMaterial(su, 3), fol2 = makeFoliageMaterial(su, 2);
    const pre3 = makeFoliagePrepassMaterial(su, 3), pre2 = makeFoliagePrepassMaterial(su, 2);
    const dW = makeDepthMaterial(su, false, 3), dF3 = makeDepthMaterial(su, true, 3), dF2 = makeDepthMaterial(su, true, 2);
    const bakeW = makeBakeMaterial(su, true), bakeF = makeBakeMaterial(su, false);
    bakeMats.push(bakeW, bakeF);
    tpl[s] = []; groups[s] = [];
    for (let v = 0; v < P.variants; v++) {
      const a = buildTemplate(id, v, 0), b = buildTemplate(id, v, 1);
      tpl[s][v] = { R: a.R * 1.02, top: a.top * 1.01, H: a.H, wood: a.wood, fol: a.fol, merged: b.merged };
      groups[s][v] = { wood: instanced(a.wood, CAP0, woodMat, dW), fol: instanced(a.fol, CAP0, fol3, dF3, pre3), lod1: instanced(b.merged, CAP1, fol2, dF2, pre2), sh: instanced(b.merged, CAPS, fol2, dF2, null, true) };
      if (v === 0) {
        // the impostor of this species is baked from the first variant, with the tree at the origin, calm, and of average tint
        const bw = new THREE.Mesh(bakeGeometry(a.wood), bakeW), bf = new THREE.Mesh(bakeGeometry(a.fol), bakeF);
        for (const m of [bw, bf]) { m.frustumCulled = false; m.visible = false; bakeScene.add(m); }
        bakeMeshes[s] = [bw, bf];
      }
    }
    const t0 = tpl[s][0];
    imps[s] = impostorMesh(Math.max(1, counts[s]), makeImpostorMaterial(su, s >= 3 ? s - 3 : s, t0.R, t0.top, !!P.conifer, false), makeImpostorMaterial(su, s >= 3 ? s - 3 : s, t0.R, t0.top, !!P.conifer, true));   // layer: conifers 0-2 of the first bake, broadleaves 0-3 of the seasonal one; the second material is the lake's copy, which shows every tree as a card
  }
  // impostors: one static slot per tree
  const fill = new Int32Array(NS);
  for (let i = 0; i < N; i++) {
    const s = T.sp[i], q = fill[s]++ * 4, im = imps[s];
    impSlot[i] = q >> 2;                      // this tree's card in the impostor mesh of its species
    im.pos[q] = T.x[i]; im.pos[q + 1] = baseY[i]; im.pos[q + 2] = T.z[i]; im.pos[q + 3] = scale[i];
    im.rot[q] = cr[i]; im.rot[q + 1] = sr[i]; im.rot[q + 2] = T.seed[i]; im.rot[q + 3] = T.tint[i];
    im.sway[q + 2] = 1;
    if (T.x[i] * T.x[i] + (T.z[i] - 8) * (T.z[i] - 8) < 90 * 90) addCyl(T.x[i], T.z[i], Math.max(0.25, SP[NAMES[s]].trunkR * T.h[i] * 1.4), baseY[i] - 0.5, baseY[i] + 2.5, 'tree');
  }
  for (const im of imps) { im.attrs[0].needsUpdate = true; im.attrs[1].needsUpdate = true; im.attrs[2].needsUpdate = true; }
  forceClass = true;
}

function teardown() {
  for (const m of owned) { G.scene.remove(m); m.geometry.dispose(); m.material.dispose(); if (m.customDepthMaterial) m.customDepthMaterial.dispose(); if (m.material.userData && m.material.userData.pre) m.material.userData.pre.dispose(); }
  // the bake meshes must leave the bake scene: the last species drawn stays visible, and its material stays in the last bake mode,
  // so a stale shrub would be painted into every layer of the next bake
  for (const pair of bakeMeshes) for (const m of pair) { bakeScene.remove(m); m.geometry.dispose(); m.material.dispose(); }
  owned.length = 0; groups.length = 0; imps.length = 0; tpl.length = 0; bakeMats.length = 0; bakeMeshes.length = 0;
  for (let i = colliders.length - 1; i >= 0; i--) if (colliders[i].tag === 'tree') colliders.splice(i, 1);
  if (seasonJob) { seasonJob.col.dispose(); seasonJob.nor.dispose(); seasonJob = null; }
  if (impCon) { impCon.col.dispose(); impCon.nor.dispose(); impCon = null; }
  if (impBroad) { impBroad.col.dispose(); impBroad.nor.dispose(); impBroad = null; }
}

// Bake the impostor pictures. Layer i of the result is species list[i]: all seven the first time, the four broadleaf species
// afterwards (their look follows the seasons; the conifers' does not).
// A bake is a job that draws and reads back one layer per step. The first bake runs to the end; the seasonal ones do one step
// per frame, so the forest keeps moving while the far trees change with the seasons (a capture finishes the job at once, so
// that a frame never shows half of one season and half of another).
function impostorJob(list) {
  const r = G.renderer, size = Q.low ? 256 : 512;
  const draw = (i) => {
    const s = list[i], t = tpl[s][0];
    for (let q = 0; q < NS; q++) for (const m of bakeMeshes[q]) m.visible = q === s;
    bakeCam.left = -t.R; bakeCam.right = t.R; bakeCam.top = t.top; bakeCam.bottom = 0; bakeCam.updateProjectionMatrix();
    TREE.uTreeCalm.value = 1;                   // the tree in the picture stands still
    r.render(bakeScene, bakeCam);
    TREE.uTreeCalm.value = 0;
  };
  // the bake mode is set when a layer is drawn, not when the job is made: the two jobs are created together and run one after the other
  const mode = (m, o) => bakeJob(r, list.length, size, (i) => { for (const b of bakeMats) b.uniforms.uBakeMode.value = m; draw(i); }, o);
  const log = Q.capture ? 'impostor ' : '';
  return { list, col: mode(0, { srgb: true, aniso: 4, avg: false, log: log + 'colour' }), nor: mode(1, { srgb: false, aniso: 4, avg: false, log: log + 'normals' }) };
}
function useImpostors(job) {
  const all = job.list.length === NS, old = all ? impCon : impBroad;
  if (old) { old.col.dispose(); old.nor.dispose(); }
  if (all) impCon = { col: job.col.texture, nor: job.nor.texture }; else impBroad = { col: job.col.texture, nor: job.nor.texture };
  for (const s of job.list) { for (const u of [imps[s].mesh.material.userData.u, imps[s].refl.material.userData.u]) { u.uImpC.value = job.col.texture; u.uImpN.value = job.nor.texture; } }
  trees.stats.bakes++;
}
function bakeImpostors(all) {
  const job = impostorJob(all ? [0, 1, 2, 3, 4, 5, 6] : [3, 4, 5, 6]);
  while (!job.col.step());
  while (!job.nor.step());
  useImpostors(job);
}
function stepSeasonJob() {
  const job = seasonJob, a = job.col.step(), b = job.nor.step();
  if (a && b) { useImpostors(job); seasonJob = null; bakeT = G.time; }
}

function put(rec, o, i, fade) {
  const a = rec.pos, b = rec.rot, c = rec.sway, q = o * 4;
  a[q] = T.x[i]; a[q + 1] = baseY[i]; a[q + 2] = T.z[i]; a[q + 3] = scale[i];
  b[q] = cr[i]; b[q + 1] = sr[i]; b[q + 2] = T.seed[i]; b[q + 3] = T.tint[i];
  c[q] = dx[i]; c[q + 1] = dz[i]; c[q + 2] = fade; c[q + 3] = 0;
}

// Sort the trees into the three levels of detail for this camera, and fill the instance buffers of the first two.
function classify() {
  const cam = G.camera;
  cam.updateMatrixWorld();
  _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_pm);
  cam.getWorldDirection(camDir);
  lastPos.copy(cam.position); lastDir.copy(camDir);
  const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
  for (let s = 0; s < NS; s++) for (const g of groups[s]) g.wood.n = g.fol.n = g.lod1.n = g.sh.n = 0;
  // The sun's shadow map covers a box of half metres either side of the cabin, seen along the light. A tree can cast into it
  // when the upright strip the tree makes in that view (its trunk axis, widened by the crown) touches the box: the test
  // below, in the two axes of the shadow camera. The trees that can are written to the instance buffers first, so that the
  // shadow pass draws only the first nc instances of each buffer.
  const L = G.sky && G.sky.light, half = L ? L.shadow.camera.right : 0;
  let rx = 1, rz = 0, ux = 0, uy = 1, uz = 0, tx = 0, ty = 0, tz = 0;
  if (L) {
    tx = L.target.position.x; ty = L.target.position.y; tz = L.target.position.z;
    let zx = L.position.x - tx, zy = L.position.y - ty, zz = L.position.z - tz;
    const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;        // from the cabin toward the light
    const rl = Math.hypot(zx, zz) || 1; rx = zz / rl; rz = -zx / rl;             // right = up x z
    ux = zy * rz; uy = zz * rx - zx * rz; uz = -zy * rx;                         // up = z x right
    lastSun.set(zx, zy, zz);
  }
  // from inside the cabin the walls hide the forest: only the windows show it, and a tree beyond the full-detail radius is an impostor there
  const r1 = G.inside ? R0 : R1;
  let n0 = 0, n1 = 0, nImp = 0, nCast = 0; nDyn = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < N; i++) {
      const x = T.x[i], z = T.z[i], h = T.h[i], y = baseY[i] + 0.5 * h, s = T.sp[i], g = groups[s][variant[i]];
      const ex = x - cx, ey = y - cy, ez = z - cz, d = Math.max(0, Math.sqrt(ex * ex + ey * ey + ez * ez) - 0.5 * h);
      const bx = x - tx, by = baseY[i] - ty, bz = z - tz, m = half + 0.42 * h;
      const px = bx * rx + bz * rz, py = bx * ux + by * uy + bz * uz;
      const caster = Math.abs(px) <= m && py + h * uy >= -m && py <= m && bx * bx + bz * bz < (CAP_R + rad[i]) * (CAP_R + rad[i]);
      if ((pass === 0) !== caster) continue;
      dist[i] = d;
      if (caster) nCast++;
      // one level per tree: the band is 2 cm wide, so a tree is drawn by exactly one level
      const f0 = 1 - smoothstep(R0 - BAND0 * 0.5, R0 + BAND0 * 0.5, d);
      let f1 = (1 - f0) * (1 - smoothstep(r1 - BAND1 * 0.5, r1 + BAND1 * 0.5, d));
      // trees near the camera are kept when they are in front of it; far ones are frustum-culled
      const vis = d > 50 ? (_sphere.center.set(x, y, z), _sphere.radius = rad[i], _frustum.intersectsSphere(_sphere)) : ex * camDir.x + ey * camDir.y + ez * camDir.z > -rad[i];
      kind[i] = 0;
      if (f0 > 0 && vis && g.wood.n < CAP0 && trees.debug.lod0) { const o = g.wood.n++; g.fol.n = g.wood.n; put(g.wood, o, i, f0); put(g.fol, o, i, f0); kind[i] = 1; slot[i] = o; n0++; }
      else if (f0 > 0) f1 = Math.max(f1, f0);
      if (kind[i] === 0 && f1 > 0 && vis && g.lod1.n < CAP1 && trees.debug.lod1) { const o = g.lod1.n++; put(g.lod1, o, i, f1); kind[i] = 2; slot[i] = o; n1++; }
      let f2 = 0;
      if (kind[i] === 0) {
        f2 = vis && trees.debug.imp ? 1 : 0;          // the card takes over when the tree is in view and no mesh draws it
        // a tree whose shadow falls on the cabin's clearing but which the camera does not draw as a mesh goes into the shadow map only
        if (caster && g.sh.n < CAPS) { const o = g.sh.n++; put(g.sh, o, i, 1); kind[i] = 4; slot[i] = o; }
      }
      const iq = impSlot[i] * 4;
      imps[s].sway[iq + 2] = f2;                                         // LOD fade of this tree's card
      imps[s].sway[iq + 3] = d < r1 + 12 ? 1 - smoothstep(r1 + 4, r1 + 12, d) : 0;   // share of the motion that comes from the CPU oscillator
      if (f2 > 0) { nImp++; if (kind[i] === 0) kind[i] = 3; }
      if (d < DYN) dyn[nDyn++] = i;
    }
    for (let s = 0; s < NS; s++) for (const g of groups[s]) { g.wood.nc = g.fol.nc = g.wood.n; g.lod1.nc = g.lod1.n; g.sh.nc = g.sh.n; }
  }
  for (let s = 0; s < NS; s++) for (const g of groups[s]) for (const rec of [g.wood, g.fol, g.lod1, g.sh]) {
    rec.g.instanceCount = rec.n; rec.mesh.visible = rec.n > 0; if (rec.pre) rec.pre.visible = rec.n > 0;
    for (const a of rec.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(4, rec.n * 4)); a.needsUpdate = true; }
  }
  for (const im of imps) { im.attrs[2].clearUpdateRanges(); im.attrs[2].needsUpdate = true; }
  trees.stats.lod0 = n0; trees.stats.lod1 = n1; trees.stats.impostors = nImp; trees.stats.dynamic = nDyn; trees.stats.casters = nCast;
}

// The oscillator of every tree near the camera, and the upload of its result.
function sway(dt) {
  const w = G.wind, sub = dt > 0.02 ? 2 : 1, h = dt / sub;
  for (let k = 0; k < nDyn; k++) {
    const i = dyn[k];
    w.windAt(T.x[i], baseY[i] + 0.7 * T.h[i], T.z[i], _w);
    const w0 = om[i], bk = bendK[i];
    let ax = dx[i], az = dz[i], ux = vx[i], uz = vz[i];
    for (let s = 0; s < sub; s++) {
      // drag on the relative wind: the top is pulled toward bk * (u/13)^2 in the direction of u
      const rx = _w.x - ux, rz = _w.z - uz, k2 = bk * Math.hypot(rx, rz) / 169;
      ux += (w0 * w0 * (k2 * rx - ax) - 2 * ZETA * w0 * ux) * h; uz += (w0 * w0 * (k2 * rz - az) - 2 * ZETA * w0 * uz) * h;
      ax += ux * h; az += uz * h;
    }
    if (!(Math.abs(ax) < 60 && Math.abs(az) < 60 && Math.abs(ux) < 200 && Math.abs(uz) < 200)) { ax = az = ux = uz = 0; }   // never NaN
    dx[i] = ax; dz[i] = az; vx[i] = ux; vz[i] = uz;
    const kd = kind[i], o = slot[i] * 4, g = groups[T.sp[i]][variant[i]];
    if (kd === 1) { g.wood.sway[o] = ax; g.wood.sway[o + 1] = az; g.fol.sway[o] = ax; g.fol.sway[o + 1] = az; }
    else if (kd === 2) { g.lod1.sway[o] = ax; g.lod1.sway[o + 1] = az; }
    else if (kd === 4) { g.sh.sway[o] = ax; g.sh.sway[o + 1] = az; }
    const a = imps[T.sp[i]].sway, q = impSlot[i] * 4;        // every tree's card moves too: the lake reflects the cards, not the meshes
    a[q] = ax; a[q + 1] = az;
  }
  for (let s = 0; s < NS; s++) {
    for (const g of groups[s]) for (const rec of [g.wood, g.fol, g.lod1, g.sh]) if (rec.n) { const a = rec.attrs[2]; a.clearUpdateRanges(); a.addUpdateRange(0, rec.n * 4); a.needsUpdate = true; }
    const a = imps[s].attrs[2]; a.clearUpdateRanges(); a.needsUpdate = true;
  }
}

const seasonKey = (c) => Math.round(c.leaf * 14) + Math.round(c.autumn * 14) * 16 + Math.round(c.blossom * 6) * 256 + Math.round((1 - smoothstep(0.35, 0.95, c.growth)) * 6) * 1024;

function update(dt) {
  const c = G.climate, cam = G.camera;
  // the season, for the shaders: leaf, autumn, blossom, share of young leaves; then cold, new growth, snow load
  TREE.uSeasonT.value.set(c.leaf, c.autumn, c.blossom, 1 - smoothstep(0.35, 0.95, c.growth));
  TREE.uSeasonT2.value.set(clamp((4 - c.T) / 16), c.growth * (1 - smoothstep(150, 205, c.day)), clamp(c.snow / 18) * clamp((2 - c.T) / 4), 0);
  // the impostors of the broadleaf species follow the seasons: re-bake when the quantized season state changes
  const key = seasonKey(c);
  if (key !== bakeKey && !seasonJob && (Q.capture || G.time - bakeT > 0.15)) {
    bakeKey = key; seasonJob = impostorJob([3, 4, 5, 6]);
    if (Q.capture) while (seasonJob) stepSeasonJob();
  } else if (seasonJob) stepSeasonJob();
  cam.getWorldDirection(camDir);
  // which trees cast into the sun's shadow map depends on where the light comes from: sort again when it has turned half a degree
  const L = G.sky && G.sky.light;
  if (L) {
    _w.x = L.position.x - L.target.position.x; _w.y = L.position.y - L.target.position.y; _w.z = L.position.z - L.target.position.z;
    const l = Math.hypot(_w.x, _w.y, _w.z) || 1;
    if ((_w.x * lastSun.x + _w.y * lastSun.y + _w.z * lastSun.z) / l < 0.99996) forceClass = true;
  }
  if (forceClass || cam.position.distanceToSquared(lastPos) > 0.36 || camDir.dot(lastDir) < 0.9997) { forceClass = false; classify(); }
  sway(dt);
}

// Look-dev: replace the forest with a short list of trees [{ sp, x, z, h, seed, tint, rot }].
trees.setTrees = (list) => {
  teardown();
  const n = list.length, F = () => new Float32Array(n);
  const m = { n, x: F(), y: F(), z: F(), h: F(), sp: new Uint8Array(n), rot: F(), seed: F(), tint: F(), hero: new Uint8Array(n), trunkR: F() };
  list.forEach((t, i) => { m.x[i] = t.x; m.z[i] = t.z; m.y[i] = heightAt(t.x, t.z); m.h[i] = t.h; m.sp[i] = NAMES.indexOf(t.sp); m.rot[i] = t.rot || 0; m.seed[i] = t.seed === undefined ? 0.5 : t.seed; m.tint[i] = t.tint === undefined ? 0.5 : t.tint; });
  build(m);
  bakeImpostors(true);
  bakeKey = seasonKey(G.climate);
};

// Look-dev: show only some levels of detail, and dump the baked impostor pictures (transparent texels on a checkerboard).
trees.reclassify = () => { forceClass = true; };
trees.dumpImpostors = (which = 'col') => {
  const broad = which.startsWith('broad'), tex = which.endsWith('nor') ? (broad ? impBroad && impBroad.nor : impCon && impCon.nor) : (broad ? impBroad && impBroad.col : impCon && impCon.col); if (!tex) return null;
  const n = tex.image.width, count = tex.image.depth, src = tex.image.data;
  const c = document.createElement('canvas'); c.width = n * count; c.height = n;
  const ctx = c.getContext('2d'), img = ctx.createImageData(n, n);
  for (let l = 0; l < count; l++) {
    const base = l * n * n * 4;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = base + ((n - 1 - y) * n + x) * 4, o = (y * n + x) * 4, a = src[i + 3] / 255, bg = ((x >> 4) + (y >> 4)) & 1 ? 110 : 70;
      img.data[o] = src[i] * a + bg * (1 - a); img.data[o + 1] = src[i + 1] * a + bg * (1 - a); img.data[o + 2] = src[i + 2] * a + bg * (1 - a); img.data[o + 3] = 255;
    }
    ctx.putImageData(img, l * n, 0);
  }
  return c.toDataURL('image/png');
};

register('trees', async (progress) => {
  window.__trees = trees;
  progress(0.05, 'Growing the forest');
  let t0 = performance.now();
  if (!atlas.ready) atlas.build(G.renderer);
  bindAtlas();
  if (Q.capture) console.info('[trees] atlas ' + Math.round(performance.now() - t0) + ' ms');
  await tick();
  progress(0.3, 'Growing the forest');
  t0 = performance.now();
  build(placeTrees());
  if (Q.capture) console.info('[trees] geometry ' + Math.round(performance.now() - t0) + ' ms');
  progress(0.8, 'Painting the far trees');
  await tick();
  t0 = performance.now();
  bakeImpostors(true);
  if (Q.capture) console.info('[trees] impostors ' + Math.round(performance.now() - t0) + ' ms');
  bakeKey = seasonKey(G.climate);
  G.add(update);
  trees.ready = true;

  G.tests.trees = () => {
    let bad = 0, maxSway = 0;
    for (let s = 0; s < NS; s++) {
      for (const g of groups[s]) for (const rec of [g.wood, g.fol, g.lod1]) for (let i = 0; i < rec.n * 4; i++) if (!Number.isFinite(rec.pos[i]) || !Number.isFinite(rec.sway[i]) || !Number.isFinite(rec.rot[i])) bad++;
      for (let i = 0; i < imps[s].cap * 4; i++) if (!Number.isFinite(imps[s].pos[i])) bad++;
    }
    for (let i = 0; i < N; i++) maxSway = Math.max(maxSway, Math.hypot(dx[i], dz[i]));
    const st = trees.stats;
    return { ok: bad === 0 && N > 0, trees: N, lod0: st.lod0, lod1: st.lod1, impostors: st.impostors, dynamic: st.dynamic, bakes: st.bakes, maxSway: +maxSway.toFixed(3), nonFinite: bad,
      calls: G.renderer.info.render.calls, tris: G.renderer.info.render.triangles };
  };
});
