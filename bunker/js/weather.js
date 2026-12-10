// weather.js — what falls from the sky: the rate, the phase, the size of the drops and flakes, and the particle simulation
// that carries them through the same wind field as the trees and the grass. No three.js here, so it also runs in Node tests.
//
// Physics
//   * Rate. The preset (light 2, heavy 7, storm 16 mm/h) is only the mean of a stochastic process: a log-normal
//     Ornstein-Uhlenbeck wander (correlation 38 s, sigma 0.5) plus passing shower cells and dry slots. The rain eases off,
//     may stop for a moment and comes back harder, without a pattern you can learn.
//   * Phase. The snow fraction follows the wet-bulb temperature (Stull 2011), not the dry-bulb: at 1.5 C and 95 % humidity
//     it is rain.
//   * Drop sizes. Marshall-Palmer, N(D) = N0 exp(-Lambda D) with Lambda = 4.1 R^-0.21 /mm, sampled by mass, so the streaks
//     you see are the drops that carry the water: D = u / Lambda with u ~ Gamma(4, 1). No drop is larger than 5.5 mm.
//   * Fall speed. Terminal velocity of a raindrop (Atlas & Ulbrich fit to Gunn & Kinzer): v = 9.65 - 10.3 exp(-0.6 D) m/s.
//   * Motion. Every drop and flake is a particle. Its velocity relaxes to (wind - v_t) with the time constant v_t / g, and the
//     wind is the shared field (log law + gusts) at the particle's own position. Nothing is a looping texture, so no drop ever
//     moves backwards against the wind.
//   * Snow. A flake falls at 0.55 + 0.11 d m/s (d in mm), follows the wind almost at once and flutters on its own: two
//     detuned waves per axis, a few centimetres wide, different for every flake.
//   * Evaporation. Below the cloud the small drops vanish in dry air: the driest air removes drops under about 0.8 mm.
import { G, Q } from './globals.js';
import { rng, sat, clamp } from './util.js';
import { HX, HZ, ROOF, RIDGE, PITCH, FLOOR, LEANTO } from './layout.js';

const TAN = Math.tan(PITCH), G_ACC = 9.81;
const BOX_R = [22, 18, 22], BOX_S = [20, 16, 20];      // the volume round the camera the drops and flakes live in (m)
const BASE_R = Q.low ? 5000 : 14000, BASE_S = Q.low ? 4500 : 12000;      // drawn at a 360-line reference picture
export const RES_MAX = 2.0;                           // a 1080-line picture draws 1.73 times as many streaks as a 360-line one, each 1.73 times as wide
const GN = 32, GSTEP = 1.5;                           // the gusts are read from a 32 x 32 grid, 1.5 m apart (48 m: the whole box), refreshed every frame
const FADE = 0.05;                                    // a drop fades in over this much of the rate scale
const D_MAX = 5.5;                                    // mm: larger drops break up

// ---- microphysics ---------------------------------------------------------------------------------------------------
/** Marshall-Palmer slope (1/mm) for a rain rate R (mm/h). */
export function lambdaMP(R) { return 4.1 * Math.pow(Math.max(R, 0.05), -0.21); }
/** Terminal velocity (m/s) of a raindrop of diameter D (mm). */
export function vTerm(D) { return Math.max(0.2, 9.65 - 10.3 * Math.exp(-0.6 * D)); }
/** Mass-weighted mean drop diameter (mm). */
export function meanDrop(R) { return 4 / lambdaMP(R); }
/** Mean terminal velocity (m/s) of the drops that carry the water. */
export function meanFall(R) { const l = lambdaMP(R); return 9.65 - 10.3 * Math.pow(l / (l + 0.6), 4); }
/** Wet-bulb temperature (C) from the dry-bulb T (C) and relative humidity rh (0..1): Stull (2011). */
export function wetBulb(T, rh) {
  const h = clamp(rh, 0.01, 1) * 100;
  return T * Math.atan(0.151977 * Math.sqrt(h + 8.313659)) + Math.atan(T + h) - Math.atan(h - 1.676331) + 0.00391838 * Math.pow(h, 1.5) * Math.atan(0.023101 * h) - 4.686035;
}
/** Share of the precipitation that falls as snow. */
export function snowFraction(T, rh) { return sat((1.2 - wetBulb(T, rh)) / 1.2); }
/** Terminal velocity (m/s) of a snowflake of diameter d (mm). */
export function vSnow(d) { return 0.55 + 0.11 * d; }
/** How many more streaks a picture h pixels tall draws than a 360-line one, and how wide the thinnest is (px). */
export function resScale(h) { return clamp(Math.pow(Math.max(h, 1) / 360, 0.5), 1, RES_MAX); }
export function minPx(h) { return 1.5 * Math.pow(Math.max(h, 1) / 360, 0.5); }

