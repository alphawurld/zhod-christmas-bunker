// colliders.js — the walker's obstacles. Whoever builds a thing registers it here (furniture, props, the cabin shell, trees).
// The walker is a circle of radius ~0.3 m moving in x/z; an obstacle only counts when the walker's body (feet..head) overlaps y0..y1.
export const colliders = [];
// Box: centre (x, z), half extents (hx, hz) in its own frame, rotated by rot (radians, about +y), from height y0 to y1.
export function addBox(x, z, hx, hz, y0, y1, rot = 0, tag = '') {
  const c = { type: 'box', x, z, hx, hz, y0, y1, rot, c: Math.cos(rot), s: Math.sin(rot), tag };
  colliders.push(c); return c;
}
// A flat walkable surface at height y (dock, deck, landing). The walker stands on the highest platform under its feet that it can step onto.
export const platforms = [];
export function addPlatform(x0, z0, x1, z1, y, tag = '') {
  const p = { x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1), y, tag };
  platforms.push(p); return p;
}
// Vertical cylinder (posts, trunks, tubs, rocks).
export function addCyl(x, z, r, y0, y1, tag = '') {
  const c = { type: 'cyl', x, z, r, y0, y1, tag };
  colliders.push(c); return c;
}
