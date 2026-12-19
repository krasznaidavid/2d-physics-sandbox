# Particle liquids: drops that are not bodies

A plan, nothing built in the game yet (written 2026-12-18). Today every drop of water, lava, acid, oil, tar, molten
glass and every grain of sand, ash, slag, gunpowder and cinders is a Box2D circle body. This plan moves them into a
particle simulation of their own, after LiquidFun's method (github.com/google/liquidfun, archived February 2026), so
that liquids behave like liquids, cost less, and can be many more.

## Status (2026-12-19)

- **Prototype built, apart from the game:** `js/dev/liquidlab/` (`solver.js`, `scenes.js`, `lab.js`, `compare.js`,
  `wasm.js`) and the page `dev/liquidlab.html`. Water against fixed shapes, in script and in WebAssembly.
- **Stage 0 done, and its gate passed:** the solver in C (`native/liquid/`), built to `vendor/liquid/` by
  `dev/build-liquid.py`. On the phone it is 10 times as fast as Box2D's drops at 1,500 drops (the bar was 3). The
  results are under "Stage 0 results" below.
- **Stage 1 done, and its gate passed:** Box2D bodies in the liquid, on the page `dev/liquidbodies.html`, with
  `check()`. The user looked and chose **LiquidFun's own settings** over stage 1's firmer trial ones, accepting that
  deep water squeezes and splashes are lively (see "Stage 1 results").
