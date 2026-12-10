// audio.js — every sound in the bunker, synthesised live with the Web Audio API. No audio files, no samples, no external app.
//
// The rules this file rests on (each one is written next to the code that implements it):
//   * The listener is the camera. Sound is what the listener hears, from where they stand (G.camera position and orientation).
//   * Sources sit in the world on PannerNodes with distance attenuation, so a sound is quieter when it is further away.
//   * Wind: what the listener hears is the wind where they stand - G.wind.windAt sampled at the camera every frame, gusts
//     and lulls included. The noise level follows the drag power, and drag goes with u|u|: the level goes with the SQUARE
//     of the wind speed.
//   * Leaf rustle when a gust reaches the trees around the listener: the same wind field is sampled at a few tree positions.
//   * Rain on the ground and on the roof. The roof is louder under the porch roof (DECK / LEANTO in layout.js) and there is
//     none at all inside the cabin. Close individual drops land around the listener.
//   * Drips after rain and during a thaw, where the simulation says the drop landed (events 'dripHit').
//   * Lake lapping: louder near the shore and in the wind, silent under ice (G.climate.ice > 4 cm).
//   * Fire crackle, following the one flicker signal (G.fire.flicker), at the hearth or at the fire pit.
//   * Thunder, delayed by the distance to the strike: sound travels 343 m/s.
//   * Wind chimes ring only when a tube really collides (events 'chime'). Creaks and doors (events 'creak', 'door').
//   * Footsteps follow the surface under the foot (events 'step').
//   * Birdsong has the real shape of each call (events 'bird').
//   * Night: crickets, frogs, an owl. On a very cold night with solid lake ice the ice sings.
//   * Snow on the ground muffles the high frequencies outdoors; being indoors muffles them more.
//   * The valley answers in a reverb built from a generated impulse response.
//   * The mix is soft and low: a calm scene sits near -32 dBFS RMS and a storm peaks below -6 dBFS. Every gain change is
//     ramped, so nothing clicks.
//
// The graph can be built on any BaseAudioContext (audio.build(ctx)), so the tests render it through an OfflineAudioContext.
// No AudioContext is ever created before start(), and nothing throws if the browser has no Web Audio at all.
import * as THREE from 'three';
import { G } from './globals.js';
import { register } from './registry.js';
import { events } from './events.js';
import { rng, hash2i, clamp, sat } from './util.js';
import { DECK, LEANTO, FIREPLACE, PROPS } from './layout.js';
import { lakeDist } from './heightfield.js';

const SPEED_OF_SOUND = 343;      // m/s in air: the thunder is delayed by dist / 343
const TRIM = 0.27;               // the mix calibration (the level rules at the end of this file)
const CANOPY = 12;               // m: the height of the spruce crowns the rustle comes from
const TREE_SAMPLES = [[-11, -11], [11, -11], [-11, 11], [11, 11], [0, -15]];   // the trees around the listener
const CHIME_TUBES = [1046.5, 1318.5, 1567.98, 1975.53, 2349.32];              // five steel tubes under the porch roof
const LAKE_CENTRE = { x: 0, z: 88 };                                           // the middle of the lake

// ---- the clock ----------------------------------------------------------------------------------------------
// On a live context the audio clock is the context's own. An OfflineAudioContext has no running clock, so the module keeps
// its own: the tests step it with update(dt) and then render, and everything lands exactly where it was asked to.
const S = {
  ctx: null, offline: false, time: 0,
  graph: null, tick: 0,
  nextCricket: 0, nextFrog: 0, nextOwl: 0, nextIce: 0, nextDrop: 0, nextCrackle: 0,
  flashSeen: false, flashAt: 0, flashDist: 0,
};
function now() { return S.offline ? S.time : (S.ctx ? S.ctx.currentTime : 0); }

// ---- small helpers -------------------------------------------------------------------------------------------

const _v = new THREE.Vector3(), _u = new THREE.Vector3(), _w = {}, _w2 = {};

function setPos(node, x, y, z) {
  if (!node) return;
  if (node.positionX) { node.positionX.value = x; node.positionY.value = y; node.positionZ.value = z; }
  else if (node.setPosition) node.setPosition(x, y, z);
}
function setOri(node, fx, fy, fz, ux, uy, uz) {
  if (!node) return;
  if (node.forwardX) { node.forwardX.value = fx; node.forwardY.value = fy; node.forwardZ.value = fz; node.upX.value = ux; node.upY.value = uy; node.upZ.value = uz; }
  else if (node.setOrientation) node.setOrientation(fx, fy, fz, ux, uy, uz);
}

// Every gain change is a ramp, so nothing clicks.
function ramp(param, value, ctx, tau = 0.08) {
  if (!param || !Number.isFinite(value)) return;
  const t = now();
  if (t <= 0 || ctx.state === 'suspended') { param.cancelScheduledValues(t); param.setValueAtTime(value, t); }
  else param.setTargetAtTime(value, t, tau);
}
function fadeTo(param, value, ctx, seconds = 0.4) {
  if (!param || !Number.isFinite(value)) return;
  const t = now();
  param.cancelScheduledValues(t);
  param.setValueAtTime(param.value, t);
  param.linearRampToValueAtTime(value, t + seconds);
}

// A source in the world: distance attenuation from the listener, and a direction.
function panner(ctx, x, y, z, ref = 3, roll = 0.8, max = 260, model = 'HRTF') {
  const p = ctx.createPanner();
  p.panningModel = model;
  p.distanceModel = 'inverse';
  p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = max;
  setPos(p, x, y, z);
  return p;
}

// A one-shot panner is thrown away when its last voice ends, so the bus does not collect dead nodes.
function freed(p, last) {
  if (!last) return;
  last.onended = () => { try { p.disconnect(); } catch (e) { /* already gone */ } };
}

// A target that has not moved is not written again: fewer automation events, and a steadier mix.
function rampTo(g, key, param, value, ctx, tau) {
  if (!param || !Number.isFinite(value)) return;
  const last = g.last[key];
  if (last !== undefined && Math.abs(last - value) < 1e-7) return;
  g.last[key] = value;
  ramp(param, value, ctx, tau);
}
function posTo(g, key, node, x, y, z) {
  const last = g.last[key];
  if (last && Math.abs(last[0] - x) < 1e-4 && Math.abs(last[1] - y) < 1e-4 && Math.abs(last[2] - z) < 1e-4) return;
  g.last[key] = [x, y, z];
  setPos(node, x, y, z);
}

