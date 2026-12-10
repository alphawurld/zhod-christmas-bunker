import { G } from './globals.js';
import { inits } from './registry.js';

const SEASONS = { winter: 355, spring: 124, summer: 200, autumn: 292 };
const climate = {
  day: 355, hour: 17.2, wx: 'clear', dT: 0, T: -6, feels: -9, precip: 0, precipType: 'snow',
  rh: 0.55, snow: 26, ice: 20, indoor: 21, heating: 1, fire: 1, label: 'Clear', season: 'winter', wind: 2.2,
  init() { return this; },
  setDay(d) { this.day = ((d % 365) + 365) % 365; this.season = this.seasonOf(); },
  setHour(h) { this.hour = Math.max(0, Math.min(24, h)); },
  setWeather(w) { this.wx = w; this.label = w === 'clear' ? 'Clear' : w; this.season = this.seasonOf(); },
  setSeason(s) { if (SEASONS[s] !== undefined) this.setDay(SEASONS[s]); },
  setToday() { this.day = 355; this.hour = 12; },
  seasonOf(d = this.day) { return d >= 355 || d < 79 ? 'winter' : d < 172 ? 'spring' : d < 265 ? 'summer' : 'autumn'; },
  compute() { this.season = this.seasonOf(); },
  notes() {
    return [
      { p: 9, title: 'Snow, not rain', text: 'The air is -6 C. Below about 1.5 C most of the moisture freezes on the way down, so it falls as snow.' },
      { p: 6, title: 'Lake ice: 20 cm', text: 'Ice grows as the cold air pulls heat out of the water, but thicker ice insulates the water below, so growth slows.' },
      { p: 3, title: 'Fire lit', text: 'The fireplace is on because it is below 1 C. The room is held at 21 C.' },
    ];
  },
};
G.climate = climate;
G.wind = { U10: 2.2, gustNow: 0.8 };
G.sky = { elev: 4, night: 0.4 };
window.__G = G;
await import('./ui.js');
for (const { fn } of inits) await fn((f, l) => window.__progress(f, l));
window.__progress(1, 'Ready');
window.__ready = true;
// keep the compositor producing frames so screenshots can be taken, and run the per-frame callbacks
let tt = 0;
const loop = () => { tt += 1 / 60; for (const fn of G.steps) fn(1 / 60, tt); requestAnimationFrame(loop); };
requestAnimationFrame(loop);
