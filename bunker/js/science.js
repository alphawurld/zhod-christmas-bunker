// science.js — the three sciences the visitor manages: the chemistry of the fires, the heat and air of the cabin, and the
// biology of the lake. No three.js here: everything is numbers, so it also runs in Node tests.
//
// Chemistry
//   * Wood is mostly cellulose, (C6H10O5)n: 162.14 g of it burns with 192 g of oxygen to 264 g of carbon dioxide and
//     90 g of water, releasing about 16.5 MJ. The water already in the wood (15 % in seasoned logs, up to 50 % in wet
//     ones) has to be boiled off first, which costs 2.44 MJ/kg, and it keeps the gases from burning completely: less
//     heat, more smoke, more carbon monoxide.
//   * A fire's size follows its fuel load, up to what the chimney's draft allows (a warm chimney draws less air).
//     Rain drowns the open fire pit.
//   * The room: heat from the hearth minus what the walls lose (UA = 230 W/K, windows open in mild weather), with a
//     thermal mass of 3.2 MJ/K. The share of the flue gas that spills into the room raises its carbon dioxide.
//
// Biology
//   * The lake is a mixed layer 3 m deep. Light, temperature and phosphorus drive the algae; zooplankton graze the
//     algae; fish eat the zooplankton; bacteria rot the litter and use up oxygen doing it.
//   * Under ice nothing is exchanged with the air, so the oxygen falls all winter; a hole in the ice lets it back in,
//     and bare ice lets the light in. In open water a bloom can strip the oxygen at night.
//   * Carbon dioxide and pH follow the carbonate equilibrium: photosynthesis takes CO2 out (the pH rises), respiration
//     puts it back, and the air exchanges it with the water.
//
// Time: one second of play is FIRE_SPEED seconds of fire time, and the lake runs at half a game hour a second or more
// (faster when the clock does).
import { G } from './globals.js';
import { register } from './registry.js';
import { events } from './events.js';
import { rng, sat, clamp, lerp, damp } from './util.js';

export const FIRE_SPEED = 30;
export const LOG_KG = 1.6;                 // a split log
export const WOOD_MAX = 400;               // kg in a full woodpile
export const HOLE = { x: 3.4, z: 30.5, r: 0.9, sweep: 30 };      // the air hole is cut just off the dock; the swept disc is centred on it
const LAKE_AREA = 15800, SWEEP_FRAC = Math.PI * HOLE.sweep * HOLE.sweep / LAKE_AREA, DEPTH = 3;
const LHV = 16.5e6;                        // J/kg of dry wood
const CO2_PER_KG = 6 * 44.0095 / 162.14, H2O_PER_KG = 5 * 18.015 / 162.14, O2_PER_KG = 6 * 31.998 / 162.14;
const ROOM = { C: 3.2e6, UA: 230, V: 420, ACH: 1.2, spill: 0.06 };
const CAULDRON = { kg: 45, cp: 4186, ua: 5.5 };
const KA1 = 4.45e-7, KA2 = 4.69e-11;
const LABEL = { hearth: 'hearth', pit: 'fire pit', stove: 'bath stove' };
const EMBERS = 0.25;                      // kg: below this the fire is out
const rnd = rng(5150);

export const o2Sat = (T) => 14.6 - 0.39 * T + 0.0074 * T * T - 0.000066 * T * T * T;      // mg/L at 1 atm
const TH = (T, q10 = 1.07) => Math.pow(q10, (T - 20) / 10);
const ES = (T) => 0.611 * Math.exp(17.625 * T / (243.04 + T));                             // kPa: saturation vapour pressure