// ---- where the roofs are --------------------------------------------------------------------------------------------
const HXS = HX + ROOF.over, HZS = HZ + ROOF.rake;
const LX0 = LEANTO.x0, LX1 = LEANTO.x1, LZ0 = LEANTO.z0, LZ1 = LEANTO.z1, LWY = LEANTO.wallY, LEY = LEANTO.edgeY;
/** Under the cabin's roofs: no rain or snow gets in. */
export function sheltered(x, y, z) {
  if (Math.abs(x) < HXS && Math.abs(z) < HZS && y < RIDGE - Math.abs(x) * TAN + 0.15) return true;
  if (x > LX0 && x < LX1 && z > LZ0 && z < LZ1 && y < LWY + (LEY - LWY) * (x - LX0) / (LX1 - LX0) + 0.15) return true;
  return false;
}

// ---- the rate: unpredictable, but not random noise ------------------------------------------------------------------
const r = rng(20261205);
export const weather = {
  R: 0,              // the rate reaching the ground right now (mm/h of water)
  mean: 0,           // the same, smoothed over about eight seconds
  trend: 0,          // d(ln R)/dt (1/s): positive when the rain is picking up
  x: 0, cells: [], nextCell: 12, time: 0,
  /** Start again from the preset with no wander (a jump of the date or the weather). */
  reset(synoptic) { this.x = 0; this.cells.length = 0; this.nextCell = 8 + 10 * r(); this.R = synoptic; this.mean = synoptic; this.trend = 0; },
  update(dt, synoptic) {
    if (!(synoptic > 0.02)) { this.R = 0; this.mean = 0; this.trend = 0; this.cells.length = 0; this.x *= Math.exp(-dt / 4); return; }
    const tau = 38, sig = 0.5;
    this.x = clamp(this.x + (-this.x * dt / tau + sig * Math.sqrt(2 * dt / tau) * r.gauss()), -1.6, 1.6);
    this.nextCell -= dt;
    if (this.nextCell <= 0) { this.nextCell = 14 + 30 * r(); this.cells.push({ t: 0, dur: 6 + 12 * r(), amp: (r() < 0.55 ? 1 : -1) * (0.35 + 0.9 * r()) }); }
    let bump = 0;
    for (let i = this.cells.length - 1; i >= 0; i--) {
      const c = this.cells[i]; c.t += dt;
      const u = (c.t - c.dur) / (c.dur * 0.45);
      bump += c.amp * Math.exp(-u * u);
      if (c.t > c.dur * 2.4) this.cells.splice(i, 1);
    }
    this.R = synoptic * clamp(Math.exp(this.x + bump), 0.03, 3.2);
    const prev = this.mean;
    this.mean += (this.R - this.mean) * (1 - Math.exp(-dt / 8));
    this.trend = prev > 0.02 && this.mean > 0.02 ? Math.log(this.mean / prev) / Math.max(dt, 1e-3) : 0;
  },
};
G.weather = weather;