- **Stage 2 done:** the drop store `js/physics/drops/`, on bodies, with every check unchanged (see "Stage 2
  results").
- **Stages 3 to 5 done, and merged into `main` on 2026-12-19** (with the pulleys, the toolbar groups and real rope
  R0): water (stage 3), acid, oil, lava, tar and molten glass (stage 4), and sand, gunpowder, ash, slag and cinders
  (stage 5, its gate passed) are particles. See "Stage 3 results" to "Stage 5 results", and the merge under "Stage 6
  results".
- **Stage 6 done** (on `liquids-merge`, waiting for main to take it): the body drops and `?liquid=` are deleted,
  the caps raised to the 5,000 drops the user chose (the PC first), the Benchmarks' Liquid Flood made 5,000 drops,
  the README brought up to date. The still-pool skip is not built: see "Stage 6 results". Open: the three Rewind gaps
  with drops (`acid-gate`, `elec-pool`, `elec-acid`).

## Why, and what the prototype showed

LiquidFun itself can't be used: it is a modified copy of the old Box2D 2.x with the particles built into that
engine's world, and the game runs Box2D v3. Its method can be: a drop is a point with a speed, drops closer than a
diameter push apart by how crowded they are, and that is all a liquid needs.

Measured on the PC, the same scene built both ways in one tab and stepped in turns of 60 (`compare.js`), settled
pools, the particle radius set to 5.8 px so both fill to the same depth, ms a step:

| Drops | Box2D drops, the whole `physicsStep` | Particles, two sub-steps |
|---|---|---|
| 1,000 | 1.06 | 0.30 |
| 1,500 | 1.68 | 0.43 |
| 5,000 | 5.75 | 1.48 |
| 10,000 | 11.5 | 3.18 |
| 2,000, a dam break still moving | 2.73 | 0.52 |

What it does well: two arms joined at the bottom level themselves; a light liquid floats on a heavy one by its
weight alone; a thick liquid runs thick; a dam break crosses the tank, climbs the far wall and sloshes back. Two runs
from the same start are equal to the last bit. No drop left a pool's walls in 900 steps, up to 10,000 drops.

What it does badly, each with a stage below that has to fix it:

- **Deep water squeezes.** In a pool of 5,000 the lower half holds 25% more drops than the upper at two sub-steps,
  17% at four, and the pool's depth changes with the number of sub-steps.
- **Splashes are too lively:** spray rises above the height the water started at.
- **LiquidFun's "powder" does not pile.** Grains scatter flat. The game's sand, which is rigid circles with friction
  and rolling resistance, piles far better.
- **One drop in 1,800 crossed a 3 px wall** under a jet at top speed.
- **A pool takes about 10 s to go fully calm,** and there is no sleeping: a still pool costs as much as a moving one.

**The phone is not measured.** The Honor Magic V2 was locked, its tab ran hidden, and the readings swung by five
times between runs. Two alternating runs gave the script solver about 1.4 times the speed of Box2D's drops, against
3.5 times on the PC. That is what Advanced Protection predicts: the phone runs script without the optimiser (about
100 times slower than the PC here) and WebAssembly at about a third of the PC's speed. So on the device where liquids
are slowest the gain depends on the solver being WebAssembly, and stage 0 measures exactly that before anything else
is built. (Measured since: 10 times as fast on the phone in WebAssembly. See "Stage 0 results".)

## What must stay true

These come from decisions already taken for the material framework and the Box2D port, and they shape the design.

- **The same result on every device, to the last bit.** Rewind, level solutions and shared scenes depend on it. So the
  solver has one implementation, in WebAssembly with 32-bit floats, and no script twin. It takes no sines or cosines
  from script: a body's turn comes from Box2D as the cosine and sine it already holds.
- **Same first, change later.** Restructuring must leave holelab, firelab, eleclab, rewindlab, the levels and the
  solutions `[]`. A change in how something moves is a named step the user can refuse. Stage 2 is the restructuring;
  every kind's switch to particles after it is a named change of its own.
- **Quality settings change looks only,** never the simulation.
- **No build step for the game.** The solver's `.wasm` is a checked-in file like `vendor/box2d3-wasm/`, rebuilt by
  hand only when its source changes.
- **Pushing `main` publishes.** A kind's switch reaches players only once its levels are checked.

## What the game does with drops today

Surveyed 2026-12-18 over everything outside `js/dev/`. This is the checklist for stages 2 to 5: each line is code
that today relies on a drop being a body.

- **The kinds** (`js/matter/drops.js`): eleven, all `phase: 'drop'`. No property says liquid or grain. By how they
  should move: **liquids** water, acid, lava, molten glass, oil, tar; **grains** sand, ash, slag, gunpowder
  (`powder`), cinders. Sour water is water with `meta.sour`; thinned acid is acid with `meta.strength`.
- **Made by:** `makeFluidDrop` (`physics/fluids.js`) and `makeDrop` (`toys/holes/matter.js`), from the brush,
  dispensers, white holes and holes re-pouring what they ate, terrain, steam condensing, acid leaving slag, fire
  leaving ash, tar and cinders, glass melting, level load, paste, the presets, and undo, redo, Rewind and Retry
  bringing drop objects back. Melting ice builds its water by hand (`materials.js` `waterDrop`) and skips the
  factory.
- **Removed by:** `consumeBodies` (`toys/common.js`) for holes, boiling, quenching, burning out, dissolving and
  fading; the eraser, Select's delete, undo of a pour, Rewind, Retry and Clear.
- **Pushed or moved by:** holes (pull, whirl, orbits, gun, jets, mergers), slow-time zones (`body.timeScale`), fans,
  portals (a teleport), blasts (a push, then a suck back), Pulse, the hammer, grabbing (a single drop can be
  grabbed today), tar sticking (forces at a contact), oil spits and powder bursts, ash riding a fire's plume, and a
  thruster, which can be mounted on a drop.
- **Rules that run on contacts:** the touch and mix rules (`js/matter/pairs.js`, about thirty rows naming a drop
  kind) through `eachContact` every second step; splashes on a first touch, which need the point and the closing
  speed; acid lying against a thing every eighth step; lava pooling (a union-find over lava touching lava: thirty
  or more is a pool); glass setting in groups; electricity through touching drops. Fuel fire is the exception: it
  spreads by its own 16 px grid of drops, not by contacts.
- **State a drop can carry** (`js/matter/state.js`): heat, burning, cook, wet and a dozen more on fuel drops; lava's
  cooling; ash's life; acid's strength and what it has spent; water's `sour` and `dewDrop`; sand melting to glass;
  volts and amps. Drops have no material-grid cells.
- **Referred to later:** by `body.id` (trails, start poses, grain shading, ash flutter, splash dedupe), and by object
  in a dozen sets and lists (fuels' lit drops, acid's spending drops, undo history, the selection, Rewind's body
  list, dispensers' streams).
- **Counted and capped:** 1,500 dispensed drops, 1,500 drops before terrain brings none, 350 and 150 a landscape,
  400 a level's pour, 150 a hole's spit, and the budgets in `js/matter/products.js`, each by its own scan of all
  bodies.
- **Drawn from:** `drawPhysicsBodies` picks the fluid circles out of the world list and hands them to `liquids.js`
  and `liquids-gl.js`, which read position, radius, kind, colour, heat, fade, acid strength, wet and the id.
- **Saved as:** a full body record a drop (scene format 3, levels 4), with no speed, and with most of the state
  above written but lost again on load. Rewind keeps six float32 a loose body every second step, 300 deep, plus
  each module's own snapshot.
- **In the campaign:** 20 levels hold about 2,390 drops (water 1,037, lava 636, acid 308, sand 261, gunpowder 148),
  and 21 hand out the liquid brush or a dispenser. No goal is about liquid.
- **In the engine:** Box2D's sleeping is off, so a still pool costs a full step today too. The bridge reads every
  body's place, turn (as cosine and sine), speed and spin in one block of eight float32 a body (`box2d/step.js`).
- **Gravity off** stops the physics step altogether, so drops hang still. Toggling gravity also overwrites every
  drop's air drag with one value, so each kind's own drag is lost today (ash 0.15, lava 0.04): a bug this plan
  need not keep.

## The design

### 1. The solver: C compiled to WebAssembly, a module of its own

Source in `native/liquid/`, the built file in `vendor/liquid/` with a loader of a few dozen lines. It is the lab's
solver with 32-bit floats throughout, and it knows nothing about the game: drops, shapes and poses go in as flat
arrays, places, contacts and pushes come out.

- **Its own module, not a rebuild of Box2D.** The shipped `box2d3-wasm` stays as it is. The two share nothing but
  blocks of numbers copied between their memories in one call each way.
- **No C library.** The solver needs only arithmetic and square roots, so it compiles freestanding with `clang
  --target=wasm32` and no Emscripten.
- **A step:** sort drops into a grid a diameter wide; find contacts between drops and with shapes; weights,
  pressure, damping, and each kind's own viscosity, tension and stickiness; stop a drop at a shape's edge; move.
  Sub-steps a step fixed for every device.
- **Stable ids.** The sort reorders drops every sub-step, so every drop has an id that never changes while it
  lives, and everything the game keeps about a drop is found by id.
- **A clock a drop**, for slow-time zones: a drop at 0.5 lives through half the step.
- **What stage 0 and 1 must add to the lab's version:** moving shapes and circles, pushes on bodies, a fix for the
  squeeze in deep water (more sub-steps, LiquidFun's static-pressure pass, or a density constraint, chosen by
  measurement), calmer splashes, and no leaks: a drop found inside a shape is put back on the side it came from,
  and a drop's path is tested against a shape's movement as well as its own.

### 2. Drops and bodies

- **Shapes in:** when the bridge makes, rebuilds or removes a body (`box2d/body.js`), its parts go to the solver in
  the body's own coordinates: convex polygons, and true circles for round parts, as Box2D has them.
- **Poses in:** after Box2D's step, the block of eight float32 a body is copied straight into the solver. Cosine
  and sine come from Box2D, so script computes no angle.
- **Pushes out:** the solver sums, for each body it touched, a force and a turning force. Script adds them to
  `body.force` and `body.torque`, which the bridge already passes to Box2D on the next step. Floating and being
  carried along come from this alone, as they come from contacts today: there is no buoyancy code now and none is
  planned.
- **Order in `physicsStep`:** Box2D steps, then the liquid steps against where the bodies ended up, then portals,
  swallowing and the rules, as now.
- **Kinds that are still bodies** meet particle kinds as any body does. That is what lets the kinds move over one
  at a time.

### 3. What a drop is to the game: the drop store

A new module, `js/physics/drops/`, is the only way the game makes, removes, finds, pushes and lists drops. It has two
backends behind one interface: today's bodies, and the particle solver. Which backend a kind uses is one table.

- **Hot data in the solver's memory:** place, speed, kind, radius, clock, id.
- **A drop object only for drops a rule touches.** The rules read `drop.position`, `drop.velocity`, `drop.id` and
  `drop.customMeta`, and keep drops in sets. So a particle drop that reaches a rule gets a small object with those
  same fields (place and speed read through from the arrays), made once and kept while the drop lives. Rule code
  then reads a drop the same way from either backend. A pool of plain water makes none.
- **Writes go through the store:** create, remove, set speed, kick, drag, move (portals), and "every drop within r
  of a point" for holes, fans, blasts, the eraser and Select. The store answers range questions from the solver's
  grid, where today each asks by scanning all bodies.
- **Counts by kind** kept as drops come and go, replacing the per-tick scans behind the caps and budgets.

### 4. Drops and the rules

The solver writes three lists, only on the steps the game asks for them (every second step for the rules, every
eighth for acid at rest):

- **Drop against body:** drop id, body, the point, the normal, how deep, the closing speed, and whether the touch
  is new this step (for splashes). Only for bodies flagged as having a rule with that kind.
- **Drop against drop,** only for pairs of kinds that have a rule (lava with lava for pooling, acid with water,
  oil with water, and so on), chosen by a table made from `pairs.js`.
- **A drop's crowding** (its summed weight), free from the solve: it tells surface from depth for the drawing, and
  replaces the lava pool's union-find where a count of neighbours is enough.

`eachContact` then yields these beside Box2D's own pairs, so `touchPair` and the rest dispatch as they do now.

### 5. Each kind's physics

New properties in `js/matter/schema.js`, set once a kind in `drops.js` and checked by `mattercheck`:

- `flows: 'liquid' | 'grain'`, which the registry lacks today.
- For particle kinds: `weight` (from today's density: oil 0.55 floats on water 0.7, lava 1.8 sinks), `viscous`
  (water and acid 0, oil a little, lava and molten glass thick, tar thickest), `tension`, `sticks` (tar).
- Bounce, friction, static friction and rolling resistance stop meaning anything for a kind once it is particles.

### 6. Saves, Rewind, levels, links

- **Loading converts.** A drop saved as a body record becomes a drop in whichever backend its kind uses. No level
  file is rewritten, so the solutions' level hashes hold.
- **A new scene format** writes drops compactly, a kind at a time, as places rounded to a tenth of a pixel, with
  the state the registry marks as saved. Shared links get shorter. Old scenes and links still load.
- **Rewind** copies the solver's columns every second step in place of six numbers a body. At 21 bytes a drop and
  300 snapshots, 1,500 drops take 9 MB and 10,000 take 63 MB, so **Rewind's memory, not speed, sets the cap on
  drops** unless Rewind keeps fewer snapshots when there are many drops. Stage 3 measures and proposes.

### 7. Drawing

`liquids-gl.js` and the canvas fallback take places, radii and kinds from the solver's arrays instead of a list of
bodies: one upload, no objects. The looks in `liquid-looks.js` stay. Particle drops at rest sit closer than their
drawn size and overlap, so the field pictures get denser input; the look is compared scene by scene with `drawlab`.

### 8. Rollout

- Each kind's move to particles is a **named change** with its own baselines, level checks and yes from the user.
- Until a kind's levels are checked it runs as particles only with `?liquid=particles` in the address, so the
  live site keeps today's behaviour and the user can compare both on any device.
- The body backend for a kind is deleted only in stage 6.

## Stages

Each ends in something that can be checked, and 0, 1 and 5 are gates where the plan can stop.

### Stage 0: the solver in WebAssembly, and the phone (gate). Small.

- Install a compiler (LLVM's `clang` and `wasm-ld`; the user's yes needed), port `solver.js` to C, load it on
  `dev/liquidlab.html` beside the script one.
- **Same on every device:** `liquidlab` fingerprints of the fixed scenes equal in Chrome on the PC, Chrome on the
  phone and Node.
- **Speed on the phone, unlocked and awake,** thermal status and speed caps recorded: 1,500, 5,000 and 10,000 drops
  against Box2D's drops in the same tab, in turns.
- **Done when** the numbers are in this document. **Go on only if** the WebAssembly solver is at least three times
  as fast as Box2D's drops on the phone at 1,500 drops. If it is not, stop: the prototype stays a lab.

#### Stage 0 results (2026-12-19)

**Verdict: the gate passes.** On the phone at 1,500 drops the WebAssembly solver takes 1.20 ms a step against 12.25
ms for Box2D's drops: 10.2 times as fast, where the bar was 3. The script solver there is only 1.1 times as fast.

**The compiler.** `winget install LLVM.LLVM` needs administrator rights, and its prompt went unanswered, so the build
uses **wasi-sdk 35** (github.com/WebAssembly/wasi-sdk, the WebAssembly project's own LLVM build: clang 23.1.6 and
wasm-ld), unpacked without installing into `C:\Users\david\tools\wasi-sdk-35.0-x86_64-windows`. Its clang is LLVM's
clang. The build uses none of wasi-sdk's C library: `--target=wasm32 -ffreestanding -nostdlib`. `dev/build-liquid.py`
finds that clang, or an LLVM install, or one named by `LLVM_BIN`. A trivial freestanding file compiled with it and
called from Node gave the right answer before the port was built.

**What was built.**
- `native/liquid/liquid.c`: `solver.js` line for line with 32-bit floats, no C library, about 500 lines. One module
  instance is one liquid; its memory is a bump allocator. Only `+ - * /` and square roots, no fused multiply-adds
  (`-ffp-contract=off`), no SIMD. The kinds' masses and viscosities come in from the lab's `KINDS` table.
- `vendor/liquid/liquid.wasm` (22 KB, checked in) and `liquid.js`, the loader: it compiles the module once, makes an
  instance a liquid, and reads the file under Node too.
- `js/dev/liquidlab/wasm.js`: `WasmLiquid`, the same face as the script `Liquid` (its arrays are views into the
  module's memory; the measures and the fingerprint are `solver.js`'s own code). `lab.js` and the page take
  `solver: 'wasm' | 'script'`; the page runs WebAssembly by default (`?solver=script` for the other).
  `compare.js` times Box2D drops, the script solver and the WebAssembly one in turns of 60 steps in one tab.
  `dev/liquidlab-node.mjs` runs the lab under Node.

**Same on every device.** `lab.fingerprints()` (seven fixed scenes, 300 steps each, the WebAssembly solver) gave the
same seven fingerprints in Chrome on the PC, under Node 22 and in Chrome on the phone:
`pool 1000:69368724, dam 2000:76b863bb, utube 1200:7c2b1dcf, ramps 900:25d565ed, layers 1860:a1126dda,
thick 1200:96cb149c, dew 300:8c7e75`.

**The port against the script solver**, by measures after 600 steps (`lab.measures()`, radius 5.8): pool tops
within 1.1 px, bottoms within 0.6 px, lower-half shares within 0.006, no drop out of any scene on either. Widths
agree within 1.5% except where a stream's spread is chaotic (`thick` 1,306 against 1,243 px, `dew` 1,493 against
1,543 px). They differ in the last bits from the first step on (script computes in doubles), so chaotic scenes part
ways while every settled measure stays the same.

**Speed on the PC** (Chrome, the game page, `compare.js`, settled pools, radius 5.8, two sub-steps, ms a step; two
runs agreed within 5%):

| Drops | Box2D drops | Script | WebAssembly | WebAssembly against Box2D |
|---|---|---|---|---|
| 1,500 | 1.75 | 0.46 | 0.26 | 6.6 times |
| 5,000 | 6.1 | 1.51 | 0.88 | 7.0 times |
| 10,000 | 13.4 | 3.24 | 1.89 | 7.1 times |
| 2,000, a dam break still moving | 2.70 | 0.53 | 0.31 | 8.8 times |

**Speed on the phone** (Honor Magic V2, Chrome, unlocked and awake with a screen wake lock held, page served from
this PC through `adb reverse`, the same `compare.js` calls; Advanced Protection on, as the user keeps it):

| Drops | Box2D drops | Script | WebAssembly | WebAssembly against Box2D |
|---|---|---|---|---|
| 1,500 (two runs) | 12.22 / 12.29 | 11.42 / 11.30 | 1.200 / 1.204 | 10.2 times |
| 5,000 | 50.5 | 44.7 | 4.98 | 10.1 times |
| 10,000 | 110.4 | 100.4 | 11.10 | 9.9 times |
| 2,000, a dam break still moving | 24.3 | 16.3 | 1.87 | 13.0 times |

The phone's state through all of it: Thermal Status 0, screen at 90 Hz, no cooling device active. Its caps were held
below top speed the whole time: big core 2.23 of 3.19 GHz, little cores 1.34 of 2.02 GHz; the middle cores' cap fell
from 2.32 to 1.79 of 2.80 GHz after the 1,500 runs. The sides take turns, so each saw the same caps. The two 1,500
runs agree within 1%.

What the numbers say:
- **WebAssembly runs the solver at about 4 to 6 times the PC's time on the phone** (1.20 against 0.26 ms), while
  script runs it at about 25 times and Box2D's drops at about 7 to 8 times (most of their step is the bridge's
  script, which the phone runs without the optimiser). So the gain is larger on the phone than on the PC.
- **The phone could step 10,000 particle drops in 11 ms**, where today's 1,500 Box2D drops take 12 ms. A frame
  holds 16.7 ms at 60 Hz, and the drawing and the rest of the game still need their share.
- Not measured yet: drawing particle drops, coupling with bodies (stage 1), and a pool's cost once it sleeps.

### Stage 1: bodies, and the liquid's quality (gate). Medium. Still in the lab.

- Moving polygons and circles, poses in, pushes out, on a test page with Box2D bodies: a crate in a pool, a
  plank, a ball dropped in, a piston, a rope, a jelly.
- **Checks:** a floating box rests at the depth its weight predicts within 10%; the pushes on a closed tank's
  walls and floor sum to the water's weight within 2%; a pool's lower half holds at most 8% more drops than its
  upper; no spray rises above the starting height in the dam break; no drop crosses a 3 px wall or a moving
  piston in a 10,000-step torture run; a step with coupling stays within 1.5 times stage 0's.
- **The user looks** at the page against the game's water and says whether it is better. That is the second gate.

#### Stage 1 results (2026-12-19)

**The gate passed (2026-12-19): the user looked at the page and said it looked good, and preferred LiquidFun's own
settings** (stage 0's, the solver's defaults) to the firm ones built here. So `QUALITY` in `lab.js`, the page's
default and `check()` use LiquidFun's settings, and the firm ones stay in the lab as `FIRM`, a choice on the page.
That gives up two of the plan's bars on purpose: deep water squeezes (30% at 10,000 drops) and spray rises well
above where the water started. Everything else holds:

| Check, LiquidFun's settings | Result | Bar | |
|---|---|---|---|
| Squeeze, 10,000 / 5,000 / 1,500 drops | 29.8 / 23.3 / 13.7% more below | at most 8% | fails, accepted |
| Dam break, spray above the start | 153 px | none above | fails, accepted |
| Closed tank, pushes against the water's weight | off by 0.04% | within 2% | pass |
| Jet at a 3 px wall, 10,000 steps | none across | none | pass |
| Piston, 10,000 steps | no drop above it | none | pass |
| Box 200×120, density 0.5, set down / dropped in | 58.5 / 61 px under, 60 predicted (−2.5 / +1.7%) | within 10% | pass |
| Box 120×80, density 0.25, set down / dropped in | 15 / 18 px under, 20 predicted (−25 / −10%) | within 10% | fail |
| A step with 45 bodies against stage 0's | 1.17 times | at most 1.5 | pass |

The small light box rides 2 to 5 px high: the top layer of drops has no pressure (LiquidFun's drops push only when
more crowded than a drop inside the water), so a body that sits only 20 px deep rests partly on a layer that bears
it by contact alone. It is a known limit of the method, to look at in the game. The floating checks now take the
water's density from `calibrate()` in the same settings (a drop takes up 61.2 px² at rest with LiquidFun's settings,
`DROP_AREA` in `bodies.js`), and average over 600 steps. The squeeze check averages its last 100 steps. The jet's
walls now reach 1,500 px up: under LiquidFun's livelier spray one drop flew 345 px high and came down over the old
900 px wall, which the check counted as crossing it.

