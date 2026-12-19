// Materials: what a body is made of, and how materials react to heat, water, lava, impacts and blasts.
//
// Every body with a material has a heat, a temperature: 0 is the room, 1 about 1,000 °C (kept in customMeta
// while the game runs). Lava and fire are heat sources. Heat passes between things that touch, by how much of
// them touches; across a gap from a fire, further for a bigger fire; up from a fire in its plume (against
// gravity); and out to the air, by how much surface a thing has for the heat it holds, so a pebble cools at
// once and a big stone stays hot. Above its lighting point a thing cooks, and lights once it has cooked long
// enough: kindling in a second, a log in ten, coal in half a minute. A fire needs air: one buried in a pile
// smoulders, slower and cooler, and the fires side by side add up. It burns for as long as the thing is thick.
// Past their thresholds coal glows, TNT lights its fuse, ice melts and balloons pop. Water puts fires out, a
// big fire taking more of it, cools things, soaks wood and TNT so they won't light until they dry, and turns
// lava into stone: a loose pebble from a splash, a crust that stays in place on a still pool. Sand smothers a
// fire. Glass and ice shatter when hit hard enough, by the energy of the hit, and TNT explodes. The sums of
// size, the grid and the fires as a whole are in heat.js. What burning does to the body (it shrinks, breaks, burns
// along a long thing from where it was lit, and leaves charcoal, crumbs, a lump and ash) is in burning.js.
import { playBurst, playFxNote } from '../audio/audio.js';
import { noteSteam } from '../audio/fire-sound.js';
import { Bodies, Body, Composite, REALISTIC_DENSITY, engine, world, worldAdd } from '../core/engine.js';
import { addDrops, bodiesAndDrops, createDrop, isDrop } from './drops/index.js';
import { state } from '../core/state.js';
import { FLAG, has, kindOf, tableOf } from '../matter/registry.js';
import { TOUCH_RULES } from '../matter/pairs.js';
import { PRODUCTS } from '../matter/products.js';
import { retryOf, reviver, rewindGroup } from '../matter/state.js';
import { MATERIALS } from '../matter/tables.js';
import { burstSparks, consumeBodies } from '../toys/common.js';
import { powerOf } from '../toys/holes/size.js';
import { bodyTime, recordPoseSnapshot, wakeBody } from './body-utils.js';
import {
    ageAsh, beginRemainsTick, breakInCells, liftScrap, burnOut, charBlow, crumble, crumbleChar, flushRemains, forgetLetGo, frontCut, letGoMark, mayCut, noteRemains,
    eatenDue, releaseBurntJoints, reshapeDue, reshapeFromCells, restoreLetGo, restoreLetGoLate, scaleBody, shrinkBurning, snapUnderLoad
} from './burning.js';
import { eachContact } from './contacts.js';
import { eachDropPair } from './drops/particles.js';
import { resetAcid } from './acid.js';
import { addForce } from './forces.js';
import { fractureBody } from './fracture.js';
import { addHeatAt, burnCells, burnsInCells, evenOut, meltSpots, gridCount, gridOf, hotPatch, lightCells, gridSnapshot, gridable, heatAtPoint, meltAt, meltCells, resetGrids, restoreGridSnapshot, scaleHeat, stepGrids, wetCellsAt } from './grid.js';
import { GLASS_RULES, glassSets, glassSnapshot, glassTick, heatSand, meltGlass, moltenTouches, resetGlass, restoreGlassSnapshot, sandMelts } from './glassworks.js';
import { cellOf, compilePairs, contactKind, pairFaults } from './pairs.js';
import {
    DT, THICK_FROM, boxGap, chars, fileBodies, forgetFires, gatherFires, gatherNear, heatStoreOf, nearList, plumeAt,
    sideOf, surfaceOf, thicknessOf, upward
} from './heat.js';
import { clearGas, emitGas, smokeFrom } from './gas.js';
import { gapWithin, meetingPoint } from './overlap.js';
import { physicsRandom } from './random.js';
import { clearSolids, quenchShock, solidTick, stepSolids, wetBlow } from './solids.js';
import { clearSparks, sparkBurst, spit, stepSparks } from './sparks.js';
import { resetRopeFire, restoreRopeFire, ropeFireSnapshot, ropesAlight, stepRopeFire } from './rope-fire.js';

// What each material is, how it moves and how it reacts (density, conduct, ignite, burnTime, brittle and the rest):
// its definition in js/matter/solids.js, each property explained in js/matter/schema.js. MATERIALS is made from
// them (js/matter/tables.js).
export { MATERIALS };
export const MATERIAL_NAMES = Object.keys(MATERIALS);
// The tools whose drawings take the chosen material
export const MATERIAL_TOOLS = ['freehand', 'shape', 'spray', 'wall'];

const BALLOON_COLORS = ['#f472b6', '#60a5fa', '#facc15', '#4ade80', '#c084fc', '#fb923c'];
const TICK = 2; // the materials step runs every second physics step (DT seconds); the rates given per tick are per that
const FACE_CHAR_SECONDS = 40; // (how long a burning thing's face takes to char black: only drawn)
const FACE_CHAR_TICK = TICK / (60 * FACE_CHAR_SECONDS);
const LINK_GAP = 6; // fixed bodies this close pass heat as if they touched (drawn ends rarely meet exactly)
const CHAIN_FUSE = 9; // a blast sets off TNT nearby after this many steps (rows go off one by one)
const PANE = 12; // px: brittle is the energy that breaks a piece this thick
const TNT_BLOCK = 36 * 36; // px²: explodeImpact is the energy that sets off a block of TNT this big
const WATER_PER_AREA = 40; // melting ice leaves a water drop per this many px² of ice
const WET_BLOCKS = 0.15; // wetter than this (0 dry, 1 soaked), wood and TNT won't light
const DRYING = 0.0015; // wetness lost per tick in the air: soaked wood is dry again in about 20 seconds
const DRYING_HEAT = 0.015; // and per tick for each unit of heat: heat dries things, and drying cools them
const FIRE_DRIES = 0.01; // wetness a fire boils off the thing it burns, per tick
// Lava cools by how open it is and how big a body of lava it is part of (coolLava, poolLava):
const LAVA_COOLS = 1 / 300; // per tick: a drop of lava on its own hardens into stone in about 10 seconds...
const LAVA_KEEPS = 4; // ...one touching others cools less, by how many of this many it touches...
const KEPT_COOLS = 0.1; // ...down to this share when it is surrounded: a splash or a small puddle sets in 15-30 s, its
// thin edges first
const LAVA_SHARES = 0.03; // share of the way to the mean of its body of lava a drop's heat goes a tick: a puddle cools
// nearly as one, its edges first
const POOL_KEEPS = 30; // drops (of 4.2 px): a body of lava this big (a pool, a flow) keeps molten and warms back up, as
// a real pool does for hours under its crust (licence: no level lasts that long)
const POOL_WARMS = LAVA_COOLS * 6; // a drop of such a pool warms back up this much a tick...
const POOL_STIRS = 12; // ...and gives this many times as fast (spendLava): the pool turns over, and fresh lava keeps
// coming to what it touches

// The fire model (docs/fire-and-materials.md). Heat stores are in 40x40 blocks of wood (heat.js).
// Through contact, by how much touches:
const TOUCH_SHARE = 0.5; // two things touch along about half the smaller one's side, on average
const CONTACT_HEAT = 0.06; // heat a second through a px of contact, per unit of conduct and of heat difference: wood
// lying on wood barely warms it, metal on metal fast
const CONTACT_CAP = 0.15; // the most a thing warms a second through what it touches: a packed pile can't catch at once
const FLAME_DOWN = 0.3; // what lies under a fire gets this share of its flames and their glow: they rise away from it
const FLAME_HEAT = 0.3; // a fire's flames lick what touches it: heat a second through a px of contact, by how strongly
// it burns (ten times what metal passes: flames, not the solid, carry it)
// Out to the air, by open surface over heat store:
const AIR_COOLS = 0.0008; // per px of open surface a second: a 40x40 block of wood cools in about 8 s, a big stone in minutes
const BURIED_COOLS = 0.2; // a thing with no open surface still loses this share, through what it lies in
// Air for a fire:
const SMOULDER = 0.12; // a fire with no open surface at all still smoulders this strongly
const ROOFED = 0.35; // with something lying on it (against gravity) a fire gets this share of the air: hot air can't rise
const ZERO_G_AIR = 0.35; // with no gravity hot air doesn't rise and no fresh air comes in: fires burn weak
const AIR_EASES = 0.1; // share of the way to its new strength a fire goes each tick (air comes and goes gradually)
const SLOW_BURN = 0.5; // a smouldering fire burns this fast next to an open one (0.5 + 0.5 x strength): it lasts,
// and keeps the fire inside a pile going from piece to piece
const SMOULDER_HEAT = 0.6; // and is this share as hot: a dull red glow
const LONE_FIRE = 0.55; // a fire on its own burns this strongly next to a big one, which its own heat feeds...
const BIG_FIRE = 6000; // px² burning: ...this big, a stack of logs
// Lighting takes time:
const COOK_FADES = 0.1; // share of its cooking a thing below its lighting point forgets a second
const BLOCK_THICK = 28; // px: how thick a 40x40 block is (heat.js thicknessOf), the thickness cook is given for
// ...and air: the gas a hot thing gives off lights only where it meets air, so a piece buried in a pile heats up but
// cooks slowly, and catches once what lies on it has burnt away. The fire then eats into a pile from its surface
// instead of all through it at once. How deep a thing lies (depth) is counted through what lies on it: 0 with
// nothing on it against gravity, else one more than the shallowest thing lying on it.
const NOTHING_ON = 99; // (depthAt: nothing lies on it)
const DEPTH_COOKS = 0.5; // each layer deeper than the first under the top halves how fast it cooks (the first still
// gets air from the sides)...
const LEAST_COOK = 0.05; // ...down to this share: deep in a pile a thing waits for the fire to come to it
// But touching a fire, its gas meets the flame: it cooks at least as fast as that fire burns (its strength), so a fire
// lit deep in a pile creeps on, smouldering, and a fire eats down into a pile a layer at a time. Lava is a full flame.
const MAX_DEPTH = 8;
const SIDE_AIR = 0.6; // a thing more open than this gets air from its sides however much lies on it (the bottom log of a
// stack, its ends open): fully so when nothing but what lies on it covers it
const HOT_LIGHTS = 1.4; // heated past this (1,400 °C, hotter than any fire), a thing lights however little air it
// has: the gas it gives off is hot enough to light wherever it meets air
// Keeping going: a burning thing holds a heat inside (core), from how hot it was when it lit, which goes towards
// what its fire gives back (feed) over CORE_TIME x (thickness / 28)² seconds (heat soaks into a thick thing
// slowly). A thing thicker than its material's selfThick gets back from its own fire only by how big the fire
// around it is (FEED_AREA x (thickness - selfThick)² px² burning for all of it), or what touches it, if that is
// hotter: another fire, lava. When its core falls below its lighting point the fire dies down. So a lone log lit
// from kindling goes out, two logs side by side keep each other going, and a beam heated through burns on long.
const FEED_AREA = 600;
const CORE_TIME = 20;
// Across a gap, and up in the plume:
const RADIANT_EVERY = 3; // ticks between radiant passes
const RADIANT_TAKE = 0.15; // heat a second a 40x40 block takes up right next to a source, per unit of heat difference
const RADIANT_CAP = 0.08; // the most a thing warms a second from fires across a gap, however many shine on it: the top
// of a pile catches bit by bit
const HOT_REACH = 20; // lava and hot things warm what is this close, more the closer it is
const HOT_GLOWS = 0.3; // a thing hotter than this (300 °C) warms what is near it
const FIRE_REACH = 1.2; // a fire's radiant heat reaches 1.2 x the square root of its burning area: a twig 20 px, a bonfire 120
const PLUME = 3; // its plume rises 3 x as far, as wide as the fire (three or four times its flames)
const CELL_FULL = 800; // px² burning in a 40 px cell of fire: a cell this full gives all its heat
const FLAMES_SHINE = 1.5; // flames stand above and around what burns: a fire shines more than its bounds would
// Lava:
const LAVA_HEAT = 1.1; // lava is about 1,100 °C
const LAVA_TAKE = 0.0015; // per tick and drop, the share of the way to lava's heat a 40x40 block of coal goes...
// ...and others by their lavaTakes (js/matter/solids.js): wood and rubber four times as fast (an insulator's surface
// heats fast, and lighting goes by the surface), metal eight times (it carries the heat in), stone and glass as coal
// What lava gives it gives up (spendLava): a drop has its heat, and sets once it has given it all (cool reaches 1)
const LAVA_STORE = 0.07; // the heat a drop of 4.2 px gives before it sets, in 40x40 blocks of wood at heat 1 (it is
// a thirtieth of a block, and rock holds about four times what wood does, more as it sets): twelve drops bring a
// 40x40 block of metal to about 200 °C (all they have would take it to 400), a pool that keeps itself molten
// (POOL_KEEPS) as hot as it is
const LAVA_SPENT = 30; // s: it gives what it touches and what is near it at most its heat in this long: the lava's
// own skin chills and holds the rest in (a splash on a cold stone slab sets in about 15 s, with what it loses to the
// air). Through contact it gives a better conductor faster, by its conduct over stone's (LAVA_SKIN): metal 3.3 times
// as fast, ice twice, wood a quarter as fast.
// A thing takes the heat into all of itself only if it carries the heat in: a poor conductor warms only at its
// surface, which is what lights (lavaTakes) and melts: wood under lava is at 900 °C at once, at little cost to the
// lava. The share of its store the heat goes into, by its conduct over stone's to the sixth: metal, ice and stone
// 1, glass 0.09 (twelve drops on a 40x40 block melt its top), coal 0.001, wood 0.0004, paper and rubber 0.0001.
const LAVA_SKIN = 0.15;
// A good conductor takes up the heat of flames, plumes and hot things near it faster: its surface doesn't stay hot
// and push the heat back, the heat runs inside. By its conduct over this (but never slower than an insulator): a pan
// over a fire gets hot in seconds.
const CONDUCTOR = 0.1;
// Water and ice:
const BOILS = 0.1; // water on a thing hotter than this (100 °C) boils away
// What a wooden pulley rope's points are heated by (physics/rope-fire.js): the same reach of fires, lava and hot things
const ROPE_REACH = Object.freeze({ HOT_REACH, FIRE_REACH, PLUME, CELL_FULL, FLAMES_SHINE, FLAME_DOWN, LAVA_HEAT, HOT_GLOWS, COOK_FADES });
const ICE_LATENT = 0.21; // heat (over its melting point) that melts ice through: latent heat 334 J/g at 2.1 J/g·K is
// about 0.16, slowed for the game (a 40x40 block takes what it took when ice was lighter, 0.45: 0.3 then)

export function materialOf(body) {
    const m = body && body.customMeta && body.customMeta.material;
    return m ? MATERIALS[m] || null : null;
}

