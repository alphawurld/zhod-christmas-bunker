// sky.js — the sun and moon paths, the lighting table keyed to sun elevation, the sky dome, fog colour and the environment map.
import * as THREE from 'three';
import { G, U, Q, INDOOR_GAIN } from './globals.js';
import { GLSL_NOISE, GLSL_ATMO } from './glsl.js';
import { clamp, sat, lerp, smoothstep, table, TAU, DEG, damp } from './util.js';

const LAT = 45 * DEG;
// Lighting table: elevation (deg), sun RGB, sun intensity, hemisphere sky RGB, hemisphere ground RGB, hemisphere intensity, exposure, fog density.
// Daytime ambient comes from the environment map (the real sky); the hemisphere light is the fill that takes over as the sky darkens.
const LIGHT_TABLE = [
  [-90, 0.55, 0.65, 0.95, 0.0, 0.10, 0.13, 0.24, 0.03, 0.03, 0.04, 0.50, 1.90, 0.0006],
  [-12, 0.55, 0.65, 0.95, 0.0, 0.12, 0.15, 0.28, 0.03, 0.03, 0.05, 0.50, 1.85, 0.0006],
  [ -6, 0.90, 0.40, 0.30, 0.0, 0.22, 0.24, 0.42, 0.05, 0.05, 0.07, 0.45, 1.60, 0.0008],
  [ -2, 1.00, 0.35, 0.12, 0.0, 0.45, 0.36, 0.42, 0.08, 0.06, 0.06, 0.36, 1.35, 0.0010],
  [  2, 1.00, 0.45, 0.18, 1.4, 0.55, 0.48, 0.50, 0.12, 0.09, 0.07, 0.22, 1.15, 0.0011],
  [  6, 1.00, 0.60, 0.32, 2.4, 0.55, 0.56, 0.64, 0.13, 0.11, 0.08, 0.14, 1.05, 0.0010],
  [ 12, 1.00, 0.76, 0.52, 2.9, 0.55, 0.62, 0.76, 0.14, 0.12, 0.09, 0.10, 1.00, 0.0009],
  [ 25, 1.00, 0.90, 0.78, 3.1, 0.55, 0.66, 0.86, 0.15, 0.13, 0.10, 0.07, 0.96, 0.0008],
  [ 90, 1.00, 0.96, 0.90, 3.2, 0.55, 0.68, 0.90, 0.15, 0.13, 0.10, 0.05, 0.95, 0.0007],
];
// The fill (sky light and hemisphere light) in clear weather, keyed to sun elevation: the share of the daylight that comes
// from the sky. With the sun low the sky fills the shadows far more than at noon: on level snow at a 21 degree sun the cast
// shadows measured 1.4 stops (lookdev probe 03, x07) where the look asks for 2 to 3. The fill is scaled down toward a low sun
// (the visible sky itself does not change) and back to 1 under cloud, where the sky is the light.
const FILL_TABLE = [
  [ -6, 1.00], [ 2, 0.78], [ 6, 0.48], [12, 0.31], [25, 0.35], [40, 0.66], [55, 1.00], [90, 1.00],
];
// Sky dome colours (scene-linear radiance) keyed to sun elevation: zenith, horizon, warm glow toward the sun.
const SKY_TABLE = [
  [-90, 0.006, 0.010, 0.024, 0.014, 0.020, 0.042, 0.000, 0.000, 0.000],
  [-12, 0.008, 0.013, 0.032, 0.020, 0.028, 0.060, 0.020, 0.010, 0.010],
  [ -6, 0.020, 0.034, 0.085, 0.060, 0.070, 0.125, 0.300, 0.100, 0.040],
  [ -2, 0.045, 0.078, 0.180, 0.250, 0.185, 0.175, 0.900, 0.350, 0.120],
  [  2, 0.066, 0.115, 0.260, 0.400, 0.280, 0.200, 1.200, 0.550, 0.180],
  [  6, 0.062, 0.125, 0.280, 0.310, 0.300, 0.290, 0.900, 0.550, 0.250],
  [ 12, 0.052, 0.125, 0.295, 0.235, 0.285, 0.350, 0.500, 0.400, 0.280],
  [ 25, 0.043, 0.115, 0.305, 0.195, 0.265, 0.365, 0.250, 0.220, 0.180],
  [ 90, 0.038, 0.110, 0.310, 0.175, 0.255, 0.375, 0.150, 0.140, 0.120],
];
const _l = new Array(11), _s = new Array(9), _f = new Array(1);

