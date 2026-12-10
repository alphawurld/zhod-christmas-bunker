// tools/stamp.mjs — write the build stamp into bunker/js/globals.js (run before packaging).
//   node tools/stamp.mjs ["2026-12-05 16:20 UTC"]
// The stamp is shown in the help dialog and printed in the console at start-up, so two copies of the game can be told apart.
import fs from 'node:fs';
import path from 'node:path';
const file = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bunker/js/globals.js');
const stamp = process.argv[2] || new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
let s = fs.readFileSync(file, 'utf8');
const re = /export const BUILD = '[^']*';/;
if (re.test(s)) s = s.replace(re, "export const BUILD = '" + stamp + "';");
else s = s.replace('export const params = new URLSearchParams(_loc.search);', "export const BUILD = '" + stamp + "';\nexport const params = new URLSearchParams(_loc.search);");
fs.writeFileSync(file, s);
console.log('build stamp:', stamp);
