// glsl.js — shared GLSL chunks: noise, the wind field, the sky gradient used for both the dome and the fog, and water optics.
export const GLSL_NOISE = /* glsl */`
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec3 hash33(vec3 p3) { p3 = fract(p3 * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; } return s / 0.96875; }
float fbm3(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; } return s / 0.875; }
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y);
  float b = mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y);
  return mix(a, b, f.z);
}
// Voronoi: x = F1, y = F2, z = cell id.
vec3 voronoi(vec2 p) {
  vec2 n = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)); vec2 o = hash22(n + g); vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = hash12(n + g + 0.37); } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
`;

// Snow relief: shared by the ground, the lake ice and every other outdoor surface that carries snow.
// Height in metres above the mean snow surface at ground position p (world x, z). The drifts lie along wd, the prevailing wind.
//   swells  : the broad undulation of the snowfield, 30 m by 17 m and 9 m, up to +-0.23 m (weight w.x)
//   dunes   : 9 m and 3.4 m long along the wind, 3 m and 1.25 m across it, up to +-0.16 m (weight w.y)
//   ripples : sastrugi, sharp crests 0.8 m apart across the wind and 2.4 m long along it, 3.5 cm high (w.z)
//   grain   : 14 cm lumps, +-6 mm (w.w)
// Each scale fades out where it would be smaller than a few pixels (snowLod, from the ground distance one pixel covers).
export const GLSL_SNOW = /* glsl */`
uniform vec2 uDriftDir;
vec4 snowLod(float foot) { return vec4(1.0 - smoothstep(3.0, 11.0, foot), 1.0 - smoothstep(0.45, 1.6, foot), 1.0 - smoothstep(0.09, 0.36, foot), 1.0 - smoothstep(0.016, 0.065, foot)); }
float snowMega(vec2 p, vec2 wd) {
  vec2 q = vec2(dot(p, wd), dot(p, vec2(-wd.y, wd.x)));
  return (vnoise(vec2(q.x / 30.0, q.y / 17.0) + 7.9) - 0.5) * 0.36 + (vnoise(q * 0.11 + 2.3) - 0.5) * 0.10;
}
float snowRelief(vec2 p, vec2 wd, vec3 w) {
  vec2 wc = vec2(-wd.y, wd.x);
  vec2 q = vec2(dot(p, wd), dot(p, wc));
  q.y += (vnoise(q * 0.085 + 1.7) - 0.5) * 5.0;                   // the crest lines wander instead of running dead straight
  float d = (vnoise(vec2(q.x / 9.0, q.y / 3.0) + 3.1) - 0.5) * 0.22 + (vnoise(vec2(q.x / 3.4, q.y / 1.25) + 11.7) - 0.5) * 0.10;
  float r = 1.0 - abs(2.0 * vnoise(vec2(q.x / 2.4, q.y / 0.8) + 5.3) - 1.0);
  return d * w.x + r * r * 0.035 * w.y + (vnoise(p * 7.0) - 0.5) * 0.012 * w.z;
}
float snowHeight(vec2 p, vec2 wd, vec4 w) { return snowMega(p, wd) * w.x + snowRelief(p, wd, w.yzw); }
// Does a drift hide this spot from the sun? Four steps toward the sun across the relief: a crest higher than the ray blocks it.
float snowShade(vec2 p, float h0, vec3 L, vec2 wd, vec4 w) {
  if (L.y < 0.02 || L.y > 0.62) return 1.0;                 // no sun, or a sun too high to be hidden by 16 cm of snow
  vec2 dir = normalize(L.xz + vec2(1e-5, 0.0)); float rise = L.y / max(length(L.xz), 1e-3);
  float s = 0.0;
  for (int i = 1; i <= 4; i++) {
    float t = 0.10 * float(i * i);
    s = max(s, (snowHeight(p + dir * t, wd, w) - h0 - t * rise) / (0.02 + 0.15 * t));
  }
  return 1.0 - 0.85 * clamp(s, 0.0, 1.0);
}
`;

