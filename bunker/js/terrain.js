// terrain.js — the ground: one warped grid mesh built from heightfield.js, shaded entirely in code, plus the snowpack as real geometry.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { heightAt, lakeDist, clearingDist, forestMask, meadowMask, lawnMask, dirtMask, WATER } from './heightfield.js';
import { surface } from './surface.js';
import { fbm2 } from './util.js';

export const TERRAIN_R = 1500;

// Height of the walkable ground including the snowpack (the same rule as the vertex shader; patchy cover is approximated).
export function groundAt(x, z, snowDepth = U.uSnowDepth.value) {
  const h = heightAt(x, z);
  if (snowDepth <= 0.001 || h < WATER) return h;
  const cover = snowDepth > 0.12 ? 1 : Math.min(1, Math.max(0, (snowDepth - 0.03 * fbm2(x * 0.35, z * 0.35, 2)) / 0.07));
  return h + snowDepth * cover;
}

const VERT_PARS = `
attribute vec4 aMask;      // forest, meadow, lawn, dirt
attribute float aShore;    // signed distance to the shoreline (m)
varying vec4 vMask; varying float vShore;
`;

const VERT_HOOK = `
vMask = aMask; vShore = aShore;
{
  vec3 nW = normalize(mat3(modelMatrix) * objectNormal);
  float steep = 1.0 - nW.y;
  // The snowpack is real geometry: the ground rises by the snow depth. Thin packs linger in patches.
  float sn = vnoise(sWP.xz * 0.35) * 0.6 + vnoise(sWP.xz * 1.7) * 0.4;
  float cover = smoothstep(0.0, 0.07, uSnowDepth - 0.05 * sn) * (1.0 - smoothstep(0.45, 0.85, steep));
  // Wind drifts: a long tail in the cabin's lee, a horseshoe against its windward face, scoured corners.
  vec2 dd = uDriftDir; vec2 q = vec2(dot(sWP.xz, dd), dot(sWP.xz, vec2(-dd.y, dd.x)));
  float lee = smoothstep(5.0, 10.0, q.x) * exp(-max(q.x - 10.0, 0.0) / 10.0) * exp(-q.y * q.y / 40.0);
  float ring = length(q / vec2(9.2, 7.6));
  float horse = exp(-pow((ring - 1.0) * 3.6, 2.0)) * smoothstep(4.0, -2.0, q.x);
  float corner = exp(-pow((abs(q.y) - 7.2) / 1.6, 2.0)) * exp(-pow((abs(q.x) - 6.4) / 2.2, 2.0));
  float drift = uDrift * uSnowDepth * (0.85 * lee + 0.6 * horse - 0.7 * corner);
  sWP.y += uSnowDepth * cover + drift * cover;
}
`;

const FRAG_PARS = `
varying vec4 vMask; varying float vShore;
uniform float uGrassH;
// Raindrop rings: one drop per cell, ring radius grows and fades. Driven by the rain, so calm dry weather has none.
vec2 rainRings(vec2 p, float t) {
  vec2 c = floor(p), f = fract(p) - 0.5; vec2 acc = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)); vec2 h = hash22(c + g);
    float ph = fract(t * (0.7 + 0.6 * h.x) + h.y);
    vec2 r = f - g - (h - 0.5) * 0.6; float d = length(r); float rad = ph * 0.42;
    acc += normalize(r + 1e-4) * sin((d - rad) * 46.0) * smoothstep(0.05, 0.0, abs(d - rad)) * (1.0 - ph);
  }
  return acc;
}
`;

