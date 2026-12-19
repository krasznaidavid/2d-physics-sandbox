# Level elements: spring pads, conveyors, sticky patches, cannons and switches

A plan, 2026-12-19. New pieces for building levels: things that throw, carry, hold and react. The user picked
"batch 1 plus switches" from a longer list of ideas (laser emitter with mirrors, moving platforms, saw blades,
pistons, gravity zones and breakable targets are for later: "Later" at the end).

**Where it stands:** stages 0, 1 and 2 are built (2026-12-19): the shared plumbing and the lab (`js/dev/gadgetlab.js`),
the spring pad and the bumper, and the conveyor. Their results are under "Stage 0 results", "Stage 1 results" and "Stage 2
results". Stages 3 and 4 are next, in either order.

## What is in it

| Element | What it does | Built on |
|---|---|---|
| **Spring pad** | Throws whatever lands on it along its own "up", always to the same height | `onImpact` (physics/contacts.js) |
| **Bumper** | A round post that kicks things away from its middle, like a pinball bumper | `onImpact` |
| **Conveyor** | A belt that carries what lies on it, either way, at a set speed | Box2D's surface speed (`tangentSpeed`) |
| **Sticky patch: glue** | What touches it sticks, and tears free when pulled harder than its hold | runtime pin joints, as the welder makes |
| **Sticky patch: tar** | Drags and slows what moves through or across it; holds nothing | a force against the motion, as fans push |
| **Cannon** | A barrel that fires shots, or throws what rolls into its breech (the golden ball too) | drops and bodies made `derived`, as dispensers do |
| **Pressure plate** | On while something heavy enough rests on it | contacts |
| **Button** | Flips on (or toggles) when something hits it hard enough | `onImpact` |
| **Gate** | A bar that is solid while closed and lets things through while open | a body that turns into a sensor |

Switches drive **targets**: the gate, the cannon (fires), the conveyor (runs, or turns round), and the toys that
exist already: fan, dispenser, magnet, lamp.

## What must stay true

- **A world without the new elements plays exactly as today.** `holelab` `check()` and `checkLevels()`, `firelab`
  `check()`, `eleclab` `check()`, `checkSolutions()` and `mattercheck` `check()` stay `[]`, with no baseline retaken.
  The new elements get scenes and a baseline of their own (`js/dev/gadgetlab.js`, `dev/lab/gadgetbaseline.json`).
- **Only what is there costs anything.** A world with none pays one test a step: the pass over the elements runs
  only when the world holds one (a list kept as bodies come and go, like `worldGenerators()`), never a scan of
  every body every step. The phone runs script without its optimising compilers.
- **It repeats.** The same scene stepped twice gives the same result on every device. Timers count steps, not
  milliseconds; any scatter draws from `physicsRandom`, and only while such an element exists (as dispensers do).
- **Its state is declared in `js/matter/state.js`,** so Rewind, saves and Retry carry it and `rewindlab` comes out
  clean on the new scenes.
- **No test of a kind by its name.** `python dev/namechecks.py` must not rise.

## How each element is made (shared)

Every element is a body whose `customMeta.gadget` is `{ kind, ...its settings and state }` (built in stage 0): one key
for all of them, declared once in `state.js` (`load: 'carried'`), so a save, a copy and the world's list
(`worldGadgets()` in `core/engine.js`) take every kind alike. The kind's own code is a row of `KINDS` in
`js/toys/gadgets/index.js` (`sends`, `before`, `after`). Like the fan, magnet and dispenser, it is saved, copied,
undone, erased and moved like any other body. So each one needs the same list, and the dispenser plan
(`docs/dispensers.md`, stage 1) showed what is missed when it isn't done at the start:

