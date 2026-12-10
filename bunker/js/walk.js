// walk.js — first person walking. Desktop: WASD or the arrow keys, Shift to jog, the mouse to look (pointer lock, or drag), Esc to
// stop. Phone: the left thumb is a joystick, a drag on the right looks around. &wp=x,y,z,yaw,pitch starts walking there.
//
// The rules the code follows:
//   * The walker is a circle of radius 0.3 m and 1.75 m tall. Each step it moves in the horizontal plane, then every collider whose
//     height range overlaps the body pushes it out along the contact normal, so it slides along walls, rails and furniture.
//   * The floor is the highest walkable surface under the feet that is no more than one step (0.35 m) above them: the terrain with
//     its snow, the frozen lake, the dock, the decks, the porch steps, the cabin floor, the stair and the loft. Above the floor,
//     gravity (9.81 m/s^2) takes over.
//   * Speed eases toward the wanted speed with a time constant of 0.08 s: starts and stops are smooth, and short.
//   * The view turns by exactly the pointer movement: no smoothing, no inertia. The eye follows the feet through a short ease, so
//     stair treads and steps up onto the porch do not jolt the camera.
//   * The head bobs about 1 cm with each stride; a footstep event goes out at every stride with the surface under the foot.
import { G, Q, params } from './globals.js';
import { register } from './registry.js';
import { colliders, platforms } from './colliders.js';
import { groundAt } from './terrain.js';
import { WATER, pathX, PATH } from './heightfield.js';
import { FLOOR, HX, HZ, STAIR, BALCONY, LOFT, SLIDER, SIDE_DOOR, ROOMS, roomAt } from './layout.js';
import { events } from './events.js';
import { cameras } from './cameras.js';
import { clamp } from './util.js';

const R = 0.3, HEIGHT = 1.75, EYE = 1.62, STEP = 0.35, GRAVITY = 9.81;
const WALK_SPEED = 1.5, JOG_SPEED = 3.3;      // m/s: a walk, a jog
const EASE = 0.08, EYE_EASE = 0.07;           // s: time constants of the speed and of the eye following the feet
const IN_X = HX - 0.3, IN_Z = HZ - 0.3;       // the inner faces of the log walls
const RISE = (LOFT - FLOOR) / STAIR.risers, TREAD = STAIR.tread;
const LOOK = 0.0022;                          // radians per pixel of mouse travel
const TOUCH_LOOK = 0.0055;                    // radians per pixel of finger travel
const WADE = 0.45;                            // the deepest water the walker wades into
const KEYMAP = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', ShiftLeft: 'run', ShiftRight: 'run' };
const _p = { x: 0, z: 0 };

export const walk = {
  ready: false, active: false, preset: false,
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,             // feet, velocity
  yaw: 0, pitch: 0,                                  // yaw 0 faces north (away from the lake); positive turns left
  eyeY: 0, bobX: 0, bobY: 0, stride: 0, onGround: true,
  keys: { f: 0, b: 0, l: 0, r: 0, run: 0 },
  stick: { id: -1, ox: 0, oy: 0, x: 0, y: 0 },
  steer: null,                                       // tests: { x, z, run } walks toward a point
  steps: 0, distance: 0,
};

// The height of the stair surface at z: 16 risers of RISE, 15 treads of TREAD (the same profile the stair is built with).
export function stairY(z) {
  if (z >= STAIR.zBottom) return FLOOR;
  const i = Math.min(STAIR.risers, Math.floor((STAIR.zBottom - z) / TREAD) + 1);
  return FLOOR + i * RISE;
}

