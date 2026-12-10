// fire.js — the hearth fire and the fire pit: logs that char and glow, a coal bed that keeps its heat for minutes, and a
// ray-marched flame volume. Nothing here is a sprite sheet or a texture: the flame is a temperature field, the embers are
// a cellular pattern in the wood and in the coals.
//
// Physics (each rule sits next to the code it drives)
//   * Puffing: a pool fire sheds a vortex from its base at f = 1.5 / sqrt(D) Hz (D = the fire's diameter). One signal per
//     fire follows that rhythm (with a little turbulence and the occasional flare-up mixed in), and that one signal
//     drives the flame height, the flame brightness, the light of the fire and the crackle of the sound.
//   * Lean: outdoors the plume leans downwind by tan(theta) = u / w, where w = sqrt(g H dT / T) is the buoyant velocity
//     of the flame (g = 9.81 m/s^2, H its height, dT ~ 900 K its excess temperature, T the air temperature in kelvin).
//     In the hearth the chimney's draft pulls it straight up and slightly back into the firebox.
//   * Colour: pure emission. The colour follows a blackbody ramp (900 K deep red to 1400 K yellow-white) and the
//     brightness goes with T^4 (Stefan-Boltzmann).
//   * Embers: the logs char; their glowing cracks and the coal bed breathe slowly, are brightest on the undersides (the
//     faces turned toward the coals) and stay hot for minutes after the flames are out (time constant 150 s).
//   * Flare-ups: now and then a pocket of sap catches: the flame flares and throws a burst of sparks.
//   * Timing: climate.js raises and lowers the fire level (about 4 s to catch, 8 s to die); the flame follows it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G, Q, INDOOR_GAIN } from './globals.js';
import { register } from './registry.js';
import { surface } from './surface.js';
import { textures } from './textures.js';
import { lights } from './lights.js';
import { climate } from './climate.js';
import { particles } from './particles.js';
import { heightAt } from './heightfield.js';
import { FLOOR, FIREPLACE, PROPS } from './layout.js';
import { GLSL_NOISE } from './glsl.js';
import { rng, sat, smoothstep, lerp, damp, clamp, noise2, TAU } from './util.js';

const G_ACC = 9.81;
const DT_FLAME = 900;            // K: the flame's mean excess temperature over the air
const NCAP = 8;                  // the most logs a fire has (each one occludes the flame volume)
const STEPS = Q.low ? 16 : 28;   // ray-march steps through the flame
const COAL_HEAT = 25;            // s: the coal bed takes this long to heat up with the fire
const COAL_TAU = 150;            // s: ... and cools with this time constant once the flames are gone
const FY0 = 1.5;                 // 1/m: vertical lattice frequency of the flame's turbulence (the octave above is 2 x this)
const rnd = rng(90210);
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(TAU * rnd());
const _w = { x: 0, y: 0, z: 0 };

// The two fires, in "fire space": the origin is the middle of the fuel bed, +y up, metres.
//   D: fire diameter (the puffing law), H: flame height at full burn (the visible tip reaches about 0.7 H), R: flame radius
//   at the base, box: the volume the ray-march is limited to, lean: the hearth's draft (toward -x, into the firebox).
const DEF = {
  hearth: {
    outdoor: false, pos: [FIREPLACE.fireX, FLOOR + FIREPLACE.hearthH, FIREPLACE.zc],
    // the indoor fire burns as bright in absolute terms as the lamps (globals.js)
    D: 0.46, H: 0.78, R: 0.30, gain: 9 * INDOOR_GAIN, seed: 3.7, bark: 'barkBirch', bedR: 0.30, sparkRate: 0.7, flareEvery: 34,
    box: [[-0.30, 0.02, -0.42], [0.34, 0.88, 0.42]], lean: [-0.16, 0],      // the box stops at the fireback (x = -0.24 in fire space)
  },
  pit: {
    outdoor: true, pos: [PROPS.firePit.x, heightAt(PROPS.firePit.x, PROPS.firePit.z) + 0.02, PROPS.firePit.z],
    D: 0.56, H: 1.35, R: 0.34, gain: 10, seed: 11.3, bark: 'barkPine', bedR: 0.42, sparkRate: 1.6, flareEvery: 26,
    box: [[-0.85, 0.02, -0.85], [0.85, 1.75, 0.85]], lean: [0, 0],
  },
};
const S = {};
for (const k in DEF) {
  S[k] = { key: k, def: DEF[k], freq: 1.5 / Math.sqrt(DEF[k].D), phase: rnd() * TAU, sig: 0, level: 0, coal: 0, height: DEF[k].H, lean: [0, 0], tan: 0, u: 0, w: 0,
    turb: 0, flare: 0, flareAge: 99, flareT: 6 + 14 * rnd(), sparkAcc: 0, off: 0, draft: 0, caps: [], inside: false, mesh: null, mat: null, uni: null, light: null };
}
let lastKey = 0;

