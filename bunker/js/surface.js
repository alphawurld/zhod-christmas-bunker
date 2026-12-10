// surface.js — the shared outdoor surface "patch": one weather model applied to every outdoor material through onBeforeCompile.
// Snow settles on upward faces, rain soaks in (darker, more saturated, glossy), water streaks down walls, frost whitens,
// snow glitters, wet surfaces glint, the lake absorbs light by depth, and distance fades into the sky (aerial perspective).
// Indoor materials get a dry copy of the same patch (no weather, almost no sky light).
import * as THREE from 'three';
import { U, Q } from './globals.js';
import { GLSL_NOISE, GLSL_ATMO, GLSL_WIND, GLSL_SNOW } from './glsl.js';

const VERT_PARS = (o) => `
varying vec3 vWPos;
varying vec3 vWNormal;
uniform float uSnowDepth; uniform float uSnowCover; uniform float uDrift; uniform vec2 uDriftDir; uniform float uTime;
${o.wind ? GLSL_WIND : ''}
${o.vertexNoise ? GLSL_NOISE : ''}
${o.vertexPars || ''}
`;

const VERT_PROJECT = (o) => `
vec4 sWP = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  sWP = batchingMatrix * sWP;
#endif
#ifdef USE_INSTANCING
  sWP = instanceMatrix * sWP;
#endif
sWP = modelMatrix * sWP;
${o.wind ? 'vec3 sWN = windAt(sWP.xyz);' : 'vec3 sWN = vec3(0.0);'}
${o.depth ? '' : 'vec3 sObjN = objectNormal;\n#ifdef USE_INSTANCING\n  sObjN = mat3(instanceMatrix) * sObjN;\n#endif\nvWNormal = normalize(mat3(modelMatrix) * sObjN);'}
${o.vertexHook || ''}
vWPos = sWP.xyz;
vec4 mvPosition = viewMatrix * sWP;
gl_Position = projectionMatrix * mvPosition;
`;

const VERT_WORLDPOS = `
#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  vec4 worldPosition = sWP;
#endif
`;

const FRAG_PARS = (o) => `
varying vec3 vWPos;
varying vec3 vWNormal;
uniform float uTime; uniform float uSnowDepth; uniform float uSnowCover; uniform float uWet; uniform float uFrost; uniform float uHoar;
uniform float uRain; uniform float uIce; uniform float uPixAngle; uniform vec3 uMoonDir; uniform vec3 uSeason; uniform vec3 uUnder; uniform vec3 uAmbSky; uniform vec3 uIndoorFill; uniform vec3 uIndoorBounce;
uniform float uLampMask[6]; uniform vec3 uLampPos[6]; uniform vec4 uLampClip[6]; uniform vec2 uLoftSlab;
#ifdef S_INDOOR
uniform vec4 uWinPos[15]; uniform vec3 uWinNrm[15]; uniform vec4 uRoomBox[9]; uniform vec4 uRoomInfo[9];
#endif
float sSnow = 0.0; float sWet = 0.0; float sFrost = 0.0; float sBaseRough = 1.0; vec3 sBumpW = vec3(0.0); float sPuddle = 0.0;
float gSunVis = 1.0; vec3 gGlint = vec3(0.0); float gSnowShade = 1.0;
${GLSL_NOISE}
${GLSL_SNOW}
${GLSL_ATMO}
// Caustics: light focused by the surface waves onto the lake bed (after the classic iterative water-caustic pattern).
float caustic(vec2 p, float t) {
  p = mod(p, 6.28318530718) - 250.0;          // the offset keeps the 1/length terms small; the pattern tiles every 2*pi
  vec2 i = p; float c = 1.0; float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0; c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}
${o.fragPars || ''}
`;

