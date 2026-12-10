// tools/ui_check.mjs — functional checks for the interface against the real page (no screenshots:
// the software compositor cannot rasterise a WebGL page quickly enough here).
//   node tools/ui_check.mjs
import { launch, serve, ROOT } from './lib.mjs';

const browser = await launch();
const { server, port } = await serve();
const out = {};
const problems = [];

async function openPage(params, viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errors = [], http = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  page.on('response', (r) => { if (r.status() >= 400) http.push(r.status() + ' ' + r.url().split('/').slice(-2).join('/')); });
  const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams(params).toString();
  // the world build is heavy in software rendering: one retry with a smaller page if it is killed
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'commit', timeout: 120000 });
      await page.waitForFunction('window.__ready === true', null, { timeout: 900000, polling: 300 });
      return { ctx, page, errors, http };
    } catch (err) {
      if (attempt === 1) throw err;
      console.log('  the browser was killed while building the world, retrying');
      try { await page.setViewportSize({ width: 640, height: 360 }); } catch (e2) { /* the page is gone */ }
    }
  }
  return { ctx, page, errors, http };
}
const check = (name, ok, extra) => {
  out[name] = ok ? (extra === undefined ? true : extra) : false;
  if (!ok) problems.push(name + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra)));
};

// ---------------- the main page ----------------
{
  const h = await openPage({ soft: '1', q: 'low', mods: 'ui' });
  const page = h.page;

  // the loading bar
  const bar = await page.evaluate(() => ({
    f: window.__progressState.f,
    width: document.getElementById('loadFill').style.width,
    pct: document.getElementById('loadPct').textContent,
    aria: document.getElementById('loadBar').getAttribute('aria-valuenow'),
    label: document.getElementById('loadLabel').textContent,
  }));
  out.loadingBar = bar;
  check('the loading bar reaches 100%', bar.f >= 0.999 && bar.width === '100.0%' && bar.pct === '100%' && bar.aria === '100', bar);
  check('the intro shows a name, a pitch and a tip', await page.evaluate(() => {
    const t = document.querySelector('.intro-card').textContent;
    return t.includes('Zhod Christmas Bunker') && t.includes('drag to look around') && t.length > 200;
  }));

  // the enter buttons unlock
  check('the enter buttons unlock when the world is ready', await page.evaluate(() =>
    !document.getElementById('enterSound').disabled && !document.getElementById('enterQuiet').disabled));

  // enter quietly
  await page.click('#enterQuiet');
  await page.waitForTimeout(900);
  check('entering hides the intro', await page.evaluate(() =>
    document.body.classList.contains('entered') && getComputedStyle(document.getElementById('intro')).visibility === 'hidden'));
  check('the chrome is visible after entering', await page.evaluate(() =>
    getComputedStyle(document.getElementById('chrome')).visibility === 'visible'));

  // the header
  const head = await page.evaluate(() => document.getElementById('hdrDate').textContent);
  out.header = head;
  check('the header reads date · time · season', /^\d{1,2} \w+ · \d{2}:\d{2} · \w+$/.test(head), head);

  // the panels
  check('the conditions panel has every row', await page.evaluate(() => {
    const ids = ['cAir', 'cPrecip', 'cWind', 'cHum', 'cSnow', 'cIce', 'cIndoor', 'cFire'];
    return ids.every((id) => (document.getElementById(id).textContent || '').length > 1);
  }));
  check('the notes cards appear', await page.evaluate(() => document.querySelectorAll('#notes .note').length > 0),
    await page.evaluate(() => document.querySelectorAll('#notes .note').length));
  check('the camera list has every shot', await page.evaluate(() => document.querySelectorAll('#shotList .shot').length >= 17),
    await page.evaluate(() => document.querySelectorAll('#shotList .shot').length));

  // the notebook starts closed; the book button and N open it
  check('the notebook starts closed', await page.evaluate(() => document.getElementById('nbPanel').hidden === true && document.getElementById('btnNb').getAttribute('aria-pressed') === 'false'));
  await page.click('#btnNb');
  await page.waitForTimeout(200);
  check('the book button opens the notebook', await page.evaluate(() => document.getElementById('nbPanel').hidden === false && document.getElementById('btnNb').getAttribute('aria-pressed') === 'true'));

  // every panel folds down to its title bar and back
  for (const id of ['camPanel', 'condPanel', 'nbPanel']) {
    const r = await page.evaluate((pid) => {
      const p = document.getElementById(pid), b = p.querySelector('.p-min'), body = p.querySelector('.p-body');
      const h0 = p.getBoundingClientRect().height;
      b.click();
      const folded = { min: p.classList.contains('min'), body: getComputedStyle(body).display, h: p.getBoundingClientRect().height, expanded: b.getAttribute('aria-expanded'), label: b.getAttribute('aria-label') };
      b.click();
      return { h0, folded, back: { min: p.classList.contains('min'), body: getComputedStyle(body).display, h: p.getBoundingClientRect().height, expanded: b.getAttribute('aria-expanded') } };
    }, id);
    check(id + ' folds to its title bar and back', r.folded.min && r.folded.body === 'none' && r.folded.h < r.h0 - 20 && r.folded.expanded === 'false' && /^Show /.test(r.folded.label) && !r.back.min && r.back.body !== 'none' && Math.abs(r.back.h - r.h0) < 1 && r.back.expanded === 'true', r);
  }
  await page.keyboard.press('n');
  await page.waitForTimeout(200);
  check('N closes the notebook', await page.evaluate(() => document.getElementById('nbPanel').hidden === true));

  // the dock folds down to a small button and back
  const dk = await page.evaluate(() => {
    const d = document.querySelector('.dock'), b = document.getElementById('dockMin');
    const dockH = () => getComputedStyle(document.documentElement).getPropertyValue('--dock-h').trim();
    const h0 = d.getBoundingClientRect().height, dockH0 = dockH();
    b.click();
    const folded = { collapsed: document.body.classList.contains('dock-collapsed'), h: d.getBoundingClientRect().height, w: d.getBoundingClientRect().width, expanded: b.getAttribute('aria-expanded'), label: b.getAttribute('aria-label'), dockH: dockH() };
    b.click();
    return { h0, dockH0, folded, back: { collapsed: document.body.classList.contains('dock-collapsed'), h: d.getBoundingClientRect().height, dockH: dockH() } };
  });
  check('the dock folds to a small button and back', !dk.folded.collapsed === false && dk.folded.collapsed && dk.folded.h < 50 && dk.folded.w < 160 && dk.folded.expanded === 'false' && /^Show /.test(dk.folded.label) && parseFloat(dk.folded.dockH) < parseFloat(dk.dockH0) && !dk.back.collapsed && Math.abs(dk.back.h - dk.h0) < 1 && dk.back.dockH === dk.dockH0, dk);

  // the sliders move the climate
  const set = async (id, v) => page.evaluate(([i, val]) => {
    const s = document.getElementById(i);
    s.value = String(val);
    s.dispatchEvent(new Event('input', { bubbles: true }));
  }, [id, v]);
  await set('daySlider', 120);
  await page.waitForTimeout(250);
  check('the day slider moves the day', await page.evaluate(() => Math.round(window.__G.climate.day) === 120),
    await page.evaluate(() => window.__G.climate.day));
  await set('hourSlider', 6.5);
  await page.waitForTimeout(250);
  check('the time slider moves the hour', await page.evaluate(() => Math.abs(window.__G.climate.hour - 6.5) < 0.01),
    await page.evaluate(() => window.__G.climate.hour));
  await set('dtSlider', -7.5);
  await page.waitForTimeout(250);
  check('the temperature slider moves dT', await page.evaluate(() => Math.abs(window.__G.climate.dT + 7.5) < 0.01),
    await page.evaluate(() => window.__G.climate.dT));
  check('the header follows the sliders', await page.evaluate(() => {
    const t = document.getElementById('hdrDate').textContent;
    return t.includes('06:30');
  }), await page.evaluate(() => document.getElementById('hdrDate').textContent));

  // the weather chips
  await page.click('.chip[data-wx="heavy"]');
  await page.waitForTimeout(400);
  check('a weather chip changes the weather', await page.evaluate(() => window.__G.climate.wx === 'heavy'),
    await page.evaluate(() => window.__G.climate.wx));
  out.wxLabel = await page.evaluate(() => document.querySelector('.chip[data-wx="heavy"]').textContent);
  check('the weather label follows the temperature', /snow|Blizzard|Downpour|Rain|Sleet/i.test(out.wxLabel), out.wxLabel);
  await page.click('.chip[data-wx="clear"]');
  await page.waitForTimeout(300);

  // the season chips
  await page.click('.chip[data-season="summer"]');
  await page.waitForTimeout(400);
  check('a season chip changes the day', await page.evaluate(() => window.__G.climate.day === 200),
    await page.evaluate(() => window.__G.climate.day));
  check('the accent follows the season', await page.evaluate(() => document.body.getAttribute('data-season') === 'summer'),
    await page.evaluate(() => document.body.getAttribute('data-season')));
  await page.click('.chip[data-season="winter"]');
  await page.waitForTimeout(400);

  // today
  await page.click('.chip[data-today]');
  await page.waitForTimeout(400);
  out.today = await page.evaluate(() => ({ day: window.__G.climate.day, hour: window.__G.climate.hour, header: document.getElementById('hdrDate').textContent }));
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const wantDay = Math.floor((now - start) / 86400000) - 1;
  check('the Today chip uses the real date', Math.abs(out.today.day - wantDay) <= 1, out.today);

  // the frame button
  await page.click('#btnFrame');
  await page.waitForTimeout(300);
  const fr = await page.evaluate(() => ({
    on: document.getElementById('frameMask').classList.contains('on'),
    w: document.getElementById('frameHole').style.width,
    h: document.getElementById('frameHole').style.height,
    badge: document.getElementById('frameBadge').textContent,
    label: document.getElementById('btnFrame').getAttribute('aria-label'),
  }));
  out.frame = fr;
  check('the frame button draws a 9:16 mask', fr.on && fr.badge.indexOf('9:16') >= 0 && Math.abs(parseInt(fr.w) / parseInt(fr.h) - 9 / 16) < 0.02, fr);
  await page.click('#btnFrame'); await page.click('#btnFrame'); await page.click('#btnFrame');
  check('the frame button cycles back to full', await page.evaluate(() => !document.getElementById('frameMask').classList.contains('on')));

  // H hides everything, Esc is safe
  await page.keyboard.press('h');
  await page.waitForTimeout(400);
  check('H hides the interface', await page.evaluate(() => document.body.classList.contains('ui-hidden')));
  await page.keyboard.press('h');
  await page.waitForTimeout(300);
  check('H brings it back', await page.evaluate(() => !document.body.classList.contains('ui-hidden')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // the help dialog
  await page.click('#btnHelp');
  await page.waitForTimeout(300);
  check('the help dialog opens', await page.evaluate(() => !document.getElementById('helpOverlay').hidden));
  await page.click('#helpClose');
  await page.waitForTimeout(200);
  check('the help dialog closes', await page.evaluate(() => document.getElementById('helpOverlay').hidden));

  // the actions never throw
  for (const act of ['tour', 'clip', 'year', 'clock', 'walk', 'neon']) {
    await page.click('.act[data-act="' + act + '"]');
    await page.waitForTimeout(200);
  }
  check('the actions never throw', h.errors.length === 0, h.errors.slice(0, 3));

  // no horizontal scroll
  out.scroll = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, inner: window.innerWidth }));
  check('no horizontal page scroll', out.scroll.w <= out.scroll.inner, out.scroll);

  out.consoleErrors = h.errors;
  out.httpErrors = h.http.slice(0, 6);
  check('no console errors', h.errors.length === 0, h.errors.slice(0, 5));
  await h.ctx.close();
}

// ---------------- the interface is hidden with ?ui=0 and ?capture=1 ----------------
for (const params of [{ ui: '0', q: 'low', mods: 'ui' }, { capture: '1', q: 'low', mods: 'ui' }]) {
  const key = params.ui ? 'ui0' : 'capture1';
  const h = await openPage(params);
  const st = await h.page.evaluate(() => ({
    noUi: document.body.classList.contains('no-ui'),
    ui: getComputedStyle(document.getElementById('ui')).display,
    intro: getComputedStyle(document.getElementById('intro')).display,
    ready: window.__ready === true,
  }));
  out[key] = st;
  check('?' + Object.keys(params)[0] + ' hides the interface', st.noUi && st.ui === 'none' && st.intro === 'none', st);
  check('?' + Object.keys(params)[0] + ' still loads the module', st.ready && h.errors.length === 0, h.errors.slice(0, 3));
  await h.ctx.close();
}

server.close();
await browser.close();
console.log(JSON.stringify(out, null, 1));
console.log(problems.length ? 'PROBLEMS:\n  ' + problems.join('\n  ') : 'ALL CHECKS PASSED');
process.exit(problems.length ? 1 : 0);