// The impact energy that shatters this body: a thick block takes more than a thin pane
function shatterEnergy(b, mat) {
    return mat.brittle * Math.max(0.5, Math.min(4, thicknessOf(b) / PANE));
}

// Glass and ice shatter, but not pieces already too small to, a car's tyres, or ice that is part of the
// ground (an ice lake is for driving on)
function breakable(meta, mat) {
    return !!mat.brittle && !meta.shard && !meta.carWheel && !(meta.terrain && has(meta.material, FLAG.groundHolds));
}

// Drops of water it takes to put this body's fire out, or to soak it: 3 for a 40x40 block, 14 at most
function dropsToDouse(b) {
    return Math.max(2, Math.min(14, b.area / 500));
}

// Grains of sand that have to lie on a burning body at once to smother it. One burning in its cells burns only along
// its edge: it takes enough to cover the edge that burns, a grain to SMOTHER_PX of it (a big block whose top burns isn't
// put out by the ash of its own fire falling on it)
const SMOTHER_PX = 6;
function grainsToSmother(b) {
    const least = Math.max(4, Math.min(30, b.area / 250));
    const g = b._grid;
    const fire = b.customMeta.fireStrength > 0 ? b.customMeta.fireSize / b.customMeta.fireStrength : 0; // (px² burning)
    return g && g.burnt && fire > 0 ? Math.max(least, fire / g.cell / SMOTHER_PX) : least;
}

// Give a body a material: how it moves, how it looks and how it reacts
export function applyMaterial(body, name) {
    const mat = MATERIALS[name];
    if (!body || !mat) return body;
    const meta = body.customMeta || (body.customMeta = {});
    meta.material = name;
    meta.color = has(name, FLAG.variedColors) ? BALLOON_COLORS[body.id % BALLOON_COLORS.length] : mat.color;
    body.friction = mat.friction;
    body.frictionStatic = mat.frictionStatic !== undefined ? mat.frictionStatic : Math.max(0.5, mat.friction);
    body.restitution = mat.restitution;
    if (mat.frictionAir) {
        meta.airFriction = mat.frictionAir; // gravity turning on uses this
        if (state.gravityEnabled) body.frictionAir = mat.frictionAir;
    }
    if (!body.isStatic) {
        Body.setDensity(body, REALISTIC_DENSITY * mat.density);
        recordPoseSnapshot(body);
    }
    if (has(name, FLAG.acidProof)) meta.acidProof = true;
    if (has(name, FLAG.neverSleeps)) body.sleepThreshold = Infinity; // a lit fuse must keep counting
    return body;
}

// ---- Runtime state: heat, fire, fuses, melting --------------------------------------------------
// Burning bodies, lit fuses and melting ice are listed here so each tick only visits those
const burning = new Set();
const fuses = new Set();
const melting = new Set();

export function isBurning(b) {
    return burning.has(b);
}

export function burningBodies() {
    return burning;
}

// Is anything still burning, a fuse lit, ice melting or a wooden rope alight? (the level AI waits for these before
// calling a run over)
export function reactionsRunning() {
    return burning.size > 0 || fuses.size > 0 || melting.size > 0 || (electric !== null && electric.running()) || ropesAlight();
}

// physics/electricity.js's hooks, handed over at start-up (initElectricity), as the fuels' are: { step, running, reset }.
// Without them (a copy of the code that never started) there is no electricity.
let electric = null;
export function setElectricHooks(hooks) {
    electric = hooks;
}

// What the current is doing, for its sound (loop.js hands it to audio/electric-sound.js): null with no electricity
export function electricNow() {
    return electric !== null ? electric.now() : null;
}

// A body put back in the world by Undo (scene/editing.js) carries on as it left: burning, its fuse lit, melting. (It
// left these lists when it left the world; Rewind puts them back from its own snapshot.)
export function rejoinFire(b) {
    const meta = b.customMeta;
    if (!meta) return;
    if (meta.burning) burning.add(b);
    if (meta.fuse > 0) fuses.add(b);
    if (meta.iceMelt > 0) melting.add(b);
}

// Bodies in the world this tick: erased, undone and cleared bodies drop out of the fire lists. Each body's place in
// the list is kept on its customMeta (slot), good while the list has it there: a look-up of an array, not of a hash
// (a burning heap asks thousands of times a tick)
let tickBodies = [];

function inTick(b) {
    const s = b.customMeta && b.customMeta.slot;
    return s !== undefined && tickBodies[s] === b;
}

function alive(b) {
    return b && b.customMeta && !b.customMeta.consumed && inTick(b);
}

function addHeat(b, amount) {
    const meta = b.customMeta;
    meta.heat = Math.max(0, Math.min(1.5, (meta.heat || 0) + amount));
}

// What a body has to cook to light: its material's share, more for a thicker body (heat soaks into a thick
// one: a twig lights at once, a log slowly), up to a 48 px piece for what chars (heat.js THICK_FROM: a beam lights by
// its skin, about as soon as a log)
function cookShare(b, mat) {
    const t = thicknessOf(b);
    // (hot in one spot, it lights there: it has only that spot to cook, grid.js)
    const patch = hotPatch(b);
    return (mat.cook * (patch ? Math.min(t, patch) : chars(b) || paperBlock(b) ? Math.min(t, THICK_FROM) : t)) / BLOCK_THICK;
}

// at: where the fire that lit it is (the hottest thing next to it), or null where that isn't known (a torch held
// to all of it): a long thing lit at one point burns from there, a piece at a time (burning.js frontCut)
function ignite(b, mat, at = null) {
    if (burning.has(b)) return;
    const meta = b.customMeta;
    // A thing that holds cells and chars (wood, coal, charcoal), or rubber, burns where it lit, and from there
    // (grid.js); else its fire is one fire. Lit where it
    // was hot, it is as hot inside as it was there.
    const peak = b._grid ? meta.hottest || 0 : 0;
    const inCells = !!mat.burnTime && burnsByCells(b) && lightCells(b, at ? at.x : NaN, at ? at.y : NaN);
    if (!inCells) evenOut(b);
    burning.add(b);
    meta.burning = true;
    if (!meta.burnLeft) {
        // Fire eats inward from the surface: it burns as long as the thing is thick (seconds of open fire)
        meta.burnTotal = mat.burnTime * thicknessOf(b);
        meta.burnLeft = meta.burnTotal;
    }
    meta.cook = 0;
    // The heat inside it is what it had when it lit: heated through, it burns on; lit at its surface, it needs
    // its fire to keep it hot (burnFire)
    meta.core = Math.max(meta.heat || 0, peak, mat.ignite);
    // It starts as strongly as the air around it allows (the fires step eases it from there)
    if (!(meta.fireStrength > 0)) meta.fireStrength = 0.5;
    meta.fireSize = b.area * meta.fireStrength;
    if (!inCells) meta.heat = Math.max(meta.heat || 0, mat.burnHeat * SMOULDER_HEAT);
    wakeBody(b);
    // A note when a fire starts from nothing; what it spreads to after that is the crackle's (fire-sound.js)
    if (burning.size === 1) playFxNote('D3', 0.25, 80);
    if (mat.wetStrength) playBurst('whoosh'); // (paper catches with a whoosh)
    if (at && meta.burnLeft === meta.burnTotal && !inCells) frontCut(b, meta, mat, at, takeAway);
}

// A piece made by burning (an ember, a crumb of coal, a piece of a long thing cut at its fire) burning from the
// start: as hot, as strong and as far burnt as given (burnLeft and burnTotal left out: a fresh fire, as long as
// it is thick)
export function kindle(b, { heat = 0, strength = 0.5, core = 0, burnLeft = 0, burnTotal = 0 } = {}) {
    const meta = b.customMeta;
    const mat = MATERIALS[meta.material];
    if (!mat || !mat.burnTime) return;
    burning.add(b);
    meta.burning = true;
    meta.burnTotal = burnTotal > 0 ? burnTotal : mat.burnTime * thicknessOf(b);
    meta.burnLeft = burnTotal > 0 ? burnLeft : meta.burnTotal;
    meta.cook = 0;
    meta.fireStrength = strength > 0 ? strength : 0.5;
    meta.fireSize = b.area * meta.fireStrength;
    meta.heat = Math.max(heat || 0, mat.burnHeat * SMOULDER_HEAT);
    meta.core = Math.max(core || 0, mat.ignite);
}

// Takes bodies burning made away (Rewind brings them back), waking what lay on them. A fixed one may have been cut
// into fixed pieces (burning.js frontCut), or acid eaten one (acid.js): which fixed things touch is looked at again
// next tick.
export function takeAway(list) {
    for (let i = 0; i < list.length; i++) if (list[i].isStatic) staticStale = true;
    consumeBodies(list, true);
}

// What burns in its cells (grid.js burnCells): what chars, rubber (stage 5e: it melts away where it burns), and a
// block of paper (a stack of it, a book: it burns in from where it lit and flakes away, as wood does; a sheet or a
// stroke of it burns as a whole, quickly, and tears into scraps: burning.js tearPaper)
const PAPER_CELLS_FROM = 24; // px thick (heat.js thicknessOf)
function paperBlock(b) {
    const meta = b.customMeta;
    return !!meta && has(meta.material, FLAG.stackOfSheets) && (burnsInCells(b) || (!meta.isStroke && thicknessOf(b) >= PAPER_CELLS_FROM));
}
function burnsByCells(b) {
    return chars(b) || (!!b.customMeta && has(b.customMeta.material, FLAG.cellFire)) || paperBlock(b);
}

// The fire goes out and leaves the body warm. Water leaves it in a cloud of steam, sand in a puff of smoke.
// What it had cooked it keeps in part: charred wood lights again more easily.
function extinguish(b, mat, smothered = false) {
    burning.delete(b);
    const meta = b.customMeta;
    meta.burning = false;
    meta.fireStrength = 0;
    meta.fireSize = 0;
    meta.cook = 0.5 * cookShare(b, mat);
    meta.heat = mat.warmAfterWater || 0.2;
    // Wood and TNT stay soaked; coal and rubber shed the water, so coal relights easily
    meta.wet = mat.soaks && !smothered ? 1 : 0;
    if (smothered) emitGas('smoke', b.position.x, b.bounds.min.y, 3);
    else steam(b.position.x, b.bounds.min.y, 8);
}

// A fire that doesn't get enough heat back dies down by itself: the thing stays warm and charred, and lights
// again more easily (what it had cooked it keeps in part), from a fire beside it say
function dieDown(b, mat) {
    burning.delete(b);
    const meta = b.customMeta;
    meta.burning = false;
    meta.fireStrength = 0;
    meta.fireSize = 0;
    meta.cook = 0.5 * cookShare(b, mat);
    if (!b._grid) meta.heat = meta.core || mat.ignite;
    emitGas('smoke', b.position.x, b.bounds.min.y, 2);
}

function lightFuse(b, steps) {
    const meta = b.customMeta;
    if (meta.fuse > 0 && meta.fuse <= steps) return;
    meta.fuse = steps;
    fuses.add(b);
}

// Steam where water boils: into the gas (physics/gas.js), where it rises, fades, and turns back into water on
// cold things; and the sizzle grows with how much boils (audio/fire-sound.js). count: about how many puffs of it
// (a drop boiling off is 2)
const STEAM_PUFF = 1.2;
export function steam(x, y, count) {
    emitGas(PRODUCTS.steam, x, y, count * STEAM_PUFF);
    noteSteam(count);
}

// A pebble of dark stone (obsidian). fixed: a piece of a pool's crust (harden)
function makePebble(x, y, r, frictionAir, fixed = false) {
    const pebble = Bodies.circle(x, y, r, {
        isStatic: fixed,
        friction: 0.8,
        restitution: 0.05,
        density: REALISTIC_DENSITY * 2.4,
        frictionAir,
        customMeta: { color: '#292524', obsidian: true, derived: true, wasConsumed: true }
    });
    applyMaterial(pebble, PRODUCTS.pebble);
    pebble.customMeta.color = '#292524';
    return pebble;
}

// ---- A crust on a pool of lava ------------------------------------------------------------------
// Water on a pool of lava that lies still in something fixed turns the drop it hits into rock where it
// is, fixed: a crust the lava stays molten under, and that holds what rolls over it (loose pebbles would
// sink and roll apart). Lava that is flowing or falling, a splash, or a pool in a bucket that can move
// makes loose pebbles as before. A piece of crust stays fixed only while something holds it up: lava or
// crust right under it, or the pool's floor. Once the lava has run out from under it, what the pool lies
// in is burnt, eaten or erased, or a black hole pulls at it harder than gravity does, it is a loose
// pebble again (settleCrust).
const POOL_STILL = 2.5; // px a step: a drop slower than this is lying in its pool (water falling on it jolts it), not falling
const POOL_GAP = 2; // px: drops of a pool lie this close to each other
const POOL_DEPTH = 100; // drops: how far down a pool is followed to its floor
const HELD_GAP = 5; // px: what holds a drop or a piece of crust up is no further under it than this
const WELL_LOOSENS = 400; // px, for a black hole of strength 1: nearer than this it pulls harder than gravity (toys/wells.js)
const CRUST_HEAT = 1.2; // fresh crust glows, and the lava under it keeps it hot: water on it boils away (touchWater)
const CRUST_COOLS = 0.05; // heat a piece of crust loses to each drop it boils off
const CRUST_QUENCH = 0.5; // ...and the share of a drop's heat the drop takes from the lava under the crust (chillUnder):
// water poured on a crusted pool sets it from the top down, two drops of water a drop of lava
const CRUST_DEEP = 6; // pieces of crust: through crust thicker than this the water's chill doesn't reach the lava
const FOOTING_EVERY = 15; // ticks between looks at what holds the crust up
const footing = new WeakMap(); // piece of crust -> the fixed body its pool lies in
const newCrust = []; // pieces made this tick: not in tickBodies yet

// Where the line through `side` (an x when gravity is up or down, else a y) cuts a convex part, as
// [nearest, farthest] along gravity, or null when it misses
function cutAlong(part, side, vertical, dir) {
    const v = part.vertices;
    let near = Infinity;
    let far = -Infinity;
    for (let i = 0; i < v.length; i++) {
        const p = v[i];
        const q = v[(i + 1) % v.length];
        const p0 = vertical ? p.x : p.y;
        const q0 = vertical ? q.x : q.y;
        if ((p0 < side && q0 < side) || (p0 > side && q0 > side) || p0 === q0) continue;
        const t = (side - p0) / (q0 - p0);
        const along = ((vertical ? p.y : p.x) + t * ((vertical ? q.y : q.x) - (vertical ? p.y : p.x))) * dir;
        if (along < near) near = along;
        if (along > far) far = along;
    }
    return far === -Infinity ? null : [near, far];
}

