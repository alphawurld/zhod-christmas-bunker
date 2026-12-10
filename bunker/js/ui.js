// ui.js — the interface: the intro screen, the header, the conditions panel, the camera panel, the bottom dock,
// the clip-mode overlays, the recording frame and the help dialog.
//
// Rules this module keeps:
//   * Every call into another system (cameras, audio, neon) is guarded: those modules are written by others and
//     may not exist yet, so the UI must never throw.
//   * Text that changes (clock, conditions, notes) is refreshed at most ten times a second; the camera
//     overlays (caption, blackout, title card, year label) are refreshed every frame.
//   * The controls are real <button> and <input type="range"> elements with accessible labels.
import { G, Q } from './globals.js';
import { register } from './registry.js';
import { snowFraction } from './weather.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const el = {};                       // cached DOM nodes

// The recording frames: a mask over the view, the canvas keeps rendering full size behind it.
const FRAMES = [
  { id: 'full', label: 'Full', ar: 0 },
  { id: '9:16', label: '9:16', ar: 9 / 16 },
  { id: '4:5', label: '4:5', ar: 4 / 5 },
  { id: '16:9', label: '16:9', ar: 16 / 9 },
];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The first day of each month, counted the way climate.js counts them (day 0 = 1 January).
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const WX_NAME = { clear: 'Clear', cloudy: 'Cloudy', fog: 'Fog', light: 'Light', heavy: 'Heavy', storm: 'Storm' };
// A fallback shot list, used only if cameras.js cannot be read at all.
const FALLBACK_SHOTS = [
  ['lake', 'Across the lake'], ['water', 'Waterline'], ['dock', 'The dock'], ['porch', 'Porch'],
  ['window', 'Through the glass'], ['pines', 'From the shore'], ['chimney', 'Chimney'], ['laundry', 'Laundry line'],
  ['firepit', 'Fire pit'], ['canoe', 'The canoe'], ['hearth', 'By the fire'], ['meadow', 'In the meadow'],
  ['gusts', 'Gusts on the hills'], ['aerial', 'Aerial'], ['macro', 'Leaf macro'], ['feeder', 'Bird feeder'],
  ['snowman', 'Snowman'],
];

export const ui = {
  ready: false, entered: false, hidden: false,
  frame: 0, sound: false, clock: false,
  acc: 0, condOpen: false, dockOpen: true, nbOpen: false,
  last: {}, noteSig: '', nbLogSig: '', neon: '',
};

// ---- the other systems (all optional) ----------------------------------------------------------------------
let CAMNS = null;      // the cameras.js module namespace
let SHOTS = null;      // the shot table
let AUDIO = null;      // the audio.js module namespace

function cam() { return (CAMNS && CAMNS.cameras) || G.cameras || null; }
function camCall(name) { const c = cam(); return c && typeof c[name] === 'function' ? c[name].bind(c) : null; }

// ---- small helpers -----------------------------------------------------------------------------------------
function setText(node, value) { if (node && node.textContent !== value) node.textContent = value; }
function setHTML(node, value) { if (node && node.innerHTML !== value) node.innerHTML = value; }

// Day 0 is 1 January, so the calendar date is day + 1 days after 1 January.
function dateOf(day) {
  const d = new Date(2021, 0, 1 + Math.floor(day));
  return { month: MONTH_NAMES[d.getMonth()], dom: d.getDate() };
}
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateLabel(day, short) {
  const d = dateOf(day);
  return d.dom + ' ' + (short ? MONTH_ABBR[MONTH_NAMES.indexOf(d.month)] : d.month);
}
function timeLabel(hour) {
  let h = Math.floor(hour), m = Math.round((hour - h) * 60);
  if (m >= 60) { m -= 60; h += 1; }
  if (h > 24) h = 24;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}
// The temperature-aware weather name, the same rule climate.js uses (the snow fraction follows the wet-bulb temperature).
function wxLabel(key, T, wind, rh) {
  const sf = snowFraction(T, rh === undefined ? 0.7 : rh);
  const type = sf > 0.85 ? 'snow' : sf > 0.15 ? 'sleet' : 'rain';
  if (key === 'light') return type === 'snow' ? 'Snow' : type === 'sleet' ? 'Sleet' : 'Rain';
  if (key === 'heavy') return type === 'snow' ? (wind > 7 ? 'Blizzard' : 'Heavy snow') : type === 'sleet' ? 'Blizzard' : 'Downpour';
  if (key === 'storm') return T > 6 ? 'Thunderstorm' : 'Blizzard';
  return WX_NAME[key] || key;
}
function titleCase(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

// A software renderer (SwiftShader, llvmpipe) cannot afford a real backdrop blur over a canvas that
// repaints every frame, so the frosted panels fall back to a plain translucent card there.
function detectSoftwareRenderer() {
  try {
    const r = G.renderer;
    const gl = r && r.getContext ? r.getContext() : null;
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (gl.getParameter(gl.RENDERER) || ''));
    return /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i.test(name);
  } catch (err) { return false; }
}
function applyRenderQuality() {
  if (G.params.get('soft') === '1' || detectSoftwareRenderer()) document.body.classList.add('soft');
}

