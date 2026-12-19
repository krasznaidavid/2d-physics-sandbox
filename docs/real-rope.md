# A real rope: beads carried by the solved pull

A plan (written 2026-12-19). Stage R0, the gate, is done: see "R0 results"; nothing in the game is built. It follows `docs/pulleys.md`, whose stages 0 to 4 are in the game and
whose stage 5 (the Heavy Lifting levels) is built but not committed.

Today a pulley rope is a rule with no bodies: it pulls exactly, but it is only drawn. It has no weight, a slack rope's
sag is a curve the drawing makes up, and a rope that is cut, snapped or burnt through is drawn falling for a second and
is then gone. The plan: the rope you see becomes a chain of real Box2D bodies that lies on the wheels by contact, hangs
and swings when slack, and stays in the world as two loose ends when it parts. The pull stays the solved rope's.

- **Decided by the user (2026-12-19):** the rope is made of real bodies in Box2D, and those bodies touch only the
  pulley wheels and what the rope is tied to. Everything else still passes through it.
- **Decided by measurement (below):** the beads do not carry the load. A chain of beads between two weights stretches
  or sticks; the solved rope goes on giving the pull, and the beads are so light that the loads don't feel them.

## What was measured

In the console, with the game's own bodies and the lab's harness (`js/dev/firelab.js`), steps of 1/60 s, on the PC.
Nothing was added to the repo. Beads were round bodies of radius 3 with category bit `0x4000` and a mask of only that
bit; the wheels were given the bit too; links were the game's distance joints.

**Beads carrying the load** (10 against 8.2 over a fixed wheel of radius 40, no solved rope):

| Beads | Rope's weight | Chain stretched | Heavy side after 300 steps |
|---|---|---|---|
| the solved rope, for comparison | none | 0 px | fell 161 px |
| 83 of 0.02, 6 px apart | 1.7 | 324 px | both weights fell almost freely |
| 83 of 0.1 | 8 | 79 px | 152 px |
| 50 of 0.2, 10 px apart | 10 | 18 px | 142 px |
| 50 of 1 | 50 | 6 px | 5 px, then stopped |
| 31 of 1, 16 px apart | 31 | 3 px | 53 px |

Light beads can't hold heavy loads at the game's four sub-steps, and beads heavy enough to hold them outweigh the
loads. More sub-steps or other joint tuning would move every scene and level in the game.

**Beads on the solved rope** (the solved rope gives the pull; the chain is tied to the same two ends):

| Case | Solved rope alone | With beads of 0.01 | With beads of 0.0002 |
|---|---|---|---|
| 10 against 8.2, wheel r 40, heavy side after 300 steps | 161.1 px | 164.3 px | |
| 10 against 8.2, wheel r 16 | 170.2 px | 170.6 px | |
| 1.4 against 1.2, wheel r 16 | | 146 px (a chain rope alone: 4 px and stopped) | |
| 10 against 10, wheel r 16, 300 steps | | 0.01 px | |
| 2 to 1, weight 0.6 of the load: load rose in 240 steps | 81.4 px | 56.2 px | 80.8 px |
| 2 to 1, weight 0.5 of the load (balance), 240 steps | | load sank 19.2 px | 0.46 px |

- A chain of 148 beads of 0.01 weighs 1.5 against a load of 12.7, and that is enough to slow a 2 to 1 by 30% and
  tip a balance. At 0.0002 a bead the loads are within 1% of the rope with no beads.
- **The chain stretches under its own slack:** 148 links 8 px apart ran 30 to 36 px long (3%), whatever the beads
  weighed, and hung in a visible loop under the riding wheel. 73 links 16 px apart ran 9.5 px long (0.8%).
- **It wraps by contact:** no bead sank more than 0.06 px into a wheel in these runs (none of them was a snatch).
- **A parted rope is real rope:** with the solved rope and one link removed, one end fell with its weight and the
  other ran over the wheel after its own.
- **Cost:** 43 to 123 µs a step for a scene with 50 to 148 beads as ordinary game bodies, against 14 to 24 µs.

Not measured: a snatch after slack, a wheel of the smallest radius (10), a swinging load, more than one rope, a
phone, and whether a Rewind or a reload carries on to the same bit.

## The design

