// tools/cabin_geom.mjs — check the swept geometry in node: the face winding of the logs on all four walls.
import * as THREE from 'three';
import { cabinPlan } from '../bunker/js/cabin.js';

const { sweep, logProfile, logProfileIn, UP } = cabinPlan;
const bad = [];
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

// Build one log on one wall and check that its skin faces outwards.
function check(id, outDir, profile, expect) {
  // the log runs along x when the wall faces z, and along z when the wall faces x
  const alongX = Math.abs(outDir.z) > 0.5;
  const path = [];
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const p = alongX ? V3(t * 6, 3.35, 0) : V3(0, 3.35, t * 6);
    path.push({ p, s: 1 });
  }
  const g = sweep(profile, path, outDir, UP, 0, 0);
  const pos = g.attributes.position, nor = g.attributes.normal;
  let good = 0, badN = 0;
  const sideVerts = 4 * 9;   // the path points times the profile points (the cap vertices come after)
  for (let i = 0; i < sideVerts; i++) {
    const n = V3(nor.getX(i), nor.getY(i), nor.getZ(i));
    const p = V3(pos.getX(i), pos.getY(i), pos.getZ(i));
    // the radial direction from the log's axis
    const c = alongX ? V3(p.x, 3.35, 0) : V3(0, 3.35, p.z);
    const rad = p.clone().sub(c);
    if (rad.lengthSq() < 1e-8) continue;
    rad.normalize();
    if (n.dot(rad) * (expect || 1) > 0) good++; else badN++;
  }
  console.log('  ' + id + ': ' + good + ' outward normals, ' + badN + ' inverted');
  if (badN > good * 0.15) bad.push(id + ' has ' + badN + ' inverted normals');
}

console.log('the swept logs:');
// the outer half of a log: the skin faces away from the wall's centre line
check('south outer', V3(0, 0, 1), logProfile(), 1);
check('north outer', V3(0, 0, -1), logProfile(), 1);
check('east outer', V3(1, 0, 0), logProfile(), 1);
check('west outer', V3(-1, 0, 0), logProfile(), 1);
// the inner half: its skin still faces away from the log's axis
check('south inner', V3(0, 0, 1), logProfileIn(), 1);
check('north inner', V3(0, 0, -1), logProfileIn(), 1);
check('east inner', V3(1, 0, 0), logProfileIn(), 1);
check('west inner', V3(-1, 0, 0), logProfileIn(), 1);

// the profile itself: a log 0.30 across with a 0.04 chinking gap
const prof = logProfile();
let minA = 1e9, maxA = -1e9, minB = 1e9, maxB = -1e9;
for (const p of prof) { minA = Math.min(minA, p[0]); maxA = Math.max(maxA, p[0]); minB = Math.min(minB, p[1]); maxB = Math.max(maxB, p[1]); }
console.log('  the log half: ' + (maxA - minA).toFixed(3) + ' m across, ' + (maxB - minB).toFixed(3) + ' m tall');
if (Math.abs(maxA - minA - 0.15) > 0.002) bad.push('the log half is not 0.15 m across (the log should be 0.30)');
if (Math.abs(maxB - minB - 0.26) > 0.002) bad.push('the log is not 0.26 m tall (the chinking gap should be 0.04)');

if (bad.length) { console.log('FAILED'); for (const b of bad) console.log('  ! ' + b); process.exit(1); }
console.log('the swept geometry is sound');
