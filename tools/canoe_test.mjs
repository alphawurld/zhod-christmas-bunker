// tools/canoe_test.mjs — the same checks as G.tests.canoe, run in Node (no browser needed).
import { canoe } from '../bunker/js/canoe.js';
const S = canoe.sim, st = canoe.st;
const DT = 1 / 60;
const env = S.blankEnv();
const out = { ok: false, draft: 0, freeboard: 0, driftFraction: 0, fHeave: 0, fPitch: 0, fRoll: 0,
  lineMin: 0, lineMax: 0, maxDraft: 0, minFreeboard: 0, nan: false };

// the design draft and the freeboard from the displaced volume
const design = canoe.sim.designDraft ? canoe.sim.designDraft() : 0;
out.draft = +design.toFixed(4);
out.freeboard = +(0.33 - design).toFixed(4);
out.displaced = +canoe.sim.displacedVolume(design).toFixed(5);

// the free drift in a steady breeze
S.resetFloat(); st.lineOn = false;
env.wind.x = 4; env.wind.y = 0; env.wind.z = 0;
for (let i = 0; i < 60 * 30; i++) S.stepPhysics(DT, env);
const x0 = st.x, z0 = st.z;
for (let i = 0; i < 60 * 10; i++) S.stepPhysics(DT, env);
const drift = Math.hypot(st.x - x0, st.z - z0) / 10;
out.driftSpeed = +drift.toFixed(4);
out.driftFraction = +(drift / 4).toFixed(4);

// the moored state
S.resetFloat(); st.lineOn = true;
let dmin = 99, dmax = 0, maxDraft = 0, minFree = 99;
for (let i = 0; i < 60 * 40; i++) {
  S.stepPhysics(DT, env);
  const B = { x: 0, y: 0, z: 0, set: (a, b, c) => { B.x = a; B.y = b; B.z = c; return B; } };
  S.tiePoint(B);
  const d = Math.hypot(B.x - S.TIE.x, B.y - S.TIE.y, B.z - S.TIE.z);
  dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
  maxDraft = Math.max(maxDraft, -(st.y + 0));
  minFree = Math.min(minFree, st.y + 0.33);
  if (!isFinite(st.x + st.y + st.z + st.a + st.p + st.r)) out.nan = true;
}
out.lineMin = +dmin.toFixed(3); out.lineMax = +dmax.toFixed(3);
out.maxDraft = +maxDraft.toFixed(4); out.minFreeboard = +minFree.toFixed(4);
out.measuredDraft = +(-st.y).toFixed(4);
out.measuredFreeboard = +(st.y + 0.33).toFixed(4);
out.mooredCentre = [+st.x.toFixed(2), +st.y.toFixed(3), +st.z.toFixed(2)];
out.mooredHeading = +st.a.toFixed(3);

// the natural frequencies
function measure(getter, kick) {
  S.resetFloat(); st.lineOn = false;
  for (let i = 0; i < 240; i++) S.stepPhysics(1 / 120, env);
  kick();
  const peaks = []; let prev = getter(), last = getter();
  for (let i = 1; i <= 120 * 8; i++) {
    S.stepPhysics(1 / 120, env);
    const v = getter();
    if (last > prev && last > v) peaks.push(i / 120);
    prev = last; last = v;
  }
  if (peaks.length < 2) return 0;
  return 1 / ((peaks[peaks.length - 1] - peaks[0]) / (peaks.length - 1));
}
out.fHeave = +measure(() => st.y, () => { st.vy += 0.03; }).toFixed(3);
out.fPitch = +measure(() => st.p, () => { st.ap += 0.06; }).toFixed(3);
out.fRoll = +measure(() => st.r, () => { st.ar += 0.06; }).toFixed(3);

out.ok = !out.nan
  && out.draft > 0.02 && out.draft < 0.12
  && out.freeboard > 0.15
  && out.driftFraction > 0.05 && out.driftFraction < 0.11
  && out.fHeave > 0.75 && out.fHeave < 1.3
  && out.fPitch > 0.7 && out.fPitch < 1.15
  && out.fRoll > 0.5 && out.fRoll < 0.95
  && out.lineMax <= 3.25 && out.lineMin > 0.9
  && out.maxDraft > 0 && out.minFreeboard > 0;
console.log(JSON.stringify(out, null, 1));
