// tools/canoe_look.mjs — render the canoe from several angles and run its automated check.
//   node tools/canoe_look.mjs [--out lookdev/canoe] [--winter] [--test] [--wxseq] [--only a,b] [--size 480x270]
// It has its own browser launcher: the shared one in lib.mjs can run out of memory when several agents render at once.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve, launch as slotLaunch } from './lib.mjs';   // lib.mjs takes one of the two render slots, so the browsers do not get OOM-killed

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/lib/node_modules/playwright');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);
const OUT = path.resolve(ROOT, opt('out', 'lookdev/canoe'));
fs.mkdirSync(OUT, { recursive: true });

const MODS = opt('mods', 'waves,water,canoe,props');
const [W, H] = opt('size', '480x270').split('x').map(Number);
const season = opt('season', 'summer');
const hour = opt('hour', '15');
const wx = opt('wx', 'clear');
const wind = opt('wind', null);
const only = (opt('only', '') || '').split(',').filter(Boolean);

const launch = slotLaunch;

let browser, server, port = 0;
for (let attempt = 1; attempt <= 3; attempt++) {
  try {
    browser = await launch();
    const s = await serve();
    server = s.server; port = s.port;
    break;
  } catch (e) { console.log('launch attempt ' + attempt + ' failed: ' + e.message); }
}

let page = null, errors = [];
const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams({ capture: '1', ui: '0', q: 'high', mods: MODS }).toString();
let booted = false;
for (let attempt = 1; attempt <= 3 && !booted; attempt++) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page = await ctx.newPage();
  errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction('window.__ready === true', null, { timeout: 600000, polling: 200 });
    booted = true;
  } catch (e) {
    console.log('boot attempt ' + attempt + ' failed: ' + String(e.message).split('\n')[0]);
    try { await ctx.close(); } catch (e2) { }
  }
}
const PAGE = page;
if (!booted) {
  console.log('FAILED: the page did not boot');
  for (const e of errors.slice(0, 10)) console.log('  console:', e.slice(0, 600));
  await browser.close(); server.close(); process.exit(1);
}

const state = { season, hour: parseFloat(hour), wx };
if (wind !== null) state.wind = parseFloat(wind);
await PAGE.evaluate((s) => window.__set(s), state);

async function render(name, camPos, lookPos, fov) {
  // the orbit controls take the camera back on every frame, so the scene is advanced first and the camera placed last
  await PAGE.evaluate(() => window.__advance(1 / 30, 2));
  await PAGE.evaluate((o) => { window.__set({ camera: o.cam, look: o.look, fov: o.fov }); }, { cam: camPos, look: lookPos, fov });
  let res;
  try {
    res = await PAGE.evaluate(() => {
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
      return { clipPct: +(100 * clip / n).toFixed(2), crushedPct: +(100 * crushed / n).toFixed(2), meanPct: +(100 * sum / n / 255).toFixed(1), png: c.toDataURL('image/png') };
    });
  } catch (e) { console.log('render ' + name + ' failed: ' + String(e.message).split('\n')[0]); return; }
  const file = path.join(OUT, name + '.png');
  fs.writeFileSync(file, Buffer.from(res.png.split(',')[1], 'base64'));
  delete res.png;
  console.log('saved', file, JSON.stringify(res));
}

console.log('info', JSON.stringify(await PAGE.evaluate(() => window.__info())));
console.log('canoe budget', JSON.stringify(await PAGE.evaluate(() => {
  const root = window.__G.scene.getObjectByName('canoe');
  let meshes = 0, tris = 0;
  root.traverse((o) => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  return { meshes, tris: Math.round(tris), reflectionLayer: root.children.every((o) => o.layers.isEnabled(1)) };
})));
console.log('canoe', JSON.stringify(await PAGE.evaluate(() => {
  const c = window.__G.canoe;
  return c ? { center: c.center.toArray().map(v => +v.toFixed(2)), bow: c.bow.toArray().map(v => +v.toFixed(2)), heading: +c.heading.toFixed(3) } : null;
})));

const views = [
  { name: 'a-broadside', off: [0, 1.15, 6.2], at: [0, 0.30, 0], fov: 40 },
  { name: 'b-bowquarter', off: [4.2, 1.05, -3.0], at: [0, 0.25, 0], fov: 38 },
  { name: 'c-abeam', off: [-4.4, 0.85, 0.4], at: [0, 0.22, 0], fov: 36 },
  { name: 'd-above', off: [0.2, 6.0, 3.0], at: [0, 0, 0], fov: 42 },
  { name: 'e-into', off: [-1.4, 1.7, 2.0], at: [1.2, 0.15, 0], fov: 46 },
  { name: 'f-stern', off: [-4.6, 1.0, 1.6], at: [-0.4, 0.3, 0], fov: 38 },
];
for (const v of views) {
  if (only.length && !only.some((o) => v.name.indexOf(o) === 0)) continue;
  const pos = await PAGE.evaluate((o) => { const c = window.__G.canoe.center; return [c.x + o.off[0], o.off[1], c.z + o.off[2]]; }, v);
  const look = await PAGE.evaluate((o) => { const c = window.__G.canoe.center; return [c.x + o.at[0], o.at[1], c.z + o.at[2]]; }, v);
  await render(v.name, pos, look, v.fov);
}

// the same check in calm, breezy and storm wind
if (flag('wxseq')) {
  for (const w of ['clear', 'cloudy', 'storm']) {
    await PAGE.evaluate((x) => window.__set({ wx: x, season: 'summer' }), w);
    await PAGE.evaluate(() => window.__advance(1 / 30, 60 * 10));
    const t = await PAGE.evaluate(() => window.__tests.canoe());
    console.log('TEST ' + w + ' ' + JSON.stringify(t));
  }
}

if (flag('winter')) {
  await PAGE.evaluate(() => window.__set({ season: 'winter', hour: 11, wx: 'clear' }));
  await PAGE.evaluate(() => window.__advance(1 / 30, 60 * 14));
  const s = await PAGE.evaluate(() => ({ mode: window.__G.canoe.st.mode, c: window.__G.canoe.center.toArray().map(v => +v.toFixed(2)), r: +window.__G.canoe.st.r.toFixed(2) }));
  console.log('winter', JSON.stringify(s));
  await render('g-winter', [s.c[0] + 3.6, s.c[1] + 1.5, s.c[2] + 3.4], [s.c[0], s.c[1] + 0.2, s.c[2]], 40);
  await render('h-winter-side', [s.c[0] + 0.2, s.c[1] + 1.0, s.c[2] + 5.4], [s.c[0], s.c[1] + 0.2, s.c[2]], 38);
}

if (flag('test')) {
  const t = await PAGE.evaluate(() => window.__tests.canoe());
  console.log('TEST ' + JSON.stringify(t));
}

if (errors.length) { console.log('CONSOLE ERRORS ' + errors.length); for (const e of errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
else console.log('CONSOLE ERRORS 0');
await browser.close();
server.close();