// ---- the particles --------------------------------------------------------------------------------------------------
const gU = new Float32Array(GN * GN), gV = new Float32Array(GN * GN), gW = new Float32Array(GN * GN);
const LNT = new Float32Array(130);                     // ln(h / z0) / ln(10 / z0), h = 0.05 .. 25.85 m in 0.2 m steps
for (let i = 0; i < 130; i++) LNT[i] = Math.log((0.05 + i * 0.2) / 0.05) / Math.log(200);
function lnAt(h) {
  const f = (h - 0.05) * 5;
  if (f <= 0) return 0;
  if (f >= 128) return LNT[128] + (f - 128) * (LNT[129] - LNT[128]);
  const i = f | 0; return LNT[i] + (LNT[i + 1] - LNT[i]) * (f - i);
}
// a smooth triangle wave in -0.5 .. 0.5 (cheap enough to call four times per flake per frame)
function tri(v) { const s = Math.abs(2 * (v - Math.floor(v)) - 1); return s * s * (3 - 2 * s) - 0.5; }

function makeSet(n, snow) {
  const S = { n, snow, pos: new Float32Array(n * 4), vel: new Float32Array(n * 4), u: new Float32Array(n), vt: new Float32Array(n), active: 0, meanV: 0,
    f1: snow ? new Float32Array(n) : null, f2: snow ? new Float32Array(n) : null, ph: snow ? new Float32Array(n) : null };
  const q = rng(snow ? 777 : 4242);
  for (let i = 0; i < n; i++) {
    S.u[i] = snow ? q() : -Math.log(Math.max(q(), 1e-9) * Math.max(q(), 1e-9) * Math.max(q(), 1e-9) * Math.max(q(), 1e-9));      // snow: a uniform draw; rain: Gamma(4, 1)
    if (snow) { S.f1[i] = 0.6 + 1.2 * q(); S.f2[i] = 0.6 + 1.2 * q(); S.ph[i] = q(); }
  }
  return S;
}