// Carbonate equilibrium: given the dissolved inorganic carbon (mg C/L) and the alkalinity (mmol/L), the pH and the free CO2 (mg/L).
export function carbonate(dicMg, alk) {
  const dic = dicMg / 12011, al = alk / 1000;          // mol/L
  let lo = 1e-11, hi = 1e-5;                              // [H+], from pH 11 to pH 5
  for (let i = 0; i < 40; i++) {
    const h = Math.sqrt(lo * hi), a1 = KA1 / h, a2 = KA1 * KA2 / (h * h);
    if (dic * (a1 + 2 * a2) / (1 + a1 + a2) > al) lo = h; else hi = h;      // alkalinity falls as the water turns acid
  }
  const h = Math.sqrt(lo * hi), a1 = KA1 / h, a2 = KA1 * KA2 / (h * h);
  return { ph: -Math.log10(h), co2: dic / (1 + a1 + a2) * 44010 };
}

function makeFire(key, qmax) { return { key, qmax, fuel: 0, wet: 0.16, level: 0, heat: 0, burn: 0, eta: 0.86, co2: 0, h2o: 0, o2: 0, co: 0, smoke: 0, out: true, doused: 0 }; }
const S = {
  time: 0, wood: 300, woodWet: 0.16, log: [],
  fire: { hearth: makeFire('hearth', 7500), pit: makeFire('pit', 8000), stove: makeFire('stove', 5000) },
  room: { T: 21, co2: 420, ah: 6.2, rh: 0.35, dew: 5, glass: 0, cond: 0 },
  stove: { T: 8, boil: 0, steam: 0, evap: 0 },
  lake: { o2: 11, dO2: 0, dic: 18.5, alk: 1.5, po4: 4, chl: 4, zoo: 180, fish: 150, doc: 2.4, snowIce: 6, hole: 0, swept: 0, ph: 7.9, co2: 1.8, secchi: 3, light: 0, gaspAcc: 0, days: 0, hour: 12, kills: 0 },
};

function stepFire(f, dt, env) {
  const m = f.wet;
  const lhv = LHV * (1 - m) - 2.44e6 * m;                 // J/kg: the water in the wood is boiled off first
  const eta = clamp(0.95 - 0.6 * m, 0.4, 0.95);           // how completely the gases burn
  const draft = clamp(0.6 + 0.4 * sat((15 - env.T) / 30), 0.6, 1);       // a warm chimney draws less air
  let q = f.fuel > EMBERS && !f.out ? f.qmax * draft * (1 - Math.exp(-f.fuel / 1.2)) * (1 - 0.9 * m) / (1 - 0.9 * 0.16) : 0;      // a bigger load burns bigger, up to the draft; wet wood gives less heat
  let fan = 1;
  if (f.key === 'pit') {
    q *= clamp(1 - (env.rain - 1.5) / 3, 0, 1);           // rain drowns an open fire
    fan = 1 + 0.3 * sat(env.wind / 8);                    // the wind fans it
    if (env.rain > 4.5) { f.doused += dt; if (f.doused > 6) f.out = true; } else f.doused = 0;
  }
  const rate = q > 0 ? q / lhv * fan : 0;                 // kg/s of wood
  f.fuel = Math.max(0, f.fuel - rate * dt * FIRE_SPEED);
  if (f.fuel <= EMBERS) f.out = true;                      // nothing left but embers
  const target = sat(q / (f.qmax * 0.85));
  f.level = target > f.level ? Math.min(target, f.level + dt / (5 * (1 + 3 * m))) : Math.max(target, f.level - dt / 8);     // wet wood takes longer to catch
  f.heat = q; f.burn = rate * 3600; f.eta = eta;
  f.co2 = rate * (1 - m) * CO2_PER_KG * 3600;             // kg/h
  f.h2o = rate * ((1 - m) * H2O_PER_KG + m) * 3600;
  f.o2 = rate * (1 - m) * O2_PER_KG * 3600;
  f.co = q > 0 ? 60 + 9000 * (1 - eta) * (1 - eta) + 1500 * sat(1 - target / 0.3) : 0;      // ppm in the flue gas: clean flames, then a smouldering fire
  f.smoke = q > 0 ? sat(0.2 + 2.2 * (1 - eta) + 0.6 * sat(1 - target / 0.35)) : 0;
}

