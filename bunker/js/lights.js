// lights.js — the fixed pool of real point lights, handed each frame to the lamps and fires that matter most.
// The number of lights never changes (so no shader ever recompiles); lights are only moved, recoloured and faded.
import * as THREE from 'three';
import { G, U, Q, INDOOR_GAIN } from './globals.js';
import { LIGHT_SCHEDULE, ROOMS, WINDOWS, HX, HZ, FLOOR, LOFT, LOFT_T, SLIDER, GABLE_GLASS_X, roofUnderY } from './layout.js';
import { damp, smoothstep } from './util.js';

const POOL = Q.low ? 4 : 6;
const NO_CLIP = new THREE.Vector4(0, 0, 0, -1);      // a plane every point is on the lit side of
const ROOM_KEYS = Object.keys(ROOMS);          // great, mud, dining, kitchen, bath, bedroom, landing, bunk, nook (surface.js relies on 0 and 6)

// The windows as area lights for the indoor fill (surface.js): the twelve windows, and the glass gable in three parts.
// Each is [x, y, z, area, nx, ny, nz], the normal pointing into the room.
function windowLights() {
  const out = [];
  for (const w of WINDOWS) {
    const y = (w.y0 + w.y1) / 2, a = w.w * (w.y1 - w.y0);
    if (w.wall === 'W') out.push([-HX, y, w.c, a, 1, 0, 0]);
    else if (w.wall === 'E') out.push([HX, y, w.c, a, -1, 0, 0]);
    else if (w.wall === 'N') out.push([w.c, y, -HZ, a, 0, 0, 1]);
    else out.push([w.c, y, HZ, a, 0, 0, -1]);
  }
  // the gable: two tall side bays whose tops follow the roof line, and the centre (the sliding door, the glass over it, the panes under the ridge)
  const soffit = (x) => roofUnderY(x) + 0.05, y0 = FLOOR + 0.18, frame = 0.9;      // the timber frame takes about a tenth of the glass
  const bay = (xa, xb) => { const ha = soffit(xa) - y0, hb = soffit(xb) - y0; return [(xa + xb) / 2, y0 + (ha + hb) / 4, Math.abs(xb - xa) * (ha + hb) / 2]; };
  for (const [xa, xb] of [[-GABLE_GLASS_X + 0.1, SLIDER.x0 + 0.1], [SLIDER.x1 - 0.1, GABLE_GLASS_X - 0.1]]) { const b = bay(xa, xb); out.push([b[0], b[1], HZ, b[2] * frame, 0, 0, -1]); }
  const cw = SLIDER.x1 - SLIDER.x0;
  out.push([0, 7.9, HZ, (cw * SLIDER.h + cw * 5.0 + cw * 0.5 * (soffit(0) - 10.9)) * frame, 0, 0, -1]);
  return out;
}

