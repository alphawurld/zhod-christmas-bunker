// tools/cloth_diag.mjs — diagnose the stretch in the solver: a hanging sheet and a flag in a strong wind.
import { G } from '../bunker/js/globals.js';
import { physics, ClothPiece } from '../bunker/js/cloth.js';

const kind = (p, a, b) => {
  const ia = a % p.nx, ja = (a / p.nx) | 0, ib = b % p.nx, jb = (b / p.nx) | 0;
  const di = Math.abs(ia - ib), dj = Math.abs(ja - jb);
  if (di + dj === 1) return 'structural';
  if (di === 1 && dj === 1) return 'shear';
  return 'bend';
};

function run(label, make, speed) {
  let t = 0;
  const dir = Math.PI / 2;
  G.wind = {
    angle: dir, update() {},
    windAt(x, y, z, out) {
      const s = speed * (1 + 0.25 * Math.sin(t * 1.7 + x * 0.4 + y * 0.2));
      out.x = Math.cos(dir) * s; out.y = 0.12 * speed * Math.sin(t * 2.1); out.z = Math.sin(dir) * s;
      return out;
    },
  };
  const p = make();
  const ctx = { line: null, posts: [], pole: null };
  const h = physics.SUBSTEP;
  for (let s = 0; s < 900; s++) { t += h; physics.sampleWind(p); p.applyPins(); physics.substep(p, h, ctx); }
  const worst = {};
  let over = 0, worstOver = 0;
  for (let c = 0; c < p.ci.length; c++) {
    const a = p.ci[c] * 3, b = p.cj[c] * 3;
    const len = Math.hypot(p.pos[b] - p.pos[a], p.pos[b+1] - p.pos[a+1], p.pos[b+2] - p.pos[a+2]);
    const r = len / p.crest[c];
    const k = kind(p, p.ci[c], p.cj[c]);
    if (!worst[k] || r > worst[k].r) worst[k] = { r: +r.toFixed(4), a: p.ci[c], b: p.cj[c] };
    if (r > 1.15) { over++; if (r > worstOver) worstOver = r; }
  }
  console.log(label, 'speed', speed, 'worst', JSON.stringify(worst), 'over 1.15:', over, 'worst over:', worstOver.toFixed(4));
}

// a hanging sheet
run('sheet', () => {
  const p = new ClothPiece({ name: 's', nx: 10, ny: 14, density: 0.4, tint: [1, 1, 1], region: 'towelA' });
  p.area = 0.7;
  for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) {
    const k = p.index(i, j) * 3;
    p.pos[k] = (i - 4.5) * 0.0778; p.pos[k+1] = 2.0 - j * 0.0769; p.pos[k+2] = 0;
  }
  p.pins = [p.index(0, 0), p.index(9, 0), p.index(4, 0)];
  for (const pi of p.pins) { const k = pi*3; p.pinPos[k]=p.pos[k]; p.pinPos[k+1]=p.pos[k+1]; p.pinPos[k+2]=p.pos[k+2]; }
  p.floorY = 0; p.buildTopology();
  return p;
}, 4);

// the flag: pinned along its hoist edge, in a gale
for (const sp of [2, 5, 8, 12]) {
  run('flag', () => {
    const p = new ClothPiece({ name: 'f', nx: 14, ny: 9, density: 0.19, tint: [1, 1, 1], region: 'flag' });
    p.area = 1.35;
    const Rc = 0.077;
    for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) {
      const k = p.index(i, j) * 3;
      const s = i * (1.5 / 13);
      p.pos[k] = s; p.pos[k+1] = 6.0 + j * 0.1125; p.pos[k+2] = Rc;
    }
    p.pins = [];
    for (let j = 0; j < p.ny; j++) p.pins.push(p.index(0, j));
    for (const pi of p.pins) { const k = pi*3; p.pinPos[k]=p.pos[k]; p.pinPos[k+1]=p.pos[k+1]; p.pinPos[k+2]=p.pos[k+2]; }
    p.floorY = 0; p.buildTopology();
    return p;
  }, sp);
}
