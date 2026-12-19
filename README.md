# Gravity Sketch — 2D Physics Drawing Sandbox

A physics toy: draw shapes, ramps, ropes, soft jelly, water and sand in zero-G, then turn on gravity and watch it all come alive. Its physics run on [Box2D v3](https://box2d.org/) (in WebAssembly), with collision chimes from [Tone.js](https://tonejs.github.io/).

## Run it

The code is split into ES modules, which browsers only load over HTTP, so serve the folder instead of opening the file:

```
python dev/serve.py 8000
```

then open http://localhost:8000. Any static server works (`python -m http.server 8000` too), but `dev/serve.py`
turns caching off, so a reload always runs the files as they are now, and it lets the level editor save the
campaign's levels (see Editing the campaign's levels). There is no build step. Tone.js, Tailwind and Lucide icons load from CDNs, so you need an internet connection; Box2D, the physics engine, and the liquid solver are in `vendor/`, as WebAssembly.

## Code layout

- `index.html`: the page markup; `css/styles.css`: the few styles Tailwind doesn't cover.
- `js/main.js`: the entry point. It runs each module's `init…()` in order, then opens the screen the address bar asks for.
- `js/core/`: the engine and constants, the canvas, the shared `state` object. Things go into the world and come
  out only through `worldAdd` and `worldRemove` in `engine.js`.
- `js/matter/`: the registry of every kind of matter, each defined once: the solids (`solids.js`: wood, paper,
  metal and the rest, and `plain`, a body with no material), the drops (`drops.js`: water, sand, acid, lava and
  the rest) and the gases (`gases.js`). `schema.js` declares every property a kind may have and what it means;
  `cell-rules.js` holds the rule sets a solid's cells burn by. `registry.js` compiles the kinds into ids, flags and
  numbers (`has(name, FLAG.magnetic)`, `kindOf(name).lavaTakes`) and checks them at start-up (`initMatter()`): an
  unknown property, a wrong type or a missing look stops the game with the kind and the property named. The
  tables the rest of the game reads by a kind's name (`MATERIALS`, `FLUID_TYPES`, `FUELS`, `BREAK_STYLES`, the
  looks and sounds) are made from it in `tables.js`; `js/dev/mattercheck.js` checks them against the hand-written
  tables they replaced (`docs/material-framework.md`, stage 1).
  `state.js` declares every piece of material state once (a body's heat, fire, wetness, melt and the rest, a
  dispenser's tank, the planes of a body's cells): where it lives, what it means, and what Rewind, saves, a level's
  Retry and the fire lab's fingerprint do with it. The lists those use are made from it (stage 2).
  `pairs.js` holds every rule for two kinds that meet, one row each (`TOUCH_RULES` for a contact, `MIX_RULES` for
  two drops mixing), by kind, `solid`, `thing` (a body with no material) or `fuel`; `js/physics/pairs.js` compiles
  them into one table by the two kinds' numbers. `products.js` names what each reaction leaves (embers, tar,
  cinders, pebbles, slag, steam) and how many of each the world holds at most (stage 4).
- `js/physics/`: building bodies, jelly, fluids, materials (heat, fire, melting, breaking), collisions, motors and
  thrusters, the arena walls. A few modules are where the game asks the physics engine, so that moving to
  another engine (`docs/box2d-port.md`) changes them and not their callers: what is touching and how hard
  things hit (`contacts.js`), pushes (`forces.js`), hit tests (`queries.js`), a body's last step and its clock
  and the body held by the pointer (`body-utils.js`), turning wheels and how far a joint is pulled
  (`motors.js`). `geometry.js` holds sums on outlines. `transform.js` moves, turns, scales and mirrors bodies in place for the
  Select tool, with their world pins, joints, rockets and the holes riding on them.
- `js/audio/`: `audio.js` holds the Tone.js sounds (chimes, the bomb, the acid hiss, the holes' drone); `fire-sound.js`
  is the sound of fire: a crackle that grows with what burns, a roar for a big fire, pops from wood and coal, and
  the sizzle of water on heat, measured from the burning bodies 8 times a second and scheduled ahead on the audio
  clock. It moves nothing and uses its own random numbers. `electric-sound.js` is electricity's hum and the snap of a
  wire melting through: oscillators only (Tone's noise would draw `Math.random`).
- `js/physics/electricity.js`: electricity (`docs/electricity.md`). While a battery is in the world, every materials
  tick it makes the circuit from what touches (contacts, joints, fixed things side by side), solves each circuit
  holding a battery for its potentials and currents (conjugate gradients within a fixed budget a tick, skipped while
  nothing changed), heats what a current runs through by `I² R` and melts thin metal through (drops conduct by their kind, wet things by their water); things carrying a
  current that part throw sparks, and an arc holds across a narrow gap for a moment. Without a battery it costs one
  test a tick. It also does the Zap tool's strike (`zapAt`: the jolt down to the ground; `js/toys/zap.js` is the tool).
  `js/toys/battery.js` and `js/toys/lamp.js` make the battery and lamp bodies (drawn by `js/render/workshop.js`, with the dashes crawling along live
  wires, the arcs and the bolts); `js/dev/eleclab.js` is its lab, against `dev/lab/elecbaseline.json`.
- `js/physics/gas.js`: the gas field (steam, smoke, soot, fumes, hydrogen) on a 12 px grid: it rises against gravity,
  gathers under ceilings and in upturned cups, thins out, turns back into water on cold things (steam), and pops
  near fire (hydrogen). `js/physics/acid.js`: what acid does to what it eats: fumes, hydrogen from metal,
  shrinking, slag. `js/render/gas.js` draws the gas and the pops' flashes.
- `js/physics/etch.js`: acid etching metal spot by spot: the pits it eats, where and how fast. Beside it,
  `etch-shape.js` wears the wet side away and eats through, `etch-fizz.js` makes the bubbles and the hiss, and
  `etch-effects.js` makes etched metal grippier and weaker; `js/render/etch-look.js` draws the bites, the stain and
  the line where the acid stood.
- `js/physics/fuels.js`: drops of fuel: oil, gunpowder and tar warm, cook, light, burn down and go out drop by drop,
  and join the fires; rubber softening, dripping burning tar and melting into it.
- `js/physics/solids.js`: metal, stone, coal and paper's own ways: hot metal and wet paper weaken (a beam gives
  way under its load, joints on hot metal stretch), hot stone cracks in water.
- `js/physics/sparks.js`: sparks. A fire big enough throws embers up its plume and burning coal pops; they fly,
  cool and land, and one that lands on dry fuel can light it. `js/render/sparks.js` draws them.
- `js/physics/glassworks.js`: sand and glass melting in lava, molten glass, its beads and the shards water cracks it into.
- `js/physics/heat.js`: what the materials step (`materials.js`) measures heat with: heat stores, thickness and
  open surface, a 40 px grid of bodies, and burning pieces gathered into fires. `js/dev/firelab.js` is its test
  bench: fire scenes measured over time and fingerprinted against `dev/lab/firebaseline.json`. `burning.js` is
  what fire does to a body: shrinking, snapping and letting go of joints, burning along a long thing, char that
  crumbles when it is hit, and the remains (charcoal, coal crumbs, cinders, rubber lumps, ash, with caps of 40
  remains bodies, 120 cinders and 90 ash grains).
- `js/physics/model/`: the game's own bodies, joints and world list: `body.js`, `bodies.js`, `vertices.js`,
  `vector.js`, `bounds.js`, `axes.js` and `common.js` for bodies and their outlines, `constraint.js` for joints,
  `world.js` for the list of what is in the world (`Composite`) and the engine object, `ids.js` for the ids they
  share, and `sat.js` for the hit tests (two parts overlapping, a thick ray). The game was first built on
  Matter.js 0.19, and these are its maths step for step, to the last bit, with its names, fields and id order.
- `js/physics/box2d/`: the physics engine, Box2D v3 (`docs/box2d-port.md` has the port from Matter.js). Box2D
  moves everything; the model above builds the bodies and keeps the list of what is in the world.
  `compat.js` is what `engine.js` hands out, `body.js` and `joints.js` build a Box2D
  body or joint for each of the game's, `step.js` steps the world and writes where
  everything went back into the game's bodies, `contacts.js` turns Box2D's events into the game's contacts and
  impacts. `vendor/box2d3-wasm/` holds Box2D itself, as WebAssembly.
- `js/physics/drops/`: the drops and grains (`docs/particle-liquids.md`). They are not Box2D bodies but particles of
  a liquid solver of their own, written in C (`native/liquid/liquid.c`, LiquidFun's way: pressure, viscosity and
  surface tension for the liquids, friction and rolling resistance for the grains) and built to WebAssembly in
  `vendor/liquid/` by `python dev/build-liquid.py` (it needs wasi-sdk's clang; the built file is committed, so the
  game itself has no build step). `index.js` is the one way the game makes, finds, counts and pushes drops
  (`createDrop`, `allDrops`, `bodiesAndDrops`, `dropsNear`); `particles.js` runs the solver: each drop is a small
  handle shaped like a body as far as the game reads one, its place and speed copied from the solver after every
  step, and the bodies' shapes and poses go in before it. `js/dev/liquidlab/` and `dev/liquidlab-node.mjs` are its
  lab (`fingerprints` under Node).
- `js/scene/`: gravity and simulation controls, editing (undo, redo, clear, eraser), save/load and presets.
- `js/input/`, `js/tools/`: pointer handling per tool, the Select tool (`select.js`) and its clipboard
  (`clipboard.js`: copy, cut, paste, duplicate; `select-frame.js`: the frame round the selection and its handles;
  `docs/select-editing.md`), and creating joints, thrusters and cars (`js/tools/car.js`:
  car types, building, driving), terrain (`js/tools/terrain.js`), and the workshop tools: laser cutter (`laser.js`, drawn by
  `js/render/laser.js`), blowtorch, hammer, drill and welder, with `swap.js` for what the cutting ones share (drawn by
  `js/render/workshop.js`). Magnets, fans, batteries and liquid dispensers are bodies with their own effects:
  `js/toys/magnets.js`, `js/toys/fans.js`, `js/toys/battery.js`, `js/toys/lamp.js`, `js/toys/zap.js`, `js/toys/dispensers.js` (drawn by
  `js/render/dispensers.js`). The Pulley tool is `js/tools/pulley.js`: a click places a wheel, a drag threads a rope over
  the wheels it crosses (on the side of each it passes), worked out with + − × / and square roots only, so the level AI's
  replays come out the same on every device.
- Pulleys (`docs/pulleys.md`): `js/physics/pulleys.js` is the rope's solver (its length never grows: one pull a step
  along the rope, round the wheels it wraps), `js/physics/pulley-joints.js` puts it in the world (a wheel is a small
  round body, fixed or pinned to a loose one; a rope is one of the game's joints, `customMeta.jointType: 'pulley'`, its
  wheels in `via` and its sides in `sides`; and what snaps a rope: the laser's beam across its path, a blast, a
  Breakable rope's own pull), `js/physics/joint-bodies.js` names every body a joint holds (a rope's ends and wheels),
  and `js/render/pulleys.js` draws ropes and wheels, and a snapped rope's ends falling away. A wooden rope's fire is
  `js/physics/rope-fire.js` (it catches from the heat the materials tick gathers, burns along and parts; its state is on
  the joint), drawn charred by `js/render/pulleys.js` and in the flames of `js/render/fire.js`. A metal rope, a cable, is
  `js/physics/rope-cable.js` (it conducts by its kind's `conducts`, heats and melts as a 3 px wire; `js/physics/electricity.js`
  makes it a branch between its ties). `js/dev/pulleylab.js` is its lab, against `dev/lab/pulleybaseline.json`; the
  cables' scenes are in `js/dev/eleclab.js`.