// What holds up a drop of lava or a pebble, the way gravity pulls: something fixed right under it, else
// the drop of lava, piece of crust or pebble lying still that is most squarely under it (no more than 60
// degrees off straight down). null when there is nothing there. Other liquids, pebbles on their way down
// and things that can move hold nothing up.
function restsOn(body) {
    const g = engine.gravity;
    const vertical = Math.abs(g.y) >= Math.abs(g.x);
    const dir = Math.sign(vertical ? g.y : g.x);
    if (!dir) return null;
    const x = body.position.x;
    const y = body.position.y;
    const r = body.circleRadius || 4;
    const side = vertical ? x : y;
    const at = (vertical ? y : x) * dir;
    let under = null;
    let squarest = 0.5;
    for (let pass = 0; pass < 2; pass++) {
        const list = pass ? newCrust : tickBodies;
        for (let i = 0; i < list.length; i++) {
            const b = list[i];
            const meta = b.customMeta;
            if (!meta || meta.consumed || b === body || b.isSensor) continue;
            if (meta.fluidKind === 'lava' || meta.obsidian) {
                if (meta.obsidian && !b.isStatic && b.speed > POOL_STILL) continue;
                const dx = b.position.x - x;
                const dy = b.position.y - y;
                const reach = r + (b.circleRadius || 4) + HELD_GAP;
                const d2 = dx * dx + dy * dy;
                if (d2 > reach * reach || d2 === 0) continue;
                const down = ((vertical ? dy : dx) * dir) / Math.sqrt(d2);
                if (down > squarest) {
                    squarest = down;
                    under = b;
                }
                continue;
            }
            if (meta.isFluid || !b.isStatic) continue;
            const bb = b.bounds;
            if (side < (vertical ? bb.min.x : bb.min.y) || side > (vertical ? bb.max.x : bb.max.y)) continue;
            const parts = b.parts;
            for (let j = parts.length > 1 ? 1 : 0; j < parts.length; j++) {
                const cut = cutAlong(parts[j], side, vertical, dir);
                // (on a slope the ground straight under a round thing is further off than its radius)
                if (cut && cut[1] >= at && cut[0] - at <= r * 1.5 + HELD_GAP) return b;
            }
        }
    }
    return under;
}

// What the pool a drop of lava lies in rests on: the fixed thing at the bottom of the drops (and crust)
// packed under it. null for a drop that isn't in such a pool: one with nothing right under it somewhere
// on the way down (it is falling, or its pool lies in something that can move), or with no other drop
// right by it (at a pool's edge there is often just the one).
function poolFloor(drop) {
    const r = drop.circleRadius || 4;
    let beside = false;
    for (let i = 0; i < tickBodies.length && !beside; i++) {
        const b = tickBodies[i];
        const meta = b.customMeta;
        if (b === drop || !meta || meta.consumed || meta.fluidKind !== 'lava') continue;
        const reach = r + (b.circleRadius || 4) + POOL_GAP;
        const dx = b.position.x - drop.position.x;
        const dy = b.position.y - drop.position.y;
        beside = dx * dx + dy * dy < reach * reach;
    }
    if (!beside) return null;
    let on = drop;
    for (let i = 0; i < POOL_DEPTH; i++) {
        on = restsOn(on);
        if (!on) return null;
        if (on.isStatic && !on.customMeta.crust) return on;
    }
    return null;
}

// Does a black hole pull here harder than gravity does?
function wellPullsAt(x, y) {
    const wells = state.attractors;
    for (let i = 0; i < wells.length; i++) {
        const well = wells[i];
        if (well.mode !== 'pull') continue;
        const reach = WELL_LOOSENS * powerOf(well);
        const dx = well.x - x;
        const dy = well.y - y;
        if (dx * dx + dy * dy < reach * reach) return true;
    }
    return false;
}

// A drop of lava turns into a pebble where it is. quenched: water did it; in a pool that lies still in
// something fixed the pebble is a piece of crust, fixed, and the size of the drop it was (so a row of
// drops makes a row of pebbles).
function harden(lava, quenched = false) {
    const pooled = quenched && lava.speed < POOL_STILL && !wellPullsAt(lava.position.x, lava.position.y);
    const floor = pooled ? poolFloor(lava) : null;
    const fixed = !!floor;
    const r = Math.max(3, (lava.circleRadius || 4) * (fixed ? 1 : 1.15));
    const pebble = makePebble(lava.position.x, lava.position.y, r, lava.frictionAir, fixed);
    if (fixed) {
        pebble.customMeta.crust = true;
        pebble.customMeta.heat = CRUST_HEAT;
        footing.set(pebble, floor);
        newCrust.push(pebble);
    } else {
        Body.setVelocity(pebble, { x: lava.velocity.x * 0.3, y: lava.velocity.y * 0.3 });
    }
    consumeBodies([lava], false);
    worldAdd(pebble);
    return pebble;
}

// A piece of crust with nothing under it any more is a loose pebble again (swapped, so Rewind brings the
// crust back)
function loosenCrust(piece) {
    const pebble = makePebble(piece.position.x, piece.position.y, piece.circleRadius, piece.frictionAir);
    pebble.customMeta.heat = piece.customMeta.heat || 0;
    consumeBodies([piece], true);
    worldAdd(pebble);
}

// Crust that nothing holds up comes loose: the lava has run out from under it, what its pool lay in is
// gone, or a black hole pulls at it. A piece held up only by crust that came loose goes with it (the
// pebbles made here aren't in tickBodies, so they hold nothing up until they have fallen).
function settleCrust(all) {
    let crust = null;
    for (let i = 0; i < all.length; i++) {
        const meta = all[i].customMeta;
        if (meta && meta.crust && !meta.consumed) (crust || (crust = [])).push(all[i]);
    }
    for (let pass = 0; crust && crust.length > 0 && pass < 12; pass++) {
        const held = [];
        for (const piece of crust) {
            const floor = footing.get(piece);
            if ((floor && !alive(floor)) || wellPullsAt(piece.position.x, piece.position.y) || !restsOn(piece)) loosenCrust(piece);
            else held.push(piece);
        }
        if (held.length === crust.length) break;
        crust = held;
    }
}

// A drop of lava meets water: the water boils away and the lava hardens
function quench(lava, water) {
    if (!alive(lava) || !alive(water)) return;
    const pebble = harden(lava, true);
    consumeBodies([water], false);
    steam(pebble.position.x, pebble.position.y, 5);
}

// A drop of water boils off a piece of crust: the heat it takes comes out of the lava under the crust, which sets
// when it has lost all its heat (two drops of water a drop of lava: CRUST_QUENCH). The lava keeps the crust hot, so
// without this water poured on a crusted pool would only ever boil.
function chillUnder(piece) {
    let on = piece;
    for (let i = 0; i < CRUST_DEEP; i++) {
        on = restsOn(on);
        if (!on || !on.customMeta || (on.isStatic && !on.customMeta.crust)) return;
        const meta = on.customMeta;
        if (meta.fluidKind !== 'lava') continue;
        meta.lavaCool = (meta.lavaCool || 0) + CRUST_QUENCH;
        if (meta.lavaCool >= 1) harden(on, true);
        return;
    }
}

// A drop of acid meets lava: acid is mostly water, so it flashes off as steam with a puff of fumes, and the lava
// hardens as it does under water
const ACID_FUMES = 2; // (what acid gives off eating a drop's worth of wood: acid.js)
function acidQuench(lava, acid) {
    if (!alive(lava) || !alive(acid)) return;
    const pebble = harden(lava, true);
    consumeBodies([acid], false);
    steam(pebble.position.x, pebble.position.y, 4);
    emitGas('fumes', pebble.position.x, pebble.position.y, ACID_FUMES);
}

// ---- Lava's heat ------------------------------------------------------------------------------------
// A drop of lava has its heat to give (LAVA_STORE, by its size): what it gives to what it touches or is near it
// gives up (spendLava), and it loses some to the open air (coolLava). How far it has gone is its cool, 0 to 1: at 1
// it sets into stone. The drops touching each other are one body of lava (a splash, a puddle, a pool): they share
// their heat, so a puddle cools as one and the drops against something cold set first. A big body keeps molten.
// Kept by place in the tick's list of bodies (slot), worked out afresh each tick.
let lavaRoot = new Int32Array(1024); // the drop it is joined to, towards the root of its body of lava (union-find)
let lavaGaveAt = new Float64Array(1024); // heat it has given what it touches this tick
let lavaSizeAt = new Float64Array(1024); // (at a root) how big its body of lava is, in drops of 4.2 px
let lavaSumAt = new Float64Array(1024); // (at a root) its drops' cool, by their size, all told
let lavaOnAt = new Int32Array(1024); // (a loose thing) a drop of lava touching it, or -1

function beginLava(n) {
    if (lavaRoot.length < n) {
        lavaRoot = new Int32Array(n * 2);
        lavaGaveAt = new Float64Array(n * 2);
        lavaSizeAt = new Float64Array(n * 2);
        lavaSumAt = new Float64Array(n * 2);
        lavaOnAt = new Int32Array(n * 2);
    } else {
        lavaGaveAt.fill(0, 0, n);
        lavaSizeAt.fill(0, 0, n);
        lavaSumAt.fill(0, 0, n);
    }
    lavaOnAt.fill(-1, 0, n);
    for (let i = 0; i < n; i++) lavaRoot[i] = i;
}

function lavaRootOf(i) {
    while (lavaRoot[i] !== i) {
        lavaRoot[i] = lavaRoot[lavaRoot[i]];
        i = lavaRoot[i];
    }
    return i;
}

// Two drops of lava touch: one body of lava
function joinLava(a, b) {
    const sa = slotOf(a);
    const sb = slotOf(b);
    if (sa !== undefined && sb !== undefined) joinSlots(sa, sb);
}

function joinSlots(sa, sb) {
    const ra = lavaRootOf(sa);
    const rb = lavaRootOf(sb);
    if (ra < rb) lavaRoot[rb] = ra;
    else if (rb < ra) lavaRoot[ra] = rb;
}

// A drop of lava touches a loose thing: the lava all round it is one pool (a block in a pool doesn't cut it in
// three). Not through fixed things: the puddles on a floor are each their own.
function lavaAround(b, lava) {
    const sb = slotOf(b);
    const sl = slotOf(lava);
    if (b.isStatic || sb === undefined || sl === undefined) return;
    if (lavaOnAt[sb] < 0) lavaOnAt[sb] = sl;
    else joinSlots(lavaOnAt[sb], sl);
}

// How big a drop of lava is, in drops of 4.2 px (the brush's at size 14), and the heat it has to give
const lavaSize = lava => ((lava.circleRadius || 4.2) / 4.2) ** 2;
const lavaStore = lava => LAVA_STORE * lavaSize(lava);

// The share of a thing's heat store that lava's heat goes into, and how fast lava gives it heat through contact
// (LAVA_SPENT, LAVA_SKIN)
const skinOf = mat => Math.min(1, (mat.conduct / LAVA_SKIN) ** 6);
const fluxOf = mat => Math.min(4, mat.conduct / LAVA_SKIN);

// A drop of lava gives a thing of mat touching it heat (in 40x40 blocks of wood at heat 1): as much as it can this
// tick, and no more than it has left. Returns what it gave; that much it has cooled.
function spendLava(lava, want, mat) {
    const slot = slotOf(lava);
    if (slot === undefined || !(want > 0)) return 0;
    const meta = lava.customMeta;
    const store = lavaStore(lava);
    const fast = (fluxOf(mat) * (meta.pooled ? POOL_STIRS : 1)) / LAVA_SPENT;
    const room = Math.min(store * DT * fast - lavaGaveAt[slot], (1 - (meta.lavaCool || 0)) * store);
    const give = Math.max(0, Math.min(want, room));
    lavaGaveAt[slot] += give;
    meta.lavaCool = (meta.lavaCool || 0) + give / store;
    return give;
}

// Before the drops of lava cool, each tick: how big each body of lava is and how far its drops have cooled
function poolLava(all) {
    for (let i = 0; i < all.length; i++) {
        const meta = all[i].customMeta;
        if (!meta || meta.consumed || meta.fluidKind !== 'lava') continue;
        const root = lavaRootOf(i);
        const size = lavaSize(all[i]);
        lavaSizeAt[root] += size;
        lavaSumAt[root] += (meta.lavaCool || 0) * size;
    }
}

// Lava cools in the open, by how open it is: a drop on its own sets in about 10 s, one in a puddle more slowly. A
// drop shares its heat with its body of lava, so a puddle sets in 15-30 s, from its edges in; a pool, or a flow, big
// enough (POOL_KEEPS) stays molten, and warms back up what it has given (a pool on a hot plate keeps it hot).
function coolLava(b, meta, slot) {
    const near = meta.near || 0;
    meta.near = 0;
    let cool = meta.lavaCool || 0;
    const root = lavaRootOf(slot);
    const size = lavaSizeAt[root];
    cool += (lavaSumAt[root] / size - cool) * LAVA_SHARES;
    meta.pooled = size >= POOL_KEEPS;
    if (meta.pooled) cool = Math.max(0, cool - POOL_WARMS);
    else cool += LAVA_COOLS * Math.max(KEPT_COOLS, 1 - near / LAVA_KEEPS);
    meta.lavaCool = cool;
    if (cool >= 1) harden(b);
}

// Acid melts ice, as salt does (fluids.js corrode): share of it melted just now. It goes to water as heat melts it,
// in the step below (meltIce).
export function acidMeltsIce(b, share, at) {
    const meta = b.customMeta;
    melting.add(b);
    if (at && meltAt(b, at.x, at.y, share)) return; // (ice with cells melts where the acid is: stage 5c)
    meta.iceMelt = (meta.iceMelt || 0) + share;
    melting.add(b);
}

// Ice that melts by its cells (stage 5c) leaves a drop of water for each WATER_PER_AREA of them, where they were
function meltWater(spots, area, vel) {
    const count = Math.min(40, spots.length, Math.round(area / WATER_PER_AREA));
    if (count === 0 || spots.length === 0) return;
    const drops = [];
    for (let k = 0; k < count; k++) {
        const p = spots[Math.floor((k * spots.length) / count)];
        drops.push(waterDrop(p.x, p.y, { velocity: vel }));
    }
    addDrops(drops);
}

// A drop of water from melting ice, through the drop store's factory as water. Its air stays water's own even with
// gravity off, and it records no start pose: as it always has (changing either would be a change of behaviour).
function waterDrop(x, y, from) {
    const d = createDrop(x, y, 'water', 4.2, 0.008, { snapshot: false, meta: { derived: true, wasConsumed: true } });
    Body.setVelocity(d, { x: from.velocity.x, y: from.velocity.y });
    return d;
}

// Ice melts into water drops where it was
function meltIce(b) {
    melting.delete(b);
    const count = Math.max(1, Math.min(40, Math.round(b.area / WATER_PER_AREA)));
    const drops = [];
    for (let i = 0; i < count; i++) {
        const x = b.bounds.min.x + physicsRandom() * (b.bounds.max.x - b.bounds.min.x);
        const y = b.bounds.min.y + physicsRandom() * (b.bounds.max.y - b.bounds.min.y);
        drops.push(waterDrop(x, y, b));
    }
    consumeBodies([b], true);
    addDrops(drops);
    playFxNote('E5', 0.2, 90);
}

