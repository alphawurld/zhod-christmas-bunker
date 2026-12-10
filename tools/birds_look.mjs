// tools/birds_look.mjs — look-dev renders of the wildlife: a close-up of every species and of the butterflies.
//
//   node tools/birds_look.mjs --season spring --hour 10 --subjects goose,mallard,loon,gull,chickadee,cardinal
//   node tools/birds_look.mjs --season summer --subjects "" --butterflies monarch,white,cloak
//
// One browser per subject: the software renderer is heavy and the sandbox is shared, so each frame is rendered in a
// fresh session and the browser is closed as soon as the PNG is written.
// The photo scans are aborted in the browser (2k textures the software renderer cannot afford); the wildlife does not
// use them and the terrain is shaded entirely in code.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const OUT = opt('out', 'lookdev/agents/birds');
const SEASON = opt('season', 'spring');
const HOUR = parseFloat(opt('hour', '10'));
const WX = opt('wx', 'clear');
const SUBJECTS = opt('subjects', 'goose,mallard,loon,gull,chickadee,cardinal').split(',').filter(Boolean);
const FLIES = opt('butterflies', '').split(',').filter(Boolean);
const SIZE = (opt('size', '640x360')).split('x').map(Number);
const MODS = opt('mods', 'waves,birds,butterflies');

fs.mkdirSync(OUT, { recursive: true });
const server = await serve();

async function session(fn) {
  const browser = await launch({ args: ['--disable-dev-shm-usage', '--disable-gpu-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: SIZE[0], height: SIZE[1] }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/textures/**', (r) => r.abort());
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|textures\//.test(m.text())) errors.push(m.text()); });
  try {
    const params = new URLSearchParams({ capture: 1, ui: 0, q: opt('q', 'high'), mods: MODS });
    await page.goto('http://127.0.0.1:' + server.port + '/index.html?' + params.toString(), { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction('window.__ready === true', null, { timeout: 200000, polling: 200 });
    await fn(page, errors);
  } catch (e) {
    console.log('  session failed:', String(e).slice(0, 160));
  } finally {
    await page.close().catch(() => {});
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

const whereOf = async (page) => page.evaluate(() => {
  const B = window.__G.birds, F = window.__G.butterflies;
  const bird = (sp) => {
    const b = B.list.find((x) => x.sp === sp && !x.hidden) || B.list.find((x) => x.sp === sp);
    return b ? { sp: b.sp, x: b.x, y: b.y, z: b.z, state: b.state, perch: b.perch } : null;
  };
  const fly = (sp) => {
    const b = F.list.find((x) => x.sp === sp && !x.hidden && x.state === 'fly') || F.list.find((x) => x.sp === sp && !x.hidden);
    return b ? { sp: b.sp, x: b.x, y: b.y, z: b.z, state: b.state } : null;
  };
  return {
    goose: bird('goose'), mallard: bird('mallardM'), hen: bird('mallardF'), loon: bird('loon'),
    gull: bird('gull'), chickadee: bird('chickadee'), cardinal: bird('cardinalM'), cardinalF: bird('cardinalF'),
    monarch: fly('monarch'), white: fly('white'), cloak: fly('cloak'),
  };
});

const FRAMING = {
  goose: [3.4, 1.0, 2.2, 36], mallard: [0.9, 0.25, 2.2, 30], hen: [0.9, 0.25, 2.2, 30],
  loon: [1.8, 0.55, 2.2, 32], gull: [2.8, 0.8, 2.2, 34], chickadee: [0.5, 0.10, 1.4, 26],
  cardinal: [0.6, 0.12, 1.4, 26], cardinalF: [0.6, 0.12, 1.4, 26],
  monarch: [0.30, 0.08, 1.1, 26], white: [0.22, 0.06, 1.1, 26], cloak: [0.26, 0.07, 1.1, 26],
};

for (const key of SUBJECTS.concat(FLIES)) {
  await session(async (page, errors) => {
    await page.evaluate((s) => window.__set(s), { season: SEASON, hour: HOUR, wx: WX });
    await page.evaluate((n) => window.__advance(1 / 30, n), parseInt(opt('warm', '150'), 10));
    const where = await whereOf(page);
    const p = where[key];
    if (!p) { console.log('no subject', key); return; }
    const [d, h, ang, fov] = FRAMING[key] || [2.0, 0.6, 2.2, 32];
    const cam = [p.x + Math.cos(ang) * d, p.y + h, p.z + Math.sin(ang) * d];
    await page.evaluate((s) => window.__set(s), { camera: cam, look: [p.x, p.y, p.z], fov: fov });
    const png = await page.evaluate(() => {
      window.__render();
      return document.getElementById('view').toDataURL('image/png');
    });
    const file = path.join(OUT, SEASON + '_' + key + '.png');
    fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
    console.log('saved', file, JSON.stringify(p));
    if (key === SUBJECTS[0] && FLIES.length === 0) {
      console.log('info', JSON.stringify(await page.evaluate(() => window.__info())));
      console.log('birds', JSON.stringify(await page.evaluate(() => window.__tests.birds())));
      console.log('butterflies', JSON.stringify(await page.evaluate(() => window.__tests.butterflies())));
    }
    console.log('CONSOLE ERRORS', errors.length);
    for (const e of errors.slice(0, 6)) console.log('  ' + e.slice(0, 500));
  });
}
server.server.close();