1. **Two things with one name.** A rope is still one joint (`customMeta.jointType: 'pulley'`) and
   `js/physics/pulleys.js` still solves it: nothing about the pull, the Breakable load or the order of a step
   changes. Each rope also owns a chain of beads. The solver never reads a bead.
2. **The beads are Box2D bodies the rope owns, not game bodies.** A game body costs a model object whose every
   vertex is turned each step, a kept picture, a pose snapshot, 7 KB of Rewind history and about 215 bytes in every
   save and share link; a sandbox link is the whole scene uncompressed in the address. A new module
   (`js/physics/rope-beads.js`) makes the beads and their links straight through the wasm API in the same Box2D
   world, so gravity and the step are Box2D's, and reads their places back after each step into one array per rope.
   The eraser, the body counter, materials, heat, blasts, wells, magnets and fans never see them, which is also what
   "touches only wheels and what it is tied to" asks for.
3. **What they touch.** Two category bits, free today (the game uses only category 1 and negative groups): a bead's
   category is `0x4000` and its mask `0x8000` alone, and a wheel's Box2D shapes carry `0x8000` too. (One bit for both,
   as first planned, makes beads touch each other: R0.) So beads touch neither each other nor anything else, and a
   rope can be threaded twice round. A wheel gets its bit from `customMeta.pulleyWheel` when its Box2D shape is made,
   since saves keep only the group. Bodies a rope is tied to get it in stage R3.
4. **Light and thin.** Beads weigh next to nothing (0.00005, set by the gate: at 0.0002 a balance drifts 0.7 px in
   600 steps), so the loads don't feel the rope. Their collision radius is about 1.5 px, so the chain lies within a pixel or two of the solved rope's own
   line round a wheel, and it is drawn as thick as the rope is now.
5. **Links.** Round beads on distance joints that are ropes (free from 0 to their length, never pushing), 12 px
   (R0: capsules on pins sink into small wheels, rods do no better, and the joints can't be made firmer than Box2D's
   default of 60 Hz). Box2D's default tuning, no bullets.
6. **Made along the path.** When a rope is made (the tool, the editor, a load of a save from before), its beads are
   laid along its path, strands and arcs, with the maths the path already has (`shapePointAt`, the sine and cosine
   series). From then on they are where Box2D puts them.
7. **Taut and slack.** Slack, the chain sags and swings for real, and the drawn sag goes. Taut, it does not stay on
   the line by itself (R0: 4 to 12 px off in steady scenes, 80 to 95 in a snatch), so after each step the beads of a
   taut rope are put back onto its path, with the wheels grown by the bead's radius, at the speed that point of the
   path moves (`drawBack`). A taut rope is then drawn where the solved rope is, through bodies that Box2D carries on
   with the moment the rope goes slack or parts. A slack rope that comes taut jumps onto the line in that step.
8. **Parting.** The laser, a blast, a Breakable rope's own pull and fire end the solved rope as now and cut one link
   of the chain where it happened. The two pieces stay in the world as loose ends, each tied at one end, until
   erased or until Retry; a wooden one goes on burning. `noteSnapped` and its one-second drawing go.
9. **State.** A rope's beads (place and speed) are state on the joint, kept by its own snapshot as grids are,
   since the state table's codecs hold single numbers: Rewind and Retry restore them, by making the beads again
   from the snapshot (moved back in place they carry their links' warm starting along, which is worse: R0). A save writes a rope's beads
   only when it is slack or parted; a taut rope is laid again from its path, so level files and links stay as short
   as now and saves from before load.
10. **Drawing.** One line through the beads on the canvas, with today's looks (plain, wooden, charred, Breakable).
    Drawing writes nothing.
11. **Same result everywhere.** The beads are in the game's one Box2D world, which already gives the same result on
    every device. Whatever of the game's own decides something from them (where a beam crosses, which link parts,
    where fire is) keeps to + − × / and square roots.

## What it is not

- **It still passes through everything but wheels and its ties:** bodies, drops, other ropes. Water doesn't put a
  burning rope out. Nothing rests on it and it doesn't snag.
- **It has no weight a puzzle can use.** A rope heavy enough to matter changes the balance levels.
- **The beads don't hold anything.** With the solved rope gone, a loose end is rope that hangs, no more.

## Stages

Each ends with the labs in `CLAUDE.md` clean, and stops for review.

