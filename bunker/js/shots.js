// shots.js — the cinematic shots as data (pure, no three.js): each is a slow dolly from -> to, looking from lookFrom -> lookTo,
// with its own lens (vertical fov in degrees) and a 12-16 s duration. 'skim' keeps the lens just above the water, 'dof' turns on depth of field.
export const SHOTS = {
  lake:    { label: 'Across the lake', fov: 30, dur: 14, from: [-16, 1.5, 68], to: [14, 1.9, 61], lookFrom: [-1, 6.2, 2], lookTo: [1, 6.6, 2] },
  water:   { label: 'Waterline', fov: 42, dur: 13, from: [-9, 0.3, 47], to: [7, 0.3, 44], lookFrom: [-2, 4.6, 4], lookTo: [1, 5.0, 4], skim: true },
  dock:    { label: 'The dock', fov: 38, dur: 13, from: [7.5, 1.9, 27.5], to: [4.2, 1.6, 31], lookFrom: [0.5, 0.9, 33], lookTo: [0, 1.2, 36] },
  porch:   { label: 'Porch', fov: 40, dur: 14, from: [-5.6, 3.4, 13.9], to: [-3.0, 3.7, 12.9], lookFrom: [2.0, 5.2, 6.5], lookTo: [2.2, 5.4, 6.5] },      // from the west side of the steps: the outdoor tree no longer stands in the way
  window:  { label: 'Through the glass', fov: 40, dur: 13, from: [3.4, 4.5, 11.6], to: [-0.6, 4.6, 11.0], lookFrom: [-2.5, 4.5, 2.5], lookTo: [-3.5, 4.4, 2.0] },
  pines:   { label: 'From the shore', fov: 32, dur: 14, from: [41, 2.6, 47], to: [36, 3.0, 43], lookFrom: [0, 6, 4], lookTo: [-1, 6.5, 2] },
  chimney: { label: 'Chimney', fov: 30, dur: 13, from: [-24, 9.5, 15], to: [-21, 11, 11], lookFrom: [-7.8, 14.2, 2.5], lookTo: [-7.8, 15.2, 2.5] },
  laundry: { label: 'Laundry line', fov: 38, dur: 13, from: [22.8, 4.1, 17.2], to: [20.6, 3.9, 15.6], lookFrom: [17.5, 3.6, 11.75], lookTo: [17.5, 3.6, 11.75] },
  firepit: { label: 'Fire pit', fov: 36, dur: 14, from: [-13.6, 3.15, 21.2], to: [-12.6, 3.2, 20.4], lookFrom: [-9.4, 2.75, 17.2], lookTo: [-9.4, 2.9, 17.2] },
  canoe:   { label: 'The canoe', fov: 36, dur: 13, from: [5.2, 1.25, 34.0], to: [3.6, 1.05, 37.2], lookFrom: [0.9, 0.35, 36.2], lookTo: [0.9, 0.35, 36.2] },
  hearth:  { label: 'By the fire', fov: 44, dur: 14, from: [-1.2, 4.75, 4.4], to: [-2.4, 4.65, 3.6], lookFrom: [-6.4, 4.1, 2.5], lookTo: [-6.4, 4.3, 2.6] },
  meadow:  { label: 'In the meadow', fov: 40, dur: 14, from: [-43.8, 4.5, 11.8], to: [-47.8, 5.3, 6.8], lookFrom: [-77.9, 7.0, -8.4], lookTo: [-80.9, 7.2, -11.4] },   // 16 m on from the old start: the forest edge behind it threw its shadow over the whole foreground at 10:00
  gusts:   { label: 'Gusts on the hills', fov: 26, dur: 14, from: [34, 9, 58], to: [26, 10, 54], lookFrom: [-8, 15, -60], lookTo: [-12, 17, -60] },
  aerial:  { label: 'Aerial', fov: 40, dur: 15, from: [52, 44, 78], to: [38, 50, 66], lookFrom: [0, 3, 16], lookTo: [-2, 3, 12] },
  macro:   { label: 'Leaf macro', fov: 17, dur: 14, from: [-3.25, 3.52, 12.15], to: [-3.05, 3.56, 12.0], lookFrom: [-2.62, 3.50, 11.62], lookTo: [-2.55, 3.48, 11.55], dof: true },
  feeder:  { label: 'Bird feeder', fov: 30, dur: 13, from: [13.6, 4.3, 19.2], to: [12.8, 4.2, 18.2], lookFrom: [11.2, 3.9, 15.2], lookTo: [11.2, 3.95, 15.2] },
  snowman: { label: 'Snowman', fov: 34, dur: 13, from: [-2.6, 3.3, 19.6], to: [-3.8, 3.4, 18.8], lookFrom: [-6.2, 3.3, 15.6], lookTo: [-6.2, 3.4, 15.6] },
};
export const TOUR = ['lake', 'macro', 'water', 'canoe', 'porch', 'window', 'hearth', 'feeder', 'snowman', 'meadow', 'dock', 'pines', 'gusts', 'chimney', 'laundry', 'firepit', 'aerial'];