// After <map_fragment>: the material's own colour hook, then the weather.
const FRAG_COLOR = (o) => `
${o.colorHook || ''}
{
  vec3 nW = normalize(vWNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  float up = nW.y;
#ifndef S_INDOOR
  // ---- rain: water fills the pores of wood and stone -> darker, more saturated, glossy; streaks run down vertical faces
  float streak = vnoise(vec2(dot(vWPos.xz, vec2(3.1, 2.7)) * 4.0, vWPos.y * 0.7));
  float wet = uWet * S_WET * mix(0.5 + 0.5 * streak, 1.0, smoothstep(0.25, 0.7, up));
  // the band just above the waterline stays wet
  wet = max(wet, S_WET * 0.85 * (1.0 - smoothstep(0.02, 0.25, vWPos.y)) * step(-0.1, vWPos.y));
  // ---- frost on the glass and hoarfrost on cold, clear mornings
  float fr = max(uFrost, uHoar) * S_FROST;
  float fn = vnoise(vWPos.xz * 23.0 + vWPos.y * 17.0);
  float frost = fr * smoothstep(0.2, 0.8, fn * 0.55 + up * 0.45 + 0.2);
  // ---- snow settles on upward-facing surfaces with a soft, pillowy edge
  float sn = vnoise(vWPos.xz * 1.9) * 0.55 + vnoise(vWPos.xz * 6.3 + 3.7) * 0.45;
  float edge = mix(0.84, 0.30, uSnowCover);
  sSnow = smoothstep(edge, edge + 0.22, up + (sn - 0.5) * 0.34) * uSnowCover * S_SNOW;
  float wetKeep = wet * (1.0 - sSnow);
  diffuseColor.rgb = pow(diffuseColor.rgb, vec3(1.0 + 0.6 * wetKeep)) * (1.0 - 0.30 * wetKeep);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.84, 0.92), frost * 0.55 * (1.0 - sSnow));
  vec3 snowCol = vec3(0.79, 0.84, 0.91) * (0.93 + 0.07 * vnoise(vWPos.xz * 37.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, sSnow);
  sWet = wetKeep * (1.0 - frost); sFrost = frost * (1.0 - sSnow);
#endif
}
`;

const FRAG_ROUGH = `
roughnessFactor *= sBaseRough;
roughnessFactor = mix(roughnessFactor, 0.10, sWet * 0.8);
roughnessFactor = mix(roughnessFactor, 0.88, sFrost * 0.6);
roughnessFactor = mix(roughnessFactor, 0.60, sSnow);
roughnessFactor = mix(roughnessFactor, 0.03, sPuddle);
`;

const FRAG_NORMAL = `
normal = normalize(normal + (viewMatrix * vec4(sBumpW, 0.0)).xyz * (1.0 - sSnow));
normal = normalize(mix(normal, normalize(vNormal), sSnow * 0.9));      // a blanket of snow hides the bump underneath
if (sPuddle > 0.0) normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), sPuddle));   // standing water is flat
#ifndef S_INDOOR
if (sSnow > 0.01) {
  // The snow has a relief of its own: broad swells, wind drifts, sastrugi ripples and a grain (glsl.js). Each scale fades out
  // where it would be smaller than a few pixels, so the far field stays quiet instead of shimmering.
  vec3 toEye = cameraPosition - vWPos; float sdist = length(toEye);
  float foot = sdist * uPixAngle / max(toEye.y / sdist, 0.03);
  if (foot < 11.0) {
    vec4 w = snowLod(foot);
    float e = max(0.03, 0.6 * foot);
    float hm = snowMega(vWPos.xz, uDriftDir) * w.x;
    float hs = snowRelief(vWPos.xz, uDriftDir, w.yzw);
    float h0 = hm + hs;
    vec2 gr = vec2(snowHeight(vWPos.xz + vec2(e, 0.0), uDriftDir, w) - h0, snowHeight(vWPos.xz + vec2(0.0, e), uDriftDir, w) - h0) / e;
    normal = normalize(normal - (viewMatrix * vec4(gr.x, 0.0, gr.y, 0.0)).xyz);
    // troughs see less of the sky: darker and bluer, crests brighter and warmer. The two ends are balanced so that a field of drifts is
    // as bright and as white on average as a flat one (the 1.03 makes up for the tilt of the drifts away from the sun): the snow in
    // the sun keeps its white, and the shade stays the blue of the sky light.
    diffuseColor.rgb *= mix(vec3(0.76, 0.84, 0.97), vec3(1.18, 1.12, 1.03), smoothstep(-0.15, 0.05, hs))
      * mix(vec3(0.85, 0.92, 1.0), vec3(1.10, 1.06, 1.0), smoothstep(-0.20, 0.10, hm)) * 1.03;
    // wind-packed crust: broad patches a little darker and bluer than fresh powder
    float crust = smoothstep(0.38, 0.72, fbm3(vWPos.xz * 0.045 + 13.0)) * (1.0 - smoothstep(4.0, 14.0, foot));
    diffuseColor.rgb *= mix(vec3(1.06, 1.035, 1.0), vec3(0.94, 0.965, 1.0), crust);
    // the sky is brighter toward the sun's side of the horizon: a facet tilted that way catches more of it (the cue that is left at dusk),
    // and it catches the warm part of it; far away, where the slopes are thin on screen, it leans on them harder
    vec3 sd = uSunDir.y > -0.12 ? uSunDir : uMoonDir;
    float glow = uSunDir.y > -0.12 ? clamp(1.0 - 1.6 * abs(uSunDir.y), 0.0, 1.0) : 0.6;
    float face = clamp(-dot(gr, normalize(sd.xz + vec2(1e-5, 0.0))), -0.7, 0.7) * glow;
    diffuseColor.rgb *= 1.0 + face * mix(0.6, 1.5, smoothstep(0.5, 3.0, foot)) * vec3(1.0, 0.84, 0.68);
#ifndef S_LOWSHADE
    gSnowShade = snowShade(vWPos.xz, h0, uSunDir, uDriftDir, w);
#endif
  }
}
#endif
`;

