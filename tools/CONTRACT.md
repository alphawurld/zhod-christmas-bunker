# Zhod Christmas Bunker — module contract

Read this before writing a system. The brief is three files, and it is the spec:

- `/workspace/attachments/eecd44938b1aaaca/1_BASE_PROMPT.md` (17 sections: the world, physics, look, UI, sound, hero assets)
- `/workspace/attachments/b7b5f66a80c28b90/2_ADDON_LOOK_AND_POLISH.md` (how the result is judged)
- `/workspace/attachments/5127a6b578bd82f2/4_ADDON_KNOWN_PITFALLS.md` (mistakes the first build made)

Read the sections your task names, in full. Where the brief gives a number, use it.

## 1. Rules for every module

- three.js r170 from the import map, plain ES modules, no build step. All geometry is built in code (lathe, extrude, tube, lofts through cross-sections, merged rounded shapes, noise displacement). No ready-made models, no AI images, no other 3D, image or audio app.
- Textures: CC0 Poly Haven scans through `textures.material(name, opts)`, or drawn in code with `proc.js`. Never load other image files.
- Physics: wherever something moves or changes, base it on the real rule and write the rule as a comment next to the code. Nothing sways on its own sine wave: everything that moves reads the one shared wind field (`G.wind`).
- Determinism: seeded `rng(seed)` from util.js only. Never Math.random or Date.now inside a simulation.
- Guard every integrator against NaN (check a value before using it, clamp dt). An object that turns NaN disappears.
- Look: stylized realism, like the environment of an animated feature film. Real sizes in metres. Every hard edge bevelled or rounded; taper and irregularity everywhere; real texture. Plain boxes, cylinders and spheres read as toys and are rejected. Render your asset, open the PNG, look at it critically, fix what is weak, repeat.
- Performance: merge static geometry per material (`mergeGeometries` from `three/addons/utils/BufferGeometryUtils.js`) and instance repeated things. The budgets in your task are hard limits. The site must hold 60 fps on integrated graphics, and `?q=low` must run on a phone (use `Q.low` to cut segments, instances and texture sizes).
- Only write the files your task names. If you need a change in a shared file, do not make it: describe it in your report.

## 2. Module pattern

Each system is one file in `/workspace/bunker/js/` that registers its load-time work:

```js
import { G, U, Q } from './globals.js';
import { register } from './registry.js';
export const thing = { /* state */ };
register('thing', async (progress) => {
  progress(0.1, 'Carving the canoe');
  // build geometry, add meshes to G.scene
  G.add((dt, t) => thing.update(dt, t));     // every frame: fn(dt seconds, time seconds)
});
```

`main.js` imports the modules one after another, then runs the registered functions in that order. A module that throws is reported (`window.__failed`) and the rest still load. `?mods=a,b` loads only the named modules, which is how you test yours alone.

Axes: +x east, +y up, +z south (toward the lake). Units: metres. The lake surface is y = 0.

## 3. Shared state

`G` (globals.js): `renderer, scene, camera, time, dt, frame, width, height, inside` (is the camera inside the cabin), `add(fn)`, `onResize` (fn(w, h)), `emitters` (particle emitters you register), `fire` ({ flicker, hearth, pit }), `feeder`, `tests`, `wind, climate, sky, post, terrain, waves`.

`Q`: `low` (phone or ?q=low), `capture` (frames advance only when the test harness steps them), `fixed, ui, tm, phone`.

`U`: the uniform objects every patched material shares (snow, wet, frost, rain, ice, wind, sky, fog...). Read them in shaders; never write them outside the module that owns them (climate.js writes the weather ones, sky.js the light ones, wind.js the wind ones).

### Wind (wind.js) — the one field
- `G.wind.windAt(x, y, z, out)`: mean + gust vector in m/s at a world position (y is world height). Returns `out {x, y, z}`.
- `G.wind.meanAt(h)`, `G.wind.speedAt(x, y, z)`, `G.wind.U10`, `G.wind.angle` (direction the wind blows toward, radians in the x-z plane: (cos, sin)), `G.wind.gustNow`, `G.wind.ustar`, `G.wind.sigmaU`, `G.wind.sigmaV`.
- In shaders: `GLSL_WIND` from glsl.js gives `windAt(vec3)` with the same numbers (same texture, same filter).