// ---- generated material ------------------------------------------------------------------------------------

// A seeded noise loop. The same seed always gives the same bytes, so two renders of one scene are identical and can be
// compared against each other.
function noiseBuffer(ctx, seconds, kind, seed) {
  const n = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const r = rng(seed);
  if (kind === 'brown') {
    let last = 0;
    for (let i = 0; i < n; i++) { const w = r() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.4; }
  } else {
    for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  }
  return buf;
}

// The valley: a generated impulse response. Exponentially decaying noise (the far shore, the trees, the open water), a few
// early reflections and a dark tilt, because a valley answers late and soft.
function valleyIR(ctx, seconds = 2.4, decay = 0.6, seed = 7717) {
  const n = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  const r = rng(seed);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      const env = Math.exp(-t / decay) * (1 - Math.exp(-t / 0.008));    // a short build-up, then the tail
      const w = (r() * 2 - 1) * env;
      lp += (w - lp) * 0.32;                                           // one-pole lowpass: the valley is dark
      d[i] = lp;
    }
    for (const [dt, gm] of [[0.023, 0.5], [0.041, 0.36], [0.062, 0.27], [0.097, 0.19]]) {
      const i = Math.floor(dt * ctx.sampleRate) + (ch ? 43 : 0);
      if (i < n) d[i] += gm * (ch ? -1 : 1);
    }
  }
  return buf;
}

// ---- the graph ----------------------------------------------------------------------------------------------

// Builds the whole sound world on any BaseAudioContext. Returns the handle the tests render through an OfflineAudioContext.
function buildGraph(ctx) {
  if (!ctx || !ctx.createGain || !ctx.createBuffer) return null;
  const g = { ctx, last: {} };
  try {
    // the master chain: everything is summed, sent to the valley reverb, muffled and trimmed
    g.master = ctx.createGain();                                   // the fade (setEnabled)
    g.master.gain.value = audio.enabled ? 1 : 0;
    g.trim = ctx.createGain(); g.trim.gain.value = TRIM;
    g.muffle = ctx.createBiquadFilter(); g.muffle.type = 'lowpass'; g.muffle.frequency.value = 18000; g.muffle.Q.value = 0.4;
    g.bus = ctx.createGain(); g.bus.gain.value = 1;
    g.dry = ctx.createGain(); g.dry.gain.value = 1;
    g.wet = ctx.createGain(); g.wet.gain.value = 0.26;
    g.conv = ctx.createConvolver(); g.conv.buffer = valleyIR(ctx);
    g.bus.connect(g.dry); g.bus.connect(g.conv); g.conv.connect(g.wet);
    g.dry.connect(g.muffle); g.wet.connect(g.muffle);
    // the limiter: the mix is soft and low, and nothing may ever peak past -12 dBFS before the master fade
    g.limiter = ctx.createDynamicsCompressor();
    g.limiter.threshold.value = -12; g.limiter.knee.value = 8; g.limiter.ratio.value = 4;
    g.limiter.attack.value = 0.004; g.limiter.release.value = 0.25;
    g.muffle.connect(g.trim); g.trim.connect(g.limiter); g.limiter.connect(g.master); g.master.connect(ctx.destination);

    g.white = noiseBuffer(ctx, 2.0, 'white', 20260103);
    g.brown = noiseBuffer(ctx, 2.0, 'brown', 20260104);
    g.spk = g.white;                                                // the short bursts take the same noise, from an offset

    // the wind: a low body and a high hiss, both following the drag power of the wind at the listener
    const wind = ctx.createBufferSource(); wind.buffer = g.white; wind.loop = true;
    g.windLp = ctx.createBiquadFilter(); g.windLp.type = 'lowpass'; g.windLp.frequency.value = 320; g.windLp.Q.value = 0.6;
    g.windBp = ctx.createBiquadFilter(); g.windBp.type = 'bandpass'; g.windBp.frequency.value = 1200; g.windBp.Q.value = 0.7;
    g.windBody = ctx.createGain(); g.windBody.gain.value = 0;
    g.windHiss = ctx.createGain(); g.windHiss.gain.value = 0;
    g.windPan = panner(ctx, 0, 2, 0, 4, 0.5, 400, 'equalpower');     // the wind is around the listener
    wind.connect(g.windLp).connect(g.windBody).connect(g.windPan);
    wind.connect(g.windBp).connect(g.windHiss).connect(g.windPan);
    g.windPan.connect(g.bus);
    wind.start();

    // the leaves: a dry, bright rustle that only answers a real gust
    const leaf = ctx.createBufferSource(); leaf.buffer = g.white; leaf.loop = true;
    g.leafBp = ctx.createBiquadFilter(); g.leafBp.type = 'bandpass'; g.leafBp.frequency.value = 3200; g.leafBp.Q.value = 0.9;
    g.leaf = ctx.createGain(); g.leaf.gain.value = 0;
    leaf.connect(g.leafBp).connect(g.leaf).connect(g.bus);
    leaf.start();

    // the rain: on the ground (a wide hiss) and on the roof (a patter)
    const rain = ctx.createBufferSource(); rain.buffer = g.white; rain.loop = true;
    g.rainGroundBp = ctx.createBiquadFilter(); g.rainGroundBp.type = 'bandpass'; g.rainGroundBp.frequency.value = 2400; g.rainGroundBp.Q.value = 0.45;
    g.rainRoofBp = ctx.createBiquadFilter(); g.rainRoofBp.type = 'bandpass'; g.rainRoofBp.frequency.value = 900; g.rainRoofBp.Q.value = 1.1;
    g.rainGround = ctx.createGain(); g.rainGround.gain.value = 0;
    g.rainRoof = ctx.createGain(); g.rainRoof.gain.value = 0;
    g.rainPan = panner(ctx, 0, 2, 0, 3, 0.6, 300, 'equalpower');
    rain.connect(g.rainGroundBp).connect(g.rainGround).connect(g.rainPan);
    rain.connect(g.rainRoofBp).connect(g.rainRoof).connect(g.rainPan);
    g.rainPan.connect(g.bus);
    rain.start();

    // the lake: a band of water noise, its level swelling with the waves
    const lake = ctx.createBufferSource(); lake.buffer = g.white; lake.loop = true;
    g.lakeBp = ctx.createBiquadFilter(); g.lakeBp.type = 'bandpass'; g.lakeBp.frequency.value = 620; g.lakeBp.Q.value = 0.8;
    g.lake = ctx.createGain(); g.lake.gain.value = 0;
    g.lakeSwell = ctx.createGain(); g.lakeSwell.gain.value = 1;      // the swell, driven by a slow LFO
    g.lakeLfo = ctx.createOscillator(); g.lakeLfo.type = 'sine'; g.lakeLfo.frequency.value = 0.17;
    g.lakeLfoDepth = ctx.createGain(); g.lakeLfoDepth.gain.value = 0.35;
    g.lakePan = panner(ctx, 0, 0, 30, 14, 0.85, 400, 'equalpower'); // the shore, in the direction of the water
    g.lakeLfo.connect(g.lakeLfoDepth).connect(g.lakeSwell.gain);
    lake.connect(g.lakeBp).connect(g.lake).connect(g.lakeSwell).connect(g.lakePan);
    g.lakePan.connect(g.bus);
    lake.start(); g.lakeLfo.start();

    // the fires: the hearth in the cabin and the fire pit on the lawn
    const fire = ctx.createBufferSource(); fire.buffer = g.brown; fire.loop = true;
    g.hearthLp = ctx.createBiquadFilter(); g.hearthLp.type = 'lowpass'; g.hearthLp.frequency.value = 420; g.hearthLp.Q.value = 0.7;
    g.pitLp = ctx.createBiquadFilter(); g.pitLp.type = 'lowpass'; g.pitLp.frequency.value = 700; g.pitLp.Q.value = 0.7;
    g.hearth = ctx.createGain(); g.hearth.gain.value = 0;
    g.pit = ctx.createGain(); g.pit.gain.value = 0;
    g.hearthPan = panner(ctx, FIREPLACE.fireX, 3.5, FIREPLACE.zc, 3, 0.7);
    g.pitPan = panner(ctx, PROPS.firePit.x, 2.6, PROPS.firePit.z, 3, 0.8);
    fire.connect(g.hearthLp).connect(g.hearth).connect(g.hearthPan);
    fire.connect(g.pitLp).connect(g.pit).connect(g.pitPan);
    g.hearthPan.connect(g.bus); g.pitPan.connect(g.bus);
    fire.start();

    // the woods around the listener, for the night sounds
    g.far = panner(ctx, 0, 2, -16, 8, 1.2, 400, 'equalpower');
    g.far.connect(g.bus);
  } catch (e) {
    console.warn('audio: could not build the graph', e);
    return null;
  }
  return g;
}