export function popBalloon(b) {
    if (!alive(b)) return;
    burstSparks(b.position.x, b.position.y, 14, [b.customMeta.color, '#ffffff'], 4);
    playFxNote('A5', 0.4, 50);
    consumeBodies([b], true);
}

// ---- Glass and ice --------------------------------------------------------------------------------
// Glass cracks out from where it was hit into shards, ice into chunks (physics/fracture.js); pieces too
// small to break again are shards, and shards of glass pop balloons
const SHARD_SIZE = 24;
const QUENCH_CRACKS = 0.6; // heat above which a fire doused all at once cracks coal or char (about 600 °C)
const QUENCH_LEAST = 160; // px²: a smaller piece cools through at once and does not crack (two chunks of 80)
const QUENCH_KICK = 0.6; // how hard the pieces jump apart (a crack lets go of the stress)

export function shatter(b, from = null) {
    const meta = b.customMeta;
    if (!alive(b) || meta.shard) return;
    const at = from || b.position;
    if (meta.quenched) {
        // Doused red hot (touchWater): it cracks apart with a hiss, gently, into pieces that stay warm
        meta.quenched = false;
        steam(at.x, at.y, 6);
        const wet = meta.wet || 0; // (the pieces are as soaked as it was: they don't light again at once)
        // (one burning in its cells cracks along its weak and its hot-and-cold cells: burning.js breakInCells)
        const cracked = burnsInCells(b) && breakInCells(b, at, { kick: QUENCH_KICK, stress: true });
        if (cracked) cracked.forEach(p => {
            p.customMeta.wet = wet;
        });
        else if (charBlow(b, at) > 0) {
            crumbleChar(b, at, { count: Math.max(2, Math.round(b.area / 260)), kick: QUENCH_KICK }).forEach(p => {
                p.customMeta.wet = wet;
            });
        } else {
            const heat = meta.heat || 0;
            fractureBody(b, at, { x: 0, y: 1 }, { count: Math.max(2, Math.min(4, Math.round(b.area / 400))) }).forEach(p => {
                p.customMeta.wet = wet;
                const dx = p.position.x - b.position.x;
                const dy = p.position.y - b.position.y;
                const d = Math.hypot(dx, dy) || 1;
                const kick = QUENCH_KICK * (0.6 + physicsRandom() * 0.8);
                p.customMeta.heat = heat;
                Body.setVelocity(p, { x: p.velocity.x + (dx / d) * kick, y: p.velocity.y + (dy / d) * kick });
            });
        }
        return;
    }
    if (charBlow(b, at) > 0) {
        // Charred wood and charcoal crumble (burning.js), throwing sparks if they were burning; one burning in its
        // cells breaks along its weakest cells
        const hot = meta.burning;
        if (burnsInCells(b) && breakInCells(b, at)) return;
        crumbleChar(b, at);
        if (hot) sparkBurst(at.x, at.y, CHAR_SPARKS);
        return;
    }
    const pieces = fractureBody(b, at, { x: 0, y: 1 });
    pieces.forEach(piece => {
        // Shards fly apart from the break, keeping the pane's own motion
        const dx = piece.position.x - at.x;
        const dy = piece.position.y - at.y;
        const d = Math.hypot(dx, dy) || 1;
        const kick = 0.8 + physicsRandom() * 1.6;
        Body.setVelocity(piece, { x: piece.velocity.x + (dx / d) * kick, y: piece.velocity.y + (dy / d) * kick });
        const size = Math.max(piece.bounds.max.x - piece.bounds.min.x, piece.bounds.max.y - piece.bounds.min.y);
        if (size < SHARD_SIZE) piece.customMeta.shard = true;
    });
}

// Warming from outside (a black hole's tidal heating): fire, fuses, melting and pops follow by themselves
export function heatBody(b, amount) {
    if (!b.customMeta || burning.has(b)) return;
    addHeat(b, amount);
}

// Heat from a black hole (toys/wells.js tidal heating, holes/life.js its disc, holes/jets.js its jets) goes into the
// cells of b nearest (x, y), the hole or where a jet meets it: the side facing it warms first (material grid stage
// 5f). A thing that can't hold cells takes it as a whole, as heatBody.
export function heatBodyFrom(b, amount, x, y) {
    if (!b.customMeta || burning.has(b)) return;
    addHeatAt(b, x, y, amount);
}

// ---- Sparks (physics/sparks.js) --------------------------------------------------------------------------
// A spark is a glowing grain of heat. Landing on a thing that burns, it warms it a little, by its heat store (as a
// small hot thing touching it would: a scrap of paper, not a log), and chars the spot it lies on for as long as it
// glows there: cook, by how readily the material takes a spark (tinder) and how much hotter than its lighting point
// the spark is. A thing lights once it has its share (cookShare: more for a thicker thing): paper from one spark, a
// twig or a small ember of charcoal from a hot one, a stick from a few landing close together in time (what a thing
// has cooked fades while it is cool: COOK_FADES), a log hardly ever; coal and rubber not at all, wet things never.
// A long thing lights at the spot (burning.js frontCut). Returns true when it lit, false when it didn't, null when b
// doesn't burn.
const SPARK_STORE = 0.02; // the heat a spark holds, in 40x40 blocks of wood at heat 1
const SPARK_GLOW = 0.4; // s: how long a spark chars the spot it lands on
export function sparkLands(b, heat, at) {
    const meta = b.customMeta;
    const mat = meta.material ? MATERIALS[meta.material] : null;
    if (!mat || !mat.burnTime || mat.fuse || meta.terrain || burning.has(b)) return null;
    const own = at ? heatAtPoint(b, at.x, at.y) : meta.heat || 0;
    if (heat > own) {
        const d = (heat - own) * Math.min(0.5, SPARK_STORE / heatStoreOf(b, mat));
        if (at) addHeatAt(b, at.x, at.y, d, heat);
        else meta.heat = own + d;
    }
    if (!mat.tinder || meta.wet > WET_BLOCKS || heat <= mat.ignite) return false;
    meta.cook = (meta.cook || 0) + (heat - mat.ignite) * SPARK_GLOW * mat.tinder * bodyTime(b);
    if (meta.cook < cookShare(b, mat)) return false;
    ignite(b, mat, at);
    return true;
}

// A spark landing on a drop of fuel (fuels.js decides): true when it lit it
export function sparkOnDrop(d, heat) {
    return fuel && fuel.spark ? fuel.spark(d, heat) : false;
}

export function lightFuseOf(b, steps) {
    if (materialOf(b) && materialOf(b).fuse) lightFuse(b, steps);
}

// ---- Collisions (called from physics/collisions.js) ---------------------------------------------
const RESTING = 0.6; // px a step: slower than this, a thing is lying on something
const CHAR_SPARKS = 6; // sparks a burning piece of char throws as it crumbles

// How hard two bodies met: the energy of the blow, 1/2 x mass x speed², with the speed they closed in at.
// The mass is what the two share (all of the moving one's when the other is fixed): a drop of rain or a
// grain of sand carries next to nothing however fast it falls, a heavy block plenty at a walk.
function blowEnergy(a, b, speed) {
    if (a.isStatic && b.isStatic) return 0;
    const mass = a.isStatic ? b.mass : b.isStatic ? a.mass : (a.mass * b.mass) / (a.mass + b.mass);
    return 0.5 * mass * speed * speed;
}

// The blow a brittle thing takes. Lying still it has something under it and can't give way, so it takes
// all of what hits it: a block dropped on a pane on the ground breaks it like one fixed in place.
function blowOn(self, other, speed, energy) {
    if (self.isStatic || other.isStatic || Math.hypot(self.velocity.x, self.velocity.y) > RESTING) return energy;
    return 0.5 * other.mass * speed * speed;
}

// speed: how fast the two closed in on each other along the contact; at: where they touch (or null); impact: the
// hit as contacts.js gives it (the speeds the two had going in), when there is one
export function materialImpact(a, b, speed, at, impact = null) {
    const ma = materialOf(a);
    const mb = materialOf(b);
    if (!ma && !mb) return;
    const energy = blowEnergy(a, b, speed);
    const check = (self, mat, other) => {
        if (!mat) return;
        const meta = self.customMeta;
        if (mat.brittle && breakable(meta, mat)) {
            const blow = blowOn(self, other, speed, energy);
            // (most hits are far too light to break even the thinnest piece: rain on a glass roof)
            if (blow > mat.brittle * 0.5 && blow > shatterEnergy(self, mat)) state.pendingShatter.set(self, at);
        } else if (meta.burnTotal > 0 || has(meta.material, FLAG.allChar)) {
            // Char is brittle (burning.js charBlow): a burnt log knocked hard crumbles. (Drops don't knock it: a
            // grain of sand or a cinder carries next to nothing.)
            // It takes all of the blow if it was lying still going in (on a pile, under what fell on it): by the
            // time the hit is reported the blow has pushed it
            const need = charBlow(self, at);
            if (need > 0 && !isDrop(other)) {
                const was = impact ? (self === a ? impact.speedA : impact.speedB) : Math.hypot(self.velocity.x, self.velocity.y);
                const blow = !self.isStatic && !other.isStatic && was <= RESTING ? 0.5 * other.mass * speed * speed : energy;
                if (blow > need) state.pendingShatter.set(self, at);
            }
        }
        // A bigger block of TNT takes a harder knock: it is the speed of the knock that counts, so no block
        // goes off just from being dropped
        if (mat.wetStrength) wetBlow(self, meta, mat, blowOn(self, other, speed, energy), at); // (wet paper tears)
        if (mat.explodeImpact && energy > mat.explodeImpact * Math.max(1, self.area / TNT_BLOCK)) lightFuse(self, 1);
        if (mat.pops) {
            const om = other.customMeta || {};
            if (om.hazard || (om.shard && has(om.material, FLAG.sharpShards))) state.pendingPop.add(self);
        }
    };
    check(a, ma, b);
    check(b, mb, a);
}

// Shatters and pops found in collisions happen after the physics step, not in the middle of it
export function processMaterialEvents() {
    if (state.pendingShatter.size > 0) {
        const list = [...state.pendingShatter];
        state.pendingShatter.clear();
        list.forEach(([b, at]) => shatter(b, at));
    }
    if (state.pendingPop.size > 0) {
        const list = [...state.pendingPop];
        state.pendingPop.clear();
        list.forEach(popBalloon);
    }
}

// ---- Blasts (physics/blast.js) ---------------------------------------------------------------------
// What a blast does to materials it reaches: falloff is the pressure there, 1 in its fireball, falling off outside.
// lightsFuse: strong enough there to light TNT's fuse (dry TNT only: wet, a fuse won't burn)
export function blastHits(b, falloff, heat, pt, lightsFuse = true) {
    const mat = materialOf(b);
    if (!mat) {
        if (fuel && b.customMeta && b.customMeta.fuel) fuel.blast(b, falloff, heat); // a blast lights gunpowder
        return;
    }
    if (mat.fuse && lightsFuse && !((b.customMeta.wet || 0) > WET_BLOCKS)) lightFuse(b, CHAIN_FUSE);
    // (what breaks is physics/blast.js's: by the pressure against its material's strength)
    if (mat.pops) state.pendingPop.add(b);
    if (heat > 0 && (mat.ignite || mat.melts)) addHeat(b, heat * falloff);
}

// ---- Drops of fuel (physics/fuels.js) ------------------------------------------------------------------
// fuels.js sets these, so the two modules don't import each other: rules, the functions of its pair rules (by
// their names in js/matter/pairs.js TOUCH_RULES); step(all, tick, up) once a tick; fires(), the burning drops (a Set); blast(drop,
// falloff, heat); spark(drop, heat), a spark landing on a drop (true: it lit it); snapshot(), restore(snap, all) and
// reset(bodies) for Rewind and Retry
let fuel = null;

export function setFuelHooks(hooks) {
    fuel = hooks;
    touchTable = null;
}

// The burning drops of fuel (render/fire.js draws them)
const NO_DROPS = new Set();
export function burningDrops() {
    return fuel ? fuel.fires() : NO_DROPS;
}

// A burning drop of fuel touching b, in a tick's touchPair: a small flame on it, as a fire touching it would be.
// It keeps b's own fire going (by how big the drop is next to b), and, b not burning, warms it through the flame
// (capped with what else warms it: applyFlows) and is where b would light from. heat: how hot the drop burns;
// strength: how strongly (0 to 1). wets: a burning liquid, lying on b: it burns on its surface, so it heats b as well
// from above as from below.
export function flameOn(b, drop, heat, strength, wets = false) {
    const slot = slotOf(b);
    const meta = b.customMeta;
    const mat = meta.material ? MATERIALS[meta.material] : null;
    if (slot === undefined || !mat) return;
    if (burning.has(b)) {
        const back = heat * Math.min(1, drop.area / b.area);
        if (back > feedAt[slot]) feedAt[slot] = back;
        return;
    }
    const down = !wets && under(b, drop) ? FLAME_DOWN : 1;
    if (strength * down > feedAt[slot]) feedAt[slot] = strength * down;
    source(slot, heat, drop.position.x, drop.position.y);
    const own = meta.heat || 0;
    if (heat <= own) return;
    const q = (heat - own) * Math.min(FLAME_HEAT * strength * touchLength(b, drop) * DT, heatStoreOf(b, mat)) * down;
    if (!(takesAt[slot] > 0)) {
        takesAt[slot] = 0;
        takers.push(slot);
    }
    takesAt[slot] += q;
    flowFrom.push(drop);
    flowTo.push(slot);
    flowHeat.push(q);
}

// ---- The materials step ----------------------------------------------------------------------------
let explode = null; // set by toys/bomb.js: (body) => void, so the two modules don't import each other

export function setExploder(fn) {
    explode = fn;
}

// TNT goes off now (a blast close by sets it off: physics/blast.js), wet or not
export function detonate(b) {
    if (!explode || !b.customMeta || b.customMeta.consumed) return;
    fuses.delete(b);
    explode(b);
}

// Balloons pull up against gravity (by their size, like a gas lighter than air), every step
export function applyBalloonLift(bodies) {
    const g = engine.gravity;
    if (!g.x && !g.y) return;
    for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        const meta = b.customMeta;
        const lifts = kindOf(meta && meta.material).lift; // (balloons)
        if (b.isStatic || !meta || !(lifts > 0)) continue;
        if (b.position.y < -400 || b.position.y > 1300) {
            popBalloon(b); // floated away out of the world
            continue;
        }
        const lift = (b.area * REALISTIC_DENSITY * lifts) * g.scale;
        addForce(b, -(g.x * lift), -(g.y * lift));
    }
}

const ICE_MELTS = 0.0004; // of the way to melting a 40x40 block of ice a tick, for each drop of lava on it: the drop
// chills and crusts on the ice, which melts slowly under it, with steam
const ICE_CRUSTS = 0.02; // the chance a tick that a drop of lava lying on ice sets into stone (in a second or two)...
const ICE_KEEPS = 0.75; // ...and the share of the heat it still has that melts the ice under it: the rest boils the
// melt off as steam (twelve drops on a 40x40 block melt it in about 4 s)
const crustOnIce = new WeakMap(); // a pebble lava left on ice -> the ice: lava on it melts the ice through it

