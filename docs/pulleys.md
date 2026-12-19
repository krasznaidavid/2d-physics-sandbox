# Pulleys: wheels and a rope threaded over them

A plan (written 2026-12-19); stages 0 to 6 are built. A pulley is a new thing to build levels with: wheels, and
one rope that runs from a tie, over the wheels in order, to another tie. The rope has no beads. The game solves it
itself as one rule: the rope's length never grows.

## Status (2026-12-19)

- **Decided by the user (2026-12-19):** the rope is solved by the game, not made of beads; wheels and rope first, the
  winch later; the levels are a new pack, Heavy Lifting, placed before Live Wires; after the basics, fire and
  electricity are the interactions to build; each level says whether the player may place wheels; a plain rope
  that nothing harms is the default.
- **Tried from the console first.** Both ways of making a pulley were run in the game's own page (numbers below).
- **Stage 0 built (2026-12-19):** the solver `js/physics/pulleys.js`, the lab `js/dev/pulleylab.js` (its baseline
  `dev/lab/pulleybaseline.json`) and a hook in the fire lab's harness (`before()`, run before each step). The rope
  is pulled **as a force, counting what the step will add** (gravity and the forces already given), not as a kick:
  kicks made a load resting on the floor creep, and the kick path built to try them (`addKickAt`, a spin in
  `box2d/step.js`) was taken out again, so `forces.js` and `step.js` are as they were. Every measure of the gate
  passes, most of them exactly, and the phone's fingerprints equal the PC's in all twelve scenes. Numbers under
  "Stage 0 results".
- **Stage 1 built (2026-12-19):** a rope is a joint in the world (`customMeta.jointType: 'pulley'`,
  its wheels in `via` and `sides`), a wheel a small round body; `physicsStep` hands the world's ropes to the solver,
  the rope and the wheel are drawn, and every site of "What the game does with joints today" that stage 1 owns
  handles them. Every lab is `[]` or equal to its run before the change; the twelve stage 0 scenes' fingerprints are
  unchanged. Numbers and what was seen by hand under "Stage 1 results". There is no tool yet: ropes are made from the
  console or the lab (`makeWheel`, `makePulley` in `js/physics/pulley-joints.js`). Stage 2 is next.
