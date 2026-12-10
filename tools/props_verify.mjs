// props_verify.mjs — boot the site with only the props system, run its automated check in two seasons,
// and report the console errors and the renderer numbers. No extra frames are rendered.
//   node tools/props_verify.mjs
import { launch, serve, ROOT } from './lib.mjs';

const mods = process.env.PROPS_MODS || 'waves,props';
const q = process.env.PROPS_Q || 'high';
const browser = await launch();
const { server, port } = await serve();
const ctx = await browser.newContext({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
await page.route('**://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await page.route('**://fonts.gstatic.com/**', (r) => r.fulfill({ status: 200, contentType: 'font/ttf', body: Buffer.alloc(0) }));

const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams({ capture: '1', ui: '0', q, mods }).toString();
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 });
try { await page.waitForFunction('window.__ready === true', null, { timeout: 300000, polling: 100 }); }
catch (e) { errors.push('TIMEOUT waiting for __ready'); }
const ready = await page.evaluate(() => window.__ready === true);
console.log('ready', ready, 'failed modules', JSON.stringify(await page.evaluate(() => window.__failed || {})));

for (const st of [{ season: 'summer', hour: 10 }, { season: 'winter', hour: 16 }, { season: 'autumn', hour: 17 }]) {
  await page.evaluate((s) => window.__set(s), { ...st, settle: true });
  await page.evaluate(() => window.__advance(1 / 30, 20));
  const res = await page.evaluate(() => window.__tests.props());
  console.log(st.season, JSON.stringify(res));
}
console.log('info', JSON.stringify(await page.evaluate(() => window.__info())));
console.log('CONSOLE ERRORS', errors.length);
for (const e of errors.slice(0, 10)) console.log('  ' + e.slice(0, 400));
await ctx.close(); server.close(); await browser.close();
