// climate.js — the calendar, the weather presets and the physical state of the world (snow, wetness, ice, heating, fire...).
// Every rate below is a real rule with a speed-up factor so it can be watched in seconds.
import { G, U } from './globals.js';
import { clamp, sat, lerp, smoothstep, damp, table, tableYear, TAU } from './util.js';
import { weather, snowFraction, wetBulb, meanFall } from './weather.js';
import { science, envOf, WOOD_MAX } from './science.js';

// ---- speed-up factors -------------------------------------------------------------------------------------
const SPEED = 300;        // weather: 1 hour of rain/snow/melt/evaporation passes in 12 s
const ICE_SPEED = 2400;   // lake ice grows ~0.03 cm/h at -10 C in reality; this makes it watchable

// ---- cyclic tables over the day of year (piecewise linear) ---------------------------------------------------
// [day, value]; a row at day 365 closes the year (same value as day 0); tables without it are clamped at the end.
const T_SNOW = [[0, 38], [40, 46], [59, 50], [80, 36], [105, 0], [305, 0], [319, 4], [334, 12], [355, 26], [365, 38]];        // cm
const T_ICE = [[0, 26], [40, 34], [59, 40], [90, 24], [105, 4], [112, 0], [329, 0], [340, 8], [355, 20], [365, 26]]; // cm
const T_LEAF = [[0, 0], [112, 0], [135, 0.5], [158, 1], [365, 1]];           // leaf growth: 0 until ~112, full by ~158
const T_DROP = [[0, 1], [1, 0], [272, 0], [318, 1], [365, 1]];                       // leaf drop: from ~272, bare by ~318
const T_AUTUMN = [[0, 0], [250, 0], [315, 1], [365, 1]];                     // autumn colour: starts ~250, full by ~315
const T_BLOSSOM = [[0, 0], [118, 0], [126, 1], [142, 1], [150, 0], [365, 0]]; // spring blossom: days 118-150
const T_FLOWERS = [[0, 0], [118, 0], [135, 1], [225, 1], [240, 0], [365, 0]]; // wildflowers: 118-240
const T_GRASS = [[0, 0.25], [60, 0.25], [100, 0.45], [140, 0.8], [172, 1], [240, 1], [280, 0.7], [320, 0.4], [365, 0.25]]; // short in winter, full Jun-Aug
const T_LITTER = [[0, 1], [60, 0.9], [90, 0.6], [120, 0.35], [150, 0.15], [240, 0.1], [272, 0.3], [300, 0.8], [330, 1], [365, 1]]; // heavy Oct-Mar
const T_WOOD = [[0, 0.8], [60, 0.55], [100, 0.3], [140, 0.12], [200, 0.1], [240, 0.55], [265, 1], [300, 1], [365, 0.8]];   // burned down by spring, restocked in late summer
const T_WATER = [[0, 0.5], [60, 0.5], [105, 3], [130, 6], [172, 15], [200, 20], [230, 22], [265, 17], [300, 10], [325, 4], [340, 1], [365, 0.5]]; // lake surface temperature, C

// ---- weather presets ----------------------------------------------------------------------------------------
// wind is the wind at 10 m when it rains (m/s). A flake falls at about 1 m/s, so the wind of a rain band would carry it
// nearly sideways: snow falls in the calm, stable air of a cold day, so the wind eases to snowWind as the precipitation
// turns to snow. A storm keeps its full force whatever falls (a blizzard is snow flying sideways).
export const WX = {
  clear:  { name: 'Clear',  cloud: 0.12, wind: 2.2,  rh: 0.55, precip: 0,  dT: 0,    dir: 0.15 },
  cloudy: { name: 'Cloudy', cloud: 0.72, wind: 4.0,  rh: 0.70, precip: 0,  dT: -0.5, dir: 0.5 },
  fog:    { name: 'Fog',    cloud: 0.9,  wind: 0.6,  rh: 0.99, precip: 0,  dT: -1,   dir: 0.2 },
  light:  { name: 'Light',  cloud: 0.92, wind: 3.0,  rh: 0.90, precip: 2,  dT: -1.5, dir: 0.75, snowWind: 0.6 },
  heavy:  { name: 'Heavy',  cloud: 1.0,  wind: 6.0,  rh: 0.95, precip: 7,  dT: -2.5, dir: 1.0,  snowWind: 1.5 },
  storm:  { name: 'Storm',  cloud: 1.0,  wind: 13.0, rh: 0.93, precip: 16, dT: -3.5, dir: 1.15 },
};
const WX_ORDER = ['clear', 'cloudy', 'fog', 'light', 'heavy', 'storm'];
export const SEASONS = { winter: 355, spring: 124, summer: 200, autumn: 292 };

