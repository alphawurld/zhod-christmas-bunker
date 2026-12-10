// treegfx.js — shaders and materials of the forest. One vertex stage (treeTransform + treeSeason) is shared by the wood, the foliage,
// the shadow pass and the impostor bake, so a tree looks and moves the same in all of them.
import * as THREE from 'three';
import { U } from './globals.js';
import { GLSL_WIND } from './glsl.js';
import { surface, surfaceDepth } from './surface.js';
import { textures } from './textures.js';
import { atlas } from './atlas.js';
import { SPECIES } from './treegeo.js';
import { TAU } from './util.js';

// Uniform objects shared by every tree material (the season state is written once per frame by trees.js).
export const TREE = {
  uSeasonT: { value: new THREE.Vector4(0, 0, 0, 0) },      // leaf, autumn, blossom, share of young leaves
  uSeasonT2: { value: new THREE.Vector4(0, 0, 0, 0) },     // cold (evergreens bronze), new growth, snow load on branches, -
  uTreeCalm: { value: 0 },                                 // 1 while an impostor is baked: no wind
  uAtlasC: { value: null }, uAtlasN: { value: null },
  uCellAvg: { value: new Float32Array(48) },
};
export function bindAtlas() {
  TREE.uAtlasC.value = atlas.color; TREE.uAtlasN.value = atlas.normal;
  const a = atlas.avg || [];
  for (let i = 0; i < a.length && i < 16; i++) { TREE.uCellAvg.value[i * 3] = a[i][0]; TREE.uCellAvg.value[i * 3 + 1] = a[i][1]; TREE.uCellAvg.value[i * 3 + 2] = a[i][2]; }
}

// Per-species constants.
export function speciesUniforms(id) {
  const P = SPECIES[id];
  // the flutter pattern is carried by the wind and repeats every 64 m: snap its wave numbers to whole waves per 64 m
  const snap = (k) => TAU * Math.max(1, Math.round(k * 64 / TAU)) / 64;
  return {
    uSpA: { value: new THREE.Vector4(P.H, P.bend, P.branchFlex, P.transl) },
    uSpB: { value: new THREE.Vector4(P.flutter[0], snap(P.flutter[1]), snap(P.flutter[2]), P.conifer ? 1 : (P.blossom ? 2 : 0)) },
    uSpC: { value: new THREE.Vector4(P.cells[0], P.cells[1], P.cells[2], P.cells[3]) },
    uTint: { value: new THREE.Vector3(P.tint[0], P.tint[1], P.tint[2]) },
    uAutumnA: { value: new THREE.Vector3(...(P.autumnA || P.tint)) },
    uAutumnB: { value: new THREE.Vector3(...(P.autumnB || P.tint)) },
    uWood: { value: new THREE.Vector3(P.wood[0] * 1.5, P.wood[1] * 1.5, P.wood[2] * 1.5) },
    uBark: { value: new THREE.Vector3(P.barkTint[0], P.barkTint[1], P.barkTint[2]) },
    uSpD: { value: P.conifer ? 0.30 : 0.60 },      // share of the ordinary 4 % surface reflection that foliage keeps (needles least)
  };
}