- **Its fields** (in `customMeta.gadget`), and in `state.js` a Rewind group for state that changes in play (a cannon's
  countdown and shots left, a plate's "on"): a new `where`, `'gadget'`, as the dispenser's fields have theirs.
- **Put in the world with its `customMeta.gadget` already set:** the world's list notes a body as it comes in
  (`worldAdd`), so a body made an element after that isn't in it until it goes out and comes back.
- **Select tool:** its own panel section for its settings; material chips hidden or refused (a material would turn
  a conveyor into burning wood while it still draws as a conveyor).
- **Mirror:** a thing that points along its x axis mirrors to `π − a`, not `−a` (the fan's and dispenser's bug).
- **Scale:** drawing and every offset (muzzle, nozzle, plate's top) scale with `meta.<kind>.size`, as the fan's does.
- **Kaleidoscope copies,** **level editor** (placed with the sandbox tool, kept in the level file, a level's own
  piece the player can't erase), **share codes**.
- **What happens to it:** blasts, the laser, drill, hammer, acid, lava, fire, black holes, electricity. The default
  is the fan's: workable by nothing that cuts, not eaten by acid or lava. Each element below says where it differs.
- **Its own drawing** in `render/workshop.js` (canvas) and, for any body drawn by WebGL, kept out of
  `bodies-gl.js`'s kept picture where it moves (the belt's treads, the plate going down) the way a dispenser's tank is.
- **A sound,** through `audio/audio.js`, only with sound on.

New toolbar buttons go in **Machines** (cannon, conveyor, spring pad, bumper) and a new group **Switches**
(plate, button, gate); the sticky patch goes in **Build**, drawn as a stroke like a wall.

## The elements

### 1. Spring pad and bumper

**Spring pad.** A fixed plate, drawn as a pad on a coiled spring, pointing along its own up (it can be turned to
throw sideways). When something lands on it (`onImpact`, the thing on the pad's face), the pad sets that thing's
speed along its up to the launch speed and leaves the speed across it alone, so a ball rolling over it goes up and
on. The pad squashes and springs back (drawing only).

- **Set by height, not speed:** its panel says "throws to 300 px" and works out the speed from gravity
  (`v = √(2 g h)`), so a designer can place a ledge where the ball will land. With gravity off or flipped, it
  throws at the speed that height would need under normal gravity.
- A thing heavier than a limit (a car, a stone block of 200 × 200) is thrown lower, by its mass, so a pad can't throw
  a building. Jellies are thrown by each bead the pad touches; drops are thrown too (a fountain).
- **Loose pads:** a pad on a body (a car's roof) is pushed back as hard as it throws.

**Bumper.** A fixed round post. Whatever hits it leaves at a set speed away from its middle, at least as fast as
it came in. It lights and dings. This is restitution above 1 done by hand: a set speed out, rather than the
engine's restitution, whose bounce depends on how fast and at what angle a thing comes in.

Size: small. Both are one handler on `onImpact` and a drawing.

### 2. Conveyor

A fixed rounded bar whose top and bottom carry what lies on them along it, at a set speed (both faces at once
move the way a belt round two rollers does: the top one way, the bottom the other). Its panel sets the speed
and direction; drawn as a belt with treads that move at its speed, and arrows on its rollers.

- **The physics is the engine's:** Box2D's surface material has a `tangentSpeed`, which the contact solver uses as
  the surface's own speed along itself, so friction carries things along and a light box slides while a heavy one
  is carried. Built in stage 0: `Body.setSurfaceSpeed(body, pxPerStep)`, kept as `body.surfaceSpeed` and given to
  each of its shapes (and again when it is built anew). It runs **round the outline, clockwise on screen** for a
  positive speed, like a wheel: a flat belt's top carries things right and its underside left, whatever shape lies on
  it (Box2D's own sign is the other way: `box2d/body.js` turns it round).
- **Drops and sand** are the liquid solver's, not Box2D's: they need their own push along a conveyor's face in
  `drops/particles.js` where a drop touches one (a sand belt into a furnace is half of why to build this).
- **Jellies** ride on their beads with no extra work; **cars** drive on it and are carried too.
- **A target:** a switch runs it, stops it, or turns it round (the panel picks which).
- Loose conveyors aren't offered: a belt on a moving body pushes on its own body in ways nobody would expect.
- Metal conveyor? No: it doesn't conduct and doesn't heat (like a fan). Fire and acid leave it alone.

Size: small to medium (the drops are most of it).

### 3. Sticky patches: glue and tar

Drawn with a brush as a stroke (like a wall or spikes), fixed, on its own or across something fixed. Two kinds,
picked in the panel; each has its look (glue: glossy pale yellow with drips; tar: black with a sheen).

**Glue.** What touches it sticks where it touched: a pin between the thing and the patch at the first contact point,
made when it touches and broken when it pulls harder than the patch's **hold** (the panel: 1 to 200, like a
breakable rope's load). A thing stuck by two pins can't turn. A stuck thing that is pulled off leaves the glue
where it was; the same spot sticks again after a moment.

- **What sticks:** any loose body, a jelly's beads, a car's wheels, the golden ball (which makes glue a hazard or a
  tool, the designer's choice: "Holds the ball" is a switch on the patch, on to start). Drops don't stick: water
  over glue just runs off (maybe later: sand sticks and builds up).
- **The pins are made in play,** so Rewind must keep them: a group `glue` holding each pin made in play (the two
  bodies, the points, whether it has broken), so a rewind takes away pins made after the moment and brings back
  ones that tore since. This is the one new kind of Rewind state here; it is why glue comes after tar.
- A pin made by glue is a joint the eraser doesn't take (the player erases the patch), and a blast tears it like a rod.
- Acid eats glue as it eats wood; fire burns it (glue is a fuel: a patch on fire lets go).

**Tar.** A drag on what touches it, against its motion: about half its speed lost a second on a flat patch, so a ball
rolling in crawls out and a ball falling in stops dead. Nothing is held; a slope still rolls things off slowly.
Drops through a tar patch slow as in oil. Tar burns (the tar drops' fire, `physics/fuels.js`).

Size: tar small, glue medium.

### 4. Cannon

A barrel on a base, pointing along its x axis, fixed (a loose one kicks back on each shot: on a car, a cart that
rolls back as it fires). Its panel sets:

- **What it fires:** a ball of a chosen material (iron to start; wood, stone, rubber, glass), a TNT shell (a lit fuse,
  bursts on its first hard hit through `physics/blast.js`), or a burst of a liquid (water, lava, acid, sand: drops
  like a dispenser's jet, all at once).
- **Power:** the muzzle speed, with the dotted arc the dispenser already draws while placing it (and in the level
  editor while it is selected), so the designer sees where the shot lands.
- **When it fires:** on a **timer** (every 0.5 to 10 s, the first shot after a set delay), on a **signal** (a switch),
  or **breech**: what rolls into its open back end is held a moment (0.4 s), then thrown out of the muzzle at the
  cannon's power. Breech is the golden ball's cannon. A breech cannon can also wait for a signal before it throws.
- **How many shots:** 1 to 20, or unlimited for a timer.

Shots are bodies (and drops) marked `derived`: Retry clears them, Rewind takes them back as it does a dispenser's
drops, and they count against the same 5,000 drop limit. At most 30 cannon shots are in the world at once: past
that, the oldest one that has stopped goes. The cannon's countdown and its shots left are Rewind state (a group
`cannon`, as `dispenser`), and its save keeps it full (`saveAs`, as a dispenser's tank).

Effects: a muzzle flash, a puff of smoke into the gas grid (`physics/gas.js`), the barrel kicks back and returns
(drawing only), a boom. Metal barrel? Its material is metal in look only: it doesn't conduct and doesn't heat.
Blasts knock a loose cannon; the laser and drill leave it whole.

Size: medium.

### 5. Switches and the gate

**Channels, not wires.** A switch sends on a **channel**, one of six colours; a target listens to a channel. The
designer sets both in the Select panel (a row of six colour chips), and each shows its colour as a small light, lit
while the channel is on. A channel is on while any switch on it is on. This needs no new editor tool, no lines
across the level and no new save format (a number on each element), and a player sees at a glance which plate opens
which gate. Electricity stays separate: a battery and a lamp don't send on channels, though a lamp and a magnet can
listen to one (later: a switch that closes a circuit).

**Pressure plate.** A low fixed plate on a frame. It is on while the push on its top is at least its **load**
(the panel: from a feather to a heavy stone, with "the ball is enough" marked). The push is read from the contacts
on it (`weightOn(plate)`, physics/contacts.js: Box2D's total normal impulses, as a mass), so a stack of boxes counts
its whole weight and a ball bouncing on it counts only while it touches. Stage 0 measured it exact and steady on a
resting stack (below), so the load needs no other way of counting. The plate sinks a few px when pressed (drawing
only).
**Latch** (a switch on the panel): once on, it stays on.

**Button.** A small fixed button on a wall or floor. A hit faster than a set speed flips it: on and stays on
(the default), or toggles each hit, or on for a set time (1 to 10 s, a timer bar drawn round it).

**Gate.** A fixed bar (any length and thickness, dragged out like a wall). While closed it is solid; while open it
turns into a sensor and draws as a faint outline with its channel light lit, so things pass through. The panel
picks whether it opens on the channel or closes on it. If it closes on something inside it, it stays open until
the space is clear, so it never closes on top of a body (the same overlap test a drawing uses).
A gate that slides into its frame and pushes what is in its way is nicer but needs bodies the engine moves
(kinematic bodies, which the game doesn't have yet): "Later".

**What listens:** gate (opens or closes), cannon (fires once on each switch-on, or breech waits for it), conveyor
(runs, stops or reverses), fan (blows while on), dispenser (pours while on), magnet and lamp (on while on). For the
toys that exist, listening is one line in their step: skip unless their channel is on, when they have one.

**In a level:** switches that must all be on before the goal counts would be another goal, like chimes; not in this
plan (a gate in front of the goal does the same job).

Size: medium.

## Stages

### Stage 0: the shared plumbing and the lab. Small to medium.

- The list of elements in the world (kept as bodies come and go), and the one call a step in `loop.js` that does
  nothing when it is empty.
- `tangentSpeed` through `box2d/body.js` (with a check that every other shape's stays 0).
- The channels: a channel's state worked out once a step from its switches, before the targets read it.
- `js/dev/gadgetlab.js`: scenes in the fire lab's harness (as `eleclab` does), a fingerprint, `check()` against
  `dev/lab/gadgetbaseline.json`, and the measurement of plate impulses on resting stacks.
- **Gate:** every existing check `[]` with nothing new in the world.

### Stage 0 results (2026-12-19)

Built:
- `core/engine.js`: `worldGadgets()`, the bodies with `customMeta.gadget` in the world, kept by `worldAdd`,
  `worldRemove` and `worldClear` as the batteries are.
- `js/toys/gadgets/index.js`: `KINDS` (empty: the stages fill it), `gadgetsBeforeStep()` (after the dispensers, before
  the engine steps: the channels, then each kind's `before`) and `gadgetsAfterStep()` (after the drops' step: each
  kind's `after`). With no element in the world each is one test.
- `js/toys/gadgets/channels.js`: six channels and their colours, `channelOn(n)`, worked out each step from the
  switches (kinds with `sends`), never kept.
- `Body.setSurfaceSpeed` (`box2d/compat.js`, `box2d/body.js` `passOnSurfaceSpeed`): a body's surface speed, written
  into the shape definition only when it differs, so every other shape keeps 0.
- `weightOn(body)` (`physics/contacts.js`, from `pushOnBody` in `box2d/contacts.js`).
- `js/dev/gadgetlab.js`: scenes `gadget-belt`, `gadget-belt-under`, `gadget-plate`; `plumbing()`, `surface()`,
  `plates()`; its baseline `dev/lab/gadgetbaseline.json`. `firelab.watched()` added for it.

Measured:
- **Belt direction.** Box2D's tangent speed carries things round the shape's outline, anticlockwise on screen for a
  positive speed, the same for a box, a ball and a triangle and on both faces. The game turns it round (clockwise, as
  above). On a belt of 1 px a step a box and a triangle go 0.92 to 1.0, a ball 0.66 to 0.82 (it rolls).
- **Plate load.** `totalNormalImpulse` over the plate's contacts, as a mass, read 1.000 of the weight resting on it,
  steady to three places: a stack of five 30 px wooden blocks and a 40 px metal block (14.13), and with a wooden ball
  come to rest on it too (14.74). A ball landing reads up to 3 times its share for a step or two. `normalImpulse`
  (the last of the step's four substeps) read 0.25 throughout. No hysteresis is needed for a resting load.

Checks: `plumbing()` `{ wrong: [] }`; `gadgetlab` `check()` `[]` twice over; `mattercheck` `check()`, `holelab`
`check()` and `checkLevels()`, `firelab` `check()`, `eleclab` `check()` and `checkSolutions()` all `[]`. `rewindlab`
`check(gadgetlab.names())`: nothing unexplained; the only fields not restored are the corner caches and
`state.stepCounter`, as in the existing scenes (`elec-short-thin`, `pile-lava` the same day), and the belt scenes part by
2.5 to 3.4 px after a restore where `pile-lava` parts by 50 (Box2D's own state, which a snapshot doesn't hold).

### Stage 1: spring pad and bumper. Small.

Built, drawn, panels, saved, editor, Rewind. Scenes: a ball onto a pad at three heights lands at the same place
each run; a pad turned 45°; a stack onto a pad; a bumper pinball row.

### Stage 1 results (2026-12-19)

Built:
- `js/toys/gadgets/pads.js`: `makeSpringPad`, `makeBumper`, their settings (`PAD_SETTINGS`), and the throwing: the
  impacts with a pad or a bumper are noted as the step reports them (`noteHit`, registered by `initGadgets()` from
  `main.js`, a test of the world's list first) and acted on in `gadgetsAfterStep` (`throwHits`). A pad's throw is
  `launchSpeed(height, gravity, air)`: the speed that rises exactly `height` stepped as Box2D steps it (four
  substeps, gravity then the air's share each), found by halving. No state: nothing for Rewind, saves or Retry.
  Both are acid-proof, bounce 0, left alone by blasts and the cutting tools.
- `js/render/gadgets.js`: their looks on the canvas (a pad's plate squashes and springs back when it throws, a
  bumper flashes); `bodies-gl.js` leaves every element out of its kept pictures.
- `js/ui/gadget-panel.js`: sliders from a kind's settings, for the tools' panels (`springpadControls`,
  `bumperControls`, bound to `state.springHeight`, `springFixed`, `bumperKick`) and the Select panel (a section for
  the elements selected when they are all of one kind; one undo step a change, through `TOY_KEYS`).
- Tools `springpad` and `bumper` in Machines; in `PLAYER_TOOLS`, the editor's tool list, `LEVEL_TOOL_DEFAULTS`, and the
  solutions' actions (`springpad`: the fan family, `bumper`: a point). A level can't yet set a pad's height for its
  player (no `TOOL_SETTINGS` key): stage 6.

Measured (`gadgetlab` `apex()`): golden balls on pads set to 150, 300 and 500 rose 150, 300 and 500 px (0.999); a wooden
box (mass 0.8), a stone block (18.7, under the limit of 40 past which things are thrown lower) and a rubber ball on pads
set to 300 rose 301.
A first model that took the step as one piece fell 2% short. A ball dropped straight onto a pad turned 45° leaves at
57°, not 45°: the pad keeps the speed across its face, and a fall onto a slanted face has some. Ten golden balls down a
ramp into five bumpers: nine kicks, nothing lost or stuck.

By hand (sandbox, 2026-12-19): both tools from the Machines group, a pad aimed by a drag, things thrown and kicked as
above, a pad selected shows its Throws to slider, a change to it lands on the pad and Ctrl+Z takes it back; a scene
with pads saved and loaded (autosave) keeps them.

Checks: `gadgetlab` `check()` (new baseline with the pad scenes), `mattercheck`, `holelab` `check()` and
`checkLevels()`, `firelab`, `eleclab`, `checkSolutions()`: all `[]`; `rewindlab` on the gadget scenes: nothing
unexplained.

### Stage 2: conveyor. Small to medium.

Boxes, a car, a jelly, sand and water on belts both ways; a belt into a belt. Speed: the Benchmarks' scenes with
five belts carrying sand.

### Stage 2 results (2026-12-19)

Built:
- `js/toys/gadgets/conveyor.js`: `makeConveyor(a, b, speed)` lays a fixed bar 20 px thick from a to b (40 px at least),
  friction 0.9, acid-proof. Its `before` (`keepSpeed`) sets the body's surface speed from `gadget.speed` whenever they
  differ, so a load, an undo or the Select panel's change needs nothing else; Box2D carries the bodies by friction. Its
  `after` (`carryDrops`) nudges the drops and grains touching its top or underside a quarter of the way to its speed
  along it each step (`someParticleTouching`), as the liquid solver doesn't see a surface speed.
- The Conveyor tool (Machines, drag like a wall), its panel (Speed, −4 to 4 px a step, 1.5 to start, shown in px a
  second with an arrow), the Select panel's slider, the editor's tool list, `LEVEL_TOOL_DEFAULTS`, the solutions'
  actions (`conveyor`: two ends). Drawn as a belt round two rollers, its treads and rollers moving at its speed and
  yellow chevrons along it the way its top carries.

Measured (`gadgetlab` `conveyors()`, mean speed over steps 60 to 120 against the belt's 1.5 px a step): a wooden box and a
stone block 1.500, a rubber ball 1.413 (it rolls), a box on a belt sloping up 10° at 2 rides at 1.967; water 1.29 and
sand carried off the end. By hand: a belt laid with the tool carries a box off its end, the Select panel's slider turned
to −3 carries boxes the other way.

Not done of what this stage listed: a car and a jelly on a belt, a belt into a belt, and the speed of five belts with
sand in the Benchmarks (`carryDrops` reads the step's drop touches once a belt).

Checks: `gadgetlab` `check()` (the old six scenes unchanged; baseline retaken with `gadget-conveyor`, seven scenes, and
repeated), `plumbing()`, `mattercheck`, `holelab` `check()` and `checkLevels()`, `firelab`, `eleclab`,
`checkSolutions()`: all `[]`; `rewindlab` on `gadget-conveyor`: nothing unexplained.

### Stage 3: sticky patches. Medium.

Tar first, then glue with its Rewind group. Scenes: a ball rolled into tar, a stack dropped on glue, a weight pulling
a box off glue (tears at its hold), glue on fire. `rewindlab` over them.

### Stage 4: cannon. Medium.

Timer, breech and each kind of shot; the arc preview; recoil on a loose one. Scenes: a timer cannon at a wall of
crates, the golden ball through a breech cannon into a cup, a TNT shell into a tower.

### Stage 5: switches, channels and the gate. Medium.

Plate, button, gate, and listening added to cannon, conveyor, fan, dispenser, magnet and lamp. Scenes: a ball
on a plate opens a gate; a box knocked off a plate closes it again; a button fires a cannon that hits a button.

### Stage 6: the levels. Medium.

Five or six campaign levels built in the editor, one or two per element, the switches in the later ones, each with a
solution in `levels/solutions/` so `checkSolutions()` replays it; the level AI (`docs/level-ai.md`) learns the new
elements as things in the world (it needs nothing to *place* them unless players may). Published when checked.

Order: 0, then 1 to 4 in any order (each stands alone), then 5 (it needs the targets), then 6. Stages 1 to 4 touch
separate files apart from the shared lists, so two of them can be built at once in separate sessions.

## Checks, in one place

- `holelab` `check()` and `checkLevels()`, `firelab` `check()`, `eleclab` `check()`, `checkSolutions()`,
  `mattercheck` `check()`: all `[]`, nothing retaken.
- `gadgetlab` `check()` `[]` against its own baseline once taken; `rewindlab` `check(gadgetlab.names())` clean.
- `drawlab` `checks()` all `[]`, and `pair()` for a scene with every element (canvas against WebGL).
- `python dev/namechecks.py`: not higher than before.
- By hand (the UI only): placing, the Select panel, mirror, scale, kaleidoscope, eraser, undo, a share link, touch.

## Risks

- **Glue's runtime joints and Rewind.** The game has never rewound joints made in play (a snapped rod doesn't come
  back). The `glue` group is new work; if it proves too much, glue can hold by a force toward the patch instead of a
  pin, which is plain body state.
- **Plate impulses.** Measured steady on a resting stack (stage 0). A plate pressed by a bouncing ball flickers by
  design; a load close to the plate's own setting may still want a little hysteresis, to be seen in stage 5.
- **Gate turning solid over something.** Handled by refusing to close on an overlap, which means a gate can be held
  open by a thing left in it. That is a puzzle, not a bug, but the toast should say why.
- **Belt and drops.** The particle coupling is the part most likely to cost speed: measured in stage 2.

## Later (not in this plan)

Laser emitter with mirrors and a light receiver (a switch); sliding gates, moving platforms, lifts and pistons
(kinematic bodies); saw blades; gravity zones; breakable targets as a goal; switches all on as a goal; a switch that
closes an electric circuit.

## Decisions taken (2026-12-19)

1. **Who places them:** every element is a sandbox tool too (in the toolbar, as fans and dispensers are), and the
   level editor places them with those tools. A level may allow players some of them as pieces (spring pad, bumper,
   conveyor, sticky patch); each one placed costs a piece, and the level AI (`js/dev/levelai/actions.js`) learns to
   place the ones a level allows, in stage 6.
2. **Switch wiring:** colour channels, six of them, set in the Select panel (section 5).
3. **Gate:** turns passable while open; the sliding door waits for kinematic bodies ("Later").
4. **Glue and the golden ball:** a "Holds the ball" switch on each glue patch, on to start.
