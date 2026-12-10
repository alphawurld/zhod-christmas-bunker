// tools/ui_dom.mjs — fast layout iteration for the interface.
// Serves index.html but replaces js/main.js, js/cameras.js and js/audio.js with stubs, so the interface can be
// checked and screenshotted without building the whole 3D world (software rendering is very slow here).
// The stubs live in tools/ui_stub_*.js.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, ROOT } from './lib.mjs';

const OUT = path.join(ROOT, 'lookdev', 'agents', 'ui');
fs.mkdirSync(OUT, { recursive: true });
const MAIN = fs.readFileSync(path.join(ROOT, 'tools', 'ui_stub_main.js'), 'utf8');
const CAM = fs.readFileSync(path.join(ROOT, 'tools', 'ui_stub_cameras.js'), 'utf8');
const AUDIO = fs.readFileSync(path.join(ROOT, 'tools', 'ui_stub_audio.js'), 'utf8');

const browser = await launch();
const { server, port } = await serve();
const errors = [];

async function openPage(viewport, dsf) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  await page.route('**/js/main.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: MAIN }));
  await page.route('**/js/cameras.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: CAM }));
  await page.route('**/js/audio.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: AUDIO }));
  await page.goto('http://127.0.0.1:' + port + '/index.html?soft=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__ready === true', null, { timeout: 60000 });
  return { ctx, page };
}
// the first full-page raster in software rendering takes ~45 s; later ones about 2 s
const SHOT = { fullPage: true, timeout: 180000 };
const idle = (page, ms = 500) => page.waitForTimeout(ms);

async function shot(page, name, opts) {
  const file = path.join(OUT, name + '.png');
  // the software compositor is shared with other agents and sometimes drops a capture
  for (let i = 0; i < 5; i++) {
    try {
      await page.screenshot(Object.assign({ path: file }, SHOT, opts || {}));
      console.log('  saved', path.relative(ROOT, file));
      return;
    } catch (err) {
      console.log('  retry ' + name + ' (' + (i + 1) + '): ' + String(err.message).slice(0, 70));
      await page.waitForTimeout(2000);
    }
  }
  throw new Error('screenshot failed: ' + name);
}
async function setOverlay(page, patch) {
  return page.evaluate(async (p) => {
    const m = await import('/js/cameras.js');
    for (const k in p) m.cameras[k] = p[k];
  }, patch);
}

const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1] || '';

// ---------------- desktop ----------------
if (!only || only === 'desktop') {
  const { ctx, page } = await openPage({ width: 1440, height: 810 }, 1);
  await shot(page, 'dom-01-intro');
  await page.click('#enterQuiet');
  await idle(page, 600);
  await shot(page, 'dom-02-view');
  await page.click('#btnHelp');
  await idle(page, 400);
  await shot(page, 'dom-04-help');
  await page.click('#helpClose');
  await idle(page, 300);
  await setOverlay(page, { titleCard: 1, caption: 'Snow on the water. Smoke from the chimney.', mode: 'clip' });
  await idle(page, 900);
  await shot(page, 'dom-05-clip');
  await setOverlay(page, { titleCard: 0, blackout: 0.8, caption: 'Nothing is louder than a quiet fire.', mode: 'clip' });
  await idle(page, 600);
  await shot(page, 'dom-06-clip-blackout');
  await setOverlay(page, { titleCard: 0, blackout: 0, caption: '', mode: 'orbit', yearLabel: '21 December' });
  await idle(page, 600);
  await shot(page, 'dom-06b-year-label');
  await setOverlay(page, { yearLabel: '' });
  for (const [i, n] of ['9-16', '4-5', '16-9'].entries()) {
    await page.click('#btnFrame');
    await idle(page, 400);
    await shot(page, 'dom-07-frame-' + n);
  }
  await page.click('#btnFrame');
  await idle(page, 300);
  console.log('desktop scrollWidth', await page.evaluate(() => document.documentElement.scrollWidth), 'inner', await page.evaluate(() => innerWidth));
  console.log('desktop panels', await page.evaluate(() => {
    const c = document.getElementById('camPanel').getBoundingClientRect();
    const p = document.getElementById('condPanel').getBoundingClientRect();
    const d = document.querySelector('.dock').getBoundingClientRect();
    const over = [];
    document.querySelectorAll('#shotList .shot, #notes .note, .crow').forEach((e) => {
      const r = e.getBoundingClientRect();
      if (r.bottom > d.top + 1) over.push(e.className + ' ' + Math.round(r.bottom));
    });
    return { cam: [Math.round(c.top), Math.round(c.bottom)], cond: [Math.round(p.top), Math.round(p.bottom)], dockTop: Math.round(d.top), overflowing: over };
  }));
  await ctx.close();
}

// ---------------- phone ----------------
if (!only || only === 'phone') {
  const { ctx, page } = await openPage({ width: 390, height: 844 }, 2);
  await shot(page, 'dom-10-phone-intro', { scale: 'css' });
  await page.click('#enterQuiet');
  await idle(page, 600);
  await shot(page, 'dom-11-phone-view', { scale: 'css' });
  await page.click('#btnCond');
  await idle(page, 500);
  await shot(page, 'dom-12-phone-conditions', { scale: 'css' });
  await page.click('#btnCond');
  await idle(page, 300);
  await page.click('#btnHelp');
  await idle(page, 400);
  await shot(page, 'dom-13-phone-help', { scale: 'css' });
  await page.click('#helpClose');
  await page.evaluate(() => { const d = document.querySelector('.dock'); d.scrollTop = d.scrollHeight; });
  await idle(page, 400);
  await shot(page, 'dom-14-phone-dock-bottom', { scale: 'css' });
  console.log('phone scrollWidth', await page.evaluate(() => document.documentElement.scrollWidth), 'inner', await page.evaluate(() => innerWidth));
  console.log('phone body scrollWidth', await page.evaluate(() => document.body.scrollWidth));
  await ctx.close();
}

console.log('errors', JSON.stringify(errors.slice(0, 8)));
server.close(); await browser.close();