// ---- one-shot voices ----------------------------------------------------------------------------------------

// A voice: an oscillator with a pitch contour (a list of [time, frequency] steps) and a shaped envelope.
function tone(ctx, out, o) {
  const at = o.at, dur = o.dur, amp = o.amp ?? 0.1;
  const osc = ctx.createOscillator();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(o.f0, at);
  if (o.pts) for (const [dt, f] of o.pts) osc.frequency.linearRampToValueAtTime(f, at + dt);
  if (o.vib) {
    const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = o.vib[0];
    const lg = ctx.createGain(); lg.gain.value = o.vib[1];
    lfo.connect(lg).connect(osc.frequency);
    lfo.start(at); lfo.stop(at + dur + 0.05);
  }
  const g = ctx.createGain();
  const atk = o.atk ?? 0.015;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, amp), at + atk);
  const hold = Math.max(atk + 0.005, o.hold ?? dur * 0.55);
  g.gain.setValueAtTime(Math.max(0.0002, amp), at + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g); g.connect(out);
  osc.start(at); osc.stop(at + dur + 0.03);
  return osc;
}

// A burst of filtered noise: rain drops, gravel, the swish of grass.
function noiseBurst(ctx, out, o) {
  const at = o.at, dur = o.dur;
  const src = ctx.createBufferSource();
  src.buffer = o.buffer;
  const f = ctx.createBiquadFilter();
  f.type = o.type || 'bandpass';
  f.frequency.setValueAtTime(o.freq, at);
  if (o.freqTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.freqTo), at + dur);
  f.Q.value = o.q ?? 1;
  const g = ctx.createGain();
  const amp = o.amp ?? 0.1;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, amp), at + (o.atk ?? 0.003));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(out);
  const span = Math.max(0.05, src.buffer.duration - 0.05);
  src.start(at, Math.max(0, (o.offset ?? 0) % span)); src.stop(at + dur + 0.02);
  return src;
}

// ---- the calls -----------------------------------------------------------------------------------------------

// Canada goose: a nasal two-note honk. The second note is lower and longer, and the buzz of the nasal tract rides on it.
function nasal(ctx, out, at, f0, dur, amp) {
  const car = ctx.createOscillator(); car.type = 'sawtooth'; car.frequency.setValueAtTime(f0, at);
  const car2 = ctx.createOscillator(); car2.type = 'sawtooth'; car2.frequency.setValueAtTime(f0 * 2.02, at);
  const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 520; f1.Q.value = 3.2;
  const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1350; f2.Q.value = 2.4;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(amp, at + 0.03);
  g.gain.setValueAtTime(amp, at + dur * 0.6);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  car.connect(f1).connect(g); car2.connect(f2).connect(g);
  g.connect(out);
  car.start(at); car.stop(at + dur + 0.02);
  car2.start(at); car2.stop(at + dur + 0.02);
  return car2;
}

