// tools/verify_build.mjs — one boot that gates a build: frames of the systems that changed, the module tests, and the interface
// with the notebook open (what it says, what its buttons do, how it sits on a 1280 x 720 screen).
//   node tools/verify_build.mjs [--out lookdev/tmp/vb] [--views lookdev/tmp/vb_views.json] [--dpr 0.5] [--size 1280x720] [--tests 1] [--ui 1]
// The canvas is drawn at devicePixelRatio 0.5 (640 x 360 for a 1280 x 720 page): the layout is the one a visitor has and the frames
// are the size this software renderer can afford. Everything is written as it is produced, so a cut-off run leaves what it finished.
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [PW, PH] = opt('size', '1280x720').split('x').map(Number);
const dpr = parseFloat(opt('dpr', '0.5'));
const outdir = path.resolve(ROOT, opt('out', 'lookdev/tmp/vb'));
fs.mkdirSync(outdir, { recursive: true });
const views = JSON.parse(fs.readFileSync(path.resolve(ROOT, opt('views', 'lookdev/tmp/vb_views.json')), 'utf8'));
const postSrc = fs.readFileSync(path.join(ROOT, 'lookdev/tmp/post_final.js'), 'utf8');
const extraSrc = fs.readFileSync(path.resolve(ROOT, opt('extra', 'lookdev/tmp/vb_extra.js')), 'utf8');
const doTests = opt('tests', '1') === '1', doUi = opt('ui', '1') === '1';
const t0 = Date.now();
const log = (s) => console.log('[' + ((Date.now() - t0) / 1000).toFixed(0) + ' s] ' + s);
const save = (name, obj) => fs.writeFileSync(path.join(outdir, name), JSON.stringify(obj, null, 1));

// --boot WxH: start the page small (the start-up itself draws two frames) and go to the full size once it is ready, so that a
// 1080-line picture costs its nine times only for the frames that are kept
const [BW, BH] = (opt('boot', '') || '').split('x').map(Number);
const browser = await launch();
const h = await open(browser, { capture: 1, q: 'high', soft: '1' }, BW && BH ? { width: BW, height: BH } : { width: PW, height: PH }, dpr, { timeout: 700000 });
const fail = async (why) => {
  console.log('FAILED:', why);
  for (const e of h.errors.slice(0, 12)) console.log('  console:', e.slice(0, 600));
  for (const l of h.logs.slice(-40)) console.log('  log:', l.slice(0, 300));
  try { console.log('  __error:', await h.page.evaluate(() => window.__error || null)); } catch (e) { /* the page is gone */ }
  await close(h); await browser.close(); process.exit(1);
};
if (!(await h.page.evaluate(() => window.__ready === true && typeof window.__set === 'function'))) await fail('the page did not boot');
log('booted, build ' + (await h.page.evaluate(() => window.__G.build)) + ', canvas ' + (await h.page.evaluate(() => window.__info().w + ' x ' + window.__info().h)));
if (BW && BH) {
  await h.page.setViewportSize({ width: PW, height: PH });
  await h.page.evaluate(() => window.__advance(1 / 30, 1));
  log('page ' + PW + ' x ' + PH + ', canvas ' + (await h.page.evaluate(() => window.__info().w + ' x ' + window.__info().h)));
}

const grab = () => h.page.evaluate(() => {
  window.__render();
  const c = document.getElementById('view'), gl = c.getContext('webgl2');
  const w = c.width, hh = c.height, px = new Uint8Array(w * hh * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let clip = 0, crushed = 0, sum = 0, sat = 0; const n = w * hh;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 255) clip++; if (mx < 4) crushed++;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b; sat += mx > 0 ? (mx - mn) / mx : 0;
  }
  return { clipPct: +(100 * clip / n).toFixed(3), crushedPct: +(100 * crushed / n).toFixed(3), meanPct: +(100 * sum / n / 255).toFixed(2), meanSat: +(sat / n).toFixed(3), png: c.toDataURL('image/png') };
});