// ---- the floor ---------------------------------------------------------------------------------------------------------
let floorKind = 'terrain';
function floorAt(x, z, y) {
  const c = G.climate;
  let f = groundAt(x, z);
  floorKind = 'terrain';
  if (c && c.cover > 0.6 && f < WATER) { f = WATER + 0.01; floorKind = 'ice'; }      // the lake is solid
  for (const p of platforms) if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 && p.y > f && p.y <= y + STEP) { f = p.y; floorKind = 'boards'; }
  if (x >= -IN_X && x <= IN_X && z >= -IN_Z && z <= IN_Z) {
    let s = FLOOR;
    if (x >= STAIR.x0 && x <= STAIR.x1 && z >= STAIR.zTop && z <= STAIR.zBottom) {
      const t = stairY(z);
      if (t <= y + STEP) s = t;                        // on the flight; otherwise the walker is under it, on the cabin floor
    } else if (z < BALCONY.z && y > LOFT - 0.6) s = LOFT;
    if (s > f && s <= y + STEP) { f = s; floorKind = 'boards'; }
  }
  // the thresholds in the walls, between the decks and the cabin floor: the slider (front) and the side door (east)
  if (z > IN_Z && z <= HZ + 0.05 && y + STEP >= FLOOR && x >= SLIDER.x0 && x <= SLIDER.x1 && FLOOR > f) { f = FLOOR; floorKind = 'boards'; }
  if (x > IN_X && x <= HX + 0.05 && y + STEP >= FLOOR && z >= SIDE_DOOR.z0 && z <= SIDE_DOOR.z1 && FLOOR > f) { f = FLOOR; floorKind = 'boards'; }
  return f;
}

function surfaceOf(kind) {
  if (kind === 'boards') return 'boards';
  if (kind === 'ice') return 'stone';
  const c = G.climate, x = walk.x, z = walk.z;
  if (groundAt(x, z) < WATER - 0.03) return 'water';
  if (c && c.snow > 2) return 'snow';
  if (z > PATH.z0 - 0.4 && z < PATH.z1 + 0.4 && Math.abs(x - pathX(z)) < 0.75) return 'stone';
  return 'grass';
}

// ---- collisions --------------------------------------------------------------------------------------------------------
// Push the walker's circle out of every collider that overlaps the body (two passes, so corners settle).
// Two kinds of obstacle do not count. While a route is being planned (planning = true) the doors' blockers do not count: a door
// opens as the walker comes near, so a route may go through it (the walk itself still has to wait for the door to open). And an
// obstacle whose top is at or below the floor right in front of it does not count either: on the stair, the wall under the loft's
// edge stands a hand's breadth above the tread the walker is on, and lies under the next tread up.
function resolve(x, z, y, out, planning = false) {
  let px = x, pz = z;
  for (let pass = 0; pass < 2; pass++) for (const c of colliders) {
    if (c.y1 <= y + 0.05 || c.y0 >= y + HEIGHT) continue;                 // above the head, or below the feet
    if (planning && (c.tag === 'door' || c.tag === 'slider')) continue;
    const dx = px - c.x, dz = pz - c.z;
    if (c.type === 'cyl') {
      const rr = c.r + R, d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) continue;
      const d = Math.sqrt(d2) || 1e-4;
      if (d > c.r && c.y1 <= floorAt(c.x + dx / d * (c.r + 0.01), c.z + dz / d * (c.r + 0.01), y) + 0.05) continue;      // under the floor in front of it
      px = c.x + dx / d * rr; pz = c.z + dz / d * rr;
    } else {
      if (Math.abs(dx) > c.hx + c.hz + R || Math.abs(dz) > c.hx + c.hz + R) continue;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;             // into the box's own frame
      const qx = clamp(lx, -c.hx, c.hx), qz = clamp(lz, -c.hz, c.hz);
      const ex = lx - qx, ez = lz - qz, d2 = ex * ex + ez * ez;
      if (d2 >= R * R) continue;
      let nx, nz;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2), fx = qx + ex / d * 0.01, fz = qz + ez / d * 0.01;      // the floor just in front of the box
        if (c.y1 <= floorAt(c.x + fx * c.c + fz * c.s, c.z - fx * c.s + fz * c.c, y) + 0.05) continue;
        nx = qx + ex / d * R; nz = qz + ez / d * R;
      } else {                                                              // the centre is inside: leave by the nearest face
        const ax = c.hx - Math.abs(lx), az = c.hz - Math.abs(lz);
        if (ax < az) { nx = (lx < 0 ? -1 : 1) * (c.hx + R); nz = lz; } else { nx = lx; nz = (lz < 0 ? -1 : 1) * (c.hz + R); }
      }
      px = c.x + nx * c.c + nz * c.s; pz = c.z - nx * c.s + nz * c.c;       // and back to the world
    }
  }
  out.x = px; out.z = pz;
}

