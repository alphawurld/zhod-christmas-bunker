// tools/cloth_flag.mjs — reproduce the browser's flag: wrapped round the pole, a moving hoist, the pole in the way.
import { G } from '../bunker/js/globals.js';
import { physics, ClothPiece } from '../bunker/js/cloth.js';

function flagTest(label, opts) {
  const { speed, movingHoist, collidePole, wrap } = opts;
  let t = 0;
  const dir = opts.dir === undefined ? Math.PI / 2 : opts.dir;
  G.wind = {
    angle: dir, update() {},
    windAt(x, y, z, out) {
      const s = speed * (1 + 0.22 * Math.sin(t * 1.9 + x * 0.5 + y * 0.3));
      out.x = Math.cos(dir) * s; out.y = 0.1 * speed * Math.sin(t * 2.3); out.z = Math.sin(dir) * s;
      return out;
    },
  };
  const p = new ClothPiece({ name: 'flag', nx: 12, ny: 8, density: 0.19, tint: [1, 1, 1], region: 'flag' });
  p.area = 1.5 * 0.9;
  const Rc = 0.077, w = 1.5, h = 0.9;
  const nx = 12, ny = 8;
  const th = dir + Math.PI;
  const ux = Math.cos(th), uz = Math.sin(th);
  const wx = -ux, wz = -uz;
  const sWrap = wrap ? (Math.PI / 2) * Rc : 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = p.index(i, j) * 3;
    const s = i * (w / (nx - 1));
    let px, pz;
    if (s <= sWrap) {
      const a = s / Rc, ca = Math.cos(a), sa = Math.sin(a);
      px = Rc * (ux * ca + uz * sa); pz = Rc * (-ux * sa + uz * ca);
    } else {
      const tail = s - sWrap;
      px = (wrap ? Rc * uz : 0) + tail * wx;
      pz = (wrap ? -Rc * ux : 0) + tail * wz;
    }
    p.pos[k] = px; p.pos[k+1] = 7.0 + j * (h / (ny - 1)); p.pos[k+2] = pz;
  }
  p.pins = [];
  for (let j = 0; j < ny; j++) p.pins.push(p.index(0, j));
  for (const pi of p.pins) { const k = pi*3; p.pinPos[k]=p.pos[k]; p.pinPos[k+1]=p.pos[k+1]; p.pinPos[k+2]=p.pos[k+2]; }
  p.floorY = 0;
  p.useLra = opts.lra === true;
  p.buildTopology();
  const ctx = { line: null, posts: [], pole: collidePole ? { x: 0, z: 0, r: 0.055, y0: 0, y1: 9 } : null };
  const h2 = physics.SUBSTEP;
  let maxStretch = 1, maxAnchor = 0;
  for (let s = 0; s < 900; s++) {
    t += h2;
    physics.sampleWind(p);
    if (movingHoist) {
      // the halyard slides round the pole with the wind
      const target = dir + Math.PI;
      const cur = th + 0.05 * Math.sin(t * 0.3);
      for (const pi of p.pins) {
        const k = pi * 3;
        p.pinPos[k] = Rc * Math.cos(cur); p.pinPos[k+2] = Rc * Math.sin(cur);
      }
    }
    p.applyPins();
    physics.substep(p, h2, ctx);
    for (let c = 0; c < p.ci.length; c++) {
      const a = p.ci[c]*3, b = p.cj[c]*3;
      const len = Math.hypot(p.pos[b]-p.pos[a], p.pos[b+1]-p.pos[a+1], p.pos[b+2]-p.pos[a+2]);
      maxStretch = Math.max(maxStretch, len/p.crest[c]);
    }
    for (let i = 0; i < p.n; i++) {
      const a = p.anchor[i];
      if (a < 0) continue;
      const d = Math.hypot(p.pos[i*3]-p.pos[a*3], p.pos[i*3+1]-p.pos[a*3+1], p.pos[i*3+2]-p.pos[a*3+2]);
      maxAnchor = Math.max(maxAnchor, d / p.maxD[i]);
    }
  }
  console.log(label, JSON.stringify({ speed, movingHoist, collidePole, wrap, maxStretch: +maxStretch.toFixed(3), maxAnchor: +maxAnchor.toFixed(3) }));
}

flagTest('flat hoist, no pole ', { speed: 8, movingHoist: false, collidePole: false, wrap: false });
flagTest('wrapped, no pole    ', { speed: 8, movingHoist: false, collidePole: false, wrap: true });
flagTest('wrapped + pole       ', { speed: 8, movingHoist: false, collidePole: true, wrap: true });
flagTest('wrapped + pole + move', { speed: 8, movingHoist: true, collidePole: true, wrap: true });
flagTest('wrapped + pole + move, calm', { speed: 2, movingHoist: true, collidePole: true, wrap: true });
flagTest('no lra, wrapped + pole', { speed: 8, movingHoist: true, collidePole: true, wrap: true, lra: false });
flagTest('no lra, calm         ', { speed: 2, movingHoist: true, collidePole: true, wrap: true, lra: false });
