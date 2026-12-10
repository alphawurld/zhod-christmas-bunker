# Add-on: look development comes first (do not stop until it looks right)

This add-on raises the bar on how the build looks. Where it asks for more than the main prompt, follow this add-on.

**Why it matters:** people judge this build in the first second by how it looks. Working systems that look like an old video game have failed. Three areas decide the look:
- the trees
- the lighting and colour grade
- the cozy interior

These only get good by rendering, looking, criticising and fixing, again and again. Treat them as the most important work in the project. Spend real time on them, not what's left over at the end.

## The target

- **Real light, materials, scale and motion,** as close to real as a browser allows, with the appealing, slightly idealised shapes of a high-end animated film (section 0 of the main prompt).
  - Picture a frame from a feature film's environment team: you believe the light, the wood grain, the snow and the water, even though the shapes are a little rounder and more inviting than life.
- **Every frame is good enough to post as a still,** at any time of day, in any season and any weather.

## You must see your own work

- Render real frames in headless Chromium with Playwright, using `&capture=1` and `window.__step(dt)` so every frame is repeatable. **Open each image and look at it.**
- Software rendering is slow but fine for stills. Say which renderer you used.
- **If you cannot view images, stop and say so.** Don't guess at how something looks.
- If you can browse the web, find real photos to compare against:
  - each tree species
  - a log-cabin living room at night by the fire
  - a frozen lake at dusk
  - a summer lake at golden hour
  - a wet wooden porch in rain

  Put them next to your frames.

## Build a look-dev harness in phase 1, and use it after every phase

- **A script** (for example `tools/lookdev.mjs`) renders a fixed list of frames at 1920×1080 and at phone size (390×844, pixel ratio 2) into `lookdev/pass-NN/`.
- **A contact sheet:** an HTML page that shows each frame next to the same frame from the previous pass.
- **Repeatable:** fixed seeds, time, wind and weather. The same code gives the same frame every run.
- **Numbers:** the checks below, written for each frame to `lookdev/pass-NN/metrics.json`.

### The frame list (minimum)

| # | Shot | Season | Hour | Weather | Notes |
|---|---|---|---|---|---|
| 1 | lake | winter | 16:30 | clear | the hero frame |
| 2 | lake | summer | 11:00 | clear | |
| 3 | lake | autumn | 8:00 | fog | |
| 4 | lake | spring | 18:00 | light rain | |
| 5 | lake | winter | 21:00 | clear | neon on, fire lit |
| 6 | lake | winter | — | storm (blizzard) | |
| 7 | water | summer | 19:30 | — | |
| 8 | porch | winter | 17:00 | light snow | |
| 9 | pines | autumn | 15:00 | — | |
| 10 | meadow | summer | 10:00 | — | |
| 11 | aerial | autumn | 14:00 | — | |
| 12 | macro | spring | — | light rain | |
| 13 | hearth | winter | 20:00 | — | fire and lamps on |
| 14 | great room seen from the loft | winter | 22:00 | — | |
| 15 | kitchen | winter | 7:30 | — | dawn light plus lamps |
| 16 | kitchen and dining | summer | 13:00 | — | daylight only |
| 17 | main bedroom | — | 22:00 | — | bedside lamps |
| 18 | bunk room | — | 20:00 | — | |
| 19 | bathroom | — | 7:00 | — | |
| 20 | walking view from the front door looking in | winter | dusk | — | |

Also render:
- the tree turntables (Priority 1)
- the day-cycle strips (Priority 2)
- 3-second motion clips (see "Everywhere else")

Whenever a problem shows up somewhere the list doesn't cover, add a frame for it.

## How each pass works

1. **Render** every frame.
2. **Look** at each one at full size, and write a critique in `lookdev/pass-NN/notes.md`:
   - **A "fresh eyes" sentence:** describe the frame as a stranger would. If any of these words fit, the frame isn't done: plastic, CG, video game, toy, flat, blobby, floaty, empty, muddy, washed out, over-lit.
   - **Scores from 1 to 10** for:
     - shape and silhouette
     - materials and texture
     - light and shadow
     - colour and grade
     - believable scale
     - life and detail
     - composition
   - **The problems, worst first.** For each one, give the likely cause and the fix you'll try.
3. **Fix** the worst problems first, starting with the ones that show in the most frames.
4. **Re-render** and compare before and after, side by side.
   - Keep a change only if it improves the frames it touches.
   - Revert anything that makes another frame worse.
5. **Re-check performance.** The frame rate must still meet the main prompt's budget.

## When you may stop

All of these, at the same time:
- Every frame scores **9 or more in every category,** under honest critique.
- **Every numeric check below passes.**
- **Two passes in a row** find nothing worse than "minor".
- **The performance budget still holds.**

**Expect 10 or more passes.** If you finish in fewer than 5, you probably weren't looking closely enough.

**If something stays below 9:** keep working on it. You may report it as a known weakness only after you've tried at least three genuinely different approaches. Include the frame, what you tried, and why it fell short.

## Not allowed

- Hiding a problem with darkness, fog, blur, depth of field, bloom, vignette, camera framing, or by removing the feature.
- Lowering desktop quality to pass a performance check.
- Saying something looks good without having looked at the rendered frame.
- Grading your own work with words like "perfect" or "photoreal". Show the contact sheet and the numbers instead.

---

## Priority 1: trees

**Turntable harness:**
- Each species alone on a neutral ground: at noon, and backlit at golden hour.
- From 8 directions (including from below and from above) and at 3 distances (3 m, 15 m, 60 m).
- Then a mixed group as it stands in the scene.
- Each deciduous species also in all four seasons.

