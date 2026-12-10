import { G } from '../bunker/js/globals.js';
import { wind } from '../bunker/js/wind.js';
import { precip } from '../bunker/js/weather.js';
wind.init(); G.wind = wind; precip.init();
const cam = { x: 0, y: 6, z: 14 }, wv = { x: 0, y: 0, z: 0 };
wind.settle(6, 0.4);
const S = precip.snow;
precip.scatter(S, cam.x, cam.y, cam.z, 12, 0.7);
for (let i = 0; i < 240; i++) { wind.update(1 / 60, 6, 0.4); precip.step(1 / 60, cam, 12, 1, 0.9, 720); }
const P = S.pos, V = S.vel, rows = [];
for (let i = 0; i < S.active; i++) { const k = i * 4; wind.windAt(P[k], P[k + 1], P[k + 2], wv); const d = Math.max(Math.abs(V[k] - wv.x), Math.abs(V[k + 2] - wv.z)); rows.push([d, i, P[k], P[k + 1], P[k + 2], V[k], V[k + 1], V[k + 2], wv.x, wv.z, V[k + 3]]); }
rows.sort((a, b) => b[0] - a[0]);
for (const r of rows.slice(0, 6)) console.log(r.map((v) => +v.toFixed(2)).join(' '));
const hist = [0, 0, 0, 0, 0, 0];
for (const r of rows) hist[Math.min(5, Math.floor(r[0]))]++;
console.log('deviation histogram 0-1,1-2,2-3,3-4,4-5,5+ m/s:', hist.join(' '), 'of', rows.length);
console.log('angle', wind.angle.toFixed(3), 'U10', wind.U10.toFixed(2), 'sigmaU', wind.sigmaU.toFixed(2), 'ustar', wind.ustar.toFixed(3));