// The wind field. The CPU (wind.js) evaluates exactly the same formulas on the same texture bytes.
export const GLSL_WIND = /* glsl */`
uniform sampler2D uWindTex;
uniform vec2 uWindDir;      // unit vector the wind blows toward (x,z)
uniform float uWindU10;     // mean wind at 10 m, m/s
uniform vec2 uWindOff1;     // advected distance of the large-eddy pattern, m
uniform vec2 uWindOff2;     // advected distance of the fine pattern, m
uniform vec2 uWindSigma;    // (sigma_u, sigma_v) turbulence, m/s
uniform float uWindStar;    // friction velocity u*, m/s
const float WIND_L1 = 256.0;  // period of the large-eddy pattern, m
const float WIND_L2 = 64.0;   // period of the fine pattern, m
// Log law: u(h) = U10 * ln(h/z0) / ln(10/z0), z0 = 0.05 m.
float windMean(float h) { return uWindU10 * log(max(h, 0.05) / 0.05) / 5.298317; }
// Gust fluctuation at (x,z): returns (along-wind, across-wind, vertical) in m/s.
vec3 gustXZ(vec2 xz) {
  vec2 w = uWindDir, c = vec2(-w.y, w.x);
  float al = dot(xz, w), ac = dot(xz, c);
  vec4 g1 = texture(uWindTex, vec2((al - uWindOff1.x) * 0.5, ac - uWindOff1.y) / WIND_L1);   // eddies stretched 2:1 along the wind
  vec4 g2 = texture(uWindTex, vec2(al - uWindOff2.x, ac - uWindOff2.y) / WIND_L2);
  float gu = 0.8660254 * g1.x + 0.5 * g2.x;
  float gv = 0.8660254 * g1.y + 0.5 * g2.y;
  float gw = 1.2 * (g2.x * g1.y - g1.x * g2.y);
  return vec3(gu * uWindSigma.x, gv * uWindSigma.y, gw * uWindStar);
}
vec3 windAt(vec3 p) {
  vec3 g = gustXZ(p.xz); vec2 w = uWindDir, c = vec2(-w.y, w.x);
  float m = windMean(p.y);
  return vec3(w.x * (m + g.x) + c.x * g.y, g.z, w.y * (m + g.x) + c.y * g.y);
}
`;

// Sky gradient + fog. The dome and the fog both call skyGradient(), so distance fades into the real sky colour.
export const GLSL_ATMO = /* glsl */`
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGlow;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uHaze;
vec3 skyGradient(vec3 dir) {
  float y = max(dir.y, 0.0);
  float t = pow(1.0 - y, 4.0);
  vec3 c = mix(uSkyZenith, uSkyHorizon, t);
  float sd = max(dot(dir, uSunDir), 0.0);
  c += uSkyGlow * (0.30 * pow(sd, 5.0) + 0.70 * pow(sd, 48.0)) * (0.35 + 0.65 * t);
  return c;
}
// Exponential fog whose density falls with height (analytic integral along the view ray), coloured by the sky behind it,
// plus forward scattering toward the sun (aerial perspective).
// Returns (fog colour, fog amount 0..1) for a world position seen from the camera.
vec4 atmosphereFog(vec3 wpos, vec3 cam) {
  vec3 v = wpos - cam; float dist = length(v); vec3 dir = v / max(dist, 1e-4);
  float b = uFogFalloff;
  float a = uFogDensity * exp(-b * max(cam.y, 0.0));
  float dy = dir.y * dist;
  float k = b * dy;
  float od = a * dist * (abs(k) > 1e-3 ? (1.0 - exp(-k)) / k : 1.0);
  float f = 1.0 - exp(-od);
  vec3 fd = normalize(vec3(dir.x, max(dir.y, 0.0) * 0.35 + 0.03, dir.z));
  vec3 fogCol = skyGradient(fd);
  float sd = max(dot(dir, uSunDir), 0.0);
  fogCol += uSunColor * (0.012 + 0.05 * uHaze) * pow(sd, 6.0);
  return vec4(fogCol, f);
}
vec3 applyAtmosphere(vec3 col, vec3 wpos, vec3 cam) { vec4 fg = atmosphereFog(wpos, cam); return mix(col, fg.rgb, fg.a); }
`;
