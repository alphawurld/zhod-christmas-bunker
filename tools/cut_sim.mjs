// tools/cut_sim.mjs — two things that only happen on a cut of the date, checked in Node (no browser, no GPU):
//   * the canoe is put where the season has it at once (no four-second arc through the air);
//   * the wind that goes with the weather: calmer when it snows.
//   node --import ./tools/node-three.mjs tools/cut_sim.mjs
import * as THREE from 'three';
import { G } from '../bunker/js/globals.js';
import { climate, WX } from '../bunker/js/climate.js';
import { canoe } from '../bunker/js/canoe.js';

G.climate = climate;
G.scene = new THREE.Scene();
G.add = () => {};
G.wind = { angle: 0.4, U10: 2.2, meanAt: () => 2.2, windAt: (x, y, z, o) => { o.x = 2.0; o.y = 0; o.z = 0.8; return o; } };
const st = canoe.st;
climate.init();
canoe.root = new THREE.Group();      // the drawn hull is not needed here: only the state and the transforms that are published
let t = 0;
const step = (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) { t += dt; climate.update(dt, 10); canoe.update(dt, t); } };
const out = { ok: true, problems: [] };
const bad = (m) => { out.ok = false; out.problems.push(m); };
const pose = () => ({ mode: st.mode, x: +st.x.toFixed(2), y: +st.y.toFixed(2), z: +st.z.toFixed(2) });

// ---- 1. winter at the start: on the shore after the first frame ------------------------------------------------
step(1);
const beach = canoe.sim.beachPose();
out.start = pose();
out.beachPose = { x: +beach.x.toFixed(2), y: +beach.y.toFixed(2), z: +beach.z.toFixed(2) };
if (st.mode !== 'beach') bad('the canoe is not on the shore on the first winter frame: ' + st.mode);
if (Math.hypot(st.x - beach.x, st.z - beach.z) > 0.05 || Math.abs(st.y - beach.y) > 0.05) bad('the canoe is not at the beach pose');

// ---- 2. a cut to summer: on the water within the cut, never in the air -----------------------------------------
climate.setDay(200);
let maxY = -9, became = null;
for (let i = 0; i < 300; i++) { step(1); maxY = Math.max(maxY, st.y); if (st.mode === 'float' && became === null) became = i; }
out.summerCut = { becameFloatAfterFrames: became, maxY: +maxY.toFixed(3), end: pose() };
if (became === null) bad('after a cut to summer the canoe never reached the water');
if (maxY > beach.y + 0.1) bad('after a cut to summer the canoe went through the air: y = ' + maxY.toFixed(2));      // it stays on the shore until the ice has swept off, then is on the water

// ---- 3. a cut back to winter: on the shore at once -----------------------------------------------------------
climate.setDay(355);
maxY = -9; became = null;
for (let i = 0; i < 300; i++) { step(1); maxY = Math.max(maxY, st.y); if (st.mode === 'beach' && became === null) became = i; }
out.winterCut = { becameBeachAfterFrames: became, maxY: +maxY.toFixed(3), end: pose() };
if (became === null) bad('after a cut to winter the canoe never reached the shore');
if (maxY > beach.y + 0.1) bad('after a cut to winter the canoe went through the air: y = ' + maxY.toFixed(2));

// ---- 4. no cut (the year in 60 seconds): the haul-out arc still plays --------------------------------------------
climate.setDay(300); step(240);
out.beforeSweep = pose();
climate.sweep = true;
let arc = null, arcMaxY = -9, lifted = false;
for (let i = 0; i < 60 * 25; i++) {
  step(1);
  if (st.mode === 'toBeach') { if (arc === null) arc = i; lifted = true; }
  arcMaxY = Math.max(arcMaxY, st.y);
  if (arc !== null && st.mode === 'beach') break;
}
climate.sweep = false;
out.sweep = { arcStartedAfterFrames: arc, maxY: +arcMaxY.toFixed(2), end: pose(), day: +climate.day.toFixed(1) };
if (arc === null) bad('without a cut the canoe is not hauled out along its arc');
if (!(arcMaxY > 1.0)) bad('the haul-out arc does not lift the canoe');
if (st.mode !== 'beach') bad('the haul-out does not end on the shore');

// ---- 5. the wind that goes with the weather ----------------------------------------------------------------------
out.wind = {};
for (const [name, day] of [['winter', 355], ['summer', 200]]) {
  for (const k of Object.keys(WX)) {
    climate.day = day; climate.hour = 15; climate.wx = k; climate.windOverride = null;
    climate.settleNow();
    out.wind[name + ' ' + k] = { T: +climate.T.toFixed(1), snow: +climate.snowFrac.toFixed(2), wind: +climate.wind.toFixed(2), label: climate.label };
  }
}
const wv = out.wind;
if (!(wv['winter light'].wind < 1 && wv['winter heavy'].wind < 2 && wv['winter storm'].wind > 12)) bad('the snow wind is not the calm one');
if (!(wv['summer light'].wind > 2.5 && wv['summer heavy'].wind > 5 && wv['summer storm'].wind > 12)) bad('the rain wind is not the preset one');
if (!(wv['winter light'].label === 'Snow' && wv['winter heavy'].label === 'Heavy snow' && wv['winter storm'].label === 'Blizzard')) bad('a weather label is wrong: ' + wv['winter heavy'].label);

console.log(JSON.stringify(out, null, 1));
process.exit(out.ok ? 0 : 1);
