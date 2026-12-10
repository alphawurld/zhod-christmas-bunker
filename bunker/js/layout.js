// layout.js — the cabin's plan in one place. Shared by the exterior shell, the interior, the props, the Christmas decorations,
// the lights and the walking collisions, so everything agrees on where things are.
// Axes: +x east, +y up, +z south (toward the lake). Units: metres.
export const FLOOR = 3.2;            // cabin and porch floor height
export const GROUND = 2.2;           // ground height of the clearing
export const HX = 7.0, HZ = 5.5;     // outer half extents of the log walls
export const WALL_T = 0.30;          // log wall thickness
export const LOG_D = 0.30;           // log diameter (18 courses from floor to eaves)
export const EAVE = FLOOR + 5.4;     // 8.6
export const PITCH = 40 * Math.PI / 180;
export const RIDGE = EAVE + HX * Math.tan(PITCH);   // 14.47: the ridge runs north-south, so the gable faces the lake
export const LOFT = FLOOR + 2.9;     // loft floor level (6.1)
export const LOFT_T = 0.25;          // loft floor thickness (underside at 5.85: 2.65 m clear below)
export const GABLE_GLASS_X = 4.2;    // the glass A-frame spans x in [-4.2, 4.2] on the front wall (z = +HZ); the outer bays are log
export const GABLE_POSTS = [-4.2, -1.4, 1.4, 4.2];   // timber posts of the glass wall
export const COLLAR_TIE_Y = 10.9;    // collar tie height in the gable; the king post runs from here to the ridge

// Roof: the outer (slate) surface passes through the ridge line (x = 0, y = RIDGE) and falls at PITCH to both sides. The deck's bare
// underside is ROOF.thick lower (measured vertically); rafters and purlins hang up to ROOF.frame below it.
export const ROOF = { over: 0.5, rake: 0.55, thick: 0.30, frame: 0.20 };
export const roofUnderY = (x) => RIDGE - ROOF.thick - Math.abs(x) * Math.tan(PITCH);

// Porch and deck (floor at FLOOR).
export const DECK = { y: FLOOR, frontZ: 9.0, eastX: 10.2, westX: -7.6, northZ: -5.5 };
export const DECKS = [                 // walkable deck areas [x0, z0, x1, z1] at FLOOR: the front deck, then the east deck
  [-7.6, 5.5, 10.2, 9.0],
  [7.0, -5.5, 10.2, 5.5],
];
// Deck railing: the cap board's top is RAIL.h above the deck floor. Each run is [x0, z0, x1, z1] along the deck edge.
export const RAIL = { h: 1.0 };
export const RAILS = [
  [-7.6, 9.0, -2.0, 9.0], [2.0, 9.0, 10.2, 9.0],     // front, either side of the steps
  [-7.6, 5.5, -7.6, 9.0], [-7.0, 5.5, -7.6, 5.5],     // the short west return
  [10.2, -5.5, 10.2, 9.0], [7.0, -5.5, 10.2, -5.5],   // east side, and the north end of the east deck
];
export const STEPS = { x0: -2.0, x1: 2.0, z0: 9.0, z1: 10.6, risers: 5 };          // 5 risers of 0.2 m down to the lawn
export const LEANTO = { wallY: 6.5, edgeY: 5.6, x0: 7.0, x1: 10.7, z0: -1.0, z1: 9.3 };   // roof over the east porch
export const CHIMNEY = { x0: -8.2, x1: -7.0, z0: 1.5, z1: 4.1, top: 12.6 };         // river-stone stack outside the west wall
// The fireplace (the stone is built by cabin.js; the mantel and its things by interior.js; the fire by fire.js).
//   breast:  x from -6.7 (the wall's inner face) to -6.0 (the room face), z 1.5..4.1 up to FLOOR + 2.3; above that it tapers to z 2.1..3.5 and rises to the roof underside.
//   firebox: opening z 2.2..3.4 (openW 1.2, centred on zc = 2.8), from the hearth top (FLOOR + 0.35) up openH = 0.9; the cavity is the
//            0.7 m between the breast and the log wall, lined with sooty stone (the fireback stands at x = -6.66).
//   hearth:  raised slab 0.35 high, x -6.0..-5.4 (hearthD 0.6), z 1.3..4.3.
//   mantel:  a log shelf at y = FLOOR + 1.5, z 1.3..4.3, reaching x = -5.72.
//   fire:    logs, flames and coals are centred on (fireX, FLOOR + 0.35, zc).
export const FIREPLACE = { x: -6.7, depth: 0.7, z0: 1.5, z1: 4.1, zc: 2.8, openW: 1.2, openH: 0.9, hearthH: 0.35, hearthD: 0.6, fireX: -6.42 };

