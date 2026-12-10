// tools/cabin_plan.mjs — check the cabin's plan in node (no browser): the courses, the openings, the gable, the roof maths.
import { cabinPlan } from '../bunker/js/cabin.js';
import {
  FLOOR, GROUND, HX, HZ, EAVE, PITCH, RIDGE, ROOF, roofUnderY, GABLE_GLASS_X, COLLAR_TIE_Y, LOG_D,
  DECKS, RAIL, RAILS, STEPS, LEANTO, CHIMNEY, FIREPLACE, FRONT_DOOR, SLIDER, WINDOWS, PROPS,
} from '../bunker/js/layout.js';

const LOG_R = LOG_D / 2, CH_H = 0.13, COURSE = LOG_D, TAN_P = Math.tan(PITCH);
const bad = [];
const ok = [];
const eq = (a, b, t = 0.001) => Math.abs(a - b) <= t;

// --- the courses of every wall
for (const wall of cabinPlan.WALLS) {
  const ops = cabinPlan.wallOpenings()[wall.id];
  let k = 0, courses = 0, totalLen = 0, spansTotal = 0;
  for (; ;) {
    const y = FLOOR + LOG_R + k * COURSE;
    if (y + CH_H > (wall.gable ? RIDGE : EAVE) + 0.001) break;
    const spans = cabinPlan.spansFor(wall, y, ops);
    if (spans.length) {
      courses++;
      for (const s of spans) { totalLen += s[1] - s[0]; spansTotal++; }
    }
    k++;
  }
  ok.push(wall.id + ': ' + courses + ' courses, ' + spansTotal + ' stretches, ' + totalLen.toFixed(1) + ' m of log');
  if (wall.id === 'E' || wall.id === 'W') {
    if (courses !== 18) bad.push(wall.id + ' has ' + courses + ' courses (18 expected)');
  }
  if (wall.id === 'F' && courses !== 25) bad.push('F has ' + courses + ' courses (25 expected)');
  if (wall.id === 'N' && courses !== 37) bad.push('N has ' + courses + ' courses (37 expected)');
}

// --- every window and door is really cut out of the wall it belongs to
const ops = cabinPlan.wallOpenings();
for (const w of WINDOWS) {
  const wall = cabinPlan.WALLS.find((x) => x.id === w.wall);
  const o = ops[w.wall].find((x) => x.win && x.win.id === w.id);
  if (!o) { bad.push('the window ' + w.id + ' is not in the openings of wall ' + w.wall); continue; }
  const mid = (w.y0 + w.y1) / 2;
  const y = FLOOR + LOG_R + Math.round((mid - FLOOR - LOG_R) / COURSE) * COURSE;
  const spans = cabinPlan.spansFor(wall, y, ops[w.wall]);
  const inside = spans.some((s) => w.c - w.w / 2 < s[1] - 0.02 && w.c + w.w / 2 > s[0] + 0.02);
  if (inside) bad.push('the window ' + w.id + ' is not cut out of the wall');
}
{
  const wall = cabinPlan.WALLS[0];
  const y = FLOOR + LOG_R + 2 * COURSE;
  const spans = cabinPlan.spansFor(wall, y, ops.F);
  const inDoor = spans.some((s) => FRONT_DOOR.x0 < s[1] && FRONT_DOOR.x1 > s[0]);
  if (inDoor) bad.push('the front door is not cut out of the front wall');
  const inGlass = spans.some((s) => -GABLE_GLASS_X < s[1] && GABLE_GLASS_X > s[0]);
  if (inGlass) bad.push('the glass bay is not cut out of the front wall');
}

// --- the glass gable reaches the roof line
const postTop = RIDGE - GABLE_GLASS_X * TAN_P;
if (!eq(postTop, 10.949, 0.01)) bad.push('the roof line over the outer posts is ' + postTop.toFixed(2));
if (COLLAR_TIE_Y > postTop) bad.push('the collar tie is above the roof line over the posts');
ok.push('the roof line over the gable posts: ' + postTop.toFixed(2) + ' m, collar tie ' + COLLAR_TIE_Y);

// --- the roof maths
const ROOF_X = HX + ROOF.over;
if (!eq(RIDGE - HX * TAN_P, EAVE, 0.001)) bad.push('the roof does not pass through the eave');
if (!eq(roofUnderY(0), RIDGE - ROOF.thick, 0.001)) bad.push('roofUnderY(0) is not RIDGE - ROOF.thick');
ok.push('ridge ' + RIDGE.toFixed(2) + ', eave edge ' + (RIDGE - ROOF_X * TAN_P).toFixed(2) + ', roof underside at the ridge ' + roofUnderY(0).toFixed(2));

// --- the deck, the steps and the rails
for (const d of DECKS) if (d[2] - d[0] <= 0 || d[3] - d[1] <= 0) bad.push('a deck area is empty');
const stepDrop = FLOOR - GROUND;
if (!eq(stepDrop, STEPS.risers * 0.2, 0.001)) bad.push('the steps do not reach the ground');
if (!eq(RAIL.h, 1.0, 0.001)) bad.push('the rail height is not 1 m');
ok.push('the deck is ' + stepDrop.toFixed(2) + ' m above the ground, ' + STEPS.risers + ' risers of 0.2 m');

// --- the fireplace
if (!eq(FIREPLACE.hearthH, 0.35)) bad.push('the hearth is not 0.35 high');
if (!eq(FIREPLACE.fireX, -6.45)) bad.push('the fire is not centred on the breast');
if (FIREPLACE.x + FIREPLACE.depth > -6.0 + 0.001) bad.push('the breast does not reach the room face');
ok.push('the breast: x ' + FIREPLACE.x + ' to ' + (FIREPLACE.x + FIREPLACE.depth) + ', the firebox back at ' + FIREPLACE.boxBack);

// --- the eave and the rail lines the string lights follow
const eaveY = RIDGE - ROOF_X * TAN_P;
ok.push('the eave edge is at y ' + eaveY.toFixed(2) + ', the rail cap at ' + (FLOOR + RAIL.h));
ok.push('the light posts at ' + JSON.stringify(PROPS.lightPosts) + ', the door lanterns at ' + JSON.stringify(PROPS.doorLanterns));

for (const l of ok) console.log('  ' + l);
if (bad.length) { console.log('FAILED'); for (const b of bad) console.log('  ! ' + b); process.exit(1); }
console.log('the plan checks out');