const VERT_PARS = /* glsl */`
invariant gl_Position;      // the depth pre-pass and the colour pass must land on exactly the same depth
attribute vec4 aFlex;      // branch bend weight, branch phase, flutter weight, card random
attribute vec4 aFol;       // atlas layer, ambient occlusion, tip lightness, cell kind
attribute vec3 aCardN;     // sky-side normal of the card (zero for wood)
attribute vec4 iPos;       // instance: x, y, z, scale
attribute vec4 iRot;       // instance: cos, sin, seed, tint
attribute vec4 iSway;      // instance: displacement of the top (x, z) in metres, LOD fade, unused
uniform vec4 uSpA;         // template height, bend (static deflection at 13 m/s as a fraction of height), branch flex, translucency
uniform vec4 uSpB;         // flutter amplitude at 13 m/s (m), flutter wave numbers (rad/m), kind (1 conifer, 0 broadleaf, 2 blossom)
uniform vec4 uSpC;         // atlas cells: leaf, twig, blossom, young
uniform vec3 uTint; uniform vec3 uAutumnA; uniform vec3 uAutumnB; uniform vec3 uWood; uniform vec3 uBark;
uniform vec4 uSeasonT;     // leaf, autumn, blossom, share of young leaves
uniform vec4 uSeasonT2;    // cold (evergreens bronze), new growth, snow load on branches, -
uniform float uTreeCalm;
varying vec2 vCardUv; varying vec4 vFol; varying vec4 vTree; varying vec3 vCol; varying vec3 vWN; varying vec3 vCardN;
#ifdef TREE_BIRCH
varying vec2 vBarkUv;
#endif

// Physics of the wind on a tree (trees.js runs the whole-tree oscillator on the CPU and passes its result in iSway).
//   * whole tree: the top is displaced by iSway, every point by (y/h)^2 of it (the shape of a bending cantilever);
//   * branches: drag is proportional to u|u|, so a branch tip sits branchFlex * h * 0.25 * (u/13)^2 downwind. The wind u is read at
//     three points upwind (0, 1/4 and 1/2 of the branch period away), which is where the gusts are now that will arrive next
//     (Taylor's frozen turbulence); each branch mixes them by its own phase, so the crown ripples instead of moving as one block;
//   * leaves and needles: a small pattern carried downwind with the fine turbulence (uWindOff2), its amplitude growing with the wind.
vec3 treeTransform(inout vec3 lp, inout vec3 ln) {
  float c = iRot.x, s = iRot.y;
  lp.xz = vec2(c * lp.x - s * lp.z, s * lp.x + c * lp.z);
  ln.xz = vec2(c * ln.x - s * ln.z, s * ln.x + c * ln.z);
  float sc = iPos.w, h = uSpA.x * sc;
  lp *= sc;
  float hy = clamp(lp.y / h, 0.0, 1.15);
  vec3 base = iPos.xyz;
  if (uTreeCalm < 0.5) {
    lp.xz += iSway.xy * hy * hy;
    float u = windMean(base.y + 0.7 * h);
    float Tb = 1.0 / clamp(2.2 * sqrt(10.0 / h), 0.9, 3.5);
    vec2 xz = base.xz + lp.xz * 0.35;
    float g0 = gustXZ(xz).x, g = g0;
    #if TREE_TAPS >= 3
      float g1 = gustXZ(xz - uWindDir * (u * Tb * 0.25)).x, g2 = gustXZ(xz - uWindDir * (u * Tb * 0.5)).x;
      g = aFlex.y < 0.5 ? mix(g0, g1, aFlex.y * 2.0) : mix(g1, g2, aFlex.y * 2.0 - 1.0);
    #elif TREE_TAPS >= 2
      g = mix(g0, gustXZ(xz - uWindDir * (u * Tb * 0.5)).x, aFlex.y);
    #endif
    float q = (u + g) / 13.0; q *= q;
    float b = uSpA.z * h * 0.25 * aFlex.x * q;
    lp.xz += uWindDir * b; lp.y -= 0.3 * abs(b);
    float fa = uSpB.x * aFlex.z * min(sqrt(q), 2.2);
    float al = dot(xz, uWindDir) - uWindOff2.x;
    float p1 = uSpB.y * al + dot(lp, vec3(0.37, 0.61, 0.53)) * uSpB.y + aFlex.w * 40.0;
    float p2 = uSpB.z * al + dot(lp, vec3(-0.53, 0.29, 0.71)) * uSpB.z + aFlex.w * 71.0;
    vec3 fd = normalize(vec3(sin(aFlex.w * 91.7), 0.6 * cos(aFlex.w * 57.3), sin(aFlex.w * 33.1 + 1.3)));
    lp += fd * (fa * (0.6 * sin(p1) + 0.4 * sin(p2 + 1.7)));
  }
  return base + lp;
}

// The season, per card: which atlas cell the card shows and what colour it is tinted. The atlas itself never changes.
void treeSeason(out float layer, out vec3 col, out float cover) {
  layer = aFol.x; cover = 1.0; col = uTint;
  float rnd = aFlex.w, tr = iRot.z, tt = iRot.w, tip = aFol.z;
#ifdef TREE_WOOD
  layer = 14.0; col = uBark;
#else
  if (aFol.w > 4.5) { col = uBark; }                                   // bark of a simplified tree
  else if (aFol.w > 3.5) { col = uTint * 0.42; }                        // the dark core inside a conifer crown
  else if (uSpB.w > 0.5 && uSpB.w < 1.5) {                              // conifer: cold bronzes the needles, new growth brightens the tips
    col = uTint * (0.80 + 0.40 * tt) * mix(0.66, 1.10, tip);
    col = mix(col, col * vec3(1.30, 1.02, 0.62) + vec3(0.010, 0.004, 0.0), uSeasonT2.x * (0.35 + 0.65 * tip));
    col = mix(col, col * vec3(1.25, 1.45, 1.0) + vec3(0.006, 0.016, 0.0), uSeasonT2.y * smoothstep(0.35, 1.0, tip) * 0.75);
  } else {                                                              // broadleaf: each card is a leafy spray or a bare twig
    float key = rnd * 0.62 + tr * 0.38;
    float p = smoothstep(key - 0.05, key + 0.05, uSeasonT.x * 1.10 - 0.05);
    float r2 = fract(rnd * 7.31 + tr * 3.17), r3 = fract(rnd * 13.7 + tr * 5.3);
    float pb = uSpB.w > 1.5 ? smoothstep(r3 - 0.08, r3 + 0.08, uSeasonT.z * 1.16 - 0.08) : 0.0;
    float pmax = max(p, pb);
    if (pmax > 0.5) {
      bool young = r2 < uSeasonT.w;
      layer = pb > 0.5 ? uSpC.z : (young ? uSpC.w : uSpC.x);
      cover = abs(pmax * 2.0 - 1.0);
      vec3 green = uTint * (0.78 + 0.44 * tt) * mix(0.70, 1.12, tip);
      float a0 = r2 * 0.7 + tr * 0.3;
      vec3 au = mix(uAutumnA, uAutumnB, fract(rnd * 5.7 + tt * 2.0)) * (0.80 + 0.40 * r3);
      col = mix(green, au, smoothstep(a0, a0 + 0.3, uSeasonT.y * 1.3));
      col = mix(col, vec3(0.20, 0.11, 0.05), uSeasonT.y * (1.0 - smoothstep(0.15, 0.7, uSeasonT.x)) * 0.55);   // drying before they fall
      if (pb > 0.5) col = vec3(0.86, 0.84, 0.80);
      else if (young) col = mix(col, col * vec3(1.30, 1.22, 0.62) + vec3(0.018, 0.026, 0.0), 0.8);
    } else {
      layer = uSpC.y; col = uWood * (0.85 + 0.30 * tt);
    }
  }
#endif
}
`;