**Tried after the look, before the choice, and dropped:** keeping the density limit's push as a pressure for the
next sub-step. Set-down boxes then float at their depth, since the pressure spreads a load sideways and the packed
water stops bearing it like sand. But the water turns springy again: the pool stands taller and squeezes 7 to 11%,
the spray check flips from pass to fail with small changes of setting, and a third pass of the limit is needed,
which costs speed. A held box also showed the firm settings push about 4 px of depth too hard on any body. None of
it is in the code.

What follows is the stage 1 work as first reported, with the firm settings.

**What was built.**
- **Bodies in the solver** (`native/liquid/liquid.c`, 36 KB built): convex polygons and circles on bodies, up to
  2,048 bodies. Each step the lab hands in every body's pose and speed (from `b2Body_GetStateInto`) with its
  inverse mass and inertia; the liquid moves the shapes from the old pose to the new within the step, so a drop
  meets a body where it is during each sub-step. The drops' pushes come back as one impulse a body, given to Box2D
  before its next step. A push shares the change of speed between drop and body by their masses, so light bodies
  are pushed and heavy ones push. A drop found inside a body (a body moved onto it) is put back out at the body's
  surface speed and pushes nothing, so bodies can't be launched by drops they landed on. The shapes' grid is rebuilt
  only when a body moved.