// Mallard hen: a run of quacks, each one lower than the last.
function quack(ctx, out, at, f0, dur, amp) {
  const car = ctx.createOscillator(); car.type = 'sawtooth';
  car.frequency.setValueAtTime(f0, at);
  car.frequency.linearRampToValueAtTime(f0 * 0.86, at + dur);
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(amp, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  car.connect(f).connect(g).connect(out);
  car.start(at); car.stop(at + dur + 0.02);
  return car;
}

// The loon: a slow rise, a hold, then a long fall - the wail of a common loon.
function loonCall(ctx, out, t0, v) {
  const dur = 3.9;
  const f = (t) => (t < 1.35 ? 430 + (980 - 430) * (t / 1.35)
    : t < 2.05 ? 980
    : 980 - (980 - 520) * Math.min(1, (t - 2.05) / 1.65));
  let last = null;
  for (const [mul, amp] of [[1, 0.30], [2, 0.11], [3, 0.04]]) {
    const osc = ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(f(0) * mul, t0);
    osc.frequency.linearRampToValueAtTime(f(1.35) * mul, t0 + 1.35);      // the slow rise, on this harmonic's own contour
    osc.frequency.setValueAtTime(f(2.05) * mul, t0 + 2.05);              // the hold
    osc.frequency.linearRampToValueAtTime(f(3.7) * mul, t0 + 3.7);        // the long fall
    const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 5.5;
    const lg = ctx.createGain(); lg.gain.value = 7;
    lfo.connect(lg).connect(osc.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp * v, t0 + 0.15);
    g.gain.setValueAtTime(amp * v, t0 + 1.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(out);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
    lfo.start(t0); lfo.stop(t0 + dur + 0.05);
    last = osc;
  }
  return last;
}

// Birdsong. Each species gets the real shape of its call.
const CALLS = {
  // goose: a nasal two-note honk - honk, then honk lower.
  goose(ctx, out, t0, v) {
    nasal(ctx, out, t0, 420, 0.26, 0.34 * v);
    return nasal(ctx, out, t0 + 0.33, 330, 0.40, 0.38 * v);
  },
  // mallard: descending quacks.
  mallard(ctx, out, t0, v) {
    const f = [530, 494, 458, 424];
    let last = null;
    for (let i = 0; i < f.length; i++) last = quack(ctx, out, t0 + i * 0.185, f[i], 0.15, 0.26 * v);
    return last;
  },
  // gull: the laughing "kee-ow" - a run of syllables, each one falling.
  gull(ctx, out, t0, v) {
    const syl = [[1990, 0.07, 2050], [2380, 0.16, 1420], [2050, 0.07, 2100], [2400, 0.16, 1440], [2080, 0.07, 2130], [2420, 0.18, 1380]];
    let t = t0, last = null;
    for (const [f0, dur, f1] of syl) {
      last = tone(ctx, out, { at: t, dur, amp: 0.16 * v, f0, type: 'sawtooth', atk: 0.01, hold: dur * 0.5, pts: [[dur, f1]] });
      t += dur + 0.045;
    }
    return last;
  },
  // chickadee: "fee-bee" (two clear notes, the second higher) or "chick-a-dee-dee-dee".
  chickadee(ctx, out, t0, v) {
    let last = null;
    if (hash2i(S.tick, 71) < 0.5) {
      last = tone(ctx, out, { at: t0, dur: 0.14, amp: 0.13 * v, f0: 3480, type: 'sine', atk: 0.01, hold: 0.11 });
      last = tone(ctx, out, { at: t0 + 0.17, dur: 0.18, amp: 0.13 * v, f0: 4060, type: 'sine', atk: 0.01, hold: 0.14 });
    } else {
      last = tone(ctx, out, { at: t0, dur: 0.10, amp: 0.13 * v, f0: 2620, type: 'sine', atk: 0.008, hold: 0.08 });
      last = tone(ctx, out, { at: t0 + 0.13, dur: 0.13, amp: 0.12 * v, f0: 3420, type: 'sine', atk: 0.008, hold: 0.10 });
      last = tone(ctx, out, { at: t0 + 0.29, dur: 0.16, amp: 0.12 * v, f0: 3680, type: 'sine', atk: 0.008, hold: 0.13 });
      last = tone(ctx, out, { at: t0 + 0.48, dur: 0.22, amp: 0.11 * v, f0: 3680, type: 'sine', atk: 0.008, hold: 0.19 });
    }
    return last;
  },
  // cardinal: a clear whistle slurred DOWN, twice - "cheer cheer".
  cardinal(ctx, out, t0, v) {
    let last = null;
    for (let i = 0; i < 2; i++) {
      const at = t0 + i * 0.52;
      last = tone(ctx, out, { at, dur: 0.34, amp: 0.16 * v, f0: 3400, type: 'sine', atk: 0.02, hold: 0.28, pts: [[0.30, 2380]] });
    }
    return last;
  },
  // owl: two soft notes in the night.
  owl(ctx, out, t0, v) {
    tone(ctx, out, { at: t0, dur: 0.45, amp: 0.20 * v, f0: 400, type: 'sine', atk: 0.08, hold: 0.36, vib: [4.5, 5] });
    return tone(ctx, out, { at: t0 + 0.72, dur: 0.6, amp: 0.17 * v, f0: 372, type: 'sine', atk: 0.08, hold: 0.5, vib: [4.5, 5] });
  },
};

// ---- the events ---------------------------------------------------------------------------------------------

function birdCall(d) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const sp = String(d.species || 'chickadee').toLowerCase();
  const p = panner(ctx, d.x ?? 0, d.y ?? 8, d.z ?? 0, 6, 0.6, 400);
  p.connect(g.bus);
  const t0 = now() + 0.02;
  const v = clamp(d.v ?? 1, 0, 2);
  const last = sp === 'loon' ? loonCall(ctx, p, t0, v) : (CALLS[sp] ? CALLS[sp](ctx, p, t0, v) : CALLS.chickadee(ctx, p, t0, v));
  freed(p, last);
}

// Wind chimes: the tubes ring only when a tube really collides with another one.
function chime(d) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const p = panner(ctx, d.x ?? 0, d.y ?? 5.2, d.z ?? 8.6, 2.5, 1.0);
  p.connect(g.bus);
  const t0 = now() + 0.01;
  const v = clamp(d.v ?? 0.5, 0, 1.5);
  const idx = Number.isFinite(d.tube) ? Math.floor(d.tube) % CHIME_TUBES.length
    : Math.floor(hash2i(S.tick, 11) * CHIME_TUBES.length);
  const f0 = CHIME_TUBES[(idx + CHIME_TUBES.length) % CHIME_TUBES.length];
  const parts = [[1, 1, 2.6], [2.0, 0.42, 1.5], [3.01, 0.20, 0.9], [4.18, 0.09, 0.55]];
  let last = null;
  for (const [m, a, dec] of parts) {
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = f0 * m;
    const gg = ctx.createGain();
    gg.gain.setValueAtTime(0.0001, t0);
    gg.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.12 * a * v), t0 + 0.004);
    gg.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);
    osc.connect(gg).connect(p);
    osc.start(t0); osc.stop(t0 + dec + 0.05);
    last = osc;
  }
  freed(p, last);
}

