// proc.js — code-drawn textures: tileable noise and Voronoi on a canvas, and normal maps derived from the same height field.
// Everything that is not a photo scan is drawn here at load time (fabrics, rugs, leather, cane, wicker, bark details, the neon sign...).
import * as THREE from 'three';
import { Q } from './globals.js';

// ---- tileable noise (period in lattice cells) ----------------------------------------------------------------
function h2(x, y, s) { let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
const sm = (t) => t * t * (3 - 2 * t);
export function tileNoise(x, y, period, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period, x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
  const u = sm(xf), v = sm(yf);
  const a = h2(x0, y0, seed), b = h2(x1, y0, seed), c = h2(x0, y1, seed), d = h2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// fbm in [0,1]; x,y in [0,1) across the tile. base = lattice cells across the tile for the first octave.
export function tileFbm(x, y, base = 4, oct = 4, seed = 0, gain = 0.5) {
  let a = 1, s = 0, n = 0, f = base;
  for (let i = 0; i < oct; i++) { s += a * tileNoise(x * f, y * f, f, seed + i * 17); n += a; a *= gain; f *= 2; }
  return s / n;
}
// Tileable Voronoi: returns [F1, F2, cellId] with distances in cell units.
export function tileVoronoi(x, y, cells, seed = 0) {
  const px = x * cells, py = y * cells, xi = Math.floor(px), yi = Math.floor(py);
  let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells;
    const ox = h2(wx, wy, seed), oy = h2(wx, wy, seed + 7);
    const dx = cx + ox - px, dy = cy + oy - py, d = Math.sqrt(dx * dx + dy * dy);
    if (d < d1) { d2 = d1; d1 = d; id = h2(wx, wy, seed + 13); } else if (d < d2) d2 = d;
  }
  return [d1, d2, id];
}

// ---- canvases ------------------------------------------------------------------------------------------------
export function makeCanvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
export function canvasTexture(canvas, { srgb = true, repeat = 1, aniso = Q.low ? 2 : 8, wrap = true, mip = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat); t.anisotropy = aniso;
  t.generateMipmaps = mip; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return t;
}

// Build a texture set from one height field and one colour function.
//   size: pixels; height(u, v) -> 0..1 (u, v in 0..1, tileable); color(u, v, h) -> [r, g, b] in 0..255 (sRGB);
//   opts.bump: normal strength; opts.rough(u, v, h) -> 0..1 for a roughness map (G channel).
// Returns { map, normalMap, roughnessMap?, heightData }.
export function heightFieldTextures(size, height, color, opts = {}) {
  const { bump = 2.0, rough = null, seed = 0 } = opts;
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) H[y * size + x] = height((x + 0.5) / size, (y + 0.5) / size);
  const col = makeCanvas(size), nrm = makeCanvas(size);
  const cctx = col.getContext('2d'), nctx = nrm.getContext('2d');
  const ci = cctx.createImageData(size, size), ni = nctx.createImageData(size, size);
  let rc = null, ri = null; if (rough) { rc = makeCanvas(size); ri = rc.getContext('2d').createImageData(size, size); }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, h = H[i];
    const c = color((x + 0.5) / size, (y + 0.5) / size, h);
    ci.data[i * 4] = c[0]; ci.data[i * 4 + 1] = c[1]; ci.data[i * 4 + 2] = c[2]; ci.data[i * 4 + 3] = 255;
    const xl = H[y * size + ((x - 1 + size) % size)], xr = H[y * size + ((x + 1) % size)], yu = H[((y - 1 + size) % size) * size + x], yd = H[((y + 1) % size) * size + x];
    // normal from the height gradient (tileable); OpenGL convention (+y up in texture space)
    let nx = (xl - xr) * bump * size / 256, ny = (yu - yd) * bump * size / 256, nz = 1; const l = Math.hypot(nx, ny, nz);
    ni.data[i * 4] = (nx / l * 0.5 + 0.5) * 255; ni.data[i * 4 + 1] = (ny / l * 0.5 + 0.5) * 255; ni.data[i * 4 + 2] = (nz / l * 0.5 + 0.5) * 255; ni.data[i * 4 + 3] = 255;
    if (ri) { const r = rough((x + 0.5) / size, (y + 0.5) / size, h) * 255; ri.data[i * 4] = 255; ri.data[i * 4 + 1] = r; ri.data[i * 4 + 2] = 0; ri.data[i * 4 + 3] = 255; }
  }
  cctx.putImageData(ci, 0, 0); nctx.putImageData(ni, 0, 0);
  const out = { map: canvasTexture(col), normalMap: canvasTexture(nrm, { srgb: false }), heightData: H, size };
  if (rc) { rc.getContext('2d').putImageData(ri, 0, 0); out.roughnessMap = canvasTexture(rc, { srgb: false }); }
  return out;
}

// A canvas drawn with the 2D API, wrapped as a texture.
export function drawTexture(w, h, draw, opts = {}) {
  const c = makeCanvas(w, h); draw(c.getContext('2d'), w, h);
  return canvasTexture(c, opts);
}
// A soft round blob (contact shadows, glows, sprites).
export function radialTexture(size = 128, inner = 0.0, power = 1.6, color = [255, 255, 255]) {
  return drawTexture(size, size, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const d = Math.hypot((x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5) * 2;
      const a = Math.pow(Math.max(0, 1 - Math.max(0, d - inner) / (1 - inner)), power);
      const i = (y * w + x) * 4; img.data[i] = color[0]; img.data[i + 1] = color[1]; img.data[i + 2] = color[2]; img.data[i + 3] = a * 255;
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: true, wrap: false });
}
