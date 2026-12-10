// tools/interior_shell.js — a stand-in for cabin.js, so the interior can be built and looked at before the
// real shell lands. Plain walls, a roof deck, the glass gable, the fireplace mass and the wall colliders.
// The real cabin.js replaces all of it.
import * as THREE from 'three';
import { G } from '../bunker/js/globals.js';
import { FLOOR, EAVE, HX, HZ, WALL_T, roofUnderY, WINDOWS, FRONT_DOOR, SLIDER, GABLE_GLASS_X, GABLE_POSTS, FIREPLACE } from '../bunker/js/layout.js';
import { textures } from '../bunker/js/textures.js';
import { addBox } from '../bunker/js/colliders.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const logMat = () => textures.material('logs', { indoor: true });
const deckMat = () => textures.material('deck', { indoor: true });
const stoneMat = () => textures.material('stone', { indoor: true });

function metreUV(geo) {
  const p = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    let u, v;
    if (nx >= ny && nx >= nz) { u = p.getZ(i); v = p.getY(i); }
    else if (ny >= nz) { u = p.getX(i); v = p.getZ(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// A wall with rectangular openings: full-height panels between the holes and panels above and below them.
function wallWithHoles(axis, at, thick, u0, u1, y0, y1, holes, mat, name) {
  const hs = holes.slice().sort((a, b) => a[0] - b[0]);
  const panels = [];
  let u = u0;
  for (const h of hs) {
    if (h[0] > u) panels.push([u, h[0], y0, y1]);
    if (h[2] > y0) panels.push([h[0], h[1], y0, h[2]]);
    if (h[3] < y1) panels.push([h[0], h[1], h[3], y1]);
    u = Math.max(u, h[1]);
  }
  if (u < u1) panels.push([u, u1, y0, y1]);
  const g = new THREE.Group();
  for (const p of panels) {
    const w = p[1] - p[0], h = p[3] - p[2];
    if (w <= 0.001 || h <= 0.001) continue;
    const box = new THREE.BoxGeometry(axis === 'x' ? w : thick, h, axis === 'x' ? thick : w);
    box.translate(axis === 'x' ? (p[0] + p[1]) / 2 : at, (p[2] + p[3]) / 2, axis === 'x' ? at : (p[0] + p[1]) / 2);
    const mesh = new THREE.Mesh(metreUV(box), mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh);
  }
  g.name = name;
  return g;
}

// The roof deck: a bare underside that follows roofUnderY(x).
function roofDeck(mat) {
  const nx = 24, nz = 6;
  const pos = [], uv = [];
  for (let i = 0; i <= nx; i++) {
    const x = -HX + (2 * HX) * (i / nx);
    for (let j = 0; j <= nz; j++) {
      const z = -HZ + (2 * HZ) * (j / nz);
      pos.push(x, roofUnderY(x), z);
      uv.push(x, z);
    }
  }
  const idx = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const a = i * (nz + 1) + j, b = a + 1, c = a + nz + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.name = 'shell.roof';
  return mesh;
}

// The glass gable over the lake, with its timber posts.
function gableGlass(mat) {
  const g = new THREE.Group();
  const xs = [-4.2, -2.8, -1.4, 0, 1.4, 2.8, 4.2];
  const pos = [], uv = [];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    pos.push(x, FLOOR, HZ, x, roofUnderY(x), HZ);
    uv.push(x, FLOOR, x, roofUnderY(x));
  }
  const idx = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const glass = new THREE.Mesh(geo, mat);
  glass.name = 'shell.gable';
  g.add(glass);
  for (const px of GABLE_POSTS) {
    const h = roofUnderY(px) - FLOOR;
    const post = new THREE.BoxGeometry(0.22, h, 0.22);
    post.translate(px, FLOOR + h / 2, HZ - 0.12);
    const m = new THREE.Mesh(metreUV(post), mat);
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

// The river-stone fireplace and the hearth slab.
function fireplace(mat) {
  const g = new THREE.Group();
  const F = FIREPLACE;
  const breast = new THREE.BoxGeometry(F.x - F.boxBack + 0.0, 2.3, F.z1 - F.z0);
  breast.translate((F.x - 0.35) / 2, FLOOR + 1.15, (F.z0 + F.z1) / 2);
  const bm = new THREE.Mesh(metreUV(breast), mat);
  bm.castShadow = true; bm.receiveShadow = true;
  g.add(bm);
  // the cavity (a dark recess where the fire burns)
  const cav = new THREE.BoxGeometry(0.9, F.openH + 0.1, F.openW);
  cav.translate(F.boxBack + 0.45, FLOOR + F.hearthH + F.openH / 2, F.zc);
  const cm = new THREE.Mesh(metreUV(cav), new THREE.MeshBasicMaterial({ color: 0x120a06 }));
  g.add(cm);
  // the hearth slab
  const hz = new THREE.BoxGeometry(F.hearthD, F.hearthH, F.z1 - F.z0 + 0.4);
  hz.translate(F.x + F.hearthD / 2 + 0.3, FLOOR + F.hearthH / 2, F.zc + 0.1);
  const hm = new THREE.Mesh(metreUV(hz), mat);
  hm.castShadow = true; hm.receiveShadow = true;
  g.add(hm);
  addBox(F.x - 0.35, F.zc, 0.35, (F.z1 - F.z0) / 2, FLOOR, FLOOR + 2.3, 0, 'fireplace');
  addBox(F.x + 0.6, F.zc + 0.1, 0.3, 1.3, FLOOR, FLOOR + F.hearthH, 0, 'hearth');
  return g;
}

export function install() {
  if (window.__shellInstalled) return;
  window.__shellInstalled = true;
  const log = logMat(), deck = deckMat(), stone = stoneMat();
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xcfe2e6, roughness: 0.06, metalness: 0, transmission: 0, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false });
  const group = new THREE.Group();
  group.name = 'shell';
  // the west wall
  group.add(wallWithHoles('z', -HX + WALL_T / 2, WALL_T, -HZ, HZ, FLOOR, EAVE,
    WINDOWS.filter((w) => w.wall === 'W').map((w) => [w.c - w.w / 2, w.c + w.w / 2, w.y0, w.y1]), log, 'shell.w'));
  // the east wall
  group.add(wallWithHoles('z', HX - WALL_T / 2, WALL_T, -HZ, HZ, FLOOR, EAVE,
    WINDOWS.filter((w) => w.wall === 'E').map((w) => [w.c - w.w / 2, w.c + w.w / 2, w.y0, w.y1]), log, 'shell.e'));
  // the north wall
  group.add(wallWithHoles('x', -HZ + WALL_T / 2, WALL_T, -HX, HX, FLOOR, EAVE,
    WINDOWS.filter((w) => w.wall === 'N').map((w) => [w.c - w.w / 2, w.c + w.w / 2, w.y0, w.y1]), log, 'shell.n'));
  // the south wall: the log bays either side of the glass
  const frontHoles = WINDOWS.filter((w) => w.wall === 'F').map((w) => [w.c - w.w / 2, w.c + w.w / 2, w.y0, w.y1]);
  frontHoles.push([FRONT_DOOR.x0, FRONT_DOOR.x1, FLOOR, FLOOR + FRONT_DOOR.h]);
  group.add(wallWithHoles('x', HZ - WALL_T / 2, WALL_T, HX - WALL_T, GABLE_GLASS_X, FLOOR, EAVE, frontHoles, log, 'shell.s'));
  group.add(wallWithHoles('x', HZ - WALL_T / 2, WALL_T, -HX, -GABLE_GLASS_X, FLOOR, EAVE, frontHoles, log, 'shell.s2'));
  // the glass gable
  group.add(gableGlass(glass));
  // the roof deck
  group.add(roofDeck(deck));
  // the fireplace
  group.add(fireplace(stone));
  // the wall colliders
  addBox(0, -HZ + WALL_T / 2, HX, WALL_T / 2, FLOOR, EAVE, 0, 'wall.n');
  addBox(-HX + WALL_T / 2, 0, WALL_T / 2, HZ, FLOOR, EAVE, 0, 'wall.w');
  addBox(HX - WALL_T / 2, 0, WALL_T / 2, HZ, FLOOR, EAVE, 0, 'wall.e');
  addBox(0, HZ - WALL_T / 2, HX, WALL_T / 2, FLOOR, EAVE, 0, 'wall.s');
  G.scene.add(group);
  window.__shell = group;
  return group;
}