const VERT_HOOK = /* glsl */`
{
  vec3 lp = position, ln = normal;
  vec3 wp = treeTransform(lp, ln);
  sWP = vec4(wp, 1.0);
  vCardUv = uv;
#ifdef TREE_BIRCH
  vBarkUv = uv;
#endif
  vTree = vec4(iSway.z, 0.0, 0.0, 0.0);
  float layer; vec3 col; float cover;
  treeSeason(layer, col, cover);
  vFol = vec4(layer, aFol.y, aFol.w, cover);
  vCol = col;
#ifndef TREE_DEPTH
  vWN = ln;
  vNormal = normalize(mat3(viewMatrix) * ln);
  #ifdef TREE_FOLIAGE
    // Snow settles on the sky side of a spray, seen from above. The weather patch reads vWNormal.y as "how much this faces up",
    // so it is encoded here as 2f-1 (the shading normal travels in vWN and vNormal).
    vec3 cn = aCardN; cn.xz = vec2(iRot.x * cn.x - iRot.y * cn.z, iRot.y * cn.x + iRot.x * cn.z);
    vCardN = cn;
    float seeTop = smoothstep(-0.15, 0.15, dot(normalize(cameraPosition - wp), cn));
    float snowF = step(aFol.w, 3.5) * seeTop * (0.55 + 0.45 * smoothstep(0.2, 0.62, cn.y)) * uSeasonT2.z;
    vWNormal = vec3(0.0, 2.0 * snowF - 1.0, 0.0);
  #else
    vCardN = vec3(0.0);
    vWNormal = ln;
  #endif
#endif
}
`;

