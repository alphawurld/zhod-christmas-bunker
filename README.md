# Zhod Christmas Bunker

A log cabin on a mountain lake that lives through a whole year. Snow settles and melts, rain soaks in, leaves turn and fall, the lake freezes, the fire comes on when it is cold, birds fly, and you can walk into every room.

Everything is built in code: the geometry, the sky, the water, the foliage atlas, the tree impostors, the recoloured textures and the sound. The only image files are CC0 photo scans from Poly Haven. There is no build step and no 3D, image or audio application behind it.

**How it was made.** The whole site was written by an AI coding agent (Mavis, running in MiniMax Code) from the prompts in [`prompt/`](prompt/): a base brief of 17 sections and two add-ons, then the follow-up requests in [`prompt/FOLLOW_UPS.md`](prompt/FOLLOW_UPS.md). No generated images and no 3D, image or audio application were used. `LOOKDEV.md` and `VERIFICATION.md` record how the result was looked at, and what was and was not checked.

## Run it

**Online:** https://ahxru4mpc7obd.space.mcode.io (public; the build of 5 December 2026, 20:15 UTC, with the black-screen fix, the notebook closed at start and the fold buttons). The earlier address dtj3aw1xdebmd serves the 16:37 build, which can show a black 3D view on the first frame (the cause and the fix are in `VERIFICATION.md`); 07e3vdscjnlf4, vzmlbe0cfqzd4, sak8p01ii9yvc, grec4ypi6m501 and vq0j6qskoiufl still answer with the code they were deployed with. It downloads 35 MB of scans on every visit, because the host does not let the browser keep them. The first start takes about a minute on a laptop graphics card; the bar and the tab title show the stage.

Start the launcher for your system in `bunker/`: `Play-Windows.bat`, `Play-Mac.command`, or `sh Play-Linux.sh`. It starts a small local web server that listens on this computer only and opens the game in your browser. The page cannot be opened by double-clicking `index.html`: browsers refuse to load its code from a file. The server the launcher starts (`serve.py`) answers with `Cache-Control: no-store`, so the browser never keeps a copy of the code: a new version of the folder can never be mixed with an old one from the browser's cache.

By hand, any static server works:

    cd bunker
    python3 serve.py 8000

(`python3 -m http.server 8000 --bind 127.0.0.1` also serves the folder, but it lets the browser keep old module files; after replacing the folder, press Ctrl+Shift+R in the browser to force a fresh copy.)

Then open http://localhost:8000/ . With Node installed, `node serve.mjs` is an alternative. three.js r170 ships with the site (`bunker/vendor/three`), so the start does not wait for a CDN and the page works offline. The two fonts (Google Fonts) load in the background; without internet access the page uses the system serif and sans-serif.

## Controls

| Where | What |
|---|---|
| Mouse or touch | Drag to orbit, wheel or pinch to zoom, right-drag to pan. The camera has no inertia: it stops the moment you let go. |
| Camera panel (left) | The 17 cinematic shots: lake, water, dock, porch, window, pines, chimney, laundry, firepit, canoe, hearth, meadow, gusts, aerial, macro, feeder, snowman. |
| Bottom dock | Season chips (Winter, Spring, Summer, Autumn, Today), the day-of-year slider, the time-of-day slider, the colder-to-warmer slider, the weather chips (Clear, Cloudy, Fog, Light, Heavy, Storm) and the actions: Guided tour, Clip mode, Year in 60 seconds, Run the clock, Walk inside, Neon colour. |
| Header (right) | Conditions (phones only), Notebook, Sound, Frame (Full, 9:16, 4:5, 16:9), Hide, Help. |
| Notebook (the book button, or N) | It starts closed. The fires, the cabin air and the lake as live numbers, with buttons: put a log on a fire, cut an air hole in the ice, sweep the snow off it, skim algae off the water. |
| Every panel | A small arrow in the title bar folds the camera list, the conditions and the notebook down to their title; the controls at the bottom fold to a small "Controls" button. H hides everything at once. |
| H | Hide or show the whole interface. On a phone, double-tap does the same. |
| Esc | Stop a shot, the guided tour, clip mode or walking. Touching the camera ends clip mode and the tour. |
| Walk inside | WASD or the arrow keys, Shift to jog, mouse to look (click to lock the pointer, or drag). On a phone the left thumb is a joystick and a drag on the right looks around. Tap the action again to stop. |