// Places no collider covers: water too deep to wade, the slab of a deck or the dock seen from below, the body of the stair,
// and the fixed leaf of the glass slider.
function regionBlocked(x, z, y) {
  const c = G.climate;
  if (!(c && c.cover > 0.6) && groundAt(x, z) < WATER - WADE) return true;
  for (const p of platforms) if (x > p.x0 - R && x < p.x1 + R && z > p.z0 - R && z < p.z1 + R && p.y > y + STEP && p.y - 0.3 < y + HEIGHT) return true;
  if (x > STAIR.x0 - R && x < STAIR.x1 + R && z > STAIR.zTop - R && z < STAIR.zBottom + R) {
    const s = stairY(clamp(z, STAIR.zTop, STAIR.zBottom));
    if (s > y + STEP && s - y < HEIGHT + 0.05) return true;
  }
  if (z > HZ - 0.4 && z < HZ + 0.4 && x > SLIDER.x0 - R && x < R) return true;      // the west leaf of the slider never moves
  return false;
}

// A place is out of reach only if the walker could not stand there at all: neither at the height of the feet now, nor at the
// height of the floor it would step onto. (Testing the feet's height alone stops the walker one body radius short of every
// second porch step: the step two risers up is more than a step above the feet while the walker is still on the lower one.)
function blockedAt(x, z) {
  if (!regionBlocked(x, z, walk.y)) return false;
  return regionBlocked(x, z, floorAt(x, z, walk.y));
}

// ---- one step of the walker -------------------------------------------------------------------------------------------
function step(dt) {
  dt = Math.min(dt, 0.1);
  const k = walk.keys, st = walk.stick;
  let mx = (k.r ? 1 : 0) - (k.l ? 1 : 0) + st.x, mz = (k.b ? 1 : 0) - (k.f ? 1 : 0) + st.y, speed = k.run ? JOG_SPEED : WALK_SPEED;
  if (walk.steer) {
    const dx = walk.steer.x - walk.x, dz = walk.steer.z - walk.z, d = Math.hypot(dx, dz);
    if (d > 0.05) { mx = dx / d; mz = dz / d; } else { mx = 0; mz = 0; }
    speed = walk.steer.run ? JOG_SPEED : WALK_SPEED;
  }
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  if (len < 0.08) { mx = 0; mz = 0; }                               // a resting thumb does not creep
  const sy = Math.sin(walk.yaw), cy = Math.cos(walk.yaw);
  const wx = (mx * cy + mz * sy) * speed, wz = (-mx * sy + mz * cy) * speed;
  const a = 1 - Math.exp(-dt / EASE);
  walk.vx += (wx - walk.vx) * a; walk.vz += (wz - walk.vz) * a;
  if (!(Math.abs(walk.vx) < 20 && Math.abs(walk.vz) < 20)) { walk.vx = 0; walk.vz = 0; }      // never NaN
  // horizontal move, in pieces short enough that nothing thin is skipped
  const x0 = walk.x, z0 = walk.z, dist = Math.hypot(walk.vx, walk.vz) * dt, n = Math.max(1, Math.ceil(dist / 0.12)), h = dt / n;
  for (let i = 0; i < n; i++) {
    resolve(walk.x + walk.vx * h, walk.z + walk.vz * h, walk.y, _p);
    let nx = _p.x, nz = _p.z;
    if (blockedAt(nx, nz)) {                                        // slide: try each axis on its own
      resolve(walk.x + walk.vx * h, walk.z, walk.y, _p); nx = _p.x; nz = _p.z;
      if (blockedAt(nx, nz)) {
        resolve(walk.x, walk.z + walk.vz * h, walk.y, _p); nx = _p.x; nz = _p.z;
        if (blockedAt(nx, nz)) { nx = walk.x; nz = walk.z; }
      }
    }
    walk.x = nx; walk.z = nz;
  }
  // floor and gravity
  const f = floorAt(walk.x, walk.z, walk.y);
  if (walk.y <= f + 0.001) {
    if (walk.vy < -2.5) events.emit('step', { surface: surfaceOf(floorKind), run: true });      // landed
    walk.y = f; walk.vy = 0; walk.onGround = true;
  } else {
    walk.vy -= GRAVITY * dt; walk.y += walk.vy * dt;
    if (walk.y <= f) { walk.y = f; walk.vy = 0; walk.onGround = true; } else walk.onGround = false;
  }
  if (!Number.isFinite(walk.y)) { walk.y = f; walk.vy = 0; }
  // strides: a footstep at each one, the head lowest at the footfall and a hand's breadth to the side
  const moved = Math.hypot(walk.x - x0, walk.z - z0), v = moved / Math.max(dt, 1e-4);
  walk.distance += moved;
  const run = v > 2.4;
  if (walk.onGround && v > 0.25) {
    const before = Math.floor(walk.stride);
    walk.stride += moved / (run ? 1.05 : 0.72);
    if (Math.floor(walk.stride) !== before) { walk.steps++; events.emit('step', { surface: surfaceOf(floorKind), run }); }
    const amp = Math.min(1, v / WALK_SPEED), ph = walk.stride * Math.PI, k2 = Math.min(1, dt * 18);
    walk.bobY += (-Math.cos(ph * 2) * 0.011 * amp - walk.bobY) * k2;
    walk.bobX += (Math.sin(ph) * 0.012 * amp - walk.bobX) * k2;
  } else { const k2 = Math.min(1, dt * 10); walk.bobY -= walk.bobY * k2; walk.bobX -= walk.bobX * k2; }
  // the camera: the eye follows the feet through a short ease
  walk.eyeY += (walk.y - walk.eyeY) * (1 - Math.exp(-dt / EYE_EASE));
  if (!Number.isFinite(walk.eyeY)) walk.eyeY = walk.y;
  const cam = G.camera, rx = Math.cos(walk.yaw), rz = -Math.sin(walk.yaw);
  cam.position.set(walk.x + rx * walk.bobX, walk.eyeY + EYE + walk.bobY, walk.z + rz * walk.bobX);
  cam.rotation.set(walk.pitch, walk.yaw, 0, 'YXZ');
  if (cameras.look) { const cp = Math.cos(walk.pitch); cameras.look.set(walk.x - Math.sin(walk.yaw) * cp * 6, walk.eyeY + EYE + Math.sin(walk.pitch) * 6, walk.z - Math.cos(walk.yaw) * cp * 6); }
}