**A tree passes when:**
- **The species is recognisable from its silhouette alone at 60 m** (the table in section 7 of the main prompt).
- **No cards show:** no edges, flat planes or repeated stamps from any of the 8 directions, including in the aerial shot.
- **The crown is full:**
  - Sky shows through the outer crown only in small gaps, never as big holes through the middle.
  - No clumps floating apart from their branches.
  - No bare sticks poking out, except where the real species shows them (white pine's open layers; deciduous twigs in winter).
- **The trunk is right:**
  - It tapers, and flares into the ground with roots.
  - Branches get thinner toward their tips.
  - It neither floats nor sinks.
- **Light inside the crown:**
  - The inside is darker than the outside (self-shadowing and ambient occlusion).
  - The sun side is warmer and brighter; the shade side is bluer.
  - Backlit needles and leaves glow, subtly, never neon.
- **The colours are believable:**
  - Conifers are deep blue-green, never lime or grey.
  - Autumn colours are right for each species (maple red-orange; birch and aspen gold), with variation between trees and within each tree.
  - No two neighbouring trees are identical.
- **Nothing shimmers:**
  - With the camera still and the wind off, two consecutive frames are identical in the crown.
  - During a slow pan, distant foliage doesn't sparkle.
- **The impostor swap is invisible:** render the same tree just before and just after the switch distance. The difference should be hard to spot.
- **Motion reads right:** big trees sway heavily; leaves are lively; aspen leaves quake.

## Priority 2: light and colour grade

**Day-cycle strips:** render the lake shot once an hour for all 24 hours, in winter and in summer, clear. Lay each set out as a strip.
- **Smooth changes:** exposure and colour change smoothly from hour to hour, with no jumps between rows of the lighting table.
- **Each time of day reads true:**
  - **Golden hour:** warm, low sun, long shadows.
  - **Midday:** neutral, not yellow.
  - **Blue hour:** deep blue sky, warm windows.
  - **Night:** moonlit blue-grey, still readable, never black.
- **The horizon:** fog matches the sky behind it, with no hard line where the terrain meets the sky.
- **No banding** in the sky or the fog. Add dither.

**Numeric checks per frame** (8-bit display values, measured after the whole post-processing chain):
- **Clipping:** under 0.5 % of pixels have any channel at 255.
  - Not counted: the sun, flames, bulbs, neon and tiny specular glints.
- **Crushed blacks:** under 1 % of pixels have all channels under 4.
  - Not counted: the night sky.
- **Snow:**
  - Fresh snow in sun sits around 215–245 and still shows texture.
  - Snow in shade is clearly bluer than snow in sun.
- **Daylight shadows:**
  - 2 to 3 stops darker than sunlit surfaces.
  - Tinted blue by the sky, never pure black.
- **Saturation:**
  - Stays within the grade.
  - Foliage and the red canoe never look neon.
- **Colour temperature:**

  | Light | Should read as |
  |---|---|
  | Sun at noon | about 5,500 K |
  | Sun at golden hour | about 3,000 K |
  | Lamps | 2,400–2,700 K |
  | Fire and candles | about 1,900 K |
  | Moonlight | cool |

- **Sun shafts:** a gentle accent at golden hour and in mist; invisible at clear midday.
- **Steady exposure:** no pumping between frames of a still shot.

## Priority 3: the cozy interior

- **Brightness at night:**
  - Mean frame brightness around 20–35 % (display values).
  - Only bulbs, flames and candle tips reach white.
  - Light pools are warm and fall off by two stops or more into the corners.
  - Cozy, never a showroom or an office.
- **Lamp light comes from the bulb:**
  - Every lamp has a shade or glass.
  - Its light lands where the bulb is: pools on tables, scallops on walls.
- **The fire lights the room:** the hearth side is warm and flickering; the far side is cooler.
- **Contact:**
  - Every piece of furniture sits on the floor with a soft contact shadow.
  - No gaps, floating rugs or z-fighting.
- **Scale** (check in code; metres):

  | Item | Size |
  |---|---|
  | Door height | 2.03 |
  | Door width | 0.81–0.91 |
  | Kitchen counter height | 0.91 |
  | Dining table height | 0.75 |
  | Seat height | 0.43–0.48 |
  | Top of the bed | 0.55–0.65 |
  | Stair riser | 0.19 or less |
  | Stair tread | 0.25 or more |
  | Headroom (everywhere you walk, including under the loft) | 2.1 or more |

- **Materials hold up at arm's length** (walk mode, 0.5–1 m from a surface):
  - wood grain and knots
  - leather creases and sheen
  - fabric weave, with soft fuzz on the edges
  - stone with depth
  - no visible tiling repeats
  - no blurry or stretched textures (at least 512 texels per metre within 3 m of the camera)
- **Lived-in:**
  - No wall wider than about 2 m is bare, unless it's glass.
  - Shelves hold books and objects. There are mugs, blankets, boots, a book left open.
  - Every room tells you who lives there.
- **Daylight inside:**
  - Sunlight through the windows lands as real patches on the floor that move with the hour.
  - The room's light is soft and comes from the windows.
- **Windows:** at night they reflect the room faintly; by day you see the outdoors through them.

## Everywhere else

- **No faceted curves** on any silhouette at 1080p. Add segments or fix normals where it shows.
- **Every hard edge is bevelled** enough to catch a highlight.
- **No visible texture repeats** on the terrain, logs, roof or floor. Break up the tiling with variation and detail.
- **Water, snow and wet surfaces** get the same scrutiny as the trees.
- **Motion clips:** render 3-second clips with a still camera in calm, breezy and storm wind.
  - Motion must read as physical: weight, inertia and timing.
  - No popping, jitter or sliding.

## Final report

Include:
- the final contact sheet: every frame, first pass next to last pass
- the metrics table
- the frame rate on desktop and in low quality
- an honest list of what still looks weakest