// ---- the toast --------------------------------------------------------------------------------------------
let toastTimer = 0;
function toast(msg) {
  if (!el.toast || !msg) return;
  el.toast.textContent = msg;
  el.toast.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('on'), 2600);
}

// ---- the loading bar ---------------------------------------------------------------------------------------
// The bar is static HTML and is driven by the stub in index.html (window.__progress), so it moves from the first frame and
// does not depend on this module, which is the last one to load. Only the body classes are set here.
if (typeof window !== 'undefined') {
  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('no-ui', !!(Q.capture || !Q.ui));
    if (Q.phone) document.body.classList.add('phone');
  }
}

// ---- building the DOM --------------------------------------------------------------------------------------
function buildMonths() {
  if (!el.months) return;
  let html = '';
  for (let i = 0; i < 12; i++) {
    const left = (MONTH_START[i] / 365) * 100;
    html += '<span style="left:' + left.toFixed(2) + '%">' + MONTH_SHORT[i] + '</span>';
  }
  el.months.innerHTML = html;
}

function buildShots() {
  if (!el.shotList) return;
  let rows = [];
  if (SHOTS && Object.keys(SHOTS).length) {
    for (const key in SHOTS) rows.push([key, (SHOTS[key] && SHOTS[key].label) || titleCase(key)]);
  } else rows = FALLBACK_SHOTS;
  let html = '';
  for (const [key, label] of rows) {
    html += '<button class="shot" type="button" data-shot="' + key + '" aria-label="Camera shot: ' + label + '">' + label + '</button>';
  }
  el.shotList.innerHTML = html;
}

function refreshShots() {
  if (!el.shotList) return;
  const avail = camCall('shotAvailable');
  const playing = cam() && cam().shot;
  const buttons = el.shotList.querySelectorAll('.shot');
  for (const b of buttons) {
    const name = b.getAttribute('data-shot');
    let ok = true;
    if (avail) { try { ok = avail(name) !== false; } catch (e) { ok = true; } }
    b.disabled = !ok;
    b.setAttribute('aria-current', playing === name ? 'true' : 'false');
  }
}

