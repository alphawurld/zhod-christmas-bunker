// tools/cabin_shot.mjs — a small, diagnostic render for the cabin: one browser, one frame, then it closes.
//   node tools/cabin_shot.mjs --out lookdev/agents/cabin/a.png --camera x,y,z --look x,y,z --fov 40
//     --season winter --hour 16 --wx clear --size 480x270 --warm 40 --eval "window.__tests.cabin()"
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [W, H] = opt('size', '480x270').split('x').map(Number);
const out = path.resolve(ROOT, opt('out', 'lookdev/tmp/cabin.png'));
fs.mkdirSync(path.dirname(out), { recursive: true });
const vec = (s) => (s ? s.split(',').map(Number) : null);

const browser = await launch();
const params = { capture: 1, ui: '0', q: opt('q', 'high') };
if (opt('mods', null)) params.mods = opt('mods');
const h = await open(browser, params, { width: W, height: H }, 1, { timeout: parseFloat(opt('timeout', '420')) * 1000 });
console.log('booted, url', h.url);
const failed = await h.page.evaluate(() => window.__failed || {});
console.log('failed modules:', JSON.stringify(failed));
if (Object.keys(failed).length) {
  for (const k in failed) console.log('  ! ' + k + ': ' + String(failed[k]).slice(0, 900));
}
const state = {};
for (const k of ['season', 'wx']) if (opt(k, null) !== null) state[k] = opt(k);
for (const k of ['hour', 'day', 'dT', 'wind']) if (opt(k, null) !== null) state[k] = parseFloat(opt(k));
const cam = vec(opt('camera', null));
if (cam) { state.camera = cam; state.look = vec(opt('look', null)) || [0, 6, 0]; if (opt('fov', null)) state.fov = parseFloat(opt('fov')); }
await h.page.evaluate((s) => window.__set(s), state);
await h.page.evaluate((n) => window.__advance(1 / 30, n), parseInt(opt('warm', '40'), 10));
console.log('info', JSON.stringify(await h.page.evaluate(() => window.__info())));
let png = null;
try {
  const res = await h.page.evaluate(() => {
    window.__render();
    const c = document.getElementById('view'), gl = c.getContext('webgl2');
    const w = c.width, hh = c.height, px = new Uint8Array(w * hh * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let clip = 0, crushed = 0, sum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2]);
      if (mx >= 255) clip++;
      if (mx < 4) crushed++;
      sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    }
    const n = w * hh;
    return { clipPct: +(100 * clip / n).toFixed(3), crushedPct: +(100 * crushed / n).toFixed(3), meanPct: +(100 * sum / n / 255).toFixed(2), png: c.toDataURL('image/png') };
  });
  png = res.png; delete res.png;
  console.log('frame', JSON.stringify(res));
} catch (e) {
  console.log('RENDER FAILED:', String(e).slice(0, 400));
}
if (png) { fs.writeFileSync(out, Buffer.from(png.split(',')[1], 'base64')); console.log('saved', out); }
if (opt('eval', null)) {
  try { console.log('eval', JSON.stringify(await h.page.evaluate(opt('eval')))); }
  catch (e) { console.log('EVAL FAILED:', String(e).slice(0, 300)); }
}
const errs = h.errors.filter((e) => !/dbus|GLib|Failed to call method/.test(e));
if (errs.length) { console.log('CONSOLE ERRORS', errs.length); for (const e of errs.slice(0, 10)) console.log('  ' + e.slice(0, 700)); }
await close(h);
await browser.close();
process.exit(0);
