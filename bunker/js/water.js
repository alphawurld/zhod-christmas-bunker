// water.js — the lake surface. One wave model (waves.js) drives the geometry; the shader adds
//   - a planar reflection with Fresnel (the bed and everything under water is drawn by the terrain's own shader and shows through),
//   - short ripples that answer the local wind at once (Cox-Munk slopes from the gust field: glassy lulls, dark cat's-paws),
//   - sun and moon glitter from the same slope statistics, a teal glow through wave crests seen against the light,
//   - whitecaps from about 4 m/s, long foam streaks along the wind in a gale, a lapping foam line at the shore, raindrop rings,
//   - ice that grows plate by plate from its nuclei (the shallow water first) behind a band of slush, dark and clear while it is
//     thin and whitening as it thickens, taking snow, and shrinking back into floes as it thaws.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { GLSL_NOISE, GLSL_ATMO, GLSL_WIND, GLSL_SNOW } from './glsl.js';
import { waves, GLSL_WAVES } from './waves.js';
import { register } from './registry.js';
import { makeCanvas, canvasTexture, tileFbm } from './proc.js';
import { clamp } from './util.js';
import { HOLE } from './science.js';

const CLIP_Y = -0.45;          // the reflection pass clips everything below this (just under the deepest trough)
const TAPS = Q.low ? 3 : 6;    // reflection taps along the view direction (long streaks of light on rough water)

// The three ripple layers: tile size (m), share of the drift speed, and the rotation of the layer's own frame (cos, sin).
const RIPPLE = [{ tile: 6.1, speed: 1.25, c: 0.978, s: 0.208 }, { tile: 1.9, speed: 1.75, c: 0.951, s: -0.309 }, { tile: 23, speed: 0.5, c: 1, s: 0 }];
// Keep an offset small without moving the pattern: a shift by a whole number of tiles along the layer's own axes is invisible.
function wrapOff(o, tile, c, s) {
  const n = Math.round((c * o.x - s * o.y) / tile), m = Math.round((s * o.x + c * o.y) / tile);
  if (n === 0 && m === 0) return;
  o.x -= tile * (c * n + s * m); o.y -= tile * (-s * n + c * m);
}

// Tiling ripple slopes with unit rms (the shader scales them by the Cox-Munk slope), plus the height in blue (foam breakup).
function rippleTexture(size) {
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const a = tileFbm(u, v, 6, 5, 11), b = tileFbm(u, v, 14, 3, 57);
    H[y * size + x] = 0.6 * (1 - Math.abs(2 * a - 1)) + 0.4 * b;      // ridged: sharp crests, round troughs
  }
  const sx = new Float32Array(size * size), sy = new Float32Array(size * size); let s2 = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = H[y * size + ((x - 1 + size) % size)], xr = H[y * size + ((x + 1) % size)], yu = H[((y - 1 + size) % size) * size + x], yd = H[((y + 1) % size) * size + x];
    const gx = (xr - xl) * size, gy = (yu - yd) * size;
    sx[y * size + x] = gx; sy[y * size + x] = gy; s2 += gx * gx + gy * gy;
  }
  const rms = Math.sqrt(s2 / (2 * size * size));
  const c = makeCanvas(size), ctx = c.getContext('2d'), img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    img.data[i * 4] = clamp(128 + 127 * sx[i] / rms / 3.5, 0, 255);      // +-3.5 rms
    img.data[i * 4 + 1] = clamp(128 + 127 * sy[i] / rms / 3.5, 0, 255);
    img.data[i * 4 + 2] = clamp(H[i] * 255, 0, 255); img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(c, { srgb: false, aniso: Q.low ? 2 : 8 });
}

// A grid over the lake, keeping only the cells that hold water or lie just above the waterline.
function lakeGeometry() {
  const cell = Q.low ? 1.5 : 0.75, x0 = -112, z0 = 18, nx = Math.round(224 / cell) + 1, nz = Math.round(142 / cell) + 1;
  const wet = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) wet[j * nx + i] = waves.bedAt(x0 + i * cell, z0 + j * cell) < 0.75 ? 1 : 0;
  const map = new Int32Array(nx * nz).fill(-1), pos = [], idx = [];
  const v = (i, j) => { const k = j * nx + i; if (map[k] < 0) { map[k] = pos.length / 3; pos.push(x0 + i * cell, 0, z0 + j * cell); } return map[k]; };
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    if (!(wet[j * nx + i] | wet[j * nx + i + 1] | wet[(j + 1) * nx + i] | wet[(j + 1) * nx + i + 1])) continue;
    const a = v(i, j), b = v(i + 1, j), c = v(i, j + 1), d = v(i + 1, j + 1);
    if ((i + j) & 1) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 89), 150);
  return geo;
}

