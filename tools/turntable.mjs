// tools/turntable.mjs — the tree turntable of the look-dev add-on (Priority 1), reduced to what a software renderer can afford.
//   node tools/turntable.mjs [--site dir] [--species fir,spruce] [--size 640x360] [--out lookdev/turntable] [--group 1]
// One browser for all requested species: the shader programs are shared, a boot per species is not.
// Per species: one tree alone on the lawn.
//   A  noon, 15 m, 8 directions: 4 at eye level, 2 from below, 2 from above (direction 0 is the sun side)
//   B  golden hour (sun 9 degrees up), 15 m, 4 directions: straight backlit, two side-backlit, one front-lit
//   C  noon at 3 m and at 60 m, 8 directions each (noon3_k1..k7, noon60_k1..k7; direction 0 at eye level is noon3_eye / noon60_eye),
//      plus noon3_below and noon60_above
//   S  the impostor swap: swap_near and swap_far are the same tree half a metre inside and half a metre outside the switch
//      distance, same direction, with the far lens narrowed so the tree covers the same pixels
//   D  the seasons at 15 m, front-lit and backlit (deciduous: four seasons; conifers: summer and winter)
// --group 1 adds the mixed group of all seven species: 24 m at noon (eye level, from above), backlit at golden hour, and
//        110 m (eye level, from above), where the trees are impostors.
// Frames on disk are skipped, so a run that was cut short by the time limit resumes where it stopped. A lost WebGL context or
// a blank frame stops the run with exit code 3 instead of filling the sheets with black pictures.
import fs from 'node:fs';
import path from 'node:path';
import { launch, open, close, ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [W, H] = opt('size', '640x360').split('x').map(Number);
const out = path.resolve(ROOT, opt('out', 'lookdev/turntable'));
const site = opt('site', null);
const SP = { fir: 18, spruce: 20, pine: 16, maple: 12, birch: 14, aspen: 15, serviceberry: 5 };
const DECID = ['maple', 'birch', 'aspen', 'serviceberry'];
const GROUP = [['fir', 18, -7.5, -2.0, 0.11], ['spruce', 20, -3.5, 4.0, 0.23], ['pine', 16, 0.5, -4.5, 0.41], ['maple', 12, 4.0, 2.5, 0.52],
  ['birch', 14, 8.0, -2.0, 0.63], ['aspen', 15, -2.0, -9.0, 0.77], ['serviceberry', 5, 5.5, -6.5, 0.89]];
const D2R = Math.PI / 180;
fs.mkdirSync(out, { recursive: true });
const species = opt('species', Object.keys(SP).join(',')).split(',').filter((s) => SP[s]);
const wantGroup = opt('group', '0') === '1';

const grab = (page) => page.evaluate(() => {
  window.__render();
  const c = document.getElementById('view'), gl = c.getContext('webgl2');
  if (!gl || gl.isContextLost()) throw new Error('WebGL context lost');
  const w = c.width, hh = c.height, px = new Uint8Array(w * hh * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let lo = 765, hi = 0;
  for (let i = 0; i < px.length; i += 4 * 61) { const v = px[i] + px[i + 1] + px[i + 2]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 12) throw new Error('blank frame (pixel range ' + (hi - lo) + ')');
  return c.toDataURL('image/png');
});

const browser = await launch();
let fatal = false;
try {
  const t0 = Date.now();
  const hnd = await open(browser, { capture: 1, ui: 0, q: 'high', mods: 'trees' }, { width: W, height: H }, 1, { timeout: 600000, site });
  const page = hnd.page;
  if (!(await page.evaluate(() => window.__ready === true))) throw new Error('page did not boot: ' + hnd.errors.join(' | ').slice(0, 400));
  console.log('booted in', ((Date.now() - t0) / 1000).toFixed(0), 's');
  const sunAt = async (season, hour) => {
    await page.evaluate((st) => window.__set(st), { season, hour, wx: 'clear' });
    await page.evaluate(() => window.__advance(1 / 30, 2));
    return page.evaluate(() => { const s = window.__G.sky.sunDir; return { az: Math.atan2(s.z, s.x), el: window.__G.sky.elev }; });
  };
  // the search runs in summer: without the season the page is still on its winter day, whose golden hour is at 15.2 h
  // --golden <hour> skips the search (it costs minutes under a software renderer, and the answer is the same every run: 18.6)
  const only = opt('only', null) ? opt('only').split(',') : null;
  const goldenFixed = opt('golden', null);
  const golden = goldenFixed !== null ? parseFloat(goldenFixed) : await page.evaluate(() => { window.__set({ season: 'summer', hour: 15, wx: 'clear' }); window.__advance(1 / 30, 1); let best = 19, bd = 1e9; for (let hr = 15; hr <= 21.6; hr += 0.1) { window.__set({ hour: hr }); window.__advance(1 / 30, 1); const e = window.__G.sky.elev, d = Math.abs(e - 9); if (d < bd) { bd = d; best = hr; } } return best; });
  console.log('  golden hour', golden.toFixed(1));
  const shot = async (dir, name, season, hour, az, kind, d, h, g, fov0 = 0) => {
    const file = path.join(dir, name + '.png');
    if (only && !only.some((p) => name.startsWith(p))) return;      // --only noon3_eye,noon60_eye: a quick look at a few frames
    if (fs.existsSync(file)) return;          // a run that was cut short by the time limit resumes where it stopped
    const c = Math.cos(az), s = Math.sin(az);
    let cam, look, fov;
    if (d <= 3 && kind === 'eye') { cam = [c * d, g + 1.6, 20 + s * d]; look = [0, g + 1.3, 20]; fov = 62; }
    else if (kind === 'eye') { cam = [c * d, g + 1.7, 20 + s * d]; look = [0, g + 0.5 * h, 20]; fov = Math.min(78, Math.max(18, 2 * Math.atan((0.5 * h + 1.6) / d) / D2R * 1.12)); }
    else if (kind === 'below') { cam = [c * d, g + 0.35, 20 + s * d]; look = [0, g + 0.62 * h, 20]; fov = Math.min(78, Math.max(18, 2 * Math.atan((0.62 * h + 1) / d) / D2R * 1.12)); }
    else { cam = [c * d, g + 0.5 * h + d * 0.7, 20 + s * d]; look = [0, g + 0.45 * h, 20]; fov = Math.min(78, Math.max(18, 2 * Math.atan((0.58 * h + 2) / (d * 1.22)) / D2R * 1.08)); }
    if (fov0) fov = fov0;
    const t1 = Date.now();
    await page.evaluate((st) => window.__set(st), { season, hour, wx: 'clear', camera: cam, look, fov });
    await page.evaluate(() => window.__advance(1 / 30, 2));
    const png = await grab(page);
    fs.writeFileSync(file + '.tmp', Buffer.from(png.split(',')[1], 'base64'));
    fs.renameSync(file + '.tmp', file);
    console.log('  saved', path.basename(dir), name, ((Date.now() - t1) / 1000).toFixed(1), 's');
  };
  for (const sp of species) {
    const h = SP[sp], dir = path.join(out, sp);
    fs.mkdirSync(dir, { recursive: true });
    const g = await page.evaluate(({ s, h }) => { window.__trees.setTrees([{ sp: s, x: 0, z: 20, h, seed: 0.37, tint: 0.5, rot: 1.3 }]); const m = window.__trees.map; if (!(m.n === 1 && m.h[0] > 0)) throw new Error('setTrees did not take the tree: ' + JSON.stringify({ n: m.n, h: m.h[0] })); return m.y[0]; }, { s: sp, h });
    console.log(sp, 'placed, ground y', g.toFixed(2));
    const KINDS = ['eye', 'below', 'eye', 'above', 'eye', 'below', 'eye', 'above'];
    let sun = await sunAt('summer', 11);
    for (let k = 0; k < 8; k++) await shot(dir, 'noon15_k' + k + '_' + KINDS[k], 'summer', 11, sun.az + k * 45 * D2R, KINDS[k], 15, h, g);
    // a tree that is not drawn must fail the run, not fill the sheet with empty landscapes
    const st = await page.evaluate(() => window.__trees.stats);
    if (st.lod0 + st.lod1 + st.impostors !== 1) throw new Error('the tree is not classified: ' + JSON.stringify(st));
    sun = await sunAt('summer', golden);
    console.log('  golden hour', golden.toFixed(1), 'sun elevation', sun.el.toFixed(1), 'azimuth', (sun.az / D2R).toFixed(0));
    for (const [i, off] of [180, 130, 230, 0].entries()) await shot(dir, 'golden15_b' + i, 'summer', golden, sun.az + off * D2R, 'eye', 15, h, g);
    sun = await sunAt('summer', 11);
    // 8 directions at the two other distances as well; direction 0 at eye level is the frame already on disk, so the loop starts at 1
    for (let k = 1; k < 8; k++) await shot(dir, 'noon3_k' + k + '_' + KINDS[k], 'summer', 11, sun.az + k * 45 * D2R, KINDS[k], 3, h, g);
    for (let k = 1; k < 8; k++) await shot(dir, 'noon60_k' + k + '_' + KINDS[k], 'summer', 11, sun.az + k * 45 * D2R, KINDS[k], 60, h, g);
    await shot(dir, 'noon3_eye', 'summer', 11, sun.az, 'eye', 3, h, g);
    await shot(dir, 'noon3_below', 'summer', 11, sun.az + 90 * D2R, 'below', 3, h, g);
    await shot(dir, 'noon60_eye', 'summer', 11, sun.az, 'eye', 60, h, g);
    await shot(dir, 'noon60_above', 'summer', 11, sun.az + 180 * D2R, 'above', 60, h, g);
    // The impostor swap. The camera sits at eye level; d (the distance the levels of detail use) is the distance to the middle of
    // the tree minus half its height, so the horizontal distance follows from Pythagoras. The far frame is 1 m further away and
    // its lens is narrowed by the same ratio, so the tree covers the same pixels in both frames and a pixel difference is the swap.
    const R1 = await page.evaluate(() => window.__trees.R1), vert = 0.5 * h - 1.7;
    const fovS = Math.min(78, Math.max(18, 2 * Math.atan((0.5 * h + 1.6) / R1) / D2R * 1.12));
    for (const [nm, dd] of [['swap_near', R1 - 0.5], ['swap_far', R1 + 0.5]]) {
      const horiz = Math.sqrt((dd + 0.5 * h) ** 2 - vert * vert);
      const f = 2 * Math.atan(Math.tan(fovS * D2R / 2) * (R1 - 0.5 + 0.5 * h) / (dd + 0.5 * h)) / D2R;
      await shot(dir, nm, 'summer', 11, sun.az, 'eye', horiz, h, g, f);
      const st = await page.evaluate(() => window.__trees.stats);
      console.log('  ' + nm + ' at d = ' + dd.toFixed(1) + ' m: full detail ' + st.lod0 + ', simplified ' + st.lod1 + ', impostors ' + st.impostors);
    }
    const seasons = DECID.includes(sp) ? ['spring', 'summer', 'autumn', 'winter'] : ['summer', 'winter'];
    for (const se of seasons) {
      sun = await sunAt(se, 11);
      await shot(dir, 'season_' + se + '_front', se, 11, sun.az, 'eye', 15, h, g);
      await shot(dir, 'season_' + se + '_back', se, 11, sun.az + 180 * D2R, 'eye', 15, h, g);
    }
    console.log(sp, 'done');
  }
  if (wantGroup) {
    const dir = path.join(out, 'group');
    fs.mkdirSync(dir, { recursive: true });
    const g = await page.evaluate((list) => { window.__trees.setTrees(list.map(([sp, h, x, z, seed]) => ({ sp, x, z: 20 + z, h, seed, tint: 0.5, rot: seed * 6 }))); const m = window.__trees.map; if (m.n !== list.length) throw new Error('setTrees did not take the group: ' + m.n); return m.y[0]; }, GROUP);
    console.log('group placed, ground y', g.toFixed(2));
    let sun = await sunAt('summer', 11);
    await shot(dir, 'group_noon_eye', 'summer', 11, sun.az, 'eye', 24, 20, g);
    await shot(dir, 'group_noon_above', 'summer', 11, sun.az + 90 * D2R, 'above', 24, 20, g);
    await shot(dir, 'group_far_eye', 'summer', 11, sun.az, 'eye', 110, 20, g, 14);
    await shot(dir, 'group_far_above', 'summer', 11, sun.az + 180 * D2R, 'above', 110, 20, g, 14);
    sun = await sunAt('summer', golden);
    await shot(dir, 'group_golden_back', 'summer', golden, sun.az + 180 * D2R, 'eye', 24, 20, g);
    console.log('group done');
  }
  const failed = await page.evaluate(() => window.__failed || null);
  if (hnd.errors.length) console.log('  CONSOLE ERRORS', hnd.errors.length, hnd.errors.slice(0, 5).join(' | ').slice(0, 600));
  console.log('done; failed modules:', JSON.stringify(failed));
  await close(hnd);
} catch (e) {
  const msg = String(e.message || e).slice(0, 600);
  console.log('FAILED', msg);
  if (/context lost|blank frame|did not boot|has been closed/.test(msg)) fatal = true;
}
await browser.close();
process.exit(fatal ? 3 : 0);
