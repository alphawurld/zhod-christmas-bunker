# Look development: final report

The look add-on asks for a final report with the contact sheet (first pass beside last), the metrics table, the frame rate on desktop and in low quality, and an honest list of what still looks weakest. This is that report.

**The look has not reached the bar the add-on sets.** Its stopping conditions are not met:

- No frame scores 9 in every category. The latest scores are 4 to 8, mostly 6 and 7 (section 4).
- Two numeric checks fail in the lake frame at winter noon: daylight shadows are about one stop where the add-on asks for 2 to 3, and the snow in shade is not bluer than the snow in sun (section 3).
- The last three passes were partial (only the frames whose code changed), so "two passes in a row with nothing worse than minor" has not been reached.
- The frames are 640x360 on a software renderer, not 1920x1080 on a GPU. A 1080p subset was planned and not rendered. Three 1080p frames cost about 12 minutes on this renderer and the report was due, so the check "no faceted curves on any silhouette at 1080p" has not been made at that size. The 640x360 frames show no faceting on the nearest silhouettes, which is not the same thing.
- Sun shafts show at a clear winter noon (section 3), where the add-on allows them only at golden hour or in mist.

The site is complete and its checks pass (`VERIFICATION.md`); this report is about how it looks.

## 1. How the passes were made

- **Renderer.** Headless Chromium 1.65.1 through Playwright with SwiftShader, the software renderer, on two CPU cores. There is no GPU in this sandbox. A page takes 110 to 127 s to boot; a 640x360 frame takes 12 to 241 s (median 37 s over the 147 frames of passes 01 to 07; the slowest are the first frames after a boot) to draw, a 480x270 frame about 30 s.
- **Sizes.** Passes 640x360; day strips and motion clips 480x270; phone frames 390x844 at pixel ratio 2.
- **Pass 07 and the final check.** Pass 07 changed nothing in the look. It covers the add-on's checks that had no evidence, and its final check found two faults, both fixed and re-run. A butterfly could sit 6 to 12 cm above the 0.5 to 1 m band the brief sets (its height is now clamped to the band). The porch test left a storm wind in the wind field, which carried a gull and a chickadee under the terrain during the 58-second walk test (the test now restores the whole weather state, flying birds keep 0.5 m above the ground, and a gull heading for the shore in a gale flies faster than the gale). On the fixed code 19 of 19 module tests pass, in summer and in autumn. The frames of pass 07 were re-rendered on the fixed code; the fixes do not touch anything they show.
- **The winter frames on the final code.** The snow and the lake ice were reworked after pass 07, so every winter frame of the composite was rendered again on the final code and looked at: 22 frames of the pass list, 3 phone frames and the 24-hour winter strip. They carry `final` in the scores table; the summer and autumn frames were not rendered again.
- **Passes.** Seven, in `lookdev/pass-01` to `pass-07`. 01, 02 and 03 are full passes of 30 to 32 frames. 04, 05 and 06 are partial: the frames whose code changed, plus the check pairs. 07 holds two sun-shaft pairs at midday, four close-ups of the interior materials, one daylight frame and the final check on the final code.
- **The composite.** `lookdev/pass-final/` holds the latest version of every frame (48 frames); `SOURCES.md` there says which pass each frame comes from. It is a composite, not one render.
- **Critiques.** `lookdev/pass-0N/notes.md` holds, for every frame, a fresh-eyes sentence, the seven scores and the problems. This report does not repeat them all.
- **What a frame depends on.** Water, smoke, sway, birds and clouds are simulations, and the output dither is seeded by the frame time. A fresh page that renders the same views in the same order gives the same frames; a run resumed after the time limit starts a new page and can differ slightly.

## 2. The final contact sheet

`lookdev/contact_final_01.png` shows every frame with pass 01 on the left and the composite on the right; `lookdev/contact_final_01.html` is the same sheet as a page. The sheets between passes are `contact_02_01.png`, `contact_03_01.png`, `contact_03_02.html`, `contact_04_03.html` and `contact_05_04.html`.

What changed between the first and the last version, in the order the work was done:

1. **Interior light (passes 01 to 03).** The rooms were 2 to 3 times too dark (f16 at 6.65 % mean, 13.3 % of its pixels crushed). Window area lights, a floor bounce, a per-room lamp bounce and a base fill were added; lamps became bright in absolute terms, and the exposure drops when the camera is inside a lit room. The eight night and dawn frames now sit between 22.3 % and 33.9 % (section 7).
2. **Lake ice (passes 01 to 02).** The ice was a network of dark veins on a pale sheet; it is now wind-packed snow with faint cracks and bare-ice patches.
3. **Smoke, fog and rain (passes 01 to 03).** Cotton-ball smoke became a soft plume; the fog and rain horizon was too white and was darkened.
4. **Framing (passes 01 to 03).** The porch, loft and front-door cameras were moved; the first porch camera stood behind the Christmas tree.
5. **Conifers (passes 01 to 05).** See section 5.
6. **Floor and wall junctions (passes 03 to 06).** A blue strip at the wall base, black notches along the roof line and holes at the thresholds were found and closed. The last one took a ray cast through the pixels to find: the wall's centre line is at x = 7.0, so the floor stopped 12.5 cm short of the first log's flat bottom.
7. **Hearth exposure (passes 03 to 04).** 35.82 % to 31.29 %.
8. **Snow and lake ice (after pass 07).** The frozen lake was 92 % bare ice mirroring the sky, which read as a flat plane. It is now snow tongues over dark ice, and the ground has drifts, broad swells and wind crust (section 10, item 5).

## 3. The metrics table

The table is `lookdev/pass-final/metrics.md`, measured on the 8-bit frames after the whole post chain. "Snow sun / shade" is the probe's mean colour where the frame has one, otherwise the 90th and 15th percentile of brightness. "Shadow stops" is the probe: the same instant drawn with and without cast shadows, read from the HDR buffer. "Sky flat %" is the share of horizontally adjacent pixels in the top quarter that are identical; with the dither it is 2 to 29 %, where a smooth sky without dither would read near 100 %.

| frame | size | clip % | clip area % | crushed % | crushed, no sky % | mean % | mean sat | snow sun / shade | shadow stops (probe) | p95/p20 (est.) | bright CCT | mean CCT | sky flat % |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| d01_sunpatch_summer_1700 | 640x360 | 0.0 | 0.0 | 0.101 | 0.101 | 21.71 | 0.464 | - | - | 1.23 | 5215 | 4568 | 4.1 |
| f01_lake_winter_1630 | 640x360 | 0.008 | 0.0 | 0.0 | 0.0 | 32.24 | 0.231 | - | - | - | 4414 | 8564 | 15.9 |
| f02_lake_summer_1100 | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 34.15 | 0.383 | - | - | 1.43 | 6257 | 8028 | 11.7 |
| f03_lake_autumn_0800_fog | 640x360 | 0.005 | 0.0 | 0.0 | 0.0 | 40.58 | 0.167 | - | - | 1.51 | 6616 | 6878 | 14.0 |
| f04_lake_spring_1800_rain | 640x360 | 0.005 | 0.0 | 0.0 | 0.0 | 36.16 | 0.239 | - | - | 1.82 | 6619 | 6893 | 14.8 |
| f05_lake_winter_2100 | 640x360 | 0.022 | 0.0 | 0.0 | 0.0 | 23.18 | 0.611 | - | - | - | 4563 | 14889 | 14.2 |
| f06_lake_winter_storm | 640x360 | 0.001 | 0.0 | 0.0 | 0.0 | 30.45 | 0.209 | 148.8 / 136.3 (p90/p15) | - | 1.31 | 6709 | 7167 | 15.3 |
| f07_water_summer_1930 | 640x360 | 0.015 | 0.0 | 0.0 | 0.0 | 29.11 | 0.274 | - | - | - | 5012 | 7523 | 24.4 |
| f08_porch_winter_1700_snow | 640x360 | 0.459 | 0.047 | 0.013 | 0.013 | 44.55 | 0.354 | 161.3 / 133.9 (p90/p15) | - | - | 4115 | 4101 | 5.1 |
| f09_pines_autumn_1500 | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 27.46 | 0.364 | - | - | 1.34 | 7906 | 7137 | 12.2 |
| f10_meadow_summer_1000 | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 33.57 | 0.463 | - | - | 0.72 | 5194 | 5631 | 3.2 |
| f11_aerial_autumn_1400 | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 26.81 | 0.442 | - | - | 1.09 | 5036 | 6651 | 2.1 |
| f12_macro_spring_rain | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 29.17 | 0.36 | - | - | 0.83 | 7660 | 7261 | 9.6 |
| f13_hearth_winter_2000 | 640x360 | 0.177 | 0.014 | 0.0 | 0.0 | 33.92 | 0.663 | - | - | - | 3222 | 2509 | 4.6 |
| f14_greatroom_from_loft_winter_2200 | 640x360 | 0.18 | 0.016 | 0.168 | 0.168 | 30.1 | 0.584 | - | - | - | 3287 | 2744 | 7.5 |
| f15_kitchen_winter_0730 | 640x360 | 0.01 | 0.0 | 0.093 | 0.093 | 27.96 | 0.865 | - | - | - | 2546 | 2144 | 3.2 |
| f16_kitchen_dining_summer_1300 | 640x360 | 0.0 | 0.0 | 0.079 | 0.079 | 23.64 | 0.436 | - | - | 1.27 | 4128 | 4542 | 3.7 |
| f17_bedroom_winter_2200 | 640x360 | 0.016 | 0.0 | 1.285 | 1.285 | 24.78 | 0.698 | - | - | - | 2931 | 2439 | 4.1 |
| f18_bunk_winter_2000 | 640x360 | 0.0 | 0.0 | 0.748 | 0.748 | 22.29 | 0.733 | - | - | - | 3099 | 2552 | 3.8 |
| f19_bath_winter_0700 | 640x360 | 0.0 | 0.0 | 0.033 | 0.033 | 30.72 | 0.558 | - | - | - | 4045 | 3312 | 6.4 |
| f20_front_door_winter_dusk | 640x360 | 0.004 | 0.0 | 0.214 | 0.214 | 24.23 | 0.684 | - | - | - | 3370 | 2608 | 2.2 |
| m01_logs_closeup | 640x360 | 0.0 | 0.0 | 0.086 | 0.086 | 30.04 | 0.701 | - | - | - | 2581 | 2317 | 11.4 |
| m02_leather_closeup | 640x360 | 0.0 | 0.0 | 0.003 | 0.003 | 21.41 | 0.83 | - | - | - | 2363 | 1700 | 4.0 |
| m03_fabric_closeup | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 26.42 | 0.633 | - | - | - | 3319 | 2853 | 7.7 |
| m04_stone_closeup | 640x360 | 0.0 | 0.0 | 0.157 | 0.157 | 38.81 | 0.633 | - | - | - | 4264 | 2912 | 2.5 |
| sheet | 1310x2454 | 0.08 | 0.0 | 0.044 | 0.044 | 31.4 | 0.366 | - | - | - | 6349 | 6280 | 17.7 |
| v01_door_threshold | 640x360 | 0.0 | 0.0 | 0.009 | 0.009 | 58.36 | 0.303 | 240.3 / 207.8 (p90/p15) | - | 1.5 | 6088 | 5419 | 8.1 |
| v02_slider_threshold | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 38.97 | 0.393 | - | - | 1.63 | 5722 | 4682 | 9.9 |
| x01_shafts_off | 640x360 | 0.006 | 0.0 | 0.0 | 0.0 | 33.91 | 0.22 | - | - | - | 4442 | 8656 | 15.6 |
| x01_shafts_on | 640x360 | 0.006 | 0.0 | 0.0 | 0.0 | 34.26 | 0.218 | - | - | - | 4478 | 8669 | 15.6 |
| x02_shafts_off | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 34.28 | 0.382 | - | - | 1.44 | 6265 | 8024 | 11.7 |
| x02_shafts_on | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 34.24 | 0.383 | - | - | 1.43 | 6251 | 8028 | 11.6 |
| x03_steady_a | 640x360 | 0.03 | 0.0 | 0.0 | 0.0 | 33.08 | 0.264 | - | - | - | 5009 | 9327 | 15.5 |
| x03_steady_b | 640x360 | 0.028 | 0.0 | 0.0 | 0.0 | 33.13 | 0.263 | - | - | - | 5002 | 9326 | 16.0 |
| x04_det_a | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 29.57 | 0.363 | - | - | 1.67 | 6321 | 8219 | 11.1 |
| x04_det_a_rep | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 29.6 | 0.362 | - | - | - | 6319 | 8209 | 11.1 |
| x04_det_b | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 29.55 | 0.362 | - | - | 1.67 | 6329 | 8235 | 10.9 |
| x05_clipcam | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 29.51 | 0.466 | - | - | 2.2 | 6667 | 8320 | 13.7 |
| x06_meadow_summer_1000 | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 23.88 | 0.581 | - | 2.65 (retain 0.096/0.173/0.368, black 0 %) | 1.7 | 5194 | 6286 | 2.3 |
| x07_snow_noon | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 68.52 | 0.154 | 226,225,229 / 166,170,185 | 2.29 (retain 0.173/0.252/0.418, black 0 %) | 1.85 | 6651 | 6744 | 2.7 |
| x08_snow_noon_lake | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 56.88 | 0.213 | 214,218,224 / 155,159,154 | 0.89 (retain 0.4/0.485/0.577, black 0 %) | 1.58 | 6785 | 7137 | 17.3 |
| x09_shafts_golden_off | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 35.22 | 0.344 | - | - | 1.27 | 6852 | 11031 | 29.1 |
| x09_shafts_golden_on | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 36.13 | 0.322 | - | - | 1.31 | 6886 | 10327 | 26.2 |
| x10_shafts_mist_off | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 57.26 | 0.122 | - | - | 1.55 | 6624 | 6587 | 16.0 |
| x10_shafts_mist_on | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 57.33 | 0.12 | - | - | 1.54 | 6617 | 6580 | 16.3 |
| x11_shafts_noon_off | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 36.96 | 0.473 | - | - | 0.94 | 6599 | 17209 | 15.9 |
| x11_shafts_noon_on | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 37.0 | 0.472 | - | - | 0.94 | 6599 | 17147 | 16.0 |
| x12_shafts_noon_winter_off | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 44.25 | 0.322 | 242.0 / 202.0 (p90/p15) | - | 1.71 | 7000 | 10599 | 29.3 |
| x12_shafts_noon_winter_on | 640x360 | 0.0 | 0.0 | 0.0 | 0.0 | 45.71 | 0.294 | 242.0 / 202.2 (p90/p15) | - | 1.69 | 6998 | 10018 | 29.7 |

