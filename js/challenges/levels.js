// The campaign's levels, in the order they are played. Each is a file in levels/ (scene format v4 plus its id
// and difficulty, see editor/level-file.js), made and changed in the level editor: on localhost the level
// select's Edit switch opens one there, and dev/serve.py lets the editor write it back.
// A new level: add its file to levels/ and its line here, where its place in the list puts it in a pack.
import bridgeTheGap from '../../levels/bridge-the-gap.json' with { type: 'json' };
import overTheWall from '../../levels/over-the-wall.json' with { type: 'json' };
import theVault from '../../levels/the-vault.json' with { type: 'json' };
import pushOff from '../../levels/push-off.json' with { type: 'json' };
import meltTheGate from '../../levels/melt-the-gate.json' with { type: 'json' };
import spikeAlley from '../../levels/spike-alley.json' with { type: 'json' };
import bankShot from '../../levels/bank-shot.json' with { type: 'json' };
import upIsDown from '../../levels/up-is-down.json' with { type: 'json' };
import gravityAssist from '../../levels/gravity-assist.json' with { type: 'json' };
import rockOut from '../../levels/rock-out.json' with { type: 'json' };
import underTheSpike from '../../levels/under-the-spike.json' with { type: 'json' };
import detour from '../../levels/detour.json' with { type: 'json' };
import corrosion from '../../levels/corrosion.json' with { type: 'json' };
import portalRelay from '../../levels/portal-relay.json' with { type: 'json' };
import demolition from '../../levels/demolition.json' with { type: 'json' };
import trapdoor from '../../levels/trapdoor.json' with { type: 'json' };
import repulsor from '../../levels/repulsor.json' with { type: 'json' };
import theLongWay from '../../levels/the-long-way.json' with { type: 'json' };
import vaultHeist from '../../levels/vault-heist.json' with { type: 'json' };
import grandFinale from '../../levels/grand-finale.json' with { type: 'json' };
import biteSized from '../../levels/bite-sized.json' with { type: 'json' };
import rubble from '../../levels/rubble.json' with { type: 'json' };
import heavyLid from '../../levels/heavy-lid.json' with { type: 'json' };
import cageMatch from '../../levels/cage-match.json' with { type: 'json' };
import bigCrunch from '../../levels/big-crunch.json' with { type: 'json' };
import kindling from '../../levels/kindling.json' with { type: 'json' };
import raft from '../../levels/raft.json' with { type: 'json' };
import glassFloor from '../../levels/glass-floor.json' with { type: 'json' };
import bounceHouse from '../../levels/bounce-house.json' with { type: 'json' };
import thinIce from '../../levels/thin-ice.json' with { type: 'json' };
import hotPlate from '../../levels/hot-plate.json' with { type: 'json' };
import furnace from '../../levels/furnace.json' with { type: 'json' };
import acidBath from '../../levels/acid-bath.json' with { type: 'json' };
import powderKeg from '../../levels/powder-keg.json' with { type: 'json' };
import upUpAndAway from '../../levels/up-up-and-away.json' with { type: 'json' };
import bucketBrigade from '../../levels/bucket-brigade.json' with { type: 'json' };
import shortFuse from '../../levels/short-fuse.json' with { type: 'json' };
import glassJar from '../../levels/glass-jar.json' with { type: 'json' };
import liftOff from '../../levels/lift-off.json' with { type: 'json' };
import etched from '../../levels/etched.json' with { type: 'json' };
import testDrive from '../../levels/test-drive.json' with { type: 'json' };
import hillClimb from '../../levels/hill-climb.json' with { type: 'json' };
import bulldozer from '../../levels/bulldozer.json' with { type: 'json' };
import rockGarden from '../../levels/rock-garden.json' with { type: 'json' };
import rocketJump from '../../levels/rocket-jump.json' with { type: 'json' };
import risingTide from '../../levels/rising-tide.json' with { type: 'json' };
import sandbag from '../../levels/sandbag.json' with { type: 'json' };
import counterweight from '../../levels/counterweight.json' with { type: 'json' };
import quench from '../../levels/quench.json' with { type: 'json' };
import coolIt from '../../levels/cool-it.json' with { type: 'json' };
import doodleBridge from '../../levels/doodle-bridge.json' with { type: 'json' };
import rollingStone from '../../levels/rolling-stone.json' with { type: 'json' };
import confetti from '../../levels/confetti.json' with { type: 'json' };
import lever from '../../levels/lever.json' with { type: 'json' };
import dominoes from '../../levels/dominoes.json' with { type: 'json' };
import ropeBridge from '../../levels/rope-bridge.json' with { type: 'json' };
import wreckingBall from '../../levels/wrecking-ball.json' with { type: 'json' };
import cutTheRope from '../../levels/cut-the-rope.json' with { type: 'json' };
import seesaw from '../../levels/seesaw.json' with { type: 'json' };
import kitCar from '../../levels/kit-car.json' with { type: 'json' };
import jellyTrampoline from '../../levels/jelly-trampoline.json' with { type: 'json' };
import acidCrossing from '../../levels/acid-crossing.json' with { type: 'json' };
import backstop from '../../levels/backstop.json' with { type: 'json' };
import cushion from '../../levels/cushion.json' with { type: 'json' };
import trampolineAct from '../../levels/trampoline-act.json' with { type: 'json' };
import pushStart from '../../levels/push-start.json' with { type: 'json' };
import sled from '../../levels/sled.json' with { type: 'json' };
import hover from '../../levels/hover.json' with { type: 'json' };
import moonShot from '../../levels/moon-shot.json' with { type: 'json' };
import retroRocket from '../../levels/retro-rocket.json' with { type: 'json' };
import upsideDown from '../../levels/upside-down.json' with { type: 'json' };
import drift from '../../levels/drift.json' with { type: 'json' };
import ceilingRun from '../../levels/ceiling-run.json' with { type: 'json' };
import orbit from '../../levels/orbit.json' with { type: 'json' };
import flipFlop from '../../levels/flip-flop.json' with { type: 'json' };
import firstNote from '../../levels/first-note.json' with { type: 'json' };
import staircase from '../../levels/staircase.json' with { type: 'json' };
import xylophone from '../../levels/xylophone.json' with { type: 'json' };
import drumRoll from '../../levels/drum-roll.json' with { type: 'json' };
import doReMi from '../../levels/do-re-mi.json' with { type: 'json' };
import overTheHills from '../../levels/over-the-hills.json' with { type: 'json' };
import duneBuggy from '../../levels/dune-buggy.json' with { type: 'json' };
import blackIce from '../../levels/black-ice.json' with { type: 'json' };
import bridgeOut from '../../levels/bridge-out.json' with { type: 'json' };
import tunnelVision from '../../levels/tunnel-vision.json' with { type: 'json' };
import stuntPark from '../../levels/stunt-park.json' with { type: 'json' };
import rampBuilder from '../../levels/ramp-builder.json' with { type: 'json' };
import portalDrive from '../../levels/portal-drive.json' with { type: 'json' };
import volcanoRun from '../../levels/volcano-run.json' with { type: 'json' };
import demolitionDerby from '../../levels/demolition-derby.json' with { type: 'json' };
import bucketLine from '../../levels/bucket-line.json' with { type: 'json' };
import rube from '../../levels/rube.json' with { type: 'json' };
import fireEscape from '../../levels/fire-escape.json' with { type: 'json' };
import spaceStation from '../../levels/space-station.json' with { type: 'json' };
import theWorks from '../../levels/the-works.json' with { type: 'json' };
import dinnerBell from '../../levels/dinner-bell.json' with { type: 'json' };
import cleanCut from '../../levels/clean-cut.json' with { type: 'json' };
import roundAndRound from '../../levels/round-and-round.json' with { type: 'json' };
import slowBurn from '../../levels/slow-burn.json' with { type: 'json' };
import nightFerry from '../../levels/night-ferry.json' with { type: 'json' };
import swingShift from '../../levels/swing-shift.json' with { type: 'json' };
import curiePoint from '../../levels/curie-point.json' with { type: 'json' };
import coldWeld from '../../levels/cold-weld.json' with { type: 'json' };
import tailwind from '../../levels/tailwind.json' with { type: 'json' };
import scrapCrane from '../../levels/scrap-crane.json' with { type: 'json' };
import hourglass from '../../levels/hourglass.json' with { type: 'json' };
import hotCrossing from '../../levels/hot-crossing.json' with { type: 'json' };
import greaseFire from '../../levels/grease-fire.json' with { type: 'json' };
import tunnelBoring from '../../levels/tunnel-boring.json' with { type: 'json' };
import towTruck from '../../levels/tow-truck.json' with { type: 'json' };
import dumbwaiter from '../../levels/dumbwaiter.json' with { type: 'json' };
import twoForOne from '../../levels/two-for-one.json' with { type: 'json' };
import cutLoose from '../../levels/cut-loose.json' with { type: 'json' };
import ropeBurn from '../../levels/rope-burn.json' with { type: 'json' };
import sandLift from '../../levels/sand-lift.json' with { type: 'json' };
import shortCircuit from '../../levels/short-circuit.json' with { type: 'json' };
import lightningStrike from '../../levels/lightning-strike.json' with { type: 'json' };
import wetWire from '../../levels/wet-wire.json' with { type: 'json' };
import pullThePlug from '../../levels/pull-the-plug.json' with { type: 'json' };
import extensionCord from '../../levels/extension-cord.json' with { type: 'json' };

