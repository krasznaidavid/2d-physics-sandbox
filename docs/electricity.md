# Electricity

Status: design, 2026-12-18; the user's answers came the same day (below), and it is being built in the stages of
"The plan". This file first gives the audit and the three models as they were offered with their costs, then what was
chosen and how it is built.

**The user's answers (2026-12-18, as chosen):**
1. Where it comes from: **battery, zap tool and generator**, all three.
2. What it does: **heat and melt** (wires glow, thin metal melts through like a fuse), **sparks ignite** (a spark across a
   gap lights wood, fuel, gunpowder, TNT and gas), **water conducts** (a pool goes live, wet wood conducts where dry
   wood doesn't), **powered things** (lamps, motors that spin, electromagnets). All four.
3. The model: **current and resistance**: current splits between paths by resistance, so thin wires heat more (model C
   below; the closed loop without sums was recommended, and this was chosen knowing it is the heaviest).
4. Where and when: **the sandbox and a few new campaign levels built around it, published when checked.**

## What it must not break

- **A world without electricity plays exactly as today.** `holelab` `check()` and `checkLevels()`, `firelab` `check()`,
  `checkSolutions()` and `mattercheck` `check()` stay `[]`, with no baseline retaken. Electricity gets scenes and a
  baseline of its own (`js/dev/eleclab.js`, `dev/lab/elecbaseline.json`).
- **Its state is declared in `js/matter/state.js`,** so Rewind, saves and Retry carry it, and `rewindlab` comes out
  clean for its scenes.
- **It repeats.** The same scene stepped twice gives the same result, on every device. It adds no draws from
  `Math.random` (finding N1: in play the simulation shares that stream with sound).
- **Only what is live costs anything.** A world with no source of electricity pays one test a tick. On the user's phone
  Chrome runs script without its optimising compilers (finding N2), so a loop over every body every step is what to
  avoid.
- **New behaviour comes in as properties,** never as a comparison with a kind's name (`python dev/namechecks.py`: 63
  must not rise).

## What the game has that electricity would touch

Audited 2026-12-18 at `0b10c80`.

### Kinds of matter, and what conducts

`conducts` (`js/matter/schema.js`) says how well a kind carries electricity, against metal's 1. It is required on every
solid, plain body and drop, so a new kind without it stops the game at start-up. Gases have none: a gas is a field on a
grid, not bodies that touch.

| Conducts | Kinds |
|---|---|
| 1 | metal |
| 0.3 | acid (an electrolyte) |
| 0.1 | lava (molten rock) |
| 0.05 | water (tap water: enough to carry a current, not to be a wire), molten glass (its ions move) |
| 0.02 | charcoal (carbon) |
| 0 | wood, paper, coal, ice, glass, rubber, stone, TNT, balloon, plain; sand, ash, slag, oil, tar, gunpowder, cinders |

- **Wet things** carry a current by their water. A body's `wet` (0 to 1) is in its state already, so a wet plank
  conducts as `0.05 x wet` with no new state. Only kinds that soak get wet (`soaks`: wood, paper, TNT).
- **What fire changes:** wood burns into charcoal embers (0.02), so a burnt wooden spacer can leave a weak path where
  there was none. Metal never burns. It softens when red-hot (`weakens`) but never melts: a wire that blows like a fuse
  is new behaviour (below).
- The names are close: heat's `conduct` (how fast heat passes) is a different property from `conducts`. Both stay.
  Electricity's is plural so that a search for one never finds the other.

### Toys and tools

| Thing | How it is kept | Its step | What electricity could do with it |
|---|---|---|---|
| Magnet (`toys/magnets.js`) | `meta.magnet = { pull, strength }`, carried on load | `applyMagnets(all)` walks every body for each magnet, before Box2D's step | An electromagnet: a magnet with `electric: true` that pulls only while powered. Its strength is read each step, so switching it costs nothing |
| Fan (`toys/fans.js`) | `meta.fan = { power, size }` | `applyFans(all)`, the same | A powered fan |
| Pin joint motor (`tools/joints.js`, `physics/motors.js`) | `jointType: 'pin'`, `motorEnabled`, `motorSpeed` on the joint | `stepMotorsThrustersAndBreakables` walks every joint each step | A motor that turns only while powered |
| Car (`tools/car.js`) | axle pins with `drive` and `motorSpeed`; a headlight look (`carLook.light`, `flashHeadlights`) | `stepCars` | The headlight is the lamp's precedent in the drawing |
| Thruster | `state.thrusters`, `autoFire` | `mechanisms.js` | A powered thruster (later) |
| Note block (`toys/notes.js`) | a fixed stroke, `meta.note` | `ringNoteBlock` on impact, at most every 70 ms by the wall clock | A bell that rings while powered (later; the wall clock decides the rate, so it would only be sound) |
| Black hole (`toys/wells.js`, `toys/holes/`) | `state.attractors`, not bodies | | Nothing |
| Balloon | the `balloon` kind (0) | `applyBalloonLift` | Nothing (rubber insulates) |
| Rope (chain tool) | beads with `isChainNode`, no material | | Today its beads are plain, so a rope never conducts. A metal chain would be a choice for later |
| Pulley rope (`tools/pulley.js`, `physics/rope-cable.js`) | a joint, `jointType: 'pulley'`; `ropeKind: 'metal'` makes it a cable | heated and cooled in the electricity pass | A cable is a wire between its two tied bodies; plain and wooden ropes never conduct (2026-12-19) |
| Weld, pin, rod, spring | joints; **joined bodies never collide** (`linkCollisionGroups`) | | A circuit must follow joints as well as contacts, or a welded wire is cut where it is welded |
| Laser (`tools/laser.js`) | | `fireLaser` on release: cuts, snaps joints, heats the cut edges | Cutting a wire opens a circuit (nothing to add) |
| Blowtorch (`tools/blowtorch.js`) | `state.torchAt` | `torchStep`, every second step | Nothing (there is no lighter tool) |
| Hammer, drill | | on a click | Nothing |
| TNT | the `tnt` kind | its fuse lights at its lighting heat (`materials.js`); `lightFuseOf`, `detonate` exported | A hot wire lights it through heat, with no new code |
| Bomb, blasts | `startBlast` (`blast.js`) | | Nothing (a blast may break a circuit) |
| Dispenser | `meta.dispenser` | `applyDispensers` | A dispenser of water or acid can feed a circuit |