steadyExposure: mean abs difference 1.296, maximum 142, differing pixels 73.702 %, mean luminance 84.36 -> 84.47, exposure 1.36072 -> 1.36072 (0.0 %)

determinismSameInstant: mean abs difference 0.084, maximum 88, differing pixels 2.667 %, mean luminance 75.4 -> 75.47

determinismCrown1sLater: mean abs difference 1.367, maximum 171, differing pixels 75.5 %, mean luminance 75.4 -> 75.35, crown region [500, 0, 640, 240]: mean abs difference 0.477, maximum 14, differing pixels 70.625 %, wind 0 -> 0 m/s

shaftsGolden: mean abs difference 2.171, maximum 143, differing pixels 50.62 %, mean luminance 92.14 -> 89.81, region [0, 0, 640, 290]: mean abs difference 2.668, maximum 33, differing pixels 61.642 %

shaftsMist: mean abs difference 0.196, maximum 7, differing pixels 25.735 %, mean luminance 146.18 -> 146.01, region [0, 0, 640, 220]: mean abs difference 0.321, maximum 7, differing pixels 42.107 %

shaftsNoon: mean abs difference 0.099, maximum 3, differing pixels 24.291 %, mean luminance 94.34 -> 94.24

shaftsNoonWinter: mean abs difference 3.527, maximum 26, differing pixels 88.783 %, mean luminance 116.57 -> 112.84, region [0, 0, 640, 280]: mean abs difference 4.448, maximum 26, differing pixels 98.219 %

### The numeric checks

| Check | The add-on asks for | Measured | Verdict |
|---|---|---|---|
| Clipping | under 0.5 % of pixels with any channel at 255; sun, flames, bulbs, neon and glints not counted | 0 to 0.459 %. The maximum is f08 (the porch lamp and its two lanterns); the hearth frame has 0.177 % (the flames) | pass; f08 is at the limit, and its lanterns are blown out as blocks |
| Crushed blacks | under 1 % of pixels with all channels under 4; the night sky not counted | 0 to 0.214 % in 18 of the 20 frames. f18 reads 0.748 %, the night outside its windows on the left of the frame. f17 reads 1.285 %, 98.6 % of it the night outside the right-hand window (x 560 to 640, y 60 to 180) and the rest 41 pixels in the room | pass with the night outside the windows left out, as the add-on allows; the tool's own count is over the limit in f17 |
| Snow in sun | 215 to 245, with texture | 226/225/229 (x07, a forest clearing at winter noon), 214/218/224 (x08, the lake at winter noon: the red channel is one level under the range), 231 to 242 in the winter strip from 09:00 to 15:00 | pass in the clearing and the strip; x08 is one level under in red |
| Snow in shade | clearly bluer than snow in sun | x07: 166/170/185 against 226/225/229 (blue minus red 20 against 3). x08: 155/159/154 against 214/218/224 (-1 against 10) | pass in the clearing, **fail** at the lake |
| Daylight shadows | 2 to 3 stops darker than sunlit surfaces, tinted blue, never black | meadow, summer 10:00 (sun 55 degrees up): 2.65 stops (P10 2.59, P90 2.69). Clearing, winter noon (sun 21.6 degrees): 2.29 over all sunlit surfaces (P10 1.08, P90 2.67), 0.91 on snow (P10 0.79, P90 1.20). Lake, winter noon: 0.89 over all (P10 0.36, P90 1.52), 1.01 on snow (P10 0.63, P90 1.38). No black in any | pass in summer and on the clearing's trees; **fail** on level snow under a low winter sun |
| Saturation | within the grade; foliage and the red canoe never neon | mean saturation 0.12 to 0.87 over the 47 frames. The exteriors are 0.12 to 0.61 (the night lake is the most saturated, then the summer meadow); the interiors are 0.39 to 0.87 | exteriors pass; the kitchen at dawn (0.865) is one saturated orange |
| Colour temperature | noon about 5,500 K; golden hour about 3,000 K; lamps 2,400 to 2,700 K; fire and candles about 1,900 K; moonlight cool | see the paragraph below | pass for sun, fire and moonlight; the lamps are set a little cool and the candle lights are not at 1,900 K |
| Sun shafts | a gentle accent at golden hour and in mist; invisible at clear midday | golden hour: 2.67 levels mean above the water line, at most 33. Mist: 0.32 mean, at most 7. Summer noon: mean 0.099 levels, at most 3. Winter noon, the sun 21.6 degrees up over the far shore, measured above the water line: mean 4.448 levels, at most 26, 98.2 % of pixels differ: a visible glow. | pass at golden hour, in mist and at summer noon; **fail at winter noon**, where a glow shows between the trees |
| Steady exposure | no pumping between frames of a still shot | x03, a second apart: 1.36072 and 1.36072 | pass |

**Colour temperature.** The light colours in the code, converted to correlated colour temperature: the sun 6,100 K at 90 degrees and 5,630 K at 25 degrees (the add-on: about 5,500 K at noon); 3,730 K at 6 degrees and 2,960 K at 2 degrees (about 3,000 K at golden hour); the hearth and fire-pit light 1,999 K (fire about 1,900 K); the default lamp colour 2,869 K and the mantel candle 3,419 K (lamps 2,400 to 2,700 K, candles about 1,900 K). In the frames the mean colour temperature of the lamp-lit rooms is 2,142 K (the kitchen at dawn) to 2,751 K (the great room from the loft), and the brightest pixels read 2,546 K to 3,424 K. The candle lights are the clear miss: they use the lamp colour or a paler one.

**The two failures are the same frame.** x08 is the lake at winter noon, and the winter strip from 09:00 to 15:00 is the same view. The sun stands 21.6 degrees up behind the camera, so it lights level snow at a grazing angle (cosine 0.37) while the sky fills the shadows in full. Two approaches were tried for shadow depth: the brightness-percentile estimate was replaced by the HDR probe, which measures only surfaces the sun falls on; and the sky fill was scaled down toward a low sun (`FILL_TABLE` in `sky.js`), which deepened the shadows on the clearing's trees from 1.4 to 2.29 stops. On level snow at that sun height the shadow is still about one stop. A third approach would be to cut the fill further at low sun or to raise the sun's intensity there; both would darken every dawn and dusk frame as well. This is unfinished work, not a weakness I have given up on.

## 4. Scores

Seven scores per frame, 1 to 10: shape and silhouette, materials and texture, light and shadow, colour and grade, believable scale, life and detail, composition. Each row is the latest pass that rendered the frame; `final` marks a frame rendered after pass 07, on the final code.

