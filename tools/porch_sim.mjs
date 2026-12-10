// tools/porch_sim.mjs - the porch physics, checked in Node (no browser, no GPU).
//   node --import ./tools/node-three.mjs tools/porch_sim.mjs
import { G } from '../bunker/js/globals.js';
import { wind } from '../bunker/js/wind.js';
import { porch, porchMath } from '../bunker/js/porch.js';

const { pendAcc, measureOmega, GG, LAMP_L, TUBE_L, CLAP_L } = porchMath;
const TAU = Math.PI * 2;
const out = {};
out.lampOmega = +measureOmega(LAMP_L).toFixed(4);
out.lampOmegaWanted = +Math.sqrt(GG / LAMP_L).toFixed(4);
out.lampHz = +(out.lampOmega / TAU).toFixed(4);
out.chimeOmega = +measureOmega(TUBE_L).toFixed(4);
out.chimeHz = +(out.chimeOmega / TAU).toFixed(4);
out.clapOmega = +measureOmega(CLAP_L).toFixed(4);

// the wind at a height
const uAt = (U10, h) => U10 * Math.log(Math.max(h, 0.05) / 0.05) / Math.log(10 / 0.05);

wind.init();
G.wind = wind;
porch.buildBodies();
const T = { U10: 0, angle: 0 };

function run(U10, seconds, angle) {
  T.U10 = U10;
  wind.settle(U10, angle);
  for (const c of porch.chairs) { c.theta = 0; c.omega = 0; c.yaw = c.cfg.yaw; c.yawV = 0; }
  porch.swing.theta = 0; porch.swing.omega = 0;
  for (const l of porch.lamps) { l.dx = 0; l.dz = 0; l.vx = 0; l.vz = 0; }
  for (const t of porch.tubes) { t.dx = 0; t.dz = 0; t.vx = 0; t.vz = 0; }
  porch.clapper.dx = 0; porch.clapper.dz = 0; porch.clapper.vx = 0; porch.clapper.vz = 0;
  porch.chimeEvents = 0; porch.collisions = 0;
  const n = Math.round(seconds * 120);
  const peak = { chair: 0, swing: 0, lamp: 0, tube: 0, clapper: 0 };
  for (let i = 0; i < n; i++) {
    porch.now = i / 120;
    wind.update(1 / 120, U10, angle);      // the gust pattern travels downwind, as it does in the world
    porch.sampleWind(porch.now);
    porch.step(1 / 120);
    if (i > n * 0.6) {
      peak.chair = Math.max(peak.chair, Math.abs(porch.chairs[0].theta));
      peak.swing = Math.max(peak.swing, Math.abs(porch.swing.theta));
      peak.lamp = Math.max(peak.lamp, Math.hypot(porch.lamps[0].dx, porch.lamps[0].dz));
      peak.tube = Math.max(peak.tube, Math.hypot(porch.tubes[0].dx, porch.tubes[0].dz));
      peak.clapper = Math.max(peak.clapper, Math.hypot(porch.clapper.dx, porch.clapper.dz));
    }
  }
  porch.writeBodies();
  return {
    chairTheta: +porch.chairs[0].theta.toFixed(4),
    chairYaw: +porch.chairs[0].yaw.toFixed(3),
    swingTheta: +porch.swing.theta.toFixed(4),
    lampDz: +porch.lamps[0].dz.toFixed(4),
    tubeOff: +Math.hypot(porch.tubes[0].dx, porch.tubes[0].dz).toFixed(4),
    clapperOff: +Math.hypot(porch.clapper.dx, porch.clapper.dz).toFixed(4),
    peakChair: +peak.chair.toFixed(4),
    peakSwing: +peak.swing.toFixed(4),
    peakLamp: +peak.lamp.toFixed(4),
    peakTube: +peak.tube.toFixed(4),
    peakClapper: +peak.clapper.toFixed(4),
    chimes: porch.chimeEvents,
    collisions: porch.collisions,
  };
}

// the wind blows toward -z (from the lake), so it hits the front of the chairs
out.clear = run(2.2, 12, -Math.PI / 2);
out.breeze = run(4.5, 12, -Math.PI / 2);
out.storm = run(13.0, 12, -Math.PI / 2);
out.galeSide = run(13.0, 12, 0.0);
out.uHeights = {
  chair: +uAt(13, 3.8).toFixed(2),
  lamp: +uAt(13, 5.2).toFixed(2),
  chime: +uAt(13, 5.5).toFixed(2),
};
console.log(JSON.stringify(out, null, 1));
