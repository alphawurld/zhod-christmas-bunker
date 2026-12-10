// Shared helpers for the look-dev and test tools: a static file server for bunker/ and a headless Chromium launcher.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/lib/node_modules/playwright');

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const SITE = path.join(ROOT, 'bunker');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };

export function serve(dir = SITE, port = 0) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(dir, path.normalize(p));
      if (!file.startsWith(dir)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      });
    });
    server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

// ---- render slots ---------------------------------------------------------------------------------------------
// The sandbox has a 5 GB memory cap and a software GPU: every headless Chromium holds 0.5-1.2 GB, so several of them at once
// get the largest one killed by the kernel (it shows up as "Target page, context or browser has been closed"). Only
// RENDER_SLOTS browsers may therefore run at a time, across all processes that use this file. A slot is a lock directory
// (mkdir is atomic); its holder writes a heartbeat, and a slot whose holder is gone or silent for 90 s is taken over.
const SLOTS = Math.max(1, parseInt(process.env.RENDER_SLOTS || '2', 10));
const LOCKS = Array.from({ length: SLOTS }, (_, i) => path.join(ROOT, '.renderlock-' + i));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Main Chromium processes that really exist (children carry --type=, the crashpad handler has another name).
function liveBrowsers() {
  let n = 0;
  try {
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue;
      try {
        const cmd = fs.readFileSync('/proc/' + d + '/cmdline', 'utf8');
        if (!/(^|\/)chrome\0/.test(cmd) || cmd.includes('--type=\0')) continue;
        const st = fs.readFileSync('/proc/' + d + '/stat', 'utf8');
        if (st.slice(st.lastIndexOf(')') + 2).trim()[0] === 'Z') continue;
        n++;
      } catch {}
    }
  } catch {}
  return n;
}
function memAvailableMB() {
  try { const m = /MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8')); return m ? +m[1] / 1024 : 9999; } catch { return 9999; }
}
async function acquireSlot() {
  if (process.env.RENDER_NOLOCK) return () => {};
  const pid = process.pid, host = os.hostname(), t0 = Date.now();
  for (;;) {
    for (const d of LOCKS) {
      try {
        fs.mkdirSync(d);
        const token = pid + ':' + Date.now() + ':' + Math.random().toString(36).slice(2);
        const beat = () => { try { fs.writeFileSync(path.join(d, 'holder'), JSON.stringify({ pid, host, t: Date.now(), token })); } catch {} };
        beat();
        const timer = setInterval(beat, 5000);
        let done = false;
        const release = () => { if (done) return; done = true; clearInterval(timer); try { const h = JSON.parse(fs.readFileSync(path.join(d, 'holder'), 'utf8')); if (h.token === token) fs.rmSync(d, { recursive: true, force: true }); } catch {} };      // never delete a slot that was taken over meanwhile
        process.on('exit', release);
        return release;
      } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    for (const d of LOCKS) {
      try {
        let stale;
        try {
          const h = JSON.parse(fs.readFileSync(path.join(d, 'holder'), 'utf8'));
          let dead = false; try { process.kill(h.pid, 0); } catch { dead = true; }
          stale = dead || Date.now() - h.t > 600000;       // a starved heartbeat must not hand a live holder's slot away
        } catch { stale = Date.now() - fs.statSync(d).mtimeMs > 20000; }      // no holder file: its owner died between mkdir and the first heartbeat
        if (stale) fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
    if (Date.now() - t0 > 25 * 60 * 1000) { console.log('render slot: waited 25 minutes, running anyway'); return () => {}; }
    await sleep(600 + Math.random() * 600);
  }
}

export async function launch(opts = {}) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const release = await acquireSlot();
    await sleep(1500 + Math.random() * 2000);                      // let a competing launch show up in the process list
    if (liveBrowsers() >= SLOTS || memAvailableMB() < 900) {
      console.log('render slot: ' + liveBrowsers() + ' browser(s) running, ' + Math.round(memAvailableMB()) + ' MB free, waiting');
      release();
      await sleep(5000 + Math.random() * 5000);
      continue;
    }
    const browser = await chromium.launch({
      executablePath: '/usr/local/bin/chromium',
      headless: true,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-vsync', '--enable-frame-rate-limit', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio',
        ...(opts.args || [])],
    });
    if (liveBrowsers() > SLOTS) { try { await browser.close(); } catch {} release(); await sleep(5000 + Math.random() * 5000); continue; }
    // free the slot when the browser goes away, however that happens
    browser.on('disconnected', release);
    const close0 = browser.close.bind(browser);
    browser.close = async (...a) => { try { return await close0(...a); } finally { release(); } };
    return browser;
  }
  throw new Error('render slot: no free slot after 30 attempts');
}

// Open the site with params; waits for window.__ready. Returns { page, errors, url }.
export async function open(browser, params = {}, viewport = { width: 1280, height: 720 }, deviceScaleFactor = 1, opts = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor });
  const page = await ctx.newPage();
  const errors = [];
  const logs = [];
  // LIVE=1 echoes what the page says while it boots, so a load that stalls can be seen instead of waited out
  const t0 = Date.now(), live = !!process.env.LIVE;
  const echo = (t) => { if (live) console.log('  [page ' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + t.replace(/\s+/g, ' ').slice(0, 400)); };
  page.on('console', (m) => { const t = m.text(); logs.push('[' + m.type() + '] ' + t); if (m.type() === 'error') errors.push(t); if (live && (m.type() === 'error' || /^\[(boot|trees|init)\]/.test(t))) echo('[' + m.type() + '] ' + t); });
  page.on('pageerror', (e) => { errors.push('PAGEERROR ' + (e.stack || e.message)); echo('PAGEERROR ' + (e.stack || e.message)); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
  const { server, port } = await serve(opts.site || process.env.SITE_DIR || SITE);      // opts.site: a frozen copy of the site for long background renders
  const url = 'http://127.0.0.1:' + port + '/index.html?' + new URLSearchParams(params).toString();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  try { await page.waitForFunction('window.__ready === true', null, { timeout: opts.timeout || 180000, polling: 100 }); }
  catch (e) { errors.push('TIMEOUT waiting for __ready'); }
  return { page, ctx, errors, logs, url, server };
}

export async function close(h) { try { await h.page.close(); await h.ctx.close(); } catch {} try { h.server.close(); } catch {} }
