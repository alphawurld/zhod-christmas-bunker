// tools/ui_shot.mjs — screenshots and checks for the interface (index.html + js/ui.js).
//   node tools/ui_shot.mjs [--only=desktop|phone]
// Opens the page at 1440x810 and at 390x844 (device scale 2) through tools/lib.mjs, waits for __ready,
// clicks "Enter quietly" and saves full-page screenshots of every state under lookdev/agents/ui/.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, ROOT } from './lib.mjs';

const OUT = path.join(ROOT, 'lookdev', 'agents', 'ui');
fs.mkdirSync(OUT, { recursive: true });
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1] || '';
// --fast loads only the ui module, so the interface can be checked without waiting for the whole world.
const fast = process.argv.includes('--fast');

const browser = await launch();
const report = { desktop: {}, phone: {} };

// Open the page the same way tools/lib.mjs does, but wait for the commit instead of the load event:
// the world builds in software rendering, which can push the load event past Playwright's 30 s default.
async function openPage(params, viewport, dsf) {
  const { server, port } = await serve();
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  const errors = [], logs = [], http = [];
  page.on('console', (m) => { const t = m.text(); logs.push('[' + m.type() + '] ' + t); if (m.type() === 'error') errors.push(t); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  page.on('response', (r) => { if (r.status() >= 400) http.push('HTTP ' + r.status() + ' ' + r.url()); });
  const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams(params).toString();
  await page.goto(url, { waitUntil: 'commit', timeout: 120000 });
  await page.waitForFunction('window.__ready === true', null, { timeout: 900000, polling: 200 });
  return { page, ctx, errors, logs, http, server };
}
async function closePage(h) {
  try { await h.page.close(); await h.ctx.close(); } catch (e) {}
  try { h.server.close(); } catch (e) {}
}

async function shot(page, name) {
  const file = path.join(OUT, name + '.png');
  // the first full-page raster in software rendering takes ~45 s; later ones about 2 s
  for (let i = 0; i < 5; i++) {
    try {
      await page.screenshot({ path: file, fullPage: true, timeout: 180000 });
      console.log('  saved', path.relative(ROOT, file));
      return;
    } catch (err) {
      console.log('  retry ' + name + ' (' + (i + 1) + '): ' + String(err.message).slice(0, 70));
      await page.waitForTimeout(2000);
    }
  }
  throw new Error('screenshot failed: ' + name);
}
const idle = (page, ms = 700) => page.waitForTimeout(ms);

// The world repaints the canvas every frame; in software rendering that starves the compositor and the
// screenshots time out. So the world loop is stopped and only the interface keeps ticking: the last
// rendered frame stays on the canvas and the panels stay live.
async function freezeWorld(page) {
  await page.evaluate(() => {
    if (window.__frozen) return;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = () => 0;              // the world loop stops here
    window.__frozen = true;
    const tick = () => {
      for (const fn of window.__G.steps) fn(1 / 60, window.__G.time);
      raf(tick);
    };
    raf(tick);
  });
  await page.waitForTimeout(1200);
}

// Drive the clip overlays: use the real camera implementation when it exists, otherwise poke the
// cameras object so the overlay styling can still be checked.
async function setOverlay(page, patch) {
  return page.evaluate((p) => {
    return import('/js/cameras.js').then((m) => {
      const c = m.cameras;
      if (!c) return false;
      for (const k in p) c[k] = p[k];
      return true;
    }).catch(() => false);
  }, patch);
}

async function runViewport(label, viewport, dsf, params) {
  console.log('--- ' + label + ' ' + viewport.width + 'x' + viewport.height + ' dsf' + dsf);
  const h = await openPage(params, viewport, dsf);
  const page = h.page;
  const R = report[label];

  await freezeWorld(page);

  // --- the intro, before anything is entered ---
  R.progressAtReady = await page.evaluate(() => (window.__progressState ? window.__progressState.f : -1));
  R.barWidth = await page.evaluate(() => { const f = document.getElementById('loadFill'); return f ? f.style.width : null; });
  await shot(page, label + '-01-intro');

  // --- enter quietly ---
  await page.click('#enterQuiet', { timeout: 60000 });
  await idle(page, 1500);
  R.entered = await page.evaluate(() => document.body.classList.contains('entered'));

  // --- the default view ---
  await shot(page, label + '-02-view');

  // --- the conditions panel ---
  const condBtn = await page.$('#btnCond');
  const condVisible = await condBtn.isVisible();
  if (condVisible) { await condBtn.click(); await idle(page, 700); }
  await shot(page, label + '-03-conditions');
  if (condVisible) { await condBtn.click(); await idle(page, 400); }

  // --- the help dialog ---
  await page.click('#btnHelp');
  await idle(page, 600);
  await shot(page, label + '-04-help');
  await page.click('#helpClose');
  await idle(page, 300);

  // --- the clip title card, caption and corner bug ---
  const started = await page.evaluate(async () => {
    const m = await import('/js/cameras.js');
    const c = m.cameras;
    if (c && typeof c.startClip === 'function') { try { return c.startClip() !== false; } catch (e) { return false; } }
    return false;
  });
  if (!started) {
    await setOverlay(page, { titleCard: 1, caption: 'Snow on the water. Smoke from the chimney.', mode: 'clip' });
    await idle(page, 600);
    await shot(page, label + '-05-clip-title');
    await setOverlay(page, { blackout: 0.85, caption: 'Nothing is louder than a quiet fire.' });
    await idle(page, 300);
    await shot(page, label + '-06-clip-blackout');
    await setOverlay(page, { titleCard: 0, blackout: 0, caption: '', mode: 'orbit' });
    await idle(page, 300);
  } else {
    await idle(page, 3000);
    await shot(page, label + '-05-clip-title');
  }

  // --- the recording frames ---
  const frameNames = ['9-16', '4-5', '16-9'];
  for (let i = 0; i < frameNames.length; i++) {
    await page.click('#btnFrame');
    await idle(page, 500);
    await shot(page, label + '-07-frame-' + frameNames[i]);
  }
  await page.click('#btnFrame');   // back to Full
  await idle(page, 300);

  // --- checks -----------------------------------------------------------------------------------------
  R.noHorizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  R.scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  R.innerWidth = await page.evaluate(() => window.innerWidth);

  // the sliders must move the climate
  const before = await page.evaluate(() => ({ day: window.__G.climate.day, hour: window.__G.climate.hour, dT: window.__G.climate.dT, wx: window.__G.climate.wx }));
  await page.evaluate(() => {
    const s = document.getElementById('daySlider');
    s.value = '100'; s.dispatchEvent(new Event('input', { bubbles: true }));
    const t = document.getElementById('hourSlider');
    t.value = '8'; t.dispatchEvent(new Event('input', { bubbles: true }));
    const u = document.getElementById('dtSlider');
    u.value = '5'; u.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await idle(page, 400);
  const after = await page.evaluate(() => ({ day: window.__G.climate.day, hour: window.__G.climate.hour, dT: window.__G.climate.dT, wx: window.__G.climate.wx }));
  R.sliders = { before, after };
  await page.evaluate(() => { document.querySelector('.chip[data-wx="storm"]').click(); });
  await idle(page, 400);
  R.wxAfterChip = await page.evaluate(() => window.__G.climate.wx);
  R.wxLabel = await page.evaluate(() => window.__G.climate.label);
  await page.evaluate(() => { document.querySelector('.chip[data-wx="clear"]').click(); });

  // hide the interface with H, then bring it back
  await page.keyboard.press('h');
  await idle(page, 500);
  R.hiddenByH = await page.evaluate(() => document.body.classList.contains('ui-hidden'));
  await shot(page, label + '-08-hidden');
  await page.keyboard.press('h');
  await idle(page, 300);

  // the phone dock is a sheet: capture it scrolled to the bottom
  R.dockScrollable = await page.evaluate(() => {
    const d = document.querySelector('.dock');
    if (!d) return false;
    d.scrollTop = d.scrollHeight;
    return d.scrollHeight > d.clientHeight;
  });
  await idle(page, 400);
  await shot(page, label + '-09-dock-bottom');

  R.failed = await page.evaluate(() => window.__failed || {});
  R.errors = h.errors.slice();
  R.httpErrors = h.http.slice(0, 6);   // missing texture scans are the texture owner's business, not the UI's
  R.logWarnings = h.logs.filter((l) => l.startsWith('[warning]')).slice(0, 4);
  await closePage(h);
}

const extra = fast ? { mods: 'ui' } : {};
extra.soft = '1';   // no backdrop blur: a software compositor cannot rasterise it in time
if (!only || only === 'desktop') await runViewport('desktop', { width: 1440, height: 810 }, 1, Object.assign({}, extra));
if (!only || only === 'phone') await runViewport('phone', { width: 390, height: 844 }, 2, Object.assign({ q: 'low' }, extra));

// ---------------- the interface is hidden with ?ui=0 and ?capture=1, but the module still loads -----
{
  const h = await openPage({ ui: '0' }, { width: 900, height: 600 }, 1);
  report.hidden = {
    noUiClass: await h.page.evaluate(() => document.body.classList.contains('no-ui')),
    introVisible: await h.page.evaluate(() => !!document.getElementById('intro') && getComputedStyle(document.getElementById('intro')).display !== 'none'),
    uiVisible: await h.page.evaluate(() => getComputedStyle(document.getElementById('ui')).display !== 'none'),
    ready: await h.page.evaluate(() => window.__ready === true),
    errors: h.errors.slice(),
  };
  await closePage(h);
}

await browser.close();
console.log('\nREPORT ' + JSON.stringify(report, null, 2));
const bad = [];
if (!report.desktop.noHorizontalScroll) bad.push('desktop scrolls horizontally');
if (!report.phone.noHorizontalScroll) bad.push('phone scrolls horizontally');
if ((report.desktop.progressAtReady || 0) < 0.999) bad.push('the loading bar did not reach 100%');
for (const k of ['desktop', 'phone']) {
  if ((report[k].errors || []).length) bad.push(k + ' console errors: ' + report[k].errors.slice(0, 3).join(' | '));
}
console.log(bad.length ? 'PROBLEMS:\n  ' + bad.join('\n  ') : 'ALL CHECKS PASSED');
process.exit(bad.length ? 1 : 0);