// A drop of lava (or molten glass) lying on ice, or on the crust lava has left on it: the ice melts under it, slowly,
// as the drop gives it heat. Now and then a drop of lava sets into stone there, in a hiss of steam, and the heat it
// still had goes on melting the ice under it.
function lavaOnIce(b, meta, mat, lava, take, spends) {
    const size = Math.min(1, 1600 / Math.max(400, b.area));
    const latent = ICE_LATENT * heatStoreOf(b, mat);
    let melt = ICE_MELTS * size * take;
    if (spends) melt = spendLava(lava, melt * latent, mat) / latent;
    // (ice with cells melts under the drop, stage 5c: grid.js meltAt)
    if (!meltAt(b, lava.position.x, lava.position.y, melt)) meta.iceMelt = (meta.iceMelt || 0) + melt;
    melting.add(b);
    if (spends && physicsRandom() < ICE_CRUSTS && alive(lava)) {
        const more = (ICE_KEEPS * (1 - Math.min(1, lava.customMeta.lavaCool || 0)) * lavaStore(lava)) / latent;
        if (!meltAt(b, lava.position.x, lava.position.y, more)) meta.iceMelt += more;
        const pebble = harden(lava);
        crustOnIce.set(pebble, b);
        steam(pebble.position.x, pebble.position.y, 5);
    }
}

// Each lava drop touching a body, each tick: it draws the body towards lava's heat by the drop's share of what
// the body holds, so a big thing takes longer, and gives up what it gives (spendLava). Lava lights coal by holding
// it hot, slowly. A drop of molten glass does the same, as hot as it is (hot) and slower (take), and isn't spent
// (spends false); it cools by its own rules (glassworks.js).
function touchLava(b, meta, mat, lava, hot, take, spends) {
    if (spends && crustOnIce.has(b)) {
        const ice = crustOnIce.get(b);
        const ib = ice.bounds;
        const pb = b.bounds;
        // (while it still lies on it)
        if (alive(ice) && pb.max.x > ib.min.x - 2 && pb.min.x < ib.max.x + 2 && pb.max.y > ib.min.y - 2 && pb.min.y < ib.max.y + 2) {
            lavaOnIce(ice, ice.customMeta, MATERIALS.ice, lava, take, spends);
            return;
        }
    }
    if (spends) lavaAround(b, lava);
    feed(b, hot); // lava keeps a fire on it going, and lights what it touches as a flame would
    source(slotOf(b), hot, lava.position.x, lava.position.y);
    if (mat.pops) {
        state.pendingPop.add(b);
    } else if (meta.wet > WET_BLOCKS) {
        if (!burning.has(b)) addHeat(b, 1); // soaked wood and TNT hiss and dry out first
    } else if (mat.fuse) {
        lightFuse(b, mat.fuse);
    } else if (mat.melts) {
        lavaOnIce(b, meta, mat, lava, take, spends);
    } else if (!burning.has(b)) {
        const rate = kindOf(meta.material).lavaTakes; // (coal 1, what lights by its surface 4, metal 8, stone, glass and ice 1)
        // (the heat of it where the lava lies: a big thing gets hot there first, grid.js)
        const grid = gridable(b);
        const heat = grid ? heatAtPoint(b, lava.position.x, lava.position.y) : meta.heat || 0;
        if (heat < hot) {
            let gain = (hot - heat) * Math.min(0.5, (LAVA_TAKE * rate * take) / heatStoreOf(b, mat));
            if (spends) {
                const store = heatStoreOf(b, mat) * skinOf(mat);
                gain = spendLava(lava, gain * store, mat) / store;
            }
            if (grid) addHeatAt(b, lava.position.x, lava.position.y, gain, hot);
            else meta.heat = heat + gain;
        }
    }
}

// Each drop of water touching a body, each tick
function touchWater(b, meta, mat, water) {
    if (burning.has(b)) {
        // The drop boils off and beats the fire down a little; the fire dries itself again (FIRE_DRIES), so
        // it takes enough water at once, and more for a bigger fire. One burning in its cells is also put out
        // where the drops land, and is out once no cell of it burns or smoulders (grid.js wetCellsAt, stage 5b);
        // the water running over it (meta.wet) still puts out what the drops can't reach, as the bottom of a log.
        const alight = wetCellsAt(b, water.position.x, water.position.y);
        meta.wet = (meta.wet || 0) + 1 / dropsToDouse(b);
        steam(water.position.x, water.position.y, 2);
        consumeBodies([water], false);
        if (alight === 0 || meta.wet >= 1) {
            // Doused glowing hot all at once, coal and embers crack: the outside shrinks round the hot inside. (Not
            // charred wood: its wood holds it together, and small wet pieces would only dry and light again.)
            const cracks = (meta.heat || 0) >= QUENCH_CRACKS && !b.isStatic && b.area >= QUENCH_LEAST &&
                (has(meta.material, FLAG.quenchCracks) || (has(meta.material, FLAG.allChar) && charBlow(b) > 0));
            extinguish(b, mat);
            if (cracks) {
                meta.quenched = true;
                state.pendingShatter.set(b, { x: water.position.x, y: water.position.y });
            }
        }
        return;
    }
    if (meta.fuse > 0 && mat.fuse) {
        // A lit fuse goes out, and the TNT is wet
        meta.fuse = 0;
        fuses.delete(b);
        meta.heat = Math.min(meta.heat || 0, 0.1);
        meta.wet = 1;
        steam(b.position.x, b.bounds.min.y, 4);
        return;
    }
    const heat = meta.heat || 0;
    // A thing with cells cools where the drop lands (stage 5b): a quench leaves a cold patch on a hot thing, and its
    // cells crack along the step (grid.js weakestCut's stress)
    const grid = gridable(b);
    const here = grid ? heatAtPoint(b, water.position.x, water.position.y) : heat;
    if (mat.shock && heat >= mat.shock) quenchShock(b, meta, water); // (hot stone cracks: solids.js)
    if (mat.brittle && here >= 0.7) {
        state.pendingShatter.set(b, water.position); // hot glass cracks when water hits it (where it hits: stage 5e)
    } else if (here > BOILS) {
        // A big hot thing takes more water to cool than a small one. The crust of a lava pool has the
        // lava's heat behind it: every drop boils off it, so no pond forms on it while it is hot.
        const cools = Math.min(heat, meta.crust ? CRUST_COOLS : (0.15 * (mat.quench || 1)) / Math.max(1, heatStoreOf(b, mat)));
        if (grid) addHeatAt(b, water.position.x, water.position.y, -cools);
        else meta.heat = heat - cools;
        // (the drop boils off in a few touches: a wisp each, and its steam as it goes)
        const gone = meta.crust || physicsRandom() < 0.3;
        steam(water.position.x, water.position.y, gone ? 2 : 0.4);
        if (gone) consumeBodies([water], false);
        if (meta.crust) chillUnder(b);
    }
    if (mat.soaks && !(meta.wet >= 1)) meta.wet = Math.min(1, (meta.wet || 0) + 1 / dropsToDouse(b));
}

// A wet body dries: slowly in the air, fast when it is heated, and the drying takes the heat away. While it
// is wetter than WET_BLOCKS it can't catch fire.
function dry(b, meta) {
    const heat = meta.heat || 0;
    const boiled = Math.min(meta.wet, heat * DRYING_HEAT);
    // The water in it boils off as steam: a drop's worth (dropsToDouse) gives what a drop boiling off does
    if (boiled > 0) emitGas('steam', b.position.x, b.bounds.min.y, boiled * dropsToDouse(b) * 2 * STEAM_PUFF);
    if (boiled > 0.002 && Math.random() < 0.15) noteSteam(1); // (the sizzle only: Math.random moves nothing)
    meta.heat = Math.max(0, heat - boiled * 4);
    meta.wet = Math.max(0, meta.wet - boiled - DRYING);
}

// Heat passes from the hotter body to the colder through where they touch: by how much touches (length, px)
// and as fast as the hotter one brings it there (conduct). Each gives or takes it by its heat store: a small hot
// thing barely warms a big cold one, and cools fast against it. What a body takes a second is capped
// (CONTACT_CAP): a piece in a packed pile warms no faster for touching more fires. Terrain ground takes heat
// (wooden ground burns, snow melts) but doesn't pass it on: a whole stretch of ground is one body, so lava in a
// pond would otherwise warm every tree and tower along it. The flows are gathered first and applied after
// (applyFlows), so the cap can share out what a body takes.
// Per-tick scratch, by a body's place in this tick's list of bodies (slotOf), kept in arrays: new fields on the
// bodies themselves would slow the physics' own code
let slotsLive = false; // (during a tick only)

function slotOf(b) {
    return slotsLive && inTick(b) ? b.customMeta.slot : undefined;
}
let coverAt = new Float64Array(1024); // px of its surface that something touches
let roofAt = new Float64Array(1024); // ...of that, what lies on it against gravity
let fireOnAt = new Float64Array(1024); // ...and of that, what is burning and melts over it (seals)
let takesAt = new Float64Array(1024); // heat it takes through contact this tick, then the share of it it gets
let feedAt = new Float64Array(1024); // a burning thing: the heat of the hottest fire or lava touching it (by its size);
// one not burning: the strength of the strongest fire touching it (lava: more than 1)
let depthAt = new Float64Array(1024); // how deep it lies: one more than the shallowest thing lying on it
// Where the fire that may light it is: the hottest thing touching or shining on it (its heat, and where it is), so a
// long thing lit at one point burns from there (burning.js frontCut)
let srcHeatAt = new Float64Array(1024);
let srcXAt = new Float64Array(1024);
let srcYAt = new Float64Array(1024);
// What lies on it (against gravity): the mass of it, and where the heaviest of it is, for charred wood that snaps
// under a load (burning.js snapUnderLoad)
let loadAt = new Float64Array(1024);
let loadTopAt = new Float64Array(1024);
let loadXAt = new Float64Array(1024);
let loadYAt = new Float64Array(1024);

function beginScratch(all) {
    const n = all.length;
    if (coverAt.length < n) {
        coverAt = new Float64Array(n * 2);
        roofAt = new Float64Array(n * 2);
        fireOnAt = new Float64Array(n * 2);
        takesAt = new Float64Array(n * 2);
        feedAt = new Float64Array(n * 2);
        depthAt = new Float64Array(n * 2);
        srcHeatAt = new Float64Array(n * 2);
        srcXAt = new Float64Array(n * 2);
        srcYAt = new Float64Array(n * 2);
        loadAt = new Float64Array(n * 2);
        loadTopAt = new Float64Array(n * 2);
        loadXAt = new Float64Array(n * 2);
        loadYAt = new Float64Array(n * 2);
    } else {
        coverAt.fill(0, 0, n);
        roofAt.fill(0, 0, n);
        fireOnAt.fill(0, 0, n);
        feedAt.fill(0, 0, n);
        srcHeatAt.fill(0, 0, n);
        loadAt.fill(0, 0, n);
        loadTopAt.fill(0, 0, n);
    }
    depthAt.fill(NOTHING_ON, 0, n);
    for (let i = 0; i < n; i++) {
        const meta = all[i].customMeta;
        if (meta) meta.slot = i;
    }
    slotsLive = true;
}

// A burning thing touches something this hot, which keeps its fire going (burnFire)
function feed(b, heat) {
    const slot = slotOf(b);
    if (slot !== undefined && heat > feedAt[slot]) feedAt[slot] = heat;
}

// Something this hot at (x, y) is next to the thing in slot: the hottest is where a fire would light it from
function source(slot, heat, x, y) {
    if (slot === undefined || !(heat > srcHeatAt[slot])) return;
    srcHeatAt[slot] = heat;
    srcXAt[slot] = x;
    srcYAt[slot] = y;
}

// Where the fire that lit the thing in slot i was, or null where nothing hot was next to it. Radiant heat is
// worked out every few ticks (radiate): where it last came from is kept on the body for as long.
function sourceOf(i, meta) {
    if (srcHeatAt[i] > 0) return { x: srcXAt[i], y: srcYAt[i] };
    return meta.litTick >= tickNow - RADIANT_EVERY ? { x: meta.litX, y: meta.litY } : null;
}

const flowFrom = [];
const flowTo = [];
const flowHeat = [];
const flowX = []; // where each flow goes in (NaN: as a whole), and the heat of the side it comes from there
const flowY = [];
const flowTop = [];
let touching = null; // the contact touchPair is on (its point is read only when a grid needs it)
const takers = [];

function conduct(a, ma, matA, b, mb, matB, length, sa, sb) {
    let ha = ma.heat || 0;
    let hb = mb.heat || 0;
    // Where they touch (the material grid: grid.js): each side's heat there, not as a whole, for a thing big enough to
    // hold cells
    let px = NaN, py = NaN;
    if (!a._grid && !b._grid && Math.abs(ha - hb) < 0.005) return; // (both even and alike: nothing to read)
    // (both cold all through, no cell of either warm: nothing passes, and Box2D isn't asked where they touch, stage 6)
    if (ha < 0.005 && hb < 0.005 && !(ma.hottest >= 0.005) && !(mb.hottest >= 0.005)) return;
    if ((gridable(a) || gridable(b)) && touching) {
        const pt = touching.point;
        gridCount.points++;
        if (pt) {
            px = pt.x;
            py = pt.y;
            if (gridOf(a)) ha = heatAtPoint(a, px, py);
            if (gridOf(b)) hb = heatAtPoint(b, px, py);
        }
    }
    if (Math.abs(ha - hb) < 0.005) return;
    const aHot = ha > hb;
    const hot = aHot ? a : b;
    const cold = aHot ? b : a;
    const fire = burning.has(hot);
    if (hot.customMeta.terrain && !fire) return;
    if (burning.has(cold) && !cold._grid) return; // a fire holds its own heat (one that burns in cells takes it where it doesn't burn)
    const sh = heatStoreOf(hot, aHot ? matA : matB);
    const sc = heatStoreOf(cold, aHot ? matB : matA);
    // A fire's flames lick what touches it: they pass heat better than wood itself does. They rise: what lies under a
    // fire gets far less of its heat than what is beside or above it (a fire eats down into a heap slowly)
    // Heat crosses as fast as the hot side brings it up to where they touch. From a worse conductor into a better
    // one, that is as fast as the worse lets it. From a better into a worse, the worse can't carry it away inside,
    // so its surface there gets nearly as hot as the other (and keeps that heat there, in its cells: grid.js):
    // red-hot metal chars and lights wood.
    let through = CONTACT_HEAT * (aHot ? matA : matB).conduct;
    if (fire) through = Math.max(through, FLAME_HEAT * hot.customMeta.fireStrength);
    // Never past the heat the two would settle at
    const q = Math.abs(ha - hb) * Math.min(through * length * DT, (sh * sc) / (sh + sc)) * (fire && under(cold, hot) ? FLAME_DOWN : 1);
    const slot = aHot ? sb : sa;
    if (!(takesAt[slot] > 0)) {
        takesAt[slot] = 0;
        takers.push(slot);
    }
    takesAt[slot] += q;
    flowFrom.push(hot);
    flowTo.push(slot);
    flowHeat.push(q);
    flowX.push(px);
    flowY.push(py);
    flowTop.push(aHot ? ha : hb);
}

