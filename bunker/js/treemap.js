// treemap.js — where every tree stands: jittered grids thinned by the forest mask, species chosen by habitat, plus the
// hand-placed trees around the clearing. Pure math (no three.js), so the map can be checked in Node.
import { heightAt, lakeDist, clearingDist, forestMask, slopeAt, GROUND } from './heightfield.js';
import { rng, fbm2, smoothstep, lerp, TAU } from './util.js';
import { SHOTS } from './shots.js';

export const SPECIES = ['fir', 'spruce', 'pine', 'maple', 'birch', 'aspen', 'serviceberry'];
export const H_RANGE = { fir: [11, 19], spruce: [12, 22], pine: [17, 27], maple: [11, 19], birch: [11, 17], aspen: [13, 20], serviceberry: [3, 5.5] };

// Hand-placed trees: [x, z, species, height (m), hero]. Everything else grows from the forest mask.
export const HERO_TREES = [
  [-4.9, 12.7, 'maple', 7.6, 1],            // the hero maple by the porch steps (it holds the leaf of the macro shot)
  [15.6, -12.6, 'spruce', 22, 0],           // the big spruce behind the cabin's east side
  [-14.6, -11.8, 'fir', 17, 0],
  [2.2, -17.2, 'spruce', 19.5, 0],          // the backdrop behind the cabin and the chimney
  [-4.2, -15.6, 'maple', 13.5, 0],
  [8.6, -16.2, 'birch', 14.5, 0],
  [-9.8, -18.6, 'fir', 16, 0],
  [12.2, -20.8, 'pine', 24, 0],
  [16.6, 2.6, 'birch', 13, 0], [18.1, 3.9, 'birch', 11.5, 0], [15.4, 0.7, 'birch', 12.2, 0],       // a birch clump east of the lawn, behind the clothesline
  [-17.2, 4.2, 'birch', 14, 0], [-18.7, 7.6, 'birch', 12.5, 0],                                   // behind the snowman
  [-21.5, 26.5, 'pine', 25, 0],                                                                      // a lone white pine on the west shore
  [23.5, 22.5, 'pine', 23, 0],                                                                      // and one on the east shore
  [-12.5, -9.5, 'serviceberry', 4.2, 0], [11.5, -9.2, 'serviceberry', 3.8, 0],                      // by the back corners
  [-24.5, -6.5, 'aspen', 16, 0], [-26.5, -3.5, 'aspen', 17.5, 0], [-23.5, -1.5, 'aspen', 15, 0],    // an aspen stand at the meadow's edge
];

// Places where no tree may stand: [x, z, radius]. Camera paths and the first part of their sight lines, and the props on the lawn.
const KEEP = [];
function keep(x, z, r) { KEEP.push(x, z, r); }
for (const k in SHOTS) {
  const s = SHOTS[k];
  for (let i = 0; i <= 6; i++) { const t = i / 6; keep(lerp(s.from[0], s.to[0], t), lerp(s.from[2], s.to[2], t), 3.2); }
  for (const t of [0.1, 0.2, 0.3, 0.4]) {
    keep(lerp(s.from[0], s.lookFrom[0], t), lerp(s.from[2], s.lookFrom[2], t), 2.2);
    keep(lerp(s.to[0], s.lookTo[0], t), lerp(s.to[2], s.lookTo[2], t), 2.2);
  }
}
for (const p of [[-9.4, 17.2, 3.5], [11.2, 15.2, 2.5], [7.5, 20.5, 2], [4.6, 14.2, 2.5], [-6.2, 15.6, 2], [3.4, 11.2, 1.5], [-10.2, -3.2, 2],
  [8.8, -3.4, 2.6], [-7.5, -3.2, 2.6], [14, 13.5, 2], [21, 10, 2], [17.5, 11.75, 2.5]]) keep(p[0], p[1], p[2]);