- **The test page** `dev/liquidbodies.html`, with real Box2D bodies (`js/dev/liquidlab/bodies.js`, its own Box2D
  instance): crate, float, plank, ball, piston (a kinematic body going up and down in a cylinder), rope (30 links),
  jelly (25 circles on springs) and all of them at once. Drag on the picture to pour water. "Liquid" switches
  between stage 1's settings and stage 0's to compare. A body of density 0.5 should float half under.
- **The checks** in `js/dev/liquidlab/checks.js`: `check()` returns the failing ones (`[]` when all pass),
  `report()` all of them. Under Node (`node dev/liquidlab-node.mjs check`) it runs the liquid's own; in the browser
  the bodies' too. "Run the checks" on the page runs them all (about 40 s).

**The fixes, and the settings chosen** (`QUALITY` in `lab.js`):
- **Deep-water squeeze: a density limit** after position-based fluids. Where the drops are about to go, a drop
  more crowded than `limitWeight` 1.05 is moved apart from its neighbours, 2 passes a sub-step taking half the
  correction each. It only pushes apart, so the surface is not pulled in. The pool of 10,000 squeezed 29% before,
  5% now. Tried and dropped: LiquidFun's static pressure (it fixed the squeeze but the pool jittered and grew) and a
  kept pressure that integrates crowding (the pool boiled).
- **Lively splashes: surface damping.** A drop that has left the water (crowded less than `surfaceWeight` 0.5) and
  moves faster than `calmSpeed` 4 px a step loses 30% of its speed beyond that each sub-step, as spray loses speed
  to the air. Spray falls back rather than rising above where the water started; the dam's front reaches the far
  wall at step 128, one or two steps later than without it.
- **Leaks:** the ray clip already stopped drops at walls; moving bodies are clipped against the shape's pose at the
  sub-step's start and end. No drop got through a 3 px wall or past the piston in the torture runs.

**The checks** (PC, Chrome and Node agree):

| Check | Result | Bar | |
|---|---|---|---|
| Squeeze, 10,000 / 5,000 / 1,500 drops | 5.1 / 3.3 / 4.6% more below | at most 8% | pass |
| Dam break, spray above the start | 0.3 px below it | none above | pass |
| Closed tank, pushes against the water's weight | off by 0.03% | within 2% | pass |
| Jet at a 3 px wall, 10,000 steps, 18,798 drops made | none across | none | pass |
| Piston, 10,000 steps | no drop above it | none | pass |
| Box 200×120, density 0.5, dropped in | 63.6 px under, 60 predicted (+6%) | within 10% | pass |
| Box 120×80, density 0.25, dropped in | 10.7 px under, 20 predicted (−47%) | within 10% | fail |
| Box 200×120, density 0.5, set down | 26.2 px under, 60 predicted | within 10% | fail |
| Box 120×80, density 0.25, set down | 1.4 px under, 20 predicted | within 10% | fail |
| A step with 45 bodies against stage 0's | 1.7 to 1.8 times | at most 1.5 | fail |

**Why the floating checks fail.** With the density limit the packed water bears a light, slow load without
flowing, like sand: a box set gently on it stays near the top. The same box placed at its predicted depth stays
there (64 px under for 60, 15 for 20), and a box that falls in pushes the water aside and settles near the right
depth. With stage 0's settings (no limit) the set-down big box floats 59 px under for 60, but deep water squeezes
29%. Letting the water compress more trades one for the other: `limitWeight` 1.3 lets the big box sink to 50 px
and the squeeze grow to 9 to 18%. Counting bodies in the density limit made boxes ride higher still, and was
taken out. The small light box sits high in every setting, by more than the big one; why is not found yet.

**Why the speed check fails.** It is the density limit, not the bodies. On the same 4,500-drop pool, stage 1's
settings without bodies take 2.21 ms a step and with the 45 bodies 2.38 ms (bodies cost 8%), against 1.39 ms for
stage 0's (Chrome, pane hidden, so slower than the stage 0 tables). Under Node, stage 1's settings take 1.57 times
stage 0's on plain pools of 1,500, 5,000 and 10,000 drops (0.56, 2.21 and 4.99 ms). On the phone that would be
about 1.9 ms at 1,500 drops against Box2D's 12.2: still about 6 times as fast, but not measured.

**Same on every device.** Stage 1's code changes how stage 0's fixed scenes move (the push sharing and the drops
put back out of bodies), so their fingerprints are new: `pool 1000:805c693b, dam 2000:f98ea95, utube
1200:1e5ef8f9, ramps 900:bd4da800, layers 1860:455da371, thick 1200:a3310e6b, dew 300:8c7e75`, the same in Chrome
on the PC and under Node. Not checked on the phone again.

**The compiler.** LLVM 23.1.7 is now installed too (`C:\Program Files\LLVM`, after the administrator prompt was
answered), and `dev/build-liquid.py` finds it first. It and wasi-sdk's clang 23.1.6 build byte-for-byte the same
`liquid.wasm`.

**Known limits, for the look:**
- The sand-like hold above: light things set down on still water ride high; a body at rest in a packed pool can stay
  tilted a little (0.1 rad seen).
- The bottom of a deep pool trembles below a pixel (0.3 px a step), unseen at the game's scale.
- Not measured: the phone with stage 1, drawing particle water in the game's look (the page draws plain dots or
  blobs), and a pool's cost once it is still.

**The second gate was the user's look** at `dev/liquidbodies.html` beside the game's water: passed, with LiquidFun's
settings chosen (above).

### Stage 2: the drop store, on bodies. Large. No behaviour change.

- `js/physics/drops/` with the body backend only, and every line of the survey above moved onto it: creation and
  removal, the pushes and teleports, range questions, counts and caps, the renderers' list, undo, Select, the
  eraser, Rewind's list, saves.
