// particles.js — the sprite engine (chimney and fire-pit smoke, steam, lake mist, drips, splashes, sparks, fireflies,
// blowing snow) and the drawing of the rain and the snow, which weather.js simulates drop by drop.
//
// Physics
//   * smoke, steam and mist are passive tracers: their velocity relaxes to the local wind of the shared field (wind.js)
//     within 0.5 s, they rise on a buoyancy that decays as they mix with the cold air (time constant 3.5 s), and they
//     are spread by turbulence: an Ornstein-Uhlenbeck velocity with sigma = 1.3 u*;
//   * drips and spray are ballistic (gravity 9.81 m/s^2) with a little wind;
//   * rain and snow are particles (weather.js): each is drawn as a streak along its own velocity, as long as the distance it
//     covers while the shutter is open. Nothing falls inside the cabin, under its roofs or under the lake's surface;
//   * flakes right at the lens are drawn big, soft and out of focus;
//   * blowing snow: dry snow lifts off the surface above about 4.5 m/s at 1 m (climate.blowing) and streams along the ground.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
import { GLSL_NOISE, GLSL_ATMO } from './glsl.js';
import { lakeDist, WATER } from './heightfield.js';
import { groundAt } from './terrain.js';
import { climate } from './climate.js';
import { events } from './events.js';
import { HX, HZ, DECKS, FLOOR, CHIMNEY, PROPS } from './layout.js';
import { rng, sat, smoothstep, lerp, clamp, TAU } from './util.js';
import { precip, sheltered, minPx } from './weather.js';

const M = Q.low ? 900 : 2600;          // alpha-blended sprites
const A = Q.low ? 220 : 520;           // additive sprites (sparks, fireflies)
const SMOKE = 0, STEAM = 1, MIST = 2, DRIP = 3, SPLASH = 4, BLOW = 5, SPRAY = 6;
const SPARK = 0, FIREFLY = 1;
const rnd = rng(4242);
const _w = { x: 0, y: 0, z: 0 };
const uPix = { value: 0.001 };

// ---- sprite engine -------------------------------------------------------------------------------------------------
const F = (n) => new Float32Array(n);
const px = F(M), py = F(M), pz = F(M), vx = F(M), vy = F(M), vz = F(M), ox = F(M), oy = F(M), oz = F(M);
const age = F(M), life = F(M), s0 = F(M), s1 = F(M), rot = F(M), rotV = F(M), alpha = F(M), heat = F(M), grav = F(M), tau = F(M);
const cr = F(M), cg = F(M), cb = F(M), seed = F(M), lit = F(M), h0 = F(M);
const kind = new Uint8Array(M);
const ALL = [px, py, pz, vx, vy, vz, ox, oy, oz, age, life, s0, s1, rot, rotV, alpha, heat, grav, tau, cr, cg, cb, seed, lit, h0];
let n = 0;
const depth = F(M), order = [];

function emit(k, x, y, z, ux, uy, uz, lf, a0, a1, al, r, g, b, ht = 0, gr = 0, tw = 0.5) {
  const i = n < M ? n++ : Math.floor(rnd() * M);
  kind[i] = k; px[i] = x; py[i] = y; pz[i] = z; vx[i] = ux; vy[i] = uy; vz[i] = uz; ox[i] = oy[i] = oz[i] = 0;
  age[i] = 0; life[i] = lf; s0[i] = a0; s1[i] = a1; alpha[i] = al; cr[i] = r; cg[i] = g; cb[i] = b; heat[i] = ht; grav[i] = gr; tau[i] = tw;
  rot[i] = rnd() * TAU; rotV[i] = (rnd() - 0.5) * 0.8; seed[i] = rnd();
  lit[i] = (Math.abs(x) < HX && Math.abs(z) < HZ && y > FLOOR - 0.3) ? 0.16 : 1;      // indoors: lit by the room, not by the sky
  return i;
}
function kill(i) { const l = --n; if (i !== l) { for (const a of ALL) a[i] = a[l]; kind[i] = kind[l]; } }

// where a drop lands, and what it lands on
function surfaceAt(x, z) {
  if (x > -HX - 0.2 && x < HX + 0.2 && z > -HZ - 0.2 && z < HZ + 0.2) return { y: FLOOR + 0.02, s: 'boards' };
  for (const d of DECKS) if (x > d[0] && x < d[2] && z > d[1] && z < d[3]) return { y: FLOOR + 0.02, s: 'boards' };
  const g = groundAt(x, z);
  if (g < WATER + 0.02) return { y: (G.waves ? G.waves.heightAt(x, z) : 0), s: U.uIce.value > 0.5 ? 'stone' : 'water' };
  return { y: g, s: U.uSnowCover.value > 0.3 ? 'snow' : (lakeDist(x, z) < 3 ? 'stone' : 'grass') };
}