// Footsteps: the surface under the foot decides the sound.
function footstep(d) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const cam = G.camera;
  const x = cam ? cam.position.x : 0, y = cam ? cam.position.y : 0, z = cam ? cam.position.z : 0;
  const p = panner(ctx, x, y - 1.2, z, 1.2, 0.4, 60, 'equalpower');
  p.connect(g.bus);
  const t0 = now() + 0.005;
  const surf = String(d.surface || 'snow').toLowerCase();
  const hard = d.run ? 1.25 : 1;                       // running steps are louder
  const buf = g.spk;
  const off = hash2i(S.tick, 23) * 1.5;
  let last = null;
  if (surf === 'boards') {
    // a hollow knock on the boards: the thump of the foot, the resonance of the board, the click of the heel
    last = tone(ctx, p, { at: t0, dur: 0.10, amp: 0.26 * hard, f0: 120, type: 'sine', atk: 0.004, hold: 0.02 });
    last = noiseBurst(ctx, p, { at: t0, dur: 0.07, amp: 0.16 * hard, freq: 430, q: 2.6, type: 'bandpass', buffer: buf, offset: off });
    last = noiseBurst(ctx, p, { at: t0 + 0.012, dur: 0.03, amp: 0.07 * hard, freq: 2100, q: 1.0, type: 'highpass', buffer: buf, offset: off + 0.4 });
  } else if (surf === 'gravel') {
    // a scatter of small stones
    for (let i = 0; i < 6; i++) {
      const at = t0 + i * 0.014 + hash2i(S.tick, 50 + i) * 0.02;
      last = noiseBurst(ctx, p, { at, dur: 0.02, amp: (0.10 - i * 0.012) * hard, freq: 3400, q: 0.9, type: 'highpass', buffer: buf, offset: off + i * 0.13 });
    }
  } else if (surf === 'stone') {
    // a hard click with a short ring
    last = noiseBurst(ctx, p, { at: t0, dur: 0.035, amp: 0.16 * hard, freq: 1500, q: 0.9, type: 'highpass', buffer: buf, offset: off });
    last = tone(ctx, p, { at: t0, dur: 0.06, amp: 0.07 * hard, f0: 1760, type: 'sine', atk: 0.002, hold: 0.02 });
  } else if (surf === 'water') {
    // a splash: the water opens and closes
    last = noiseBurst(ctx, p, { at: t0, dur: 0.32, amp: 0.15 * hard, freq: 600, freqTo: 3000, q: 0.8, type: 'bandpass', buffer: buf, offset: off, atk: 0.02 });
    last = noiseBurst(ctx, p, { at: t0 + 0.05, dur: 0.22, amp: 0.09 * hard, freq: 2600, freqTo: 900, q: 1.0, type: 'bandpass', buffer: buf, offset: off + 0.3 });
  } else if (surf === 'grass') {
    // a swish: the blades bend and spring back
    last = noiseBurst(ctx, p, { at: t0, dur: 0.14, amp: 0.13 * hard, freq: 2100, freqTo: 1400, q: 1.1, type: 'bandpass', buffer: buf, offset: off });
    last = noiseBurst(ctx, p, { at: t0 + 0.02, dur: 0.06, amp: 0.06 * hard, freq: 3400, q: 1.4, type: 'bandpass', buffer: buf, offset: off + 0.5 });
  } else {
    // snow: a soft crunch. The snow is a filter of its own, so the step is dull and quiet.
    for (let i = 0; i < 7; i++) {
      const at = t0 + i * 0.019 + hash2i(S.tick, 30 + i) * 0.012;
      last = noiseBurst(ctx, p, { at, dur: 0.035, amp: (0.09 - i * 0.008) * hard, freq: 760, q: 0.9, type: 'lowpass', buffer: buf, offset: off + i * 0.11 });
    }
    last = noiseBurst(ctx, p, { at: t0, dur: 0.05, amp: 0.10 * hard, freq: 240, q: 0.8, type: 'lowpass', buffer: buf, offset: off + 0.7 });
  }
  freed(p, last);
}

// A wooden creak: the rocking chair, a door, a stair.
function creak(d) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const cam = G.camera;
  const p = panner(ctx, d.x ?? (cam ? cam.position.x : 0), d.y ?? 1.5, d.z ?? (cam ? cam.position.z : 0), 2.5, 1.0, 120, 'equalpower');
  p.connect(g.bus);
  const t0 = now() + 0.01;
  const dur = 0.35 + (d.v ?? 0.5) * 0.9;
  const f0 = 180 + hash2i(S.tick, 61) * 320;
  const osc = ctx.createOscillator(); osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(f0, t0);
  osc.frequency.linearRampToValueAtTime(f0 * (1.15 + hash2i(S.tick, 62) * 0.5), t0 + dur * 0.5);
  osc.frequency.linearRampToValueAtTime(f0 * 0.8, t0 + dur);
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 620; f.Q.value = 5.5;
  const gg = ctx.createGain();
  gg.gain.setValueAtTime(0.0001, t0);
  gg.gain.linearRampToValueAtTime(0.10 * (d.v ?? 0.5) + 0.02, t0 + dur * 0.3);
  gg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  // the stick-slip of wood on wood: a slow tremolo
  const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 9 + hash2i(S.tick, 63) * 12;
  const lg = ctx.createGain(); lg.gain.value = 0.05;
  lfo.connect(lg).connect(gg.gain);
  osc.connect(f).connect(gg).connect(p);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
  lfo.start(t0); lfo.stop(t0 + dur + 0.05);
  freed(p, osc);
}

// A door: the latch, the swing, the frame.
function door(d) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const cam = G.camera;
  const p = panner(ctx, d.x ?? (cam ? cam.position.x : 0), 1.4, d.z ?? (cam ? cam.position.z : 0), 2.5, 1.0, 120, 'equalpower');
  p.connect(g.bus);
  const t0 = now() + 0.01;
  // the latch clicks
  noiseBurst(ctx, p, { at: t0, dur: 0.02, amp: 0.07, freq: 2600, q: 1.2, type: 'highpass', buffer: g.spk, offset: 0.2 });
  // then the leaf swings
  creak({ x: d.x, y: d.y, z: d.z, v: 0.45 });
  if (!d.open) noiseBurst(ctx, p, { at: t0 + 0.55, dur: 0.05, amp: 0.10, freq: 180, q: 1.6, type: 'lowpass', buffer: g.spk, offset: 0.6 });
}