export const sky = {
  sunDir: new THREE.Vector3(0, 1, 0), moonDir: new THREE.Vector3(0, 1, 0), lightDir: new THREE.Vector3(0, 1, 0),
  elev: 0, moonElev: 0, moonPhase: 0.5, dayLength: 9, decl: 0,
  sunColor: new THREE.Color(), sunI: 0, exposure: 1, fog: 0.001,
  light: null, hemi: null, dome: null, envRT: null, pmrem: null, envScene: null,
  cloudOff: new THREE.Vector2(3.1, 7.7), lastEnvKey: -999, lastEnvT: -99,
  night: 0,

  init(renderer, scene) {
    this.renderer = renderer; this.scene = scene;
    this.light = new THREE.DirectionalLight(0xffffff, 1);
    this.light.castShadow = true;
    const sh = this.light.shadow;
    sh.mapSize.set(Q.low ? 1024 : 2048, Q.low ? 1024 : 2048);
    sh.camera.left = -42; sh.camera.right = 42; sh.camera.top = 42; sh.camera.bottom = -42; sh.camera.near = 20; sh.camera.far = 420;
    sh.bias = -0.00035; sh.normalBias = 0.045; sh.radius = 2.2;
    this.light.target.position.set(0, 3, 8);
    scene.add(this.light); scene.add(this.light.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.1);
    scene.add(this.hemi);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...U, uEnvPass: { value: 0 }, uCloudOff: { value: this.cloudOff },
        uCloudLit: { value: new THREE.Color(1, 1, 1) }, uCloudDark: { value: new THREE.Color(0.3, 0.3, 0.35) }, uNight: { value: 0 }, uMoonPhase: { value: 0.5 },
        uSunDisc: { value: new THREE.Color(1, 1, 1) }, uFlash: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() { vDir = position; vec4 p = projectionMatrix * viewMatrix * vec4(position * 3000.0 + cameraPosition, 1.0); gl_Position = p.xyww; }
      `,
      fragmentShader: `
        precision highp float;
        varying vec3 vDir;
        uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform float uEnvPass; uniform vec2 uCloudOff;
        uniform vec3 uCloudLit; uniform vec3 uCloudDark; uniform float uNight; uniform float uMoonPhase; uniform vec3 uSunDisc; uniform float uFlash;
        uniform float uCloud; uniform float uTime;
        ${GLSL_NOISE}
        ${GLSL_ATMO}
        void main() {
          vec3 dir = normalize(vDir);
          vec3 col = skyGradient(dir);
          float up = dir.y;
          float sd = dot(dir, uSunDir);
          // stars (night only), behind everything
          if (uNight > 0.01 && uEnvPass < 0.5) {
            vec3 p = dir * 190.0; vec3 c = floor(p); vec3 f = fract(p) - 0.5;
            vec3 h = hash33(c);
            float s = smoothstep(0.11, 0.0, length(f - (h - 0.5) * 0.55)) * step(0.9, h.x);
            col += vec3(0.75, 0.82, 1.0) * s * (0.25 + 2.6 * pow(h.y, 9.0)) * uNight * smoothstep(0.02, 0.25, up);
            // the Milky Way: a faint band of unresolved stars
            vec3 mw = normalize(vec3(0.45, 0.35, -0.82));
            float band = exp(-pow(dot(dir, mw) * 3.4, 2.0));
            col += vec3(0.030, 0.034, 0.050) * band * (0.35 + 0.9 * fbm(dir.xz * 7.0 + dir.y * 3.0)) * uNight;
          }
          // moon with its phase (lit by the real sun direction)
          float md = dot(dir, uMoonDir);
          if (md > 0.9990 && uEnvPass < 0.5) {
            vec3 t = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0))), b = cross(uMoonDir, t);
            vec2 q = vec2(dot(dir, t), dot(dir, b)) / 0.024;
            float r = length(q);
            vec3 n = normalize(q.x * t + q.y * b + uMoonDir * sqrt(max(0.0, 1.0 - r * r)));
            float lit = smoothstep(-0.02, 0.12, dot(n, uSunDir));
            float disc = smoothstep(1.0, 0.9, r) * (0.8 + 0.2 * fbm3(q * 3.0 + 4.0));
            col = mix(col, uMoonColor * (0.05 + 0.95 * lit) * 2.4, disc);
          }
          col += uMoonColor * 0.03 * pow(max(md, 0.0), 300.0);
          // sun disc
          if (uEnvPass < 0.5) col += uSunDisc * smoothstep(0.99985, 0.99996, sd);
          // clouds: a fbm layer on a plane aloft, drifting with the wind aloft
          float cover = uCloud;
          if (up > -0.02 && cover > 0.01) {
            vec2 uv = dir.xz / (max(up, 0.0) + 0.12);
            vec2 p = uv * 1.15 + uCloudOff;
            float n = fbm(p) * 0.72 + fbm3(p * 2.7 + 3.1) * 0.28;
            float lo = 1.0 - cover * 1.08;
            float d = smoothstep(lo, lo + 0.34, n);
            float thick = smoothstep(lo + 0.1, lo + 0.62, n);
            vec3 cc = mix(uCloudLit, uCloudDark, thick * thick);
            cc += uSunColor * 0.11 * pow(max(sd, 0.0), 10.0) * (1.0 - thick);           // silver lining toward the sun
            cc += uSunColor * 0.03 * pow(max(sd, 0.0), 2.0) * (1.0 - thick);
            float fade = smoothstep(0.0, 0.16, up);
            col = mix(col, cc, d * fade * 0.97);
          }
          // milky haze along the horizon
          col = mix(col, uSkyHorizon * (1.0 + 0.25 * uHaze), uHaze * 0.55 * exp(-max(up, 0.0) * 9.0));
          if (up < 0.0) col = mix(col, uSkyHorizon * 0.82, smoothstep(0.0, -0.12, up));
          col += vec3(0.55, 0.62, 0.9) * uFlash * 0.5;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
    this.dome.frustumCulled = false; this.dome.renderOrder = -1000;
    scene.add(this.dome);
    // The environment scene: the same dome without sun/moon discs and with frozen clouds (so it only changes with the light).
    this.envScene = new THREE.Scene();
    const envMat = mat.clone(); envMat.uniforms = { ...mat.uniforms, uEnvPass: { value: 1 }, uCloudOff: { value: new THREE.Vector2(3.1, 7.7) } };
    const envDome = new THREE.Mesh(this.dome.geometry, envMat); envDome.frustumCulled = false;
    this.envScene.add(envDome);
    this.envMat = envMat;
  },

  // Sun position from day of year and hour: real declination, latitude 45 N, solar time.
  //   declination  delta = -23.44 deg * cos(2 pi (d + 10) / 365)        (solstices at d ~ 172 and d ~ 355)
  //   hour angle   H = 15 deg * (hour - 12)
  //   sin(elev) = sin(phi) sin(delta) + cos(phi) cos(delta) cos(H)
  // World axes: +x east, +y up, +z south.
  sunAt(day, hour, out) {
    const decl = -23.44 * DEG * Math.cos(TAU * (day + 10) / 365);
    const H = 15 * DEG * (hour - 12);
    const sp = Math.sin(LAT), cp = Math.cos(LAT), sd = Math.sin(decl), cd = Math.cos(decl);
    out.set(-cd * Math.sin(H), sp * sd + cp * cd * Math.cos(H), sp * cd * Math.cos(H) - cp * sd).normalize();
    return decl;
  },

  update(dt) {
    const c = G.climate;
    const decl = this.sunAt(c.day, c.hour, this.sunDir);
    this.decl = decl;
    this.elev = Math.asin(clamp(this.sunDir.y, -1, 1)) / DEG;
    this.dayLength = 2 * Math.acos(clamp(-Math.tan(LAT) * Math.tan(decl), -1, 1)) / (15 * DEG);
    // Moon: phase from the day (synodic month 29.53 d); full moon rides opposite the sun.
    const ph = ((c.day + 11) / 29.53) % 1; this.moonPhase = ph;
    const Hm = 15 * DEG * (c.hour - 12) - TAU * ph, dm = -decl * 0.8;
    this.moonDir.set(-Math.cos(dm) * Math.sin(Hm), Math.sin(LAT) * Math.sin(dm) + Math.cos(LAT) * Math.cos(dm) * Math.cos(Hm), Math.sin(LAT) * Math.cos(dm) * Math.cos(Hm) - Math.cos(LAT) * Math.sin(dm)).normalize();
    this.moonElev = Math.asin(clamp(this.moonDir.y, -1, 1)) / DEG;
    const illum = (1 - Math.cos(TAU * ph)) / 2;

    // --- lighting table keyed to sun elevation
    table(LIGHT_TABLE, this.elev, _l);
    table(SKY_TABLE, this.elev, _s);
    const cloud = c.cloud;
    const night = smoothstep(-2, -9, this.elev);
    this.night = night;
    // clouds: grey, softer, more even ambient; the sun dims
    const sunDim = 1 - 0.9 * Math.pow(cloud, 1.3);
    this.sunColor.setRGB(_l[0], _l[1], _l[2]); this.sunI = _l[3];
    let lr = _l[0], lg = _l[1], lb = _l[2], li = _l[3] * sunDim;
    // moonlight takes over when the sun is down
    const moonI = 0.20 * smoothstep(-1, 12, this.moonElev) * (0.25 + 0.75 * illum) * (1 - 0.85 * cloud);
    const useMoon = this.elev < -4 && moonI > 0.002;
    if (useMoon) { lr = 0.55; lg = 0.65; lb = 0.95; li = moonI; this.lightDir.copy(this.moonDir); }
    else this.lightDir.copy(this.sunDir);
    if (this.lightDir.y < 0.03) { this.lightDir.y = 0.03; this.lightDir.normalize(); }
    this.light.color.setRGB(lr, lg, lb); this.light.intensity = li;
    this.light.position.copy(this.light.target.position).addScaledVector(this.lightDir, 200);
    // hemisphere fill (table values), pushed toward grey under cloud
    const lum = 0.2126 * _l[4] + 0.7152 * _l[5] + 0.0722 * _l[6];
    const g = cloud * 0.8;
    const hr = lerp(_l[4], lum * 1.05, g), hg = lerp(_l[5], lum * 1.08, g), hb = lerp(_l[6], lum * 1.15, g);
    // the fill: see FILL_TABLE. It scales the hemisphere light, the environment map's light and the ambient uniform the custom
    // shaders read, so every surface's sky light drops together.
    const fillK = lerp(table(FILL_TABLE, this.elev, _f)[0], 1, Math.pow(cloud, 0.7));
    this.fillK = fillK;
    this.scene.environmentIntensity = fillK;
    this.hemi.color.setRGB(hr, hg, hb); this.hemi.groundColor.setRGB(_l[7], _l[8], _l[9]); this.hemi.intensity = _l[10] * fillK;
    // sky colours; overcast turns the dome grey and darker in a storm
    const storm = smoothstep(0.85, 1.0, cloud) * smoothstep(4, 9, c.wind);
    const grey = (0.2126 * _s[0] + 0.7152 * _s[1] + 0.0722 * _s[2]) * 1.0;
    const cg = Math.pow(cloud, 1.4) * 0.92;
    // an overcast sky is brightest overhead and darkest at the horizon (about three to one), the other way round from a clear one:
    // a grey horizon under a brighter zenith is what makes rain look like rain instead of a washed-out day
    const zr = lerp(_s[0], grey * 1.40 + 0.012, cg), zg = lerp(_s[1], grey * 1.46 + 0.014, cg), zb = lerp(_s[2], grey * 1.58 + 0.018, cg);
    const hLum = 0.2126 * _s[3] + 0.7152 * _s[4] + 0.0722 * _s[5];
    const hr2 = lerp(_s[3], lerp(hLum * 0.92, grey * 0.74, 0.8) + 0.01, cg), hg2 = lerp(_s[4], lerp(hLum * 0.96, grey * 0.78, 0.8) + 0.012, cg), hb2 = lerp(_s[5], lerp(hLum * 1.02, grey * 0.86, 0.8) + 0.015, cg);
    const dim = 1 - 0.45 * storm;
    U.uSkyZenith.value.set(zr * dim, zg * dim, zb * dim); U.uSkyHorizon.value.set(hr2 * dim, hg2 * dim, hb2 * dim);
    U.uSkyGlow.value.set(_s[6] * (1 - 0.8 * cg) * dim, _s[7] * (1 - 0.8 * cg) * dim, _s[8] * (1 - 0.8 * cg) * dim);
    // night: moonlight lifts the dome a little so the night sky is blue-grey, never black
    const ml = moonI * 0.9;
    U.uSkyZenith.value.x += 0.010 * ml * 0.55; U.uSkyZenith.value.y += 0.010 * ml * 0.65; U.uSkyZenith.value.z += 0.010 * ml * 0.95;
    U.uSkyHorizon.value.x += 0.016 * ml * 0.55; U.uSkyHorizon.value.y += 0.016 * ml * 0.65; U.uSkyHorizon.value.z += 0.016 * ml * 0.95;
    // cloud colours: sunlit tops, darker bases; night clouds are dark blue-grey
    const du = this.dome.material.uniforms;
    const sunUp = smoothstep(-4, 6, this.elev);
    const lit = 0.16 + 0.5 * sunUp * (1 - 0.6 * storm) + 0.25 * (1 - sunUp) * night;
    du.uCloudLit.value.setRGB(lit * (0.9 + 0.25 * _l[0] * sunUp), lit * (0.92 + 0.2 * _l[1] * sunUp), lit * (1.0 + 0.15 * _l[2] * sunUp) + 0.02 * night);
    const dk = 0.05 + 0.2 * sunUp * (1 - 0.7 * storm) + 0.03 * night;
    du.uCloudDark.value.setRGB(dk * 0.92, dk * 0.96, dk * 1.08);
    du.uNight.value = night; du.uMoonPhase.value = ph; du.uFlash.value = c.flash;
    du.uSunDisc.value.setRGB(_l[0] * 90, _l[1] * 90, _l[2] * 90).multiplyScalar(smoothstep(-1.5, 0.5, this.elev));
    U.uMoonColor.value.set(0.55, 0.65, 0.95).multiplyScalar(0.5 + 0.5 * illum);
    // exposure, fog
    // Indoors the eye adapts to the light of the room (main.js eases uIndoor and uIndoorLamp): the lamps are INDOOR_GAIN times
    // brighter than a moonlit landscape, so the exposure drops by that factor while the room's lamps are on; the night boost of
    // the table is gone inside, and from outside the windows glow.
    const adapt = 1 / (1 + (INDOOR_GAIN - 1) * U.uIndoor.value * U.uIndoorLamp.value);
    // a lamp-lit room is exposed a tenth under the adaptation: the hearth frame sat at 35.8 % mean brightness, over the 20-35 % the brief asks for
    this.exposure = _l[11] * (1 + 0.1 * cloud) * adapt * (1 - 0.10 * U.uIndoor.value * U.uIndoorLamp.value);
    U.uAdapt.value = adapt;
    const fogWx = smoothstep(0.86, 0.99, c.rh) * (c.precip < 4 ? 1 : 0.6);
    const rainRate = c.R !== undefined ? c.R : c.precip;                 // the rate right now: a downpour closes the view in, a lull opens it
    this.fog = _l[12] * (1 + 0.9 * cloud + 2.5 * Math.pow(sat(rainRate / 16), 0.7)) + 0.0065 * fogWx;
    U.uFogDensity.value = this.fog; U.uFogFalloff.value = lerp(0.012, 0.045, fogWx);
    U.uHaze.value = sat(0.15 + 0.6 * (c.rh - 0.4) + 0.25 * cloud);
    U.uSunDir.value.copy(this.sunDir);
    U.uSunColor.value.set(lr * li, lg * li, lb * li);
    U.uAmbSky.value.set(hr, hg, hb).multiplyScalar(_l[10] * fillK); U.uAmbGround.value.set(_l[7], _l[8], _l[9]).multiplyScalar(_l[10] * fillK); U.uAmbI.value = _l[10] * fillK;
    U.uExposure.value = this.exposure;
    // clouds drift with the wind aloft
    const w = G.wind;
    this.cloudOff.x += Math.cos(w.angle) * (0.4 + w.U10) * 0.004 * dt; this.cloudOff.y += Math.sin(w.angle) * (0.4 + w.U10) * 0.004 * dt;
    // environment map: rebuild when the light or the cloud cover has changed enough
    const key = Math.round(this.elev * 1.5) + Math.round(cloud * 12) * 100 + Math.round(ml * 40) * 10000;
    if (key !== this.lastEnvKey && (G.time - this.lastEnvT > (Q.capture ? 0 : 0.7) || this.lastEnvKey === -999)) this.updateEnv(key);
  },

  updateEnv(key) {
    const rt = this.pmrem.fromScene(this.envScene, 0, 1, 5000);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt; this.scene.environment = rt.texture;
    this.lastEnvKey = key; this.lastEnvT = G.time;
  },
};
