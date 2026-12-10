// wind.js — one physical wind field for the whole scene (neutral atmospheric surface layer + Taylor frozen turbulence).
//
// Model
//   mean wind at height h:  u(h) = U10 * ln(h/z0) / ln(10/z0),  z0 = 0.05 m
//   friction velocity:      u* = kappa * U10 / ln(10/z0),  kappa = 0.4
//   turbulence:             sigma_u = 2.4 u*,  sigma_v = 1.9 u*   (intensity ~0.18 at 10 m, ~0.3 at grass height)
//   gusts: a periodic pattern of eddies carried downwind at ~0.85 U10 (Taylor's frozen turbulence), a finer second layer that
//          moves slower (0.55 U10) so gusts change shape, eddies stretched 2:1 along the wind, and a Kolmogorov-like spectrum
//          (mode amplitude ~ K^(-11/6) in 2D => slope spectrum falling ~k^(-1/3) per octave).
// The pattern lives in ONE small periodic RGBA16F texture. The GPU samples it with linear filtering; the CPU below samples the
// same half-float bytes with the same bilinear filter, so a tree and the grass beside it always feel exactly the same gust.
import * as THREE from 'three';
import { G, U } from './globals.js';
import { rng, TAU, clamp, lerp, damp, angDiff } from './util.js';

export const WIND_N = 128;         // texture size (texels)
export const WIND_L1 = 256;        // period of the large-eddy layer, m
export const WIND_L2 = 64;         // period of the fine layer, m
const Z0 = 0.05, KAPPA = 0.4, LN = Math.log(10 / Z0);   // ln(10/z0) = 5.298317
const CARRY1 = 0.85, CARRY2 = 0.55;                      // advection speeds as a fraction of U10

function makeLayer(seed, K0, KMAX) {
  const r = rng(seed);
  const u = new Float32Array(WIND_N * WIND_N), v = new Float32Array(WIND_N * WIND_N);
  for (let ky = -KMAX; ky <= KMAX; ky++) for (let kx = 1; kx <= KMAX; kx++) {      // half plane: each wave counted once
    const K = Math.hypot(kx, ky);
    if (K < 1 || K > KMAX) continue;
    const amp = Math.pow(K, -11 / 6) / (1 + Math.pow(K0 / K, 4));                  // spectral peak at K0, Kolmogorov tail
    const ph = r() * TAU, s = r() < 0.5 ? -1 : 1;
    const ax = s * (-ky / K) * amp, ay = s * (kx / K) * amp;                       // velocity is perpendicular to k: divergence-free
    for (let y = 0; y < WIND_N; y++) for (let x = 0; x < WIND_N; x++) {
      const c = Math.cos(TAU * (kx * x + ky * y) / WIND_N + ph);
      const i = y * WIND_N + x; u[i] += ax * c; v[i] += ay * c;
    }
  }
  // normalise each component to unit variance
  for (const a of [u, v]) {
    let m = 0; for (let i = 0; i < a.length; i++) m += a[i]; m /= a.length;
    let s2 = 0; for (let i = 0; i < a.length; i++) { a[i] -= m; s2 += a[i] * a[i]; }
    const sd = Math.sqrt(s2 / a.length); for (let i = 0; i < a.length; i++) a[i] /= sd;
  }
  return { u, v };
}