export * from './kit.js';

// Each level file as it is in levels/: the level editor writes an edited level back here too
export const LEVEL_FILES = [
    bridgeTheGap, overTheWall, theVault, pushOff, meltTheGate, spikeAlley, bankShot, upIsDown, gravityAssist,
    rockOut, underTheSpike, detour, corrosion, portalRelay, demolition, trapdoor, repulsor, theLongWay, vaultHeist,
    grandFinale, biteSized, rubble, heavyLid, cageMatch, bigCrunch, kindling, raft, glassFloor, bounceHouse,
    thinIce, hotPlate, furnace, acidBath, powderKeg, upUpAndAway, bucketBrigade, shortFuse, glassJar, liftOff,
    etched, testDrive, hillClimb, bulldozer, rockGarden, rocketJump, risingTide, sandbag, counterweight, quench,
    coolIt, doodleBridge, rollingStone, confetti, lever, dominoes, ropeBridge, wreckingBall, cutTheRope, seesaw,
    kitCar, jellyTrampoline, acidCrossing, backstop, cushion, trampolineAct, pushStart, sled, hover, moonShot,
    retroRocket, upsideDown, drift, ceilingRun, orbit, flipFlop, firstNote, staircase, xylophone, drumRoll, doReMi,
    overTheHills, duneBuggy, blackIce, bridgeOut, tunnelVision, stuntPark, rampBuilder, portalDrive, volcanoRun,
    demolitionDerby, bucketLine, rube, fireEscape, spaceStation, theWorks, dinnerBell, cleanCut, roundAndRound,
    slowBurn, nightFerry, swingShift, curiePoint, coldWeld, tailwind, scrapCrane,
    hourglass, hotCrossing, greaseFire, tunnelBoring, towTruck,
    dumbwaiter, twoForOne, cutLoose, ropeBurn, sandLift,
    shortCircuit, lightningStrike, wetWire, pullThePlug, extensionCord
];

// Each level's settings: id (keys the saved progress), title, hint, difficulty (1-5), pieces, par, tools,
// toolSettings, gravityDir, gravityFlip, feed, goal, carZone, pickups
export const CHALLENGES = LEVEL_FILES.map(def => def.level);

// A level changed in the editor: playing it from now on plays the change
export function replaceLevelFile(index, def) {
    LEVEL_FILES[index] = def;
    CHALLENGES[index] = def.level;
}
