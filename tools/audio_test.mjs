// audio_test.mjs - the audio system under test.
//
// Everything is measured, nothing is listened to:
//   * three scenes (calm, breezy, storm) rendered through an OfflineAudioContext: RMS and peak, nothing NaN, nothing silent.
//   * the thunder delay against dist / 343 m/s.
//   * the pitch contour of the bird calls (the loon rises, holds and falls; the goose has two notes; the mallard descends;
//     the cardinal slurs down).
//   * the chimes sound only after a 'chime' event, and a footstep differs by surface.
//   * nothing is created before start(), and update() is a no-op while the sound is off.
//   * the page loads with no console errors.
//
// The page is served and driven through tools/lib.mjs (serve + launch, the same helpers shot.mjs uses). It is opened with
// capture=1&ui=0&mods=audio (plus q=low, because the site has to boot under software rendering here) and the measurements
// are taken once the site has booted, so the page and the module share one globals.js.
import { launch, serve } from './lib.mjs';

let failures = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failures++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '   ' + detail : ''));
}

// ---- the page-side helpers ----------------------------------------------------------------------------------
// Injected into the page: the analysis tools, the scene renderer and the per-mode measurements.
const PAGE_SRC = String.raw`
window.__at = (function () {
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const ur = re[i + k], ui = im[i + k];
          const ar = re[i + k + len / 2], ai = re[i + k + len / 2];
          const vr = ar * cr - ai * ci, vi = ar * ci + ai * cr;
          re[i + k] = ur + vr; im[i + k] = ui + vi;
          re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
          const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }
  function frames(data, rate, win, hop) {
    const hann = new Float32Array(win);
    for (let i = 0; i < win; i++) hann[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (win - 1)));
    const out = [];
    for (let off = 0; off + win <= data.length; off += hop) {
      const re = new Float64Array(win), im = new Float64Array(win);
      for (let i = 0; i < win; i++) re[i] = data[off + i] * hann[i];
      fft(re, im);
      const mags = new Float64Array(win >> 1);
      for (let k = 0; k < (win >> 1); k++) mags[k] = Math.hypot(re[k], im[k]);
      out.push({ t: off / rate, mags: mags });
    }
    return out;
  }
  function dominant(fr, rate, win, lo, hi) {
    let best = -1, bk = 0;
    for (let k = 0; k < fr.mags.length; k++) {
      const f = k * rate / win;
      if (f < lo || f > hi) continue;
      if (fr.mags[k] > best) { best = fr.mags[k]; bk = k; }
    }
    if (bk <= 0 || bk >= fr.mags.length - 1) return bk * rate / win;
    const a = fr.mags[bk - 1], b = fr.mags[bk], c = fr.mags[bk + 1];
    const d = 0.5 * (a - c) / (a - 2 * b + c + 1e-12);
    return (bk + d) * rate / win;
  }
  function rms(a, from, to) {
    from = from || 0; to = (to === undefined || to === null) ? a.length : to;
    let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i];
    return Math.sqrt(s / Math.max(1, to - from));
  }
  function peak(a, from, to) {
    from = from || 0; to = (to === undefined || to === null) ? a.length : to;
    let p = 0; for (let i = from; i < to; i++) { const v = Math.abs(a[i]); if (v > p) p = v; }
    return p;
  }
  function db(x) { return 20 * Math.log10(Math.max(x, 1e-12)); }
  function env(a, rate, stepMs) {
    const h = Math.max(1, Math.round(rate * stepMs / 1000));
    const out = [];
    for (let i = 0; i + h <= a.length; i += h) out.push({ t: i / rate, v: rms(a, i, i + h) });
    return out;
  }
  return { fft: fft, frames: frames, dominant: dominant, rms: rms, peak: peak, db: db, env: env };
})();

window.__mods = (async function () {
  const A = (await import('/js/audio.js')).audio;
  const E = (await import('/js/events.js')).events;
  return { A: A, E: E };
})();

// Renders one scene through an OfflineAudioContext. The world state is set first, the graph is built, the module's own
// clock is stepped (so the scene evolves while it renders) and the events fire at their own times.
window.__scene = async function (spec) {
  const mods = await window.__mods;
  const A = mods.A, E = mods.E, G = window.__G;
  const rate = spec.rate || 44100;
  const dur = spec.dur || 4;
  if (spec.wind !== undefined) G.wind.settle(spec.wind, spec.angle === undefined ? 0.9 : spec.angle);
  const c = G.climate;
  for (const k of ['rain', 'snowfall', 'snow', 'ice', 'leaf', 'T', 'hour', 'flash', 'precip', 'wind']) {
    if (spec[k] !== undefined) c[k] = spec[k];
  }
  if (spec.flashDist !== undefined) c.flashDist = spec.flashDist;
  if (spec.inside !== undefined) G.inside = spec.inside;
  if (spec.hearth !== undefined) G.fire.hearth = spec.hearth;
  if (spec.pit !== undefined) G.fire.pit = spec.pit;
  if (spec.flicker !== undefined) G.fire.flicker = spec.flicker;
  if (spec.night !== undefined && G.sky) G.sky.night = spec.night;
  if (spec.camera && G.camera) {
    G.camera.position.set(spec.camera[0], spec.camera[1], spec.camera[2]);
    G.camera.lookAt(spec.look ? spec.look[0] : 0, spec.look ? spec.look[1] : 4, spec.look ? spec.look[2] : 20);
    G.camera.updateMatrixWorld(true);
  }
  A.enabled = true;
  const oc = new OfflineAudioContext(2, Math.ceil(dur * rate), rate);
  const handle = A.build(oc);
  if (!handle) return null;
  const evs = (spec.events || []).slice().sort(function (a, b) { return a.at - b.at; });
  const step = spec.step || 1 / 60;
  const steps = Math.ceil(dur / step);
  let ei = 0;
  for (let i = 0; i < steps; i++) {
    A.update(step);
    const t = (i + 1) * step;
    while (ei < evs.length && evs[ei].at <= t + 1e-9) {
      const e = evs[ei++];
      if (e.type === 'thunder') { if (G.onThunder) G.onThunder(e.data.dist); }
      else E.emit(e.type, e.data);
    }
  }
  const buf = await oc.startRendering();
  const n = buf.length, c0 = buf.getChannelData(0), c1 = buf.getChannelData(1);
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (c0[i] + c1[i]) * 0.5;
  return { data: mono, rate: buf.sampleRate, dur: n / buf.sampleRate };
};

// The base of a scene (without the event) is rendered once and reused: the ambience is identical, so the difference
// between the two renders is exactly the event.
window.__cache = {};
window.__base = async function (spec) {
  const key = JSON.stringify([spec.dur, spec.wind, spec.rain, spec.snow, spec.ice, spec.leaf, spec.T, spec.hour, spec.inside, spec.camera, spec.look]);
  if (!window.__cache[key]) {
    const s = Object.assign({}, spec);
    s.events = [];
    window.__cache[key] = await window.__scene(s);
  }
  return window.__cache[key];
};

// The measurements. Every mode returns plain numbers.
window.__run = async function (spec) {
  const at = window.__at;
  const mode = spec.mode || 'levels';

  if (mode === 'levels') {
    const r = await window.__scene(spec);
    if (!r) return { error: 'no graph' };
    const d = r.data;
    let nan = 0, maxDiff = 0;
    for (let i = 0; i < d.length; i++) {
      if (!isFinite(d[i])) nan++;
      if (i > 0) { const dd = Math.abs(d[i] - d[i - 1]); if (dd > maxDiff) maxDiff = dd; }
    }
    const rms = at.rms(d), pk = at.peak(d);
    return { rms: rms, peak: pk, rmsDb: at.db(rms), peakDb: at.db(pk), nan: nan, maxDiff: maxDiff, dur: r.dur };
  }

  const base = await window.__base(spec.base);
  const withEv = await window.__scene(spec);
  if (!base || !withEv) return { error: 'no graph' };
  const n = Math.min(base.data.length, withEv.data.length);
  const diff = new Float32Array(n);
  for (let i = 0; i < n; i++) diff[i] = withEv.data[i] - base.data[i];
  const rate = withEv.rate;
  const at0 = spec.at;

  if (mode === 'thunder') {
    const e = at.env(diff, rate, 5);
    let onset = -1, peak = 0;
    for (const s of e) {
      if (s.t < at0) continue;
      if (s.v > peak) peak = s.v;
      if (onset < 0 && s.v > 0.002) onset = s.t;
    }
    return { onset: onset, peak: peak, expected: at0 + spec.events[0].data.dist / 343 };
  }

  if (mode === 'call') {
    const e = at.env(diff, rate, 8);
    let pk = 0, first = -1;
    for (const s of e) pk = Math.max(pk, s.v);
    for (const s of e) if (first < 0 && s.v > pk * 0.2) first = s.t;
    const th = pk * 0.18;
    const notes = [];
    let armed = true;
    for (const s of e) {
      if (armed && s.v > th) { notes.push(s.t); armed = false; }
      else if (!armed && s.v < th * 0.5) armed = true;
    }
    const fr = at.frames(diff, rate, 2048, 512);
    const pitchAt = function (t) {
      let best = null, bd = 1e9;
      for (const f of fr) { const dd = Math.abs(f.t - t); if (dd < bd) { bd = dd; best = f; } }
      return best ? at.dominant(best, rate, 2048, 120, 5200) : 0;
    };
    const track = [];
    for (const f of fr) {
      if (first >= 0 && f.t < first - 0.05) continue;
      track.push({ t: +f.t.toFixed(3), f: +at.dominant(f, rate, 2048, 120, 5200).toFixed(1) });
    }
    const out = notes.map(function (t, i) {
      const end = (i + 1 < notes.length ? notes[i + 1] : first + 3.0);
      return { t: +t.toFixed(3), f0: +pitchAt(t + 0.03).toFixed(1), f1: +pitchAt(Math.min(end - 0.03, t + 0.28)).toFixed(1), len: +(end - t).toFixed(3) };
    });
    return { onset: first, peakEnv: pk, notes: out, track: track };
  }

  if (mode === 'diff') {
    const before = at.peak(diff, 0, Math.max(0, Math.floor((at0 - 0.02) * rate)));
    const after = at.peak(diff, Math.floor((at0 - 0.05) * rate), Math.floor((at0 + (spec.window || 0.3)) * rate));
    const fr = at.frames(diff, rate, 2048, 512);
    let num = 0, den = 0;
    for (const f of fr) {
      if (f.t < at0 - 0.02 || f.t > at0 + (spec.window || 0.3)) continue;
      for (let k = 0; k < f.mags.length; k++) {
        const hz = k * rate / 2048;
        if (hz < 120 || hz > 9000) continue;
        num += hz * f.mags[k]; den += f.mags[k];
      }
    }
    return { before: before, after: after, centroid: den > 0 ? num / den : 0, diffRms: at.rms(diff) };
  }

  return { error: 'unknown mode' };
};
`;