export const wind = {
  U10: 2.2,                // mean wind at 10 m (m/s), eased toward the weather preset
  angle: 0.2,              // direction the wind blows toward, radians in the x-z plane: (cos, sin)
  baseAngle: 0.2,          // preset direction
  veer: 0, veerV: 0,       // slow veering (Ornstein-Uhlenbeck)
  off1: 0, off2: 0,        // advected distances (m)
  sigmaU: 0.2, sigmaV: 0.16, ustar: 0.1,
  gustNow: 0,              // current gust speed at the reference point (m/s), for the UI and audio
  data: null, half: null, tex: null,
  _r: rng(77123),

  init() {
    const a = makeLayer(1201, 5, 30), b = makeLayer(4477, 5, 30);
    const f = new Float32Array(WIND_N * WIND_N * 4);
    for (let i = 0; i < WIND_N * WIND_N; i++) { f[i * 4] = a.u[i]; f[i * 4 + 1] = a.v[i]; f[i * 4 + 2] = b.u[i]; f[i * 4 + 3] = b.v[i]; }
    const h = new Uint16Array(f.length);
    for (let i = 0; i < f.length; i++) h[i] = THREE.DataUtils.toHalfFloat(f[i]);
    // The CPU reads back the decoded half floats, i.e. exactly the bytes the GPU filters.
    for (let i = 0; i < f.length; i++) f[i] = THREE.DataUtils.fromHalfFloat(h[i]);
    this.data = f; this.half = h;
    const t = new THREE.DataTexture(h, WIND_N, WIND_N, THREE.RGBAFormat, THREE.HalfFloatType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
    this.tex = t; U.uWindTex.value = t;
  },

  // Bilinear sample of the periodic texture at texel-space position (px, py); identical to GL_LINEAR + GL_REPEAT.
  _bil(px, py, ch, out) {
    const N = WIND_N; const fx = px - 0.5, fy = py - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy); const tx = fx - x0, ty = fy - y0;
    const xa = ((x0 % N) + N) % N, xb = (xa + 1) % N, ya = ((y0 % N) + N) % N, yb = (ya + 1) % N;
    const d = this.data;
    const a = d[(ya * N + xa) * 4 + ch], b = d[(ya * N + xb) * 4 + ch], c = d[(yb * N + xa) * 4 + ch], e = d[(yb * N + xb) * 4 + ch];
    out[ch] = (a + (b - a) * tx) + ((c + (e - c) * tx) - (a + (b - a) * tx)) * ty;
    return out;
  },

  // Mean wind speed at height h (m above y = 0).
  meanAt(h) { return this.U10 * Math.log(Math.max(h, Z0) / Z0) / LN; },

  // Gust fluctuation at (x, z): out = [along-wind, across-wind, vertical] in m/s. Same formula as gustXZ() in glsl.js.
  gustAt(x, z, out) {
    const wx = Math.cos(this.angle), wz = Math.sin(this.angle);
    const al = x * wx + z * wz, ac = -x * wz + z * wx;
    const g = this._g || (this._g = [0, 0, 0, 0]);
    const s1 = (al - this.off1) * 0.5 / WIND_L1 * WIND_N, t1 = ac / WIND_L1 * WIND_N;
    const s2 = (al - this.off2) / WIND_L2 * WIND_N, t2 = ac / WIND_L2 * WIND_N;
    this._bil(s1, t1, 0, g); this._bil(s1, t1, 1, g); this._bil(s2, t2, 2, g); this._bil(s2, t2, 3, g);
    out[0] = (0.8660254 * g[0] + 0.5 * g[2]) * this.sigmaU;
    out[1] = (0.8660254 * g[1] + 0.5 * g[3]) * this.sigmaV;
    out[2] = 1.2 * (g[2] * g[1] - g[0] * g[3]) * this.ustar;
    return out;
  },

  // Full wind vector at a world position (mean + gust). Writes into out {x,y,z} and returns it.
  windAt(x, y, z, out) {
    const g = this.gustAt(x, z, this._o || (this._o = [0, 0, 0]));
    const wx = Math.cos(this.angle), wz = Math.sin(this.angle);
    const m = this.meanAt(y) + g[0];
    out.x = wx * m - wz * g[1]; out.y = g[2]; out.z = wz * m + wx * g[1];
    return out;
  },
  speedAt(x, y, z) { const o = this.windAt(x, y, z, this._s || (this._s = {})); return Math.hypot(o.x, o.z); },

  update(dt, targetU10, targetAngle) {
    this.U10 = damp(this.U10, targetU10, 0.9, dt);
    this.baseAngle = damp(this.baseAngle, targetAngle, 0.25, dt);
    // slow veering: an Ornstein-Uhlenbeck wander of the direction around the preset's. The pair (veer, veerV) has the stationary
    // spread sig * sqrt(tau * tauV / 2) = 0.25 rad (14 deg, one standard deviation) and turns about 12 deg in ten seconds: the
    // rain and the snow lean one way for a while and then another, without swinging from side to side.
    const r = this._r; const tau = 45, tauV = 8, sig = 0.0186;
    this.veerV += (-this.veer / tau - this.veerV / tauV) * dt + sig * Math.sqrt(dt) * r.gauss();
    this.veer += this.veerV * dt;
    this.angle = this.baseAngle + this.veer;
    this.ustar = KAPPA * this.U10 / LN;                 // u* = kappa U10 / ln(10/z0)
    this.sigmaU = 2.4 * this.ustar; this.sigmaV = 1.9 * this.ustar;   // sigma_u = 2.4 u*, sigma_v = 1.9 u*
    // Taylor's frozen turbulence: the pattern is carried downwind
    this.off1 = (this.off1 + CARRY1 * this.U10 * dt) % (2 * WIND_L1);
    this.off2 = (this.off2 + CARRY2 * this.U10 * dt) % WIND_L2;
    U.uWindU10.value = this.U10;
    U.uWindDir.value.set(Math.cos(this.angle), Math.sin(this.angle));
    U.uWindOff1.value.set(this.off1, 0); U.uWindOff2.value.set(this.off2, 0);
    U.uWindSigma.value.set(this.sigmaU, this.sigmaV); U.uWindStar.value = this.ustar;
    // current gust at the cabin, for the UI and the audio
    const g = this.gustAt(0, 6, this._o2 || (this._o2 = [0, 0, 0]));
    this.gustNow = Math.max(0, this.U10 + g[0]);
  },
  // Jump straight to a steady state (used at start-up so the first frame is already settled).
  settle(targetU10, targetAngle) {
    this.U10 = targetU10; this.baseAngle = targetAngle; this.angle = targetAngle; this.veer = 0; this.veerV = 0;
    this.update(0, targetU10, targetAngle);
  },
};
