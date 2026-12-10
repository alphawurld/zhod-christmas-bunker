// globals.js — the shared state: URL parameters, quality level, renderer/scene handles and the uniforms every material reads.
import * as THREE from 'three';
import { LOFT, LOFT_T, BALCONY } from './layout.js';

// In Node (logic tests) there is no location/navigator: fall back to defaults.
const _loc = typeof location !== 'undefined' ? location : { search: '' };
const _nav = typeof navigator !== 'undefined' ? navigator : { userAgent: '', maxTouchPoints: 0 };
const _scr = typeof screen !== 'undefined' ? screen : { width: 1920, height: 1080 };
export const BUILD = '2026-12-05 20:15 UTC';
export const params = new URLSearchParams(_loc.search);
const isPhone = /Android|iPhone|iPad|iPod|Mobile/i.test(_nav.userAgent) || (_nav.maxTouchPoints > 1 && Math.min(_scr.width, _scr.height) < 820);
export const Q = {
  low: (params.get('q') || (isPhone ? 'low' : 'high')) === 'low',
  capture: params.get('capture') === '1',
  bench: params.get('bench') === '1',
  fixed: params.get('fixed') === '1',
  ui: params.get('ui') !== '0',
  tm: params.get('tm') || 'agx',
  phone: isPhone,
};

// The lamps are bright in absolute terms: a lit room is INDOOR_GAIN times brighter than a moonlit or dusky landscape exposed by
// the lighting table. The eye adapts when the camera goes inside by dropping the exposure by the same factor (sky.js), so the
// rooms look the same from inside and the windows glow from outside.
export const INDOOR_GAIN = 6;

// Every patched material references these same uniform objects, so one write per frame updates the whole world.
const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
const v2 = (x = 0, y = 0) => ({ value: new THREE.Vector2(x, y) });
const f1 = (x = 0) => ({ value: x });
export const U = {
  uTime: f1(0),
  // wind (see wind.js)
  uWindTex: { value: null }, uWindDir: v2(1, 0), uWindU10: f1(2), uWindOff1: v2(), uWindOff2: v2(), uWindSigma: v2(0.2, 0.16), uWindStar: f1(0.1),
  // light and sky (see sky.js)
  uSunDir: v3(0.3, 0.5, 0.8), uSunColor: v3(1, 1, 1), uMoonDir: v3(0, 1, 0), uMoonColor: v3(0, 0, 0),
  uSkyZenith: v3(0.1, 0.25, 0.6), uSkyHorizon: v3(0.6, 0.7, 0.85), uSkyGlow: v3(0, 0, 0),
  uFogDensity: f1(0.001), uFogFalloff: f1(0.012), uHaze: f1(0.2), uCloud: f1(0.12),
  uAmbSky: v3(0.5, 0.6, 0.8), uAmbGround: v3(0.15, 0.13, 0.1), uAmbI: f1(0.1), uExposure: f1(1),
  // weather state on surfaces (see surface.js)
  uSnowDepth: f1(0), uSnowCover: f1(0), uWet: f1(0), uFrost: f1(0), uHoar: f1(0), uRain: f1(0), uIce: f1(0), uThaw: f1(0),
  uDrift: f1(0), uDriftDir: v2(1, 0), uSeason: v3(0, 0, 0),   // (leaf, autumn, litter)
  uPixAngle: f1(0.002),       // the angle one pixel covers (2 tan(fov / 2) / height): how far away a ripple is smaller than a pixel
  uGrassH: f1(1), uWaterT: f1(5),
  uIndoor: f1(0),            // 1 when the camera is inside (drops the night exposure boost)
  uIndoorLamp: f1(0),        // 0..1: how lit the lamps of the room the camera is in are (the eye adapts to lamplight)
  uAdapt: f1(1),             // the exposure relative to the lighting table's: 1 outdoors, 1 / INDOOR_GAIN in a lit room
  uIndoorFill: v3(0, 0, 0),    // the light from outside that comes in through the windows: daylight, and a little moonlight
  uIndoorBounce: v3(0, 0, 0), // the colour and strength of the lamplight bounced around a room; each room's own level is in uRoomInfo
  uWinPos: { value: Array.from({ length: 15 }, () => new THREE.Vector4()) },          // the windows as area lights: centre xyz, area (m^2)
  uWinNrm: { value: Array.from({ length: 15 }, () => new THREE.Vector3(0, 0, 1)) },    // and the way each one faces, into the room
  uRoomBox: { value: Array.from({ length: 9 }, () => new THREE.Vector4()) },          // the rooms: x0, z0, x1, z1
  uRoomInfo: { value: Array.from({ length: 9 }, () => new THREE.Vector4()) },         // level (0 ground floor, 1 loft), lamp bounce 0..1, y0, y1
  uLampMask: { value: [1, 1, 1, 1, 1, 1] },   // per pool light: 1 when that light is a lamp inside the cabin (outdoor materials ignore those)
  uLampPos: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },           // per pool light: its position in the world
  uLampClip: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, -1)) },   // per pool light: a plane it may not shine across (dot(n, p) > d is lit; (0,0,0,-1) = no plane)
  uLoftSlab: v2(LOFT - LOFT_T, BALCONY.z),   // the loft floor's underside and the balcony's edge: a lamp does not shine through the floor
  uUnder: v3(0.45, 0.11, 0.16), // underwater absorption coefficients (1/m): red is absorbed first, then green
  uBake: f1(0),             // 1: impostor bake, albedo only; 2: impostor bake, normals (trees.js)
};

export const G = {
  Q, params, U,
  renderer: null, scene: null, camera: null,
  time: 0, dt: 1 / 60, frame: 0,
  width: 1, height: 1, pixelRatio: 1,
  steps: [],              // per-frame update callbacks: fn(dt, t)
  ready: false,
  onResize: [],
  preRender: [],          // fn(renderer, scene, camera) run just before the main scene pass (planar reflection)
  resets: [],             // fn() that puts history-dependent state back to its start (the doors): the test hook __set calls them, so a frame does not depend on the views rendered before it
  // filled by the modules
  wind: null, climate: null, sky: null, post: null, terrain: null, water: null,
  inside: false,          // camera inside the cabin
  failed: {},             // modules that failed to load or initialise (name -> reason)
  tests: {},              // automated checks register themselves here: G.tests.name = () => ({ ok, ... })
  emitters: [],           // particle emitters registered by other systems: { kind: 'steam' | 'smoke' | 'mist' | 'drip' | 'spray', x, y, z, r, rate, on: () => 0..1 }
  fire: { flicker: 1, hearth: 0, pit: 0 },   // the one flicker signal (fire.js): audio and lights read it
  feeder: null,           // the bird feeder publishes its perch spots: { x, y, z, perches: [{ x, y, z }] }
  add(fn) { this.steps.push(fn); },
};