- **R0: the gate. Lab only.** A prototype of the beads module and `js/dev/ropelab.js`; nothing in the game changes.
  It passes when, on the PC and on the phone:
  - loads move within 1% of the solved rope alone (Atwood, 2 to 1, 4 to 1), and a balance drifts under 0.5 px in 600
    steps;
  - a taut rope's chain stays within 2 px of its line, with a riding wheel, a swinging load, a wheel of radius 10 and
    the snatch (42 falling 80 px of slack), and never ends on the wrong side of a wheel;
  - a rope costs under 40 µs a step on the PC, and a level with four ropes stays inside the phone's frame;
  - two runs are equal, a Rewind and a reload carry on to the same bit, and the phone's fingerprints equal the PC's;
  - making the beads does not change a scene's result by where in the order they were made (Box2D's results depend
    on the order bodies are made in, so beads must have a fixed place in it).

  It also sets the bead's weight, the link's length and kind, and whether rule 7's drawing-back is needed. If the
  chain can't be kept on a taut rope's line, the plan stops here and the rope stays drawn.
- **R1: the beads in the world.** The module, the category bit, a rope's beads made and removed with it, the step,
  Rewind and Retry, saves and loads (old saves too), the drawing. The 30 pulley scenes are shown to move by no more
  than the gate allowed before their baseline is taken again; every other lab stays as it is.
- **R2: tools and parting.** The Pulley tool, Undo and Redo, the eraser's and the selection's reach by the beads;
  the laser, blasts, Breakable and fire cutting a link and leaving loose ends; fire's test points on the beads;
  Retry and Rewind over each of them; the lab's measures for them moved over.
- **R3: what the rope is tied to.** Beads touch the bodies a rope is tied to. A tie is often inside its body, so the
  beads that start inside one must not be thrown out of it: the rule for that is this stage's work. Left out if it
  costs more than it shows.
- **R4: the levels.** The five Heavy Lifting levels and their solutions checked again and played by touch on the
  phone, the level AI, README and docs.

Stage 6 of `docs/pulleys.md` (electricity, the metal cable) comes after R4, on the beads.

## R0 results (2026-12-19)

The prototype is `js/physics/rope-beads.js` (nothing in the game imports it) and the lab `js/dev/ropelab.js`
(`gate()`, `measure(name)`, `variants()`, `speed()`, `repeats()`, `restores()`, `order()`, `picture()`). The beads are
made straight through the wasm API in the game's Box2D world, after the scene is built, and read back after every step
with one `BodyStateBuffer` call a rope. Nothing in the game had to change for the prototype: the wheels' bit is set on
their Box2D shapes from the lab, and the lab steps `physicsStep()` and then the beads. Measured on the PC in the
Browser pane (hidden, so speeds are the median of 5 rounds alternated in one tab), 600 steps a scene unless said.

**Verdict: the gate fails as written, on three criteria; the main question passes.** A taut rope's chain can be kept on
its line, cheaply in exactness, but only by rule 7: on its own the chain does not stay there. Fails: a long rope costs
more than 40 µs a step, beads went 3.7 px into a wheel in the snatch, and a Rewind does not carry on to the same bit.
On the phone (Honor Magic V2, Chrome 159) the fingerprints equal the PC's, and four ropes cost about a ninth of a 90 Hz
frame a step.