- `js/terrain/`: terrain shapes (`generate.js`: seeded hills, dunes, roads, lake basins, mountains and
  volcanoes, cliffs and ravines, stunt parks, drawn ground, the dips that hold ponds, snow and rubber strips,
  tunnels and where props and a bridge go), surfaces (`surfaces.js`) and turning a plan into ground strokes,
  ponds, loose sand, ice, strips, tunnels, props and the suspension bridge within the budgets (`build.js`).
  Ground a black hole has eaten: cutting a disc out of a shape (`clip.js`) and the earth under the strokes,
  with the strokes rebuilt along its dug walls (`dig.js`).
- `js/toys/`: bomb, black holes (`wells.js`: the pull, tides, biting and swallowing), portals, note blocks and
  rewind.
- `js/toys/holes/`: the black holes' model and behaviours. `core.js` says what a hole is: its fields, its
  behaviours (traits), the hooks a behaviour fills in (before and after each step, on each meal, when a hole is
  added, removed or rewound, and three drawing hooks), saving, Rewind and Retry. `size.js` works out every size
  and pull, so a hole that grows grows in every way at once. Each behaviour is a module listed in `features.js`
  (`life.js`, `motion.js`, `gun.js`, `feeds.js`, `jets.js`, `time.js`, `orbits.js`, `whirl.js`, `ground.js`), as
  are the belly and spitting out (`belly.js`) and the sound (`voice.js`); `matter.js` makes the chunks and drops
  that come out of a hole. A hole without a behaviour does exactly what holes always did: every behaviour that
  touches the physics acts only on holes that have it. `js/render/holes.js` draws the holes and
  `holes-lens.js` bends the picture around them (WebGL); feeding goals are in `js/challenges/feeding.js`.
- `js/toys/gadgets/`: the level elements (`docs/level-elements.md`: spring pads, conveyors, sticky patches,
  cannons, switches and gates, built stage by stage). Each is a body whose `customMeta.gadget` is `{ kind, ... }`;
  `index.js` holds a row per kind and steps the ones in the world (`worldGadgets()` in `js/core/engine.js`) before
  and after the physics step, and `channels.js` works out the six switch channels from the switches each step. A
  conveyor's surface speed is the body's own (`Body.setSurfaceSpeed`), and a pressure plate's load is
  `weightOn(body)` in `js/physics/contacts.js`. Their lab is `js/dev/gadgetlab.js`.
- `levels/`: the campaign's levels, one JSON file each (see Editing the campaign's levels);
  `js/challenges/levels.js` lists them in play order.
- `js/challenges/`: challenge mode, level packs, progress and scoring; `kit.js` makes the golden ball, spikes and
  crates.
- `js/editor/`: the level editor's level (scene format v4, its checks and its own tools), My Levels storage, share
  codes and level previews.
- `js/render/`: everything drawn on the canvas; `js/loop.js`: the physics step and render loop. The liquid
  surface is drawn by the graphics card (`liquids-gl.js`, WebGL) and put on the canvas by `liquids.js`, which
  also draws it itself where WebGL is missing; both take the look from `liquid-looks.js`. Every kind of liquid
  is drawn by the graphics card (eleven, in three field pictures). Everything WebGL draws shares one context
(`scene-gl.js`): the liquids, the holes' lens and the bodies. A body whose look doesn't change from frame to frame
is painted once into a kept picture by the same code that draws it on the canvas, and drawn from it by the graphics
card with the others in a few calls (`bodies-gl.js`). A body that is hot, wet, burning or has a lit fuse keeps three
pictures (inside, mask, outline), and the colours the canvas would lay over it each frame are laid over them by the
shader; one hot or burning in its cells sends its cells' pictures (`cells.js` `cellGlowLayer`, `burn-look.js`
`burnLayers`) with them. The few looks that can't be laid over pictures (acid's bites, melting, coal's fissures) are
still drawn on the canvas, in their turn. Where WebGL is missing or its context is lost, the canvas draws
everything; `setSceneRenderer('canvas')` forces that. The backdrop and
  the terrain are kept as a picture between the frames that change them (`backdrop-cache.js`), and
  `resolution.js` sets how sharp the canvas is.
- `js/core/perf.js`: the frame meter; `js/dev/`: benchmark scenes and the physics checker, which the game
  doesn't load (see Measuring speed). `js/dev/levelai/` is the level AI: a solver for the campaign's levels
  (see Level AI).
- `js/ui/`: tool switching, button and keyboard bindings, colours and toasts. `overflow.js` moves the buttons a
  bar has no room for into its "more" menu, for the top bar (`topbar.js`) and the toolbar (`toolbar.js`, which
  also folds the tools into their groups: `data-group` in `index.html`, `GROUPS` in the module).
  `loupe.js` is the touch magnifier.
- `js/ui/screens.js` and `js/ui/screens/`: the menus. Each screen has its own `#route`: `#menu`, `#levels`, `#play/<n>`,
  `#sandbox`, `#editor/<id>`, `#test/<id>`, `#mylevels`, `#mine/<id>`, `#level=<code>` (a shared level),
  `#playlevel=<code>`, and the overlays `#options` and `#pause`, so the browser's Back button and reloading work.

Modules only declare things when imported; anything with side effects lives in an `init…()` function that `main.js` calls.

### Adding a kind of matter

A kind is one entry in `js/matter/solids.js`, `drops.js` or `gases.js`, and its properties are the ones
`js/matter/schema.js` declares. The game reads it from there: the material chips, the brush, the dispensers, the
inspector, the level editor's lists, saving and every table by kind follow the registry, in its order. The
start-up check says what a new kind is missing.

- **A solid** that needs nothing new touches one file, `solids.js`: copy the nearest kind and change it
  (`label`, `emoji`, `color`, how it moves, how it heats and burns, `breakStyle`, `breakDebris`, `breakNotes`,
  `painter`). A kind that burns needs `cellRules` and a `flameLook` too. Each thing that is new to the game
  touches one more file: a new surface pattern is a painter in `js/render/materials.js` (`PAINTERS`, and its
  lines along a stroke in `drawStroke`), a new pattern of char cracks a function in `js/render/char.js`, and a new
  rule for what happens when it meets another kind a row in `js/matter/pairs.js` (`TOUCH_RULES`, or `MIX_RULES`
  for two drops) naming the function that does it (in `materials.js`, `glassworks.js` or `fuels.js`, `RULES`) and
  any numbers it takes. A row naming the kind wins over one for `fuel` (any drop of fuel); two rows as specific for the
  same pair, or a row whose function is missing, stop the game at start-up. Behaviour the game has only for one kind
  (lava's heat, coal's crumbs, a balloon's lift) is a flag or a number the code already reads: give it to the
  new kind and it behaves so too.
- **A drop** touches `drops.js`, its entry in `KINDS` in `js/physics/drops/particles.js` (its index in the solver,
  which has room for 16, its weight against water's, how thick it is, or for a grain its size), and today also the
  graphics card's liquid drawing: each drop has a colour
  channel of its own (`glLayer`), and the twelve channels `js/render/liquids-gl.js` has room for (three field
  pictures of four) are all taken, so a thirteenth needs a fourth picture there. Its look is `liquidLook`;
  `js/render/liquids.js` draws the same look on the canvas where WebGL is missing.
- **A gas** touches `gases.js` (how it rises, spreads, thins out and looks); `physics/gas.js` makes it from
  there.
- **Code that is one kind's alone**, run every materials tick (lava cooling and crusting, ash riding a plume,
  molten glass setting, sand melting), is that kind's `ownTick`: the name of a function in `OWN_TICKS`
  (`js/physics/materials.js`). A new one is a function there and the name on the kind.
- **What a reaction leaves**, and the most of it the world holds, is read from `js/matter/products.js`: change a
  product's kind or a budget there.
- **Electricity**: every solid, plain body and drop needs `conducts` (metal 1, 0 for what insulates; the start-up
  check says when it is missing). A solid that should melt through as a fuse when a current heats it thin gets
  `blowsAt`. `js/physics/electricity.js` reads both from the registry.

`js/dev/mattercheck.js` (`check()`, `[]` is right) and `python dev/namechecks.py` (how many places still test a
kind by its name) are the checks; the labs under Testing in `CLAUDE.md` show that nothing moved.

### Adding a piece of state

Material state that changes as the game runs (a heat, a count, a flag a body carries in `customMeta`) is declared
once in `js/matter/state.js`, `FIELDS`: `f(where, type, of, means, how)`. `how` says what everything else does with
it, and the lists are made from that:

- `rewind: { group: codec }`: Rewind keeps it with that group (`REWIND_GROUPS`: the bodies with a material, the
  drops of fuel, what acid ate, and the rest), copied as a number or a flag (`'number'`, `'flag'`). Leave it out
  and Rewind doesn't put it back: `js/dev/rewindlab.js` then lists it.
- `retry: { group: value }`: what a level's Retry and a cleared canvas set it to (`RETRY_GROUPS`).
- `save: 'runtime'` (a save leaves it out: anything that changes as the game runs) or `'never'`; not given, a save
  writes it as it is. `load: 'carried'` for what a loaded body must take from the save.
- `fingerprint: true` only for what the fire lab's fingerprint has always held (its baselines would move).

State on a joint (a wooden rope's fire, a cable's heat, in its `customMeta`) is declared the same way with
`where: 'joint'`: its own Rewind and Retry group (`rope`), kept by the joint's module (`js/physics/rope-fire.js`, from
the materials snapshot, for every rope with fire or heat on it), and never in a body's lists. A save writes it as it is,
so a rope saved half burnt loads burning and a hot cable loads hot.

A piece of state that is more than a copy (a set a module keeps, a size to scale back to, a shape) is `'hook'`:
its group's module keeps it with its own code, and the declaration says so. A cell plane is declared in
`CELL_FIELDS`. A change to how Rewind, saves or Retry treat existing state is a named change (`CHANGES`), held
until it is agreed. `js/dev/statecheck.js` checks the lists against what the hand-written ones did.

## Measuring speed

The small figure in the bottom-left corner is frames a second, over the last half second (green from 55, amber
from 30, red below); it shows in the sandbox and in levels, not on menus.

Add `?perf` to the address (`http://localhost:8000/?perf#sandbox`) or press **F2** for the frame meter: frames
per second, how long each frame spends on physics, on liquids and on the rest of the drawing, whether the
backdrop came from its kept picture, and the canvas's size and sharpness (canvas pixels to a screen pixel).
The times are the script's own, so a slow frame with small numbers under it means the graphics card is the
limit. When that goes on for a few seconds on a sharp screen, the game draws a less sharp canvas (2, then
1.5, then 1), keeps it only if frames got faster, and tries the sharper one again later.

**F3** shows the material grid: each body's cells coloured by heat (blue cold, red, yellow hot), and at the top
left how many bodies hold cells and how many cells there are in all. From the console,
`(await import('/js/physics/grid.js')).setCellSize(4, 1e6)` changes the cell size (and the most cells a body
takes before its cells double) to compare how things come out.

The sandbox's Benchmarks presets (pause menu → Load a preset) time a stress test for 10 seconds after a second
to settle in, from the game's own frames, and list for each: frames a second, the slowest frame (ms), the
script's time a frame (ms, physics and drawing), of which physics, and the world's speed against real time
(under 100% the physics fell behind and the game slowed down). Frames while paused or behind a menu don't count;
turning gravity off, clearing the scene, loading a preset or leaving the sandbox stops the run. The results also
go to the console as a table. The scenes are in `js/scene/stress-presets.js`, the timing in
`js/scene/benchmarks.js`; they aren't among simcheck's fingerprinted scenes.

