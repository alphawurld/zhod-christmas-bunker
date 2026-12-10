// tools/science_sim.mjs — the three sciences, checked in Node (no browser, no GPU).
//   node --import ./tools/node-three.mjs tools/science_sim.mjs [--year]
// Prints the module's own check, what half an hour of play does to the lake under four kinds of care, and (with --year)
// a year with nobody looking after the lake and a year with an air hole cut whenever the ice allows it.
import { G } from '../bunker/js/globals.js';
import { science, o2Sat } from '../bunker/js/science.js';

G.climate = { ice: 20 };          // the actions read the ice from the world; here it is midwinter
const out = G.tests.science();
console.log(JSON.stringify(out, null, 1));

const T_ICE = [[0, 26], [40, 34], [59, 40], [90, 24], [105, 4], [112, 0], [329, 0], [340, 8], [355, 20], [365, 26]];
const T_WATER = [[0, 0.5], [60, 0.5], [105, 3], [130, 6], [172, 15], [200, 20], [230, 22], [265, 17], [300, 10], [325, 4], [340, 1], [365, 0.5]];
const tab = (t, d) => { for (let i = 1; i < t.length; i++) if (d <= t[i][0]) { const a = t[i - 1], b = t[i]; return a[1] + (b[1] - a[1]) * (d - a[0]) / (b[0] - a[0]); } return t[t.length - 1][1]; };
const envAt = (day, hour, clock) => {
  const season = 6.5 - 15 * Math.cos(2 * Math.PI * (day - 20) / 365);
  const T = season + 3.5 * Math.cos(2 * Math.PI * (hour - 15) / 24);
  const leafFall = (day > 272 && day < 318) ? 1 : 0;
  return { T, wind: 2.5, rain: 0, snowfall: T < 0 ? 0.6 : 0, sun: Math.max(0, Math.sin((hour - 6) / 12 * Math.PI)) * 0.6, cloud: 0.4, rh: 0.7,
    ice: tab(T_ICE, day), waterT: tab(T_WATER, day), day, hour, clock, jump: false, leafFall, woodpile: 0.8, fireWanted: T < 1, pitWanted: false };
};

// half an hour of play in midwinter, starting on 21 December
function winter(label, care) {
  const S = science.S, dt = 1 / 30;
  const row = [label.padEnd(34)];
  science.settle(envAt(355, 17.2, 0.5));
  for (let step = 1; step <= 30 * 60 * 30; step++) {
    const env = envAt(355, 17.2, 0.5);
    if (care) care(env, S);
    science.update(dt, env);
    if (step % (5 * 60 * 30) === 0) row.push(S.lake.o2.toFixed(1).padStart(5));
  }
  const L = S.lake;
  console.log(row.join(' ') + '   chl ' + L.chl.toFixed(1) + ' zoo ' + L.zoo.toFixed(0) + ' po4 ' + L.po4.toFixed(1) + ' fish ' + L.fish.toFixed(0) + ' pH ' + L.ph.toFixed(2) + ' doc ' + L.doc.toFixed(1) + ' light ' + L.light.toFixed(2));
}
console.log('\nhalf an hour of play in winter (oxygen mg/L after 5, 10, 15, 20, 25, 30 minutes)');
winter('nobody looking', null);
winter('air hole kept open', (env, S) => { if (S.lake.o2 < 9 && S.lake.hole < 0.3) science.act('hole'); });
winter('snow swept once', (env, S) => { if (step0(env, S)) science.act('sweep'); });
winter('hole and sweep', (env, S) => { if (S.lake.o2 < 9 && S.lake.hole < 0.3) science.act('hole'); if (step0(env, S)) science.act('sweep'); });
function step0(env, S) { return S.lake.swept < 0.3 && S.lake.snowIce > 2; }

function year(label, care) {
  const S = science.S, dt = 1 / 30;
  let day = 300, hour = 12, minO2 = 99, maxChl = 0;
  console.log('\n' + label);
  console.log(' day    T   ice  waterT    O2   dO2/day   chl   po4    pH   zoo  fish   doc  snowIce hole');
  for (let step = 0; step < 365 * 24 * 30 / 0.5 + 1; step++) {
    const env = envAt(day, hour, 0.5);
    if (care) care(env, S);
    science.update(dt, env);
    hour += 0.5 * dt; if (hour >= 24) { hour -= 24; day = (day + 1) % 365; }
    const L = S.lake; minO2 = Math.min(minO2, L.o2); maxChl = Math.max(maxChl, L.chl);
    if (step % (15 * 24 * 30 / 0.5) === 0) console.log([day.toFixed(0).padStart(4), env.T.toFixed(1).padStart(5), env.ice.toFixed(0).padStart(4), env.waterT.toFixed(1).padStart(6), L.o2.toFixed(2).padStart(6), L.dO2.toFixed(3).padStart(8),
      L.chl.toFixed(1).padStart(6), L.po4.toFixed(2).padStart(5), L.ph.toFixed(2).padStart(5), L.zoo.toFixed(0).padStart(5), L.fish.toFixed(0).padStart(5), L.doc.toFixed(2).padStart(5), L.snowIce.toFixed(1).padStart(7), L.hole.toFixed(2).padStart(5)].join(' '));
  }
  console.log('lowest oxygen ' + minO2.toFixed(2) + ' mg/L, most algae ' + maxChl.toFixed(1) + ' ug/L, fish killed ' + S.lake.kills.toFixed(0) + ' kg/ha');
}
if (process.argv.includes('--year')) {
  science.settle(envAt(300, 12, 0.5));
  year('A year with nobody looking after the lake', null);
  science.settle(envAt(300, 12, 0.5));
  year('A year with an air hole cut whenever the oxygen falls', (env, S) => { if (env.ice > 8 && S.lake.o2 < 9 && S.lake.hole < 0.3) science.act('hole'); });
}
process.exit(out.ok ? 0 : 1);
