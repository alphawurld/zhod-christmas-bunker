// tools/birds_nan.mjs — find where the geese go NaN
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
console.log('geeseLateral', birds.geeseLateral, 'geeseBehind', birds.geeseBehind, 'flock', birds.flock.length);
console.log('ranks', birds.flock.map((b) => [b.rank, b.vrank, b.leader]));
birds.resetFlock(-1);
console.log('after reset', birds.flock.map((b) => [b.x.toFixed(2), b.y.toFixed(2), b.z.toFixed(2), b.h.toFixed(2), b.air]));
let t = 0;
for (let i = 0; i < 12; i++) {
  t += 1 / 30;
  wind.update(1 / 30, climate.wind, climate.wxDir);
  birds.update(1 / 30, t);
  for (const b of birds.flock) {
    if (![b.x, b.y, b.z, b.h, b.air, b.p, b.om].every(Number.isFinite)) {
      console.log('frame', i, 'bird', b.sp, 'rank', b.rank, JSON.stringify({ x: b.x, y: b.y, z: b.z, h: b.h, air: b.air, p: b.p, om: b.om, ax: b.ax, ay: b.ay, az: b.az }));
      process.exit(0);
    }
  }
}
console.log('all finite after 12 frames');
const b = birds.flock[3];
console.log('follower', JSON.stringify({ x: b.x, y: b.y, z: b.z, air: b.air, h: b.h }));