const VERT = /* glsl */`
#include <common>
#include <shadowmap_pars_vertex>
${GLSL_WAVES}
uniform mat4 uReflMatrix;
varying vec3 vWPos;
varying vec4 vRefl;
void main() {
  vec3 p = position;
  p.y = waveHeight(p.xz) * (1.0 - iceCover(p.xz));      // flat under the ice plates, moving in the leads between them
  vWPos = p;
  vRefl = uReflMatrix * vec4(p.x, 0.0, p.z, 1.0);
  vec4 worldPosition = vec4(p, 1.0);
  vec3 transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  #include <shadowmap_vertex>
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const FRAG = /* glsl */`
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${GLSL_NOISE}
${GLSL_SNOW}
${GLSL_ATMO}
${GLSL_WIND}
${GLSL_WAVES}
uniform float uTime;
uniform float uThaw, uSnowCover, uRain, uPixAngle;
uniform vec4 uHole;         // the air hole cut in the ice: x, z, radius, how far it is still open (0..1)
uniform vec2 uSweep;        // the disc of ice swept clear of snow: how clear (0..1), its radius (m)
uniform float uSnowIce;     // snow lying on the ice (0..1)
uniform float uAlgae;       // chlorophyll in the water (µg/L)
uniform vec2 uRip1, uRip2, uRip3, uGust;
uniform vec3 uMoonDir;
${Q.low ? '#define S_LOWSHADE' : ''}
uniform vec3 uAmbSky, uAmbGround;
uniform sampler2D uRipple;
uniform sampler2D uReflTex;
uniform float uReflOn;
uniform vec2 uFov;          // (1 / tan(fov / 2), 1 / (tan(fov / 2) * aspect)): an angle turned into a screen offset
uniform float uWaveAmp;
varying vec3 vWPos;
varying vec4 vRefl;

// Raindrop rings: each cell of a 0.42 m grid holds a drop that lands at a random time; its ring spreads at about 0.25 m/s and fades.
vec2 rainRings(vec2 p, float t) {
  vec2 i = floor(p), f = fract(p), acc = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
    vec2 g = vec2(float(k), float(j)), id = i + g;
    vec2 h = hash22(id); float age = fract(t * (0.7 + 0.5 * h.x) + hash12(id + 3.1));
    vec2 c = g + 0.15 + 0.7 * h - f;
    float d = length(c), r = age * 0.55;
    float w = smoothstep(0.07, 0.0, abs(d - r)) * (1.0 - age) * (1.0 - age);
    acc += (c / max(d, 1e-3)) * sin((d - r) * 55.0) * w;
  }
  return acc;
}

