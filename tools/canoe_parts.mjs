// tools/canoe_parts.mjs — build the canoe's geometry in Node and check the triangle budget and the parts' sizes.
import { canoe } from '../bunker/js/canoe.js';
const P = canoe.parts;
const { gOut, gIn, outer, inner } = P.buildHull();
const ribs = P.buildRibs(inner);
const trim = P.buildSheerTrim(outer);
const decks = P.buildDecks(inner);
const thwarts = [P.buildThwart(1.44, 0.21, 0.020, 0.60), P.buildThwart(-1.44, 0.21, 0.020, 0.60)];
const yoke = P.buildYoke();
const seatA = P.buildSeat(0.98), seatB = P.buildSeat(-0.98);
const brass = P.buildBrass();
const paddle = P.buildPaddle();
const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const box = (g) => { g.computeBoundingBox(); const b = g.boundingBox; return [b.min.toArray().map(v=>+v.toFixed(3)), b.max.toArray().map(v=>+v.toFixed(3))]; };
const groups = {
  hull: [gOut], lining: [gIn], ribs, trim, decks, thwarts: [yoke, ...thwarts], seats: [...seatA.panel, ...seatB.panel],
  frames: [...seatA.frames, ...seatB.frames], brass, paddle: [paddle],
};
let total = 0;
for (const k in groups) {
  const t = groups[k].reduce((s, g) => s + tris(g), 0);
  total += t;
  console.log(k.padEnd(9), String(Math.round(t)).padStart(6), 'tris   ', JSON.stringify(box(groups[k][0])));
}
console.log('TOTAL', Math.round(total), 'tris in', Object.keys(groups).length, 'groups (the cedar groups merge into one draw call)');
console.log('ribs', ribs.length, ' decks', decks.length);