export const precip = {
  rain: null, snow: null, ready: false, time: 0, _g: [0, 0, 0],
  init() {
    this.rain = makeSet(Math.ceil(BASE_R * RES_MAX), false);
    this.snow = makeSet(Math.ceil(BASE_S * RES_MAX), true);
    this.scatter(this.rain, 0, 5, 0, 0.5, 0.5); this.scatter(this.snow, 0, 5, 0, 0.5, 0.5);
    this.ready = true;
  },
  /** Put every particle of a set somewhere random in the box round (cx, cy, cz), already falling. */
  scatter(S, cx, cy, cz, R, dens) {
    const B = S.snow ? BOX_S : BOX_R, lam = lambdaMP(R), q = rng(S.snow ? 31 : 17), P = S.pos, V = S.vel;
    for (let i = 0; i < S.n; i++) {
      const k = i * 4;
      P[k] = cx + (q() - 0.5) * B[0]; P[k + 1] = cy + (q() - 0.5) * B[1]; P[k + 2] = cz + (q() - 0.5) * B[2];
      if (S.snow) { const d = (1.5 + 6.5 * S.u[i] * S.u[i]) * (0.75 + 0.35 * dens); P[k + 3] = d; S.vt[i] = vSnow(d); }
      else { const d = Math.min(S.u[i] / lam, D_MAX); P[k + 3] = d; S.vt[i] = vTerm(d); }
      V[k] = 0; V[k + 1] = -S.vt[i]; V[k + 2] = 0; V[k + 3] = 0;
    }
  },
  /** Advance the rain and the snow by dt (s). R is the rate (mm/h), snowFrac the share that is snow, rh the humidity. */
  step(dt, cam, R, snowFrac, rh, height) {
    if (!this.ready) return;
    const w = G.wind; if (!w || !(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const res = resScale(height);
    const dR = Math.pow(sat(R * (1 - snowFrac) / 16), 0.7) * res, dS = Math.pow(sat(R * snowFrac / 16), 0.7) * res;
    const A = this.rain, B = this.snow;
    A.active = dR > 0.002 ? Math.min(A.n, Math.ceil(A.n * Math.min(1, 1.4 * dR + FADE))) : 0;
    B.active = dS > 0.002 ? Math.min(B.n, Math.ceil(B.n * Math.min(1, 1.4 * dS + FADE))) : 0;
    if (!A.active && !B.active) return;
    // the gust field on a coarse grid round the camera; every particle reads it bilinearly
    const gx0 = Math.floor(cam.x / GSTEP) * GSTEP - (GN / 2) * GSTEP, gz0 = Math.floor(cam.z / GSTEP) * GSTEP - (GN / 2) * GSTEP, o = this._g;
    for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) { w.gustAt(gx0 + i * GSTEP, gz0 + j * GSTEP, o); const k = j * GN + i; gU[k] = o[0]; gV[k] = o[1]; gW[k] = o[2]; }
    const wx = Math.cos(w.angle), wz = Math.sin(w.angle), U10 = w.U10, inv = 1 / GSTEP, lim = GN - 1.001;
    if (A.active) this._rain(dt, cam, dR, R * (1 - snowFrac), rh, wx, wz, U10, gx0, gz0, inv, lim, w.sigmaU);
    if (B.active) this._snow(dt, cam, dS, wx, wz, U10, gx0, gz0, inv, lim, w.sigmaU);
  },

  _rain(dt, cam, dens, R, rh, wx, wz, U10, gx0, gz0, inv, lim, sigU) {
    const S = this.rain, P = S.pos, V = S.vel, n = S.active, N = S.n;
    const hx = BOX_R[0] / 2, hy = BOX_R[1] / 2, hz = BOX_R[2] / 2, cx = cam.x, cy = cam.y, cz = cam.z;
    const lam = lambdaMP(R), dmin = 0.2 + 0.6 * (1 - rh), isig = sigU > 0.03 ? 1 / sigU : 0, t = this.time;
    let sumV = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      let x = P[k], y = P[k + 1], z = P[k + 2], vt = S.vt[i];
      // --- the wind where the drop is: mean (log law) + gusts
      let fx = (x - gx0) * inv, fz = (z - gz0) * inv;
      if (fx < 0) fx = 0; else if (fx > lim) fx = lim;
      if (fz < 0) fz = 0; else if (fz > lim) fz = lim;
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, g = iz * GN + ix;
      const w00 = (1 - tx) * (1 - tz), w10 = tx * (1 - tz), w01 = (1 - tx) * tz, w11 = tx * tz;
      const gu = gU[g] * w00 + gU[g + 1] * w10 + gU[g + GN] * w01 + gU[g + GN + 1] * w11;
      const gv = gV[g] * w00 + gV[g + 1] * w10 + gV[g + GN] * w01 + gV[g + GN + 1] * w11;
      const gw = gW[g] * w00 + gW[g + 1] * w10 + gW[g + GN] * w01 + gW[g + GN + 1] * w11;
      const m = U10 * lnAt(y);                                 // the same reference height as the wind field the grass and the trees read
      // --- the drop's velocity relaxes to (wind - terminal velocity) with the time constant v_t / g
      const kk = Math.min(1, dt * G_ACC / vt);
      let vx = V[k] + (wx * (m + gu) - wz * gv - V[k]) * kk;
      let vy = V[k + 1] + (gw - vt - V[k + 1]) * kk;
      let vz = V[k + 2] + (wz * (m + gu) + wx * gv - V[k + 2]) * kk;
      x += vx * dt; y += vy * dt; z += vz * dt;
      // --- the box follows the camera: a drop that leaves one face comes in through the opposite one
      let rx = x - cx, ry = y - cy, rz = z - cz;
      if (rx > hx) { x -= 2 * hx; rx -= 2 * hx; } else if (rx < -hx) { x += 2 * hx; rx += 2 * hx; }
      if (rz > hz) { z -= 2 * hz; rz -= 2 * hz; } else if (rz < -hz) { z += 2 * hz; rz += 2 * hz; }
      let D = P[k + 3];
      if (ry < -hy) {                                   // it reached the bottom: a new drop enters at the top, sized for the rate now
        y += 2 * hy; ry += 2 * hy;
        D = Math.min(S.u[i] / lam, D_MAX); vt = vTerm(D); S.vt[i] = vt;
        const mt = U10 * lnAt(y);                             // it arrives already moving with the wind at the top of the box
        vx = wx * (mt + gu) - wz * gv; vy = gw - vt; vz = wz * (mt + gu) + wx * gv;
      } else if (ry > hy) { y -= 2 * hy; ry -= 2 * hy; }
      // --- how visible it is: the rate here (heavier in the gusts), its size against the air's dryness, the edge of the box, the roofs
      let al = (dens * (1 + 0.2 * gu * isig) - (i + 0.5) / N) / FADE;
      al = al < 0 ? 0 : al > 1 ? 1 : al;
      const ev = (D - dmin) / 0.15; if (ev < 1) al *= ev < 0 ? 0 : ev;
      const e = Math.min(hx - Math.abs(rx), hz - Math.abs(rz), hy - Math.abs(ry));
      if (e < 1.2) al *= e < 0 ? 0 : e / 1.2;
      if (al > 0 && (y < 0.03 || (x > -8 && x < 11 && z > -6.5 && z < 10 && (sheltered(x, y, z) || (x > -7.6 && x < 10.2 && z > -5.5 && z < 9.0 && y < FLOOR))))) al = 0;      // under the lake's surface, under the roofs, under the deck
      P[k] = x; P[k + 1] = y; P[k + 2] = z; P[k + 3] = D;
      V[k] = vx; V[k + 1] = vy; V[k + 2] = vz; V[k + 3] = al;
      sumV += vt;
    }
    S.meanV = sumV / n;
  },

  _snow(dt, cam, dens, wx, wz, U10, gx0, gz0, inv, lim, sigU) {
    const S = this.snow, P = S.pos, V = S.vel, n = S.active, N = S.n, F1 = S.f1, F2 = S.f2, PH = S.ph;
    const hx = BOX_S[0] / 2, hy = BOX_S[1] / 2, hz = BOX_S[2] / 2, cx = cam.x, cy = cam.y, cz = cam.z;
    const t = this.time, isig = sigU > 0.03 ? 1 / sigU : 0, grow = 0.75 + 0.35 * Math.min(1, dens);
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      let x = P[k], y = P[k + 1], z = P[k + 2], vt = S.vt[i];
      let fx = (x - gx0) * inv, fz = (z - gz0) * inv;
      if (fx < 0) fx = 0; else if (fx > lim) fx = lim;
      if (fz < 0) fz = 0; else if (fz > lim) fz = lim;
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, g = iz * GN + ix;
      const w00 = (1 - tx) * (1 - tz), w10 = tx * (1 - tz), w01 = (1 - tx) * tz, w11 = tx * tz;
      const gu = gU[g] * w00 + gU[g + 1] * w10 + gU[g + GN] * w01 + gU[g + GN + 1] * w11;
      const gv = gV[g] * w00 + gV[g + 1] * w10 + gV[g + GN] * w01 + gV[g + GN + 1] * w11;
      const gw = gW[g] * w00 + gW[g + 1] * w10 + gW[g + GN] * w01 + gW[g + GN + 1] * w11;
      const m = U10 * lnAt(y);
      // --- its own flutter: two detuned waves per axis, about 0.2 m/s at most, so a flake wanders a few centimetres and never in step with its neighbours
      const f1 = F1[i], f2 = F2[i], ph = PH[i];
      const ax = 0.22 * (tri(t * f1 + ph) + 0.6 * tri(t * f2 + ph * 7.3));
      const az = 0.22 * (tri(t * f2 * 1.13 + ph + 0.37) + 0.6 * tri(t * f1 * 0.91 + ph * 3.1));
      const ay = 0.07 * tri(t * f1 * 1.7 + ph * 5.9);
      const kk = Math.min(1, dt * G_ACC / vt);
      let vx = V[k] + (wx * (m + gu) - wz * gv + ax - V[k]) * kk;
      let vy = V[k + 1] + (gw - vt + ay - V[k + 1]) * kk;
      let vz = V[k + 2] + (wz * (m + gu) + wx * gv + az - V[k + 2]) * kk;
      x += vx * dt; y += vy * dt; z += vz * dt;
      let rx = x - cx, ry = y - cy, rz = z - cz;
      if (rx > hx) { x -= 2 * hx; rx -= 2 * hx; } else if (rx < -hx) { x += 2 * hx; rx += 2 * hx; }
      if (rz > hz) { z -= 2 * hz; rz -= 2 * hz; } else if (rz < -hz) { z += 2 * hz; rz += 2 * hz; }
      let D = P[k + 3];
      if (ry < -hy) {
        y += 2 * hy; ry += 2 * hy;
        D = (1.5 + 6.5 * S.u[i] * S.u[i]) * grow; vt = vSnow(D); S.vt[i] = vt;       // heavier snow falls as bigger flakes
        const mt = U10 * lnAt(y);
        vx = wx * (mt + gu) - wz * gv + ax; vy = gw - vt + ay; vz = wz * (mt + gu) + wx * gv + az;
      } else if (ry > hy) { y -= 2 * hy; ry -= 2 * hy; }
      let al = (dens * (1 + 0.2 * gu * isig) - (i + 0.5) / N) / FADE;
      al = al < 0 ? 0 : al > 1 ? 1 : al;
      al *= 0.45 + 0.55 * D / 8;
      const e = Math.min(hx - Math.abs(rx), hz - Math.abs(rz), hy - Math.abs(ry));
      if (e < 1.2) al *= e < 0 ? 0 : e / 1.2;
      if (al > 0 && (y < 0.03 || (x > -8 && x < 11 && z > -6.5 && z < 10 && (sheltered(x, y, z) || (x > -7.6 && x < 10.2 && z > -5.5 && z < 9.0 && y < FLOOR))))) al = 0;
      P[k] = x; P[k + 1] = y; P[k + 2] = z; P[k + 3] = D;
      V[k] = vx; V[k + 1] = vy; V[k + 2] = vz; V[k + 3] = al;
    }
    S.meanV = 1.0;
  },
};
G.precip = precip;