// ---- input -------------------------------------------------------------------------------------------------------------
let canvas = null, overlay = null, hint = null, ring = null, knob = null, hintTimer = 0;
let dragLook = false, lookId = -1, lx = 0, ly = 0, wasLocked = false;

function buildOverlay() {
  if (overlay) return;
  const mk = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:40;pointer-events:none;' + css; document.body.appendChild(d); return d; };
  overlay = mk('left:0;top:0;width:0;height:0;');
  hint = mk('left:50%;bottom:104px;transform:translateX(-50%);padding:8px 14px;border-radius:999px;background:rgba(18,16,14,.62);color:#f3e9d8;font:500 13px/1.3 Inter,system-ui,sans-serif;opacity:0;transition:opacity .5s;white-space:nowrap;max-width:92vw;overflow:hidden;text-overflow:ellipsis;');
  ring = mk('width:112px;height:112px;margin:-56px 0 0 -56px;border-radius:50%;border:2px solid rgba(243,233,216,.45);background:rgba(18,16,14,.22);display:none;');
  knob = mk('width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(243,233,216,.75);display:none;');
}
function showKnob(x, y, dx, dy) { ring.style.display = knob.style.display = 'block'; ring.style.left = x + 'px'; ring.style.top = y + 'px'; knob.style.left = (x + dx) + 'px'; knob.style.top = (y + dy) + 'px'; }
function hideKnob() { if (ring) ring.style.display = knob.style.display = 'none'; }

function clearKeys() { const k = walk.keys; k.f = k.b = k.l = k.r = k.run = 0; walk.stick.id = -1; walk.stick.x = walk.stick.y = 0; dragLook = false; lookId = -1; }

