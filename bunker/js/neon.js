// neon.js — the night neon: glass tubes tracing the A-frame outline of the lake-facing gable, the deck fascia and the
// porch roof edge, plus the script sign that hangs inside the great-room glass.
//
// The rules this file follows:
//   * The tubes strike on at dusk with a real neon flicker (irregular flashes while the gas ionises, then steady) and go
//     off at dawn.
//   * The colour comes from one palette, cycled by the UI button: G.neon.cycle() advances it and returns its name.
//   * The colour is saturated and survives the AgX tone mapping: the core of a tube is bright but never a white block.
//   * The tube meshes have layer 1 on, so they reflect in the lake.
//   * Exactly one real light candidate: the palette colour, to tint the deck.
//   * Deterministic: a seeded rng from util.js, never Math.random and never Date.now.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
import { lights } from './lights.js';
import { rng, clamp, lerp, smoothstep, damp, TAU } from './util.js';
import { GLSL_ATMO } from './glsl.js';
import { makeCanvas, canvasTexture } from './proc.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FLOOR, HX, HZ, RIDGE, PITCH, ROOF, DECK, LEANTO, COLLAR_TIE_Y, SLIDER } from './layout.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const TAN_P = Math.tan(PITCH);
const ROOF_X = HX + ROOF.over;                 // 7.5
const ROOF_Z = HZ + ROOF.rake;                 // 6.05
const roofTopY = (x) => RIDGE - Math.abs(x) * TAN_P;
const DECK_TOP = FLOOR;
const RIM_Y = DECK_TOP - 0.115;               // 3.085: the deck's rim beam
const SIGN_W = 3.7, SIGN_H = 1.12;
const SIGN_X = 0, SIGN_Y = 7.45, SIGN_Z = 4.30;

// The palettes. The colours are linear: saturated, so that AgX keeps them coloured instead of washing them to white.
const PALETTES = [
  { name: 'Aurora', a: [0.10, 1.00, 0.48], b: [0.16, 0.74, 1.00], note: 'green / cyan' },
  { name: 'Ice', a: [0.52, 0.82, 1.00], b: [0.78, 0.92, 1.00], note: 'ice blue' },
  { name: 'Candy cane', a: [1.00, 0.14, 0.18], b: [1.00, 0.66, 0.72], note: 'red / white' },
  { name: 'Christmas', a: [1.00, 0.10, 0.08], b: [0.10, 0.82, 0.30], note: 'red / green' },
  { name: 'Ember', a: [1.00, 0.44, 0.08], b: [1.00, 0.16, 0.04], note: 'orange / red' },
  { name: 'Off', a: [0, 0, 0], b: [0, 0, 0], note: 'off' },
];

export const neon = {
  ready: false,
  name: 'Aurora',
  index: 0,
  on: false,          // the tubes are lit
  level: 0,           // how strongly they burn, 0..1 (the strike flicker rides on this)
  dark: 0,            // the dusk factor
  cycle() {
    this.index = (this.index + 1) % PALETTES.length;
    this.name = PALETTES[this.index].name;
    applyPalette();
    return this.name;
  },
  set(name) {
    const i = PALETTES.findIndex((p) => p.name.toLowerCase() === String(name).toLowerCase());
    if (i >= 0) { this.index = i; this.name = PALETTES[i].name; applyPalette(); }
    return this.name;
  },
  palette() { return PALETTES[this.index]; },
};

let tubeMesh = null, tubeCol = null, tubeGroups = [];
let signMesh = null, signMat = null, tubeMat = null;
let lightCand = null;
let strikeT = -1, striking = false, flicker = 1, wasDark = 1;
let lastDay = -1, lastHour = -1;
const rnd = rng(31337);
const seq = [];                  // the strike sequence: irregular flashes while the gas ionises

// ---------------------------------------------------------------------------------------------
// The tubes
// ---------------------------------------------------------------------------------------------