const FRAG_EMISSIVE = `
#ifndef S_INDOOR
{
  vec3 Vg = normalize(cameraPosition - vWPos);
  float dist = length(cameraPosition - vWPos);
  float near = 1.0 - smoothstep(5.0, 26.0, dist);
  // snow glitter: each 6 mm facet flashes when it happens to mirror the sun into the eye
  vec3 gn = normalize(hash33(vec3(floor(vWPos.xz * 160.0), 1.0)) * 2.0 - 1.0);
  float g = pow(max(dot(gn, normalize(Vg + uSunDir)), 0.0), 260.0);
  // water droplets glint on wet surfaces (a damp surface does not sparkle: the droplets need a film of water)
  vec3 wn = normalize(hash33(vec3(floor(vWPos.xz * 220.0 + vWPos.y * 190.0), 2.0)) * 2.0 - 1.0);
  float wg = pow(max(dot(wn, normalize(Vg + uSunDir)), 0.0), 320.0);
  // Both are sunlight. They are added after the lights, multiplied by the sun's shadow (FRAG_END): a glint in the shade is a bug.
  gGlint = uSunColor * (g * sSnow * 3.0 * step(0.0, uSunDir.y) + wg * smoothstep(0.2, 0.7, sWet) * 1.2) * near;
}
#endif
`;

const FRAG_LIGHT = (o) => `
#ifdef S_INDOOR
{
  // Indoors the sky's own light is all but gone. What is left comes in through the windows: each pane is an area light (a softened
  // form factor), so a surface that faces a window is brighter and the far corners fall away; the base is the light that has
  // bounced around the room, and a ceiling also receives what the floor throws back up. Lamplight is the pool lights; its bounce
  // is looked up per room, so a room whose lamps are off stays dark wherever the camera is.
  vec3 nWi = normalize(vWNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  float win = 0.10 * max(-nWi.y, 0.0);
  for (int i = 0; i < 15; i++) {
    vec3 d = uWinPos[i].xyz - vWPos;
    float d2 = dot(d, d), il = inversesqrt(d2 + 1e-4);
    win += uWinPos[i].w * max(dot(nWi, d) * il, 0.0) * max(-dot(uWinNrm[i], d) * il, 0.0) / (3.14159265 * d2 + uWinPos[i].w);
  }
  float roomB = vWPos.y > 5.9 ? uRoomInfo[6].y : uRoomInfo[0].y;                 // not in any room: the landing's or the great room's spill
  for (int i = 0; i < 9; i++) {
    vec4 b = uRoomBox[i], inf = uRoomInfo[i];
    if (vWPos.x >= b.x && vWPos.x <= b.z && vWPos.z >= b.y && vWPos.z <= b.w && vWPos.y >= inf.z && vWPos.y < inf.w) roomB = inf.y;
  }
  irradiance = irradiance * 0.14 + uIndoorFill * (0.40 + 3.6 * win) + uIndoorBounce * roomB;
}
#endif
`;