// The scene the measurements are taken in: a calm winter afternoon, the listener on the porch.
const SCENE = { wind: 2.2, rain: 0, snow: 0, ice: 0, leaf: 0, T: 12, hour: 20, camera: [0, 4.8, 12], look: [0, 4, 24] };
const base = (over) => {
  const o = Object.assign({}, SCENE, over || {});
  if (!o.base) o.base = Object.assign({}, SCENE, {
    dur: o.dur, wind: o.wind, rain: o.rain, snowfall: o.snowfall, snow: o.snow, ice: o.ice,
    leaf: o.leaf, T: o.T, hour: o.hour, camera: o.camera, look: o.look,
  });
  return o;
};

async function main() {
  const browser = await launch();
  const { server, port } = await serve();
  const ctx = await browser.newContext({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 });
  // count every AudioContext the page makes
  await ctx.addInitScript(() => {
    window.__acCount = 0;
    const AC = window.AudioContext;
    if (AC) window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__acCount++; } };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  page.on('crash', () => errors.push('PAGE CRASHED'));

  const t0 = Date.now();
  await page.goto('http://127.0.0.1:' + port + '/index.html?capture=1&ui=0&mods=audio&q=low', { waitUntil: 'commit', timeout: 120000 });
  // the site has to boot before the page and the module share one globals.js
  let booted = true;
  try { await page.waitForFunction('window.__ready === true', null, { timeout: 280000, polling: 500 }); }
  catch (e) { booted = false; }
  console.log('the site booted in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  check('the site boots with the audio module', booted);
  if (!booted) { console.log(errors.slice(0, 5).join('\n')); process.exit(2); }
  await page.evaluate(PAGE_SRC);

  const failed = await page.evaluate(() => JSON.stringify(window.__failed || {}));
  check('the audio module loads without errors', failed.indexOf('audio') < 0, failed);

  // ---- nothing is created before start()
  const before = await page.evaluate(async () => {
    const { A } = await window.__mods;
    A.update(0.016);                                  // no graph yet: it must do nothing
    return { acCount: window.__acCount, ctx: !!A.ctx, started: A.started, updates: A.stats.updates };
  });
  check('no AudioContext before start()', before.acCount === 0 && !before.ctx && !before.started,
    'AudioContext constructions: ' + before.acCount + ', audio.ctx: ' + before.ctx + ', started: ' + before.started);
  check('update() does nothing before the graph exists', before.updates === 0, 'updates: ' + before.updates);

  // ---- update() is a no-op while the sound is off
  const muted = await page.evaluate(async () => {
    const { A } = await window.__mods;
    const G = window.__G;
    const steps = G.steps; G.steps = [];               // the site's own frame must not interleave
    const oc = new OfflineAudioContext(2, 1024, 22050);
    A.build(oc);
    A.enabled = false;
    const n0 = A.stats.updates;
    for (let i = 0; i < 30; i++) A.update(0.016);
    const off = A.stats.updates - n0;
    A.enabled = true;
    const n1 = A.stats.updates;
    for (let i = 0; i < 30; i++) A.update(0.016);
    const on = A.stats.updates - n1;
    G.steps = steps;
    return { off: off, on: on };
  });
  check('update() is a no-op when disabled', muted.off === 0 && muted.on === 30,
    'updates while off: ' + muted.off + ', while on: ' + muted.on);

  // ---- the cost of one update
  const perf = await page.evaluate(async () => {
    const { A } = await window.__mods;
    const oc = new OfflineAudioContext(2, 1024, 22050);
    A.build(oc);
    A.enabled = true;
    const cam = window.__G.camera;
    for (let i = 0; i < 50; i++) { cam.position.x = i * 0.01; A.update(0.016); }   // warm up, with the camera moving
    const t = [];
    for (let i = 0; i < 300; i++) { cam.position.x = i * 0.01; const t0 = performance.now(); A.update(0.016); t.push(performance.now() - t0); }
    t.sort(function (a, b) { return a - b; });
    return t[t.length >> 1];                            // the median: the site's own boot blocks the thread now and then
  });
  check('update() costs under 0.3 ms a frame', perf < 0.3, perf.toFixed(4) + ' ms');

  // ---- the three scenes
  const calm = await page.evaluate((s) => window.__run(s), base({ mode: 'levels', dur: 4 }));
  const breezy = await page.evaluate((s) => window.__run(s), base({ mode: 'levels', dur: 4, wind: 7.0 }));
  const storm = await page.evaluate((s) => window.__run(s),
    base({ mode: 'levels', dur: 4, wind: 13, rain: 16, snowfall: 0, ice: 0, T: 12, hour: 21 }));
  console.log('--- the scenes ---');
  console.log('calm  : ' + calm.rmsDb.toFixed(2) + ' dBFS RMS, peak ' + calm.peakDb.toFixed(2) + ' dBFS, biggest step ' + calm.maxDiff.toFixed(4));
  console.log('breezy: ' + breezy.rmsDb.toFixed(2) + ' dBFS RMS, peak ' + breezy.peakDb.toFixed(2) + ' dBFS');
  console.log('storm : ' + storm.rmsDb.toFixed(2) + ' dBFS RMS, peak ' + storm.peakDb.toFixed(2) + ' dBFS');
  check('the calm scene is near -32 dBFS RMS', calm.rmsDb > -38 && calm.rmsDb < -26, calm.rmsDb.toFixed(2) + ' dBFS');
  check('the calm scene is not silent and has no NaN', calm.rms > 1e-5 && calm.nan === 0, 'rms ' + calm.rms.toExponential(2) + ', NaN ' + calm.nan);
  check('the storm peaks below -6 dBFS', storm.peakDb < -6, storm.peakDb.toFixed(2) + ' dBFS');
  check('the storm is louder than the calm', storm.rmsDb > calm.rmsDb + 6,
    calm.rmsDb.toFixed(1) + ' -> ' + storm.rmsDb.toFixed(1) + ' dBFS');
  check('nothing is NaN', calm.nan === 0 && breezy.nan === 0 && storm.nan === 0);
  check('no clicks: no step bigger than the peak', calm.maxDiff < calm.peak && storm.maxDiff < storm.peak,
    'calm ' + calm.maxDiff.toFixed(4) + ', storm ' + storm.maxDiff.toFixed(4));

  // ---- the lake is silent under the ice
  const frozen = await page.evaluate((s) => window.__run(s), base({ mode: 'levels', dur: 4, ice: 20, snow: 26, T: -6, hour: 12 }));
  console.log('frozen lake: ' + frozen.rmsDb.toFixed(2) + ' dBFS RMS (the same wind, but the lake is under 20 cm of ice)');
  check('the lake is silent under the ice', frozen.rmsDb < calm.rmsDb - 8,
    frozen.rmsDb.toFixed(1) + ' dBFS vs ' + calm.rmsDb.toFixed(1) + ' dBFS with the lake open');

  // ---- the thunder delay
  console.log('--- the thunder ---');
  for (const dist of [343, 1029]) {
    const spec = base({ mode: 'thunder', dur: 6, at: 0.5, T: 12, hour: 21,
      events: [{ at: 0.5, type: 'thunder', data: { dist: dist } }] });
    const th = await page.evaluate((sp) => window.__run(sp), spec);
    const want = 0.5 + dist / 343;
    check('the thunder arrives dist/343 s later (' + dist + ' m)', th.onset > 0 && Math.abs(th.onset - want) < 0.12,
      'onset ' + (th.onset < 0 ? 'none' : th.onset.toFixed(3)) + ' s, expected ' + want.toFixed(3) + ' s');
  }

  // ---- the bird calls
  console.log('--- the calls ---');
  const call = (species) => {
    const spec = base({ mode: 'call', dur: 7, at: 0.5, T: 12,
      events: [{ at: 0.5, type: 'bird', data: { species: species, x: 0, y: 6, z: 4 } }] });
    return page.evaluate((sp) => window.__run(sp), spec);
  };

  const loon = await call('loon');
  const lt = loon.track.filter((p) => p.t > loon.onset && p.t < loon.onset + 3.9);
  const f0 = lt.length ? lt[0].f : 0;
  const fMax = Math.max.apply(null, lt.map((p) => p.f));
  const iMax = lt.findIndex((p) => p.f === fMax);
  const tMax = lt.length ? lt[iMax].t : 0;
  const fEnd = lt.length ? lt[lt.length - 1].f : 0;
  const holdS = lt.filter((p) => Math.abs(p.f - fMax) < fMax * 0.06).length * (2048 / 44100);
  check('the loon rises, holds and falls',
    fMax > f0 * 1.6 && fEnd < fMax * 0.8 && holdS > 0.35 && tMax > loon.onset + 0.8,
    'start ' + f0 + ' Hz, peak ' + fMax + ' Hz at ' + tMax.toFixed(2) + ' s, end ' + fEnd + ' Hz, hold ' + holdS.toFixed(2) + ' s');

  const goose = await call('goose');
  check('the goose honks twice', goose.notes.length === 2, 'notes: ' + JSON.stringify(goose.notes));
  if (goose.notes.length === 2) {
    check('the second goose note is lower', goose.notes[1].f0 < goose.notes[0].f0 * 0.92,
      goose.notes[0].f0 + ' Hz -> ' + goose.notes[1].f0 + ' Hz');
  }

  const mallard = await call('mallard');
  check('the mallard quacks down', mallard.notes.length >= 3 &&
    mallard.notes[mallard.notes.length - 1].f0 < mallard.notes[0].f0 * 0.92,
    'notes: ' + JSON.stringify(mallard.notes.map((n) => n.f0)));

  const chick = await call('chickadee');
  check('the chickadee says two notes, the second higher', chick.notes.length >= 2 &&
    chick.notes[1].f0 > chick.notes[0].f0 * 1.05, 'notes: ' + JSON.stringify(chick.notes.map((n) => n.f0)));

  const card = await call('cardinal');
  check('the cardinal slurs down', card.notes.length >= 1 && card.notes[0].f1 < card.notes[0].f0 * 0.85,
    'notes: ' + JSON.stringify(card.notes));

  const gull = await call('gull');
  check('the gull laughs', gull.notes.length >= 4, 'notes: ' + gull.notes.length);

  // ---- the chimes only sound after the event
  console.log('--- the events ---');
  const chime = await page.evaluate((s) => window.__run(s), base({
    mode: 'diff', dur: 4, at: 2.0, window: 0.6,
    events: [{ at: 2.0, type: 'chime', data: { tube: 2, v: 0.9, x: 0, y: 5.2, z: 8.6 } }],
    dur: 4,
  }));
  check('the chimes are silent before the event and sound after',
    chime.before < 1e-6 && chime.after > 1e-3,
    'before ' + chime.before.toExponential(2) + ', after ' + chime.after.toExponential(2));

  // ---- the footsteps differ by surface
  const step = (surface) => {
    const spec = base({ mode: 'diff', dur: 3, at: 1.5, window: 0.25,
      events: [{ at: 1.5, type: 'step', data: { surface: surface } }] });
    return page.evaluate((sp) => window.__run(sp), spec);
  };
  const snow = await step('snow');
  const boards = await step('boards');
  console.log('snow centroid ' + snow.centroid.toFixed(0) + ' Hz, boards centroid ' + boards.centroid.toFixed(0) + ' Hz');
  check('a footstep in snow is duller than one on boards', snow.centroid < boards.centroid * 0.8,
    snow.centroid.toFixed(0) + ' Hz vs ' + boards.centroid.toFixed(0) + ' Hz');
  check('the footstep makes sound', snow.after > 1e-3 && boards.after > 1e-3,
    'snow ' + snow.after.toExponential(2) + ', boards ' + boards.after.toExponential(2));

  // ---- the console
  console.log('--- the console ---');
  check('no console errors on the page', errors.length === 0, errors.slice(0, 4).join(' | '));

  await ctx.close();
  server.close();
  await browser.close();

  console.log('');
  console.log(failures === 0 ? 'ALL ' + results.length + ' CHECKS PASSED' : failures + ' of ' + results.length + ' CHECKS FAILED');
  for (const r of results) if (!r.ok) console.log('  failed: ' + r.name + '   ' + (r.detail || ''));
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
