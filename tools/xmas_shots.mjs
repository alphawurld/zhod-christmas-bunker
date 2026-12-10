// tools/xmas_shots.mjs — the look-dev pass for the Christmas systems (christmas.js and neon.js).
//
//   node tools/xmas_shots.mjs                      the standard set, high quality
//   node tools/xmas_shots.mjs --q low              the same set in low quality
//   node tools/xmas_shots.mjs --mods cabin,christmas,neon
//   node tools/xmas_shots.mjs --only porch,front  a subset of the views
//
// It drives tools/multi.mjs (one page load, many frames) and prints the automated checks of both modules.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };

const VIEWS = [
  { name: 'porch', camera: [10.5, 4.6, 17.5], look: [-2.5, 4.4, 8.5], fov: 40, season: 'winter', hour: 21, warm: 25 },
  { name: 'front', camera: [1.5, 4.6, 19.0], look: [0.5, 6.2, 6.0], fov: 40, season: 'winter', hour: 21, warm: 15 },
  { name: 'tree', camera: [9.5, 3.2, 18.5], look: [4.6, 3.9, 14.2], fov: 42, season: 'winter', hour: 21, warm: 15 },
  { name: 'snowman', camera: [-2.6, 3.4, 19.6], look: [-6.2, 3.4, 15.6], fov: 34, season: 'winter', hour: 21, warm: 15 },
  { name: 'lake-night', camera: [17, 6.5, 31], look: [0, 6, 8], fov: 40, season: 'winter', hour: 21, warm: 15 },
  { name: 'lake-day', camera: [17, 8, 34], look: [0, 6, 8], fov: 40, season: 'winter', hour: 12, warm: 15 },
  { name: 'summer-night', camera: [17, 6.5, 31], look: [0, 6, 8], fov: 40, season: 'summer', hour: 21, warm: 15 },
  { name: 'summer-day', camera: [17, 8, 34], look: [0, 6, 8], fov: 40, season: 'summer', hour: 12, warm: 15 },
];

const only = opt('only', null);
const views = only ? VIEWS.filter((v) => only.split(',').includes(v.name)) : VIEWS;
const outdir = path.resolve(ROOT, opt('outdir', 'lookdev/agents/xmas'));
const mods = opt('mods', 'cabin,interior,models,christmas,neon');
const q = opt('q', 'high');
const size = opt('size', '640x360');

const viewFile = path.join(outdir, 'views.json');
const fs = await import('node:fs');
fs.mkdirSync(outdir, { recursive: true });
fs.writeFileSync(viewFile, JSON.stringify(views, null, 1));

const evalStr = 'JSON.stringify({christmas: window.__tests.christmas(), neon: window.__tests.neon()})';
const p = spawn(process.execPath, [
  path.join(ROOT, 'tools', 'multi.mjs'),
  '--mods', mods, '--q', q, '--size', size,
  '--views', viewFile, '--outdir', outdir,
  '--eval', evalStr,
], { stdio: 'inherit' });
p.on('exit', (code) => process.exit(code));
