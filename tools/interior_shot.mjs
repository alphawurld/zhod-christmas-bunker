// tools/interior_shot.mjs — the interior's own render harness. It serves the whole workspace so the scratch
// tools are reachable, installs the stand-in shell (unless the real cabin.js is there), and renders a frame.
//   node tools/interior_shot.mjs --camera 0,4.8,3 --look -5,4.6,2.8 --size 640x360 --out lookdev/agents/interior/a.png
//   --mods interior,models --hour 21 --season winter --noshell --eval "window.__tests.interior()"
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';
import { serve } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);
const [W, H] = opt('size', '640x360').split('x').map(Number);
const out = path.resolve(ROOT, opt('out', 'lookdev/agents/interior/shot.png'));
fs.mkdirSync(path.dirname(out), { recursive: true });
const vec = (s) => (s ? s.split(',').map(Number) : null);

const browser = await launch();
// serve the whole workspace so /tools/... is reachable next to /bunker/...
const server = await serve(ROOT, 0);
const port = server.port;
const params = { capture: 1, ui: opt('ui', '0'), q: opt('q', 'high') };
if (opt('mods', null)) params.mods = opt('mods');
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
page.on('response', (r) => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
const url = 'http://127.0.0.1:' + port + '/bunker/index.html?' + new URLSearchParams(params).toString();
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
try { await page.waitForFunction('window.__ready === true', null, { timeout: 180000, polling: 100 }); }
catch (e) { errors.push('TIMEOUT waiting for __ready'); }

const fail = async (why) => {
  console.log('FAILED:', why);
  for (const e of errors.slice(0, 10)) console.log('  console:', e.slice(0, 600));
  await ctx.close(); await browser.close(); server.close(); process.exit(1);
};
if (!(await page.evaluate(() => window.__ready === true))) await fail('the page did not boot');

// the stand-in shell, unless the real cabin is there
if (!flag('noshell')) {
  await page.evaluate(async () => { const m = await import('/tools/interior_shell.js'); m.install(); });
}

const state = {};
for (const k of ['season', 'wx']) if (opt(k, null) !== null) state[k] = opt(k);
for (const k of ['hour', 'day', 'dT', 'wind']) if (opt(k, null) !== null) state[k] = parseFloat(opt(k));
const cam = vec(opt('camera', null)), look = vec(opt('look', null));
if (cam) { state.camera = cam; state.look = look || [0, 5, 0]; if (opt('fov', null)) state.fov = parseFloat(opt('fov')); }
await page.evaluate((s) => window.__set(s), state);
if (opt('pre', null)) await page.evaluate(opt('pre'));
await page.evaluate((n) => window.__advance(1 / 30, n), parseInt(opt('warm', '30'), 10));
const res = await page.evaluate(() => {
  window.__render();
  const c = document.getElementById('view'), gl = c.getContext('webgl2');
  const w = c.width, hh = c.height, px = new Uint8Array(w * hh * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let clip = 0, crushed = 0, sum = 0; const n = w * hh;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 255) clip++; if (mx < 4) crushed++;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return { clipPct: +(100 * clip / n).toFixed(3), crushedPct: +(100 * crushed / n).toFixed(3), meanPct: +(100 * sum / n / 255).toFixed(2), png: c.toDataURL('image/png') };
});
fs.writeFileSync(out, Buffer.from(res.png.split(',')[1], 'base64'));
delete res.png;
console.log('saved', out, JSON.stringify(res));
console.log('info', JSON.stringify(await page.evaluate(() => window.__info())));
if (opt('eval', null)) {
  const ev = await page.evaluate(opt('eval'));
  console.log('eval', JSON.stringify(ev));
}
if (errors.length) { console.log('CONSOLE ERRORS', errors.length); for (const e of errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
await ctx.close(); await browser.close(); server.close();
