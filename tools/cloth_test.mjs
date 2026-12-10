// tools/cloth_test.mjs — headless checks of the cloth model (no GPU, no browser).
//   node --import ./tools/node-three.mjs tools/cloth_test.mjs
import { G } from '../bunker/js/globals.js';
import { cloth, physics, ClothPiece } from '../bunker/js/cloth.js';
import { events } from '../bunker/js/events.js';

let fails = 0;
const ok = (cond, name, extra) => {
  if (!cond) fails++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra !== undefined ? '   ' + JSON.stringify(extra) : ''));
};

// ---- a fake wind field: a steady flow plus a gust, so the cloth really has to work against it ------------
let t = 0;
const windDir = Math.PI / 2;   // across the sheet, so the drag pushes it downwind
G.wind = {
  angle: windDir,
  update() {},
  windAt(x, y, z, out) {
    const s = 3 + 2 * Math.sin(t * 1.7 + x * 0.4);
    out.x = Math.cos(windDir) * s; out.y = 0.15 * Math.sin(t * 2.1); out.z = Math.sin(windDir) * s;
    return out;
  },
};
G.climate = { T: 12, rh: 0.6, wind: 4, sun: 0.4, rain: 0, snowfall: 0 };

// ---- build a hanging sheet, pinned along its top edge --------------------------------------------------
function makeSheet(nx, ny, w, h) {
  const p = new ClothPiece({ name: 'sheet', nx, ny, density: 0.4, tint: [1, 1, 1], region: 'towelA' });
  p.area = w * h;
  p.collideLine = false;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = p.index(i, j) * 3;
      p.pos[k] = (i - (nx - 1) / 2) * (w / (nx - 1));
      p.pos[k + 1] = 2.0 - j * (h / (ny - 1));
      p.pos[k + 2] = 0;
    }
  }
  p.pins = [p.index(0, 0), p.index(nx - 1, 0), p.index((nx - 1) >> 1, 0)];
  for (const pi of p.pins) {
    const k = pi * 3;
    p.pinPos[k] = p.pos[k]; p.pinPos[k + 1] = p.pos[k + 1]; p.pinPos[k + 2] = p.pos[k + 2];
  }
  p.floorY = 0;
  p.buildTopology();
  return p;
}

const ctx = { line: null, posts: [], pole: null };
const p = makeSheet(10, 14, 0.7, 1.0);
const h = physics.SUBSTEP;
let nan = 0, maxStretch = 1, moved = 0;
for (let s = 0; s < 900; s++) {
  t += h;
  physics.sampleWind(p);
  p.applyPins();
  physics.substep(p, h, ctx);
  for (let i = 0; i < p.pos.length; i++) if (!Number.isFinite(p.pos[i])) nan++;
  for (let c = 0; c < p.ci.length; c++) {
    const a = p.ci[c] * 3, b = p.cj[c] * 3;
    const len = Math.hypot(p.pos[b] - p.pos[a], p.pos[b + 1] - p.pos[a + 1], p.pos[b + 2] - p.pos[a + 2]);
    maxStretch = Math.max(maxStretch, len / p.crest[c]);
  }
}
ok(nan === 0, 'no NaN after 900 substeps', { nan });
ok(maxStretch <= 1.15, 'the stretch stays bounded', { maxStretch: +maxStretch.toFixed(4) });
ok(maxStretch <= 1.12, 'the stretch stays close to the hard limit', { maxStretch: +maxStretch.toFixed(4) });
// the pins have not moved
for (const pi of p.pins) {
  const k = pi * 3;
  moved = Math.max(moved, Math.hypot(p.pos[k] - p.pinPos[k], p.pos[k + 1] - p.pinPos[k + 1], p.pos[k + 2] - p.pinPos[k + 2]));
}
ok(moved < 1e-6, 'the pinned particles never move', { moved });
// the sheet hangs down and was pushed downwind
let minY = 99, meanX = 0, meanZ = 0;
for (let i = 0; i < p.n; i++) { minY = Math.min(minY, p.pos[i * 3 + 1]); meanX += p.pos[i * 3]; meanZ += p.pos[i * 3 + 2]; }
meanX /= p.n; meanZ /= p.n;
ok(minY > 0.6, 'the sheet hangs above the floor', { minY: +minY.toFixed(3) });
ok(meanZ > 0.05, 'the sheet is blown downwind', { meanZ: +meanZ.toFixed(3) });
ok(maxStretch <= 1.12, 'the hard length limit holds', { maxStretch: +maxStretch.toFixed(4) });

// ---- a soaked sheet is heavier and drips ---------------------------------------------------------------
const wet = makeSheet(6, 6, 0.5, 0.5);
wet.wet = 1;
ok(Math.abs(wet.wetMassRatio - 3) < 1e-9, 'soaked cotton holds 2x its weight in water (ratio 3)', { ratio: wet.wetMassRatio });

// ---- the wet / dry / freeze rules -----------------------------------------------------------------------
cloth.pieces = [wet];
let drips = 0;
events.on('drip', () => drips++);
G.climate.rain = 7; G.climate.T = 12;
for (let i = 0; i < 60; i++) cloth.updateWetness(1 / 60);
ok(wet.wet > 0.5, 'rain soaks the laundry', { wet: +wet.wet.toFixed(3) });
ok(wet.ice === 0, 'nothing freezes above 0 C', { ice: wet.ice });
G.climate.rain = 0; G.climate.T = -6;
for (let i = 0; i < 600; i++) cloth.updateWetness(1 / 60);
ok(wet.ice > 0.5, 'the water freezes below 0 C', { ice: +wet.ice.toFixed(3) });
const iceBefore = wet.ice;
G.climate.T = 12;
for (let i = 0; i < 60; i++) cloth.updateWetness(1 / 60);
ok(wet.ice < iceBefore, 'the ice thaws above 0 C', { ice: +wet.ice.toFixed(3) });
// the sublimation: a frozen sheet dries, but slowly
G.climate.T = -6; G.climate.rh = 0.5;
for (let i = 0; i < 120; i++) cloth.updateWetness(1 / 60);
const wetFrozen = wet.wet;
G.climate.T = 12;
for (let i = 0; i < 60; i++) cloth.updateWetness(1 / 60);
const wetThawed = wet.wet;
ok(wetThawed < wetFrozen, 'a frozen sheet still dries by sublimation', { frozen: +wetFrozen.toFixed(4), thawed: +wetThawed.toFixed(4) });

// ---- the drips -------------------------------------------------------------------------------------------
cloth.pieces = [wet];
wet.wet = 0.9; wet.ice = 0; G.climate.T = 14;
drips = 0;
for (let i = 0; i < 120; i++) cloth.updateDrips(1 / 60);
ok(drips > 0, 'a soaked towel drips', { drips });
const dry = makeSheet(6, 6, 0.5, 0.5); dry.wet = 0.02; dry.ice = 0;
cloth.pieces = [dry];
drips = 0;
for (let i = 0; i < 120; i++) cloth.updateDrips(1 / 60);
ok(drips === 0, 'a dry towel does not drip', { drips });

console.log(fails === 0 ? '\nALL CHECKS PASSED' : '\n' + fails + ' CHECK(S) FAILED');
process.exit(fails === 0 ? 0 : 1);
