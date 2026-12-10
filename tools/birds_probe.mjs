// tools/birds_probe.mjs — open the site with only the wildlife modules and report where the boot gets to.
// The photo scans are aborted in the browser: they are 2k textures that the software renderer cannot afford here,
// and none of them belong to the wildlife.
import { launch, serve } from './lib.mjs';

const mods = process.argv[2] || 'waves,birds,butterflies';
const browser = await launch({ args: ['--disable-dev-shm-usage', '--disable-gpu-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.route('**/textures/**', (route) => route.abort());
const logs = [], errors = [];
page.on('console', (m) => logs.push('[' + m.type() + '] ' + m.text()));
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
const server = await serve();
await page.goto('http://127.0.0.1:' + server.port + '/index.html?' + new URLSearchParams({ capture: 1, ui: 0, q: 'low', mods }).toString(), { waitUntil: 'domcontentloaded', timeout: 120000 });
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  let s = null;
  try {
    s = await page.evaluate(() => ({
      ready: !!window.__ready,
      prog: window.__progressState ? window.__progressState.label + ' @' + window.__progressState.f : null,
      failed: window.__failed, G: !!window.__G, err: window.__error || null,
    }));
  } catch (e) { s = { err: String(e).slice(0, 100) }; }
  console.log(i * 3 + 's', JSON.stringify(s));
  if (s && (s.ready || s.err)) break;
}
console.log('errors', errors.length);
for (const e of errors.slice(0, 6)) console.log('  ' + e.slice(0, 900));
for (const l of logs.slice(-12)) console.log('  log ' + l.slice(0, 300));
await page.close(); await ctx.close(); server.server.close(); await browser.close();