function step(dt) {
  const wind = G.wind, sig = 1.3 * wind.ustar, q = Math.sqrt(2 * dt / 0.8), decay = Math.exp(-dt / 3.5);
  let i = 0;
  while (i < n) {
    age[i] += dt;
    if (age[i] >= life[i]) { kill(i); continue; }
    const k = kind[i];
    wind.windAt(px[i], py[i], pz[i], _w);
    const kw = 1 - Math.exp(-dt / tau[i]);
    vx[i] += (_w.x - vx[i]) * kw; vz[i] += (_w.z - vz[i]) * kw;
    if (k === DRIP || k === SPRAY) { vy[i] -= grav[i] * dt; }
    else {
      vy[i] += (_w.y - vy[i]) * kw * 0.5 + heat[i] * dt; heat[i] *= decay;
      // turbulence: an Ornstein-Uhlenbeck velocity, sigma = 1.3 u*
      const sp = k === MIST ? 0.5 : (k === BLOW ? 0.35 : 1);
      ox[i] += -ox[i] * dt / 0.8 + sig * sp * q * rnd.gauss(); oy[i] += -oy[i] * dt / 0.8 + sig * sp * q * rnd.gauss(); oz[i] += -oz[i] * dt / 0.8 + sig * sp * q * rnd.gauss();
    }
    px[i] += (vx[i] + ox[i]) * dt; py[i] += (vy[i] + oy[i]) * dt; pz[i] += (vz[i] + oz[i]) * dt;
    rot[i] += rotV[i] * dt;
    if (k === DRIP) {
      const s = surfaceAt(px[i], pz[i]);
      if (py[i] <= s.y) {
        events.emit('dripHit', { x: px[i], y: s.y, z: pz[i], surface: s.s });
        if (s.s === 'water' || s.s === 'boards' || s.s === 'stone') emit(SPLASH, px[i], s.y + 0.01, pz[i], 0, 0, 0, 0.22, 0.015, 0.07, 0.45, 0.8, 0.85, 0.9);
        kill(i); continue;
      }
    } else if (k === BLOW) {
      const gy = groundAt(px[i], pz[i]) + h0[i];
      py[i] += (gy - py[i]) * Math.min(1, 3 * dt);                 // it streams along the surface
    }
    i++;
  }
}

// ---- additive sprites: sparks and fireflies ------------------------------------------------------------------------
const ax = F(A), ay = F(A), az = F(A), avx = F(A), avy = F(A), avz = F(A), aAge = F(A), aLife = F(A), aSize = F(A), aSeed = F(A), aInt = F(A);
const aKind = new Uint8Array(A), addCol = F(A * 3);
const AALL = [ax, ay, az, avx, avy, avz, aAge, aLife, aSize, aSeed, aInt];
let na = 0;
function emitAdd(k, x, y, z, ux, uy, uz, lf, size, inten, r, g, b) {
  const i = na < A ? na++ : Math.floor(rnd() * A);
  aKind[i] = k; ax[i] = x; ay[i] = y; az[i] = z; avx[i] = ux; avy[i] = uy; avz[i] = uz; aAge[i] = 0; aLife[i] = lf; aSize[i] = size; aInt[i] = inten; aSeed[i] = rnd();
  addCol[i * 3] = r; addCol[i * 3 + 1] = g; addCol[i * 3 + 2] = b;
}
function killAdd(i) { const l = --na; if (i !== l) { for (const a of AALL) a[i] = a[l]; aKind[i] = aKind[l]; addCol[i * 3] = addCol[l * 3]; addCol[i * 3 + 1] = addCol[l * 3 + 1]; addCol[i * 3 + 2] = addCol[l * 3 + 2]; } }
function stepAdd(dt) {
  const wind = G.wind;
  let i = 0;
  while (i < na) {
    aAge[i] += dt;
    if (aAge[i] >= aLife[i]) { killAdd(i); continue; }
    if (aKind[i] === SPARK) {
      wind.windAt(ax[i], ay[i], az[i], _w);
      const d = Math.exp(-dt * 1.6);
      avx[i] = avx[i] * d + _w.x * 0.12 * dt * 6; avz[i] = avz[i] * d + _w.z * 0.12 * dt * 6; avy[i] = avy[i] * d - 2.6 * dt;
      ax[i] += avx[i] * dt; ay[i] += avy[i] * dt; az[i] += avz[i] * dt;
    } else {
      // a firefly wanders slowly and keeps to its height above the meadow
      avx[i] += (rnd() - 0.5) * 1.6 * dt; avy[i] += (rnd() - 0.5) * 0.8 * dt; avz[i] += (rnd() - 0.5) * 1.6 * dt;
      const d = Math.exp(-dt * 0.9); avx[i] *= d; avy[i] *= d; avz[i] *= d;
      ax[i] += avx[i] * dt; ay[i] += avy[i] * dt; az[i] += avz[i] * dt;
      const gy = groundAt(ax[i], az[i]); if (ay[i] < gy + 0.25) ay[i] = gy + 0.25; if (ay[i] > gy + 2.2) ay[i] = gy + 2.2;
    }
    i++;
  }
}