const _t = [0];
export const climate = {
  // user controls
  day: 355, hour: 17.2, wx: 'clear', dT: 0,
  clock: 0,               // clock speed in game hours per second (0 = stopped)
  sweep: false,           // "Year in 60 seconds"
  // eased weather parameters
  cloud: 0.12, wind: 2.2, rh: 0.55, precip: 0, wxDT: 0, wxDir: 0.15,
  // physical state
  T: -6, feels: -6, snow: 26, wet: 0, ice: 20, cover: 1, thaw: 0, waterT: 0.5, indoor: 21, heating: 1, fire: 0, firePit: 0,
  icicles: 0, frost: 0, cond: 0, streaks: 0, hoar: 0, frostBoost: 0,
  leaf: 0, growth: 0, drop: 1, autumn: 0, blossom: 0, flowers: 0, grassH: 0.25, litter: 1, woodpile: 0.8,
  smokeRise: 1, smokeSpread: 1, steam: 0, seaSmoke: 0, fireflies: 0, drift: 0, driftDir: [1, 0], blowing: 0,
  snowman: 0, snowmanSlump: 0, snowmanHat: 1, sun: 0, sunElev: 0, snowFrac: 1, rain: 0, snowfall: 0, R: 0, tw: 0, trendNote: 0,
  stoveFire: 0,           // the bath stove's flame (science.js)
  jump: false, jumpT: 0,  // a jump of the date: the world starts again from the season's own state (for 3.5 s)
  cut: false, cutOnce: false,  // a cut of the date: while the date settles after a jump, and for one frame after settleNow()
  thunder: false, flash: 0, flashT: 0, thunderQueue: [], lightning: 0,
  settleT: 0,             // seconds left of "easing to the new season's targets"
  windOverride: null,     // a wind speed in m/s that replaces the weather preset's (the test hook __set({ wind }) and tools/multi.mjs)
  christmas: true, season: 'winter', precipType: 'snow', label: 'Clear',
  _r: null,

  init() {
    const p = G.params;
    const s = p.get('season'); if (s && SEASONS[s]) this.day = SEASONS[s];
    if (p.has('hour')) this.hour = clamp(parseFloat(p.get('hour')) || 0, 0, 24);
    const w = p.get('wx'); if (w && WX[w]) this.wx = w;
    if (p.has('dt')) this.dT = clamp(parseFloat(p.get('dt')) || 0, -15, 15);
    this._r = (function () { let a = 987654321; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
    const w0 = WX[this.wx];
    this.cloud = w0.cloud; this.wind = w0.wind; this.rh = w0.rh; this.precip = w0.precip; this.wxDT = w0.dT; this.wxDir = w0.dir;
    this.settleT = 0;
    this.compute(0); this.settleNow();
    return this;
  },
  // A new date is a cut: the snow, the ice and the lake start again from what the season says (science.js settles for 3.5 s).
  setDay(d) { this.day = ((d % 365) + 365) % 365; this.settleT = 3.5; this.jumpT = 3.5; this.woodpile = tableYear(T_WOOD, this.day, _t)[0]; weather.reset(WX[this.wx].precip); },
  setHour(h) { this.hour = clamp(h, 0, 24); },
  // A change of weather is not a cut: it eases in, the fires keep burning and the rain keeps its own rhythm.
  setWeather(w) { if (WX[w]) { this.wx = w; this.settleT = 3.5; } },
  setSeason(s) { if (SEASONS[s]) this.setDay(SEASONS[s]); },
  setToday() {
    const n = new Date(); const start = new Date(n.getFullYear(), 0, 0);
    this.day = Math.floor((n - start) / 86400000) - 1; this.hour = n.getHours() + n.getMinutes() / 60; this.settleT = 3.5; this.jumpT = 3.5;
    this.woodpile = tableYear(T_WOOD, this.day, _t)[0]; weather.reset(WX[this.wx].precip);
  },
  seasonOf(d = this.day) { return d >= 355 || d < 79 ? 'winter' : d < 172 ? 'spring' : d < 265 ? 'summer' : 'autumn'; },
  isChristmas(d = this.day) { return d >= 330 || d <= 5; },

  // seasonal targets from the tables
  targets() {
    const d = this.day + 12 * this.frostBoost;                     // frost speeds up colouring
    const dd = this.day + 10 * sat((this.wind - 4) / 9);           // strong wind speeds up leaf drop
    const t = this._tg || (this._tg = {});
    t.snow = tableYear(T_SNOW, this.day, _t)[0];
    t.ice = tableYear(T_ICE, this.day, _t)[0];
    t.growth = tableYear(T_LEAF, this.day, _t)[0];
    t.drop = tableYear(T_DROP, dd, _t)[0];
    t.autumn = tableYear(T_AUTUMN, d, _t)[0];
    t.blossom = tableYear(T_BLOSSOM, this.day, _t)[0];
    t.flowers = tableYear(T_FLOWERS, this.day, _t)[0];
    t.grassH = tableYear(T_GRASS, this.day, _t)[0];
    t.litter = tableYear(T_LITTER, this.day, _t)[0];
    t.woodpile = tableYear(T_WOOD, this.day, _t)[0];
    t.waterT = tableYear(T_WATER, this.day, _t)[0];
    t.leaf = t.growth * (1 - t.drop);
    return t;
  },
  // Air temperature: 6.5 - 15 cos(2 pi (d - 20)/365) + daily swing (5.5 clear .. 2.2 cloudy, peaking at 15:00) + weather + slider.
  airTemp() {
    const season = 6.5 - 15 * Math.cos(TAU * (this.day - 20) / 365);
    const amp = lerp(5.5, 2.2, this.cloud);
    return season + amp * Math.cos(TAU * (this.hour - 15) / 24) + this.wxDT + this.dT;
  },
  settleNow() {
    const t = this.targets();
    for (const k of ['snow', 'ice', 'growth', 'drop', 'autumn', 'blossom', 'flowers', 'grassH', 'litter', 'waterT', 'leaf']) this[k] = t[k];
    this.wet = 0.12; this.icicles = 0; this.frost = 0; this.streaks = 0; this.hoar = 0; this.drift = 0; this.jumpT = 0;
    this.compute(0);
    this.wind = this.windTarget();           // the wind that goes with this weather at this temperature
    this.cutOnce = true;                     // whatever travels between two places on a cut (the canoe) is put where the season has it
    weather.reset(this.precip); this.R = weather.R;
    this.woodpile = t.woodpile;
    science.settle(envOf(this)); this.readScience();
    this.cover = sat(this.ice / 4); this.thaw = 0; this._iceBefore = this.ice;
  },

  // What the season suggests when a fire is first lit (the fires themselves burn what they are given: science.js).
  fireWanted() { return (this.T < 9 && (this.hour >= 17 || this.hour < 8)) || this.T < 1; },
  pitWanted() { const s = this.seasonOf(); return (s === 'spring' || s === 'summer' || s === 'autumn') && (this.hour >= 17.5 || this.hour < 0.5) && this.precip < 0.3; },
  // The fires, the room and the woodpile as science.js has them.
  readScience() {
    const S = science.S;
    this.fire = S.fire.hearth.level; this.firePit = S.fire.pit.level; this.stoveFire = S.fire.stove.level;
    this.indoor = S.room.T; this.heating = sat(S.fire.hearth.heat / 2500); this.cond = S.room.cond;
    this.woodpile = S.wood / WOOD_MAX;
  },

  // The wind that goes with the weather right now: the preset's, or the override; calmer when it snows (see WX).
  windTarget() {
    if (this.windOverride !== null) return this.windOverride;
    const w = WX[this.wx];
    return w.snowWind === undefined ? w.wind : w.wind + (w.snowWind - w.wind) * this.snowFrac;
  },

  compute(dt) {
    const w = WX[this.wx];
    const k = 1 - Math.exp(-dt / 1.1);
    this.cloud += (w.cloud - this.cloud) * k; this.wind += (this.windTarget() - this.wind) * k; this.rh += (w.rh - this.rh) * k;
    this.precip += (w.precip - this.precip) * k; this.wxDT += (w.dT - this.wxDT) * k; this.wxDir += (w.dir - this.wxDir) * k;
    this.T = this.airTemp();
    // precipitation: the phase follows the wet-bulb temperature (Stull 2011) and the rate wanders round the preset (weather.js):
    // it eases off, may stop for a moment and comes back harder, with no pattern to learn
    this.tw = wetBulb(this.T, this.rh);
    this.snowFrac = snowFraction(this.T, this.rh);
    weather.update(dt, this.precip);
    this.R = weather.R;
    this.precipType = this.snowFrac > 0.85 ? 'snow' : this.snowFrac > 0.15 ? 'sleet' : 'rain';
    this.rain = this.R * (1 - this.snowFrac); this.snowfall = this.R * this.snowFrac;
    // labels adapt to the temperature
    let label = w.name;
    if (this.wx === 'light') label = this.precipType === 'snow' ? 'Snow' : this.precipType === 'sleet' ? 'Sleet' : 'Rain';
    else if (this.wx === 'heavy') label = this.precipType === 'snow' ? (this.wind > 7 ? 'Blizzard' : 'Heavy snow') : this.precipType === 'sleet' ? 'Blizzard' : 'Downpour';
    else if (this.wx === 'storm') label = this.T > 6 ? 'Thunderstorm' : 'Blizzard';
    this.label = label;
    this.thunder = this.wx === 'storm' && this.T > 6;
    this.season = this.seasonOf(); this.christmas = this.isChristmas();
    // wind chill (Environment Canada / NWS formula), only below 10 C
    const v = Math.max(this.wind * 3.6, 0.1);
    this.feels = this.T < 10 ? 13.12 + 0.6215 * this.T - 11.37 * Math.pow(v, 0.16) + 0.3965 * this.T * Math.pow(v, 0.16) : this.T;
  },

  update(dt, sunElev, sunDir) {
    this.sunElev = sunElev;
    this.sun = Math.max(0, Math.sin(sunElev * Math.PI / 180)) * (1 - 0.8 * this.cloud);
    if (this.sweep) { this.day = (this.day + 365 / 60 * dt) % 365; this.hour = 15.5; }
    else if (this.clock > 0) { this.hour += this.clock * dt; if (this.hour >= 24) { this.hour -= 24; this.day = (this.day + 1) % 365; } }
    this.jump = this.jumpT > 0 || this.sweep;
    this.cut = this.jumpT > 0 || this.cutOnce; this.cutOnce = false;
    if (this.jumpT > 0) this.jumpT -= dt;
    this.compute(dt);
    const t = this.targets();
    const settling = this.settleT > 0 || this.sweep || (this.clock > 0 && Math.abs(this.dT) < 0.01);
    if (this.settleT > 0) this.settleT -= dt;
    const lam = this.sweep ? 1.2 : (this.clock > 0 && !this.settleT) ? 0.04 : (this.settleT > 0 ? 2.5 : 0.9);     // 1/s; a jump of the date settles 95 % in ~1.2 s, a change of the weather in ~3.3 s
    if (settling) {
      for (const k of ['snow', 'ice', 'growth', 'drop', 'autumn', 'blossom', 'flowers', 'grassH', 'litter', 'waterT', 'leaf']) this[k] = damp(this[k], t[k], lam, dt);
      this.wet = damp(this.wet, 0.12, lam, dt);
    }
    const T = this.T, P = this.precip, H = SPEED / 3600;

    // --- snowpack: +1.1 cm per mm of water when T < 1 C; melts with warm air, with sun (T > -3) and with rain on snow
    if (!settling) {
      if (T < 1) this.snow += 1.1 * this.snowfall * H * dt;
      let melt = 0;
      if (T > 0) melt += 8 * T / 24 * 1.1;                 // degree-day: 8 mm of water per degC per day, 1.1 cm of snow per mm
      if (T > -3) melt += 1.6 * this.sun;                  // shortwave
      melt += 0.9 * this.rain * Math.max(T, 0) / 7;        // rain on snow
      this.melt = melt * H;                                // cm/s
      this.snow = Math.max(0, this.snow - this.melt * dt);
    } else this.melt = 0;
    this.snow = Math.min(this.snow, 95);

    // --- surface wetness: rises with rain and snowmelt; evaporates with temperature, wind and sun, slowed by humidity
    if (!settling) {
      this.wet += (this.rain / 2.5 * H + this.melt * 0.02) * dt;
      const evap = (0.05 + 0.012 * Math.max(T, 0) + 0.03 * this.wind + 0.25 * this.sun) * (1 - 0.8 * this.rh) * H;
      this.wet -= evap * dt * this.wet;
    }
    this.wet = sat(this.wet);

    // --- lake ice, Stefan's law: dH/dt = alpha (-T) / (1 + k H)  (thick ice insulates itself); melts with warmth, sun and rain
    if (!settling) {
      if (T < 0) this.ice += 0.015 * (-T) / (1 + 0.12 * this.ice) * dt;
      else this.ice -= (0.03 * T + 0.02 * this.sun + 0.004 * this.rain * T) * dt;
      this.ice = clamp(this.ice, 0, 60);
    }
    // The cover the eye sees follows the thickness, but at its own pace: when the season jumps, the ice sweeps across the lake
    // in about two seconds instead of popping into place, and the thaw breaks it up the same way (four and a half on the clock).
    const coverT = sat(this.ice / 4), dc = coverT - this.cover, dcmax = (settling ? 0.45 : 0.22) * dt;
    this.cover = Math.abs(dc) <= dcmax ? coverT : this.cover + Math.sign(dc) * dcmax;
    this.thaw = damp(this.thaw, (this.cover > coverT + 1e-4 || (!settling && this.ice < this._iceBefore - 1e-6)) ? 1 : 0, 0.8, dt);
    this._iceBefore = this.ice;
    // lake surface temperature: 0 under ice, otherwise eases to the seasonal value
    this.waterT = this.ice > 4 ? damp(this.waterT, 0, 0.5, dt) : damp(this.waterT, t.waterT, 0.05, dt);

    // --- the fires, the room and the lake: science.js burns the wood, balances the heat and runs the lake's chemistry and
    //     biology; the world reads their levels (the flames, the stove, the woodpile, the window panes)
    science.update(dt, envOf(this));
    this.readScience();

    // --- icicles: roof heat melts snow that refreezes at the cold eaves: grow when there is snow, the heating is on and -14 < T < 0
    const roofSnow = this.snow > 3;
    if (roofSnow && this.heating > 0.5 && T > -14 && T < 0) this.icicles = Math.min(1.1, this.icicles + 0.022 * (1 - this.icicles / 1.1) * dt * 2);
    if (T > 1) this.icicles = Math.max(0, this.icicles - 0.035 * (T - 1) * dt);
    if (!roofSnow) this.icicles = Math.max(0, this.icicles - 0.05 * dt);
    this.icicleDrip = T > 1 && this.icicles > 0.02 ? sat((T - 1) / 4) : 0;

    // --- windows: frost from the corners below -3 C; condensation when it is cold outside and the heating is on; rain streaks
    this.frost = T < -3 ? Math.min(1, this.frost + 0.03 * dt) : Math.max(0, this.frost - 0.05 * dt);
    this.streaks = damp(this.streaks, this.rain > 0.1 ? 1 : 0, this.rain > 0.1 ? 0.8 : 0.12, dt);
    // hoarfrost on clear, cold nights and mornings when the snow is thin
    const hoarW = (this.cloud < 0.3 && T < -2 && (this.hour < 9 || this.hour > 20) && this.snow < 15) ? 1 : 0;
    this.hoar = hoarW ? Math.min(1, this.hoar + 0.04 * dt) : Math.max(0, this.hoar - (0.03 + 0.1 * this.sun) * dt);
    this.frostBoost = T < 0 ? Math.min(1, this.frostBoost + 0.01 * dt) : Math.max(0, this.frostBoost - 0.004 * dt);

    // --- smoke: rises faster in colder air (buoyancy ~ sqrt(dT / T)), hangs low in fog or humid air
    this.smokeRise = Math.sqrt(423 / (273 + T)) * (1 - 0.45 * sat((this.rh - 0.6) / 0.4));
    this.smokeSpread = 0.6 + 0.8 * sat((this.rh - 0.5) / 0.5);
    // hot-tub steam grows as it gets colder; sea smoke when the water is > 4 C warmer than the air and it is not windy
    this.steam = sat((18 - T) / 25) * (1 - 0.6 * sat(this.wind / 8));
    this.seaSmoke = sat((this.waterT - T - 4) / 6) * (1 - sat(this.wind / 3)) * (this.ice < 4 ? 1 : 0);
    // fireflies on warm, dry summer nights
    const ff = (this.season === 'summer' && T > 15 && P < 0.05 && this.rh < 0.8 && sunElev < -6) ? 1 : 0;
    this.fireflies = damp(this.fireflies, ff, 0.3, dt);

    // --- drifting snow: builds while the snow is loose (dry, cold) and the wind tops ~5 m/s; keeps the direction it was built in
    const driftW = this.snow > 5 && T < 0 && this.wind > 5;
    if (driftW) {
      if (this.drift < 0.05) { this.driftDir[0] = Math.cos(G.wind.angle); this.driftDir[1] = Math.sin(G.wind.angle); }
      this.drift = Math.min(1, this.drift + 0.02 * sat((this.wind - 5) / 5) * dt);
    }
    this.drift *= 1 - (1 - sat(this.snow / 10)) * (1 - Math.exp(-dt / 6));       // fades only as the snowpack melts
    this.blowing = this.snow > 2 && T < 0.5 ? sat((G.wind.meanAt(1) - 4.5) / 3) : 0;   // dry snow lifts off above ~4-5 m/s at 1 m

    // --- snowman: appears after a good snowfall (depth > 12 cm, T < 1 C); slumps and loses its hat in a thaw
    const sm = this.christmas && this.snow > 12 && T < 1 ? 1 : 0;
    this.snowman = damp(this.snowman, sm, 0.5, dt);
    this.snowmanSlump = T > 1.5 ? Math.min(1, this.snowmanSlump + 0.05 * dt) : Math.max(0, this.snowmanSlump - 0.01 * dt);
    this.snowmanHat = this.snowmanSlump > 0.5 ? 0 : 1;

    // --- thunder: lightning flashes, the thunder is delayed by distance (343 m/s)
    if (this.thunder && this._r() < dt * 0.22) {
      const dist = 400 + this._r() * 2600;                         // m
      this.flashT = 1; this.flashDist = dist;
      this.thunderQueue.push({ t: dist / 343, dist });
    }
    this.flash = Math.max(0, this.flashT - dt * 9); this.flashT = Math.max(0, this.flashT - dt * 9);
    for (let i = this.thunderQueue.length - 1; i >= 0; i--) { const q = this.thunderQueue[i]; q.t -= dt; if (q.t <= 0) { if (G.onThunder) G.onThunder(q.dist); this.thunderQueue.splice(i, 1); } }

    // --- push the state into the shared uniforms
    U.uSnowDepth.value = this.snow / 100;
    U.uSnowCover.value = sat(this.snow / 12);
    U.uWet.value = this.wet; U.uFrost.value = this.frost; U.uHoar.value = this.hoar;
    U.uRain.value = sat(this.rain / 7); U.uIce.value = this.cover; U.uThaw.value = this.thaw;
    U.uDrift.value = this.drift; U.uDriftDir.value.set(this.driftDir[0], this.driftDir[1]);
    U.uSeason.value.set(this.leaf, this.autumn, this.litter);
    U.uGrassH.value = this.grassH; U.uWaterT.value = this.waterT;
    U.uCloud.value = this.cloud;
  },

  // Up to 3 short plain-language cards explaining what is happening right now.
  notes() {
    const out = []; const T = this.T;
    const add = (p, title, text) => out.push({ p, title, text });
    if (this.R > 0.05) {
      const rate = this.precipType === 'snow' ? this.snowfall : this.rain;
      if (this.precipType === 'snow') add(9, 'Snow, not rain', `The air is ` + T.toFixed(0) + ` °C (wet bulb ` + this.tw.toFixed(1) + ` °C). Below about 1 °C most of the moisture freezes on the way down, so it falls as snow: ` + rate.toFixed(1) + ` mm/h of water, about ` + (rate * 1.1).toFixed(1) + ` cm of snow an hour.`);
      else if (this.precipType === 'sleet') add(9, 'Sleet', `At ` + T.toFixed(1) + ` °C (wet bulb ` + this.tw.toFixed(1) + ` °C) the air holds both rain and snow: a mix of drops and half-melted flakes.`);
      else add(9, 'Rain', `At ` + T.toFixed(0) + ` °C the precipitation stays liquid: ` + rate.toFixed(1) + ` mm/h, the drops falling at about ` + meanFall(this.R).toFixed(1) + ` m/s.`);
    }
    // the rate never holds still: a card when it is clearly picking up or easing off (with a little stickiness, so it does not flicker)
    const tr = weather.trend;
    if (this.R > 0.3) { if (tr > 0.035) this.trendNote = 1; else if (tr < -0.035) this.trendNote = -1; else if (Math.abs(tr) < 0.015) this.trendNote = 0; }
    else this.trendNote = 0;
    if (this.trendNote) add(6, this.trendNote > 0 ? 'The rain is picking up' : 'The rain is easing off', `It is ` + this.R.toFixed(1) + ` mm/h now, against ` + this.precip.toFixed(0) + ` mm/h on average for this weather. Showers come and go: the rate wanders, and a passing cell can double it or stop it for a moment.`);
    if (this.thunder && this.flash > 0.05) add(10, 'Lightning', `The flash reached you instantly. Count the seconds until the thunder: sound travels 343 m a second, so the storm is about ` + (this.flashDist / 1000).toFixed(1) + ` km away.`);
    if (this.melt > 0.02 && this.snow > 0.5) add(8, 'Snow is melting', `Warm air` + (this.sun > 0.2 ? ', sun' : '') + (this.rain > 0.5 ? ' and rain' : '') + ` are melting about ` + (this.melt * 3600 / 300).toFixed(1) + ` cm an hour. The meltwater soaks into the ground.`);
    if (this.rain > 0.5 && this.wet < 0.98) add(7, 'Rain soaking in', `Water fills the pores of wood and stone, so they turn darker, more saturated and glossy.`);
    if (this.ice > 4) add(6, 'Lake ice: ' + this.ice.toFixed(0) + ' cm', `Ice grows as the cold air pulls heat out of the water, but thicker ice insulates the water below, so growth slows as 1/(1 + k·thickness).`);
    else if (this.ice > 0.3) add(6, 'Ice breaking up', `The ice is too thin to hold together (solid ice needs more than 4 cm), so it breaks into floes that drift apart.`);
    if (this.icicles > 0.08 && T <= 1) add(6, 'Icicles forming', `Heat from the cabin melts a little snow on the roof. The water runs to the cold eaves and refreezes there, so the icicles grow from the top down.`);
    if (this.icicleDrip > 0.1) add(5, 'Icicles thawing', `Above 1 °C the icicles melt from the tip and drip.`);
    if (this.frost > 0.3) add(5, 'Frost on the glass', `Below −3 °C moisture in the warm room air freezes on the inside of the cold window panes, starting at the corners.`);
    else if (this.cond > 0.35) add(4, 'Condensation', `The cabin is warm and it is cold outside, so moisture from the room air condenses on the cold glass.`);
    if (this.hoar > 0.3) add(5, 'Hoarfrost', `On a clear, cold, nearly calm night the surface loses heat to the sky and frost crystals grow straight out of the air.`);
    if (this.seaSmoke > 0.25) add(6, 'Sea smoke', `The lake (` + this.waterT.toFixed(0) + ` °C) is more than 4 °C warmer than the air (` + T.toFixed(0) + ` °C). The cold air above it saturates and mist rises off the water like smoke.`);
    if (this.autumn > 0.15 && this.leaf > 0.05) add(6, 'Leaves turning', `As the days shorten, chlorophyll breaks down and the green fades, revealing carotenoids (yellow) and anthocyanins (red).`);
    if (this.drop > 0.05 && this.drop < 0.98 && this.growth > 0.5) add(5, 'Leaves falling', `The trees seal off each leaf stalk. A gust is enough to tear a leaf loose: release goes with the square of the wind speed.`);
    if (this.blossom > 0.3) add(5, 'Blossom', `Spring blossom: the trees flower before the leaves are fully out, so the flowers are easy for insects to find.`);
    if (this.fireflies > 0.4) add(5, 'Fireflies', `Warm, dry summer nights: fireflies flash to find a mate. The light comes from luciferin, oxidised by the enzyme luciferase.`);
    if (this.steam > 0.35) add(4, 'Hot tub steaming', `The tub is about 39 °C. The colder the air, the more water vapour it can hold, so the steam gets thicker.`);
    if (this.blowing > 0.3) add(6, 'Blowing snow', `Dry snow lifts off the surface once the wind near the ground passes 4 to 5 m/s and streams along in the gusts.`);
    if (this.drift > 0.3 && this.snow > 5) add(5, 'Drifts building', `Wind-blown snow piles up in the lee of the cabin and against its windward face, and the corners are scoured bare.`);
    if (T < 10 && this.wind > 4) add(4, 'Feels like ' + this.feels.toFixed(0) + ' °C', `Wind carries heat away from bare skin. At ` + T.toFixed(0) + ` °C and ` + (this.wind * 3.6).toFixed(0) + ` km/h it feels like ` + this.feels.toFixed(0) + ` °C.`);
    if (this.wet > 0.5 && this.R < 0.05 && T > 0) add(4, 'Drying out', `The sun and wind evaporate the water from the wood and stone. The drier the air, the faster it dries.`);
    if (T < 0 && this.wet > 0.2 && this.R < 0.05) add(4, 'Frozen stiff', `Below 0 °C the water in the laundry freezes, yet it still dries slowly: ice sublimes straight to vapour.`);
    // --- what needs a hand: the fires and the lake (science.js)
    const fv = science.fireVerdict(), lv = science.lakeVerdict();
    if (fv.level !== 'ok') add(fv.level === 'bad' ? 11 : 7, fv.level === 'bad' ? 'The hearth is out' : 'The hearth is burning low', fv.text + ' The notebook has the buttons.');
    if (lv.level !== 'ok') add(lv.level === 'bad' ? 10 : 6, lv.level === 'bad' ? 'The lake is in trouble' : 'The lake needs a hand', lv.text + ' The notebook has the buttons.');
    else if (this.fire > 0.5) add(3, 'Fire lit', `The hearth burns what it is given: ` + science.S.fire.hearth.fuel.toFixed(1) + ` kg of wood are burning at ` + (science.S.fire.hearth.heat / 1000).toFixed(1) + ` kW, and the cabin is at ` + this.indoor.toFixed(0) + ` °C.`);
    if (this.ice > 4 && (this.hour > 19 || this.hour < 6) && T < -8) add(3, 'The lake is singing', `On very cold nights the ice contracts and cracks; the cracks ring across the lake like a long, low song.`);
    out.sort((a, b) => b.p - a.p);
    return out.slice(0, 3);
  },
};