- `waterDrop` goes through the factory. Loops over all bodies that mean "and drops too" say so.
- **Checks:** holelab `check()` and `checkLevels()`, firelab, eleclab, rewindlab, `checkSolutions()`, mattercheck
  and drawlab all `[]`. `namechecks.py` counts no new name tests. A step no slower.
- Anything that cannot stay bit-equal (an order of random draws, the air-drag bug) is listed as a named change and
  left out until the user says.

#### Stage 2 results (2026-12-19)

Done on the branch `drop-store`, with no change in behaviour: every check below ran on each part.

**The store**, `js/physics/drops/index.js`, has the body backend only.
- `createDrop` and `addDrops` make drops and put them in the world. `makeFluidDrop` stays as `createDrop`'s name
  in `fluids.js`, for the dev labs.
- `allDrops`, `countDrops` and `dropsNear` find drops. `allDrops` is the world's drops in the world's order, kept
  until the world changes.
- `bodiesAndDrops` is the whole list, for loops that mean drops too. `isDrop` tests a body.
- `setDropVelocity`, `pushDrop`, `kickDrop`, `dragDrop` and `moveDrop` are the writes.

**What moved onto it:**
- **Making drops:** every place that makes a drop now does it through `createDrop`: the brush, dispensers, holes,
  ash, cinders, tar, slag, sour water, dew, molten glass, saves, terrain, presets and melted ice. Melted ice's
  `waterDrop` no longer builds its own circle. It keeps its two old quirks, water's own air drag with gravity off
  and no start pose, because changing them would change behaviour. Each is a small named change for stage 3, if
  wanted.
- **Putting them in the world:** lists of new drops go in through `addDrops`. An empty list still counts as a
  world change, as before.
- **Finding and counting:** the renderer's droplets, the dispensers' and terrain's caps, the dew count, the acid
  and lava scans, and Select's puddle read `allDrops` and `countDrops`.
- **Whole-world loops:** 61 of the 84 now say what they mean. Loops that visit drops along with other bodies
  (saves, Rewind, undo, the gravity toggle, Pulse, Reset Pose, point queries, holes, blasts, the list the toys get
  each step) call `bodiesAndDrops()`. The whirl's hot-drop loop calls `allDrops()`. The rest are about solids and
  never see a drop.
- **Pushes:** the ones that only ever touch drops (tar sticking, powder erupting, burning oil thrown, slag lifted
  by hydrogen) use the store's writes.

**Left where it is, for stage 3:**
- Removal stays in `consumeBodies` (`toys/common.js`), the one place bodies and drops are used up. The store can't
  import it, because that would make an import cycle through `collisions.js`. Stage 3 branches there per item,
  with `isDrop`.
- Generic pushes (fans, wells, holes, blasts, portals, grabbing) go through `forces.js` or Box2D on any body.
  Splitting them into "solids, then `dropsNear`" would change the order of visits, so they wait for stage 3,
  when each one gets its particle path anyway.
- `body-utils.js`'s wake loops stay as they are, because the store imports that file.

**Checks:**
- holelab `check()` and `checkLevels()`, firelab, eleclab, mattercheck, `checkSolutions()` and drawlab: all
  `[]`.
- rewindlab: no errors, 21 clean and 57 same continuations, with only `preset:cradle` unexplained. That is the
  same as before stage 2.
- `namechecks.py`: 63 name tests in 21 files, the same as before.
- **One bug, found and fixed on the way:** the dispensers' count of live drops was made a constant, but they add
  to it as they pour. Rewind's dispenser scene caught it.
- **Speed:** the physics step was timed on the bench scenes, old code and new in turns in the same page, nine
  rounds of 600 steps. Medians in ms a step, before then after:

  | Scene | Before | After |
  |---|---|---|
  | deepPool | 1.11 | 1.15 |
  | threeKinds | 0.94 | 0.95 |
  | pool | 0.38 | 0.36 |
  | pour | 0.30 | 0.31 |
  | pile | 0.54 | 0.54 |
  | holeGround | 0.32 | 0.32 |

  The run before this one had deepPool the other way round (1.08 before, 1.05 after). So the step is no slower
  within the noise, which is about 4%.

### Stage 3: water as particles. Large. The first named change.

- The particle backend in the game: the solver in `physicsStep`, shapes and poses from the bridge, pushes back,
  the three contact lists, drop objects for rules, compact saves, Rewind's columns, the renderers' input.
- Water's rules on it: wetting, dousing, boiling to steam, condensing, thinning acid, sour water, conducting,
  melting ice, holes eating and pouring it, fans, blasts, portals, slow time.
- **Named changes that come with it,** for the user to accept or refuse: water levels itself and transmits
  pressure; a single drop can no longer be grabbed or carry a thruster; drops rest closer together.
- **Checks:** new `liquidlab` scenes with a baseline in `dev/lab/`; every lab scene and level without water still
  `[]`; the baselines of scenes with water retaken after a look at each; every level that holds water or hands
  out the brush replayed, and re-solved with the level AI where its solution fails; `drawlab` pairs for the look;
  the Liquids benchmark on the PC and the phone.
- **Done when** the user has played the water levels with `?liquid=particles` and says to make it the default.

#### Stage 3 results (2026-12-19)

Built on the branch `particle-water` (from `drop-store`), behind `?liquid=particles`. Without the flag the game is
as before: every check below gives `[]` after each part.

**What water does as particles:**
- **The solver runs in the game** (`js/physics/drops/particles.js`), right after Box2D's step. Every body that isn't
  a sensor is a shape to it, and every moving body is pushed by the water and pushes it back. Gravity can point any
  way.
- **A drop is a handle** shaped like a body (position, velocity, mass, meta), so the store, the rules and the
  renderer see it as before. `worldAdd`, `worldRemove`, `worldClear` and the body writes (`setPosition`,
  `setVelocity`, `translate`) reach the solver.
- **Touches:** `eachContact`, `touchingAny` and the contact points include a drop against a body. Water rests about
  7 px off a wall beside it and 7 to 9 px above what it lies on, so a drop touches a shape under it from 9 px and
  anything else from 7.5 px (a body drop's 4.2 px, in the solver's terms). Drop pairs carry current
  (`eachDropPair`).
- **Hits:** a drop coming within 10 px of a body, moving in, after 4 steps out of the solver's reach of it, goes to
  the impact functions as a Box2D hit does, with the speed it came in at. Notes, note blocks, sparks and glass
  breaking hear it. Water lying still makes no hits.
- **Crowded pours:** a drop put down closer than 6 px to another waits where it was put (drawn, in the world) and
  joins the liquid when it has room. A drop put down inside or against a body starts 6.5 px off its nearest edge,
  where water rests: closer, the solver would throw it off hard and push the body the other way.
- **Air and time:** a drop loses water's `frictionAir` to the air each step, as body drops do, and near a time hole
  it lives through only its part of each step.
- **Blasts** push a particle drop as wide as its diameter.
- **No change needed:** saves and loads (every drop back where it was), Rewind (drops taken back, eaten ones
  revived), holes eating water, portals, dousing fires.

**Checks with the flag:**
- Lab fingerprints (`node dev/liquidlab-node.mjs fingerprints`) unchanged by every solver change: the new settings
  are off in the lab.
- No script errors in any lab. The labs differ only where there is water: holelab's pool scenes, eleclab's
  `elec-pool` and `elec-water`, 14 firelab scenes.
- **Levels:** Wet Wire's solution solves. Raft, Rising Tide and Round and Round's saved solutions fail (the raft
  floats a little differently and the ball rolls off). The user played all three with particles: "all is solvable".
  Their solutions are to be re-recorded if particles become the default.
- **Splashes** (100 drops falling 500 px onto the floor): body drops 10 hits at up to 8.4 px/step, particles 70 to
  150 (the column spreads over the floor) at up to 8.3. A settled pool: no hits either way.
- **Speed** (PC): 2,500 drops cost 0.94 ms a step, 0.72 of it the solver.