// ---- shaders --------------------------------------------------------------------------------------------------------
const SPRITE_VS = /* glsl */`
attribute vec4 iPos;      // x, y, z, size
attribute vec4 iCol;      // rgb, alpha
attribute vec4 iMisc;     // rotation, shape (0 wisp, 1 streak, 2 ring, 3 drop), seed, aspect (width / length)
varying vec2 vUv; varying vec4 vCol; varying vec3 vMisc; varying vec3 vW;
void main() {
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  float c = cos(iMisc.x), s = sin(iMisc.x);
  vec2 q = vec2(position.x, position.y * iMisc.w);
  mv.xy += vec2(c * q.x + s * q.y, -s * q.x + c * q.y) * iPos.w;
  gl_Position = projectionMatrix * mv;
  vUv = uv; vCol = iCol; vMisc = iMisc.xyz; vW = iPos.xyz;
}
`;
const SPRITE_FS = /* glsl */`
uniform vec3 uAmbSky;
uniform vec3 uMoonDir;
varying vec2 vUv; varying vec4 vCol; varying vec3 vMisc; varying vec3 vW;
${GLSL_NOISE}
${GLSL_ATMO}
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p); float a;
  if (vMisc.y < 0.5) { float nz = vnoise(vUv * 3.0 + vMisc.z * 17.0) * 0.6 + vnoise(vUv * 7.0 + vMisc.z * 31.0) * 0.4; a = smoothstep(1.0, 0.15, r + (nz - 0.5) * 1.0); a *= a; }      // a wisp: eroded at its edge, soft at its heart
  else if (vMisc.y < 1.5) { a = smoothstep(1.0, 0.1, abs(p.x)) * smoothstep(1.0, 0.0, abs(p.y)); }
  else if (vMisc.y < 2.5) { a = smoothstep(0.22, 0.0, abs(r - 0.72)); }
  else { a = smoothstep(1.0, 0.6, r); }
  a *= vCol.a;
  if (a < 0.004) discard;
  vec3 V = normalize(vW - cameraPosition);
  vec3 Ls = uSunDir.y > -0.05 ? uSunDir : uMoonDir;                 // the sun by day, the moon by night
  float fwd = pow(max(dot(V, Ls), 0.0), 4.0);
  // a wisp is lit like a soft ball: the side toward the light is brighter, the underside lies in its own shade
  vec3 nV = normalize(vec3(p, sqrt(max(1.0 - r * r, 0.0)) + 0.35));
  float nl = dot(nV, normalize((viewMatrix * vec4(Ls, 0.0)).xyz)) * 0.5 + 0.5;
  float shade = vMisc.y < 0.5 ? 0.30 + 0.70 * nl * nl : 1.0;
  vec3 col = vCol.rgb * (uAmbSky * 1.25 + uSunColor * (0.35 * shade + 0.6 * fwd * shade));
  col = applyAtmosphere(col, vW, cameraPosition);
  gl_FragColor = vec4(col * a, a);
}
`;
const ADD_FS = /* glsl */`
varying vec2 vUv; varying vec4 vCol; varying vec3 vMisc; varying vec3 vW;
void main() {
  float r = length(vUv * 2.0 - 1.0);
  float a = smoothstep(1.0, 0.0, r); a *= a;
  gl_FragColor = vec4(vCol.rgb * a * vCol.a, 1.0);
}
`;