| Frame | Pass | Shape | Materials | Light | Colour | Scale | Life | Composition |
|---|---|---|---|---|---|---|---|---|
| f01 lake, winter 16:30 (the hero frame) | final | 6 | 6 | 7 | 7 | 7 | 6 | 7 |
| f02 lake, summer 11:00 | 03 | 6 | 6 | 7 | 7 | 7 | 6 | 7 |
| f03 lake, autumn 08:00, fog | 03 | 6 | 6 | 7 | 6 | 6 | 6 | 7 |
| f04 lake, spring 18:00, light rain | 03 | 6 | 5 | 6 | 6 | 7 | 6 | 6 |
| f05 lake, winter 21:00 | final | 7 | 6 | 7 | 7 | 7 | 6 | 7 |
| f06 lake, winter, blizzard | final | 7 | 6 | 6 | 6 | 7 | 6 | 7 |
| f07 water, summer 19:30 | 03 | 7 | 6 | 7 | 7 | 7 | 6 | 6 |
| f08 porch, winter 17:00, light snow | final | 5 | 6 | 6 | 7 | 6 | 6 | 6 |
| f09 pines, autumn 15:00 | 05 | 6 | 6 | 7 | 7 | 6 | 6 | 6 |
| f10 meadow, summer 10:00 | 03 | 6 | 5 | 6 | 6 | 6 | 6 | 6 |
| f11 aerial, autumn 14:00 | 03 | 5 | 6 | 7 | 7 | 6 | 6 | 7 |
| f12 macro, spring, light rain | 03 | 5 | 4 | 6 | 6 | 6 | 5 | 6 |
| f13 hearth, winter 20:00 | final | 7 | 6 | 7 | 6 | 7 | 7 | 7 |
| f14 great room from the loft, winter 22:00 | final | 6 | 6 | 7 | 6 | 7 | 6 | 6 |
| f15 kitchen, winter 07:30 | final | 6 | 6 | 7 | 7 | 7 | 6 | 7 |
| f16 kitchen and dining, summer 13:00 | 06 | 6 | 6 | 6 | 6 | 7 | 6 | 6 |
| f17 main bedroom, winter 22:00 | final | 6 | 5 | 6 | 5 | 7 | 5 | 6 |
| f18 bunk room, winter 20:00 | final | 6 | 6 | 6 | 5 | 7 | 6 | 6 |
| f19 bathroom, winter 07:00 | final | 5 | 5 | 6 | 6 | 6 | 5 | 6 |
| f20 from the front door, winter dusk | final | 5 | 5 | 6 | 5 | 7 | 5 | 6 |
| v01 front door threshold | final | 6 | 6 | 7 | 7 | 7 | 6 | 6 |
| v02 slider threshold | final | 6 | 6 | 7 | 7 | 7 | 6 | 6 |
| x03 steady exposure a/b | final | 5 | 5 | 7 | 7 | 6 | 5 | 6 |
| x04 determinism a/a_rep/b | 05 | 5 | 5 | 7 | 7 | 6 | 5 | 6 |
| x05 clip camera | 03 | 6 | 5 | 6 | 6 | 6 | 5 | 5 |
| x06 meadow shadow probe | 03 | 6 | 5 | 6 | 6 | 6 | 5 | 5 |
| x07 snow at noon, clearing (shadow probe) | final | 6 | 6 | 8 | 7 | 7 | 5 | 6 |
| x08 snow at noon, lake (shadow probe) | final | 7 | 6 | 7 | 7 | 7 | 6 | 7 |
| x09 shafts at golden hour on/off | 05 | 6 | 6 | 7 | 7 | 6 | 6 | 7 |
| x10 shafts in mist on/off | 05 | 6 | 6 | 7 | 7 | 6 | 6 | 7 |
| x11 shafts at summer noon, on/off | 07 | 6 | 6 | 6 | 6 | 7 | 6 | 6 |
| x12 shafts at winter noon, on/off | final | 5 | 6 | 6 | 6 | 7 | 5 | 6 |
| m01 log wall at 0.70 m | final | 6 | 6 | 6 | 6 | 7 | 5 | 5 |
| m02 leather at 0.97 m | 07 | 5 | 5 | 6 | 6 | 7 | 5 | 5 |
| m03 fabric at 0.91 m | 07 | 6 | 5 | 6 | 6 | 7 | 5 | 5 |
| m04 stone at 0.70 m | 07 | 6 | 7 | 6 | 6 | 7 | 6 | 6 |
| d01 kitchen and dining, summer 17:00 | 07 | 6 | 6 | 6 | 6 | 7 | 6 | 6 |
| ph01 lake, winter 16:30, phone size | final | 6 | 6 | 6 | 6 | 7 | 5 | 6 |
| ph02 hearth, winter 20:00, phone size | final | 6 | 5 | 6 | 6 | 7 | 6 | 6 |
| ph03 porch, winter 17:00, phone size | final | 5 | 5 | 6 | 6 | 7 | 5 | 6 |
| ph04 meadow, summer 10:00, phone size | 07 | 5 | 4 | 6 | 6 | 7 | 4 | 5 |

No row reaches 9 in every column. The lowest are the macro leaf (materials 4), the porch (shape 5), the aerial view (shape 5), the bathroom and the front door (5 in three columns each). The best are the night lake, the hearth and the kitchen at dawn (7 in five columns or more).

## 5. Priority 1: trees

**The harness.** `tools/turntable.mjs` puts one tree alone on the lawn and renders, per species: noon at 15 m from 8 directions (4 at eye level, 2 from below, 2 from above); golden hour (sun 9 degrees up) at 15 m from 4 directions; noon at 3 m and at 60 m from 8 directions each; the impostor swap (the same tree half a metre inside and half a metre outside the switch distance, with the far lens narrowed so the tree covers the same pixels); and the seasons at 15 m, front-lit and back-lit (deciduous: four seasons; conifers: summer and winter). The mixed group of all seven species has 5 frames. `python3 tools/turntable_sheet.py` builds three sheets per species in `lookdev/turntable/<species>/` (`_dirs`, `_dist`, `_light`) and `lookdev/turntable/group.png` for the group.

**What was found and changed.**

- Passes 01 to 03: near conifers showed their branch cards as flat plates. The cause was one folded card per branch, textured with a spray drawn at about six times the real needle size. The conifers were rebuilt with several smaller sprays per branch in different orientations and irregular whorls.
- Pass 05: the white pine still did not read as a conifer at 15 m. Its needle tufts were redrawn (15 needles per tuft, a bluer green) and its crown restructured: sprays 0.8 instead of 1.2, five per node instead of three, four limbs to a whorl, five tip sprays, eight top tufts. A texture-only fix had been tried first and had not changed the 15 m silhouette. Branchlet tubes, large flat tufts and dithered cross-fade bands were tried and rejected.
- The broadleaf frames of the first turntable run predated the final light model and were rendered again (below).

**The conifers** (36 frames each, rendered on the final light model; sheets in `lookdev/turntable/fir/`, `spruce/`, `pine/`).

| Species | Silhouette at 60 m | At 15 m | At 3 m | Crown | Trunk |
|---|---|---|---|---|---|
| Balsam fir | a narrow spire with short whorls; reads as a fir | a narrow, dense spire, deep blue-green | the sprays are flat fans with a needle texture: cards show | full; the sky shows only in small gaps | hidden by the crown |
| White spruce | a broader cone with drooping layers; reads as a spruce | a full cone with layered, drooping branches | flat cards fill the frame; a branch stub shows | full | hidden; a stub shows at 3 m |
| Eastern white pine | an open, layered crown on a bare trunk; reads as a pine | layered branches that end in tufts | the sprays are flat cards | open layers, as the species has them | clear, tapering |

**The broadleaf trees** (36 frames each, rendered on the final light model; sheets in `lookdev/turntable/maple/`, `birch/`, `aspen/`, `serviceberry/`).

| Species | Silhouette at 60 m | At 15 m | At 3 m | Crown | Trunk |
|---|---|---|---|---|---|
| Sugar maple | a small tree with a thin, irregular crown on a forked trunk | a slender tree with leaves in loose clusters | at eye level only the trunk is in the frame; from above the leaves are large flat cards with a lobed outline | thin: the sky shows through | dark, forked low, flared at the base |
| Paper birch | white trunk, small crown held high: reads as a birch | slender, white bark with dark marks | the white trunk fills the frame at eye level; small round leaves on thin twigs from above | thin and high | white; the flare at the base is a white plate |
| Quaking aspen | pale straight trunk, small crown: close to the birch at this size | slender, grey-white bark, small leaves | the trunk fills the frame at eye level; small flat leaves from above | thin and high | pale grey, straight |
| Serviceberry | several dark stems under a rounded crown: reads as a serviceberry | a full, rounded small tree with fine twigs | small elliptical leaves as flat cards on thin branches | the fullest of the four | several dark stems |

**The seasons** (15 m, front-lit and back-lit). Maple: orange in autumn, bare with buds in spring, green in summer, bare in winter. Birch and aspen: yellow in autumn, bare in spring, green in summer, bare in winter; in winter the birch's white trunk has almost no contrast against the snow. Serviceberry: red-orange in autumn, white blossom in spring, green in summer, bare with a few dark berries in winter.

The three single-stemmed species are slender, young trees with thin crowns: the sky shows through them at every distance. That is how a young birch or aspen looks; a maple of this height would be fuller.

**The tree criteria, one by one.**

- **Species recognisable from the silhouette alone at 60 m.** Yes for the three conifers. For the broadleaf species: Yes for the birch (white trunk, a small crown held high) and the serviceberry (several dark stems under a rounded, shrubby crown). The aspen is a pale straight trunk with a small crown: it reads as an aspen, but at 60 m it is hard to tell from the birch. The maple is a thin, irregular crown on a forked trunk: it reads as a young deciduous tree, not as a mature maple, whose crown would be fuller and rounder.
- **No cards show.** Not met at 3 m for any conifer: the sprays are flat planes, large in the frame. Met at 15 m and at 60 m in the sheets I looked at.
- **The crown is full.** The fir and the spruce are full. The pine's open layers are the habit of the species. No clump floats apart from its branch in the 15 m frames; at 3 m the spruce shows a stub and dark gaps between the cards.
- **The trunk is right.** The pine's trunk is clear and tapers. The fir's and the spruce's trunks are hidden by the crown down to the ground. The root flare of the spruce beside the camera in f09 is a flat plate.
- **Light inside the crown.** The inside is darker than the outside, the sun side is warmer and brighter, the shade side is bluer, and the backlit frame of the group glows at the crown edges without turning neon.
- **The colours are believable.** The conifers are a deep blue-green. Autumn colours and the variation between trees: see the broadleaf table below.
- **Nothing shimmers.** With the camera still and the wind off, the crown is identical at the same instant (x04); one second later it differs by 0.48 levels on average and by at most 14 in the crown region. A slow pan was not rendered, so sparkle in motion is unverified.
- **The impostor swap.** The pair is the same tree half a metre inside and half a metre outside the switch distance (80 m), with the far lens narrowed so that the tree covers the same pixels. The crown differs by 9.8 levels on average for the spruce (95th percentile 44; 6.3 % of the pixels by more than 40 levels) and by 7.0 for the fir and the pine (34 and 36; 3.6 % and 3.8 %). The broadleaf species differ by 3.7 (serviceberry), 5.2 (aspen), 5.7 (maple) and 5.8 (birch) levels, with 1.6 to 2.9 % of the pixels over 40. Side by side, the impostor is smoother and its layers are less distinct. It is not invisible; at 80 m in a moving camera it would be much harder to see, and that is unverified.
- **Motion reads right.** Judged from the three clips of section 8, which I could not play: I looked at the 18-frame sheets and measured the change between frames. In the band that holds the trees and the cabin the change is 1.3 to 2.0 levels a frame in calm and 4.0 to 4.5 in a breeze, with no spike in either (the largest step is 1.2 times the median), so no tree pops or jumps. Divided by the band's edge contrast, which gives a rough displacement (`lookdev/clips/displacement.txt`), that is 0.09 px a frame in calm (0.07 to 0.12) and 0.25 px a frame in a breeze (0.24 to 0.27) under the same light: about three times the motion for three times the wind. In the storm the raw change is smaller (3.1 to 4.5 levels) because the rain and the flat light cut the band's contrast by more than half; the same estimate gives 0.55 px a frame (0.41 to 0.84, the peak where the gust passes), but rain streaks cross that band too, so it is an upper bound. The code's model is a damped oscillator for each tree near the camera, with drag proportional to u|u|, a top deflection of `bend * h * (u/13)^2`, a natural frequency of 0.3 Hz for an 18 m spruce (0.32 to 1.7 Hz for the rest) and branches and leaves that follow the gust field. The clips are consistent with it, but at 6 frames a second and 480x270 they cannot show weight, inertia or the quiver of aspen leaves: those are unverified.

**The mixed group** (`lookdev/turntable/group.png`, 5 frames, re-rendered with the pine). At 24 m the spruce, the maple and the birch stand together with their shadows; at 110 m they are impostors; backlit at golden hour the sun behind the crowns throws visible rays. In the 24 m frame the broadleaf crowns are thinner than the conifer's and show their branches.

