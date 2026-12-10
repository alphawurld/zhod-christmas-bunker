#!/usr/bin/env node
// tools/fetch_textures.mjs — downloads the CC0 Poly Haven photo-scan texture sets used by the site into bunker/textures/.
// These are the untouched 2k originals (100 MB). The site ships the smaller files written by tools/optimize_textures.py (34.5 MB).
// It does nothing else. Usage: node tools/fetch_textures.mjs        (re-runnable: existing files are skipped)
// All assets are CC0 (https://polyhaven.com/license). Texture credits are listed in the README.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'bunker', 'textures');

// name -> [polyhaven id, maps]
export const TEXTURE_SETS = {
  logs:    ['rough_wood', ['diff', 'nor', 'arm']],
  floor:   ['wood_floor_worn', ['diff', 'nor', 'arm']],
  deck:    ['weathered_brown_planks', ['diff', 'nor', 'arm']],
  slate:   ['roof_slates_03', ['diff', 'nor', 'arm']],
  stone:   ['rock_wall_08', ['diff', 'nor', 'arm']],
  dirt:    ['brown_mud_leaves_01', ['diff', 'nor', 'arm']],
  pebbles: ['river_small_rocks', ['diff', 'nor', 'arm']],
  granite: ['rock_boulder_dry', ['diff', 'nor', 'arm']],
  barkFir:   ['bark_brown_02', ['diff', 'nor']],
  barkPine:  ['pine_bark', ['diff', 'nor']],
  barkMaple: ['trident_maple_bark', ['diff', 'nor']],
  barkBirch: ['sakura_bark', ['diff', 'nor']],
  snow:    ['snow_02', ['nor']],
};
const KEY = { diff: 'Diffuse', nor: 'nor_gl', arm: 'arm' };

async function get(url) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { headers: { 'User-Agent': 'zhod-christmas-bunker texture fetch' } }); if (r.ok) return r; throw new Error(r.status + ' ' + url); }
    catch (e) { if (i === 3) throw e; await new Promise((res) => setTimeout(res, 800 * (i + 1))); }
  }
}

let total = 0;
for (const [name, [id, maps]] of Object.entries(TEXTURE_SETS)) {
  const dir = path.join(OUT, name); fs.mkdirSync(dir, { recursive: true });
  const need = maps.filter((m) => !fs.existsSync(path.join(dir, name + '_' + m + '.jpg')));
  if (!need.length) { console.log('have', name); continue; }
  const files = await (await get('https://api.polyhaven.com/files/' + id)).json();
  for (const m of need) {
    const entry = files[KEY[m]] && files[KEY[m]]['2k'] && files[KEY[m]]['2k'].jpg;
    if (!entry) { console.log('MISSING', id, m, Object.keys(files).join(',')); continue; }
    const buf = Buffer.from(await (await get(entry.url)).arrayBuffer());
    fs.writeFileSync(path.join(dir, name + '_' + m + '.jpg'), buf); total += buf.length;
    console.log('got', name, m, (buf.length / 1e6).toFixed(1) + ' MB');
  }
}
console.log('done,', (total / 1e6).toFixed(1), 'MB downloaded');
