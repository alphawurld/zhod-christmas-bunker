# Add-on: known pitfalls (hindsight from the first build)

Paste this after the main prompt to give the model the lessons learned building the first version. Leave it out for a blind test.

## Real problems hit while building the first version

- **Props in the water:**
  - If the shoreline ends up closer to the cabin than planned, chairs, Christmas lights and the canoe end up in the lake.
  - Derive every prop's height from the terrain height function, and assert it in a test.
- **A drifting camera:**
  - OrbitControls damping keeps the camera spinning after you let go, which feels wrong.
  - Turn damping off.
- **An over-lit interior:**
  - Indoor lamps blow out the view.
  - Keep them dim, shaded and warm, and drop the night exposure boost indoors.
- **Sun shafts silently missing:**
  - If both of the composer's ping-pong render targets share one depth texture, the pass samples the texture it's writing to, and the GPU skips the draw without any error.
  - Give each target its own depth texture.
- **Objects vanishing:**
  - A spring integrator that reads a value before it's set produces NaN, and the object disappears.
  - Guard every integrator, and scrub non-finite pixels before bloom.
- **Silent mismatches:** captions or season names compared with different capitalisation simply fail to match. Normalise case.
- **White squares:**
  - Emissive hanging lanterns bloom into solid blocks.
  - Use a warm, limited glow.
- **Merged birds:**
  - Two birds assigned the same feeder perch overlap into one.
  - Reserve each perch.
- **Fake trees:**
  - Deciduous trees built as visible sticks with sparse leaves look fake.
  - Crowns must be full.
- **The toy look:**
  - The first all-primitive version was rejected: plain boxes, cylinders and spheres read as toys.
  - Every shape needs bevels, taper, irregularity and real texture.

## Common traps in this kind of build

- **Weather leaking indoors:**
  - Sharing outdoor materials with indoor objects puts snow and wetness on the sofa.
  - Give indoor objects their own dry copies, and keep rain and snow out from under the roofs.
- **Shader recompile stutter:**
  - Changing the number of lights in three.js recompiles every material.
  - Keep a fixed pool of lights, and move or recolour them instead.
- **Shots that miss their subject:** a "meadow" shot that mostly shows the lake. Check that each shot frames what it's named for.
- **Foliage sparkle:** alpha-tested cards shimmer at a distance without alpha-to-coverage and careful mipmaps.
- **Shadow map coverage:**
  - Too large an area blurs the shadows; too small cuts them off.
  - With manual shadow updates, update when the sun or anything casting a shadow moves.