**The ground under the turntable trees.** The hillsides behind the trees show a mottled brown and green pattern (the terrain's blend of grass and bare earth) and a white band along the shore. Neither is part of the tree work, and both are listed in section 10.

## 6. Priority 2: light and colour grade

**The day-cycle strips.** The lake shot once an hour for 24 hours, clear, in winter and in summer: `lookdev/day/winter_strip.png` and `lookdev/day/summer_strip.png`, with the frames in `lookdev/day/winter/` and `lookdev/day/summer/`.

**Winter.** The sun is up from 08:00 to 16:00 (elevation 2.5 to 21.6 degrees); at 07:00 and 17:00 it stands 6.5 degrees below the horizon.

| Hour | Sun elevation | Exposure | Mean % | Clipped % | Crushed % | Snow, sun / shade (p90/p15) | Bright CCT | Mean CCT |
|---|---|---|---|---|---|---|---|---|
| 00:00 | -68.4 | 1.909 | 20.16 | 0.002 | 0.006 | - | 17902 | 27119 |
| 01:00 | -65.2 | 1.907 | 19.34 | 0.001 | 0.002 | - | 18972 | 30435 |
| 02:00 | -57.5 | 1.902 | 18.88 | 0.001 | 0.004 | - | 18001 | 33261 |
| 03:00 | -47.7 | 1.895 | 17.97 | 0.002 | 0.002 | - | 16780 | 37106 |
| 04:00 | -37.3 | 1.889 | 17.22 | 0.002 | 0.002 | - | 15201 | 44096 |
| 05:00 | -26.7 | 1.882 | 16.78 | 0.002 | 0.001 | - | 15945 | 51036 |
| 06:00 | -16.3 | 1.875 | 17.03 | 0.001 | 0.002 | - | 17472 | 52435 |
| 07:00 | -6.5 | 1.641 | 25.40 | 0.003 | 0.002 | - | 4487 | 18390 |
| 08:00 | 2.5 | 1.152 | 41.86 | 0.001 | 0.001 | 180 / 144 | 6153 | 6726 |
| 09:00 | 10.2 | 1.027 | 47.80 | 0.001 | 0.001 | 232 / 183 | 6128 | 6897 |
| 10:00 | 16.3 | 0.999 | 53.33 | 0.001 | 0.000 | 241 / 193 | 6567 | 6996 |
| 11:00 | 20.2 | 0.986 | 55.16 | 0.000 | 0.000 | 242 / 197 | 6765 | 7112 |
| 12:00 | 21.6 | 0.982 | 56.19 | 0.001 | 0.000 | 241 / 200 | 6794 | 7133 |
| 13:00 | 20.2 | 0.986 | 55.85 | 0.000 | 0.000 | 242 / 200 | 6775 | 7103 |
| 14:00 | 16.3 | 0.999 | 54.05 | 0.001 | 0.000 | 240 / 197 | 6593 | 6985 |
| 15:00 | 10.2 | 1.027 | 48.35 | 0.001 | 0.000 | 231 / 184 | 6150 | 6887 |
| 16:00 | 2.5 | 1.152 | 42.07 | 0.001 | 0.001 | 178 / 143 | 5835 | 6703 |
| 17:00 | -6.5 | 1.641 | 27.15 | 0.015 | 0.000 | - | 4935 | 17396 |
| 18:00 | -16.3 | 1.875 | 22.17 | 0.016 | 0.002 | - | 4420 | 15990 |
| 19:00 | -26.7 | 1.882 | 22.66 | 0.014 | 0.002 | - | 4462 | 15396 |
| 20:00 | -37.3 | 1.889 | 22.93 | 0.020 | 0.001 | - | 4465 | 14824 |
| 21:00 | -47.7 | 1.895 | 23.08 | 0.061 | 0.002 | - | 4530 | 14523 |
| 22:00 | -57.5 | 1.902 | 22.82 | 0.008 | 0.000 | - | 4503 | 14670 |
| 23:00 | -65.2 | 1.907 | 22.13 | 0.008 | 0.003 | - | 4478 | 14672 |

**Summer.** The sun is up from 05:00 to 19:00 (4.6 to 65.9 degrees); at 04:00 and 20:00 it stands 4.5 degrees below the horizon.

| Hour | Sun elevation | Exposure | Mean % | Clipped % | Crushed % | Snow, sun / shade (p90/p15) | Bright CCT | Mean CCT |
|---|---|---|---|---|---|---|---|---|
| 00:00 | -24.1 | 1.880 | 10.40 | 0.009 | 0.000 | - | 13959 | 40062 |
| 01:00 | -22.7 | 1.879 | 10.40 | 0.000 | 0.004 | - | 14059 | 41468 |
| 02:00 | -18.7 | 1.877 | 10.47 | 0.000 | 0.002 | - | 13822 | 41312 |
| 03:00 | -12.4 | 1.872 | 10.59 | 0.000 | 0.002 | - | 14241 | 41929 |
| 04:00 | -4.5 | 1.525 | 21.35 | 0.000 | 0.001 | - | 12663 | 11342 |
| 05:00 | 4.6 | 1.097 | 26.66 | 0.000 | 0.000 | - | 11838 | 7399 |
| 06:00 | 14.6 | 1.004 | 23.53 | 0.000 | 0.002 | - | 20771 | 11766 |
| 07:00 | 25.0 | 0.972 | 24.05 | 0.000 | 0.001 | - | 18472 | 12310 |
| 08:00 | 35.6 | 0.970 | 27.64 | 0.000 | 0.001 | - | 8511 | 10114 |
| 09:00 | 46.0 | 0.968 | 31.54 | 0.000 | 0.002 | - | 6326 | 8750 |
| 10:00 | 55.5 | 0.967 | 34.13 | 0.000 | 0.001 | - | 6322 | 8253 |
| 11:00 | 62.9 | 0.966 | 35.51 | 0.000 | 0.001 | - | 6286 | 7986 |
| 12:00 | 65.9 | 0.965 | 36.15 | 0.000 | 0.000 | - | 6268 | 7876 |
| 13:00 | 62.9 | 0.966 | 35.95 | 0.000 | 0.000 | - | 6264 | 7901 |
| 14:00 | 55.5 | 0.967 | 34.85 | 0.000 | 0.000 | - | 6318 | 8108 |
| 15:00 | 46.0 | 0.968 | 32.09 | 0.000 | 0.001 | - | 6400 | 8607 |
| 16:00 | 35.6 | 0.970 | 28.43 | 0.000 | 0.000 | - | 8167 | 9710 |
| 17:00 | 25.0 | 0.972 | 25.79 | 0.000 | 0.001 | - | 12385 | 10809 |
| 18:00 | 14.6 | 1.004 | 24.52 | 0.005 | 0.000 | - | 15616 | 10787 |
| 19:00 | 4.6 | 1.097 | 26.43 | 0.000 | 0.001 | - | 12235 | 7468 |
| 20:00 | -4.5 | 1.525 | 22.39 | 0.053 | 0.000 | - | 4412 | 8453 |
| 21:00 | -12.4 | 1.872 | 12.35 | 0.062 | 0.002 | - | 3729 | 9391 |
| 22:00 | -18.7 | 1.877 | 12.20 | 0.008 | 0.002 | - | 3741 | 9506 |
| 23:00 | -22.7 | 1.879 | 12.06 | 0.002 | 0.005 | - | 3729 | 9644 |

In summer the sun is up from 05:00 to 19:00 (elevation 4.6 to 65.9 degrees). The exposure runs from 1.880 at midnight to 0.965 at noon; the largest hour-to-hour step is 19:00 to 20:00 (+39 %). The mean brightness is 10.4 % at night and 36.1 % at noon; clipping is at most 0.062 % and crushed pixels at most 0.005 %.

**Smooth changes.** The exposure is a piecewise-linear table keyed to the sun's elevation, so it changes with the sun and not with the clock; the table has no step in it. In winter the largest hour-to-hour step is 07:00 to 08:00 (1.641 to 1.152, sunrise), then 08:00 to 09:00 (1.152 to 1.027); from 09:00 to 16:00 it stays within 0.982 to 1.027. The mean brightness follows: 17.0 % at 06:00, 25.4 % at 07:00, 41.9 % at 08:00, 47.8 % at 09:00, 56.2 % at noon. In summer the sun climbs 8 degrees an hour at twilight, so the step there is larger: the mean doubles from 03:00 to 04:00 and halves from 20:00 to 21:00. The frames on both sides of that step are a night and a dawn, and both read correctly; whether the step is too abrupt is a matter of taste, and a smoother exposure curve between 12 and 2 degrees below the horizon would soften it.

**Each time of day.** Golden hour is warm with long shadows (08:00 and 16:00 in winter, 05:00 and 19:00 in summer: a pink sky, warm light on the cabin and the trees). Midday is neutral (bright CCT 6,128 K at 09:00 to 6,794 K at noon in winter and 6,264 K at noon in summer, measured on the brightest pixels, which are snow under sun and sky; the sun itself is 5,630 K at that elevation). Blue hour is a deep blue sky with warm windows (17:00 in winter, 20:00 in summer). Night is moonlit blue-grey and readable, never black (winter: mean 16.8 % to 23.1 % between 18:00 and 06:00, at most 0.006 % of pixels crushed). The summer night is the darkest part of the two strips (mean 10.4 % to 12.3 %, no pixel crushed): the cabin, the shore and the glitter on the water read clearly, the forest is close to black because there is no snow to throw the moonlight back, and the cast is a deep blue rather than blue-grey (mean saturation 0.80).

**The horizon.** The fog takes the sky's colour and there is no band where the terrain meets the sky; the mountains are a silhouette, as they are on a clear day.

**Banding.** The post chain adds a triangular dither of one 8-bit step, seeded by the frame time. The one-second-later pair of pass 05 shows what it does: in the sky 54 % of the values are unchanged, 20 % are one level higher and 24 % one level lower.

## 7. Priority 3: the cozy interior

**Brightness at night.** Mean frame brightness, display values:

| Frame | Hour | Mean % | Clipped % | Crushed % |
|---|---|---|---|---|
| f13 hearth | 20:00 | 33.92 | 0.177 (the flames) | 0 |
| f14 great room from the loft | 22:00 | 30.10 | 0.180 (chandelier bulbs) | 0.168 |
| f15 kitchen | 07:30 | 27.96 | 0.010 | 0.093 |
| f16 kitchen and dining, daylight | 13:00 | 23.64 | 0 | 0.079 |
| f17 main bedroom | 22:00 | 24.78 | 0.016 | 1.285 (the night outside the window) |
| f18 bunk room | 20:00 | 22.29 | 0 | 0.748 (the night outside the window) |
| f19 bathroom | 07:00 | 30.72 | 0 | 0.033 |
| f20 front door | dusk | 24.23 | 0.004 | 0.214 |

All eight are inside the 20 to 35 % range. The hearth frame is at the top of it.

**Lamp light comes from the bulb.** Every lamp has a shade or glass (pendants, table lamps, the floor lamp, sconces, the chandelier). The site keeps a fixed pool of real lights (6 on desktop, 4 in low quality) and moves them to the lamps that matter most; every other lamp glows through a per-room light-level texture and the room's bounce. In the frames the pendants pool light on the island (f15), the bedside lamps on the walls and the chest (f17), the sconces on the mirror wall (f19).

**The fire lights the room.** The hearth light is at 1,999 K and flickers. The notes of passes 03 to 06 still say that the light is even for a room lit by one fire: the bounce is one warm colour for the whole room, and the far side by the window is as warm as the hearth side. Measured on f13: the third of the frame on the hearth side averages 125/69/40 (2210 K) and the far third 117/63/35 (2151 K). The brightest 40-pixel band of the frame averages 131 levels against 53 in the dimmest, a falloff of 1.3 stops. These are display values that include the furniture and the rug, so they are a rough figure, not the falloff of the light alone.

**Contact.** Every piece of furniture gets a contact-shadow decal on the floor (88 pieces, none sunk, `interior` test). The gaps at the wall base and the thresholds are closed (pass 06).

**Scale, in metres, from the code.** Door 2.03 high and 0.90 wide (the add-on: 2.03, 0.81 to 0.91). Kitchen counter and island 0.91 (0.91). Dining table 0.75 (0.75). Seats 0.44, 0.45 and 0.47 (0.43 to 0.48). Stair riser 0.181 (0.19 or less), tread 0.26 (0.25 or more). Headroom 2.64 at the lowest point of the walk, under the loft (2.1 or more). The bed: the mattress top is at 0.54 and the duvet's highest baffles reach about 0.72 (the add-on gives 0.55 to 0.65 for the top of the bed).

**Materials at arm's length.** The texel density is 931 per metre for the logs, 1,024 for the floor, 1,138 for the stone, 1,024 for the leather and 2,048 for the fabric, all above the 512 the add-on asks for within 3 m. The close-ups of pass 07 show the surfaces from 0.7 to 1.0 m. **Logs (m01).** From 0.7 m the wall shows grain, cracks and a knot, with the fire's sheen on the wood; no tiling repeat is visible. The chinking between the logs is a flat tan colour with no texture.

**Leather (m02).** The chesterfield's seat and arm from 0.97 m: a red-brown leather with a sheen and a crease network of cells about 2 cm across. It reads as cracked leather, but the network is regular enough to look like scales along the front edge. The two pillows show a fine weave.

**Fabric (m03).** The wingback chair's weave is a clear grid of threads and the blanket shows its woven zigzag. The edges are hard, with no fuzz.

**Stone (m04).** The fireplace's blocks have real relief and mortar joints, with the firebox and the flames at the left.

None of the four shows a tiling repeat.

**Lived-in.** Shelves hold books and objects (f18), there are steaming mugs, a blanket over the chair's arm and an open book on the coffee table (f13, f14), boots by the front door (f20). One wall is bare: in f14 the right third of the frame is the front log wall beside the sliding door, with nothing on it.

**Daylight inside.** The room's light by day is soft and comes from the windows (f16). At 13:00 (f16) the sun is in the south and this view shows no direct sun. At 17:00 (d01) the sun stands in the west: a patch with the window's glazing bars lies on the floor by the dining table. The patch therefore moves with the hour. Only these two hours were rendered; the path in between was not.

**Windows.** By day the outdoors is visible through them (f16); at night they reflect the room faintly, with a waviness the notes of pass 03 to 06 mention in the bedroom.

## 8. Everywhere else

**Motion clips.** Three 3-second clips (18 frames at 6 frames per second, 480x270) with a still camera on the water looking at the shore, the yard, the cabin and the trees around it: calm (clear, wind 2.2 m/s), breezy (clear, 7 m/s) and storm (storm, 13 m/s). Sheets and videos are in `lookdev/clips/`. **How they were judged.** The videos are H.264, 480x270, 6 frames a second, 3.0 s. I could not play them in this sandbox, so the judgement is from the three sheets (all 18 frames of each, looked at) and from `lookdev/clips/motion.txt`, the mean change between consecutive frames in 8-bit levels for the whole frame and for four horizontal bands.

| Clip | Wind | Mean brightness | Change a frame, median (range) | Largest step against the median | Pixels changing by more than 48 levels |
|---|---|---|---|---|---|
| calm | 2.2 m/s, clear | 31.2 to 31.7 % | 2.09 (1.85 to 2.51) | 1.2 times | 0.19 to 0.40 % |
| breezy | 7 m/s, clear | 34.1 to 34.7 % | 5.20 (4.50 to 6.08) | 1.2 times | 1.52 to 2.55 % |
| storm | 13 m/s, storm | 22.6 to 23.2 % | 4.57 (3.64 to 5.66) | 1.2 times | 0.48 to 1.25 % |

- **No popping.** All three series are smooth: the largest step is 1.2 times the median in each, so nothing appears or jumps between two frames. A fault that repeated in every frame, or jitter faster than 3 Hz, would not show at 6 frames a second.
- **Where the motion is.** The water moves most in calm (3.4 to 5.1 levels a frame) and in a breeze (5.8 to 12.1). The band with the trees and the cabin moves 1.3 to 2.0, 4.0 to 4.5 and 3.1 to 4.5 in calm, breeze and storm. The sky is the stillest in calm (1.2 to 1.7 levels, of which about 0.4 is the output dither); in the storm it is the busiest band (4.2 to 7.9: rain and cloud), about as much as the water (4.8 to 8.4).
- **The storm.** The sheet is darker and nearly colourless (mean saturation 0.20 to 0.21 against 0.41 to 0.42), with rain streaks and rough grey water. A gust crosses in the middle: the change rises from 4.3 levels a frame to 5.7 by frame 6 and falls to 3.6 by the end.
- **As stills** the calm and breezy sheets look alike; the difference between them is in the numbers (2.1 against 5.2 levels a frame, and 0.2 to 0.4 % against 1.5 to 2.6 % of pixels changing by more than 48 levels).
- **Not verified.** Weight, inertia, timing and sliding need playback at full frame rate on a GPU; 18 frames at 6 frames a second and 480x270 cannot show them.

**Phone-size frames.** 390x844 at pixel ratio 2 with `?q=low`: `lookdev/phone/sheet.png`.

| Frame | Mean % | Clipped % | Crushed % | Draw calls | Triangles | Frame time, software |
|---|---|---|---|---|---|---|
| ph01_lake_winter_1630 | 34.52 | 0.014 | 0 | 425 | 1115690 | 168 s |
| ph02_hearth_winter_2000 | 36.83 | 0.458 | 0.002 | 345 | 972293 | 61 s |
| ph03_porch_winter_1700_snow | 46.33 | 0.243 | 0.046 | 394 | 1384776 | 54 s |
| ph04_meadow_summer_1000 | 33.48 | 0 | 0 | 329 | 1273885 | 55 s |

**What the phone frames show.** ph01 (lake, winter 16:30): the cabin glows against a flat blue-violet sky; the lake is now dark ice that mirrors the cabin's lights, with smooth tongues of snow lying on it, and the string-light bulbs are still white squares with no glow. ph02 (hearth, winter 20:00): the leather chair in the foreground shows its crease network as scales at this size, and clipping is 0.458 %, close to the limit. ph03 (porch, winter 17:00, light snow): the deck boards are smooth and a little blurry at arm's length, and the spruce and fir beside the deck are flat cards. ph04 (meadow, summer 10:00): the grass is a smooth green carpet with blurry streaks and a few tufts, and the big conifer's sprays are flat triangles. All four use the low-quality tier, which still draws 329 to 425 calls and 0.97 to 1.38 million triangles a frame. The three winter frames were rendered again on the final code and looked at; ph04 was not.

**1080p.** A 1080p subset was planned and not rendered. Three 1080p frames cost about 12 minutes on this renderer and the report was due, so the check "no faceted curves on any silhouette at 1080p" has not been made at that size. The 640x360 frames show no faceting on the nearest silhouettes, which is not the same thing.

**Reference photos.** 29 photographs from Wikimedia Commons (each tree species, a log-cabin living room by the fire, a frozen lake at dusk, a summer lake at golden hour, a wet deck in rain) are shown beside the frames they were compared with in `lookdev/refs/index.html`; the montage is `lookdev/refs/sheet.jpg` and the authors and licences are in `lookdev/refs/README.md`. None is shipped in the site.

## 9. Frame rate

**Measured on a real graphics card on 4 December** (the user's laptop: NVIDIA GeForce RTX 3070 Laptop GPU, Chrome 158 on Windows, D3D11 through ANGLE, 1920x1080 screen at 125 %). The numbers were taken in the user's own browser tab through a temporary private link, on the code *before* the fix described below:

| What | Result |
|---|---|
| Start-up, tab in front | 75.7 s |
| Start-up, tab hidden | 286.8 s (a hidden tab throttles timers to one a second and pauses animation frames) |
| Frame cost at 1920x928 | 30.6 ms (21.8 ms script, 8.8 ms GPU) |
| Frame cost at 2560x1440 | 42.8 ms |
| Frame cost at 3840x2160 | 49.0 ms |
| Scene | 494 draw calls, 1.68 million triangles, 165 shader programs |

**The cause and the fix.** The lake's planar reflection pass saw only the sun and the sky light, while the main pass also had the six lamp lights of the pool. three.js therefore re-resolved every material's shader program, and re-sent its uniforms, in both passes on every frame. With the reflection pass switched off, the same frame cost 16.5 ms. The fix is one line per light in `bunker/js/lights.js` (`l.layers.enable(1)` on the pool lights), so that both passes see the same lights. In this sandbox the fix cuts the programs built at start-up from 164 to 136 and the first-frame compile by 8 s, and a same-instant A/B of the two codes gave frames that differ by 0.5 grey levels on average (15 pixels over 8 levels): the picture is unchanged. **The fix has not been measured on the user's card**, because the tab was closed before it was made; `?bench=1` on that machine shows the frame time after the fix.

**What this sandbox can report** (it has no GPU, so everything here is the software renderer or the CPU):

- **Simulation cost per frame**, on this CPU with the two cores shared with the software rasteriser: 2.5 to 10.6 ms across runs (2.5 ms in a fresh summer page; 3.4 to 4.1 ms in autumn and winter; 10.0 and 10.6 ms in two summer runs that followed a day of views and season changes, with grass, butterflies and falling leaves in the air).
- **Scene cost per frame**, from the renderer's own counters: pass-05: 413 draw calls, 2555829 triangles, 157 shader programs at 640x360; pass-06: 413 draw calls, 2457885 triangles, 163 shader programs at 640x360; pass-07: 415 draw calls, 2568439 triangles, 157 shader programs at 640x360; pass-final: 415 draw calls, 2568443 triangles, 163 shader programs at 640x360; low quality (?q=low, phone frames at 780x1688): 425 calls / 1115690 triangles / 162 programs, 345 calls / 972293 triangles / 168 programs, 394 calls / 1384776 triangles / 168 programs, 329 calls / 1273885 triangles / 161 programs
- **Software frame times**, which say nothing about a GPU: desktop quality, 640x360, passes 03 to 06: min 18 s, median 38 s, max 127 s (70 frames); 480x270, winter day strip: min 27 s, median 33 s, max 136 s (24 frames); 480x270, summer day strip: min 23 s, median 28 s, max 90 s (24 frames); low quality, 780x1688, phone frames: min 53 s, median 57 s, max 165 s (4 frames); 480x270, motion clips: min 32 s, median 33 s, max 94 s (54 frames)

The site is built to the budget of the brief: a fixed pool of real lights, merged and instanced geometry, one shared wind field, automatic resolution scaling, `?q=low` on phones. Whether it holds 60 fps on integrated graphics is unverified.

**Start-up.** In the 640x360 runs a page takes 110 to 127 s to boot. Most of that is the software renderer: at 320x180 in desktop quality, with no other browser alive, the stages were (seconds on the page's own clock; two runs each):

| Stage | Without the shader batch | With it |
|---|---|---|
| Wind, climate and sky | 3.3, 3.4 | 7.6, 3.4 |
| Terrain | 3.4, 4.5 | 7.8, 4.4 |
| Textures loaded | 20.9, 21.4 | 24.9, 21.2 |
| Trees built | 31.1, 31.4 | 34.8, 31.3 |
| Interface ready | 41.9, 36.5 | 46.2, 42.1 |
| Shader batch issued | - | 49.9, 45.9 |
| First render done | 143.7, 145.5 | 113.2, 109.3 |
| Ready | 143.8, 145.6 | 113.2, 109.4 |

Three changes were made to shorten the start:

1. three.js r170 and its three add-ons are served from the site itself (`bunker/vendor/three`) instead of a CDN, so the first stage does not wait for the network and the page works offline.
2. The Google Fonts stylesheet loads without holding up the start; the page uses the system serif and sans-serif until the fonts arrive.
3. Every shader program is built in one batch before the first frame (`renderer.compileAsync`, limited to 15 s; `?precompile=0` turns the step off).

The batch is the one that shows in the numbers: two boots without it took 143.8 and 145.6 s, two with it 113.2 and 109.4 s, all of the difference in the first render (99 to 103 s against 63 s). A fifth run, with the batch, took 169 s and was discarded: it was started while the browser of the previous job was still shutting down, and its stages before the first render ran 1.7 times slower than in the other runs. The browser here does not advertise `KHR_parallel_shader_compile`, so the batch is still compiled one program at a time; what helps is issuing the programs together instead of one per draw. On a real graphics card shader compilation is far faster than in software, so none of these seconds is the reader's: the console prints `[boot] ready in N s` at the end of every start, and the `?bench=1` panel shows the same number.

**What the table does not include: the first frame of the normal loop.** The table is the page's own boot time in capture mode, where the harness draws the frames. In the normal loop the first frame follows the boot. One run with the batch, at 320x180, had the first loop frame start at 119.1 s and the second at 207.1 s: the scene was on screen about 3.5 minutes after the page opened, and 78 s of that was the software rasteriser finishing the first frame (the page's own code was 9.6 s, nearly all of it waiting on a driver call). In software the first picture therefore takes roughly twice the boot time. A run without the batch did not reach its second frame within 400 s of the page becoming ready; I did not find out why, and the batch is kept.

**The test on your own graphics card.** I could not run it on yours. This sandbox has no graphics card and no access to your machine, so the only frame rate I have seen is the software renderer's. The site carries the test for that: after unzipping the download, open `http://localhost:8000/?bench=1` (the steps are in `README.md` and in `PLAY.txt` inside the zip). It draws at full resolution with the automatic resolution scaling held still, times every frame to the card's own finish, and shows a panel with the average and the slowest 1 % of frames, the resolution, the draw calls and triangles, the start-up time and the card's name. **Copy result** puts the text on the clipboard to send back.

The test was run here on the software renderer (`lookdev/tmp/bench_check.log`, `lookdev/tmp/bench_panel.png`): the panel appears with both its buttons and the page logs no error. It reports 6 frames in 138.7 s, 10,354.8 ms a frame at 320x180, start-up 123.7 s, and names the card as `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`, with the hint that the machine is too slow for a full test. Those are the software renderer's numbers, not a card's. Whether the site holds 60 fps on a real card, and at what resolution, stays unmeasured until the test is run on one. The panel is sized for a normal window; in the 320x180 window of this run it wraps into a column taller than the window.

## 10. What still looks weakest

The add-on allows a weakness to be reported as known only after three genuinely different approaches. The list says how many were tried.

1. **Near conifers show cards at 3 to 5 m** (f09 foreground, x03 and x04 at the right edge, every conifer turntable at 3 m). Four approaches: the conifer geometry was rebuilt with smaller sprays in several orientations; a finer needle texture was drawn (it did not change the 15 m silhouette); the pine's crown was rebuilt with smaller and more numerous cards (it reads as a pine at 15 m and as a conifer at 60 m, and the sprays are still flat cards at 3 m); branchlet tubes, large flat tufts and dithered cross-fade bands were tried and rejected. **Known weakness.** The cause is that a spray is a flat card at any size; the fix is geometry that is not a card (needle clusters as crossed fans at several angles), which the triangle budget (about 2.5 million per frame already) does not allow for every tree.
2. **The macro leaf is plastic** (f12). Two approaches: a narrower lens with a curled leaf and drops (pass 02), and a real maple outline with veins (pass 03). The surface is still one flat green. **Unfinished.** Next: translucency when backlit, a normal map from the vein network, colour that changes from the veins to the edge.
3. **White smears on the lake in rain** (f04, f12). One approach: the streak layer's contrast was lowered in rain (pass 02). They still read as foam. **Unfinished.**
4. **The interiors are one brown hue and evenly lit** (f13 to f20). Two approaches: the new light model, and a 10 % lower exposure in lamp-lit rooms. **Unfinished.** Next: a cool, dim fill away from the hearth and near the windows at night, candle lights at 1,900 K, less bounce far from the lamps.
5. **The snow is short of the rest of the frame at a distance** (f01, x07, x08). Three approaches: wind drifts, sastrugi ripples and a grain were added to the ground and the lake in the shader, with trough shading, a four-step self-shadow and a sky-facing term, and the clearing began to read as drifted snow while the lake did not; a count of the shader's own noise showed why, 92 % of the frozen lake was bare ice, and smooth ice at a grazing angle mirrors the sky, so the lake was one flat lavender plane with a few streaks of snow; the lake was then changed to snow tongues over dark, frosted ice (about half snow in calm weather, more ice in wind), the ground was given broad swells and wind crust, and the drift tint was balanced so that a field of drifts is as bright and as white on average as a flat one. The clearing now has drifts with blue troughs and the lake reads as ice with snow on it, at dusk and at noon. **Unfinished.** What remains: the far shore, 40 m and more away, is still a plain; the snow tongues on the lake are smooth; there are no footprints, no snow caps where objects meet the snow and no wind lip at the shore. The relief is shading only: the silhouette of the snow is the terrain's, which keeps walking, placement and the module tests valid.
6. **Shadows on level snow under a low winter sun are about one stop** (x08, the winter strip). Two approaches (section 3). **Unfinished.**
7. **Boulders are smooth blobs** (f01, f03, f09, x05); **the shoreline band looks painted** (f09, x03, x04); **conifers from above are star-shaped rosettes** (f11). The boulders were given noise and bedded into the shore, and the whorls were made irregular; the frames still show all three. **Unfinished.**
8. **The bathroom mirror is a flat grey panel, the shower a grey box, the toilet toy-like** (f19). The mirror needs a planar reflection, which was deferred. **Unfinished.**
9. **The porch garland is a smooth tube, the lanterns read as white boxes, the small tree is stacked cones** (f08). **Unfinished.**
10. **The mountains are cut-outs with a hard snow line** (f01, x08). **Unfinished.**
11. **Sun shafts are a glow around the sun, not distinct rays** (x09, x10). **Unfinished.**
12. **The meadow grass is a carpet with oversized leaves** (f10); **the water reads as a white sheet from the clip camera** (x05); **the buoys are toy-like** (f03); **the neon sign is small and its glow does not land on the snow** (f05). **Unfinished.**
13. **The spruce's root flare is a flat plate** (f09). **Unfinished.**
14. **Sun shafts at a clear winter noon** (x12): a glow between the trees, 4.4 levels on average above the water line. No approach tried yet; the fix is one line in `post.js` (section 3). **Unfinished.**
15. **At phone size in low quality** (ph01, ph03, ph04): the string-light bulbs are white squares with no glow, the meadow is a smooth green carpet with a few tufts, and the conifer sprays are flat cards. **Unfinished.**
16. **The broadleaf crowns are thin** (the maple, birch and aspen turntables, the group): the sky shows through them at every distance, and at 3 m the leaves are flat cards. No approach has been tried on the broadleaf crowns; the work went to the conifers, which stand nearer the camera. **Unfinished.** Next: more leaf clusters per branch with a larger share of the card budget, and a rounder, fuller maple crown.

## 11. What I would do next

1. Run the built-in test (`?bench=1`, section 9) on real hardware and tune the quality tiers from the numbers.
2. Fix the two failing checks in the lake frame at winter noon: cut the sky fill further at a low sun and keep the snow's blue in the grade. Cut the residual shaft strength above 10 degrees of sun in the same pass.
3. Rebuild the near-conifer foliage so that it is not made of flat cards at 3 m, starting with the spruce and fir that stand beside the camera in f09, x03 and x04.
4. Rework the macro leaf and the rain on the lake, the two weakest frames of the list.
5. Give the interiors a second hue: a cool fill on the far side of the hearth room, candles at 1,900 K, and something on the bare front wall.
6. Render the full frame list at 1920x1080 on a GPU, where a pass takes minutes rather than an hour, and look at the silhouettes at that size.
7. Play the three motion clips at full frame rate on real hardware and check what 6 frames a second cannot show: jitter, sliding, and whether the sway has weight and the leaves are lively.
8. Snow: move the drifts from shading into the surface itself, once the walking physics can follow them, so that silhouettes and cast shadows follow the drifts; add footprints along the path, snow caps where objects meet the snow and a wind lip at the shore.

## 12. The four requests of 4 December

After the final pass the user asked for four things: the movement of the water and the way it ices, one door at the front and one at the side, a bath stove boiling outside, and beds that seemed to move. Each was built, rendered here at 640x360 on the software renderer and looked at. The frames are in `lookdev/tmp/` (`w1` for the water, `d2` to `d5` for the doors, the stove and the beds).

### The water

The rules the lake now follows (`bunker/js/waves.js`, `bunker/js/water.js`):

- **Waves.** A fixed bank of 24 wave trains (wavelength, direction and phase never change); only their amplitudes move. Each train takes its share from the wind direction and the peak wavelength, so when the wind changes the old waves die down and new ones grow in the new direction. Nothing in the pattern rotates or stretches with the wind. The dispersion (long swells outrun chop) and the growth law are the physical ones.
- **Ripples.** Three ripple layers travel downwind at their own speeds and cross at small angles, so the pattern keeps changing shape instead of sliding as one sheet. The distances are integrated on the CPU, so a change of wind only changes where the ripples go next, never where they are.
- **Ice.** The lake is divided into plates of about 7 m. Each plate grows outward from its own nucleus until it meets its neighbours, the shallow water first. New ice is thin, dark and clear, and whitens as it thickens; a band of slush runs ahead of the front; the ripples die in the slush before the ice does; when the cover thaws the plates shrink back into floes with dark, wet edges. The surface is flat under the plates and still moves in the leads between them.

Eleven frames were rendered and looked at: summer, the cover at 0.15, 0.40, 0.70 and 1.0, a thaw at 0.50, and the winter lake from four places. They read as water or as ice in every one. **What was not checked:** nobody has watched the lake at full frame rate on a real card, so the smoothness of the motion is judged from stills and from the code, not from seeing it move.

### The doors

- The sliding glass door on the front deck is the only way in from the front. The log bay that held the old front door is closed, inside and out.
- The wooden door is in the east wall of the bathroom and opens onto the east deck, between the hot tub and the bath stove. It hangs outside the logs, hinged on the north jamb, and swings 1.35 rad (77 degrees) out over the deck; its tip clears the hot tub by about 20 cm.
- The wreath and both lanterns moved with it, and the wreath swings with the door.
- The leaf is split into an outdoor half and an indoor half, so the bathroom side never carries snow or frost.
- Two slits in the leaf (the panels did not reach the rails, by 4.5 and 5.5 cm) were found in a close-up and closed. The old front door had the same panel layout.
- The threshold is an indoor board from the room to the back of the leaf, and the outdoor deck material from there outward.
- The walking test goes in by the slider, visits every room, leaves by the side door, crosses the east deck and comes back: 9 rooms, 3,784 steps, 5 doors.

### The bath stove

A wood-fired stove stands on the east deck in the open air, north of the lean-to roof: a granite hearth slab, a pot-bellied drum on three legs, an open fire door with a coal bed and a flame, a stovepipe with a rain cap, and a cauldron of water that boils, with 18 bubble domes that swell and burst, steam off the water and smoke from the pipe. Its light is clipped at the east wall of the cabin, so it does not shine into the bathroom. It is always lit.

Two faults were found in close-ups and fixed: the plane of the flame sat 10 cm too low, so the flame showed under the firebox; and the bubble domes were placed at the world origin instead of on the water, so the boil showed nothing.

### The beds

The cause of the movement: the light of the hearth (a point light that casts no shadow) shone up through the loft floor onto the bed, so the bed flickered with the fire. The fix is a gate in the indoor materials (`bunker/js/surface.js`): a lamp on the ground floor cannot light a point in the loft when the line between them passes under the loft floor. Measured on two frames of the same instant with the flicker of the fire forced to its two extremes, the mean difference in the bed region fell from 3.36 levels (13.7 % of its pixels over 8 levels, the largest 34) to 0.81 (0.45 % over 8), which is the dither level of the floor beside it (0.72 to 0.82). The upper walls and the ceiling of the bedroom still flicker with the fire, which is right. The quilts of the bunks were also lifted onto their mattresses. The bed was looked at by day and at night, and the bunks in a frame of their own.

### The launchers

`Play-Windows.bat`, `Play-Mac.command` and `Play-Linux.sh` start a small local web server that listens on this computer only, and open the game. Only the Linux one and `serve.mjs` could be run here.

## 13. The public link of 5 December: a loading bar that never moved

The user asked for a permanent public link, got one, and reported a minute later that "the game does not load" and the percent was not advancing. The console held no error from the game: the red lines were wallet extensions (MetaMask, Zerion, Backpack, polkadot{.js}) and the host's own injected script.

**Cause.** The bar's elements were looked up inside the `ui` module's init, one line after that init's first progress call, and `ui` is the last of the 22 modules. Until then `window.__progress` only stored the value. So the card showed "Waking up 0%" through the whole start-up (weather, sky, mountains, 100 MB of scans, every module import and init) and jumped to 100% at the very end. A start took 75.7 s on the user's card on 4 December, so a minute of 0% was the normal picture and not a hang.

**Fixes** (`bunker/index.html`, `bunker/js/main.js`, `bunker/js/ui.js`, `bunker/js/textures.js`):

- the inline stub in `index.html` drives the bar itself from the first frame and writes the stage into the tab title ("42% · Growing the forest · Zhod Christmas Bunker"); the percent rounds down, so 100% means ready;
- a module file that does not arrive within 45 s is tried once more and then skipped, and whatever failed to build is named on the intro card;
- the yield between steps is a message task and not a timer, so a tab in the background is no longer held to one step a second (with the tab hidden the start took 286.8 s on the user's card on 4 December, against 75.7 s in front);
- a scan that fails to download is tried once more, and after 12 s on one scan the label says the connection is slow;
- the scans the site ships went from 100.1 MB to 34.5 MB: the eight sets the loader never uses above 1024 px are shipped at 1024, and the JPEG quality is 93 (diffuse), 95 (normal, 97 for the snow relief) and 93 (ARM) (`tools/optimize_textures.py`). The host sends `Cache-Control: no-store`, so every visit downloads them again.

**Measured.** From the public link with the interface on (`lookdev/tmp/boot_bar.log`, software renderer): 13% at 4 to 10 s, the scans 18% to 40%, the modules 42% to 97%, 99% "Teaching the graphics card" at 41 s, 100% "Ready" at 97 s. Frames rendered with the old and the new scans differ by 0.11 and 0.03 grey levels on average, largest 8 (`lookdev/tmp/t1_ab_sheet.png`).

**Not measured.** The start-up on the user's card from the public link, and the reflection fix of section 9. `?bench=1` prints both.

## 14. The four reports of 5 December

The user sent three screenshots and a two-hour deadline: things flying about in the west lawn, a white lake in the rain, no rain at all and no difference between the rain, blizzard and thunderstorm buttons ("the physics of things are still off"), and the coats in the mudroom.

### Rain: why nothing was ever drawn

The streak quad is laid out in screen space: x across the streak, y along it, the along direction being the drop's velocity projected on the screen.

    mv.xy += d * (position.y * len) + vec2(-d.y, d.x) * (position.x * wid);

The two axes `(-d.y, d.x)` and `d` have determinant -1, so the quad is turned over. With the default `FrontSide` every streak was back-face culled: the rain mesh drew nothing in any preset on any card, and only the splashes, the wet surfaces and the cloud showed. The snow quad is not turned over, which is why snow was always visible. Measured before the fix (`lookdev/tmp/rain_diag.log`): the mesh was visible with 3,363 instances, 189 streaks fell inside the view, and hiding or showing it changed 2,078 pixels by at most 6 levels out of 255. The fix is `side: THREE.DoubleSide` on the precipitation material (`bunker/js/particles.js`). The fragment shader's `smoothstep` calls with their edges the wrong way round (undefined in GLSL) were replaced by `1.0 - smoothstep(...)` in the same change.

### The three wet presets

| | Rain (`light`) | Downpour (`heavy`) | Thunderstorm (`storm`) |
|---|---|---|---|
| rate | 2 mm/h | 7 mm/h | 16 mm/h |
| wind | 4.5 m/s | 8.5 m/s | 13 m/s |
| share of the streaks | 0.23 | 0.56 | 1.00 |
| length of a streak | 0.30 m | 0.46 m | 0.74 m |
| lean from vertical | 23 deg | 39 deg | 51 deg |
| width | 1.7 px | 2.0 px | 2.4 px |
| opacity | 0.70 | 0.81 | 0.96 |
| splashes | 21 a second | 51 a second | 90 a second |

The share is `pow(rate / 16, 0.7)` of 14,000 streaks (5,000 in the light mode) in a box 22 x 18 x 22 m round the camera. A streak is the distance a drop travels during its exposure, 0.024 to 0.052 s: it falls at 8 to 9.9 m/s and is carried downwind at 0.85 times the 10 m wind, so the wind lays it over. The thunderstorm adds lightning and thunder when the air is above 6 degC; below that the same preset is a blizzard (snow, 16,000 flakes, about 1 m/s down, carried at 0.85 times the wind, so nearly flat at 13 m/s). Nothing falls under the cabin's roofs.

**Resolution.** A streak is never thinner than 1.5 px, so the same number of streaks covers a third as much of a 1080-row picture as of a 360-row one. The count now scales with the height of the picture, from x1 at 360 rows to x3 at 1080 and above: 9,500, 23,600 and 42,000 streaks at 1080p. Only the 640x360 case (x1) was rendered here. (This is the build of 09:03 UTC, the one on the public link; the rewrite of section 15 changed the law to the square root of the height: x1.73 at 1080 rows, 28,000 streaks in a storm.)

**Rendered** (640x360, software renderer, `lookdev/tmp/v5/`): `v5_light.png`, `v5_heavy.png` and `v5_thunder.png` from the dock on 20 October at 15:00, `v5_porch_heavy.png` from the porch (splashes on the path), `v5_high_heavy.png` from above the cabin, `v5_blizzard.png` on 15 January.

### The lake in the rain

Whitecap coverage now follows Monahan and O'Muircheartaigh (1986), W = 3.84e-6 U10^3.41: 0.6 % of the surface at 8.5 m/s and 2.4 % at 13 m/s, drawn three and a half times larger so the crests can be seen at this scale and capped at half the surface (`bunker/js/water.js`). In the six frames the lake stays dark teal with a scatter of breaking crests and wind streaks in the storm.

The user's frame also read "Lake ice 21" on 20 October, when the lake should be open water: after a jump of the date the cover of the ice took about four and a half seconds to sweep off the lake, and a screenshot taken inside that window shows a white sheet with thaw leads. It now takes about two: the rate while the season settles went from 0.22 to 0.45 a second and the easing rate from 0.9 to 2.5 a second (`bunker/js/climate.js`).

### The coats

`coat()` in `bunker/js/models.js` was rebuilt: a lofted body with folds, a collar, a hood on the winter coats, two-part sleeves with cuffs, a placket with five buttons and two patch pockets with flaps. The cloth is `M.coatCloth` (`bunker/js/interior.js`), a fine weave that shares the wool shader, so the grid of the old cloth is gone. The second coat hangs on the fourth hook. `lookdev/tmp/v4/v4_mud.png`.

### The things in the west lawn

The user's two screenshots of 5 December, 14:27 show a pale plank with a slanted leg and two black poles, each with a hook at the top and a flat collar at the foot, out in the west lawn and in the air. They are parts of the porch, carried out of place by a rocking chair.

`bunker/js/porch.js` bakes the whole porch into a few merged meshes. Every vertex carries the index of the body that moves it (`aBody`), and the vertex shader turns a vertex about that body's pivot: `pivot + R (v - pivot)`. The parts that do not move are baked with the index -1, and the shader's `int(floor(aBody + 0.5))` keeps -1 apart from body 0 for that reason. But the code that wrote the attribute filled it only when the index was not negative (`if (bodyIndex >= 0) b.fill(bodyIndex)`), so a fixed part was left at 0: the index of rocking chair A. The fixed parts are the beam the porch swing hangs from (a 2.73 m plank) with its knee brace, the iron strap and plate that tie the beam to the wall, the two iron brackets that carry the hanging lanterns, and the hanger of the wind chimes. All of them turned with chair A: about its runner while it rocked, and about its pivot through the vertical while it turned to face the wind (the chair's yaw follows the wind direction and has no limit).

With the chair turned to face a northerly wind (yaw pi + 0.2, rock 0.3 rad), from the same matrices the shader uses: the beam's centre goes from (8.4, 5.2, 6.2) to (-21.2, 5.4, 10.6), the hook of the left lantern bracket from (-2.6, 5.6, 9.4) to (-11.1, 4.9, 5.3) and the hook of the right one to (-16.2, 4.9, 6.3). That is the west lawn, about five metres above the ground, the plank leftmost and the two poles to its right, as in the screenshot. In the live build the wind direction could be anywhere within 180 degrees of the preset (the veer fault in section 15), so the chair could be turned that far.

The first reading of these screenshots (a log bench and a bird feeder from an older copy) was wrong. The chopping block with its axe, the bucket and the stump stand in their live-build places in both screenshots, so the screenshots are of the live build. The Christmas pieces are missing in them because the date was outside days 330 to 5.

The fix fills the index for every part, so a fixed part stays at -1. The porch's own test counts the fixed vertices and fails if any vertex outside chair A's footprint carries index 0 (`fixedVerts`, `stray`). Frames: `lookdev/tmp/vc/vc_user_bug.png` and `vc_user_fixed.png` (a long lens on the west lawn: the fault, simulated by setting the fixed parts back to 0, and then the fix), `vc_porch_bug.png` and `vc_porch_fixed.png` (the whole front of the cabin).

**Measured** (`lookdev/tmp/vc.log`, build 2026-12-05 16:37 UTC). With the fault simulated and chair A at yaw pi + 0.2 with a rock of 0.3 rad, the plank and the two hooked poles stand in the west lawn about 5 m up (`vc_user_bug_zoom.png`); with the fix they are not there (`vc_user_fixed_zoom.png`). Section 8 of the porch test: 6,024 fixed vertices, 0 stray, in the winter and in the summer run (21 of 21 module tests in each). Called right after those views the porch test fails its deck condition (60 samples below the deck), because the views had forced the chair to a 0.3 rad rock.

### The flag in the wind

The lake screenshot showed the flag hanging limp and wrapped round its pole in a 31 km/h wind. It reproduces here: `lookdev/tmp/v7/v7_flag_heavy.png`. The cause is in the cloth model (`bunker/js/cloth.js`): the wind pushes on each patch only along its normal, and a flag that hangs edge-on to the wind gets no force at all, so gravity keeps it along the pole; the only pull downwind was a skin friction of 0.018. The fix gives the flag its own drag along the surface (`cf: 0.08`, the drag coefficient of a flag) and a lighter cloth (0.12 kg/m2). With it the flag streams out flat in 8.5 m/s (`lookdev/tmp/v8/v8_flag.png`), and its mean direction at 8 m/s is 9.1 deg from the wind, against 12.1 deg before (the test's limit is 25). The laundry is unchanged.

**Measured.** The 19 module tests pass on the code of this round before the flag fix (`lookdev/tmp/t2_after.log`: 571 objects, none with a non-finite matrix or geometry, 499 geometries, no failed module). After the flag fix the cloth test passes and the porch test fails, because that run had the wind forced to 8.5 m/s and 3 of 184 chime rings came without a collision (`lookdev/tmp/v8.log`); the flag fix does not touch the porch, and the porch test passed in the normal-weather run. The zipped package boots from the unzipped folder (`lookdev/tmp/boot_package.log`). The public address of the final build is https://07e3vdscjnlf4.space.mcode.io; the earlier addresses still answer with the code they were deployed with.

**Not measured.** The rain at 1080p and on the user's card, the frame rate with 28,000 streaks in a storm, and whether the things in the west lawn are gone on the user's machine.

## 15. The rain, the snow and the three sciences (5 December, afternoon)

The user's report at 14:27, with two screenshots of things in the west lawn: "The rain looks like dots on the screen. They don't have any and they don't even fall properly. The snow too: the snow is falling left and right, left and right. It's weird. I need proper physics, like the way real life would be... It's unpredictable. It has a pattern but it's not a pattern... Rain falls. Sometimes it reduces, sometimes it goes up. I need everything: the entire physics and chemistry and everything that goes with it, the same to biology." Asked where the sciences should show, the user chose the world, a notebook, and things to manage ("feed the fire, keep the lake alive").

### What falls is simulated

`bunker/js/weather.js` is new and has no three.js in it, so it also runs in Node. Nothing about rain or snow is a texture that scrolls.

| | Rule |
|---|---|
| Rate | The preset (light 2, heavy 7, storm 16 mm/h) is the mean of a stochastic process: a log-normal Ornstein-Uhlenbeck wander (correlation 38 s, sigma 0.5) plus passing shower cells and dry slots (one every 14 to 44 s, 6 to 18 s long, 0.35 to 1.25 in log space). Five minutes of "heavy" in Node ran from 1.41 to 21.91 mm/h. The conditions panel says when the rain is picking up or easing off. |
| Phase | The snow fraction follows the wet-bulb temperature (Stull 2011): all snow at 0 degC and 95 % humidity, 62 % at 1 degC, none at 2 degC. |
| Drop size | Marshall-Palmer, sampled by mass: mean diameter 0.84 mm at 0.5 mm/h, 1.13 at 2, 1.47 at 7, 1.75 at 16. |
| Fall speed | Atlas and Ulbrich's fit to Gunn and Kinzer: 2.02 m/s at 0.5 mm, 4.00 at 1 mm, 6.55 at 2 mm, 8.72 at 4 mm. |
| Motion | Every drop and flake is a particle on the CPU. Its velocity relaxes to (wind - terminal velocity) with the time constant v_t / g, and the wind is the shared field (log law plus gusts) at the particle's own place. In the Node check no drop moved against the wind. |
| Snow | A flake falls at 0.55 + 0.11 d m/s (d in mm, 1.5 to 8 mm) and flutters on two detuned waves per axis, at most 0.64 m/s. |
| Evaporation | Below the cloud the small drops vanish in dry air. |

The GPU only draws: each simulated drop is one streak along its own velocity, as long as the distance it covers in a 1/60 s shutter, never thinner than 1.5 px at 360 lines (2.6 px at 1080, where 1.73 times as many are drawn); each simulated flake is drawn as a group of three round it. The box round the camera is 22 x 18 x 22 m for rain and 20 x 16 x 20 m for snow; nothing falls under the cabin's roofs, under the deck or under the lake's surface.

Cost on this machine's CPU, one step: storm rain at 1080 lines 2.96 ms (28,000 particles), heavy snow 3.18 ms (24,000), light rain 1.93 ms.

### The wind that goes with snow

The first frames of the rewrite showed the fault the user had described. A flake falls at about 1 m/s; the wind of the rain presets (4.5 and 8.5 m/s at 10 m) carried it 74 degrees from vertical in "light" and 81 degrees in "heavy", and the gusts swung it from side to side. Real snow does that in a gale, but a snowy day is usually calm, because the cold air near the ground is stable.

Each wet preset now has two winds: the wind when it rains and the wind when it snows. The world's wind (trees, flag, smoke, canoe, flakes) eases to the snow value as the precipitation turns to snow (`climate.windTarget()`), so everything feels the same air and the "Wind" row shows it.

| Preset | Rain wind at 10 m | Snow wind at 10 m | Lean of rain at 2 m / 5 m | Lean of snow at 2 m / 5 m |
|---|---|---|---|---|
| Light | 3.0 m/s | 0.6 m/s | 27 / 32 deg | 25 / 31 deg |
| Heavy | 6.0 m/s | 1.5 m/s | 40 / 46 deg | 48 / 54 deg |
| Storm | 13 m/s | 13 m/s | 58 / 64 deg | 84 / 86 deg |

The leans are computed from the model (wind at height y = U10 ln(y / 0.05) / ln 200; mean fall speed of the drops of that rate; 0.88 and 0.93 m/s for the flakes), not measured in frames.

### The wind direction was swinging from side to side

The second cause was in `wind.js` itself, and it moved everything that hangs or leans in the wind. The direction is meant to veer slowly around the preset's by about 0.35 rad (the comment in the code says so), but the numbers gave a stationary spread of sig x sqrt(3 tau) = 1.0 rad with tau = 28 s. Measured in Node over an hour (`lookdev/tmp/veer_probe.mjs`): one standard deviation 58 degrees, the direction anywhere within 180 degrees of the preset, and it turned by 62 degrees in an average ten seconds. That is the "falling left and right, left and right" the user described. It also put the canoe in the wrong place for its own test: the moored boat lay south of the cleat, where the lake bed rises to the shallows 15 m east of the dock.

The veer is now tau = 45 s, tauV = 8 s, sig = 0.0186: one standard deviation 0.25 rad (measured 14.3 degrees over an hour, within 43 degrees of the preset), 13.8 degrees in an average ten seconds.

### The three sciences

`bunker/js/science.js` is new and has no three.js in it either.

- **Chemistry of the fires.** Wood is mostly cellulose: 162 g of it burns with 192 g of oxygen to 264 g of carbon dioxide and 90 g of water, releasing about 16.5 MJ. The water already in the wood (15 % in seasoned logs, up to 50 % in wet ones) is boiled off first and keeps the gases from burning completely: less heat, more smoke, more carbon monoxide. A fire's size follows its fuel load up to what the chimney's draft allows, and rain drowns the open pit. One log is 1.6 kg; the hearth gives about 7.5 kW, the pit 8 kW and the bath stove 5 kW.
- **The cabin air.** Heat from the hearth minus what the walls lose (230 W/K), with a thermal mass of 3.2 MJ/K; the share of flue gas that spills into the room raises its carbon dioxide; condensation forms on cold panes.
- **Biology of the lake.** A mixed layer 3 m deep. Light, temperature and phosphorus drive the algae; zooplankton graze the algae; fish eat the zooplankton; bacteria rot the litter and use up oxygen doing it. Under ice nothing is exchanged with the air, so the oxygen falls all winter. Carbon dioxide and pH follow the carbonate equilibrium.

Three things can be done: **cut an air hole** in the ice (the oxygen comes back; the hole skins over again in the cold), **sweep the snow off** a 30 m disc of ice (light reaches the water and the algae grow) and **skim the algae** off open water in a bloom. The air hole and the swept disc are drawn on the lake by `water.js`.

### The notebook

The book button (or N) opens a panel beside the conditions: the verdict on the fires and on the lake, ten live numbers, six buttons (Feed hearth, Feed pit, Feed stove, Cut hole, Sweep snow, Skim algae; each has its full sentence as a tooltip and says why when it is disabled) and a journal of the last six things that happened.

**Frames** (`lookdev/tmp/vb/`, 640x360, build 2026-12-05 16:04 UTC): `vb_snow_calm.png` (light snow, almost straight down), `vb_snow_heavy.png` (heavy snow, about 45 degrees), `vb_rain_light.png`, `vb_rain_heavy.png` and `vb_rain_storm.png` (the three rain presets: density, streak length and lean all differ, whitecaps only in the storm), `vb_clear.png` (the canoe afloat by the dock in clear summer), `vb_hole.png` (the air hole in the ice), `vb_sweep.png` (the swept disc, the canoe on the beach), `vb_stove.png` (the bath stove burning), `vb_bloom.png` (the lake green with algae), `ui_notebook.png` and `ui_1536_winter.png` (the notebook).

**Measured.** `tools/verify_build.mjs` on that build: 21 of 21 module tests on a clear winter afternoon and 21 of 21 on a clear summer afternoon (the canoe and the loon dive included), no non-finite matrix or geometry, no failed module. The notebook at 1280 x 720 scrolls (content 679 px, visible 427 px, the lake buttons in view); at 1536 x 864 everything down to the lake verdict is in view (458 px of 571) and only the journal scrolls once it is full. The final build of the afternoon (16:37 UTC, with the porch fix and the notebook's tooltip fix) went through the same check with the same result: 21 of 21 in winter and 21 of 21 in summer, `lookdev/tmp/vc.log`.

**Not measured.** The rain and snow at 1080p and on the user's card, and the streaks in motion at full frame rate. What the user saw on the live build ("its streaks, still weird") came without a screenshot, so it could not be matched to anything in a frame.

## 16. The black screen and the missing trees (5 December, evening)

The visitor reported that the last build showed no trees, no seasons and a black screen, and that the notebook sat on the screen with no way to fold it. The black screen has nothing to do with the graphics card: it is in the frame loop, and it is reproduced here.

**What happens.** At the end of the start-up the loop reads the clock (`last = performance.now()`) and from then on takes each animation frame's time stamp as `now`. A frame's time stamp is the time the frame was meant to begin, not the time its callback runs, so the first frame after a start-up that kept the main thread busy (the two warm-up renders and their shader compiles) can carry a time stamp older than `last`. The step was `dt = min(raw, 0.1)`, which is then negative. `wind.update` adds `sig * Math.sqrt(dt) * gauss()` to the wind's veer velocity: with a negative step that is NaN, and so are the veer and the wind direction from then on, for good. Everything that reads the wind direction (the trees' oscillators, the grass, the cloth, the smoke, the rain and snow, the drift of the clouds, the ripples of the lake) then computes NaN positions or NaN colours, and the post chain's NaN scrub paints a NaN pixel black. In the frames below the whole 3D view is black under the interface, which is why there were no trees and no seasons to see.

**Measured** (`lookdev/tmp/negdt.mjs`: the live page, no capture flag, 480 x 270, software renderer):

| Code | First frame | Wind afterwards (veer, veerV, angle) | Clock | Picture |
|---|---|---|---|---|
| published (16:37), nothing forced | time stamp 132,965.7 ms, clock 132,971.3 ms at the callback | NaN, NaN, NaN | 0.395 s | not waited for |
| published (16:37), first time stamps moved 3 s into the past | forced | NaN, NaN, NaN | -2.606 s | black 3D view under the interface: `lookdev/tmp/neg_old.png` |
| fixed, the same forced step | forced | -0.0041, -0.0083, 0.1459 | 0.383 s | normal: `lookdev/tmp/neg_new.png` |
| fixed, nothing forced | time stamp 141,580.9 ms, clock 141,595.0 ms | -0.0045, -0.0089, 0.1455 | 0.400 s | normal: `lookdev/tmp/neg_new_nat.png` |

**The fix** (`main.js`): `advance()` takes no backward step (`dt = dt > 0 ? dt : 0`), and the loop clamps `raw` at 0. The step is still capped at 0.1 s.

**Why the harness never saw it.** Every check so far ran the page with `?capture=1`, where the simulation is stepped by the harness with `__advance(1 / 30)` and the real-time loop never runs. The live loop had only been looked at for "no errors".

**The 1536 x 864 frame of the afternoon's verification** (`lookdev/tmp/vc/ui_1536_winter.png`) shows a black canvas under the interface. That one is a capture artefact and not this fault: the harness changed the viewport after the last render, and a canvas that is resized when nothing is drawn afterwards is left empty. The harness now lets the page's own resize run before the frame is drawn (`tools/verify_build.mjs`).

**The interface.** The notebook starts closed. The camera list, the conditions and the notebook each have an arrow in their title bar that folds the panel down to its title; the dock has a button that folds it to a small "Controls" button. `tools/ui_check.mjs` checks all four.
