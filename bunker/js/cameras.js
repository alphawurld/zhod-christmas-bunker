// cameras.js — free orbit (no damping: it stops the moment you let go), the cinematic shots, and the modes that drive them:
// one shot, the guided tour, clip mode, the year sweep, the clock and first-person walking.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { G, Q } from './globals.js';
import { heightAt, WATER } from './heightfield.js';
import { groundAt } from './terrain.js';
import { clamp, lerp, ease, smoothstep } from './util.js';

import { SHOTS, TOUR } from './shots.js';
export { SHOTS, TOUR };
// The shot table lives in shots.js (pure data, also read by the tree map so no tree stands in a camera path).

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const YEAR_SECONDS = 60;        // "Year in 60 seconds"
const CLOCK_RATE = 0.5;         // "Run the clock": game hours per second
const WALK_FOV = 64;
const TITLE_IN = 0.5, TITLE_HOLD = 4.6, TITLE_OUT = 5.6;      // clip mode: the title card (seconds)

// Clip-mode captions, by shot and season. 'default' is used when the season has no line of its own.
const CAPTIONS = {
  lake:    { winter: 'Snow on the water. Smoke from the chimney.', spring: 'The ice lets go, and the lake breathes again.', summer: 'Long light on still water.', autumn: 'The hills have turned. The lake holds the colour.' },
  water:   { winter: 'Where the shore meets the ice.', spring: 'Meltwater finds the lake.', summer: 'A warm surface, and cold below.', autumn: 'Leaves ride the ripples in.' },
  dock:    { winter: 'Frost on the planks.', spring: 'The dock is back in the water.', summer: 'Bare feet on sun-warmed boards.', autumn: 'The last warm afternoons.' },
  porch:   { winter: 'Icicles on the eaves. A light in the window.', spring: 'Mud on the steps, and the door open.', summer: 'A chair, a book, the whole afternoon.', autumn: 'Wood stacked by the door.' },
  window:  { winter: 'Frost on the glass. Fire inside.', spring: 'The thaw runs down the panes.', summer: 'The glass stands open to the evening.', autumn: 'Lamplight before the dark.' },
  pines:   { winter: 'Snow-heavy boughs.', spring: 'New green at the tips.', summer: 'The forest, loud with birds.', autumn: 'Gold among the dark firs.' },
  chimney: { winter: 'The stone is warm to the touch.', spring: 'The fire is banked for the night.', summer: 'A cold hearth, and the stars.', autumn: 'The first smoke of the season.' },
  laundry: { winter: 'Frozen stiff, and still swinging.', spring: 'Washed in meltwater, dried in wind.', summer: 'Linens in the afternoon sun.', autumn: 'The last wash before the frost.' },
  firepit: { winter: 'Snow on the benches.', spring: 'The first fire of the year.', summer: 'Sparks rise into the dark.', autumn: 'Woodsmoke and wet grass.' },
  canoe:   { winter: 'The canoe waits for open water.', spring: 'A paddle, and the ice is gone.', summer: 'Tied up and rocking.', autumn: 'One more crossing before the cold.' },
  hearth:  { winter: 'Nothing is louder than a quiet fire.', spring: 'Embers in the morning.', summer: 'A cool hearth in the heat.', autumn: 'The fire is back.' },
  meadow:  { winter: 'Under the snow, the roots are busy.', spring: 'First flowers, first bees.', summer: 'Butterflies over the tall grass.', autumn: 'Seeds on the wind.' },
  gusts:   { winter: 'The wind combs the snow off the tops.', spring: 'A gust crosses the hills.', summer: 'You can watch the wind travel.', autumn: 'The trees let go.' },
  aerial:  { winter: 'A cabin under a white quilt.', spring: 'The thaw, from above.', summer: 'Green to the waterline.', autumn: 'Every colour at once.' },
  macro:   { default: 'Every drop holds the light.' },
  feeder:  { winter: 'They come for the seeds.', spring: 'The birds are back.', summer: 'A busy little table.', autumn: 'Stocking up before the snow.' },
  snowman: { default: 'A guest of honour. He does not stay long.' },
};

