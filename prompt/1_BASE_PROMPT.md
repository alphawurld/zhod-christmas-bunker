# Build "Zhod Christmas Bunker": a living log cabin on a mountain lake (three.js, pure code)

You are building a complete, interactive 3D website: a cozy log cabin on a mountain lake that lives through a whole year. Snow settles and melts, rain soaks in, leaves turn and fall, the lake freezes, the fire comes on when it's cold, birds fly, and you can walk inside every room. It must run live in a browser on a laptop and a phone.

Work in phases. After each phase, crosscheck your own work against this spec, fix what's missing, and only then move on. Strive for perfection: the bar is a polished animated-film look, and every motion must come from real physics, not random wobble.

Optional add-on sections may be pasted after this prompt. Where an add-on says it changes a rule here, follow the add-on.

---

## 0. Ground rules

- **Name:** "Zhod Christmas Bunker". Use it in the intro, the header and the clip-mode title card.
- **Look:** stylized realism, like the environments of an animated feature film. Real light and believable materials, with slightly simplified, rounded, appealing shapes and a warm, rich palette. Not photoreal, not painterly 2D, and never generic "AI slop" shapes.
- **Original work:** the cabin, the setting and the features are our own.
- **Physics:** wherever something moves or changes, base it on the real rule (formulas are given below). Write the rule as a comment next to the code that implements it.
- **No fake motion:** trees, grass, water, smoke, rain, snow, cloth, the flag, chimes, lanterns, the canoe, birds and sound all read **one shared wind field**. Nothing sways on its own sine wave.
- **Verify:** you can't watch it yourself. Render test frames headlessly (Playwright + Chromium) from every camera shot, in every season and every weather. Check numerically that nothing floats, sinks, intersects, or produces NaN. Report honestly what you verified and what you could not.

### Tech stack
- **three.js r170**, loaded through an import map from jsDelivr:
  - `three` → `https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js`
  - `three/addons/` → `https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/`
- **Plain ES modules, no build step.** It must work from any static server (`python3 -m http.server`).
- Code lives in `bunker/index.html` and `bunker/js/*.js`, one module per system (layout in section 15).
- **No Blender, and no other 3D, image or audio app. Pure code plus textures:**
  - **All geometry is built in code:** the cabin, furniture, canoe, trees, rocks, props, birds and the dog. Use lathe, extrude and tube geometry, lofts through cross-sections, merged rounded shapes, and noise displacement. Bevel or round every edge so nothing reads as raw boxes.
  - **No ready-made 3D models,** no image-to-3D and no AI-generated images.
  - **Textures** are either real CC0 photo-scan texture sets from Poly Haven (bark, logs, planks, stone, slate, ground), downloaded into the repo as image files, or drawn by code (canvas or shader noise, Voronoi, normal maps from the same height field).
  - **Baking happens in the browser at load time.** Anything another pipeline would bake in a 3D app (the foliage atlas, tree impostors, recoloured textures) is rendered by three.js into an offscreen render target and reused as a texture. Show this work on the loading bar.
  - A small Node or Python script that only downloads the Poly Haven files is fine. Keep it in the repo.
  - Credit Poly Haven in the README.
- **Performance:**
  - 60 fps on a laptop with integrated graphics. A low-quality mode (`?q=low`, automatic on phones) must run smoothly on a recent phone.
  - Auto-resolution: lower the pixel ratio when frames run slow.
  - Merge static meshes, use instancing, and keep draw calls low.
  - Use a small pool of real lights (section 9).

---

## 1. The bar: what this must look like

**The look to reach:**
- **A camera that skims at water level**, with waves filling the bottom of the frame.
- **Warm window light** stretching into long streaks on the water.
- **White splash bursts** where waves hit the shore.
- **Thick, rounded, pillowy snow.**
- **Big blurry snowflakes** right at the lens.
- **Soft glows.**

**Techniques to use:**
1. **One lighting table keyed to sun height** drives sun colour and intensity, sky and ground ambient, exposure and fog together (section 9).
2. **Fog takes the colour of the sky behind it.** Distance fades into the real sky colour.
3. **Real scanned textures, recoloured by code:** `scan ÷ its own average colour × our palette colour`, in linear light. The scan keeps every crack and knot; the palette stays ours.
4. **Fir trees from a baked atlas** of fir sprays (here built in code and rendered into the atlas at load time): curved, drooping branch cards with outward-pointing normals so the crown shades like a soft volume. Needles glow when the sun is behind them.
5. **Distant trees are impostors rendered at load time from the near trees,** so far and near always match.
6. **Foliage dissolves near the camera** instead of being sliced by the near plane.
7. **A NaN/Inf scrub before bloom**, so a bad pixel can never smear into glowing or black blocks.
8. **Restrained finishing:** gentle bloom, about +10 % saturation, a soft S-curve, a vignette. Soft, low sound.

**The bar:** a polished animated-film look in texture, lighting, physics, interactivity and polish.

---

## 2. World layout (metres; +x east, +y up, +z south toward the lake)

- **Cabin:** at the origin, facing the lake (+z).
  - Cabin and porch floor height `FLOOR = 3.2`; the clearing's ground is at `GROUND = 2.2`.
  - The cabin footprint is about 14 × 11 m (half-width 7, half-depth 5.5).
  - Eaves at FLOOR + 5.4; roof pitch 40°.
- **Lake:** an ellipse centred at (0, 88) with radii 90 (x) × 56 (z).
  - Leave a **~15 m front lawn** between the porch steps and the water.
  - Nothing that belongs on land may sit in the water: chairs, string lights and the fire pit must all be on the ground.
  - The shoreline is irregular: pebbly wet sand, cattails and sedge, granite boulders, lily pads.
- **Terrain:** one deterministic height function shared by the terrain, object placement and the physics.
  - A mountain valley rising behind the cabin to wooded hills.
  - Lichen granite on steep slopes; permanent snow on the high peaks.
- **Dock:** wooden, running from the lawn into the lake.
  - A lantern post at the end and a cleat for the canoe's bow line.
  - Red and white swim-area buoys off the end.
