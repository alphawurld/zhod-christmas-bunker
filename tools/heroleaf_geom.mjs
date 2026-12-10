// tools/heroleaf_geom.mjs — checks the hero leaf's shape and the macro framing in Node, with no browser.
//   node --import ./tools/node-three.mjs tools/heroleaf_geom.mjs
import * as THREE from 'three';
import { GEOM, buildBladeGeometry } from '../bunker/js/heroleaf.js';
import { lakeDist } from '../bunker/js/heightfield.js';
import { PROPS } from '../bunker/js/layout.js';

const { AXIS, NORM, CROWN, VIEW, BASE, AIM, LEAF_LEN, LEAF_HALF, outlineRadius, leafSurface } = GEOM;
const DEG = Math.PI / 180;

// ---- the blade's outline -------------------------------------------------------------------------------------------
let area = 0, minx = 9, maxx = -9, miny = 9, maxy = -9, rmin = 9, rmax = 0;
const N = 720;
for (let i = 0; i < N; i++) {
  const th = (i / N) * Math.PI * 2;
  const R = outlineRadius(th) * LEAF_LEN;
  const x = Math.cos(th) * R, y = Math.sin(th) * R;
  area += 0.5 * x * (Math.sin(th + Math.PI / N) * R - Math.sin(th - Math.PI / N) * R);
  minx = Math.min(minx, x); maxx = Math.max(maxx, x);
  miny = Math.min(miny, y); maxy = Math.max(maxy, y);
  rmin = Math.min(rmin, R); rmax = Math.max(rmax, R);
}
console.log('blade: length', (maxx - minx).toFixed(3), 'm  width', (maxy - miny).toFixed(3), 'm  area', Math.abs(area).toFixed(4), 'm^2');
console.log('       x from', minx.toFixed(3), 'to', maxx.toFixed(3), '  y from', miny.toFixed(3), 'to', maxy.toFixed(3));

// the curl and the droop of the surface
const mid = leafSurface(LEAF_LEN * 0.5, 0, new THREE.Vector3());
const edge = leafSurface(LEAF_LEN * 0.5, LEAF_HALF, new THREE.Vector3());
const tip = leafSurface(LEAF_LEN, 0, new THREE.Vector3());
console.log('surface: the midrib at the middle z =', mid.z.toFixed(3), ' the edge z =', edge.z.toFixed(3),
  ' the tip z =', tip.z.toFixed(3), ' (the tip is', (mid.z - tip.z).toFixed(3), 'm lower)');

// ---- the macro framing ---------------------------------------------------------------------------------------------
for (const dist of [0.74, 0.50]) {
  const cam = AIM.clone().addScaledVector(VIEW, -dist);
  const target = AIM.clone().add(new THREE.Vector3(0, -0.030, 0)).addScaledVector(AXIS, 0.10 * LEAF_LEN);
  const camera = new THREE.PerspectiveCamera(24, 16 / 9, 0.05, 100);
  camera.position.copy(cam);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const project = (p) => { const v = p.clone().project(camera); return [ +v.x.toFixed(3), +v.y.toFixed(3) ]; };
  const bladePoint = (x, y) => { const s = leafSurface(x, y, new THREE.Vector3()); return BASE.clone().addScaledVector(AXIS, x).addScaledVector(CROWN, 0); };
  const world = (x, y) => {
    const s = leafSurface(x, y, new THREE.Vector3());
    // the local frame: x along AXIS, y along CROWN, z along NORM
    return BASE.clone().addScaledVector(AXIS, s.x).addScaledVector(CROWN, s.y).addScaledVector(NORM, s.z);
  };
  const base = world(0, 0), tipW = world(LEAF_LEN, 0);
  const lobe = world(LEAF_LEN * 0.45, LEAF_HALF * 0.8);
  const ray = tipW.clone().sub(cam).normalize();
  const ground = BASE.y - 2.2;
  const tGround = (cam.y - ground) / Math.max(1e-6, -ray.y);
  const hit = cam.clone().addScaledVector(ray, tGround);
  console.log('\nshot at', dist, 'm: camera', cam.toArray().map((v) => +v.toFixed(2)).join(', '),
    ' height above the lawn', (cam.y - 2.2).toFixed(2), 'm');
  console.log('  ndc  base', project(base), ' tip', project(tipW), ' lobe', project(lobe));
  console.log('  the ray through the tip meets y=0 at', hit.toArray().map((v) => +v.toFixed(1)).join(', '),
    ' lakeDist', lakeDist(hit.x, hit.z).toFixed(1), 'm  (negative is water)');
  console.log('  the angle of depression', (-Math.atan2(ray.y, Math.hypot(ray.x, ray.z)) / DEG).toFixed(1), 'deg');
}

// the angle at which the camera sees the face of the blade
const camDir = AIM.clone().addScaledVector(VIEW, -0.62).sub(AIM).normalize();
const n = NORM;
const grazing = Math.acos(Math.max(-1, Math.min(1, camDir.dot(n)))) / DEG;
const g = buildBladeGeometry();
const nrm = g.getAttribute('normal');
let sum = new THREE.Vector3();
for (let i = 0; i < nrm.count; i++) sum.add(new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i)));
sum.divideScalar(nrm.count).normalize();
console.log('the average normal of the blade', sum.toArray().map((v) => +v.toFixed(3)).join(','), ' NORM', NORM.toArray().map((v) => +v.toFixed(3)).join(','), ' dot', sum.dot(NORM).toFixed(3));
console.log('the blade axis is', (Math.atan2(AXIS.y, Math.hypot(AXIS.x, AXIS.z)) / DEG).toFixed(1),
  'deg below horizontal, at azimuth', (Math.atan2(AXIS.x, AXIS.z) / DEG).toFixed(1), 'deg from south');
