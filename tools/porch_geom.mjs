// tools/porch_geom.mjs - the porch geometry, built and measured in Node (no textures, no GPU).
import * as THREE from 'three';
import { G, Q } from '../bunker/js/globals.js';
import { porch } from '../bunker/js/porch.js';

if (process.argv.includes('low')) Q.low = true;

G.scene = new THREE.Scene();
porch.buildMaterials = function () {
  const m = () => new THREE.MeshBasicMaterial();
  this.mat = { iron: m(), wood: m(), fabric: m(), glass: m(), core: m(), steel: m() };
  this.depthMat = new THREE.MeshDepthMaterial();
};
porch.buildBodies();
porch.buildGeometry();
porch.buildMaterials();
porch.assemble();
const out = { draws: porch.draws, tris: porch.tris, meshes: porch.meshes.map((m) => {
  const g = m.geometry;
  let lo = 1e9, hi = -1e9;
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < lo) lo = y; if (y > hi) hi = y; }
  return { name: m.name, verts: p.count, tris: p.count / 3, hasBody: !!g.attributes.aBody, yLo: +lo.toFixed(3), yHi: +hi.toFixed(3) };
}) };
// the lowest sample points of every moving body
const per = {};
porch.lowSamples.forEach((list, i) => {
  if (!list.length) return;
  per['body' + i] = { n: list.length, min: +Math.min(...list.map((s) => s[1])).toFixed(4) };
});
out.lowSamples = per;
console.log(JSON.stringify(out, null, 1));