Adding a tool is the same six places every toy uses: a button in `index.html` (with an options panel like the
magnet's), its binding (`ui/bindings.js`), `TOOL_META` and `selectTool` (`ui/tools.js`), a branch in `pointerDown`
(`input/pointer.js`), its defaults in `core/state.js` and `LEVEL_TOOL_DEFAULTS` (`challenges/challenge.js`), and
`PLAYER_TOOLS` (`editor/level.js`).

### Heat, fire, gas

- **Heat a spot:** `addHeatAt(b, x, y, dMean, limit)` (`physics/grid.js`) puts heat into the cells there, or into the
  whole body if it holds no cells. Everything after that is the material's own doing: metal glows and softens, wood and
  paper char and catch, TNT's fuse lights, ice melts, a balloon pops, gunpowder lights.
- **Sparks:** `sparkBurst(x, y, count)` and the internal `make(x, y, vx, vy, heat, glows)` (`physics/sparks.js`). A spark
  that lands on paper, gunpowder or oil lights it (`sparkLands`, `sparkOnDrop`). Sparks draw from `physicsRandom` and
  are capped by `BUDGETS.sparks` (64).
- **Hydrogen** pops next to anything at heat 0.5 or more, burning, or lava (`gas.js`). A hot wire lights it. There is no
  "light the gas here" function; a spark is enough.
- **Lighting is not instant:** a thing has to stay above its lighting point for a while (`cook`). A wire that heats
  for a second lights paper and gunpowder at once and a log slowly, as fire does now.

### Contacts and identity

- `eachContact(fn(a, b, contact))` gives every touching pair of whole bodies in the engine's order, the same on every
  run. `contact.point` and `contact.depth` each cost a read from Box2D's heap, so electricity reads them only where it
  must (which end of a battery).
- The pair pass (`touchPair`, every materials tick), `soakStep`, `crushCrumbs` and `stepCars` each walk the contacts
  already.
- **Two fixed bodies never touch in Box2D.** The materials step finds the fixed pairs close enough to pass heat itself,
  every 15 ticks (`findStaticLinks`). A fixed battery against a fixed wire needs the same list.
- Joints: `Composite.allConstraints(world)` gives `bodyA` and `bodyB` (one can be null: the world).
- Bodies are kept by object in Rewind, by their index in a save, and by `body.id` in Retry's `initialSnapshots`.

### Levels, the editor and the level AI

- A level is a scene (format v4, `editor/level.js`) plus `level: { tools, toolSettings, pieces, par, goal, ... }`.
  Everything in its scene is the level's own (`levelLocked`). `tools` lists what the player may use.
- Goals (`checkChallengeGoal`): the golden ball in the goal, every chime rung, feeding rules. "Light every lamp" would
  be a new goal of the same shape as chimes.
- The level editor builds with the player's own tools, so anything a tool makes is saved in the scene with nothing
  new.
- The level AI waits until `reactionsRunning()` and `blastsRunning()` are false and big loose bodies are still
  (`levelai/harness.js`). Today `reactionsRunning()` is fires, lit fuses and melting ice. A wire still heating must count
  there too, or the AI ends a run before a fuse blows. A lamp that is lit and stays lit changes nothing, so it need
  not count.
- The level AI's actions (`challenges/solutions.js` `FAMILY`): walls, notes, joints, shapes, paths (freehand, fluid,
  spray, chain, jelly), points (black hole, magnet, bomb), angled (fan, dispenser) and portals. A battery and a lamp
  would be points.

### Sound

- `audio/audio.js`: chimes, collisions, booms, hiss, rumble, pops (`playBurst`), the holes' drone and acid's hiss
  (`setHoleDrone`, `setEtchHiss`: continuous voices that glide and fade).
- **Every noise sound draws from `Math.random`** through Tone (finding N1), and noises are rationed by the wall clock.
  So electricity's sounds are made from oscillators (a hum is a tone at 100 Hz with its overtones, a zap a short
  chirp), which draw nothing, or from a noise buffer of its own with its own random numbers, as `fire-sound.js` does.

### Drawing

- The laser's beam, sparks and the torch's flame are drawn on the canvas with `'lighter'` (light that adds), next to
  `drawLaser()` in `loop.js`. Arcs belong there.
- Bodies are drawn from kept pictures by WebGL (`render/bodies-gl.js`). A body that is hot already gets its glow laid
  over its picture by the shader (`changingLook`), so **a wire heated by a current glows with no new drawing code.** A
  look that changes from frame to frame and is not heat must be sent to the canvas in `lookOf`, or added to
  `changingLook` as another colour.
- Low graphics (`lowGraphics()`) removes trails, the liquid surface, the metal halo, char looks and the shimmer, and draws
  fewer particles.
- Drawing must not write state the simulation reads.

### Saves, Rewind, Retry, random numbers

- A toy's settings are a `customMeta` key with `load: 'carried'` in `state.js` (`magnet`, `fan`, `dispenser`, `note`).
- Rewind keeps the material group's numbers (`material` group, only rows that hold something), the moving numbers and
  the bodies that come and go. Retry runs the material reset and brings back the level's bodies.
- `physicsRandom()` is the simulation's stream (seeded by the labs, `Math.random` in play). Electricity uses it only
  through sparks, as fire does.

## The model: three options