function stepRoom(dt, env) {
  const r = S.room, f = S.fire.hearth;
  const ua = ROOM.UA * (1 + 2 * sat((env.T - 12) / 8));  // the windows stand open in mild weather
  const qIn = f.heat * (1 - ROOM.spill) + 260 * env.sun + 120;
  r.T = clamp(r.T + (qIn - ua * (r.T - env.T)) / ROOM.C * dt * FIRE_SPEED, env.T - 1, 38);
  // carbon dioxide: the share of the flue gas that spills into the room, diluted by the air the chimney draws in
  r.co2 = damp(r.co2, 420 + f.co2 * 1e6 * ROOM.spill / (ROOM.V * ROOM.ACH) / 44.01, 0.25, dt);      // ppm: the flue gas that spills into the room, diluted by the air the chimney draws in
  // water vapour: the fire adds a little; cold air holds less, so a cold room is damp
  r.ah = damp(r.ah, 6.2 + f.h2o * 1e6 * ROOM.spill / (ROOM.V * ROOM.ACH) / 1000, 0.2, dt);
  r.rh = clamp(r.ah / (7.5 * ES(r.T)), 0.1, 1);
  const a = Math.log(r.rh) + 17.625 * r.T / (243.04 + r.T);
  r.dew = 243.04 * a / (17.625 - a);
  r.glass = env.T + 2.5 + 0.12 * Math.max(0, r.T - env.T);     // the inside of a pane
  r.cond = sat((r.dew - r.glass) / 3);                          // the room's moisture condenses on the cold glass
}

function stepCauldron(dt, env) {
  const s = S.stove, q = S.fire.stove.heat * 0.8 - CAULDRON.ua * (s.T - env.T);
  if (s.T >= 100 && q > 0) { s.T = 100; s.boil = damp(s.boil, sat(q / 2500), 0.5, dt); s.evap = q / 2.26e6; }     // boiling: the heat goes into steam
  else { s.T = clamp(s.T + q / (CAULDRON.kg * CAULDRON.cp) * dt * FIRE_SPEED, env.T - 3, 100); s.boil = damp(s.boil, 0, 0.4, dt); s.evap = 0; }
  s.steam = sat((s.T - 50) / 45) * (0.3 + 0.7 * s.boil);
}