**Particles by default** (2026-12-19, the user's word after the play-test):
- `particlesOn` is on unless the address says `?liquid=bodies`, or the solver fails to load (then drops are bodies
  and a warning is logged). `index.html` preloads the solver beside Box2D.
- Every check with it on: only water differs (holelab's 14 water scenes, 4 level fingerprints, eleclab's 2 water
  scenes, firelab's 14 scenes with water, acid or oil). Rewind: no errors, 26 clean and 62 same continuations (21
  and 57 with body drops), only `preset:cradle` unexplained. The baselines of those labs were retaken with
  particles (the body-drop ones kept in `dev/lab/bodies-baselines/`).
- Four saved solutions failed and were re-solved with the level AI: Raft, Rising Tide, Round and Round, and Quench
  (its hot glass cracks where the water lands, which particles move a little).

**Named changes, accepted by the user with the switch:**
1. **Water levels itself and carries pressure:** a raft floats a little differently; three saved solutions fail,
   the levels stay solvable.
2. **Water is never faster than 23.2 px a step** (a drop width a sub-step, LiquidFun's guard against drops passing
   through things). A bomb throws water at about half the speed it threw body drops.
3. **A single drop can't be grabbed or carry a thruster** (as the plan says).
4. **Drops rest closer together** (7.8 px apart, centre to centre) and keep about 7 px off what they lie on.
5. **A pour onto a full spot waits** and runs off instead of pushing the water there aside.
6. **Until stage 4, water mixes with acid and boils under burning oil about a third as much** (see the table above).
7. **Two fire scenes come out a little different:** ice beside a fire melts less, and water on hot paper boils
   off more slowly.

**Water's other rules, old water and particles side by side** (firelab's water scenes run 62 s, drops counted with
the store; `dev/lab/rulesweep.js` for the rest):

| Scene | Body drops | Particles |
|---|---|---|
| douse: a burning heap, 200 drops poured on | 137 water left, 4 still burning, steam 200 | 110 left, 5 still burning, steam 221 |
| cell-douse: 8 drops on a burning log | steam 33 | steam 34 |
| ice-lava: lava drops on ice | 3 meltwater left, steam 30 | 5 left, steam 28 |
| ice-fire: ice beside a burning log | 60 drops of meltwater, which reach the log and put it out at 4.8 s | about 35; the log burns down |
| molten-water: water on molten glass | all boils, steam 289 | all boils, steam 320 |
| gas-rain: steam under a cold slab | 20 drips | 19 drips |
| stone-quench: water on 800 °C stone | 76 left, steam 43 | 80 left, steam 34 |
| wet-paper: wet paper by a torch | steam 119 | steam 74 |
| oil-water: burning oil on a pond | steam 19 | steam 6 |
| powder-wet: water on gunpowder | none lights | none lights |
| a hole by a pool of 100 drops | eats 87 | eats 89 |
| portals | all 36 go through | all 36 |
| a fan blowing along the floor | the pool stays, the farthest drop at x 393 | the pool stays, a few blown to x 553 |
| 30 acid drops into a pond | 22 acid left, 43 sour water | 29 acid left, 18 sour water |

So every rule works with particle water. Where the numbers part:
- **Water meets body drops less often** (acid, oil, still bodies until stage 4): water thins acid and boils under
  burning oil about a third as much. A hit is a drop coming into reach of a thing, and particle water stays in
  reach where body drops jostle and touch again. Stage 4 makes acid and oil particles, and mixing then goes by
  pairs.
- **Ice by a fire** makes about half the meltwater, and it no longer climbs high enough in its trench to put the
  fire out.
- **Water on hot paper boils off more slowly** (steam 74 against 119): water lying on a thin thing touches less of
  it.

### Stage 4: acid, oil, lava, tar, molten glass. Large, one kind at a time.

In this order, each a named change with stage 3's checks:

1. **Acid:** corrosion at rest and on a splash, strength and spending, etching, slag, mixing with water and ash.
2. **Oil:** floats on water by weight, soaks, burns drop by drop (the fuels' own grid carries over).
3. **Lava:** thick; heats what it touches, lights and is quenched, cools to stone alone or as a crust on a pool
   (the pool found from crowding and lava-lava contacts). Today lava half piles like a grain; as a liquid it will
   spread flatter. The 636 drops of lava in levels make this the kind most likely to change a level.
4. **Tar:** thickest, and sticky: holding on at a contact becomes the solver's `sticks`.
5. **Molten glass:** thick, sets into beads and panes by groups in contact.

#### Stage 4 results (2026-12-19)

What the rules needed, beyond water's:
- Every pair of touching particle drops goes to the rules (eachDropPair), and both pair passes go over them:
  fluids.js soakStep (acid thinned by water, acid sharing what it ate) and materials.js's touch pass (water spitting
  on burning oil, lava joining into one body, lava quenched). Two drops of different kinds coming together are a hit
  (readPairHits), as two body drops meeting were.
- A touch reaches 11 px below a drop, not 9: a deep pool of acid rests 9 to 11 px over what it lies on.
- Sand sinks through particle oil, so oil soaked with sand soaks the oil over it as well as under it (fuels.js).
- The solver's thick drag between a drop and a moving body is shared by their masses: a light body among heavy lava
  (a bead of molten glass) was thrown out faster each sub-step, and the pool blew apart. Fingerprints unchanged.
