#!/usr/bin/env python3
# tools/pass_views.py — the frame list of a look-dev pass: the 20 frames of the add-on, plus the frames its numeric checks need.
#
#   python3 tools/pass_views.py 01        -> lookdev/pass-01/views.json
#
# Rendered by tools/multi.mjs with --resume 1, so a pass can be rendered in several runs (a run is cut off at 30 minutes):
#   LIVE=1 node tools/multi.mjs --size 640x360 --warm 2 --timeout 900 --resume 1 --views lookdev/pass-01/views.json --outdir lookdev/pass-01
# Then: python3 tools/metrics.py lookdev/pass-01
#
# Frames 1-13 are the cinematic shots at t = 6 s of their dolly. Frames 14-20 are still cameras inside the cabin (the shots list has
# no room cameras), at a standing eye height of 1.6 m above the floor (FLOOR 3.2, LOFT 6.1). The table of the add-on leaves the season
# open for frames 17-19 and the hour open for frames 6 and 12; the choices made here are written next to each frame.
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FLOOR, LOFT = 3.2, 6.1
EYE, EYE_LOFT = FLOOR + 1.6, LOFT + 1.6
SHAFTS_OFF = 'window.__G.post.shaftBoost = 0'
SHAFTS_ON = 'window.__G.post.shaftBoost = 1'

# the pines shot at t = 6 s of its 14 s dolly, as a still camera (shots.js): the forest edge behind the cabin fills the frame
PINES_CAM = [38.85, 2.77, 45.3]
PINES_LOOK = [-0.43, 6.2, 3.1]
PINES_FOV = 32


def shot(name, shot, season, hour, wx='clear', **kw):
    v = {'name': name, 'shot': shot, 'season': season, 'hour': hour, 'wx': wx}
    v.update(kw)
    return v


def cam(name, camera, look, fov, season, hour, wx='clear', **kw):
    v = {'name': name, 'camera': camera, 'look': look, 'fov': fov, 'season': season, 'hour': hour, 'wx': wx}
    v.update(kw)
    return v