export const lights = {
  pool: [], cands: [],

  init(scene) {
    for (let i = 0; i < POOL; i++) {
      const l = new THREE.PointLight(0xffb070, 0, 8, 2);
      l.castShadow = false; scene.add(l);
      l.layers.enable(1);      // layer 1 is the lake's reflection pass (water.js): the same lights in both passes, or three.js re-resolves every material's program twice a frame
      this.pool.push({ light: l, cand: null, level: 0, target: 0 });
    }
    windowLights().forEach((w, i) => { U.uWinPos.value[i].set(w[0], w[1], w[2], w[3]); U.uWinNrm.value[i].set(w[4], w[5], w[6]); });
    // the rooms: the ground-floor rooms under the loft stop at its underside; the great room and the mudroom are open to the roof
    ROOM_KEYS.forEach((k, i) => { const r = ROOMS[k]; U.uRoomBox.value[i].set(r.x0, r.z0, r.x1, r.z1); U.uRoomInfo.value[i].set(r.level, 0, r.level ? LOFT - 0.2 : FLOOR - 0.5, r.level === 0 && r.z0 < 0.4 ? LOFT - LOFT_T + 0.05 : 40); });
    G.add((dt) => this.update(dt));
  },

  // 0..1: how lit a room's lamps are: the household's day (schedule) times how dark it is outside.
  // Lamps switch on only when it is dark (or very overcast) and fade in and out.
  roomLevel(room) {
    const c = G.climate, h = c.hour, iv = LIGHT_SCHEDULE[room];
    if (!iv) return 0;
    let s = 0; const fade = 0.2;
    for (const [a, b] of iv) s = Math.max(s, Math.min(smoothstep(a - fade, a + fade, h), 1 - smoothstep(b - fade, b + fade, h)));
    return s * this.dark();
  },
  // 0..1: darkness outside (sun below the horizon, or heavy overcast with a low sun)
  dark() {
    const el = G.sky.elev, c = G.climate;
    return Math.max(1 - smoothstep(-2, 5, el), smoothstep(0.8, 0.95, c.cloud) * (1 - smoothstep(10, 25, el)));
  },

  // Register a light source.
  //   pos: [x, y, z]; color: hex; intensity (candela-ish, ~1-3 for a lamp, 6-12 for a fire); range (m, soft cutoff);
  //   room: key of LIGHT_SCHEDULE (indoor lamps) or on(): () => 0..1; flicker(): multiplier (fires);
  //   indoor: true if the source is inside the cabin (default true); night: true for outdoor lamps that come on at dusk.
  add(c) {
    c.pos = c.pos.isVector3 ? c.pos : new THREE.Vector3(c.pos[0], c.pos[1], c.pos[2]);
    c.color = new THREE.Color(c.color === undefined ? 0xffb070 : c.color);
    if (c.indoor === undefined) c.indoor = true;
    c.level = 0; c.score = 0; c.slot = null;
    c.clip = c.clip ? new THREE.Vector4(c.clip[0], c.clip[1], c.clip[2], c.clip[3]) : null;      // a wall this light may not shine across (indoor surfaces only)
    this.cands.push(c); return c;
  },
  remove(c) { const i = this.cands.indexOf(c); if (i >= 0) this.cands.splice(i, 1); if (c.slot) { c.slot.cand = null; c.slot = null; } },

  update(dt) {
    const cam = G.camera.position, inside = G.inside, dark = this.dark();
    for (const c of this.cands) {
      let lv = c.on ? c.on() : (c.room ? this.roomLevel(c.room) : 1);
      if (c.night) lv *= dark;
      c.level = lv;
      const d2 = c.pos.distanceToSquared(cam);
      // the pool goes where the camera is; seen from outside the lamps inside keep a share of it, so that the rooms glow behind the glass
      let share = 1 / (1 + d2 / (c.range * c.range));
      if (c.indoor && !inside) share = Math.max(share, 0.5);
      else if (!c.indoor && inside) share *= 0.02;
      c.score = lv * c.intensity * share * (c.slot ? 1.35 : 1);
    }
    const sorted = this.cands.filter((c) => c.score > 0.004).sort((a, b) => b.score - a.score).slice(0, POOL);
    const want = new Set(sorted);
    for (const s of this.pool) {
      if (s.cand && want.has(s.cand)) s.target = s.cand.level; else s.target = 0;
      if (s.cand && !want.has(s.cand) && s.level < 0.02) { s.cand.slot = null; s.cand = null; }
    }
    for (const c of sorted) {
      if (c.slot) continue;
      const free = this.pool.find((s) => !s.cand);
      if (free) { free.cand = c; c.slot = free; free.level = 0; free.target = c.level; }
    }
    for (const s of this.pool) {
      s.level = damp(s.level, s.target, s.target > s.level ? 9 : 14, dt);
      const c = s.cand, l = s.light;
      if (c) { l.position.copy(c.pos); l.color.copy(c.color); l.intensity = c.intensity * s.level * (c.flicker ? c.flicker() : 1); l.distance = c.range; }
      else l.intensity = 0;
    }
    for (let i = 0; i < this.pool.length; i++) {
      const c = this.pool[i].cand;
      U.uLampMask.value[i] = c && c.indoor ? 1 : 0;
      U.uLampPos.value[i].copy(this.pool[i].light.position);
      U.uLampClip.value[i].copy(c && c.clip ? c.clip : NO_CLIP);
    }
    // Warm light bounced around each room while its lamps are on: the corners of a lit room are never black. A room without a
    // schedule of its own (the landing, the mudroom) still receives the spill of the great room's lamps. The level is per room
    // (surface.js looks it up for every pixel), so a room whose lamps are off stays dark wherever the camera is.
    const great = this.roomLevel('great');
    for (let i = 0; i < ROOM_KEYS.length; i++) U.uRoomInfo.value[i].y = Math.max(this.roomLevel(ROOM_KEYS[i]), 0.6 * great);
    U.uIndoorBounce.value.set(1.0, 0.58, 0.32).multiplyScalar(0.72 * INDOOR_GAIN);      // as bright in absolute terms as the lamps (globals.js)
    // The light from outside that comes in through the windows: daylight by day, a little moonlight by night. It is an irradiance,
    // like the environment map's, so it carries the same factor of PI as the sky's own light. Half of it is the sky's colour and
    // half its brightness: that light has also bounced off the ground and the frames.
    const n = 1 - G.sky.night, z = U.uSkyZenith.value, hz = U.uSkyHorizon.value, am = U.uAmbSky.value;
    const sx = z.x * 0.6 + hz.x * 0.4, sy = z.y * 0.6 + hz.y * 0.4, sz = z.z * 0.6 + hz.z * 0.4, lum = 0.2126 * sx + 0.7152 * sy + 0.0722 * sz;
    // By night the same windows let in the moonlit snow and the sky: the far side of a room, by the glass, is cooler than the side
    // by the fire. The night term is scaled like the lamps, or it would vanish beside them once the eye has adapted.
    U.uIndoorFill.value.set((sx * 0.5 + lum * 0.5) * 4.5 * n + am.x * 4.5, (sy * 0.5 + lum * 0.5) * 4.5 * n + am.y * 4.5, (sz * 0.5 + lum * 0.5) * 4.5 * n + am.z * 4.5);
  },
};
