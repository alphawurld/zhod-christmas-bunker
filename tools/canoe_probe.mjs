// tools/canoe_probe.mjs — boot the site with only the canoe and report what happened (fast diagnostic).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve } from './lib.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/lib/node_modules/playwright');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };

const MODS = opt('mods', 'canoe');
const [W, H] = opt('size', '480x270').split('x').map(Number);
const t0 = Date.now();
const browser = await chromium.launch({
  executablePath: '/usr/local/bin/chromium', headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
    '--disable-gpu-vsync', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox', '--mute-audio'],
});
const { server, port } = await serve();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [], logs = [];
page.on('console', (m) => { logs.push('[' + m.type() + '] ' + m.text()); if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
await page.goto('http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams({ capture: '1', ui: '0', q: 'high', mods: MODS }).toString(), { waitUntil: 'domcontentloaded', timeout: 60000 });
console.log('goto done', Date.now() - t0, 'ms');
let ready = false;
for (let i = 0; i < 240; i++) {
  ready = await page.evaluate(() => window.__ready === true).catch(() => false);
  if (ready) { console.log('ready', Date.now() - t0, 'ms'); break; }
  const st = await page.evaluate(() => ({ children: window.__G && window.__G.scene ? window.__G.scene.children.length : -1, failed: window.__failed || null, canoe: !!window.__G.canoe })).catch(() => null);
  console.log('  t+' + Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(st));
  await new Promise(r2 => setTimeout(r2, 5000));
}
if (!ready) console.log('NOT READY after', Date.now() - t0, 'ms');
console.log('failed', JSON.stringify(await page.evaluate(() => window.__failed || null)));
console.log('error', JSON.stringify(await page.evaluate(() => window.__error || null)));
console.log('info', JSON.stringify(await page.evaluate(() => window.__info ? window.__info() : null)));
console.log('logs', logs.slice(-12).join('\n'));
if (errors.length) { console.log('ERRORS', errors.length); for (const e of errors.slice(0, 8)) console.log('  ' + e.slice(0, 600)); }
await browser.close(); server.close();
