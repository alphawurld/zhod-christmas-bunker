// tools/findline.mjs — find what draws a thin stray line across a frame: hide half of the scene's top-level objects, render,
// measure the line, and bisect until the object that draws it is known.
//   node tools/findline.mjs [--shot hearth] [--season winter] [--hour 20] [--out lookdev/tmp/findline]
// The line is measured along the segment given by --seg x0,y0,x1,y1 (image pixels, 640x360) or found as the strongest thin
// bright row-difference in the frame.
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const out = path.resolve(ROOT, opt('out', 'lookdev/tmp/findline'));
fs.mkdirSync(out, { recursive: true });
const state = { season: opt('season', 'winter'), hour: parseFloat(opt('hour', '20')), wx: opt('wx', 'clear'), shot: opt('shot', 'hearth'), t: parseFloat(opt('t', '6')), settle: true };

const browser = await launch();
const h = await open(browser, { capture: 1, ui: 0, q: 'high' }, { width: 640, height: 360 }, 1, { timeout: 900000 });
const page = h.page;
if (h.errors.length) console.log('boot errors:', h.errors.slice(0, 4).join(' | ').slice(0, 500));
await page.evaluate((s) => window.__set(s), state);
await page.evaluate(() => window.__advance(1 / 30, 2));

// render, read the canvas back, and measure the strongest thin bright line of the frame (rows of pixels that are much brighter
// than the pixels 6 px above and below, along a straight segment)
const measure = () => page.evaluate(() => {
  window.__render();
  const c = document.getElementById('view'), gl = c.getContext('webgl2'), W = c.width, H = c.height, px = new Uint8Array(W * H * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const L = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = ((H - 1 - y) * W + x) * 4; L[y * W + x] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]; }
  // candidate segments: for a grid of start points and slopes, the mean excess along the segment
  let best = { score: 0 };
  for (let x0 = 20; x0 < W - 20; x0 += 20) for (let y0 = 40; y0 < H - 40; y0 += 12) for (let sl = -0.6; sl <= 0.61; sl += 0.05) {
    let s = 0, n = 0, blue = 0;
    for (let x = x0; x < W - 20; x += 6) {
      const y = Math.round(y0 + sl * (x - x0));
      if (y < 8 || y > H - 9) break;
      let m = -1e9, mb = 0;
      for (let dy = -2; dy <= 2; dy++) { const d = L[(y + dy) * W + x] - 0.5 * (L[(y + dy - 6) * W + x] + L[(y + dy + 6) * W + x]); if (d > m) { m = d; const i = ((H - 1 - (y + dy)) * W + x) * 4; mb = px[i + 2] - px[i]; } }
      s += m; blue += mb; n++;
    }
    if (n > 20) { const sc = s / n; if (sc > best.score) best = { score: +sc.toFixed(1), x0, y0, slope: +sl.toFixed(2), n, blueMinusRed: +(blue / n).toFixed(1) }; }
  }
  return { best, png: c.toDataURL('image/png') };
});
const save = (name, r) => fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(r.png.split(',')[1], 'base64'));

let r = await measure();
save('base', r);
console.log('baseline', JSON.stringify(r.best));
const kids = await page.evaluate(() => window.__G.scene.children.map((o, i) => ({ i, name: o.name || o.type, visible: o.visible, light: !!o.isLight })));
let list = kids.filter((k) => k.visible && !k.light).map((k) => k.i);
console.log('top-level objects:', list.length);
const hide = (idx) => page.evaluate((ids) => { for (const o of window.__G.scene.children) if (ids.includes(o.__i)) o.visible = false; }, idx);
const show = (idx) => page.evaluate((ids) => { for (const o of window.__G.scene.children) if (ids.includes(o.__i)) o.visible = true; }, idx);
await page.evaluate((ids) => { window.__G.scene.children.forEach((o, i) => { o.__i = i; }); }, list);
const thr = Math.max(6, r.best.score * 0.35);
let found = null;
for (let step = 0; step < 12 && list.length > 1; step++) {
  const half = list.slice(0, Math.ceil(list.length / 2));
  await hide(half);
  const a = await measure();
  await show(half);
  if (a.best.score < thr) { list = half; console.log('step', step, 'line gone with', half.length, 'hidden; score', a.best.score); }
  else {
    const other = list.slice(Math.ceil(list.length / 2));
    await hide(other);
    const b = await measure();
    await show(other);
    if (b.best.score < thr) { list = other; console.log('step', step, 'line gone with', other.length, 'hidden; score', b.best.score); }
    else { console.log('step', step, 'hiding either half leaves the line (', a.best.score, b.best.score, '): it is drawn by more than one object or after the scene'); break; }
  }
}
const info = await page.evaluate((ids) => ids.map((i) => { const o = window.__G.scene.children[i]; const m = o.material ? (Array.isArray(o.material) ? o.material[0] : o.material) : null; return { i, name: o.name || o.type, type: o.type, children: o.children ? o.children.length : 0, mat: m ? (m.name || (m.userData && m.userData.surf && m.userData.surf.id) || m.type) : null, transparent: m ? !!m.transparent : null, depthTest: m ? m.depthTest : null }; }), list);
console.log('suspect(s):', JSON.stringify(info));
if (list.length === 1) { await hide(list); const c = await measure(); save('without', c); console.log('without it:', JSON.stringify(c.best)); await show(list); }
await close(h); await browser.close();