function onKey(e, down) {
  if (!walk.active) return;
  const k = KEYMAP[e.code];
  if (!k || e.ctrlKey || e.metaKey || e.altKey) return;
  walk.keys[k] = down ? 1 : 0;
  e.preventDefault();                                 // the arrow keys must not scroll the page
}
function onPointerDown(e) {
  if (!walk.active) return;
  if (e.pointerType === 'touch') {
    if (e.clientX < window.innerWidth * 0.42 && walk.stick.id < 0) { const s = walk.stick; s.id = e.pointerId; s.ox = e.clientX; s.oy = e.clientY; s.x = s.y = 0; showKnob(s.ox, s.oy, 0, 0); }
    else if (lookId < 0) { lookId = e.pointerId; lx = e.clientX; ly = e.clientY; }
  } else {
    if (document.pointerLockElement !== canvas && !Q.capture && canvas.requestPointerLock) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* drag to look instead */ } }
    dragLook = true; lookId = e.pointerId;
  }
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not fatal */ }
}
function onPointerMove(e) {
  if (!walk.active) return;
  if (e.pointerType === 'touch') {
    const s = walk.stick;
    if (e.pointerId === s.id) {
      const dx = e.clientX - s.ox, dy = e.clientY - s.oy, d = Math.hypot(dx, dy), m = 56, q = d > m ? m / d : 1;
      s.x = dx * q / m; s.y = dy * q / m; showKnob(s.ox, s.oy, dx * q, dy * q);
    } else if (e.pointerId === lookId) {
      walk.yaw -= (e.clientX - lx) * TOUCH_LOOK; walk.pitch = clamp(walk.pitch - (e.clientY - ly) * TOUCH_LOOK, -1.45, 1.45);
      lx = e.clientX; ly = e.clientY;
    }
  } else if (document.pointerLockElement === canvas || dragLook) {
    // exactly the pointer's movement: the view stops the moment the hand does
    walk.yaw -= e.movementX * LOOK; walk.pitch = clamp(walk.pitch - e.movementY * LOOK, -1.45, 1.45);
  }
}
function onPointerUp(e) {
  if (e.pointerId === lookId) { dragLook = false; lookId = -1; }
  if (e.pointerId === walk.stick.id) { walk.stick.id = -1; walk.stick.x = walk.stick.y = 0; hideKnob(); }
}
function onLockChange() {
  const locked = document.pointerLockElement === canvas;
  if (walk.active && wasLocked && !locked) cameras.stop();       // Esc released the pointer: stop walking
  wasLocked = locked;
}

// ---- start and stop ----------------------------------------------------------------------------------------------------
walk.setPose = (x, y, z, yaw, pitch) => {
  walk.x = x; walk.z = z;
  const f = floorAt(x, z, y);
  walk.y = (y >= f - 0.5 && y - f < 2.2) ? f : y;               // a height near the floor means "standing there"
  walk.yaw = yaw; walk.pitch = clamp(pitch, -1.45, 1.45);
  walk.vx = walk.vy = walk.vz = 0; walk.eyeY = walk.y; walk.bobX = walk.bobY = 0; walk.onGround = true;
};

walk.start = () => {
  walk.active = true;
  clearKeys();
  if (!walk.preset) {
    // start where the camera is, if that is somewhere a person could stand near the cabin; otherwise on the porch by the glass door
    const cam = G.camera, f = floorAt(cam.position.x, cam.position.z, cam.position.y - EYE);
    if (Math.hypot(cam.position.x, cam.position.z - 6) < 30 && f > WATER - WADE && cam.position.y - EYE - f < 1.2 && !regionBlocked(cam.position.x, cam.position.z, f)) {
      const d = cam.getWorldDirection(walk.look || cam.position.clone());
      walk.setPose(cam.position.x, f, cam.position.z, Math.atan2(-d.x, -d.z), Math.asin(clamp(d.y, -1, 1)));
    } else walk.setPose(0, FLOOR, HZ + 1.9, 0, 0);
  }
  walk.preset = false;
  step(0);
  if (!Q.capture) {
    buildOverlay();
    const touch = 'ontouchstart' in window && navigator.maxTouchPoints > 0;
    hint.textContent = touch ? 'Left thumb walks, right thumb looks. Tap "Walk inside" again to stop.' : 'WASD or the arrow keys to walk, Shift to jog, mouse to look, Esc to stop';
    hint.style.opacity = '1'; clearTimeout(hintTimer); hintTimer = setTimeout(() => { hint.style.opacity = '0'; }, 7000);
  }
};

walk.stop = () => {
  walk.active = false;
  clearKeys();
  if (document.pointerLockElement === canvas && document.exitPointerLock) document.exitPointerLock();
  if (hint) { hint.style.opacity = '0'; hideKnob(); }
};

walk.update = (dt) => { if (walk.active) step(dt); };