`js/dev/bench.js` has fixed scenes to compare a change against. Import it from the browser console on the
Sandbox screen (building a scene clears the sandbox):

```
const bench = await import('/js/dev/bench.js');
bench.benchScene('pour');           // build one and watch the meter
console.table(bench.benchRun());    // or time them all: liquids on the canvas and with WebGL, physics, bodies
```

`js/dev/firespeed.js` times a fire scene's steps and frames and shows where the time goes, by module and
function: `await sp.profile('pile-lava', 40)` (it needs `dev/serve.py`, which lets the page use the browser's
profiler). `compare(name, seconds, { newLab, oldLab })` steps two copies of the code under `dev/lab/<name>/` in
turns, with Box2D's part of the step; `compareFrames(name, seconds, a, b)` draws each step's frame two ways in
the page's own code (`setLiquidRenderer('auto', ['tar'])` draws a kind on the canvas).

`js/dev/steplab.js` splits a physics step (material framework, stage 5): `await sl.passes('inferno')` times each pass of
`physicsStep` and Box2D's parts directly (a Benchmarks scene or a fire lab scene), `split(name)` samples what is inside
them with the profiler, `snapshots(name)` times a Rewind snapshot part by part and gives what the history holds
(`mb`), and `turns(name)` steps two copies of the code under `dev/lab/` (`s5old`, `s5new` by default) in turns.
`contactReads(name)` checks the contacts the game reads from Box2D's structs in place (`box2d/contacts.js`) against
the same read through the bindings' fields, step by step (`[]` in `diffs` is right): run it after replacing the Box2D
file.

`js/dev/simcheck.js` is for changes to the physics that should only make it faster. It builds the benchmark
scenes and every preset the same way each time and gives each a fingerprint: a hash of every body's
position, angle and speed, to the last bit, after each 100 steps. Such a change must leave every fingerprint
as it was:

```
const sim = await import('/js/dev/simcheck.js');
localStorage.simBefore = JSON.stringify(sim.simFingerprints());   // then make the change and reload
sim.simDifferences(JSON.parse(localStorage.simBefore), sim.simFingerprints());   // [] when nothing moved differently
console.table(sim.simTimes());      // milliseconds per step in each scene: median, p95, slowest
```

`js/dev/blastlab.js` is the blasts' test bench: one block of TNT against a fan of each material at 40 to 400 px,
shelter, a pipe, joints, a chain of ten and a pile, each built and stepped in zero-G (`build`, `step`, `run`), with
`report()` saying what broke and how far things flew, and `saveReport('<label>')` writing `dev/lab/blast-<label>.json`.

`js/dev/holelab.js` is the black holes' test bench: an empty stage stepped by hand (`reset`, `hole`, `box`,
`drops`, `go`, `step`, `frame`), screenshots (`shot`), and `check()`, which fingerprints the benchmark scenes,
the presets, a set of black hole scenes and every level with a hole against a saved baseline, to show that
they still move exactly as before, and `checkLevels()` the levels without a hole. `takeBaseline()` and
`saveBaseline()` take the baseline (`simbaseline.json`), `takeLevelBaseline()` and `saveLevelBaseline()` the
levels' (`levelbaseline.json`). Under `dev/serve.py`, screenshots and the baselines are kept in `dev/lab/`,
which git leaves out: each machine takes its own. The labs throw in a page where the game has not started
(`js/main.js` did not run): a fire burns differently there.

`js/dev/rewindlab.js` checks Rewind in every scene of the fire lab and the hole lab: `await rw.check()` steps
each to a moment, restores a snapshot twice, steps on from each, and lists the fields that did not come back
and the scenes whose two runs parted (`rw.scene(name)` for one, `rw.saveReport('<label>')` writes
`dev/lab/rewind-<label>.json`).

`js/dev/statecheck.js` checks that Rewind, saves and Retry, made from the declarations in `js/matter/state.js`,
do what the hand-written lists did at `a4b55a2`: it runs every scene in that code (copied into
`dev/lab/state-old/` with `git archive a4b55a2 js vendor levels | tar -x -C dev/lab/state-old`) and in the
game's own, side by side, and compares the bodies, the Rewind snapshots, the saves (as text) and the world
after a restore and after Retry. `sc.lists()`, `await sc.check()` and `await sc.saves()` (every level file
loaded and saved again): `[]` is right. To see what a named change would do, switch it on in the same tab
(`(await import('/js/matter/state.js')).switchChange('rewindTar', true)`), run `rewindlab` or the check, and switch it
off again. `js/dev/cornerlab.js` measures who reads bodies' corners and bounds and what moving them costs.

`js/dev/piclab.js` compares what the canvas shows, pixel by pixel: `await pic.picture(scene, seconds)` draws a
fire lab scene with the clock and the random numbers pinned, `pic.compare(a, b, { tolerance })` gives the share
of differing pixels and the largest difference, `await pic.selfTest()` proves it (a scene against itself, and
against a changed one) and `await pic.repeats()` lists the scenes that don't draw the same twice. Take the two
pictures of a comparison one straight after the other.

