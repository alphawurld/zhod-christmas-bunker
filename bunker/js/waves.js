// waves.js — one wave model shared by the GPU (the lake surface) and the CPU (everything that floats: canoe, buoys, ducks, loon, lily pads, leaves).
import * as THREE from 'three';
import { G, U } from './globals.js';
import { heightAt } from './heightfield.js';
import { register } from './registry.js';
import { damp, rng, TAU, smoothstep, sat } from './util.js';

export const WAVES_N = 24;
const G_ACC = 9.81;

// ---- the rules ----------------------------------------------------------------------------------------------
// Deep-water dispersion:  omega = sqrt(g k).  Long swells outrun chop.
// Fetch-limited growth (JONSWAP):  Hs = 1.6e-3 * U * sqrt(F / g),  peak frequency omega_p = 22 * (g^2 / (U F))^(1/3).
// U is the mean wind at 10 m; F is the effective fetch. The brief asks for waves of about 0.6 m in a storm (13 m/s), which this law
// gives for F of about 8 km (a 180 m lake alone would physically give about 9 cm). The growth law, the dispersion and the steepness
// are real; the storm height is the brief's. It is listed in the README.
//
// The sea state is a sum of N plane waves with significant height Hs = 4 sqrt(sum(a_i^2 / 2)).
// A real wind sea is not one fixed set of wave trains that turns and stretches with the wind: when the wind changes, the old
// waves die down and new ones grow in the new direction, and the pattern never slides sideways. So the model keeps a fixed bank
// of WAVES_N wave trains (wavelength, direction and phase never change) and moves only their amplitudes: each train's share
// follows the wind's direction (a Gaussian spread around it) and its peak wavelength (a log-normal spectrum around it).
// Nothing in the pattern rotates or stretches when the wind changes.
// Waves die out in the shallows: amplitude * smoothstep(0.05, 1.1, depth).
const FETCH = 8200;
const TH0 = 0.65;              // rad: the middle of the weather presets' wind directions (0.15 .. 1.15)
const TH_SPAN = 0.95;          // rad: the bank's directions lie within +-TH_SPAN of TH0
const TH_SIGMA = 0.60;         // rad: directional spread around the wind
const LAM0 = 1.2, LAM1 = 16;   // m: the bank's wavelengths, log-spaced
const LAM_SIGMA = 0.45;        // spectral width in ln(wavelength / peak wavelength)
const PLATE = 7.0;             // m: the size of the ice plates

// Lake-bed height grid shared by the shader and the CPU (same bytes, same bilinear filter).
const BED = { x0: -112, z0: 18, cell: 0.5, nx: 449, nz: 285 };

// GLSL: the same sum, the same fade, the same ice cover. uWave = (kx, kz, phase, amplitude); the phase is wrapped on the CPU,
// so it stays precise for hours. uWaveGeo is the share of each train that the lake's mesh can carry (the grid is 0.75 m).
export const GLSL_WAVES = /* glsl */`
#define WAVES_N ${WAVES_N}
uniform vec4 uWave[WAVES_N];
uniform float uWaveGeo[WAVES_N];
uniform sampler2D uBedTex;
uniform vec4 uBedRect;     // (x0, z0, cell, 0)
uniform vec2 uBedSize;     // (nx, nz)
uniform sampler2D uPlateTex;   // the ice plates: (distance to the plate's nucleus / 1.2, the plate's number, distance to its border / 0.8)
uniform float uIce;
float bedHeight(vec2 xz) {
  vec2 g = clamp((xz - uBedRect.xy) / uBedRect.z, vec2(0.0), uBedSize - 1.001);
  ivec2 i = ivec2(floor(g)); vec2 f = g - vec2(i);
  float a = texelFetch(uBedTex, i, 0).r, b = texelFetch(uBedTex, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uBedTex, i + ivec2(0, 1), 0).r, d = texelFetch(uBedTex, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float waveFade(vec2 xz) { return smoothstep(0.05, 1.1, -bedHeight(xz)); }
float waveSum(vec2 xz) { float h = 0.0; for (int i = 0; i < WAVES_N; i++) h += uWave[i].w * sin(dot(uWave[i].xy, xz) + uWave[i].z); return h; }
float waveGeoSum(vec2 xz) { float h = 0.0; for (int i = 0; i < WAVES_N; i++) h += uWaveGeo[i] * sin(dot(uWave[i].xy, xz) + uWave[i].z); return h; }
float waveHeight(vec2 xz) { return waveFade(xz) * waveGeoSum(xz); }
vec2 waveGrad(vec2 xz) { vec2 g = vec2(0.0); for (int i = 0; i < WAVES_N; i++) g += uWave[i].xy * (uWave[i].w * cos(dot(uWave[i].xy, xz) + uWave[i].z)); return g; }
// ---- the ice cover: every plate grows outward from its own nucleus until it meets its neighbours; the shallow water goes first
float iceGrow(float id, float depth) { return clamp((uIce * 1.2 - (0.72 * id + 0.22 * (1.0 - smoothstep(0.15, 1.4, depth)))) / 0.22, 0.0, 1.5); }
vec3 plateAt(vec2 xz) {
  vec2 g = clamp((xz - uBedRect.xy) / uBedRect.z, vec2(0.0), uBedSize - 1.001);
  return texture2D(uPlateTex, (g + 0.5) / uBedSize).xyz;
}
// 0..1: is there ice at xz (the plain cover: the vertex shader and the CPU use this one; the fragment shader adds the ragged front)
float iceCover(vec2 xz) {
  if (uIce <= 0.001) return 0.0;
  vec3 pm = plateAt(xz);
  float front = iceGrow(pm.y, -bedHeight(xz)) * 1.15;
  return smoothstep(front, front - 0.07, pm.x);
}
`;