const conductOfBody = b => {
    const mat = MATERIALS[b.customMeta.material];
    return mat ? mat.spreads || mat.conduct : 0;
};

function applyFlows(all) {
    for (let i = 0; i < takers.length; i++) {
        const slot = takers[i];
        const b = all[slot];
        const mat = MATERIALS[b.customMeta.material];
        const most = CONTACT_CAP * (mat.catches || 1) * DT * heatStoreOf(b, mat);
        takesAt[slot] = takesAt[slot] > most ? most / takesAt[slot] : 1; // now the share of each flow it takes
    }
    for (let i = 0; i < flowHeat.length; i++) {
        const hot = flowFrom[i];
        const cold = all[flowTo[i]];
        const q = flowHeat[i] * takesAt[flowTo[i]];
        const mc = cold.customMeta;
        const x = flowX[i];
        if (x === x) {
            // (at the point they touch: never past the heat of the side it comes from there)
            const y = flowY[i];
            addHeatAt(cold, x, y, q / heatStoreOf(cold, MATERIALS[mc.material]), flowTop[i]);
            if (!burning.has(hot) && hot.customMeta.material) addHeatAt(hot, x, y, -q / heatStoreOf(hot, MATERIALS[hot.customMeta.material]), 0);
        } else {
            mc.heat = (mc.heat || 0) + q / heatStoreOf(cold, MATERIALS[mc.material]);
            if (!burning.has(hot) && hot.customMeta.material) {
                const mh = hot.customMeta;
                mh.heat = Math.max(0, (mh.heat || 0) - q / heatStoreOf(hot, MATERIALS[mh.material]));
            }
        }
    }
    for (let i = 0; i < takers.length; i++) takesAt[takers[i]] = 0;
    takers.length = 0;
    flowFrom.length = 0;
    flowTo.length = 0;
    flowHeat.length = 0;
    flowX.length = 0;
    flowY.length = 0;
    flowTop.length = 0;
}

// The physics engine makes no contacts between two fixed bodies, so fixed material bodies that touch or nearly
// touch (a metal beam drawn onto a wooden bridge) are found here, now and then, and pass heat along too
const STATIC_LINK_EVERY = 15; // ticks
let staticLinks = [];
let staticStale = false; // (a fixed thing was cut or burnt away: look again next tick)

function findStaticLinks(all) {
    // (not the crust on a pool of lava: there can be a hundred pieces of it)
    const fixed = all.filter(b => b.isStatic && b.customMeta && b.customMeta.material && !b.customMeta.consumed && !b.customMeta.crust);
    const links = [];
    for (let i = 0; i < fixed.length; i++) {
        for (let j = i + 1; j < fixed.length; j++) {
            if (gapWithin(fixed[i], fixed[j], LINK_GAP) <= LINK_GAP) {
                // (with where they meet, as a contact would have it: conduct reads each one's heat there)
                links.push([fixed[i], fixed[j], { point: meetingPoint(fixed[i], fixed[j], LINK_GAP) }]);
            }
        }
    }
    return links;
}

// The fixed material bodies touching or nearly touching, as last found: [a, b, { point }] (electricity.js reads them:
// two fixed conductors side by side carry a current)
export function fixedLinks() {
    return staticLinks;
}

// Which way hot air rises this tick (heat.js upward(): null with no gravity)
let upNow = null;
const upVec = { x: 0, y: -1 };
function upDir() {
    upVec.x = upNow.vertical ? 0 : upNow.up;
    upVec.y = upNow.vertical ? upNow.up : 0;
    return upVec;
}

// Does a lie under b, the way gravity pulls (its middle more than 2 px lower)? Never with no gravity.
function under(a, b) {
    if (!upNow) return false;
    const d = upNow.vertical ? a.position.y - b.position.y : a.position.x - b.position.x;
    return -d * upNow.up > 2;
}
let tickNow = 0; // materials ticks so far (state.stepCounter / TICK)
const burningNow = []; // the fires this tick (stepMaterials)
const JOINTS_EVERY = 5; // ticks between looks for joints on parts burnt through (burning.js)
const RED_HOT = 0.8; // a hot thing (not burning) this hot is where a long thing next to it would light from

// What touches a body hides that much of its surface from the air (coverAt, px), and what lies on it, against
// gravity, keeps hot air from rising off it (roofAt); and it lies one deeper than what lies on it (depthAt)
function cover(b, slot, other, length) {
    coverAt[slot] += length;
    if (!upNow) return;
    const along = (upNow.vertical ? other.position.y - b.position.y : other.position.x - b.position.x) * upNow.up;
    const across = Math.abs(upNow.vertical ? other.position.x - b.position.x : other.position.y - b.position.y);
    if (along > across) {
        roofAt[slot] += length;
        if (burning.has(other) && materialOf(other) && materialOf(other).seals) fireOnAt[slot] += length;
        if (!other.isStatic && !isDrop(other)) {
            loadAt[slot] += other.mass;
            if (other.mass > loadTopAt[slot]) {
                loadTopAt[slot] = other.mass;
                loadXAt[slot] = other.position.x;
                loadYAt[slot] = other.position.y;
            }
        }
    }
    if (along > 0.5 * across) {
        const depth = (other.customMeta.depth || 0) + 1; // (as it was last tick)
        if (depth < depthAt[slot]) depthAt[slot] = depth;
    }
}

// How much of a body is open to the air, 0 to 1
function openShare(b, slot) {
    return Math.max(0, 1 - coverAt[slot] / surfaceOf(b));
}

// Two solid things touching: how much of them touches
function touchLength(a, b) {
    return TOUCH_SHARE * Math.min(sideOf(a), sideOf(b));
}

// ---- Contact rules (stage 4) ----------------------------------------------------------------------------------------
// What happens where two things touch, by what each is, is one table: js/matter/pairs.js names the rules
// (TOUCH_RULES), physics/pairs.js makes them a table by the two kinds' numbers. Here are the rules' functions: this
// module's, glassworks.js's, and fuels.js's (handed over at start-up with its hooks, setFuelHooks). A rule gets the
// two in the order its row names them, then the contact, then the row's numbers.
const RULES = {
    lavaJoins(x, y) {
        // Drops of lava keep each other hot, and are one body of lava (coolLava)
        x.customMeta.near = (x.customMeta.near || 0) + 1;
        y.customMeta.near = (y.customMeta.near || 0) + 1;
        joinLava(x, y);
    },
    lavaQuenched: (lava, water) => quench(lava, water),
    lavaQuenchedByAcid: (lava, acid) => acidQuench(lava, acid),
    lavaOnSolid: (drop, body) => touchLava(body, body.customMeta, MATERIALS[body.customMeta.material], drop, LAVA_HEAT, 1, true),
    moltenOnSolid: (drop, body, contact, n) => touchLava(body, body.customMeta, MATERIALS[body.customMeta.material], drop, moltenTouches(drop, body), n.take, false),
    waterOnSolid: (drop, body) => touchWater(body, body.customMeta, MATERIALS[body.customMeta.material], drop),
    grainsSmother(grain, body, contact, n) {
        const m = body.customMeta;
        m.smother = (m.smother || 0) + n.by;
        if (n.melts && m.heat > 1) heatSand(grain, m.heat);
    },
    solidsTouch: (x, y) => touchSolids(x, y)
};

// Start-up (main.js): the rules may name only kinds there are, and no two may fit one pair equally well
export function initMaterials() {
    const faults = pairFaults(TOUCH_RULES, 'js/matter/pairs.js TOUCH_RULES');
    if (faults.length > 0) throw new Error(`matter: ${faults.length} fault(s) in pair rules\n${faults.join('\n')}`);
    ownTicks = ownTicksOf(); // (stops the game on a kind whose ownTick names no hook)
}

// Start-up, once fuels.js has handed its rules over (initFuels): every rule a row names has its function
export function checkPairFunctions() {
    const have = { ...RULES, ...GLASS_RULES, ...(fuel ? fuel.rules : null) };
    const missing = TOUCH_RULES.filter(row => row[2] !== null && typeof have[row[2]] !== 'function').map(row => row[2]);
    if (missing.length > 0) throw new Error(`matter: pair rules with no function: ${missing.join(', ')}`);
}

let touchTable = null; // (made on first use, and again when fuels.js hands its rules over)

// A kind's own tick (the registry's ownTick): code that is one kind's alone, run in the threshold loop in place of the
// rest of it. (b, meta, i: its slot this tick)
const OWN_TICKS = {
    lavaCools: (b, meta, i) => coolLava(b, meta, i),
    ashAges: (b, meta) => ageAsh(b, meta, plumeHere, tickNow),
    glassSets,
    sandMelts
};
let ownTicks = null; // drop kind's name -> its own tick (made on first use)
function ownTicksOf() {
    const out = Object.create(null);
    for (const [name, hook] of Object.entries(tableOf('ownTick', 'drop'))) {
        if (typeof OWN_TICKS[hook] !== 'function') throw new Error(`matter: ${name}'s ownTick ${hook} is none of ${Object.keys(OWN_TICKS).join(', ')}`);
        out[name] = OWN_TICKS[hook];
    }
    return out;
}

// Two things touching in a tick of stepMaterials: the rule for their kinds
function touchPair(a, b, contact) {
    if (contact.sensor) return;
    touching = contact;
    const ma = a.customMeta;
    const mb = b.customMeta;
    if (!ma || !mb || ma.consumed || mb.consumed) return;
    const rule = cellOf(touchTable || (touchTable = compilePairs(TOUCH_RULES, { ...RULES, ...GLASS_RULES, ...(fuel ? fuel.rules : null) })), contactKind(ma), contactKind(mb));
    if (rule) rule(a, b, contact);
}

// Two bodies touching, at least one of a material: what lies on what, and (both of a material) heat and fire
function touchSolids(a, b) {
    const ma = a.customMeta;
    const mb = b.customMeta;
    const matA = ma.material ? MATERIALS[ma.material] : null;
    const matB = mb.material ? MATERIALS[mb.material] : null;
    const length = touchLength(a, b);
    const sa = slotOf(a);
    const sb = slotOf(b);
    if (sa === undefined || sb === undefined) return;
    if (matA) cover(a, sa, b, length);
    if (matB) cover(b, sb, a, length);
    if (matA && matB) touchFire(a, ma, matA, b, mb, matB, length, sa, sb);
}

// Two things of a material touching (or two fixed ones next to each other: findStaticLinks): heat passes, and a
// fire lights the other or keeps it going
function touchFire(a, ma, matA, b, mb, matB, length, sa, sb) {
    // A fire touching it is where it would light from
    if (ma.burning && !mb.burning) source(sb, ma.heat, a.position.x, a.position.y);
    else if (mb.burning && !ma.burning) source(sa, mb.heat, b.position.x, b.position.y);
    // Two fires touching keep each other going, by how big the other is: two logs side by side do, the
    // kindling that lit a log doesn't, nor do two pieces of one plank burning along it (burning.js frontCut)
    if (ma.burning && mb.burning && (!ma.cutFrom || ma.cutFrom !== mb.cutFrom)) {
        const toA = (mb.heat || 0) * Math.min(1, b.area / a.area);
        const toB = (ma.heat || 0) * Math.min(1, a.area / b.area);
        if (toA > feedAt[sa]) feedAt[sa] = toA;
        if (toB > feedAt[sb]) feedAt[sb] = toB;
    } else if (!!ma.burning !== !!mb.burning) {
        // A flame for it to light from, as strong as that fire burns (less under it: flames rise)
        const fire = ma.burning ? a : b;
        const cold = ma.burning ? b : a;
        const slot = ma.burning ? sb : sa;
        const flame = (fire.customMeta.fireStrength || 0) * (under(cold, fire) ? FLAME_DOWN : 1);
        if (flame > feedAt[slot]) feedAt[slot] = flame;
    }
    conduct(a, ma, matA, b, mb, matB, length, sa, sb);
}

// Heat across a gap and up a fire's plume. A fire (burning bodies gathered in cells, heat.js gatherFires) warms
// what is near it, further for a bigger fire: its radiant heat reaches FIRE_REACH x the square root of its
// burning area, and its plume rises PLUME x that against gravity, as wide as the fire. The cells of a fire
// add up, so a bonfire warms a crate a body length away and a match only what it touches. Lava and hot
// things warm what is within HOT_REACH. Each body takes it up by how dark it is (absorbs), how much of it is
// open, and its side over its heat store: a pebble warms at once, a big stone slowly. A grid finds what is near.
const targets = [];
const hotSources = [];
const fireAround = new Map(); // burning body -> the size of the fire it is part of (px² burning)
let radAt = new Float64Array(1024); // by place in targets: the heat coming in from fires across a gap, up their
let hotAt = new Float64Array(1024); // plumes and from lava and hot things, and the hottest source
let radTopAt = new Float64Array(1024);
const shineTo = []; // what a drop of lava warms in a radiant pass (by place in targets), and by how much
const shineK = [];

// The share of the way to what shines on it a thing goes in a radiant pass: by how dark it is, how much of it is open
// (what is buried in a pile sees little of the fire, and the hot air goes round it), its side over its heat store, and
// faster for a conductor, which takes the heat in
function radiantTake(t, mat) {
    const slot = slotOf(t);
    const open = slot === undefined ? 1 : openShare(t, slot);
    const quick = Math.max(1, mat.conduct / CONDUCTOR);
    return Math.min(0.5, (RADIANT_TAKE * mat.absorbs * quick * (mat.thin || 1) * open * open * (sideOf(t) / 40) * DT * RADIANT_EVERY) / heatStoreOf(t, mat));
}