function stepLake(dt, env) {
  const L = S.lake, days = clamp(env.clock, 0.5, 2) * dt / 24;      // lake time: at least half a game hour a second
  const T = env.waterT, ice = env.ice, frozen = ice > 4, fT = TH(T), fTa = TH(T, 1.04);
  L.days += days; L.hour = (L.hour + days * 24) % 24;               // the lake keeps its own clock: its days pass even when the sun stands still
  // --- snow on the ice, the hole, the swept disc
  const H = 300 / 3600;                                             // the weather's clock: one hour in 12 s
  if (frozen) {
    L.snowIce = clamp(L.snowIce + (1.1 * env.snowfall - (T > 0 ? 0.3 * env.T + 0.02 * env.rain * env.T : 0)) * H * dt - 0.004 * Math.max(0, env.wind - 4) * L.snowIce / 10 * dt, 0, 40);
    L.swept = Math.max(0, L.swept - 0.0025 * env.snowfall * dt);
    if (T < 0) L.hole = Math.max(0, L.hole - (0.0012 + 0.00042 * -T) * dt);       // the hole skins over again: about five minutes at -6 C
  } else { L.snowIce = Math.max(0, L.snowIce - 2 * dt); L.swept = 0; L.hole = 0; }
  // --- light: the day's mean at the surface, less what the ice and the snow let through
  const decl = 23.44 * Math.sin(2 * Math.PI * (env.day - 81) / 365) * Math.PI / 180, lat = 47 * Math.PI / 180;
  const noon = Math.max(0, Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl));
  const dayLen = Math.acos(clamp(-Math.tan(lat) * Math.tan(decl), -1, 1)) / Math.PI;
  const I0 = 400 * (1 - 0.75 * env.cloud) * 0.6 * noon * dayLen;     // µmol photons / m2 / s
  const iceM = ice / 100, snowM = L.snowIce / 100;
  const Ts = (1 - 0.85 * sat(snowM / 0.02)) * Math.exp(-18 * snowM), Tb = 0.9 * Math.exp(-1.8 * iceM);
  const f = SWEEP_FRAC * L.swept;
  const I = I0 * (frozen ? (1 - f) * Ts + f * Tb : 1);
  L.light = I;
  // --- phosphorus (µg/L): what comes in, what the mud lets go of when the water above it has no oxygen, what the food web gives back
  const sed = L.o2 < 2 ? (L.o2 < 0.5 ? 3 : 0.6 * (2 - L.o2)) : 0.8;
  const runoff = 0.012 * env.rain, leaves = 0.12 * env.leafFall, exc = 1.2e-3 * L.fish;
  // --- algae (µg/L of chlorophyll): light, temperature and phosphorus; 1 µg of chlorophyll is about 50 µg of carbon and 1.2 µg of phosphorus
  const chlC = 50 * L.chl;
  const grow = 2.2 * fTa * (I / (I + 3)) * (L.po4 / (L.po4 + 1)) * L.chl;      // half the top speed at 3 µmol of light and 1 µg/L of phosphorus: below those the algae starve
  const resp = 0.02 * fT * L.chl, sink = 0.05 * L.chl;
  const graze = 0.7 * TH(T, 2.5) * (chlC / (chlC + 150)) * L.zoo;   // µg C/L a day eaten by the zooplankton (they are sluggish in cold water)
  L.chl = clamp(L.chl + (grow - resp - sink - 0.6 * graze / 50) * days, 0.05, 400);
  const pBack = 0.5 * 1.2 * (resp + 0.6 * graze / 50);               // half of what the algae respire and of what the grazers leave returns to the water
  L.po4 = clamp(L.po4 + (sed + runoff + leaves + exc + pBack - grow * 1.2 - 0.02 * L.po4) * days, 0, 200);
  // --- zooplankton (µg C/L) and fish (kg/ha)
  const pred = 0.25 * fT * L.fish / 150 * (L.zoo / (L.zoo + 100)) * L.zoo;
  L.zoo = clamp(L.zoo + (0.6 * graze - 0.04 * fT * L.zoo - pred) * days, 1, 2000);
  const kill = L.o2 < 3 ? 0.04 * (3 - L.o2) : 0;                      // a day: fish die without oxygen
  const dead = kill * L.fish * days;
  const wander = L.fish < 150 ? 0.12 * (150 - L.fish) / 150 : 0;     // a few fish find their way back from the stream
  L.fish = clamp(L.fish + (3e-3 * pred + wander - 4e-4 * L.fish) * days - dead, 0, 600);
  if (dead > 0) L.kills += dead;
  // --- oxygen (mg/L): photosynthesis gives it (only while the lake's own sun is up), respiration takes it, the air gives or takes the rest
  const bact = (0.09 + 0.03 * L.doc) * fT;                            // mg C/L a day: the mud's own demand plus the dissolved organic matter
  const photo = grow * 50 * 1e-3, rAlg = resp * 50 * 1e-3, rZoo = 0.04 * fT * L.zoo * 1e-3, rFish = 3.7e-4 * fT * L.fish / 150;
  const cResp = bact + rAlg + rZoo + rFish;
  const kGas = frozen ? 0.6 * L.hole : 0.06 * Math.pow(Math.max(env.wind, 0.3), 1.7);      // m a day (Wanninkhof); under ice only through the hole
  const gas = kGas / DEPTH * (o2Sat(T) - L.o2);
  const sunF = Math.max(0, 1 + 2 * Math.cos(2 * Math.PI * (L.hour - 12.5) / 24)) / 1.218;      // 0 at night, 2.6 at noon, 1 on average over the day
  L.dO2 = (photo * sunF - cResp) * 2.67 + gas;
  L.o2 = clamp(L.o2 + L.dO2 * days, 0, 24);
  // --- carbon: the litter the bacteria rot, and the inorganic carbon the pH follows
  L.doc = clamp(L.doc + (0.02 * env.leafFall + 0.012 * fT + (sink * 50 + 0.15 * graze + 0.2 * pred + dead * 0.02) * 1e-3 - 0.03 * fT * L.doc) * days, 0.2, 20);
  const cb = carbonate(L.dic, L.alk);
  const kC = kGas * (1 + Math.min(20, Math.pow(10, cb.ph - 8)));     // the carbonate reaction speeds the exchange of CO2 up at a high pH
  L.dic = clamp(L.dic + (cResp - photo * sunF + kC / DEPTH * (0.016 - cb.co2 / 44.01) * 12.011) * days, 6, 40);      // the air holds 0.016 mmol/L of CO2
  L.alk = clamp(L.alk - 0.0002 * env.rain * days, 0.6, 3);            // rain dilutes the hardness a little
  const c2 = carbonate(L.dic, L.alk);
  L.ph = c2.ph; L.co2 = c2.co2;
  L.secchi = 4.5 / (1 + 0.08 * L.chl);                              // m: how far you can see into the water
  // --- fish in trouble come to the surface and gulp
  if (L.o2 < 3 && L.fish > 5 && (!frozen || L.hole > 0.3)) {
    L.gaspAcc += 0.5 * (3 - L.o2) * dt;
    while (L.gaspAcc >= 1) { L.gaspAcc -= 1; events.emit('splash', { x: -4 + 8 * rnd(), y: 0.02, z: 27 + 9 * rnd(), v: 0.22 }); }
  }
}

