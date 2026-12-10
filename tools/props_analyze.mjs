// props_analyze.mjs — sample the shared height field (node, no GPU).
import { heightAt, lakeDist } from '../bunker/js/heightfield.js';

// Depth map of the cove: where is the water 0.3 .. 1.5 m deep?
console.log('depth (m) rows z=24..50, cols x=-16..16 step 4');
let hdr = 'z\\x'; for (let x = -16; x <= 16; x += 4) hdr += String(x).padStart(6); console.log(hdr);
for (let z = 24; z <= 50; z += 2) {
  let s = String(z).padStart(4);
  for (let x = -16; x <= 16; x += 4) { const d = -heightAt(x, z); s += (d > 0 ? d.toFixed(1) : '.').padStart(6); }
  console.log(s);
}
// how many candidate shallow cells?
let n = 0, xs = [];
for (let x = -18; x <= 18; x += 0.6) for (let z = 22; z <= 46; z += 0.6) { const d = -heightAt(x, z); if (d > 0.3 && d < 1.5) { n++; if (xs.length < 12) xs.push([+x.toFixed(1), +z.toFixed(1), +d.toFixed(2)]); } }
console.log('shallow cells', n, JSON.stringify(xs));