`js/dev/drawlab.js` is the drawing's test bench (`docs/material-framework.md`, stage 3). It times frames with the
graphics card made to finish each one: the canvas's paths are drawn by the browser after the script has run, so the
script's own clock misses most of a frame's cost. `await dl.parts(scene)` splits a Benchmarks or fire lab scene's
frame into bodies, liquids, gas, flames and sparks, at High and Low. `await dl.pair(scene)` compares the bodies drawn
on the canvas and with WebGL, one picture straight after the other; `await dl.stillPair(scene)` does it for one built
world, never stepped (a Benchmarks scene doesn't build the same world twice), and `await dl.looks()` for every changing
look the shader lays over pictures. `await dl.checks()` runs the five checks a
drawing change must leave at `[]`. To compare speed in one tab, switch the WebGL bodies off and on in turns:
`(await import('/js/render/bodies-gl.js')).setGlBodies(false)`.

`js/dev/pairproto.js` is a throwaway from the material framework's stage 0: the rule for two solids touching,
as the game runs it and on typed arrays, timed on a running fire lab scene (`await pp.measure('pile-lava', 20)`;
`pp.today(...)` gives what the game's own pass costs). Its numbers are in `docs/material-framework.md`.

`js/dev/compare.js` measures what a player sees: how hard glass must be hit to break, how high a jelly
bounces, how far each car drives and brakes, how a sand pile stands, and more. `await cmp.run()` saves the
numbers to `dev/lab/compare.json`, and `await cmp.table()` puts them next to the last ones taken under
Matter.js (`compare-matter.json`, kept from before Matter was taken out).

```js
const cmp = await import('/js/dev/compare.js');
await cmp.run();            // or cmp.run(['car', 'sand'])
await cmp.table();
```

`js/dev/levelcheck.js` plays every campaign level for 10 seconds, untouched, and `compare()` ranks the levels
by how differently they behave under the two engines (`run()` and `await save()` under each first).
`bench.benchSteps()` times the physics step alone on the bigger scenes and the heaviest levels, and under
Box2D splits it into Box2D's own step and the game's work around it.

Step times swing with whatever else the computer is doing, often by more than the change being measured, so
don't compare a run from before a change with one from after. Serve a copy of the old code from a
sub-folder, open both versions as `<iframe>`s in one page and call `simTimes` on them in turns.

## Controls

- Pick a tool on the left, draw on the canvas. Whatever you draw goes in exactly as you draw it, even across
  other objects: once gravity is on, the simulation moves the two apart. Two places are closed to it: the
  inside of a jelly (and a new jelly can't be drawn around something), and in a level the middle of the ball
  (a piece may touch the ball, not cover it, or the ball would be pushed out through whatever is nearest).
  Spray and rope beads skip a spot whose middle is already taken, so holding still doesn't pile them up.
  Terrain still won't build its ground into something loose.
- The Shape tool drags out a rectangle (Shift: a square), triangle, pentagon or star, showing its outline as you
  drag. A rectangle is dragged corner to corner; a circle, triangle, pentagon or star from its centre, fitting the
  circle the drag is the radius of (a faint ring shows it). The spray scatters
  circles, squares, triangles, pentagons and stars, or a mix of them. A star is a real five-pointed one, built of
  six convex parts. Stars made before real stars came out as upright pentagons: saved ones still load as those,
  and that upright pentagon is what the spray's Pentagon makes.
- The Liquid panel's **Flow** sets how much pours at a time, from a trickle (¼×) to a gush (3×).
- The **Pulley** tool (in the Build group): click to place a wheel, then drag from one thing round the wheels to another
  to run a rope over them, drag a rope's end to tie it again, and drag a wheel to move it (see Toys). Its panel sets the wheels' size, whether the next ropes are
  Breakable and at what pull they snap, and whether they are Wooden.
- The toolbar holds its tools in groups: **Draw** (Freehand, Shape, Spray, Jelly, Liquid, Kaleidoscope), **Build**
  (Rope, Wall, Terrain, Joint, Pulley, Portal, Note block), **Machines** (Thruster, Car, Fan, Magnet, Dispenser, Spring pad, Bumper, Conveyor),
  **Electric** (Battery, Zap, Lamp) and **Destroy** (Bomb, Black hole, Hole gun, Laser, Blowtorch, Hammer, Drill,
  Welder); Select, Grab and the eraser stand on their own. A group's button shows the tool last used from it (a
  small corner mark says it holds more): a click takes that tool and opens the group's tools beside the bar, and
  a pick there swaps the tool. When the bar has room, the Draw group's tools stand in it as they are. A level
  that allows six tools or fewer shows them without groups.
- When the toolbar has no room for every button (a phone, a short window), the ones needed least sit behind the
  **…** button at its end, each with its name. While the tool in use is one of those, the button shows its icon.
- **K** (or the snowflake button) turns on kaleidoscope mode: every brush is copied 2, 4, 6 or 8 times around the centre. It is off in challenges.
- Pause the sandbox (Esc or the menu button) and pick Load a preset: a preset loads straight away. The Materials presets each set off a
  chain reaction once gravity is on:
  - **Bonfire Tower**: lava lights a wooden tower and the fire climbs; a burning pole drops a bucket of water
    into the lava.
  - **Demolition Row**: a drop of lava lights a row of TNT that goes off one by one, through glass panes and
    balloons, into a wooden fort.
  - **Demolition Yard**: one block of TNT and a panel of each material behind it, weakest nearest: glass and ice
    burst, paper and charcoal break and crack, wood, coal, stone, metal and rubber stand.
  - **TNT Cannon**: TNT at the closed end of a stone barrel throws an iron ball through two glass panes at a
    wooden tower.
  - **Black Hole Buffet**: one of every material slides into a black hole, and each one breaks its own way.
  - **Fire & Ice**: ice on a hot metal grate melts and drips into lava, which turns to stone. The hot metal
    lights wooden crates, and a coal furnace burns beside them.
  - **Balloon Ride**: balloons lift a stone into the spikes, then it drops through a glass table into lava.
  - **Acid Lab**: lava burns through a shelf, and the stone on it smashes a beaker of acid over test samples
    of each material.
  - **Embers & Ash**: three fires lit by lava. A stack of logs burns in from its outlines and drops glowing embers
    as its char falls off, with a sheet of paper over its kindling that tears into rising scraps; a thick beam lights
    in seconds and burns back from its surface; a shelf of charcoal snaps and its embers break where they land.
  - **Road Trip**: a monster truck at the start of a landscape made with the Terrain tool: hills, a suspension
    bridge over a lava river, then dunes. Turn gravity on and drive with A / D (S brakes). It is the same
    every time.

  The Big blocks in lava presets pour a layer of lava over one big block (800 x 420) of each material, to see how
  it takes the heat: wood, paper, coal, rubber and charcoal burn in from where the lava lies, metal heats red, stone
  only warms, glass melts at the top, ice melts into a bowl, TNT goes off and a balloon pops. They are big, so they
  are left out of the fingerprinted scenes (heavy). The Big blocks in acid presets are the same with acid: it eats
  wood, paper and TNT where it lies (wood and paper blacken round the bite), etches metal, barely bites coal, charcoal
  and rubber, melts ice and leaves stone and glass alone.

  The Black holes presets show the holes' behaviours (see Black hole behaviours):
  - **Hole Shredder**: a hopper of mixed blocks feeds a growing black hole. It fires jets as it gorges, and one
    burns down a wooden wall, while everything it eats pours out of a white hole as splinters, shards and drops.
  - **Black Hole Zoo**: a water tank drains into a whirlpool, a hole patrols a rail through a crate stack, and two
    drifting holes pull each other in and merge with a shockwave, then the bigger one goes after the rest.

  The Stress tests are big scenes for seeing how the game holds up (the same every time):
  - **Shape Avalanche**: about 500 mixed shapes rain over three rows of pegs and pile up.
  - **Brick Pyramid**: 465 bricks, 30 rows high, and a cannonball that rolls off a ramp into its side.
  - **Liquid Flood**: about 5,000 drops of water, the most the game aims for: one block pours down a ramp into a
    pool of wooden crates, another falls on the crates from above.
  - **Water, Lava & Sand**: about 2,000 drops fall into one funnel; the lava boils the water into steam and stone.
  - **Rope Curtain**: 26 ropes of 44 beads, and a wrecking ball on a rod that swings through them.
  - **Jelly Pile**: 48 jellies squeeze through a funnel.
  - **Inferno**: three wooden towers and a heap of coal on a pit of lava.

  The Benchmarks run one of them (Shapes, Liquids, Ropes or Fire), or all four in turn, with gravity on for 10
  seconds each and show how it went in a card in the bottom-left corner (see Measuring speed).
- **Esc** (or the menu button; the pause button in a level) pauses the game: resume, retry or restart the level,
  options, or back to the menus. In a level the pause menu also shows the hint and how you are doing.
- **Space** toggles gravity; the arrows in the top bar flip it or switch to zero-G.
- Right-click drag moves any object; **W** / **↑** fires manual thrusters.
- The **Select** tool (the arrow, at the bottom of the toolbar) changes things already drawn. Click an object,
  shift-click to add or drop one, or drag across empty space to box-select many (**Ctrl+A** selects everything).
  The panel sets the selection's material, whether it is fixed in place, its bounciness, friction, weight and
  colour; every change is one Ctrl+Z. Drag a selected object to move the whole selection, and **Delete** removes
  it (Ctrl+Z brings it back). A jelly is selected whole; the golden ball and drops of liquid can't be selected.
  Click a black or white hole's core to select the hole instead: its panel shows how hard it pulls now, how big
  its core is and what it has eaten (with **Spit out**), and has the same controls as the Black Hole tool, so
  changing its kind, strength, spin or behaviours changes the hole at once. Drag it to move it; Delete removes
  it. A level's own holes can't be selected.
- Cars: **D** / **→** drives right, **A** / **←** left (in the air they tilt the car instead), **S** / **↓** brakes, **H** honks.
- On a touch screen, buttons for those keys show while a car (or a rocket that fires on W) is in the world: ← and → in the
  bottom-left corner, Honk, Brake and Boost (W: a car's booster and the rockets) in the bottom-right. Hold them like
  the keys; several at once work.
- **Ctrl+Z** undoes the last thing you drew; **Ctrl+Y** (or Ctrl+Shift+Z, or the redo button) brings it back. Drawing something new clears what can be redone.
- Hold **R** to run time backwards. The **Time** button (the clock at the top bar's right end, lit while gravity runs) opens the time controls in a row below it: hold to rewind, scrub the last 10 seconds, replay in slow motion, or resume from any moment. Holding R opens the row by itself. In a level, **R** restarts the level instead (the same as its Restart button).
- Sound starts muted; the speaker button in the top bar turns it on. With sound on, buttons tick softly and the
  results card's stars chime; Options can turn the clicks off.
- Scenes autosave in the browser; Save/Load export and import JSON, Share copies a link with the scene in it.
- The world is a fixed 1600 x 900 frame, scaled to fit the window, so scenes, levels and share links look the same on every screen. Scenes saved before this are moved (and shrunk if needed) to fit.
- Options (the gear button, or `#options`): sound on/off, master volume and interface clicks, the sandbox's starting physics, graphics quality (Low draws a less sharp picture with no motion trails, fewer sparks, plain droplets and no blur behind the panels, for slower phones and laptops), the controls, and exporting, importing or resetting saved data. Settings are kept in the browser.
- Screens fade in and out; with the system's reduce-motion setting on, they switch without animation.

## Phones

Everything works by touch: draw with a finger, and use the Grab tool where a mouse would right-click drag.
While a finger is on the world, a round magnifier above it (beside it, near the top of the screen) shows the
spot under it at twice the size, with a crosshair on the exact point, so the finger doesn't hide where a stroke,
shape or wall ends. The tools that act on a single tap (hammer, drill, magnet, portal, bomb, and the editor's ball
and star) wait for the finger to lift: press, slide to the exact spot in the magnifier, and let go. A touch the
browser takes over places nothing. Options can turn the magnifier off (Controls), and taps then act at once. The
Pulley tool places a wheel where a tap lifts (a finger that moves less than 12 screen pixels taps); a longer drag
threads a rope, with the magnifier showing the rope taut over the wheels crossed so far.
Held sideways, the panels move to the edges so the world stays clear: the brush panel starts folded (tap its
arrow to open it), and the level bar moves to the bottom. Held upright, game screens suggest turning the phone,
since the world is wide; "Play upright anyway" carries on. The menus work either way.

## Toys

- **Bomb**: click to set off a blast (see Blasts, under Materials). Power has its own slider; Brush Size sets its size.
- **Black hole / white hole**: a gravity well that swallows or repels. Shift-click places the opposite kind. Everything goes in piece by piece: a big object loses a bite wherever it touches the core (and breaks apart if a bite goes right through it), a jelly goes bead by bead, and whatever an eaten piece was joined to is pulled in after it. What is left wrapped around the core (a ring, a U, a block bitten through the middle) is pulled in by its nearest part, so nothing is left hovering around the hole. Pieces wedged against each other can still jam just outside the core, where no pull frees them: a hole with matter in its disc (220 px around it, less for a weak hole) and nothing to eat for half a second reaches out. A faint ring grows from it until it touches something, and it bites that where it is (a small piece goes whole), again and again until matter falls into its core once more. Things made of a material are torn apart before they reach the core (see below). Drag it around with the grab tool.
  Its panel sets its strength, its spin (which way it swirls what it pulls: up is anticlockwise, 0 a straight
  pull) and its behaviours (see Black hole behaviours below).
- **Hole gun**: press, drag to aim and let go: a tiny black hole flies along the drag and eats a tunnel as wide
  as itself through crates, blocks, lines, jelly, sand and water, then fizzles out. Power makes the shot bigger
  and lets it fly further, and the aim line shows how far it will go. Fixed things and a level's golden ball are
  safe from it. Up to six shots fly at once; in a level each shot costs a piece.
- **Laser cutter**: press, drag a line and let go. The beam cuts everything it goes all the way through in two
  along the line, fixed walls and platforms too (their pieces stay fixed), and snaps the ropes, rods and springs it
  crosses. A jelly it goes all the way through comes apart into two jellies, the springs across the beam snapped
  (not if a piece would be a sliver of fewer than three beads round its edge). Something it only reaches part way
  into stays whole, and it leaves liquid, terrain, cars, note blocks, spikes, the golden ball and a level's own
  pieces alone. The cut is clean and straight (a drawn line is
  cut into shorter lines with flat ends); the fresh edges glow and are hot, short of lighting what burns, and a
  balloon pops. Joints and rockets stay on the piece they were on. A pulley's rope snaps where the beam crosses
  it, a strand or the arc round a wheel, and its two ends fall away; the beam passes a pulley's wheel without
  cutting it. One cut is one undo step.
- **Blowtorch**: hold it on something to heat the spot under the flame (Brush Size sets the flame). The heat goes
  into the cells there, so the rest is the material's own doing: metal glows and gives way under a load, glass
  softens and melts, wood and paper char and catch, ice melts, a balloon pops, TNT's fuse lights. It heats while
  the world runs.
- **Hammer**: click something to hit it. It breaks its material's way (glass cracks out from the blow, wood
  splinters, stone and ice crumble) and the pieces fly a little. Metal rings and is knocked, rubber bounces off, a
  balloon pops, something fixed only thuds. A pulley's wheel is knocked (a fixed one thuds), never broken. One blow
  is one undo step.
- **Drill**: click to bore a round hole as big as the brush through whatever is there, fixed walls too: a ring, a
  notch, a cup, a funnel. A drawn line is cut through there. The rim is round, glows and is hot. It leaves a pulley's
  wheel whole.
- **Welder**: drag across the place where two things meet. A seam of three beads (pins) holds them as one, and they
  stop colliding with each other; the beads glow as they cool. The eraser takes beads off as joints.
- **Magnet**: click to place one; Shift-click for one that pushes. It pulls metal only, harder the nearer, and not
  metal glowing past its Curie point (about 770 °C). Its panel sets the strength and whether it is fixed; a loose
  one is pulled back as hard, so on a rope or a car it picks scrap up.
- **Pulley**: under More tools. Click to place a wheel: on empty space or on something fixed it stays put, on
  something loose it rides on it (pinned by its middle, turning freely, not colliding with it). Then press on a thing
  (or on empty space, for a fixed end) and pull the rope out. In the hand it is a taut string: pulled against a wheel
  it catches it, on the side it meets it; pulled further round it wraps further; pulled back the way it came it comes
  off again (and it cannot be wound right round a wheel: there it comes off too). Let go on another thing: the rope
  runs over the wheels it was on and is as long as it is then. It can go
  slack, never longer: the same pull all along, so a wheel riding on a load with the rope under it lifts the load
  with half the pull, and two riding wheels with a quarter. While dragging, what shows is the rope letting go would
  make: its wheels ringed, an arrow round each the way the rope runs, the wheels it could still go round ringed
  faintly, and at each end a knot (tied to a thing) or a peg (fixed in the air). An end let go within a few pixels
  of a thing's middle ties to the middle (a cross marks it), where a load hangs straight; a wheel placed there sits
  on the middle too. A rope over no wheel makes nothing and says so. With the Pulley tool the ends of ropes are
  ringed: drag one to take the rope in the hand again, still over its wheels, and pull it round more wheels, off
  the ones it has, or to another tie. That replaces the rope as one undo step (in a level, as the same piece; the
  level's own ropes can't be taken). A wheel is moved the same way: hovered, it is ringed and says so; dragged, it
  goes where it is let go, as a wheel placed there would be (fixed on empty space or on something fixed, riding on
  something loose, on its middle when near it), and its ropes grow or shrink with their way round it, so nothing is
  hauled or dropped by the move. While it is in the hand the wheel and its ropes are shown as they would be. One
  undo step, and in a level no piece (only the wheels you placed, and only before Go). It can't be let go on another
  wheel. Shift starts a new rope at a rope's end or from under a wheel instead. The rope passes through things, touches
  nothing and has no weight; a slack rope hangs in its lowest strand. A wheel's radius is 10 to 40 px (the
  panel; 16 to start). The eraser takes a rope near any strand, and a wheel with its rope. A wheel and a rope are
  one undo step each, and in a level one piece each. The laser snaps a rope where its beam crosses it, and a blast
  snaps one whose nearest point it reaches hard enough (a bomb at the defaults, out to about 135 px, a little
  further than a rod and not as far as a chain). A **Breakable** rope (the panel's switch; it is drawn pink) snaps
  when it pulls harder than its load, 1 to 200 (20 to start): a load of 20 holds a weight of 20 hanging still (a
  40 px block of stone weighs about 8, of metal 10), but a jolt pulls far harder for a moment: a weight of 42
  falling 80 px into a slack rope pulls 113 to 137 lifting a load off the floor, and 960 into a fixed tie. A plain
  rope never snaps by its pull. A snapped rope's two ends hang from their ties (or the last wheel they still run
  over) and fade; it doesn't come back on Rewind (as a snapped rod doesn't), but the laser's cut does with Undo.
  Wheels are never cut or broken: the laser, drill and hammer leave them whole, and so does a blast.
  A **Wooden** rope (the panel's switch; brown, with a twist drawn along it) burns: it catches where it runs through
  fire (a flame, lava, a burning thing, the blowtorch), after about a second in a flame as a wood stick would, burns
  along both ways from there (40 px a second up, 12 sideways, 4 down) and parts where it caught 4.8 s after: its two
  ends fall away charred. Its fire heats what it is tied to when it reaches a tie, and what its burning stretch runs
  through. Water doesn't put it out (drops pass through a rope). A plain rope never burns. Rewind and Retry bring a
  burnt rope back as it was; a save keeps its fire.
  A **Metal** rope, a cable (the panel's switch; thinner and grey, wood or metal but not both), carries a current
  between the two things it is tied to, as a 3 px wire of its length would: tie one end to a battery's end (not its
  middle) and the other to a lamp, a wire or anything metal, and close the circuit back to the battery's other end.
  The wheels it runs over are not on the way, and an end tied to empty space joins nothing. Pale dashes crawl along it
  while a current runs, and it glows as hot metal does: the current heats it, and past 1,000 °C it melts through in the
  middle with sparks and a snap, which opens the circuit and lets its load fall. On a strength-1 battery a cable of
  140 px lights a lamp a quarter and warms to about 540 °C; a short through cables (no lamp) melts them in about two thirds of a
  second at strength 2. A cable can light a lamp to about half at most before it melts. Fire, lava and the blowtorch
  leave a cable alone, and plain and wooden ropes never conduct. Cutting or snapping a cable breaks its circuit; Rewind
  and Retry bring back one that melted.
- **Lamp**: click to place a bulb (under More tools; fixed or loose). Wire it into a circuit, from one end of a battery
  through the bulb and back to the other end (through metal, water or other lamps), and it lights: more power, more
  light. The magnet's panel has an **Electric** toggle (an electromagnet: it pulls only while a current runs through
  it, harder with more), and so has the joint tool's motor (an electric motor: it turns only with a current through
  its pin, so make the wheel and what it is pinned to of metal). The motor panel's **Generator** toggle (motor off) makes the pin a source instead: as its
  wheel turns it pushes a current round a circuit from the wheel back to what the wheel is pinned to (a water wheel, a
  weight on a rope, a car), more the faster it turns, and the current it gives slows it a little.