/** What the weather and the calendar say, in the form the three models above read it. */
export function envOf(c) {
  return {
    T: c.T, wind: G.wind ? G.wind.U10 : c.wind, rain: c.rain, snowfall: c.snowfall, sun: c.sun, cloud: c.cloud, rh: c.rh,
    ice: c.ice, waterT: c.waterT, day: c.day, hour: c.hour, clock: c.sweep ? 999 : c.clock, jump: !!(c.jump || c.sweep),
    leafFall: sat((c.drop - 0.02) / 0.1) * (c.drop < 0.98 ? 1 : 0.2) * (c.growth > 0.5 ? 1 : 0),
    woodpile: c.woodpile, fireWanted: c.fireWanted(), pitWanted: c.pitWanted(),
  };
}

export const science = {
  S, HOLE,
  say(msg) { if (msg) { S.log.unshift(msg); if (S.log.length > 6) S.log.length = 6; } return msg; },

  /** Start again from the season's own state (a jump of the date, the first frame). */
  settle(env) {
    const L = S.lake, frozen = env.ice > 4;
    const light = (f, kg) => { f.fuel = kg; f.out = kg <= 0; f.wet = 0.16; f.level = kg > 0 ? 1 : 0; f.heat = 0; f.doused = 0; f.smoke = kg > 0 ? 0.3 : 0; };
    light(S.fire.hearth, env.fireWanted ? 6.4 : 0); light(S.fire.pit, env.pitWanted ? 4.8 : 0); light(S.fire.stove, env.T < 5 ? 3.2 : 0);
    S.wood = clamp(env.woodpile, 0.04, 1) * WOOD_MAX; S.woodWet = 0.16;
    S.room.T = env.fireWanted ? 21 : env.T + 4 + 3 * env.sun; S.room.co2 = 420; S.room.ah = 6.2;
    S.stove.T = env.T < 5 ? 14 : env.T; S.stove.boil = 0; S.stove.steam = 0;
    const since = env.day >= 330 ? env.day - 330 : env.day + 35;                 // days since the lake froze
    L.o2 = frozen ? clamp(13.2 - 0.07 * since, 3, 13.2) : o2Sat(env.waterT) * 0.96;
    L.chl = frozen ? 3 : 3 + 3 * sat((env.waterT - 8) / 10);
    L.zoo = frozen ? 120 : 180 + 80 * sat((env.waterT - 8) / 10);
    L.po4 = frozen ? 12 : 4; L.fish = 150; L.doc = frozen ? 1.5 : 1.6;             // the phosphorus the autumn turnover left in the water
    L.dic = 18.5; L.alk = 1.5; L.snowIce = frozen ? 8 : 0; L.hole = 0; L.swept = 0; L.dO2 = 0; L.days = 0; L.hour = env.hour; L.kills = 0;
    const cb = carbonate(L.dic, L.alk); L.ph = cb.ph; L.co2 = cb.co2; L.secchi = 4.5 / (1 + 0.08 * L.chl);
  },

  update(dt, env) {
    if (!(dt > 0)) return;
    S.time += dt;
    if (env.jump) { this.settle(env); return; }
    // the pile: rain and snow wet it, dry air dries it
    const wetT = clamp(0.15 + 0.012 * env.rain + 0.004 * env.snowfall, 0.15, 0.5);
    S.woodWet = damp(S.woodWet, wetT, wetT > S.woodWet ? 0.05 : 0.01, dt);
    for (const k in S.fire) stepFire(S.fire[k], dt, env);
    stepRoom(dt, env); stepCauldron(dt, env); stepLake(dt, env);
  },

  /** Something the visitor does. Returns a sentence for the notebook and the toast. */
  act(name) {
    const L = S.lake, c = G.climate;
    if (name === 'hearth' || name === 'pit' || name === 'stove') {
      const f = S.fire[name];
      if (S.wood < LOG_KG) return this.say('The woodpile is empty.');
      if (f.fuel > 9) return this.say('The ' + LABEL[name] + ' is full.');
      f.wet = (f.wet * f.fuel + S.woodWet * LOG_KG) / (f.fuel + LOG_KG);
      f.fuel += LOG_KG; f.out = false; f.doused = 0; S.wood -= LOG_KG;
      return this.say(f.level > 0.4 ? 'A log goes on the ' + LABEL[name] + '.' : 'A log goes on the ' + LABEL[name] + '. It will take a minute to catch.');
    }
    if (name === 'hole') {
      if (!c || c.ice < 6) return this.say('The ice is too thin to cut a hole in.');
      L.hole = 1;
      return this.say('An air hole is cut in the ice. In this cold it will skin over again.');
    }
    if (name === 'sweep') {
      if (!c || c.ice < 5) return this.say('There is no ice to sweep.');
      if (L.snowIce < 0.5) return this.say('There is no snow on the ice.');
      L.swept = 1;
      return this.say('The snow is swept off a wide disc of ice. Light reaches the water again.');
    }
    if (name === 'skim') {
      if (c && c.ice > 4) return this.say('The lake is frozen: there is nothing to skim.');
      if (L.chl < 8) return this.say('The water is clear enough: nothing worth skimming.');
      const taken = L.chl * 0.55; L.chl -= taken; L.po4 += taken * 1.2 * 0.25; L.zoo *= 0.9;
      return this.say('Algae are skimmed off the surface and the water clears.');
    }
    return '';
  },

  lakeVerdict() {
    const L = S.lake, frozen = G.climate && G.climate.ice > 4;
    if (L.o2 < 2) return { level: 'bad', text: 'The lake is suffocating: the oxygen is nearly gone and the fish are dying.' };
    if (L.o2 < 4) return { level: 'bad', text: frozen ? 'The oxygen is low under the ice. Cut an air hole now.' : 'The oxygen is low. If the water is green, skim the algae.' };
    if (frozen && L.o2 < 8 && L.hole < 0.3) return { level: 'warn', text: 'The oxygen is falling under the ice. An air hole would stop it.' };
    if (frozen && L.o2 < 8 && L.swept < 0.3 && L.snowIce > 2) return { level: 'warn', text: 'The oxygen is low and the snow keeps the light out. Sweep the ice.' };
    if (!frozen && L.chl > 20) return { level: 'warn', text: 'An algae bloom is building. Skim it before the nights turn the water sour.' };
    return { level: 'ok', text: frozen ? 'The lake is holding on under the ice.' : 'The lake is healthy.' };
  },
  fireVerdict() {
    const f = S.fire.hearth, r = S.room;
    if (f.out || f.fuel < 0.05) return { level: r.T < 14 ? 'bad' : 'warn', text: r.T < 14 ? 'The hearth is out and the cabin is cold. Put a log on.' : 'The hearth is out. The cabin will cool.' };
    if (r.T > 27) return { level: 'warn', text: 'The cabin is too hot: let the fire burn down.' };
    if (f.fuel < 1.2) return { level: 'warn', text: 'The hearth is burning low.' };
    return { level: 'ok', text: 'The hearth is burning and the cabin is warm.' };
  },
};
G.science = science;
register('science', async () => { /* the first settle comes from climate.init() */ });