// ---- the automated check: a real walk, with the real collisions, from the lawn into every room ------------------------
function runTest() {
  const res = { ok: true, bad: [], rooms: [], missing: [], steps: 0, seconds: 0, doors: [], stairTop: false, nonFinite: 0 };
  const keep = { x: walk.x, y: walk.y, z: walk.z, vx: walk.vx, vy: walk.vy, vz: walk.vz, yaw: walk.yaw, pitch: walk.pitch, eyeY: walk.eyeY, stride: walk.stride, active: walk.active };
  const cam = G.camera, camKeep = cam.position.clone(), rotKeep = cam.rotation.clone();
  const off = events.on('door', (d) => { if (d && d.open && res.doors.indexOf(d.id) < 0) res.doors.push(d.id); });
  walk.active = false;
  const DT = 1 / 60, CELL = 0.2, X0 = -8, Z0 = -6, NX = 96, NZ = 104, N = NX * NZ;
  const free = (x, z, y) => { if (regionBlocked(x, z, y)) return false; resolve(x, z, y, _p, true); return Math.abs(_p.x - x) < 1e-3 && Math.abs(_p.z - z) < 1e-3; };      // planning: doors open on approach
  const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
  const lvl = (v) => (v > LOFT - 0.6 ? 1 : 0);
  // breadth-first search over the places the walker can stand, stepping at most 0.35 m up and 0.6 m down
  const pathTo = (sx, sy, sz, tx, ty, tz) => {
    const ix = (x) => clamp(Math.round((x - X0) / CELL), 0, NX - 1), iz = (z) => clamp(Math.round((z - Z0) / CELL), 0, NZ - 1);
    const s = ix(sx) + iz(sz) * NX + lvl(sy) * N, goal = ix(tx) + iz(tz) * NX + lvl(ty) * N;
    const y = new Float32Array(N * 2).fill(NaN), prev = new Int32Array(N * 2).fill(-1), queue = new Int32Array(N * 2);
    let qh = 0, qt = 0;
    y[s] = sy; queue[qt++] = s;
    while (qh < qt) {
      const id = queue[qh++], i = id % N, yy = y[id], ci = i % NX, cj = Math.floor(i / NX);
      if (i === goal % N && lvl(yy) === lvl(ty)) break;
      for (let d = 0; d < 8; d++) {
        const ni = ci + DI[d], nj = cj + DJ[d];
        if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ) continue;
        const x = X0 + ni * CELL, z = Z0 + nj * CELL, f = floorAt(x, z, yy);
        if (f > yy + STEP + 1e-6 || yy - f > 0.6) continue;
        if (DI[d] !== 0 && DJ[d] !== 0 && (!free(X0 + ni * CELL, Z0 + cj * CELL, yy) || !free(X0 + ci * CELL, Z0 + nj * CELL, yy))) continue;      // no cutting corners
        if (!free(x, z, f)) continue;
        const id2 = ni + nj * NX + lvl(f) * N;
        if (!Number.isNaN(y[id2])) continue;
        y[id2] = f; prev[id2] = id; queue[qt++] = id2;
      }
    }
    if (Number.isNaN(y[goal])) return null;
    const out = [];
    for (let id = goal; id !== -1; id = prev[id]) out.push([X0 + (id % NX) * CELL, y[id], Z0 + Math.floor((id % N) / NX) * CELL]);
    return out.reverse();
  };
  const go = (name, tx, tz, hintY, room) => {
    const ty = floorAt(tx, tz, hintY), p = pathTo(walk.x, walk.y, walk.z, tx, ty, tz);
    if (!p) { res.bad.push('no way to ' + name); return false; }
    let i = 0, t = 0;
    while (t < 45) {
      while (i < p.length - 1 && Math.hypot(p[i][0] - walk.x, p[i][2] - walk.z) < 0.45) i++;
      walk.steer = { x: p[i][0], z: p[i][2], run: false };
      step(DT); t += DT; res.steps++;
      for (const fn of G.steps) fn(DT, G.time); G.time += DT;                // the doors answer to the camera
      if (!(Number.isFinite(walk.x) && Number.isFinite(walk.y) && Number.isFinite(walk.z))) { res.nonFinite++; res.bad.push('the walker became non-finite on the way to ' + name); break; }
      if (Math.hypot(tx - walk.x, tz - walk.z) < 0.3 && Math.abs(walk.y - ty) < 0.3) break;
    }
    walk.steer = null; res.seconds += t;
    if (t >= 45) { res.bad.push('could not reach ' + name + ' (stopped at ' + walk.x.toFixed(2) + ', ' + walk.y.toFixed(2) + ', ' + walk.z.toFixed(2) + ')'); return false; }
    if (room) {
      const r = ROOMS[room];
      if (walk.y > FLOOR - 0.2 && Math.abs(walk.x) < HX && Math.abs(walk.z) < HZ && walk.x >= r.x0 && walk.x <= r.x1 && walk.z >= r.z0 && walk.z <= r.z1 && (r.level === 1) === (walk.y > LOFT - 0.6) && res.rooms.indexOf(room) < 0) res.rooms.push(room);
    }
    return true;
  };
  walk.setPose(0, groundAt(0, 13.5), 13.5, 0, 0);
  const F = FLOOR, L = LOFT, G0 = 2.2;
  go('the porch steps', 0, 10.3, G0);
  go('the deck', 0, 7.6, F);
  go('the glass slider', 0.7, 6.6, F);
  go('inside by the slider', 0.7, 4.6, F, 'great');
  go('the mudroom', 5.2, 4.4, F, 'mud');
  go('the hall', 5.0, 1.5, F);
  go('the great room', 1.5, 2.4, F, 'great');
  go('the kitchen', 0.4, -0.6, F, 'kitchen');
  go('under the stair', 6.0, 1.4, F);                    // the floor under the flight, where the bookcase stands
  if (walk.y < F - 0.05) res.bad.push('the floor under the stair is not the cabin floor (y ' + walk.y.toFixed(2) + ')');
  go('the dining room', -4.4, -0.6, F, 'dining');
  go('the bathroom door', 2.5, -0.5, F);
  go('the bathroom', 4.7, -1.2, F, 'bath');
  go('the side door', 7.8, -1.9, F);                     // out through the east door onto the deck, by the hot tub and the stove
  go('the east deck', 8.0, 2.0, F);
  go('the bathroom door', 2.5, -0.5, F);                 // and back in the same way
  go('the foot of the stair', 6.25, 4.8, F);
  go('the top of the stair', 6.25, 0.1, L);
  res.stairTop = walk.y > L - 0.05;
  go('the nook', 5.5, -0.9, L, 'nook');
  go('the landing', 0, -2.4, L, 'landing');
  go('the bedroom door', -1.0, -0.85, L);
  go('the bedroom', -3.2, -1.0, L, 'bedroom');
  go('the bedroom door', -1.0, -0.85, L);
  go('the bunk room door', 1.0, -0.85, L);
  go('the bunk room', 3.6, -1.4, L, 'bunk');
  for (const k in ROOMS) if (res.rooms.indexOf(k) < 0) res.missing.push(k);
  if (res.missing.length) res.bad.push('rooms not reached: ' + res.missing.join(', '));
  if (!res.stairTop) res.bad.push('the stair did not lead up to the loft');
  for (const id of ['front', 'slider']) if (res.doors.indexOf(id) < 0) res.bad.push('the ' + id + ' door did not open');
  if (res.nonFinite) res.bad.push('the walker position became non-finite');
  res.ok = res.bad.length === 0;
  off();
  walk.steer = null; walk.active = keep.active;
  walk.x = keep.x; walk.y = keep.y; walk.z = keep.z; walk.vx = keep.vx; walk.vy = keep.vy; walk.vz = keep.vz; walk.yaw = keep.yaw; walk.pitch = keep.pitch; walk.eyeY = keep.eyeY; walk.stride = keep.stride;
  cam.position.copy(camKeep); cam.rotation.copy(rotKeep);
  return res;
}

register('walk', async (progress) => {
  progress(0.2, 'Checking the doors');
  canvas = document.getElementById('view');
  window.addEventListener('keydown', (e) => onKey(e, true));
  window.addEventListener('keyup', (e) => onKey(e, false));
  window.addEventListener('blur', clearKeys);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  document.addEventListener('pointerlockchange', onLockChange);
  G.walk = walk;
  walk.ready = true;
  G.tests.walk = runTest;
  // &wp=x,y,z,yaw,pitch starts walking there (angles in radians, or in degrees when the yaw is outside +/- 2 pi)
  const wp = params.get('wp');
  if (wp) {
    const v = wp.split(',').map(Number);
    if (v.length >= 3 && v.slice(0, 3).every(Number.isFinite)) {
      const deg = Math.abs(v[3] || 0) > Math.PI * 2 || Math.abs(v[4] || 0) > Math.PI / 2 + 0.01, k = deg ? Math.PI / 180 : 1;
      walk.setPose(v[0], v[1], v[2], (v[3] || 0) * k, (v[4] || 0) * k);
      walk.preset = true;
      cameras.startWalk();
    }
  }
  progress(1, 'Doors checked');
});