const COLOR_HOOK = `
{
  vec3 p = vWPos; vec3 nW = normalize(vWNormal);
  float h = p.y; float slope = 1.0 - nW.y;
  float forest = vMask.x, meadow = vMask.y, lawn = vMask.z, dirt = vMask.w;
  float tdist = length(p - cameraPosition);
  float dFine = 1.0 - smoothstep(35.0, 130.0, tdist), dMicro = 1.0 - smoothstep(8.0, 34.0, tdist), dLeaf = 1.0 - smoothstep(25.0, 90.0, tdist);
  float dRock = 1.0 - smoothstep(120.0, 520.0, tdist);          // on the mountains the fine rock detail is far below a pixel: it would only alias
  vec2 pr = mat2(0.80, 0.60, -0.60, 0.80) * p.xz;               // the ground plane turned 37 degrees: value noise on a square lattice shows its cells
  float nBig = fbm(p.xz * 0.035), nMid = fbm(pr * 0.31), nFine = mix(0.5, fbm(p.xz * 2.7), dFine), nMicro = mix(0.5, vnoise(p.xz * 19.0), dMicro);
  // --- meadow and lawn: lush green, dry straw patches, clover in the lawn
  float dry = smoothstep(0.42, 0.78, nMid * 0.6 + nBig * 0.5 + uSeason.z * 0.35 - 0.08);
  vec3 grassA = mix(vec3(0.085, 0.185, 0.035), vec3(0.150, 0.230, 0.050), nFine);
  vec3 grassB = mix(vec3(0.250, 0.250, 0.095), vec3(0.320, 0.275, 0.125), nFine);
  vec3 grass = mix(grassA, grassB, dry * (0.5 + 0.5 * uSeason.z));
  // two scales on two turned planes: one scale of value noise thresholds into blobs that sit on the lattice
  float clover = lawn * smoothstep(0.50, 0.70, fbm3(pr * 0.9 + 5.0) * 0.62 + fbm3(p.xz * 0.23 + 2.0) * 0.38);
  grass = mix(grass, vec3(0.050, 0.140, 0.040), clover * 0.55);
  // --- forest floor: needles and moss, leaf litter in autumn and winter
  vec3 needles = mix(vec3(0.140, 0.100, 0.062), vec3(0.215, 0.160, 0.098), nFine);
  // moss grows in soft-edged patches broken up by finer noise, not in hard blobs
  float moss = smoothstep(0.44, 0.80, fbm3(p.xz * 0.55 + 11.0) * 0.70 + fbm(p.xz * 2.1 + 3.0) * 0.30);
  vec3 floorC = mix(needles * (0.86 + 0.28 * nBig), vec3(0.082, 0.128, 0.048), moss * 0.6);
  // in the growing season the floor greens up: ferns, moss and seedlings between the needles
  float green = uSeason.x * smoothstep(0.30, 0.72, fbm3(p.xz * 0.33 + 7.0) * 0.65 + nMid * 0.35);
  floorC = mix(floorC, vec3(0.070, 0.130, 0.042) * (0.8 + 0.4 * nFine), green * 0.62);
  vec3 vo = mix(vec3(0.6, 0.9, 0.5), voronoi(p.xz * 5.5), dLeaf);
  float leafShape = smoothstep(0.44, 0.22, vo.x) * step(0.35, vo.z) * dLeaf;
  vec3 litterC = mix(vec3(0.330, 0.150, 0.045), vec3(0.480, 0.290, 0.070), fract(vo.z * 7.3));
  floorC = mix(floorC, litterC, leafShape * uSeason.z * 0.9);
  // --- worn dirt
  vec3 dirtC = mix(vec3(0.170, 0.115, 0.075), vec3(0.250, 0.185, 0.120), nFine) * (0.85 + 0.3 * nMicro);
  // --- shoreline: pebbly sand, silt under the water
  vec3 pv = mix(vec3(0.5, 0.9, 0.5), voronoi(p.xz * 8.5), dFine);
  vec3 pebbleC = mix(vec3(0.300, 0.275, 0.240), vec3(0.500, 0.470, 0.420), pv.z) * (0.72 + 0.5 * smoothstep(0.32, 0.0, pv.x));
  vec3 sandC = vec3(0.400, 0.340, 0.245) * (0.85 + 0.3 * nFine);
  vec3 shoreC = mix(sandC, pebbleC, smoothstep(0.5, 0.15, pv.x) * 0.85);
  vec3 siltC = vec3(0.085, 0.095, 0.060) * (0.8 + 0.4 * nFine);
  // --- lichen granite on steep ground
  float crack = smoothstep(0.05, 0.0, abs(fbm3(p.xz * 0.6 + p.y * 0.4) - 0.5)) * dRock;
  vec3 granite = mix(vec3(0.270, 0.262, 0.255), vec3(0.430, 0.415, 0.395), mix(0.5, fbm(p.xz * 1.3 + p.y * 0.7), dRock)) * (1.0 - 0.5 * crack);
  float lichen = smoothstep(0.60, 0.74, fbm3(p.xz * 2.3 + p.y * 1.7 + 3.0)) * dRock;
  granite = mix(granite, mix(vec3(0.400, 0.450, 0.310), vec3(0.600, 0.430, 0.160), step(0.55, vnoise(p.xz * 0.7 + p.y))), lichen * 0.5);
  float rock = smoothstep(0.20, 0.40, slope + (nBig - 0.5) * 0.10 + (nMid - 0.5) * 0.14 * dRock);
  // --- compose
  float grassy = max(meadow, lawn);
  vec3 c = mix(floorC, grass, grassy);
  // the yard around the cabin: short, trodden grass that yellows toward autumn
  vec2 yq = max(abs(vec2(p.x, p.z - 1.5)) - vec2(10.5, 12.5), 0.0);
  float yard = (1.0 - smoothstep(0.0, 6.0, length(yq))) * (1.0 - grassy);
  c = mix(c, mix(grass, vec3(0.205, 0.215, 0.085), 0.30 + 0.30 * nBig + 0.25 * uSeason.y), yard * (0.78 + 0.22 * nMid));
  c = mix(c, dirtC, dirt * (0.7 + 0.3 * nMid));
  float beach = 1.0 - smoothstep(0.5, 3.6, vShore + (nMid - 0.5) * 1.6);
  c = mix(c, shoreC, beach);
  c = mix(c, siltC, smoothstep(0.0, -1.3, h));
  c = mix(c, granite, rock);
  // Permanent snow on the high peaks. The valley's mountains are 190-300 m high with a median slope of 0.17 (1 - n.y), so the
  // line sits near 205 m, wanders with the large noise, and the snow lies on the gentler faces only: the steep ones keep their rock
  // and the mountain keeps its shape instead of turning into one white dome.
  float snowLine = 205.0 + (nBig - 0.5) * 60.0;
  float peak = smoothstep(snowLine, snowLine + 40.0, h) * (1.0 - smoothstep(0.20, 0.38, slope + (nBig - 0.5) * 0.10));
  vec3 peakSnow = mix(vec3(0.72, 0.79, 0.90), vec3(0.86, 0.89, 0.94), fbm(p.xz * 0.012 + 3.0));
  c = mix(c, peakSnow, peak);
  // distant slopes under the impostor forest read darker
  c *= mix(1.0, 0.5, forest * smoothstep(110.0, 380.0, length(p.xz - cameraPosition.xz)));
  c *= 0.84 + 0.32 * nBig;                                        // macro variation: no visible repeats anywhere
  diffuseColor.rgb = c;
  sBaseRough = mix(0.96, 0.78, rock);
  // detail bump from the fine noise field
  float e = 0.06;
  float b0 = mix(0.5, vnoise(p.xz * 7.0), dFine), bx = mix(0.5, vnoise(p.xz * 7.0 + vec2(e, 0.0)), dFine), bz = mix(0.5, vnoise(p.xz * 7.0 + vec2(0.0, e)), dFine);
  sBumpW = vec3(b0 - bx, 0.0, b0 - bz) * mix(1.6, 0.7, rock) * (1.0 - peak);
  // puddles in low ground when it rains; raindrop rings on them
  float low = fbm3(p.xz * 0.42 + 2.0);
  sPuddle = smoothstep(0.60, 0.68, low + uWet * 0.32 - 0.16) * smoothstep(0.975, 0.996, nW.y) * smoothstep(0.2, 0.55, uWet) * (1.0 - uSnowCover);
  if (sPuddle > 0.01) {
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.030, 0.034, 0.036), sPuddle);
    sBumpW = mix(sBumpW, vec3(0.0), sPuddle);
    if (uRain > 0.01) sBumpW += vec3(rainRings(p.xz * 2.2, uTime).x, 0.0, rainRings(p.xz * 2.2, uTime).y) * 0.35 * uRain * sPuddle;
  }
  if (uRain > 0.01 && uSnowCover < 0.5) sBumpW += vec3(rainRings(p.xz * 3.1 + 7.0, uTime * 1.13).x, 0.0, rainRings(p.xz * 3.1 + 7.0, uTime * 1.13).y) * 0.06 * uRain * smoothstep(0.9, 1.0, nW.y);
}
`;