// Automated check: the microphysics, the wandering rate, and what the particles do in the wind.
G.tests.weather = () => {
  const out = { ok: true, problems: [] };
  const bad = (m) => { out.ok = false; out.problems.push(m); };
  // terminal velocity rises with size and matches the Gunn-Kinzer data (0.5 mm: 2.1, 1 mm: 4.0, 2 mm: 6.5, 4 mm: 8.0 m/s)
  for (const [d, v] of [[0.5, 2.06], [1, 4.03], [2, 6.55], [4, 8.8]]) if (Math.abs(vTerm(d) - v) > 0.15) bad('terminal velocity at ' + d + ' mm is ' + vTerm(d).toFixed(2));
  if (!(meanDrop(16) > meanDrop(2) && meanFall(16) > meanFall(2))) bad('heavier rain should have bigger, faster drops');
  if (!(snowFraction(3, 0.9) < 0.1 && snowFraction(-3, 0.9) > 0.9)) bad('the phase does not follow the wet-bulb temperature');
  // the rate wanders: five minutes of heavy rain never holds still, and never leaves a factor of four of its mean
  weather.reset(7);
  let lo = 1e9, hi = 0;
  for (let i = 0; i < 9000; i++) { weather.update(1 / 30, 7); lo = Math.min(lo, weather.R); hi = Math.max(hi, weather.R); }
  out.rateMin = +lo.toFixed(2); out.rateMax = +hi.toFixed(2);
  if (!(hi / lo > 2.5)) bad('the rain rate hardly changes (' + lo.toFixed(2) + ' .. ' + hi.toFixed(2) + ')');
  if (hi > 7 * 3.3 || lo < 7 * 0.025) bad('the rain rate left its range');
  weather.reset(0); weather.update(1 / 30, 0);
  if (weather.R !== 0) bad('it rains in dry weather');
  // the particles: fall at their terminal speed, are carried downwind, never upstream of the mean wind, stay inside the box
  const w = G.wind;
  if (precip.ready && w) {
    const cam = { x: 0, y: 6, z: 14 };
    w.settle(6, 0.4);
    for (const [name, R, sf] of [['rain', 12, 0], ['snow', 12, 1]]) {
      const S = precip[name];
      precip.scatter(S, cam.x, cam.y, cam.z, R, 0.7);
      for (let i = 0; i < 240; i++) { w.update(1 / 60, 6, 0.4); precip.step(1 / 60, cam, R, sf, 0.9, 720); }
      const dx = Math.cos(w.angle), dz = Math.sin(w.angle);      // the wind veers as it blows: read where it points now
      let up = 0, back = 0, nan = 0, far = 0, sumV = 0, cnt = 0, amp = 0, rise = 0;
      const wv = { x: 0, y: 0, z: 0 };
      const P = S.pos, V = S.vel, B = S.snow ? BOX_S : BOX_R;
      for (let i = 0; i < S.active; i++) {
        const k = i * 4;
        if (!Number.isFinite(P[k] + P[k + 1] + P[k + 2] + V[k] + V[k + 1] + V[k + 2] + V[k + 3])) nan++;
        if (Math.abs(P[k] - cam.x) > B[0] / 2 + 0.01 || Math.abs(P[k + 1] - cam.y) > B[1] / 2 + 0.01 || Math.abs(P[k + 2] - cam.z) > B[2] / 2 + 0.01) far++;
        if (V[k + 3] > 0.5) {
          cnt++; sumV += -V[k + 1];
          if (-V[k + 1] <= 0) { up++; rise++; }
          if (P[k + 1] > 1.5 && V[k] * dx + V[k + 2] * dz < -0.3) back++;      // well above the ground, where the mean wind is stronger than any eddy
        }
      }
      out[name] = { active: S.active, meanFall: +(sumV / Math.max(cnt, 1)).toFixed(2), upstream: back, rising: up, nonFinite: nan, outsideBox: far };
      if (nan) bad(name + ': non-finite particles');
      if (far) bad(name + ': particles left the box');
      if (name === 'rain' && up > 0.003 * cnt) bad('rain: ' + up + ' of ' + cnt + ' drops are not falling');      // a gust's updraft can carry a mist drop up for a moment
      if (name === 'snow' && rise > 0.15 * cnt) bad('snow: ' + rise + ' of ' + cnt + ' flakes are rising (an updraft stronger than the fall speed)');      // a gust may lift a few flakes; most keep falling
      if (back) bad(name + ': ' + back + ' particles move against the wind');
      if (name === 'rain' && Math.abs(sumV / Math.max(cnt, 1) - meanFall(12)) > 1.2) bad('rain falls at ' + (sumV / Math.max(cnt, 1)).toFixed(2) + ' m/s, the drops of this rate average ' + meanFall(12).toFixed(2));
      // the wander: a flake's own motion relative to the air it is in is small: its flutter, about half a metre a second at most
      if (name === 'snow') { for (let i = 0; i < S.active; i++) { const k = i * 4; if (V[k + 3] < 0.5) continue; w.windAt(P[k], P[k + 1], P[k + 2], wv); amp = Math.max(amp, Math.abs(V[k] - wv.x), Math.abs(V[k + 2] - wv.z)); }
      out.snow.flutterMax = +amp.toFixed(2); if (amp > 2.0) bad('a flake strays ' + amp.toFixed(2) + ' m/s from the air it is in'); }      // its own flutter is at most 0.64 m/s; the rest is the gust read 1 m away on the grid
    }
  }
  return out;
};