function radiate(all) {
    targets.length = 0;
    hotSources.length = 0;
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const meta = b.customMeta;
        if (!meta || meta.consumed) continue;
        if (meta.fluidKind === 'lava') {
            hotSources.push(b);
            continue;
        }
        const mat = meta.material ? MATERIALS[meta.material] : null;
        if (!mat || burning.has(b)) continue;
        // Warm terrain ground doesn't glow along its whole length (see conduct)
        if ((meta.heat || 0) >= HOT_GLOWS && !meta.terrain) hotSources.push(b);
        targets.push(b);
    }
    const drops = fuel ? fuel.fires() : null; // (burning drops of fuel are part of the fires: fuels.js)
    const fires = burning.size > 0 || (drops && drops.size > 0)
        ? gatherFires(drops && drops.size > 0 ? [...burning, ...drops] : burning, fireAround) : null;
    if (!fires) {
        fireAround.clear();
        forgetFires();
    }
    if (targets.length === 0 || (!fires && hotSources.length === 0)) {
        targets.length = 0;
        hotSources.length = 0;
        return;
    }
    if (radAt.length < targets.length) {
        radAt = new Float64Array(targets.length * 2);
        hotAt = new Float64Array(targets.length * 2);
        radTopAt = new Float64Array(targets.length * 2);
    }
    radAt.fill(0, 0, targets.length);
    hotAt.fill(0, 0, targets.length);
    radTopAt.fill(0, 0, targets.length);
    fileBodies(targets);
    const up = upNow;
    if (fires) {
        for (const c of fires) {
            const reach = Math.max(HOT_REACH, FIRE_REACH * Math.sqrt(c.fire));
            const rise = up ? PLUME * Math.sqrt(c.fire) : 0;
            const share = Math.min(1, c.size / CELL_FULL);
            if (share <= 0) continue;
            let x0 = c.x0 - reach, y0 = c.y0 - reach, x1 = c.x1 + reach, y1 = c.y1 + reach;
            if (up && up.vertical) {
                if (up.up < 0) y0 = Math.min(y0, c.y0 - rise);
                else y1 = Math.max(y1, c.y1 + rise);
            } else if (up) {
                if (up.up < 0) x0 = Math.min(x0, c.x0 - rise);
                else x1 = Math.max(x1, c.x1 + rise);
            }
            const count = gatherNear(x0, y0, x1, y1);
            const near = nearList;
            for (let n = 0; n < count; n++) {
                const j = near[n];
                const t = targets[j];
                const own = t.customMeta.heat || 0;
                if (c.heat <= own) continue;
                const bb = t.bounds;
                const gap = boxGap(c.x0, c.y0, c.x1, c.y1, bb);
                // (a big fire fills the view out to most of its reach, then falls away)
                let k = gap < reach ? 1 - (gap / reach) * (gap / reach) : 0;
                let plume = 0;
                if (rise > 0) {
                    // In the plume: across from the fire, and above it (against gravity)
                    const across = up.vertical ? bb.max.x >= c.x0 && bb.min.x <= c.x1 : bb.max.y >= c.y0 && bb.min.y <= c.y1;
                    const along = up.vertical
                        ? (up.up < 0 ? c.y0 - bb.max.y : bb.min.y - c.y1)
                        : (up.up < 0 ? c.x0 - bb.max.x : bb.min.x - c.x1);
                    if (across && along > -HOT_REACH && along < rise) plume = 1 - Math.max(0, along) / rise;
                }
                if (k <= 0 && plume <= 0) continue;
                // Flames rise: what lies wholly under a fire gets only its glow, a share of what beside it gets
                if (up && k > 0) {
                    const beneath = up.vertical
                        ? (up.up < 0 ? bb.min.y - c.y1 : c.y0 - bb.max.y)
                        : (up.up < 0 ? bb.min.x - c.x1 : c.x0 - bb.max.x);
                    if (beneath > 0) k *= FLAME_DOWN;
                }
                radAt[j] += (c.heat - own) * share * k * FLAMES_SHINE;
                hotAt[j] += (c.heat - own) * share * plume;
                if (c.heat > radTopAt[j]) radTopAt[j] = c.heat;
                if (mayCut(t)) source(slotOf(t), c.heat * Math.max(k, plume) * share, (c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2);
            }
        }
    }
    for (const src of hotSources) {
        const lava = src.customMeta.fluidKind === 'lava';
        const heat = lava ? LAVA_HEAT : src.customMeta.heat;
        const sb = src.bounds;
        const count = gatherNear(sb.min.x - HOT_REACH, sb.min.y - HOT_REACH, sb.max.x + HOT_REACH, sb.max.y + HOT_REACH);
        const near = nearList;
        let shone = 0;
        let asked = 0;
        for (let n = 0; n < count; n++) {
            const j = near[n];
            const t = targets[j];
            if (t === src) continue;
            const own = t.customMeta.heat || 0;
            if (heat <= own) continue;
            const gap = gapWithin(src, t, HOT_REACH);
            if (gap === Infinity) continue;
            const k = (heat - own) * (1 - gap / HOT_REACH);
            if (lava) {
                // (what it would take, by the share of its store that warms: spendLava)
                const mat = MATERIALS[t.customMeta.material];
                const ask = k * radiantTake(t, mat) * heatStoreOf(t, mat) * skinOf(mat);
                if (ask > 0) {
                    shineTo[shone] = j;
                    shineK[shone] = k;
                    shone++;
                    asked += ask;
                }
            } else hotAt[j] += k;
            if (heat > radTopAt[j]) radTopAt[j] = heat;
            // (lava or a red-hot thing is where it would light from; a merely warm one isn't)
            if (heat >= RED_HOT && mayCut(t)) source(slotOf(t), heat * (1 - gap / HOT_REACH), src.position.x, src.position.y);
        }
        if (shone > 0) {
            // A drop of lava warms what is near it no faster than it can give (spendLava: what it gave what it touches
            // this tick, it gives in each tick till the next pass), and gives up what it gives
            const meta = src.customMeta;
            const store = lavaStore(src);
            const slot = slotOf(src);
            const gave = slot === undefined ? 0 : lavaGaveAt[slot];
            const fast = (meta.pooled ? POOL_STIRS : 1) / LAVA_SPENT;
            const most = Math.min(RADIANT_EVERY * Math.max(0, store * DT * fast - gave), (1 - (meta.lavaCool || 0)) * store);
            const share = asked > most ? Math.max(0, most) / asked : 1;
            for (let s = 0; s < shone; s++) hotAt[shineTo[s]] += shineK[s] * share;
            meta.lavaCool = (meta.lavaCool || 0) + (asked * share) / store;
        }
    }
    for (let i = 0; i < targets.length; i++) {
        if (!(radAt[i] > 0) && !(hotAt[i] > 0)) continue;
        const t = targets[i];
        const meta = t.customMeta;
        const mat = MATERIALS[meta.material];
        const slot = slotOf(t);
        // (what is buried in a pile sees little of the fire, and the hot air goes round it)
        const open = slot === undefined ? 1 : openShare(t, slot);
        const quick = Math.max(1, mat.conduct / CONDUCTOR); // (a conductor takes the heat in)
        const take = radiantTake(t, mat);
        const own = meta.heat || 0;
        // (at most RADIANT_CAP, and that only through its open surface: half buried, it sees half as much of a fire
        // however big the fire is)
        const most = RADIANT_CAP * quick * (mat.catches || 1) * open * DT * RADIANT_EVERY;
        const want = Math.min(Math.max(own, radTopAt[i]), 1.5, own + Math.min(take * radAt[i], most) + take * hotAt[i]);
        // (on the side facing the fire, when it is known and the thing holds cells: grid.js)
        if (want > own && slot !== undefined && srcHeatAt[slot] > 0 && gridable(t)) addHeatAt(t, srcXAt[slot], srcYAt[slot], want - own, Math.max(own, radTopAt[i]));
        else meta.heat = want;
        if (slot !== undefined && srcHeatAt[slot] > 0 && mat.burnTime) {
            meta.litX = srcXAt[slot];
            meta.litY = srcYAt[slot];
            meta.litTick = tickNow;
        }
    }
    targets.length = 0; // (nothing kept from tick to tick)
    hotSources.length = 0;
}

// A burning body: how much air it gets, how strongly it burns, how hot, and how fast it burns down. Strength
// (fireStrength, 0 to 1) is how much of it is open to the air, less where something lies on it (hot air can't
// rise off it) and in zero gravity, and less for a small fire on its own: fires side by side add up
// (fireAround, the size of the fire it is part of). Its fire's size (fireSize, px²) is its area by that.
// Returns false when its fire died down for want of heat (dieDown).
function burnFire(b, meta, mat) {
    const slot = slotOf(b);
    let air = airOf(b, slot);
    if (!upNow) air *= ZERO_G_AIR;
    const around = Math.max(fireAround.get(b) || 0, meta.fireSize || 0);
    const target = air * (LONE_FIRE + (1 - LONE_FIRE) * Math.min(1, Math.sqrt(around / BIG_FIRE)));
    const strength = meta.fireStrength > 0 ? meta.fireStrength + (target - meta.fireStrength) * AIR_EASES : target;
    meta.fireStrength = strength;
    const fireHeat = mat.burnHeat * (SMOULDER_HEAT + (1 - SMOULDER_HEAT) * strength);
    // Burning in its cells (grid.js): only where they burn; it goes out when none does
    if (gridable(b) && mat.burnTime && burnsByCells(b)) {
        const rate = bodyTime(b) * (SLOW_BURN + (1 - SLOW_BURN) * strength);
        const up = upNow ? upDir() : null;
        let r = burnCells(b, fireHeat, mat.ignite, mat.burnTime, rate, DT, up);
        if (!r && lightCells(b, NaN, NaN, meta.burnTotal > 0 ? Math.max(0, meta.burnLeft) / meta.burnTotal : 1)) r = burnCells(b, fireHeat, mat.ignite, mat.burnTime, rate, DT, up);
        if (r) {
            meta.fireSize = r.area * strength;
            // (its char still smoulders when its fuel is spent: it is done once that has burnt away too)
            meta.burnLeft = (meta.burnTotal || 1) * Math.max(r.fuel, r.smoulder > 0 ? 1e-4 : 0);
            if (!(meta.burnTotal > 0)) meta.burnTotal = 1;
            return r.burning > 0 || r.smoulder > 0; // (smouldering cells can light the ones next to them yet)
        }
    }
    meta.fireSize = b.area * strength;
    meta.heat = fireHeat;
    // (slower where a hole slows time: toys/holes/time.js)
    const time = DT * bodyTime(b);
    meta.burnLeft -= time * (SLOW_BURN + (1 - SLOW_BURN) * strength);
    // What its fire gives back to it: all of its heat for a thing thin enough to burn on its own, else by how big
    // the fire around it is; or what touches it, if hotter. The heat inside goes towards that.
    const thick = thicknessOf(b);
    let back = meta.heat;
    if (mat.selfThick && thick > mat.selfThick) back *= Math.min(1, around / (FEED_AREA * (thick - mat.selfThick) ** 2));
    if (slot !== undefined && feedAt[slot] > back) back = feedAt[slot];
    const core = meta.core > 0 ? meta.core : meta.heat;
    meta.core = core + (back - core) * Math.min(1, time / (CORE_TIME * (thick / BLOCK_THICK) ** 2));
    return meta.core >= mat.ignite;
}

// How much air a thing gets, 0 to 1: how much of it is open, less where something lies on it (hot air can't rise
// off it, so no fresh air comes in), never quite none
function airOf(b, slot) {
    if (slot === undefined) return 1;
    const roofed = Math.min(1, roofAt[slot] / sideOf(b));
    return SMOULDER + (1 - SMOULDER) * openShare(b, slot) * (1 - (1 - ROOFED) * roofed);
}

