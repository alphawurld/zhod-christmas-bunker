// post.js — HDR post-processing: MSAA scene target, NaN/Inf scrub, sun shafts (GPU Gems 3 ch. 13), gentle bloom,
// tone mapping (AgX / ACES / Neutral), the "AgX punchy" grade, vignette, dither, and depth of field for the macro shot.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';

const VS = `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

function mat(frag, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...extra });
}

// Pass 1: scrub non-finite pixels (a bad pixel must never smear into glowing or black blocks) and gather sun shafts.
// The shafts march from each pixel toward the sun and accumulate open sky seen through the trees.
const SHAFT = `
uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uSunUV; uniform float uStrength;
varying vec2 vUv;
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec3 c = texture2D(tColor, vUv).rgb;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  c = clamp(c, 0.0, 48.0);
  float shaft = 0.0;
  if (uStrength > 0.001) {
    const int N = 32;
    vec2 d = (uSunUV - vUv) * (0.9 / float(N));
    vec2 p = vUv + d * hash12(gl_FragCoord.xy);
    float acc = 0.0, w = 1.0, tw = 0.0;
    for (int i = 0; i < N; i++) {
      float sky = step(0.99995, texture2D(tDepth, clamp(p, 0.001, 0.999)).x);
      acc += sky * w; tw += w; w *= 0.962; p += d;
    }
    shaft = pow(acc / tw, 1.6);
  }
  gl_FragColor = vec4(c, shaft * uStrength);
}
`;

const PREFILTER = `
uniform sampler2D tColor; uniform vec2 uTexel; uniform float uThreshold;
varying vec2 vUv;
vec3 pre(vec2 uv) {
  vec3 c = texture2D(tColor, uv).rgb;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  return c;
}
void main() {
  // 4-tap box with Karis average: no fireflies
  vec3 a = pre(vUv + uTexel * vec2(-1.0, -1.0)), b = pre(vUv + uTexel * vec2(1.0, -1.0)), c = pre(vUv + uTexel * vec2(-1.0, 1.0)), d = pre(vUv + uTexel * vec2(1.0, 1.0));
  float wa = 1.0 / (1.0 + max(a.r, max(a.g, a.b))), wb = 1.0 / (1.0 + max(b.r, max(b.g, b.b))), wc = 1.0 / (1.0 + max(c.r, max(c.g, c.b))), wd = 1.0 / (1.0 + max(d.r, max(d.g, d.b)));
  vec3 col = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  float br = max(col.r, max(col.g, col.b));
  float soft = clamp(br - uThreshold + 0.5, 0.0, 1.0); soft = soft * soft * 0.5;
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  gl_FragColor = vec4(col * contrib, 1.0);
}
`;

const DOWN = `
uniform sampler2D tColor; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec2 t = uTexel;
  vec3 A = texture2D(tColor, vUv + t * vec2(-2.0, 2.0)).rgb, B = texture2D(tColor, vUv + t * vec2(0.0, 2.0)).rgb, C = texture2D(tColor, vUv + t * vec2(2.0, 2.0)).rgb;
  vec3 D = texture2D(tColor, vUv + t * vec2(-2.0, 0.0)).rgb, E = texture2D(tColor, vUv).rgb, F = texture2D(tColor, vUv + t * vec2(2.0, 0.0)).rgb;
  vec3 Gg = texture2D(tColor, vUv + t * vec2(-2.0, -2.0)).rgb, H = texture2D(tColor, vUv + t * vec2(0.0, -2.0)).rgb, I = texture2D(tColor, vUv + t * vec2(2.0, -2.0)).rgb;
  vec3 J = texture2D(tColor, vUv + t * vec2(-1.0, 1.0)).rgb, K = texture2D(tColor, vUv + t * vec2(1.0, 1.0)).rgb, L = texture2D(tColor, vUv + t * vec2(-1.0, -1.0)).rgb, M = texture2D(tColor, vUv + t * vec2(1.0, -1.0)).rgb;
  vec3 col = E * 0.125 + (A + C + Gg + I) * 0.03125 + (B + D + F + H) * 0.0625 + (J + K + L + M) * 0.125;
  gl_FragColor = vec4(col, 1.0);
}
`;

const UP = `
uniform sampler2D tColor; uniform vec2 uTexel; uniform float uGain; varying vec2 vUv;
void main() {
  vec2 t = uTexel;
  vec3 col = texture2D(tColor, vUv).rgb * 4.0;
  col += (texture2D(tColor, vUv + vec2(t.x, 0.0)).rgb + texture2D(tColor, vUv - vec2(t.x, 0.0)).rgb + texture2D(tColor, vUv + vec2(0.0, t.y)).rgb + texture2D(tColor, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  col += texture2D(tColor, vUv + t).rgb + texture2D(tColor, vUv - t).rgb + texture2D(tColor, vUv + vec2(t.x, -t.y)).rgb + texture2D(tColor, vUv + vec2(-t.x, t.y)).rgb;
  gl_FragColor = vec4(col / 16.0 * uGain, 1.0);
}
`;

// Depth of field (only for the macro leaf shot): gather blur with a circle of confusion from the depth buffer.
const DOF = `
uniform sampler2D tColor; uniform sampler2D tDepth; uniform float uFocus; uniform float uAperture; uniform float uNear; uniform float uFar; uniform vec2 uTexel;
varying vec2 vUv;
float viewZ(float d) { return (uNear * uFar) / ((uFar - uNear) * d - uFar); }
void main() {
  vec4 c0 = texture2D(tColor, vUv);
  float z = -viewZ(texture2D(tDepth, vUv).x);
  float coc = clamp(abs(z - uFocus) / max(z, 0.05) * uAperture, 0.0, 1.0);
  vec3 acc = c0.rgb; float w = 1.0;
  if (coc > 0.02) {
    const float GA = 2.39996323;
    for (int i = 1; i <= 28; i++) {
      float fi = float(i); float r = sqrt(fi / 28.0) * coc * 14.0; float a = fi * GA;
      vec2 o = vec2(cos(a), sin(a)) * r * uTexel;
      vec4 s = texture2D(tColor, vUv + o);
      float zs = -viewZ(texture2D(tDepth, vUv + o).x);
      float cs = clamp(abs(zs - uFocus) / max(zs, 0.05) * uAperture, 0.0, 1.0);
      float ww = (zs < z ? clamp(cs / max(coc, 1e-3), 0.0, 1.0) : 1.0);
      acc += s.rgb * ww; w += ww;
    }
  }
  gl_FragColor = vec4(acc / w, c0.a);
}
`;

const FINAL = `
uniform sampler2D tScene; uniform sampler2D tBloom; uniform float uExposure; uniform float uBloom; uniform vec3 uShaftColor; uniform float uSat;
uniform float uVignette; uniform float uGrade; uniform float uFrame; uniform vec2 uRes; uniform float uFade; uniform float uHi;
varying vec2 vUv;
#include <tonemapping_pars_fragment>
// Highlight expansion (daylight outdoors only, see uHi). AgX has a very long shoulder: sunlit snow, three stops over mid grey,
// lands near 62 % where a photograph puts it at 85 to 95 %. Above the knee the luminance is stretched toward white along a
// curve whose slope is 1 at the knee and 0 at white, so the mid-tones and the shadows do not move and nothing clips. The
// colour ratios are kept; a colour that would leave the gamut is scaled back onto it instead of clipping. The top is held at
// HI_CAP, not at 1: the grade that follows pushes the brightest snow over white otherwise. The split tone lifts the blue of
// white by up to 6 %, the S-curve adds 2 % more and the dither one 8-bit step, so a pixel held at 0.90 ends at 243 to 249
// (lookdev verify05, v_x08: 0.44 % of the frame clipped at a cap of 1, 0.38 % at 0.93, in the snow on the conifers and on the shore).
const float HI_Y0 = 0.14;
const float HI_K = 10.0;
const float HI_CAP = 0.90;
const float HI_SAT0 = 0.12, HI_SAT1 = 0.40;
vec3 hiExpand(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (uHi <= 0.0 || l <= HI_Y0) return c;
  // only what is nearly neutral is stretched: snow, cloud, haze. A sunlit log wall or a blue sky keeps its colour, and with it the
  // headroom that keeps its brightest channel inside the gamut (lookdev/tmp/sweep4.py: 0.5 % of the lake frame clipped without this).
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float amt = uHi * (1.0 - smoothstep(HI_SAT0, HI_SAT1, (mx - mn) / max(mx, 1e-4)));
  if (amt <= 0.0) return c;
  float u = clamp((l - HI_Y0) / (1.0 - HI_Y0), 0.0, 1.0);
  float g = HI_Y0 + (1.0 - HI_Y0) * (1.0 - pow(1.0 - u, HI_K) * (1.0 + (HI_K - 1.0) * u));
  vec3 o = c * mix(1.0, g / l, amt);
  float m = max(o.r, max(o.g, o.b));
  return m > HI_CAP ? o * (HI_CAP / m) : o;
}
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main() {
  vec4 s = texture2D(tScene, vUv);
  vec3 c = s.rgb;
  c += uShaftColor * s.a;
  c += texture2D(tBloom, vUv).rgb * uBloom;
  c *= uExposure;
#if TONEMAP == 1
  c = ACESFilmicToneMapping(c);
#elif TONEMAP == 2
  c = NeutralToneMapping(c);
#else
  c = AgXToneMapping(c);
  c = hiExpand(c);
#endif
  // "AgX punchy" grade: saturation back, cool shadows, warm highlights, a soft S-curve
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c *= mix(vec3(0.95, 0.985, 1.07), vec3(1.045, 1.0, 0.945), smoothstep(0.02, 0.65, l) * (1.0 - smoothstep(0.72, 0.98, l)));      // the warm tint fades out in the highlights: no clipped reds
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.32 * uGrade);
  // vignette
  vec2 q = vUv - 0.5; q.x *= min(1.0, uRes.x / uRes.y * 0.62);
  c *= 1.0 - uVignette * smoothstep(0.18, 0.95, dot(q, q) * 1.9);
  c *= uFade;
  c = toSRGB(c);
  // triangular dither: no banding in the sky or the fog
  float n = hash12(gl_FragCoord.xy + uFrame * 17.0) + hash12(gl_FragCoord.xy * 1.31 + uFrame * 7.0) - 1.0;
  c += n / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

export const post = {
  rtScene: null, rtShaft: null, rtDof: null, mips: [], quad: null,
  mShaft: null, mPre: null, mDown: null, mUp: null, mDof: null, mFinal: null,
  dof: 0, focus: 1, aperture: 0, fade: 1, bloom: 0.055, shaftBoost: 1,
  sunUV: new THREE.Vector2(),

  init(renderer) {
    this.renderer = renderer;
    this.quad = new THREE.Mesh(tri, null); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.mShaft = mat(SHAFT, { tColor: { value: null }, tDepth: { value: null }, uSunUV: { value: this.sunUV }, uStrength: { value: 0 } });
    this.mPre = mat(PREFILTER, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.15 } });
    this.mDown = mat(DOWN, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mUp = mat(UP, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mDof = mat(DOF, { tColor: { value: null }, tDepth: { value: null }, uFocus: { value: 1 }, uAperture: { value: 0 }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uTexel: { value: new THREE.Vector2() } });
    const tm = this.tm = Q.tm === 'aces' ? 1 : Q.tm === 'neutral' ? 2 : 0;
    this.sat = tm === 0 ? 1.24 : tm === 1 ? 1.06 : 1.0;
    this.mFinal = mat(FINAL, { tScene: { value: null }, tBloom: { value: null }, uExposure: { value: 1 }, uBloom: { value: this.bloom }, uShaftColor: { value: new THREE.Color(0, 0, 0) },
      uSat: { value: this.sat }, uVignette: { value: 0.34 }, uGrade: { value: tm === 0 ? 1 : 0.5 }, uFrame: { value: 0 }, uHi: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uFade: { value: 1 } },
      { defines: { TONEMAP: tm } });
    this.setSize(G.width, G.height);
  },

  setSize(w, h) {
    w = Math.max(2, Math.floor(w)); h = Math.max(2, Math.floor(h));
    if (this.rtScene && this.rtScene.width === w && this.rtScene.height === h) return;
    for (const rt of [this.rtScene, this.rtShaft, this.rtDof, ...this.mips]) if (rt) rt.dispose();
    const depth = new THREE.DepthTexture(w, h); depth.type = THREE.UnsignedIntType; depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: Q.low ? 0 : 4, depthTexture: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const half = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.rtShaft = new THREE.WebGLRenderTarget(w, h, half);
    this.rtDof = new THREE.WebGLRenderTarget(w, h, half);
    this.mips = [];
    let mw = w, mh = h;
    for (let i = 0; i < 6; i++) { mw = Math.max(2, mw >> 1); mh = Math.max(2, mh >> 1); this.mips.push(new THREE.WebGLRenderTarget(mw, mh, half)); }
    this.w = w; this.h = h;
  },

  _pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, quadCam);
  },

  render(scene, camera) {
    const r = this.renderer;
    // 1. scene -> HDR target (MSAA resolved on unbind)
    r.setRenderTarget(this.rtScene); r.clear(); r.render(scene, camera);
    // 2. scrub + sun shafts
    const s = G.sky;
    let strength = 0;
    const sun = s.sunDir;
    if (sun.y > -0.03) {
      const v = this._v || (this._v = new THREE.Vector3());
      v.copy(sun).multiplyScalar(1000).add(camera.position).project(camera);
      const front = v.z < 1 && (camera.getWorldDirection(this._d || (this._d = new THREE.Vector3())).dot(sun) > 0.05);
      if (front) {
        this.sunUV.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
        const el = s.elev, c = G.climate;
        // strongest at golden hour and in hazy, humid or misty air; invisible at clear midday
        const golden = 1 - Math.min(1, Math.max(0, (el - 8) / 22));
        strength = Math.min(1, Math.max(0, (el + 2) / 5)) * (0.12 + 0.88 * golden) * (0.25 + 0.75 * U.uHaze.value) * (1 - 0.75 * c.cloud) * this.shaftBoost;
        const off = Math.max(Math.abs(v.x), Math.abs(v.y));
        strength *= 1 - Math.min(1, Math.max(0, (off - 1.0) / 0.9));
      }
    }
    const u = this.mShaft.uniforms;
    u.tColor.value = this.rtScene.texture; u.tDepth.value = this.rtScene.depthTexture; u.uStrength.value = strength;
    this._pass(this.mShaft, this.rtShaft);
    let sceneTex = this.rtShaft.texture;
    // 3. depth of field (macro only)
    if (this.dof > 0.01) {
      const d = this.mDof.uniforms;
      d.tColor.value = this.rtShaft.texture; d.tDepth.value = this.rtScene.depthTexture; d.uFocus.value = this.focus; d.uAperture.value = this.aperture * this.dof;
      d.uNear.value = camera.near; d.uFar.value = camera.far; d.uTexel.value.set(1 / this.w, 1 / this.h);
      this._pass(this.mDof, this.rtDof);
      sceneTex = this.rtDof.texture;
    }
    // 4. bloom: prefilter -> downsample chain -> tent upsample accumulated
    const m = this.mips;
    this.mPre.uniforms.tColor.value = sceneTex; this.mPre.uniforms.uTexel.value.set(0.5 / this.w, 0.5 / this.h);
    this._pass(this.mPre, m[0]);
    for (let i = 1; i < m.length; i++) { this.mDown.uniforms.tColor.value = m[i - 1].texture; this.mDown.uniforms.uTexel.value.set(1 / m[i - 1].width, 1 / m[i - 1].height); this._pass(this.mDown, m[i]); }
    r.autoClear = false;
    for (let i = m.length - 1; i > 0; i--) { this.mUp.uniforms.tColor.value = m[i].texture; this.mUp.uniforms.uTexel.value.set(1 / m[i].width, 1 / m[i].height); this._pass(this.mUp, m[i - 1]); }
    r.autoClear = true;
    // 5. composite, tone map, grade
    const f = this.mFinal.uniforms;
    f.tScene.value = sceneTex; f.tBloom.value = m[0].texture; f.uBloom.value = this.bloom / m.length * 1.0;
    const lamp = U.uIndoor.value * Math.min(1, s.night * 1.5);      // indoors at night the eye adapts to lamplight: drop the night boost ...
    f.uExposure.value = s.exposure * (1 - 0.36 * lamp);
    // ... and the punchy saturation with it (firelight is orange enough). Under a heavy overcast the light itself is grey, so the
    // grade gives back a little of the colour it took away.
    f.uSat.value = this.sat * (1 - 0.2 * lamp) * (1 + 0.22 * G.climate.cloud * (1 - s.night));
    // the highlight expansion: daylight outdoors (see hiExpand). Indoors the pools of lamplight are the brightest thing in the
    // frame and stay below white; at night the moonlit snow sits in the mid-tones and the windows are the highlights.
    const hd = Math.min(1, Math.max(0, (s.elev + 1) / 6));      // 0 below -1 degree, 1 from 5 degrees
    f.uHi.value = this.tm === 0 ? (1 - U.uIndoor.value) * hd * hd * (3 - 2 * hd) : 0;
    f.uShaftColor.value.setRGB(U.uSunColor.value.x, U.uSunColor.value.y, U.uSunColor.value.z).multiplyScalar(0.22 * strength);
    f.uFrame.value = G.frame % 64; f.uRes.value.set(this.w, this.h); f.uFade.value = this.fade;
    this._pass(this.mFinal, null);
  },
};