- A particle drop carries its kind's air drag, friction, bounce and density (a lava pebble takes its air from it).
- Tar is thick between its own drops (viscous 0.5: near 1, speeds passed back and forth until they blew up) and holds
  to what it touches as a drop of viscosity 1 would (the solver's `lq_set_sticks`).
- The thick drag also counts how easily a body turns about the drop, not only its mass: small pieces in tar (ash,
  rubber bits, cinders) were spun faster each sub-step and thrown off at hundreds of px a step. Their huge bounds
  made a fire's search for drops near it loop over millions of cells, which hung the page. Fingerprints unchanged.
- After a Rewind restore the solver is told every body jumped, so it doesn't sweep them through the liquid.

Against body drops, in firelab's scenes of each kind:
- **Acid:** eats within a tenth or a fifth, mostly a little less; turns water sour 31 times to 39. Rewind now also
  restores acid drops' strength, melt and slag due.
- **Oil:** floats; a slick burns as long; water on burning oil spits (30 of 60 drops boil off, 25 before); sand
  smothers a burning pan sooner (none burning at 10 s, 9 still at 30 s before).
- **Lava:** pools stay molten, single drops and piles the same; small splashes set sooner.
- **Tar:** burns wood and rubber as body tar does, within a few percent (tar-wood, tyre-tar, tyre); bodies near it
  move no faster (7.2 px a step at most in pile-lava, the same). A single layer creeps down a 30° slope; cold tar
  lying still sets into lumps, as before.
- **Molten glass:** sets into more beads in water and on stone (52 and 35 pieces, 38 and 22 before); panes and
  blocks in lava melt about the same. On a lava pool it floats as a layer whose top sets into beads (as bodies it all
  stayed molten).

Named changes, new with stage 4:
1. A burning slick on a pond boils some of the pond away (76 of 360 drops in oil-slick; none before).
2. Liquids sort by weight, slowly: oil poured on water stays on top; water poured on oil sinks only a little into it
   (body drops never sorted).
3. Lava spreads flatter, so a small splash sets sooner: 24 drops in 10 s, not 20; 30 drops heaped into a pool as
   bodies and stayed molten, and now set.
4. Re-solved saved solutions: Quench (acid; then lava: robustness 0.1, was 0.57 at stage 2), Kindling (0.83, was
   0.6), Short Fuse (2 pieces, 0.27; was 1 piece, 1), Cool It (0.9, was 1), Cut the Rope (1). Short Fuse and Quench
   are worth playing. Tar and molten glass needed no re-solves.
5. Molten glass on lava sets its top into beads (14 pieces in glass-lava), where body drops stayed molten.

### Stage 5: the grains (gate). Medium to large.

Sand, ash, slag, gunpowder and cinders. LiquidFun's powder does not pile, and the game's piles are good.

- Build a grain model in the solver (friction between grains that holds a slope) and test it against today's
  measures: a poured pile of sand 77 px high and 280 to 370 px wide at the foot, a gunpowder trail that stays a
  trail, ash that drifts.
- **Go on only if** it matches within 15%. Otherwise the grains stay Box2D bodies for good: they already meet
  particle liquids as bodies, and the store hides which is which.

#### Stage 5 results (2026-12-19)

**The gate passed**, on the branch `particle-grains` (from `particle-kinds`): sand, gunpowder, ash, slag and cinders
are particles. The grain model in the solver (`native/liquid/liquid.c`, `grainStep`):
- Grains are discs that spin. Two touching grains, or a grain and a shape, push apart only as far as needed to stop
  closing (no overlap, a contact counted ahead as Box2D's speculative ones), and hold by Coulomb friction (up to the
  friction times that push), with the spin counted in the sliding. Rolling is held back by a rolling resistance, as
  Box2D's was for body grains. Each contact starts from the impulse it ended the last step with (warm starting, by
  the drops' ids). Overlaps are undone by moving the grains, not by speed that stays with them.
- Grains take two steps of their own in each of the liquid's sub-steps: landings spread a heap flat when they were
  met in one (63 px high and 412 wide against bodies' 76 and 348). Only the pairs that can touch in a step are
  solved: the liquid's neighbours (within a drop's diameter) are mostly not touching, and this halves the cost.
- The liquid's pressure, its damping and its push on bodies leave grains out; each kind carries its own air drag
  (ash drifts), friction, rolling resistance and weight from its body settings. Rolling resistance is three times
  Box2D's: with Box2D's own, heaps came out a sixth too flat.
- The fingerprints of the liquids are unchanged.

Against body grains (dev/compare.js's pour: 400 grains, 40 rows from 300 px up; three pours averaged):

| | Particles: height, width | Bodies | |
|---|---|---|---|
| Sand | 72, 369 | 76, 348 | -6%, +6% |
| Gunpowder | 68, 377 | 77, 346 | -12%, +9% |
| Slag | 59, 333 | 64, 319 | -7%, +4% |
| Cinders (one pour) | 55, 277 | 60, 259 | -9%, +7% |

- **Gunpowder trail** (firelab powder-trail): stays two grains deep and burns along at the same speed, grain for
  grain.
- **Ash** (pile-lava): rises in the plume and drifts down as body ash did (about 600 to 700 px up, 0.2 to 0.3 px a
  step); 41 grains aloft at 30 s, 24 as bodies (the lava burns differently as particles: stage 4).
- **Cost:** 1,000 grains settled in a heap, 0.6 ms a step in the solver (Node); Box2D's body grains 0.6 ms in the
  game. Water's 1,000 drops: 0.1 ms. Grains are no cheaper as particles; they are as cheap.

What else it needed:
- A grain put down closer than a drop's gap to another waited for room that never came (two grains of ash rest 5.6 px
  apart): grains wait only while over half into another.
- Clearing the liquid starts the drops' ids again, and the last scene's kept impulses were met by the next scene's
  grains: a level replayed differently after another one. `lq_clear` now drops them.
- Particle drops' ids are started again with the bodies' when a test bench sets them (`setNextId`,
  `js/physics/model/ids.js`): ash takes its turns in a plume by its id, and a fire scene came out differently after
  another one. Every lab check now comes back clean against baselines taken in a fresh page.

Named changes, new with stage 5:
1. Heaps of grains are a little lower and wider (the table above).
2. Re-solved: Sandbag (one piece, robustness 0.07; was 0.03).
3. Dune Buggy, Tailwind and Hourglass play differently (sand and gunpowder; the level solver can't play them: car,
   drill). To be played.
4. A grain is one size in the solver, its kind's at the brush's size 14 (as a drop of liquid is), whatever size it
   was poured at.

Checks: saved solutions [] (after Sandbag), matter [], Rewind no errors; fire, hole lab, levels and electricity [] run again
against the new baselines. Only scenes with grains in them differ: 63
fire scenes, 6 hole lab scenes (dispensers, demolition yard, road trip, pour, three kinds, demolition), the three
levels above, and elec-fuse-tnt and elec-zap-chain (their ash is no longer counted as bodies). The lab baselines in
this worktree are retaken with stage 5.

### Stage 6: clean up and raise the limits. Medium.

- Delete the body backend for every kind that moved, and `?liquid=`.
- Skip the solve where a pool has been still for a while, if the phone's numbers ask for it.
- Raise the caps (dispensers, terrain, a level's pour) to what the phone holds at 60 frames a second and what
  Rewind's memory allows.
- README ("Code layout", "Adding a kind of matter", the caps), `CLAUDE.md`'s testing notes, and the Benchmarks.

#### Stage 6 results (2026-12-19)

**The merge.** `particle-grains` (holding `drop-store`, `particle-water` and `particle-kinds`) was merged with main
at `99de151` (the pulleys' stages 0 to 5, the toolbar groups, the Time button, the touch car controls, rope's slack
and real rope R0) on the branch `liquids-merge`, commit `595b53f`. The conflicts were imports both sides added, the
step loop (the ropes' end turn, then the particles' step) and Undo and Redo's joints (all a joint holds must be there,
drops counted). Ropes and drops don't meet: a rope lets drops through, and a wheel is a body like any other.
- With body drops (`?liquid=bodies`, before stage 6 deleted it) the merge matched main's own baselines in every lab:
  holelab, the levels, pulleylab, firelab, eleclab.
- With particles it matched the particle baselines of stage 5, but for four pulley scenes over lava
  (`pulley-wood-lava`, `pulley-plain-lava` and its two Rewind cases): the wooden rope catches 18 steps sooner (at 83 px
  along it, not 177) and parts after the same 4.8 s of burning; the plain rope never burns; Rewind brings both back
  the same way. The Heavy Lifting levels had no particle baseline yet. Both were retaken (levels: 111, pulleys: 30).
  `checkSolutions()` passes, Heavy Lifting's five included (Sand Lift with particle sand), and drawlab's checks and
  mattercheck are `[]`.
- rewindlab: no errors in 241 scenes, the electricity lab's 24 and pulleylab's 30. Three scenes with drops don't come
  back the same after a Rewind (`acid-gate`, `elec-pool`, `elec-acid`: the bodies to the bit, the drops or the acid's
  fumes not), and `preset:cradle`, as always. The first three did so before the merge too (the stage 5 code, in a page
  of its own): an old gap of particle Rewind, not the merge's. Only a started game shows it; a lab copy of the same
  code imported into another page does not.
- Dune Buggy and Hourglass, played by script with both kinds of sand: Dune Buggy's ball sits in a hollow the buggy
  rolls over (2 of 24 starts solved with particles, none with bodies), and Hourglass solved in none of 60 plays
  either way. They are hard or unsolvable as built, whichever sand; the user chose to leave them.

**Main again, at `99d79d6`** (the bead rope prototype removed, and pulleys stage 6: a metal cable that carries a
current, with the level Extension Cord), merged with no conflict. Every lab is `[]`; the seven new cable scenes match
main's own electricity baseline to the bit, and Extension Cord its level fingerprint, so both baselines only gained
them. Rewind: no errors and nothing unexplained in the cable scenes. A cable meets drops only through the bodies it
is tied to (a rope lets drops through): `elec-cable-lamp` with 300 drops of water poured over it dims its lamp from
0.041 A to about 0.016 A (the pool across the battery takes the rest; body drops gave 0.021 A), and a wooden rope
there carries nothing while the wet ends pass a trickle. With acid poured over it, the acid eats the fixed metal wire
back to the battery through in about 2 s and the lamp goes out; with body drops it ate slower and the lamp was nearly
out (0.0027 A) at 6 s. That is particle acid's bite (stage 4), not the cable's.

**On main (`169f5bf`), a save with turned drops wouldn't load.** The old game's drops were Box2D circles and turned
as they rolled, so its saves give them angles; `Body.setAngle` on a particle's handle (no corners, no axes) threw, and
any scene saved before with liquid in it would not open. Every `Body` function of `box2d/compat.js` now takes a drop:
a turn only moves it round the point turned about (its angle stays 0), a scale only moves it, and a spin, a fixed
state, corners, parts or a new centre leave it as it is. One place, so a load, paste, duplicate, the editor's load,
a shared scene, the Select tool's turn and scale and the rest are all covered. firelab's `old-drops` writes such a
save itself (water, sand and lava, turned, with an old body's settings and a group, then turned and scaled as a group
at 2 s): it threw as `bigwood` did before the fix, and loads after it. The fire baseline gained it and the four
`big*` scenes (`dev/lab/bigwood.json`), which had none with particles; they catch as they did with body drops (wood by
5 s, rubber and paper by 2 s, coal not within 10 s either way). Every lab is unchanged by the fix; rewindlab: no
errors in 247 scenes. `acid-gate` is listed unexplained since the particles because it now comes back whole: the
bodies end 0 px apart and only the acid's fumes differ (Rewind keeps the gas every few snapshots); with body drops
the acid's strength didn't come back, so it never counted as clean.

**The body backend, deleted.** `createDrop` makes only particles; `?liquid=bodies` is gone, and with it the body
drops' rolling resistance in `box2d/body.js` and `createDrop`'s frictionAir argument (particles never read it). Every
lab is unchanged by it.
- A browser that can't load the solver: the solver is WebAssembly and loads as Box2D does (a top-level `await` with
  no fallback), so such a browser gets what one that can't load Box2D gets: the game doesn't start. Every browser
  that runs the game runs WebAssembly already, so the body fallback only ever covered a failed download of
  `vendor/liquid/liquid.wasm` alone.