const PRECIP_VS = /* glsl */`
attribute vec4 iPos;      // x, y, z, diameter (mm)
attribute vec4 iVel;      // vx, vy, vz, alpha
uniform float uPix;       // metres per pixel at 1 m
uniform float uExposure;  // seconds the shutter stays open
uniform float uMinPx;     // nothing is drawn thinner than this many pixels
uniform vec3 uCamVel;     // the camera's own velocity (m/s)
varying vec2 vUv; varying float vA; varying vec3 vW; varying float vAsp;
#ifdef SNOW
vec3 h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
#endif
void main() {
#ifdef SNOW
  // every simulated flake stands for a little group of flakes round it (SNOW_K are drawn), so the sky is full of them
  float fid = floor(float(gl_InstanceID) / float(SNOW_K)), cid = float(gl_InstanceID) - fid * float(SNOW_K);
  vec3 h = h3(vec3(fid, cid, 3.0));
  float d0 = length((viewMatrix * vec4(iPos.xyz, 1.0)).xyz);
  vec4 mv = viewMatrix * vec4(iPos.xyz + (h - 0.5) * vec3(1.1, 0.7, 1.1), 1.0);
  float group = cid < 0.5 ? 1.0 : smoothstep(2.5, 6.0, d0);          // close to the eye a flake is alone: its group would be seen moving as one
  float dTrue = iPos.w * 0.001 * (cid < 0.5 ? 1.0 : 0.7 + 0.6 * h.x);
#else
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  float dTrue = iPos.w * 0.001;
#endif
  vec3 vv = (viewMatrix * vec4(iVel.xyz - uCamVel, 0.0)).xyz;      // how it moves across the picture
  float dist = max(length(mv.xyz), 0.05);
  float speed = length(vv.xy);
  vec2 d = speed > 1e-4 ? vv.xy / speed : vec2(0.0, 1.0);
  float thin = max(dTrue, uMinPx * dist * uPix);
#ifdef SNOW
  float near = smoothstep(1.2, 0.2, dist);                            // right at the lens: big, soft and out of focus
  float wid = mix(thin, 0.045, near);
  float len = wid + speed * uExposure * (1.0 - near);                 // the smear of its motion
  // a flake smaller than a pixel is drawn as a faint speck, never bigger; a flake that is smeared keeps most of its light
  vA = iVel.w * group * clamp(2.2 * pow(dTrue / thin, 0.7), 0.4, 1.0) * mix(1.0, wid / len, 0.6) * mix(1.0, 0.35, near);
#else
  float near = smoothstep(2.5, 0.3, dist);                            // a drop close to the lens is out of focus: wider and fainter
  float wid = thin * (1.0 + 1.5 * near);
  float len = max(wid, speed * uExposure);                            // the streak a drop draws while the shutter is open
  // the same light spread over a wider streak: a drop far away is a faint line, a big one nearby is a clear one
  vA = iVel.w * clamp(1.6 * pow(dTrue / thin, 0.6), 0.14, 1.0) / (1.0 + 1.5 * near) * mix(1.0, 0.5, near);
#endif
  vAsp = len / wid;
  mv.xy += d * (position.y * len) + vec2(-d.y, d.x) * (position.x * wid);
  vUv = uv; vW = iPos.xyz;
  gl_Position = projectionMatrix * mv;
}
`;
const PRECIP_FS = /* glsl */`
uniform vec3 uAmbSky;
varying vec2 vUv; varying float vA; varying vec3 vW; varying float vAsp;
${GLSL_ATMO}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
#ifdef SNOW
  float dy = max(abs(p.y) * vAsp - (vAsp - 1.0), 0.0);                // a flake smeared along its path is a capsule
  float a = 1.0 - smoothstep(0.15, 1.0, length(vec2(p.x, dy)));
#else
  float a = (1.0 - smoothstep(0.2, 1.0, abs(p.x))) * (1.0 - p.y * p.y);
#endif
  a *= vA;
  if (a < 0.004) discard;
  // a drop or a flake scatters the sky's light toward the eye: brighter than the scene behind it, and much more when it is
  // between the eye and the sun
  float sd = max(dot(normalize(vW - cameraPosition), uSunDir), 0.0);
  vec3 col = uAmbSky * 2.2 + uSunColor * (0.35 + 0.9 * pow(sd, 6.0));
  col = applyAtmosphere(col, vW, cameraPosition);
  gl_FragColor = vec4(col * a, a);
}
`;