for (let z = 10; z <= 40; z += 2) keep(0, z, 2.4);                       // the path and the dock
export function keepOut(x, z) {
  if (Math.abs(x) > 90 || z < -70 || z > 110) return 1;
  for (let i = 0; i < KEEP.length; i += 3) { const dx = x - KEEP[i], dz = z - KEEP[i + 1]; if (dx * dx + dz * dz < KEEP[i + 2] * KEEP[i + 2]) return 0; }
  return 1;
}
// The east side of the lawn (clothesline, feeder, hot tub) stays open: only the hand-placed birches and pine stand there.
export function eastOpen(x, z) { return smoothstep(9.5, 13, x) * smoothstep(29, 24, x) * smoothstep(-14, -9, z) * smoothstep(27, 21, z); }

// Species by habitat: pines on the shore, fir and spruce on the higher ground, maple on the lower slopes, birch and aspen in stands,
// serviceberry at the forest edge.
export function pickSpecies(x, z, d, h, r) {
  const shore = smoothstep(30, 8, d), up = smoothstep(6, 38, h - GROUND), edge = 1 - smoothstep(4, 30, clearingDist(x, z));
  const stand = fbm2(x * 0.011 + 3.1, z * 0.011 - 7.7, 3);
  const w = [
    0.26 + 0.26 * up,                                            // fir
    0.26 + 0.22 * up - 0.20 * shore,                             // spruce
    0.04 + 0.80 * shore,                                         // pine
    0.17 * (1 - 0.7 * up) * (1 - shore),                         // maple
    0.10 + 0.30 * smoothstep(0.08, 0.45, stand),                 // birch
    0.05 + 0.50 * smoothstep(0.10, 0.50, -stand),                // aspen
    0.03 + 0.20 * edge,                                          // serviceberry
  ];
  let sum = 0; for (const v of w) sum += v;
  let t = r() * sum;
  for (let i = 0; i < w.length; i++) { t -= w[i]; if (t <= 0) return i; }
  return 0;
}

/** The whole forest. Returns typed arrays: x, y, z, h (height), sp (species index), rot, seed, tint, hero (0/1), trunkR. */
export function placeTrees() {
  const r = rng(20241224);
  const xs = [], ys = [], zs = [], hs = [], sp = [], rot = [], seed = [], tint = [], hero = [];
  const add = (x, z, s, h, isHero) => {
    xs.push(x); ys.push(heightAt(x, z)); zs.push(z); hs.push(h); sp.push(s); rot.push(r() * TAU); seed.push(r()); tint.push(r()); hero.push(isHero);
  };
  for (const t of HERO_TREES) add(t[0], t[1], SPECIES.indexOf(t[2]), t[3], t[4]);
  // three rings of jittered grids around the cabin: dense near, coarser far (the far ones are impostors)
  for (const [r0, r1, step] of [[0, 150, 5.6], [150, 330, 8.2], [330, 820, 13.5]]) {
    const n = Math.ceil(r1 / step);
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const x = (i + 0.5 + (r() - 0.5) * 0.6) * step, z = (j + 0.5 + (r() - 0.5) * 0.6) * step + 20;
      const rr = Math.hypot(x, z - 20);
      if (rr < r0 || rr >= r1) continue;
      const d = lakeDist(x, z); if (d < 3) continue;
      const f = forestMask(x, z) * (1 - 0.93 * eastOpen(x, z)) * keepOut(x, z);
      if (r() > f) continue;
      const h = heightAt(x, z);
      const s = pickSpecies(x, z, d, h, r), [lo, hi] = H_RANGE[SPECIES[s]];
      // young trees at the forest edge and stunted ones near the tree line
      const size = lerp(lo, hi, Math.pow(r(), 1.35)) * (0.62 + 0.38 * smoothstep(4, 34, clearingDist(x, z))) * (1 - 0.45 * smoothstep(80, 130, h));
      add(x, z, s, size, 0);
    }
  }
  const N = xs.length, F = (a) => Float32Array.from(a), B = (a) => Uint8Array.from(a);
  const trunkR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const k = SPECIES[sp[i]] === 'birch' ? 0.62 : SPECIES[sp[i]] === 'aspen' ? 0.72 : SPECIES[sp[i]] === 'serviceberry' ? 0.5 : 1;
    trunkR[i] = (0.05 + 0.0085 * hs[i]) * k;
  }
  return { n: N, x: F(xs), y: F(ys), z: F(zs), h: F(hs), sp: B(sp), rot: F(rot), seed: F(seed), tint: F(tint), hero: B(hero), trunkR };
}