// A drop that landed: the small plink of water on wood or stone.
function drip(d) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const p = panner(ctx, d.x ?? 0, d.y ?? 1, d.z ?? 0, 2, 1.1, 90, 'equalpower');
  p.connect(g.bus);
  const t0 = now() + 0.005;
  const f0 = 620 + hash2i(S.tick, 76) * 420;
  tone(ctx, p, { at: t0, dur: 0.11, amp: 0.10, f0, type: 'sine', atk: 0.002, hold: 0.01, pts: [[0.05, f0 * 2.1]] });
  noiseBurst(ctx, p, { at: t0, dur: 0.012, amp: 0.035, freq: 3200, q: 1.0, type: 'highpass', buffer: g.spk, offset: 0.9 });
}

// Thunder: the flash is instant, the sound arrives after the distance divided by 343 m/s.
function thunder(dist, arrived) {
  const g = audio.graph; if (!g) return;
  const ctx = g.ctx;
  const t = now();
  let at;
  if (!arrived && S.flashSeen && Math.abs(S.flashDist - dist) < 1 && t - S.flashAt < 4) {
    at = S.flashAt + dist / SPEED_OF_SOUND;          // exactly the travel time after the flash we saw
    if (at < t) at = t;
  } else {
    at = t + dist / SPEED_OF_SOUND;                  // the rule on its own: the sound travels 343 m/s
  }
  const near = clamp(1 - dist / 3000, 0, 1);
  const dur = 1.6 + dist / 900;                      // a far thunder rolls for longer
  // the rumble: brown noise through a lowpass that closes with the distance
  const src = ctx.createBufferSource(); src.buffer = g.brown; src.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.setValueAtTime(clamp(1400 - dist * 0.35, 90, 1400), at);
  lp.frequency.exponentialRampToValueAtTime(clamp(300 - dist * 0.05, 60, 300), at + dur);
  lp.Q.value = 0.6;
  const gg = ctx.createGain();
  const amp = 0.34 * (0.35 + 0.65 * near);
  gg.gain.setValueAtTime(0.0001, at);
  gg.gain.linearRampToValueAtTime(amp, at + 0.03);
  gg.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(lp).connect(gg).connect(g.bus);
  src.start(at); src.stop(at + dur + 0.1);
  // the body: a slow swell under the crack
  tone(ctx, g.bus, { at, dur: dur * 0.8, amp: 0.16 * amp, f0: 48, type: 'sine', atk: 0.12, hold: dur * 0.3 });
  // a close strike cracks
  if (near > 0.55) {
    noiseBurst(ctx, g.bus, { at, dur: 0.22, amp: 0.16 * near, freq: 900, freqTo: 200, q: 0.8, type: 'bandpass', buffer: g.spk, offset: 0.3 });
  }
}

// ---- the night -----------------------------------------------------------------------------------------------

// A cricket: a sharp pulse train, in bursts of three to five.
function cricket(ctx, out, at, amp) {
  const car = ctx.createOscillator(); car.type = 'square'; car.frequency.value = 4600;
  const gate = ctx.createGain(); gate.gain.value = 0.5;
  const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 27;
  const lg = ctx.createGain(); lg.gain.value = 0.5;
  lfo.connect(lg).connect(gate.gain);
  const burst = ctx.createGain();
  burst.gain.setValueAtTime(0.0001, at);
  burst.gain.linearRampToValueAtTime(amp, at + 0.01);
  burst.gain.setValueAtTime(amp, at + 0.18);
  burst.gain.exponentialRampToValueAtTime(0.0001, at + 0.30);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 4600; bp.Q.value = 2.5;
  car.connect(bp).connect(gate).connect(burst).connect(out);
  car.start(at); car.stop(at + 0.34);
  lfo.start(at); lfo.stop(at + 0.34);
}

// A frog: a low croak, a pulse train on a rough carrier.
function frog(ctx, out, at, amp) {
  const car = ctx.createOscillator(); car.type = 'sawtooth'; car.frequency.value = 190;
  const gate = ctx.createGain(); gate.gain.value = 0.5;
  const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 22;
  const lg = ctx.createGain(); lg.gain.value = 0.5;
  lfo.connect(lg).connect(gate.gain);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.Q.value = 1.2;
  const burst = ctx.createGain();
  burst.gain.setValueAtTime(0.0001, at);
  burst.gain.linearRampToValueAtTime(amp, at + 0.04);
  burst.gain.setValueAtTime(amp, at + 0.35);
  burst.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
  car.connect(lp).connect(gate).connect(burst).connect(out);
  car.start(at); car.stop(at + 0.6);
  lfo.start(at); lfo.stop(at + 0.6);
}

// The ice sings: a long, low, dispersive crack across the lake.
function iceSing(ctx, out, at, amp) {
  const f0 = 90 + hash2i(S.tick, 81) * 130;
  const osc = ctx.createOscillator(); osc.type = 'sine';
  osc.frequency.setValueAtTime(f0 * 2.2, at);
  osc.frequency.exponentialRampToValueAtTime(f0, at + 0.5);      // the crack disperses and the pitch falls
  osc.frequency.exponentialRampToValueAtTime(f0 * 0.55, at + 2.2);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(amp, at + 0.08);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 3.4);
  osc.connect(g).connect(out);
  osc.start(at); osc.stop(at + 3.5);
  // the second voice of the crack, a little higher and shorter
  const osc2 = ctx.createOscillator(); osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(f0 * 1.7, at + 0.18);
  osc2.frequency.exponentialRampToValueAtTime(f0 * 0.8, at + 1.4);
  const g2 = ctx.createGain();
  g2.gain.setValueAtTime(0.0001, at + 0.18);
  g2.gain.exponentialRampToValueAtTime(amp * 0.6, at + 0.28);
  g2.gain.exponentialRampToValueAtTime(0.0001, at + 1.8);
  osc2.connect(g2).connect(out);
  osc2.start(at + 0.18); osc2.stop(at + 1.9);
}

// A crackle: the snap of a burning log.
function crackle(ctx, out, at, amp, buf) {
  return noiseBurst(ctx, out, { at, dur: 0.035 + hash2i(S.tick, 91) * 0.05, amp, freq: 900 + hash2i(S.tick, 92) * 2600, q: 1.8, type: 'bandpass', buffer: buf, offset: hash2i(S.tick, 93) * 1.5 });
}