### Climate (climate.js) — the physical state
`G.climate` fields: `day, hour, wx, dT, T, feels, snow (cm), wet, ice (cm), waterT, indoor, heating, fire, firePit, icicles, icicleDrip, frost, cond, streaks, hoar, leaf, growth, drop, autumn, blossom, flowers, grassH, litter, woodpile (0..1), smokeRise, smokeSpread, steam, seaSmoke, fireflies, drift, blowing, snowman, sun, snowFrac, rain (mm/h), snowfall, thunder, flash, season, precipType, label, christmas`. Read the file for the rest.

### Sky (sky.js)
`G.sky.elev` (sun elevation, degrees), `G.sky.night` (0..1), `G.sky.sunDir, lightDir, exposure`.

### Waves (waves.js) — one model on the GPU and the CPU
- `G.waves.heightAt(x, z)`: water surface height (m) at x, z now. `G.waves.normalAt(x, z, out)`: unit normal. `G.waves.depthAt(x, z)`: water depth (m, 0 on land). `G.waves.fadeAt(x, z)`: 0 at the shore to 1 in open water. `G.waves.Hs, ampSum, lambdaP`.
- The lake freezes: when `G.climate.ice > 4` the water is solid and the wave amplitude is 0.

### Terrain (heightfield.js, terrain.js)
- `heightAt(x, z)`: the one height function. `groundAt(x, z)`: height including the snow on the ground. `normalAt, slopeAt, lakeDist` (metres from the shore: negative in the water), `clearingDist, meadowMask, lawnMask, forestMask, dirtMask, pathX`.

### Layout (layout.js)
The cabin plan and every outdoor feature position (`PROPS`), room boxes, the light schedule, `isInside`. Use these numbers; do not invent positions.

## 4. Materials

### The weather patch: `surface(material, opts)` (surface.js)
Patches a MeshStandardMaterial or MeshPhysicalMaterial through onBeforeCompile. Every outdoor surface uses it, so snow, rain, frost, aerial perspective and the lake's absorption come for free.
- `snow, wet, frost`: 0..1 response. `indoor: true`: dry copy (no snow, rain or frost, almost no sky light).
- `wind: true`: the vertex hook can read the local wind as `sWN` (vec3).
- `vertexHook`: GLSL that may move `sWP` (vec4 world position) before projection.
- `colorHook`: GLSL that may set `diffuseColor.rgb`, `sBaseRough` and `sBumpW`.
- `fragPars`, `fragEnd`, `vertexPars`, `vertexNoise`: extra GLSL. Give each distinct hook set an `id`.
- `surfaceDepth(material, { wind, vertexHook, vertexPars, id })`: the shadow-pass material with the same vertex motion. Use it as `mesh.customDepthMaterial` for anything that moves, so its shadow moves with it.
- A custom ShaderMaterial gets no patch: include `GLSL_ATMO` (call `applyAtmosphere(col, worldPos, cameraPosition)` at the end) and `GLSL_WIND` yourself.

### Scans: `textures.material(name, opts)`
Sets: `logs, floor, deck, slate, stone, dirt, pebbles, granite, barkFir, barkPine, barkMaple, barkBirch` (diffuse + normal; the first eight also have an ARM map) and `snow` (normal map only). UVs are in metres. Options: `indoor, snow, wet, frost, repeat` (metres per tile), `color, side, normalScale, envMapIntensity` and any MeshStandardMaterial parameter. Use `textures.get(name)` for the raw maps.

### Drawn in code: proc.js
`tileNoise, tileFbm, tileVoronoi, makeCanvas, canvasTexture, heightFieldTextures(size, heightFn, colorFn, opts)` (colour + normal + roughness from one height field), `drawTexture(w, h, drawFn)`, `radialTexture`.

### Lights: `lights.add(c)` (lights.js)
The real point lights are a fixed pool (6, or 4 in low quality) handed each frame to the most important sources. Register a source; do not create PointLights.
`c = { pos: [x, y, z] or Vector3, color: 0xffb070, intensity (about 1 to 3 for a lamp, 6 to 12 for a fire), range (m), room: key of LIGHT_SCHEDULE (indoor lamps) or on: () => 0..1, flicker: () => multiplier, indoor: true/false, night: true (outdoor lamps that come on at dusk) }`. Keep intensities modest: an over-lit interior is a failure.

