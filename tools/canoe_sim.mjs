// tools/canoe_sim.mjs — run the canoe's physics in Node and check the numbers.
import { canoe } from '../bunker/js/canoe.js';
const S = canoe.sim, st = canoe.st;
const DT = 1 / 60;
const env = S.blankEnv();

function run(seconds, e) { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) S.stepPhysics(DT, e); }
function lineDist() {
  const B = { x: 0, y: 0, z: 0, set: (x, y, z) => { B.x = x; B.y = y; B.z = z; return B; } };
  S.tiePoint(B);
  return Math.hypot(B.x - S.TIE.x, B.y - S.TIE.y, B.z - S.TIE.z);
}

// ---- 1. the free drift in a steady breeze ----------------------------------------------------------
S.resetFloat();
st.lineOn = false;
env.wind.x = 4; env.wind.y = 0; env.wind.z = 0;
run(30, env);
const x0 = st.x, z0 = st.z;
run(10, env);
const drift = Math.hypot(st.x - x0, st.z - z0) / 10;
console.log('drift speed', drift.toFixed(4), 'm/s   fraction of the wind', (drift / 4).toFixed(4), '  (target 0.08)');
console.log('free-drift heading', st.a.toFixed(3), 'position', st.x.toFixed(2), st.z.toFixed(2));

// ---- 2. the moored state -------------------------------------------------------------------------
S.resetFloat();
st.lineOn = true;
let dmin = 99, dmax = 0;
for (let i = 0; i < 60 * 60; i++) {
  S.stepPhysics(DT, env);
  const d = lineDist();
  dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
}
console.log('moored: line', dmin.toFixed(3), '..', dmax.toFixed(3), ' m   heading', st.a.toFixed(3), ' pos', st.x.toFixed(2), st.y.toFixed(3), st.z.toFixed(2));
console.log('moored: draft', (-st.y).toFixed(4), ' freeboard', (st.y + 0.33).toFixed(4), ' roll', st.r.toFixed(4), ' pitch', st.p.toFixed(4));

// ---- 3. the natural frequencies from an impulse --------------------------------------------------
function measure(getter, kick) {
  S.resetFloat(); st.lineOn = false;
  run(2, env);
  kick();
  const peaks = [];
  let prev = getter(), last = getter();
  for (let i = 1; i <= 120 * 8; i++) {
    S.stepPhysics(1 / 120, env);
    const v = getter();
    if (last > prev && last > v) peaks.push(i / 120);
    prev = last; last = v;
  }
  if (peaks.length < 2) return 0;
  const period = (peaks[peaks.length - 1] - peaks[0]) / (peaks.length - 1);
  return 1 / period;
}
console.log('heave', measure(() => st.y, () => { st.vy += 0.03; }).toFixed(3), 'Hz  (target 1.0)');
console.log('pitch', measure(() => st.p, () => { st.ap += 0.06; }).toFixed(3), 'Hz  (target 0.9)');
console.log('roll ', measure(() => st.r, () => { st.ar += 0.06; }).toFixed(3), 'Hz  (target 0.7)');