| Criterion | Number | Verdict |
|---|---|---|
| loads within 1% of the solved rope alone (Atwood r 40/16/10, 2 to 1, 4 to 1, two ropes, at step 240) | 0.118% at most (4 to 1) | pass |
| the snatch's and the swing's loads | 0.034%, 0.061% | pass |
| a balance's drift in 600 steps (2 to 1, 4 to 1; the solved rope alone drifts 0) | 0.134 px, 0.179 px | pass |
| a taut rope's chain within 2 px of its line, every step it is taut (all eight scenes, the snatch and the swing too) | 1.55 px (the bead's radius, on the wheels) | pass, with rule 7 |
| no bead through a wheel | 5 bead-steps with a bead's middle inside the wheel, 3.68 px deep, all in the snatch | **fail** |
| none on the wrong side of a wheel at the end | 0 | pass |
| under 40 µs a step a rope (PC) | 30 µs (Atwood r 16, 35 beads), 38 µs a rope in the four-rope level (195 beads, 171 µs a step against 19 without), 114 to 121 µs (the 4 to 1's rope, 1,700 px, 141 beads) | **fail** for long ropes |
| two runs equal to the last bit (ten scenes) | all | pass |
| a reload (saved mid-run, world cleared, built again with the beads from the save) twice: the same bit | all six | pass |
| a Rewind restored twice from one snapshot: the same bit | 1 of 6 (the slack rope); the solved rope alone passes in Atwood and 2 to 1, fails in the snatch | **fail** |
| beads made right after their rope or after the whole scene: the rest the same | the same to the bit in all six scenes; a box that touches no rope is the same with beads and without | pass |
| the phone's fingerprints equal the PC's (eight scenes, 600 steps, beads and bodies) | all eight | pass |
| a level's worth on the phone against its frame (the four-rope level, 195 beads, ten boxes; median of 3 rounds of 300 steps, screen on, thermal status 0) | 1.42 ms a step with beads against 0.21 ms without: 1.21 ms more, 11% of the 11.1 ms frame at 90 Hz; one rope of 35 beads 0.25 ms more (about 7 µs a bead, 8 times the PC) | pass on its own; not measured inside a busy level's frame |

**What was chosen and why**

- **Round beads of radius 1.5 on distance joints that are ropes** (`enableSpring` with no spring, a limit from 0 to
  the link's length): they never push, so a slack chain can be laid and can fold. Rods (exact length) measured the same
  and push. **Capsules on pins** were rejected: on the small wheels their middles sink into the rim (314 to 2,653
  bead-steps inside a wheel against 5), and they are no closer to the line.
- **Links of 12 px.** 8 px ran twice as long past their length (100 px against 51 in the snatch) and costs 50% more;
  16 px is cheaper (22 µs against 30 a rope) and, with rule 7, on the line as well (by construction), but draws a coarser bend on a
  wheel of radius 10 and a coarser slack curve. 16 px is the choice if speed decides.
- **A bead of 0.00005.** The drift of a balance goes with the beads' weight: 0.70 px at 0.0002, 0.19 at 0.00005, 0.034
  at 0.00001 (2 to 1, no rule 7; 4 to 1 and two ropes alike). 0.001 moved the loads 4.2%.
- **Box2D's own joint tuning (60 Hz, damped 2).** 120 Hz gave the same bits as 60: Box2D holds a joint's tuning to a
  quarter of its substep rate (4 substeps at 60 a second), so the links can't be made firmer. 30 Hz ran three times as
  long.
- **No bullets.** Every number came out the same with them: the fixed wheels already get Box2D's continuous collision,
  and no bead met a moving wheel fast enough to need it.
- **No air.** Damping 0.6/s (about the game's air) changed little (line 80 against 95 px without rule 7).
- **Rule 7, at full share, after each step, onto the path with the wheels grown by the bead's radius, at the path's
  speed.** Without it, no variant kept a taut chain within 2 px: 3.9 to 5.3 px over one wheel, 10 to 12 with riding
  wheels, 80 to 103 px in the snatch, and links running 4 to 50 px past their length in all. At half share the chain
  stays within 1.8 px once settled, but takes several steps to come onto the line after the snatch (34 px off). Drawn back
  onto the rope's own path, the beads sat half inside every wheel (thousands of bead-steps), hence the grown wheels.

**What rule 7 costs in exactness.** Box2D's step puts a taut chain 2 to 3 px off its line over a fixed wheel, 4 to 5
in a balance and 6 to 9 with riding wheels; rule 7 moves it back each step. Part of that is the rule itself: the grown
path is longer than the chain by the bead's radius times the wrap, and the links pull the beads in by that much each
step. A slack chain that comes taut jumps onto the line in one step (75 px in the snatch). So a taut rope is drawn
exactly where the solved rope is, and its beads are Box2D's only while it is slack or parted. The loads do not feel
the rule: 0.12% at most, as above. It is the game's own code moving things, with + − × / and square roots only.

**What the engine made harder than the plan assumed (and what R1 must change in the game)**

- **Two bits, not one** (design 3).
- **The wheel's bit is lost** whenever its Box2D body is made again (it leaves and comes back, a change of shape,
  a renewed world): the prototype checks each wheel's Box2D record every step and sets the bit again. R1 gives it in
  `js/physics/box2d/body.js` from `customMeta.pulleyWheel` as the shape is made.
- **A hook after the step.** The beads need nothing from the game to move, but rule 7 and the read-back run after
  `Engine.update` and `turnRopeEnds` in `js/loop.js` `physicsStep`.
- **A cleared world takes the beads with it** (`renewWorld`): the prototype notices the new world id and drops them;
  R1 makes them again after a load, from the save or along the path.
- **Rewind is not exact with beads.** A restore that makes the beads again from the snapshot is exact twice only if
  Box2D's own state beyond places and speeds (its id pools, its broadphase tree, warm starting) is the same, and after
  a Rewind it is not; moving the same beads back in place is worse (all six scenes differ). A reload, which builds the
  whole Box2D world again, is exact. So R1 either builds the Box2D world again on a Rewind restore when a rope has
  beads, or accepts that a Rewind with beads carries on a little differently, as the game already does in contact-heavy
  scenes (the snatch without beads).
- **Cost is a bead's, not a rope's:** about 0.5 µs a bead a step for Box2D and 0.35 for rule 7 on the PC, so a rope
  costs by its length: under 40 µs up to about 45 beads (540 px at 12 px links, 720 at 16). On the phone a bead costs
about 6 to 7 µs a step, eight times the PC. A block and tackle's rope is
  longer. R1 could let Box2D skip a taut rope's beads altogether (`b2Body_Disable` while taut, the chain drawn from the
  path, enabled with the path's speeds when it goes slack); that was not measured.
- **The snatch puts beads into the wheel:** a slack chain dragged onto the r 40 wheel by the falling 42 went 3.7 px
  into it for 5 bead-steps, in every variant, bullets too (the joint pulls the bead through the contact). It came out
  on the right side.
- **Slack falls through the floor.** Beads touch only wheels, so a slack rope between two loads on the floor hangs
  through it (`rope-slack-floor`). The plan says so ("passes through everything"); seen, it looks wrong.
- **A parted chain is not in a save:** its joint is out of the world. R2 has to keep loose ends in saves.
- Contact events: bead shapes have them off and no owner, so `js/physics/box2d/contacts.js` skips any that come.

**The game is untouched:** the stage adds two files and changes none. With them in the tree, `mattercheck.check()`,
`pulleylab.check()`, `repeats()`, `holelab.check()`, `checkLevels()`, `eleclab.check()`, `checkSolutions()`,
`drawlab.checks()` (all five) and `firelab.check()` are `[]`, and `pulleylab.gate()` gives two equal runs and its 2 to 1
balanced to 0%. Pictures from `picture()`: a taut rope over a wheel, a slack one hanging, a parted one
(`dev/lab/ropelab-taut.png`, `ropelab-slack.png`, `ropelab-parted.png`, on the machine that took them).

**Not measured:** the phone's frame with the beads inside a real level as it is drawn (only the physics step was timed,
with the screen on and the tab in front); the slack
chain's look against the drawn sag; a rope made by the tool mid-run among other bodies (order was tested only for
beads made at the scene's build); fire, the laser and blasts on beads (R2); a rope threaded twice round one wheel;
heavy scenes for speed (the four-rope level has ten other boxes); the cost of rule 7 written without allocations.

## Open, for the user

- **Loose ends:** they stay until erased or Retry (the plan), or fade after a few seconds.
- **Stage 5 first:** fix its three playability notes and commit it before R0 (the plan), or hold it until R4.
- **The liquids merge** waits for "pulleys to land": after R4 (the plan), or after stage 5 with the rope following.

## Risks

- **The chain and the pull disagree.** They are two models of one rope. A snatch, a small wheel or a fast swing may
  put the chain where the solved rope isn't. The gate measures it first; rule 7 is the answer if it happens.
- **Order in Box2D.** Beads made at another moment after a load or a Rewind could change how other bodies in the
  scene come out. The gate tests it.
- **Speed on a phone.** 40 to 80 more bodies a rope, in levels that already run near the frame.
- **Loose ends are a new kind of thing:** a rope with one tie. Every place that expects two (about forty handle
  joints) has to be checked again, as in stage 1.
- **Rewind's memory:** about half a megabyte of history a rope.
