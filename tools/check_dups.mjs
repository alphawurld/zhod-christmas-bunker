// tools/check_dups.mjs — top-level names declared twice in one module (a SyntaxError in the browser: "Identifier x has already been declared")
import fs from 'node:fs';
import path from 'node:path';
const dir = path.resolve('bunker/js');
const TICK = String.fromCharCode(96);
let bad = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const seen = new Map(), lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
  let inTpl = false;                       // GLSL template strings hold lines such as "float foo(...)" at column 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], ticks = line.split(TICK).length - 1;
    if (!inTpl) {
      const m = line.match(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/);
      if (m) {
        if (seen.has(m[1])) { bad++; console.log('DUPLICATE', f, m[1], 'lines', seen.get(m[1]), 'and', i + 1); }
        seen.set(m[1], i + 1);
      }
    }
    if (ticks % 2) inTpl = !inTpl;
  }
}
console.log(bad ? 'duplicates: ' + bad : 'no duplicate top-level declarations');
