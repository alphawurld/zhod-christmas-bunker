// tools/lookdev.mjs — the look-dev harness. Renders a fixed list of frames (repeatable: fixed seeds, time, wind and weather)
// into lookdev/pass-NN/, measures each one, and writes a contact sheet that shows every frame next to the previous pass.
//
//   node tools/lookdev.mjs --pass 01                 all frames at 1920x1080
//   node tools/lookdev.mjs --pass 03 --only 1,5,13   a subset
//   node tools/lookdev.mjs --pass 03 --phone         phone size (390x844, pixel ratio 2)
//   node tools/lookdev.mjs --pass 03 --size 960x540  other size
//   node tools/lookdev.mjs --pass 03 --extra name:shot:season:hour:wx   one extra frame
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';
import { FRAMES } from './frames.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);
const pass = String(opt('pass', '01')).padStart(2, '0');
const only = opt('only', null);
const phone = flag('phone');
const [W, H] = (opt('size', phone ? '390x844' : '1920x1080')).split('x').map(Number);
const dpr = phone ? 2 : 1;
const outDir = path.join(ROOT, 'lookdev', 'pass-' + pass);
fs.mkdirSync(outDir, { recursive: true });

let frames = FRAMES;
if (only) { const set = new Set(only.split(',').map((s) => parseInt(s, 10))); frames = frames.filter((f) => set.has(f.n)); }
for (const ex of args.flatMap((a, i) => (a === '--extra' ? [args[i + 1]] : []))) {
  const [name, shot, season, hour, wx] = ex.split(':');
  frames.push({ n: 100 + frames.length, name, shot: shot || 'lake', season: season || 'winter', hour: parseFloat(hour || '12'), wx: wx || 'clear' });
}

const METRICS = `() => {
  const c = document.getElementById('view'); const gl = c.getContext('webgl2');
  const w = c.width, h = c.height; const px = new Uint8Array(w * h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let clip = 0, crushed = 0, sum = 0, sat = 0, n = w * h, skyClip = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 255) clip++;
    if (mx < 4) crushed++;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sat += mx > 0 ? (mx - mn) / mx : 0;
  }
  return { w, h, clipPct: +(100 * clip / n).toFixed(3), crushedPct: +(100 * crushed / n).toFixed(3), meanPct: +(100 * sum / n / 255).toFixed(2), meanSat: +(sat / n).toFixed(3) };
}`;