def build():
    V = []
    # ---- the 20 frames of the add-on ------------------------------------------------------------------------------------
    V.append(shot('f01_lake_winter_1630', 'lake', 'winter', 16.5))                    # the hero frame
    V.append(shot('f02_lake_summer_1100', 'lake', 'summer', 11))
    V.append(shot('f03_lake_autumn_0800_fog', 'lake', 'autumn', 8, 'fog'))
    V.append(shot('f04_lake_spring_1800_rain', 'lake', 'spring', 18, 'light'))
    V.append(shot('f05_lake_winter_2100', 'lake', 'winter', 21))                      # neon on, fire lit
    V.append(shot('f06_lake_winter_storm', 'lake', 'winter', 14, 'storm'))            # hour open in the table: a daylight blizzard
    V.append(shot('f07_water_summer_1930', 'water', 'summer', 19.5))
    V.append(cam('f08_porch_winter_1700_snow', [-7.3, FLOOR + 1.55, 8.6], [6.0, FLOOR + 1.1, 7.4], 50, 'winter', 17, 'light'))      # on the deck by the west rail, looking along the porch (pass 02: the lawn camera was cluttered)
    V.append(shot('f09_pines_autumn_1500', 'pines', 'autumn', 15))
    V.append(shot('f10_meadow_summer_1000', 'meadow', 'summer', 10))
    V.append(shot('f11_aerial_autumn_1400', 'aerial', 'autumn', 14))
    V.append(shot('f12_macro_spring_rain', 'macro', 'spring', 15, 'light'))           # hour open in the table: mid-afternoon
    V.append(shot('f13_hearth_winter_2000', 'hearth', 'winter', 20))                  # fire and lamps on
    V.append(cam('f14_greatroom_from_loft_winter_2200', [1.4, 7.8, 0.62], [-4.6, 4.3, 3.3], 60, 'winter', 22))                  # at the balcony rail, looking down at the fire, the tree and the glass wall
    V.append(cam('f15_kitchen_winter_0730', [2.7, EYE, -0.4], [-0.9, 4.3, -3.9], 62, 'winter', 7.5))
    V.append(cam('f16_kitchen_dining_summer_1300', [2.9, EYE + 0.1, -0.2], [-4.6, 4.1, -3.2], 68, 'summer', 13))
    V.append(cam('f17_bedroom_winter_2200', [-2.1, EYE_LOFT, -1.0], [-6.2, 6.7, -2.5], 62, 'winter', 22))      # season open: winter; from the door, toward the bed and both lamps
    V.append(cam('f18_bunk_winter_2000', [2.2, EYE_LOFT, -0.2], [4.0, 7.0, -3.5], 64, 'winter', 20))          # season open: winter
    V.append(cam('f19_bath_winter_0700', [3.75, EYE, -0.3], [5.9, 4.2, -3.6], 66, 'winter', 7))              # season open: winter
    V.append(cam('f20_front_door_winter_dusk', [5.35, EYE, 5.15], [0.5, 4.3, 2.2], 70, 'winter', 17))          # dusk in December: on the threshold, looking in at the great room
    # ---- the frames the numeric checks need ----------------------------------------------------------------------------
    # Sun shafts on and off (the add-on: a gentle accent at golden hour and in mist, invisible at clear midday). The two frames of a
    # pair are taken at the same moment of the simulation (no settle, no warm-up steps), so their difference is the shafts alone.
    V.append(shot('x01_shafts_on', 'lake', 'winter', 16.5, settle=False, warm=0, pre=SHAFTS_ON))
    V.append(shot('x01_shafts_off', 'lake', 'winter', 16.5, settle=False, warm=0, pre=SHAFTS_OFF))
    V.append(shot('x02_shafts_on', 'lake', 'summer', 11, settle=False, warm=0, pre=SHAFTS_ON))
    V.append(shot('x02_shafts_off', 'lake', 'summer', 11, settle=False, warm=0, pre=SHAFTS_OFF))
    # steady exposure: one still camera, one second apart
    V.append(cam('x03_steady_a', PINES_CAM, PINES_LOOK, PINES_FOV, 'winter', 16.5, warm=2, pre=SHAFTS_ON))
    V.append(cam('x03_steady_b', PINES_CAM, PINES_LOOK, PINES_FOV, 'winter', 16.5, warm=32, pre=SHAFTS_ON))
    # determinism: the same still frame twice with the wind off (two consecutive frames must be identical in the crown). Two seconds
    # of calm let the sway left over from the previous view die away.
    # (pass 03: the same instant drawn again as x04_det_a_rep, and a second frame one second later; the crown region is compared)
    V.append(cam('x04_det_a', PINES_CAM, PINES_LOOK, PINES_FOV, 'summer', 15, wind=0, warm=900, pre=SHAFTS_ON, repeat=True, roi=[500, 0, 640, 240]))
    V.append(cam('x04_det_b', PINES_CAM, PINES_LOOK, PINES_FOV, 'summer', 15, wind=0, warm=30, pre=SHAFTS_ON, roi=[500, 0, 640, 240]))
    # snow in sun and daylight shadows: winter noon, on the meadow and across the lake (the probe reads the light itself)
    # x07 is a still camera at the meadow's east edge, where the forest behind it throws its shadow across level snow, so sun and shade
    # lie side by side (pass 03: the meadow shot itself was moved 16 m on, out of that shadow)
    V.append(cam('x07_snow_noon', [-30, 3.3, 20], [-52, 3.2, 6], 40, 'winter', 12, warm=2, pre=SHAFTS_ON, probe=True))
    V.append(shot('x08_snow_noon_lake', 'lake', 'winter', 12, warm=400, pre=SHAFTS_ON, probe=True))
    V.append(cam('x06_meadow_summer_1000', [-30, 3.3, 20], [-52, 3.2, 6], 40, 'summer', 10, warm=2, pre=SHAFTS_ON, probe=True))       # the same probe on a summer frame: a shadow measurement, not a beauty frame (the shot f10 is the meadow frame)
    # the camera of the motion clips, to check its framing before 54 frames are spent on it
    V.append(cam('x05_clipcam', [-3.0, 3.4, 36.0], [-4.0, 3.2, 14.0], 50, 'summer', 15, wind=7, warm=2, pre=SHAFTS_ON))
    # every other view leaves the shafts on (a resumed run may start anywhere in the list)
    for v in V:
        if not v['name'].endswith('_shafts_off') and 'pre' not in v:
            v['pre'] = SHAFTS_ON
    # The chimney smoke needs ten seconds and more to become a plume (the puffs live 9 to 14 s), so every view that can see the
    # chimney is given 400 steps (13 s) of simulation before its frame. The second frame of a shafts pair goes on from the first.
    for v in V:
        if v['name'].endswith('_shafts_off') or v['name'].startswith('x0'):
            continue
        if v.get('shot') in ('lake', 'water', 'pines', 'aerial') or v['name'] == 'x05_clipcam':
            v['warm'] = 400
    for v in V:
        if v['name'] in ('x01_shafts_on', 'x02_shafts_on'):
            v['warm'] = 400
    # Render in season order: the broadleaf impostors are re-baked whenever the season state changes, and a re-bake costs minutes
    # under a software renderer. The frames are named, so their order on disk does not matter.
    rank = {'winter': 0, 'summer': 1, 'autumn': 2, 'spring': 3}
    V.sort(key=lambda v: rank[v['season']])
    return V


if __name__ == '__main__':
    nn = sys.argv[1] if len(sys.argv) > 1 else '01'
    d = os.path.join(ROOT, 'lookdev', 'pass-' + nn)
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, 'views.json')
    json.dump(build(), open(p, 'w'), indent=1)
    print(p, len(build()), 'views')
