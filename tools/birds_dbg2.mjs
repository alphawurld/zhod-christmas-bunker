// tools/birds_dbg2.mjs — one session: where is the bird, what reaches the shader, and does it draw?
import fs from 'node:fs';
import { launch, serve } from './lib.mjs';

const browser = await launch({ args: ['--disable-dev-shm-usage', '--disable-gpu-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.route('**/textures/**', (r) => r.abort());
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|textures\//.test(m.text())) errors.push(m.text()); });
const server = await serve();
const params = new URLSearchParams({ capture: 1, ui: 0, q: 'low', mods: 'waves,birds,butterflies' });
await page.goto('http://127.0.0.1:' + server.port + '/index.html?' + params.toString(), { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.waitForFunction('window.__ready === true', null, { timeout: 200000, polling: 200 });
await page.evaluate(() => window.__set({ season: 'spring', hour: 10 }));
await page.evaluate(() => window.__advance(1 / 30, 90));

const info = await page.evaluate(() => {
  const B = window.__G.birds;
  const g = B.flock[0];
  const cam = window.__G.camera;
  const d = new (window.__G.camera.position.constructor)(0, 0, -1);
  cam.getWorldDirection(d);
  return {
    bird: [g.x, g.y, g.z].map((v) => +v.toFixed(2)),
    aVariant: Array.from(B.mesh.geometry.getAttribute('aVariant').array.slice(0, 10)),
    aPhase: Array.from(B.mesh.geometry.getAttribute('aPhase').array.slice(0, 4)).map((v) => +v.toFixed(2)),
    aState: Array.from(B.mesh.geometry.getAttribute('aState').array.slice(0, 8)).map((v) => +v.toFixed(2)),
    count: B.mesh.count,
    idx: B.mesh.geometry.index.count,
    verts: B.mesh.geometry.attributes.position.count,
  };
});
console.log('info', JSON.stringify(info));

// put the camera 3.4 m from the bird, looking straight at it, and render twice: normal, then wireframe
const p = info.bird;
await page.evaluate((s) => {
  const c = window.__G.camera;
  c.position.set(s.bird[0] + Math.cos(2.2) * 3.4, s.bird[1] + 1.0, s.bird[2] + Math.sin(2.2) * 3.4);
  c.lookAt(s.bird[0], s.bird[1], s.bird[2]);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
}, { bird: p });
const camNow = await page.evaluate(() => {
  const c = window.__G.camera;
  return { pos: c.position.toArray().map((v) => +v.toFixed(2)), rot: c.rotation.toArray().slice(0, 3).map((v) => +(v * 57.3).toFixed(1)), fov: c.fov, near: c.near };
});
console.log('camera', JSON.stringify(camNow));
const shot = async (name) => {
  try {
    const png = await page.evaluate(() => { window.__render(); return document.getElementById('view').toDataURL('image/png'); });
    fs.writeFileSync('/workspace/lookdev/agents/birds/' + name, Buffer.from(png.split(',')[1], 'base64'));
    console.log('saved', name);
  } catch (err) { console.log('shot failed', name, String(err).slice(0, 120)); }
};
await shot('dbg_normal.png');
await page.evaluate(() => { window.__G.birds.mesh.material.wireframe = true; window.__G.birds.mesh.material.needsUpdate = true; });
await shot('dbg_wire.png');
console.log('errors', errors.length);
for (const e of errors.slice(0, 5)) console.log('  ' + e.slice(0, 400));
await page.close(); await ctx.close(); server.server.close(); await browser.close();