- **Stone path:** from the porch steps to the dock.
- **Other outdoor features:**
  - A fire pit with chairs on the lawn.
  - A clothesline to the side.
  - A flagpole by the shore.
  - A woodpile against the west wall.
  - A hot tub on the east deck.
  - A bird feeder on a post.
  - A meadow to the west.

---

## 3. Seasons, weather and the physical state (`climate.js`)

### The calendar
- A day-of-year slider (0–364) and an hour slider (0–24).
- Season names:
  - **Winter:** day ≥ 355 or day < 79
  - **Spring:** day < 172
  - **Summer:** day < 265
  - **Autumn:** the rest
- Christmas mode runs from day 330 to day 5.
- **Air temperature:** `6.5 − 15·cos(2π(d−20)/365)`, plus a daily swing (`±5.5` clear, `±2.2` cloudy, peaking at 15:00), plus the weather offset, plus a user slider (−15 to +15 °C).

### Cyclic tables over day-of-year (piecewise linear). Implement all of them:

| Table | Values |
|---|---|
| Snow depth (cm) | 38 Jan → 50 late Feb → 0 by mid-April … 4 mid-Nov → 26 late Dec |
| Lake ice (cm) | 26 → 40 late Feb → 0 by mid-April; forms again from late Nov |
| Leaf growth | 0 until ~day 112, full by ~158 |
| Leaf drop | from ~272, fully bare by ~318 |
| Autumn colour | starts ~250, full by ~315 |
| Spring blossom | days 118–150 |
| Wildflowers | 118–240 |
| Grass height | short in winter, full Jun–Aug |
| Leaf litter on the ground | heavy Oct–Mar |
| Woodpile fill | burned down by spring, restocked in late summer |

Frost speeds up colouring; strong wind speeds up leaf drop.

### Weather presets

| Preset | Cloud | Wind (m/s at 10 m) | Humidity | Precip (mm/h) | ΔT (°C) |
|---|---|---|---|---|---|
| Clear | 0.12 | 2.2 | 55 % | 0 | 0 |
| Cloudy | 0.72 | 4 | 70 % | 0 | −0.5 |
| Fog | 0.9 | 0.6 | 99 % | 0 | −1 |
| Light | 0.92 | 4.5 | 90 % | 2 | −1.5 |
| Heavy | 1 | 8.5 | 95 % | 7 | −2.5 |
| Storm | 1 | 13 | 93 % | 16 | −3.5 |

- Labels adapt to the temperature: Light shows as Snow / Sleet / Rain; Heavy as Heavy snow / Blizzard (wind > 7) / Downpour; Storm as Thunderstorm (above 6 °C) or Blizzard.
- **Precipitation type:** snow fraction = `clamp((1.5 − T)/2)`. Snow if > 0.85, sleet if > 0.15, otherwise rain.
- **Thunder** only in a storm above 6 °C. Lightning flashes, and the thunder is delayed by distance (343 m/s).

### Live physics (sped up so you can watch it happen in seconds; keep a speed-up factor)
- **Snowpack:**
  - Accumulates about 1.1 cm per mm of water when T < 1 °C.
  - Melts with warm air, with sun (when T > −3) and with rain on snow.
- **Surface wetness (0–1):**
  - Rises with rain and snowmelt.
  - Evaporation grows with temperature, wind and sun, and is slowed by humidity.