// ---- the module ---------------------------------------------------------------------------------------------

export const audio = {
  enabled: false,        // is the sound on
  started: false,        // has the AudioContext been created (only ever from start())
  ctx: null,             // the live AudioContext, if there is one
  graph: null,           // the current graph (the one update() drives)
  stats: { updates: 0, lastMs: 0, avgMs: 0 },

  // Called from a user gesture. Creates the AudioContext and the graph. Safe to call twice.
  start() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended' && this.ctx.resume) { try { this.ctx.resume(); } catch (e) { /* not allowed yet */ } }
      return this.graph;
    }
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AC) return null;                                  // no Web Audio: the site stays quiet, it does not break
    let ctx = null;
    try { ctx = new AC(); } catch (e) { return null; }
    this.ctx = ctx;
    this.started = true;
    const g = this.build(ctx);
    // starting from a user gesture means the user wants sound: it fades in, and setEnabled(false) cancels that fade
    this.enabled = true;
    if (g) fadeTo(g.master.gain, 1, ctx, 0.4);
    if (g && ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (e) { /* wait for a gesture */ } }
    return g;
  },

  // The master fade, about 0.4 s.
  setEnabled(on) {
    const want = !!on;
    if (want && !this.started) this.start();               // a gesture is implied
    this.enabled = want;
    const g = this.graph;
    if (g && g.master) fadeTo(g.master.gain, want ? 1 : 0, g.ctx, 0.4);
  },

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  },

  // Builds the sound world on any BaseAudioContext (the tests render it through an OfflineAudioContext).
  build(ctx) {
    const g = buildGraph(ctx);
    if (g) {
      this.graph = g;
      S.ctx = ctx;
      S.graph = g;
      S.offline = typeof ctx.startRendering === 'function';   // an offline context has no running clock
      S.time = 0;
      S.tick = 0;
      S.nextCricket = S.nextFrog = S.nextOwl = S.nextIce = S.nextDrop = S.nextCrackle = 0;
      S.flashSeen = false;
    }
    return g;
  },

  // Every frame. Registered with G.add. Costs well under 0.3 ms.
  update(dt) {
    const g = this.graph;
    if (!g) return;                     // not started: there is no graph to drive
    if (!this.enabled) return;          // muted: nothing to drive
    const t0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    const ctx = g.ctx;
    if (S.offline) S.time += Math.min(0.25, Math.max(0, dt || 0));
    const cam = G.camera;
    const px = cam ? cam.position.x : 0, py = cam ? cam.position.y : 1.6, pz = cam ? cam.position.z : 0;
    const inside = !!G.inside;
    const climate = G.climate || {};

    // the listener is the camera
    if (cam) {
      const L = ctx.listener;
      _v.set(0, 0, -1).applyQuaternion(cam.quaternion);      // the camera looks down its own -Z
      _u.set(0, 1, 0).applyQuaternion(cam.quaternion);
      const last = g.last.listener;
      if (!last || Math.abs(last[0] - px) > 1e-4 || Math.abs(last[1] - py) > 1e-4 || Math.abs(last[2] - pz) > 1e-4 ||
          Math.abs(last[3] - _v.x) > 1e-4 || Math.abs(last[4] - _v.y) > 1e-4 || Math.abs(last[5] - _v.z) > 1e-4 ||
          Math.abs(last[6] - _u.x) > 1e-4 || Math.abs(last[7] - _u.y) > 1e-4 || Math.abs(last[8] - _u.z) > 1e-4) {
        g.last.listener = [px, py, pz, _v.x, _v.y, _v.z, _u.x, _u.y, _u.z];
        setPos(L, px, py, pz);
        setOri(L, _v.x, _v.y, _v.z, _u.x, _u.y, _u.z);
      }
    }

    // --- the wind where the listener stands: G.wind.windAt at the camera, gusts and lulls included
    let v = 0;
    if (G.wind) {
      const w = G.wind.windAt(px, py, pz, _w);
      v = Math.hypot(w.x, w.z);
    }
    const drag = v * v;                                       // the drag power is u|u|, so the level goes with the square
    const windLevel = sat(drag / 81);
    posTo(g, 'wind', g.windPan, px, py, pz);
    posTo(g, 'rain', g.rainPan, px, py, pz);

    // --- the gust that reaches the trees around the listener
    let vTree = 0;
    if (G.wind && !inside) {
      for (const o of TREE_SAMPLES) {
        G.wind.windAt(px + o[0], CANOPY, pz + o[1], _w2);
        const s = Math.hypot(_w2.x, _w2.z);
        if (s > vTree) vTree = s;
      }
    }
    const leafLevel = sat(climate.leaf ?? 0) * sat((vTree * vTree) / 49);

    // --- the rain: on the ground and on the roof
    const rainLevel = sat((climate.rain ?? 0) / 8);
    const roof = inside ? 0 : roofOver(px, pz);

    // --- the lake: louder near the shore and in the wind, silent under ice
    const ice = (climate.cover ?? 0) > 0.5 ? 4 : 0;
    const shore = Math.max(0, lakeDist(px, pz));
    const lakeLevel = ice > 4 ? 0 : (0.25 + 0.75 * sat(v / 7));
    // the source sits on the shore, in the direction of the water
    const dx = LAKE_CENTRE.x - px, dz = LAKE_CENTRE.z - pz;
    const dl = Math.hypot(dx, dz) || 1;
    posTo(g, 'lake', g.lakePan, px + dx / dl * shore, 0, pz + dz / dl * shore);
    rampTo(g, 'lake', g.lake.gain, 1.40 * lakeLevel * (inside ? 0.4 : 1), ctx, 0.3);
    rampTo(g, 'lakeSwell', g.lakeLfoDepth.gain, 0.18 + 0.5 * sat(v / 8), ctx, 0.3);

    // --- the fires, following the one flicker signal
    const fire = G.fire || { flicker: 1, hearth: 0, pit: 0 };
    const flick = clamp(fire.flicker ?? 1, 0, 2);
    const hearth = sat(fire.hearth ?? 0) * flick;
    const pit = sat(fire.pit ?? 0) * flick;

    // --- the mix
    const shelter = inside ? 0.6 : 1;               // the cabin walls take the wind down
    rampTo(g, 'windBody', g.windBody.gain, 1.69 * windLevel * shelter, ctx, 0.10);
    rampTo(g, 'windHiss', g.windHiss.gain, 0.41 * windLevel * shelter, ctx, 0.10);
    rampTo(g, 'windTone', g.windBp.frequency, 900 + 95 * v, ctx, 0.2);
    rampTo(g, 'leaf', g.leaf.gain, 0.35 * leafLevel, ctx, 0.15);
    rampTo(g, 'rainGround', g.rainGround.gain, 0.11 * rainLevel * (inside ? 0.3 : 1), ctx, 0.2);
    rampTo(g, 'rainRoof', g.rainRoof.gain, 0.11 * rainLevel * roof, ctx, 0.2);
    rampTo(g, 'hearth', g.hearth.gain, 0.25 * hearth, ctx, 0.12);
    rampTo(g, 'pit', g.pit.gain, 0.25 * pit, ctx, 0.12);

    // --- snow on the ground muffles the high frequencies outdoors; indoors muffles them more
    const snowCm = climate.snow ?? 0;
    let cut = 18000;
    if (!inside && snowCm > 0) cut = Math.min(cut, 12000 - 260 * snowCm);
    if (inside) cut = Math.min(cut, 2600);
    rampTo(g, 'muffle', g.muffle.frequency, clamp(cut, 700, 18000), ctx, 0.4);

    // --- the valley answers: less reverb inside the cabin than out in the open
    rampTo(g, 'wet', g.wet.gain, inside ? 0.10 : 0.26, ctx, 0.5);

    // --- the lightning flash, so the thunder can be placed exactly dist/343 s after it
    if (climate.flash > 0.5 && !S.flashSeen) { S.flashSeen = true; S.flashAt = now(); S.flashDist = climate.flashDist || 0; }
    else if (S.flashSeen && (climate.flash ?? 0) < 0.05) S.flashSeen = false;

    // --- the things that happen on their own: crickets, frogs, the owl, the ice, drops, crackles
    const night = (G.sky && G.sky.night > 0.3) || (climate.hour ?? 12) < 5.5 || (climate.hour ?? 12) > 20.5;
    const T = climate.T ?? 0;
    const t = now();
    posTo(g, 'far', g.far, px + 14, 2, pz - 16);

    if (night && T > 4) {                                   // crickets sing in the warm season
      if (t >= S.nextCricket) {
        S.nextCricket = t + 0.35 + hash2i(S.tick, 101) * 0.5;
        cricket(ctx, g.far, t + 0.02, 0.022);
      }
    }
    if (night && T > 6 && lakeLevel > 0) {                   // frogs at the water
      if (t >= S.nextFrog) {
        S.nextFrog = t + 1.6 + hash2i(S.tick, 102) * 2.4;
        frog(ctx, g.far, t + 0.02, 0.03);
      }
    }
    if (night && T < 14) {                                  // an owl in the woods
      if (t >= S.nextOwl) {
        S.nextOwl = t + 7 + hash2i(S.tick, 103) * 13;
        CALLS.owl(ctx, g.far, t + 0.02, 0.16);
      }
    }
    if (ice > 4 && T < -8 && night) {                       // the ice sings on a very cold night
      if (t >= S.nextIce) {
        S.nextIce = t + 5 + hash2i(S.tick, 104) * 11;
        iceSing(ctx, g.far, t + 0.02, 0.06);
      }
    }
    if (rainLevel > 0.05 && !inside) {                      // close individual drops
      if (t >= S.nextDrop) {
        S.nextDrop = t + (0.05 + hash2i(S.tick, 105) * 0.5) / rainLevel;
        const a = hash2i(S.tick, 106) * Math.PI * 2, r = 0.6 + hash2i(S.tick, 107) * 2.4;
        const dp = panner(ctx, px + Math.cos(a) * r, py - 1.4, pz + Math.sin(a) * r, 1.2, 1.2, 40, 'equalpower');
        dp.connect(g.bus);
        const src = noiseBurst(ctx, dp, { at: t + 0.01, dur: 0.02, amp: 0.05, freq: 2600 + hash2i(S.tick, 108) * 2200, q: 1.2, type: 'bandpass', buffer: g.spk, offset: hash2i(S.tick, 109) * 1.5 });
        freed(dp, src);
      }
    }
    if (hearth > 0.04 || pit > 0.04) {                      // the fire crackles
      const level = Math.max(hearth, pit);
      if (t >= S.nextCrackle) {
        S.nextCrackle = t + 0.04 + (1 - level) * 0.5 + hash2i(S.tick, 111) * 0.12;
        const src = (hearth >= pit) ? g.hearthPan : g.pitPan;
        crackle(ctx, src, t + 0.01, 0.05 + 0.10 * level * flick, g.spk);
      }
    }

    S.tick++;
    this.stats.updates++;
    const ms = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    this.stats.lastMs = ms;
    this.stats.avgMs = this.stats.avgMs * 0.95 + ms * 0.05;
  },
};

