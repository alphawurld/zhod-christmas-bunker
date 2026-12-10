// tools/shader_gate.mjs — compile every patched shader in a bare page (no scene boot).
// The full scene takes minutes to boot under a software renderer, so a GLSL mistake would otherwise only show up then. This
// gate builds the surface-patched materials (outdoor, indoor, wind, instanced, depth), the water, the particle sprites and
// precipitation, and the birds, compiles them, and reports what the driver said.
//
//   node tools/shader_gate.mjs          -> prints the result; exit code 0 when every program linked
import { serve, launch, ROOT } from './lib.mjs';

const { server, port } = await serve(ROOT);
const browser = await launch();
let code = 1;
try {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 240 } });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push('[' + m.type() + '] ' + m.text().slice(0, 1800)); });
  page.on('pageerror', (e) => logs.push('PAGEERROR ' + (e.stack || e.message).slice(0, 1800)));
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:' + port + '/tools/shader_gate.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction('window.__gateDone === true', null, { timeout: 240000, polling: 200 });
  const gate = await page.evaluate('window.__gate');
  console.log(JSON.stringify(gate, null, 1));
  for (const l of logs) console.log(l);
  const bad = logs.some((l) => /Shader Error|VALIDATE_STATUS|PAGEERROR/.test(l));
  console.log('shader gate: ' + (gate.ok && !bad ? 'ok' : 'FAILED') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, ' + gate.programs + ' programs');
  code = gate.ok && !bad ? 0 : 1;
} catch (e) { console.log('gate failed: ' + (e.stack || e.message)); }
await browser.close();
server.close();
process.exit(code);