// ---- frames --------------------------------------------------------------------------------------------------------------
for (const v of views) {
  const file = path.join(outdir, v.name + '.png');
  const s = { settle: v.settle !== false };
  for (const k of ['season', 'wx', 'hour', 'day', 'dT', 'wind', 'shot', 't', 'camera', 'look', 'fov', 'dof']) if (v[k] !== undefined) s[k] = v[k];
  const tv = Date.now();
  log('view ' + v.name + ' ...');
  try {
    await h.page.evaluate((st) => window.__set(st), s);
    const t1 = Date.now();
    if (v.pre) await h.page.evaluate(v.pre);
    await h.page.evaluate((n) => window.__advance(1 / 30, n), v.warm !== undefined ? v.warm : 2);
    const t2 = Date.now();
    const res = await grab();
    const t3 = Date.now();
    fs.writeFileSync(file, Buffer.from(res.png.split(',')[1], 'base64'));
    delete res.png;
    const state = await h.page.evaluate(() => {
      const G = window.__G, c = G.climate || {}, p = G.precip || {}, L = G.science ? G.science.S.lake : null;
      return { cam: [G.camera.position.x, G.camera.position.y, G.camera.position.z].map((x) => +x.toFixed(2)), info: window.__info(),
        climate: { day: c.day, hour: c.hour, wx: c.wx, T: c.T, R: c.R, snowFrac: c.snowFrac, ice: c.ice, snow: c.snow, stoveFire: c.stoveFire },
        precip: { rain: p.rain ? p.rain.active : null, snow: p.snow ? p.snow.active : null },
        wind: G.wind ? +G.wind.U10.toFixed(2) : null,
        canoe: G.canoe ? [G.canoe.center.x, G.canoe.center.y, G.canoe.center.z].map((x) => +x.toFixed(2)) : null,
        lake: L ? { o2: L.o2, chl: L.chl, hole: L.hole, swept: L.swept, snowIce: L.snowIce } : null };
    });
    save(v.name + '.json', { view: v, res, state });
    log('saved ' + path.relative(ROOT, file) + ' ' + JSON.stringify(res) + ' (set ' + (t1 - tv) + ' ms, step ' + (t2 - t1) + ' ms, render ' + (t3 - t2) + ' ms)');
  } catch (e) { log('view ' + v.name + ' failed: ' + String(e && e.message || e).slice(0, 300)); }
}

// ---- what the world says about itself --------------------------------------------------------------------------------------
try {
  const extra = await h.page.evaluate(extraSrc);
  save('extra.json', extra);
  log('extra: ' + JSON.stringify(extra).slice(0, 1800));
} catch (e) { log('extra failed: ' + String(e && e.message || e).slice(0, 300)); }

// ---- the module tests ------------------------------------------------------------------------------------------------------
if (doTests) {
  // the module tests run in the two states that matter: the one a visitor starts in (a clear winter afternoon) and a clear
  // summer afternoon, when the canoe is afloat and the loon dives
  for (const [label, state] of [['winter', { day: 355, hour: 17.2, wx: 'clear', wind: null }], ['summer', { day: 200, hour: 17.2, wx: 'clear', wind: null }]]) {
    try {
      await h.page.evaluate((s) => { window.__set(s); window.__advance(1 / 30, 30); }, state);
      const r = await h.page.evaluate(postSrc);
      save('tests_' + label + '.json', r);
      const t = r.final.tests, names = Object.keys(t);
      let bad = 0;
      for (const k of names) { const v = t[k]; if (!(v && v.ok === true)) { bad++; console.log('  NOT OK ' + label + ' ' + k + ': ' + JSON.stringify(v).slice(0, 800)); } }
      log('tests ' + label + ': ' + (names.length - bad) + ' of ' + names.length + ' ok: ' + names.join(', '));
      log('scene ' + label + ': nan ' + JSON.stringify(r.nan).slice(0, 200) + ', bad ' + r.final.bad + ' ' + JSON.stringify(r.final.badNames) + ', failed ' + JSON.stringify(r.final.failed));
      log('cameras ' + label + ': ' + JSON.stringify(r.final.cameras) + '; sim ' + r.final.simMsPerFrame + ' ms a step; render ' + r.final.renderMsSoftware + ' ms (software)');
      for (const s of Object.keys(r.birds || {})) console.log('  birds ' + label + ' ' + s + ': ' + (r.birds[s] && r.birds[s].ok === true ? 'ok' : 'NOT OK ' + JSON.stringify(r.birds[s]).slice(0, 600)));
    } catch (e) { log('tests ' + label + ' failed: ' + String(e && e.message || e).slice(0, 400)); }
  }
}