// The roof over the listener: the lean-to over the east porch, and the porch deck under the main roof.
function roofOver(x, z) {
  if (LEANTO.x0 <= x && x <= LEANTO.x1 && LEANTO.z0 <= z && z <= LEANTO.z1) return 1.0;        // the lean-to
  if (DECK.westX <= x && x <= DECK.eastX && DECK.northZ <= z && z <= DECK.frontZ) return 0.8;   // the porch deck
  return 0.3;                                                                                  // open air
}

// The lightning calls us when its own delay is over; the thunder still lands exactly dist/343 s after the flash.
G.onThunder = (dist) => thunder(dist || 1200, false);

events.on('bird', (d) => birdCall(d || {}));
events.on('chime', (d) => chime(d || {}));
events.on('step', (d) => footstep(d || {}));
events.on('creak', (d) => creak(d || {}));
events.on('door', (d) => door(d || {}));
events.on('dripHit', (d) => drip(d || {}));
events.on('thunder', (d) => thunder((d && d.dist) || 1200, true));

register('audio', async (progress) => {
  progress(0.3, 'Tuning the wind');
  // the update runs every frame; the graph only exists after start(), so nothing is created before a gesture
  G.add((dt) => audio.update(dt));
  G.tests.audio = () => ({
    ok: true,
    started: audio.started, enabled: audio.enabled,
    graph: !!audio.graph,
    updates: audio.stats.updates,
    updateMs: +audio.stats.avgMs.toFixed(4),
  });
});
