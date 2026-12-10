// tools/multi.mjs — several frames from one page load (the page takes a minute or more to boot under SwiftShader, so a
// look-dev pass should not pay for it once per frame).
//   node tools/multi.mjs --mods trees --size 960x540 --season summer --hour 11 --views lookdev/tmp/views.json --outdir lookdev/tmp
//   --views: a JSON array (inline or a file path) of views: { name, camera, look, fov, shot, t, warm, pre, dof, season, hour, day, wx, dT, wind, settle }
//   --pre "js" runs once before the first view; --eval "js" runs after every view; --post "js" runs after the last view
//   (a data:image/png result of --post is written to --postout, default post.png in the output directory).
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [W, H] = opt('size', '960x540').split('x').map(Number);
const outdir = path.resolve(ROOT, opt('outdir', 'lookdev/tmp'));
fs.mkdirSync(outdir, { recursive: true });
const vs = opt('views', '[]');
const views = fs.existsSync(vs) ? JSON.parse(fs.readFileSync(vs, 'utf8')) : JSON.parse(vs);
const resume = opt('resume', '0') === '1';      // skip settled views whose frame is already on disk (motion clips always re-render)
const base = {};
for (const k of ['season', 'wx']) if (opt(k, null) !== null) base[k] = opt(k);
for (const k of ['hour', 'day', 'dT', 'wind']) if (opt(k, null) !== null) base[k] = parseFloat(opt(k));

const browser = await launch();
const params = { capture: 1, ui: opt('ui', '0'), q: opt('q', 'high') };
if (opt('bootseason', null)) params.season = opt('bootseason');      // boot in the season of the first views: no impostor re-bake before the first frame
if (opt('mods', null)) params.mods = opt('mods');
const t0 = Date.now();
const h = await open(browser, params, { width: W, height: H }, parseFloat(opt('dpr', '1')), { timeout: parseFloat(opt('timeout', '400')) * 1000 });
const fail = async (why) => {
  console.log('FAILED:', why);
  for (const e of h.errors.slice(0, 12)) console.log('  console:', e.slice(0, 600));
  for (const l of h.logs.slice(-40)) console.log('  log:', l.slice(0, 300));
  try { console.log('  __error:', await h.page.evaluate(() => window.__error || null)); } catch {}
  await close(h); await browser.close(); process.exit(1);
};
if (!(await h.page.evaluate(() => window.__ready === true && typeof window.__set === 'function'))) await fail('the page did not boot');
console.log('booted in', ((Date.now() - t0) / 1000).toFixed(1), 's');
for (const l of h.logs) if (/^\[info\] \[(boot|trees|init)/.test(l)) console.log('  ' + l);
if (opt('pre', null)) await h.page.evaluate(opt('pre'));

const grab = () => h.page.evaluate(() => {
  window.__render();
  const c = document.getElementById('view'), gl = c.getContext('webgl2');
  const w = c.width, hh = c.height, px = new Uint8Array(w * hh * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let clip = 0, crushed = 0, sum = 0, sat = 0; const n = w * hh;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 255) clip++; if (mx < 4) crushed++;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b; sat += mx > 0 ? (mx - mn) / mx : 0;
  }
  return { clipPct: +(100 * clip / n).toFixed(3), crushedPct: +(100 * crushed / n).toFixed(3), meanPct: +(100 * sum / n / 255).toFixed(2), meanSat: +(sat / n).toFixed(3), png: c.toDataURL('image/png') };
});