Measured on this PC (the app's Browser pane, hidden) with `js/dev/eleclab.js`. Each pass runs after the game's own
step, every materials tick (every second step), and changes nothing. ms are per tick, the mean of 100 ticks, each pass
run 40 times a tick. "Changes": how many ticks the set of conducting pairs differed from the tick before.

| Scene | Bodies | Conducting pairs | A step | Walk and groups | Split by resistance (iterations) | Changes |
|---|---|---|---|---|---|---|
| `elec-cold`: 600 plain shapes, nothing conducts | 603 | 0 | 0.84 | **0.049** (the contact walk alone) | | |
| `elec-metal-pile`: 600 small metal pieces, settled | 603 | 1,395 | 1.0 | 0.095 | 1.38 (171) | 0 of 99 |
| the same, falling (from 1 s) | 603 | 1,394 | 1.17 | 0.12 | 1.40 (172 to 175) | 43 of 99 |
| `elec-metal-pile-big`: 1,200 metal pieces | 1,203 | 2,967 | 2.53 | 0.22 | 3.66 (220) | 0 of 99 |
| `elec-mixed-pile`: 900 of metal, wood and stone | 903 | 220 | 1.54 | 0.11 | | 0 of 99 (falling: 33) |
| `elec-water`: 1,000 water drops in a tub | 1,006 | 2,711 | 1.23 | 0.17 | | 0 of 99 |
| Joints (Ropes' 1,145, both ends tested) | 1,149 | | | 0.018 | | |

- **The walk over the contacts is most of a pass,** and it costs 0.05 ms a tick even where nothing conducts. So the pass
  must not run at all in a world without a source: one test a tick (a count of batteries kept by `worldAdd` and
  `worldRemove`, the only ways in and out of the world).
- **Joining the pairs into groups (union-find) is cheap:** 0.05 to 0.17 ms a tick beyond the walk, for 600 to 1,200
  conductors all touching.
- **Splitting the current by resistance costs 15 times as much,** 1.4 to 3.7 ms a tick, solved to a residual of 1e-9 by
  conjugate gradients. It is affordable only when solved again just where the graph changed: never in a pile that has
  settled, nearly every other tick in one that is falling.
- **It repeats:** the groups and the current came out the same to the bit for one world passed twice
  (`repeats()`). Everything is float64 arithmetic in a fixed order (the engine's contact order, the lower root winning
  in union-find), which JavaScript does the same on every device: no `Math.sin`, no fused multiply-add, no random
  numbers.
- **On the phone (not measured: reasoned).** The game's script ran 7 to 10 times slower there than on this PC at the
  phone baseline, and plain loops of stores into typed arrays up to 150 times slower (N2). So a live pile of 600
  conductors would cost about 1 to 2 ms a tick for its groups, 14 ms or more for a split by resistance. The groups are
  affordable while a circuit is live. A split solved every tick is not.

### A. Live on touch

A source makes everything that conducts and touches it, directly or through other conductors, live. Live things do
what live things do: a lamp lights, a motor turns, an electromagnet pulls.

- **What the player sees:** touch a battery with a metal stroke and the stroke is live; anything metal touching it is
  live too. A lamp lights when it touches anything live.
- **Puzzles:** bring power across a gap with a bridge of metal, a falling piece, a pool of water; keep insulators
  between things. There is no loop and no short circuit, so nothing heats: a wire is either live or not.
- **Cost:** one walk and union-find a tick while a source exists (the table's "Walk and groups").
- **Same on every run:** yes.
- It needs a battery with one pole, which isn't what a battery is. It fits the zap tool better (below).

### B. A closed loop between two poles, no resistance maths (recommended)

A battery has a + end and a − end. Current flows when conductors join the two ends outside the battery. Each touching
pair is "joined" or not; no numbers are solved.

- **A loop through a device** (a lamp, a motor, an electromagnet) powers that device. A device has two ends like the
  battery, and it is powered when its two ends are joined to the battery's two ends.
- **A loop with no device in it is a short circuit.** Every conductor on it heats, thin metal fastest. A thin metal
  stroke heats to glowing in a second and blows like a fuse (it melts through and the loop opens). Paper, gunpowder,
  TNT and gas next to a hot wire light by the heat rules they have today.
- **The loop carries what its weakest part carries.** The strength of a loop is the least `conducts` along its best
  path (the most it can carry). That is a union-find that joins the pairs strongest first and notes the strength at
  which the poles first meet. Conductances come in a handful of values (1, 0.3, 0.1, 0.05, 0.02, and wetness), so this is
  a few union-finds at most, not a sort. A loop through water glows a lamp dimly and heats almost nothing; a loop
  through acid does more; a bare metal loop is the full strength.
- **What the player sees:** a battery, wires, a lamp that lights when the loop is closed and goes out when a ball
  knocks a wire away; a bare loop that glows red and snaps; a spark where a live loop breaks.
- **Puzzles:** close the loop to light a lamp or start a motor; a ball that rolls onto two contacts is a switch, which
  suits a physics sandbox; a fuse that blows and drops what it held; a short that lights a fuse to TNT; water as a
  weak conductor; keeping a wire from being shorted.
- **Cost:** two union-finds a tick while a battery exists: one over all conductors (is the loop closed, and through
  what) and one with the devices left out (is there a short). With the weakest part, a few more over the same pairs. On
  this PC that is about 0.1 to 0.4 ms a tick in a live pile of 600 to 1,200 conductors, nothing without a battery.
- **Same on every run:** yes, as above.
- **Not exact:** a metal piece that only touches the loop at one end (a dead end) is in the loop's group and heats as
  if current went through it. Finding only the conductors on a path from + to − (the blocks between the poles, Tarjan's
  biconnected components) is a later refinement, about two or three times the cost of a union-find.

### C. Current split by resistance

Each conductor a resistance, each loop solved (Kirchhoff): current, voltage and heat (I²R) everywhere.

- **What the player sees:** two lamps in series glow dimmer than one; a thick wire stays cool where a thin one burns;
  current shares itself between paths.
- **Puzzles:** the same as B and finer ones: series and parallel, voltage across a part. Few of them read in a sandbox
  where things fall over.
- **Cost:** 15 times B's, measured: 1.4 to 3.7 ms a tick on this PC for 600 to 1,200 conductors, 14 ms or more on the
  phone. Only possible solved again on change, with the last solution reused as the start (fewer iterations), and a
  cap on the size of a group.
- **Same on every run:** yes if the solve stops after a fixed number of iterations (a tolerance on a residual stops
  after a different number of steps when the last bits differ, which they don't across devices in JavaScript, but a fixed
  count is the safer rule).

**Recommendation: B.** It gives the two behaviours that make electricity worth having in this game, powering things and
heating wires, with the puzzles of switches and fuses, at the cost of union-finds. C is a later upgrade if the user
wants series and parallel. A is a subset of B (one pole), and survives as the zap tool.

## Sources

| Source | What it is | Needs from the framework | Work |
|---|---|---|---|
| **Battery** | A toy body like the magnet: a box with a + end and a − end, a strength setting, fixed or loose. It never runs flat in the first version | `meta.battery` carried on load (`state.js`); a count kept by `worldAdd`/`worldRemove`; the tool's six places; which end a contact is on (`contact.point`, read only for the battery's contacts; for a fixed pair, the nearer end) | Small to medium: a tool and a body, as the magnet was |
| **Zap tool** (lightning) | Click: a bolt from above to the conductor or ground under the pointer. A one-off: everything joined to what it strikes takes a jolt of heat, sparks fly from its ends, fuel lights, TNT goes off | One union-find at the click; `addHeatAt`; `sparkBurst`. No state of its own, no cost between clicks | Small. It could be the whole first version if the user wants electricity without circuits |
| **Generator** | A wheel on a pin joint that makes power while it turns (a water wheel, a crank, a car's axle), as strong as it is fast | A device that is a source; its speed read from Box2D each tick; a strength that varies, which B can take as the loop's strength | Medium, after B |

## Effects

| Effect | What it does | Needs from the framework | Work |
|---|---|---|---|
| **Wires heating** | Conductors on a short circuit heat each tick by the loop's strength, thin ones fastest (by the body's thickness, `heat.js`) | `addHeatAt` over the body (or its cells). The heat is `heat`, which Rewind, glow and fire already treat. No new state | Small |
| **A fuse blowing** | A thin metal piece (up to about 6 px thick) on a live loop that reaches its `blowsAt` heat melts through: it breaks at its hottest cell with a puff and sparks, or goes if it is small | A property `blowsAt` (metal: about 1, 1,000 °C); the break through the fracture or melt code the cells already have; sparks | Medium |
| **Sparks where a loop breaks** | When a contact that carried current ends, a spark at the point of the break (a hot spark from `sparks.js`). It lights paper, gunpowder and oil where it lands | The contact's end, read from Box2D's end events while a battery exists; `sparks.js`'s `make()` (private today: exported for it) or `sparkBurst`; `physicsRandom` | Small |
| **An arc across a gap** | A live end close to another conductor at the other pole jumps the gap | A distance test between live ends and nearby conductors each tick: a new walk | Medium; later |
| **Gunpowder, TNT, gas** | Through heat and sparks, by the rules they have | Nothing new | None |
| **Water carrying current** | Water and acid join a loop at their `conducts`; wet wood by its water | Read `conducts` and `wet` | In the pass |
| **Water splitting** (electrolysis) | Where a loop runs through water or acid, hydrogen bubbles off at the poles and pops near a spark | A row in `pairs.js`-like terms (water under current) or an effect in the electricity pass; `emitGas('hydrogen')` within its cap | Medium; later |
| **Lamps** | A toy body that glows while powered, brighter with a stronger loop. It warms what it touches, as a bulb does, much less than a short | `meta.lamp` carried; a derived `power` field for the drawing; optionally a little heat | Small to medium |
| **Motors** | A pin joint with `electric: true` turns only while powered, as fast as the loop is strong | The joint as a device: its two bodies are its ends | Medium |
| **Electromagnets** | A magnet with `electric: true` pulls only while powered | The magnet's two ends as a device; its strength scaled by the loop's | Small, after lamps |
| **Sound** | A hum while a loop is closed (louder with more current), a crackle at a spark, a snap when a fuse blows | Oscillators (no `Math.random`), measured from the electricity pass a few times a second, as `fire-sound.js` is | Small |

## How it sits in the framework

- **`schema.js`:** `conducts` (built). Later, as each effect is built: `blowsAt` (heat at which a thin live piece of it
  melts through: metal). Devices and the battery are toys (`customMeta` keys), not kinds: a lamp is made of metal and
  glass but behaves as one thing.
- **`state.js`:**
  - `battery`, `lamp` (and later `electric` on magnets and joints): what the toy is, `load: 'carried'`, never reset by
    Retry, not runtime.
  - `power` (per body, a number, 0 when off): how strong the loop through it is this tick, for the drawing, the sound
    and the level AI. Rewind `material: 'number'` (kept, so a restore puts the lamp's glow back exactly; the
    material snapshot keeps a row only where it isn't 0), `save: 'runtime'`, Retry 0. Electricity's lab fingerprint
    holds it.
  - Nothing else: the heat a current makes is `heat`, a blown fuse is a body taken out (Rewind brings it back with the
    bodies), sparks in flight are not kept by Rewind today (a gap stage 2 listed) and stay so.
- **`pairs.js`:** no row in the first version. Conducting is not a rule for two kinds meeting (every pair of
  conductors conducts, by their properties), and the pair table runs one rule per contact. Electrolysis, when built,
  is the first row of a new column (what happens where two kinds meet under current).
- **`products.js`:** sparks share `BUDGETS.sparks`; hydrogen from water splitting would share the gas cap. No new
  budget in the first version.
- **The pass: `js/physics/electricity.js`, `stepElectricity()`,** called from the materials tick after the pair pass and
  the heat flows (so the heat a current adds is taken by this tick's threshold loop, which lights things), and only if
  a battery is in the world:
  1. walk the contacts and the joints, and add the fixed pairs from `findStaticLinks`'s list (kept every 15 ticks);
     keep the pairs where both conduct (`conducts`, or water's by `wet`), with their strength, and each battery's or
     device's contacts by which end they touch;
  2. union-find with the batteries and the devices as two nodes each (their ends): is each battery's + joined to its −,
     through which devices, and with the devices left out (a short)?
  3. set `power` on the bodies of each live loop's group and on its devices, heat a short's conductors, blow a fuse that
     is hot enough, and throw sparks where a contact of a live group ended this step.
  It keeps nothing between ticks but `power` on the bodies: the graph is made again each tick from the contacts, so it
  follows bodies that move, break (pieces have the same kind), burn (wood to charcoal changes `conducts`), melt or get
  wet with no bookkeeping. Bodies a fire or acid removes are simply not in the next tick's contacts.
- **Later, if the phone needs it:** keep the conducting pairs between ticks from Box2D's begin and end events (read in
  `box2d/contacts.js` already) and make the groups again only when the set changes. A settled scene then costs
  nothing. It needs care where conduction changes without a contact event (a body getting wet, wood turning to
  charcoal, a joint made or cut), which is why it is not the first version.
- **`reactionsRunning()`:** true also while a short is heating something or a fuse is blowing (a set kept by the
  pass, empty without a battery, so no level today changes). A lit lamp is not a reaction.

## Looks and sound

- **WebGL (High):** a wire heated by a current glows through the heat look bodies already have. A live conductor gets
  a faint blue-white edge that flickers (a colour added to `changingLook`, drawn by the shader with the others). The lamp's
  glass fills with warm light by its `power`, with a soft halo added as light. Arcs and the break sparks are drawn as
  jagged lines with `'lighter'` next to the laser's beam; their jags come from the drawing's own random numbers,
  seeded per spark, never from the simulation's.
- **The canvas fallback** draws the plain look (agreed for new looks, 2026-12-18): the heat glow it already draws, a
  thin blue line along live conductors, and the lamp as a filled circle that is bright or dark.
- **Low graphics:** no edge flicker, no halo, arcs as one straight line; the lamp lit or dark and wires glowing by
  their heat.
- **Sound:** `js/audio/electric-sound.js`, measured from the pass 8 times a second and scheduled on the audio clock, as
  the fire's sound is: a hum (100 Hz and its overtones) while a loop is closed, louder with the loop's strength; a
  crackle of short chirps at sparks; a snap when a fuse blows. Oscillators only, so it takes nothing from
  `Math.random`.

## Tools, UI and levels

- **Buttons:** a Battery tool (click to place, drag to turn it; its panel: strength, fixed) and a Lamp tool (click to
  place, its panel: fixed), with the toys beside the magnet. Later the Zap tool, and `electric` switches in the magnet's
  panel and on pin joints.
- **Wires** are what the player draws already: a metal stroke, a metal wall, metal shapes. No wire tool.
- **The level editor** builds with the player's tools, so batteries and lamps are saved in a level's scene with nothing
  new. A level that offers them lists `battery` and `lamp` in its `tools`. A new goal, "light every lamp" (`goal.lamps`),
  works as the chimes do: the level's own lamps, lit at the same time for half a second.
- **Saves and share links** keep batteries and lamps (carried keys) and leave `power` out: a loaded circuit is dark
  until its first tick, which lights it again from the contacts.
- **The level AI:** a battery and a lamp are point actions (`FAMILY`), and a run is still running while a short heats.
  Its harness needs nothing else.

## Checks

- **`js/dev/eleclab.js` (built: scaffolding and the prototype).** Its scenes are built with the fire lab's harness
  (`firelab.addScenes`), seeded and stepped the same way. `takeBaseline()`, `saveBaseline()` and `check()` work on
  `dev/lab/elecbaseline.json`, with a fingerprint that adds `power` to the fire lab's. The baseline is taken once the
  first version is built and held from then on. Scenes for the first version:
  - a battery, a metal loop and a lamp: the lamp lit; the same loop opened by a ball knocking a wire away;
  - a bare loop of thin metal (a short): it glows and blows; a short touching a paper fuse to TNT;
  - a loop through a pool of water, and through acid (weak);
  - a switch: a metal ball rolls down a ramp onto two contacts and closes the loop;
  - a fixed battery against a fixed wire (the fixed pairs), and a welded wire (joints);
  - a wooden spacer that burns through, leaving charcoal between two wires;
  - two batteries, one loop through both;
  - the prototype's piles with a battery at one end, for speed.
- **`rewindlab`:** `rw.check(el.names())`: nothing new not restored (`power` is kept with the material group).
- **`mattercheck`:** `conducts` on every kind is already required by the registry's start-up check (it caught molten
  glass when the property was added). `blowsAt`'s kinds checked the same way when it comes.
- **Speed:** the four Benchmarks timed old and new in turns in one tab (they hold no battery: the pass must not run);
  `elec-metal-pile` with a battery, settled and falling; and on the phone.
- **By hand:** placing a battery and a lamp with the real tools, wires drawn with the pointer, Rewind and Retry with a
  live circuit, save and load, Low and High, the canvas fallback (`setSceneRenderer('canvas')`), a lost context.

## The recommended first version (before the answers: superseded by "The plan")

**B, with a battery, lamps, hot wires, fuses and break sparks:**

1. The pass (`js/physics/electricity.js`): contacts, joints and fixed pairs; the loop test, the short test and the
   loop's strength; `power` on the bodies. Nothing runs without a battery.
2. The battery and the lamp: tools, bodies, saves, their drawing (WebGL and the plain fallback).
3. Shorts heat their wires; thin metal blows (`blowsAt`); sparks where a live contact breaks.
4. The hum, crackle and snap.
5. `reactionsRunning()` counts a short that is heating; the electricity lab's scenes and baseline; README and
   `CLAUDE.md`.

Each part ends with the checks above and a local commit.

**After it, in the order they build on each other:** the Zap tool; electromagnets and motors (devices that move things);
"light every lamp" levels and the level AI's actions; water splitting into hydrogen; arcs across gaps; generators; the
exact path through a loop (no heat in dead ends); keeping the graph between ticks if the phone needs it; current split
by resistance (C) if wanted.

## Questions for the user (asked 2026-12-18, answered above)

1. **The model:** a closed loop between two poles (B, recommended), live on touch (A), or current split by resistance
   (C, with series and parallel, at about 15 times the cost)? Or no circuits at all: only a Zap tool?
2. **Where electricity comes from first:** a battery (recommended), the Zap tool, a generator turned by motion, or
   more than one?
3. **What it does first:** lamps and hot wires with fuses (recommended), or motors and electromagnets that move things?
4. **Where it appears first:** the sandbox only, or levels too (a "light every lamp" goal)?
5. **Does water conduct?** As planned, a pool is a weak wire (a lamp glows dimly through it). Or should water only
   conduct when it is dirty (acid), so pools stay safe?
6. **Should a rope of metal beads conduct?** Today a rope's beads have no material, so ropes never carry current.
7. **Publishing:** push each checked part (it goes live at doodlefall.github.io), or hold it on this PC until the user
   has tried it?

## The chosen design: current and resistance (2026-12-18)

### The circuit as the game sees it

- **A node** is one potential. Every conducting body is one node: a metal stroke, a block, a drop of water, a wet plank.
  A body with two ends (a battery, a lamp, a motor, a generator, an electromagnet) is two nodes, its + and − ends (or its
  two contacts); which end a contact touches is where the contact's point lies along the body's long axis (its outer
  quarter at each end; the middle is casing and insulates). A contact with a source reads both its touching points
  (`contactPoints`): a bar lying across both ends of a battery is one contact with a point on each end, two branches.
  A fixed conductor against a fixed source, which has no contact, meets the ends its parts' boxes span along the
  source's length.
- **A branch** joins two nodes, with a conductance:
  - a metal pulley rope, a cable (`docs/pulleys.md`, section 8): one branch between the two bodies it is tied to, with
    the resistance of a 3 px wire of its length (its wheels are not nodes); a plain or wooden rope is no branch at all;
  - two conductors touching (`eachContact`), two joined by a joint (a weld, pin or rod: joined bodies never collide, so
    joints are walked too), and two fixed ones close together (the heat model's own list, `materials.js fixedLinks()`):
    `1 / (contact + ½ R(a) + ½ R(b))`, where a body's resistance `R = area / (conducts x thickness²)`, its length over
    its thickness for a stroke, about `1 / conducts` for a compact shape, and `contact` 0.1. One branch for two nodes,
    however many contacts they touch by (a body is often two shapes in Box2D);
  - inside a device, between its two ends: its own resistance (a lamp's filament, a motor's winding);
  - inside a source: the source as a current pushed from its − end to its + end with its internal conductance beside
    it (a battery's strength and resistance; a generator's strength follows how fast it turns).
- **What it gives:** the potential at every node; the current along every branch, `g x (V(a) − V(b))`; the current
  through each body (half the sum of its branches' currents); the heat a current makes in a body, `I² x R` shared out
  over its branches by their half-resistances (so a thin long wire carrying a loop's current heats most, a thick bar
  barely, a body in a dead end not at all); the power through each device (a lamp's brightness, a motor's speed, an
  electromagnet's pull).
- **Which groups are solved:** the pass joins the branches into groups (union-find, the lower root winning); only a
  group holding a source is live and solved. A group with no source carries nothing and costs only its share of the
  walk. A source's two ends are one group (joined through its inside). Each live group's reference (0 V) is the − end
  of its source met first (nodes are numbered in the order first met: contacts, then joints, then fixed pairs).
- **Heat (stage 1's numbers):** a battery of strength s pushes `6 s` volts through 40 of its own resistance: about a
  wire's, so a short's heat goes to the thin wire, not the thick one. (With a source that held its volts whatever was
  drawn, every wire of one length would heat alike, thick or thin.) A current heats a body by `0.07 x I² R` over its
  heat store a tick, towards that a tick times 90 ticks and no further (what it sheds); it never cools anything. At
  strength 1 a short thin arch (4 px, 120 px of wire) blows in about 2.5 s, a 240 px one glows orange (0.7) and holds,
  a thick one (14 px) settles warm (0.34); at strength 2 thick wires go white-hot and thin ones blow in about a second.
- **Blowing:** a metal piece 6.5 px thick or thinner whose heat passes its kind's `blowsAt` (metal: 1) melts through at
  its hottest spot: a gap as long as it is thick (`cutAcross`, as hot metal gives way), the two pieces either side
  staying, with sparks (`sparkBurst`) and a snap. A piece under six times as long as it is thick melts away instead.

### The solve

- Jacobi-preconditioned conjugate gradients on each live group, in float64, **started from each body's potential at the
  last tick** (`volts`, kept on the body), stopped at a relative residual of 1e-6 or when **the tick's budget** is spent:
  6,000 branch-visits a tick over all live groups (an iteration visits each branch of its group once). A solve that
  isn't finished carries on next tick from where it stopped: its residual and search direction are kept on the
  bodies too (`cgR`, `cgP`, and `cgR2`, `cgP2` for a source's − end), so a big heap converges over a few ticks rather
  than starting again each tick (a settled 600-piece live heap: about 2 s after it stops moving, then no more solves).
- **Skipped** when a live group is the same as the tick before (the same branches with the same conductances, the same
  sources' strengths: a signature of them) and its last solve finished. A circuit at rest costs the walk and the
  signature, nothing more. The signature doesn't depend on the order the contacts come in (a sum and a xor of each
  branch's hash), since the engine reorders its contacts as bodies sleep and wake.
- **A first look before the walk:** each tick it asks the engine for each battery's own contacts (and reads the joints
  and the fixed pairs); if no battery touches anything that conducts, nothing else runs. A battery lying alone in a big
  scene costs about nothing.
- **The same on every run and every device:** the branches are read in the engine's contact order, the joints in the
  world's order; nodes are numbered in the order first met; the budget counts branch-visits, not milliseconds, so every
  device does the same iterations; only + − x / on float64, which JavaScript does alike everywhere; no random numbers.
- **It follows the bodies:** the graph is made again every tick from the contacts while a source is in the world, so a
  body that moves, breaks (its pieces keep its kind, and start from its potential), burns (wood to charcoal changes
  `conducts`), melts away, is eaten or gets wet is simply what the next tick's contacts and properties say. The only
  memory is each body's `volts` (the solve's start) and `amps` (what it carried: drawing, sound, the level AI).

Measured on this PC (`eleclab.solveBench`: the poles the two conductors farthest apart in the biggest group, held at 1
and 0; ms a tick, median of 60 ticks):

| Scene (live group) | An iteration | From nothing to 1e-9 | Warm to 1e-6: settled / moving | 20 iterations a tick (residual it holds) |
|---|---|---|---|---|
| `elec-metal-pile`, 600 pieces, 1,400 branches | 0.009 ms | 1.6 ms (170) | 0 iterations / 1.3 ms (135) | 0.3 ms (1e-4 to 7e-4) |
| `elec-metal-pile-big`, 1,200 pieces, 2,970 branches | 0.018 | 4.1 (223) | / 2.9 (162) | 0.5 (1e-4 to 2e-3) |
| `elec-water`, 983 drops, 2,700 branches | 0.017 | 3.0 (180) | 0 / 2.1 (129) | 0.5 (4e-6 to 3e-3) |

- An iteration is about 6 ns a branch here; the walk and the groups (above) come on top, 0.1 to 0.2 ms a tick for such a
  group.
- A warm start makes a circuit at rest free, but a moving pile or pool still needs most of a full solve each tick, so
  the budget is what bounds the cost.
- **On the phone (reasoned, not measured):** script runs 10 to 30 times slower there than here (N2), so the budget of
  6,000 branch-visits (0.04 ms here) is about 0.4 to 1.2 ms a tick there, the walk and groups of a live 1,000-body group
  1 to 4 ms. A circuit drawn by hand (a battery, a few strokes, a lamp: tens of branches) costs a few hundredths of a
  millisecond on either.
- **Where the limit is, and what the game does there (a decision for the user):** with 6,000 a tick, a circuit of up to
  about 300 branches solves exactly within a tick (most solves need 20 to 60 iterations); a live pile of 600 metal pieces
  or a pool of 1,000 drops gets about 2 to 4 iterations a tick, so after a change its currents take about half a second
  to a second to settle (they move smoothly towards the answer, never jump); a group of 5,000 branches or more settles
  over several seconds. A bigger budget settles them faster and costs the phone more; it can't depend on the device,
  or play would differ between devices.

### State (`js/matter/state.js`)

- `volts`, `volts2` (a two-ended body's second end): the solve's start. Rewind group `electric` (`'or none'`: a body
  a current never reached has none), `save: 'runtime'`.
- `cgR`, `cgP`, `cgR2`, `cgP2`: an unfinished solve's state (above), the same group and save as `volts`.
- `amps`: the current through a body at the last tick. Rewind group `electric`, `save: 'runtime'`.
- `battery` (`{ strength, length }`), carried on load. Later stages: `lamp`, `generator`, and `electric` on a magnet or a
  pin joint's motor.
- Rewind's snapshot keeps the `electric` group of every body a current has reached (`electricSnapshot`); a restore
  clears the solve's signatures and looks for fixed pairs again, so it carries on as the first run did. Retry and a
  cleared canvas take `volts` away (`resetElectricity`).
- The heat a current makes is `heat`; a blown wire is a body taken out and replaced by its pieces (Rewind brings it
  back).
- The fire lab's fingerprint adds every body's `volts`, `volts2` and `amps` when some body has them, and nothing when
  none has, so every baseline taken before electricity still holds.

## The plan

Each stage is finished, checked and playable by itself, then published (pushed after the checks, on exactly what is
pushed): no tool that does nothing yet and no half-drawn look.

1. **Battery, wires, heat and fuses.** The pass and the solve (`js/physics/electricity.js`); the Battery tool and body
   (two ends, strength, fixed); metal and charcoal conduct; a current heats what it runs through by `I² R`, so a thin
   wire glows and a short circuit heats fast; thin metal past its `blowsAt` melts through and the circuit opens; a hum
   while current flows. Looks: live wires with a faint moving glow (WebGL), the heat glow bodies already have, the
   battery's ends. (Heat and melting come with the battery: a battery and wires that only looked live would be a tool
   that does nothing yet.)
2. **Sparks and the zap tool.** A spark where a carrying contact breaks, and an arc across a small gap between two
   conductors far enough apart in potential; sparks light what sparks light today. The Zap tool: a bolt from above to
   the point, a jolt through what it strikes to the ground (anything touching the world's floor or a fixed body), heat
   and sparks along it.
3. **Water and wet things.** Water, acid, lava and molten glass drops join circuits, and a wet body conducts by its
   water. A live pool.
4. **Powered things.** Lamps (light by power; a little heat), motors (a pin joint set to electric turns with the power
   through it), electromagnets (a magnet set to electric pulls by its current).
5. **The generator.** A wheel on a pin that makes a voltage by how fast it turns (a water wheel, a falling weight on a
   rope, a car).
6. **Levels.** A few campaign levels built around it, made in the level editor, each with a saved solution (a proposal
   of how many and what each teaches comes before they are built).

After each: the five checks `[]`, the electricity lab against its own baseline, `rewindlab` clean for its scenes,
`namechecks` not higher, the four Benchmarks' step times unchanged (old and new in turns in one tab), and by hand what
the labs don't reach.


## Built so far (2026-12-18)

- **`conducts` on every kind** (`781d41c`): the values in the table above, required on every solid, plain body and drop.
  Nothing reads it. `mattercheck` `[]` (in the page and under Node); `namechecks` 63, as before.
- **`js/dev/eleclab.js`** (`781d41c`): the scenes `elec-metal-pile`, `elec-metal-pile-big`, `elec-mixed-pile`,
  `elec-water`, `elec-cold`; `measure()`, `measureAll()`, `repeats()` (the prototype above); `takeBaseline()`,
  `saveBaseline()`, `check()` for the lab's own baseline (none taken yet: its scenes have no electricity to fix).
  `js/dev/firelab.js` gained `addScenes()` and `kit` so another lab can use its harness; its own scenes, `scenes()` and
  `check()` are unchanged.
- **Checks** in a freshly loaded page with no failed modules: `holelab` `check()` and `checkLevels()`, `firelab`
  `check()`, `checkSolutions()`, `mattercheck` `check()`: all `[]` (79 s).
- **Not measured:** the prototype on the phone; the joint walk with conducting joints (Ropes' links are plain).

### Stage 1: battery, wires, heat, fuses, hum, looks (2026-12-18)

- **Built:** `js/physics/electricity.js` (the graph, the solve, heat, blowing), `js/toys/battery.js` and the Battery
  tool (strength slider 0.5–2, fixed or loose), `blowsAt` on metal (`js/matter/solids.js`, a property in the schema),
  `js/audio/electric-sound.js` (a hum that follows the current, a snap when a wire blows; oscillators only, no
  `Math.random`), the current's look in `js/render/workshop.js` (pale dashes running along each live body, over both
  renderers) and the battery's glow. `materials.js` runs it after the heat flows (`setElectricHooks`).
- **Calibration at strength 1:** a 4 px wire 40 px high blows in about 2 s; a 4 px wire 240 px long holds near 0.7
  heat; a 14 px wire settles near 0.3. At strength 2 a thick wire glows white and a thin one blows in about a second.
- **The lab:** 14 scenes in `js/dev/eleclab.js` (the five prototype heaps; short, long and thick arches; a loose
  battery on a fixed plate; a fixed wire on a fixed battery; current through joints; a rolling ball closing a switch; a
  fuse under paper under TNT; a 600-piece live heap). Baseline `dev/lab/elecbaseline.json`; `check()` `[]` in the same
  tab and after a reload.
- **Cost on the PC:** with no battery the pass costs nothing (it never runs). A battery touching nothing: ~0 ms.
  A settled 600-piece live metal heap: 0.26 ms a tick for the walk (1,500 contacts), no solves. While a heap that size
  is still moving the solve spends its whole budget (6,000 branch-visits, about 0.4 ms). The phone is 10–30× slower,
  so a live heap of hundreds of pieces would cost it several ms a tick: the budget (and whether to cap a live group's
  size) is the user's to set after the phone test.
- **Checks** on the final code, in a freshly loaded page with no failed modules: `holelab` `check()` and
  `checkLevels()`, `firelab` `check()`, `checkSolutions()`, `mattercheck` (page and Node), the electricity lab: all
  `[]` (92 s). `namechecks` 63. `rewindlab` on the 9 live scenes: no electric field left unrestored, nothing
  unexplained. The four Benchmarks timed in turns against the code before (ms a step, old / new): avalanche
  0.625–0.668 / 0.633–0.678, flood 2.108–2.298 / 2.125–2.358, ropes 0.487–0.615 / 0.492–0.552, inferno 1.555–1.957 /
  1.527–1.99: unchanged.
- **By hand:** placed a battery with the tool and drew a metal wire over it (0.11 A, warms); Rewind brings heat back
  and the current carries on; save and load keep the battery (strength, fixed) and the circuit runs again on play;
  drawn with WebGL and on the canvas, at High and Low graphics, without errors. Not reached: Retry in a level (no level
  has a battery until stage 6).

### Stage 2: sparks and the Zap tool (2026-12-18)

- **Sparks where a current breaks:** each tick the pairs carrying at least 0.015 A (a tenth of a short's current) are
  kept by body and end; a kept pair no longer touching next tick, both still in the world, throws 2 to 8 sparks
  (`sparkBurst`, by its current) where the two face each other, and counts a snap. Sparks light what sparks light
  (paper, gunpowder, oil...), as a fire's do.
- **Arcs:** a pair carrying 0.04 A or more that parts within 7 px keeps a branch across the gap, of resistance 4 + 6
  per px of gap, for at most 24 ticks (0.8 s) or until the gap passes 7 px; its `I² R` heats both sides, it spits a
  spark every third tick, and it is drawn as a flickering blue-white jagged line. At most 8 at once. (An arc across a
  gap two things never closed, between two conductors far apart in potential, is not built: it would need a look
  around every live body each tick, and the phone's budget is spoken for.) The kept pairs and arcs are in Rewind's
  electricity snapshot; Retry and a cleared canvas drop them.
- **The Zap tool** (`js/toys/zap.js`, the strike in `zapAt`): the body under the click; if it conducts, the fewest
  conducting touches from it to a grounded piece (one touching a fixed body, or fixed itself; just itself if none),
  each heated by `0.2 × (14 / thickness)² / heat store` (capped at 16 times): a 4 px pole melts through, a 28 px ball
  warms by 0.05. Not conducting: 1.2 heat at the spot (`addHeatAt`: paper and wood light). Sparks where it strikes and
  where it goes to ground, three snaps for its crack. The bolt is drawn for 24 steps from high above, then along the
  way down; its jag is a hash, not a random number. No options panel.
- **Lab:** `elec-break` (a bar sliding off a tilted battery: one break, an arc for 25 ticks), `elec-zap-wire` (a 4 px
  pole melts through), `elec-zap-chain` (ball and block carry it to the floor; the plank struck at 2 s burns). The
  baseline was taken again: `elec-loose` and `elec-live-pile` changed by design (their parting contacts now spark,
  and sparks draw on the simulation's random numbers); the other 12 matched before it was taken.

### Stage 3: water and wet things (2026-12-18)

- **Drops conduct** by their own kind's `conducts` (water 0.05, acid 0.3, lava 0.1, molten glass 0.05; oil, gunpowder
  and the rest none): a drop is a node like any body, its resistance a round piece's (π/4 over `conducts`). A drop
  takes no heat from the current (drops keep no heat of their own but fuel's), so a live pool doesn't boil.
- **A wet body conducts by its water:** `max(its own conducts, wet × water's)`, with wet read in tenths so a drying
  body doesn't make its circuit solved again every tick. A soaked wooden plank across a battery carries a little,
  warms, dries itself out and stops.
- **Looks:** each live drop twinkles pale blue (a hash of its id and the time, not a random number), at most 600 a
  frame; a live wet body gets the dashes any live body has.
- **Lab:** `elec-pool` (a battery under 400 water drops: 0.08 A through 224 of them), `elec-wet-wood` (soaked and dry
  planks side by side), `elec-acid` (120 acid drops: 0.13 A). The old 17 scenes matched before the baseline was taken
  again with these three. The pass on the settled pool costs 0.16 ms a tick on the PC.
- The Zap goes through water too: drops conduct, so a strike on a pool runs through the drops to the floor.

### Stage 4: lamps, electric motors and electromagnets (2026-12-18)

- **Lamp** (`js/toys/lamp.js`, the Lamp tool: fixed or loose): a 24 px bulb (`meta.lamp`, carried on load) that
  conducts anywhere on it with a resistance of its own, 30 (a battery's is 40). Lit by the power through it:
  `lampGlow = min(1, amps² × 30 / 0.2)`. On a strength-1 battery with short wires it draws about 0.07 A and glows 0.76;
  two in a row share the current and glow dimmer. Drawn by `drawLamp` (a globe, a filament orange to white, a warm
  halo). It takes no heat (no material).
- **Electric motor:** the joint tool's motor gets an "Electric" toggle (`meta.motorElectric` on the pin). It turns at
  its set speed times `poweredShare(amps)`, where amps is the lesser current of its two bodies (pinned to the world:
  its one body's), and turns freely with no current. `poweredShare = min(1.5, 1.5 × amps / 0.15)`: full at two
  thirds of a short's current. Reading the bodies' `amps` (Rewind's `electric` group) means the joint keeps no state.
- **Electromagnet:** the magnet's panel gets an "Electric" toggle (`meta.magnet.electric`). It conducts with a coil's
  resistance, 8, and pulls at its strength times `poweredShare(its amps)`; with no current it pulls nothing. It's drawn
  with copper wire wound round its top, and its field rings show only while it pulls.
- **Fixed against fixed:** two fixed bodies never touch in the engine, and the heat model's links only join bodies
  with a material, so a fixed lamp or electromagnet is paired with the fixed conductors its box touches (within 3 px),
  in the same look as a fixed battery's (`poweredPairs`).
- **Lab:** `elec-lamp` (a loose lamp hung by links from bars on each end), `elec-motor` (a metal wheel on an electric
  pin, turning by the current through it), `elec-magnet` (a fixed electromagnet wired to a battery lifts two steel
  balls 90 px below it; without the battery they stay). The old 20 scenes matched before the baseline took these in.
- **The dev server** (`dev/serve.py`) now keeps connections open (HTTP/1.1). A new connection for each of the page's
  few hundred modules used up the browser's local ports, and module requests failed at random (timed out, or address
  in use).

### Stage 5: the generator (2026-12-18)

- **A pin joint set to Generator** (the joint tool's motor panel; only with the motor off): `meta.generator` on the
  joint. The engine keeps the world's generator joints in a set (`worldGenerators`, as it keeps batteries in
  `worldSources`), so electricity still costs nothing with neither in the world.
- **In the solve it is a source** between its joint's two bodies (both must conduct): a push of `40 × (ωA − ωB)` volts
  (ω in rad a step, so 0.15 makes a battery's 6), at most 12 either way, read in eighths of a volt so a steady spin
  doesn't make the circuit solved again every tick, and 40 inside it, as a battery. Every source is now
  `[owner, + node, − node, volts, resistance]`, a battery's and a generator's alike. The joint's own plain branch is
  left out, since the generator is that branch.
- **Load:** the power it gives slows what turns it: each moving body's spin is multiplied by `1 − min(0.05, 0.02 ×
  power)` a tick, so a weight on a rope falls slower while a lamp is lit.
- **Looks:** an amber hub with a ring of coil, glowing with the current it gives (`generatorAmps`, kept for drawing
  and sound only). The hum follows its current as a battery's.
- **Lab:** `elec-generator` (a metal wheel spun at 0.3 rad a step on a generator pin to a fixed metal arm, with a
  fixed lamp touching its rim and the arm: the lamp lights to 0.88 and dims as the wheel slows). The old 23 scenes
  matched before the baseline took it in. Save and load keep the generator joint, and it comes back into the set.

### Stage 6: the levels (2026-12-19)

A new pack, **Live Wires** (the campaign's 24th, opening at 180 stars, levels 116 to 119, and 120 since the cable's level
below; it was the 23rd, opening at 172 stars, levels 111 to 114, until Heavy Lifting went in before it: `docs/pulleys.md`), one level for each of the
things electricity does that changes how a level plays. Each has a saved solution (`levels/solutions/<id>.json`),
and none is solved with no pieces.

- **Short Circuit** (2 stars, Battery): the ball lies on a thin metal wire across two metal ledges, whose metal rails
  stop 24 px apart above. A battery placed across the gap (anywhere within 18 px of its middle) closes the circuit,
  and the wire (strength 2.5: 0.12 A) melts through in about 3 s and drops the ball into the cup.
- **Lightning Strike** (2 stars, Zap): a wooden gate sits in a funnel with the ball on it. A bolt on the gate sets it
  alight (wood doesn't conduct: the strike heats the spot), and it burns through in about 15 s.
- **Wet Wire** (3 stars, Water, at most 200 drops): the same wire, wired to a fixed battery standing on the rim of a
  stone tub, the other rail ending 32 px from the battery's end inside the tub. Water poured into the tub carries the
  current the last stretch (0.1 A through about 170 live drops), and the wire melts in about 5 s. A roof over the
  battery sends water poured on it into the tub, so it doesn't short the battery outside the wire.
- **Pull the Plug** (3 stars, Battery): the ball rolls down a slope into a metal plug standing in a slot. An
  electromagnet hangs above it, its wires stopping at a gap; a battery across the gap powers it, it lifts the plug,
  and the ball rolls on into the goal.

The level AI's solution player and recorder know the Battery, Lamp and Zap (a click each). Its runs wait while a
thin piece is still warming towards melting through (`electricityRunning`), so a wire heating up isn't taken for
a level at rest. Warming means its heat rose by more than `WARMING` (2e-4) since the current warmed it the tick before,
whatever the air and its neighbours took in between: a wire that has settled, gaining each tick what it loses, is at
rest. (Until 2026-12-19 the test was the tick's gain alone, which a settled wire never lost, so a level with a live
thin wire never came to rest.)

### The metal cable (pulleys' stage 6, 2026-12-19)

A pulley rope can be metal, a cable (`customMeta.ropeKind: 'metal'`; the Pulley panel's **Metal cable (conducts)**
switch, the tool setting `pulleyMetal`). Built in `js/physics/rope-cable.js` and the pass; the full account, with
the numbers, is "Stage 6 results" in `docs/pulleys.md`.

- **A branch** between the two bodies the cable is tied to, `1 / (contact + R + ½ R(a) + ½ R(b))` with the cable's
  `R = max(0.05, length / 3) / conducts` (its kind's `conducts`, so a rope's kind decides, not its name). Tied to a
  battery, it meets the end its tie point lies on, as a contact's point does; tied to the battery's middle, or with a
  body or a wheel out of the world, it is no branch. Its wheels are not nodes. A cable is always a branch of its own:
  two cables side by side, or a cable beside a touch or a rod between the same two things, share the current by
  their resistances, in whatever order they are walked. A cable from a battery's end to another battery's end, or
  to its own other end, counts as the battery touching something (`sourceTouches`).
- **Heat:** the cable's own `I² R` warms one number on the rope (`ropeHeat`, declared in `js/matter/state.js` as a
  joint's state, kept by Rewind's and Retry's `rope` group and by saves), by the bodies' rule over the heat store of
  a 3 px stroke of its length; it cools to the air as a body of that outline does. Its ends are heated by their own
  halves only. Past metal's `blowsAt` it melts through at its middle: the blown wire's sparks and snap, the rope's
  ends falling away glowing, and the joint on the let-go list, so Rewind and Retry bring it back.
- **Looks:** grey and thinner than a plain rope, with a shine; it glows as it heats (`metalGlow`, the metal bodies'
  colours) and the live wires' dashes crawl along it while it carries a current.
- **Lab:** `elec-cable-lamp`, `elec-cable-insulated`, `elec-cable-cut`, `elec-cable-fuse`; `cables()` and
  `cableState()`. The 24 older scenes matched before the baseline took these in.
- **Extension Cord** (Live Wires' fifth, level 120, 2 stars, Pulley with metal ropes over the level's own wheel): the
  Short Circuit wire, thinner (1.4 px), with its rails taken apart: the right one touches a fixed battery's − end
  (strength 2.5), the left one ends in a post across the level. A cable from the battery's + end over the wheel
  at the top to the left rail (about 580 px: 0.038 A) melts the wire in about 2.6 s; the cable warms to 0.36 and
  holds. A 2 px wire warms barely faster than the cable (the rails it lies on take its heat) and took 21 s; one of
  1.6 px 5.6 s. A cable from + to the right rail shorts the battery and melts the cable instead; one from the − end carries
  nothing.