// '21 December' for day 355 (the year has 365 days, day 0 is 1 January)
export function dateLabel(day) {
  let d = ((Math.floor(day) % 365) + 365) % 365, m = 0;
  while (d >= MONTH_DAYS[m]) { d -= MONTH_DAYS[m]; m++; }
  return (d + 1) + ' ' + MONTHS[m];
}

function captionFor(name) {
  const c = CAPTIONS[name];
  if (!c) return '';
  const season = String((G.climate && G.climate.season) || '').toLowerCase();      // compared in lower case, whatever the source writes
  return c[season] || c.default || '';
}

// The canoe shot follows the boat: a low pass off its bow, on the side away from the dock.
function canoePath(k, pos, look) {
  const c = G.canoe, cx = c.center.x, cy = c.center.y, cz = c.center.z;
  let dx = c.bow.x - cx, dz = c.bow.z - cz;
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  const rx = -dz, rz = dx, sgn = (cx + rx * 3 > cx - rx * 3) ? 1 : -1;      // the side that looks toward the dock
  const side = sgn * lerp(3.6, 2.3, k), ahead = lerp(3.4, 4.6, k);
  pos.set(cx + dx * ahead + rx * side, cy + lerp(1.25, 1.0, k), cz + dz * ahead + rz * side);
  look.set(cx - dx * 0.2, cy + 0.3, cz - dz * 0.2);
}