### Events: `events.on(type, fn)`, `events.emit(type, data)` (events.js)
### Colliders: `addBox(x, z, hx, hz, y0, y1, rot, tag)`, `addCyl(x, z, r, y0, y1, tag)`, `addPlatform(x0, z0, x1, z1, y, tag)` for a flat walkable surface (colliders.js)
### Particles: `G.emitters.push({ kind, x, y, z, r, rate, on: () => 0..1 })`; kinds: `'steam' | 'smoke' | 'mist' | 'drip' | 'spray' | 'spark'`.
### Automated checks: `G.tests.yourName = () => ({ ok: true, ...numbers })`, run with `--eval "window.__tests.yourName()"`.

## 5. Rendering conventions

- Shadows: `mesh.castShadow = true` on things that should cast, `receiveShadow = true` on most. The sun shadow map covers 84 m x 84 m around the cabin (x -42..42, z -34..50). Things far outside it neither cast nor receive.
- Planar reflection: the lake reflects objects that have layer 1 enabled (`obj.layers.enable(1)`). Enable it on large things (buildings, dock, rocks, boats, trees). Leave it off small props, grass and particles.
- Transparent things: set `depthWrite = false` and a deliberate `renderOrder`; foliage uses alpha-to-coverage (`alphaToCoverage = true` with MSAA), not blending.
- Emissive: gentle. Bloom is small; a lantern that glows as a solid white block is a bug.
- All materials are lit by the sun, the sky environment and the pool lights. Do not add lights.

## 6. Cameras (cameras.js) — modes the UI drives

```js
cameras.mode                 // 'orbit' | 'shot' | 'tour' | 'clip' | 'year' | 'walk'
cameras.startShot(name)      // one cinematic shot; false if it makes no sense right now
cameras.startTour()          // guided tour (skips shots that make no sense now)
cameras.startClip()          // hands-free clip mode: title card, captions, corner bug, black beat on cuts
cameras.startYear()          // "Year in 60 seconds": the year sweeps at 15:30 with a big serif date
cameras.setClock(on)         // "Run the clock": time passes
cameras.startWalk()          // first person (walk.js); false if unavailable
cameras.stop()               // back to free orbit (Esc, or touching the camera during clip or tour)
cameras.shotAvailable(name)  // false when the shot makes no sense right now (snowman in summer)
cameras.onModeChange = (mode, prev) => {}
cameras.active               // true while a shot, tour, clip or year plays
cameras.caption              // clip-mode caption for the current shot, '' when none
cameras.blackout             // 0..1 black beat on a cut
cameras.titleCard            // 0..1 title card opacity
cameras.yearLabel            // e.g. '21 December' during the year sweep, else ''
```

## 7. Testing

```bash
cd /workspace
node tools/shot.mjs --mods yours --camera 3,2,8 --look 0,1,4 --fov 40 --season winter --hour 17 --wx clear --size 640x360 \
  --out lookdev/agents/yours/a.png --warm 30 --eval "window.__tests.yours()"
```

- It prints `saved ...`, renderer info (draw calls, triangles), the eval result and any console errors. `CONSOLE ERRORS` must be empty.
- Options: `--shot <name>` (a cinematic shot; `--noshot` to keep the default), `--season winter|spring|summer|autumn`, `--hour`, `--day 0..364`, `--wx clear|cloudy|fog|light|heavy|storm`, `--dT`, `--wind m/s`, `--q low|high`, `--pre "js"`.
- Then look at the image: inside `run_code`, `await tools.read({ path: '/workspace/lookdev/agents/yours/a.png' })` shows it to you. Do this for every asset and every season that matters. Do not claim something looks right without having looked.
- Software rendering is slow (several seconds a frame at 640x360, longer at full size). Keep test sizes small; a foreground command is cut off at 270 s.
- Node checks that need no GPU: `node --import ./tools/node-three.mjs your_test.mjs`.

## 8. Writing files from tool calls

File content you pass to `tools.write` is a JavaScript template literal, so:
- A backtick in the file: `const BT = String.fromCharCode(96)`, then `${BT}`.
- A `${...}` that belongs to the file: write `\${...}`.
- A backslash-n that belongs to the file (for example inside a string): write `\\n`.
- Never put a raw line break inside a quoted string.
- `node --check` does not catch broken string literals. The browser is the judge: run tools/shot.mjs after every write.
