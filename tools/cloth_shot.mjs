// tools/cloth_shot.mjs — render frames of the cloth system for look-dev, in one browser session.
// tools/shot.mjs has a 30 s page-load timeout, which the CDN import map and the texture scans can blow through,
// so this script opens the page itself with a longer timeout and can render a list of shots.
//
//   node tools/cloth_shot.mjs --plan tools/cloth_plan.json
// The plan is an array of { out, season, wx, hour, day, wind, dT, camera, look, fov, shot, t, warm, pre, eval, q }.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const planPath = path.resolve(ROOT, opt('plan', 'tools/cloth_plan.json'));
const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
const mods = opt('mods', 'cloth');
const [W, H] = opt('size', '640x360').split('x').map(Number);

const browser = await launch();
const { server, port } = await serve();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
page.on('response', (r) => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });

const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams({ capture: '1', ui: '0', q: opt('q', 'high'), mods }).toString();
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 300000 });
await page.waitForFunction('window.__ready === true', null, { timeout: 420000, polling: 250 });
const failed = await page.evaluate(() => window.__failed || {});
if (Object.keys(failed).length) console.log('MODULES FAILED', JSON.stringify(failed));

for (const s of plan) {
  const state = { settle: true };
  for (const k of ['season', 'wx']) if (s[k] !== undefined) state[k] = s[k];
  for (const k of ['hour', 'day', 'dT', 'wind']) if (s[k] !== undefined) state[k] = s[k];
  if (s.shot) { state.shot = s.shot; state.t = s.t === undefined ? 7 : s.t; }
  if (s.camera) { state.camera = s.camera; state.look = s.look || [0, 5, 0]; if (s.fov) state.fov = s.fov; }
  await page.evaluate((st) => window.__set(st), state);
  if (s.pre) await page.evaluate(s.pre);
  await page.evaluate((n) => window.__advance(1 / 30, n), s.warm === undefined ? 40 : s.warm);
  const res = await page.evaluate(() => {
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
  const out = path.resolve(ROOT, s.out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(res.png.split(',')[1], 'base64'));
  delete res.png;
  const info = await page.evaluate(() => window.__info());
  console.log('saved', path.relative(ROOT, out), JSON.stringify(res), 'calls=' + info.calls, 'tris=' + info.tris);
  if (s.eval) console.log('  eval', JSON.stringify(await page.evaluate(s.eval)));
}
if (errors.length) { console.log('CONSOLE ERRORS', errors.length); for (const e of errors.slice(0, 12)) console.log('  ' + e.slice(0, 900)); }
else console.log('CONSOLE ERRORS none');
await page.close().catch(() => {}); await ctx.close().catch(() => {}); server.close(); await browser.close().catch(() => {});