export function stepMaterials() {
    // Nothing reacts while the world is paused for drawing (gravity off): a level waits for Go
    if (state.stepCounter % TICK !== 0 || !state.gravityEnabled) return;
    const all = bodiesAndDrops();
    tickBodies = all;
    newCrust.length = 0;
    upNow = upward();
    tickNow = state.stepCounter / TICK;
    beginScratch(all);
    beginLava(all.length);
    beginRemainsTick();
    if ((state.stepCounter / TICK) % STATIC_LINK_EVERY === 0 || staticStale) {
        staticLinks = findStaticLinks(all);
        staticStale = false;
    }
    for (const [a, b, meet] of staticLinks) {
        if (!alive(a) || !alive(b)) continue;
        touching = meet;
        const length = touchLength(a, b);
        const sa = slotOf(a);
        const sb = slotOf(b);
        cover(a, sa, b, length);
        cover(b, sb, a, length);
        touchFire(a, a.customMeta, MATERIALS[a.customMeta.material], b, b.customMeta, MATERIALS[b.customMeta.material], length, sa, sb);
    }
    eachContact(touchPair);
    eachDropPair(touchPair); // (particle drops touching each other: water landing on burning oil, say)
    touching = null;
    applyFlows(all);
    if (electric !== null) electric.step(all); // (a current's heat goes through this tick's lighting: docs/electricity.md)
    const radiant = (state.stepCounter / TICK) % RADIANT_EVERY === 0;
    if (radiant) radiate(all);
    // Wooden pulley ropes catch from this pass's fires, lava and hot things, and burn (physics/rope-fire.js)
    stepRopeFire(all, radiant, DT * RADIANT_EVERY, ROPE_REACH, upNow, isBurning);
    // Heat spreads inside each thing that holds cells (grid.js)
    stepGrids(conductOfBody, DT, all);
    if (fuel) fuel.step(all, tickNow, upNow); // drops of fuel, and rubber softening and dripping tar (fuels.js)

    // Fires: burn by the air they get, and go out when there is nothing left
    if (burning.size > 0) {
        const done = [];
        // (over a copy: burning breaks things, and the pieces burn from the next tick)
        burningNow.length = 0;
        burning.forEach(b => burningNow.push(b));
        burningNow.forEach(b => {
            const meta = b.customMeta;
            const mat = materialOf(b);
            if (!alive(b) || !mat) {
                // (made this tick: in the world, but not in this tick's list yet. Not an erased one: it is out of the
                // world, and goes out of the list, or its fire would be drawn where it was for ever)
                if (!inTick(b) && !(meta && meta.consumed) && bodiesAndDrops().includes(b)) return;
                burning.delete(b);
                return;
            }
            const going = burnFire(b, meta, mat);
            // (how far its face has charred, which only the drawing reads: render/burn-look.js; its pieces keep it)
            meta.faceChar = Math.min(1, (meta.faceChar || 0) + FACE_CHAR_TICK);
            if (meta.burnLeft <= 0) {
                // (one burning in its cells is done when they have all burnt away, and leaves what they left)
                if (b._grid && reshapeFromCells(b, meta, mat, takeAway)) return;
                done.push(b);
                return;
            }
            if (!going) {
                dieDown(b, mat);
                return;
            }
            if (meta.wet > 0) meta.wet = Math.max(0, meta.wet - FIRE_DRIES);
            if (meta.smother >= grainsToSmother(b)) {
                extinguish(b, mat, true); // buried in sand or ash, a fire gets no air
                return;
            }
            // What the fire does to it: it shrinks, coal crumbles, charred wood under a load snaps
            const slot = slotOf(b);
            if (crumble(b, meta, mat)) return;
            if (meta.ashRide > 0 && has(meta.material, FLAG.ridesPlume)) liftScrap(b, meta, plumeHere, tickNow);
            if (mat.spits) spit(b, meta);
            if (slot !== undefined && loadAt[slot] > 0 && snapUnderLoad(b, meta, mat, loadAt[slot], { x: loadXAt[slot], y: loadYAt[slot] }, takeAway)) return;
            // (one that burns in its cells takes the shape of the cells it has left: burning.js reshapeFromCells)
            if (b._grid) {
                if (reshapeDue(b)) reshapeFromCells(b, meta, mat, takeAway);
            } else shrinkBurning(b, meta, mat, tickNow, takeAway);
        });
        done.forEach(b => {
            burning.delete(b);
            b.customMeta.burning = false;
            burstSparks(b.position.x, b.position.y, 14, ['#57534e', '#a8a29e', '#f97316'], 2);
            burnOut(b, materialOf(b)); // what it leaves: embers, a lump, ash
            consumeBodies([b], true);
        });
        if (tickNow % JOINTS_EVERY === 0) releaseBurntJoints();
        smokeFrom(burning, upNow); // (physics/gas.js)
    }
    if (fuel && fuel.fires().size > 0) smokeFrom(fuel.fires(), upNow); // (burning drops of fuel smoke too)

    // Thresholds: whatever has cooked long enough catches fire; whatever got hot enough lights its fuse, melts
    // or pops. Wet things dry first, things cool to the air, and lava on its own cools.
    if ((state.stepCounter / TICK) % FOOTING_EVERY === 0) settleCrust(all);
    poolLava(all);
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const meta = b.customMeta;
        if (!meta || meta.consumed) continue;
        const own = meta.fluidKind && (ownTicks || (ownTicks = ownTicksOf()))[meta.fluidKind];
        if (own) {
            own(b, meta, i); // lava cools, ash ages, molten glass sets, sand melts (OWN_TICKS)
            continue;
        }
        glassTick(meta); // (beads are counted: glassworks.js)
        if (meta.remains) noteRemains(b);
        if (!meta.material) continue;
        meta.depth = depthAt[i] === NOTHING_ON ? 0 : Math.min(MAX_DEPTH, depthAt[i]);
        if (meta.smother) meta.smother = 0;
        if (meta.wet > 0 && !burning.has(b)) dry(b, meta);
        // Hot metal and wet paper give way under a load (solids.js)
        if (solidTick(b, meta, loadAt[i], loadXAt[i], loadYAt[i], tickNow, all, takeAway)) continue;
        const heat = meta.heat || 0;
        if (heat <= 0.001 && !(meta.iceMelt > 0) && !(meta.cook > 0) && !melting.has(b)) continue;
        const mat = MATERIALS[meta.material];
        if (!mat) continue;
        const soaked = meta.wet > WET_BLOCKS;
        // A long thing with a fire next to it is cut there: the piece at the fire heats up as a small thing would
        // (burning.js frontCut)
        if (srcHeatAt[i] >= mat.ignite && heat < mat.ignite && mat.burnTime && !soaked && !burning.has(b) && !gridable(b)
            && frontCut(b, meta, mat, { x: srcXAt[i], y: srcYAt[i] }, takeAway, false)) continue;
        if (mat.pops && heat >= mat.pops) state.pendingPop.add(b);
        else if (mat.fuse && Math.max(heat, meta.hottest || 0) >= mat.ignite) {
            // (a fuse lights where it is hot: lava on one end sets it off, stage 5a)
            if (!soaked) lightFuse(b, mat.fuse);
        } else if (mat.ignite && !mat.fuse && !burning.has(b)) {
            // Lighting takes time: above its lighting point a thing cooks, and lights once it has its share. It
            // cooks by the air it gets: buried in a pile, slowly.
            // (by its hottest cell: a big thing lights where it is hot, grid.js)
            const peak = b._grid ? Math.max(heat, meta.hottest || 0) : heat;
            if (peak > mat.ignite && !soaked) {
                // Under a fire that melts over it (burning rubber lies on it) it gets no air: it chars, and the gas it
                // gives off rises into that fire and burns there. It catches once that fire has burnt away.
                const air = heat >= HOT_LIGHTS ? 1
                    : fireOnAt[i] > 0 ? LEAST_COOK
                    : meta.depth <= 1 ? 1
                    : Math.min(1, Math.max(feedAt[i], LEAST_COOK, DEPTH_COOKS ** (meta.depth - 1), (openShare(b, i) - SIDE_AIR) / (1 - SIDE_AIR)));
                meta.cook = (meta.cook || 0) + (peak - mat.ignite) * DT * bodyTime(b) * air;
                if (meta.cook >= cookShare(b, mat)) ignite(b, mat, sourceOf(i, meta));
            } else if (meta.cook > 0) meta.cook = Math.max(0, meta.cook - COOK_FADES * DT * cookShare(b, mat));
        }
        const meltGone = mat.melts && b._grid ? meltCells(b, mat.melts, ICE_LATENT) : null;
        if (meltGone) {
            // Ice with cells melts by them (stage 5c): its shape follows what is left, and the water goes where the
            // cells were (not before: drops made inside it, or squeezed beside it, would shove it away)
            if (meta.iceMelt >= 1) meltIce(b); // (acid melts it as a whole)
            else if (eatenDue(b)) {
                const area = b._grid.gone * b._grid.cell * b._grid.cell;
                const spots = meltSpots(b, 4.2, WATER_PER_AREA);
                const vel = { x: b.velocity.x, y: b.velocity.y };
                if (b._grid.gone >= b._grid.n) consumeBodies([b], true);
                else reshapeFromCells(b, meta, mat, takeAway);
                meltWater(spots, area, vel);
            }
        } else if (mat.melts) {
            if (heat > mat.melts) {
                // Melting ice stays at its melting point: the heat it takes goes into melting it
                meta.iceMelt = (meta.iceMelt || 0) + (heat - mat.melts) / ICE_LATENT;
                meta.heat = mat.melts;
                melting.add(b);
            }
            if (meta.iceMelt >= 1) meltIce(b);
        }
        if (mat.meltsAt) meltGlass(b, meta, mat); // glass softens and melts (glassworks.js)
        // Out to the air, by the open surface it has for the heat it holds (the buried still lose some: deep in a
        // pile, only that, as the pile around keeps the heat in)
        if ((!burning.has(b) || b._grid) && meta.heat > 0) {
            const surface = surfaceOf(b);
            const open = meta.depth >= 2 ? BURIED_COOLS : Math.max(BURIED_COOLS, 1 - coverAt[i] / surface);
            scaleHeat(b, 1 - Math.min(0.5, (AIR_COOLS * (mat.airCools || 1) * surface * open * DT) / heatStoreOf(b, mat)));
        }
    }

    // Fuses burn down, with sparks; at the end, the TNT goes off
    if (fuses.size > 0) {
        const boom = [];
        fuses.forEach(b => {
            const meta = b.customMeta;
            if (!alive(b)) {
                fuses.delete(b);
                return;
            }
            meta.fuse -= TICK * bodyTime(b); // (a fuse lasts longer where a hole slows time: toys/holes/time.js)
            if (Math.random() < 0.6) {
                state.particles.push({
                    x: b.position.x + (Math.random() - 0.5) * 6,
                    y: b.bounds.min.y,
                    vx: (Math.random() - 0.5) * 2,
                    vy: -1 - Math.random() * 2,
                    life: 0.6,
                    color: Math.random() < 0.5 ? '#fde047' : '#ffffff'
                });
            }
            if (meta.fuse <= 0) boom.push(b);
        });
        boom.forEach(b => {
            fuses.delete(b);
            if (explode && alive(b)) explode(b);
        });
    }
    stepSolids(all, tickNow); // (stones crack, joints on hot metal soften)
    stepSparks(all, upNow, plumeHere); // (fires throw sparks, sparks fly and land: physics/sparks.js)
    flushRemains(takeAway);
    processMaterialEvents();
    slotsLive = false; // (nothing kept from tick to tick)
}

// How strongly a fire's plume rises at (x, y), for ash (burning.js ageAsh) and sparks (physics/sparks.js), and which
// way its middle is (out.side)
function plumeHere(x, y, out = null) {
    return plumeAt(x, y, upNow, PLUME, CELL_FULL, out);
}

// ---- Rewind and Retry -------------------------------------------------------------------------------
// Heat, cooking, fires (how far burnt, how strongly and the heat inside), fuses, melting and wetness at this moment, for every body with a material (static ones too,
// so a burnt bridge can come back), and how far each cooling drop of lava has cooled. Rewind keeps one 30 times a
// second for ten seconds: each is a list of the bodies and one array of numbers, a row a body, rather than an
// array for each body (hundreds of thousands of small arrays for the garbage collector to go over, in a big heap).
// What a row holds is declared in js/matter/state.js (the material group: its numbers, then whether it burns and
// how shrunk it is, which this module keeps itself); the lava and ash groups are the drops' own list.
let snapRows = new Float64Array(0); // (materialSnapshot's scratch rows)
export function materialSnapshot() {
    const group = rewindGroup('material');
    const lavaGroup = rewindGroup('lava');
    const ashGroup = rewindGroup('ash');
    const row = group.size + 2; // (+ burning, shrunk)
    const all = bodiesAndDrops();
    let n = 0;
    let drops = 0;
    for (let i = 0; i < all.length; i++) {
        const meta = all[i].customMeta;
        if (!meta) continue;
        if ((meta.lavaCool > 0 && meta.fluidKind === 'lava') || meta.fluidKind === 'ash') drops++;
        if (meta.material) n++;
    }
    const bodies = new Array(n);
    // (whether a body is not burning and not shrunk)
    const free = new Uint8Array(n);
    // (ash too, by how long it has left: NaN for painted ash, which doesn't fade)
    const dropRow = Math.max(lavaGroup.size, ashGroup.size);
    const lava = new Array(drops);
    const left = new Float64Array(drops * dropRow);
    for (let i = 0, k = 0, d = 0; i < all.length; i++) {
        const b = all[i];
        const meta = b.customMeta;
        if (!meta) continue;
        if (meta.lavaCool > 0 && meta.fluidKind === 'lava') {
            lava[d] = b;
            lavaGroup.keep(meta, left, dropRow * d++);
        }
        if (meta.fluidKind === 'ash') {
            lava[d] = b;
            ashGroup.keep(meta, left, dropRow * d++);
        }
        if (!meta.material) continue;
        free[k] = (meta.shrunk || 1) === 1 && !burning.has(b) ? 1 : 0;
        bodies[k++] = b;
    }
    // Only the rows that hold something are kept (rowOf: a body's row, or -1). A row that puts back what blank()
    // writes, not burning and not shrunk, is left out: in a big scene most bodies are cold, and the history held them
    // all (stage 5 of docs/material-framework.md). The rows are written where they are kept, in a scratch array reused
    // from snapshot to snapshot, and the kept part copied once.
    if (snapRows.length < n * row) snapRows = new Float64Array(n * row * 1.25 + row);
    const rowOf = new Int32Array(n);
    const kept = group.keepSome(bodies, snapRows, row, rowOf, free);
    for (let k = 0; k < n; k++) {
        if (rowOf[k] < 0) continue;
        const o = rowOf[k] * row + group.size;
        const b = bodies[k];
        snapRows[o] = burning.has(b) ? 1 : 0;
        snapRows[o + 1] = b.customMeta.shrunk || 1;
    }
    // (and how many joints fire has let go: those since come back; molten glass's heat, and how far sand and
    // glass have melted)
    return {
        bodies, rowOf, values: snapRows.slice(0, kept * row), row, lava, left, dropRow,
        letGo: letGoMark(), ropes: ropeFireSnapshot(), glass: glassSnapshot(all), fuel: fuel ? fuel.snapshot() : null, grids: gridSnapshot()
    };
}

export function restoreMaterialSnapshot(snap) {
    const group = rewindGroup('material');
    const lavaGroup = rewindGroup('lava');
    const ashGroup = rewindGroup('ash');
    clearSparks();
    clearSolids();
    burning.clear();
    fuses.clear();
    melting.clear();
    const all = bodiesAndDrops();
    const inWorld = new Set(all);
    // Lava is as far cooled as it was then: a drop that has hardened since is molten again
    for (let i = 0; i < all.length; i++) {
        const meta = all[i].customMeta;
        if (meta && meta.fluidKind === 'lava') {
            lavaGroup.blank(meta);
            lavaGroup.clear(meta);
        }
    }
    snap.lava.forEach((b, d) => {
        const meta = b.customMeta;
        if (meta.fluidKind === 'ash') {
            ashGroup.putBack(meta, snap.left, snap.dropRow * d);
            ashGroup.restart(meta);
        } else lavaGroup.putBack(meta, snap.left, snap.dropRow * d);
    });
    if (snap.letGo !== undefined) restoreLetGo(snap.letGo);
    restoreRopeFire(snap.ropes); // (after the ropes fire parted since are back)
    const revive = [];
    const v = snap.values;
    const comeBack = reviver();
    snap.bodies.forEach((b, k) => {
        const o = snap.rowOf[k] < 0 ? -1 : snap.rowOf[k] * snap.row;
        const meta = b.customMeta;
        if (!inWorld.has(b)) {
            // A static body burnt or melted since then comes back (rewind brings back moving ones itself)
            if (!b.isStatic || !meta.consumed) return;
            comeBack(meta); // (whole again, if it was acid that ate it)
            revive.push(b);
        }
        const isBurning = o >= 0 && v[o + group.size] > 0;
        if (o >= 0) group.putBack(meta, v, o);
        else group.blank(meta); // (a blank row, left out: materialSnapshot)
        meta.burning = isBurning;
        // As big as it was then (burning.js shrinks what burns)
        const shrunk = o >= 0 ? v[o + group.size + 1] : 1;
        const now = meta.shrunk || 1;
        if (Math.abs(now - shrunk) > 1e-6) {
            scaleBody(b, shrunk / now);
            meta.shrunk = shrunk;
        }
        if (isBurning) burning.add(b);
        if (meta.fuse > 0) fuses.add(b);
        if (meta.iceMelt > 0) melting.add(b);
    });
    if (revive.length > 0) worldAdd(revive);
    restoreLetGoLate(); // (a rope fire let go that is tied to one of them: burning.js)
    // Heat as it lay in their cells then (grid.js); the rest are even
    for (let i = 0; i < all.length; i++) if (all[i].customMeta) all[i].customMeta.hottest = all[i].customMeta.heat || 0;
    restoreGridSnapshot(snap.grids);
    if (snap.glass) restoreGlassSnapshot(snap.glass, all);
    if (fuel) fuel.restore(snap.fuel, bodiesAndDrops());
}

// Everything cold again and nothing burning (a level's Retry, a cleared canvas)
export function resetMaterialState(bodies) {
    resetGrids();
    clearSparks();
    clearSolids();
    burning.clear();
    fuses.clear();
    melting.clear();
    state.pendingShatter.clear();
    state.pendingPop.clear();
    clearGas();
    resetAcid();
    if (electric !== null) electric.reset();
    const reset = retryOf('material'); // (what it sets: js/matter/state.js)
    bodies.forEach(b => {
        const meta = b.customMeta;
        if (!meta) return;
        // Its full size again (burning.js shrinks what burns)
        if (meta.shrunk && meta.shrunk !== 1) scaleBody(b, 1 / meta.shrunk);
        meta.shrunk = 1;
        reset(meta);
    });
    resetGlass(bodies);
    resetRopeFire(); // (the ropes fire parted come back, whole: before the list of what fire let go is forgotten)
    forgetLetGo();
    if (fuel) fuel.reset(bodies);
}

