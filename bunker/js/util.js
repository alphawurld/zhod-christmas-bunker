// util.js — small deterministic math helpers shared by every module (no three.js dependency).
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const remap = (x, a, b, c, d) => c + (d - c) * sat((x - a) / (b - a));
// Frame-rate independent exponential approach: x -> target with rate lambda (1/s).
export const damp = (x, target, lambda, dt) => x + (target - x) * (1 - Math.exp(-lambda * dt));
// Polynomial smooth minimum (k = blend width).
export const smin = (a, b, k) => { const h = sat(0.5 + 0.5 * (b - a) / k); return lerp(b, a, h) - k * h * (1 - h); };
export const smax = (a, b, k) => -smin(-a, -b, k);

// Seeded PRNG (mulberry32). Returns a function producing floats in [0,1).
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f());
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.gauss = () => { let u = 0, v = 0; while (u === 0) u = f(); v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
  f.sign = () => (f() < 0.5 ? -1 : 1);
  return f;
}

// Integer hash -> [0,1). Stable across machines (no Math.sin).
export function hash2i(x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function hash3i(x, y, z) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Gradient (Perlin) noise, 2D and 3D, seeded permutation. Output roughly in [-1,1].
const PERM = new Uint8Array(512);
{ const r = rng(20241225); const p = new Uint8Array(256); for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const g2 = (h, x, y) => { switch (h & 7) { case 0: return x + y; case 1: return x - y; case 2: return -x + y; case 3: return -x - y; case 4: return x; case 5: return -x; case 6: return y; default: return -y; } };
const g3 = (h, x, y, z) => { const u = h < 8 ? x : y; const v = h < 4 ? y : (h === 12 || h === 14 ? x : z); return ((h & 1) ? -u : u) + ((h & 2) ? -v : v); };
export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi;
  const X = xi & 255, Y = yi & 255;
  const aa = PERM[PERM[X] + Y], ab = PERM[PERM[X] + Y + 1], ba = PERM[PERM[X + 1] + Y], bb = PERM[PERM[X + 1] + Y + 1];
  const u = fade(xf), v = fade(yf);
  return lerp(lerp(g2(aa, xf, yf), g2(ba, xf - 1, yf), u), lerp(g2(ab, xf, yf - 1), g2(bb, xf - 1, yf - 1), u), v);
}
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z); const xf = x - xi, yf = y - yi, zf = z - zi;
  const X = xi & 255, Y = yi & 255, Z = zi & 255;
  const A = PERM[X] + Y, AA = PERM[A] + Z, AB = PERM[A + 1] + Z, B = PERM[X + 1] + Y, BA = PERM[B] + Z, BB = PERM[B + 1] + Z;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  return lerp(lerp(lerp(g3(PERM[AA], xf, yf, zf), g3(PERM[BA], xf - 1, yf, zf), u), lerp(g3(PERM[AB], xf, yf - 1, zf), g3(PERM[BB], xf - 1, yf - 1, zf), u), v),
    lerp(lerp(g3(PERM[AA + 1], xf, yf, zf - 1), g3(PERM[BA + 1], xf - 1, yf, zf - 1), u), lerp(g3(PERM[AB + 1], xf, yf - 1, zf - 1), g3(PERM[BB + 1], xf - 1, yf - 1, zf - 1), u), v), w);
}
export function fbm2(x, y, oct = 4, lac = 2.03, gain = 0.5) {
  let a = 1, f = 1, s = 0, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x * f + i * 17.31, y * f - i * 9.17); n += a; a *= gain; f *= lac; }
  return s / n;
}
export function ridged2(x, y, oct = 5, lac = 2.07, gain = 0.5) {
  let a = 1, f = 1, s = 0, n = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    let v = 1 - Math.abs(noise2(x * f + i * 31.7, y * f + i * 11.3)); v *= v; v *= w; w = sat(v * 2);
    s += a * v; n += a; a *= gain; f *= lac;
  }
  return s / n;
}
export function fbm3(x, y, z, oct = 4, lac = 2.03, gain = 0.5) {
  let a = 1, f = 1, s = 0, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f + i * 13.1, y * f - i * 7.7, z * f + i * 3.3); n += a; a *= gain; f *= lac; }
  return s / n;
}

// Piecewise-linear table: rows = [[x0, a, b, ...], [x1, ...], ...] sorted by x. Returns the interpolated row values.
export function table(rows, x, out = []) {
  const n = rows.length;
  if (x <= rows[0][0]) { for (let i = 1; i < rows[0].length; i++) out[i - 1] = rows[0][i]; return out; }
  if (x >= rows[n - 1][0]) { for (let i = 1; i < rows[n - 1].length; i++) out[i - 1] = rows[n - 1][i]; return out; }
  let k = 0; while (k < n - 2 && x > rows[k + 1][0]) k++;
  const r0 = rows[k], r1 = rows[k + 1]; const t = (x - r0[0]) / (r1[0] - r0[0]);
  for (let i = 1; i < r0.length; i++) out[i - 1] = r0[i] + (r1[i] - r0[i]) * t;
  return out;
}
// Cyclic table over the year: rows given as [day, ...]; wraps at 365.
export function tableYear(rows, day, out = []) {
  const n = rows.length;
  const d = ((day % 365) + 365) % 365;
  let k = n - 1;
  for (let i = 0; i < n; i++) if (rows[i][0] <= d) k = i;
  const r0 = rows[k], r1 = rows[(k + 1) % n];
  const x0 = r0[0], x1 = (k + 1 < n) ? r1[0] : r1[0] + 365;
  const t = (d - x0) / (x1 - x0);
  for (let i = 1; i < r0.length; i++) out[i - 1] = r0[i] + (r1[i] - r0[i]) * t;
  return out;
}
export const ease = (t) => t * t * (3 - 2 * t);
export const easeOut = (t) => 1 - (1 - t) * (1 - t);
export const fract = (x) => x - Math.floor(x);
// Shortest signed angular difference a-b in radians.
export const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