// Front wall (z = +HZ): the sliding glass door is the only way in from the front deck.
export const SLIDER = { x0: -1.4, x1: 1.4, h: 2.4 };         // sliding glass door in the centre bay: the east leaf rolls behind the west leaf
// The side door: the wooden door (with the wreath) in the east wall of the bathroom, opening onto the east deck beside the hot tub.
//   z0..z1: the opening along the wall; h: its height (the head sits under the seventh log course, so no slit opens above it);
//   jamb: the lining of the opening; face: x of the leaf's outer face (1 cm proud of the logs); the leaf swings out over the deck.
export const SIDE_DOOR = { z0: -2.6, z1: -1.7, h: 2.10, jamb: 0.03, face: HX + 0.16, open: 1.35 };

// Windows. wall: 'W' (x = -HX) | 'N' (z = -HZ) | 'E' (x = +HX) | 'F' (z = +HZ, log bays only).
// c = centre along the wall (z for W/E, x for N/F), w = width, y0..y1 = absolute sill and head heights.
export const WINDOWS = [
  { id: 'diningW', wall: 'W', c: -2.6, w: 1.6, y0: 4.1, y1: 5.6 },
  { id: 'diningN', wall: 'N', c: -4.6, w: 1.6, y0: 4.1, y1: 5.6 },
  { id: 'kitchenN', wall: 'N', c: 0.4, w: 1.4, y0: 4.25, y1: 5.45 },
  { id: 'bathN', wall: 'N', c: 5.0, w: 0.9, y0: 4.7, y1: 5.6, frosted: true },
  { id: 'bathE', wall: 'E', c: -3.9, w: 1.0, y0: 4.6, y1: 5.6, frosted: true },      // above the toilet (the side door took the old place)
  { id: 'frontW', wall: 'F', c: -5.6, w: 1.2, y0: 4.1, y1: 5.6 },
  { id: 'bedW1', wall: 'W', c: -3.7, w: 1.2, y0: 7.05, y1: 8.2 },
  { id: 'bedW2', wall: 'W', c: -1.3, w: 1.2, y0: 7.05, y1: 8.2 },
  { id: 'bedN', wall: 'N', c: -4.2, w: 1.4, y0: 7.05, y1: 8.2 },
  { id: 'landingN', wall: 'N', c: 0, w: 1.8, y0: 7.0, y1: 8.5 },
  { id: 'bunkN', wall: 'N', c: 3.2, w: 1.4, y0: 7.05, y1: 8.2 },
  { id: 'nookE', wall: 'E', c: -2.9, w: 1.6, y0: 7.05, y1: 8.2 },
];
export const DOOR_H = 2.03, DOOR_W = 0.9;

// Interior partitions: axis-aligned boxes [x0, z0, x1, z1] (thickness 0.18), with door gaps.
export const PARTITIONS = [
  { id: 'bathW', level: 0, x0: 3.2, z0: -5.2, x1: 3.4, z1: 0.4, door: { z0: -0.95, z1: -0.05 } },   // bathroom west wall, door near its south end
  { id: 'bathS', level: 0, x0: 3.2, z0: 0.2, x1: 6.7, z1: 0.4 },                                      // bathroom south wall (behind the top of the stair)
  { id: 'bedE', level: 1, x0: -1.8, z0: -5.2, x1: -1.6, z1: 0.4, door: { z0: -1.3, z1: -0.4 } },      // main bedroom east wall
  { id: 'bunkW', level: 1, x0: 1.6, z0: -5.2, x1: 1.8, z1: 0.4, door: { z0: -1.3, z1: -0.4 } },       // bunk room west wall
];
export const MUD_PARTITION = { x0: 3.5, x1: 5.7, z0: 2.5, z1: 2.7, h: 1.1 };   // half-height log wall between the mudroom and the kitchen

// The stair: along the east wall, rising from the great room to the loft's front edge.
export const STAIR = { x0: 5.8, x1: 6.7, zBottom: 4.3, zTop: 0.4, risers: 16, tread: 0.26 };   // riser 0.181 m
export const BALCONY = { z: 0.4, x0: -6.7, x1: 5.8 };                                        // loft edge railing (gap at the stair top)