## Modes

- **Free orbit**: the default. Never goes below the ground.
- **Guided tour**: the shots in sequence, skipping the ones that make no sense right now (the snowman in summer).
- **Clip mode**: a hands-free tour for screen recording, with the title card, a gold caption per shot, a black beat on every cut and a small corner bug.
- **Year in 60 seconds**: the whole year at 15:30 with a large date label.
- **Run the clock**: time passes.
- **Walk inside**: first person, with collisions, stairs, doors that open as you approach, footsteps by surface and a gentle head bob.

## URL parameters

| Parameter | Values | Effect |
|---|---|---|
| season | winter, spring, summer, autumn | the starting day of the year |
| hour | 0 to 24 | the time of day |
| wx | clear, cloudy, fog, light, heavy, storm | the weather preset |
| shot | any shot name from the list above | start in that shot |
| q | low, high | quality; low is automatic on phones |
| ui | 0 | hide the interface |
| fixed | 1 | no automatic resolution scaling |
| wp | x,y,z,yaw,pitch | start walking at that position |
| tm | agx, aces, neutral | tone mapping (AgX by default) |
| capture | 1 | the world advances only on window.__step(dt), so frames can be rendered one by one |
| dt | -15 to 15 | temperature offset in degrees Celsius (extra) |
| mods | comma-separated module names | load only those systems; used by the test harness |
| soft | 1 | interface without backdrop blur (extra) |
| bench | 1 | run a short test on this machine's graphics card and show the result (see below) |
| precompile | 0 | skip the shader precompile step at start-up (to compare two starts) |

## Test it on your own graphics card

The site has a built-in test, because the machine it was built on has no graphics card (see `LOOKDEV.md`, section 9).

    http://localhost:8000/?bench=1
    https://dtj3aw1xdebmd.space.mcode.io/?bench=1      (the public link)

It starts the normal scene, draws frames at the full resolution with the automatic resolution scaling held still, and after at least six seconds and twenty frames shows a panel: the average frame time and frame rate, the slowest 1 % of frames, the resolution, the draw calls and triangles, the start-up time and the name of the graphics card. Every frame is timed to the graphics card's own finish (a one-pixel read-back waits for it), so the number is the card's and not the browser's estimate. Press **Copy result** and send the text back. On a machine too slow for twenty frames it stops after two minutes and says so.

The console (F12) prints `[boot] ready in N s` at the end of every start. `?precompile=0` turns the shader precompile step off, so two starts can be compared.

