// tools/diag.mjs — open the site with the given query and report live what the page does (console, errors, crashes, load stage).
//   node tools/diag.mjs --mods trees --size 480x270 --timeout 240
import { launch, serve } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const params = { capture: 1, ui: 0, q: opt('q', 'high') };
if (opt('mods', null)) params.mods = opt('mods');
const [W, H] = opt('size', '480x270').split('x').map(Number);
const t0 = Date.now();
const el = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await launch();
browser.on('disconnected', () => console.log(el(), 'BROWSER DISCONNECTED'));
const ctx = await browser.newContext({ viewport: { width: W, height: H } });
const page = await ctx.newPage();
page.on('console', (m) => console.log(el(), '[' + m.type() + ']', m.text().slice(0, 500)));
page.on('pageerror', (e) => console.log(el(), 'PAGEERROR', (e.stack || e.message).slice(0, 900)));
page.on('crash', () => console.log(el(), 'PAGE CRASHED'));
page.on('close', () => console.log(el(), 'PAGE CLOSED'));
page.on('requestfailed', (r) => console.log(el(), 'REQUEST FAILED', r.url()));
page.on('response', (r) => { if (r.status() >= 400) console.log(el(), 'HTTP', r.status(), r.url()); });
const { server, port } = await serve();
const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams(params).toString();
page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 }).catch((e) => console.log(el(), 'goto failed', e.message));
const limit = parseFloat(opt('timeout', '240')) * 1000;
let last = '';
while (Date.now() - t0 < limit) {
  await sleep(2500);
  if (page.isClosed()) { console.log(el(), 'page is closed; stopping'); break; }
  try {
    const s = await page.evaluate(() => ({ ready: window.__ready === true, err: window.__error || null, failed: window.__failed || null, msg: (document.getElementById('loadmsg') || {}).textContent || null, t: Math.round(performance.now()) }));
    const line = JSON.stringify(s);
    if (line !== last) console.log(el(), line); last = line;
    if (s.ready || s.err) break;
  } catch (e) {
    const msg = e.message.split('\n')[0];
    console.log(el(), 'evaluate failed:', msg);
    if (/closed|crash/i.test(msg)) break;
  }
}
await sleep(500);
try { await browser.close(); } catch {}
try { server.close(); } catch {}
process.exit(0);
