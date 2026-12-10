// tools/slivers.mjs — geometry diagnostics that need no rendering: long thin triangles (a sliver shows up as a thin line
// across a frame) and the facing of the interior chinking and log surfaces.
//   node tools/slivers.mjs
import { launch, open, close } from './lib.mjs';

const FIND = `(() => {
  const G = window.__G, V3 = G.camera.position.constructor, out = [];
  const a = new V3(), b = new V3(), c = new V3(), ab = new V3(), ac = new V3(), nrm = new V3(), cen = new V3(), toIn = new V3();
  const inside = new V3(0, 4.2, 0);
  G.scene.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    const g = o.geometry, P = g.attributes.position, I = g.index;
    const n = I ? I.count / 3 : P.count / 3;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const mname = mats.map((m) => m.name || (m.userData && m.userData.surf && m.userData.surf.id) || m.type).join('+');
    o.updateWorldMatrix(true, false);
    const mw = o.matrixWorld;
    let worst = null, cnt = 0, away = 0, faced = 0;
    for (let t = 0; t < n; t++) {
      const i0 = I ? I.getX(t * 3) : t * 3, i1 = I ? I.getX(t * 3 + 1) : t * 3 + 1, i2 = I ? I.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(P, i0).applyMatrix4(mw); b.fromBufferAttribute(P, i1).applyMatrix4(mw); c.fromBufferAttribute(P, i2).applyMatrix4(mw);
      const L = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      ab.subVectors(b, a); ac.subVectors(c, a); nrm.crossVectors(ab, ac);
      if (L > 3 && nrm.length() / L < 0.035) { cnt++; if (!worst || nrm.length() / L < worst.w) worst = { w: +(nrm.length() / L).toFixed(4), L: +L.toFixed(2), a: a.toArray().map((x) => +x.toFixed(2)), b: b.toArray().map((x) => +x.toFixed(2)), c: c.toArray().map((x) => +x.toFixed(2)) }; }
      if (/chinkIn|logIn/.test(o.name) && L > 0.05) { cen.copy(a).add(b).add(c).multiplyScalar(1 / 3); toIn.subVectors(inside, cen); faced++; if (nrm.dot(toIn) < 0) away++; }
    }
    if (cnt || faced) out.push({ name: o.name || o.type, mat: mname, tris: n, slivers: cnt, worst, faces: faced, facingAwayFromRoom: away });
  });
  out.sort((x, y) => y.slivers - x.slivers);
  return out.slice(0, 30);
})()`;

const browser = await launch();
const h = await open(browser, { capture: 1, ui: 0, q: 'high' }, { width: 640, height: 360 }, 1, { timeout: 900000 });
if (h.errors.length) console.log('boot errors:', h.errors.slice(0, 5).join(' | ').slice(0, 600));
const res = await h.page.evaluate(FIND);
for (const r of res) console.log(JSON.stringify(r));
console.log('meshes with slivers or interior faces:', res.length);
await close(h); await browser.close();