- **Zap**: click to strike the point with a bolt from the sky (under More tools). Metal struck carries the jolt down
  through the metal touching it to the ground (anything resting on a fixed body or the floor), heating each piece on
  the way by how thin it is: a thin pole or wire melts through, a thick ball only warms. Paper and wood struck catch
  fire. Like the Bomb it starts a paused world, and costs a piece in a level.
- **Battery**: click to place one (under More tools). Its right end (red, +) and left end (grey, −) are its outer
  quarters; the middle is casing and insulates. Draw metal (or charcoal) from one end to the other, or pour water or
  acid over it (drops conduct, and so does anything wet), and a current runs through it: dashes crawl along the wire, the battery's bars light and it hums. The current heats what it runs
  through, and a thin wire most: on a strength-1 battery a short thin wire glows and melts through in a couple of
  seconds with a snap and sparks (opening the circuit), a long thin one glows orange, a thick one only warms. Its panel
  sets the strength (more volts: everything hotter) and whether it is fixed; a loose one can be carried, knocked and
  dropped like anything else. Wires touching, pinned or welded together, fixed wires drawn onto each other, and a
  Pulley's metal cable between the things it is tied to, all carry it. What it heats lights paper, melts things and
  sets off TNT as heat from anything else would.
- **Spring pad**: click to place one facing up, or drag the way it should throw. Whatever lands on its face is
  thrown along its up to the height its panel sets (40 to 800 px, 250 to start), every time, whatever it weighs and
  however it fell (it allows for gravity and the thing's own air drag), and keeps its speed across the pad, so a
  ball rolling over it goes up and on. Things heavier than a car are thrown lower. A loose pad (its panel's Fixed in
  place off) is pushed back as hard as it throws. Select a placed one to change its height.
- **Bumper**: click to place a fixed post. Whatever hits it is kicked away from its middle at its kick speed (the
  panel: 0.5x to 3x), or as fast as it came in if that was faster. It flashes and dings.
- **Conveyor**: drag to lay a fixed belt. Its top carries what lies on it the way of its arrows and its underside the
  other way, at its speed (the panel: up to 240 px a second either way): boxes and balls by friction, so a slippery
  thing slides, and sand and water too. Select a laid one to change its speed or turn it round.
- **Fan**: drag to place one blowing the way of the drag. The wind pushes things by their size, not their weight,
  so paper, balloons, drops and sand fly; it blows smoke and steam along, and a loose fan is pushed back, so one on
  a car or a raft drives it. Its panel sets the power and whether it is fixed.
- **Liquid / sand dispenser**: drag to place a tank pouring the way of the drag (a click pours straight down).
  While physics runs it pours drops at the set rate, each the set volume, and stops when it has poured its
  capacity. Its panel picks what it pours (water, sand, acid, lava, ash, oil or gunpowder, the same particle
  materials as the Liquid / Sand brush) and sets the volume, rate, capacity and whether it is fixed. Turning
  physics on again (or Reset Pose) refills it. Select a placed one to change the same settings, see how full it
  is and refill it; acid and lava don't eat it. The tank shows what is left as liquid that lies level and sloshes
  when knocked; a liquid leaves the nozzle as one jet, grains as a trickle. A light on the tank shows green while
  it pours, amber while it waits for physics and red once empty. While placing one, a dotted arc shows where the
  stream will go. With sound on, a pour trickles (water bright, oil thicker, lava a deep glug, sand a dry hiss).
  At most 5,000 dispensed drops are in the world at once: past that, dispensers wait.
- **Portals**: click twice for a linked orange and blue pair. Things come out at the speed they went in, jellies in one piece. The grab tool moves either end.
- **Note blocks**: static bars that play a note when hit. Pitch follows the height on screen, or pick one.
- **Acid and lava**: fluids that melt anything that moves. Walls, jelly and the challenge ball are safe. Things made
  of a material react their own way (see Materials). Acid bites as it splashes and goes on eating, more slowly,
  whatever it lies against, a fixed wooden or metal piece included. Each drop is used up by what it eats, metal
  fastest; water thins it by steps (the third drop of water leaves sour water) and ash neutralises it with a fizz. Lava cools
  into stone in the open (a drop in about 10 s, a small puddle in 15–30 s); a pool or flow of 30 drops or more
  stays molten. Water or acid turns it to stone at once.
- Water, acid, lava and sand pool into one lit surface, drawn at screen resolution: water clear and glossy, acid
  glowing and bubbling, lava orange under a dark crust with embers, sand matte with grains in it. The graphics
  card draws it (WebGL); a browser without WebGL gets the same surface, worked out more slowly. Low graphics
  quality draws plain droplets instead.

## Cars

The Car tool (the car button, under the thruster) drops a ready-made car. Click to drop one facing right, or
drag: the drag sets which way it faces and stretches the body. A ghost shows where it will go, and a car that
would land inside something is refused like any other drawing. In the brush panel:

- **Type**: Racer (low and fast), Buggy (roll cage, springy), Monster (huge bouncy wheels), Bus (long, heavy,
  three axles), Rover (six small wheels on springs) and Rocket (a racer with a booster). Picking a type resets
  the options below to its own.
- **Rear and front wheel** sizes (8 to 50 px): a small front and a big rear makes a dragster.
- **Engine**: top speed. **Suspension**: Stiff, Springy or Bouncy.
- **Drive**: Keys (A / D drive, S brakes; with no key held the wheels roll freely) or Auto (always driving,
  the way it faces).
- **Tyres**: Grippy, Rubber (bouncy), Metal (heavy), Ice (slides) or Wood (burns).
- **Extras**: a Booster (a rocket on the back, fired with W), a Trailer on a hitch, a Plow on the front, and
  two Balloons on the roof.
- The Material picker sets what the body is made of, with all its reactions: a wooden car burns, a glass one
  shatters in a crash, a balloon one floats.

Wheels have spokes and a hub, so you can see them turn; bodies have windows and a headlight that flashes when
you honk. Spinning wheels kick up dust and engines puff exhaust. A car's parts never collide with each other,
and undo, the eraser, rewind, saving and share links handle a whole car, booster and trailer included.

## Terrain

The Terrain tool (the mountain button, under the platform) lays down ground to drive on. The earth fills in
under it, down to the bottom of the world.

Drag across the world: the ground starts where you press and ends where you let go, and the heights of those
two points set the ground level at each end, so a slanted drag makes a slope. A dashed ghost shows the exact
landscape before you let go, ponds, ice, snow and props included. Kinds:

- **Hills**: rolling earth, with a pond in the deepest dip, trees and a few loose rocks. Slopes stay at 35° or
  gentler, so cars can climb.
- **Dunes**: sand dunes with gentle windward slopes and steep lee faces (32° at most), loose sand on the upper
  slopes for wheels to kick up, an oasis in each of the two deepest hollows, and palms, by the water first.
- **Road**: asphalt with a dashed yellow centre line and low rolls, wooden crates to smash and a rubber speed
  bump. Its grade follows the drag, kept at 18° or gentler.
- **Ice Lake**: a flat-bottomed basin between two banks, with water in it, a fixed slab of ice lying on the
  water and pines on the banks. Cars slide across it; heat melts the slab into the lake.
- **Mountains**: tall, sharp stone peaks (up to 48°) with snow on top (white ice: lava melts it), a tarn in a
  valley, pines, loose boulders on the ledges, and a seam of coal blocks set into one face.
- **Bridge**: two stone cliffs with a river in the ravine between them and a wooden suspension bridge across.
  Two wooden towers stand on the cliff edges; the deck is a row of loose planks hung between them, and a steel
  cable sags from tower top to tower top with hangers down to the deck. Cars cross it and it sags under them.
  The hangers (pink, like any breakable joint) snap if pulled too far, and fire brings it down: burn a tower
  and its side of the deck falls. A drag shorter than about 350 px makes just the ravine.
- **Stunt Park**: smooth asphalt ramps to drive left to right: a run-up, a kicker that curves up to its lip,
  a pit (with water or lava in it when Ponds or Lava is on), a landing ramp, a flat with a row of TNT, a
  rubber hump that throws cars into the air, and a tall glass pane at the end to knock down (a hard enough hit
  shatters it). A wide drag gives the biggest jump; Fill width makes one most cars clear.
- **Tunnels**: with **Tunnel** on, Mountains get a tunnel through one peak tall enough for it (not every
  range has one: a taller, rougher one more often does), and a Volcano one under its crater. A straight road
  runs through the rock with 100 px of headroom; where the slopes are lower than the ceiling they are cut
  away, and the tunnel is drawn in shadow inside the mountain's outline.
- **Volcano**: one stone cone in the middle of the drag, with a crater of lava at the top. Pour water in and
  the lava turns to obsidian. The drag's width sets how big it can get: a narrow one makes a small cone.
- **Draw**: draw the ground line yourself, left to right or right to left. Backtracking is ignored, so the
  ground never folds over itself. Water pools in its two deepest dips, with trees and rocks around.

Trees (oaks, pines and palms) are scenery: wooden, so lava or fire burns them, but fixed and see-through to
everything else, so a car drives past instead of hitting a trunk. They are drawn behind everything.

In the panel:

- **Surface**: Earth (grippy dirt with grass on top), Sand (the sand particles' grip, with wind ripples),
  Asphalt (a road), or the materials Stone, Ice, Rubber, Wood, Metal, Glass and Coal, which keep all their
  reactions: wooden ground burns, ice melts. Picking a kind picks its usual surface; any surface goes with any
  kind.
- **Height** and **Roughness** shape the land; the **Seed** picks one landscape out of many (the dice rolls a
  new one), and the same settings always give the same land.
- **Ponds** fills dips with water (an ice lake always has its water, a volcano its lava). **Lava** fills
  ponds and the river under a bridge with lava instead (an ice lake keeps its water). **Loose sand** adds
  the loose grains; Dunes turn it on, the other kinds off (Draw leaves it as it is). **Props** adds the trees,
  rocks, crates, speed bump, coal seam, TNT and glass (snow stays on the peaks, and rubber on a stunt park's
  hump, either way). **Tunnel** cuts a tunnel through Mountains and under a Volcano (on by default).
- **Fill width** lays the chosen kind across the whole world in one click.

One landscape brings at most 1,000 drops, 400 of them loose sand, and at most 25 loose props. A pond too big for that fills from the bottom up and stops lower (an ice
lake's slab comes down with it), and a toast says so. Once the world holds over 4,000 drops, new terrain comes
dry.

The ground takes heat like its material does (wooden ground burns, snow melts) but doesn't pass it on: a
stretch of ground is one body, so a lava pond would otherwise warm every tree and tower along it.

A landscape is one undo step. Its ground can't be laid through something loose: move or erase that first. A
tree, rock or bridge that would land in something is left out quietly. Terrain may cross other fixed things. The eraser removes one stretch of ground at a time. Saves, autosave and share links
keep terrain, its surface, its shape and its props (leaf colours and see-through trees too), tunnels, and a
bridge with all its joints. Levels don't offer the Terrain tool to the player, but the level editor
can build with it.

## Materials

Ink, shapes, spray and platforms can be made of a material: pick it in the brush panel (Plain is the old
behaviour, with bounce and friction from the sliders). Each material has its own weight, grip and bounce, its
own look, and its own reactions. Heat drives most of them: every material body warms up and cools down, heat
flows between things by how much of them touches, and fire and hot things warm what is near them, more the
closer it is and the bigger the fire, and most of all what lies above a fire, in its rising heat. What one
thing gives up the other takes, each by its size: a small red-hot ball barely warms a big cold slab, and cools
fast against it, while a big hot stone stays hot for a long time.

Heat goes in where it touches. Every body is a grid of small cells (`js/physics/grid.js`, design in
`docs/material-grid.md`), and a body heated in one spot gets hot there first: lava on a big block glows where
it lies and lights it there within a few seconds, and heat runs along a metal bar from its hot end (metal loses
half as much heat to the air as other things, so a beam from a pot of lava carries it a few hundred px). Where a
hotter thing touches a poorer conductor, the touching spot gets nearly as hot as the hotter side, as the poorer one
can't carry the heat away: red-hot metal lights wood it touches. Fixed pieces pass heat where they meet, as moving
ones do where they touch, and a bent stroke carries heat round its bends. A body
heated evenly holds no cells at all, so this costs nothing until something is hot. Wood, coal and charcoal also
burn cell by cell: only the cells open to the air burn, the fire spreads to the cells next to them, and burnt-out cells
smoulder and fall away, so a big block burns in from its outline and the body is remade from the cells it has left
(pieces that come apart fall apart). Its char checks into black blocks with embers glowing orange in the cracks, the
wood browns ahead of the fire, and what is left has a rough, burnt edge; the char falls off a few cells at a time as
flakes. Such a piece also breaks by its cells: a knock, a load or a dousing breaks it
along the weakest way across, which is where it is charred, and a rope tied to it lets go when the wood under the knot
has charred. Water puts such a fire out where it lands: a few drops on one end of a burning log put that part out,
and the fire creeps back over it as the wet wood dries; water over all of it puts it out. A TNT block goes off as soon
as any part of it is hot enough, and water on a hot block cools the spot it lands on. Ice melts where it is hot, so
lava on one end of a slab eats into that end; glass in lava softens and melts away from its hot surface, slowly; a
burning tyre burns cell by cell and drips burning tar from under the part that burns; and a black hole warms the side
of a thing that faces it first.

Fire takes time and air. A thing has to stay hot for a while before it lights: a thin stick in a second, a
thick log in about ten, coal in half a minute. A fire burns hard in the open and smoulders where it is buried,
so a pile burns from its surface in. A thick log on its own burns slowly from its outline in, while a stack burns
hard. As things burn they shrink, so a burning pile sinks. Charred wood under a load snaps along its grain, and a rope or
joint on a part burnt half through lets go, so a burning bridge comes down. A long plank burns from where it
was lit, and the burning end breaks off as the fire moves along; a fixed plank does the same a piece at a time,
the pieces staying fixed (terrain never burns). Burning rubber seals what it lies on, so wood under it gets
little air until the rubber has burnt away. What burns leaves remains: wood leaves
glowing charcoal embers (a piece big enough to burn in cells drops them as its char falls off), coal crumbles into smaller lumps, rubber leaves a black lump, and every fire leaves
grey ash, which drifts up in the rising heat, flutters down around the fire and fades. The liquid brush paints
ash too: painted ash stays, and a thick layer slows a fire.

Char is brittle. Wood charred a third of the way through, and charcoal, crumble when something hits them hard
enough, and the more burnt, the lighter the blow: drop a stone on a campfire, drive through it or fling a log into
it, and the burnt wood breaks into chunks and a spray of cinders, glowing grit that heaps, keeps the fire going
and turns to ash after a few seconds (longer in a heap). A burning piece throws sparks as it breaks, and the
chunks flare in the fresh air. A bomb crumbles char too. Cold charred wood crumbles into chunks and black dust,
with no glow. Embers too small to keep crumble into cinders as well. Water or sand puts a cinder out for good.
Glowing embers crumble as they burn down, twice, into smaller embers and cinders that flare in the fresh air, so
a fire settles into a bed of glowing grit; an ember that falls 300 px or so breaks where it lands. A small burning
block (too small to burn in cells) loses its top corner first, as fire takes a corner from two sides: the corner
cracks off as cinders and the block is left with a rough, rounded edge. Charred wood breaks along its char cracks: into blocks along the grain and
across it, staggered like brickwork, where charcoal crumbles into lumps. Water thrown on red-hot coal or embers
cracks them with a hiss: the pieces jump apart and stay soaked. A burning sheet of paper tears into burning scraps
halfway through, which the hot air over a fire carries up as they burn away; a stroke of paper stays whole, a fuse.
A block of paper (24 px thick or more) burns in from where it caught, as wood does but faster: it scorches brown
ahead of a bright burning front, chars black in thin sheets and flakes away into ash. A big lump of coal checks into
angular lumps that grey under ash and glow orange-red in their cracks, dropping small burning lumps as it burns down;
a slab of rubber darkens as it softens, then burns black and blistered, molten between its bubbles, dripping tar.
A small log (too small to burn in cells) that burns out lying still, left alone, keeps its shape: a ghost log, its embers glowing through a coat of pale
ash. The lightest touch, a load on it, or burning down a third of the way makes it fall apart into embers and ash.
A thick beam lights by its surface, about as soon as a log does, and burns back from its surface steadily, its top
rounding off first, rather than staying the same size for minutes.

Oil and gunpowder are on the liquid brush. Oil floats and is slippery; a fire runs across a slick and burns on the
water. Water landing on burning oil spits it up, and sand soaks in and smothers it. Gunpowder pours like sand and burns
along a trail like a fuse, spitting sparks and crackling, at about 30 px a second whatever the brush size; fire climbs
a heap at once, so a heap a trail runs into erupts, throwing its burning grains up and out to light what they land on,
and goes up with a whoomph: a fireball that heats and shoves what is beside it. Packed into a closed space it bangs. Wet, it won't light. Acid eats it
grain by grain, fizzing, and strong acid heats what it eats, so powder in acid goes off after a second or so: a
chemical fuse (acid thinned by water only eats it).
Hot rubber softens (it loses its bounce and grips harder); burning, it drips burning tar, which sticks to what it lands
on, spreads the fire downward, and sets into black lumps as it cools. The shape tool draws a paper rectangle as
thin as 4 px, a sheet.

A big fire throws sparks up its plume. They drift, cool and fall, and one that lands on paper, gunpowder or oil
lights it; dry kindling and charcoal take a hot one or several; thick logs, coal and rubber barely notice; wet
things never light. A small fire throws none, so a big fire can jump a small gap but not cross the screen.

Smoke and steam are gas: they rise, gather under ceilings and in upturned cups, and drift out from under an edge
(in zero gravity they only spread). Steam turns back into water drops on cold things, so a cold ceiling over boiling
water drips. What acid eats fizzes, gives off fumes and is eaten away where the acid touches it (a pit, a notch, a
gate cut in two; small things shrink), and leaves slag, grey-green grains that stay; acid
on metal gives off hydrogen instead, which pops with a flash when it meets fire or anything hotter than 500 °C.
Metal is etched where the acid lies rather than shrunk: it is bitten into and stained there, its wet side wears
thin, bubbles stream off it with a hiss, and where it is eaten through the acid runs out. Etched metal grips more
and is weaker: a beam under a load folds at its deepest pit. The acid clouds over olive as it fills with metal
salts, and most of the metal goes into it, so little slag is left.

| Material | Moves | Reacts |
|---|---|---|
| 🪵 Wood | light, floats | burns (lava, fire, red-hot metal), unless it is wet, and leaves charcoal and ash; acid chars it black and eats it slowly (a plank in a pool of acid takes 10–20 s) |
| 🔩 Metal | heavy, sinks | heats fast over a fire, carries heat and glows dull red, cherry, orange, then yellow-white; red-hot it softens: a hot beam folds under a load, and joints on it stretch; never burns; water cools it fast; acid etches it where it lies (pits, wears thin, eats through, weakens), fizzing hydrogen, and is used up quickly |
| ⚫ Coal | heavy | hard to light, then burns long and very hot, crumbling as it goes; its cracks glow and it pops, throwing sparks that can light dry fuel; water puts it out, but it relights easily; acid barely touches it |
| ◼️ Charcoal | very light | what wood leaves: lights easily and glows hot with almost no flame, so a burnt-out fire can be relit; acid barely touches it |
| 🧊 Ice | slippery, floats | melts on anything hot into water drops; lava on it hisses, mostly sets into stone and melts it slowly (twelve drops take a 40×40 block in about 4 s); a hard hit cracks it into chunks; acid melts it into water |
| 🔷 Glass | see-through | shatters when hit hard enough, and in blasts; acid can't touch it; hot glass cracks in water; loose glass softens in lava and melts into molten glass, as sand does: molten glass glows, flows thickly, lights what it touches and sets into glass beads as it cools, and water or acid cracks it into shards |
| 🟣 Rubber | very bouncy, grippy | catches at once and burns hot and fast with black smoke, leaving a black lump; a fixed rubber platform is a trampoline; acid barely touches it |
| 🪨 Stone | heavy | never burns, and holds heat long; hot (over 350 °C), water cracks it into pieces |
| 📜 Paper | very light | a spark lights it (about 230 °C); burns in seconds with tall flames into ash flakes, so a stroke of it is a fuse; wet, it won't light and tears under its own weight; acid eats it quickly |
| 🧨 TNT | like wood | heat lights a fuse, a hard knock or a nearby blast sets it off; water puts the fuse out; the blast lights, breaks and pops things |
| 🎈 Balloon | floats up | lifts what it is tied to; pops on spikes, glass shards, heat, blasts and acid |

How hard a hit is goes by its energy, half the mass times the speed squared: a heavy block breaks a pane at a
walk, the golden ball has to fall a long way, and rain or sand never breaks one however fast it falls. Thick
glass takes more than a thin pane, and a pane lying on the ground breaks like one fixed in place. A slab of ice
on the ground (an ice lake) and a car's tyres don't break. TNT goes by the speed of the knock, so no block of
it goes off just from being dropped.

**Blasts** (TNT, the bomb, gunpowder, a gas pop, a black hole's burp) are a wave that travels out, a block of TNT's
reaching about 320 px in a quarter of a second, and pushes, heats and breaks what it reaches by its strength. One
block in the open breaks glass out to about 250 px, ice 200, charcoal 180, paper 150, a wooden plank 110, a log 60,
coal 90 and a plain shape 70; stone and metal only when they touch it (thicker takes more, hot metal and wet paper
less), and rubber never. A little less only cracks it, and the next blast finds it weaker. Joints let go, chains
first and welds last. Solid things shelter what is behind them (rubber, metal and stone best, glass and paper hardly),
and a charge boxed in blows out of its open side, harder. TNT near another sets it off at once; further out it
lights its fuse. By the ground a blast digs a crater and leaves a scorch mark; a block or more freezes the world for
a moment and flashes. In a challenge it breaks your things, not the level's. How it works: `docs/tnt-blast.md`.

Water puts fires out, and a bigger fire takes more of it: each drop boils off and beats the fire down a
little, while the fire dries itself again. Water soaks wood and TNT (they turn darker), and soaked they won't
light until they have dried, slowly in the air and fast near heat. Sand smothers a fire once enough grains
lie on it. Lava meeting water leaves a pebble of dark stone, and so does lava left in the open: a drop
after about ten seconds, a small puddle after 15–30 s. A pool of 30 drops or more stays molten. Lava has only so
much heat: what it warms cools it, so a splash takes a metal block to about 200 °C, while a pool makes it glow.
Acid on lava hardens it too, with a puff of fumes. Water on a still
pool of lava in a fixed basin sets its top into a crust of rock that stays where it is, hot enough to boil off
the water that follows: a road over the lava. The heat that water boils off with comes out of the lava under the
crust, so water poured on and on sets the pool from the top down (two drops of water a drop of lava, through no
more than six pieces of crust). The crust stays put only while something holds it up: when the
lava runs out from under it, its basin goes, or a black hole pulls at it harder than gravity, it is loose
pebbles again. Nothing reacts while
gravity is off, so a level waits for Go. Rewind runs fires, fuses and melting backwards too, and Retry in a level brings back what
burnt, melted or shattered and clears the pieces it broke into. Wooden crates are wood. Saves keep each body's
material, and broken pieces keep their shape; heat and fire are not saved.

### Black holes and materials

Close to a black hole, the pull on an object's near side is much stronger than on its far side, and that tears
it apart. Each material gives way at its own distance, and in its own way:

| Material | Breaks | How |
|---|---|---|
| 🔷 Glass | first, far out | shatters from the near side in a star of shards |
| 🧊 Ice | early | cracks into chunks, with frost spraying off |
| ⚫ Coal | early | crumbles into small lumps with orange sparks |
| 🪨 Stone | midway | splits into rough blocks and grit |
| 🪵 Wood, 🧨 TNT | midway | splinters along the grain into long, jagged strips |
| 🟣 Rubber | close in | stretches out, then tears across |
| 🔩 Metal | last, near the core | stretches, then shears across the pull |
| 🎈 Balloon | long before | pops |

Big pieces break again further in, so things go in as a stream of smaller and smaller bits. Close to the core
the squeeze heats things up too: metal glows, wood catches fire, ice melts and TNT goes off. Things near the
core are drawn out along the pull, rubber and metal most. Broken pieces have rough, jagged edges where they
cracked, a bright line flashes along each fresh crack, a stroke the core bites through is left with torn ends,
and dust and splinters spiral into the core after it.

### Black hole behaviours

The Black Hole tool's panel has a chip for each behaviour a hole can have; point at one to read what it does.
In the sandbox a new hole grows, reacts to its food and whirls liquid. In a level every behaviour is off unless
the level hands it out, and a hole with none of them behaves exactly as black holes always have.

- **Grows**: stronger and bigger with every meal (fifteen crates take a small hole to about double), up to four
  times a small hole's strength, and back to its placed size over about 25 seconds once the food runs out. It
  pulls harder, but no further: it can't grow its way through a whole scene.
- **Evaporates**: after six seconds without a meal it starts to fade, flickers for its last few seconds, and goes
  out in a flash that shoves whatever is near (after about 20 seconds at strength 1). A meal buys it time.
- **Reacts to food**: swallowed TNT comes back up as a blast, and the hole is winded for a moment. Lava and
  burning things make it glow hot, until wood near it catches fire; water and sand cool it. Ice frosts it over
  and weakens its pull for a few seconds.
- **Drifts**: throw it with the grab tool and it glides, bounces softly off the edges of the world, and is
  pulled towards every other black hole (white holes push it away). Two black holes that meet merge into one
  bigger hole, with a shockwave that shoves everything nearby; a black and a white hole cancel out in a flash.
- **Feeds white hole**: what it swallows pours out of the nearest white hole in the pieces it was torn into: a
  crate goes in, splinters come out, water comes out as water and burning things come out still burning. A
  dotted arc shows which white hole it feeds; the finest dust never comes back.
- **Jets**: feeding fast, it fires a bright beam both ways along its jet angle, longer and hotter the more it
  eats. The beam shoves loose things along, sets wood alight, melts ice and sets off TNT, and stops at the first
  fixed thing in its way. Two small nozzles show the axis while it waits.
- **Slows time**: inside the faint dotted ring around it, things move, burn and count their fuses down slower,
  down to a quarter speed at the core: a lit fuse parked there lasts four times as long.
- **Clean orbits**: no drag and no swirl, so in zero gravity a ball thrown past with the right sideways speed
  circles it for as long as you like; its spin swings things round the core instead of letting them drop in.
  With gravity on, only tight orbits round a strong hole last.
- **Whirlpool**: water, acid and lava wind into a spiral around it the way it spins and go down over a few
  seconds instead of at once. Close in, water boils off as steam, acid spits sparks and lava glows yellow-hot.
  It unwinds long drawn strokes too. Once part of a stroke comes close (further out the bigger the stroke),
  that stretch tears off with ragged ends and swings in round the hole, and the rest stays put until its next
  stretch comes near; pieces that are still long tear again further in. A stroke is pulled part by part, its
  near end harder than its far end, so it turns to point that end at the core and slowly round the hole the
  way it spins, instead of being shoved about as one block. A big spiral drawn round the hole goes down in a
  few seconds as a swirling stream of shorter and shorter bits. Strokes of a material that breaks further out
  (glass, ice, coal, stone, wood, TNT) break their own way first.
- **Eats ground**: it bites through walls, fixed shapes and terrain as well as loose things (never the world's
  own walls and floor). Left standing, it slowly carves a crater as wide as its pull and then stops; set moving
  (thrown, or on a rail), it cuts a tunnel straight through a hill. What it leaves stays fixed where it was, so
  a hill top or a bridge tower can end up hanging in the air, and a pond drains away once its bank is bitten
  through. Rewind and a level's Retry bring the eaten ground back; Reset Pose doesn't.

More ways to use a hole:

- **Rails**: after placing a hole, drag on at least 30 px before letting go: the hole patrols that rail back and
  forth while gravity is on. Grabbing it moves the whole rail. In a level, only if the level allows rails (the
  editor's hole settings have a switch for it).
- **On a body**: drag the Joint tool (rod or spring) between a hole and an object to fix the hole to it, so a
  pendulum, a car or a seesaw carries it around. Pull it off again with the grab tool.
- **Where it will go**: while you hold something with the grab tool near a hole, a dotted line shows where it
  would go for the next three seconds if you let go, with a pink ring where a hole would swallow it.
- **What it ate**: every hole keeps a tally of what it swallowed, material by material. Select it to see the
  list, and **Spit out** throws it all back as chunks and drops while the hole pushes like a white hole for a
  second and a half.

Every black hole shows how it is doing. Its disc takes the colour of what it has been eating (orange from lava,
pale blue from ice, brown from wood) and fades back to purple; each gulp makes it flare, and its arcs turn the
way it swirls matter, faster and brighter the harder it feeds. A hole with food circling out of reach dims,
pants and draws faint rings in on its core; a white hole throbs when things crowd it. The picture bends around a
black hole: terrain, lines, liquids and whatever passes behind it are drawn out around its dark middle, with a
thin bright ring at the edge (off in low graphics). With sound on, black holes share a low drone that swells as
matter falls in, every sizeable meal goes down with a sliding note, and an eaten note block sings its own note
on the way down.

## Challenges

Play (on the main menu) has one hundred and twenty puzzles: get the golden ball into the goal with a limited number of
pieces. They come in twenty-four packs of five; stars open the later packs (5, 12, 20, 30, 36, 44, 52 and 60 stars in
total, then 8 more for each pack after that, up to 180 for the last; a pack that was already open stays open when a new pack goes in before it, as Live Wires did for Heavy Lifting: `MOVED_PACKS` in `js/challenges/packs.js`). Event Horizon is about black holes biting things apart; Material World gives each level one material to
use (wood burns, metal sinks, glass breaks, rubber bounces, ice melts), and Chain Reactions sets one material off
with another: heat carried by metal, coal fires, acid let out of glass, TNT chains and balloons. Contraptions
builds on the Materials presets: burn the pole under a bucket, finish a TNT fuse, free the ball from a glass jar
with a black hole, steer a balloon into spikes so its stone smashes a glass table, and drop metal on a sealed
flask so its acid eats a wooden hatch. Road Trip hands you a car: drop it in the green START area (a car level takes
cars nowhere else) and drive the ball home: push it into a cup with a buggy, over a hill with a monster truck,
through crates with a plowing bus, across a rock garden with a rover, and over a spike pit with a rocket.

The packs after those each build on one more part of the game:

- **Water & Sand**: pour water or sand. Float a raft up a well, fill a pit or a seesaw's bucket with sand, crack
  hot glass with water and crust over a lava moat for a ball too heavy to float on it.
- **Sketchbook**: freehand ink and spray. Ink a bridge, a lever or a row of dominoes; spray shapes into a pit.
- **Rope & Pulley**: ropes and joints. In these levels a rope ties on to whatever its ends touch (in the sandbox,
  the chain panel's **Tie Ends** does the same). Tie a rope bridge or a wrecking ball, burn a wooden rope, pin a
  seesaw, build a motor car.
- **Jelly Jam**: jelly bounces, soaks up a fall, and acid and lava can't touch it.
- **Liftoff**: thrusters. Some levels bring their own rocket that fires on Go and can't be erased; in others
  your rockets fire only while you hold W. A rocket can't go on the golden ball itself.
- **Topsy-Turvy**: the level sets gravity: pointing up, switched off, or flipping over every four seconds.
  Leaving the level puts the sandbox's gravity back.
- **Music Box**: chimes. Every chime in the level has to ring before the goal counts (the bar shows ♪ 2/4, and
  the goal reads RING); in Do-Re-Mi they ring in order, and a wrong one puts them all out.
- **Off-Road**: the car on land the level lays down with the Terrain tool, the same every time: hills, dunes,
  an ice lake, a suspension bridge and a mountain with a tunnel.
- **Stunt Show**: the car and one more tool: a stunt park, a kicker you build, a portal the ball (not the car)
  goes through, a volcano to put out with water, and a stone wall to blow up.
- **Grand Tour**: two or three tools in every level, from a raft and a rope to a craft flown through a portal
  with no gravity.
- **Singularity**: what black holes have learnt since Event Horizon. Feed one until its jet burns a trapdoor,
  cut two beams with the hole gun without overfeeding it, starve a hole that keeps eating its own water, slow a
  fuse with a hole that slows time, and ride a hole along its rail without letting it eat a drop.
- **Workshop**: the workshop tools. Snap a swinging tray's rods with the laser at the right moment, torch a
  metal drawbridge out of a magnet's grip, weld loose planks into a bridge before Go, blow lava and drips about
  with a fan to light a gunpowder fuse, and hang a magnet from a turning boom to lift a bucket out of a spiked pit.
  In a level the laser, drill and hammer work only on the player's own pieces (the laser still snaps the level's
  ropes and rods); the blowtorch, welder, magnet and fan act on the level's things too. The blowtorch costs no piece.
- **Odd Jobs**: one more of everything. Drill your own floor so a hopper's sand tips a lever slowly enough,
  drive a jelly raft over lava with a loose fan, carry fire across a canal on an oil slick, bore a tunnel with a
  ground-eating hole without breaching a pocket of lava, and weld a magnet to a car to fetch a bucket.
- **Heavy Lifting**: wheels and a rope threaded over them. Weigh down a dumbwaiter's tray, thread a rope from a hook
  under the wheel on a cage so half the pull lifts it, laser the rods that hold a cage down so a crate on the
  rope can lift it, pour lava on a wooden rope's tie so the drawbridge it holds falls, and fill a bucket with
  just enough sand to lift a cage on a rope you thread yourself.
- **Live Wires**: electricity. Close a circuit with a battery so a thin wire melts under the ball, set a wooden
  gate alight with a bolt from the sky, pour water to carry a battery's current the last stretch, power an
  electromagnet that lifts a plug out of the ball's way, and run a metal cable over a wheel from a battery to a far
  rail.

A level shows nothing but the tools it allows, plus Go (gravity), Restart and Pause in the top-right corner.

Each level gives up to three stars:

- ★ for solving it.
- ★ for using no more than par pieces. The piece limit is one more than par, so there is room to try,
  and the pieces past par show red in the bar.
- ★ for collecting every star pickup (spinning gold stars: route the ball through them).

Points: 1,000 for solving, +250 per piece left over, +300 per pickup, and a time bonus of up to 500 that
runs out over the first minute with gravity on. The bar shows the clock and the score you would get now;
the level select keeps your stars and best score per level.
Undo gives a piece back (Redo spends it again). Retry snaps everything back without losing your pieces, and
starts the clock and the pickups over.

- The small stars on a level card (★ to ★★★★★) show how hard it is; they get harder as you go.
- Each level allows only some tools, and only those are on the toolbar. The eraser is always allowed; Grab never
  is, and right-click doesn't grab in a level either: what you put down stays where the world takes it.
  The level sets the tools up too (acid or lava for the liquid, what your pieces are made of, a white hole
  instead of a black one, a stronger pull), since the inspector is hidden in levels.
- Red spikes pop the ball. Press Retry to try again.
- Stuck? A level with a saved solution (`levels/solutions/`, found by the level AI) shows a lightbulb next to Go.
  It starts the level over with the solution's pieces in; press Go to watch. Solving it that way earns no stars
  and saves nothing.
- Some levels place their own black holes, white holes, portals and rockets; the eraser leaves those alone.
- Some levels set a rule for their black holes: feed them enough before the goal counts, don't let them eat
  too much (or any of one thing), or starve them until they are gone. A meter in the level bar and a thin ring
  around each hole show where you stand. What all the black holes in the level eat counts together, holes you
  place included.
- The pause menu lists what is special about a level: its gravity, its chimes, what its black holes may eat,
  rockets on W, ropes that tie on.
- The ball is too dense for a black hole to swallow, so a black hole only pulls it.

## Level editor

Level Editor (on the main menu) builds levels for the same rules as the challenges. Every sandbox tool works, plus the
level's own pieces in the **Level parts** group at the top of the toolbar:

- **Ball**: the golden ball. A level has one; clicking again moves it.
- **Goal zone**: drag a rectangle. Drawing a new one replaces the old one. With **Select**, click the goal (where no
  object is over it) to select it: drag it to move it, or drag the handles on its corners and sides to resize it.
  Ctrl+Z undoes a move or a resize.
- **Star pickup**: up to three. The eraser removes them.
- **Spikes**: drag a line. They pop the ball.
- **Block**: drag a loose box of the material picked in the brush panel (Plain makes a wooden crate). For fixed
  material pieces, draw a platform with a material.

**Settings** sets the title, the hint, the piece limit and par, which tools the player may use (**All** and
**None** pick every tool or clear them all; a level needs at least one to be tested), which shapes the Shape tool
draws (pick more than one and the player chooses between them in the level, on a row of buttons beside the
toolbar's Shape button), the liquid's flow (how much pours at a time) and how much one pour holds (a counter by
the pointer shows the drops left while the player pours), what the player's pieces are made of and what the liquid tool pours, which way gravity points, what the player's black holes
(kind, strength, spin, behaviours), hole gun and dispenser (what it pours, drop size, rate and tank; the level's brief
names it for the player) are like, whether the player's Pulley tool may place wheels (and how big) or only thread
ropes over the level's own wheels, whether the player's ropes are Breakable (and at what pull they snap) and Wooden or Metal cables, and what
the black holes must eat: at least or no more
than so many crates' worth (of anything, or of one food), never a bite of something, or nothing at all until
they have evaporated. The level is frozen while you build it: **Test** saves it and plays it under the challenge rules, with
the results card at the end, and **Back to editor** opens the saved layout again exactly as it was. Test only
starts when the level has one ball and a goal zone, and the ball doesn't start inside the goal; the bar lists
what is missing.

Wheels and ropes placed with the Pulley tool in the editor are the level's: in play the eraser and the player's
tools leave them, and the player threads ropes over them. The laser and blasts snap the level's ropes as they snap
its rods, and Retry brings them back; a rope you make Breakable, Wooden or Metal in the editor (the Pulley panel) is so
in the level, and Retry brings a burnt or melted one back whole. While a level is laid out, a rope whose things Select moves, turns or scales is measured again, so it
stays taut.

Every change is saved in the browser as you go (`gravity_sketch_levels_v1`); a new level is saved from its first
change. The bar shows whether the version you have open has been solved in a play-test. The editor reopens the
level you edited last.

### Editing the campaign's levels

Each campaign level is a file in `levels/`, named after its id: a level as the editor saves it (scene format v4),
whose settings also hold its `id` (the key its saved progress is kept under), its `difficulty` (the stars on its
card, 1 to 5) and, where a level has them, `gravityFlip` (steps between flips of gravity) and `carZone` (where cars
may be dropped). Each body, joint and hole is one line, so `git diff` shows what an edit touched.

To change one, serve the game with `python dev/serve.py` and open it on localhost. The level select then has an
**Edit** switch: with it on, every card (locked ones too) opens its level in the editor, the bar says which
campaign level it is, and every change is written to the level's file as you go. Test plays it as it is now, and
so does playing it from the level select, until the page reloads and reads the file again. Settings adds
Difficulty; a level's other settings (its car zone, gravity flips and tool settings the editor has no control
for) are kept as they are. A level saved with nothing changed comes out byte for byte the same. If the game is
served some other way, the bar says the level isn't saved and offers it as a download to put in `levels/` by
hand.

A new level is a new file in `levels/` and its line in `js/challenges/levels.js`; its place in that list puts it
in a pack.

### Level AI

`js/dev/levelai/` proves levels solvable by finding the player's pieces that solve them, and is the start of a
level generator (the plan and its stages are in `docs/level-ai.md`). The game doesn't load it; from the console,
on a page served by `dev/serve.py`:

```js
const sv = await import('/js/dev/levelai/solver.js');
await sv.solve('bank-shot');         // { solved, actions, sims, robustness, ... }
sv.start('bench'); sv.status();      // every level it can play, in the background (dev/lab/levelai-bench.json)
const s = await import('/js/dev/levelai/solution.js');
await s.checkSolutions();            // replay every saved solution: [] is right
await s.record();                    // in a level you have drawn pieces in: save them as its solution
await s.show('bank-shot', { go: true }); // watch a level's solution in the game (a locked level opens as a shared one)
```

It plays every tool placed before Go, through the same pointer handlers as the mouse (`playPointer` in
`js/input/pointer.js`), so it follows every rule the player does. A level's solution is
`levels/solutions/<id>.json`, one action per line. A pulley wheel is recorded as a click (`{ tool: 'pulley', args:
[x, y] }`) and a rope as the path the drag kept (its last point given twice, so it is played back exactly), both at
full precision, so a replay makes the same wheel and the same rope to the last bit. A laser shot before Go (it fires
on release) is recorded as its two ends, `{ tool: 'laser', args: [x1, y1, x2, y2] }`. `harness.js` runs a level fast and the same every time, and
`await h.speedTable()` times every level (`dev/lab/levelai-speed.json`).

New levels: `(await import('/js/dev/levelai/generate.js')).start({ count: 10 })` makes candidates in the
background (`from: 'template'`, `'mutate'` or `'mix'`), then `/dev/levelai.html` lists them to play, see
the solution of, rate and accept.

## My Levels and sharing

My Levels (on the main menu, or the folder button in the editor) lists your levels with a preview, newest change
first. Each one can be played (your best stars and score are kept until the level changes), edited, shared,
duplicated, downloaded as a `.gravity-level.json` file or deleted. Import adds a level file someone sent you.

Share copies a link with the whole level packed into it (`#level=`, the level's JSON deflated and written in
base64url, usually well under a few kilobytes). It asks first if that version was never solved in a play-test.
Opening a link shows the level's card: play it straight away, or save it to My Levels to keep and edit it.
Levels from links and files are checked on the way in: their settings are brought within the editor's limits.
