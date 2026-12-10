// audio_probe.mjs - a fast bench for the audio system: the same modules, without the site's heavy boot, so the mix and the
// event timings can be checked in seconds instead of minutes. The page is served by tools/lib.mjs; the harness HTML is
// injected with page.route.
import { launch, serve } from './lib.mjs';

const HARNESS = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"}}</script>
</head><body><script type="module">
import * as THREE from 'three';
import { G } from '/js/globals.js';
import { wind } from '/js/wind.js';
import { climate } from '/js/climate.js';
import { audio } from '/js/audio.js';
import { events } from '/js/events.js';
G.wind = wind; G.climate = climate;
G.camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
G.camera.position.set(0, 4.8, 12); G.camera.lookAt(0, 4, 24); G.camera.updateMatrixWorld(true);
wind.init(); climate.init();
window.__ready = true;
</script></body></html>`;

const browser = await launch();
const { server, port } = await serve();
const ctx = await browser.newContext({ viewport: { width: 480, height: 270 } });
await ctx.route('**/bench.html', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: HARNESS }));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://127.0.0.1:' + port + '/bench.html', { waitUntil: 'commit', timeout: 60000 });
await page.waitForFunction('window.__ready === true', null, { timeout: 60000, polling: 200 });

const mode = process.argv[2] || 'levels';
const out = await page.evaluate(async (mode) => {
  const A = (await import('/js/audio.js')).audio;
  const E = (await import('/js/events.js')).events;
  const G = (await import('/js/globals.js')).G;
  const res = [];

  const scene = () => {
    G.wind.settle(2.2, 0.9);
    const c = G.climate;
    c.rain = 0; c.snowfall = 0; c.snow = 0; c.ice = 0; c.leaf = 0; c.T = 12; c.hour = 20;
    G.inside = false;
    G.camera.position.set(0, 4.8, 12); G.camera.lookAt(0, 4, 24); G.camera.updateMatrixWorld(true);
  };
  const render = async (evs, dur) => {
    scene();
    const rate = 44100;
    const oc = new OfflineAudioContext(2, Math.ceil(dur * rate), rate);
    A.enabled = true; A.build(oc);
    const step = 1 / 60;
    let ei = 0;
    const sorted = (evs || []).slice().sort((a, b) => a.at - b.at);
    for (let i = 0; i < Math.ceil(dur / step); i++) {
      A.update(step);
      const t = (i + 1) * step;
      while (ei < sorted.length && sorted[ei].at <= t + 1e-9) { const e = sorted[ei++]; E.emit(e.type, e.data); }
    }
    const buf = await oc.startRendering();
    const d = buf.getChannelData(0), d2 = buf.getChannelData(1);
    const mono = new Float32Array(d.length);
    for (let i = 0; i < d.length; i++) mono[i] = (d[i] + d2[i]) * 0.5;
    return { mono: mono, rate: rate };
  };
  const rms = (a, from, to) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / (to - from)); };

  if (mode === 'levels') {
    const scenes = [
      { label: 'calm  ', wind: 2.2, rain: 0, snow: 0, ice: 0, T: 12, hour: 20 },
      { label: 'breezy', wind: 7.0, rain: 0, snow: 0, ice: 0, T: 12, hour: 20 },
      { label: 'storm ', wind: 13, rain: 16, snowfall: 0, snow: 0, ice: 0, T: 12, hour: 21 },
      { label: 'winter', wind: 2.2, rain: 0, snow: 26, ice: 20, T: -6, hour: 12 },
      { label: 'indoor', wind: 2.2, rain: 0, snow: 0, ice: 0, T: 12, hour: 20, inside: true },
    ];
    for (const s of scenes) {
      G.wind.settle(s.wind, 0.9);
      const c = G.climate;
      c.rain = s.rain; c.snowfall = s.snowfall || 0; c.snow = s.snow; c.ice = s.ice; c.leaf = 0; c.T = s.T; c.hour = s.hour;
      G.inside = !!s.inside;
      G.camera.position.set(0, 4.8, 12); G.camera.lookAt(0, 4, 24); G.camera.updateMatrixWorld(true);
      const dur = 4, rate = 44100;
      const oc = new OfflineAudioContext(2, Math.ceil(dur * rate), rate);
      A.enabled = true; A.build(oc);
      for (let i = 0; i < Math.ceil(dur * 60); i++) A.update(1 / 60);
      const buf = await oc.startRendering();
      const d = buf.getChannelData(0), d2 = buf.getChannelData(1);
      let sum = 0, pk = 0, maxDiff = 0, nan = 0, prev = 0;
      for (let i = 0; i < d.length; i++) {
        const v = (d[i] + d2[i]) * 0.5;
        if (!isFinite(v)) nan++;
        sum += v * v;
        const a = Math.abs(v); if (a > pk) pk = a;
        if (i > 0) { const dd = Math.abs(v - prev); if (dd > maxDiff) maxDiff = dd; }
        prev = v;
      }
      const r = Math.sqrt(sum / d.length);
      res.push(s.label + ': rms ' + (20 * Math.log10(r)).toFixed(2) + ' dBFS, peak ' + (20 * Math.log10(pk)).toFixed(2) + ' dBFS, crest ' + (pk / r).toFixed(2) + ', biggest step ' + maxDiff.toFixed(4) + (nan ? ', NaN ' + nan : ''));
    }
    return res;
  }

  if (mode === 'call') {
    const species = process.argv[3] || 'cardinal';
    const dur = 7;
    const base = await render([], dur);
    const ev = await render([{ at: 0.5, type: 'bird', data: { species: species, x: 0, y: 6, z: 4 } }], dur);
    const n = Math.min(base.mono.length, ev.mono.length);
    const diff = new Float32Array(n);
    for (let i = 0; i < n; i++) diff[i] = ev.mono[i] - base.mono[i];
    const rate = ev.rate;
    res.push('diff rms before the event (0-0.4 s): ' + rms(diff, 0, Math.floor(0.4 * rate)).toExponential(3));
    res.push('diff rms in the call (0.5-1.2 s): ' + rms(diff, Math.floor(0.5 * rate), Math.floor(1.2 * rate)).toExponential(3));
    res.push('base rms over the whole render: ' + rms(base.mono, 0, n).toExponential(3));
    // the spectral peak track of the difference
    const win = 2048, hop = 512;
    for (let off = Math.floor(0.45 * rate); off + win < n; off += hop) {
      const re = new Float64Array(win), im = new Float64Array(win);
      for (let i = 0; i < win; i++) { const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (win - 1))); re[i] = diff[off + i] * w; }
      // a small FFT
      const N = win;
      for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; const u = im[i]; im[i] = im[j]; im[j] = u; } }
      for (let len = 2; len <= N; len <<= 1) { const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < N; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k]; const ar = re[i + k + len / 2], ai = im[i + k + len / 2]; const vr = ar * cr - ai * ci, vi = ar * ci + ai * cr; re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi; const nc = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nc; } } }
      let best = -1, bk = 0;
      for (let k = 1; k < N / 2; k++) { const m = Math.hypot(re[k], im[k]); if (m > best) { best = m; bk = k; } }
      res.push('  t ' + (off / rate).toFixed(3) + ' peak bin ' + (bk * rate / win).toFixed(0) + ' Hz mag ' + best.toExponential(2));
    }
    return res;
  }
  return res;
}, mode);

for (const r of out) console.log(r);
await ctx.close(); server.close(); await browser.close();