// ---- meshes ----------------------------------------------------------------------------------------------------------
let spriteMesh = null, addMesh = null, rainMesh = null, snowMesh = null;
let iPos, iCol, iMisc, aPos, aCol, aMisc, rainU, snowU, rainA = null, snowA = null;
const camVel = new THREE.Vector3(), lastCam = new THREE.Vector3();
const SHUTTER = 1 / 60;             // seconds: the streak a drop draws is the distance it covers while the shutter is open
const SNOW_K = 3;                  // each simulated flake is drawn as a little group of this many flakes (see PRECIP_VS)
const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const inst = (g, name, count, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
const blend = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

function build() {
  const sg = quad();
  iPos = inst(sg, 'iPos', M, 4); iCol = inst(sg, 'iCol', M, 4); iMisc = inst(sg, 'iMisc', M, 4);
  sg.instanceCount = 0;
  spriteMesh = new THREE.Mesh(sg, new THREE.ShaderMaterial({ uniforms: { ...U }, vertexShader: SPRITE_VS, fragmentShader: SPRITE_FS, ...blend }));
  spriteMesh.frustumCulled = false; spriteMesh.renderOrder = 20; spriteMesh.name = 'particles.sprites';
  const ag = quad();
  aPos = inst(ag, 'iPos', A, 4); aCol = inst(ag, 'iCol', A, 4); aMisc = inst(ag, 'iMisc', A, 4);
  ag.instanceCount = 0;
  addMesh = new THREE.Mesh(ag, new THREE.ShaderMaterial({ uniforms: { ...U }, vertexShader: SPRITE_VS, fragmentShader: ADD_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  addMesh.frustumCulled = false; addMesh.renderOrder = 21; addMesh.name = 'particles.additive';
  // Rain and snow are simulated on the CPU (weather.js); the GPU only draws each particle as a streak along its own velocity.
  precip.init();
  const mk = (S, snow) => {
    const g = quad();
    const p = new THREE.InstancedBufferAttribute(S.pos, 4), v = new THREE.InstancedBufferAttribute(S.vel, 4);
    p.setUsage(THREE.DynamicDrawUsage); v.setUsage(THREE.DynamicDrawUsage);
    if (snow) { p.meshPerAttribute = SNOW_K; v.meshPerAttribute = SNOW_K; }      // the three instances of a flake share its data
    g.setAttribute('iPos', p); g.setAttribute('iVel', v);
    g.instanceCount = 0;
    const u = { ...U, uPix, uExposure: { value: 0.03 }, uMinPx: { value: 1.5 }, uCamVel: { value: camVel } };
    // DoubleSide: a streak is laid out along its screen-space velocity (x across, y along), which can turn the quad over.
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: PRECIP_VS, fragmentShader: PRECIP_FS, defines: snow ? { SNOW: 1, SNOW_K } : {}, side: THREE.DoubleSide, ...blend }));
    m.frustumCulled = false; m.renderOrder = 19; m.name = snow ? 'particles.snow' : 'particles.rain';
    G.scene.add(m);
    return { mesh: m, u, p, v };
  };
  const rain = mk(precip.rain, false); rainMesh = rain.mesh; rainU = rain.u; rainA = rain;
  const snow = mk(precip.snow, true); snowMesh = snow.mesh; snowU = snow.u; snowA = snow;
  G.scene.add(spriteMesh, addMesh);
  events.on('drip', (e) => emit(DRIP, e.x, e.y, e.z, 0, e.v || 0, 0, 2.5, 0.03, 0.03, 0.55, 0.82, 0.87, 0.92, 0, 9.81, 0.25));
  events.on('splash', (e) => {
    const v = Math.min(1, (e.v || 1));
    for (let i = 0, c = Math.round(6 + 10 * v); i < c; i++) emit(SPRAY, e.x, e.y + 0.02, e.z, (rnd() - 0.5) * 2.2 * v, (1.2 + 2.2 * rnd()) * v, (rnd() - 0.5) * 2.2 * v, 0.5 + 0.5 * rnd(), 0.035, 0.035, 0.5, 0.85, 0.9, 0.95, 0, 9.81, 0.3);
    emit(SPLASH, e.x, e.y + 0.015, e.z, 0, 0, 0, 0.5, 0.08, 0.5 + 0.5 * v, 0.5, 0.85, 0.9, 0.95);
  });
}

// ---- emitters --------------------------------------------------------------------------------------------------------
function spawnFrom(e) {
  const a = rnd() * TAU, d = e.r * Math.sqrt(rnd());
  const x = e.x + Math.cos(a) * d, z = e.z + Math.sin(a) * d;
  if (e.kind === 'steam') {
    if (e.r > 0.3) emit(STEAM, x, e.y + 0.05, z, (rnd() - 0.5) * 0.2, 0.35, (rnd() - 0.5) * 0.2, 3.5 + 2 * rnd(), 0.35, 1.9, 0.20, 0.93, 0.95, 0.97, 0.5);
    else { const k = e.gain || 1; emit(STEAM, x, e.y, z, 0, 0.07 * k, 0, (1.6 + 0.8 * rnd()) * (e.life || 1), 0.03 * k, 0.17 * k, 0.22, 0.93, 0.95, 0.97, 0.10 * k); }      // gain: a bigger, faster puff (the cauldron)
  } else if (e.kind === 'smoke') emit(SMOKE, x, e.y, z, 0, 1.2, 0, 8 + 4 * rnd(), 0.3, 2.5, 0.35, 0.45, 0.45, 0.47, 1.2);
  else if (e.kind === 'mist') emit(MIST, x, e.y, z, 0, 0.03, 0, 14 + 6 * rnd(), 4, 10, 0.10, 0.92, 0.94, 0.96, 0.02);
  else if (e.kind === 'drip') emit(DRIP, x, e.y, z, 0, 0, 0, 2.5, 0.03, 0.03, 0.55, 0.82, 0.87, 0.92, 0, 9.81, 0.25);
  else if (e.kind === 'spray') for (let i = 0; i < 3; i++) emit(SPRAY, x, e.y, z, (rnd() - 0.5) * 1.5, 1 + 1.5 * rnd(), (rnd() - 0.5) * 1.5, 0.6 + 0.5 * rnd(), 0.03, 0.03, 0.5, 0.85, 0.9, 0.95, 0, 9.81, 0.3);
}
const CH = { x: (CHIMNEY.x0 + CHIMNEY.x1) / 2, y: CHIMNEY.top + 0.1, z: (CHIMNEY.z0 + CHIMNEY.z1) / 2 };
const acc = { chimney: 0, pit: 0, mist: 0, fly: 0, blow: 0, splash: 0 };

function release(dt, cam) {
  const c = climate;
  for (const e of G.emitters) {
    if (e.spawn === false || !(e.rate > 0)) continue;
    const on = e.on ? e.on() : 1; if (!(on > 0.001)) continue;
    e.acc = (e.acc || 0) + e.rate * on * dt;
    while (e.acc >= 1) { e.acc -= 1; spawnFrom(e); }
  }
  // chimney smoke: the hearth's fire (fire.js), or the climate's hearth state until that module exists
  const lv = Math.max(G.fire.hearth || 0, 0);
  // Many small, faint puffs rather than a few big ones: they overlap into a continuous plume near the stack and thin out downwind.
  acc.chimney += 30 * lv * (0.75 + 0.5 * (G.science ? G.science.S.fire.hearth.smoke : 0.5)) * dt;      // wet or smouldering wood smokes more
  while (acc.chimney >= 1) {
    acc.chimney -= 1;
    const g = 0.50 + 0.1 * rnd();
    emit(SMOKE, CH.x + (rnd() - 0.5) * 0.3, CH.y, CH.z + (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3, 1.5 * c.smokeRise, (rnd() - 0.5) * 0.3, 9 + 5 * rnd(), 0.45, 2.6 * c.smokeSpread, 0.20, g, g, g + 0.02, 1.3 * c.smokeRise);
  }
  // fire pit: grey while it burns, thick and white when it dies down or is rained on
  const pv = Math.max(G.fire.pit || 0, 0), dying = sat(1 - pv * 2.5) * (c.rain > 0.2 ? 1 : 0.55);
  acc.pit += (14 * pv + 6 * dying) * dt;
  const P = PROPS.firePit, py0 = groundAt(P.x, P.z) + 0.55;
  while (acc.pit >= 1) {
    acc.pit -= 1;
    const w = lerp(0.36, 0.92, dying), al = lerp(0.15, 0.3, dying);
    emit(SMOKE, P.x + (rnd() - 0.5) * 0.3, py0, P.z + (rnd() - 0.5) * 0.3, 0, 1.1, 0, 7 + 4 * rnd(), 0.3, 2.4 * c.smokeSpread, al, w, w, w, 1.0 * c.smokeRise);
  }
  // lake mist: sea smoke when the water is much warmer than the air, and fog
  const sea = Math.max(c.seaSmoke, 0.6 * sat((c.rh - 0.93) / 0.06) * (c.wind < 2.5 ? 1 : 0.3));
  acc.mist += 10 * sea * dt;
  while (acc.mist >= 1) {
    acc.mist -= 1;
    const a = rnd() * TAU, d = 6 + 55 * Math.sqrt(rnd()), x = cam.x + Math.cos(a) * d, z = cam.z + Math.sin(a) * d;
    if (lakeDist(x, z) > -0.5) continue;
    emit(MIST, x, 0.25 + 0.9 * rnd(), z, 0, 0.04, 0, 14 + 8 * rnd(), 4.5, 11, 0.11, 0.92, 0.94, 0.96, 0.02);
  }
  // fireflies over the meadow and the lawn
  acc.fly += 4 * c.fireflies * dt;
  while (acc.fly >= 1) {
    acc.fly -= 1;
    const a = rnd() * TAU, d = 24 * Math.sqrt(rnd());
    const x = -30 + Math.cos(a) * d, z = 12 + Math.sin(a) * d;
    emitAdd(FIREFLY, x, groundAt(x, z) + 0.5 + 1.2 * rnd(), z, 0, 0, 0, 14 + 12 * rnd(), 0.09, 7, 0.62, 1.0, 0.22);
  }
  // blowing snow: it lifts off the surface upwind of the camera and streams along the ground in the gusts
  acc.blow += 230 * c.blowing * dt;
  const wa = G.wind.angle, wd = G.wind.U10 > 0.2 ? G.wind.U10 : 0;
  while (acc.blow >= 1) {
    acc.blow -= 1;
    const a = rnd() * TAU, d = 16 * Math.sqrt(rnd());
    const x = cam.x - Math.cos(wa) * 6 + Math.cos(a) * d, z = cam.z - Math.sin(wa) * 6 + Math.sin(a) * d;
    const gy = groundAt(x, z); if (gy < WATER) continue;
    const h = 0.06 + 0.5 * rnd() * rnd();
    if (sheltered(x, gy + h, z)) continue;
    const i = emit(BLOW, x, gy + h, z, Math.cos(wa) * wd * 0.5, 0, Math.sin(wa) * wd * 0.5, 1.2 + 1.2 * rnd(), 0.9 + 1.2 * rnd(), 0, 0.10 + 0.14 * rnd(), 0.97, 0.98, 1.0, 0, 0, 0.3);
    h0[i] = h;
  }
  // rain splashes on the ground and the water near the camera
  // as many as the drops that reach the ground within sight (each drawn drop stands for many, so one landing in three is drawn)
  const dens = Math.pow(sat(c.rain / 16), 0.7);
  acc.splash += Math.min(1500, precip.rain.active * precip.rain.meanV / 18 * 0.52 * 0.35) * dt;
  while (acc.splash >= 1) {
    acc.splash -= 1;
    const a = rnd() * TAU, d = 14 * Math.sqrt(rnd()), x = cam.x + Math.cos(a) * d, z = cam.z + Math.sin(a) * d;
    const s = surfaceAt(x, z);
    if (sheltered(x, s.y + 0.2, z)) continue;
    emit(SPLASH, x, s.y + 0.012, z, 0, 0, 0, 0.2 + 0.1 * rnd(), 0.02, (0.07 + 0.05 * rnd()) * (0.8 + 0.7 * dens), 0.5 + 0.3 * dens, 0.82, 0.87, 0.92);
  }
}

function write(cam) {
  const p = cam.position, e = cam.matrixWorldInverse.elements, r0x = e[0], r0y = e[4], r0z = e[8], r1x = e[1], r1y = e[5], r1z = e[9];
  const fx = -e[8], fy = -e[9], fz = -e[10];
  for (let i = 0; i < n; i++) depth[i] = (px[i] - p.x) * fx + (py[i] - p.y) * fy + (pz[i] - p.z) * fz;
  order.length = n; for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => depth[a] - depth[b]);                      // far to near
  const P = iPos.array, C = iCol.array, S = iMisc.array;
  for (let j = 0; j < n; j++) {
    const i = order[j], t = age[i] / life[i], k = kind[i];
    let size, a, asp = 1, ang = rot[i], shape = 0;
    if (k === SMOKE || k === STEAM || k === MIST) { size = lerp(s0[i], s1[i], Math.sqrt(t)); a = alpha[i] * smoothstep(0, 0.1, t) * Math.pow(1 - t, 1.4); }
    else if (k === DRIP) { size = s0[i]; a = alpha[i]; asp = 0.3; shape = 1; ang = Math.atan2(r0x * vx[i] + r0y * vy[i] + r0z * vz[i], r1x * vx[i] + r1y * vy[i] + r1z * vz[i]); }
    else if (k === BLOW) { size = s0[i]; a = alpha[i] * smoothstep(0, 0.15, t) * (1 - t); asp = 0.1; shape = 1; ang = Math.atan2(r0x * vx[i] + r0y * vy[i] + r0z * vz[i], r1x * vx[i] + r1y * vy[i] + r1z * vz[i]); }
    else if (k === SPLASH) { size = lerp(s0[i], s1[i], t); a = alpha[i] * (1 - t); shape = 2; }
    else { size = s0[i]; a = alpha[i]; shape = 3; }
    const l = lit[i], q = j * 4;
    let mx = 0, my = 0, mz = 0;
    if (k === SMOKE) {
      // the plume meanders: a slow wave travels downwind and grows with the distance from the stack, so the far end wanders
      const wa = G.wind.angle, amp = 0.16 * age[i] * Math.min(1, age[i] / 3), ph = age[i] * 0.55 - G.time * 0.5;
      const m = amp * (Math.sin(ph) + 0.5 * Math.sin(ph * 2.3 + 1.7));
      mx = -Math.sin(wa) * m; mz = Math.cos(wa) * m; my = amp * 0.5 * Math.sin(ph * 1.4 + 0.6);
    }
    P[q] = px[i] + mx; P[q + 1] = py[i] + my; P[q + 2] = pz[i] + mz; P[q + 3] = size;
    C[q] = cr[i] * l; C[q + 1] = cg[i] * l; C[q + 2] = cb[i] * l; C[q + 3] = a;
    S[q] = ang; S[q + 1] = shape; S[q + 2] = seed[i]; S[q + 3] = asp;
  }
  iPos.needsUpdate = iCol.needsUpdate = iMisc.needsUpdate = true;
  spriteMesh.geometry.instanceCount = n;
  const AP = aPos.array, AC = aCol.array, AS = aMisc.array;
  for (let i = 0; i < na; i++) {
    const t = aAge[i] / aLife[i], q = i * 4;
    let a;
    if (aKind[i] === SPARK) a = aInt[i] * (1 - t) * (1 - t);
    else a = aInt[i] * Math.pow(Math.max(0, Math.sin(aAge[i] * (1.1 + aSeed[i]) + aSeed[i] * 40)), 6) * smoothstep(0, 0.06, t) * (1 - smoothstep(0.9, 1, t));
    AP[q] = ax[i]; AP[q + 1] = ay[i]; AP[q + 2] = az[i]; AP[q + 3] = aSize[i];
    AC[q] = addCol[i * 3]; AC[q + 1] = addCol[i * 3 + 1]; AC[q + 2] = addCol[i * 3 + 2]; AC[q + 3] = a;
    AS[q] = 0; AS[q + 1] = 0; AS[q + 2] = aSeed[i]; AS[q + 3] = 1;
  }
  aPos.needsUpdate = aCol.needsUpdate = aMisc.needsUpdate = true;
  addMesh.geometry.instanceCount = na;
}

function update(dt) {
  const cam = G.camera, c = climate;
  dt = Math.min(dt, 0.05);
  uPix.value = 2 * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, G.height);
  // the eye's own motion smears the streaks too; a cut (a jump of more than 3 m in one step) is not movement
  const cp = cam.position, jump = cp.distanceTo(lastCam);
  if (jump > 3 || dt < 1e-5) camVel.set(0, 0, 0);
  else { const k = 1 - Math.exp(-dt / 0.08); camVel.x += (clamp((cp.x - lastCam.x) / dt, -30, 30) - camVel.x) * k; camVel.y += (clamp((cp.y - lastCam.y) / dt, -30, 30) - camVel.y) * k; camVel.z += (clamp((cp.z - lastCam.z) / dt, -30, 30) - camVel.z) * k; }
  lastCam.copy(cp);
  release(dt, cam.position);
  step(dt); stepAdd(dt);
  cam.updateMatrixWorld();
  write(cam);
  // precipitation: every drop and flake is a particle (weather.js); the shutter time sets how long a streak is
  const R = c.R !== undefined ? c.R : c.precip;
  precip.step(dt, cam.position, R, c.snowFrac, c.rh, G.height);
  const mp = minPx(G.height);
  for (const [A, n, k] of [[rainA, precip.rain.active, 1], [snowA, precip.snow.active, SNOW_K]]) {
    A.mesh.geometry.instanceCount = n * k; A.mesh.visible = n > 0;
    if (!n) continue;
    A.u.uExposure.value = SHUTTER; A.u.uMinPx.value = mp;
    for (const at of [A.p, A.v]) { at.clearUpdateRanges(); at.addUpdateRange(0, n * 4); at.needsUpdate = true; }
  }
}