- The data of the kinds (restitution, `alwaysAwake` and the like in `js/matter/drops.js`) stays: mattercheck checks
  the tables against it, and the grains take their friction, air and weight from it.

**The caps, measured** (`dev/lab/capslab.js`, scratch: drops poured across the floor and settled, then a whole
`physicsStep` timed, median of six blocks; Rewind's cost is each drop's motion row, 6 float32, in 300 snapshots, so
7.2 KB a drop for its 10 seconds):

| Drops | Water, PC | Sand, PC | Water, phone | Sand, phone | Rewind |
|---|---|---|---|---|---|
| 1,500 | 0.64 ms | 1.33 ms | 4.8 ms | 11.1 ms | 10.8 MB |
| 3,000 | 1.31 ms | 2.61 ms | 9.5 ms | 22.1 ms | 21.6 MB |
| 5,000 | 2.25 ms | 4.36 ms | 16.7 ms | 38.3 ms | 36 MB |
| 8,000 | 4.16 ms | 7.55 ms | | | 57.6 MB |

The phone: the Honor Magic V2 over USB, the merged game served from the PC, cores capped at about two thirds of top
speed (2.23 of 3.19 GHz), Thermal Status 0, screen at 90 Hz, Advanced Protection on (as in every phone number
here). A frame at 60 fps has 16.7 ms for the step and the drawing together, so the phone holds about 2,500 drops of
water or 1,000 grains; the PC holds 8,000 of either with room to spare. Grains cost about twice what water does:
their contacts are solved four passes in two sub-steps of their own. The caps today (dispensers 1,500 live, terrain
350 a landscape and none past 1,500 in the world, a level's pour at most 400) were set for body drops, which cost
about ten times as much on the phone (stage 0).

**The caps, chosen: 5,000 drops, the PC first** (the user, 2026-12-19). On the PC 5,000 drops of water cost 2.3 ms a
step and of sand 4.4 ms, with room to spare; on the phone the physics alone takes a whole frame at that count, so a
world that full goes into slow motion there (about 2,500 drops of water, or 1,000 grains, still run at 60 frames a
second). Rewind keeps its 10 seconds: 36 MB at 5,000 drops.
- Dispensers: at most 5,000 dispensed drops live (was 1,500).
- Terrain: a landscape brings at most 1,000 drops, 400 of them loose grains (was 350 and 150), and comes dry once the
  world holds over 4,000 (was 1,500), so a landscape brought then leaves it near 5,000. Played wide (3,200 px), Ice
  Lake and Mountains now bring about 965 drops (their ponds still not quite full), Dunes 543 (300 grains), Hills 464.
  The eight levels built on terrain are unchanged: their ponds fitted before.
- A level's pour: the editor's slider goes up to 1,000 drops (was 400). No level is changed by it.
- Not raised: a white hole spits at most 150 drops at once (a burst, not a world), and the workshop draws the current
  through at most 600 live drops (a look, not the physics).
- The Benchmarks' Liquid Flood is about 5,000 drops of water now (4,884: the block over the ramp made bigger, and a
  second over the crates), so it measures what the game aims for. On the PC its physics takes 2.3 ms a step and its
  drawing 1.6 ms a frame on the graphics card (3.5 ms on the canvas). Its results before 2026-12-19 were of about
  1,500 drops and don't compare.
- The still-pool skip is not built: the PC has room at 5,000, and the user put the PC first. It is the next step if
  the phone at full caps matters later.

## Checks, in one place

- **Same first:** stage 2 leaves every existing check `[]`.
- **`liquidlab.check()`** (new): fixed particle scenes fingerprinted against `dev/lab/liquidbaseline.json`, the
  quality measures of stage 1 as pass or fail, and the same fingerprints on the phone.
- **Levels:** `checkSolutions()` after every kind's switch; a failing level is re-solved by the level AI and
  looked at before its solution is replaced.
- **Rewind:** rewindlab's round trip on particle scenes.
- **Speed:** `compare.js` in turns in one tab; on the phone only unlocked, awake, with its caps recorded.

## Risks

- **The phone gains too little.** Stage 0 is there to find out for the price of a port.
- **Levels play differently.** 36 of the 119 level files hold drops or hand out a liquid tool. Each kind's switch
  changes those levels on purpose; the checks find the ones that break, but a level that still solves can still
  feel different. Only playing them tells.
- **Leaks.** Acid or lava through a wall breaks a level outright. Stage 1's torture run is the bar, and it has to
  hold against moving bodies, thin strokes and jelly.
- **Two backends for months.** Until stage 6 every drop feature exists twice behind the store. Stage 2 is large
  for that reason, and worth doing even if the plan stops at a gate: it removes the scans of all bodies and the
  scattered caps.
- **Rewind's memory** at high drop counts, as above.
- **Floating changes.** Things float by contacts today and by pressure after. Wood, ice and balloons need a look in
  every level that has them near liquid.
- **Work in flight.** Electricity is being built in the same files (`materials.js`, `contacts.js`, `state.js`).
  Stage 2 should start after it lands.

## Decisions for the user

1. ~~Install LLVM's clang on this PC~~ Done 2026-12-19: wasi-sdk's clang, without administrator rights (see
   "Stage 0 results").
2. **Grains:** try a grain model in stage 5 and keep bodies if it falls short, as written? Or leave grains as
   bodies and drop stage 5?
3. **Levels:** when a kind's switch breaks a level, may its layout be re-tuned in the editor, or must the liquid be
   tuned until the old solution works?
4. **Single drops:** grabbing one drop and mounting a thruster on one go away with particles. Acceptable?
5. **How many drops** is the aim on the phone: today's 1,500 but faster, or several thousand?
6. **Rewind** with many drops: fewer snapshots, or a lower cap on drops?
7. ~~Stage 1's gate~~ Passed 2026-12-19: the user liked the page and chose LiquidFun's own settings over the firm
   ones, deep-water squeeze and lively spray included (see "Stage 1 results").
8. ~~Stage 3: make particle water the default?~~ Yes, 2026-12-19, with the named changes under "Stage 3 results".

## Not in this plan

- Gases stay as they are (`physics/gas.js`).
- No new kinds of liquid, and no new looks.
- The graphics card does not simulate: the solver runs on the processor, the same on every device.
