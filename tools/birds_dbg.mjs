// tools/birds_dbg.mjs — one browser session, one evaluation: why are the birds not drawn?
import { launch, serve } from './lib.mjs';

const browser = await launch({ args: ['--disable-dev-shm-usage', '--disable-gpu-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 });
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
const out = await page.evaluate(() => {
  const B = window.__G.birds;
  const m = B.mesh;
  const g = B.flock[0];
  const cam = window.__G.camera;
  const attr = m.geometry.getAttribute('aInfo');
  const pos = m.geometry.getAttribute('position');
  const inst = Array.from(m.instanceMatrix.array.slice(0, 16)).map((v) => +v.toFixed(3));
  return {
    count: m.count, visible: m.visible, inScene: !!m.parent, frustum: m.frustumCulled,
    bird: [g.x, g.y, g.z].map((v) => +v.toFixed(2)), state: g.state, hidden: g.hidden, owner: g.owner,
    inst, attrSample: [attr.getX(0), attr.getY(0), attr.getZ(0)],
    posSample: [pos.getX(0), pos.getY(0), pos.getZ(0)].map((v) => +v.toFixed(3)),
    aVariant: Array.from(m.geometry.getAttribute('aVariant').array.slice(0, 4)),
    aPhase: Array.from(m.geometry.getAttribute('aPhase').array.slice(0, 4)).map((v) => +v.toFixed(2)),
    aState: Array.from(m.geometry.getAttribute('aState').array.slice(0, 8)).map((v) => +v.toFixed(2)),
    cam: cam.position.toArray().map((v) => +v.toFixed(2)),
    prog: window.__G.renderer.info.programs.map((p) => p.name),
    frustumCulled: m.frustumCulled,
    matrixWorld: Array.from(m.matrixWorld.elements).map((v) => +v.toFixed(2)),
  };
});
console.log(JSON.stringify(out, null, 1));
console.log('errors', errors.length);
for (const e of errors.slice(0, 5)) console.log('  ' + e.slice(0, 400));
await page.close(); await ctx.close(); server.server.close(); await browser.close();