## The files

    bunker/index.html        the page, the interface markup and styles, the import map
    bunker/js/*.js           48 modules, one per system
    bunker/vendor/three/     three.js r170 and the three add-ons it uses, with the licence
    bunker/textures/         13 Poly Haven scan sets (diffuse, normal, ARM), 34.5 MB (written by tools/optimize_textures.py)
    bunker/Play-*.bat|.command|.sh, serve.py, serve.mjs, serve.ps1   the launchers and their small local web servers
    prompt/                  the brief and add-ons the site was built from, and the later requests
    tools/                   the look-dev and test harness
    lookdev/                 the passes, the tree turntable, the day strips, the motion clips, the notes (1.4 GB of frames; not in this repository)

### The modules

| Module | What it does |
|---|---|
| main.js | Boot, the frame loop, capture mode, the test hooks |
| globals.js | URL parameters, quality level, shared state and the uniforms every material reads |
| registry.js, events.js, util.js | Module registration, a small event bus, deterministic math helpers |
| layout.js | The cabin plan and every outdoor feature position, shared by everything |
| heightfield.js | The one height function used by the terrain, placement and physics |
| terrain.js | The ground mesh and its code-drawn shading, plus the snowpack as geometry |
| climate.js | Calendar, weather presets and the physical state (snow, wetness, ice, wind); reads the fires, the cabin air and the lake from science.js |
| weather.js | How hard it rains or snows right now (a stochastic process with its own trend), and the rain and snow as real particles simulated on the CPU: drop sizes, terminal speeds, wind, gusts and flutter |
| science.js | The chemistry and biology: three fires (heat, wood, smoke, carbon monoxide), the cabin air (temperature, carbon dioxide, humidity, condensation), the bath stove's cauldron, and the lake (oxygen, acidity, algae, plankton, fish, ice and snow) with the things the visitor can do about them |
| wind.js | The one wind field: log law, friction velocity, Taylor frozen turbulence in one texture |
| glsl.js | Shared GLSL: noise, the wind field, the sky gradient, water optics |
| sky.js | Sun and moon paths, the lighting table keyed to sun elevation, sky dome, environment map |
| post.js | HDR post: NaN scrub, sun shafts, bloom, AgX grade, depth of field |
| waves.js, water.js | One wave model on the GPU and the CPU; the lake surface shader |
| surface.js | The shared outdoor weather patch (snow, wetness, frost, aerial perspective) |
| proc.js, textures.js | Code-drawn textures; the Poly Haven scans recoloured at load |
| atlas.js | The foliage atlas, rendered at load time from twigs and leaves built in code |
| treegeo.js, treegfx.js, treemap.js, trees.js | Tree templates, tree shaders, where the trees stand, the instanced forest with LOD and impostors |
| heroleaf.js | The hero maple leaf with its raindrops |
| grass.js | The lawn and the meadow: eleven plants, each on its own calendar |
| leaves.js | Falling leaves and petals |
| cabin.js, porch.js, props.js | The cabin shell, the living porch, the yard (dock, path, fire pit, woodpile, hot tub) |
| interior.js, models.js, lights.js | The rooms and furniture, the furniture models, the fixed pool of real lights |
| walk.js, colliders.js | First-person walking and the collision world |
| fire.js, particles.js | The hearth and fire-pit fires; the sprite engine (smoke, steam, mist, drips, sparks, fireflies) and the streaks of the rain and snow |
| birds.js, butterflies.js | Geese, mallards, loon, gulls, chickadees, cardinals; three butterflies |
| canoe.js | The 16 ft wood-canvas canoe |
| cloth.js | The clothesline and the flag |
| christmas.js, neon.js | The Christmas decorations; the night neon |
| audio.js | Every sound, synthesised with Web Audio |
| ui.js, cameras.js, shots.js | The interface and the notebook; orbit, shots and modes; the shots as data |

## Where the rules live

Every rule is written as a comment next to the code that implements it. The main ones:

| Rule | Module |
|---|---|
| Air temperature, the cyclic tables, snowpack, wetness, lake ice (Stefan's law), heating, icicles, frost, the wind that goes with rain and with snow (snow falls in calmer air) | climate.js |
| Log law, friction velocity, turbulence intensities, Taylor's frozen turbulence, slow veering of the direction (0.25 rad, one standard deviation) | wind.js |
| Rocking chairs on their runners, the porch swing, the hanging lanterns and the wind chimes as rigid bodies and pendulums in the shared wind; the fixed parts of the porch (the swing's beam, the lantern brackets) are moved by no body | porch.js |
| Deep-water dispersion, fetch-limited amplitude | waves.js |
| Cox-Munk slope, Beer-Lambert absorption, whitecap threshold | water.js |
| Tree sway as damped oscillators, drag proportional to u times absolute u | trees.js, treegfx.js |
| Grass bending and ringing | grass.js |
| Canoe drag, four-point buoyancy, mooring line | canoe.js |
| Cloth pressure drag, soaking, freezing, sublimation | cloth.js |
| Pool-fire puffing, buoyant velocity, lean | fire.js |
| Bird banking, formation upwash, butterfly flight | birds.js, butterflies.js |
| Leaf release, terminal speed, flutter | leaves.js |
| Drop pinning and detachment on the hero leaf | heroleaf.js |
| Drop sizes and terminal speeds of rain, wet-bulb temperature, snow fraction, gusts and flutter on the flakes | weather.js |
| Combustion and heat loss, indoor air and condensation, carbonate equilibrium, oxygen and the food web of the lake | science.js |
| Sun declination and day length, the lighting table | sky.js |
| Canoe waterline from the displaced volume | canoe.js |

## Asset credits

- **Poly Haven** (CC0, https://polyhaven.com/license): rough_wood (logs), wood_floor_worn (floor), weathered_brown_planks (deck), roof_slates_03 (slate), rock_wall_08 (stone), brown_mud_leaves_01 (dirt), river_small_rocks (pebbles), rock_boulder_dry (granite), bark_brown_02 (fir bark), pine_bark, trident_maple_bark, sakura_bark (recoloured to birch), snow_02 (snow normal map). Downloaded by tools/fetch_textures.mjs; the file names are in that script. The files in `bunker/textures` are those 2k scans recompressed and, for the eight sets the loader never uses above 1024 px, resized to 1024 (`tools/optimize_textures.py`: 100.1 MB to 34.5 MB; rendered frames differ by 0.1 grey levels on average).
- **three.js r170** (MIT), included in `bunker/vendor/three` (its licence file is there).
- **Fonts**: Fraunces and Inter (SIL Open Font License), from Google Fonts.

Everything else, including the foliage atlas, the tree impostors, the sky, the water, the terrain shading, the furniture, the canoe, the dog, the birds and all sound, is generated in code at load time.

## Look-dev harness

`tools/` holds the harness used for the look-dev passes: it renders fixed lists of frames in headless Chromium (Playwright), measures them and builds the sheets. It needs Node 22 with Playwright's Chromium (`npx playwright install chromium`), Python 3 with Pillow and NumPy, and `ffmpeg` for the clip videos. In this sandbox there is no GPU: Chromium's software renderer (SwiftShader) draws a 640x360 frame in 12 to 241 s (median 37 s over the 147 frames of passes 01 to 07; the slowest are the first frames after a boot) and the page takes about two minutes to boot, so the passes are rendered at 640x360 and each pass in several runs (`--resume 1` skips the frames already on disk).

```bash
# a pass: the frames of the brief plus the probes; the last argument is the final check of section 17
LIVE=1 node tools/multi.mjs --size 640x360 --warm 2 --timeout 900 --resume 1 --bootseason winter \
     --views lookdev/pass-06/views.json --outdir lookdev/pass-06 --post "$(cat tools/final_check.js)"
python3 tools/metrics.py lookdev/pass-06                 # metrics.json and metrics.md
python3 tools/contact_sheet.py 06 05                     # lookdev/contact_06_05.html, lookdev/pass-06/sheet.png
python3 tools/pair_sheet.py 01 final                     # lookdev/contact_final_01.png: first pass next to the last

# trees: each species alone at noon and backlit at golden hour, 8 directions, 3 distances, then a mixed group
node tools/turntable.mjs --species fir,spruce,pine --group 1 --golden 18.6 --out lookdev/turntable
python3 tools/turntable_sheet.py

# the lake shot once an hour (24 frames) and the 3-second motion clips (18 frames each, 6 a second)
python3 tools/strips.py day winter
LIVE=1 node tools/multi.mjs --size 480x270 --warm 2 --timeout 900 --resume 1 --bootseason winter \
     --views lookdev/tmp/day_winter.json --outdir lookdev/day/winter
python3 tools/strips.py day_sheet winter lookdev/day/winter
python3 tools/strips.py clip calm
LIVE=1 node tools/multi.mjs --size 480x270 --warm 2 --timeout 900 --resume 1 --bootseason summer \
     --views lookdev/tmp/clip_calm.json --outdir lookdev/clips
python3 tools/strips.py clip_sheet calm lookdev/clips
python3 tools/strips.py video calm lookdev/clips

# phone size, low quality; and the shader gate to run before a long render
LIVE=1 node tools/multi.mjs --size 390x844 --dpr 2 --q low --warm 2 --timeout 900 --resume 1 --bootseason winter \
     --views lookdev/phone/views.json --outdir lookdev/phone
node tools/shader_gate.mjs

# one boot that gates a build: frames of the systems that changed, every module test, the notebook (1280 x 720 page, canvas at half resolution)
LIVE=1 node tools/verify_build.mjs --out lookdev/tmp/vb
```

`LIVE=1` echoes the page's boot log. The results are in `lookdev/`: `pass-01` to `pass-07` (frames, `notes.md`, `metrics.json`, `metrics.md`; `pass-07/final_check.json` is the last run of every module test), `pass-final` (the latest version of every frame), the `contact_*.png` sheets, `turntable/`, `day/`, `clips/`, `phone/` and `refs/` (reference photos).

## Verification

- VERIFICATION.md: what was checked, how, and what could not be checked.
- LOOKDEV.md: the look-dev passes, the contact sheets, the numbers, the frame rates and the weakest points.