- **Stage 2 built (2026-12-19):** the Pulley tool (`js/tools/pulley.js`) under More tools, in the
  sandbox, the editor and levels, by mouse and touch; its panel (the wheel's size); `'pulley'` in `PLAYER_TOOLS`, the
  tool settings `pulleyWheels` and `pulleyWheelR`, the level's own wheels and ropes locked, the pause menu's note;
  the level AI records a wheel as a click and a rope as a path and plays both back to the last bit. Every lab is
  `[]`, or for rewindlab the same as on the committed code. Results and what is left to try on a phone under
  "Stage 2 results".
- **Stage 3 built (2026-12-19):** the laser snaps a rope where its beam crosses the path (strand or arc), one undo step;
  a blast snaps a rope by `JOINT_HOLDS.pulley` (5.5, the rod's), measured to the nearest point of its path; a
  Breakable rope (`customMeta.breakLoad`, the panel, the tool settings `pulleyBreakable` and `pulleyLoad`) snaps when
  its pull passes its load, which is the weight it holds still; the laser, drill, hammer and blasts leave a wheel
  whole; a snapped rope's ends fall away and fade. Results under "Stage 3 results".
- **Stage 4 built (2026-12-19):** a rope is plain (as before) or wooden (`customMeta.ropeKind: 'wood'`: the Pulley
  panel's switch, the tool setting `pulleyWood`, the level's settings, the pause menu's note). A wooden rope catches
  from the game's own fire (flames, lava, hot things, the blowtorch), burns along both ways and parts where it caught
  4.8 s later, its ends falling away charred; it heats what it is tied to and what its burning stretch runs through.
  Its state is on the joint, declared in `js/matter/state.js` (`where: 'joint'`, the `rope` group), so Rewind, Retry
  and saves keep it. A plain rope is untouched and every older lab is unchanged. A review found five faults (ropes the
  player took away coming back, fire state on ropes out of the world, the torch's dead spots, the ropes' order after
  Rewind and Retry, a rope on a fixed thing burnt away): all fixed, under "Found in review". Not committed. Results
  under "Stage 4 results". Stage 5 (the levels) is next.
- **Stage 5 built (2026-12-19):** the pack Heavy Lifting, levels 111 to 115 (Dumbwaiter, Two for One, Cut Loose,
  Rope Burn, Sand Lift), the 23rd pack, opening at 172 stars, before Live Wires (now the 24th: 116 to 119, at 180).
  Each level is in `levels/` with a saved solution and a second way through; the laser's shot before Go is a level AI
  action, and the level AI waits while a wooden rope burns. A player who had Live Wires open keeps it open
  (`MOVED_PACKS`). Every lab is `[]`, every older level's fingerprint and every saved profile's view unchanged.
  Cut Loose and Rope Burn (the plan's Slow Burn) are solved before Go, not timed, and Sand Lift has no "too much":
  why, and the rest, under "Stage 5 results". A review found three levels rough to play (Dumbwaiter's tray tipped a
  block off its middle, Two for One and Sand Lift showed nowhere to tie the rope, Sand Lift's bucket looked closed):
  all rebuilt, under "Found in review". Not committed. Stage 6 (electricity) is next.
- **Stage 6 built (2026-12-19):** a rope can be a metal cable (`customMeta.ropeKind: 'metal'`: the Pulley panel's
  switch, the tool setting `pulleyMetal`, the level's settings, the pause menu's note). A cable is a branch of the
  circuit between its two tied bodies, a 3 px wire of its length; it warms by its own `I² R` (`ropeHeat` on the joint,
  in the `rope` group), glows, carries the live wires' dashes, and melts through past metal's `blowsAt` with a blown
  wire's sparks and snap. Plain and wooden ropes don't conduct. Every lab is `[]`; `eleclab` has seven new scenes
  appended to its baseline, no older entry changed. A review's fixes followed (the editor's ticks, a cable between two
  sources, parallel cables, `warming` at rest). Live Wires' fifth level, **Extension Cord** (level 120), was built
  after: a cable from a battery over a wheel to a far rail melts the wire under the ball. Not committed. Under "Stage
  6 results".

## Why not a Box2D joint, and why not beads

- **Box2D v3 has no pulley joint.** The vendored build (`vendor/box2d3-wasm/`, 7.0.1) makes distance, revolute,
  prismatic, wheel, weld, motor and filter joints. Box2D 2.x had a pulley and a gear joint; v3 dropped both. Adding
  one would mean a fork of Box2D and a build of our own, and `docs/particle-liquids.md` keeps the shipped build as it
  is.
- **A rope of beads over a pinned wheel** (the Chain tool's rope, a round body on a pin) already works as a pulley
  with no new code, and everything in the game acts on it. But it sticks. Measured over 300 steps with gravity on,
  loads hanging free and not touching each other:

| Loads (mass), wheel | Beads over a pinned wheel | The rope solved by the game |
|---|---|---|
| Stone 10 against 8.2, 22 px wheel | the heavy side fell 13 px and stopped | fell 180 px, still moving |
| Wood 1.4 against 1.2, 22 px wheel | fell 4 px and stopped | fell about 95 px |
| Metal 10.3 against 5.7, 22 px wheel | 61 px after 100 steps | 109 px after 100 steps |
| Wood 3.1 against 2.6, 40 px wheel | moved, close to the solved rope | |
| Stretch | 3 to 5% under a load of 10 | 0.75 px at rest, 5.5 px when a weight of 42 snatches |
| Cost | 39 to 45 bodies a rope | about 1 µs a step |

  A puzzle about balance (which side is heavier, how much is enough) can't be built on a rope that holds a 20%
  difference still. A light load is also pulled over the top of the wheel, and the rope then falls off for good. And
  a rope can't be threaded twice round in two dimensions, since beads collide with beads: no block and tackle.
- **The rope solved by the game** did all of this in the same page: two weights over two fixed points; a wheel riding
  on the load, which rose at half the weight's speed, and stayed down when the weight was under half the load's; a
  load at rest on the floor with the rope taut, which didn't move at all; a crate dragged across a table by a weight
  falling past its edge; a tray with three crates on it lifted by a counterweight.
- **A rope of real beads that touch only the wheels** was tried on 2026-12-19, after two faults seen in play (a held
  weight shot back when let go; slack drawn as one wide bow) made a rope of real bodies look like the cure. It was
  measured and set aside; the prototype and its lab are in git at `99de151` and were removed after. What it showed:
  - **Beads can't carry the load** at the game's four sub-steps (10 against 8.2 over a wheel of radius 40, 300 steps;
    the solved rope: the heavy side fell 161 px, stretch 0):

    | Beads | Rope's weight | Chain stretched | Heavy side |
    |---|---|---|---|
    | 83 of 0.02, 6 px apart | 1.7 | 324 px | both weights fell almost freely |
    | 50 of 0.2, 10 px apart | 10 | 18 px | 142 px |
    | 50 of 1 | 50 | 6 px | 5 px, then stopped |

    Light beads can't hold heavy loads, and beads heavy enough to hold them outweigh the loads.
  - **Beads carried by the solved rope** (the solved rope still gives the pull; round beads of radius 1.5 and weight
    0.00005 on 12 px links, touching only wheels) leave the loads alone: within 0.12% of the solved rope by itself, a
    balance drifting 0.13 to 0.18 px in 600 steps, two runs equal to the last bit, the phone's fingerprints equal to
    the PC's. But:
    - A taut chain stays within 2 px of its line only if the game puts every bead back on the rope's path each step.
      Left to Box2D it sits 4 to 12 px off, and 80 to 103 px off when a falling weight snatches the rope. So a taut
      rope would be drawn where the solved rope is in any case, and the beads would be Box2D's only while slack.
    - In a snatch, beads went 3.7 px into a wheel, with or without bullets.
    - It costs by the bead: about 0.85 µs a bead a step on the PC and 6 to 7 on the phone. A level with four ropes
      (195 beads) took 171 µs a step against 19 on the PC, and 1.42 ms against 0.21 on the phone (11% of a 90 Hz
      frame). A long rope (1,700 px) cost 114 to 121 µs a step by itself.
    - A Rewind restored twice from one snapshot carried on to the same bit in 1 scene of 6, unless the whole Box2D
      world is built again on every Rewind.
    - A slack rope hangs through the floor, since its beads touch only wheels.
  - **The two faults were not the rope's want of bodies.** They came from the rope's length and the places of its
    ends getting out of step, and are closed in the solved rope (section 4b). Beads would have added only real swing
    in a slack rope and loose ends that stay after a cut.

What the solved rope gives up is in "What it is not" below: it has no bodies, so it touches nothing.

## What must stay true

- **The same result on every device, to the last bit.** Rewind, level solutions and shared scenes depend on it. The
  solver uses only + − × / and square roots on float64 (no `Math.hypot`, `Math.atan2`, sines or cosines, which
  browsers may round differently), reads the ropes in the world's order, and runs a fixed number of passes.
- **Same first.** Until a scene holds a pulley, nothing moves differently: holelab, firelab, eleclab, rewindlab,
  `checkLevels()`, `checkSolutions()`, mattercheck, statecheck and drawlab stay `[]`.
- **Modules run nothing on import;** what a level, a save or Rewind must put back is declared once
  (`js/matter/state.js`), not kept in a module's own corner.
- **Phones:** a rope costs nothing worth measuring; its drawing is a few lines and arcs.
- **Pushing `main` publishes.** The pack goes out only with its levels checked and their solutions saved.

## The design

### 1. The pieces

- **A pulley wheel** is a small round body of its own (16 px radius by default, 10 to 40), drawn with a hub and a
  groove. Clicked on empty space or on something fixed, it is fixed. Clicked on something loose, it is pinned to
  it with an ordinary pin and doesn't collide with it: a wheel that rides on a load. Being a body, things bump into
  it, and a load pulled all the way up stops against it. It has no material: fire, acid and current leave it alone.
- **A pulley rope** runs from a tie (a point on a body, or a fixed point) over one wheel or more, in order, to a
  second tie. At each wheel it passes on one side, set when it is threaded. Its length is the length of that path
  when it is made, tangents and the arcs round the wheels, and from then on it can be shorter (slack) but not longer.
- **The same pull all along.** That is all a pulley is: a wheel on a load is pulled by both strands that leave it,
  so the load feels twice the pull and moves half as far. Mechanical advantage needs no code of its own.
- **Options on a rope:** what it is made of, and Breakable (it snaps when it pulls harder than a set load for a
  moment). Plain is the default, and nothing harms it, as nothing harms a plain rod. Wood burns (stage 4). Metal is
  a cable that carries a current (stage 6).

### 2. The solver (`js/physics/pulleys.js`)

It runs once a step, last before Box2D's step (`loop.js`, after `stepBlasts`): since stage 0 the pull counts the
forces already given this step, so everything else that pushes (holes, magnets, fans, motors, jelly, blasts) has to
have pushed first.

- **One number a rope:** `C`, how much longer its path is than its length. With `C` at or above 0 the rope is taut.
- **How `C` changes as things move:** each body the rope touches has a direction the rope pulls it in. A tied end is
  pulled along its strand, towards the wheel. A wheel is pulled along both strands that leave it. A wheel pinned to a
  loose body passes its pull to that body, at the pin (found from the wheel's pin, again whenever the world's list
  changes: `worldVersion()`); a wheel whose pin is gone is pulled itself.
- **The pull:** one impulse along those directions, sized so that the rope stops growing and a fifth of what it has
  overshot is taken back each step, 3 px a step at most (`TAKE_BACK_MOST`: a rope left far too long reels in, it
  doesn't fling its load). It only ever pulls. A slack rope does nothing until the step in which it would
  come taut, and then takes away exactly the speed that would overshoot.
- **Given as a force** (`physics/forces.js` `addForce` at the point where the rope pulls, which turns a body tied
  off its centre), spread over Box2D's substeps as gravity is, and sized with what the step will add to the bodies'
  speed counted in. The bridge stays the one place that writes to Box2D, and it needed no change. (The plan first
  had kicks, speed handed over at the start of Box2D's step. Stage 0 measured both and kept the force: see "Stage 0
  results".)
- **Several ropes on one body:** the solver reads each body's speed with the kicks already given this step, and goes
  over all the ropes a fixed number of times (two to start with), so a second rope sees what the first did.
- **Wrapped geometry, not points.** The console test ran the rope through the wheels' centres. The real one uses
  the tangent from a tie to a wheel's rim, the tangent between two wheels (outer or crossing, by the sides the rope
  passes them on) and the arc between, so two loads hang from one wheel a diameter apart and a rope leaves a rim
  the way it is drawn. The strands' directions and lengths need square roots only. An arc's length needs an angle:
  the solver gets it from the two tangent directions with an arctangent of its own, written in + − × /, so every
  browser gets the same digits.
- **What the test showed of its manners:** a hanging load sits 0.75 px low (gravity's pull in a step is taken back
  the step after); a heavy weight snatching a slack rope stretches it 5.5 px for a moment; a load at rest stays at
  rest. It is solved once a step, outside Box2D's own passes, so a tall stack hauled by a rope is a little softer
  than one on a rod.
- **Slowed time** (a hole's `body.timeScale`): the pull is sized on each body's own clock, and the bridge scales a
  force by that clock as it does every other.

### 3. In the world: one joint

A rope is one of the game's joints (`js/physics/model/constraint.js`): `bodyA`/`pointA` and `bodyB`/`pointB` are its
two ties, `length` its length (always given: left out, a joint takes the straight distance between its ends),
`customMeta.jointType` is `'pulley'`, and two fields of the joint's own hold its wheels in order (`via`, bodies) and
which side of each it passes (`sides`). So it is in the world's list with every other joint, and undo, the eraser,
Rewind and a level's Retry find it there.

Everything that goes over joints was looked at for what it takes for granted (two ends, a straight line between
them, a Box2D joint behind it). The list is "What the game does with joints today" below. What follows from it:

- **No Box2D joint.** `box2d/joints.js` `realizeJoint` returns at once for a pulley; both ways a joint gets its
  Box2D joint go through it. Nothing then turns the rope's `pointA` and `pointB` with their bodies
  (`turnJointEnds` goes over Box2D's joints only), so the solver turns them itself after each step, with the
  cosine and sine Box2D holds for the body (`body._b2.c`, `.s`), as `turnJointEnds` does.
- **`via` is not in `customMeta`.** A save writes `customMeta` whole, and a body in it would make `JSON.stringify`
  throw (a body refers to itself), which the autosave swallows: saving would stop without a word. So the wheels are
  written as their places in the save's body list, as `bodyA` and `bodyB` are (`constraintRecord`, `addParts`), and
  copy and paste map them the same way. Scene format 3 and levels' format 4 gain two fields and keep their numbers:
  an older game would load the rope as a rod.
- **One helper names all of a joint's bodies** (its ends, and a pulley's wheels), and the dozen places that today
  ask "is `bodyA` or `bodyB` one of these?" ask it instead. So a rope goes with a wheel that is erased, eaten,
  burnt or blown apart as it goes with a tied body, comes back with it on undo and Rewind, is copied only with all
  its wheels, and keeps its wheels out of portals.
- **A rope waits** while one of its bodies is out of the world, as a joint waits for its Box2D joint: the solver
  skips it.
- **A thing cut in two** (laser, fire, a hole's bite) hands its joints to the piece at each end. Those places make
  the joint again and must carry `via` and `sides` over: one helper that makes a joint again on another body.
- **Only a cable conducts.** Every other joint between two bodies is a branch of the circuit, with no resistance of
  its own. A plain or wooden rope is no branch; a metal one, a cable, is a wire between its two tied bodies (stage 6,
  section 8).
- **Select** works on bodies; no joint can be selected. A rope follows what it is tied to and threaded over: its
  length scales with a selection that holds all of it, as a rod's does, and in the level editor, where nothing has
  moved yet, a rope whose things are moved is measured again, so it stays taut while a level is laid out.
- **Rewind** keeps nothing about a joint. As with rods today, a rope the laser, a blast or its own load snapped
  does not come back on Rewind (the laser's cut is one undo step); one that went with a body does, and one that
  fire parted will (stage 4), by the list fire's let-go joints are kept in.

### 4. What it is not

- **It touches nothing.** It passes through bodies and drops, nothing can rest or roll on it, and it can't snag.
  A level's ropes have to be laid through clear space. A rope bridge stays a rope of beads.
- **It has no weight** and doesn't swing by itself: a slack rope is drawn hanging, and that is drawing only.
- **The wheels turn for show** (see Drawing), except with the winch, later.

### 4b. The hand, and a world standing still (2026-12-19, after play)

Two faults seen in play (a held weight shot back when let go; a great bow of slack) came from the rope's length and
the places of its ends getting out of step, and are closed here, not by another kind of rope:

- **The hand can't stretch a rope.** The hand gives a held body its speed each step, and the rope's pull is a force:
  it stopped that speed only by the step's end, so a weight held 150 px past its rope sat 118 px too low with the
  rope 121 px too long, and shot up 24 to 27 px a step when let go. `holdOnRopes` (`pulley-joints.js`, called from
  `steerGrabbed`) takes out of the hand's speed what would take a rope past its length, for a rope tied to the held
  body and for one over a wheel riding on it; the body slides round on the rope's end. Measured: 0.1 px over at most,
  0.35 px a step after letting go. A block held by its riding wheel can still be turned by the rope under the hand
  and leave the rope up to 43 px long for a moment; that comes back at 3 px a step.
- **Where nothing moves by itself, a rope follows what it is tied to.** Moving a tied body or a wheel with the hand
  or Select measures the rope again (`remeasureRopes`) in the level editor and wherever the world stands still: the
  sandbox before gravity is on, a pause. While the world runs nothing is measured again: a fixed wheel dragged up
  lifts its load.
- **The cap on what is taken back** (above) is for whatever still leaves a rope too long.

The hand is in no replay and no lab scene, so `holdOnRopes` may use the path's drawing maths.

### 5. The tool

One tool, **Pulley**, under More tools, in the sandbox and so in the level editor:

- **Click:** a wheel there (fixed on empty space or on something fixed, pinned on something loose).
- **Drag:** a rope. Press on a body (or on empty space, for a fixed tie), pull it round the wheels it should run
  over, let go on a body (or empty space). A rope over no wheel makes nothing and says why. How the hand's rope
  is read changed on 2026-12-19, after play: see 5b.
- **Its panel:** the wheel's size, what the rope is made of, Breakable. (Stage 2 shows the wheel's size only: a
  control that does nothing would mislead. Breakable comes with stage 3, which makes a rope snap by its pull; wood
  with stage 4, which makes it burn; metal with stage 6, which makes it a wire. Each adds its control to the panel,
  and the rope's material its tool setting, then.)
- **In a level:** `'pulley'` joins `PLAYER_TOOLS` (`js/editor/level.js`), and a tool setting, `pulleyWheels`, says
  whether the player may place wheels (the default) or only thread ropes over the level's own; the rope's material
  is a tool setting too, as the pieces' material is. A wheel is a piece and a rope is a piece. The level's
  own wheels and ropes are the level's: the eraser leaves them, and the laser snaps the level's ropes as it does
  its rods.
- **The level AI** (`js/dev/levelai/actions.js`) records a wheel as a click and a rope as a path, the two kinds of
  action it already knows.

### 5b. The rope in the hand (2026-12-19, after play)

As first built, a drag kept its whole path and every wheel the path came near was threaded, on the side of the
wheel's middle the path passed. In play that was hard to steer: a few pixels decided the side, the side could only
be changed by starting again, and a wheel once crossed stayed crossed. Now (`js/tools/pulley.js`):

- **A taut string.** While it is dragged by hand, the rope is a string held taut from its tie to the pointer, over
  a list of wheels. Each time the pointer moves (in steps of 2 px, so a fast hand goes round a wheel as a slow one
  does) it lets go of the wheels the solver says it has lifted off (`ropePath` leaves them out of a rope's shape),
  then catches the first wheel its last strand has been pulled into, on the side it meets it. So a wheel is
  wrapped by going round it, the way it is gone round, and unwrapped by going back. A wheel the pointer is on is
  neither caught nor let go until the pointer leaves it. The solver takes a rope whose straight strand passes
  clear of a wheel as lifted off, so a rope cannot be wound right round a wheel: there it comes off.
- **What it makes is still a path.** The level AI knows a rope as a path read by `crossedWheels`, and the three
  solutions with ropes are such paths. So the hand's rope is turned into one: the taut rope's own line (its ties,
  where it meets and leaves each wheel, points 5 px apart along each rim, kept 2 px or more apart as a drag keeps
  them), and the rope is made from `crossedWheels` of that line. The line is the action kept for the recorder, so
  playing it back makes the same rope to the last bit (checked: a rope over two wheels, one drawn straight across
  a wheel, and one re-tied in a level). A path played back (pointer id −1) is read as before, with no string and
  no snapping. A wheel within 4 px of the taut line is threaded too, as before (it is ringed while dragging): the
  rope would press on it as soon as something moved.
- **Guides** (`js/render/pulleys.js`, drawing only): the rope letting go would make, in its kind's colour; its
  wheels ringed, with an arrow round each the way the rope runs; the other wheels ringed faintly; a knot or a peg
  at each end; "Pull it round a wheel" while it is over none. With nothing dragged: the wheel a click would place,
  and the ends of the ropes that can be taken, ringed.
- **The middle.** An end pressed or let go within 7 screen px of the middle of the body under it ties to the
  middle (if the middle is on that body); a wheel placed there sits on it too. Not for a path played back.
- **Taking a rope again.** A press within 11 screen px of the end of a rope (not a level's own; Shift starts a new
  rope there) takes that end, the rope still over its wheels. Letting go makes a new rope of the same kind and
  puts it in the old one's place as one undo step (`replaceRope` in `js/scene/editing.js`: the step adds the new
  rope and holds the old one as deleted, so Undo and Redo are the ones the game has). In a level the step carries
  the old rope's stroke, so the piece count does not move, and the press is taken before a piece is asked for, so
  it works with none left. The recorder passes by a rope step whose rope is gone. The new rope has its length as
  it is then and none of the old one's heat or fire.
- **Moving a wheel** (added 2026-12-19): a press on a wheel takes the wheel (Shift: a rope from under it, as
  before). Let go, it is as a wheel placed afresh there would be: fixed on empty space or on something fixed, riding
  on something loose (a new pin; the old one goes), snapped to the body's middle when near, never on another wheel.
  Each rope over it is made as much longer or shorter as its path has become (`length = new path + the slack it
  had`), so a taut rope stays taut and nothing is hauled, also while the world runs; Undo and Redo move it back and
  forth by the same rule (`scene/editing.js` `moveWheel`, a `wheelMove` step). In a level: only the player's own
  wheels (the campaign's pulley levels have none: `pulleyWheels: false`), only before Go, and no piece. For the
  recorder the step says how its pieces would be made now (the wheel as a click at its middle, each rope over it
  as its own taut line), and `capture()` plays a wheel or rope at the last step that says how; a rope that would
  come out as another rope played back (it has let a wheel go, or runs through a wheel it isn't round) makes
  `capture()` throw. Guides: a hovered wheel is ringed with "Drag to move it"; in the hand, the wheel where it
  would go, its ropes as they would run, the old ropes faint, a dashed ring where it is, "Rides on this" or "A
  wheel is in the way".
- **Left out:** a rope made slack on purpose, a key to drop a drag (a drag let go where it began, or over no
  wheel, makes nothing), a wheel that follows the pointer live through a running world.

### 6. Drawing

- **The rope:** straight strands and arcs from the solver's own geometry, drawn on the canvas with the other
  joints (`js/render/constraints.js`, or a `render/pulleys.js` beside it). Slack is shown in the lowest strand, as the curve a
  rope of the strand's length and the slack hangs in between the strand's two ends (a catenary; a narrow loop where
  the ends are above each other). It is drawn through whatever is below it. A cable is thinner and grey; a wooden rope is twisted, and chars as it burns.
- **A wheel** is a body with a look of its own, kept as a picture like the battery and the lamp
  (`js/render/workshop.js`, `bodies-gl.js`). Its spokes turn by the length of rope on one side of it divided by its
  radius, worked out when it is drawn, so drawing keeps and writes no state.
- Checked with `drawlab` as any drawing change.

### 7. Fire (stage 4)

A wooden rope burns. It has no body and no cells, so fire reaches it by a rule of its own, in the materials tick:

- **Catching:** points along the rope, one every 24 px or so, are tested against what burns near them (the heat
  grid's `gatherNear`, burning bodies and drops, lava, the blowtorch's flame). A point in fire for about a second
  lights the rope there.
- **Burning:** the fire runs along the rope both ways at a set speed, as it runs along a long wooden thing
  (`physics/burning.js`), and the place it started parts after a set time. The rope is then gone: its two ends are
  drawn falling away, charred, for a moment.
- **Passing it on:** a burning rope heats what it is tied to and the things its lit stretch crosses, so it can
  serve as a fuse.
- **State:** where it is lit and how far it has burnt, declared in `js/matter/state.js` with what Rewind, Retry
  and a save do with it. That file has no place yet for state on a joint: the stage adds one. No code burns a
  joint today: joints only let go when the body under an end burns through. A rope that fire parted goes on the
  same list as those (`burning.js` `letGo`), so Rewind brings it back.
- A cable doesn't burn. Plain rope doesn't either, like a plain body.

### 8. Electricity (stage 6)

A metal cable is a thin wire between the two things it is tied to (`docs/electricity.md`: joints are already
walked as branches).

- **A branch** between its two ends' bodies, with the resistance of a 3 px wire of its length. A metal wheel it
  runs over could be a node on the way; the wheels have no material in this plan, so they are not.
- **Heat:** `I² R` warms the cable (one heat number on the rope, cooling as bodies do); past metal's `blowsAt` it
  melts through with the snap and the sparks of a blown wire. So a cable is a fuse too, and a short can drop a
  weight.
- **Looks and sound:** the dashes that crawl along live wires crawl along the cable; it glows as it heats.
- Checked with `eleclab`, with new scenes and a baseline taken after it.

### 9. Later: the winch

Not in the first version (decided). The design leaves room for it without a new kind of thing: a rule that the
rope doesn't slip on one wheel (the rope's travel past it equals the wheel's turn times its radius, one more line
in the solver), on a wheel with a pin. A motor on that pin then reels the rope, an electric motor reels it with a
current, and a pin set to Generator makes a current from a falling weight.

## The levels

A new pack of five, **Heavy Lifting**. Sketches only: each is built in the editor, tuned, and gets a saved solution.

- **Dumbwaiter:** the ball on a tray hanging from a rope over a wheel, a basket on the other end. Drop a weight in
  the basket. (Shape.)
- **Two for One:** a cage too heavy for the weight the level allows. Thread the rope under a wheel on the cage:
  half the pull lifts it. (Pulley, rope only.)
- **Cut Loose:** a counterweight holds a drawbridge up. Laser the rope once the ball is on its way. (Laser.)
- **Slow Burn:** a wooden rope holds a gate. Light it far enough away that it parts after the ball has passed.
  (Liquid: lava, or the blowtorch. Needs stage 4.)
- **Sand Lift:** a dispenser fills a bucket with sand, and the bucket lifts the ball's platform. Too little and it
  stops short, too much and it is thrown. (Dispenser.)

**Where the pack goes** (decided 2026-12-19): before Live Wires. Packs are cut by a level's place in the list
(`js/challenges/levels.js`), five at a time, and Live Wires, the last pack, has four levels (111 to 114), so five
levels put after it would have started in its open fifth place.

- The five pulley levels go in before `shortCircuit`, as levels 111 to 115: the 23rd pack, opening at 172 stars.
- Live Wires becomes the 24th, levels 116 to 119, opening at 180: one more number on `STARS_TO_OPEN`, and the new
  title before `'Live Wires'` in `PACK_TITLES` (`js/challenges/packs.js`).
- Its open fifth place takes the cable level of stage 6.
- Progress is kept by a level's id, so no stars are lost. A player with 172 to 179 stars finds Live Wires closed
  again until they have 180; the levels they solved in it stay playable. (Built otherwise: Live Wires stays open for
  a player who had it open. See "Stage 5 results".)
- README's Challenges (the count of puzzles and packs, the stars that open them) and `docs/electricity.md`'s
  stage 6 (the pack's number, its stars and its levels' numbers) are brought up to date with it.

**Liquids in a bucket:** a bucket of drops weighs what its drops' contacts press on it today. Once a kind moves to
the particle solver (`docs/particle-liquids.md`: water in stage 3, the grains last, in stage 5, if they pass their
gate), that weight comes from the solver's pushes, and a level tuned on one may need tuning again on the other. So
the pack uses solid weights and sand, and no level in it hangs on a bucket of water until water has moved.

## The liquid session

Another session is building particle liquids (stage 1, still in its lab: `js/dev/liquidlab/`, `native/liquid/`).

- **No dependency in the code.** A rope acts on bodies; the liquid solver is a module of its own and leaves the
  Box2D build alone. Drops, as bodies now or particles later, don't feel a rope, and a wheel is a body like any
  other to them.
- **One file both will touch:** `js/loop.js` (each adds a call to `physicsStep`: the ropes before Box2D's step,
  the liquid after it). Different lines. Since stage 0 the ropes leave `js/physics/box2d/step.js` alone, where the
  liquid copies the poses coming out. Both sessions commit to `main` in one checkout, so each commit takes only its
  own files, and whoever commits second reads the other's change first.
- **Order within a step** stays: forces in, Box2D, liquid, the rules.

## Stages

Each ends with the labs `[]` and a commit. Sizes are of the work, not promises.

### Stage 0: the solver and its lab (gate). Small to medium.

- `js/physics/pulleys.js`: the solver as section 2 has it, with wrapped geometry, ties off a body's centre, wheels
  on loose bodies and several ropes on one body. It is given ropes by the lab, not yet by the world.
- `addKickAt` in `forces.js` and the spin in `box2d/step.js`. (Built, measured against a force, and taken out: the
  results say why.)
- `js/dev/pulleylab.js`, scenes in the fire lab's harness so `rewindlab` takes them: two weights over one wheel;
  a wheel on the load (2 to 1) and two of them (4 to 1); a load at rest; a table drag; a tray of crates; a snatch;
  a swinging load; two ropes on one body; a rope tied off-centre to a plank.
- **The gate:** a load at rest moves under 0.01 px in 600 steps; a hanging load sits under 1.5 px low and a snatch
  stretches under 8 px; the 2 to 1 and 4 to 1 scenes balance within 5% of the weights they should; two runs are
  equal to the last bit, and so are the PC and the phone (fingerprints, over USB). If the stack scenes are too
  soft, more passes or a pull that counts gravity for hanging bodies are tried here, before anything is built on it.

#### Stage 0 results (2026-12-19)

**Verdict: the gate passes, by a wide margin.** Every scene runs the same to the bit twice, and the same on the phone
as on the PC; the existing labs are all `[]`.

**What was built.**
- `js/physics/pulleys.js`: `makeRope(a, wheels, b, length)`, `stepPulleys(ropes, gravity, passes)` and
  `ropePath(rope)` (for drawing and the lab). A rope is `{ a, b, wheels: [{ body, side, on }], length }`; a tie is a
  point in its body's own frame (turned each step with `body._b2.c`, `.s`) or a fixed point. Its scratch from the
  last step: `C`, `lambda` (the pull, as an impulse a step) and `active` (wheels touched). Only `+ − × /` and
  `Math.sqrt` on the way to a pull; `ropePath` uses `Math.atan2` for drawing only.
- **Built and taken out again (the user's call, 2026-12-19):** `addKickAt(body, fx, fy, at)` in `physics/forces.js`
  (a kick at a point: a spin `_kickW`, rad a step, beside `_kickX`/`_kickY`, with Box2D's spin inertia, a quarter of
  the game's), the spin passed on in `box2d/step.js` beside the kicks, and a switch in the solver to pull by it.
  Only the comparison below used it once the force was kept, so `forces.js` and `step.js` are as they were before
  stage 0. It was never committed; the kick rows of the table can't be run again without writing it back.
- `js/dev/pulleylab.js`: twelve scenes in the fire lab's harness (so `rewindlab` takes them: `rw.check(pl.names())`),
  `run`, `gate()`, `repeats()`, one measure per question (`rest`, `hang`, `snatchStretch`, `balance(n)`, `atwood`,
  `twoRopes`, `swing`, `plank`, `tray`, `table`), and `takeBaseline`/`saveBaseline`/`check` against
  `dev/lab/pulleybaseline.json` (taken, 12 scenes, 15 s each; `dev/lab/` is kept per machine and not in git, as the
  other labs' baselines are).
- `js/dev/firelab.js`: a scene's build may return `before()`, which the harness runs before every step. That is how
  the lab hands the solver its ropes while nothing in `physicsStep` calls it. Scenes without it run as before.

**The gate, scene by scene** (the kept solver: a force, counting what the step adds, two passes):

| Scene | Gate | Measured |
|---|---|---|
| `pulley-rest`: a load of 10 on the floor, the rope taut to a counterweight of 5 | moves under 0.01 px in 600 steps | **0 px** (steps 60 to 660); counterweight 0 px. The rope sits 0.059 px slack. In the first 60 steps the box settles onto the floor by 0.17 px, the same with no rope at all (it comes to rest turned by 0.008 rad) |
| `pulley-hang`: two weights of 10 over one wheel | sits under 1.5 px low | **0 px**; the rope pulls exactly 10 |
| `pulley-snatch`: 42 falls 80 px of slack into a load of 5 | stretches under 8 px | **1.17 px** at most |
| `pulley-snatch-fixed`: the same into a fixed tie | (the same) | **1.17 px** |
| `pulley-2to1`: a load on a wheel | balances within 5% | **0.000%** (balances at 5.8621 against 5.8621); speeds up at 100.0% of an ideal pulley's rate |
| `pulley-4to1`: a block and tackle, two wheels on the load | balances within 5% | **0.000%** (3.3621 against 3.3621); 100.0% of the ideal rate |
| every scene, two runs | equal to the bit | **equal** (`repeats()` is `[]`) |
| PC against phone | equal fingerprints | **equal**, all twelve scenes |

How balance is measured: the counterweight at 0.9 and 1.1 of what should balance; the load's speed-up over 90 steps
times what it drives (load + n² × counterweight) is a straight line in the counterweight, and where it crosses 0 is
the counterweight that balances. Its slope is set against n times what a free box beside it falls at: the game's air
friction (0.015 a step) takes about a third of any speed-up over 60 to 90 steps, so raw speed-ups read 67 to 78% of
the ideal; against the free box they read 100%.

**The other scenes:**
- `pulley-atwood` (10 against 8.2 over one wheel): 100.0% of an Atwood machine's speed-up.
- `pulley-two-ropes` (a load of 10 hung by two ropes to counterweights of 5): each rope pulls 5.000; the load sits
  0.004 px low and turns 4e-6 rad over 600 steps. With one pass it sat 0.087 px low, with four 0.000.
- `pulley-tray` (a tray and three crates hung by its two ends, two ropes to one counterweight of 1.3 times it):
  rises 251 px, tilts 0.0035 rad, the crates slide 0.035 to 0.049 px on it, the ropes overshoot 1.40 and 1.15 px at
  most (2.79 and 1.22 with one pass, 1.17 and 1.14 with four).
- `pulley-table` (a crate of 5 dragged over a table by 3 falling past a wheel at its corner): 144.5 px in 2 s,
  the rope between 0.012 px slack and 0.089 px long.
- `pulley-plank` (a plank tied by one end, let go lying flat): it swings down and hangs at −1.5698 rad (−π/2 is
  −1.5708); the rope overshoots 1.78 px at most while it swings, 0.0001 at the end.
- `pulley-swing` (a load let go far out, its strand bent round a peg on the right, a second peg on the left): it
  lifts off the right peg at step 77, catches the left one at 91 and lets it go at 191. The rope's overshoot at those
  steps goes 0.192 → 0.195, 0.203 → 0.196 and 0.070 → 0.063 px: the path's length doesn't jump when a wheel is
  touched or left. 0.43 px at most over the swing.
- `rewindlab` on the twelve scenes: no field to do with ropes. What it lists (`state.stepCounter`, `body.cornersAt`,
  one `angle (last bits)`) it lists in most of the game's scenes too (`dev/lab/rewind-stage2-final.json`: 215 of 237
  for `cornersAt`). Five of the twelve continue the same after a restore, the others part by up to 0.16 px, as
  scenes do that Box2D keeps state for.
- **Cost:** 1.3 µs a step for one rope over one wheel, 2.1 µs for the block and tackle, 1.2 µs for the tray's two
  ropes, on the PC. Not measured on the phone, whose script runs without the optimiser (about 150 times slower for
  plain loops, so a few hundred µs at most for a level's ropes: to measure in stage 1).

**Kick or force, and counting what the step adds.** The four ways were measured on the same scenes:

| | resting load moved, steps 60 to 660 | hanging rope long by | 2:1 off by | 4:1 rope long at balance | snatch |
|---|---|---|---|---|---|
| kick (the plan's, the console test's) | 0.193 px | 0.746 px | 0.35% | 1.87 px | 0.75 px |
| kick, counting the step | 0.195 px | 0.088 px slack | 0.04% | 0.22 px slack | 0 px |
| force | 0 | 1.187 px | 0.56% | 2.97 px | 1.53 px |
| **force, counting the step (kept)** | **0** | **0** | **0.000%** | **0** | **1.17 px** |

- A kick is speed given at the start of Box2D's step. On a load resting on the floor it lifts the load off its
  contact for the first substep, friction lets go, and the box (resting turned by 0.008 rad) shuffles sideways
  0.0003 px a step, whichever way the rope pulls: tied at its middle it shuffled 0.45 px. As a force the pull is
  spread over the substeps as gravity is, so the contact never lets go. `forces.js` already says so: a push that
  has to cancel gravity goes through `addForce`.
- Counting the step: the pull is sized so that the speed along the rope at the end of the step is right, gravity
  and the forces already given this step included. A hanging load is then held where it is, not 0.75 px low. A load
  the floor holds up is not known to the solver, which would pull to stop it falling as well; the rope then sits a
  few hundredths of a px slack (0.059 px in `pulley-rest`, as worked out on paper), where the slack rule holds it
  still. This is the plan's "a pull that counts gravity for hanging bodies", made for every body, with no state.
- Two passes kept, as the plan has it. Four make two ropes on one body exact (0.004 → 0 px over 600 steps) for
  about 1 µs more a rope; one is visibly soft (0.087 px).
- A kick holds a swinging body tighter (the plank's rope 0.55 px long at most against 1.78 px). If a later scene
  needs that, the two could be mixed (the step's own part as a force, a snatch's part as a kick), with the kick at
  a point written back; nothing here asked for it.

**Rules chosen for wrapped geometry** (the plan left them open):
- **Sides:** a wheel's side is +1 when the rope goes round it clockwise on the screen (over the top, moving right).
  Each strand is the tangent between two circles of signed radius side × radius, a tie being a circle of radius 0:
  an outer tangent when two wheels have the same side, a crossing one when they differ, with one formula.
- **Lifting off:** a wheel is touched unless the straight strand between its two neighbours passes it on the side
  away from the rope's. Untouched wheels are left out, the farthest off first, one at a time, until every wheel left
  is touched; one left out is not looked at again in that step. The rule is read from the strand's side, not from
  the wrap's angle, so a load that swings far round a wheel it no longer touches isn't taken to wrap it the other
  way. At the moment of touching, the strand is tangent to the wheel and both paths have the same length, so the
  length doesn't jump (measured above).
- **The wrap's angle** is read in [−π/4, 7π/4): a rope can wrap a wheel up to 315°; a touched wheel whose wrap
  reads a little below 0 (rounding at the moment of touching) wraps 0.
- **A tie inside a wheel's rim, or wheels that overlap:** the strand has no length and leaves the rim at the point
  nearest the other end, along the line of their centres. Its length is continuous as the tie crosses the rim; inside,
  the pull's direction is the rim's tangent, not exact, which only matters while a tie is inside a wheel.
- **A wheel pinned to a loose body:** the body and every loose wheel pinned to it are one unit (each wheel a point
  mass at its pin, since a wheel turns freely on it). The pull is sized for the unit's mass and spin inertia about
  its common centre, given to the body at the pin, and each wheel takes back what moves it with the rest, so body and
  wheels leave the step at one speed and the pin has nothing to correct. The 2:1 and 4:1 balances above are exact
  because the wheels' mass is counted this way.
- **The arctangent:** three halvings and nine terms of the series. Against `Math.atan2` over two million angles the
  worst difference was 9e-16 rad, so a rope's length can't creep from it.

**The phone.** The Honor Magic V2 (Chrome 159, Advanced Protection on as the user keeps it, Thermal Status 0) loaded
this checkout from the PC's dev server through `adb reverse`, held a screen wake lock, and ran `pl.fingerprints()`
scene by scene over the DevTools protocol: all twelve fingerprints equal `dev/lab/pulleybaseline.json`, taken on the
PC. The twelve scenes, 900 steps each, took 3.6 s there (140 to 360 ms a scene, Box2D included).

### Stage 1: the rope and the wheel in the world. Medium.

- First, with no pulley anywhere yet: the two helpers of section 3, and every place in the list below changed to
  use them. No behaviour changes, and every lab stays `[]`.
- The joint (section 3): `realizeJoint` skips it, the solver takes its ropes from the world's list and turns their
  ends, the wheel body and its look, the rope's drawing, slack.
- Saves, share links, levels' files, copy and paste, undo and redo, the eraser, Rewind, Retry, Select's move, turn
  and scale, a wheel or a tied body being removed. One site at a time from the list below.
- `pulleylab` builds its scenes through the world now; its baseline (`dev/lab/pulleybaseline.json`) is taken here.

#### Stage 1 results (2026-12-19)

**What was built.**

- `js/physics/joint-bodies.js`: the two helpers of section 3, `jointBodies(c)` (ends and a pulley's wheels) with
  `jointTouches(c, set)` and `jointAllIn(c, set)` (a missing end counts as in), and `remakeJoint(c, options)`, which
  makes a joint again on another body carrying `via` and `sides`. Every site below uses them. With only them in
  (before any pulley code), every lab was `[]` and the old pulley lab's `check()` too.
- `js/physics/pulley-joints.js`: `makeWheel(x, y, r, on)` (a circle body of no material, `customMeta.pulleyWheel`;
  fixed when `on` is empty space or a fixed thing, otherwise loose and pinned by its centre to `on` with a hidden pin
  joint, `customMeta.wheelPin`, the two sharing a collision group), `makePulley(a, wheels, b, length)` (the joint;
  the length is the path's when not given), `stepWorldPulleys()` and `turnRopeEnds()`, `pulleyPath(c)`,
  `distanceToRope(c, p)`, `wheelTurn(wheel)`, `remeasureRopes(set)`. The ropes and each wheel's pinned-to body are
  read from the world's joint list again whenever `worldVersion()` changes: a wheel rides on the other body of any
  joint to it that is a pin (length under 0.5, stiffness 0.5 or more), so a wheel pinned by the game's own pin tool
  would ride too. A rope keeps its ties in its body's frame in a scratch object (`c._rope`), worked out again from
  `pointA`/`pointB` only when the body or the point changed (by Select, a load, a cut): the ends are turned with
  the body's `_b2.c`/`.s`, so nothing creeps from step to step. A rope with a body out of the world waits.
- `realizeJoint` returns at once for a pulley. `physicsStep` (`js/loop.js`) calls `stepWorldPulleys()` last before
  Box2D's step (after `stepBlasts()`), and `turnRopeEnds()` right after it, so the joint's ends are where the bodies
  are for whatever reads them. The liquid session's call after Box2D's step goes after those.
- Drawing (`js/render/pulleys.js`): the rope as strands and arcs from `ropePath`, a dark edge under a pale cord; slack
  (length over the path's) as a sag of the lowest strand, the way gravity pulls, `sqrt(3·L·slack/8)` deep at most
  160 px; tie dots. The wheel: rim, groove, face, five spokes turned by the body's angle plus the rope's length on
  its incoming side over the radius, worked out at each draw from the path, so drawing writes nothing; a dashed ring
  when fixed. WebGL leaves the wheel to the canvas (`bodies-gl.js` lookOf). The look is a first one: stage 2 may
  want it tuned once the tool makes them.
- `js/dev/pulleylab.js` builds its scenes through the world (real wheel bodies and joints, no `before()` hook; the
  fire lab's hook stays, unused) and has four new scenes: `pulley-save` (saved and loaded at 1 s), `pulley-erase`
  (the eraser at the load's wheel at 1 s), `pulley-rewind` (the light weight eaten at 1 s, Rewind 1.5 s back at 2 s),
  `pulley-paste` (all of it copied and pasted 320 px over at 0.5 s), and `inWorld()`, which reads what those, a
  partial copy and Undo/Redo of Select's delete do to the ropes.

**The checklist, as done** (where it differs from "What the game does with joints today"):

- `detachConstraints`, `removeEntities`, ground holes' `putIn`, Rewind, redo, `restoreDeleted`, `restoreLetGo`,
  `collectConstrainedBodies`: as planned, through the helpers.
- `swapIn`, `reattach` (wells): `remakeJoint`. `tools/swap.js` `swapBody` also retires a rope threaded over the
  body it cuts (a wheel), so the tools' Undo brings the rope back with the wheel; stage 3 decides what they should do
  to a wheel. `tools/hammer.js:50` is unchanged: it only breaks burning or charred bodies, and a wheel has no material.
- Saves, share links, level files, copy and paste: `constraintRecord` writes `via` as body indexes and `sides`;
  `serializeParts` keeps a rope only when all it holds is in the selection; `addParts` reads them back and drops a
  rope one of whose wheels is missing. `clipboard.js` needed no change: a rope's fixed tie moves with the paste as
  any fixed end does.
- Select: a rope's fixed ties move, turn, scale and flip only when everything it is tied to and threaded over is
  selected (a lone tied body moved leaves the fixed tie where it is); scale multiplies the length under the same
  rule; mirror flips the ends on flipped bodies and negates the side of every flipped wheel. After each of move,
  turn, scale, mirror and `putPose` (Reset Pose, Retry) the ends are turned, and in the level editor a rope whose
  things were moved is measured again (`remeasureRopes`), so it stays taut as a level is laid out.
- The eraser: a rope is hit near any strand, but not over one of its wheels: there the wheel is erased (its pin is
  passed by), and the rope goes with it. Erasing a body is not an undo step in this game, before as now.
- Skipping a pulley: `realizeJoint`, electricity (`sourceTouches` and the branch loop), the laser's `cutJoints`
  (stage 3 gives it the path), `mechanisms.js` (Breakable's stretch). `jointStretch` itself is only called from there.
  Blasts are unchanged: `JOINT_HOLDS` has no line for a pulley, so it never snaps. Fire's `releaseBurntJoints`,
  `scaleBody` and `frameMoved` are unchanged (ends only; a wheel never burns). Retry (`challenge.js`) needed nothing.

**Checks** (browser pane, stepped from the console):

- `pulleylab`: the twelve stage 0 scenes' fingerprints are **equal to the stage 0 baseline** (`check()` against it
  was `[]` before retaking): the wheel is the same circle body as the lab's, made in the same order, the tie's frame
  offset is worked out with the same sums, nothing in these scenes gives a force between where the lab's hook ran (before the step) and where the step now
  calls the solver, and the id the rope's
  joint now takes moves no body (the fingerprint reads the bodies' motion, not their ids).
  Baseline taken again for all sixteen scenes, `check()` `[]`, `repeats()` `[]`. `gate()` gives stage 0's numbers
  (2 to 1 and 4 to 1 balance exact, Atwood 100%, rest 0 px after the first second, two runs equal).
- `inWorld()`: a save loaded again has the rope over the loaded wheels at the same length (993.2272), and the riding
  wheel finds its load again; the eraser at the load's wheel takes the wheel, its pin and the rope (1 → 0 ropes,
  2 → 1 wheels, 1 → 0 pins); Rewind brings the eaten weight back on its rope, which pulls again; the pasted copy
  runs over wheels of its own at the same length; a copy without the fixed wheel copies no rope; Select's delete of
  the wheel, Undo, Redo, and of a tied body and Undo: the rope goes and comes back each time, and runs on.
- `rewindlab.check(pl.names())`: 16 scenes, errors `[]`, unexplained `[]` (what isn't restored is what isn't in any
  scene: the step counter and corners' cache). The rope keeps nothing from step to step that Rewind would need: its
  pull starts from 0 each step, and its ties are worked out from the joint.
- `holelab.check()`, `checkLevels()`, `firelab.check()`, `eleclab.check()`, `checkSolutions()`, `mattercheck.check()`:
  all `[]`. statecheck's `lists()`, `check()` and `saves()` and the full `rewindlab.check()` (241 scenes) are not
  `[]` on this checkout before the change either (statecheck compares with an old commit, rewindlab has 21 clean
  scenes and `preset:cradle` unexplained): each result is **identical** to one taken with the helpers only, before
  any pulley code (`dev/lab/pulley-s1-ref.json`).
- `drawlab.checks()` in a freshly loaded page: all five `[]`, no module failed. `pair(scene)` (WebGL bodies against
  the canvas, `fewest: 1` so WebGL draws these small scenes): `pulley-tray` 0.000% of pixels off by more than 32
  (0.132% off at all, largest 48), `pulley-swing` 0.000% (0.041%, largest 46), `pulley-rewind` 0.000% (0.050%,
  largest 28), noise 0.000% in each: wheels and ropes are drawn on the canvas over either.

**By hand** (sandbox, from the console): a 2 to 1 (load 10, counterweight 6) and an Atwood (10 against 8.2 with 60 px
of slack) made with `makeWheel` and `makePulley`. Drawn as meant: strands, arcs round each wheel, the spoked wheels,
the fixed ones ringed, the slack bowed in the lowest strand until gravity took it up; the big wheel's spokes turn
as the rope runs. The load rose half as far as its counterweight fell. Saved and loaded (`serializeScene`,
`deserializeScene`), and loaded from a real `#scene=` share link in a fresh page: both ropes back, same lengths,
sides, ends and wheels. Copy and paste through the clipboard (`setSelection`, `copySelection`, `pasteClipboard`):
the copy's rope over its own wheels, its fixed tie moved by the paste's offset; Undo took it away, Redo brought the
same rope back; a selection without the fixed wheel pasted no rope. The eraser on a riding wheel took it, its pin
and its rope. Rewind across the light weight being eaten brought weight and rope back, pulling. Select: moving,
scaling (length ×1.5) and mirroring (sides flipped) the whole 2 to 1 left it taut; moving its counterweight alone
left 40 px of slack in the sandbox and none in the editor. The laser through a tied body moved the rope to the piece
holding the tie; Undo put the body and the rope back. The laser through a wheel cut it and took the rope; Undo
brought both back.

**Not done or not verified.** No tool, so nothing by mouse or touch (stage 2). The phone was not run for stage 1.
Retry was not tried by hand (no level has a pulley yet). A rope that runs through a portal's mouth isn't handled
(portals only keep a body joined to a rope from being teleported, as with any joint). The laser, blasts, Breakable
and the tools on a wheel stay stage 3's: for now a beam crosses a rope without cutting it, a blast never snaps it,
and a wheel the laser cuts takes its rope with it until Undo.

### Stage 2: the tool, the editor, the level AI. Medium.

- The Pulley tool and its panel (section 5), the loupe and tap-on-lift on phones, the toolbar's overflow.
- `PLAYER_TOOLS`, the tool setting for wheels, piece counting, the pause menu's note, the level's own pieces locked.
- The level AI's recorder and player; a level with a pulley replays from its solution file.
- README: Controls, Toys, Level editor, Code layout.

#### Stage 2 results (2026-12-19)

**What was built.**

- `js/tools/pulley.js`: the Pulley tool. A press that lifts within 8 world px (12 screen px by touch) of where it
  went down is a click: it places a wheel of the panel's size where it lifts (`makeWheel`), fixed on empty space or
  on something fixed, riding (pinned by its centre) on something loose. A drag threads a rope: it is tied to the
  topmost body under the press (arena walls, wheels and liquid skipped) or to empty space, and the same where it
  lets go. The wheels it crosses are found on the drag's **segments**, not its points: a run of segments that comes
  within the wheel's radius + 4 px of its middle is one crossing, and its side is the sign of the cross product at
  the segment closest to the middle (+1 = the rope passes clockwise, as `sides` reads). A run that starts at the
  press or ends at the release on that very wheel is not a crossing (a rope can't be tied to a wheel), and the same
  wheel twice in a row counts once. Points closer than 2 px to the last kept one are dropped. Then `makePulley` with
  the ties carried to where the bodies are now. A drag that crosses no wheel makes nothing and says so in a toast,
  and so does a click on a wheel that is already there. Each wheel and each rope is one Undo step (`addDrawn`).
  While dragging, the rope is drawn taut over the wheels crossed so far (`drawRopePreview` in
  `js/render/pulleys.js`, from `ropePath`), dashed before the first wheel; the hover shows the next wheel's size.
- Its panel (`#pulleyOptions`): the wheel's size only, `WHEEL_R_MIN`–`WHEEL_R_MAX` (10–40, default 16), and a line
  on how a rope runs. Rope material and Breakable are not there: stage 3 adds Breakable, stage 4 wood, stage 6
  metal, each with its control (section 5 says so).
- Phones: the loupe shows on press and goes on lift as for every drawing tool; a tap places the wheel where the
  finger lifts; the drag's preview shows in the loupe. The button sits in More tools (`data-overflow="5.72"`, after
  the Lamp), which moves it into the overflow as for the other tools.
- Levels: `'pulley'` in `PLAYER_TOOLS` and in the level settings' tool list; the tool settings `pulleyWheels`
  (may the player place wheels; default true) and `pulleyWheelR` (the size the level gives, in
  `WHEEL_R_MIN`–`WHEEL_R_MAX`; default `WHEEL_R`), shown in the settings modal when the level gives the Pulley and
  stored only when they differ from the default. A wheel is a piece and a rope is a piece (the existing count: one
  action that grew the history). With wheels forbidden a click says "This level has its own wheels: drag a rope
  across them" and uses no piece. The level's own wheels and ropes can't be erased in play (the eraser skips them;
  a wheel was already locked as a level body). The pause menu's note says which of the two the level allows.
- Level AI: a wheel is recorded as `{ tool: 'pulley', args: [x, y] }` and a rope as `{ tool: 'pulley', args:
  [x0, y0, …, xn, yn, xn, yn] }` (`capture()` takes it from the history entry's `pulleyAction`). The player plays
  them through the ordinary pointer path; the solver knows the Pulley as a path tool (`FAMILY.pulley = 'path'`).
- README: Controls, Phones, Toys, Level editor (settings and the level's own pieces), Level AI (the recording),
  Code layout (the tool and a Pulleys bullet).

**The checks.** On the browser pane, port 8139, the PC.

| Check | Result |
| --- | --- |
| `pulleylab.gate()` | every measure as in stage 0 (rest 0 px, 2:1 and 4:1 off by 0%, Atwood 100%, snatch 1.1668, two runs equal) |
| `pulleylab.repeats()`, `check()` | `[]`, `[]` (the baseline was not retaken) |
| `holelab.check()`, `checkLevels()` | `[]`, `[]` |
| `firelab.check()` | `[]` (135 s) |
| `eleclab.check()` | `[]` |
| `checkSolutions()` | `[]` |
| `mattercheck.check()` | `[]` |
| `drawlab.checks()` | `failedModules`, `holes`, `levels`, `fire`, `solutions`, `matter` all `[]` (a fresh page) |
| `rewindlab.check()` | the committed code and this stage's, copied under `dev/lab/` and run in one tab: equal in every field of all 241 scenes (no errors, 22 clean, 49 same continuation, `preset:cradle` unexplained in both) |

**By hand** (mouse unless said; pointer events sent to the canvas at world points):

- Sandbox: a riding wheel on a wood crate and a fixed wheel in the air. A 2-to-1 from the static ceiling, under
  the riding wheel (side −1), over the fixed one (+1), to a counterweight: length 942.7176707438886; with gravity on
  for 60 steps the load rose 24.3 px while the counterweight fell 38.9. A rope over two fixed wheels between two
  loose blocks: sides [1, 1], length 1053.988771004084.
- A drag that crossed no wheel made nothing and showed its toast; a click on a wheel showed "There is a wheel here
  already". The preview of a rope under a wheel between two points below it was drawn straight, as the solver lifts
  it.
- Undo ×3 and Redo ×3 took away and brought back the rope, the wheels and the riding wheel's pin.
- Eraser: on a strand it took the rope; on a wheel the wheel and its rope; Undo brought them back.
- Select: five bodies boxed and moved by (+60, −40) kept the rope's length and its path taut.
- Ctrl+C / Ctrl+V: a copy with its own wheels and the same length; Undo and Redo of the paste.
- Rewind 1.5 s across a rope made while running: the rope stays (Rewind doesn't follow joints, as with rods).
- A share link reloaded (`#scene=`) and the autosave reloaded gave the same rope (1045.2650209800806, sides [1]).
- Touch, mobile preset (375×812, played upright): the loupe on press, gone on lift; a jittered tap placed the wheel
  where it lifted; a finger drag showed the taut preview in the loupe and made a rope of length
  942.7176707438886, the mouse's to the last bit.
- Editor level (a wall beam, three crates, two fixed level wheels, a level rope over one of them), tools
  `['pulley']`, wheels unticked in the settings modal (stored `{ pulleyWheels: false }`), 3 pieces, par 2. Played
  from the editor: a click said "This level has its own wheels" and used no piece; a drag over the second level
  wheel made a rope, 1 of 3 used; the eraser left the level's rope and wheels and took the player's rope; the pause
  menu's note read "Pulley: drag a rope across the level's own wheels (no new wheels in this level)" with "1 of 3
  pieces used · par 2". `capture()` gave one pulley action (200 args); played back twice on a fresh load it gave a
  rope equal in every field (length 542.8437153409365, ties, bodies, sides [1]).
- The same level with wheels allowed and 5 pieces: a riding wheel on a crate (1 piece), a fixed wheel (2), a rope
  from the beam under the riding wheel and over the fixed one to another crate (3; length 1516.3425234484118).
  `capture()` gave three actions ([x, y], [x, y], 516 args); played back on a fresh load every wheel, pin, rope and
  the piece count were equal to the original; two runs of 300 steps after Go left all 12 bodies at equal positions.

**Seen in review** (the pane's own mouse: one click, one drag, the Undo and Redo buttons). A fixed 16 px wheel
between a wood block of 1.37 and a stone of 5.92 at its height, a rope dragged straight from one across the wheel
to the other (side +1, length 160.22). Undo and Redo took the rope and the wheel away and brought them back. With
gravity on, the stone fell and pulled the block up against the wheel, then **over the top of it**: the rope came off
the wheel (as the solver's lift-off rule says it must once both ties are on one side) and both fell to the floor.
The rope was up to 2.2 px too long while the block was wedged on the wheel. So "a load pulled all the way up stops
against the wheel" (section 1) holds only when the pull is modest: stage 5's levels need a stop above the load, a
bigger wheel or a closer match of weights wherever a load can reach its wheel.

**Deviations, and why.**

- The recorded rope path keeps full precision (not rounded) and repeats its last point. The player cuts a path
  into 3 px steps by `p + (q − p)·k/n`, which misses the exact last point about one time in five; repeating it makes
  the replay end exactly where the drag let go, and deciding crossings on segments makes the cut-up path cross the
  same wheels on the same sides. Everything that decides what is made uses + − × / and `Math.sqrt` (and the
  solver's own `angleOf` for the length); `Math.atan2` is used only by drawing.
- A click is told from a drag by the tool itself: under 8 world px from the press by mouse, 12 screen px by touch
  (a finger never stays still). The Pulley is not one of the loupe's aim tools: a tap places the wheel where it
  lifts, like the other tap tools.
- `pulleyWheelR` is a tool setting too (the brief named only the wheels' yes/no): a level can then fix the size of
  the wheels it lets the player place, which stage 5's levels will want.
- The kaleidoscope is ignored by the Pulley (one wheel, one rope), as by the joint tools.
- The ties may go to the golden ball and to any of the level's bodies, and a player's wheel may ride on a level
  body: that is how a pulley level is played.
- The level settings modal threw ("undefined is not iterable") on the committed code for any level, because
  `TOOL_CHOICES` in `js/ui/screens/editor.js` lacked the Battery, Zap and Lamp that `PLAYER_TOOLS` has; they were
  added with the Pulley.

**Not done or not verified.**

- No phone was run. Still to try on a real one: tap and drag by finger (how easy a wheel is to cross, and the
  12 px tap), the loupe showing the rope's preview, the Pulley in the toolbar's overflow, and a captured pulley
  level's replay fingerprints on the phone against the PC's.
- Retry with a player's rope wasn't tried by hand.
- Already so before this stage, not changed: erasing a piece in a level doesn't give it back (only Undo does), and
  the eraser in play removes the level's own rods and chain links (only its ropes are locked now).
- No level in `levels/` has a pulley yet (stage 5), so `checkSolutions()` holds none.

### Stage 3: what cuts and breaks it. Small to medium.

- The laser snaps a rope it crosses (the path, not the straight line between its ties). Blasts snap it by
  `JOINT_HOLDS`. Breakable by its pull. The hammer, drill and laser on a wheel.
- A snapped rope's two ends are drawn falling away.

#### Stage 3 results (2026-12-19)

**What was built.**

- **Where a rope is, deciding with + − × / and `Math.sqrt` only.** `js/physics/pulleys.js` has `ropeShape` (the
  solver's own nodes, strands and wraps, with the lift-off rule, and no `Math.atan2`: `ropePath` now builds on it and
  adds the drawing's angles), `ropeCrossing(rope, p, q)` (where segment p–q first crosses a strand or the arc round a
  touched wheel: `{ x, y, t, s }`, s px along the rope from tie a) and `ropeNearest(rope, p)` (the nearest point of
  the path: `{ d, x, y, s }`). A point of a rim is on the arc when the rope's direction there, read against the
  incoming strand with the solver's own `angleOf`, is between 0 and the wrap, the way `tracePath` reads a wrap.
  `pulley-joints.js` wraps them for a joint (`ropeCrossingOf`, `ropeNearestOf`), from the joint's own ends as
  `pulleyPath` reads them.
- **The laser** (`cutJoints`): a rope the beam crosses is taken out of the world and into the shot's undo record with
  the rest of the shot (`retire`), so Undo brings it back and Redo takes it again. The level's own ropes snap as its
  rods do (`cutJoints` never looked at `levelLocked`). The beam's ends are given as the pointer gave them, not the
  normalised line of `beamOf`.
- **Blasts** (`snapRopes` in `js/physics/blast.js`): each step, for each wave, every rope whose nearest point the front
  passed this step snaps if the speed the wave gives a 12 px plank face on there (`KICK × cube × pressure`, the push's
  own reference) is over `JOINT_HOLDS.pulley`. Nothing in it uses `Math.cbrt` or `Math.pow` (which the wave's own
  front does): "the front has passed d" is `d⁵·steps² ≤ reach⁵·t²`, and the speed outside the fireball is
  `KICK·Z0²·E/edge²`, inside `KICK·cube`, compared as cubes. It reads the wave's own `E`, `half`, `reach` and `steps`,
  which every body the wave hits reads too. `snapJoints` skips pulleys (their line is snapRopes'), and `breaksHere`
  now skips wheels.
- **Breakable**: a rope with `customMeta.breakLoad` (a plain number, so saves, copies, share links and level files
  carry it) snaps when its pull this step, `−lambda` over `LOAD_UNIT` (the pull of a weight of 1 under the game's
  gravity, a constant: `REALISTIC_GRAVITY_Y × REALISTIC_GRAVITY_SCALE × (1000/60)²`), passes the load. The solver now
  keeps the step's forces until every rope is solved (`owe`, `payOwed`: given in the order they were made, so the
  bodies' sums are the same to the bit, and the pulley lab's 16 old scenes were `[]` before and after); a rope over
  its load is left out and the step solved again without it (and without any other that then passes its own), so a
  snapping rope gives nothing in its last step. `stepPulleys` returns the ropes that snapped; `stepWorldPulleys` takes
  them out of the world, as `mechanisms.js` takes out a stretched rod (which skips pulleys, and says where they
  break). The panel has a switch and a load (1 to 200, 20 to start); the tool settings `pulleyBreakable` and
  `pulleyLoad`; the settings window shows them under the player's pulleys; the pause menu says "Your ropes are
  Breakable: one snaps when it pulls harder than N". A Breakable rope is drawn pink, as a Breakable rod is.
- **Wheels**: `workable` (`js/tools/swap.js`) says no to a wheel, as it does to a magnet or a fan, so the laser passes
  it, the drill leaves it whole, and the hammer knocks a loose one and thuds on a fixed one. `swapBody` is never
  handed a wheel now, and stage 1's stopgap there (a wheel cut takes its rope until Undo) is taken out.
- **A snapped rope's ends** (`noteSnapped` in `pulley-joints.js`, `drawSnappedRopes` in `render/pulleys.js`, drawn
  after the joints): the laser, a blast and a rope's own pull all note the rope before it leaves the world: its path,
  where it parted (where the beam crossed, the point nearest the blast, the middle of the longest strand for its own
  pull), and for each half its tie in its body's frame and the wheels it had run over. For one second each half is
  drawn from its tie over those wheels (the solver's path, through the bodies as they are now) and then as a loose
  tail that swings from the way it ran to hanging down and fades; when the tied body has pulled more rope over the
  last wheel than there was, it runs off that wheel. A puff of fibres where it parted. The list is the drawing's own
  (`snappedRopes`, emptied by Clear and Retry); nothing the simulation reads.
- **`js/dev/pulleylab.js`**: eight scenes (`pulley-laser-strand`, `-arc`, `-wheel`, `pulley-blast-near` (90 px),
  `-far` (200 px), `pulley-break` (the snatch, load 100), `pulley-holds` (the snatch, load 140), `pulley-wedge`), and
  `snaps()`, `loads()`, `blastReach()`, `levelRetry()`. Baseline taken again for all 24.

**Numbers chosen, and why.**

- **`JOINT_HOLDS.pulley = 5.5`**, the rod's. Measured with `blastReach()` (a bomb at the defaults, E 1.5): two wood
  boxes on the floor joined by a rod snap out to 125 px and hold at 130; by a chain link out to 170, hold at 175; a
  rope (snapRopes, 5.5) out to 135, holds at 140 (138 by the formula). A rope solved by the game is a strong line like
  a rod, not a string of beads, and it is long, so a looser line would have it snapped by most bombs in a level. With
  chain's 3 it would reach 187 px; with weld's 8, 115.
- **A Breakable rope's load is the weight it holds still**, and one step over it snaps it: no count is carried, so
  there is nothing for Rewind, Retry or a save to restore. What a load means, from `loads()` (pull as a mass held):

| What pulls | Pull |
|---|---|
| a weight of 1 / 5 / 10 / 42 hanging still | 1 / 5 / 10 / 42, exactly |
| `pulley-snatch`: 42 falls 80 px of slack and lifts a load of 5 off the floor | 113.0 at the first jolt (step 41), 137.3 at most (step 206) |
| `pulley-snatch-fixed`: the same into a fixed tie | 960.8 (step 41) |
| `pulley-wedge`: a block of 1.37 dragged into a 16 px wheel by a stone of 5.92 (stage 2's review) | 34.4 the step the block hits the wheel (32); 9.3 while it is wedged, the rope up to 4.6 px too long; it goes over the top at about step 76 |
| `pulley-atwood`: 10 against 8.2 (9.0 while moving) | 29.7 at most (the heavy one lands, step 255) |
| `pulley-tray`, `pulley-plank`, `pulley-swing` | 12.5, 19.4, 5.8 at most |
| `pulley-rest`: a load of 10 on the floor against 5 | 6.67 in the first step (the solver doesn't know the floor), then 5 |

  So a load sets what can hang from a rope, and a jolt pulls several times more: a puzzle about weight works with
  loads, and one about a dropped weight works too, but it needs the load set against that drop (tested by the level's
  maker). The two lab scenes show the edge: the snatch snaps a rope of load 100 at its first jolt (pull 113.0) and
  doesn't snap one of 140 (137.3 at most, 98% of it). The wedge's spike is the block hitting the wheel, a real jolt,
  not the solver's error: while wedged the overshoot adds only 9.3 − 5.92 to the pull.

**Checks** (browser pane, port 8137, the PC):

| Check | Result |
|---|---|
| `pulleylab.check()`, the 16 old scenes, before retaking the baseline | `[]` (on the committed code, again after the forces were deferred, and again before the retake) |
| `pulleylab` baseline retaken for 24 scenes; `repeats()`; `check()` | `[]`, `[]` |
| `pulleylab.gate()` | stage 0's numbers: rest 0 px over steps 60 to 660; hang C 0, pull 10; snatch 1.1668 px, into a fixed tie 1.1728; 2 to 1 and 4 to 1 off by 0%, slope 100%; atwood 100%; two ropes 5 and 5; swing 0.43; plank −1.5698; tray 251.373; table 144.544; two runs equal |
| `snaps()` | laser across a strand: snapped at step 61, noted for drawing; across the arc: the same; through the wheel's middle: no snap, wheel whole; bomb at 90 px: snapped at step 61; at 200 px: held (pull 49.1 at most); `pulley-break`: snapped at step 41, pull 113.045; `pulley-holds`: held, 137.287 at most; every wheel whole |
| `levelRetry()` | Retry with nothing snapped, 120 steps on: 0 px from a fresh start; the level's rope lasered (gone), Retry: back, 491.66 long and the level's, the player's rope (933.227) kept, 120 steps on: 0 px from a fresh start |
| `holelab.check()`, `checkLevels()` | `[]`, `[]` |
| `firelab.check()`, `eleclab.check()` | `[]`, `[]` |
| `checkSolutions()`, `mattercheck.check()` | `[]`, `[]` |
| `drawlab.checks()` (fresh page) | all `[]` (failed modules, holes, levels, fire, solutions, matter) |
| `drawlab.pair()` with a snapped rope's ends showing (the clock held 150 ms after the snap, 64/60 s) | `pulley-laser-strand`: 0.060% of pixels off at all, largest 29 of 255, none past 32; `pulley-laser-arc`: 0.058%, largest 29, none past 32 |
| `rewindlab.check()`, the committed code against this stage's, copies side by side in one fresh tab | the same on all 241 scenes, scene by scene (22 clean, 49 with the same continuation, `preset:cradle` unexplained on both); the pulley lab's scenes (`check(names())`): the 16 old ones the same on both, the 8 new ones with nothing left unrestored but `body.cornersAt` (as in 218 of the 241), none unexplained, apart at most 0.14 px (`pulley-laser-wheel`) |

**By hand.**

In the browser pane, with its mouse. The pane's drag is a straight line, so a rope (which has to bend over a wheel)
was threaded by sending the canvas the pointer events a mouse sends (down, a bent path of moves, up): the Pulley
tool's own handlers made it. The clicks, the panel, the laser, Go, Retry and the share button were the mouse's own.

- **The laser, sandbox** (three Atwood pairs over 40 px wheels):
  - across a strand: it snapped, as one undo step; Undo brought it back, Redo snapped it again;
  - across the arc on top of a wheel: the same, and the wheel was whole;
  - from below into a wheel's middle (crossing no rope): nothing snapped and no undo step was made;
  - diagonally through a wheel's middle, crossing both strands: it snapped, the wheel the same fixed body, radius 40.
- **The hammer**: on a wheel riding on a heavy block, it knocked it (speed 3.5) and nothing broke, no undo step; on a
  fixed wheel, a thud.
- **The drill**: a fixed wheel stayed whole. At a riding wheel the wheel stayed whole, but the block under it was
  drilled and the wheel's pin went with the drilled spot (how the drill treats any joint on what it drills); Undo
  brought the block and the pin back.
- **Bombs** (the Bomb tool's click): 200 px from a strand the rope held; 90 px from one it snapped in the first step.
  Wheels whole. Rewound 1.5 s from after the blast: the snapped rope stays gone (Rewind brings joints back only with
  bodies it revives, so a cut chain stays cut too), the one that held is there.
- **Breakable, made with the panel**: the switch and the load (20) by mouse, wheels placed by clicks, two ropes
  threaded. Two weights of 10 on one: it held, the pull 10.0 (10.16 at most). Two of 30 on the other: it snapped in
  the first step, was noted for drawing, and made no undo step (it is the world's doing, like a stretched rod).
  Rewound to the start: every block at its start, the snapped rope still gone, and the one of 10s held again (10.02).
- **Rewind across a laser snap**: the laser by mouse across the Breakable rope of 10s (one undo step), 30 steps on,
  rewound to before the shot: the blocks back where they hung, the rope gone, the blocks fell again; Undo then
  brought the rope back. By then the blocks had fallen 48 px, so the rope came back 96 px too short: as Breakable at
  20, it snapped again the next frame. That is the rules working, but a player may not expect it.
- **Save and share** (a Breakable rope of load 35, set with the slider): the share button's link carries
  `"breakLoad":35`; opened in a fresh page, the rope is tied to both blocks over its wheel, load 35. The scene the
  sandbox keeps, after a reload: load 35. A JSON save, written and read back by the same code as the Save button
  (not downloaded): load 35.
- **A level played from the editor**: a new level with its own Atwood rope (the lab's, 491.66), a small fixed wheel
  and a block, the editor's Test button. A player's rope from the level's block over the small wheel to the air (one
  piece). Go by mouse, then the laser across the level's rope: it snapped, its two halves drawn (one still over the
  wheel to the heavy block, one swinging off the light one), the player's rope whole. The bar's Restart: the level's
  rope back, the player's pieces gone (what Restart does). Rope threaded again, Go, the level's rope lasered, then the
  pause menu's Retry by mouse: the level's rope back and the level's, the player's rope kept, every body at its
  start, the snapped ends' drawing emptied.
- **Replayed from `capture()`**: the player's rope comes out as one `pulley` action, the same both times it was
  threaded. Restart, `applyAction`, Go, 60 steps, the same laser line, 120 steps: the same world as the first run to
  the last bit (0 apart, 6 bodies). The laser itself is not an action `capture()` records (tools used after Go are a
  later stage of the level AI), so it was given again at the same points.
- A screenshot of a rope just snapped was taken in the sandbox and in the level (the snapped ends fade in a second,
  so the clock was held 150 ms after the snap to take them).

**Done differently from the plan.**

- The plan's "for a moment" is read as one step: no count over steps, so no state on the joint (that comes with
  stage 4's fire).
- A blast doesn't look at shelter for a rope (the rays use `Math.atan2`): a rope behind a wall snaps as one in the
  open. And a blast leaves a wheel whole (`breaksHere`), which the brief named only for the laser, drill and hammer;
  it is the same rule for the same reason, and a broken wheel would have left its rope waiting forever.
- The game's other placed toys without a material are not all alike: a magnet, a fan and a dispenser are left whole
  by every tool and every blast (`workable`, `breaksHere`), as a wheel now is; a **lamp** (and a battery) is not
  excluded from either, so the laser, drill, hammer and blasts can cut or break a lamp as a plain body. A wheel
  follows the magnet and the fan; the lamp is left as it was.
- Retry also empties the snapped ropes' drawing list, so a rope Retry brought back isn't drawn falling away beside
  itself.

**Not done or not verified.**

- No phone was run. Still to try on a real one: `pulleylab.check()` (the eight new scenes' fingerprints against the
  PC's), the panel's Breakable switch and load slider by touch and in the settings window, the laser by finger across
  a strand and across the arc, and how the snapped ends draw at the phone's frame rate.
- The ropes by hand were threaded with sent pointer events, not a real mouse drag (see "By hand").
- The Save button's download itself wasn't pressed (its JSON was written and read back by the same code instead).
- Rewind never brings a snapped rope back, as it never brings a cut chain or rod back; Undo of a laser snap after the
  loads have moved brings back a rope too short for where they are now, which jerks them (and snaps again if
  Breakable).
- A blast doesn't look at shelter for a rope (above).
- A lamp and a battery can still be cut and broken by the tools and blasts that leave a magnet, a fan and a wheel
  whole (above); not changed here.
- Drilling the load under a riding wheel takes the wheel's pin with the drilled spot (the drill's rule for every
  joint), so the wheel comes off; Undo puts it back.
- `capture()` doesn't record a laser shot (see "By hand"); no recorded action changed in this stage, so the level AI's
  notes are as they were.
- No level in `levels/` has a pulley yet (stage 5), so `checkSolutions()` holds none.
- Speed wasn't measured: the new work is in the pulley solver's step (its forces are kept and paid after the solve)
  and in the laser and blasts only when a rope is in the world; nothing runs for a scene without one.

### Stage 4: fire. Medium.

- Section 7. State on a joint in `js/matter/state.js`, Rewind and Retry for it, `rewindlab` and `statecheck`.
- `pulleylab` scenes: a rope over lava, a rope lit at one end, a burning crate hanging from one.

### Stage 4 results

**What was built.**

- **The rope's kind.** `customMeta.ropeKind: 'wood'` on the joint (absent: plain, as before), so saves, copies, share
  links and level files carry it as they carry `breakLoad`. The Pulley panel has a **Wooden rope (burns)** switch
  (`state.pulleyWood`, a tool setting, so a level can give the player wooden ropes: `LEVEL_TOOL_DEFAULTS`, the level
  file's validator, the editor's settings window "The player's ropes are wood (they burn)", the pause menu's note).
  A rope made in the editor with the switch on is the level's and wooden. Metal (a cable) is stage 6 and not offered.
- **Fire on it:** `js/physics/rope-fire.js`, run in the materials tick right after the radiant pass, and from the
  blowtorch's step (`torchRopes`). It uses only + − × / and `Math.sqrt`: points along the rope come from the solver's
  own shape (`ropeShapeOf`, and `shapePointAt` in `js/physics/pulleys.js`, whose turn round an arc is a sin and cos
  series of its own, not `Math.sin`).
  - *Catching:* points every 24 px are each as hot as what burns near them: the fire cells `gatherFires` found in
    this radiant pass (burning bodies and drops of fuel, their flames and plume, with the reaches and the "flames
    shine less below" rule the bodies use, passed in from `materials.js`), a lava drop within 20 px, a hot thing
    (heat ≥ 0.3) within 20 px. The blowtorch is measured to the nearest point of the rope's path (`ropeNearest`),
    not to the test points. The hottest point cooks the rope as a body's hottest cell cooks
    a body: above wood's lighting point (0.3) by how much hotter, below it the cooking fades. It catches there once it
    has cooked a stick's share: a rope counts as a wooden stick 8 px thick (`ROPE_THICK`), so its share is wood's
    cook × 8 / 28 = 0.686.
  - *Burning:* two fronts run out from where it caught at wood's own flame speeds (`cell-rules.js`: 40 px a second
    up, 12 sideways, 4 down, by the way the rope runs there), and the place it caught parts after wood's burnTime × 8
    = 4.8 s. One fire to a rope.
  - *Parting:* `noteSnapped` (stage 3's drawing of the ends, now charred and with sparks), then the joint goes on
    `burning.js`'s let-go list (`letGoRope`), so Rewind puts it back as it puts back a joint whose body burnt away,
    with its fire as it was then. The parted rope's own fire is blanked: anything else that puts it back (Redo) puts
    back the rope as it was made.
  - *Passing it on:* once a front is within 4 px of a tie, the tied body is heated at that end; every 8 px of the
    burning stretch heats a body with a material that the point lies inside, once per body per tick: the
    blowtorch's sum at power 0.3 (the torch's own is 0.9), at the point, up to wood's flame heat.
- **State:** `ropeCook`, `ropeLit`, `ropeLitAt`, `ropeLo`, `ropeHi`, `ropeBurnt` on the joint's `customMeta`,
  declared in `js/matter/state.js` with `where: 'joint'`: Rewind's `rope` group (kept by the materials snapshot as
  `ropes`, restored after the let-go list), Retry's `rope` group (0 and false where set). No save key: a save writes
  them as they are. The body lists filter on `where: 'meta'`, so none of them is in a body's lists. Rewind and Retry
  set it on the ropes out of the world too (a rope erased with its load, an undone one): `rope-fire.js` keeps the
  ropes that have had fire in a set, `fired`, and snapshots them with the ones in the world.
- **Retry** brings back the ropes fire parted (`ropesPartedBack`, read from the let-go list up to the moment the world
  is at, leaving out any the player took away) and makes every rope whole and cold.
- **Drawing:** `js/render/pulleys.js`. A wooden rope is brown (#b7793a) and a little thicker (2.6 px), with a darker
  twist dashed along it, so it reads apart from a plain one at a glance. Its burnt stretch is black with an orange
  glow, a bright spot where it caught. The flames are the game's own: `render/fire.js` takes stand-ins for the
  burning stretches (`ropeFlames`: thin quads along it, as wood) into the one blaze it draws. Drawing reads the
  rope's state and writes none.
- **Labs.** `pulleylab`: six scenes (`pulley-wood-lava`, `pulley-plain-lava`, `pulley-wood-torch`,
  `pulley-wood-crate`, `pulley-wood-rewind-catch`, `pulley-wood-rewind-part`), `fires()` (when each rope caught,
  parted, came back) and `woodState()` (a half-burnt rope saved and loaded, then Retry). The fire lab's fingerprint
  adds the wooden ropes' fire only when a scene has one, so no older baseline moves. `statecheck`: `lists()` checks
  the `rope` group and that no body list holds a rope field; snapshots are read with the ropes' fire; and
  `compareCopies(old, new)` compares two copies under `dev/lab/` instead of the page with an old commit.
  `rewindlab` notes how many ropes are alight (joints' meta it already noted). After the review, `pulleylab` also has
  `fireEdits()`, `ropeOrder()` and `torchReach()` (each gives `wrong: []` when right; under "Found in review").

**Measured** (`pulleylab.fires()`, 15 s a scene, steps of 1/60 s; after the review's fixes. "Burnt" is read the step
before it parted, since its fire is blank once it has: 4.8 s, the tick that parts it making it 4.833):

| Scene | Caught (step, px along) | Parted (step, burnt s) | Notes |
|---|---|---|---|
| `pulley-wood-lava` | 91, 177.235 | 381, 4.8 | over the middle of the lava |
| `pulley-plain-lava` | never | never | the plain rope has no fire field at all |
| `pulley-wood-torch` | 105, 10 | 393, 4.8 | the torch from step 60: 0.75 s (before the review: 109 at 11.816, the nearest test point) |
| `pulley-wood-crate` | 193, 369.497 | 483, 4.8 | the crate lit at step 60; the fire climbs to the crate's tie |
| `pulley-wood-rewind-catch` | 91, then 241 at 177.235 | 531, 4.8 | Rewind 2.5 s (150 steps): the same, 150 steps later |
| `pulley-wood-rewind-part` | 91, 177.235; back alight at 481 | 381; back at 481; 621, 4.8 | Rewind 4 s (240 steps): parts again 240 steps later |

`woodState()`: the lava rope saved and loaded at step 240 has the same six fire numbers to the bit and parts at
step 381, as the rope not saved; Retry after it parted brings it back with every fire field 0 or false.

Passing it on (a wooden rope tied to the bottom of a thing on a shelf, lit 65 px under the tie, from the console):
the front reaches the tie about 1.5 s after catching. It lights paper (40×30) 1.6 s after that and a 12 px wood stick
just before the rope parts; a 40×30 wood block only heats (to 0.46, cooked 1.54, not enough to light it) and coal stays cold. The
same block with no rope stays at 0 throughout. So it serves as a fuse to paper and thin wood, as a small flame does.

**Checks** (browser pane, port 8137, the PC; run again after the review's fixes, with these results):

| Check | Result |
|---|---|
| `pulleylab.fireEdits()`, `ropeOrder()`, `torchReach()` (after the review) | `wrong: []` each |
| `pulleylab.check()` against the baseline taken before the review | only `pulley-wood-torch` moved (finding 3); the baseline was retaken |
| `pulleylab.check()`, the 24 older scenes, before retaking the baseline | `[]`; and fingerprinted in one tab by the committed code and this stage's, copied under `dev/lab/`: all 24 equal |
| `pulleylab` baseline retaken for 30 scenes; `repeats()`; `check()` | `[]`, `[]` |
| `pulleylab.gate()`, `woodState()`, `levelRetry()` | stage 0's numbers unchanged (2 to 1 and 4 to 1 off by 0%, Atwood 100%, rest 0 px, snatch 1.1668, plank −1.5698, tray 251.373, table 144.544, two runs equal) |
| `holelab.check()`, `checkLevels()` | `[]`, `[]` |
| `firelab.check()`, `eleclab.check()` | `[]`, `[]` |
| `checkSolutions()`, `mattercheck.check()` | `[]`, `[]` |
| `drawlab.checks()` (fresh page) | all `[]`, no module failed |
| `drawlab.pair()` with a rope alight (`fewest: 1`) | `pulley-wood-lava` at 4 s: 0.000% of pixels off by more than 32 (0.206% at all, largest 24); `pulley-wood-crate` at 5 s: 0.001% (largest 40), none past 64; `pulley-wood-torch` at 6.7 s: 0.000% (largest 21); noise 0.000% in each |
| `rewindlab.check()`, the committed code against this stage's, copies side by side in one fresh tab | all 265 scenes (the fire, hole, level and 24 older pulley scenes) the same, scene by scene (no errors, 23 clean, 63 with the same continuation, `preset:cradle` unexplained in both) |
| `rewindlab.check()` on the six new scenes | no errors, none unexplained; not restored: `body.cornersAt`, `state.stepCounter`, `angle` (last bits) and `cells.spare` (the lava tray's stone; 52 of the 241 older scenes list it too), and no rope field and no joint gone or new; apart at most 0.04 px |
| `statecheck`, `compareCopies` of the committed code and this stage's in one fresh tab | `lists()` has no line about ropes (its 63 lines are the standing differences from the commit it was written against); `check()` (241 scenes) and `saves()` add nothing to them |

**By hand** (browser pane, sandbox unless said; before the review: its fixes were checked from the console with the
tools' own functions, `eraseAtPoint`, `undoLastAction`, `redoLastAction`, `fireLaser`, Rewind's restore and Retry's
reset, in the `pulleylab` measures above, not by hand). The panel's switches, Play, the share button (first time), the
Rewind bar's Resume, Test, the level settings' checkbox and the pause menu's Retry were the mouse's own. A rope
(which bends over a wheel) was threaded by sending the canvas the pointer events a mouse sends, as in stage 3; the
blowtorch was held the same way; the Rewind bar's slider was set and sent its `input` event.

- **A wooden rope made with the panel, lit with the blowtorch:** the switch on, a wheel placed by a click, a block
  drawn with the Shape tool, the rope threaded from empty space over the wheel to the block. The torch held 2 s was
  let go just short (it had cooked 0.53 of 0.69, which then faded); held again, it caught where the flame was (59.7 px
  from the tie) about 1.7 s in, burnt both ways, parted 4.83 s later, and the block fell to the floor; the two ends
  hung charred and faded.
- **A plain rope in the same flame:** threaded with the switch off, 12 px under the wooden one, in the same torch
  flame: no fire field was ever set on it and it held its block throughout.
- **Water:** 160 drops poured from the Liquid tool over the burning stretch while it burnt: the rope burnt on and
  parted at 4.833 s, as the plan is silent and a rope touches nothing (the first try poured too late to tell).
- **Rewind:** a wooden rope over a wood block on a shelf, the block lit with the torch; the rope caught over it
  (35.2118… px). Rewound with the bar to before it caught (rope cold, cooked 0.44, block burning) and resumed: it
  caught again at exactly 35.21182109205919 px and parted after 4.833 s. Rewound to between catching and parting
  (−8.6 s: the parted rope back in the world, alight, 2.0 s burnt) and resumed: it parted at 4.833 s with the same
  charred stretch to the last bit (0 to 95.91657134559627 px).
- **Save and share link of a rope half burnt:** the share button pressed 1.0 s after a rope caught: the link carries
  its fire (lit at 107.16 px, 95.3 to 119.7 burnt, 1.0 s). Opened in a fresh tab, the rope stands alight with the
  world still; Play: it parted at 4.833 s, charred from 49.932466971513904 to 167.86449526068446 px. The scene the
  sandbox keeps (written by a Pulley click on that loaded scene), after a reload without the link: the same fire, and
  run on, it parted at the same step with the same stretch to the last bit.
- **A level played from the editor:** a new level, the settings window's "The player's ropes are wood" ticked, Test.
  In play the Pulley tool's ropes come out wooden: a wheel placed above the ball, a rope from the air over it to the
  ball. Go, the torch on the rope: it caught at 80.8 px, parted after 4.833 s, the ball fell. The pause menu's Retry:
  the same rope back, whole and cold (every fire field 0 or false), tied to the ball at its start, drawn brown.
- Screenshots were taken of a rope alight in the sandbox, of the Rewind bar holding a burning rope brought back, and
  of the half-burnt rope loaded from the link.

**Done differently from the plan, and the numbers chosen.**

- **Water** doesn't put a rope out: section 7 is silent and a rope touches nothing, so drops pass through it.
- **One cook number** a rope, driven by its hottest point, as a body's hottest cell drives a body, instead of a count
  per point; the point that lights it is the hottest one at that moment. It cooks on the radiant ticks (every third
  materials tick, 0.1 s at a time), where the fire cells are gathered; the torch cooks it every tick.
- **8 px of wood** sets the times, so they come from wood's own numbers rather than new ones: about a second in a
  flame to catch (measured 0.75 s under the torch, 1.5 s over lava) and 4.8 s to part, where the plan said "about a
  second" and "a set time". The fronts move at wood's flame speeds (40, 12, 4 px a second), so a fire climbs a
  hanging rope fast and creeps down one slowly. Points every 24 px as the plan says; a burning stretch heats every
  8 px; a tie counts as reached within 4 px.
- **Heat passed on** at 0.3 of the torch's power: it lights paper and thin wood, warms a block and lights nothing
  thicker before the rope parts (above). Bodies' slowed time (a black hole's time warp) isn't applied to a rope.
- The plan named `gatherNear`; the rope reads the cells the radiant pass already gathered (`lastFireCells`), and lava
  drops and hot bodies by distance, so no second gathering runs.
- **Retry** brings back ropes fire parted, the player's too (fire is the world's doing, as a body burnt away comes
  back), and every rope cold. A save keeps a rope burning.
- The pause menu's note about wooden ropes shows, like the Breakable one, only in a level whose tool list names the
  Pulley; a level with every tool shows no pulley notes (as since stage 2).
- `statecheck` gained `compareCopies()`, so it compares two copies of the code with each other rather than the page
  with one copy.
- **Not bit-exact everywhere:** what decides that a rope catches, how its fire runs and where it parts uses only
  + − × / and `Math.sqrt`, but the heat a burning rope gives a body goes in through the grid's own `toLocal`
  (`js/physics/grid.js`, `Math.cos` and `Math.sin` of the body's angle), as all heat into a body does. So a body a
  rope heats is as exact across devices as a body the blowtorch heats, no more.

**Not done or not verified.**

- No phone was run. Still to try on a real one: `pulleylab.check()` (the six new scenes' fingerprints against the
  PC's: the arc points use the series sin and cos, so they should match), the panel's Wooden switch and the settings
  window's box by touch, the blowtorch on a rope by finger, and how the rope's flames and charring draw at the phone's
  frame rate.
- Ropes and the torch were driven by sent pointer events, not a real mouse drag or hold (see "By hand"); the second
  share link was pressed from the console in the same moment as the lighting, as the first press came after it had
  parted.
- The Save button's download wasn't pressed: the share link and the sandbox's kept scene use the same
  `serializeScene`, and `woodState()` round-trips it to the bit.
- A rope over a fire that stays still is tested in the scenes; one moving fast through a fire (a swinging load) is
  not, and the points are tested only on radiant ticks, so a rope may pass through a small flame between them.
- Speed wasn't measured: with no rope in the world `stepRopeFire` returns at once and a plain rope is skipped; a
  wooden one costs a few dozen points a radiant tick, and its burning stretch a point every 8 px a tick.
- No level in `levels/` has a wooden rope yet (stage 5), so `checkSolutions()` holds none.

**Found in review.** A read of the diff named five faults. Each was first shown to be real with a console run on the
code as it stood, then fixed; the `pulleylab` measures named below run the same cases and give `wrong: []` now.

1. **A rope the player took away came back.** Retry brought back every rope fire had parted from a set kept apart from
   the let-go list, which Rewind didn't move and the eraser, Undo and the laser didn't touch. Shown: a rope parted,
   Rewound to before it caught, then erased or lasered, came back on Retry; so did one parted and then undone; and
   Rewind alone, moved on past the parting and back, brought back one erased in between (the let-go list's own
   restore, for any joint). Fixed in `burning.js`: the set is gone; Retry reads the ropes fire parted from the let-go
   list up to the moment the world is at (so a Rewind is taken into account), and a joint the player takes away (the
   eraser and Undo in `scene/editing.js`; the laser, hammer and drill in `tools/swap.js`) is marked so that neither
   Retry nor Rewind's restore of the let-go list puts it back, until Undo or Redo puts it back itself.
   `pulleylab.fireEdits()`.
2. **Fire state was set only on ropes in the world.** Shown: a burning rope erased with its load, then Rewound to
   before it caught (or Retry), then the erase undone: it came back alight. A rope parted, undone and redone came back
   alight at 4.833 s burnt and parted again within two steps. Fixed in `rope-fire.js`: the ropes that have had fire are
   kept (`fired`), snapshotted, restored and reset with the ones in the world; a parted rope's fire is blanked as it
   parts (Rewind puts back its fire as it was before). `pulleylab.fireEdits()`.
3. **The blowtorch had dead spots.** It measured to the test points, up to 24 px apart, so at brush sizes up to 9
   (10 px of reach) a flame held midway between two never lit the rope (shown: not in 5 s; on a point, 0.75 s; at
   brush 14, 2 s midway). Fixed: it measures to the nearest point of the rope's path (`ropeNearestOf`, + − × / and
   `Math.sqrt` only). Now 0.75 s anywhere along it at every size: `pulleylab.torchReach()`. This moved
   `pulley-wood-torch` (it now catches at step 105, 10 px from its tie, under the flame), and the baseline was retaken.
4. **The ropes' order after Rewind and Retry.** A rope put back went to the end of the world's joints, and ropes are
   solved in that order. Shown with two ropes on one load, the first parting: after Rewind the order was B, A, and the
   load 120 steps later was 0.0013 px from where it is with A, B (both about 0.3 px from the run never rewound, the
   snapshot's float32). Stage 3's Retry of a lasered level rope had the same fault (level, player became player,
   level). Fixed in `burning.js` (`addJointsInOrder`): a rope put back by Rewind (the let-go list, and a rope brought
   back with a body eaten or burnt away), by Retry (fire-parted ropes, the level's lost joints) goes before the first
   rope in the world made after it (ids are given in the order things are made). Other joints are put back as
   before. `pulleylab.ropeOrder()`: A, B after Rewind and Retry; level, player after the level's Retry.
5. **A rope on a fixed thing burnt away didn't come back on Rewind.** Shown: a rope tied to a fixed paper block, the
   rope parted and later the block burnt away; Rewound to before the parting, the block came back but the rope didn't
   (the let-go list is restored before fixed bodies are revived). Fixed for ropes only: a rope that waits on a body not
   yet back is tried again once the fixed bodies are (`restoreLetGoLate`). Other joints keep the order they had, so
   they still have this limit: a joint fire let go, on a fixed thing that burnt away after it let go, stays off after
   a Rewind to before it let go. `pulleylab.fireEdits()` (its last case).

Not a fault, recorded under "Done differently": a rope's heat goes into a body through the grid's `toLocal`, which uses
`Math.cos` and `Math.sin` as all heat into a body does.

### Stage 5: the levels. Medium.

- The five levels, built in the editor, each with a solution found or recorded with the level AI.
- The pack put in before Live Wires (see The levels): `levels.js`, `packs.js`, README's Challenges,
  `docs/electricity.md`. `checkSolutions()` after it, since every Live Wires level moves five places.

#### Stage 5 results (2026-12-19)

**What was built.** The pack **Heavy Lifting**, levels 111 to 115, the 23rd pack, opening at 172 stars, before Live
Wires (now the 24th: levels 116 to 119, opening at 180). Each level was laid out in the level editor (scripted through
the editor's own tools, then saved by the editor), and each has a saved solution (`levels/solutions/<id>.json`). None
is solved with no pieces. In order they teach: a rope over wheels (Dumbwaiter), mechanical advantage (Two for One),
what cuts a rope's load free (Cut Loose), what burns one (Rope Burn), and both of the first lessons at once (Sand Lift).

| Level | Tools and settings | Pieces, par | Difficulty |
| --- | --- | --- | --- |
| 111 Dumbwaiter | Shape: stone squares only (`material: 'stone'`, `singleShapeType: 'square'`) | 2, 1 | 2 |
| 112 Two for One | Pulley, ropes only (`pulleyWheels: false`) | 2, 1 | 3 |
| 113 Cut Loose | Laser | 2, 1 | 3 |
| 114 Rope Burn | Liquid: lava, 40 drops a pour (`fluidType: 'lava'`, `fluidLimit: 40`) | 2, 1 | 3 |
| 115 Sand Lift | Pulley, ropes only, and Liquid: sand, 25 drops a pour (`fluidType: 'sand'`, `fluidLimit: 25`) | 2, 2 | 4 |

Stars are the game's usual three: solving, pieces at or under par, and the pickups (none of these levels has any, so
that star is given). So a one-piece solve of levels 111 to 114 earns 3 stars and a two-piece one 2. Sand Lift needs both
its pieces, so every solve there earns 3. No level uses `pulleyBreakable`, `pulleyLoad` or `pulleyWood` as a setting:
the player's ropes are plain in all five; Rope Burn's wooden rope is the level's own.

**The levels.** Masses as the game gives them: the ball 1.52; a stone 40 px square 8.25, 50 px 12.96; a riding wheel
(r 20) 2.72; a sand drop 0.137.

- **Dumbwaiter** ("The ropes run over the wheels. Weigh the tray down and the cage comes up."). The ball sits in a
  closed cage at the bottom of a shaft (two plain walls, stop stubs at the top). Two level ropes run from the cage's
  roof over a fixed wheel (r 30) and on over one wheel each to the two ends of a tray (160 px wide, 18 px lips) on the
  right. The tray hangs in a shaft of its own (176 px between the walls), with nothing over its middle. A stone square
  on the tray lifts the cage to the stubs, where the goal is. (Rebuilt after the review: see "Found in review".)
  - *Solved by:* one 50 px stone square over the middle of the tray (solved at step 237).
  - *Second way:* two 24 px squares, one at each end of the tray (step 545): neither alone is heavy enough, together
    they are; 2 stars.
  - *Any square:* drawn anywhere over the tray, its sides between the shaft's walls, from just above the tray or 60 px
    higher, a square lands and stays on the tray. From 30 px up it wins (30 px in 1326 to 1425 steps, 34 px in 497
    to 530, 50 px in 237 to 252, 100 px in 169 to 177, up to 160 px in 157 to 162): 66 cases (eleven sizes, up to
    seven places, two heights), every one on the tray at the win. Under 30 px a square stays on the tray but is too
    light alone (14 to 28 px: 56 cases, none wins). Two sizes don't: a square of 166 or 170 px, nearly as wide as
    the shaft, wins if drawn just above the tray but jams between the walls if dropped from 60 px. A square drawn across a shaft wall comes to rest on the wall's top.
  - *Level AI:* solved in 297 simulations (3 s): a 159 px square over the tray, robustness 1.
  - *Shortcuts tried:* nothing placed; a block on the floor; a block on the cage's shaft; 14 to 28 px squares on the
    tray: all fail. Shape is the only tool, and the ball is shut in its cage.
- **Two for One** ("Tie the rope to the hook, run it down under the cage's wheel and back up. Twice the rope, half the
  pull."). The ball sits in a cage (10 px stroke, with a mast holding a riding wheel, r 20); two fixed wheels (r 24)
  at the top; a fixed hook hanging from the top at the left, over the riding wheel's left side; a stone crate (40 px,
  8.25) to the right. Cage, wheel and ball weigh 13.8: the crate can't lift them on a direct rope (8.25 < 13.8), but
  can with the rope tied to the hook, run under the riding wheel and up over both fixed wheels (8.25 > 6.9). A rope
  started on the hook ties to the hook. (The hook was added after the review: see "Found in review".)
  - *Solved by:* that rope, from the hook's bend to the crate (step 650).
  - *Second way:* the same threading drawn the other way round, from the crate's side to the top of the hook
    (step 650). The rope's path between its ties and wheels doesn't matter, only the order it meets them in.
  - *Level AI:* not solved in 3,000 simulations (24 s). Its rope is a path of three points (a bent line), which can't
    run under the riding wheel and over two others. Hard for it, as it should be: it finds no shortcut either.
  - *Shortcuts tried:* nothing; a direct rope from the cage's roof, or from over the riding wheel, over both wheels to
    the crate; a rope from the backdrop over a wheel to the cage, or from the cage over both wheels to the backdrop
    (each holds the cage where it is); a rope from the hook under the riding wheel to the backdrop; a rope from the
    backdrop down to the ball; a rope from the ball over both wheels to the crate (the ball wedges in the cage's roof);
    a click for a wheel (refused: `pulleyWheels: false`): all fail. The 2:1 threading tied to the backdrop instead of
    the hook (top left, or low beside the cage) also wins: that is the lesson, not a way round it. Tied far to the left
    (300, 300) it pulls the riding wheel sideways and fails.
- **Cut Loose** ("The crate is ready to lift the cage. Something else is holding it down."). The ball sits in a cage
  (10 px, 7.61) held to the floor by two rods to world anchors; a level rope runs from the cage's roof over two fixed
  wheels (r 24) to a stone crate (50 px, 12.96) hanging on the right, stop stubs above the cage, the goal between
  them. The crate outweighs the cage and ball (9.13), but the rods hold them.
  - *Solved by:* one laser shot, before Go, through both rods (step 386).
  - *Second way:* two shots, one for each rod (step 386, 2 stars); a slanted shot through both also works.
  - *Level AI:* solved in 768 simulations (8 s): a long slanted shot through both rods, robustness 0.67.
  - *Shortcuts tried:* nothing; the left rod only; the right rod only; the rope (it snaps, the crate falls, the cage
    stays: shown by hand too); a shot through the rods and the rope together: all fail.
- **Rope Burn** ("A wooden rope holds the bridge up. Wood burns."). The ball rests on a sloping plain shelf against a
  metal drawbridge standing up, pinned to the world at its foot, over a spiked pit; the far side and the goal are past
  the pit. A **wooden** level rope holds the bridge up: from its top, over a fixed wheel (r 20), down to a tie inside a
  fixed metal cup. Lava poured in the cup lights the rope at its tie; it parts 4.8 s later, the bridge falls across
  the pit and the ball rolls over it into the goal.
  - *Solved by:* a short pour of lava into the cup (step 810).
  - *Second way:* lava dropped on the wheel, which runs down onto the rope and lights it there (step 1119). Lava on
    the bridge's top, where the rope is tied, works too (step 1141).
  - *Level AI:* solved in 274 simulations (18 s): a pour through the cup, robustness 1.
  - *Shortcuts tried:* nothing; a strand in mid-air away from the rope; on the pivot; in the pit; on the ball; on the
    bridge's middle; on the cup's outside: all fail. The ball can't reach the far side without the bridge.
- **Sand Lift** ("Tie the rope to the hook and run it under the cage's wheel to the bucket's ring. Then fill the
  bucket with sand."). Two for One's cage (8 px stroke, 7.61, with the riding wheel: 11.85 with the ball), the same two
  fixed wheels and the same hook, and an open bucket (80 px wide and deep, 8 px walls, 4.29) hanging free on the right
  from a small ring (0.41) on two rope-coloured rods, a sling 110 px tall: the rods don't collide, so sand falls past
  them. Stop stubs and the goal above the cage. The bucket alone can't lift the cage on either rope; a pour of sand
  (at most 25 drops, 0.137 each) in it lifts the cage on the 2:1 rope but not on a direct one. (The open bucket, the
  ring and the hook came after the review: see "Found in review".)
  - *Solved by:* the 2:1 rope (hook, under the riding wheel, over both wheels, to the ring) and one pour of sand just
    above the bucket's rim (step 404).
  - *Second way:* the rope from the top of the hook to the bucket's side wall rather than its ring (the bucket hangs
    tilted), and the same pour (step 464).
  - *Pours:* one pour, drawn across the bucket (all of it, its left or right half, or its middle) at any height from
    the rim up to the ring (seven heights from 190 to 390): every one of the 28 lands in the bucket and lifts the cage
    (steps 380 to 1244; a pour over the bucket's left rim keeps only 12 to 17 of its drops and is the slowest). Too
    little fails: 4 or 8 drops leave the cage where it is (8 drops: 40 s, by hand, the bucket doesn't move); 12 drops,
    half a pour, win slowly (about 21 s). A pour at the height of the fixed wheel lands on the wheel and fails.
  - *Level AI:* not solved in 3,000 simulations (55 s), for Two for One's reason (before the review: neither at 3
    pieces nor at 2).
  - *Shortcuts tried:* nothing; the rope alone; two pours and no rope; sand in the cage; a direct rope from the cage's
    roof, or from over the riding wheel, over both wheels to the ring, with a pour; ropes between the backdrop and the
    cage, either way, with a pour; a rope from the hook under the riding wheel to the backdrop; a rope from the backdrop
    to the ball; a rope from the ball over both wheels to the ring with a pour (it pulls the ball out through the
    cage's side, where it hangs below the wheels: 90 s and no win): all fail. As in Two for One, the 2:1 tied to the
    backdrop also wins, and tied far left fails.

**Checks.**

- `checkSolutions()`: `[]`, 83 solutions replayed, the five new ones among them (36 levels have none).
- Each level's solution and second way replay twice in one tab, and again after a reload, with the same world
  fingerprint (every body's position, angle and speed, as float64 bits). After the review, again for all ten.
- `holelab.checkLevels()`: `[]` on the 102 entries the baseline held before (levels 0 to 109, without the hole levels),
  before anything was added to it. Live Wires' four levels, at 115 to 118 now, give the same fingerprints there as they
  did at 110 to 113 before the change. Then the nine entries `level:110` to `level:118` were added, and
  `checkLevels()` is `[]` on all 111. After the review the three rebuilt levels (`level:110`, `111` and `114`) were the
  only entries that differed; they were taken again, and the saved baseline differs from the one before the review in
  those three alone. `checkLevels()` is `[]` on all 111.
- `holelab.check()` (in three parts), `firelab.check()`, `eleclab.check()`, `mattercheck.check()`,
  `pulleylab.repeats()`, `pulleylab.check()`, `drawlab.checks()` (all five): `[]`. `pulleylab.gate()` gives stage 0's
  numbers (2:1 and 4:1 balance 0% off, Atwood 100% of ideal, two runs equal). The review changed level files only, no
  code; after it `checkSolutions()`, `checkLevels()`, `pulleylab.check()` and `mattercheck.check()` were run again:
  `[]`.
- By hand from level select, the game's own loop driving the frames (the Browser pane runs almost none of its own):
  - each opens on its own tools only (Shape and eraser; Pulley and eraser; Laser and eraser; Liquid set to lava and
    eraser; Liquid set to sand, Pulley and eraser), shows its rope and wheels, and the title in its toast;
  - each was won: Dumbwaiter (a mouse-drawn square), Cut Loose (a mouse-drawn shot) and Rope Burn (a mouse-drawn pour)
    with real drags; Two for One's and Sand Lift's ropes, which are many-point drags, through `playPointer`, the
    mouse's own handlers; Go pressed on the button each time. Each earned 3 stars, and Dumbwaiter's second way 2,
    as the thresholds say; the results card shows the par;
  - Restart, and Replay on the results card, put each level back without the player's pieces: Cut Loose's rods after
    they were lasered and its rope after it was snapped, Rope Burn's wooden rope after it burnt (whole, not alight)
    and its bridge after it fell;
  - the lightbulb (Show a solution) solves Sand Lift and says no stars are given.
- **Players' progress.** Five profiles saved under the old code (120, 172, 175, 179 and 190 stars, two with Live Wires
  stars) give, under the new code, the same total, the same stars on every level and the same levels and packs open as
  before. The four at 172 or more find Heavy Lifting open, and Live Wires still open (see "Done differently"); the one
  at 120 finds both closed. With the 179 profile, Live Wires opens from level select, keeps its stars (Lightning
  Strike's 2) and Short Circuit plays and is won.

**Done differently from the plan.**

- **Cut Loose and Slow Burn have no timing.** The sketches had the player laser the rope "once the ball is on its way"
  and light a rope "far enough away that it parts after the ball has passed". The level AI can't play anything after Go
  (its stage 6), and the world is frozen until Go, so neither could be solved or checked by the level AI. Both became
  puzzles solved before Go: Cut Loose lasers the rods that hold a cage down (cutting the rope is the wrong answer), and
  Slow Burn became **Rope Burn** (the id `slow-burn` is a Singularity level's): lava in a cup at the rope's tie burns it,
  and the bridge it holds falls. For Cut Loose, the laser's shot before Go is now recorded as an action
  (`{ tool: 'laser', args: [x1, y1, x2, y2] }`: `js/input/pointer.js` keeps it on its undo step, `capture()` and the
  lightbulb's `FAMILY` read it), and the level AI waits while a wooden rope is alight (`ropesAlight()` in
  `rope-fire.js`, in `reactionsRunning`), as it waits for anything burning; without that, runs ended while the rope was
  still burning.
- **Sand Lift has no dispenser and no "too much".** Breakable was tried as the "thrown" failure: a 2:1 rope's own jolts
  (25 to 38 for 2 to 6 rows of sand) are larger than a direct rope's steady pull (13.8), so no load tells them apart.
  It became "a pour into a bucket you hang yourself": the lesson is the 2:1, with too little sand (or a direct rope)
  falling short. The pour is the Liquid tool, not a dispenser.
- **Sand Lift has 2 pieces, not 3.** With three (a rope and two pours), a rope tied straight to the ball pulled it out
  through the cage's 8 px roof (10.4 of pull) and it came to rest in the goal. With two, a rope to the ball and one
  pour don't win (every way tried; since the review the ball is pulled out through the cage's side and hangs below the
  wheels, far from the goal). The cage stays 8 px so that one pour is enough.
- **Live Wires stays open for players who had opened it.** The plan accepted that a player with 172 to 179 stars would
  find it closed again until 180. A small migration keeps it open instead: `MOVED_PACKS` in `js/challenges/packs.js`
  records the level ids open for a player with at least 172 stars the first time the new code runs (in
  `gravity_sketch_kept_open_v1`); Reset progress clears it, and importing a backup runs it again on the imported
  progress. A new player, or one under 172, opens Live Wires at 180.
- Dumbwaiter's ball rides in a closed cage in a shaft rather than on a tray, and the weight goes on a tray hung from two
  ropes in a shaft of its own rather than in a basket.

**Found in review (2026-12-19).** The parent session played the pack from the play screen with a real mouse and found
three levels rough to play. Each was rebuilt in the level editor (cleared and laid out again with the editor's own
tools); the physics and the code were not changed.

- **Dumbwaiter: a block over the tray's middle fell off.** The tray hung from a stem in its centre, so a square drawn
  across the middle hit the stem and slid to the floor. Now the tray hangs from two ropes, one at each end (each over a
  wheel of its own, both from the cage), with nothing over it. A rope can go slack, so with a block off-centre the
  tray hung from one rope and tipped (up to 45 degrees, and squares of 80 px and more slid off before the win). So the
  tray runs in a shaft of its own, as the cage does, which keeps it level, and it was widened to 160 px so that squares
  up to 160 px fit. Every square from 30 px up, drawn anywhere over it between the shaft's walls, now lands, stays and
  wins (see the level above). The hint now speaks of ropes and the tray.
- **Two for One and Sand Lift: nowhere to tie the rope.** The solution started the rope on the empty backdrop. Both
  levels now have a fixed hook hanging from the top at the left, its bend over the riding wheel's left side; a rope
  started on it ties to the hook, and the hints say to tie it there. Tying the 2:1 to the backdrop elsewhere still
  wins, which is the same lesson; no rope that isn't a 2:1 wins from the hook or the backdrop (the shortcuts above).
- **Sand Lift: the bucket looked like a closed house.** Its bail was a peak over the top, so the sand had to be poured
  inside the outline. Now the bucket is an open U, hanging from a small ring on two thin rope-coloured rods 110 px
  above it; the rods don't collide, so sand poured from above falls into the bucket. The open bucket was lighter than
  the old one with its peak, and pours from above lost drops when the bucket tipped, so it was made deeper (80 px) with
  8 px walls (4.29, the ring 0.41): any pour drawn across the bucket between its rim and its ring wins, and 4 or 8
  drops still fail. The price: 12 drops, half a pour, now win too, slowly (about 21 s, by hand as well). With 7 px
  walls 12 drops failed, but pours drawn over the bucket's rim fell short.
- Played again from level select with the new levels: Dumbwaiter won twice with real mouse drags (a 50 px square
  across the tray's middle, and a 120 px square on its left; both stayed on, 3 stars each); Two for One won with the
  rope from the hook (3 stars); Sand Lift won with a mouse-drawn pour of 12 drops above the bucket (3 stars), and after
  Replay (the bucket, its sling and ring back as they were, no sand, no rope) with a full pour (3 stars); an 8-drop
  pour failed. The ropes went through `playPointer`, as before.

**Not done or not verified.**

- No phone was used. Still to try on one: each level by touch (a many-point rope drag through Two for One's and Sand
  Lift's wheels with a finger, a short lava pour into Rope Burn's cup, a laser drag), how the levels draw at the
  phone's frame rate, and the solutions' replays there.
- Two for One's and Sand Lift's ropes were placed by hand only through `playPointer` (the mouse's handlers given
  points), not with a real mouse drag: the pane's drag tool draws straight lines.
- Old `#play/<n>` links (by position) to 111 to 114 now open Heavy Lifting's levels, not Live Wires'.
- The level AI's dev `show()` saves a record as a player's solve would (it is not the lightbulb).

### Stage 6: electricity. Medium.

- Section 8, `eleclab` scenes, and the level that uses a cable: Live Wires' fifth.

#### Stage 6 results (2026-12-19)

**What was built.**

- **The rope's kind.** `customMeta.ropeKind: 'metal'` on the joint, as wood's, so saves, copies, share links and level
  files carry it. The Pulley panel has a **Metal cable (conducts)** switch (`state.pulleyMetal`, a tool setting:
  `LEVEL_TOOL_DEFAULTS`, the level file's validator, the editor's settings window "The player's ropes are metal cables
  (they conduct)", the pause menu's note). Wood and metal are one or the other: turning one on turns the other off, in
  the panel and in the editor's window.
- **In the circuit** (`js/physics/electricity.js`, `js/physics/rope-cable.js`): the joint walk hands a pulley rope to
  `cableBranch`. A rope conducts by its kind's `conducts` (`ropeConducts`; plain has no kind, wood 0, metal 1), so no
  code asks for a kind by name. A cable is one branch between its two tied bodies with the extra resistance of a 3 px
  wire of its length, `max(0.05, length / 3) / conducts`, and always a branch of its own (`addEdge(..., own)`): two
  cables side by side, or a cable beside a touch or a rod between the same two things, share the current by their
  resistances whatever order they are walked in. Tied to a battery it meets the end its tie point is on (`endOf`, as a
  contact point does); tied to the casing, tied to the same node at both ends, or waiting (a body or a wheel out of the
  world) it is no branch. The wheels are not nodes (section 8). A battery whose only link to a conductor or to a
  battery (its own other end too) is a cable counts as touched (`sourceTouches`), so the pass doesn't skip it.
- **Heat.** The current along a cable's branch heats its two end bodies by their own halves only (a joint's branch
  heats nothing of its own); the cable's `I² R` warms `ropeHeat` on the joint by the bodies' rule (`0.07 × power` over
  the heat store of a 3 px stroke of its length, towards that × 90 and no further). It cools to the air every tick as
  a body of that outline does (`coolCables`, metal's `airCools`), down to 0 under 0.001. It sets the level AI's
  `warming` (`electricityRunning`) only while its heat still rises by more than `WARMING` (2e-4) over a whole tick,
  the air's share counted (`heatBeforeCooling`); at rest it gains what the air takes and is not warming. Past metal's `blowsAt` (1) it melts through at its middle: the blown wire's
  sparks (`sparkBurst`, 6) and snap, its ends drawn falling away glowing (`noteSnapped`, melted), and the joint on
  `burning.js`'s let-go list (`letGoRope`), so Rewind and Retry bring it back, cold, as they bring back a rope fire
  parted.
- **State.** `ropeHeat` in `js/matter/state.js` (`where: 'joint'`): Rewind's `rope` group (a number), Retry's `rope`
  group (0 where set); no save key. `rope-fire.js` keeps every rope that has had fire *or heat* in its `fired` set
  (`keepRopeState`), so Rewind and Retry reach a hot cable out of the world too.
- **Drawing** (`js/render/pulleys.js`): a cable is grey (#a8b3c1), 1.6 px with a 3 px dark edge and a thin shine,
  so it reads thinner than a plain rope (2.2) and a wooden one (2.6). As it heats it glows in the metal bodies' own
  colours (`metalGlow`, with a soft halo except in low graphics), and while it carries over 0.002 A the live wires'
  dashes crawl along it. A melted cable's ends are thin and glow at their tips. Drawing reads `ropeHeat` and
  `cableAmps(c)` and writes nothing.
- **Labs.** `eleclab`: `elec-cable-lamp`, `elec-cable-insulated`, `elec-cable-cut`, `elec-cable-fuse`,
  `elec-cable-loop`, `elec-cable-twin`, `elec-cable-beside`, appended to `dev/lab/elecbaseline.json` (now 31; the 24
  older entries kept as they were, and they matched before the new ones were added; `elec-cable-fuse` retaken once
  when its wheels moved to wrap the cables); `cables()` (the numbers below) and `cableState()` (a hot cable saved and loaded, Rewind and Retry
  across its melting; `wrong: []` when right). The fire lab's fingerprint adds the cables' heat only when a scene has a
  metal rope, so no older baseline moves.

**Measured** (`eleclab.cables()`, steps of 1/60 s):

| Scene | What | Result |
|---|---|---|
| `elec-cable-lamp` | strength-1 battery, a 140 px cable over a fixed wheel to a fixed lamp, a fixed 6 px wire back | 0.0410 A, lamp 0.252; the cable warms to 0.35 in 2 s and settles at 0.536 (about 540 °C) |
| `elec-cable-insulated` | the same with a plain rope, and with a wooden one | 0 A, both lamps dark, no heat |
| `elec-cable-cut` | the lamp scene, the laser across the cable at 2 s | lit as above until the cut; dark from the next tick |
| `elec-cable-fuse` | strength-2 battery, two 125 px cables round the outside of two wheels from its ends to a metal box (a short) | 0.0954 A, 0.682 at 0.5 s; both melt through at step 47 (0.78 s) and the box falls |
| `elec-cable-loop` | strength-1 battery, a 291 px cable from its − end over a wheel above to its + end, nothing else | a short from the first tick: 0.0438 A; warms to 0.49 in 3 s and settles at 0.615 |
| `elec-cable-twin` | the lamp scene with a second like cable beside the first | 0.0259 A along each (half of the lamp's 0.0519 each), lamp 0.404; each settles at 0.215, by its own share |
| `elec-cable-beside` | the lamp scene with a second cable from the lamp round a small wheel to the return wire it touches | the second cable carries 0.0150 A beside the touch; lamp 0.0440 A, 0.291 |

- **How bright a cable can light a lamp.** A cable's heat settles at about 321 × I², so it melts at 0.0558 A and up:
  a lamp on cables alone lights to about 0.47 at most. A strength-1.5 battery in the lamp scene (0.0614 A) melts the
  cable in about 3.5 s; that was the first lamp scene, and it is why the scenes use strength 1. `CABLE_THICK` (3) is
  the one number that moves this.
- `cableState()`: the fuse's two cables saved at step 20 (heat 0.4744 each) and loaded have the same heat to the last
  bit, and melt at step 47 as the cables not saved do; Retry after the melt brings both back whole and cold; Rewind to
  a snapshot before the melt restores the snapshot's heat exactly, and the cables melt again within the next two steps
  (Rewind doesn't restore `state.stepCounter`, so the materials tick can fall a step later: standing, as for every
  scene). The lamp's current is the same after a save and a load.

**Checks** (browser pane, the PC; rerun on port 8147 after the review fixes below):

| Check | Result |
|---|---|
| `pulleylab.check()`, `repeats()` | `[]`, `[]` |
| `eleclab.check()` (31 scenes), `cableState()` | `[]`, `wrong: []` |
| `firelab.check()` | `[]` |
| `holelab.check()` (51 scenes), `checkLevels()` (111) | `[]`, `[]` |
| `mattercheck.check()` | `[]` |
| `checkSolutions()` | `[]` (84 replayed, Extension Cord's included; 36 levels without one) |
| `rewindlab.check()` on `eleclab`'s and `pulleylab`'s 61 scenes | no errors, none unexplained; the seven cable scenes list only `state.stepCounter` not restored (and `body.cornersAt` in `elec-cable-fuse`), nothing changed by a restore, apart 0 px; the rest are the standing ones (`body.cornersAt`, `cells.spare`, `angle` last bits) |
| `drawlab.checks()` (fresh page) | all `[]`, no module failed. (Run first in the page the by-hand tests below had used, `holes` and `levels` listed 7 and 4 scenes; on a fresh page none, and `holelab.check()` and `checkLevels()` were `[]` on their own before.) |
| `drawlab.pair()` (`fewest: 1`) | `elec-cable-lamp` at 6 s (cable at 0.5, dashes): 0.000% of pixels off by more than 32 (0.041% at all, largest 67), none past 64; `elec-cable-fuse` at 0.5 s (cables at 0.68, glowing, round their wheels): 0.000% (0.082% at all, largest 22); `elec-cable-twin` at 3 s: 0.000% (0.040% at all, largest 67), none past 64; noise 0.000% in each |

**Review fixes** (after the first review of this stage):

- The level editor's two ticks ("ropes are wood", "ropes are metal cables") could not be turned on: each change
  handler cleared the other box first, which cleared its own value before it was read. Now each writes both keys in
  one update (`keepPulleys`). By real clicks on Extension Cord's window: Metal off (file: no `pulleyMetal`), Wood on
  (`pulleyWood: true`), Metal on (Wood clears; `pulleyMetal: true`), the page reloaded and the window reopened: Metal
  ticked. The level's file came out byte for byte as it was, so its `pulleyMetal` is now set through the window.
- A cable tying a battery's end to another battery, or to its own other end, carried nothing until something else
  touched a battery: the first look (`sourceTouches`) wanted a conductor at the other end. It takes a source too now;
  `elec-cable-loop` holds it (a short from the first tick).
- A second cable between the same two nodes, or a cable beside a touch or a rod there, was dropped: the graph kept one
  branch per pair of nodes, and which one survived hung on the order of the walk. A cable is always a branch of its
  own now (`addEdge(i, j, extra, own)`); `elec-cable-twin` and `elec-cable-beside` hold it. The 24 older entries of
  the electricity baseline didn't move.
- `warming` never cleared on a cable at rest (it compared the gain with the loss the air had already taken). It now
  holds only while the cable's heat rose by more than `WARMING` over the whole tick (`heatBeforeCooling`):
  `elec-cable-loop` after 20 s rises by 2.7e-7 a tick and `electricityRunning()` is false; the lamp scene's cable
  rises by 7e-3 a tick at 0.5 s, 5e-4 at 5 s and 2e-7 at 15 s. A thin body's `warming` in `heat()` had the same flaw,
  older than this stage (the lamp scene's thin fixed return wire kept `electricityRunning()` true at rest for ever):
  it now compares the body's heat just after the current warmed it with the same a tick before (`wasHeat`), and falls
  back on the tick's gain only for a piece the current didn't warm the tick before. Every `eleclab` scene now answers
  false by 15 s (sampled at 1, 5, 15 and 30 s; the piles left out), where before `elec-long-thin` still answered true
  at 20 s and `elec-cable-lamp` at 50 s.
- Smaller: Rewind keeps the cables' currents (the snapshot carries them), so a live cable keeps its dashes while
  scrubbing; `elec-cable-fuse`'s wheels moved in (770 and 830) so its cables run round their outsides (the entry
  retaken on its own); `endOf` reads the battery's cosine and sine from Box2D (`_b2.c`, `.s`) instead of
  `Math.cos`/`Math.sin` (every baseline held); the stale `liveCables` comment and the unused `isCable` are gone; `eRope`
  is emptied with the edges each pass.
- Left as they are: a cable taken out of the world (undone) keeps its heat until it comes back, as a body out of the
  world does (nothing cools what isn't in the world); a melted cable stays in `rope-fire.js`'s `fired` set until Retry
  (it only means Rewind and Retry look at it).

**By hand** (browser pane, sandbox, port 8139). The Pulley panel's switches, Play, the laser, the eraser and the ropes
were the mouse's own; the battery, the wheel, the lamp and the fixed return wire were put in from the console with the
tools' own makers (`makeBattery`, `makeWheel`, `makeLamp`, a fixed metal stroke).

- The Metal switch turns Wooden off and the other way round.
- A cable dragged from the battery's + end over the wheel to the lamp threads the wheel (`via` 1) and is metal; with
  gravity on the lamp lit (0.0419 A, glow 0.26) and the cable warmed (0.45 after 3 s).
- The laser across the cable between the battery and the wheel snapped it; the lamp went dark.
- The scene saved before the cut (`serializeScene`) and loaded on a reloaded page: the cable metal, over its wheel,
  at its saved heat; with gravity on the same current to the last bit (0.04185226640614827) and the heat going on up.
- The cable erased and a plain rope dragged the same way with the switch off: it threads the wheel and the lamp stays
  dark.

**Done differently from the plan.**

- **The level came after the rest,** asked for once the stage was reported (below).
- **A cable's ends heat only by their own halves.** A rope has no body, so its own `I² R` goes to `ropeHeat`, not to
  the bodies it is tied to.

**Not done or not verified.**

- No phone. A rope is drawn on the canvas in both of `pair()`'s pictures, so `pair()` checks what is around the cable,
  not the cable's own look; that was looked at in the pane only.
- `eleclab.names()` doesn't register the lab's scenes with the fire lab's harness (older than this stage): call
  `check()` or `cables()` first before `drawlab.pair()` on one of them.
- The share link and the Save and Load buttons were not pressed (the scene went through `serializeScene` and
  `deserializeScene`, which they use). Undo of a cable, copy and paste and Rewind by hand weren't tried: `rewindlab`
  and `cableState()` cover Rewind and Retry from the console.
- No sound of its own: a melting cable uses the blown wire's snap, and a live one the battery's hum.

**The level: Extension Cord** (`levels/extension-cord.json`, Live Wires' fifth, level 120, 2 stars).

- **The idea:** Short Circuit's wire under the ball, with the circuit pulled apart. The right rail touches a fixed
  battery's − end (strength 2.5) high on the right; the left rail ends in a post high on the left; a fixed wheel
  hangs between them at the top. The player has the Pulley tool with metal ropes and no wheels of their own
  (`pulleyWheels: false`, `pulleyMetal: true`), 2 pieces, par 1. Hint: "A metal cable carries a current. Run one
  from the battery over the wheel to the far rail."
- **Made** in the level editor (Edit on the level select, on localhost): a seed file and its line in
  `js/challenges/levels.js` (after `pullThePlug`), then the bodies put in with the tools' makers from the console
  (`createStrokeRigidBody` through the fire lab's kit, `makeBattery`, `makeWheel`) and written by the editor's own
  save. Nothing else changes: Live Wires is the last pack, so no pack's stars move, and a player who kept Live Wires
  open by `MOVED_PACKS` keeps it open, since a pack opens if any of its levels is kept.
- **The wire is 1.4 px** (Short Circuit's is 4). A cable and a wire in one loop carry the same current, so the wire
  must warm faster than the cable for the cable to outlast it. A 2 px wire barely does (the thick rails it lies on take
  its heat): it took 21 s, the cable at 0.55 the while. At 1.6 px it melts in 5.6 s, at 1.4 px in 2.6 s. The
  shortest way over the wheel to the left rail (to its nearest corner) is about 505 px of cable: 0.041 A, the cable at
  0.35 when the wire goes (solved at step 199). At that current a cable settles near 0.55 if nothing melts.
- **Measured** (level AI's harness, seeded): the recorded solution (battery's + end, over the top of the wheel, to the
  post) melts the wire at step 157 and is solved at step 265 (4.4 s). The same drag the other way, and one to the left
  ledge, solve it too (272 and 385 steps). A cable from + to the right rail shorts the battery and melts the cable,
  not the wire; one from the − end, or none, leaves the ball where it is.
- **Played** from level select with the level opened for a new profile (on port 8147, its storage cleared after):
  the Pulley tool chosen and Go pressed with the mouse, the cable dragged through `playPointer` (the pane's drag
  tool draws straight lines, and a straight line from the battery can't cross the wheel). The cable carried its
  dashes, the wire glowed and melted, the ball fell into the cup: "Solved! ★★★".
- **Checks** after it (fresh page): `drawlab.checks()` all `[]`; `checkSolutions()` `[]`, now 84 replayed;
  `holelab.checkLevels()` `[]`, and its baseline took level 119 (the new one) in, the 111 older entries unchanged.
- **Not tried:** a phone, and a person who hasn't seen the solution. The 1.4 px wire is thin to see.

## Checks, in one place

- Every stage: `holelab.check()` and `checkLevels()`, `firelab.check()`, `eleclab.check()`, rewindlab,
  `checkSolutions()`, `mattercheck.check()`, statecheck: all `[]`, since nothing they build holds a pulley.
- From stage 0: `pulleylab.check()` against its baseline; two runs equal; PC and phone equal.
- Drawing (stages 1, 3, 4): `drawlab.checks()`, and `pair(scene)` for a scene with ropes and wheels.
- From stage 2: by hand, since only the UI reaches it: threading with mouse and touch, undo, erase, Select, copy and
  paste, Rewind across a rope being made and snapped, a save and a share link reloaded.
- Stage 5: each level solved by hand on PC and phone, and its solution replaying.

## What the game does with joints today

Surveyed 2026-12-19 over everything outside `js/dev/`: every call of `Composite.allConstraints`, and every read of
`bodyA`, `bodyB`, `pointAWorld` and `pointBWorld`. This is stage 1's checklist (stage 3's for the laser and the
blast). Each line is code that today takes a joint to be two ends with a straight line between them.

**Must skip a pulley** (it has no Box2D joint, and its length is not a straight distance):

- `physics/box2d/joints.js:127` `realizeJoint`: the one place to return early. `realizeWaitingJoints` (step.js:80,
  transform.js:177 and 280) and `box2dAdded` (compat.js:132) both go through it.
- `joints.js:278` `turnJointEnds`: never sees it; the solver turns the ends.
- `physics/motors.js:28` `jointStretch` and `mechanisms.js:55`: a Breakable joint's stretch is the straight distance
  less its length. A rope breaks by its pull instead (stage 3).
- `physics/electricity.js:497` and `690`: every joint with two bodies is a branch. A rope is skipped there; since
  stage 6 a cable is a branch of its own (`cableBranch`).
- Already harmless without a Box2D joint: `driveJoint`, `freeJoint`, `tuneJoint`, `destroyJoint` (they return),
  `physics/solids.js:156` `softenJoints` (a rope on hot metal doesn't stretch), `box2d/body.js:228` `destroyBody`.

**Must count the wheels as the joint's bodies** (each matches `bodyA` or `bodyB` only):

- Going with a body: `toys/common.js:39` `detachConstraints` (everything `consumeBodies` takes: holes, shatter,
  melting, the bomb), `scene/editing.js:23` `removeEntities` (eraser, undo, Select's delete), `toys/holes/ground.js:43`.
- Coming back with it: `toys/rewind.js:109`, `scene/editing.js:134` and `225` (redo, `restoreDeleted`),
  `physics/burning.js:835` `restoreLetGo`.
- A body cut or bitten, its joints moved to the pieces (they make the joint again, sharing `customMeta`):
  `physics/burning.js:1080` `swapIn`, `tools/swap.js:146` `swapBody` (laser, drill, hammer), `toys/wells.js:527`
  `reattach`, `tools/hammer.js:50`. A wheel is not cut (stage 3 says what the tools do to one), but a tied body is.
- Fire letting go: `physics/burning.js:809` `releaseBurntJoints` looks at the body under each end. A wheel has no
  material, so the ends are enough.
- Points that move with a body: `burning.js:207` `scaleBody`, `physics/etch-shape.js:145` `frameMoved`. Ends only: a
  wheel is its own body, and the rope goes over its middle.
- Portals: `toys/common.js:9` `collectConstrainedBodies` (a joined body isn't teleported): wheels too.
- Blasts: `physics/blast.js:470` `snapJoints`, by `JOINT_HOLDS`, which has no line for a pulley: it never snaps
  until stage 3 gives it one.
- Saves and copies: `scene/serialize.js:65` `constraintRecord`, `:110` `serializeParts` (keeps a joint whose two ends
  are in the selection: the wheels must be too), `:427` `addParts`; `tools/clipboard.js:119` `placed` moves fixed
  ends by the paste's offset (a rope's fixed tie is one of those).
- Select: `physics/transform.js:17` `worldPinsOf` and the move, turn, scale and mirror that use it (a joint's fixed
  end moves when its one body is selected), `:149` `scaleBodies` (length).

**Must use the rope's path, not the line between its ends:**

- `render/constraints.js:104`: the straight line and end dots that everything not a pin, spring or weld gets.
- `scene/editing.js:281` `eraseAtPoint`: a joint is hit near the middle of that line or near its first end. A rope
  is hit near any strand.
- `tools/laser.js:250` `cutJoints`: the beam against the segment between the ends. A rope: against each strand.

**Fine as they are:** `physics/model/world.js` (the list), `core/engine.js:48` (generators only),
`physics/jelly.js` (beads only), `tools/car.js` (axles only), `challenges/challenge.js:212` (Retry puts back a
level's joints that are missing, and resets nothing in them: stage 4's burn state is reset by its own
declaration), `input/pointer.js:232` `addDrawn` (a thing with bodies and joints as one undo step: what the Pulley
tool hands it).

**Already so, and kept:** erasing a single joint is not an undo step; `worldRemove` of a body leaves its joints in
the world, waiting.

In the campaign's files today: 49 chain joints, 7 pins and 4 rods over 120 levels, with the keys `jointType`,
`color`, `hidden`, `breakStress`, `motorEnabled` and `motorSpeed`.

## Risks

- **A rope solved outside Box2D is softer than a joint inside it.** One impulse a step, not one a sub-step. Fine in
  every scene tried; stage 0's gate is where a scene that shows it would be found.
- **Wrapped geometry is new.** The console test used points. Tangents between two wheels, a tie that comes close
  to a rim, and a wheel a rope has left altogether (a strand lifting off as things swing) each need a rule; the
  simplest (the rope keeps its side of every wheel, whatever the angle) may look wrong when a load swings far round.
- **The arctangent of our own** has to be exact enough that a rope's length doesn't creep as it winds and unwinds.
- **A rope that passes through things** may read as a bug in a busy level. The levels are laid out for it, and the
  editor could warn when a level's rope crosses a body at rest.
- **About forty places handle joints** and each assumes two ends. One missed shows up as a rope left behind by its
  wheel, drawn as a straight line, or carrying a current. The two helpers (a joint's bodies; a joint made again)
  keep the rule in one place, and changing the callers to use them must leave every lab `[]`.
- **Fire on a thing with no body** is a second way of burning beside the cells. It is kept small: lit points, a
  speed, a time.

## Decisions taken (2026-12-19)

- **The rope is solved by the game,** not made of beads.
- **Wheels and rope first;** the winch later.
- **A new pack, Heavy Lifting, before Live Wires** (see The levels). Rope & Pulley keeps its name and its levels.
- **After the basics, fire and electricity.** Black holes and acid on a rope are not planned.
- **Each level says whether the player may place wheels** or only thread ropes over its own.
- **Plain rope is the default** and nothing harms it; wood and metal are choices.

Nothing is open. Stage 0's gate is the next thing to bring to the user: its numbers, and whether to build on them.

## Not in this plan

- The winch, and a generator turned by a rope (section 9).
- Black holes and the hole gun cutting a rope; acid on a rope.
- A rope that collides, sags with its own weight or snags.
- A rope with no wheel (a string that can go slack), though the solver would do it.
- Belts and gears.
