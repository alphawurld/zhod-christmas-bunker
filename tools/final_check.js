// tools/final_check.js — the automated check of section 17 of the base prompt, run inside the page after a render:
//   node tools/multi.mjs ... --post "$(cat tools/final_check.js)"
// It scans every object and geometry for NaN or infinite numbers, runs every module's own check (G.tests.*), puts the camera
// through all of its modes, and times the simulation and one drawn frame. It reports; it does not change the scene (the camera is
// left in orbit mode again). The drawn-frame time is this machine's software renderer, not a GPU figure.
(() => {
  const G = window.__G, out = { failed: window.__failed, objects: 0, bad: 0, badNames: [], geometries: 0, tests: {}, cameras: null };
  const note = (s) => { out.bad++; if (out.badNames.length < 16) out.badNames.push(s); };
  G.scene.traverse((o) => {
    out.objects++;
    o.updateMatrixWorld();
    const e = o.matrixWorld.elements;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) { note('matrix:' + (o.name || o.type)); break; }
    if (o.isInstancedMesh) { const a = o.instanceMatrix.array; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { note('instance:' + (o.name || 'mesh')); break; } }
  });
  const seen = new Set();
  G.scene.traverse((o) => {
    const g = o.geometry; if (!g || seen.has(g)) return; seen.add(g); out.geometries++;
    for (const k in g.attributes) {
      const a = g.attributes[k].array; if (!(a instanceof Float32Array)) continue;
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { note('geometry:' + (o.name || o.type) + ':' + k); break; }
    }
  });
  for (const k of Object.keys(window.__tests).sort()) {
    try { const r = window.__tests[k](); out.tests[k] = r && typeof r === 'object' ? r : String(r); }
    catch (e) { out.tests[k] = 'THREW ' + (e && e.message); }
  }
  const C = G.cameras;
  if (C) {
    const modes = {};
    const tryMode = (name, fn) => { try { fn(); window.__advance(1 / 60, 4); modes[name] = C.mode; } catch (e) { modes[name] = 'THREW ' + (e && e.message); } };
    tryMode('shot', () => C.startShot('lake'));
    tryMode('tour', () => C.startTour());
    tryMode('clip', () => C.startClip());
    tryMode('year', () => C.startYear());
    tryMode('walk', () => C.startWalk());
    tryMode('orbit', () => C.stop());
    out.cameras = { modes, damping: !!(C.controls && C.controls.enableDamping), lockedAfter: C.locked };
  }
  // the cost of the simulation alone (no drawing): 120 steps of 1/60 s
  const t0 = performance.now();
  for (let i = 0; i < 120; i++) window.__advance(1 / 60, 1);
  out.simMsPerFrame = +((performance.now() - t0) / 120).toFixed(3);
  // the cost of one drawn frame on this machine (software rendering)
  const r0 = performance.now();
  for (let i = 0; i < 3; i++) window.__render();
  out.renderMsSoftware = +((performance.now() - r0) / 3).toFixed(1);
  out.info = window.__info();
  return out;
})()