// ---- wiring -------------------------------------------------------------------------------------------------
function wire() {
  // intro
  el.enterSound.addEventListener('click', () => { enableSound(true).then(() => enter()); });
  el.enterQuiet.addEventListener('click', () => { enter(); });

  // header tools
  el.btnCond.addEventListener('click', () => {
    ui.condOpen = !ui.condOpen;
    document.body.classList.toggle('cond-open', ui.condOpen);
    el.btnCond.setAttribute('aria-expanded', ui.condOpen ? 'true' : 'false');
  });
  el.btnNb.addEventListener('click', () => { setNotebook(!ui.nbOpen); });
  el.btnSound.addEventListener('click', () => {
    enableSound(!ui.sound);
  });
  // the notebook's buttons: something the visitor does to a fire or to the lake (science.js answers with a sentence)
  const onAct = (e) => {
    const b = e.target.closest('.nb-act');
    if (!b || b.disabled) return;
    const sc = G.science;
    if (!sc) { toast('The notebook is not ready yet'); return; }
    const msg = sc.act(b.getAttribute('data-act'));
    if (msg) toast(msg);
    updateNotebook();
  };
  el.nbFireActs.addEventListener('click', onAct);
  el.nbLakeActs.addEventListener('click', onAct);
  el.btnFrame.addEventListener('click', cycleFrame);
  el.btnHide.addEventListener('click', toggleUI);
  el.btnHelp.addEventListener('click', () => setHelp(true));
  el.helpClose.addEventListener('click', () => setHelp(false));
  el.helpOverlay.addEventListener('click', (e) => { if (e.target === el.helpOverlay) setHelp(false); });

  // the dock handle collapses the sheet on a phone; the dock's own button does the same on a wide screen
  el.dockToggle.addEventListener('click', () => setDock(!ui.dockOpen));
  if (el.dockMin) el.dockMin.addEventListener('click', () => setDock(!ui.dockOpen));
  // every panel folds down to its title bar
  for (const b of document.querySelectorAll('.p-min')) b.addEventListener('click', () => setMin(b.closest('.panel'), b));

  // camera shots
  el.shotList.addEventListener('click', (e) => {
    const b = e.target.closest('.shot');
    if (!b || b.disabled) return;
    const name = b.getAttribute('data-shot');
    const start = camCall('startShot');
    if (!start) { toast('The camera shots are not ready yet'); return; }
    let ok = false;
    try { ok = start(name) !== false; } catch (err) { ok = false; }
    if (!ok) toast('That shot does not make sense right now');
  });

  // season chips
  el.seasonChips.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const c = G.climate;
    if (!c) return;
    if (b.hasAttribute('data-today')) {
      if (typeof c.setToday === 'function') c.setToday();
    } else {
      const s = b.getAttribute('data-season');
      if (typeof c.setSeason === 'function') c.setSeason(s);
    }
    updateText();
  });

  // weather chips
  el.wxChips.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const c = G.climate;
    if (!c) return;
    const w = b.getAttribute('data-wx');
    if (typeof c.setWeather === 'function') c.setWeather(w);
    // the label depends on the temperature, so read it straight away
    try { if (typeof c.compute === 'function') c.compute(0); } catch (err) { /* ignore */ }
    updateText();
  });

  // actions
  el.actions.addEventListener('click', (e) => {
    const b = e.target.closest('.act');
    if (!b) return;
    const act = b.getAttribute('data-act');
    if (act === 'tour') runAction('startTour', 'Guided tour', 'The guided tour is not ready yet');
    else if (act === 'clip') runAction('startClip', 'Clip mode', 'Clip mode is not ready yet');
    else if (act === 'year') runAction('startYear', 'Year in 60 seconds', 'The year sweep is not ready yet');
    else if (act === 'clock') toggleClock();
    else if (act === 'walk') {
      const start = camCall('startWalk');
      if (!start) { toast('Walking is not ready yet'); return; }
      let ok = false;
      try { ok = start() !== false; } catch (err) { ok = false; }
      toast(ok ? 'Walk inside — WASD or the arrow keys, Esc to stop' : 'Walking is not available right now');
    } else if (act === 'neon') cycleNeon();
  });

  // sliders
  el.daySlider.addEventListener('input', () => {
    const c = G.climate; if (!c) return;
    if (typeof c.setDay === 'function') c.setDay(parseFloat(el.daySlider.value));
  });
  el.hourSlider.addEventListener('input', () => {
    const c = G.climate; if (!c) return;
    if (typeof c.setHour === 'function') c.setHour(parseFloat(el.hourSlider.value));
  });
  el.dtSlider.addEventListener('input', () => {
    const c = G.climate; if (!c) return;
    c.dT = parseFloat(el.dtSlider.value);
  });

  // keys
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') {
      setHelp(false);
      const stop = camCall('stop');
      if (stop) { try { stop(); } catch (err) { /* ignore */ } }
    } else if (e.key === 'h' || e.key === 'H') {
      toggleUI();
    } else if (e.key === 'n' || e.key === 'N') {
      setNotebook(!ui.nbOpen);
    }
  });

  // double tap on a phone toggles the interface
  const canvas = $('view');
  if (canvas) {
    let last = 0, lx = 0, ly = 0;
    canvas.addEventListener('pointerup', (e) => {
      const now = (window.performance && performance.now()) || Date.now();
      if (now - last < 340 && Math.abs(e.clientX - lx) < 36 && Math.abs(e.clientY - ly) < 36) { toggleUI(); last = 0; }
      else { last = now; lx = e.clientX; ly = e.clientY; }
    });
  }

  window.addEventListener('resize', () => { layoutFrame(); measureDock(); });
  measureDock();
}

function runAction(method, okMsg, failMsg) {
  const fn = camCall(method);
  if (!fn) { toast(failMsg); return; }
  let ok = false;
  try { ok = fn() !== false; } catch (err) { ok = false; }
  toast(ok ? okMsg : failMsg);
}

function toggleClock() {
  const fn = camCall('setClock');
  if (fn) {
    ui.clock = !ui.clock;
    try { fn(ui.clock); } catch (err) { /* ignore */ }
  } else {
    const c = G.climate;
    if (!c) return;
    ui.clock = !ui.clock;
    c.clock = ui.clock ? 0.5 : 0;      // 0.5 game hours a second
  }
  if (el.actClock) {
    el.actClock.setAttribute('aria-pressed', ui.clock ? 'true' : 'false');
    el.actClock.textContent = ui.clock ? 'Stop the clock' : 'Run the clock';
  }
}

function cycleNeon() {
  const n = G.neon;
  if (!n || typeof n.cycle !== 'function') { toast('The neon is not ready yet'); return; }
  let res = null;
  try { res = n.cycle(); } catch (err) { toast('The neon is not ready yet'); return; }
  let name = '';
  if (typeof res === 'string') name = res;
  else if (res && typeof res === 'object') name = res.name || res.label || res.palette || '';
  ui.neon = name;
  setText(el.neonName, name ? name : 'changed');
  toast(name ? 'Neon: ' + name : 'Neon changed');
}

