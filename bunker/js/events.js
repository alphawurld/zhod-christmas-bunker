// events.js — a tiny event bus so systems can react to each other without importing each other.
//   'chime'    { tube, v, x, y, z }        a wind-chime tube struck another (the audio rings only on real collisions)
//   'step'     { surface, run }            a footstep: surface = 'boards' | 'snow' | 'grass' | 'stone' | 'water' | 'gravel'
//   'creak'    { what, v }                 what = 'rocker' | 'swing' | 'door' | 'stair'
//   'door'     { id, open }                a door started to open / close
//   'thunder'  { dist }                    thunder arrived (delayed by distance / 343 m/s); climate.js also calls G.onThunder(dist)
//   'bird'     { species, x, y, z }        a bird called: 'goose' | 'mallard' | 'loon' | 'gull' | 'chickadee' | 'cardinal' | 'owl'
//   'splash'   { x, y, z, v }              a splash (shore spray, a bird landing, the canoe)
//   'drip'     { x, y, z, v }              a water drop was released at this point (laundry, eave, icicle, leaf): particles.js makes it fall
//   'dripHit'  { x, y, z, surface }        the drop landed
//   'leaf'     { x, y, z }                 a leaf landed
const map = new Map();
export const events = {
  on(type, fn) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
    return () => { const l = map.get(type); const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
  },
  emit(type, data) { const l = map.get(type); if (l) for (let i = 0; i < l.length; i++) l[i](data); },
};
