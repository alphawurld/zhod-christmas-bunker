// tools/parsecheck.mjs — parse every module of the site the way the browser does.
//   node tools/parsecheck.mjs
// Node's --check and Chromium disagree on some malformed sources (a doubled method header slipped through once), so the
// gate is the browser itself: each file is imported by absolute path from the site origin in a blank page. Only SyntaxError
// is reported; anything a module throws while it runs at import time is not a parse problem.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, ROOT } from './lib.mjs';
const dir = path.join(ROOT, 'bunker', 'js');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
const { server, port } = await serve();
const browser = await launch();
const page = await (await browser.newContext()).newPage();
await page.goto('http://127.0.0.1:' + port + '/textures/does-not-exist.txt').catch(() => {});
let bad = 0;
for (const f of files) {
  const r = await page.evaluate(async (name) => {
    try { await import('/js/' + name + '?parsecheck=' + Date.now()); return null; }
    catch (e) { return { name: e && e.name, msg: String(e && e.message || e) }; }
  }, f);
  if (r && r.name === 'SyntaxError') { bad++; console.log('SYNTAX', f, r.msg.slice(0, 240)); }
}
console.log(bad ? 'parse check: ' + bad + ' file(s) with syntax errors' : 'parse check: all ' + files.length + ' modules parse in Chromium');
await browser.close();
server.close();
