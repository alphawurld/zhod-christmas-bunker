// tools/weather_sim.mjs — the precipitation physics, checked in Node (no browser, no GPU).
//   node --import ./tools/node-three.mjs tools/weather_sim.mjs
import { G } from '../bunker/js/globals.js';
import { wind } from '../bunker/js/wind.js';
import { weather, precip, meanDrop, meanFall, wetBulb, vTerm, snowFraction } from '../bunker/js/weather.js';

wind.init(); G.wind = wind;
precip.init();
const out = G.tests.weather();
console.log(JSON.stringify(out, null, 1));

// what the notebook will show
console.log('drops by rate:', [0.5, 2, 7, 16].map((R) => R + ' mm/h: ' + meanDrop(R).toFixed(2) + ' mm, ' + meanFall(R).toFixed(2) + ' m/s').join(' | '));
console.log('phase by temperature (rh 0.95):', [-6, -2, 0, 1, 2, 4].map((T) => T + ' C: Tw ' + wetBulb(T, 0.95).toFixed(2) + ', snow ' + snowFraction(T, 0.95).toFixed(2)).join(' | '));
console.log('terminal velocity:', [0.3, 0.5, 1, 2, 3, 4, 5.5].map((d) => d + ' mm ' + vTerm(d).toFixed(2) + ' m/s').join(' | '));

// the cost of one step at 1080 lines in a storm, and in a light fall
const cam = { x: 0, y: 6, z: 14 };
for (const [name, R, sf, h] of [['storm rain 1080p', 16, 0, 1080], ['heavy snow 1080p', 7, 1, 1080], ['light rain 1080p', 2, 0, 1080], ['storm rain 360p', 16, 0, 360]]) {
  wind.settle(name.includes('snow') ? 8.5 : 13, 0.4);
  for (let i = 0; i < 30; i++) precip.step(1 / 60, cam, R, sf, 0.9, h);
  const t0 = performance.now(); const n = 300;
  for (let i = 0; i < n; i++) { wind.update(1 / 60, wind.U10, 0.4); precip.step(1 / 60, cam, R, sf, 0.9, h); }
  const ms = (performance.now() - t0) / n;
  console.log(name + ': ' + (precip.rain.active + precip.snow.active) + ' particles, ' + ms.toFixed(3) + ' ms a step');
}
process.exit(out.ok ? 0 : 1);
