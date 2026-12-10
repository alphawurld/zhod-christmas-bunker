// tools/canoe_geom.mjs — check the canoe's shape and its hydrostatics without a browser.
import { canoe } from '../bunker/js/canoe.js';
const S = canoe.shape;
const RHO = 1000, MASS = 30;
const half = S.halfBeam, sheer = S.sheerY, keel = S.keelY;
const HALF = S.LOA / 2;

console.log('--- the plan curve (half-beam, m) ---');
for (let x = -2.44; x <= 2.45; x += 0.4) console.log('  x=' + x.toFixed(2), 'b=' + half(x).toFixed(3), 'sheer=' + sheer(x).toFixed(3), 'keel=' + keel(x).toFixed(3));
console.log('max half beam', Math.max(...Array.from({length: 200}, (_, i) => half(-2.44 + 4.88 * i / 199))).toFixed(4));

function areaBelow(x, wl) {
  const b = Math.max(0.004, half(x)), y0 = keel(x), y1 = sheer(x);
  const half2 = S.sectionPoints(b, y0, y1 - y0, 60);
  const poly = [];
  for (const p of half2) poly.push([p[0], p[1]]);
  for (let i = half2.length - 2; i >= 1; i--) poly.push([-half2[i][0], half2[i][1]]);
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], c = poly[(i + 1) % poly.length];
    const ain = a[1] <= wl, cin = c[1] <= wl;
    if (ain && cin) area += 0.5 * (a[0] * c[1] - c[0] * a[1]);
    else if (ain !== cin) {
      const f = (wl - a[1]) / ((c[1] - a[1]) || 1);
      const ix = a[0] + f * (c[0] - a[0]);
      if (ain) area += 0.5 * (a[0] * wl - ix * a[1]); else area += 0.5 * (ix * wl - c[0] * a[1]);
    }
  }
  return Math.abs(area);
}
const volAt = (d) => { let v = 0; const n = 400; for (let i = 0; i < n; i++) v += areaBelow(-2.44 + 4.88 * (i + 0.5) / n, keel(-2.44 + 4.88 * (i + 0.5) / n) + d) * (4.88 / n); return v; };
let lo = 0, hi = 0.35;
for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (volAt(m) < MASS / RHO) lo = m; else hi = m; }
const draft = (lo + hi) / 2;
console.log('displaced volume at the draft', volAt(draft).toFixed(5), 'm3 (the boat needs', (MASS / RHO).toFixed(5) + ')');
console.log('design draft', (draft * 100).toFixed(2), 'cm   freeboard', ((S.DEPTH - draft) * 100).toFixed(1), 'cm');
let wp = 0; const n = 400;
for (let i = 0; i < n; i++) { const x = -2.44 + 4.88 * (i + 0.5) / n; wp += 2 * widthAt(x, draft) * (4.88 / n); }
function widthAt(x, d) {
  const b = Math.max(0.004, half(x)), y0 = keel(x), y1 = sheer(x);
  const sec = S.sectionPoints(b, y0, y1 - y0, 80);
  const wl = y0 + d;
  for (let i = 1; i < sec.length; i++) if (sec[i][1] >= wl) return sec[i][0];
  return 0;
}
console.log('waterplane area at that draft', wp.toFixed(3), 'm2');