export const waves = {
  Hs: 0.1, angle: 0.2, ice: 0, lambdaP: 4, omegaP: 3, ampSum: 0,
  k: new Float64Array(WAVES_N), omega: new Float64Array(WAVES_N), amp: new Float64Array(WAVES_N), phi0: new Float64Array(WAVES_N),
  kx: new Float64Array(WAVES_N), kz: new Float64Array(WAVES_N), ph: new Float64Array(WAVES_N),
  lam: new Float64Array(WAVES_N), th: new Float64Array(WAVES_N), geoW: new Float64Array(WAVES_N), geo: new Float64Array(WAVES_N), w: new Float64Array(WAVES_N),
  bed: null, bedTex: { value: null },
  plateF1: null, plateId: null, plateBd: null, plateTex: { value: null },
  uWave: { value: Array.from({ length: WAVES_N }, () => new THREE.Vector4()) },
  uWaveGeo: { value: new Float32Array(WAVES_N) },
  uBedRect: { value: new THREE.Vector4(BED.x0, BED.z0, BED.cell, 0) },
  uBedSize: { value: new THREE.Vector2(BED.nx, BED.nz) },
  uniforms: null,

  init() {
    const r = rng(4242);
    for (let i = 0; i < WAVES_N; i++) {
      // the bank: wavelengths log-spaced, directions spread by the golden angle, so no two trains line up
      const f = (i + 0.5) / WAVES_N, u = (i * 0.6180339887) % 1;
      const lam = LAM0 * Math.pow(LAM1 / LAM0, f), th = TH0 + TH_SPAN * (2 * u - 1);
      const k = TAU / lam;
      this.lam[i] = lam; this.th[i] = th; this.k[i] = k; this.omega[i] = Math.sqrt(G_ACC * k);
      this.kx[i] = Math.cos(th) * k; this.kz[i] = Math.sin(th) * k;
      this.geoW[i] = smoothstep(1.7, 3.2, lam);            // the mesh is 0.75 m: shorter trains would only alias on it
      this.phi0[i] = r() * TAU; this.ph[i] = this.phi0[i];
    }
    const n = BED.nx * BED.nz, bed = this.bed = new Float32Array(n);
    for (let j = 0; j < BED.nz; j++) for (let i = 0; i < BED.nx; i++) bed[j * BED.nx + i] = heightAt(BED.x0 + i * BED.cell, BED.z0 + j * BED.cell);
    const t = new THREE.DataTexture(bed, BED.nx, BED.nz, THREE.RedFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
    this.bedTex.value = t;
    this._plates();
    this.uniforms = { uWave: this.uWave, uWaveGeo: this.uWaveGeo, uBedTex: this.bedTex, uBedRect: this.uBedRect, uBedSize: this.uBedSize, uPlateTex: this.plateTex };
    this.settle();
    G.waves = this; G.add((dt) => this.update(dt));
  },

  // The ice plates: a jittered grid of nuclei over the lake. For every grid point: the distance to the nearest nucleus (F1), the
  // nucleus's number, and the distance to the border with the next plate (F2 - F1). Baked once; the shader and the CPU read the
  // same bytes, so the ice the water shader draws and the flat water under it always agree.
  _plates() {
    const nx = BED.nx, nz = BED.nz, r = rng(7331);
    const x1 = BED.x0 + (nx - 1) * BED.cell, z1 = BED.z0 + (nz - 1) * BED.cell;
    const cx0 = Math.floor(BED.x0 / PLATE) - 1, cx1 = Math.floor(x1 / PLATE) + 1, cz0 = Math.floor(BED.z0 / PLATE) - 1, cz1 = Math.floor(z1 / PLATE) + 1;
    const W = cx1 - cx0 + 1, H = cz1 - cz0 + 1;
    const sx = new Float32Array(W * H), sz = new Float32Array(W * H), sid = new Float32Array(W * H);
    for (let k = 0; k < W * H; k++) { sx[k] = 0.2 + 0.6 * r(); sz[k] = 0.2 + 0.6 * r(); sid[k] = r(); }
    const f1 = this.plateF1 = new Float32Array(nx * nz), id = this.plateId = new Float32Array(nx * nz), bd = this.plateBd = new Float32Array(nx * nz);
    const data = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const px = (BED.x0 + i * BED.cell) / PLATE, pz = (BED.z0 + j * BED.cell) / PLATE;
      const ci = Math.floor(px) - cx0, cj = Math.floor(pz) - cz0;
      let d1 = 9, d2 = 9, best = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const k = (cj + dj) * W + (ci + di);
        const dx = cx0 + ci + di + sx[k] - px, dz = cz0 + cj + dj + sz[k] - pz, d = Math.sqrt(dx * dx + dz * dz);
        if (d < d1) { d2 = d1; d1 = d; best = sid[k]; } else if (d < d2) d2 = d;
      }
      const o = j * nx + i;
      f1[o] = Math.min(d1 / 1.2, 1); id[o] = best; bd[o] = Math.min((d2 - d1) / 0.8, 1);
      data[o * 4] = Math.round(f1[o] * 255); data[o * 4 + 1] = Math.round(id[o] * 255); data[o * 4 + 2] = Math.round(bd[o] * 255); data[o * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
    this.plateTex.value = t;
  },

  // lake-bed height (m) with the same bilinear filter as the shader
  bedAt(x, z) {
    let gx = (x - BED.x0) / BED.cell, gz = (z - BED.z0) / BED.cell;
    gx = Math.min(Math.max(gx, 0), BED.nx - 1.001); gz = Math.min(Math.max(gz, 0), BED.nz - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, n = BED.nx, b = this.bed, o = j * n + i;
    const a = b[o], bb = b[o + 1], c = b[o + n], d = b[o + n + 1];
    return (a + (bb - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
  },
  depthAt(x, z) { return -this.bedAt(x, z); },
  fadeAt(x, z) { return smoothstep(0.05, 1.1, -this.bedAt(x, z)); },

  // The ice plates at x, z: out = [distance to the nucleus / 1.2, the plate's number, distance to its border / 0.8] (bilinear, as the shader).
  plateAt(x, z, out) {
    let gx = (x - BED.x0) / BED.cell, gz = (z - BED.z0) / BED.cell;
    gx = Math.min(Math.max(gx, 0), BED.nx - 1.001); gz = Math.min(Math.max(gz, 0), BED.nz - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, n = BED.nx, o = j * n + i;
    const w00 = (1 - fx) * (1 - fz), w10 = fx * (1 - fz), w01 = (1 - fx) * fz, w11 = fx * fz;
    const a = this.plateF1, b = this.plateId, c = this.plateBd;
    out[0] = a[o] * w00 + a[o + 1] * w10 + a[o + n] * w01 + a[o + n + 1] * w11;
    out[1] = b[o] * w00 + b[o + 1] * w10 + b[o + n] * w01 + b[o + n + 1] * w11;
    out[2] = c[o] * w00 + c[o + 1] * w10 + c[o + n] * w01 + c[o + n + 1] * w11;
    return out;
  },
  // 0..1: is there ice at x, z (the same rule as iceCover() in the shader)
  iceCover(x, z) {
    if (this.ice <= 0.001) return 0;
    const pm = this.plateAt(x, z, this._pm || (this._pm = [0, 0, 0]));
    const grow = Math.min(Math.max((this.ice * 1.2 - (0.72 * pm[1] + 0.22 * (1 - smoothstep(0.15, 1.4, -this.bedAt(x, z))))) / 0.22, 0), 1.5);
    const front = grow * 1.15;
    return 1 - smoothstep(front - 0.07, front, pm[0]);
  },

  // significant wave height the wind can hold (m)
  target(U) { return 1.6e-3 * U * Math.sqrt(FETCH / G_ACC); },

  _params() {
    const g = G_ACC, Hs = this.Hs;
    const U = Math.max(Hs / (1.6e-3 * Math.sqrt(FETCH / g)), 0.05);   // the wind that holds this sea state (so steepness stays put while it builds)
    const wp = 22 * Math.cbrt(g * g / (U * FETCH)), kp = wp * wp / g, lp = TAU / kp;
    const s = 1 - this.ice;                                           // solid ice holds the water still
    let w2 = 0;
    for (let i = 0; i < WAVES_N; i++) {
      let d = this.th[i] - this.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
      const e = Math.log(this.lam[i] / lp) / LAM_SIGMA;
      const w = Math.exp(-(d / TH_SIGMA) * (d / TH_SIGMA) - 0.5 * e * e);   // this train's share of the wind's energy
      this.w[i] = w; w2 += w * w;
    }
    const nrm = Hs * s / Math.sqrt(8 * Math.max(w2, 1e-12));           // Hs = 4 sqrt(sum(a^2 / 2))
    let sum = 0;
    for (let i = 0; i < WAVES_N; i++) { this.amp[i] = this.w[i] * nrm; this.geo[i] = this.amp[i] * this.geoW[i]; sum += this.amp[i]; }
    this.lambdaP = lp; this.omegaP = wp; this.ampSum = sum;
  },
  _upload() {
    for (let i = 0; i < WAVES_N; i++) { this.uWave.value[i].set(this.kx[i], this.kz[i], this.ph[i], this.amp[i]); this.uWaveGeo.value[i] = this.geo[i]; }
  },

  update(dt) {
    const w = G.wind, Hs = this.target(Math.max(w.U10, 0.05));
    this.Hs = damp(this.Hs, Hs, Hs > this.Hs ? 0.45 : 0.28, dt);      // the sea takes time to build and longer to lie down
    this.angle = w.angle;                                             // the trains themselves never turn: their shares follow the wind (see _params)
    this.ice = G.climate ? G.climate.cover : 0;
    this._params();
    for (let i = 0; i < WAVES_N; i++) { let p = (this.ph[i] - this.omega[i] * dt) % TAU; if (p < 0) p += TAU; this.ph[i] = p; }
    this._upload();
  },
  // jump straight to the settled state (after a weather or season change)
  settle() {
    this.Hs = this.target(Math.max(G.wind.U10, 0.05)); this.angle = G.wind.angle; this.ice = G.climate ? G.climate.cover : 0;
    this._params(); this._upload();
  },

  // Water surface height (m, relative to the lake level 0) at x, z and time t (default: now).
  heightAt(x, z, t = G.time) {
    const f = this.fadeAt(x, z); if (f <= 0) return 0;
    const c = this.iceCover(x, z); if (c >= 1) return 0;
    const dt = t - G.time; let h = 0;
    for (let i = 0; i < WAVES_N; i++) h += this.amp[i] * Math.sin(this.kx[i] * x + this.kz[i] * z + this.ph[i] - this.omega[i] * dt);
    return h * f * (1 - c);
  },
  // Unit surface normal at x, z.
  normalAt(x, z, out = {}, t = G.time) {
    const f = this.fadeAt(x, z) * (1 - this.iceCover(x, z)), dt = t - G.time; let gx = 0, gz = 0;
    for (let i = 0; i < WAVES_N; i++) { const c = this.amp[i] * Math.cos(this.kx[i] * x + this.kz[i] * z + this.ph[i] - this.omega[i] * dt); gx += this.kx[i] * c; gz += this.kz[i] * c; }
    const nx = -gx * f, nz = -gz * f, l = Math.hypot(nx, 1, nz);
    out.x = nx / l; out.y = 1 / l; out.z = nz / l; return out;
  },
};

register('waves', async (progress) => { progress(0.2, 'Reading the lake bed'); waves.init(); });