// Outdoor materials ignore the lamps inside the cabin: a point light has no shadow map, and without this it would shine through
// the log walls onto the snow and the deck. uLampMask holds one number per pool light (lights.js); three.js unrolls the loop.
const POINT_LINE = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
let LIGHTS_BEGIN = THREE.ShaderChunk.lights_fragment_begin.replace(POINT_LINE, POINT_LINE + '\n\t\tdirectLight.color *= uLampMask[ i ];');
if (LIGHTS_BEGIN === THREE.ShaderChunk.lights_fragment_begin) console.warn('surface: the lamp mask did not find its line in lights_fragment_begin');
// Indoor materials: the same lamps, but kept from shining where a wall or the loft floor stands in the way. A point light has no
// shadow map, so without this the hearth's flicker reaches the beds upstairs through the floor, and an outdoor fire reaches the
// rooms through the logs. The loft floor is a slab at uLoftSlab.x that runs north of the balcony's edge (uLoftSlab.y): a lamp on
// one side of it does not light a point on the other when the straight line between them passes under the floor. uLampClip is
// the plane of a wall an outdoor light may not cross.
const GATE = `
		{
			float lg = smoothstep( -0.05, 0.20, dot( uLampClip[ i ].xyz, vWPos ) - uLampClip[ i ].w );
			float la = vWPos.y - uLoftSlab.x, lb = uLampPos[ i ].y - uLoftSlab.x;
			if ( uLampMask[ i ] > 0.5 && la * lb < 0.0 ) lg *= smoothstep( uLoftSlab.y - 0.30, uLoftSlab.y + 0.05, mix( uLampPos[ i ].z, vWPos.z, lb / ( lb - la ) ) );
			directLight.color *= lg;
		}`;
const LIGHTS_BEGIN_INDOOR = THREE.ShaderChunk.lights_fragment_begin.replace(POINT_LINE, POINT_LINE + GATE);
if (LIGHTS_BEGIN_INDOOR === THREE.ShaderChunk.lights_fragment_begin) console.warn('surface: the lamp gate did not find its line in lights_fragment_begin');
// The sun's shadow term is also kept in gSunVis, so that the snow glitter and the droplet glints can be added after the lights and
// only where the sun really reaches. (The point lights have no shadow map; this is the directional loop.)
const DIR_KEY = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]', DIR_END = ' : 1.0;';
const dirA = LIGHTS_BEGIN.indexOf(DIR_KEY), dirB = dirA >= 0 ? LIGHTS_BEGIN.indexOf(DIR_END, dirA) : -1;
if (dirA >= 0 && dirB >= 0) {
  const expr = LIGHTS_BEGIN.slice(dirA + 'directLight.color *= '.length, dirB + DIR_END.length - 1);      // ( ... ) ? getShadow( ... ) : 1.0
  LIGHTS_BEGIN = LIGHTS_BEGIN.slice(0, dirA) + 'gSunVis = ' + expr + '; directLight.color *= mix(1.0, gSunVis, S_SUNSHADOW) * gSnowShade;' + LIGHTS_BEGIN.slice(dirB + DIR_END.length);
} else console.warn('surface: the sun shadow line was not found; glints stay unshadowed');

const FRAG_MAPS = `
#ifdef S_INDOOR
  iblIrradiance *= 0.05; radiance *= 0.06;            // no sky reflections on the sofa
#endif
`;