const browser = await launch();
const t0 = Date.now();
const metricsFile = path.join(outDir, 'metrics.json');
const metrics = fs.existsSync(metricsFile) ? JSON.parse(fs.readFileSync(metricsFile, 'utf8')) : {};      // a resumed pass keeps the frames it already measured
const h = await open(browser, { capture: 1, ui: 0, q: opt('q', 'high') }, { width: W, height: H }, dpr);
if (h.errors.length || !(await h.page.evaluate(() => typeof window.__set === 'function'))) {
  for (const e of h.errors.slice(0, 8)) console.log('PAGE ERROR:', e.split('\n').filter((l) => /ERROR|Error|error|not a function|undefined/.test(l)).slice(0, 6).join(' | ').slice(0, 900));
  console.log('BOOT ERROR:', await h.page.evaluate(() => window.__error || null));
  const cdp = await h.ctx.newCDPSession(h.page);
  await cdp.send('Runtime.enable');
  cdp.on('Runtime.exceptionThrown', (e) => { const d = e.exceptionDetails; console.log('EXC', d.text, d.url, 'line', d.lineNumber + 1, 'col', d.columnNumber + 1, d.exception && d.exception.description); });
  await h.page.reload({ waitUntil: 'load' }); await h.page.waitForTimeout(4000);
  await close(h); await browser.close(); process.exit(1);
}
for (const f of frames) {
  if (fs.existsSync(path.join(outDir, String(f.n).padStart(2, '0') + '_' + f.name + '.png'))) continue;      // already rendered in an earlier run
  const t1 = Date.now();
  const state = { season: f.season, hour: f.hour, wx: f.wx, settle: true };
  if (f.shot) { state.shot = f.shot; state.t = f.t !== undefined ? f.t : 7; }
  if (f.camera) { state.camera = f.camera; state.look = f.look; state.fov = f.fov; }
  await h.page.evaluate((s) => window.__set(s), state);
  // let the wind and everything that moves settle into the shot
  const steps = f.warm !== undefined ? f.warm : 45;
  await h.page.evaluate((n) => window.__advance(1 / 30, n), steps);
  // Render, then read the canvas back in the same task: this also forces the software GPU to finish the frame.
  const res = await h.page.evaluate((src) => { window.__render(); const m = (0, eval)('(' + src + ')()'); const png = document.getElementById('view').toDataURL('image/png'); return { m, png }; }, METRICS);
  const m = res.m; const png = res.png;
  m.info = await h.page.evaluate(() => window.__info());
  m.ms = Date.now() - t1;
  metrics[f.name] = m;
  fs.writeFileSync(path.join(outDir, String(f.n).padStart(2, '0') + '_' + f.name + '.png'), Buffer.from(png.split(',')[1], 'base64'));
  console.log(String(f.n).padStart(2, '0'), f.name, 'clip', m.clipPct + '%', 'crushed', m.crushedPct + '%', 'mean', m.meanPct + '%', 'sat', m.meanSat, 'calls', m.info.calls, 'tris', m.info.tris, (m.ms / 1000).toFixed(1) + 's');
}
const errs = h.errors.slice();
await close(h); await browser.close();
fs.writeFileSync(metricsFile, JSON.stringify(metrics, null, 2));
if (errs.length) fs.writeFileSync(path.join(outDir, 'errors.txt'), errs.join('\n'));
console.log('pass', pass, 'done in', ((Date.now() - t0) / 1000).toFixed(0) + 's', errs.length ? 'ERRORS: ' + errs.length : 'no console errors');

// contact sheet: every frame next to the same frame from the previous pass
const prev = String(parseInt(pass, 10) - 1).padStart(2, '0');
const prevDir = path.join(ROOT, 'lookdev', 'pass-' + prev);
const files = fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).sort();
const all = fs.existsSync(metricsFile) ? JSON.parse(fs.readFileSync(metricsFile, 'utf8')) : metrics;
let html = '<!doctype html><meta charset="utf-8"><title>Look-dev contact sheet, pass ' + pass + '</title><style>body{background:#14171d;color:#e9dfc8;font:14px/1.4 Inter,system-ui,sans-serif;margin:20px}h1{font:600 22px Fraunces,serif}h2{font:600 15px Inter;margin:18px 0 6px}.row{display:flex;gap:8px;flex-wrap:wrap}.cell{flex:1 1 46%;min-width:300px}.cell img{width:100%;border-radius:6px;display:block}.cap{opacity:.75;font-size:12px;margin:3px 0 10px}</style>';
html += '<h1>Zhod Christmas Bunker — look-dev pass ' + pass + '</h1><p>Left: this pass. Right: pass ' + prev + ' (if it exists).</p>';
for (const f of files) {
  const p = path.join(prevDir, f);
  const m = all[Object.keys(all).find((k) => f.endsWith(k))] || {};
  html += '<h2>' + f + '</h2><div class="row"><div class="cell"><img loading="lazy" src="' + f + '"><div class="cap">pass ' + pass + ' — clip ' + m.clipPct + '%, crushed ' + m.crushedPct + '%, mean ' + m.meanPct + '%, sat ' + m.meanSat + '</div></div>';
  html += '<div class="cell">' + (fs.existsSync(p) ? '<img loading="lazy" src="../pass-' + prev + '/' + f + '"><div class="cap">pass ' + prev + '</div>' : '<div class="cap">no previous pass</div>') + '</div></div>';
}
fs.writeFileSync(path.join(outDir, 'contact.html'), html);
