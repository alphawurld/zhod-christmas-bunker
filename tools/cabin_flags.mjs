// tools/cabin_flags.mjs — check the shadow and reflection flags, and the layers the light pool and the lake need.
import * as THREE from 'three';
import { G } from '../bunker/js/globals.js';
import { textures } from '../bunker/js/textures.js';
import { inits } from '../bunker/js/registry.js';
textures.material = (name, opts = {}) => new THREE.MeshStandardMaterial({ color: 0x808080 });
G.scene = new THREE.Scene();
G.camera = new THREE.PerspectiveCamera();
G.renderer = { info: { render: { calls: 0, triangles: 0 } }, capabilities: { getMaxAnisotropy: () => 1 } };
G.climate = { snow: 20, icicles: 0.3, icicleDrip: 0, frost: 0.2, wet: 0, hour: 12 };
G.sky = { elev: 18, night: 0 };
await import('../bunker/js/cabin.js');
await inits.find((i) => i.name === 'cabin').fn(() => {});
const rows = [];
G.scene.traverse((o) => {
  if (!o.isMesh && !o.isInstancedMesh) return;
  rows.push({
    name: o.name,
    shadow: o.castShadow,
    receive: o.receiveShadow,
    reflect: o.layers.mask & 2 ? 'yes' : '-',
    transparent: o.material && o.material.transparent ? 'yes' : '-',
    indoor: o.material && o.material.userData && o.material.userData.surf && o.material.userData.surf.indoor ? 'dry' : 'weather',
  });
});
for (const r of rows) console.log('  ' + r.name.padEnd(20) + ' cast:' + (r.shadow ? 'y' : 'n') + ' recv:' + (r.receive ? 'y' : 'n') + ' reflect:' + r.reflect + ' alpha:' + r.transparent + ' ' + r.indoor);
