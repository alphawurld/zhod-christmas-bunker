// tools/shot.mjs — render one frame through the capture hooks, save it, and print console errors, renderer info and an optional eval result.
//   node tools/shot.mjs --out lookdev/tmp/a.png --shot lake --season winter --hour 17 --wx clear --size 640x360
//   --mods a,b (load only these systems)   --camera x,y,z   --look x,y,z   --fov 40   --warm 30 (steps of 1/30 s before the frame)
//   --q high|low   --dpr 1   --ui 1   --day 355   --dT 0   --wind 3 (override the wind, m/s)   --t 7 (shot time, s)   --noshot
//   --pre "js expression run before the frame"   --eval "js expression, may use window.__G"   --timeout 180 (s)
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);
const [W, H] = opt('size', '640x360').split('x').map(Number);
const out = path.resolve(ROOT, opt('out', 'lookdev/tmp/shot.png'));
fs.mkdirSync(path.dirname(out), { recursive: true });
const vec = (s) => (s ? s.split(',').map(Number) : null);

const browser = await launch();
const params = { capture: 1, ui: opt('ui', '0'), q: opt('q', 'high') };
if (opt('mods', null)) params.mods = opt('mods');
const h = await open(browser, params, { width: W, height: H }, parseFloat(opt('dpr', '1')), { timeout: parseFloat(opt('timeout', '180')) * 1000 });
const fail = async (why) => {
  console.log('FAILED:', why);
  for (const e of h.errors.slice(0, 10)) console.log('  console:', e.slice(0, 600));
  console.log('  __error:', await h.page.evaluate(() => window.__error || null));
  await close(h); await browser.close(); process.exit(1);
};
if (!(await h.page.evaluate(() => window.__ready === true && typeof window.__set === 'function'))) { await fail('the page did not boot'); }

const state = { settle: true };
for (const k of ['season', 'wx']) if (opt(k, null) !== null) state[k] = opt(k);
for (const k of ['hour', 'day', 'dT', 'wind']) if (opt(k, null) !== null) state[k] = parseFloat(opt(k));
if (opt('shot', null) && !flag('noshot')) { state.shot = opt('shot'); state.t = parseFloat(opt('t', '7')); }
const cam = vec(opt('camera', null)), look = vec(opt('look', null));
if (cam) { state.camera = cam; state.look = look || [0, 5, 0]; if (opt('fov', null)) state.fov = parseFloat(opt('fov')); }
await h.page.evaluate((s) => window.__set(s), state);
if (opt('pre', null)) await h.page.evaluate(opt('pre'));
await h.page.evaluate((n) => window.__advance(1 / 30, n), parseInt(opt('warm', '30'), 10));
const res = await h.page.evaluate(() => {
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
fs.writeFileSync(out, Buffer.from(res.png.split(',')[1], 'base64'));
delete res.png;
console.log('saved', out, JSON.stringify(res));
console.log('info', JSON.stringify(await h.page.evaluate(() => window.__info())));
if (opt('eval', null)) {
  const ev = await h.page.evaluate(opt('eval'));
  if (typeof ev === 'string' && ev.startsWith('data:image/png;base64,') && opt('evalout', null)) { fs.writeFileSync(path.resolve(ROOT, opt('evalout')), Buffer.from(ev.split(',')[1], 'base64')); console.log('eval image saved', opt('evalout')); }
  else console.log('eval', JSON.stringify(ev));
}
if (h.errors.length) { console.log('CONSOLE ERRORS', h.errors.length); for (const e of h.errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
await close(h); await browser.close();