// A tube swept along a polyline: a rounded glass pipe with a coloured emissive core.
function tubeGeo(pts, radius, radial = 7) {
  const n = pts.length, cols = radial + 1;
  const pos = new Float32Array(n * cols * 3), uv = new Float32Array(n * cols * 2);
  const col = new Float32Array(n * cols * 3);
  const t = new THREE.Vector3(), nv = new THREE.Vector3(), bv = new THREE.Vector3(), up = V3(0, 1, 0);
  let vi = 0, ui = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    nv.crossVectors(up, t);
    if (nv.lengthSq() < 1e-8) nv.set(1, 0, 0);
    nv.normalize();
    bv.crossVectors(t, nv).normalize();
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU, cs = Math.cos(a), sn = Math.sin(a);
      pos[vi] = p.x + (nv.x * cs + bv.x * sn) * radius;
      pos[vi + 1] = p.y + (nv.y * cs + bv.y * sn) * radius;
      pos[vi + 2] = p.z + (nv.z * cs + bv.z * sn) * radius;
      vi += 3;
      uv[ui] = j / radial * 0.2; uv[ui + 1] = i * 0.2; ui += 2;
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * cols + j, b = (i + 1) * cols + j, c = (i + 1) * cols + j + 1, d = i * cols + j + 1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Straight runs sampled along a line.
function line(a, b, step) {
  const len = a.distanceTo(b);
  const n = Math.max(2, Math.round(len / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push(a.clone().lerp(b, i / n));
  return out;
}

// The tube shader: a coloured core seen through the glass, with the sky behind it.
const TUBE_VS = `
attribute vec3 aCol;
varying vec3 vCol;
varying vec3 vWP;
varying vec3 vWN;
varying vec3 vView;
void main() {
  vCol = aCol;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWP = wp.xyz;
  vWN = normalize(mat3(modelMatrix) * normal);
  vec4 mv = viewMatrix * wp;
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const TUBE_FS = `
uniform float uLevel;
uniform float uAdapt;
uniform float uTime;
varying vec3 vCol;
varying vec3 vWP;
varying vec3 vWN;
varying vec3 vView;
${GLSL_ATMO}
void main() {
  vec3 V = normalize(vView);
  float facing = abs(dot(normalize(vWN), V));
  // the gas glows brightest where we look straight down the tube; the glass catches a thin rim of light
  float core = pow(facing, 0.85);
  float rim = pow(1.0 - facing, 9.0);
  vec3 col = vCol * (0.26 + 2.00 * core) + vCol * rim * 0.85;
  col *= uLevel / uAdapt;              // uAdapt: the eye's adaptation indoors (sky.js); the tubes keep their brightness on screen
  gl_FragColor = vec4(applyAtmosphere(col, vWP, cameraPosition), 1.0);
}`;

function buildTubes() {
  const step = Q.low ? 0.55 : 0.30;
  const r = Q.low ? 0.028 : 0.023;
  const parts = [];
  let vo = 0;
  const add = (pts, key) => {
    const g = tubeGeo(pts, r, Q.low ? 5 : 7).toNonIndexed();
    const n = g.attributes.position.count;
    tubeGroups.push({ key, count: n, from: vo });
    vo += n;
    parts.push(g);
  };
  // the A-frame outline of the lake-facing gable (the barge boards)
  const eaveY = roofTopY(ROOF_X) - 0.12;
  add(line(V3(-ROOF_X, eaveY, ROOF_Z + 0.01), V3(0, RIDGE - 0.12, ROOF_Z + 0.01), step), 'a');
  add(line(V3(0, RIDGE - 0.12, ROOF_Z + 0.01), V3(ROOF_X, eaveY, ROOF_Z + 0.01), step), 'a');
  // the deck fascia
  add(line(V3(-7.6, RIM_Y, 9.07), V3(-2.0, RIM_Y, 9.07), step), 'b');
  add(line(V3(2.0, RIM_Y, 9.07), V3(10.2, RIM_Y, 9.07), step), 'b');
  if (!Q.low) add(line(V3(10.27, RIM_Y, -5.5), V3(10.27, RIM_Y, 9.0), step), 'b');
  // the porch roof edge
  add(line(V3(10.76, LEANTO.edgeY - 0.08, -0.1), V3(10.76, LEANTO.edgeY - 0.08, 9.4), step), 'a');

  // merge them into one mesh
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!merged) return;

  tubeMat = new THREE.ShaderMaterial({
    vertexShader: TUBE_VS, fragmentShader: TUBE_FS,
    uniforms: Object.assign({}, U, { uLevel: { value: 0 } }),
  });
  tubeMesh = new THREE.Mesh(merged, tubeMat);
  tubeMesh.name = 'neon.tubes';
  tubeMesh.castShadow = false; tubeMesh.receiveShadow = false;
  tubeMesh.layers.enable(1);                 // so the tubes reflect in the lake
  tubeMesh.renderOrder = 4;
  G.scene.add(tubeMesh);
  tubeCol = merged.attributes.aCol;
  applyPalette();
}

// ---------------------------------------------------------------------------------------------
// The script sign inside the great-room glass
// ---------------------------------------------------------------------------------------------

const SIGN_VS = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SIGN_FS = `
uniform sampler2D tSign;
uniform float uLevel;
uniform float uAdapt;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(tSign, vUv);
  // the alpha carries the halo: without it the soft glow would add as much light as the tube itself
  gl_FragColor = vec4(t.rgb * uColor * uLevel / uAdapt, clamp(t.a * 1.45, 0.0, 1.0));
}`;

// The lettering, drawn in code: the tube of the script, a hot core inside it and a soft halo around it.
function signTexture(text, scriptFont) {
  const w = Q.low ? 768 : 1536, h = Math.round(w * SIGN_H / SIGN_W);
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const face = (s) => scriptFont ? ('italic ' + s + 'px "Great Vibes", cursive') : ('italic ' + s + 'px Georgia, "DejaVu Serif", serif');
  // the face is scaled so that the lettering fills the sign in both directions
  let size = h * 0.8;
  ctx.font = face(size);
  let m = ctx.measureText(text);
  const maxW = w * 0.94, maxH = h * 0.74;
  if (m.width > maxW) { size *= maxW / m.width; ctx.font = face(size); m = ctx.measureText(text); }
  const th = (m.actualBoundingBoxAscent || size * 0.7) + (m.actualBoundingBoxDescent || size * 0.2);
  if (th > maxH) { size *= maxH / th; ctx.font = face(size); }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // the halo of the gas in the glass
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = h * 0.045;
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = Math.max(2, h * 0.030);
  ctx.strokeText(text, w / 2, h * 0.52);
  ctx.strokeText(text, w / 2, h * 0.52);
  // the glass of the tube
  ctx.shadowBlur = h * 0.018;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, h * 0.022);
  ctx.strokeText(text, w / 2, h * 0.52);
  ctx.strokeText(text, w / 2, h * 0.52);
  // the hot core
  ctx.shadowBlur = h * 0.010;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = Math.max(1, h * 0.009);
  ctx.strokeText(text, w / 2, h * 0.52);
  ctx.globalAlpha = 1;
  return canvasTexture(c, { srgb: true, wrap: false });
}

// Try to load a script face; if the network is not there, the italic serif still reads as a sign.
async function loadScriptFont() {
  try {
    if (!document.fonts || !document.fonts.load) return false;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Great+Vibes&display=swap';
    document.head.appendChild(link);
    await new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      link.onload = fin; link.onerror = fin;
      setTimeout(fin, 4000);
    });
    await Promise.race([
      document.fonts.load('100px "Great Vibes"'),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
    return !!document.fonts.check('100px "Great Vibes"');
  } catch (e) { return false; }
}

function buildSign(scriptFont) {
  const tex = signTexture('Christmas Bunker', scriptFont);
  signMat = new THREE.ShaderMaterial({
    vertexShader: SIGN_VS, fragmentShader: SIGN_FS,
    uniforms: { tSign: { value: tex }, uLevel: { value: 0 }, uAdapt: U.uAdapt, uColor: { value: new THREE.Color(0.1, 1, 0.48) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const g = new THREE.PlaneGeometry(SIGN_W, SIGN_H);
  signMesh = new THREE.Mesh(g, signMat);
  signMesh.position.set(SIGN_X, SIGN_Y, SIGN_Z);
  signMesh.renderOrder = 6;                   // drawn after the glass of the gable
  signMesh.layers.enable(1);
  signMesh.name = 'neon.sign';
  G.scene.add(signMesh);
}

// The rigging: the two chains that hold the sign up to the collar tie.
function buildRig() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.5, metalness: 0.65 });
  const pts = [];
  const chain = (a, b) => {
    const len = a.distanceTo(b);
    const n = Math.max(4, Math.round(len / 0.12));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = a.clone().lerp(b, t);
      p.x += Math.sin(t * len * 26) * 0.006;
      pts.push(p);
    }
  };
  chain(V3(-1.12, COLLAR_TIE_Y - 0.06, 5.30), V3(-SIGN_W / 2 + 0.18, SIGN_Y + SIGN_H / 2 - 0.04, SIGN_Z + 0.02));
  chain(V3(1.12, COLLAR_TIE_Y - 0.06, 5.30), V3(SIGN_W / 2 - 0.18, SIGN_Y + SIGN_H / 2 - 0.04, SIGN_Z + 0.02));
  const g = tubeGeo(pts, 0.012, 5);
  g.deleteAttribute('aCol');
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'neon.rig';
  mesh.castShadow = false; mesh.receiveShadow = true;
  G.scene.add(mesh);
}

// ---------------------------------------------------------------------------------------------
// The palette and the strike
// ---------------------------------------------------------------------------------------------

function applyPalette() {
  const p = PALETTES[neon.index];
  if (tubeCol) {
    for (const grp of tubeGroups) {
      const c = grp.key === 'a' ? p.a : p.b;
      for (let i = 0; i < grp.count; i++) {
        tubeCol.setXYZ(grp.from + i, c[0], c[1], c[2]);
      }
    }
    tubeCol.needsUpdate = true;
  }
  if (lightCand) {
    const c = p.a;
    lightCand.color.setRGB(c[0], c[1], c[2]);
  }
  if (signMat) signMat.uniforms.uColor.value.setRGB(p.a[0], p.a[1], p.a[2]);
}

// The strike: a gas tube needs a high voltage to start, so it flashes irregularly before it settles.
function makeStrike() {
  seq.length = 0;
  let t = 0.05;
  const n = 7 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    t += 0.02 + rnd() * 0.24;
    seq.push({ t, dur: 0.015 + rnd() * 0.12, lvl: 0.22 + rnd() * 0.78 });
    if (rnd() < 0.3) seq.push({ t: t + 0.02 + rnd() * 0.05, dur: 0.01 + rnd() * 0.05, lvl: 0.15 + rnd() * 0.4 });
  }
  seq.sort((a, b) => a.t - b.t);
  return seq;
}

function strikeLevel(t) {
  if (t < 0) return 0;
  let lv = 0;
  for (const s of seq) if (t >= s.t && t < s.t + s.dur) lv = Math.max(lv, s.lvl);
  if (t < 0.22) lv = Math.max(lv, 0.10 * (1 - t / 0.22));      // the electrodes warm up
  if (seq.length && t > seq[seq.length - 1].t + 0.25) return 1;
  return lv;
}

// ---------------------------------------------------------------------------------------------
// The frame update
// ---------------------------------------------------------------------------------------------

function update(dt, t) {
  const c = G.climate, sky = G.sky;
  const step = Math.min(dt, 0.1);
  // A clock or calendar jump: the tubes must be settled on the first frame after it.
  let jump = false;
  if (lastDay >= 0) {
    let dd = Math.abs(c.day - lastDay); if (dd > 182) dd = 365 - dd;
    if ((dd > 1.5 || Math.abs(c.hour - lastHour) > 0.6) && c.settleT <= 0 && !c.sweep) jump = true;
  }
  lastDay = c.day; lastHour = c.hour;

  const dusk = 1 - smoothstep(-2.5, 2.0, sky.elev);
  neon.dark = jump ? dusk : damp(neon.dark, dusk, 2.2, step);
  const off = neon.index === PALETTES.length - 1;

  if (jump) {
    neon.level = off ? 0 : neon.dark;
    striking = false;
    flicker = 1;
    strikeT = -1;
    wasDark = neon.dark;
  } else {
    // The strike only happens when the tubes actually come on at dusk: they were already lit when the page opened,
    // so they must not flicker then.
    if (!off && !striking && wasDark <= 0.45 && neon.dark > 0.45) { striking = true; strikeT = 0; makeStrike(); }
    wasDark = neon.dark;
    if (striking) {
      strikeT += step;
      flicker = strikeLevel(strikeT);
      if (strikeT > 2.4) { striking = false; flicker = 1; }
    } else flicker = 1;
    neon.level = off ? 0 : neon.dark * flicker;
  }
  neon.on = neon.level > 0.02;
  if (tubeMat) tubeMat.uniforms.uLevel.value = neon.level;
  if (signMat) signMat.uniforms.uLevel.value = neon.level * 1.15;
}

// ---------------------------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------------------------

register('neon', async (progress) => {
  progress(0.2, 'Bending the glass tubes');
  buildTubes();
  const script = await loadScriptFont();
  progress(0.6, 'Lighting the sign');
  buildSign(script);
  buildRig();
  lightCand = lights.add({
    pos: [0, 4.4, 9.6], color: 0x22ff88, intensity: 1.3, range: 11, indoor: false, night: true,
    on: () => neon.level,
  });
  // the palette and the state
  neon.index = 0;
  neon.name = PALETTES[0].name;
  neon.dark = 1 - smoothstep(-2.5, 2.0, G.sky.elev);
  neon.level = neon.dark;
  wasDark = neon.dark;
  applyPalette();
  if (tubeMat) tubeMat.uniforms.uLevel.value = neon.level;
  if (signMat) signMat.uniforms.uLevel.value = neon.level * 1.15;
  lastDay = G.climate.day; lastHour = G.climate.hour;
  G.add((dt, tt) => update(dt, tt));
  neon.ready = true;
  progress(1, 'The neon is ready');

  G.neon = neon;

  G.tests.neon = () => {
    const res = { ok: true, bad: [] };
    const bad = res.bad;
    // 1. nothing is NaN
    let nan = 0;
    if (tubeMesh) {
      for (const k in tubeMesh.geometry.attributes) {
        const a = tubeMesh.geometry.attributes[k].array;
        for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { nan++; break; }
      }
    }
    res.nan = nan;
    if (nan) bad.push(nan + ' tube attributes hold NaN values');
    // 2. the budget
    let draws = 0, tris = 0;
    const own = [tubeMesh, signMesh, G.scene.getObjectByName('neon.rig')].filter(Boolean);
    for (const m of own) {
      draws++;
      const g = m.geometry;
      const n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
      tris += n / 3;
    }
    res.draws = draws; res.tris = Math.round(tris);
    res.budget = { draws: 6, tris: Q.low ? 15000 : 40000 };
    if (draws > 6) bad.push('the neon uses ' + draws + ' draw calls (the budget is 6)');
    if (tris > (Q.low ? 15000 : 40000)) bad.push('the neon uses ' + Math.round(tris) + ' triangles');
    // 3. the state
    res.palette = neon.name;
    res.on = neon.on;
    res.level = +neon.level.toFixed(3);
    res.dark = +neon.dark.toFixed(3);
    res.striking = striking;
    res.layers = tubeMesh ? tubeMesh.layers.mask : 0;
    if (tubeMesh && !(tubeMesh.layers.mask & 2)) bad.push('the tubes are not on layer 1 (they would not reflect in the lake)');
    // 4. the palette cycles and the strike settles
    const names = [];
    for (let i = 0; i < 6; i++) names.push(neon.cycle());
    res.cycle = names;
    neon.set('Aurora');
    res.cycleOk = names.length === 6 && names[4] === 'Off' && names[5] === 'Aurora' && neon.name === 'Aurora';
    if (!res.cycleOk) bad.push('the palette does not cycle correctly: ' + names.join(', '));
    // the strike: the tubes must settle, not stay flickering
    const keepElev = G.sky.elev;
    G.sky.elev = -20;
    neon.dark = 1;
    striking = true; strikeT = 0; makeStrike();
    update(1 / 30, 0);
    let guard = 0;
    while (striking && guard < 200) { update(1 / 30, 0); guard++; }
    res.strikeSettles = !striking && Math.abs(neon.level - neon.dark) < 0.02;
    G.sky.elev = keepElev;
    if (!res.strikeSettles) bad.push('the strike never settles');
    res.ok = bad.length === 0;
    return res;
  };
});
