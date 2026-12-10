// tools/birds_sim.mjs — run the wildlife simulation in node (no GPU) and check the flight rules.
import { G } from '../bunker/js/globals.js';
import * as THREE from 'three';

G.scene = new THREE.Scene();
const { wind } = await import('../bunker/js/wind.js');
G.wind = wind; wind.init(); wind.settle(2.2, 0.15);
const { climate } = await import('../bunker/js/climate.js');
G.climate = climate; climate.init(); climate.day = 124; climate.hour = 10; climate.compute(0);
const { waves } = await import('../bunker/js/waves.js');
G.waves = waves; waves.init();
const { birds } = await import('../bunker/js/birds.js');
birds.init();

const GRAV = 9.81;
let t = 0;
for (let i = 0; i < 6000; i++) { t += 1 /30; G.time = t; wind.update(1 / 30, climate.wind, climate.wxDir); climate.update(1 / 30, 51); birds.update(1 / 30, t); }

// the V of the geese
const flock = birds.flock, lead = flock[0];
const back = [-Math.cos(lead.h), 0, -Math.sin(lead.h)];
const right = [-Math.sin(lead.h), 0, Math.cos(lead.h)];
const lat = (b) => (b.x - lead.x) * right[0] + (b.z - lead.z) * right[2];
const behind = (b) => (b.x - lead.x) * back[0] + (b.z - lead.z) * back[2];
console.log('leader', [lead.x, lead.y, lead.z].map((v) => v.toFixed(1)).join(','), 'heading', (lead.h * 57.3).toFixed(0));
for (const b of flock.slice(1)) {
  const ang = Math.atan2(Math.abs(lat(b)), Math.max(behind(b), 0.01)) * 57.3;
  console.log('  rank', b.rank, 'side', b.vrank, 'angle', ang.toFixed(1), 'behind', behind(b).toFixed(2), 'lateral', lat(b).toFixed(2), 'speed', b.air.toFixed(1));
}

// the bank angle against atan(V*omega/g)
let worst = 0, n = 0;
for (const b of birds.list) {
  if (b.hidden || Math.abs(b.om) < 0.03 || Math.abs(b.phi) > 1.24) continue;
  worst = Math.max(worst, Math.abs(b.phi - Math.atan(b.air * b.om / GRAV)));
  n++;
}
console.log('bank: turning', n, 'max error', worst.toExponential(2));

// no NaN, nothing under the ground, the perches
let nan = 0, below = 0, perch = {};
for (const b of birds.list) {
  for (const v of [b.x, b.y, b.z, b.h, b.p, b.phi, b.om, b.ax, b.ay, b.az]) if (!Number.isFinite(v)) { nan++; break; }
  if (b.hidden) continue;
  const w = G.waves.depthAt(b.x, b.z) > 0.05;
  const floor = w ? G.waves.heightAt(b.x, b.z) : (await import('../bunker/js/terrain.js')).groundAt(b.x, b.z);
  if (b.y < floor - 0.03) { below++; console.log('  below', b.sp, b.y.toFixed(2), floor.toFixed(2)); }
  if (b.perch >= 0) { if (perch[b.perch]) console.log('  PERCH CONFLICT', b.perch); perch[b.perch] = b.sp; }
}
console.log('nan', nan, 'below', below, 'on perches', JSON.stringify(perch));

// the loon's dive
console.log('loon dives', birds.loonDives.map((v) => v.toFixed(1)).join(','), 'state', birds.loon.state, 'y', birds.loon.y.toFixed(2));
// the gulls
for (const g of birds.gulls) console.log('gull', g.state, 'y', g.y.toFixed(1), 'speed', g.air.toFixed(1), 'phi', (g.phi * 57.3).toFixed(0));
// the mallards
for (const m of birds.mallards) console.log('mallard', m.sp, 'y', m.y.toFixed(3), 'depth', G.waves.depthAt(m.x, m.z).toFixed(2), 'dabbling', m.dabbling);