export const particles = {
  build, update, emit, emitAdd,
  spark(x, y, z, ux, uy, uz, lf = 1.2, size = 0.018) { emitAdd(SPARK, x, y, z, ux, uy, uz, lf, size, 9, 1.0, 0.52, 0.14); },
  get counts() { const o = { sprites: n, additive: na, rain: rainMesh ? rainMesh.geometry.instanceCount : 0, snow: snowMesh ? snowMesh.geometry.instanceCount : 0 }; for (let i = 0; i < n; i++) o['k' + kind[i]] = (o['k' + kind[i]] || 0) + 1; return o; },
};

register('particles', async () => { build(); });
G.add(update);

// Automated check: no non-finite sprite, the pool never overflows, precipitation follows the weather.
G.tests.particles = () => {
  const out = { ok: true, problems: [], ...particles.counts, capacity: M };
  for (let i = 0; i < n; i++) if (!Number.isFinite(px[i] + py[i] + pz[i] + vx[i] + vy[i] + vz[i] + ox[i] + oy[i] + oz[i])) { out.ok = false; out.problems.push('non-finite sprite ' + i); break; }
  for (let i = 0; i < na; i++) if (!Number.isFinite(ax[i] + ay[i] + az[i])) { out.ok = false; out.problems.push('non-finite additive sprite ' + i); break; }
  const c = climate, wantRain = c.rain > 0.5, wantSnow = c.snowfall > 0.5;
  if (wantRain && !(out.rain > 0)) { out.ok = false; out.problems.push('rain expected but none drawn'); }
  if (wantSnow && !(out.snow > 0)) { out.ok = false; out.problems.push('snow expected but none drawn'); }
  if (!wantRain && out.rain > 0) { out.ok = false; out.problems.push('rain drawn in dry weather'); }
  return out;
};
