// main.js — boot, the frame loop, capture mode and the test hooks.
import * as THREE from 'three';
import { G, U, Q, params, BUILD } from './globals.js';
import { wind } from './wind.js';
import { climate, SEASONS, WX } from './climate.js';
import { sky } from './sky.js';
import { terrain } from './terrain.js';
import { post } from './post.js';
import { cameras, SHOTS } from './cameras.js';
import { textures } from './textures.js';
import { lights } from './lights.js';
import { inits } from './registry.js';
import { isInside, roomAt } from './layout.js';
import { damp } from './util.js';

const stage = (msg) => { if (Q.capture) console.info('[boot] ' + msg + ' @' + Math.round(performance.now()) + ' ms'); };      // capture runs print where the load time goes
const progress = (f, label) => { if (window.__progress) window.__progress(f, label); stage(label || ''); };
// Let the browser paint between steps. A message task does that without the one-second timer throttle a tab gets in the background.
const nextFrame = () => new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });

// Every system is its own module. They load one after another (so the loading bar shows real work); a module that fails to load
// or to initialise is reported but does not stop the others.
// ?mods=water,trees loads only those (used while developing one system).
export const MODULES = ['waves', 'water', 'trees', 'heroleaf', 'grass', 'cabin', 'porch', 'props', 'interior', 'models', 'walk', 'fire', 'particles', 'birds', 'butterflies', 'canoe', 'cloth', 'leaves', 'christmas', 'neon', 'audio', 'ui'];
const wanted = (params.get('mods') || '').split(',').map((s) => s.trim()).filter(Boolean);
const list = (wanted.length ? wanted : MODULES.slice()).sort((a, b) => MODULES.indexOf(a) - MODULES.indexOf(b));