// Rooms: x0..x1, z0..z1, level 0 = ground floor, 1 = loft.
export const ROOMS = {
  great:   { x0: -6.7, x1: 3.4, z0: 0.4, z1: 5.2, level: 0 },
  mud:     { x0: 3.4, x1: 6.7, z0: 2.7, z1: 5.2, level: 0 },
  dining:  { x0: -6.7, x1: -2.4, z0: -5.2, z1: 0.4, level: 0 },
  kitchen: { x0: -2.4, x1: 3.2, z0: -5.2, z1: 0.4, level: 0 },
  bath:    { x0: 3.4, x1: 6.7, z0: -5.2, z1: 0.2, level: 0 },
  bedroom: { x0: -6.7, x1: -1.8, z0: -5.2, z1: 0.4, level: 1 },
  landing: { x0: -1.6, x1: 1.6, z0: -5.2, z1: 0.4, level: 1 },
  bunk:    { x0: 1.8, x1: 4.7, z0: -5.2, z1: 0.4, level: 1 },
  nook:    { x0: 4.7, x1: 6.7, z0: -5.2, z1: 0.4, level: 1 },
};
// The household's day: when each room's lamps are on (hours, 24 h clock).
export const LIGHT_SCHEDULE = {
  great:   [[6.4, 23.7]],
  kitchen: [[6.2, 9.2], [16.8, 21.4]],
  dining:  [[7.0, 8.3], [17.6, 20.8]],
  bath:    [[6.4, 7.3], [21.6, 22.5]],
  bedroom: [[6.3, 6.9], [21.3, 23.2]],
  bunk:    [[19.6, 21.2]],
  nook:    [[19.2, 22.6]],
};
export function roomAt(x, y, z) {
  const level = y > LOFT - 0.6 ? 1 : 0;
  for (const k in ROOMS) { const r = ROOMS[k]; if (r.level === level && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return k; }
  return level === 1 ? 'landing' : 'great';
}

// Is this point inside the cabin (within the log walls, under the roof)? The exposure, the light pool and the sound follow it.
export function isInside(x, y, z) { return Math.abs(x) < HX && Math.abs(z) < HZ && y > FLOOR - 0.3 && y < RIDGE + 0.5; }

// Outdoor features (x, z on the ground unless noted).
export const PROPS = {
  dock: { x: 0.0, z0: 24.2, z1: 38.6, w: 1.8, y: 0.55 },                 // wooden dock from the lawn into the lake
  cleat: { x: 0.75, z: 38.2 },                                              // the canoe's bow line ties here
  canoeLine: 3.2,
  buoys: [[-5.5, 43.5], [5.5, 43.5], [-5.5, 49.5], [5.5, 49.5]],          // red and white swim-area buoys off the dock end
  firePit: { x: -9.4, z: 17.2, r: 0.75 },                                   // on the lawn, west of the path
  clothesline: { a: [14.0, 13.5], b: [21.0, 10.0], h: 2.05 },               // two posts and a line (east lawn)
  flagpole: { x: 7.5, z: 20.5, h: 7.5 },                                    // by the shore
  woodpile: { x0: -7.9, x1: -7.05, z0: -5.0, z1: -1.4, h: 1.3 },            // against the west wall
  choppingBlock: { x: -10.2, z: -3.2 },
  hotTub: { x: 8.8, z: -3.4, r: 1.1 },                                      // on the east deck, north of the lean-to
  birdFeeder: { x: 11.2, z: 15.2, h: 2.0 },                                 // a platform on a post
  sled: { x: 3.4, z: 11.2 },                                                // wooden sled by the steps
  snowman: { x: -6.2, z: 15.6 },
  xmasTreeOutdoor: { x: 4.6, z: 14.2 },
  xmasTreeIndoor: { x: 1.9, z: 4.0 },                                       // by the glass
  heroLeaf: { tree: [-4.9, 12.7], leaf: [-2.62, 3.50, 11.62] },             // a low maple branch by the porch steps (tree: the hero maple of treemap.js)
  lightPosts: [[-7.4, 8.8], [10.0, 8.8]],                                   // tall light posts at the front corners of the deck
  hangingLanterns: [[-2.6, 9.2], [2.6, 9.2]],                               // on iron hooks at the top of the steps
  doorLanterns: [[7.27, -2.95], [7.27, -1.35]],                            // on the east wall, either side of the side door
  bathStove: { x: 9.7, z: -1.75 },                                      // the wood-fired stove with the cauldron, on the east deck in the open air
  path: { z0: 10.6, z1: 24.6 },                                             // stone path from the porch steps to the dock
};