// Automated check: the chemistry, the heat balance and the lake's year.
G.tests.science = () => {
  const out = { ok: true, problems: [] };
  const bad = (m) => { out.ok = false; out.problems.push(m); };
  // stoichiometry: one kilogram of dry wood needs 1.184 kg of oxygen and gives 1.628 kg of CO2 and 0.555 kg of water
  if (Math.abs(O2_PER_KG - 1.184) > 0.002 || Math.abs(CO2_PER_KG - 1.628) > 0.002 || Math.abs(H2O_PER_KG - 0.555) > 0.002) bad('the combustion stoichiometry is off');
  const cb = carbonate(18.5, 1.5);
  if (Math.abs(cb.ph - 7.9) > 0.1) bad('carbonate equilibrium: pH ' + cb.ph.toFixed(2) + ' for DIC 18.5 and alkalinity 1.5');
  const run = (env, seconds, each) => { for (let i = 0; i < seconds * 30; i++) { if (each) each(i / 30); science.update(1 / 30, env); } };
  const winter = { T: -6, wind: 2.2, rain: 0, snowfall: 0, sun: 0.1, cloud: 0.3, rh: 0.6, ice: 20, waterT: 0.5, day: 355, hour: 17.2, clock: 0.5, jump: false, leafFall: 0, woodpile: 0.8, fireWanted: true, pitWanted: false };
  // the hearth: a full load holds the cabin near 21 C for a quarter of an hour, then the fire dies and the room cools
  science.settle(winter);
  let tMin = 99, tMax = -99;
  run(winter, 900, (t) => { if (t > 30 && t < 420) { tMin = Math.min(tMin, S.room.T); tMax = Math.max(tMax, S.room.T); } });
  out.hearth = { roomAfter10min: +S.room.T.toFixed(1), fuelLeft: +S.fire.hearth.fuel.toFixed(2), out: S.fire.hearth.out, heatKW: +(S.fire.hearth.heat / 1000).toFixed(2), co2kgH: +S.fire.hearth.co2.toFixed(2), coPpm: Math.round(S.fire.hearth.co) };
  if (S.room.T > 14) bad('the cabin should be cold ten minutes after the fire went out, it is ' + S.room.T.toFixed(1));
  if (!S.fire.hearth.out) bad('the hearth should have burnt out');
  if (tMin < 17 || tMax > 24) bad('with a full load the room should stay between 17 and 24 C for seven minutes, it went from ' + tMin.toFixed(1) + ' to ' + tMax.toFixed(1));
  // a log on a dead fire brings it back
  const before = S.wood; const msg = science.act('hearth');
  if (!(S.wood < before && !S.fire.hearth.out && msg)) bad('adding a log did not work: ' + msg);
  run(winter, 60);
  if (!(S.fire.hearth.heat > 1500 && S.fire.hearth.level > 0.3)) bad('the new log did not catch');
  // wet wood gives less heat and dirtier smoke
  const dry = S.fire.hearth.heat; S.fire.hearth.wet = 0.45; run(winter, 20); const wetHeat = S.fire.hearth.heat;
  out.wetWood = { dryKW: +(dry / 1000).toFixed(2), wetKW: +(wetHeat / 1000).toFixed(2), wetCoPpm: Math.round(S.fire.hearth.co) };
  if (!(wetHeat < 0.8 * dry)) bad('wet wood should give less heat');
  // the lake in winter: left alone it loses oxygen; with a hole it holds
  const lake = (env, seconds, each) => { for (let i = 0; i < seconds * 30; i++) { if (each) each(i / 30); stepLake(1 / 30, env); } };
  science.settle(winter);
  const o2Start = S.lake.o2;
  lake(winter, 1800);
  out.winterAlone = { o2Start: +o2Start.toFixed(2), o2After30min: +S.lake.o2.toFixed(2), perDay: +S.lake.dO2.toFixed(3), fish: Math.round(S.lake.fish), pH: +S.lake.ph.toFixed(2) };
  if (!(S.lake.o2 < o2Start - 2)) bad('the lake should lose oxygen under the ice');
  science.settle(winter); S.lake.hole = 1;
  lake(winter, 1800, () => { if (S.lake.hole < 0.2) S.lake.hole = 1; });            // the hole is kept open
  out.winterHole = { o2After30min: +S.lake.o2.toFixed(2), fish: Math.round(S.lake.fish), pH: +S.lake.ph.toFixed(2) };
  if (!(S.lake.o2 > 8)) bad('with an air hole the lake should keep its oxygen, it has ' + S.lake.o2.toFixed(2));
  // the hole and the snow swept off the ice together: light gets in, the algae grow and the oxygen climbs back
  science.settle(winter); S.lake.hole = 1; S.lake.swept = 1;
  lake(winter, 1800, () => { if (S.lake.hole < 0.2) S.lake.hole = 1; });
  out.winterCared = { o2After30min: +S.lake.o2.toFixed(2), chl: +S.lake.chl.toFixed(1), fish: Math.round(S.lake.fish), pH: +S.lake.ph.toFixed(2) };
  if (!(S.lake.o2 > 10)) bad('with an air hole and swept ice the lake should recover, it has ' + S.lake.o2.toFixed(2));
  // the lake in summer: oxygenated, a little alkaline, clear enough to see a few metres down
  const summer = { ...winter, T: 22, wind: 2.2, sun: 0.8, cloud: 0.12, ice: 0, waterT: 20, day: 200, hour: 14, leafFall: 0 };
  science.settle(summer);
  lake(summer, 2400);
  out.summer = { o2: +S.lake.o2.toFixed(2), sat: +o2Sat(20).toFixed(2), chl: +S.lake.chl.toFixed(1), zoo: Math.round(S.lake.zoo), fish: Math.round(S.lake.fish), po4: +S.lake.po4.toFixed(2), pH: +S.lake.ph.toFixed(2), secchi: +S.lake.secchi.toFixed(1), doc: +S.lake.doc.toFixed(2) };
  if (!(S.lake.o2 > 6 && S.lake.o2 < 13)) bad('summer oxygen out of range: ' + S.lake.o2.toFixed(2));
  if (!(S.lake.ph > 7.2 && S.lake.ph < 9.0)) bad('summer pH out of range: ' + S.lake.ph.toFixed(2));
  if (!(S.lake.chl > 1 && S.lake.chl < 25)) bad('summer algae out of range: ' + S.lake.chl.toFixed(1));
  for (const k of ['o2', 'dic', 'po4', 'chl', 'zoo', 'fish', 'doc', 'ph', 'co2', 'secchi']) if (!Number.isFinite(S.lake[k])) bad('lake ' + k + ' is not finite');
  for (const k of ['T', 'co2', 'rh', 'dew']) if (!Number.isFinite(S.room[k])) bad('room ' + k + ' is not finite');
  return out;
};
