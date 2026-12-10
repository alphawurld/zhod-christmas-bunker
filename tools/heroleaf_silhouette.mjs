// tools/heroleaf_silhouette.mjs — draws the projected outline of the hero leaf (and its branch) for a set of camera
// positions, so the framing can be judged without rendering the scene. Writes one PNG.
//   node --import ./tools/node-three.mjs tools/heroleaf_silhouette.mjs
import * as THREE from 'three';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { GEOM } from '../bunker/js/heroleaf.js';

const { AXIS, NORM, CROWN, BASE, LEAF_LEN, LEAF_HALF, outlineRadius, leafSurface } = GEOM;
const DEG = Math.PI / 180;

// ---- a tiny PNG writer --------------------------------------------------------------------------------------------
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function writePNG(path, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// ---- the camera candidates ------------------------------------------------------------------------------------------
const CAM = [];
for (const az of [-40, -20, 0, 20, 40, 60]) for (const d of [0.60]) CAM.push({ az, el: 6, d });
const W = 320, H = 200, COLS = 3;
const rows = Math.ceil(CAM.length / COLS);
const IW = W * COLS, IH = H * rows;
const img = Buffer.alloc(IW * IH * 3, 24);
const put = (x, y, c) => { if (x < 0 || y < 0 || x >= IW || y >= IH) return; const i = (y * IW + x) * 3; img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; };
const line = (x0, y0, x1, y1, c) => {
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let i = 0; i <= n; i++) put(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n), c);
};

CAM.forEach((cam, idx) => {
  const cx = idx % COLS, cy = Math.floor(idx / COLS);
  const ox = cx * W, oy = cy * H;
  const aim = BASE.clone().addScaledVector(AXIS, 0.45 * LEAF_LEN);
  const az = cam.az * DEG, el = cam.el * DEG;
  const off = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(cam.d);
  const camera = new THREE.PerspectiveCamera(24, W / H, 0.05, 100);
  camera.position.copy(aim).add(off);
  camera.lookAt(aim);
  camera.updateMatrixWorld(true); camera.updateProjectionMatrix();
  const pr = (p) => { const v = p.clone().project(camera); return [ox + (v.x * 0.5 + 0.5) * W, oy + (1 - (v.y * 0.5 + 0.5)) * H, v.z]; };
  // the frame
  for (let x = 0; x < W; x++) { put(ox + x, oy, [70, 80, 95]); put(ox + x, oy + H - 1, [70, 80, 95]); }
  for (let y = 0; y < H; y++) { put(ox, oy + y, [70, 80, 95]); put(ox + W - 1, oy + y, [70, 80, 95]); }
  // the blade's outline
  let prev = null;
  for (let i = 0; i <= 160; i++) {
    const th = (i / 160) * Math.PI * 2;
    const R = outlineRadius(th) * LEAF_LEN;
    const x = Math.cos(th) * R, y = Math.sin(th) * R;
    const s = leafSurface(x, y, new THREE.Vector3());
    const w = BASE.clone().addScaledVector(AXIS, s.x).addScaledVector(CROWN, s.y).addScaledVector(NORM, s.z);
    const q = pr(w);
    if (prev) line(prev[0], prev[1], q[0], q[1], [120, 235, 140]);
    prev = q;
  }
  // the midrib
  let mp = null;
  for (let i = 0; i <= 40; i++) {
    const x = (i / 40) * LEAF_LEN;
    const s = leafSurface(x, 0, new THREE.Vector3());
    const w = BASE.clone().addScaledVector(AXIS, s.x).addScaledVector(NORM, s.z);
    const q = pr(w);
    if (mp) line(mp[0], mp[1], q[0], q[1], [220, 230, 120]);
    mp = q;
  }
  // the branch's centreline
  const root = new THREE.Vector3(-4.9, 2.92, 12.7);
  const ctrl = [new THREE.Vector3(-4.42, 3.07, 12.60), new THREE.Vector3(-3.90, 3.27, 12.48), new THREE.Vector3(-3.40, 3.47, 12.18),
    new THREE.Vector3(-3.05, 3.59, 11.90), new THREE.Vector3(-2.75, 3.70, 11.62), new THREE.Vector3(-2.655, 3.546, 11.636), BASE.clone()];
  const curve = new THREE.CatmullRomCurve3([root, ...ctrl], false, 'catmullrom', 0.4);
  let bp = null;
  for (let i = 0; i <= 60; i++) {
    const q = pr(curve.getPointAt(i / 60));
    if (bp) line(bp[0], bp[1], q[0], q[1], [210, 140, 90]);
    bp = q;
  }
  // the label
  console.log('camera az', cam.az, 'deg (0 = due north of the leaf)  camera', camera.position.toArray().map((v) => +v.toFixed(2)).join(','), ' view az', (Math.atan2(-off.x, -off.z) / DEG).toFixed(0), 'deg west of south');
});
writePNG('lookdev/agents/heroleaf/silhouette.png', IW, IH, img);
console.log('wrote lookdev/agents/heroleaf/silhouette.png', IW, 'x', IH);