const FRAG_END = (o) => `
gl_FragColor.rgb += gGlint * gSunVis;
#ifndef S_INDOOR
if (vWPos.y < 0.0) {
  // Under water: Beer-Lambert absorption along the path (red is absorbed first, then green) plus light scattered back.
  vec3 Vw = normalize(vWPos - cameraPosition);
  float depth = -vWPos.y;
  float path = depth * (1.0 / max(0.32, abs(Vw.y)) + 0.9);
  vec3 T = exp(-uUnder * path);
  vec3 scatter = (uAmbSky * 2.2 + uSunColor * 0.12) * vec3(0.030, 0.230, 0.215);
  // caustics on the bed and shore rocks, only where sunlight reaches (no caustics under ice)
  float cz = caustic(vWPos.xz * 1.35, uTime * 0.9) + 0.5 * caustic(vWPos.xz * 2.9 + 4.0, uTime * 1.2);
  gl_FragColor.rgb += uSunColor * cz * 0.16 * gl_FragColor.rgb * (1.0 - uIce) * smoothstep(0.0, 0.25, depth) * (1.0 - smoothstep(2.5, 6.0, depth));
  gl_FragColor.rgb = gl_FragColor.rgb * T + scatter * (1.0 - T);
}
#endif
gl_FragColor.rgb = applyAtmosphere(gl_FragColor.rgb, vWPos, cameraPosition);
${o.fragEnd || ''}
`;

function keyOf(o) {
  return 'surf|' + [o.snow, o.wet, o.frost, o.softSun.toFixed(2), o.indoor ? 1 : 0, o.wind ? 1 : 0, o.id || '', (o.colorHook || '').length, (o.vertexHook || '').length, (o.vertexPars || '').length, (o.fragPars || '').length, o.vertexNoise ? 1 : 0, (o.fragEnd || '').length, (o.emissiveHook || '').length, (o.normalHook || '').length, Object.keys(o.uniforms || {}).length].join('|');
}

// Patch a MeshStandardMaterial / MeshPhysicalMaterial. Returns the material.
//   opts.snow (0..1) how readily snow settles; opts.wet (0..1) porosity; opts.frost; opts.indoor (dry copy);
//   opts.wind: expose the wind field to the vertex hook; opts.vertexHook: GLSL that may move sWP (world position) using sWN (local wind);
//   opts.colorHook: GLSL that sets diffuseColor.rgb, sBaseRough and sBumpW (world-space normal perturbation);
//   opts.normalHook: GLSL run right after the shading normal is set up (thin two-sided things such as grass use it to keep one normal).
export function surface(mat, opts = {}) {
  const o = { snow: 1, wet: 1, frost: 1, indoor: false, wind: false, vertexNoise: false, depth: false, softSun: 1, ...opts };
  mat.userData.surf = o;
  const defs = `
#define S_SNOW ${o.snow.toFixed(3)}
#define S_WET ${o.wet.toFixed(3)}
#define S_FROST ${o.frost.toFixed(3)}
#define S_SUNSHADOW ${o.softSun.toFixed(3)}
${o.indoor ? '#define S_INDOOR' : ''}
${Q.low ? '#define S_LOWSHADE' : ''}
`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U, o.uniforms || {});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS(o))
      .replace('#include <project_vertex>', VERT_PROJECT(o))
      .replace('#include <worldpos_vertex>', VERT_WORLDPOS);
    shader.fragmentShader = defs + shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS(o))
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + FRAG_COLOR(o))
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGH)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n' + (o.normalHook || ''))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAG_EMISSIVE + (o.emissiveHook || ''))
      .replace('#include <lights_fragment_begin>', (o.indoor ? LIGHTS_BEGIN_INDOOR : LIGHTS_BEGIN) + '\n' + FRAG_LIGHT(o))
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + FRAG_MAPS)
      .replace('#include <fog_fragment>', FRAG_END(o));
  };
  mat.customProgramCacheKey = () => keyOf(o);
  return mat;
}

// Shadow-pass material with the same vertex motion (so shadows move with whatever the wind moves).
export function surfaceDepth(mat, opts = {}) {
  const o = { wind: false, depth: true, ...opts };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U, o.uniforms || {});      // every sampler the shader declares must be in here, or it stays on unit 0
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS(o))
      .replace('#include <project_vertex>', VERT_PROJECT(o));
  };
  mat.customProgramCacheKey = () => 'surfdepth|' + (o.wind ? 1 : 0) + (o.id || '') + (o.vertexHook || '').length;
  return mat;
}
