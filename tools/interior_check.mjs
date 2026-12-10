// tools/interior_check.mjs — a scratch check that the interior modules parse and export what they should.
import { models } from '../bunker/js/models.js';

const need = ['chesterfield', 'wingChair', 'rocker', 'logTable', 'bench', 'cabinetRun', 'island', 'fridge',
  'vanity', 'tub', 'shower', 'toilet', 'bed', 'bunkBed', 'bookcase', 'books', 'rug', 'duvet', 'quilt',
  'blanket', 'pillow', 'wickerBasket', 'mug', 'tableLamp', 'floorLamp', 'chandelier', 'pendant',
  'candle', 'lantern', 'teddyBear', 'coat', 'boot', 'mantel', 'dog', 'contactShadow', 'stairFlight',
  'railing', 'twig', 'handrail', 'capBoard', 'plant', 'towels', 'mirror', 'sconce', 'doorLeaf',
  'ottoman', 'openBook', 'piece'];
const missing = need.filter((k) => !models[k]);
if (missing.length) { console.log('MISSING', missing.join(', ')); process.exit(1); }

// build one of each with a fake palette and count the triangles
const P = new Proxy({}, { get: (t, k) => ({ name: String(k) }) });
let tris = 0, meshes = 0;
const opts = {
  railing: { a: [0, 0, 0], b: [3, 0, 0] },
  stairFlight: { x0: 5.8, x1: 6.7, zBottom: 4.3, zTop: 0.4, risers: 16, tread: 0.26, rise: 0.181, y0: 3.2 },
  handrail: { a: [0, 0, 0], b: [1, 0, 0] },
  capBoard: { a: [0, 0, 0], b: [1, 0, 0] },
  twig: {},
};
for (const k of need) {
  const g = (k === 'piece') ? models.piece(models.rbox(1,1,1,0.1), {}) : models[k](P, opts[k] || {});
  let n = 0;
  if (g.isBufferGeometry) { n = (g.index ? g.index.count : g.attributes.position.count) / 3; meshes++; }
  else g.traverse((o) => { if (o.isMesh) { n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; meshes++; } });
  tris += n;
  if (!isFinite(n)) { console.log('NaN geometry in', k); process.exit(1); }
}
console.log('builders', need.length, 'meshes', meshes, 'triangles', Math.round(tris));
console.log('OK');

// the walker contract
const { interior } = await import('../bunker/js/interior.js');
const { FLOOR, LOFT } = await import('../bunker/js/layout.js');
const ck = (name, got, want, tol = 0.001) => {
  const ok = Math.abs(got - want) <= tol;
  console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + ' = ' + got + (ok ? '' : ' (want ' + want + ')'));
  if (!ok) process.exitCode = 1;
};
ck('floorAt(0, ground)', interior.floorAt(0, FLOOR, 0), FLOOR);
ck('floorAt(0, loft)', interior.floorAt(0, LOFT, -1), LOFT);
ck('floorAt(outside)', interior.floorAt(7.5, FLOOR, 0) === null ? 0 : 1, 0);
ck('floorAt(stair foot)', interior.floorAt(6.2, FLOOR, 4.3), FLOOR);
ck('floorAt(stair top)', interior.floorAt(6.2, LOFT, 0.4), LOFT);
ck('floorAt(stair mid)', interior.floorAt(6.2, FLOOR, 2.35), FLOOR + 8 * (LOFT - FLOOR) / 16, 0.001);
ck('floorAt(under loft)', interior.floorAt(0, FLOOR, -1), FLOOR);
console.log('doors', interior.doors.length);