- **Lake ice (Stefan's law):** growth ∝ (−T) / (1 + k·thickness), so thick ice insulates and grows slowly. It melts with warmth, sun and rain. Solid ice means > 4 cm.
- **Heating:** on below 16 °C outdoors; indoors held at 21 °C.
- **Fireplace:** lit when T < 9 °C in the evening or night (or any time below 1 °C).
- **Icicles:** grow when snow is on the roof, the heating is on, and −14 < T < 0 (roof heat melts snow that refreezes at the cold eaves). They thaw above 1 °C and drip.
- **Windows:**
  - Frost on the glass grows from the corners when T < −3.
  - Condensation when it's cold outside and the heating is on.
  - Rain streaks on the glass in rain.
- **Hoarfrost** on clear, cold nights and mornings when the snow is thin.
- **Smoke buoyancy:** rises faster in colder air; hangs low in fog or humid air.
- **Hot-tub steam** that grows as it gets colder.
- **Sea smoke (lake mist)** when the water is more than ~4 °C warmer than the air and it isn't windy.
- **Fireflies** on warm, dry summer nights.
- **Fire pit** lit on evenings from spring to autumn, never in rain or heavy snow.
- **Feels-like temperature:** the wind-chill formula below 10 °C.
- **Settling:** when the user changes the date or weather, the state eases smoothly to the new season's targets over ~3.5 s. Nothing pops.

### "Notes" cards
Show up to 3 short plain-language cards explaining what's happening right now, for example:
- "Snow, not rain: the air is −4°C…"
- "Rain soaking in…"
- Lake ice thickness, and why it grows slowly
- Icicles forming
- Frost on the glass
- Leaves turning (chlorophyll, carotenoids, anthocyanins)
- Sea smoke
- Hoarfrost
- Drying out
- Fireflies (luciferin)
- Laundry frozen stiff, yet still drying by sublimation
- Hot tub steaming
- "Feels like…"
- Counting seconds from flash to thunder

---

## 4. Wind: one physical field for everything (`wind.js`)

**Model (neutral atmospheric surface layer):**
- Mean wind U10 and its direction come from the weather. The direction slowly veers.
- **Height profile (log law):** `u(h) = U10·ln(h/z0)/ln(10/z0)`, with z0 = 0.05 m.
- **Friction velocity:** `u* = κ·U10/ln(10/z0)`, κ = 0.4.
- **Turbulence:** σu = 2.4·u*, σv = 1.9·u*. That gives a turbulence intensity of about 0.18 at 10 m and about 0.3 at grass height.
- **Gusts (Taylor's frozen turbulence):**
  - A gust pattern carried downwind at about 0.85·U10.
  - A finer second layer that moves slower, so gusts also change shape.
  - Eddies stretched 2:1 along the wind.
  - A Kolmogorov-like spectrum, falling about k^(−1/3) per octave.

**Implementation requirements:**
- Store the gust pattern in **one small periodic texture**.
- The GPU samples it in shaders; the CPU samples **the same bytes with the same bilinear filter**. The gust a tree feels must be exactly the gust the grass next to it shows.
- Expose `windAt(x, y, z)` (mean plus gust vector) and `meanAt(h)`.

**What reads it:**
- **Trees** are damped oscillators:
  - Drag ∝ u|u| pushes the crown.
  - Each tree rings at its own natural frequency (about 0.3 Hz for an 18 m spruce, higher for small trees).
  - Structural plus aerodynamic damping.
  - Branches add faster motion from local gusts; needles and leaves flutter, and aspen leaves quake.
  - Shadows move with the trees.
- **Grass and flowers** bend downwind ∝ u|u| (saturating as they lie flat), ring with the turbulence, and flutter faster as the wind rises.
- **Water:** in lulls, glassy patches; in gusts, dark "cat's-paws" racing across (see the water section).
- **Smoke and steam** are passive tracers:
  - They relax to the local wind within ~0.5 s.
  - They rise on a buoyancy that decays as they mix with cold air.
  - They spread by turbulence (an Ornstein–Uhlenbeck velocity, σ ≈ 1.3 u*).
- **Rain and snow** are carried by the mean wind. Gusts push sheets of them around; light flakes drift longer than heavy drops.
- **Cloth, the flag, the fire's lean, chimes, lanterns, porch furniture, the canoe, birds, butterflies, falling leaves and the audio** all use the local wind.
- **UI:** show the mean wind and the current gust, in km/h.

---

## 5. Light, sky and the look (`sky.js`, `main.js`)

### Sun and sky
- **Sun path** from day-of-year and hour: real declination, latitude ~45° N, and day length.
- **Sky dome:** day, dusk and night gradients, the sun disc, drifting clouds tied to cloud cover, stars, a milky haze, and a moon.

### Lighting table keyed to sun elevation
Interpolate these rows: elevation (°), sun RGB, sun intensity, hemisphere sky RGB, hemisphere ground RGB, hemisphere intensity, exposure, fog density.

```
-90  [0.55,0.65,0.95] 0.0  [0.10,0.13,0.24] [0.03,0.03,0.04] 0.50 1.90 0.0006
-12  [0.55,0.65,0.95] 0.0  [0.12,0.15,0.28] [0.03,0.03,0.05] 0.50 1.85 0.0006
 -6  [0.9,0.4,0.3]    0.0  [0.22,0.24,0.42] [0.05,0.05,0.07] 0.45 1.60 0.0008
 -2  [1.0,0.35,0.12]  0.0  [0.45,0.36,0.42] [0.08,0.06,0.06] 0.36 1.35 0.0010
  2  [1.0,0.45,0.18]  1.4  [0.55,0.48,0.50] [0.12,0.09,0.07] 0.22 1.15 0.0011
  6  [1.0,0.60,0.32]  2.4  [0.55,0.56,0.64] [0.13,0.11,0.08] 0.14 1.05 0.0010
 12  [1.0,0.76,0.52]  2.9  [0.55,0.62,0.76] [0.14,0.12,0.09] 0.10 1.00 0.0009
 25  [1.0,0.90,0.78]  3.1  [0.55,0.66,0.86] [0.15,0.13,0.10] 0.07 0.96 0.0008
 90  [1.0,0.96,0.90]  3.2  [0.55,0.68,0.90] [0.15,0.13,0.10] 0.05 0.95 0.0007
```

### Weather and atmosphere
- **Cloud cover** turns the ambient light grey, softer and more even, and dims the sun.
- **Fog:** exponential, coloured by the sky behind it.
- **Aerial perspective:** distance takes the sky's colour and glows warm toward the sun (forward scattering).
- **Indoors:** the eye adapts to lamplight. Drop the night exposure boost when the camera is inside.
- **Environment map** rebuilt from the sky when the lighting changes (PMREM).
- **Shadows:** one soft PCF sun shadow (2048 px, 1024 in low quality) covering ±42 m. Update the shadow map only when needed, and keep it stable (no shimmering).

### Post-processing (HDR, half-float, 4× MSAA on desktop)
- **Tone mapping:** AgX by default, with ACES and Neutral switchable from the URL.
- **"AgX punchy" grade:** about +24 % saturation back, cool shadows, warm highlights, a soft S-curve and a vignette.
- **Bloom:** gentle.
- **Sun shafts** (screen-space light scattering, GPU Gems 3 ch. 13): march from each pixel toward the sun, gathering open sky seen through the trees.
  - Strongest at golden hour and in hazy, humid or misty air.
  - This pass also scrubs non-finite pixels.
- **Depth of field** only for the macro leaf shot.

---

## 6. Water and floating things (`water.js`, `waves.js`)

### One wave model, shared by the GPU and the CPU
- A sum of directional waves with deep-water dispersion ω = √(g·k), so long swells outrun chop.
- **Amplitude follows the wind, limited by fetch:** a few cm when calm, about 0.6 m in a storm.
- The CPU evaluates exactly the same function, so floating objects ride the waves you see.

### Lake shader
- **Reflection:** planar, with Fresnel.
- **Colour by true depth** (Beer–Lambert: red is absorbed first, then green).
- **Short wind ripples** answer the **local** wind at once:
  - Cox–Munk mean-square slope σ² = 0.003 + 5.12·10⁻³·U.
  - They die below ~1 m/s, which leaves glassy patches and cat's-paws.
- **Light through the back of wave crests:** a teal glow.
- **Whitecaps** start at about 4 m/s.
- **Long foam streaks** along the wind in a gale.
- **A lapping foam line** at the shore.
- **Raindrop rings** in rain.
- **Caustics** on the shallow lake bed and on the shore rocks.
- **Ice:**
  - Forms and thickens.
  - Takes snow on top.
  - Breaks into floes as it thaws.
  - Lapping and caustics stop under ice.

### Lake effects
- **Shore spray bursts** where breaking waves hit, increasing with wave height and gusts.
- **Window light streaks** on the water at night.
- Floating leaves in autumn.
- Morning mist.

### The canoe (a 16 ft wood-canvas canoe, built in code; recipe in section 16)
- **Moored by a 3.2 m bow line** to a cleat on the dock.
- **Horizontal motion:**
  - Wind drag on the topsides: ½ρ_air·Cd·A·u|u|, A ≈ 0.8 m².
  - Water drag on the hull: ½ρ_w·Cd·A·v|v|, A ≈ 0.15 m².
  - Result: it drifts at about 8 % of the wind speed until the line goes taut, then streams downwind of the cleat.
- **Vertical motion:** four-point buoyancy (bow, stern, both sides) driving heave ≈ 1 Hz, pitch ≈ 0.9 Hz and roll ≈ 0.7 Hz as damped springs. Beam gusts heel it over.
- **Draft:** it floats at a believable waterline (never inside the water, never hovering).
- **Winter:** when the lake freezes, the canoe is hauled out and lies upside down on its gunwales on the shore.

### Other floating things
- Buoys ride every wave and tug at their anchors.
- Lily pads with white flowers in high summer.

---

## 7. Vegetation (`trees.js`, `grass.js`)

### Trees: real north-woods species, full crowns, no bare sticks poking out

| Species | What it must look like |
|---|---|
| Balsam fir | Narrow dark spire; flat two-ranked sprays held level; branches to the ground |
| White spruce | Broader blue-green cone; bristly sprays that droop and turn up at the tips |
| Eastern white pine | Tall clean trunk; irregular layered crown of long soft needle tufts (lakeshore) |
| Sugar maple | Leaf-cluster cards on real branching; red-orange in autumn |
| Paper birch | White bark; yellow in autumn |
| Quaking aspen | Quaking leaves; gold in autumn |
| Serviceberry | Blossoms in spring |

**Rendering requirements:**
- **Foliage** comes from one atlas **rendered at load time** from twigs and leaves built in code (recipe in section 16).
  - 2048² on desktop, 1024² in low quality.
  - Use alpha-to-coverage with MSAA.
- **Bark** uses Poly Haven scan textures (fir, pine, maple, smooth bark) with normal maps. For birch, recolour a smooth bark to chalk white and draw the dark horizontal lenticels and black branch scars in code.
- **Deciduous trees in winter:** bare-twig cards give the fine silhouette.
- **Seasons drive the foliage:** budding, then blossom, then full green, then autumn colours by species, then leaf drop. Evergreens darken and bronze slightly in deep cold and brighten with new growth.
- **Backlight:** needles and leaves glow with the sun behind them.
- **Near-camera dissolve:** foliage fades out near the camera.
- **Distant hills:** use impostors rendered at load time from these same trees.
- **Snow:** sits on branches.
- **Hero leaf:** a maple by the porch steps holds it (section 11).

### Meadow: real plants, each on its own calendar
- Kentucky bluegrass and red fescue tufts (the lawn).
- Timothy, with cylindrical seed spikes in June–August that bleach to straw.
- Meadow foxtail and switchgrass at the meadow edge.
- Dandelions (flowers in May, then seed clocks).
- Lupine spikes (June), goldenrod plumes (Aug–Sep), New England aster (Sep–Oct).
- Cattails and sedge at the water's edge.
- All instanced; all bend in the local wind.
- Snow buries them; grass height follows the season.

### Falling leaves and petals
- **Release** ∝ drag on the leaf stalk ∝ u²: calm air drops a few; a gust triggers a flurry.
- **Flight:** a leaf reaches the local wind speed in about 0.4 s, falls at about 1 m/s terminal speed, and glides side to side as it tumbles (falling-paper flutter).
- **Landing:** leaves land on the ground. On the lake they drift at about 3 % of the wind speed, plus the swell.
- **Spring:** blossom petals fall the same way.

---

## 8. The cabin exterior (`cabin.js`) and outdoor props (`props.js`, `christmas.js`, `neon.js`)

### Cabin
- **Honey-coloured log walls** with chinking.
- **A big A-frame glass gable facing the lake,** with a timber frame (collar tie and king post) and a sliding glass door that rolls behind the next pane.
- **Roof:** slate, with barge boards on the gable.
- **Chimney:** river stone.
- **Windows** on the other walls; a wooden **front door with a wreath**.
- **Wraparound porch and deck:**
  - Chunky log posts with rounded caps.
  - A log handrail under a flat cap board.
  - **Crooked twig balusters in an X pattern** (the same hand as the indoor stair).
  - Skirt boards.
  - Wide steps down to the lawn, with railings.
  - Tall light posts at the front corners.
- **East porch:** a lean-to roof over it.
- **Porch furniture:** rocking chairs and a porch swing, each a damped pendulum pushed by gusts.
- **Lanterns:** lanterns by the door, and two hanging lanterns on iron hooks at the top of the steps.
  - The hanging ones are 0.3 m pendulums (ω = √(g/L) ≈ 5.7 rad/s), with drag ∝ u², buffeted by turbulence.
- **Wind chimes** under the porch roof:
  - Short pendulums (L ≈ 0.4 m, about 0.8 Hz) kicked by turbulence.
  - **They ring only when the simulated tubes actually collide.**
- **String lights** along the eaves and rails: warm white normally, red/gold/blue/green at Christmas.
- **Hot tub** on the east deck, with steam.
- **Woodpile:**
  - Instanced logs whose count follows the woodpile-fill state.
  - A chopping block with an axe stuck in it.

### Snow and wet on the cabin
- **Roof snow** as soft, pillowy, rounded slabs that overhang the eaves a little. It grows and shrinks with the snowpack.
- Snow piled along every railing cap and on the dock.
- Icicles along the eaves (section 3).

### Outdoor props
- **Dock** with a lantern post, the cleat and the buoys.
- **Stone path.**
- **Fire pit:**
  - A ring of rounded fieldstones built in code, with a stone scan texture.
  - Chairs around it.
  - A teepee fire (section 10).
  - Sparks and smoke.
- **Clothesline with simulated cloth** (towels, shirts, a blanket):
  - **Aerodynamic cloth:** pressure drag along each patch's normal ∝ (relative wind · n)·|…|, plus a little skin friction. Relative wind = local wind − the cloth's own velocity, so a flag flutters by its own instability.
  - **Soaking:** wet cotton holds about 2× its weight in water. A soaked towel is heavy, barely lifts, darkens and **drips**.
  - It dries by evaporation, **freezes stiff** below 0 °C, and still dries by sublimation.
- **Flag** on a pole by the shore: the same cloth model, the clearest wind gauge in the scene.
- **Shoreline:** granite boulders and lily pads.

### Christmas (days 330–5)
- **Snowman:**
  - Appears after a good snowfall (depth > 12 cm, T < 1 °C).
  - Coal eyes, a carrot nose, a scarf, a hat and stick arms.
  - **In a thaw** it slumps, leans and loses its hat.
- **Garland:** fir garland with red bows along the porch rail.
- **Wreaths** on the windows.
- **Luminarias:** paper-bag lanterns along the path.
- **A wooden sled** by the steps.
- **Christmas trees:**
  - An outdoor decorated fir with twinkling lights and a star, swaying in the real wind.
  - An indoor tree with presents.
  - Stockings on the mantel.
- **Bird feeder:** a platform on a post, visited by cardinals and chickadees (one bird per perch, never overlapping).

### Night neon
- Glass tubes tracing the A-frame outline, the deck fascia and the porch roof edge, plus a script sign hanging inside the great-room glass.
- They **strike on at dusk with a real neon flicker.**
- A button cycles the palettes:
  - Aurora (green / cyan)
  - Ice
  - Candy cane
  - Christmas (red / green)
  - Ember
  - Off

---

## 9. The interior (`interior.js`, `lights.js`, `models.js`) and walking (`walk.js`)

Build every room with soft, rounded "animated film" furniture. It must look lived-in, never empty.

### Ground floor
- **Great room under the glass A-frame (double height):**
  - A river-stone fireplace up to the ridge, with a raised hearth, a log mantel (candles, a lantern, Christmas stockings) and a real fire.
  - A worn leather chesterfield with deep buttoned tufting and rolled arms, with pillows.
  - A big green wingback chair by the glass, with an ottoman, a floor lamp and a blanket.
  - A rocking chair by the fire and a wicker basket of logs on the hearth.
  - A rug, a coffee table with mugs that **steam on cold evenings**, side tables and table lamps.
  - An iron chandelier: a ring of candle lights on a chain.
  - The Christmas tree spot by the glass.
  - A bookcase tucked under the stair.
  - **A sleeping golden retriever on the rug** by the hearth, built in code (recipe in section 16):
    - It breathes about 20 times a minute.
    - It gives a deep sigh now and then.
- **Dining:** a log table with benches under an iron chandelier.
- **Kitchen:**
  - Sage-green cabinets, a copper hood and a retro fridge.
  - An island with stools and pendant lights.
- **Bathroom:**
  - Stone walls and floor; a soaking tub.
  - A glass shower with a brass rain head.
  - A live-edge double vanity with vessel sinks, a mirror and sconces.
  - Toilet, towels, rugs, a plant.
- **Mudroom by the east door:** a bench, with coats and boots that **change with the season**.

### Upstairs
- **A twig-railed log stair** to the loft balcony.
- **Main bedroom:** a log bed with a puffy duvet and pillows, nightstands with lamps, a dresser and a round rug.
- **Bunk room:** log bunk beds with two quilts, a ladder, a desk and a little teddy bear.
- **Reading nook** by the east window.
- Hinged doors between rooms, and a loft ceiling seen from below.

### Interior rules
- **No weather indoors:** use plain copies of the log and stone materials (no snow, rain or frost).
- **Lighting:**
  - Warm, cozy and **not too bright**. Use soft lamp shades and a warm fill.
  - **The fireplace flicker drives the room light,** so the walls pulse with the flames.
- **Light pool:** only about 6 real point lights, handed each frame to the lamps and fires that matter most (closest and brightest to the camera), with soft fades.
- **The household's day:** from outside, the cabin looks lived in, because rooms light up when people would use them:

| Room | Lit |
|---|---|
| Great room | 6:24–23:42 |
| Kitchen | 6:12–9:12 and 16:48–21:24 |
| Dining | 7:00–8:18 and 17:36–20:48 |
| Bathroom | 6:24–7:18 and 21:36–22:30 |
| Bedroom | 6:18–6:54 and 21:18–23:12 |
| Bunk room | 19:36–21:12 |
| Nook | 19:12–22:36 |

  - Lamps switch on only when it's dark outside (or very overcast), and fade in and out.
  - Lamp shades and bulbs follow their own room's light.

### Walking (first person)
- **Desktop:** WASD or arrow keys, plus mouse look (pointer lock, or drag). Shift jogs; Esc stops.
- **Phone:** the left thumb is a joystick; dragging on the right looks around.
- **Collisions:** walls, furniture, railings, the chimney, the woodpile, the hot tub and trees. No walking under the deck.
- **Movement:** climbs stairs and porch steps, with gravity.
- **Doors:**
  - They open as you approach and swing into the room, with a creak.
  - The front glass slider slides open.
- **Footsteps:** they match the ground (boards, snow, grass, stone), with a gentle head bob.
- **Camera feel:** smooth. **When the user stops moving the mouse, the camera stops immediately** (no drifting or inertia).
- **URL start position:** `&wp=x,y,z,yaw,pitch` starts walking there.

---

## 10. Fire, smoke and particles (`fire.js`, `particles.js`)

### Fire (hearth and fire pit)
- **Flames:** a ray-marched volume.
  - Turbulence rises through it at the buoyant speed of hot gas, shaped into licking tongues.
  - **Colour:** a blackbody ramp, from ~900 K deep red to ~1400 K yellow-white.
  - **Brightness ∝ T⁴.**
  - Pure emission, blended additively.
- **Puffing:** at f ≈ 1.5/√D Hz (the pool-fire law; D = fire diameter).
  - **One flicker signal** drives flame height, brightness, the room light and the crackle sound.
  - Occasional flare-ups when a pocket of sap catches, with a burst of sparks.
- **Lean:**
  - Outdoors the plume leans downwind by tan θ = u/w, where w ≈ √(g·H·ΔT/T) is the flame's buoyant velocity.
  - In the hearth the chimney draft pulls it straight up and slightly back.
- **Logs:**
  - A cradle of logs in the hearth; a teepee in the pit.
  - The logs char: glowing cellular cracks that breathe, brightest on the undersides.
- **Coals:** a coal bed pulses and stays glowing for minutes after the flames die.
- **Timing:** flames catch over ~4 s and die over ~8 s.
- **Pit smoke:** grey while it burns; thick and white when it dies down or is rained on.

### Precipitation (GPU)
- Rain and snow fall in a volume around the camera, carried by the wind (section 4).
- Rain drops at about 9 m/s; snow falls slowly.
- **None inside the cabin or under its roofs.**
- **Flakes right at the lens:** big, soft and out of focus.
- Rain splashes near the camera.

### Sprite engine
Handles all of the following:
- Chimney smoke (section 4)
- Hot-tub and mug steam
- Lake mist
- Fire, sparks and splashes
- **Drips** from the soaked laundry, the eaves after rain, and thawing icicles
- Fireflies

### Blowing snow and drifts
- **Blowing snow:** dry snow lifts off the surface once the near-ground wind passes about 4–5 m/s, and streams along it in the gusts.
- **Drifting:** builds while the snow is loose and the wind tops about 5 m/s (dry, cold snow drifts most).
  - A long drift in the cabin's lee.
  - A horseshoe drift against its windward face.
  - Bare, scoured corners.
  - Sastrugi ridges carved along the wind.
  - The drift keeps the direction it was built in, and fades only as the snowpack melts.

---

## 11. Shared outdoor surface material (`surface.js`, `terrain.js`, `proc.js`, `textures.js`)

One shader "patch" is applied to everything outdoors, driven by shared uniforms: snow, wet, wind, frost, rain-now, ice and drift.

- **Snow** settles on upward-facing surfaces, with a soft pillowy edge.
- **Rain soaks porous surfaces:** water fills the pores, so wood and stone go darker, more saturated and glossy. Wet leaves get a sheen, not a white blowout.
  - Water runs down vertical faces in streaks.
  - Puddles form in low ground, with raindrop rings.
- **Frost** whitens surfaces on cold, clear mornings.
- **Glitter and glints:** snow glitters; water droplets glint.
- **Aerial perspective** is built in.
- **Recoloured scans:** logs, floor, deck, roof and stone are 2k Poly Haven sets (diffuse, normal and ARM maps) recoloured at load time to the cabin palette using the scan ÷ average × palette method. When you zoom in you must see every crack, knot and nail.
- **Code-drawn textures:** anything not scanned is drawn by code (tileable noise and Voronoi, with a normal map from the same height field), including fabrics, rugs, the water normals and the neon sign.

### Terrain, shaded entirely in code
- Meadow with clover and dry patches.
- Needle-and-moss forest floor.
- Worn dirt near the cabin.
- Pebbly wet shoreline and silt under the water.
- Lichen granite on steep ground.
- Darker distant slopes under the impostor forest.
- Permanent snow on the high peaks.

---

## 12. Wildlife (`birds.js`, `butterflies.js`)

### Birds
Every bird flies **through the air**: ground velocity = its airspeed + the local wind.
- **Coordinated turns:** bank angle φ = atan(V·ω/g).
- **Wings:** two segments (arm and hand).
  - The downstroke takes about 60 % of the beat.
  - The hand folds and sweeps back on the upstroke.
- **Landing:** birds flare (pitch up, wings spread, fast shallow beats).

**Species:**
- **Canada geese:**
  - V formation, north in spring and south in autumn.
  - Followers ride the leader's wingtip upwash at about 35° back.
  - About 2.6 Hz wingbeats, and honking.
- **Mallards:** a drake and two hens dabbling along the shore, bobbing on the real waves and tipping up to feed.
- **Common loon:** rides low mid-lake, dives for about 30 s and surfaces somewhere else. It wails at dusk.
- **Ring-billed gulls:** soar and wheel over the lake. In strong wind they hang over the shore, beak into the wind, airspeed matching it.
- **Black-capped chickadees:** bounding flight (flap bursts, closed-wing glides). They visit the feeder, hop and turn.
- **Northern cardinals:** a red male and a buff female, staying all winter.

### Butterflies
- **Species:**
  - **Monarch:** flap-and-glide flight; July–September.
  - **Cabbage white:** fluttery; May–September.
  - **Mourning cloak:** April, then again in late summer.
- **When they fly:** only in sunshine above ~13 °C, never in rain. They settle out of the wind above ~5.5 m/s.
- **Flight:** a jinking random walk. Each downstroke kicks the body up and forward, so it bobs with the beat. Own airspeed 1–3 m/s, carried by the local wind.
- **Rest:** they visit flowers and bask, wings slowly opening and closing.
- They stay 0.5–1 m above the meadow.

---

## 13. Cameras, shots and modes (`cameras.js`)

### Free orbit
- OrbitControls **without damping**, so it stops the moment you let go.
- Never goes below the ground.
- Wider field of view on portrait screens.

### Cinematic shots
Each shot is a slow dolly with its own lens (field of view) and a 12–16 s duration:

| Shot | Label |
|---|---|
| lake | Across the lake |
| water | Waterline (camera skimming the waves) |
| dock | The dock |
| porch | Porch |
| window | Through the glass |
| pines | From the shore |
| chimney | Chimney |
| laundry | Laundry line |
| firepit | Fire pit (framed between the chairs) |
| canoe | The canoe |
| hearth | By the fire (inside) |
| meadow | In the meadow (frames the meadow and butterflies, not the lake) |
| gusts | Gusts on the hills |
| aerial | Aerial |
| macro | Leaf macro |
| feeder | Bird feeder |
| snowman | Snowman |

- **Guided tour:** plays the shots in a sequence (lake, macro, water, canoe, porch, window, hearth, feeder, snowman, meadow, dock, pines, gusts, chimney, laundry, firepit, aerial). It skips shots that make no sense right now (for example the snowman in summer).
- At the end of a single shot, control returns to the user without a jump.

### The hero leaf macro
- A curled maple leaf on a low branch by the porch steps.
- **Raindrops on it:** they land, merge, slide down the midrib, hang at the tip, swell and fall.
  - Contact-line pinning until gravity along the slope wins: pinning volume ≈ 1.4·10⁻⁷ m³; a drop detaches at ≈ 1.1·10⁻⁶ m³.
- **Optics:** the drops refract the scene (transmission, IOR 1.33). They freeze in the cold. Dew forms on still, humid mornings.
- **Motion:** the leaf is a stiff ~2.8 Hz spring on its stem, bent by the local gust and bounced by drop impacts.
- **Season:** the leaf's colour follows the season; a brown leaf hangs on through winter.
- **Camera:** low and grazing along the leaf toward its tip, with shallow depth of field, so the drops read as lenses against the lake.

### Modes
- **Year in 60 seconds:** sweeps the whole year at 15:30, with a big serif date label.
- **Run the clock:** time passes.
- **Walk inside:** first person (section 9).
- **Clip mode** (for screen recording):
  - A hands-free tour.
  - A title card: thin italic serif "The", over heavy bold gold "CHRISTMAS BUNKER", over "made with code & weather — by **zhod**".
  - A small "ZHOD" corner bug.
  - A gold italic caption per shot. Captions can vary by season, for example:
    - lake (winter): "Snow on the water. Smoke from the chimney."
    - macro: "Every drop holds the light."
    - hearth: "Nothing is louder than a quiet fire."
  - A black beat on every cut.
  - Esc or touching the camera ends it.
- **Frame button:** Full / 9:16 / 4:5 / 16:9 recording frames.
- **H** hides the whole UI (or double-tap on a phone).

---

## 14. UI (`index.html`)

- **Fonts:** Fraunces (name, dates) and Inter (controls), from Google Fonts.
- **Theme:** dark frosted-glass panels over the full-screen 3D view, with warm cream text.
- **Seasonal accent colour:** ice blue in winter, blossom in spring, leaf green in summer, maple in autumn.

### Intro screen
- The name and a one-line pitch.
- A real **loading progress bar**.
- Two buttons: "Enter with sound" and "Enter quietly".
- A tip line.

### Header (top left)
- The name, then "21 December · 17:12 · Winter".
- Tool buttons on the right: Conditions (phone only), Sound, Frame, Hide, Help.

### Conditions panel (right)
- **Rows:** air temperature and feels-like, precipitation, wind with gusts (km/h), humidity, snow depth, lake ice, indoor temperature / heating, fire, and similar.
- The notes cards (section 3).

### Camera panel (left)
The shot list (section 13).

### Bottom dock
- **Season chips:** Winter, Spring, Summer, Autumn, plus **Today** (the user's real date and time).
- **Day-of-year slider:** a gradient track through the season colours, with month labels.
- **Time-of-day slider.**
- **"Colder ↔ warmer" slider.**
- **Weather chips:** Clear, Cloudy, Fog, Light, Heavy, Storm, with temperature-aware labels.
- **Actions:** Guided tour, Clip mode, Year in 60 seconds, Run the clock, Walk inside, Neon colour.

### Other UI
- **A help dialog** explaining the rules in plain words: snow vs rain by temperature, soaking, heating and the fire, neon at dusk, the snowman, H to hide.
- **Phone layout:**
  - The dock becomes a bottom sheet.
  - The shot chips scroll horizontally.
  - Panels collapse.
  - No horizontal page scroll; safe-area insets respected.

### URL parameters (also used by your tests)
`?season=winter|spring|summer|autumn`, `&hour=17.5`, `&wx=clear|cloudy|fog|light|heavy|storm`, `&shot=<name>`, `&q=low|high`, `&ui=0`, `&fixed=1` (no auto resolution), `&wp=x,y,z,yaw,pitch`, `&tm=agx|aces|neutral`, `&capture=1` (the world advances only on `window.__step(dt)`, so clips can be rendered frame by frame on a slow machine).

---

## 15. Sound (`audio.js`): procedural Web Audio, soft and low

All synthesised:
- **Wind:** what the listener hears is the wind where they stand, gusts and lulls included.
- **Leaf rustle** when a gust reaches the trees around you.
- **Rain** on the ground and on the roof (louder under the roof), plus close individual drops.
- **Drips** after rain and during a thaw.
- **Lake lapping:** louder near the shore and in wind, silent under ice.
- **Fire crackle,** following the flicker signal.
- **Thunder,** delayed by distance.
- **Wind chimes,** only when the simulated tubes collide.
- **Creaks:** the rocking chair and doors.
- **Footsteps** by surface.
- **Birdsong with real call shapes:**
  - Goose: a nasal two-note honk.
  - Mallard hen: descending quacks.
  - Loon: a slow rise, hold, fall.
  - Gull: a laughing "kee-ow".
  - Chickadee: "fee-bee" and "chick-a-dee-dee".
  - Cardinal: down-slurred "cheer cheer".
- **Night sounds:** crickets, frogs and an owl at night; frozen lake ice "singing" on cold nights.
- **Snow muffles** high frequencies, and being indoors muffles more.
- **Valley reverb** from a generated impulse response.

---

## 16. Hero asset recipes (all built in code)

These are the assets most likely to look cheap. Give them the most care.

1. **Canoe**
   - **Real dimensions:** 4.88 m (16 ft) long, 0.86 m beam, 0.33 m deep amidships, ends rising to about 0.55 m. About 30 kg.
   - **Hull:** lofted through about 24 cross-sections.
     - Each section is a shallow rounded arch.
     - Width follows a smooth plan curve with a fine entry at each end.
     - The sheer line sweeps up toward the bow and stern.
     - An outer skin of red canvas with a slight sheen, and an inner skin about 8 mm inside it.
   - **Inside:**
     - About 40 half-round cedar ribs at 6.5 cm spacing, following the inner section.
     - Cedar planking (a scan texture or code-drawn strips).
     - Inwales and outwales, small decks at both ends, two thwarts and a carved centre yoke.
     - Two cane seats with the weave drawn in code.
     - Brass stem bands, and a paddle stowed inside.
   - **Waterline:** compute the draft from the displaced volume. It is only a few centimetres; check it numerically.
2. **Foliage atlas** (rendered at load time into a 2048² texture, 1024² in low quality)
   - Build each cell's subject in code:
     - **Balsam fir spray:** flat, two-ranked needles on a stem.
     - **White spruce spray:** stiff needles all round the stem, drooping with upturned tips.
     - **White pine:** soft tufts of long needles in bundles of five.
     - **Leaves:** a five-lobed maple, an ovate serrated birch and a round aspen, each with veins drawn into it.
     - **Serviceberry:** white blossom clusters.
     - **Bare twigs:** a branching (L-system) twig card.
   - Render each into its cell with an orthographic camera. Write colour and alpha, plus normals into a second texture.
   - Soften the alpha edges. Bleed the colour into the transparent pixels so mipmaps don't get dark fringes.
   - Seasons tint the atlas in the shader. Never render one atlas per season.
3. **Recoloured scan textures** (2k Poly Haven sets for logs, floor planks, deck, slate roof, river stone and ground)
   - At load, draw each diffuse map into a canvas or render target, and find its average colour from a tiny downsample.
   - Multiply every pixel by palette colour ÷ average, in linear light.
   - Keep the normal and ARM (ambient occlusion, roughness, metal) maps as they are.
4. **Furniture and props** (soft, rounded "animated film" proportions, at real-world sizes)
   - **Chesterfield:** a rounded body with deep diamond tufting (displacement plus buttons), rolled arms from an extruded scroll profile, bun feet, and worn leather with cracks and lighter wear on the edges.
   - **Rocking chair:** spindles and curved rockers from tube geometry.
   - **Soft things:** puffy pillows, duvets and quilts as displaced, rounded grids.
   - **Wicker basket:** a lathe shape with the weave drawn as a texture.
   - **Everything else:** fire-pit stones, a tree stump, the axe, a bucket, mugs, lamps, instanced books, presents.
   - Build each once and instance shared copies. Outdoor copies get the weather patch; indoor copies stay dry.
5. **Sleeping golden retriever**
   - About 1 m long, curled on its side with its nose near its tail.
   - Built from smoothly blended shapes (signed-distance blobs meshed at load with three's MarchingCubes, or merged capsules with smoothed normals):
     - a head with a short muzzle and soft floppy ears
     - chest and belly
     - tucked legs
     - a feathered tail
   - **Coat drawn in code:** golden strands, darker along the back, cream on the chest and feathering. Add a few offset fur shells on desktop.
   - **Breathing:** about 20 breaths a minute lift the ribcage in the vertex shader, with an occasional deep sigh.

---

## 17. Process and acceptance

**Phases (crosscheck after each one):**
1. World, terrain, lake and layout.
2. Climate, seasons and weather.
3. Wind, then everything that moves in it.
4. Water and floating objects.
5. Trees and grass.
6. Cabin exterior and props.
7. Interior and walking.
8. Fire, smoke and particles.
9. Wildlife.
10. Light, the lighting table and post-processing.
11. Cameras and UI.
12. Sound.
13. Hero assets in code (canoe, foliage atlas, furniture, the dog), then a polish pass on how they look.
14. A final audit against every line of this spec.

**After each phase:**
- Render headless screenshots (Playwright + Chromium) of the affected shots in winter, spring, summer and autumn, in clear, rain and storm, at day, golden hour and night. Look at them critically.
- Run an automated check:
  - Scan every object for NaN or invalid matrices.
  - Check that no prop's base is below the ground or the waterline (except things meant to float), and that floating things sit at a believable draft.
  - Check that walking reaches every room, climbs the stairs and opens the doors.
  - Check there are no console errors.
- Fix what's missing, then re-render.

**Final report:**
- A README listing the files, controls, URL parameters and asset credits.
- An honest list of what you verified, and how.
- What you could not verify (for example real-GPU smoothness).
- What you would improve next.

### Acceptance checklist
1. All four seasons are unmistakable at a glance:
   - **Winter:** deep pillowy snow, a frozen lake, the fire lit, icicles, frosted glass, the snowman, Christmas decorations.
   - **Spring:** melting patches, ice floes, blossom, birds returning.
   - **Summer:** lush meadow, lilies, butterflies, fireflies.
   - **Autumn:** species-correct colours, leaves falling and floating, geese flying south.
2. A storm visibly moves **everything:** trees shake hard in rhythm with gusts you can see crossing the meadow and the water, the canoe pitches and tugs its line, waves build with whitecaps and shore spray, the flag snaps, chimes ring, and rain sheets sweep across.
3. Rain makes things look soaked: dark, glossy wood and stone, streaks on walls, puddle rings, heavy dripping laundry, and drops on the hero leaf.
4. You can walk into every room. It's furnished, warm and cozy, and **not over-lit**. The fire lights the room in time with the flames.
5. Nothing floats in the air or sits in the water by mistake. The canoe floats at a real waterline.
6. Camera movement is smooth and stops instantly when input stops. The frame rate holds on a laptop and a phone.
7. The overall look reads as a polished animated film: rounded, warm, rich light and sun shafts, and textures that hold up when you zoom in.