// The shadow probe: the same frame rendered three times at the same instant - as it is (A), with the sun casting no shadows (B)
// and with the sun's direct light switched off (C) - read back from the scene's HDR buffer (linear light, before exposure and
// the tone curve). For every pixel the sun falls on (B - C > 5 % of B), B / A is how much darker the cast shadow makes that
// surface: the add-on asks for 2 to 3 stops, tinted blue, never black. Sunlit and shaded snow are read from the display frame.
const probeFn = (dump) => {
  const G = window.__G, L = G.sky.light, r = G.renderer, rt = G.post.rtScene, w = rt.width, h = rt.height, n = w * h;
  const hf = (v) => { const s = (v & 0x8000) ? -1 : 1, e = (v >> 10) & 31, m = v & 1023; return e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15); };
  const raw = () => { window.__render(); const b = new Uint16Array(n * 4); r.readRenderTargetPixels(rt, 0, 0, w, h, b); return b; };
  const hdr = (b) => {
    const o = new Float32Array(n * 3);
    for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) { o[k] = hf(b[j]); o[k + 1] = hf(b[j + 1]); o[k + 2] = hf(b[j + 2]); }
    return o;
  };
  const disp = () => {
    window.__render();
    const c = document.getElementById('view'), gl = c.getContext('webgl2'), px = new Uint8Array(n * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  const bA = raw(), A = hdr(bA), dA = disp();
  const was = L.castShadow; L.castShadow = false; const bB = raw(), B = hdr(bB); L.castShadow = was;
  const I = L.intensity; L.intensity = 0; const bC = raw(), C = hdr(bC); L.intensity = I;
  window.__render();
  const lum = (o, i) => 0.2126 * o[i * 3] + 0.7152 * o[i * 3 + 1] + 0.0722 * o[i * 3 + 2];
  const dl = new Float32Array(n);
  for (let i = 0; i < n; i++) dl[i] = 0.2126 * dA[i * 4] + 0.7152 * dA[i * 4 + 1] + 0.0722 * dA[i * 4 + 2];
  const stops = [], stopsClear = [], stopsSnow = [], stopsKey = [], keep = [0, 0, 0], lit = [0, 0, 0], snowSun = [0, 0, 0, 0], snowShade = [0, 0, 0, 0];
  let nShadow = 0, nSun = 0, nClear = 0, nKey = 0, dark = 0, tex = 0;
  for (let i = 0; i < n; i++) {
    const a = lum(A, i), b = lum(B, i), c = lum(C, i), direct = b - c;
    if (!(b > 0) || !(direct > 0.05 * b)) continue;                 // not a surface the sun falls on
    const j = i * 4, mx = Math.max(dA[j], dA[j + 1], dA[j + 2]), mn = Math.min(dA[j], dA[j + 1], dA[j + 2]);
    const snow = mx > 110 && (mx - mn) / mx < 0.18;
    if (b - a > 0.5 * direct) {
      nShadow++; stops.push(Math.log2(b / Math.max(a, 1e-7)));
      if (direct > 2 * c) { nClear++; stopsClear.push(Math.log2(b / Math.max(a, 1e-7))); }      // the sun is the key light there (twice the sky's light or more)
      if (direct > 0.5 * b) { nKey++; stopsKey.push(Math.log2(b / Math.max(a, 1e-7))); }      // the sun gives more than half the light there: a diffuse, sun-lit surface (snow), not reflective ice
      for (let k = 0; k < 3; k++) { keep[k] += A[i * 3 + k]; lit[k] += B[i * 3 + k]; }
      if (dl[i] < 4) dark++;
      if (snow) { snowShade[0] += dA[j]; snowShade[1] += dA[j + 1]; snowShade[2] += dA[j + 2]; snowShade[3]++; stopsSnow.push(Math.log2(b / Math.max(a, 1e-7))); }
    } else {
      nSun++;
      if (snow) {
        snowSun[0] += dA[j]; snowSun[1] += dA[j + 1]; snowSun[2] += dA[j + 2]; snowSun[3]++;
        const x = i % w; if (x > 0 && x < w - 1) tex += Math.abs(dl[i] - 0.5 * (dl[i - 1] + dl[i + 1]));
      }
    }
  }
  stops.sort((p, q) => p - q); stopsClear.sort((p, q) => p - q); stopsSnow.sort((p, q) => p - q); stopsKey.sort((p, q) => p - q);      // all three are quantiles by index: each has to be sorted
  const q = (p) => (stops.length ? +stops[Math.min(stops.length - 1, Math.floor(p * stops.length))].toFixed(2) : null);
  const qc = (p) => (stopsClear.length ? +stopsClear[Math.min(stopsClear.length - 1, Math.floor(p * stopsClear.length))].toFixed(2) : null);
  const qs = (p) => (stopsSnow.length ? +stopsSnow[Math.min(stopsSnow.length - 1, Math.floor(p * stopsSnow.length))].toFixed(2) : null);
  const qk = (p) => (stopsKey.length ? +stopsKey[Math.min(stopsKey.length - 1, Math.floor(p * stopsKey.length))].toFixed(2) : null);
  const r3 = (v) => +v.toFixed(3), mean = (a) => (a[3] ? [r3(a[0] / a[3]), r3(a[1] / a[3]), r3(a[2] / a[3])] : null);
  const out = {
    sunFacingPct: r3(100 * (nShadow + nSun) / n), shadowPct: r3(100 * nShadow / n),
    stopsMedian: q(0.5), stopsP10: q(0.1), stopsP90: q(0.9),
    stopsClearMedian: qc(0.5), stopsClearP10: qc(0.1), stopsClearP90: qc(0.9), clearShadowPct: nShadow ? r3(100 * nClear / nShadow) : null,
    stopsSnowMedian: qs(0.5), stopsSnowP10: qs(0.1), stopsSnowP90: qs(0.9), snowShadowPct: nShadow ? r3(100 * stopsSnow.length / nShadow) : null,      // cast shadows on snow-like pixels of the display frame (includes partly lit edges)
    stopsKeyMedian: qk(0.5), stopsKeyP10: qk(0.1), stopsKeyP90: qk(0.9), keyShadowPct: nShadow ? r3(100 * nKey / nShadow) : null,      // the figure the add-on asks for: cast shadows on surfaces the sun lights more than the sky (snow, walls). Bare lake ice keeps its sky reflection in shadow and is left out; the all-pixel median mixes it in
    retain: nShadow ? [r3(keep[0] / lit[0]), r3(keep[1] / lit[1]), r3(keep[2] / lit[2])] : null,      // share of each channel's sunlit light that is left in shadow
    shadowBlackPct: nShadow ? r3(100 * dark / nShadow) : null,
    snowSun: mean(snowSun), snowShade: mean(snowShade), snowSunN: snowSun[3], snowShadeN: snowShade[3],
    snowSunTexture: snowSun[3] ? r3(tex / snowSun[3]) : null,                                         // mean |luma - neighbours| of sunlit snow, 8-bit
  };
  if (!dump) return out;
  // The light itself, for tools/tone.py: half-float RGBA with row 0 at the bottom, as it is (A), with the sun casting no
  // shadows (B) and with the sun off (C), the display frame of A, and the uniforms of the final pass.
  const enc = (b) => { const u = new Uint8Array(b.buffer); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const fu = G.post.mFinal.uniforms;
  out.dump = { w, h, A: enc(bA), B: dump > 1 ? enc(bB) : null, C: dump > 1 ? enc(bC) : null, display: enc(dA),
    u: { exposure: fu.uExposure.value, sat: fu.uSat.value, grade: fu.uGrade.value, vignette: fu.uVignette.value, bloom: fu.uBloom.value, shaft: fu.uShaftColor.value.toArray(), fade: fu.uFade.value } };
  return out;
};

for (const v of views) {
  const file = path.join(outdir, (v.name || 'view') + '.png');
  if (resume && v.settle !== false && fs.existsSync(file)) { console.log('skip', v.name); continue; }      // a cut-off run resumes where it stopped
  const s = { settle: v.settle !== false, ...base };      // settle: false continues the simulation from the previous view (motion clips)
  for (const k of ['season', 'wx', 'hour', 'day', 'dT', 'wind', 'shot', 't', 'camera', 'look', 'fov', 'dof']) if (v[k] !== undefined) s[k] = v[k];
  const tv = Date.now();
  await h.page.evaluate((st) => window.__set(st), s);
  const t1 = Date.now();
  if (v.pre) await h.page.evaluate(v.pre);
  await h.page.evaluate((n) => window.__advance(1 / 30, n), v.warm !== undefined ? v.warm : parseInt(opt('warm', '2'), 10));
  const t2 = Date.now();
  const res = await grab();
  const t3 = Date.now();
  fs.writeFileSync(file, Buffer.from(res.png.split(',')[1], 'base64'));
  delete res.png;
  // what the frame was: the view, the measured pixels and the state of the world, so metrics can be computed from the PNG later
  const state = await h.page.evaluate(() => {
    const G = window.__G, c = G.climate || {}, w = G.wind || {}, k = G.sky || {};
    return { info: window.__info(), elev: k.elev, exposure: k.exposure, night: k.night, inside: !!G.inside,
      cam: [G.camera.position.x, G.camera.position.y, G.camera.position.z],
      climate: { season: c.season, day: c.day, hour: c.hour, wx: c.wx, T: c.T, feels: c.feels, snow: c.snow, ice: c.ice, wet: c.wet, fire: c.fire, firePit: c.firePit,
        heating: c.heating, leaf: c.leaf, autumn: c.autumn, growth: c.growth, icicles: c.icicles, frost: c.frost },
      wind: { U10: w.U10, gust: w.gustNow }, fire: G.fire ? { flicker: G.fire.flicker, hearth: G.fire.hearth, pit: G.fire.pit } : null };
  });
  const sideFile = file.replace(/\.png$/, '.json');
  fs.writeFileSync(sideFile, JSON.stringify({ view: v, res, state }, null, 1));
  console.log('saved', path.relative(ROOT, file), JSON.stringify(res), ((t3 - tv) / 1000).toFixed(1) + ' s', `(set ${t1 - tv} ms, step ${t2 - t1} ms, render ${t3 - t2} ms)`);
  if (v.repeat) {
    // The same instant drawn again, with nothing advanced in between (repeat: true). The two frames must be identical.
    const rep = await grab();
    const rf = file.replace(/\.png$/, '_rep.png');
    fs.writeFileSync(rf, Buffer.from(rep.png.split(',')[1], 'base64'));
    console.log('saved', path.relative(ROOT, rf), JSON.stringify({ ...rep, png: undefined }));
  }
  if (v.probe || v.hdr) {
    const pr = await h.page.evaluate(probeFn, v.hdr ? (v.hdr === true ? 1 : v.hdr) : 0);
    const side = JSON.parse(fs.readFileSync(sideFile, 'utf8'));
    if (pr.dump) {
      const d = pr.dump, base = file.replace(/\.png$/, '');
      for (const k of ['A', 'B', 'C', 'display']) if (d[k]) fs.writeFileSync(base + '.hdr' + k + '.bin', Buffer.from(d[k], 'base64'));
      side.hdr = { w: d.w, h: d.h, files: ['A', 'B', 'C', 'display'].filter((k) => d[k]), u: d.u };
      delete pr.dump;
    }
    side.probe = pr;
    fs.writeFileSync(sideFile, JSON.stringify(side, null, 1));
    console.log('probe', v.name, JSON.stringify(pr));
  }
  if (opt('eval', null)) console.log('eval', JSON.stringify(await h.page.evaluate(opt('eval'))));
}
if (opt('post', null)) {
  const r = await h.page.evaluate(opt('post'));
  if (typeof r === 'string' && r.startsWith('data:image/png;base64,')) { const f = path.join(outdir, opt('postout', 'post.png')); fs.writeFileSync(f, Buffer.from(r.split(',')[1], 'base64')); console.log('post image saved', path.relative(ROOT, f)); }
  else console.log('post', JSON.stringify(r));
}
console.log('info', JSON.stringify(await h.page.evaluate(() => window.__info())));
if (h.errors.length) { console.log('CONSOLE ERRORS', h.errors.length); for (const e of h.errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
await close(h); await browser.close();