const IGN = /* glsl */`
float treeIgn(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

const FRAG_PARS = /* glsl */`
uniform sampler2DArray uAtlasC; uniform sampler2DArray uAtlasN;
uniform vec3 uCellAvg[16];
uniform vec4 uSpA; uniform vec4 uSpB; uniform float uSpD;
varying vec2 vCardUv; varying vec4 vFol; varying vec4 vTree; varying vec3 vCol; varying vec3 vWN; varying vec3 vCardN;
float gFolBack = 1.0; vec3 gFolAmb = vec3(1.0);
${IGN}
`;

// After the material's own colour: the atlas cell, the season tint, the dithered LOD fade, the detail normal.
const FRAG_COLOR = /* glsl */`
{
  float card = step(vFol.z, 3.5);
  vec4 tex = texture(uAtlasC, vec3(vCardUv, vFol.x));
  vec3 det = tex.rgb / uCellAvg[int(vFol.x + 0.5)];       // the cell as a neutral detail pattern; the colour comes from the season
  diffuseColor.rgb = vCol * det * (0.46 + 0.54 * vFol.y);  // darker inside the crown
  // tangent frame of the card from screen-space derivatives (no tangent attributes)
  vec3 Nw = normalize(vWN);
  vec3 dp1 = dFdx(vWPos), dp2 = dFdy(vWPos); vec2 du1 = dFdx(vCardUv), du2 = dFdy(vCardUv);
  vec3 dp2perp = cross(dp2, Nw), dp1perp = cross(Nw, dp1);
  vec3 T = dp2perp * du1.x + dp1perp * du2.x, B = dp2perp * du1.y + dp1perp * du2.y;
  float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-14));
  T *= inv; B *= inv;
  vec3 nd = texture(uAtlasN, vec3(vCardUv, vFol.x)).xyz * 2.0 - 1.0;
  sBumpW = (T * nd.x + B * nd.y) * 0.6 * card * (gl_FrontFacing ? 1.0 : -1.0);
  sBaseRough = 0.86;
  // Sky light that reaches a needle or leaf has mostly passed through, or bounced off, other needles and leaves: they absorb
  // red and blue, and the inside of a crown sees little of the open sky. So the sky's own light is cut (most of all deep in the
  // crown, where vFol.y is small) and filtered to green. Without this a conifer in shade turns sky-blue.
  // A conifer's crown is denser than a broadleaf's, so even less open sky reaches the needles and more of what does get in has
  // bounced: its shade side is lifted further (uSpB.w is 1 for conifers) so the crown reads as deep green, not as a black cut-out.
  float conifer = step(0.5, uSpB.w) * step(uSpB.w, 1.5);
  gFolAmb = mix(0.34, 0.72, vFol.y) * vec3(0.78, 1.0, 0.62) * mix(1.0, 1.45, conifer);
}
`;

// A spray or a leaf is lit through its soft, outward normal on both faces (three.js would flip the normal on the back face, and a
// branch seen from below would lose the sun). The underside gets 62 % of the direct light: it sees the sun through the needles.
const FOL_NORMAL = /* glsl */`
normal = normalize(vNormal); gFolBack = gl_FrontFacing ? 1.0 : 0.62;
`;

// Birch and aspen bark: chalk white with dark lenticels (thin horizontal dashes) and scars, drawn in code on top of the scan.
const BARK_HOOK = /* glsl */`
{
  vec2 bu = vBarkUv;
  float lent = smoothstep(0.80, 0.90, vnoise(vec2(bu.x * 5.0, bu.y * 85.0)));
  vec3 vo = voronoi(vec2(bu.x * 1.3, bu.y * 2.4));
  float scar = (1.0 - smoothstep(0.07, 0.12, vo.x)) * step(0.70, vo.z);
  float peel = smoothstep(0.55, 0.75, vnoise(vec2(bu.x * 2.0, bu.y * 9.0) + 7.0));
  diffuseColor.rgb *= (1.0 - 0.55 * lent) * (1.0 - 0.80 * scar) * (1.0 - 0.12 * peel);
}
`;

// Backlight: light that reaches the far side of a needle or leaf is partly transmitted, so a crown seen against the sun glows a little.
const LAMBERT_LINE = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
const LIGHT_PARS = THREE.ShaderChunk.lights_physical_pars_fragment.replace(LAMBERT_LINE,
  LAMBERT_LINE + `
	reflectedLight.directDiffuse += directLight.color * saturate( dot( - geometryNormal, directLight.direction ) ) * BRDF_Lambert( material.diffuseColor * vec3( 1.15, 1.1, 0.55 ) ) * uSpA.w;`);
if (LIGHT_PARS === THREE.ShaderChunk.lights_physical_pars_fragment) console.warn('trees: the translucency patch did not find its line in lights_physical_pars_fragment');

const DEPTH_PARS = /* glsl */`
varying vec2 vCardUv; varying vec4 vFol; varying vec4 vTree;
${IGN}
`;
const DEPTH_ALPHA = /* glsl */`
if (treeIgn(gl_FragCoord.xy) >= vTree.x) discard;
diffuseColor.a = mix(1.0, texture(uAtlasC, vec3(vCardUv, vFol.x)).a * vFol.w, step(vFol.z, 3.5));
if (diffuseColor.a < (vFol.z < 0.5 ? 0.30 : 0.5)) discard;
`;
const DEPTH_FADE = /* glsl */`
if (treeIgn(gl_FragCoord.xy) >= vTree.x) discard;
`;

// surface() and surfaceDepth() set onBeforeCompile; the trees add the translucency (colour pass) or the alpha test (shadow pass).
function patch(mat, foliage, depth) {
  const base = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    if (!depth && foliage) {
      // A crown is a rough, broken surface: its mirror-like reflection of the sky is far weaker than that of a flat waxy leaf, and on
      // dark needles the ordinary 4 % would wash the green out to slate blue.
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', LIGHT_PARS)
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n\tmaterial.specularColor *= uSpD;')
        // light scattered through the crown by the leaves and needles around it: its shaded side is dark green, never black
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n\tirradiance += uAmbSky * 0.42 * vec3(0.75, 1.0, 0.60) + uSunColor * (0.13 * max(uSunDir.y, 0.0));\n\tiblIrradiance *= gFolAmb;\n\treflectedLight.directDiffuse *= gFolBack;');
    }
    if (depth) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + DEPTH_PARS + (foliage ? 'uniform sampler2DArray uAtlasC;\n' : ''))
        .replace('#include <map_fragment>', '#include <map_fragment>\n' + (foliage ? DEPTH_ALPHA : DEPTH_FADE));
    }
  };
  mat.customProgramCacheKey = () => key + (foliage ? '|fol' : '|wood') + (depth ? '|depth' : '');
  return mat;
}

// Trunks and branches (near trees): the bark scan, with the tree wind motion.
export function makeWoodMaterial(id, su) {
  const P = SPECIES[id], birch = P.bark === 'barkBirch', pal = textures.get(P.bark).def.palette;
  const mat = textures.material(P.bark, { snow: 0.8, wet: 0.85, frost: 0.6, color: new THREE.Color(P.barkTint[0] / pal[0], P.barkTint[1] / pal[1], P.barkTint[2] / pal[2]) });
  mat.defines.TREE_TAPS = 3; mat.defines.TREE_WOOD = 1; if (birch) mat.defines.TREE_BIRCH = 1;
  Object.assign(mat.userData.surf, { wind: true, vertexPars: VERT_PARS, vertexHook: VERT_HOOK, uniforms: { ...TREE, ...su }, id: 'tree-wood' + (birch ? '-b' : ''),
    colorHook: birch ? BARK_HOOK : '', fragPars: birch ? 'varying vec2 vBarkUv;' : '' });
  return patch(mat, false, false);
}

// Needles, leaves, twigs (and, for simplified trees, the bark): the atlas array texture, alpha-to-coverage.
export function makeFoliageMaterial(su, taps) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0, side: THREE.DoubleSide, depthFunc: THREE.EqualDepth, depthWrite: false });
  mat.defines.TREE_TAPS = taps; mat.defines.TREE_FOLIAGE = 1;
  surface(mat, { id: 'tree-fol', snow: 1, wet: 0.6, frost: 0.5, wind: true, vertexPars: VERT_PARS, vertexHook: VERT_HOOK, fragPars: FRAG_PARS, colorHook: FRAG_COLOR, normalHook: FOL_NORMAL, softSun: 0.75, uniforms: { ...TREE, ...su } });
  return patch(mat, true, false);
}

// Shadow-pass material with the same motion, the same dithered LOD fade and the same alpha test.
export function makeDepthMaterial(su, foliage, taps) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: foliage ? THREE.DoubleSide : THREE.FrontSide });
  mat.defines = { ...(mat.defines || {}), TREE_TAPS: taps, TREE_DEPTH: 1 };
  if (foliage) mat.defines.TREE_FOLIAGE = 1; else mat.defines.TREE_WOOD = 1;
  surfaceDepth(mat, { wind: true, vertexPars: VERT_PARS, vertexHook: VERT_HOOK, id: 'tree', uniforms: { ...TREE, ...su } });
  return patch(mat, foliage, true);
}

// ---- impostors ---------------------------------------------------------------------------------------------------------
// A far tree is a camera-facing card (turned about the vertical axis only) showing a picture of the species baked from the same
// template, with its normals. Near the camera the card is bent by the CPU oscillator; far away by the quasi-static drag of the
// local wind. The baked normal's upward part tells the weather patch where snow sits.
const IMP_VERT_PARS = /* glsl */`
invariant gl_Position;
attribute vec4 iPos; attribute vec4 iRot; attribute vec4 iSway;
uniform vec4 uImp;          // half width, top, template height, bend (static deflection at 13 m/s as a fraction of height)
uniform float uImpLayer; uniform float uImpKind; uniform float uImpAll;   // uImpAll = 1: the lake's reflection draws every tree as a card, near ones included
uniform sampler2DArray uImpN;
uniform vec4 uSeasonT; uniform vec4 uSeasonT2; uniform vec3 uAutumnA; uniform vec3 uAutumnB;
varying vec2 vImpUv; varying vec4 vImp; varying vec3 vImpR;
`;
const IMP_VERT_HOOK = /* glsl */`
{
  if (iSway.z <= 0.0 && uImpAll < 0.5) {
    sWP = vec4(0.0, 0.0, 0.0, 1.0);          // this tree is drawn as a mesh: its card is collapsed, so nothing is rasterised
  } else {
  float sc = iPos.w, hy = position.y, h = uImp.z * sc;
  vec3 toCam = cameraPosition - iPos.xyz; toCam.y = 0.0; toCam = normalize(toCam);
  vec3 r = vec3(toCam.z, 0.0, -toCam.x);
  vec3 wp = iPos.xyz + r * (position.x * 2.0 * uImp.x * sc) + vec3(0.0, hy * uImp.y * sc, 0.0);
  float u = windMean(iPos.y + 0.7 * h) + gustXZ(iPos.xz).x;
  vec2 qs = uWindDir * (uImp.w * h * u * u / 169.0);
  wp.xz += mix(qs, iSway.xy, iSway.w) * hy * hy;
  sWP = vec4(wp, 1.0);
  vImpUv = vec2(position.x + 0.5, hy);
  vImp = vec4(iSway.z, vec3(1.0)); vImpR = r;
#ifndef TREE_DEPTH
  vNormal = normalize(mat3(viewMatrix) * toCam);
  float ny = textureLod(uImpN, vec3(vImpUv, uImpLayer), 0.0).y * 2.0 - 1.0;
  vWNormal = vec3(0.0, 2.0 * uSeasonT2.z * smoothstep(0.15, 0.7, ny) - 1.0, 0.0);
  float tt = iRot.w, tr = iRot.z;
  vec3 tint;
  if (uImpKind > 0.5) {                 // conifer: the same cold bronze and new growth as the near trees, averaged over the crown
    tint = vec3(0.80 + 0.40 * tt);
    tint *= mix(vec3(1.0), vec3(1.30, 1.02, 0.62), uSeasonT2.x * 0.65);
    tint *= mix(vec3(1.0), vec3(1.25, 1.45, 1.0), uSeasonT2.y * 0.4);
  } else {                              // broadleaf: every tree turns at its own time and to its own hue
    vec3 mid = 0.5 * (uAutumnA + uAutumnB);
    tint = vec3(0.78 + 0.44 * tt);
    tint *= mix(vec3(1.0), mix(uAutumnA, uAutumnB, fract(tt * 2.0 + tr)) / max(mid, vec3(1e-3)), uSeasonT.y * 0.85);
    tint *= mix(vec3(1.0), vec3(1.30, 1.22, 0.62), uSeasonT.w * 0.8 * smoothstep(0.0, 0.5, uSeasonT.x));
  }
  vImp = vec4(iSway.z, tint);
#endif
  }
}
`;
const IMP_FRAG_PARS = /* glsl */`
uniform sampler2DArray uImpC; uniform sampler2DArray uImpN; uniform float uImpLayer;
uniform vec4 uSpA; uniform vec4 uSpB; uniform float uSpD;
varying vec2 vImpUv; varying vec4 vImp; varying vec3 vImpR;
float gFolBack = 1.0; vec3 gFolAmb = vec3(0.36, 0.46, 0.29);      // the same canopy filter as the near foliage, averaged over the crown      // the card is always turned toward the eye, so it is never seen from behind
${IGN}
`;
const IMP_COLOR = /* glsl */`
{
  vec4 tex = texture(uImpC, vec3(vImpUv, uImpLayer));
  diffuseColor.rgb = tex.rgb * vImp.yzw;
  vec3 nd = texture(uImpN, vec3(vImpUv, uImpLayer)).xyz * 2.0 - 1.0;
  sBumpW = (vImpR * nd.x + vec3(0.0, nd.y, 0.0)) * 0.9;
  sBaseRough = 0.88;
  // the same canopy filter as the near foliage, with the same lift for conifers (uSpB.w is 1 for conifers)
  gFolAmb = vec3(0.36, 0.46, 0.29) * mix(1.0, 1.45, step(0.5, uSpB.w) * step(uSpB.w, 1.5));
}
`;

export function makeImpostorMaterial(su, layer, R, top, conifer, all = false) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0, side: THREE.DoubleSide, depthFunc: THREE.EqualDepth, depthWrite: false });
  const u = { ...TREE, ...su, uImp: { value: new THREE.Vector4(R, top, su.uSpA.value.x, su.uSpA.value.y) }, uImpLayer: { value: layer }, uImpKind: { value: conifer ? 1 : 0 }, uImpAll: { value: all ? 1 : 0 },
    uImpC: { value: null }, uImpN: { value: null } };
  surface(mat, { id: 'tree-imp', snow: 1, wet: 0.3, frost: 0.4, wind: true, vertexPars: IMP_VERT_PARS, vertexHook: IMP_VERT_HOOK, fragPars: IMP_FRAG_PARS, colorHook: IMP_COLOR, uniforms: u });
  mat.userData.u = u;
  mat.userData.pre = makeImpostorPrepassMaterial(u);      // the depth-only twin
  return patch(mat, true, false);                       // the same backlight and the same weak reflection as the near foliage
}

// ---- depth pre-pass ------------------------------------------------------------------------------------------------------
// Foliage is thousands of overlapping alpha-tested cards. Shaded naively, every card runs the full material even where it is
// hidden behind another, which is most of the forest. Each foliage mesh therefore has a twin that draws depth only (one texture
// fetch; alpha-to-coverage on the multisampled target, a plain alpha test elsewhere), and the colour pass then runs with an
// EQUAL depth test and no discard, so the driver rejects hidden fragments before the expensive shader starts. The twin and the
// colour pass compute gl_Position from the same expressions and declare it invariant, so their depths are bit-identical.
const PRE_MAIN = (hook) => /* glsl */`
varying vec3 vWPos;
void main() {
  vec3 transformed = position;
  vec4 sWP = vec4(transformed, 1.0);
  sWP = modelMatrix * sWP;
  vec3 sWN = windAt(sWP.xyz);
  ${hook}
  vWPos = sWP.xyz;
  vec4 mvPosition = viewMatrix * sWP;
  gl_Position = projectionMatrix * mvPosition;
}`;
const FOL_PRE_FRAG = /* glsl */`
uniform sampler2DArray uAtlasC;
varying vec2 vCardUv; varying vec4 vFol; varying vec4 vTree; varying vec3 vWPos;
${IGN}
void main() {
  float dist = distance(cameraPosition, vWPos);
  float alpha = texture(uAtlasC, vec3(vCardUv, vFol.x)).a * vFol.w * (1.0 + 1.3 * smoothstep(10.0, 90.0, dist)) * smoothstep(0.45, 1.5, dist);
  alpha = mix(1.0, alpha, step(vFol.z, 3.5));
  float aT = vFol.z < 0.5 ? 0.38 : 0.5;      // needles are thin: a lower cut keeps a minified spray from thinning out to nothing
  alpha = smoothstep(aT, aT + max(fwidth(alpha), 1e-4), alpha) * step(treeIgn(gl_FragCoord.xy), vTree.x);
  if (alpha == 0.0) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
}`;
const IMP_PRE_FRAG = /* glsl */`
uniform sampler2DArray uImpC; uniform float uImpLayer;
varying vec2 vImpUv;
void main() {
  float alpha = texture(uImpC, vec3(vImpUv, uImpLayer)).a;
  alpha = smoothstep(0.5, 0.5 + max(fwidth(alpha), 1e-4), alpha);
  if (alpha == 0.0) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
}`;
export function makeFoliagePrepassMaterial(su, taps) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, ...TREE, ...su }, defines: { TREE_TAPS: taps, TREE_DEPTH: 1, TREE_FOLIAGE: 1 },
    vertexShader: GLSL_WIND + VERT_PARS + PRE_MAIN(VERT_HOOK), fragmentShader: FOL_PRE_FRAG,
    side: THREE.DoubleSide, colorWrite: false, alphaToCoverage: true,
  });
}
export function makeImpostorPrepassMaterial(u) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, ...u }, defines: { TREE_DEPTH: 1 },      // U carries the wind texture: a sampler left out stays on unit 0 and the draw is refused
    vertexShader: GLSL_WIND + IMP_VERT_PARS + PRE_MAIN(IMP_VERT_HOOK), fragmentShader: IMP_PRE_FRAG,
    side: THREE.DoubleSide, colorWrite: false, alphaToCoverage: true,
  });
}

// ---- the impostor bake -------------------------------------------------------------------------------------------------
const BAKE_VERT = /* glsl */`
void main() {
  vec3 lp = position, ln = normal;
  vec3 wp = treeTransform(lp, ln);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  vCardUv = uv; vWN = ln; vCardN = vec3(0.0); vTree = vec4(1.0, 0.0, 0.0, 0.0);
  float layer; vec3 col; float cover;
  treeSeason(layer, col, cover);
  vFol = vec4(layer, aFol.y, aFol.w, cover); vCol = col;
}
`;
const BAKE_FRAG = /* glsl */`
uniform sampler2DArray uAtlasC; uniform vec3 uCellAvg[16]; uniform float uBakeMode;
varying vec2 vCardUv; varying vec4 vFol; varying vec3 vCol; varying vec3 vWN;
void main() {
#ifdef TREE_WOOD
  vec4 tex = textureLod(uAtlasC, vec3(fract(vCardUv * 0.8), vFol.x), 0.0);
  if (uBakeMode < 0.5) gl_FragColor = vec4(vCol * (tex.rgb / uCellAvg[int(vFol.x + 0.5)]) * 0.9, 1.0); else gl_FragColor = vec4(normalize(vWN) * 0.5 + 0.5, 1.0);
#else
  vec4 tex = texture(uAtlasC, vec3(vCardUv, vFol.x));
  if (tex.a * vFol.w < (vFol.z < 0.5 ? 0.30 : 0.5)) discard;
  if (uBakeMode < 0.5) gl_FragColor = vec4(vCol * (tex.rgb / uCellAvg[int(vFol.x + 0.5)]) * (0.46 + 0.54 * vFol.y), 1.0);
  else gl_FragColor = vec4(normalize(vWN) * 0.5 + 0.5, 1.0);
#endif
}
`;
// mode 0: albedo with the crown's ambient occlusion; mode 1: normals in the space of the bake camera (x right, y up, z toward it).
export function makeBakeMaterial(su, wood) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, ...TREE, ...su, uBakeMode: { value: 0 } }, defines: wood ? { TREE_WOOD: 1, TREE_TAPS: 1 } : { TREE_TAPS: 1 },
    vertexShader: GLSL_WIND + VERT_PARS + BAKE_VERT, fragmentShader: BAKE_FRAG, side: THREE.DoubleSide,
  });
}