// ---- shaders ------------------------------------------------------------------------------------------------------
const BLACKBODY = /* glsl */`
// Colour of glowing soot from 900 K (deep red) to 1400 K (yellow-white); linear RGB with unit red.
vec3 blackbody(float T) {
  float x = clamp((T - 900.0) / 500.0, 0.0, 1.0);
  vec3 c0 = vec3(1.0, 0.045, 0.004), c1 = vec3(1.0, 0.19, 0.016), c2 = vec3(1.0, 0.40, 0.05), c3 = vec3(1.0, 0.66, 0.20);
  return x < 0.33 ? mix(c0, c1, x / 0.33) : (x < 0.66 ? mix(c1, c2, (x - 0.33) / 0.33) : mix(c2, c3, (x - 0.66) / 0.34));
}
`;

const FLAME_VS = /* glsl */`
varying vec3 vP;
void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const FLAME_FS = /* glsl */`
#define NCAP ${NCAP}
#define STEPS ${STEPS}
uniform vec3 uCam; uniform vec3 uBoxMin; uniform vec3 uBoxMax;
uniform float uOff; uniform float uPulse; uniform float uHeight; uniform float uRadius; uniform float uLevel; uniform float uGain; uniform float uSeed; uniform float uFrame;
uniform vec2 uLean;
uniform vec3 uCapA[NCAP]; uniform vec3 uCapB[NCAP]; uniform float uCapR[NCAP]; uniform int uNcap;
varying vec3 vP;
${GLSL_NOISE}
${BLACKBODY}
// Three independent value noises from one lattice walk (x, y: the sideways swing of the tongues; z: their fine structure).
// The lattice repeats every 64 cells in y, so the upward advection can run for ever without losing precision.
vec3 vnoise3v(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float y0 = mod(i.y, 64.0), y1 = mod(i.y + 1.0, 64.0);
  vec3 a = hash33(vec3(i.x, y0, i.z)), b = hash33(vec3(i.x + 1.0, y0, i.z)), c = hash33(vec3(i.x, y1, i.z)), d = hash33(vec3(i.x + 1.0, y1, i.z));
  vec3 e = hash33(vec3(i.x, y0, i.z + 1.0)), g = hash33(vec3(i.x + 1.0, y0, i.z + 1.0)), h = hash33(vec3(i.x, y1, i.z + 1.0)), k = hash33(vec3(i.x + 1.0, y1, i.z + 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
// Distance along the ray to the capsule (pa, pb, r), or -1.
float capHit(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float r) {
  vec3 ba = pb - pa, oa = ro - pa;
  float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa);
  float a = baba - bard * bard, b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - r * r * baba;
  float h = b * b - a * c;
  if (h < 0.0) return -1.0;
  float t = (-b - sqrt(h)) / max(a, 1e-6);
  float y = baoa + t * bard;
  if (y > 0.0 && y < baba) return t;
  vec3 oc = (y <= 0.0) ? oa : ro - pb;
  float b2 = dot(rd, oc), c2 = dot(oc, oc) - r * r;
  h = b2 * b2 - c2;
  return h > 0.0 ? -b2 - sqrt(h) : -1.0;
}
// The flame at fire-space point p: x = temperature (K), y = density of the luminous soot (0..1).
vec2 flameAt(vec3 p) {
  float h = p.y / uHeight;                                        // 0 at the fuel, 1 at the tip
  if (h <= 0.0 || h >= 1.0) return vec2(0.0);
  vec2 c = uLean * p.y;                                           // the plume leans: tan(theta) = u / w
  vec2 d0 = p.xz - c;
  float r0 = length(d0) / uRadius;
  float yv = uPulse * 1.25;                                       // the puff vortex climbs with the gas
  float bulge = 1.0 + 0.30 * exp(-(h - yv) * (h - yv) * 17.0);
  float env = bulge * pow(1.0 - h, 0.7) * (0.62 + 0.38 * smoothstep(0.0, 0.16, h));
  float amp = smoothstep(0.0, 0.75, h);                           // the base is steady, the tip is ragged
  if (r0 > env + 0.85 * amp + 0.05) return vec2(0.0);             // outside even the swayed envelope
  vec3 q = vec3(d0.x, p.y, d0.y);
  vec3 n1 = vnoise3v(vec3(q.x * 2.6, q.y * 1.5 - uOff, q.z * 2.6) + uSeed);
  vec2 d = d0 - (n1.xy - 0.5) * amp * uRadius * 1.5;              // large eddies swing the tongues sideways
  float r = length(d) / uRadius;
  vec3 n2 = vnoise3v(vec3(q.x * 6.5, q.y * 3.0 - uOff * 2.0, q.z * 6.5) + uSeed * 1.7);
  float ridge = 1.0 - abs(2.0 * n2.z - 1.0);                      // ridged turbulence carves licking tongues
  float erode = (0.08 + 0.9 * h) * (1.0 - 0.75 * ridge) + (1.0 - uLevel) * 0.3;
  float f = env - r - erode;                                      // > 0 inside the flame
  if (f <= 0.0) return vec2(0.0);
  float core = clamp(f * 2.6, 0.0, 1.0);
  float T = 900.0 + 500.0 * core * (1.0 - 0.42 * h * h);          // hottest at the heart of the base, 900 K at the rim and the tip
  float dens = smoothstep(0.0, 0.22, f) * (0.35 + 0.65 * core);
  return vec2(T, dens);
}
void main() {
  vec3 ro = uCam, rd = normalize(vP + 0.5 * (uBoxMin + uBoxMax) - uCam);      // vP is in the box's own space (centred on the box): add the box centre to get fire space
  rd += vec3(1e-6) * (1.0 - step(vec3(1e-5), abs(rd)));
  vec3 inv = 1.0 / rd;
  vec3 tA = (uBoxMin - ro) * inv, tB = (uBoxMax - ro) * inv;
  vec3 tmn = min(tA, tB), tmx = max(tA, tB);
  float t0 = max(max(tmn.x, tmn.y), max(tmn.z, 0.0));
  float t1 = min(min(tmx.x, tmx.y), tmx.z);
  for (int i = 0; i < NCAP; i++) {                                // the logs stand in front of the flame: the ray stops where it meets one
    if (i >= uNcap) break;
    float tc = capHit(ro, rd, uCapA[i], uCapB[i], uCapR[i]);
    if (tc > 0.0) t1 = min(t1, tc);
  }
  if (t1 <= t0) discard;
  float dt = (t1 - t0) / float(STEPS);
  float t = t0 + dt * hash12(gl_FragCoord.xy + uFrame * 7.13);    // a per-pixel offset hides the steps
  vec3 src = vec3(0.0); float tau = 0.0;
  for (int i = 0; i < STEPS; i++) {
    vec2 fl = flameAt(ro + rd * t);
    if (fl.y > 0.0) {
      float q = fl.x / 1400.0; q *= q; q *= q;                    // brightness ~ T^4
      float k = fl.y * 6.0 * dt;                                  // 6 /m: the soot's extinction at unit density
      tau += k; src += blackbody(fl.x) * q * k;
    }
    t += dt;
  }
  // a radiating, absorbing gas: thin flame adds up, a thick one settles at the brightness of its own temperature
  vec3 col = tau > 0.0 ? src / tau * (1.0 - exp(-tau)) : vec3(0.0);
  gl_FragColor = vec4(col * uGain, 1.0);
}
`;

// ---- the wood and the coals --------------------------------------------------------------------------------------
const EMBER_VERT_PARS = /* glsl */`
attribute vec3 aLog; attribute float aBurn;
varying vec3 vLog; varying float vBurn;
`;
const EMBER_VERT = /* glsl */`vLog = aLog; vBurn = aBurn;`;
const EMBER_FRAG_PARS = /* glsl */`
varying vec3 vLog; varying float vBurn;
uniform float uCoal; uniform float uFlame; uniform float uBreath; uniform float uGlow; uniform float uDraft;
${BLACKBODY}
`;
// vLog = (around the log, along the log, 1 on the end grain); vBurn = how far the fire has reached this part of the wood.
const LOG_COLOR = /* glsl */`
vec3 lv = voronoi(vLog.xy * 34.0);                                // the cells of the charred wood
float lcrack = 1.0 - smoothstep(0.03, 0.20, lv.y - lv.x);        // their walls: the glowing cracks
float lchar = smoothstep(0.10, 0.55, vBurn + (vnoise(vLog.xy * 11.0) - 0.5) * 0.3);
if (vLog.z > 0.5) {                                               // end grain: growth rings
  float rings = 0.5 + 0.5 * sin(length(vLog.xy) * 420.0 + vnoise(vLog.xy * 30.0) * 5.0);
  diffuseColor.rgb = mix(vec3(0.50, 0.34, 0.18), vec3(0.36, 0.22, 0.11), rings) * (0.8 + 0.4 * vnoise(vLog.xy * 90.0));
}
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.016, 0.014, 0.013) * (0.6 + 0.8 * lv.x), lchar * 0.95);    // char: almost black
sBaseRough = 1.0;
`;
const LOG_EMISSIVE = /* glsl */`
{
  float br = 0.55 + 0.45 * sin(uBreath * (0.6 + 1.1 * lv.z) + lv.z * 6.2832);                 // every cell breathes at its own rate
  float heat = clamp(lcrack * lchar * (0.2 + 0.8 * vBurn) * br * uCoal * (0.75 + 0.5 * uDraft) * (0.7 + 0.3 * uFlame), 0.0, 1.0);
  float T = 880.0 + 420.0 * heat;
  totalEmissiveRadiance += blackbody(T) * pow(T / 1400.0, 4.0) * heat * uGlow;
}
`;
const BED_COLOR = /* glsl */`
vec3 bv = voronoi(vLog.xy * 26.0);
float bcrack = 1.0 - smoothstep(0.02, 0.22, bv.y - bv.x);
vec3 ash = mix(vec3(0.030, 0.028, 0.027), vec3(0.16, 0.15, 0.14), smoothstep(0.45, 0.8, vnoise(vLog.xy * 7.0 + 3.0)));    // grey ash on the lumps
diffuseColor.rgb = mix(ash, vec3(0.012), bv.x * 0.8);
sBaseRough = 1.0;
`;
const BED_EMISSIVE = /* glsl */`
{
  float br = 0.5 + 0.5 * sin(uBreath * (0.5 + 1.3 * bv.z) + bv.z * 6.2832);
  float pulse = 0.8 + 0.2 * sin(uBreath * 1.25) + 0.10 * sin(uBreath * 4.7 + 1.3);              // the bed pulses slowly
  float heat = clamp((0.25 + 0.75 * bcrack + 0.5 * (1.0 - bv.x)) * (0.25 + 0.75 * vBurn) * (0.45 + 0.55 * br) * pulse * uCoal * (0.8 + 0.5 * uDraft), 0.0, 1.0);
  float T = 880.0 + 440.0 * heat;
  totalEmissiveRadiance += blackbody(T) * pow(T / 1400.0, 4.0) * heat * uGlow;
}
`;

// ---- geometry -----------------------------------------------------------------------------------------------------
// How far the fire has reached a point of a log: the undersides (the faces turned toward the coal bed) burn first and
// glow brightest; the flame heats whatever stands along its axis.
function burnAt(p, n) {
  const cy = p.y - 0.02, d = Math.hypot(p.x, cy, p.z) || 1e-6;
  const facing = sat(0.5 - 0.5 * (n.x * p.x + n.y * cy + n.z * p.z) / d);
  const prox = 1 - smoothstep(0.06, 0.46, d);
  const fl = (1 - smoothstep(0.04, 0.24, Math.hypot(p.x, p.z))) * smoothstep(0.0, 0.2, p.y) * (1 - smoothstep(0.35, 0.7, p.y));
  return sat(Math.max(prox * (0.62 + 0.38 * facing), 0.85 * fl));      // every face in the fire's reach chars; the undersides first
}

// One log as a slightly bent, slightly lumpy tube along its axis, with end grain, in fire space.
function logGeometry(o) {
  const { c, dir, len, r0, r1, seed } = o;
  const RS = 12, LS = 7, row = RS + 1;
  const r = rng(seed);
  const ref = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(dir, ref).normalize();
  const up = new THREE.Vector3().crossVectors(side, dir).normalize();
  const bendU = (r() - 0.5) * 0.05, bendV = (r() - 0.5) * 0.05;
  const pos = [], nor = [], uv = [], log = [], burn = [], idx = [], ring = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i <= LS; i++) {
    const t = i / LS, x = (t - 0.5) * len, rad = lerp(r0, r1, t);
    const bu = bendU * Math.sin(t * Math.PI), bv = bendV * Math.sin(t * Math.PI);
    for (let j = 0; j <= RS; j++) {
      const a = j / RS * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const rr = rad * (1 + 0.08 * (noise2(ca * 1.3 + seed * 3.1 + 5, sa * 1.3 + t * 4.3) - 0.5) + 0.05 * (noise2(ca * 2.7 + 7, sa * 2.7 + t * 9 + seed) - 0.5));
      P.copy(c).addScaledVector(dir, x).addScaledVector(up, bu + ca * rr).addScaledVector(side, bv + sa * rr);
      N.copy(up).multiplyScalar(ca).addScaledVector(side, sa);
      pos.push(P.x, P.y, P.z); nor.push(N.x, N.y, N.z); uv.push(a * rad, x + len / 2); log.push(a * rad, x + len / 2, 0); burn.push(burnAt(P, N));
      if (j < RS) ring.push([ca * rr, sa * rr]);
    }
  }
  for (let i = 0; i < LS; i++) for (let j = 0; j < RS; j++) {
    const a = i * row + j, b = a + row;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  for (const end of [0, LS]) {                                    // a fan at each end
    const sgn = end === 0 ? -1 : 1, base = pos.length / 3, t = end / LS, x = (t - 0.5) * len;
    const bu = bendU * Math.sin(t * Math.PI), bv = bendV * Math.sin(t * Math.PI);
    N.copy(dir).multiplyScalar(sgn);
    P.copy(c).addScaledVector(dir, x).addScaledVector(up, bu).addScaledVector(side, bv);
    pos.push(P.x, P.y, P.z); nor.push(N.x, N.y, N.z); uv.push(0.5, 0.5); log.push(0, 0, 1); burn.push(burnAt(P, N));
    for (let j = 0; j < RS; j++) {
      P.copy(c).addScaledVector(dir, x).addScaledVector(up, bu + ring[j][0]).addScaledVector(side, bv + ring[j][1]);
      pos.push(P.x, P.y, P.z); nor.push(N.x, N.y, N.z); uv.push(0.5 + ring[j][0], 0.5 + ring[j][1]); log.push(ring[j][0], ring[j][1], 1); burn.push(burnAt(P, N));
    }
    for (let j = 0; j < RS; j++) {
      const a = base + 1 + j, b = base + 1 + (j + 1) % RS;
      if (sgn > 0) idx.push(base, a, b); else idx.push(base, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aLog', new THREE.Float32BufferAttribute(log, 3));
  g.setAttribute('aBurn', new THREE.Float32BufferAttribute(burn, 1));
  g.setIndex(idx);
  return g;
}

// The coal bed: a low, lumpy mound.
function bedGeometry(R, seed) {
  const rings = 9, segs = 26, pos = [], log = [], burn = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, r = t * R;
    for (let j = 0; j < segs; j++) {
      const a = j / segs * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const lump = 0.55 + 0.9 * noise2(x * 9 + seed, z * 9 + seed * 2);
      pos.push(x, 0.055 * Math.sqrt(Math.max(0, 1 - t * t)) * lump + 0.004, z); log.push(x, z, 0); burn.push(1 - smoothstep(0.1, 1.0, t));
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = i * segs + j, b = i * segs + (j + 1) % segs, c = a + segs, d = b + segs;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLog', new THREE.Float32BufferAttribute(log, 3));
  g.setAttribute('aBurn', new THREE.Float32BufferAttribute(burn, 1));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// A cradle in the hearth: two logs along the firebox, two across them.
function hearthLogs() {
  const z = new THREE.Vector3(0, 0, 1), x = new THREE.Vector3(1, 0, 0);
  return [
    { c: new THREE.Vector3(-0.145, 0.074, 0.01), dir: z, len: 0.62, r0: 0.078, r1: 0.070, seed: 11 },
    { c: new THREE.Vector3(0.140, 0.066, -0.02), dir: z, len: 0.56, r0: 0.066, r1: 0.072, seed: 12 },
    { c: new THREE.Vector3(-0.02, 0.205, -0.13), dir: x, len: 0.50, r0: 0.064, r1: 0.058, seed: 13 },
    { c: new THREE.Vector3(0.00, 0.200, 0.135), dir: x, len: 0.46, r0: 0.056, r1: 0.062, seed: 14 },
  ];
}
// A teepee in the pit: six logs leaning together over the coals.
function pitLogs() {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU + 0.35 * Math.sin(i * 2.4), r = 0.27 + 0.035 * Math.sin(i * 1.7 + 1);
    const foot = new THREE.Vector3(Math.cos(a) * r, 0.035, Math.sin(a) * r);
    const apex = new THREE.Vector3(Math.cos(a + 2.6) * 0.035, 0.50 + 0.03 * Math.sin(i * 3.1), Math.sin(a + 2.6) * 0.035);
    const dir = apex.clone().sub(foot), len = dir.length() + 0.09; dir.normalize();
    out.push({ c: foot.clone().addScaledVector(dir, len / 2 - 0.02), dir, len, r0: 0.040 + 0.008 * Math.sin(i * 5.3), r1: 0.034 + 0.006 * Math.cos(i * 4.1), seed: 30 + i });
  }
  return out;
}

// ---- build --------------------------------------------------------------------------------------------------------
function flameMaterial(f) {
  const A = [], B = [], R = new Float32Array(NCAP);
  f.caps.forEach((c, i) => { A.push(c.a.clone()); B.push(c.b.clone()); R[i] = c.r; });
  while (A.length < NCAP) { A.push(new THREE.Vector3()); B.push(new THREE.Vector3()); }
  const b = f.def.box;
  return new THREE.ShaderMaterial({
    vertexShader: FLAME_VS, fragmentShader: FLAME_FS,
    uniforms: {
      uCam: { value: new THREE.Vector3() }, uBoxMin: { value: new THREE.Vector3(b[0][0], b[0][1], b[0][2]) }, uBoxMax: { value: new THREE.Vector3(b[1][0], b[1][1], b[1][2]) },
      uOff: { value: 0 }, uPulse: { value: 0 }, uHeight: { value: f.def.H }, uRadius: { value: f.def.R }, uLevel: { value: 1 }, uGain: { value: f.def.gain },
      uSeed: { value: f.def.seed }, uFrame: { value: 0 }, uLean: { value: new THREE.Vector2() },
      uCapA: { value: A }, uCapB: { value: B }, uCapR: { value: R }, uNcap: { value: f.caps.length },
    },
    transparent: true, depthWrite: false, side: THREE.FrontSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
}

function build() {
  const scene = G.scene;
  for (const k in S) {
    const f = S[k], d = f.def, p = d.pos;
    f.uni = { uCoal: { value: 0 }, uFlame: { value: 0 }, uBreath: { value: 0 }, uGlow: { value: d.outdoor ? 5 : 5 * INDOOR_GAIN }, uDraft: { value: 0 } };
    // logs: the same capsules that occlude the flame
    const logs = k === 'hearth' ? hearthLogs() : pitLogs();
    f.caps = logs.map((l) => ({ a: l.c.clone().addScaledVector(l.dir, -l.len / 2), b: l.c.clone().addScaledVector(l.dir, l.len / 2), r: (l.r0 + l.r1) / 2 }));
    const set = textures.get(d.bark);
    const lm = new THREE.MeshStandardMaterial({ map: set ? set.map : null, normalMap: set ? set.normalMap : null, roughness: 0.95, metalness: 0 });
    if (set && set.normalMap) lm.normalScale = new THREE.Vector2(1, 1);
    surface(lm, { id: 'firelog-' + k, indoor: !d.outdoor, snow: 0.25, wet: 0.5, frost: 0.3, uniforms: f.uni,
      vertexPars: EMBER_VERT_PARS, vertexHook: EMBER_VERT, fragPars: EMBER_FRAG_PARS, colorHook: LOG_COLOR, emissiveHook: LOG_EMISSIVE });
    const lmesh = new THREE.Mesh(mergeGeometries(logs.map(logGeometry)), lm);
    lmesh.position.fromArray(p); lmesh.castShadow = d.outdoor; lmesh.receiveShadow = true; lmesh.name = 'firelogs-' + k;
    scene.add(lmesh);
    // coal bed
    const bm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    surface(bm, { id: 'firebed-' + k, indoor: !d.outdoor, snow: 0, wet: 0, frost: 0, uniforms: { ...f.uni, uGlow: { value: d.outdoor ? 4 : 4 * INDOOR_GAIN } },
      vertexPars: EMBER_VERT_PARS, vertexHook: EMBER_VERT, fragPars: EMBER_FRAG_PARS, colorHook: BED_COLOR, emissiveHook: BED_EMISSIVE });
    const bmesh = new THREE.Mesh(bedGeometry(d.bedR, d.seed), bm);
    bmesh.position.fromArray(p); bmesh.receiveShadow = true; bmesh.name = 'firebed-' + k;
    scene.add(bmesh);
    // flame volume
    const b = d.box, size = [b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]];
    f.mat = flameMaterial(f);
    f.mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), f.mat);
    f.mesh.position.set(p[0] + (b[0][0] + b[1][0]) / 2, p[1] + (b[0][1] + b[1][1]) / 2, p[2] + (b[0][2] + b[1][2]) / 2);
    f.mesh.renderOrder = 2; f.mesh.name = 'flame-' + k;
    scene.add(f.mesh);
    if (d.outdoor) f.light = lights.add({ pos: [p[0], p[1] + 0.6, p[2]], color: 0xff8a3c, intensity: 11, range: 13, on: () => S.pit.level, flicker: () => clamp(1 + S.pit.sig, 0.5, 2), indoor: false });
  }
  G.fire.pitFlicker = 1;
  lastKey = climate.day * 24 + climate.hour;
  for (const k in S) stepFire(S[k], 0, true);
}

// ---- per frame ----------------------------------------------------------------------------------------------------
function sparks(f, n, power) {
  const d = f.def, p = d.pos;
  for (let i = 0; i < n; i++) {
    const a = rnd() * TAU, rr = Math.sqrt(rnd()) * d.R * 0.5;
    const x = p[0] + Math.cos(a) * rr, z = p[2] + Math.sin(a) * rr, y = p[1] + 0.10 + rnd() * 0.17 * d.H;
    // the buoyant plume carries them up; indoors they stay in the firebox
    const up = (1.1 + 1.9 * rnd()) * power * (d.outdoor ? 1.25 : 1), lat = (0.15 + (d.outdoor ? 0.9 : 0.35) * rnd()) * power;
    const dir = a + 1.3;
    particles.spark(x, y, z, Math.cos(dir) * lat + f.lean[0] * up * 0.6, up, Math.sin(dir) * lat + f.lean[1] * up * 0.6, 0.6 + 1.5 * rnd(), 0.010 + 0.014 * rnd());
  }
}

function stepFire(f, dt, jump) {
  const d = f.def, c = climate, p = d.pos;
  // --- level: climate.js raises it over about 4 s and lowers it over 8 s
  f.level = smoothstep(0, 1, d.outdoor ? c.firePit : c.fire);
  // --- the coal bed: heats with the flames (25 s), then keeps its heat for minutes (150 s; sooner when rained on)
  if (jump) f.coal = f.level;
  else if (f.level > f.coal) f.coal = Math.min(f.level, f.coal + dt * (1 - f.coal) / COAL_HEAT);
  else f.coal = Math.max(f.level, f.coal - dt * f.coal / (COAL_TAU * (1 - 0.6 * sat(c.wet))));
  // --- puffing: a vortex leaves the base at f = 1.5 / sqrt(D)
  f.phase += dt * f.freq * TAU;
  const s = 0.5 + 0.5 * Math.sin(f.phase), puff = s * s * (3 - 2 * s);
  // --- turbulence: an Ornstein-Uhlenbeck wobble (sigma 0.1, correlation 0.3 s)
  f.turb += -f.turb * dt / 0.3 + 0.1 * Math.sqrt(2 * dt / 0.3) * gauss();
  // --- flare-ups: a pocket of sap catches (every 26-34 s on average while the fire burns)
  f.flareT -= dt;
  if (f.level > 0.6 && f.flareT <= 0) { f.flareT = d.flareEvery * (0.5 + rnd()); f.flareAge = 0; sparks(f, d.outdoor ? 26 : 14, 1.7); }
  if (f.flareAge < 30) { f.flareAge += dt; f.flare = f.flareAge < 0.12 ? f.flareAge / 0.12 : Math.exp(-(f.flareAge - 0.12) / 0.9); } else f.flare = 0;
  // --- the one signal: it drives the height, the brightness, the light and the sound
  f.sig = 0.24 * (2 * puff - 1) + 0.07 * Math.sin(2 * f.phase + 1.1) + 0.10 * f.turb + 0.6 * f.flare;
  const sig1 = clamp(1 + f.sig, 0.5, 2);
  let H = d.H * (0.35 + 0.65 * f.level) * Math.min(d.outdoor ? 1.25 : 1.12, 1 + 1.3 * f.sig);    // a flare stops at the firebox or at the top of the volume
  // --- lean
  if (d.outdoor) {
    G.wind.windAt(p[0], p[1] + 0.6, p[2], _w);
    const u = Math.hypot(_w.x, _w.z);
    const w = Math.sqrt(G_ACC * H * DT_FLAME / Math.max(220, c.T + 273.15));        // buoyant velocity of the flame
    const tan = Math.min(1, u / w), k = u > 1e-3 ? tan / u : 0;                     // tan(theta) = u / w
    if (jump) { f.lean[0] = _w.x * k; f.lean[1] = _w.z * k; } else { f.lean[0] = damp(f.lean[0], _w.x * k, 5, dt); f.lean[1] = damp(f.lean[1], _w.z * k, 5, dt); }
    f.u = u; f.w = w; f.tan = tan; f.draft = sat(u / 4);                             // wind fans the coals
    H /= 1 + 0.6 * Math.hypot(f.lean[0], f.lean[1]);                                 // a flame bent by the wind is lower
  } else {
    f.lean[0] = d.lean[0] + 0.03 * f.turb; f.lean[1] = 0.03 * Math.sin(f.phase * 0.37);   // the draft: straight up and slightly back
    f.draft = 0.35 + 0.15 * f.turb;
  }
  f.height = H;
  // --- uniforms
  const u = f.mat.uniforms, cam = G.camera.position, b = d.box;
  f.off = (f.off + dt * 1.4 * H * f.freq * FY0) % 64;                               // the turbulence climbs with the puff vortices
  u.uCam.value.set(cam.x - p[0], cam.y - p[1], cam.z - p[2]);
  u.uOff.value = f.off; u.uPulse.value = (f.phase / TAU) % 1; u.uHeight.value = H; u.uLevel.value = f.level;
  u.uGain.value = d.gain * Math.pow(f.level, 1.3) * sig1;
  u.uLean.value.set(f.lean[0], f.lean[1]); u.uFrame.value = G.frame % 64;
  f.mesh.visible = f.level > 0.01;
  f.uni.uCoal.value = f.coal; f.uni.uFlame.value = f.level; f.uni.uBreath.value = (f.uni.uBreath.value + dt) % 10000; f.uni.uDraft.value = f.draft;
  // the eye inside the volume: draw its far faces instead
  const inside = cam.x > p[0] + b[0][0] && cam.x < p[0] + b[1][0] && cam.y > p[1] + b[0][1] && cam.y < p[1] + b[1][1] && cam.z > p[2] + b[0][2] && cam.z < p[2] + b[1][2];
  if (inside !== f.inside) { f.inside = inside; f.mat.side = inside ? THREE.BackSide : THREE.FrontSide; f.mat.depthTest = !inside; }
  if (f.light) f.light.pos.set(p[0] + f.lean[0] * H * 0.45, p[1] + 0.22 + 0.4 * H, p[2] + f.lean[1] * H * 0.45);
  // --- a few sparks all the time
  if (f.level > 0.35) { f.sparkAcc += dt * d.sparkRate * f.level; while (f.sparkAcc >= 1) { f.sparkAcc -= 1; sparks(f, 1, 1); } }
}

function update(dt) {
  const key = climate.day * 24 + climate.hour;
  const jump = Math.abs(key - lastKey) > 0.75;              // the calendar was moved (a season or an hour was set): start settled
  lastKey = key;
  for (const k in S) stepFire(S[k], dt, jump);
  G.fire.hearth = S.hearth.level; G.fire.pit = S.pit.level;
  G.fire.flicker = clamp(1 + S.hearth.sig, 0.5, 2); G.fire.pitFlicker = clamp(1 + S.pit.sig, 0.5, 2);
}

export const fire = { build, update, state: S };
register('fire', async () => { build(); });
G.add(update);

// Automated check: the puffing law, the lean law, the one signal, the coal bed's memory, finite state everywhere.
G.tests.fire = () => {
  const out = { ok: true, problems: [], coalTauS: COAL_TAU, fires: {} };
  for (const k in S) {
    const f = S[k], d = f.def;
    out.fires[k] = { D: d.D, puffHz: +f.freq.toFixed(3), level: +f.level.toFixed(3), coal: +f.coal.toFixed(3), flicker: +(1 + f.sig).toFixed(3), heightM: +f.height.toFixed(3),
      lean: [+f.lean[0].toFixed(3), +f.lean[1].toFixed(3)], tanLean: +f.tan.toFixed(3), windU: +f.u.toFixed(2), buoyantW: +f.w.toFixed(2), logs: f.caps.length, visible: f.mesh.visible };
    if (Math.abs(f.freq - 1.5 / Math.sqrt(d.D)) > 1e-9) { out.ok = false; out.problems.push(k + ': puffing frequency is not 1.5/sqrt(D)'); }
    if (!(f.sig > -0.55 && f.sig < 1.25)) { out.ok = false; out.problems.push(k + ': flicker signal out of range ' + f.sig.toFixed(3)); }
    if (!Number.isFinite(f.height + f.coal + f.lean[0] + f.lean[1] + f.turb + f.flare + f.off)) { out.ok = false; out.problems.push(k + ': non-finite state'); }
    if (f.mesh.visible !== (f.level > 0.01)) { out.ok = false; out.problems.push(k + ': the flame volume does not follow the fire level'); }
    // the height is the level's share of the design height times the flicker signal (and, outdoors, cut by the lean)
    const wantH = d.H * (0.35 + 0.65 * f.level) * Math.min(d.outdoor ? 1.25 : 1.12, 1 + 1.3 * f.sig) / (d.outdoor ? 1 + 0.6 * Math.hypot(f.lean[0], f.lean[1]) : 1);
    if (!(Math.abs(f.height - wantH) <= 1e-6 * d.H)) { out.ok = false; out.problems.push(k + ': flame height does not follow the fire level'); }
    if (f.level > 0.95 && f.coal < 0.02) { out.ok = false; out.problems.push(k + ': no coal bed under a burning fire'); }
  }
  // a full fire burns tall: the mean height over three seconds of puffing (at the bottom of a puff the flame is a third of its mean)
  for (const k in S) {
    const f = S[k], d = f.def;
    if (!(f.level > 0.95)) continue;
    const keep = { phase: f.phase, turb: f.turb, flareT: f.flareT, flareAge: f.flareAge, flare: f.flare, sig: f.sig, height: f.height, off: f.off, coal: f.coal, u: f.u, w: f.w, tan: f.tan, draft: f.draft, sparkAcc: f.sparkAcc, l0: f.lean[0], l1: f.lean[1] };
    let sum = 0;
    const n = 360;
    for (let i = 0; i < n; i++) { stepFire(f, 1 / 120, false); sum += f.height; }
    out.fires[k].meanHeightM = +(sum / n).toFixed(3);
    f.phase = keep.phase; f.turb = keep.turb; f.flareT = keep.flareT; f.flareAge = keep.flareAge; f.flare = keep.flare; f.sig = keep.sig; f.height = keep.height; f.off = keep.off; f.coal = keep.coal;
    f.u = keep.u; f.w = keep.w; f.tan = keep.tan; f.draft = keep.draft; f.sparkAcc = keep.sparkAcc; f.lean[0] = keep.l0; f.lean[1] = keep.l1;
    if (sum / n < 0.7 * d.H) { out.ok = false; out.problems.push(k + ': a full fire does not burn at full height'); }
  }
  const p = S.pit;
  if (p.level > 0.5 && Math.abs(Math.hypot(p.lean[0], p.lean[1]) - p.tan) > 0.2) { out.ok = false; out.problems.push('pit: the lean is not u / w'); }
  return out;
};