// ---- the interface with the notebook --------------------------------------------------------------------------------------
if (doUi) {
  const page = h.page;
  const shot = async (name) => {
    // one pixel per CSS pixel: the page's own resize must not touch the canvas while the scale factor changes for the capture
    await page.evaluate(() => { const G = window.__G; window.__keep = { w: G.width, h: G.height, pr: G.pixelRatio, rs: G.renderer.setSize, ps: G.post.setSize, or: G.onResize }; G.renderer.setSize = () => {}; G.post.setSize = () => {}; G.onResize = []; });
    try { await page.screenshot({ path: path.join(outdir, name + '.png'), scale: 'css', timeout: 600000 }); log('saved ' + name + '.png'); }
    catch (e) { log('screenshot ' + name + ' failed: ' + String(e && e.message || e).slice(0, 200)); }
    await page.evaluate(() => { const G = window.__G, k = window.__keep; G.renderer.setSize = k.rs; G.post.setSize = k.ps; G.onResize = k.or; G.width = k.w; G.height = k.h; G.pixelRatio = k.pr; });
  };
  const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), hidden: e.hidden, display: getComputedStyle(e).display, vis: getComputedStyle(e).visibility }; }, sel);
  const text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.trim() : null; }, sel);
  const nbInfo = () => page.evaluate(() => {
    const p = document.getElementById('nbPanel');
    return { scrollH: p.scrollHeight, clientH: p.clientHeight, dockH: getComputedStyle(document.documentElement).getPropertyValue('--dock-h').trim(),
      parts: Array.from(p.children).map((e) => ({ tag: e.tagName.toLowerCase(), cls: e.className || e.id, top: e.offsetTop, h: e.offsetHeight })),
      rows: ['nbHearth', 'nbPit', 'nbStove', 'nbRoom', 'nbWood', 'nbO2', 'nbPh', 'nbChl', 'nbFood', 'nbIce'].map((id) => document.getElementById(id).textContent),
      acts: Array.from(document.querySelectorAll('.nb-act')).map((b) => ({ act: b.getAttribute('data-act'), text: b.textContent.trim(), title: b.title, disabled: b.disabled, w: Math.round(b.getBoundingClientRect().width), clipped: b.scrollWidth > b.clientWidth + 1 })) };
  });
  const ui = { rects: {}, before: {}, clicked: [] };
  try {
    await page.evaluate(() => { document.body.classList.remove('no-ui'); document.body.classList.add('entered'); window.dispatchEvent(new Event('resize')); });
    await page.evaluate(() => window.__set({ shot: 'lake', t: 6, day: 292, hour: 16.6, wx: 'clear' }));
    await page.evaluate(() => { const L = window.__G.science.S.lake; L.chl = 60; L.po4 = 30; });
    await page.evaluate(() => window.__advance(1 / 30, 30));
    await page.click('#btnNb');
    await page.evaluate(() => window.__advance(1 / 30, 6));
    await page.evaluate(() => window.__render());
    ui.rects.nb = await rect('#nbPanel'); ui.rects.cond = await rect('#condPanel'); ui.rects.cam = await rect('#camPanel'); ui.rects.chrome = await rect('#chrome'); ui.rects.dock = await rect('.dock');
    ui.nb = await nbInfo();
    ui.before = { fire: await text('#nbFire'), lake: await text('#nbLake'), clock: await text('#nbClock'), header: await text('#hdrDate'),
      rows: await page.evaluate(() => ['nbHearth', 'nbPit', 'nbStove', 'nbRoom', 'nbWood', 'nbO2', 'nbPh', 'nbChl', 'nbFood', 'nbIce'].map((id) => document.getElementById(id).textContent)),
      acts: await page.evaluate(() => Array.from(document.querySelectorAll('.nb-act')).map((b) => ({ act: b.getAttribute('data-act'), text: b.textContent.trim(), disabled: b.disabled }))) };
    await shot('ui_notebook');
    for (const act of ['hearth', 'pit', 'stove', 'skim']) {
      const sel = '.nb-act[data-act="' + act + '"]';
      if (await page.evaluate((s) => document.querySelector(s).disabled, sel)) { ui.clicked.push(act + ': disabled'); continue; }
      await page.click(sel);
      ui.clicked.push(act + ': ' + (await text('#toast')));
    }
    ui.log = await page.evaluate(() => Array.from(document.querySelectorAll('#nbLog li')).map((li) => li.textContent));
    await page.evaluate(() => window.__advance(1 / 30, 6));
    await shot('ui_after');
    await page.click('#btnHelp');
    ui.helpBuild = await text('#helpBuild');
    await shot('ui_help');
    await page.click('#helpClose');
    ui.test = await page.evaluate(() => window.__tests.ui());
    // the same on the screen size the visitor reported (1536 x 864 at 125 %): winter, with the hole cut and the snow swept
    await page.setViewportSize({ width: 1536, height: 864 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));      // the page's own resize must run before the frame is drawn: a resize after the last render leaves the canvas empty (capture mode has no frame loop)
    await page.evaluate(() => { window.__set({ day: 355, hour: 15, wx: 'clear', wind: null, shot: 'lake', t: 6 }); window.__G.science.act('hole'); window.__G.science.act('sweep'); window.__advance(1 / 30, 60); window.__render(); });
    ui.wide = { nb: await rect('#nbPanel'), cond: await rect('#condPanel'), cam: await rect('#camPanel'), dock: await rect('.dock'), info: await nbInfo(), header: await text('#hdrDate') };
    await shot('ui_1536_winter');
    await page.setViewportSize({ width: PW, height: PH });
  } catch (e) { ui.error = String(e && e.message || e).slice(0, 400); }
  save('ui.json', ui);
  log('ui: ' + JSON.stringify(ui).slice(0, 2500));
}

if (h.errors.length) { console.log('CONSOLE ERRORS', h.errors.length); for (const e of h.errors.slice(0, 12)) console.log('  ' + e.slice(0, 700)); }
save('console.json', { errors: h.errors, tail: h.logs.slice(-60) });
await close(h); await browser.close();
log('done');
