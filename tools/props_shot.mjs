// props_shot.mjs — render a batch of look-dev frames in one browser page.
// The CDN is slow, so the jsDelivr files are cached under lookdev/props/cdn_cache and served from there.
//   node tools/props_shot.mjs jobs.json [outDir]
// Each job: { name, camera:[x,y,z], look:[x,y,z], fov, season, hour, wx, day, wind, warm, water:true, eval:"..." }
// "water": true injects a flat test water plane at y=0 (hidden by the land) so the floating props can be judged
// while water.js is still a stub.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, ROOT } from './lib.mjs';

const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const outDir = process.argv[3] || 'lookdev/props';
const mods = process.env.PROPS_MODS || 'waves,props';
const q = process.env.PROPS_Q || 'high';
const size = (process.env.PROPS_SIZE || '640x360');
const CACHE = path.resolve(ROOT, 'lookdev/props/cdn_cache');
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

const browser = await launch();
const [W, H] = size.split('x').map(Number);
const { server, port } = await serve();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));

// serve jsDelivr from the local cache (and fill the cache on the first run)
await page.route('**://cdn.jsdelivr.net/**', async (route) => {
  const url = route.request().url();
  const key = url.replace(/^https?:\/\/cdn\.jsdelivr\.net\//, '');
  const file = path.join(CACHE, key);
  if (fs.existsSync(file)) {
    await route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'content-type': 'application/javascript' } });
    return;
  }
  const resp = await route.fetch();
  const body = await resp.body();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  await route.fulfill({ status: resp.status(), body, headers: { 'content-type': 'application/javascript' } });
});
await page.route('**://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await page.route('**://fonts.gstatic.com/**', (r) => r.fulfill({ status: 200, contentType: 'font/ttf', body: Buffer.alloc(0) }));

const t0 = Date.now();
console.log('launched', new Date().toISOString());
const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams({ capture: '1', ui: '0', q, mods }).toString();
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
try { await page.waitForFunction('window.__ready === true', null, { timeout: 240000, polling: 100 }); }
catch (e) { errors.push('TIMEOUT waiting for __ready'); }
const ready = await page.evaluate(() => window.__ready === true);
if (!ready) {
  console.log('FAILED: the page did not boot');
  for (const e of errors.slice(0, 8)) console.log('  console:', e.slice(0, 600));
  console.log('  __error:', await page.evaluate(() => window.__error || null));
  console.log('  failed:', await page.evaluate(() => window.__failed || null));
  await ctx.close(); server.close(); await browser.close(); process.exit(1);
}
fs.mkdirSync(path.resolve(ROOT, outDir), { recursive: true });
console.log('booted in', ((Date.now() - t0) / 1000).toFixed(1), 's');

for (const job of jobs) {
  const t1 = Date.now();
  try {
  const state = { settle: true };
  for (const k of ['season', 'wx']) if (job[k] !== undefined) state[k] = job[k];
  for (const k of ['hour', 'day', 'dT', 'wind']) if (job[k] !== undefined) state[k] = job[k];
  if (job.shot) { state.shot = job.shot; state.t = job.t === undefined ? 7 : job.t; }
  if (job.camera) { state.camera = job.camera; state.look = job.look || [0, 5, 0]; if (job.fov) state.fov = job.fov; }
  await page.evaluate((s) => window.__set(s), state);
  await page.evaluate((n) => window.__advance(1 / 30, n), job.warm === undefined ? 30 : job.warm);
  // the orbit controls re-aim the camera at their target every frame, so the shot is set after the last step
  if (job.camera) {
    await page.evaluate(({ c, l }) => { const cam = window.__G.camera; cam.position.set(c[0], c[1], c[2]); cam.lookAt(l[0], l[1], l[2]); },
      { c: job.camera, l: job.look || [0, 5, 0] });
  }
  await page.evaluate(async ({ useWater, threeUrl }) => {
    const G = window.__G;
    if (useWater && !G.__testWater) {
      const THREE = await import(threeUrl);
      const geo = new THREE.PlaneGeometry(300, 300);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({ color: 0x1b3a44, roughness: 0.07, metalness: 0.15 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(0, 0, 40);
      m.receiveShadow = true;
      G.scene.add(m);
      G.__testWater = m;
    }
    if (!useWater && G.__testWater) { G.scene.remove(G.__testWater); G.__testWater = null; }
  }, { useWater: !!job.water, threeUrl: THREE_URL });
  if (job.pre) await page.evaluate(job.pre);
  const res = await page.evaluate(() => {
    window.__render();
    const c = document.getElementById('view');
    return { png: c.toDataURL('image/png') };
  });
  const out = path.resolve(ROOT, outDir, job.name + '.png');
  fs.writeFileSync(out, Buffer.from(res.png.split(',')[1], 'base64'));
  const info = await page.evaluate(() => window.__info());
  let ev = null;
  if (job.eval) ev = await page.evaluate(job.eval);
  console.log('saved', out, 'info', JSON.stringify(info), 'eval', JSON.stringify(ev), 'took', ((Date.now() - t1) / 1000).toFixed(1), 's');
  } catch (err) { console.log('JOB FAILED', job.name, String(err).slice(0, 200)); }
}
if (errors.length) { console.log('CONSOLE ERRORS', errors.length); for (const e of errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
else console.log('CONSOLE ERRORS 0');
await ctx.close(); server.close(); await browser.close();