void main() {
  vec3 toCam = cameraPosition - vWPos; float dist = length(toCam); vec3 V = toCam / dist;
  float depth = -bedHeight(vWPos.xz);
  if (depth < -0.06) discard;
  float fade = waveFade(vWPos.xz);
  float edge = smoothstep(-0.02, 0.04, depth + (fbm3(vWPos.xz * 0.45 + 3.0) - 0.5) * 0.05 * uIce);      // a scalloped waterline where the ice meets the bank

  // ---- ice: every plate grows outward from its own nucleus until it meets its neighbours (the shallow water goes first); the
  //      brand-new ice is thin, dark and clear and whitens as it thickens, a band of slush runs ahead of the front, and when the
  //      cover thaws the plates shrink back into floes with dark, wet edges
  float ice = 0.0, rim = 0.0, crack = 0.0, cloudy = 0.0, slush = 0.0, young = 0.0, frostRim = 0.0;
  if (uIce > 0.001) {
    vec2 p = vWPos.xz;
    vec3 c2 = voronoi(p / 1.7 + 0.6 * vec2(fbm3(p * 0.21), fbm3(p * 0.21 + 9.0)));
    vec3 pm = plateAt(p);                                            // (distance to the nucleus / 1.2, the plate's number, distance to its border / 0.8)
    float grow = iceGrow(pm.y, depth);                               // 0 before the plate starts, 1 when it has filled its cell
    float rag = (fbm3(p * 0.9 + 17.0) - 0.5) * 0.20 + (fbm3(p * 3.3 + 5.0) - 0.5) * 0.07;
    float front = grow * 1.15 + rag;                                 // how far the plate's ice has reached, in plate sizes
    float plate = smoothstep(front, front - 0.07, pm.x);
    slush = smoothstep(front + 0.32, front + 0.04, pm.x) * (1.0 - plate) * step(0.002, grow);
    young = max(1.0 - smoothstep(0.10, 0.90, grow), 1.0 - smoothstep(0.0, 0.45, front - pm.x)) * (1.0 - smoothstep(0.90, 1.0, uIce));
    frostRim = plate * (1.0 - smoothstep(front - 0.08, front - 0.22, pm.x));
    // solid ice is one sheet: the floes close up completely once the ice is thick (uIce is 1 from 4 cm), and only the long cracks stay
    float gap = 0.30 * (1.0 - uIce) * (1.0 - uIce) * (1.0 + 0.5 * uThaw);
    float floe = mix(smoothstep(gap, gap + 0.04, c2.y - c2.x), 1.0, smoothstep(0.90, 1.0, uIce));
    ice = plate * floe;
    rim = plate * (1.0 - smoothstep(gap, gap + 0.10, c2.y - c2.x)) * (1.0 - uIce);
    crack = 1.0 - smoothstep(0.0, 0.0144, pm.z);                     // the long cracks: a pale line in the body of the ice
    crack += 0.35 * (1.0 - smoothstep(0.0, 0.03, c2.y - c2.x));     // and a finer network inside the plates, fainter still
    cloudy = smoothstep(0.5, 0.85, fbm3(p * vec2(0.3, 0.75) + 4.0));
    // the air hole cut in the ice: a ragged disc of open water with a lip of broken, white ice round it
    float hd = length(p - uHole.xy) + (fbm3(p * 2.3 + 11.0) - 0.5) * 0.25;
    float hr = uHole.z * uHole.w;
    float hole = (1.0 - smoothstep(hr - 0.04, hr + 0.05, hd)) * step(0.01, uHole.w);
    float lip = smoothstep(hr + 0.36, hr + 0.03, hd) * (1.0 - hole) * step(0.01, uHole.w);
    ice *= 1.0 - hole; rim = max(rim, lip * 0.8); slush = max(slush, lip * 0.5 * (1.0 - uIce)); young *= 1.0 - lip;
  }
  float open = 1.0 - ice;

  // ---- the local wind: the short ripples answer it at once
  vec3 wl = windAt(vec3(vWPos.x, 10.0, vWPos.z));
  vec2 wd = uWindDir, wc = vec2(-wd.y, wd.x);
  float Ul = length(wl.xz);
  float Ur = max(Ul - 1.0, 0.0);                                         // ripples die below about 1 m/s: glassy patches in the lulls
  float calm = 1.0 - 0.85 * slush;                                       // the slush kills the ripples before the ice does
  float sigU2 = 0.003 + 5.12e-3 * Ur, sigC2 = 0.003 + 1.94e-3 * Ur;       // Cox-Munk mean-square slopes along and across the wind
  sigU2 = mix(sigU2, 0.0009, ice); sigC2 = mix(sigC2, 0.0009, ice);       // ice is smoother than water
  sigU2 *= calm * calm; sigC2 *= calm * calm;
  float sig = sqrt(0.5 * (sigU2 + sigC2));

  // ---- slopes: the long waves (analytic) plus three ripple layers carried downwind
  // The phase of the long waves is bent by a slow, smooth warp (plane waves alone are too regular from the air). The floating
  // things use the unwarped sum on the CPU; the difference is a couple of centimetres.
  vec2 xw = vWPos.xz + 2.2 * (vec2(fbm3(vWPos.xz * 0.045), fbm3(vWPos.xz * 0.045 + 31.7)) - 0.5);
  vec2 g = waveGrad(xw) * fade * open;
  // Each ripple layer travels downwind at its own speed (the fine one fastest, the broad one slowest) and crosses the others at
  // a small angle, so the pattern keeps changing shape instead of sliding as one sheet. The distances travelled are integrated on
  // the CPU (water.js): a change of wind speed or direction then only changes where the ripples go next, never where they are.
  const mat2 R1 = mat2(0.978, 0.208, -0.208, 0.978), R2 = mat2(0.951, -0.309, 0.309, 0.951);
  vec2 u1 = R1 * (vWPos.xz - uRip1) / 6.1 + vec2(0.13, 0.71), u2 = R2 * (vWPos.xz - uRip2) / 1.9 + vec2(0.57, 0.29);
  vec2 s1 = texture2D(uRipple, u1).xy - 0.5;
  vec2 s2 = texture2D(uRipple, u2).xy - 0.5;
  vec2 s3 = texture2D(uRipple, (vWPos.xz - uRip3) / 23.0 + vec2(0.31, 0.93)).xy - 0.5;
  s1 = vec2(dot(s1, R1[0]), dot(s1, R1[1])); s2 = vec2(dot(s2, R2[0]), dot(s2, R2[1]));      // the slopes live in the rotated frames: turn them back
  // the gusts come in patches stretched along the prevailing wind (cat's-paws); the patches ride downwind with the ripples
  vec2 pg = vWPos.xz - uGust;
  float catsPaw = 0.55 + 0.45 * smoothstep(0.25, 0.75, fbm3(vec2(dot(pg, vec2(0.7961, 0.6052)) * 0.020, dot(pg, vec2(-0.6052, 0.7961)) * 0.045)));
  vec2 rs = (s1 * 0.62 + s2 * 0.52 + s3 * 0.35) * 7.0 * open * catsPaw;       // the ripples' slope in world axes, about unit rms
  float rH = texture2D(uRipple, u1).z;                                   // the ripple height, to break up the glow through the crests
  vec2 rsW = vec2(dot(rs, wd), dot(rs, wc));                             // the wind stretches the ripples: more slope along it than across
  vec2 sl = wd * (rsW.x * sqrt(sigU2)) + wc * (rsW.y * sqrt(sigC2));
  if (uRain > 0.01) {
    float rf = (1.0 - smoothstep(10.0, 42.0, dist)) * open;
    if (rf > 0.0) sl += rainRings(vWPos.xz * 2.4, uTime) * 0.24 * uRain * rf;
    sig += 0.03 * uRain * open;
  }
  vec2 slope = g + sl;
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float cosV = max(dot(N, V), 0.0);

  // ---- reflection: the facet slope turns the reflected ray by twice the slope; the unresolved variance smears it along the view
  // Rough-surface Fresnel (after Bruneton et al. 2010): the mean slope lowers the reflectance at grazing angles.
  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0 * exp(-2.69 * sig)) / (1.0 + 22.7 * pow(sig, 1.5));
  vec3 fwd = normalize(vec3(-V.x, 0.0, -V.z) + vec3(1e-4, 0.0, 0.0)), rgt = vec3(-fwd.z, 0.0, fwd.x);
  vec2 off = clamp(vec2(dot(sl, rgt.xz) * uFov.y, dot(sl, fwd.xz) * uFov.x), vec2(-0.3), vec2(0.3));
  float smear = clamp(1.3 * sig * uFov.x, 0.0, 0.32);
  vec3 R;
  if (uReflOn > 0.5) {
    vec2 ruv = vRefl.xy / vRefl.w + off;
    float jit = hash12(gl_FragCoord.xy) - 0.5;
    R = vec3(0.0);
    for (int i = 0; i < ${TAPS}; i++) {
      float fi = (float(i) + 0.5 + jit) / float(${TAPS}) * 2.0 - 1.0;
      R += texture2D(uReflTex, clamp(ruv + vec2(0.0, fi * smear), vec2(0.002), vec2(0.998))).rgb;
    }
    R /= float(${TAPS});
  } else {
    vec3 Rd = reflect(-V, N); Rd.y = abs(Rd.y) + 0.02;
    R = skyGradient(normalize(Rd));
  }

  // ---- light: sun by day, moon by night (the same directional light)
  vec3 Lw = inverseTransformDirection(directionalLights[0].direction, viewMatrix);
  vec3 Lc = directionalLights[0].color;
  float shadow = getShadowMask();
  vec3 amb = (uSkyZenith * 0.5 + uSkyHorizon * 0.5) + (uAmbSky * (0.5 + 0.5 * N.y) + uAmbGround * (0.5 - 0.5 * N.y)) * 0.3183;
  vec3 col = R * F;
  float alpha = F;
  // glitter: the probability that a facet's slope mirrors the light into the eye (Cox-Munk), radiance = E * F * p / (4 cosV cos^4 h)
  vec3 Hh = normalize(V + Lw);
  if (Lc.r + Lc.g + Lc.b > 0.0005 && Hh.y > 0.0) {
    vec2 hs = -Hh.xz / max(Hh.y, 0.02);
    float su = dot(hs, wd), sc = dot(hs, wc);
    float p = exp(-0.5 * (su * su / sigU2 + sc * sc / sigC2)) / (6.2831853 * sqrt(sigU2 * sigC2));
    float Fh = 0.02 + 0.98 * pow(1.0 - max(dot(V, Hh), 0.0), 5.0);
    col += Lc * min(Fh * p / (4.0 * max(cosV, 0.08) * pow(max(Hh.y, 0.05), 4.0)), 40.0) * shadow * open * (1.0 - slush);
  }
  // light through the back of wave crests: a teal glow when looking toward the light
  float crest = clamp(waveSum(xw) * fade / max(uWaveAmp, 0.02), -1.0, 1.0);
  float back = pow(max(dot(V, -normalize(vec3(Lw.x, 0.0, Lw.z) + vec3(1e-4, 0.0, 0.0))), 0.0), 3.0);
  col += vec3(0.02, 0.30, 0.27) * Lc * back * smoothstep(-0.55, 0.95, crest + (rH - 0.5) * 0.9) * 0.15 * (1.0 - F) * open;      // broken up by the ripples: no clean bands
  // the slush ahead of the ice: a matte grey skin that has lost its mirror
  if (slush > 0.001) {
    vec3 slushCol = vec3(0.30, 0.36, 0.38) * (Lc * max(Lw.y, 0.0) * shadow * 0.3183 + amb);
    col = mix(col, slushCol, 0.6 * slush); alpha = mix(alpha, 0.85, 0.7 * slush);
  }

  // ---- foam: whitecaps from about 4 m/s on the crests, long streaks along the wind in a gale, a lapping line at the shore
  float foamN = texture2D(uRipple, vWPos.xz * 0.11 + wd * uTime * 0.02).z * 0.6 + fbm3(vWPos.xz * 0.9 + wd * uTime * 0.15) * 0.4;
  // Whitecap coverage follows Monahan and O'Muircheartaigh (1986): W = 3.84e-6 U10^3.41, which is 0.6 % of the surface at 8.5 m/s
  // and 2.4 % at 13 m/s. Drawn three and a half times larger so the crests can be seen at this scale, it stays a scatter of
  // breaking crests and never a white sheet.
  float capW = min(3.5 * 3.84e-6 * pow(Ul, 3.41), 0.5);
  float capT = 0.93 - 0.8 * capW;
  float cap = smoothstep(capT, capT + 0.07, crest * 0.5 + 0.5 + (foamN - 0.5) * 0.9) * smoothstep(0.002, 0.012, capW);
  vec2 sq = vec2(dot(vWPos.xz, vec2(0.7961, 0.6052)) / 16.0, dot(vWPos.xz, vec2(-0.6052, 0.7961)) / 0.9);     // streaks along the prevailing wind
  float streak = smoothstep(0.6, 0.8, fbm(sq + vec2(uTime * 0.01, 0.0)) + 0.25 * (foamN - 0.5)) * smoothstep(8.5, 12.5, Ul) * smoothstep(0.25, 0.6, fbm3(vWPos.xz * 0.05));
  float lap = smoothstep(0.12, 0.015, depth - 0.03 * sin(uTime * 0.9 + vWPos.x * 0.7 + vWPos.z * 0.9) - 0.04 * foamN) * smoothstep(0.30, 0.62, foamN);      // a thin, broken line where the water meets the shore
  float foam = clamp(cap + streak * 0.8, 0.0, 1.0) * open;
  foam = max(foam, lap * 0.6 * open);
  vec3 foamCol = vec3(0.86, 0.90, 0.93) * (Lc * max(dot(N, Lw), 0.0) * shadow * 0.3183 + amb);
  col = mix(col, foamCol, foam); alpha = mix(alpha, 1.0, foam * 0.92);

  // ---- the water's own colour: algae scatter light back out of the water, so the more of them the less of the bed is seen and
  //      the greener the lake (uAlgae is chlorophyll in µg/L; clear water shows the bed as before)
  float path = depth / max(V.y, 0.2);
  float turb = 1.0 - exp(-path * 0.009 * max(uAlgae - 3.0, 0.0));
  vec3 scatter = mix(vec3(0.004, 0.030, 0.034), vec3(0.060, 0.150, 0.030), clamp(uAlgae * 0.04, 0.0, 1.0)) * (Lc * max(Lw.y, 0.0) * shadow * 0.3183 + amb);
  col += scatter * turb * (1.0 - F) * open; alpha += (1.0 - alpha) * turb * open;

  // ---- ice and the snow on it (wind-swept patches of bare ice)
  if (ice > 0.0) {
    vec3 body = mix(vec3(0.012, 0.034, 0.044), vec3(0.16, 0.22, 0.24), clamp(cloudy * 0.55 + crack * 0.30 + rim + frostRim * 0.5, 0.0, 1.0) * (1.0 - 0.35 * uThaw));      // new ice is dark and clear; thawing ice is wet and dark
    vec3 lit = body * (Lc * max(Lw.y, 0.0) * shadow * 0.3183 + amb);
    // the wind sweeps the snow into long tongues and leaves windows of bare ice between them: the windows are stretched along the
    // wind, their edges are soft, and they open where the relief between the drifts is lowest (the dunes alone decide it)
    vec2 dw = uDriftDir, dc = vec2(-dw.y, dw.x);                             // the drifts keep the direction they were built in: the snow does not swing with the wind's veering
    float sweepN = fbm3(vWPos.xz * 0.13 + 2.0) * 0.7 + fbm3(vec2(dot(vWPos.xz, dw) * 0.035, dot(vWPos.xz, dc) * 0.22) + 5.0) * 0.3;
    float dH = snowRelief(vWPos.xz, uDriftDir, vec3(1.0, 0.0, 0.0));
    float bare = smoothstep(0.46, 0.54, sweepN + 0.9 * dH + 0.16 * (1.0 - uSnowCover) + 0.10 * smoothstep(4.0, 9.0, Ul));
    // wind-packed snow on the ice: long streaks, a fine grain, and a soft lip where a drift ends
    float drift = fbm3(vec2(dot(vWPos.xz, dw) * 0.06, dot(vWPos.xz, dc) * 0.55) + 7.0) * 0.55 + fbm3(vWPos.xz * 1.3) * 0.45;
    // wind-packed snow over ice is a little darker and bluer than fresh snow on the ground (the ice shows through), which also keeps
    // the lake from out-shining the shore under the highlight expansion of the final pass
    // the snow on the ice has a relief of its own (glsl.js): drifts and sastrugi, lit by the sun and the sky; troughs are darker and bluer
    // the disc swept clear of snow round the air hole: bare ice, with rows of snow left between the strokes of the shovel
    vec2 ph = vWPos.xz - uHole.xy;
    float sdH = length(ph) + (fbm3(vWPos.xz * 0.3 + 21.0) - 0.5) * 6.0;      // not sd: that is the sun's direction a few lines down
    float rows = fbm3(vec2(dot(ph, vec2(0.8, 0.6)) * 1.3, dot(ph, vec2(-0.6, 0.8)) * 0.07) + 4.0);
    float swept = uSweep.x * (1.0 - smoothstep(uSweep.y - 3.5, uSweep.y, sdH)) * mix(0.70, 1.0, smoothstep(0.34, 0.60, rows));
    float snowAmt = (1.0 - bare) * uSnowIce * (1.0 - young) * (1.0 - swept);     // snow has not had time to settle on brand-new ice
    vec3 Ns = vec3(0.0, 1.0, 0.0); float ao = 1.0, sh = 1.0;
    float foot = dist * uPixAngle / max(V.y, 0.03);
    if (snowAmt > 0.01 && foot < 1.6) {
      vec3 w = snowLod(foot).yzw;
      float e = max(0.03, 0.6 * foot);
      float h0 = snowRelief(vWPos.xz, uDriftDir, w);
      vec2 gr = vec2(snowRelief(vWPos.xz + vec2(e, 0.0), uDriftDir, w) - h0, snowRelief(vWPos.xz + vec2(0.0, e), uDriftDir, w) - h0) / e;
      gr *= 1.4;                                                     // drifts on ice are taller and sharper than on the ground
      Ns = normalize(vec3(-gr.x, 1.0, -gr.y));
      ao = mix(0.58, 1.0, smoothstep(-0.21, 0.07, h0));
#ifndef S_LOWSHADE
      sh = snowShade(vWPos.xz, h0, Lw, uDriftDir, vec4(0.0, w));
#endif
    }
    vec3 sd = uSunDir.y > -0.12 ? uSunDir : uMoonDir;
    float glow = uSunDir.y > -0.12 ? clamp(1.0 - 1.6 * abs(uSunDir.y), 0.0, 1.0) : 0.6;
    float face = clamp(dot(Ns.xz, normalize(sd.xz + vec2(1e-5, 0.0))), -0.7, 0.7) * glow;      // facets turned toward the bright side of the sky catch more of it
    vec3 snowLit = vec3(0.74, 0.80, 0.90) * (Lc * max(dot(Ns, Lw), 0.0) * shadow * sh * 0.3183 + amb * ao * (1.0 + face * vec3(1.0, 0.84, 0.68))) * (0.90 + 0.17 * drift);
    // bare ice: dark and glassy, but not a perfect mirror (a rough cap on the Fresnel term) and streaked with blown snow dust
    float dust = smoothstep(0.30, 0.80, fbm3(vec2(dot(vWPos.xz, dw) * 0.05, dot(vWPos.xz, dc) * 0.9) + 9.0) * 0.6 + fbm3(vWPos.xz * 1.7) * 0.4) * uSnowIce * (1.0 - swept);
    float Fice = min(F, 0.38);
    vec3 iceCol = lit * (1.0 - Fice) + R * Fice * 0.7;
    iceCol = mix(iceCol, vec3(0.70, 0.76, 0.86) * (Lc * max(Lw.y, 0.0) * shadow * 0.3183 + amb), dust * 0.35);
    iceCol = mix(iceCol, snowLit, snowAmt);
    col = mix(col, iceCol, ice); alpha = mix(alpha, mix(0.96, 0.58, young), ice);
  }

  // ---- waterline softness and fog (premultiplied output: fog the reflection part, add the in-scatter for the covered share)
  col *= edge; alpha *= edge;
  vec4 fg = atmosphereFog(vWPos, cameraPosition);
  col = col * (1.0 - fg.a) + fg.rgb * fg.a * alpha;
  gl_FragColor = vec4(col, alpha);
}
`;

export const water = {
  mesh: null, rt: null, vcam: new THREE.PerspectiveCamera(), material: null,
  _rot: new THREE.Matrix4(), _camPos: new THREE.Vector3(), _look: new THREE.Vector3(), _p0: new THREE.Vector3(),
  _n: new THREE.Vector3(0, 1, 0), _plane: new THREE.Plane(), _clip: new THREE.Vector4(), _q: new THREE.Vector4(),
  _rip: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()], _gust: new THREE.Vector2(),      // how far the ripple layers and the gust patches have travelled (m)

  // The lake material on its own (the shader gate compiles it without the lake's geometry).
  makeMaterial() {
    const uniforms = {
      ...THREE.UniformsUtils.merge([THREE.UniformsLib.lights]), ...U, ...waves.uniforms,
      uRipple: { value: rippleTexture(Q.low ? 256 : 512) }, uReflTex: { value: null }, uReflMatrix: { value: new THREE.Matrix4() },
      uReflOn: { value: 0 }, uFov: { value: new THREE.Vector2(2, 1) }, uWaveAmp: { value: 0.1 },
      uHole: { value: new THREE.Vector4(HOLE.x, HOLE.z, HOLE.r, 0) }, uSweep: { value: new THREE.Vector2(0, HOLE.sweep) }, uSnowIce: { value: 0 }, uAlgae: { value: 0 },
      uRip1: { value: this._rip[0] }, uRip2: { value: this._rip[1] }, uRip3: { value: this._rip[2] }, uGust: { value: this._gust },
    };
    return new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, lights: true, transparent: true, premultipliedAlpha: true, depthWrite: false });
  },

  init() {
    const mat = this.material = this.makeMaterial();
    const mesh = this.mesh = new THREE.Mesh(lakeGeometry(), mat);
    mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.renderOrder = -10; mesh.name = 'water';
    G.scene.add(mesh);
    // the reflection pass draws layer 1: the sky dome (without its sun and moon discs: the glitter is computed analytically), the light, and whatever opts in
    G.sky.dome.layers.enable(1); G.sky.light.layers.enable(1); G.sky.hemi.layers.enable(1);
    this.vcam.layers.set(1);
    G.onResize.push((w, h) => this.setSize(w, h));
    this.setSize(G.width, G.height);
    G.preRender.push((renderer, scene, camera) => this.preRender(renderer, scene, camera));
    G.add((dt) => this.update(dt));
    G.water = this;
  },

  setSize(w, h) {
    const k = Q.low ? 3 : 2;
    const rw = Math.max(2, Math.round(w / k)), rh = Math.max(2, Math.round(h / k));
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      this.material.uniforms.uReflTex.value = this.rt.texture;
    } else this.rt.setSize(rw, rh);
  },

  update(dt) {
    const u = this.material.uniforms, cam = G.camera;
    const tv = Math.tan(cam.fov * Math.PI / 360);
    u.uFov.value.set(1 / tv, 1 / (tv * cam.aspect));
    u.uWaveAmp.value = waves.ampSum;
    // what the visitor has done to the lake, and what it has become (science.js): the air hole, the swept disc, the snow on the ice, the algae
    const sc = G.science ? G.science.S.lake : null;
    if (sc) { u.uHole.value.w = sc.hole; u.uSweep.value.x = sc.swept; u.uSnowIce.value = Math.min(clamp(sc.snowIce / 8, 0, 1), U.uSnowCover.value); u.uAlgae.value = sc.chl; }
    // The ripple layers ride downwind: integrate how far each has travelled. (A speed multiplied by the clock instead would make
    // the whole pattern jump whenever the wind changed, and the wind's direction would swing it round the lake.)
    const w = G.wind; if (!w || !(dt > 0)) return;
    const c = (0.22 + 0.11 * w.U10) * dt, dx = Math.cos(w.angle) * c, dz = Math.sin(w.angle) * c;
    for (let i = 0; i < 3; i++) { const o = this._rip[i], s = RIPPLE[i]; o.x += dx * s.speed; o.y += dz * s.speed; wrapOff(o, s.tile, s.c, s.s); }
    this._gust.x += dx * 0.6; this._gust.y += dz * 0.6;
  },

  // Planar reflection (after three.js Reflector): render the scene from the eye mirrored in the water plane.
  preRender(renderer, scene, camera) {
    const u = this.material.uniforms;
    if (G.inside || !this.rt) { u.uReflOn.value = 0; return; }
    if (!Q.capture && (G.frame & 1)) return;                 // real time: every other frame is enough
    const camPos = this._camPos.setFromMatrixPosition(camera.matrixWorld);
    if (camPos.y < 0.05) { u.uReflOn.value = 0; return; }
    camera.updateMatrixWorld();
    this._rot.extractRotation(camera.matrixWorld);
    const look = this._look.set(0, 0, -1).applyMatrix4(this._rot).add(camPos);
    const vc = this.vcam;
    vc.position.set(camPos.x, -camPos.y, camPos.z);
    vc.up.set(0, 1, 0).applyMatrix4(this._rot); vc.up.y *= -1;
    vc.lookAt(look.x, -look.y, look.z);
    vc.near = camera.near; vc.far = camera.far; vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    u.uReflMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // oblique near plane just under the water, so nothing below the surface leaks into the reflection
    this._plane.setFromNormalAndCoplanarPoint(this._n, this._p0.set(0, CLIP_Y, 0)).applyMatrix4(vc.matrixWorldInverse);
    const cp = this._clip.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);
    const e = vc.projectionMatrix.elements, q = this._q;
    q.x = (Math.sign(cp.x) + e[8]) / e[0]; q.y = (Math.sign(cp.y) + e[9]) / e[5]; q.z = -1; q.w = (1 + e[10]) / e[14];
    cp.multiplyScalar(2 / cp.dot(q));
    e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1 - 0.003; e[14] = cp.w;
    const du = G.sky.dome.material.uniforms.uEnvPass; du.value = 1;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt); renderer.render(scene, vc); renderer.setRenderTarget(prev);
    du.value = 0;
    u.uReflOn.value = 1;
  },
};

register('water', async (progress) => { progress(0.3, 'Filling the lake'); water.init(); });
