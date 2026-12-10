// tools/cabin_build.mjs — build the whole cabin in node (no browser): it catches any runtime error in the build,
// counts the draw calls and the triangles, and runs the automated check without a GPU.
import * as THREE from 'three';
import { G, U, Q } from '../bunker/js/globals.js';
import { textures } from '../bunker/js/textures.js';
import { inits } from '../bunker/js/registry.js';

// stub the scan materials (they need a GPU to be recoloured) and the world
textures.material = (name, opts = {}) => {
  const m = new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.8, metalness: 0 });
  m.name = 'stub:' + name;
  if (opts.indoor) m.userData.indoor = true;
  return m;
};
G.scene = new THREE.Scene();
G.camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 1000);
G.renderer = { info: { render: { calls: 0, triangles: 0 } }, capabilities: { getMaxAnisotropy: () => 1 } };
G.climate = { snow: 26, icicles: 0.5, icicleDrip: 0.2, frost: 0.3, wet: 0, hour: 12, dT: 0 };
G.sky = { elev: 18, night: 0 };
if (process.env.CABIN_LOW) Q.low = true;      // build the phone version to check its budget

const t0 = Date.now();
await import('../bunker/js/cabin.js');
const init = inits.find((i) => i.name === 'cabin');
if (!init) { console.log('FAILED: the cabin did not register'); process.exit(1); }
try {
  await init.fn(() => {});
} catch (e) {
  console.log('FAILED while building:', e && e.stack ? e.stack.split('\n').slice(0, 6).join('\n') : e);
  process.exit(1);
}
const ms = Date.now() - t0;

// count what the module put in the scene
let draws = 0, tris = 0, verts = 0;
const names = [];
G.scene.traverse((o) => {
  if (!o.isMesh && !o.isInstancedMesh) return;
  draws += Array.isArray(o.material) ? o.material.length : 1;
  const g = o.geometry;
  const n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
  tris += (n / 3) * (o.isInstancedMesh ? o.count : 1);
  verts += g.attributes.position ? g.attributes.position.count : 0;
  names.push(o.name + (o.isInstancedMesh ? ' x' + o.count : ''));
});
console.log('built in ' + ms + ' ms');
console.log('meshes: ' + names.length + ', draw calls: ' + draws + ', triangles: ' + Math.round(tris) + ', vertices: ' + verts);
console.log(names.join('\n  '));

// the bounds of the whole shell
const box = new THREE.Box3();
G.scene.traverse((o) => {
  if (!o.isMesh && !o.isInstancedMesh) return;
  o.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position);
  b.applyMatrix4(o.matrixWorld);
  box.union(b);
});
console.log('the shell runs from (' + box.min.x.toFixed(2) + ', ' + box.min.y.toFixed(2) + ', ' + box.min.z.toFixed(2) +
  ') to (' + box.max.x.toFixed(2) + ', ' + box.max.y.toFixed(2) + ', ' + box.max.z.toFixed(2) + ')');

// the automated check
const res = G.tests.cabin();
console.log('the check: ' + JSON.stringify(res, null, 1));
if (!res.ok) process.exit(1);
console.log('the cabin builds and passes its check');