function cycleFrame() {
  ui.frame = (ui.frame + 1) % FRAMES.length;
  const f = FRAMES[ui.frame];
  el.btnFrame.setAttribute('aria-pressed', ui.frame === 0 ? 'false' : 'true');
  el.btnFrame.setAttribute('aria-label', 'Recording frame: ' + f.label.toLowerCase());
  el.btnFrame.title = 'Recording frame: ' + f.label;
  const ft = el.btnFrame.querySelector('.fr-txt');
  if (ft) ft.textContent = f.label;
  layoutFrame();
  toast('Frame: ' + f.label);
}

function layoutFrame() {
  if (!el.frameMask) return;
  const f = FRAMES[ui.frame];
  if (!f.ar) {
    el.frameMask.classList.remove('on');
    el.frameBadge.classList.remove('on');
    return;
  }
  const vw = window.innerWidth, vh = window.innerHeight;
  let w = vw, h = vw / f.ar;
  if (h > vh) { h = vh; w = vh * f.ar; }
  el.frameHole.style.width = Math.round(w) + 'px';
  el.frameHole.style.height = Math.round(h) + 'px';
  el.frameMask.classList.add('on');
  el.frameBadge.classList.add('on');
  setText(el.frameBadge, 'Frame ' + f.label);
}

// The dock is measured so the side panels always have room above it.
function measureDock() {
  const d = document.querySelector('.dock');
  if (!d) return;
  const h = window.innerWidth > 820 ? Math.ceil(d.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty('--dock-h', h + 'px');
}

// Fold a panel down to its title bar, or back.
function setMin(panel, btn) {
  if (!panel) return;
  const min = panel.classList.toggle('min');
  btn.setAttribute('aria-expanded', min ? 'false' : 'true');
  const t = (min ? 'Show ' : 'Minimise ') + (btn.getAttribute('data-name') || 'the panel');
  btn.setAttribute('aria-label', t); btn.title = t;
}
// The dock: the whole sheet on a phone, the controls at the bottom on a wide screen. Folded, it is the sheet's handle or a small button.
function setDock(open) {
  ui.dockOpen = !!open;
  document.body.classList.toggle('dock-collapsed', !ui.dockOpen);
  for (const b of [el.dockToggle, el.dockMin]) if (b) b.setAttribute('aria-expanded', ui.dockOpen ? 'true' : 'false');
  if (el.dockMin) { const t = ui.dockOpen ? 'Minimise the controls' : 'Show the controls'; el.dockMin.setAttribute('aria-label', t); el.dockMin.title = t; }
  measureDock();
}

// ---- the notebook: the fires, the cabin and the lake, live, with the things the visitor can do about them --------------
function setNotebook(open) {
  ui.nbOpen = !!open;
  if (el.nbPanel) el.nbPanel.hidden = !ui.nbOpen;
  if (el.btnNb) el.btnNb.setAttribute('aria-pressed', ui.nbOpen ? 'true' : 'false');
  if (ui.nbOpen) updateNotebook();
}
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
function fireRow(f, extra) {
  if (f.out) return 'Out<small>' + (f.fuel > 0.02 ? 'only embers left' : 'no wood') + (extra || '') + '</small>';
  return (f.heat / 1000).toFixed(1) + ' kW<small>' + f1(f.fuel) + ' kg of wood' + (f.wet > 0.25 ? ', wet' : '') + (extra || '') + '</small>';
}
function setLevel(node, v) { if (node && node.getAttribute('data-level') !== v) node.setAttribute('data-level', v); }
function setDisabled(node, off, why) { if (!node) return; if (node.disabled !== off) node.disabled = off; if (node.title !== why) node.title = why; }
function updateNotebook() {
  const sc = G.science;
  if (!ui.nbOpen || !sc || !el.nbPanel) return;
  const S = sc.S, c = G.climate, L = S.lake, frozen = c.ice > 4;
  setText(el.nbClock, 'lake day ' + (Math.floor(L.days) + 1));
  const fv = sc.fireVerdict(), lv = sc.lakeVerdict();
  setText(el.nbFire, fv.text); setLevel(el.nbFire, fv.level);
  setHTML(el.nbHearth, fireRow(S.fire.hearth));
  setHTML(el.nbPit, fireRow(S.fire.pit, c.rain > 1.5 ? ', rained on' : ''));
  const st = S.stove;
  setHTML(el.nbStove, fireRow(S.fire.stove, st.T > 50 ? ' · water ' + Math.round(st.T) + ' °C' + (st.boil > 0.5 ? ', boiling' : '') : ''));
  const r = S.room;
  setHTML(el.nbRoom, f1(r.T) + ' °C<small>' + Math.round(r.rh * 100) + ' % humidity · CO₂ ' + Math.round(r.co2) + ' ppm</small>');
  setHTML(el.nbWood, Math.round(S.wood) + ' kg<small>' + Math.round(S.woodWet * 100) + ' % moisture</small>');
  // the lake
  const trend = L.dO2 < -0.03 ? 'falling ' : L.dO2 > 0.03 ? 'rising ' : 'steady ';
  setHTML(el.nbO2, f1(L.o2) + ' mg/L<small>' + trend + Math.abs(L.dO2).toFixed(2) + ' a day</small>');
  setHTML(el.nbPh, L.ph.toFixed(2) + '<small>' + (L.ph < 6.8 ? 'acidic' : L.ph > 8.3 ? 'alkaline' : 'neutral') + '</small>');
  setHTML(el.nbChl, f1(L.chl) + ' µg/L<small>you can see ' + f1(L.secchi) + ' m down</small>');
  setHTML(el.nbFood, Math.round(L.zoo) + ' µg/L<small>fish ' + Math.round(L.fish) + ' kg/ha</small>');
  setHTML(el.nbIce, frozen
    ? Math.round(c.ice) + ' cm of ice<small>' + Math.round(L.snowIce) + ' cm of snow' + (L.hole > 0.3 ? ', hole open' : ', no hole') + (L.swept > 0.3 ? ', swept' : '') + '</small>'
    : 'Open water<small>' + Math.round(c.waterT) + ' °C</small>');
  setText(el.nbLake, lv.text); setLevel(el.nbLake, lv.level);
  // what can be done right now
  const noWood = S.wood < 1.6;
  setDisabled(el.nbActHearth, noWood || S.fire.hearth.fuel > 9, noWood ? 'The woodpile is empty' : S.fire.hearth.fuel > 9 ? 'The hearth is full' : 'Put a log on the hearth');
  setDisabled(el.nbActPit, noWood || S.fire.pit.fuel > 9, noWood ? 'The woodpile is empty' : S.fire.pit.fuel > 9 ? 'The fire pit is full' : 'Put a log on the fire pit');
  setDisabled(el.nbActStove, noWood || S.fire.stove.fuel > 9, noWood ? 'The woodpile is empty' : S.fire.stove.fuel > 9 ? 'The stove is full' : 'Put a log on the bath stove');
  setDisabled(el.nbActHole, !(frozen && c.ice >= 6), !frozen ? 'The lake is not frozen' : c.ice < 6 ? 'The ice is too thin to cut' : 'Cut an air hole in the ice');
  setDisabled(el.nbActSweep, !(frozen && c.ice >= 5 && L.snowIce >= 0.5), !frozen ? 'The lake is not frozen' : L.snowIce < 0.5 ? 'There is no snow on the ice' : 'Sweep the snow off a wide disc of ice');
  setDisabled(el.nbActSkim, frozen || L.chl < 8, frozen ? 'The lake is frozen' : L.chl < 8 ? 'The water is clear enough' : 'Skim the algae off the surface');
  // the journal
  const sig = S.log.join('|');
  if (sig !== ui.nbLogSig && el.nbLog) {
    ui.nbLogSig = sig;
    el.nbLog.textContent = '';
    if (!S.log.length) { const li = document.createElement('li'); li.className = 'nb-empty'; li.textContent = 'Nothing yet. Put a log on a fire, or look after the lake.'; el.nbLog.appendChild(li); }
    for (const m of S.log) { const li = document.createElement('li'); li.textContent = m; el.nbLog.appendChild(li); }
  }
}

function toggleUI() {
  ui.hidden = !ui.hidden;
  document.body.classList.toggle('ui-hidden', ui.hidden);
  el.btnHide.setAttribute('aria-label', ui.hidden ? 'Show the interface' : 'Hide the interface');
}

function setHelp(open) {
  if (!el.helpOverlay) return;
  el.helpOverlay.hidden = !open;
  if (open) el.helpClose.focus();
}

async function enableSound(on) {
  try {
    if (!AUDIO) AUDIO = await import('./audio.js');
    const a = AUDIO && AUDIO.audio;
    if (!a) return false;
    if (on && typeof a.start === 'function') {
      const p = a.start();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    if (typeof a.setEnabled === 'function') a.setEnabled(!!on);
    ui.sound = !!on;
    el.btnSound.setAttribute('aria-pressed', ui.sound ? 'true' : 'false');
    el.btnSound.setAttribute('aria-label', ui.sound ? 'Sound on' : 'Sound off');
    return true;
  } catch (err) {
    return false;
  }
}

function enter() {
  ui.entered = true;
  document.body.classList.add('entered');
  if (el.enterSound) el.enterSound.disabled = true;
  if (el.enterQuiet) el.enterQuiet.disabled = true;
}

// ---- the per-frame overlays ---------------------------------------------------------------------------------
function updateOverlays() {
  const c = cam();
  const tc = c && typeof c.titleCard === 'number' ? clamp(c.titleCard, 0, 1) : 0;
  const cap = c && typeof c.caption === 'string' ? c.caption : '';
  const bl = c && typeof c.blackout === 'number' ? clamp(c.blackout, 0, 1) : 0;
  const yl = c && typeof c.yearLabel === 'string' ? c.yearLabel : '';
  if (el.titleCard) {
    el.titleCard.style.opacity = tc.toFixed(3);
    el.titleCard.style.visibility = tc > 0.002 ? 'visible' : 'hidden';
  }
  if (el.caption) {
    if (el.caption.textContent !== cap) el.caption.textContent = cap;
    el.caption.style.opacity = cap ? '1' : '0';
  }
  if (el.yearLabel) {
    if (el.yearLabel.textContent !== yl) el.yearLabel.textContent = yl;
    el.yearLabel.style.opacity = yl ? '1' : '0';
  }
  if (el.blackout) el.blackout.style.opacity = bl.toFixed(3);
  const mode = c && typeof c.mode === 'string' ? c.mode : '';
  const bugOn = (mode === 'clip' || mode === 'year' || tc > 0.01 || cap) ? 0.85 : 0;
  if (el.bug) el.bug.style.opacity = String(bugOn);
}

// ---- the text, at most ten times a second ---------------------------------------------------------------------
function updateText() {
  const c = G.climate;
  if (!c) return;

  // season accent
  const season = c.season || (c.seasonOf ? c.seasonOf(c.day) : 'winter');
  if (ui.last.season !== season) {
    ui.last.season = season;
    document.body.setAttribute('data-season', season);
  }

  // header: 21 December · 17:12 · Winter (the month is shortened on a phone)
  const short = window.innerWidth <= 820;
  const head = dateLabel(c.day, short) + ' · ' + timeLabel(c.hour) + ' · ' + titleCase(season);
  setText(el.hdrDate, head);

  // season chips
  const chips = el.seasonChips ? el.seasonChips.querySelectorAll('.chip') : [];
  for (const b of chips) {
    const s = b.getAttribute('data-season');
    const on = s ? (s === season) : false;
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
  }

  // weather chips: the names follow the temperature
  const T = c.T, wind = c.wind || 0;
  const wxChips = el.wxChips ? el.wxChips.querySelectorAll('.chip') : [];
  for (const b of wxChips) {
    const k = b.getAttribute('data-wx');
    const label = (k === c.wx) ? (c.label || wxLabel(k, T, wind, c.rh)) : wxLabel(k, T, wind, c.rh);
    setText(b, label);
    const on = k === c.wx;
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
  }
  setText(el.condLabel, c.label || '');

  // sliders
  const day = Math.round(c.day);
  if (ui.last.day !== day) {
    ui.last.day = day;
    if (el.daySlider && document.activeElement !== el.daySlider) el.daySlider.value = String(day);
    setText(el.dayVal, dateLabel(day, window.innerWidth <= 820));
    if (el.daySlider) el.daySlider.setAttribute('aria-valuetext', dateLabel(day));
  }
  const hour = Math.round(c.hour * 100) / 100;
  if (ui.last.hour !== hour) {
    ui.last.hour = hour;
    if (el.hourSlider && document.activeElement !== el.hourSlider) el.hourSlider.value = String(hour);
    setText(el.hourVal, timeLabel(c.hour));
  }
  const dT = Math.round(c.dT * 10) / 10;
  if (ui.last.dT !== dT) {
    ui.last.dT = dT;
    if (el.dtSlider && document.activeElement !== el.dtSlider) el.dtSlider.value = String(dT);
    setText(el.dtVal, (dT > 0 ? '+' : '') + dT.toFixed(1) + ' °C');
  }

  // the conditions panel
  setHTML(el.cAir, Math.round(c.T) + ' °C<small>feels like ' + Math.round(c.feels) + ' °C</small>');
  let precip = 'None';
  const rate = c.R !== undefined ? c.R : c.precip;
  if (rate > 0.05) {
    const mm = c.precipType === 'snow' ? c.snowfall : c.rain;
    const w = G.weather, tr = w && w.trend > 0.03 ? ', picking up' : w && w.trend < -0.03 ? ', easing off' : '';
    precip = (c.precipType === 'snow' ? 'Snow' : c.precipType === 'sleet' ? 'Sleet' : 'Rain') + '<small>' + mm.toFixed(1) + ' mm/h' + tr + '</small>';
  }
  setHTML(el.cPrecip, precip);
  const mean = (G.wind ? G.wind.U10 : c.wind) * 3.6;
  const raw = G.wind && typeof G.wind.gustNow === 'number' ? G.wind.gustNow * 3.6 : mean;
  const gust = Math.max(raw, mean);            // a lull must not read lower than the mean wind
  setHTML(el.cWind, Math.round(mean) + ' km/h<small>gusting ' + Math.round(gust) + ' km/h</small>');
  setHTML(el.cHum, Math.round((c.rh || 0) * 100) + ' %');
  setHTML(el.cSnow, Math.round(c.snow) + ' cm');
  setHTML(el.cIce, c.ice > 4 ? Math.round(c.ice) + ' cm<small>solid ice</small>' : (c.ice > 0.3 ? Math.round(c.ice) + ' cm<small>breaking up</small>' : 'Open water'));
  const sc = G.science;
  if (sc) {
    const S = sc.S, f = S.fire.hearth;
    setHTML(el.cIndoor, Math.round(S.room.T) + ' °C<small>' + Math.round(S.room.rh * 100) + ' % humidity</small>');
    setHTML(el.cFire, f.out ? 'Out<small>the hearth has burnt down</small>' : 'Lit<small>' + (f.heat / 1000).toFixed(1) + ' kW · ' + f1(f.fuel) + ' kg of wood</small>');
  } else {
    setHTML(el.cIndoor, Math.round(c.indoor) + ' °C<small>' + (c.heating > 0.5 ? 'heating on' : 'heating off') + '</small>');
    setHTML(el.cFire, c.fire > 0.5 ? 'Lit<small>the hearth is burning</small>' : 'Out<small>too warm for the fire</small>');
  }
  updateNotebook();

  // the notes cards
  const notes = typeof c.notes === 'function' ? c.notes() : [];
  const sig = notes.map((n) => n.title + '|' + n.text).join('~');
  if (sig !== ui.noteSig) {
    ui.noteSig = sig;
    if (!notes.length) {
      el.notes.innerHTML = '<div class="notes-empty">Nothing unusual right now. Watch the weather change: snow builds up, the lake freezes, the leaves turn.</div>';
    } else {
      let html = '';
      for (const n of notes.slice(0, 3)) html += '<div class="note"><h4>' + n.title + '</h4><p>' + n.text + '</p></div>';
      el.notes.innerHTML = html;
    }
  }

  // the camera mode readout and the shot availability
  const mode = cam() && typeof cam().mode === 'string' ? cam().mode : 'orbit';
  setText(el.camMode, mode === 'orbit' ? 'free' : mode);
  refreshShots();
}

// ---- the frame loop -----------------------------------------------------------------------------------------
function markReady() {
  if (ui.ready) return;
  if (typeof window === 'undefined' || !window.__ready) return;
  ui.ready = true;
  if (el.enterSound) el.enterSound.disabled = false;
  if (el.enterQuiet) el.enterQuiet.disabled = false;
}

export function update(dt) {
  markReady();
  updateOverlays();                      // every frame
  ui.acc += dt;
  if (ui.acc >= 0.1) { ui.acc = 0; updateText(); }   // at most ten times a second
}

// ---- registration -------------------------------------------------------------------------------------------
register('ui', async (progress) => {
  progress(0.1, 'Lighting the interface');
  el.hdrDate = $('hdrDate'); el.camMode = $('camMode'); el.condLabel = $('condLabel');
  el.cAir = $('cAir'); el.cPrecip = $('cPrecip'); el.cWind = $('cWind'); el.cHum = $('cHum');
  el.cSnow = $('cSnow'); el.cIce = $('cIce'); el.cIndoor = $('cIndoor'); el.cFire = $('cFire');
  el.notes = $('notes'); el.shotList = $('shotList'); el.months = $('months');
  el.seasonChips = $('seasonChips'); el.wxChips = $('wxChips'); el.actions = document.querySelector('.actions');
  el.daySlider = $('daySlider'); el.hourSlider = $('hourSlider'); el.dtSlider = $('dtSlider');
  el.dayVal = $('dayVal'); el.hourVal = $('hourVal'); el.dtVal = $('dtVal');
  el.btnCond = $('btnCond'); el.btnSound = $('btnSound'); el.btnFrame = $('btnFrame'); el.btnNb = $('btnNb'); el.dockMin = $('dockMin');
  el.nbPanel = $('nbPanel'); el.nbClock = $('nbClock'); el.nbFire = $('nbFire'); el.nbLake = $('nbLake'); el.nbLog = $('nbLog');
  el.nbHearth = $('nbHearth'); el.nbPit = $('nbPit'); el.nbStove = $('nbStove'); el.nbRoom = $('nbRoom'); el.nbWood = $('nbWood');
  el.nbO2 = $('nbO2'); el.nbPh = $('nbPh'); el.nbChl = $('nbChl'); el.nbFood = $('nbFood'); el.nbIce = $('nbIce');
  el.nbFireActs = $('nbFireActs'); el.nbLakeActs = $('nbLakeActs');
  el.nbActHearth = document.querySelector('.nb-act[data-act="hearth"]'); el.nbActPit = document.querySelector('.nb-act[data-act="pit"]'); el.nbActStove = document.querySelector('.nb-act[data-act="stove"]');
  el.nbActHole = document.querySelector('.nb-act[data-act="hole"]'); el.nbActSweep = document.querySelector('.nb-act[data-act="sweep"]'); el.nbActSkim = document.querySelector('.nb-act[data-act="skim"]');
  el.helpBuild = $('helpBuild');
  el.btnHide = $('btnHide'); el.btnHelp = $('btnHelp');
  el.enterSound = $('enterSound'); el.enterQuiet = $('enterQuiet');
  el.helpOverlay = $('helpOverlay'); el.helpClose = $('helpClose');
  el.dockToggle = $('dockToggle'); el.toast = $('toast'); el.neonName = $('neonName');
  el.actClock = document.querySelector('.act[data-act="clock"]');
  el.titleCard = $('titleCard'); el.caption = $('caption'); el.yearLabel = $('yearLabel');
  el.blackout = $('blackout'); el.bug = $('bug');
  el.frameMask = $('frameMask'); el.frameHole = $('frameHole'); el.frameBadge = $('frameBadge');

  // cameras.js is written by another system; read it without assuming it is complete.
  try {
    CAMNS = await import('./cameras.js');
    SHOTS = CAMNS.SHOTS || null;
  } catch (err) { SHOTS = null; }

  applyRenderQuality();
  buildMonths();
  buildShots();
  wire();
  layoutFrame();

  // the sliders start where the world starts
  const c = G.climate;
  if (c) {
    if (el.daySlider) el.daySlider.value = String(Math.round(c.day));
    if (el.hourSlider) el.hourSlider.value = String(Math.round(c.hour * 100) / 100);
    if (el.dtSlider) el.dtSlider.value = String(c.dT);
  }
  setText(el.helpBuild, 'Build ' + (G.build || 'unknown'));
  if (el.hdrDate) el.hdrDate.title = 'Build ' + (G.build || 'unknown');
  // the notebook starts closed: the screen is the visitor's. The book button or N opens it.
  setNotebook(false);
  updateText();

  // the automated check from the contract (run with --eval "window.__tests.ui()")
  G.tests.ui = () => {
    const rows = ['cAir', 'cPrecip', 'cWind', 'cHum', 'cSnow', 'cIce', 'cIndoor', 'cFire']
      .filter((id) => el[id] && el[id].textContent.trim().length > 0).length;
    const shots = el.shotList ? el.shotList.querySelectorAll('.shot').length : 0;
    const wxChips = el.wxChips ? el.wxChips.querySelectorAll('.chip').length : 0;
    const seasonChips = el.seasonChips ? el.seasonChips.querySelectorAll('.chip').length : 0;
    const notes = el.notes ? el.notes.querySelectorAll('.note').length : 0;
    const noScroll = document.documentElement.scrollWidth <= window.innerWidth;
    const labels = ['daySlider', 'hourSlider', 'dtSlider'].every((id) => !!el[id] && !!el[id].getAttribute('aria-label'));
    const buttons = document.querySelectorAll('button').length;
    const nbRows = ['nbHearth', 'nbPit', 'nbStove', 'nbRoom', 'nbWood', 'nbO2', 'nbPh', 'nbChl', 'nbFood', 'nbIce'].filter((id) => el[id] && el[id].textContent.trim().length > 0).length;
    const nbActs = document.querySelectorAll('.nb-act').length;
    const science = !!G.science;
    const minBtns = document.querySelectorAll('.p-min').length + (el.dockMin ? 1 : 0);      // the camera list, the conditions, the notebook, the dock
    return { ok: !!(shots >= 17 && wxChips === 6 && seasonChips === 5 && rows === 8 && notes <= 3 && noScroll && labels && nbRows === 10 && nbActs === 6 && science && minBtns === 4), shots, wxChips, seasonChips, rows, notes, noScroll, labels, buttons, nbRows, nbActs, science, minBtns, build: G.build || null };
  };

  G.add((dt, t) => update(dt, t));
  // the world may become ready before the first frame is stepped (capture mode has no loop)
  markReady();
  if (!ui.ready) { const t = setInterval(markReady, 250); setTimeout(() => clearInterval(t), 600000); }
  progress(0.99, 'Interface ready');
  if (typeof window !== 'undefined') { window.__ui = ui; ui.setNotebook = setNotebook; }
});