// ?bench=1: show the result of a short test on this machine's graphics card (see the loop at the end of boot).
function showBench(b, renderer) {
  const f = b.frames.slice().sort((x, y) => x - y), n = f.length;
  const avg = f.reduce((s, v) => s + v, 0) / n, p99 = f[Math.min(n - 1, Math.floor(n * 0.99))];
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'unknown');
  const info = window.__info();
  const text = [
    'GPU test: ' + n + ' frames in ' + ((performance.now() - b.start) / 1000).toFixed(1) + ' s',
    'average ' + avg.toFixed(1) + ' ms a frame = ' + (1000 / avg).toFixed(1) + ' fps',
    '1 % slowest frames: ' + p99.toFixed(1) + ' ms (' + (1000 / p99).toFixed(1) + ' fps)',
    'resolution ' + info.w + ' x ' + info.h + ' (pixel ratio ' + G.pixelRatio.toFixed(2) + '), quality ' + (Q.low ? 'low' : 'high'),
    'draw calls ' + info.calls + ', triangles ' + info.tris + ', shader programs ' + info.programs,
    'start-up ' + (b.bootMs / 1000).toFixed(1) + ' s',
    'graphics card: ' + gpu,
  ].join('\n');
  console.log('[bench] ' + text.replace(/\n/g, ' | '));
  window.__bench = { frames: n, avgMs: +avg.toFixed(2), p99Ms: +p99.toFixed(2), gpu, w: info.w, h: info.h, calls: info.calls, tris: info.tris, programs: info.programs, bootMs: b.bootMs, quality: Q.low ? 'low' : 'high', text };
  const el = document.createElement('div');
  el.id = 'bench';
  el.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:9999;max-width:92vw;background:rgba(8,12,20,.94);color:#eef3fa;border:1px solid rgba(255,255,255,.25);border-radius:10px;padding:16px 18px;font:14px/1.55 ui-monospace,Menlo,Consolas,monospace;box-shadow:0 10px 40px rgba(0,0,0,.5)';
  const pre = document.createElement('pre');
  pre.style.cssText = 'margin:0 0 10px;font:inherit;white-space:pre-wrap;word-break:break-word';
  pre.textContent = text;
  const hint = document.createElement('div');
  hint.style.cssText = 'margin:0 0 12px;color:#ffd27a;font:13px/1.4 system-ui,sans-serif';
  hint.textContent = n < 20 ? 'Only ' + n + ' frame' + (n === 1 ? '' : 's') + ' could be timed in two minutes: too slow for a full test. Add ?q=low to the address and try again.'
    : avg > 33.4 ? 'Below 30 fps. Add ?q=low to the address for the lighter mode.' : 'Copy these numbers and send them back: they are the only frame rate measured on a real graphics card.';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:10px';
  const copy = document.createElement('button'); copy.textContent = 'Copy result';
  copy.style.cssText = 'font:600 13px system-ui,sans-serif;padding:7px 14px;border-radius:7px;border:0;background:#e8b45a;color:#1a1206;cursor:pointer';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; }
    catch (e) { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); copy.textContent = 'Copied'; }
  };
  const close = document.createElement('button'); close.textContent = 'Close';
  close.style.cssText = 'font:600 13px system-ui,sans-serif;padding:7px 14px;border-radius:7px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#eef3fa;cursor:pointer';
  close.onclick = () => el.remove();
  row.append(copy, close); el.append(pre, hint, row); document.body.appendChild(el);
}
async function boot() {
  const canvas = document.getElementById('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  renderer.info.autoReset = false;
  G.renderer = renderer;
  const scene = G.scene = new THREE.Scene();
  const camera = G.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.12, 6000);
  G.wind = wind; G.climate = climate; G.sky = sky; G.post = post; G.terrain = terrain; G.cameras = cameras; G.build = BUILD;

  // size
  let scale = 1;
  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2) * scale;
    G.width = Math.max(2, Math.round(w * pr)); G.height = Math.max(2, Math.round(h * pr)); G.pixelRatio = pr;
    renderer.setSize(G.width, G.height, false);
    post.setSize(G.width, G.height);
    for (const fn of G.onResize) fn(G.width, G.height);
    cameras.applyFov();
  };

  progress(0.03, 'Reading the weather');
  wind.init();
  climate.init();
  wind.settle(climate.wind, climate.wxDir);
  await nextFrame();

  progress(0.08, 'Painting the sky');
  sky.init(renderer, scene);
  await nextFrame();

  progress(0.13, 'Raising the mountains');
  scene.add(terrain.build());
  await nextFrame();

  progress(0.18, 'Scanning wood, stone and bark');
  await textures.load(renderer, (f, label) => progress(0.18 + 0.22 * f, label || 'Scanning wood, stone and bark'));
  lights.init(scene);

  post.init(renderer);
  cameras.init(camera, canvas);
  resize();
  window.addEventListener('resize', resize);

  // systems
  for (const name of list) {
    // a module file that never arrives must not hold the whole start-up: 45 s, then one more try, then carry on without it
    let err = null;
    for (let attempt = 0; attempt < 2 && !G.failed[name]; attempt++) {
      try { await Promise.race([import('./' + name + '.js'), new Promise((_, rej) => setTimeout(() => rej(new Error('no answer in 45 s')), 45000))]); err = null; break; }
      catch (e) { err = e; }
    }
    if (err) { G.failed[name] = 'load: ' + (err && err.message || err); console.error('module ' + name + ' failed to load', err); }
    await nextFrame();
  }
  let k = 0; const n = inits.length;
  for (const { name, fn } of inits) {
    k++;
    stage('init ' + name + ' start');
    try { await fn((f, label) => progress(0.42 + 0.55 * (k - 1 + Math.min(1, f || 0)) / n, label || name)); }
    catch (e) { G.failed[name] = 'init: ' + (e && e.stack || e); console.error('module ' + name + ' failed to initialise', e); }
    await nextFrame();
  }

  // Anything that could not be built is named on the intro card (the details are in the console), so a broken start is never silent.
  const failedNames = Object.keys(G.failed);
  if (failedNames.length) {
    const el = document.getElementById('loadmsg');
    if (el) el.textContent = 'These parts could not be built: ' + failedNames.join(', ') + '. The rest of the scene works; the details are in the console (F12).';
  }

  // first state: the scene must look settled on frame one
  const shot = params.get('shot');
  cameras.place(shot && SHOTS[shot] ? shot : 'lake', shot ? 0.5 : 6);

  let lastDir = new THREE.Vector3(0, 0, 0), shadowAge = 99;
  function advance(dt) {
    dt = dt > 0 ? dt : 0;            // never step backwards: a frame's time stamp can be older than the clock read before it (the first frame after a long start-up), and a negative step turns every square root of dt into a NaN that never washes out
    G.dt = dt; G.time += dt; G.frame++;
    // is the eye inside the cabin? (the exposure adapts to lamplight, the light pool and the sound follow). It is read here, before
    // the sky, because the sky's exposure is a function of it; a room without lamps of its own takes the great room's spill.
    const p = camera.position;
    G.inside = isInside(p.x, p.y, p.z);
    U.uIndoor.value = damp(U.uIndoor.value, G.inside ? 1 : 0, 5, dt);
    const lamp = G.inside ? Math.max(lights.roomLevel(roomAt(p.x, p.y, p.z)), 0.6 * lights.roomLevel('great')) : 0;
    U.uIndoorLamp.value = damp(U.uIndoorLamp.value, lamp, 5, dt);
    wind.update(dt, climate.wind, climate.wxDir);
    climate.update(dt, sky.elev);
    sky.update(dt);
    cameras.update(dt);
    for (const fn of G.steps) fn(dt, G.time);
  }
  function render() {
    U.uPixAngle.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(G.height, 1);
    // shadows: update when the light has moved or something that casts a shadow is moving in the wind
    const moved = lastDir.dot(sky.lightDir) < 0.9999995;
    shadowAge++;
    renderer.info.reset();
    for (const fn of G.preRender) fn(renderer, scene, camera);      // reflection passes use the previous frame's shadow map
    if (moved || (wind.U10 > 0.3 && (Q.capture || shadowAge >= 2))) { renderer.shadowMap.needsUpdate = true; lastDir.copy(sky.lightDir); shadowAge = 0; }
    post.render(scene, camera);
  }
  G.advance = advance; G.render = render;

  // test hooks (used by tools/lookdev.mjs, tools/shot.mjs and the automated checks)
  window.__step = (dt = 1 / 30, draw = true) => { advance(dt); if (draw) render(); };
  window.__advance = (dt = 1 / 30, n = 1) => { for (let i = 0; i < n; i++) advance(dt); };
  window.__render = () => render();
  window.__set = (o) => {
    const c = climate;
    if (o.season && SEASONS[o.season]) c.day = SEASONS[o.season];
    if (o.day !== undefined) c.day = o.day;
    if (o.hour !== undefined) c.hour = o.hour;
    if (o.wx) c.wx = o.wx;
    if (o.dT !== undefined) c.dT = o.dT;
    if (o.season || o.day !== undefined || o.wx || o.dT !== undefined || o.settle || o.wind !== undefined) {
      const w = WX[c.wx];
      c.windOverride = o.wind !== undefined ? o.wind : null;      // null: the weather preset's wind; a number: that wind, held for as long as the view lasts
      c.cloud = w.cloud; c.wind = c.windOverride !== null ? c.windOverride : w.wind; c.rh = w.rh; c.precip = w.precip; c.wxDT = w.dT; c.wxDir = w.dir; c.settleT = 0;
      c.settleNow(); wind.settle(c.wind, c.wxDir);
      if (G.waves) G.waves.settle();
      sky.lastEnvKey = -999;
    }
    if (o.shot) cameras.place(o.shot, o.t !== undefined ? o.t : 6);
    if (o.camera) {
      // before the settle below: everything that reads the eye during a step (the indoor blend, the exposure, the flame's
      // ray-march origin) must see the camera where the frame will be taken from
      camera.position.fromArray(o.camera); camera.lookAt(new THREE.Vector3().fromArray(o.look || [0, 5, 0]));
      if (o.fov) { cameras.baseFov = o.fov; cameras.applyFov(); }
      cameras.locked = true;          // the orbit controls would turn the lens back to their own target
      if (cameras.look) cameras.look.fromArray(o.look || [0, 5, 0]);
    }
    if (o.camera || o.shot) for (const fn of G.resets) fn();      // the doors start shut again: which way a door was pushed open is not a property of the next frame
    if (o.settle) {
      // Lamps, the indoor blend and everything else that eases in after a jump are given 1.2 s of simulated time (no drawing),
      // so that a captured frame shows the settled state and not the first frame of a fade (the six real lights, for one, stay
      // with the outdoor lamps for a third of a second after the camera has gone indoors).
      for (let i = 0; i < 36; i++) advance(1 / 30);
    }
    if (o.dof !== undefined && G.post) G.post.dof = o.dof;
  };
  window.__G = G; window.__U = U; window.__failed = G.failed; window.__tests = G.tests;
  window.__info = () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, programs: renderer.info.programs.length, w: G.width, h: G.height, elev: sky.elev, exposure: sky.exposure, failed: G.failed });

  advance(0);
  // Shaders: ask the driver to build the programs now instead of one at a time inside the first frame. With KHR_parallel_shader_compile
  // (Chrome, Edge and Firefox on most desktop cards) the driver does that on several threads, so the first frame finds them ready.
  // Guarded: the first frame follows after at most 15 s whatever the answer, and ?precompile=0 turns the step off.
  if (params.get('precompile') !== '0') {
    progress(0.995, 'Teaching the graphics card');
    const t0 = performance.now();
    try {
      renderer.setRenderTarget(post.rtScene);                 // the programs depend on the target: build the ones the HDR pass uses
      const par = !!renderer.getContext().getExtension('KHR_parallel_shader_compile');
      const done = renderer.compileAsync(scene, camera).then(() => true, () => false);
      const ok = await Promise.race([done, new Promise((r) => setTimeout(() => r(false), 15000))]);
      stage('shaders precompiled' + (ok ? '' : ' (timed out)') + (par ? ' in parallel' : ' one by one') + ' in ' + Math.round(performance.now() - t0) + ' ms');
    } catch (e) { console.warn('shader precompile skipped', e); }
    renderer.setRenderTarget(null);
  }
  stage('first render');
  render(); stage('first render done'); render(); stage('second render done');          // twice: the first pass builds the shadow map the reflection pass reads
  progress(1, 'Ready');
  G.ready = true; window.__ready = true;
  console.info('[boot] ready in ' + (performance.now() / 1000).toFixed(1) + ' s, build ' + BUILD);      // every start prints how long it took and which build it is (the console is F12)

  if (!Q.capture) {
    // ?bench=1: a short test on this machine's graphics card. Every frame is timed to the GPU's own finish (a one-pixel read-back waits for
    // it), at the full resolution and with the automatic scaling held still, and the result is shown in a panel with a copy button.
    const bench = Q.bench ? { on: true, start: 0, frames: [], bootMs: Math.round(performance.now()) } : null;
    const gl = renderer.getContext(), px1 = new Uint8Array(4);
    // real-time loop with automatic resolution: lower the pixel ratio when frames run slow, raise it again when there is headroom
    let last = performance.now(), slow = 0, fast = 0, acc = 0, n = 0;
    const loop = (now) => {
      requestAnimationFrame(loop);
      const raw = Math.max(0, (now - last) / 1000); last = now;      // the first time stamp can precede the clock read above: see advance()
      const dt = Math.min(raw, 0.1);
      if (bench && bench.on) {
        const t0 = performance.now();
        advance(dt); render();
        renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
        const ms = performance.now() - t0;
        if (!bench.start) bench.start = now;                       // the first frame is warm-up
        else if (bench.frames.length < 1200) bench.frames.push(ms);
        // six seconds and twenty frames on a card that can do it; on a machine that cannot, stop after two minutes with what it has
        if ((now - bench.start >= 6000 && bench.frames.length >= 20) || (now - bench.start >= 120000 && bench.frames.length >= 1)) { bench.on = false; showBench(bench, renderer); }
        return;
      }
      advance(dt); render();
      if (!Q.fixed) {
        acc += raw; n++;
        if (n >= 20) {
          const ms = acc / n * 1000; acc = 0; n = 0;
          if (ms > 21) { slow++; fast = 0; } else if (ms < 13) { fast++; slow = 0; } else { slow = 0; fast = 0; }
          if (slow >= 2 && scale > 0.55) { scale = Math.max(0.55, scale * 0.85); slow = 0; resize(); }
          else if (fast >= 6 && scale < 1) { scale = Math.min(1, scale * 1.1); fast = 0; resize(); }
        }
      }
    };
    requestAnimationFrame(loop);
  }
}
boot().catch((e) => {
  console.error(e);
  window.__error = String(e && e.stack || e);
  const msg = 'Could not start: ' + (e && e.message || e);
  const el = document.getElementById('loadmsg'); if (el) el.textContent = msg;
  const lab = document.getElementById('loadLabel'); if (lab) { lab.textContent = msg; lab.style.color = '#ffb4a2'; }
  document.title = 'Could not start · Zhod Christmas Bunker';
});