export const terrain = {
  mesh: null, N: 0, xs: null,

  build(onProgress) {
    const N = Q.low ? 256 : 448; this.N = N;
    const R = TERRAIN_R;
    const warp = (u, a) => R * (a * u + (1 - a) * u * u * u);
    const mat = surface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 }),
      { id: 'terrain', vertexNoise: true, vertexPars: VERT_PARS, vertexHook: VERT_HOOK, fragPars: FRAG_PARS, colorHook: COLOR_HOOK, snow: 1, wet: 1, frost: 1 });
    // A grid of vertices, fine at the cabin (0.6 m cells) and coarse far away (the warp), with heights, normals and surface masks.
    const grid = (n, cell) => {
      const du = 2 / n, a = cell / (R * du), n1 = n + 1, count = n1 * n1;
      const xs = new Float32Array(n1); for (let i = 0; i <= n; i++) xs[i] = warp(-1 + i * du, a);
      const H = new Float32Array(count);
      for (let j = 0; j < n1; j++) { const z = xs[j]; for (let i = 0; i < n1; i++) H[j * n1 + i] = heightAt(xs[i], z); }
      const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), mask = new Float32Array(count * 4), shore = new Float32Array(count);
      const pre = { d: 0, h: 0, slope: 0 };
      for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
        const k = j * n1 + i, x = xs[i], z = xs[j];
        const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, n), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, n);
        const hx = (H[j * n1 + i1] - H[j * n1 + i0]) / (xs[i1] - xs[i0]), hz = (H[j1 * n1 + i] - H[j0 * n1 + i]) / (xs[j1] - xs[j0]);
        const l = Math.hypot(hx, 1, hz);
        pos[k * 3] = x; pos[k * 3 + 1] = H[k]; pos[k * 3 + 2] = z;
        nor[k * 3] = -hx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -hz / l;
        const ny = 1 / l;
        if (Math.abs(x) < 460 && Math.abs(z) < 460) {
          const d = lakeDist(x, z); pre.d = d; pre.h = H[k]; pre.slope = Math.sqrt(1 - ny * ny) / Math.max(ny, 1e-3);
          mask[k * 4] = forestMask(x, z, pre); mask[k * 4 + 1] = meadowMask(x, z); mask[k * 4 + 2] = lawnMask(x, z); mask[k * 4 + 3] = dirtMask(x, z);
          shore[k] = d;
        } else { mask[k * 4] = H[k] < 130 ? 1 : 0; shore[k] = 60; }
      }
      return { n, n1, xs, pos, nor, mask, shore };
    };
    const geometry = (g, idx) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(g.nor, 3));
      geo.setAttribute('aMask', new THREE.BufferAttribute(g.mask, 4));
      geo.setAttribute('aShore', new THREE.BufferAttribute(g.shore, 1));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      return geo;
    };
    // alternate the diagonal so the grid has no directional bias
    const indices = (g, i0, i1, j0, j1) => {
      const idx = new Uint32Array((i1 - i0) * (j1 - j0) * 6); let q = 0;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const a0 = j * g.n1 + i, b0 = a0 + 1, c0 = a0 + g.n1, d0 = c0 + 1;
        if ((i + j) & 1) { idx[q++] = a0; idx[q++] = c0; idx[q++] = b0; idx[q++] = b0; idx[q++] = c0; idx[q++] = d0; }
        else { idx[q++] = a0; idx[q++] = c0; idx[q++] = d0; idx[q++] = a0; idx[q++] = d0; idx[q++] = b0; }
      }
      return idx;
    };
    // The grid is cut into K x K chunks that share its vertices: three.js culls the chunks outside the view, so a frame draws
    // a part of the 400k triangles instead of all of them. The terrain does not cast shadows (the shadow map covers only the
    // clearing and the shore, where the ground is flat).
    const g = grid(N, Q.low ? 1.35 : 0.6), K = 8, C = N / K, group = new THREE.Group();
    group.name = 'terrain';
    for (let cj = 0; cj < K; cj++) for (let ci = 0; ci < K; ci++) {
      const geo = geometry(g, indices(g, ci * C, (ci + 1) * C, cj * C, (cj + 1) * C));
      const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      for (let j = cj * C; j <= (cj + 1) * C; j++) for (let i = ci * C; i <= (ci + 1) * C; i++) {
        const k = (j * g.n1 + i) * 3;
        lo.x = Math.min(lo.x, g.pos[k]); lo.y = Math.min(lo.y, g.pos[k + 1]); lo.z = Math.min(lo.z, g.pos[k + 2]);
        hi.x = Math.max(hi.x, g.pos[k]); hi.y = Math.max(hi.y, g.pos[k + 1]); hi.z = Math.max(hi.z, g.pos[k + 2]);
      }
      geo.boundingSphere = new THREE.Sphere(lo.clone().add(hi).multiplyScalar(0.5), lo.distanceTo(hi) * 0.5);
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true; m.castShadow = false; m.matrixAutoUpdate = false; m.name = 'terrain';
      group.add(m);
    }
    // The lake's reflection pass (layer 1) draws a coarse copy of the valley instead: it is mirrored and rippled.
    const g2 = grid(Q.low ? 128 : 192, Q.low ? 2.5 : 2.0), proxy = new THREE.Mesh(geometry(g2, indices(g2, 0, g2.n, 0, g2.n)), mat);
    proxy.name = 'terrain.reflection'; proxy.layers.set(1); proxy.frustumCulled = false; proxy.matrixAutoUpdate = false;
    group.add(proxy);
    this.proxy = proxy; this.mesh = group;
    return group;
  },
};
