// tools/heroleaf_shot.mjs — renders the hero-leaf macro frames from one page load.
//   node tools/heroleaf_shot.mjs --views lookdev/agents/heroleaf/views1.json --outdir lookdev/agents/heroleaf
// The orbit controls re-aim the camera at their own target every frame, so the shot is placed again after the warm-up
// (the same trick tools/props_shot.mjs uses) and the camera is put in shot mode so the controls leave it alone.
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [W, H] = opt('size', '640x360').split('x').map(Number);
const outdir = path.resolve(ROOT, opt('outdir', 'lookdev/agents/heroleaf'));
fs.mkdirSync(outdir, { recursive: true });
const vs = opt('views', '[]');
const views = fs.existsSync(vs) ? JSON.parse(fs.readFileSync(vs, 'utf8')) : JSON.parse(vs);

const browser = await launch();
const params = { capture: 1, ui: 0, q: opt('q', 'high') };
if (opt('mods', null)) params.mods = opt('mods');
const t0 = Date.now();
const h = await open(browser, params, { width: W, height: H }, parseFloat(opt('dpr', '1')), { timeout: parseFloat(opt('timeout', '420')) * 1000 });
const fail = async (why) => {
  console.log('FAILED:', why);
  for (const e of h.errors.slice(0, 12)) console.log('  console:', e.slice(0, 600));
  try { console.log('  __error:', await h.page.evaluate(() => window.__error || null)); } catch {}
  await close(h); await browser.close(); process.exit(1);
};
if (!(await h.page.evaluate(() => window.__ready === true && typeof window.__set === 'function'))) await fail('the page did not boot');
console.log('booted in', ((Date.now() - t0) / 1000).toFixed(1), 's');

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

for (const v of views) {
  const s = { settle: true };
  for (const k of ['season', 'wx', 'hour', 'day', 'dT', 'wind']) if (v[k] !== undefined) s[k] = v[k];
  if (v.shot) { s.shot = v.shot; s.t = v.t !== undefined ? v.t : 6; }
  const tv = Date.now();
  await h.page.evaluate((st) => window.__set(st), s);
  // the shot has to be live before the warm-up, or the leaf is too far away and nothing happens on it
  await h.page.evaluate(async (vv) => {
    const m = await import('/js/cameras.js');
    if (vv.shot) { m.cameras.mode = 'shot'; m.cameras.shot = vv.shot; m.cameras.shotDur = 1000; m.cameras.place(vv.shot, vv.t !== undefined ? vv.t : 6); }
    if (vv.camera) {
      // keep the free camera where the job wants it: the orbit controls move it every frame
      const c = window.__G.camera;
      window.__G.steps.push(() => { c.position.set(vv.camera[0], vv.camera[1], vv.camera[2]); c.lookAt(vv.look[0], vv.look[1], vv.look[2]); });
      if (vv.fov) { m.cameras.baseFov = vv.fov; m.cameras.applyFov(); }
    }
  }, v);
  if (v.pre) await h.page.evaluate(v.pre);
  await h.page.evaluate((n) => window.__advance(1 / 30, n), v.warm !== undefined ? v.warm : 120);
  // put the camera back where the shot wants it
  await h.page.evaluate(async (vv) => {
    const m = await import('/js/cameras.js');
    if (vv.shot) { m.cameras.mode = 'shot'; m.cameras.place(vv.shot, vv.t !== undefined ? vv.t : 6); }
  }, v);
  await h.page.evaluate(() => window.__advance(0, 1));
  const res = await grab();
  const file = path.join(outdir, (v.name || 'view') + '.png');
  fs.writeFileSync(file, Buffer.from(res.png.split(',')[1], 'base64'));
  delete res.png;
  console.log('saved', path.relative(ROOT, file), JSON.stringify(res), ((Date.now() - tv) / 1000).toFixed(1) + ' s');
  if (opt('eval', null)) console.log('eval', JSON.stringify(await h.page.evaluate(opt('eval'))));
}
console.log('info', JSON.stringify(await h.page.evaluate(() => window.__info())));
console.log('failed', JSON.stringify(await h.page.evaluate(() => window.__failed || {})));
if (h.errors.length) { console.log('CONSOLE ERRORS', h.errors.length); for (const e of h.errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
await close(h); await browser.close();
