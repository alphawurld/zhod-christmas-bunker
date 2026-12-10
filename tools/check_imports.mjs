// tools/check_imports.mjs — static sanity check of the ES modules in bunker/js: syntax (node --check) and whether every
// named import exists as an export in the file it comes from. No browser needed; it cannot see runtime or GLSL errors.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = path.resolve('bunker/js');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
const src = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));

function exportsOf(f) {
  const s = src[f] || '', out = new Set();
  for (const m of s.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  // export const A = 1, B = 2;  (several names in one declaration, values may contain commas inside brackets)
  for (const line of s.split('\n')) {
    const m = line.match(/^export\s+(?:const|let|var)\s+(.*)$/); if (!m) continue;
    const body = m[1].split(';')[0], parts = []; let depth = 0, part = '';
    for (const ch of body) { if ('([{'.includes(ch)) depth++; else if (')]}'.includes(ch)) depth--; if (ch === ',' && depth === 0) { parts.push(part); part = ''; } else part += ch; }
    parts.push(part);
    for (const p of parts) { const id = p.match(/^\s*([A-Za-z_$][\w$]*)/); if (id) out.add(id[1]); }
  }
  for (const m of s.matchAll(/^export\s*\{([^}]*)\}/gm)) for (const part of m[1].split(',')) {
    const t = part.trim(); if (!t) continue;
    const as = t.split(/\s+as\s+/); out.add((as[1] || as[0]).trim());
  }
  if (/^export\s+default\b/m.test(s)) out.add('default');
  for (const m of s.matchAll(/^export\s*\*\s*from\s*['"]([^'"]+)['"]/gm)) { const t = path.basename(m[1]); if (src[t]) for (const e of exportsOf(t)) out.add(e); }
  return out;
}

let bad = 0;
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', path.join(dir, f)], { stdio: 'pipe' }); }
  catch (e) { bad++; console.log('SYNTAX', f, String(e.stderr || e.message).split('\n').slice(0, 4).join(' | ').slice(0, 400)); }
}
for (const f of files) {
  const s = src[f];
  for (const m of s.matchAll(/import\s+([^;]*?)\s+from\s*['"]\.\/([^'"]+)['"]/g)) {
    const t = m[2], spec = m[1];
    if (!src[t]) { bad++; console.log('MISSING FILE', f, '->', t); continue; }
    const ex = exportsOf(t);
    const named = spec.match(/\{([^}]*)\}/);
    if (named) for (const part of named[1].split(',')) {
      const n = part.trim().split(/\s+as\s+/)[0].trim(); if (!n) continue;
      if (!ex.has(n)) { bad++; console.log('MISSING EXPORT', f, 'imports', n, 'from', t); }
    }
    const def = spec.replace(/\{[^}]*\}/, '').replace(/,/g, '').trim();
    if (def && !def.startsWith('*') && !ex.has('default')) { bad++; console.log('MISSING DEFAULT', f, 'from', t); }
  }
}
console.log(bad ? 'problems: ' + bad : 'ok: ' + files.length + ' modules, syntax and named imports fine');