export const cameras = {
  camera: null, controls: null, mode: 'orbit',
  shot: null, shotT: 0, shotDur: 14, onShotEnd: null,
  baseFov: 45, fovBefore: 45,
  locked: false,          // true while the camera is placed by code (a shot, a mode, or the test harness): the orbit does not fight it
  look: null,             // where the lens is looking right now (used to hand the camera to the orbit without a jump)
  caption: '', blackout: 0, titleCard: 0, yearLabel: '',
  onModeChange: null, clock: false,
  seq: null, seqI: 0, cutT: 9, clipT: 0, yearT: 0, yearFrom: null,

  // true while a shot, tour, clip or year plays
  get active() { return this.mode === 'shot' || this.mode === 'tour' || this.mode === 'clip' || this.mode === 'year'; },

  init(camera, dom) {
    this.camera = camera;
    this.look = new THREE.Vector3(0, 5, 6);
    const c = this.controls = new OrbitControls(camera, dom);
    c.enableDamping = false;                     // the camera stops the moment you let go
    c.rotateSpeed = 0.55; c.zoomSpeed = 0.8; c.panSpeed = 0.7;
    c.minDistance = 1.2; c.maxDistance = 420; c.maxPolarAngle = Math.PI * 0.56;      // a little above the horizon is allowed (shots that look up)
    c.target.set(0, 5, 6);
    camera.position.set(-16, 6, 44);
    this.applyFov();
    // Touching the view takes over: it ends a shot, tour, clip or year sweep, and hands a placed camera to the orbit.
    const touch = () => {
      if (this.mode === 'walk') return;
      if (this.active) this.stop();
      else if (this.locked) { this.locked = false; this.handOver(); }
    };
    for (const ev of ['pointerdown', 'wheel', 'touchstart']) dom.addEventListener(ev, touch, { passive: true });
  },

  applyFov() {
    const cam = this.camera; const aspect = G.width / G.height;
    // wider field of view on portrait screens so the subject still fits
    cam.aspect = aspect;
    cam.fov = aspect < 1 ? Math.min(78, this.baseFov * (1 + (1 - aspect) * 0.9)) : this.baseFov;
    cam.updateProjectionMatrix();
  },

  setMode(m) {
    const prev = this.mode;
    if (prev === m) return;
    this.mode = m;
    if (this.onModeChange) { try { this.onModeChange(m, prev); } catch (e) { console.error(e); } }
  },

  // Place the camera for a shot at time t (seconds). Never below the ground or the water.
  place(name, t) {
    const s = SHOTS[name]; if (!s) return false;
    return this.placeK(name, ease(clamp(t / s.dur, 0, 1)));
  },
  // The same with the eased progress k (0..1) given directly (the year sweep runs a shot slower than its own duration).
  placeK(name, k) {
    const s = SHOTS[name]; if (!s) return false;
    if (name === 'canoe' && G.canoe) canoePath(k, _a, _b);
    else {
      _a.set(lerp(s.from[0], s.to[0], k), lerp(s.from[1], s.to[1], k), lerp(s.from[2], s.to[2], k));
      _b.set(lerp(s.lookFrom[0], s.lookTo[0], k), lerp(s.lookFrom[1], s.lookTo[1], k), lerp(s.lookFrom[2], s.lookTo[2], k));
    }
    const ground = Math.max(groundAt(_a.x, _a.z), WATER + (G.waves ? G.waves.heightAt(_a.x, _a.z, G.time) : 0));
    _a.y = Math.max(_a.y, ground + (s.skim ? 0.22 : 0.35));
    const cam = this.camera;
    cam.position.copy(_a); cam.lookAt(_b);
    this.look.copy(_b);
    const aspect = G.width / G.height;
    this.baseFov = s.fov;
    cam.fov = aspect < 1 ? Math.min(80, s.fov * (1 + (1 - aspect) * 0.8)) : s.fov;
    cam.updateProjectionMatrix();
    this.shot = name; this.locked = true;
    if (G.post) { G.post.dof = s.dof ? 1 : 0; }
    return true;
  },

  // Free orbit: keep the camera above the ground.
  clampOrbit() {
    const p = this.camera.position;
    const g = Math.max(groundAt(p.x, p.z), WATER) + 0.3;
    if (p.y < g) p.y = g;
    const t = this.controls.target; const tg = Math.max(groundAt(t.x, t.z), WATER) - 2;
    if (t.y < tg) t.y = tg;
  },

  // Give the camera to the orbit without a jump: the orbit centre goes to where the lens is looking.
  handOver() {
    const cam = this.camera, t = this.controls.target;
    cam.getWorldDirection(_d);
    const d = clamp(cam.position.distanceTo(this.look), 2.5, 90);
    t.copy(cam.position).addScaledVector(_d, d);
    this.controls.update();
  },

  // false when the shot makes no sense right now (the snowman in summer, the leaf macro without its leaf)
  shotAvailable(name) {
    if (!SHOTS[name]) return false;
    const c = G.climate;
    if (name === 'snowman') return !!c && c.snowman > 0.25;
    if (name === 'macro') return !!(G.heroleaf && G.heroleaf.ready);
    return true;
  },

  // Stop whatever is playing, without handing the camera to the orbit (a new mode is about to start).
  leave() {
    const c = G.climate;
    if (this.mode === 'walk' && G.walk) G.walk.stop();
    if (this.mode === 'walk') { this.baseFov = this.fovBefore; this.applyFov(); this.controls.enabled = true; }
    if (this.mode === 'year' && this.yearFrom && c) { c.sweep = false; c.hour = this.yearFrom.hour; }
    this.caption = ''; this.blackout = 0; this.titleCard = 0; this.yearLabel = '';
    this.shot = null; this.seq = null;
  },

  begin(name, mode) {
    this.shot = name; this.shotT = 0; this.shotDur = SHOTS[name].dur; this.cutT = 9;
    this.setMode(mode);
    this.placeK(name, 0);
  },

  // One cinematic shot. At its end the camera returns to the user without a jump.
  startShot(name) {
    if (!this.shotAvailable(name)) return false;
    this.leave();
    this.begin(name, 'shot');
    return true;
  },

  // The guided tour: the shots in order, skipping those that make no sense now.
  startTour() {
    const seq = TOUR.filter((n) => this.shotAvailable(n));
    if (!seq.length) return false;
    this.leave();
    this.seq = seq; this.seqI = 0;
    this.begin(seq[0], 'tour');
    return true;
  },

  // Clip mode: a hands-free tour with a title card, a caption per shot, a corner bug (drawn by the UI) and a black beat on every cut.
  startClip() {
    const seq = TOUR.filter((n) => this.shotAvailable(n));
    if (!seq.length) return false;
    this.leave();
    this.seq = seq; this.seqI = 0; this.clipT = 0;
    this.begin(seq[0], 'clip');
    return true;
  },

  // "Year in 60 seconds": the calendar sweeps a whole year at 15:30 while the camera makes one slow pass across the lake.
  startYear() {
    const c = G.climate;
    if (!c) return false;
    this.leave();
    this.yearFrom = { hour: c.hour };
    this.yearT = 0;
    c.sweep = true;                               // climate.js advances the day: 365 days in 60 s, always at 15:30
    this.shot = 'lake'; this.shotT = 0; this.shotDur = YEAR_SECONDS;
    this.setMode('year');
    this.placeK('lake', 0);
    return true;
  },

  // "Run the clock": time passes (half a game hour a second).
  setClock(on) {
    this.clock = !!on;
    if (G.climate) G.climate.clock = on ? CLOCK_RATE : 0;
    return true;
  },

  // First person. Pressed again, it stops.
  startWalk() {
    if (this.mode === 'walk') { this.stop(); return true; }
    const w = G.walk;
    if (!w || !w.ready) return false;
    this.leave();
    this.fovBefore = this.baseFov; this.baseFov = WALK_FOV; this.applyFov();
    this.locked = true;
    this.controls.enabled = false;            // the orbit must not collect pointer movement while the walker uses it
    this.setMode('walk');
    w.start();
    return true;
  },

  // Back to free orbit (Esc, or touching the camera during a shot, tour, clip or year).
  stop() {
    if (this.mode === 'orbit') { this.locked = false; return; }
    this.leave();
    this.locked = false;
    this.setMode('orbit');
    this.handOver();
  },

  next() {
    this.seqI++;
    while (this.seq && this.seqI < this.seq.length && !this.shotAvailable(this.seq[this.seqI])) this.seqI++;
    if (!this.seq || this.seqI >= this.seq.length) { this.stop(); return; }
    const name = this.seq[this.seqI];
    this.shot = name; this.shotT = 0; this.shotDur = SHOTS[name].dur; this.cutT = 0;
    this.placeK(name, 0);
  },

  update(dt) {
    const m = this.mode, c = G.climate;
    if (m === 'orbit') {
      if (!this.locked) { this.controls.update(); this.clampOrbit(); }
      if (G.post && G.post.dof > 0) G.post.dof = Math.max(0, G.post.dof - dt * 2.5);       // the lens stops down gently
      return;
    }
    if (m === 'walk') { if (G.walk) G.walk.update(dt); return; }
    this.shotT += dt; this.cutT += dt;
    if (m === 'shot') {
      if (this.shotT >= this.shotDur) {
        this.placeK(this.shot, 1);
        const cb = this.onShotEnd;
        this.stop();
        if (cb) cb();
      } else this.placeK(this.shot, ease(this.shotT / this.shotDur));
    } else if (m === 'tour' || m === 'clip') {
      const clip = m === 'clip';
      if (clip) {
        this.clipT += dt;
        this.titleCard = smoothstep(TITLE_IN, TITLE_IN + 1.0, this.clipT) * (1 - smoothstep(TITLE_HOLD, TITLE_OUT, this.clipT));
        this.blackout = this.clipT < TITLE_OUT ? 1 - smoothstep(0.1, 1.4, this.clipT) : 1 - smoothstep(0.12, 0.75, this.cutT);
        this.caption = (this.shotT > 1.4 && this.shotT < this.shotDur - 1.6) ? captionFor(this.shot) : '';
      } else this.blackout = 0.8 * (1 - smoothstep(0.0, 0.32, this.cutT));
      if (this.shotT >= this.shotDur) this.next();
      else this.placeK(this.shot, ease(this.shotT / this.shotDur));
    } else if (m === 'year') {
      if (!c || !c.sweep) { this.stop(); return; }           // someone took the calendar over (a slider)
      this.yearT += dt;
      this.yearLabel = dateLabel(c.day);
      this.placeK('lake', ease(clamp(this.yearT / YEAR_SECONDS, 0, 1)));
      if (this.yearT >= YEAR_SECONDS) this.stop();
    }
  },
};
