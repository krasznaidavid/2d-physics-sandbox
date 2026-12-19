// Fuels that come in drops and grains (docs/fire-and-materials.md, stages 3 and 4): oil, tar and gunpowder, and
// rubber, which softens as it heats and melts into burning tar as it burns.
//
// A drop of fuel is a fluid drop (fluids.js FLUID_TYPES, fuel: true) that can be hot, cook, light, burn down and go
// out, as a body of a material does (materials.js), but by a smaller model of its own, cheap enough for hundreds of
// drops: its heat (1 is about 1,000 °C) comes from what it touches (contacts, through materials.js touchPair), from
// fuel burning near it (a grid of the drops, here) and from fires across a gap and up their plumes (the fire cells
// heat.js gathered); above its lighting point it cooks, and lights once it has cooked its share. Burning, it is part
// of the fire model: materials.js gathers it into its fires, so its radiant heat and plume warm what is near, and a
// burning drop touching a body is a small flame on it (materials.js flameOn). render/fire.js draws it as a small
// flame source.
// - Oil floats on water and is slippery. It burns on top of water, the top of a slick hardest (what lies under other
//   oil gets little air). Water that lands on burning oil boils under it and throws it up and about: it spits and
//   spreads, the kitchen fire done safely. Sand smothers it. Each drop burns about half a minute, then it is used up.
// - Tar is what burning rubber melts into: black, thick and sticky (it holds lightly to what it touches and slows
//   it). It burns with sooty flames, spreads a rubber fire downward as it drips, and sets into a black lump as it
//   cools; a drop no lump took is gone a while after it has cooled.
// - Gunpowder pours like sand. It needs no air: a lit grain lights the grains near it by its hot gas, more of them
//   the more burn around it, so a trail burns along as a fuse, spitting sparks; a heap erupts (its grains are thrown
//   as they light: erupt) and goes up in a flash that heats and shoves what is beside it; and a heap packed into a
//   closed space goes off with a bang (toys/bomb.js), by how much went up at once and how closed in it was. Wet, it
//   won't light. Acid eats it grain by grain, fizzing, and strong acid heats what it eats: a grain lights after a
//   second or so in it, a chemical fuse (acidOnPowder).
// - Rubber softens from about 200 °C (it loses its bounce and grips more), and burning, it drips burning tar: a tyre
//   over a fire drips onto it, and what is left of it at the end melts into tar too. One that holds cells softens by
//   its surface and drips from under its burning cells (material grid stage 5e).
// Everything made here is marked derived (a level's Retry clears it) and wasConsumed (Rewind takes it away again).
import { playBoom, playBurst, playFxNote, playHiss } from '../audio/audio.js';
import { Body, REALISTIC_DENSITY, engine, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { FLAG, has, kindOf as kindNamed } from '../matter/registry.js';
import { FUELS as KIND_FUELS, FUEL_COOLS } from '../matter/tables.js';
import { retryOf, rewindGroup } from '../matter/state.js';
import { BUDGETS, PRODUCTS } from '../matter/products.js';
import { blast } from '../toys/bomb.js';
import { burstSparks, consumeBodies } from '../toys/common.js';
import { acidOnGrain } from './acid.js';
import { bodyTime, wakeBody } from './body-utils.js';
import { leaveAsh, setCinderMaker, setMelter } from './burning.js';
import { centroidOf } from './fracture.js';
import { checkMixFunctions } from './fluids.js';
import { addDrops, createDrop, dragDrop, pushDrop, setDropVelocity } from './drops/index.js';
import { addDrag, addForce } from './forces.js';
import { burnsInCells, burningCellsAlong, fuelLeftPx, surfaceHeat } from './grid.js';
import { DT, boxGap, lastFireCells, upward } from './heat.js';
import { MATERIALS, checkPairFunctions, flameOn, heatBody, setFuelHooks } from './materials.js';
import { bandHitsAny } from './queries.js';
import { physicsRandom } from './random.js';

// How each fuel burns. Heats are temperatures (1 is about 1,000 °C):
//   ignite: its lighting point            cook: heat x seconds above it a drop gathers before it lights
//   burnTime: seconds a drop (of the brush's size at 14) burns in the open; a bigger drop longer, by its area (a grain
//   of gunpowder by its size: it burns in from its surface)
//   burnHeat: how hot it burns            spread: share of the way to a burning drop's heat a drop beside it goes a
//   second                                takes: how much of a fire's radiant heat it takes up (dark things most)
//   airless: it burns as hard buried as in the open (it brings its own air)
//   flames: how big it burns for its area (fireSize: its radiant heat, and how much flame is drawn)
//   smothers: grains of sand (or ash, half as good) on a burning drop that put it out (two beside or under it count
//   as one; 0: they don't). Oil soaks into sand: one grain touching it puts it out (touch).
//   sparks: a spark hotter than its lighting point that lands on a drop of it lights it (licence for oil, whose
//   fire point is about that of paper: so a slick catches from a fire's embers)
const FUELS = KIND_FUELS; // (each fuel's burns: js/matter/drops.js)
const DROP_AREA = Math.PI * 4.2 * 4.2; // px²: a drop of the brush's size at 14, the size burnTime is given for
const GRAIN_R = 14 * 0.26; // px: a grain of gunpowder the brush pours at its size 14 (fluids.js), what grain burnTime is for

const SMOULDER = 0.3; // a burning drop with fuel lying on it (against gravity) burns this strongly: the top of a pool burns
const ZERO_G_AIR = 0.35; // with no gravity no fresh air comes in (as materials.js)
const AIR_EASES = 0.15; // share of the way to its new strength a burning drop goes each tick
const SLOW_BURN = 0.5; // a smouldering drop burns this fast next to an open one (0.5 + 0.5 x strength)
const SMOULDER_HEAT = 0.6; // and is this share as hot
const COOK_FADES = 0.5; // share of its cooking a drop below its lighting point forgets a second
const COOLS = FUEL_COOLS; // share of its heat an unlit drop loses to the air a second (each fuel's unlitCools: tar stays
// runny a while)
const TOUCH_TAKES = 0.35; // share of the way to the heat of what it touches a drop goes each tick (it is small)
const RADIANT = 1.5; // a second: how fast a drop goes to the heat a fire across a gap or below it brings it to...
const RADIANT_SHARE = 1; // ...which is this share of the fire's heat right next to it, less further off
const PLUME_SHARE = 0.9; // and in the plume above it
const FIRE_REACH = 1.2; // (materials.js: a fire's radiant heat reaches 1.2 x the square root of its burning area,
const PLUME = 3; // its plume 3 x that,
const HOT_REACH = 20; // and no less than 20 px)
const CELL_FULL = 800; // px² burning in a 40 px cell gives all its heat (materials.js)
const UNDER_FIRE = 0.3; // what lies under a fire gets this share of its heat: flames rise (materials.js FLAME_DOWN)
const RADIANT_EVERY = 3; // ticks: as materials.js, right after its radiant pass has gathered the fires
const NEAR = 4; // px: drops closer than this (edge to edge) pass a flame on
const WET = 0.15; // a drop wetter than this (0 dry, 1 soaked: powder in water, oil in sand) won't light, and goes out
const SEALS = 0.04; // oil under oil soaked with sand is soaked as well, less this: sand on a pool shuts its air off
const DRIES = 0.0008; // wetness lost per tick in the air (soaked powder is dry again in about 40 s)
const DRIES_HEAT = 0.01; // and per tick for each unit of heat

// Gunpowder's gas. A grain cooks by POWDER_GAS a second for each burning grain beside it (1 touching, 0 at GAS_GAP
// radii apart, GAS_MOST at most), and by CLIMB more for one just under it (hot gas rises: fire runs up the side of a
// heap at once), so a lit trail burns along a grain at a time, at about 30 px a second at any size of the brush (a
// bigger grain takes as much longer to heat through as it is bigger), and stops at a gap of half a grain. Only the gas
// lights powder: a fire's glow (radiantOnDrops) doesn't reach it from burning powder. And it counts the grains
// burning around it, within CROWD_R x its radius: past CROWD_FROM it cooks by RUSH x the square of the excess a
// second, so once a heap is alight the fire rushes through the rest of it at once. (A trail as the brush pours it,
// even slowly, 4 or 5 grains deep, has up to about 20; a heap of 40 grains piled 7 deep, 25 to 30, once lit.)
const GAS_GAP = 1.65; // radii of the burning grain (6 px at GRAIN_R)
const POWDER_GAS = 0.18;
const GAS_MOST = 1.5; // (a grain packed in among others counts no more than this: the trail the brush pours is too)
const CLIMB = 4; // and a grain just above a burning one (within CLIMB_COS of straight up) cooks by this many more: the
const CLIMB_COS = Math.cos(0.6); // hot gas rises through it, so fire runs up a heap at once, and through a trail's depth
const CROWD_R = 12;
const CROWD_FROM = 24;
const RUSH = 1;
const SPARKS_PER_TICK = 0.35; // sparks a burning grain throws, on average, a tick

// A heap going up throws its grains. A grain lit in the rush (more than CROWD_FROM grains burning around it) is
// thrown up and out from the middle of its burst as it lights, the harder the bigger the rush, so a lit heap erupts
// in a fountain of burning grains that light what they land on. A trail never rushes: it burns along where it lies.
const ERUPT_UP = 1.5; // px a step up, for a rush just past CROWD_FROM...
const ERUPT_MORE = 5.5; // ...and up to this much more by how big the rush is (ERUPT_FULL), and a random share of it
const ERUPT_OUT = 2.5; // px a step outward from the burst's middle, at most
const ERUPT_FULL = 24; // grains past CROWD_FROM that make a full rush

// Acid on gunpowder: the saltpetre dissolves, fizzing (acid.js acidOnGrain), and strong acid heats the grain as it
// eats it, so a grain that lies in it lights in about a second and the powder around goes up from it: a chemical fuse.
// Acid thinned by water only eats it.
const ACID_EATS = 0.4; // share of a grain a drop of acid on it eats a second (a grain lasts 2.5 s under one)
const ACID_WARMS = 0.45; // heat a second a grain gains for each drop of strong acid on it (it cools at 0.6 of its
// heat a second, so under one drop it nears 0.75, and passes its lighting point in under a second)
const ACID_MOST = 3; // drops of acid on a grain that count

// A burst of powder: grains that light near each other close together in time. It ends once no grain has joined
// it for BURST_QUIET ticks (or BURST_LONGEST after it began); then, if enough went up at once, it flashes, and if
// it was closed in, it bangs.
const BURST_REACH = 60; // px from the burst's middle a grain lights to join it
const BURST_QUIET = 5; // ticks
const BURST_LONGEST = 30; // ticks (a second)
const FLASH_GRAINS = 20; // grains that make a flash: a whoosh, a burst of light, a pulse of heat around
const FLASH_HEAT = 0.02; // heat a grain's flash gives what is beside it (by its own heat store: heatBody)...
const FLASH_REACH = 30; // ...within this many px of the burst, plus 3 px for each grain
const WHOOMPH = 5; // px a step the flash's gas pushes a light thing beside it (less further off, and a heavy one
// less), for WHOOMPH_FULL grains or more; up and away from the burst
const WHOOMPH_FULL = 200;
const BANG_GRAINS = 12; // grains that, closed in, make a bang
const RUSH_GRAINS = 10; // a flash or a bang needs this many grains of the burst to have lit within...
const RUSH_TICKS = 6; // ...this many ticks (a trail lights a grain or so in that time: it fizzes)
const RAYS = 16; // looks out from a burst's middle to see how closed in it is
const RAY_ROOM = 26; // px past the burst's own size a look has to reach to get out
const CLOSED = 0.75; // the share of looks that must be blocked for a bang (a heap on the floor: about 0.45)
const BANG_POWER = 1.1; // power of the bang of a box packed full (BANG_FULL grains or more), shut all round
const BANG_FULL = 150;

// Oil and water: a drop of water landing on burning (or hot) oil sinks under it, boils at once and throws it up
const SPIT_HOT = 0.2; // oil hotter than this spits...
const SPIT_FALL = 1.5; // ...when water falls on it at least this fast (px a step): the pond it floats on doesn't
const SPIT_UP = 3; // px a step it is thrown up, and up to as much again...
const SPIT_SIDE = 5; // ...and up to half this to either side
const SPIT_NEAR = 14; // px: burning oil this near the drop that spat is thrown too, half as hard
const FLARE = 30; // ticks a spat drop burns at full strength, flaring up

// Tar: sticky and thick
const STICK = 1.4; // a drop of tar is pulled to what it touches with this many times its weight (every second step:
// about 0.7 of it on average): it holds on lightly, and drips slowly off the underside of things
const TAR_HOLD = 0.6; // the share of its speed a drop of tar touching something keeps each tick: it creeps
const TAR_DRAG = 0.4; // and what it touches loses this share of its speed for each of its own mass of tar touching
// it, a tick (never more than a tenth for one drop): a thing in a puddle of tar slows and stops
const TAR_R = 3.4; // px: a drop of tar
const TAR_AREA = Math.PI * TAR_R * TAR_R;
const TAR = PRODUCTS.tar; // what a burning heap of rubber drips
const TAR_CAP = BUDGETS.tar; // drops of tar in the world at most: a burning heap of rubber drips no more past it
const TAR_SHARE = 0.35; // of the rubber a fire burns away, this share drips off as tar (the rest goes up as smoke)
const TAR_SMALL = 400; // px²: a piece of rubber smaller than this drips less, by its size (a heap's small bits drip a little)
const TAR_REST = 0.5; // of what is left of rubber when its fire is done, this share melts into tar
const TAR_REST_MOST = 14; // drops, at most
const TAR_BURNS = 0.6; // a fresh drip burns between this and twice this share of tar's burnTime
const SET_HEAT = 0.06; // tar cooler than this (about 60 °C) is set...
const SET_STILL = 0.5; // ...when it lies still (px a step)...
const SET_EVERY = 15; // ...and every so many ticks, set drops that touch are made into a black lump
const SET_LEAST = 3; // drops at least (fewer stay as they are)
const SET_STIFF = 6; // s: tar that has been cool this long sets even while it is being moved about (in a burning heap)
const TAR_GOES = 20; // s: a drop cool (or spent and tossed about) this long that no lump took goes: a smear
const LUMP_MOST = 24; // drops in one lump at most
const LUMP_CAP = BUDGETS.lumps; // lumps of tar in the world at most
const LUMP_COLOR = '#18181b';
const LUMP_DENSITY = 1.1;

// Rubber softens from SOFT_FROM to SOFT_TO: its bounce goes down to SOFT_BOUNCE, its grip up by SOFT_GRIP
const SOFT_FROM = 0.15;
const SOFT_TO = 0.35;
const SOFT_BOUNCE = 0.15;
const SOFT_GRIP = 0.5;
const SOFT_STEP = 0.05; // it is changed when it has softened (or hardened) this much more

// ---- State -----------------------------------------------------------------------------------------------
const lit = new Set(); // the burning drops, as of the last tick (materials.js gathers them into its fires)
const rubber = []; // the bodies of rubber in the world this tick
const drops = []; // the drops of fuel in the world this tick, and by their place in it:
let gasAt = new Float64Array(512); // the gunpowder burning beside it (weighted count)
let crowdAt = new Float64Array(512); // and around it (count)
let climbAt = new Float64Array(512); // and below it (weight of the nearest)
let gainAt = new Float64Array(512); // the heat burning drops beside it bring it to this tick
let radAt = new Float64Array(512); // the heat fires across a gap or below it bring it to (kept between radiant passes)
let coverAt = new Uint8Array(512); // fuel lies on it
const fresh = []; // drops made this tick, put in the world at its end
const spits = []; // [water, oil] that met this tick
let bursts = []; // powder bursts going on
let up = null; // which way is up, as of the last tick (heat.js upward)
let tarNow = 0; // drops of tar in the world (counted each tick, plus those made since)
let lumpsNow = 0;
let powderLit = 0; // grains of powder burning
let sanded = 0; // drops of oil soaked with sand
let cindersNow = 0; // cinders in the world (counted each tick, plus those made since)

const kindOf = meta => FUELS[meta.fluidKind];

// ---- The grid of drops -------------------------------------------------------------------------------------
const CELL = 16; // px
const grid = new Map();
const keyOf = (cx, cy) => (cx + 4096) * 8192 + (cy + 4096);

function fileDrops() {
    grid.clear();
    for (let i = 0; i < drops.length; i++) {
        const p = drops[i].position;
        const k = keyOf(Math.floor(p.x / CELL), Math.floor(p.y / CELL));
        const cell = grid.get(k);
        if (cell) cell.push(i);
        else grid.set(k, [i]);
    }
}

// fn(j) for each drop whose middle lies in the box x0..x1, y0..y1 (give or take a cell)
function eachDropNear(x0, y0, x1, y1, fn) {
    const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
    const cy0 = Math.floor(y0 / CELL), cy1 = Math.floor(y1 / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
            const cell = grid.get(keyOf(cx, cy));
            if (!cell) continue;
            for (let n = 0; n < cell.length; n++) fn(cell[n]);
        }
    }
}

function growScratch(n) {
    if (gasAt.length >= n) return;
    const keep = radAt;
    gasAt = new Float64Array(n * 2);
    crowdAt = new Float64Array(n * 2);
    climbAt = new Float64Array(n * 2);
    gainAt = new Float64Array(n * 2);
    radAt = new Float64Array(n * 2);
    radAt.set(keep.subarray(0, Math.min(keep.length, n)));
    coverAt = new Uint8Array(n * 2);
}

// ---- Touching ---------------------------------------------------------------------------------------------
// The pair rules for a drop of fuel and what it touches (js/matter/pairs.js TOUCH_RULES; materials.js touchPair
// calls them, the drop first). Two drops of fuel pass fire on through the grid, not here.
const RULES = {
    // Lava heats it as a flame would (stepDrop)
    fuelOnLava: (d, lava, contact, n) => warm(d.customMeta, n.heat, n.strength),
    acidOnPowder: (grain, acid) => acidOnPowder(acid, grain, grain.customMeta),
    powderSoaks(grain) {
        grain.customMeta.wet = 1; // it soaks the water up
    },
    oilSpits(d, water) {
        // Water under oil is a pond it floats on; water landing on hot oil boils and throws it
        const dm = d.customMeta;
        if ((dm.burning || (dm.heat || 0) > SPIT_HOT) && above(water, d) && falling(water) > SPIT_FALL) spits.push(water, d);
    },
    fuelDoused(d) {
        const dm = d.customMeta;
        if (dm.burning) dm.doused = true; // tar: water puts it out, for a while
        else if ((dm.heat || 0) > 0.1) dm.heat *= 0.8;
    },
    // Oil soaks into sand, which puts it out and keeps it from lighting until it has dried off (wet)
    oilSoaksIntoSand(d) {
        const dm = d.customMeta;
        dm.wet = 1;
        if (dm.burning) dm.smother = 1;
    },
    // On burning tar a grain lying on it smothers it; one beside or under it, half as well (ash half as well again)
    fuelSmothered(d, grain, contact, n) {
        const dm = d.customMeta;
        if (dm.burning) dm.smother = (dm.smother || 0) + (above(grain, d) ? 1 : 0.5) * n.weight;
    },
    // Tar sticks to what it touches; a burning drop flames a body, and a burning or hotter body warms the drop
    fuelSticks(d, o, contact) {
        if (has(d.customMeta.fluidKind, FLAG.sticky)) stick(d, o, contact);
    },
    fuelOnBody(d, o, contact, n) {
        const dm = d.customMeta;
        const om = o.customMeta;
        if (has(dm.fluidKind, FLAG.sticky)) stick(d, o, contact);
        if (dm.burning) flameOn(o, d, dm.heat || 0, dm.fireStrength || 0, n.wets);
        if (om.burning) warm(dm, om.heat || 0, om.fireStrength || 0);
        else if ((om.heat || 0) > (dm.heat || 0)) warm(dm, om.heat, 0);
    }
};

// A drop of acid lies on a grain of powder this tick: it eats some of it, and strong acid heats it (stepDrop)
function acidOnPowder(acid, grain, gm) {
    const am = acid.customMeta;
    if (am.consumed || gm.burning || (gm.acidOn || 0) >= ACID_MOST) return;
    const strength = am.strength || 1;
    const share = ACID_EATS * strength * DT;
    gm.acidOn = (gm.acidOn || 0) + 1;
    if (strength >= 1) gm.acidHot = (gm.acidHot || 0) + 1;
    gm.acidEaten = (gm.acidEaten || 0) + share;
    acidOnGrain(acid, grain, share);
}

// The hottest thing touching it this tick, and the strongest flame
function warm(meta, heat, flame) {
    if (heat > (meta.hot || 0)) meta.hot = heat;
    if (flame > (meta.flame || 0)) meta.flame = flame;
}

// Does a lie above b, against gravity (its middle more than 1 px higher)?
function above(a, b) {
    const u = up || upward();
    if (!u) return false;
    const d = u.vertical ? a.position.y - b.position.y : a.position.x - b.position.x;
    return d * u.up > 1;
}

// How fast b moves the way gravity pulls (px a step)
function falling(b) {
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    return gl > 0 ? (b.velocity.x * g.x + b.velocity.y * g.y) / gl : 0;
}

// A drop of tar holds lightly to what it touches and slows it: each is pulled towards the other, and both are
// slowed. (The materials step runs every second step, so a pull acts in every second step.)
function stick(d, o, contact) {
    if (o.isSensor) return;
    const p = contact.point;
    let nx = (p ? p.x : o.position.x) - d.position.x;
    let ny = (p ? p.y : o.position.y) - d.position.y;
    const len = Math.hypot(nx, ny);
    if (len < 1e-6) return;
    nx /= len;
    ny /= len;
    const g = engine.gravity;
    const pull = d.mass * Math.hypot(g.x, g.y) * g.scale * STICK;
    pushDrop(d, nx * pull, ny * pull);
    dragDrop(d, TAR_HOLD);
    if (o.isStatic) return;
    addForce(o, -nx * pull, -ny * pull);
    addDrag(o, 1 - Math.min(0.1, (TAR_DRAG * d.mass) / o.mass));
}

// ---- A blast nearby (toys/bomb.js through materials.js blastHits) ------------------------------------------
function blastOn(d, falloff, heat) {
    if (heat > 0) heatBody(d, heat * falloff * 2);
}

// ---- A spark landing on a drop (physics/sparks.js through materials.js sparkOnDrop) -----------------------------
// A grain of powder or a drop of oil is no bigger than a spark: it takes the spark's heat, and lights next tick if
// that is past its lighting point. Tar is thick and cold: a spark only warms it. Returns true when it will light.
function sparkOn(d, heat) {
    const m = d.customMeta;
    const fuel = kindOf(m);
    if (!fuel || m.burning || m.burntOut || m.wet > WET) return false;
    if (heat > (m.heat || 0)) m.heat = fuel.sparks ? heat : (m.heat || 0) + (heat - (m.heat || 0)) * TOUCH_TAKES;
    if (!fuel.sparks || heat <= fuel.ignite) return false;
    m.cook = Math.max(m.cook || 0, 2 * fuel.cook); // (twice its share: it lights however much it cools by then)
    return true;
}

// ---- The step (materials.js, once a tick, after its radiant pass) -------------------------------------------
function step(all, tick, upNow) {
    up = upNow;
    drops.length = 0;
    tarNow = 0;
    cindersNow = 0;
    lumpsNow = 0;
    sanded = 0;
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const meta = b.customMeta;
        if (!meta || meta.consumed) continue;
        if (meta.fuel) {
            drops.push(b);
            if (meta.fluidKind === TAR) tarNow++;
            else if (meta.fluidKind === CINDER) cindersNow++;
            else if (meta.fluidKind === 'oil' && meta.wet > WET) sanded++;
        } else if (has(meta.material, FLAG.dripsTar)) rubber.push(b);
        else if (meta.remains === PRODUCTS.lump) lumpsNow++;
    }
    // (once all the tar is counted: TAR_CAP)
    for (const b of rubber) {
        soften(b, b.customMeta);
        if (b.customMeta.burning) drip(b, b.customMeta);
    }
    rubber.length = 0;
    if (drops.length === 0) {
        lit.clear();
        spits.length = 0;
        bursts = [];
        flushFresh();
        return;
    }
    growScratch(drops.length);
    const n = drops.length;
    gasAt.fill(0, 0, n);
    crowdAt.fill(0, 0, n);
    climbAt.fill(0, 0, n);
    gainAt.fill(0, 0, n);
    coverAt.fill(0, 0, n);
    fileDrops();
    spreadFromBurning(n);
    if (tick % RADIANT_EVERY === 0) radiantOnDrops(n);
    doSpits();
    powderLit = 0;
    for (let i = 0; i < n; i++) stepDrop(drops[i], i, tick);
    endBursts(tick);
    if (tick % SET_EVERY === 0) setTar(n);
    lit.clear();
    for (let i = 0; i < n; i++) if (drops[i].customMeta.burning && !drops[i].customMeta.consumed) lit.add(drops[i]);
    if (powderLit > 0) {
        playHiss();
        // (and crackles, the more the more of it burns: drawn only, so Math.random)
        if (Math.random() < Math.min(0.6, 0.15 + powderLit * 0.02)) playBurst('pop');
    }
    flushFresh();
}

function flushFresh() {
    if (fresh.length === 0) return;
    addDrops(fresh.slice());
    fresh.length = 0;
}

// Burning drops warm the drops beside them, gunpowder's gas reaches further, and fuel lying on a burning drop
// smothers it a little (coverAt). Oil soaked with sand soaks the oil under it (SEALS).
function spreadFromBurning(n) {
    const u = up;
    const upX = u ? (u.vertical ? 0 : u.up) : 0;
    const upY = u ? (u.vertical ? u.up : 0) : 0;
    for (let i = 0; i < n; i++) {
        const b = drops[i];
        const meta = b.customMeta;
        const x = b.position.x;
        const y = b.position.y;
        const r = b.circleRadius;
        // Fuel lying on it, against gravity
        const seal = sanded > 0 && meta.fluidKind === 'oil';
        if ((meta.burning || seal) && u) {
            const ux = upX;
            const uy = upY;
            eachDropNear(x - 2 * r, y - 2 * r, x + 2 * r, y + 2 * r, j => {
                if (j === i) return;
                const o = drops[j];
                const along = (o.position.x - x) * ux + (o.position.y - y) * uy;
                const across = Math.abs((o.position.x - x) * uy - (o.position.y - y) * ux);
                // (Particle oil lets sand sink through it to the bottom: there oil soaked with sand soaks the oil over
                // it as well, so sand poured in still smothers the pool. A body drop of oil holds sand up, on top.)
                const reach = b.isParticle ? Math.abs(along) : along;
                if (!(reach > 0.5 * r && reach < 2.4 * r && across < r)) return;
                if (along > 0) coverAt[i] = 1;
                const om = o.customMeta;
                if (seal && om.fluidKind === 'oil' && om.wet - SEALS > WET && om.wet - SEALS > (meta.wet || 0)) meta.wet = om.wet - SEALS;
            });
        }
        if (!meta.burning) continue;
        const powder = meta.fluidKind === 'powder';
        const crowd = CROWD_R * r;
        const gasGap = GAS_GAP * r;
        const reach = powder ? Math.max(2 * r + gasGap, crowd) : r + 8 + NEAR;
        const heat = meta.heat || 0;
        eachDropNear(x - reach, y - reach, x + reach, y + reach, j => {
            if (j === i) return;
            const o = drops[j];
            const om = o.customMeta;
            if (om.burning) return;
            const d = Math.hypot(o.position.x - x, o.position.y - y);
            if (powder && om.fluidKind === 'powder') {
                const gap = d - r - o.circleRadius;
                if (gap < gasGap) {
                    const w = 1 - Math.max(0, gap) / gasGap;
                    gasAt[j] += w;
                    // (the hot gas rises: a grain above it, against gravity, is lit faster)
                    if (u && d > 0 && ((o.position.x - x) * upX + (o.position.y - y) * upY) / d > CLIMB_COS && w > climbAt[j]) climbAt[j] = w;
                }
                if (d < crowd) crowdAt[j]++;
                return;
            }
            if (d > r + o.circleRadius + NEAR) return;
            if (heat > gainAt[j]) gainAt[j] = heat;
        });
    }
}

// Fires across a gap and up their plumes (the fire cells materials.js gathered, burning drops among them).
// Gunpowder lights gunpowder by its gas (spreadFromBurning), not by its glow: a grain is warmed only by the rest of
// the fire in a cell (else a trail's own fizzing would light the grains ahead of it, the more the bigger they are).
function radiantOnDrops(n) {
    radAt.fill(0, 0, n);
    const cells = lastFireCells();
    for (const c of cells) {
        if (!(c.size > 0)) continue;
        let own = 0, ownWeight = 0, ownHeat = 0, weight = 0;
        for (const d of c.bodies) {
            const m = d.customMeta;
            const w = Math.max(1, m.fireSize || 0); // (as heat.js gatherFires weighs the cell's heat)
            weight += w;
            if (m.fluidKind !== 'powder') continue;
            own += m.fireSize || 0;
            ownWeight += w;
            ownHeat += (m.heat || 0) * w;
        }
        if (own === 0) {
            radiantFrom(c, c.size, c.heat, c.fire, 0);
            continue;
        }
        radiantFrom(c, c.size, c.heat, c.fire, 1);
        const rest = c.size - own;
        if (rest > 0 && weight > ownWeight) radiantFrom(c, rest, (c.heatSum - ownHeat) / (weight - ownWeight), (c.fire * rest) / c.size, 2);
    }
}

// A fire cell's heat (size px² burning, as hot as heat, in a fire of fire px²) on the drops near it: all (only 0),
// those not gunpowder (1) or only gunpowder (2)
function radiantFrom(c, size, heat, fire, only) {
    const u = up;
    const reach = Math.max(HOT_REACH, FIRE_REACH * Math.sqrt(fire));
    const rise = u ? PLUME * Math.sqrt(fire) : 0;
    const share = Math.min(1, size / CELL_FULL);
    let x0 = c.x0 - reach, y0 = c.y0 - reach, x1 = c.x1 + reach, y1 = c.y1 + reach;
    if (u && u.vertical) {
        if (u.up < 0) y0 = Math.min(y0, c.y0 - rise);
        else y1 = Math.max(y1, c.y1 + rise);
    } else if (u) {
        if (u.up < 0) x0 = Math.min(x0, c.x0 - rise);
        else x1 = Math.max(x1, c.x1 + rise);
    }
    eachDropNear(x0, y0, x1, y1, j => {
        const b = drops[j];
        const meta = b.customMeta;
        if (meta.burning) return;
        if (only && (meta.fluidKind === 'powder') !== (only === 2)) return;
        const bb = b.bounds;
        const gap = boxGap(c.x0, c.y0, c.x1, c.y1, bb);
        let k = gap < reach ? 1 - (gap / reach) * (gap / reach) : 0;
        let plume = 0;
        if (rise > 0) {
            const across = u.vertical ? bb.max.x >= c.x0 && bb.min.x <= c.x1 : bb.max.y >= c.y0 && bb.min.y <= c.y1;
            const along = u.vertical
                ? (u.up < 0 ? c.y0 - bb.max.y : bb.min.y - c.y1)
                : (u.up < 0 ? c.x0 - bb.max.x : bb.min.x - c.x1);
            if (across && along > -HOT_REACH && along < rise) plume = 1 - Math.max(0, along) / rise;
            const beneath = u.vertical ? (u.up < 0 ? bb.min.y - c.y1 : c.y0 - bb.max.y) : (u.up < 0 ? bb.min.x - c.x1 : c.x0 - bb.max.x);
            if (beneath > 0) k *= UNDER_FIRE;
        }
        const to = heat * share * Math.max(k * RADIANT_SHARE, plume * PLUME_SHARE) * kindOf(meta).takes;
        if (to > radAt[j]) radAt[j] = to;
    });
}

// One drop, one tick: it warms or cools, cooks and lights, or burns down and goes out
function stepDrop(b, i, tick) {
    const meta = b.customMeta;
    const fuel = kindOf(meta);
    if (!fuel) return;
    if (meta.burning) {
        burnDrop(b, meta, fuel, i);
    } else {
        if (meta.acidEaten >= 1) {
            // Eaten away by acid
            consumeBodies([b], true);
            if (physicsRandom() < 0.3) playHiss();
            return;
        }
        let heat = meta.heat || 0;
        if (meta.acidHot > 0) heat += ACID_WARMS * meta.acidHot * DT * bodyTime(b);
        // Towards what touches it, what burns beside it and the fires near it; then out to the air
        if (meta.hot > heat) heat += (meta.hot - heat) * TOUCH_TAKES;
        if (gainAt[i] > heat) heat += (gainAt[i] - heat) * Math.min(1, fuel.spread * DT);
        if (radAt[i] > heat) heat += (radAt[i] - heat) * Math.min(1, RADIANT * DT);
        heat -= heat * (COOLS[meta.fluidKind] || 0.5) * DT;
        if (meta.wet > 0) {
            const boiled = Math.min(meta.wet, heat * DRIES_HEAT);
            heat = Math.max(0, heat - boiled * 4);
            meta.wet = Math.max(0, meta.wet - boiled - DRIES);
        }
        meta.heat = heat < 0.001 ? 0 : heat;
        const soaked = meta.wet > WET;
        const time = DT * bodyTime(b);
        let cook = meta.cook || 0;
        if (!soaked && !meta.burntOut) {
            if (heat > fuel.ignite) {
                // A drop buried in a pool gets little air and cooks slowly, unless a flame touches it
                const air = fuel.airless || !coverAt[i] ? 1 : Math.max(SMOULDER, meta.flame || 0);
                cook += (heat - fuel.ignite) * time * air;
            } else if (cook > 0) cook = Math.max(0, cook - COOK_FADES * fuel.cook * time);
            if (gasAt[i] > 0) cook += POWDER_GAS * (Math.min(GAS_MOST, gasAt[i]) + CLIMB * climbAt[i]) * (GRAIN_R / b.circleRadius) * time;
            if (crowdAt[i] > CROWD_FROM) cook += RUSH * (crowdAt[i] - CROWD_FROM) ** 2 * time;
        }
        meta.cook = cook;
        if (cook >= fuel.cook) lightDrop(b, meta, fuel, tick, crowdAt[i]);
        if (meta.fluidKind === 'tar' && !meta.burning) coolTar(b, meta, heat, time);
    }
    meta.hot = 0;
    meta.flame = 0;
    meta.smother = 0;
    meta.doused = false;
    meta.acidOn = 0;
    meta.acidHot = 0;
}

// Tar not burning: cool and lying still, it is set (setTar makes set drops that touch into lumps); cool for a while
// (SET_STIFF), it is set even while it is moved about; and a drop cool for long (TAR_GOES) that no lump took goes.
// A spent drop (burnt out) that a fire keeps hot counts the time it is tossed about (in a burning heap: it chars
// away), and keeps what it had while it lies still
function coolTar(b, meta, heat, time) {
    if (heat < SET_HEAT || (meta.burntOut && b.speed >= SET_STILL)) meta.tarCool = (meta.tarCool || 0) + time;
    else if (!meta.burntOut) meta.tarCool = 0;
    const stiff = meta.tarCool >= SET_STIFF && heat < SET_HEAT;
    if (!meta.set && heat < SET_HEAT && (b.speed < SET_STILL || stiff)) meta.set = true;
    else if (meta.set && (heat >= SET_HEAT || (b.speed >= SET_STILL * 2 && !stiff))) meta.set = false;
    if (meta.tarCool >= TAR_GOES) consumeBodies([b], false);
}

// Lights a drop of fuel: it burns as long as its kind does, by its size. crowd: the grains of powder burning around
// it (a grain lit in a rush is thrown: erupt)
function lightDrop(b, meta, fuel, tick, crowd = 0) {
    meta.burning = true;
    meta.set = false;
    meta.cook = 0;
    if (!(meta.burnLeft > 0)) {
        meta.burnTotal = fuel.burnTime * (fuel.grain ? b.circleRadius / GRAIN_R : b.area / DROP_AREA);
        meta.burnLeft = meta.burnTotal;
    }
    meta.fireStrength = Math.max(meta.fireStrength || 0, 0.6);
    meta.fireSize = b.area * meta.fireStrength * (fuel.flames || 1);
    meta.heat = Math.max(meta.heat || 0, fuel.burnHeat * SMOULDER_HEAT);
    wakeBody(b);
    if (meta.fluidKind === 'powder') {
        const burst = joinBurst(b, tick);
        if (crowd > CROWD_FROM) erupt(b, burst, crowd);
    } else playFxNote('D3', 0.2, 120);
}

// A grain lit in a rush is thrown up and out of its burst (ERUPT_UP)
function erupt(b, burst, crowd) {
    const rush = Math.min(1, (crowd - CROWD_FROM) / ERUPT_FULL);
    let ox = b.position.x - burst.sx / burst.n;
    let oy = b.position.y - burst.sy / burst.n;
    const d = Math.hypot(ox, oy);
    if (d > 1) {
        ox /= d;
        oy /= d;
    } else {
        const a = physicsRandom() * Math.PI * 2;
        ox = Math.cos(a);
        oy = Math.sin(a);
    }
    const u = up;
    const ux = u ? (u.vertical ? 0 : u.up) : 0;
    const uy = u ? (u.vertical ? u.up : 0) : 0;
    const lift = u ? ERUPT_UP + ERUPT_MORE * rush * (0.4 + 0.6 * physicsRandom()) : 0;
    const out = ERUPT_OUT * (u ? 0.3 + 0.7 * rush : 1) * (0.3 + 0.7 * physicsRandom());
    setDropVelocity(b, b.velocity.x + ux * lift + ox * out, b.velocity.y + uy * lift + oy * out);
}

function burnDrop(b, meta, fuel, i) {
    if ((fuel.smothers && meta.smother >= fuel.smothers) || meta.wet > WET) {
        putOut(b, meta, 'rgba(87, 83, 78, 0.6)');
        return;
    }
    if (meta.doused) {
        putOut(b, meta, 'rgba(241, 245, 249, 0.75)');
        playHiss();
        return;
    }
    let air = fuel.airless ? 1 : coverAt[i] ? SMOULDER : 1;
    if (!up && !fuel.airless) air *= ZERO_G_AIR;
    if (meta.flare > 0) {
        meta.flare--;
        air = 1;
    }
    const strength = (meta.fireStrength || air) + (air - (meta.fireStrength || air)) * (fuel.airless ? 1 : AIR_EASES);
    meta.fireStrength = strength;
    meta.fireSize = b.area * strength * (fuel.flames || 1);
    meta.heat = fuel.burnHeat * (SMOULDER_HEAT + (1 - SMOULDER_HEAT) * strength) * (meta.flare > 0 ? 1.15 : 1);
    meta.burnLeft -= DT * bodyTime(b) * (SLOW_BURN + (1 - SLOW_BURN) * strength);
    if (meta.fluidKind === 'powder') {
        powderLit++;
        if (physicsRandom() < SPARKS_PER_TICK) sparkOff(b);
        if (b.speed > 2) sparkTrail(b);
    }
    if (meta.burnLeft > 0) return;
    // Used up. Tar leaves what it was (burntOut: it lights no more), which cools and sets.
    meta.burning = false;
    meta.fireStrength = 0;
    meta.fireSize = 0;
    if (meta.fluidKind === 'tar') {
        meta.burntOut = true;
        meta.burnLeft = 0;
        return;
    }
    if (meta.fluidKind === 'cinder') {
        cinderToAsh(b);
        return;
    }
    if (meta.fluidKind === 'oil') puffAt(b.position.x, b.position.y, 2, 'rgba(41, 37, 36, 0.55)');
    consumeBodies([b], true);
}

// A fire put out (sand or water): it stays warm, and lights again from a fire beside it
function putOut(b, meta, color) {
    if (meta.fluidKind === 'cinder') {
        puffAt(b.position.x, b.position.y, 1, color);
        cinderToAsh(b);
        return;
    }
    meta.burning = false;
    meta.fireStrength = 0;
    meta.fireSize = 0;
    meta.cook = 0;
    meta.flare = 0;
    meta.heat = Math.min(meta.heat || 0, 0.25);
    puffAt(b.position.x, b.position.y, 3, color);
}

// ---- Cinders ------------------------------------------------------------------------------------------------
const CINDER = PRODUCTS.cinder; // what charcoal crumbles into
const CINDER_CAP = BUDGETS.cinders; // cinders in the world at most: past it, what would crumble into them leaves ash (burning.js)

// A burning cinder (burning.js, through setCinderMaker): at (x, y), r px, moving at (vx, vy), at least this hot, burning
// at least `burn` s in the open. Not yet in the world: the caller puts it there. null when there are as many as there
// may be.
function makeCinder(x, y, r, vx, vy, heat, burn = 0) {
    if (cindersNow >= CINDER_CAP) return null;
    cindersNow++;
    const fuel = FUELS[CINDER];
    const d = createDrop(x, y, CINDER, r);
    const m = d.customMeta;
    m.derived = true;
    m.wasConsumed = true;
    m.burning = true;
    m.burnTotal = Math.max((fuel.burnTime * d.area) / DROP_AREA, burn) * (0.7 + 0.6 * physicsRandom());
    m.burnLeft = m.burnTotal;
    m.fireStrength = 1;
    m.fireSize = d.area * fuel.flames;
    m.heat = Math.max(heat || 0, fuel.burnHeat * SMOULDER_HEAT);
    m.flare = FLARE; // (fresh grit flares in the air it is thrown into)
    Body.setVelocity(d, { x: vx, y: vy });
    return d;
}

// A cinder burnt out or put out: a grain of ash where it was
function cinderToAsh(b) {
    b.customMeta.burning = false;
    b.customMeta.fireSize = 0;
    consumeBodies([b], true);
    leaveAsh(b);
}

// Smoke or steam (what is drawn only: Math.random)
function puffAt(x, y, count, color) {
    for (let i = 0; i < count && state.particles.length < 600; i++) {
        state.particles.push({
            x: x + (Math.random() - 0.5) * 8, y,
            vx: (Math.random() - 0.5) * 0.8, vy: -0.6 - Math.random() * 0.9,
            life: 1, color, size: 3, grow: true, decay: 0.025
        });
    }
}

// The spitting of sparks off burning powder (drawn only): a spray of them, some streaking high and falling back
const SPIT_COLORS = ['#fde68a', '#ffffff', '#fef3c7', '#fdba74'];
function sparkOff(b) {
    if (state.particles.length >= 450) return;
    const u = up;
    const ux = u ? (u.vertical ? 0 : u.up) : 0;
    const uy = u ? (u.vertical ? u.up : 0) : -1;
    const fall = u && u.vertical ? -u.up * 0.12 : 0; // (particles fall only up and down the screen)
    const n = 1 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) {
        const a = (Math.random() - 0.5) * 2.8;
        const streak = Math.random() < 0.4;
        const speed = streak ? 3 + Math.random() * 4 : 1.5 + Math.random() * 3;
        state.particles.push({
            x: b.position.x, y: b.position.y,
            vx: (ux * Math.cos(a) - uy * Math.sin(a)) * speed, vy: (uy * Math.cos(a) + ux * Math.sin(a)) * speed,
            life: streak ? 0.6 + Math.random() * 0.4 : 0.35 + Math.random() * 0.35, decay: streak ? 0.045 : 0.035,
            ga: streak ? fall : 0, streak, size: streak ? 1.2 : 1.8,
            color: SPIT_COLORS[Math.floor(Math.random() * SPIT_COLORS.length)]
        });
    }
}

// A burning grain flying through the air leaves a short trail of sparks behind it (drawn only)
function sparkTrail(b) {
    if (state.particles.length >= 500) return;
    state.particles.push({
        x: b.position.x, y: b.position.y, vx: b.velocity.x * 0.2 + (Math.random() - 0.5) * 0.6, vy: b.velocity.y * 0.2 + (Math.random() - 0.5) * 0.6,
        life: 0.5 + Math.random() * 0.3, decay: 0.05, size: 2.2, color: Math.random() < 0.5 ? '#fb923c' : '#fde047'
    });
}

// ---- Oil and water -------------------------------------------------------------------------------------------
// Each drop of water that landed on hot oil boils away under it, and throws it (and the burning oil around it) up
// and about. Burning oil flares up as it flies.
function doSpits() {
    for (let k = 0; k < spits.length; k += 2) {
        const water = spits[k];
        const oil = spits[k + 1];
        if (water.customMeta.consumed || oil.customMeta.consumed) continue;
        consumeBodies([water], false);
        puffAt(water.position.x, water.position.y, 3, 'rgba(241, 245, 249, 0.75)');
        playHiss();
        throwOil(oil, 1);
        const x = oil.position.x;
        const y = oil.position.y;
        eachDropNear(x - SPIT_NEAR, y - SPIT_NEAR, x + SPIT_NEAR, y + SPIT_NEAR, j => {
            const o = drops[j];
            if (o === oil || o.customMeta.fluidKind !== 'oil' || !o.customMeta.burning) return;
            if (Math.hypot(o.position.x - x, o.position.y - y) < SPIT_NEAR) throwOil(o, 0.5);
        });
    }
    spits.length = 0;
}

function throwOil(oil, k) {
    const u = up || { vertical: true, up: -1 };
    const ux = u.vertical ? 0 : u.up;
    const uy = u.vertical ? u.up : 0;
    const lift = SPIT_UP * (1 + physicsRandom()) * k;
    const side = (physicsRandom() - 0.5) * SPIT_SIDE * k;
    setDropVelocity(oil, oil.velocity.x + ux * lift - uy * side, oil.velocity.y + uy * lift + ux * side);
    wakeBody(oil);
    const meta = oil.customMeta;
    if (meta.burning) meta.flare = FLARE;
    burstSparks(oil.position.x, oil.position.y, 3, ['#fdba74', '#fde047'], 2);
}

// ---- Gunpowder: bursts, flashes and bangs ------------------------------------------------------------------
function joinBurst(b, tick) {
    const x = b.position.x;
    const y = b.position.y;
    let best = null;
    let bestD = BURST_REACH * BURST_REACH;
    for (const burst of bursts) {
        const d = (burst.sx / burst.n - x) ** 2 + (burst.sy / burst.n - y) ** 2;
        if (d < bestD) {
            bestD = d;
            best = burst;
        }
    }
    if (!best) {
        best = { sx: 0, sy: 0, n: 0, start: tick, last: tick, grains: [], at: [], recent: [], fast: 0 };
        bursts.push(best);
    }
    best.sx += x;
    best.sy += y;
    best.n++;
    best.last = tick;
    best.grains.push(b);
    best.at.push(x, y); // (where it lit: the burst's size is measured from these, as its grains fly)
    best.recent.push(tick);
    while (tick - best.recent[0] > RUSH_TICKS) best.recent.shift();
    best.fast = Math.max(best.fast, best.recent.length);
    return best;
}

function endBursts(tick) {
    if (bursts.length === 0) return;
    const going = [];
    for (const burst of bursts) {
        if (tick - burst.last < BURST_QUIET && tick - burst.start < BURST_LONGEST) going.push(burst);
        else if (burst.fast >= RUSH_GRAINS) goOff(burst);
    }
    bursts = going;
}

// A burst that went up fast (RUSH_GRAINS) ends: closed in, it bangs; in the open, a big one flashes
function goOff(burst) {
    const x = burst.sx / burst.n;
    const y = burst.sy / burst.n;
    let size = 0;
    for (let k = 0; k < burst.at.length; k += 2) size = Math.max(size, Math.hypot(burst.at[k] - x, burst.at[k + 1] - y));
    const closed = closedIn(x, y, size + RAY_ROOM);
    if (burst.n >= BANG_GRAINS && closed >= CLOSED) {
        const full = Math.min(1, burst.n / BANG_FULL);
        const shut = (closed - CLOSED) / (1 - CLOSED);
        const power = BANG_POWER * (0.3 + 0.7 * full) * (0.5 + 0.5 * shut);
        const left = burst.grains.filter(g => !g.customMeta.consumed);
        if (left.length > 0) consumeBodies(left, false);
        blast({ x, y }, 50 + 6 * Math.sqrt(burst.n) + size, power, { heat: 0.8 });
        return;
    }
    if (burst.n < FLASH_GRAINS) return;
    // A flash: a whoomph, a fireball, a pulse of heat on what is beside it and a push of hot gas
    const reach = FLASH_REACH + size + 3 * Math.sqrt(burst.n);
    const big = Math.min(1, burst.n / WHOOMPH_FULL);
    fireball(x, y, size, burst.n, reach);
    if (burst.n >= 60) playBoom(0);
    else playFxNote('A1', 0.5, 60);
    playBurst('whoosh');
    const u = up;
    const ux = u ? (u.vertical ? 0 : u.up) : 0;
    const uy = u ? (u.vertical ? u.up : 0) : 0;
    const near = [];
    eachBodyNear(x, y, reach, near);
    for (const b of near) {
        const dx = b.position.x - x;
        const dy = b.position.y - y;
        const dist = Math.hypot(dx, dy);
        const d = Math.max(0, dist - Math.sqrt(b.area) / 2);
        if (d >= reach) continue;
        const near1 = 1 - d / reach;
        heatBody(b, FLASH_HEAT * burst.n * near1 / Math.max(1, Math.sqrt(b.area) / 20));
        if (b.isStatic) continue;
        const kick = (WHOOMPH * big * near1) / Math.pow(Math.max(0.5, b.mass), 0.25);
        const nx = dist > 0.001 ? dx / dist : 0;
        const ny = dist > 0.001 ? dy / dist : 0;
        wakeBody(b);
        Body.setVelocity(b, { x: b.velocity.x + (nx + ux * 0.6) * kick, y: b.velocity.y + (ny + uy * 0.6) * kick });
    }
}

// What a flash looks like (drawn only): a ball of fire rolling up, a ring of light and sparks, the view shudders
function fireball(x, y, size, n, reach) {
    const u = up;
    const ux = u ? (u.vertical ? 0 : u.up) : 0;
    const uy = u ? (u.vertical ? u.up : 0) : -1;
    burstSparks(x, y, Math.min(50, 14 + n / 4), ['#fef9c3', '#fde047', '#fb923c', '#ffffff'], 5);
    const balls = Math.min(28, 8 + n / 8);
    const colors = ['#fff7ed', '#fef08a', '#fde047', '#fb923c', '#f97316', '#ea580c'];
    for (let i = 0; i < balls && state.particles.length < 600; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * Math.max(6, size * 0.7);
        const rise = 0.6 + Math.random() * 1.6;
        state.particles.push({
            x: x + Math.cos(a) * r, y: y + Math.sin(a) * r,
            vx: ux * rise + Math.cos(a) * Math.random() * 1.2, vy: uy * rise + Math.sin(a) * Math.random() * 1.2,
            ga: 0, life: 1, decay: 0.028 + Math.random() * 0.025, grow: true,
            size: 4 + Math.random() * 4 + Math.sqrt(n) * 0.45, color: colors[Math.floor(Math.random() * colors.length)]
        });
    }
    state.shockwaves.push({ x, y, maxR: reach * 1.2, life: 1 });
    state.shake = Math.min(18, Math.max(state.shake || 0, 2 + 6 * Math.min(1, n / WHOOMPH_FULL)));
}

// The bodies of a material whose bounds come within reach of (x, y)
function eachBodyNear(x, y, reach, out) {
    for (const b of engineBodies()) {
        const meta = b.customMeta;
        if (!meta || !meta.material || meta.consumed || b.isSensor) continue;
        if (boxGap(x - reach, y - reach, x + reach, y + reach, b.bounds) > 0) continue;
        out.push(b);
    }
}

let allNow = [];
const engineBodies = () => allNow;

// How closed in the point (x, y) is: the share of RAYS looks out to `reach` that something solid blocks
function closedIn(x, y, reach) {
    const solid = [];
    for (const b of allNow) {
        const meta = b.customMeta;
        if (!meta || meta.isFluid || meta.consumed || b.isSensor) continue;
        if (boxGap(x - reach, y - reach, x + reach, y + reach, b.bounds) > 0) continue;
        solid.push(b);
    }
    if (solid.length === 0) return 0;
    let blocked = 0;
    for (let k = 0; k < RAYS; k++) {
        const a = (k / RAYS) * Math.PI * 2;
        if (bandHitsAny(solid, { x, y }, { x: x + Math.cos(a) * reach, y: y + Math.sin(a) * reach }, 2)) blocked++;
    }
    return blocked / RAYS;
}

// ---- Tar ------------------------------------------------------------------------------------------------------
// A burning piece of rubber drips burning tar from its underside as it burns away
function drip(b, meta) {
    if (!(meta.burnTotal > 0)) return;
    if (burnsInCells(b)) {
        dripFromCells(b, meta);
        return;
    }
    const burnt = 1 - Math.max(0, meta.burnLeft) / meta.burnTotal;
    const from = meta.tarFrom || 0;
    if (burnt <= from) return;
    meta.tarFrom = burnt;
    const shrunk = meta.shrunk || 1;
    const area = b.area / (shrunk * shrunk); // as big as it was when it lit
    const small = Math.min(1, area / TAR_SMALL);
    meta.tarDue = (meta.tarDue || 0) + (area * (1 - kindNamed(meta.material).shrinksTo) * (burnt - from) * TAR_SHARE * small) / TAR_AREA;
    while (meta.tarDue >= 1) {
        meta.tarDue -= 1;
        if (tarNow >= TAR_CAP) continue;
        tarDrop(b, false, meta);
    }
}

// Rubber burning in its cells (material grid stage 5e): tar by the fuel its cells burnt since last time (kept on its
// grid, so a piece remade from it starts afresh), from under its lowest burning cells (tarDrop)
function dripFromCells(b, meta) {
    const g = b._grid;
    const left = fuelLeftPx(b);
    const burnt = g.tarLeft === undefined ? 0 : Math.max(0, g.tarLeft - left);
    g.tarLeft = left;
    if (burnt <= 0) return;
    const small = Math.min(1, (g.n * g.cell * g.cell) / TAR_SMALL);
    meta.tarDue = (meta.tarDue || 0) + (burnt * (1 - kindNamed(meta.material).shrinksTo) * TAR_SHARE * small) / TAR_AREA;
    while (meta.tarDue >= 1) {
        meta.tarDue -= 1;
        if (tarNow >= TAR_CAP) continue;
        tarDrop(b, false, meta);
    }
}

// A drop of burning tar from rubber b: at its underside (against gravity), or anywhere in it (inside)
function tarDrop(b, inside, from) {
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    const dx = gl > 0 ? g.x / gl : 0;
    const dy = gl > 0 ? g.y / gl : 1;
    const bb = b.bounds;
    const w = bb.max.x - bb.min.x;
    const h = bb.max.y - bb.min.y;
    let x, y, low;
    if (inside) {
        const rad = Math.sqrt(b.area / Math.PI) * 0.6;
        const a = physicsRandom() * Math.PI * 2;
        const d = Math.sqrt(physicsRandom()) * rad;
        x = b.position.x + Math.cos(a) * d;
        y = b.position.y + Math.sin(a) * d;
    } else if ((low = burningCellsAlong(b, dx, dy)).length > 0) {
        // (one burning in its cells: under one of its lowest burning cells, stage 5e)
        const p = low[Math.floor(physicsRandom() * Math.min(3, low.length))];
        x = p.x + dx * TAR_R;
        y = p.y + dy * TAR_R;
    } else {
        const reach = Math.max(0, (Math.abs(dx) * w) / 2 + (Math.abs(dy) * h) / 2 - TAR_R);
        x = b.position.x + dx * reach + (physicsRandom() - 0.5) * w * Math.abs(dy) * 0.6;
        y = b.position.y + dy * reach + (physicsRandom() - 0.5) * h * Math.abs(dx) * 0.6;
    }
    const d = createDrop(x, y, TAR, TAR_R);
    const m = d.customMeta;
    m.derived = true;
    m.wasConsumed = true;
    m.burning = true;
    m.burnTotal = FUELS[TAR].burnTime * (TAR_AREA / DROP_AREA) * TAR_BURNS * (1 + physicsRandom());
    m.burnLeft = m.burnTotal;
    m.fireStrength = from.fireStrength > 0 ? from.fireStrength : 0.6;
    m.fireSize = d.area * m.fireStrength * FUELS[TAR].flames;
    m.heat = FUELS[TAR].burnHeat * SMOULDER_HEAT;
    Body.setVelocity(d, { x: b.velocity.x + dx * 0.4, y: b.velocity.y + dy * 0.4 });
    fresh.push(d);
    tarNow++;
    return d;
}

// Rubber whose fire is done (burning.js burnOut): what is left of it melts into burning tar. Returns the area of
// it that did (0: none, and burning.js leaves a lump instead).
function meltRubber(b) {
    const meta = b.customMeta;
    const want = (b.area * TAR_REST) / TAR_AREA;
    let n = Math.min(TAR_REST_MOST, TAR_CAP - tarNow, Math.floor(want + physicsRandom()));
    if (n <= 0) return 0;
    for (let i = 0; i < n; i++) tarDrop(b, true, meta);
    flushFresh();
    return n * TAR_AREA;
}

// Set tar lying still in touching drops is made into black lumps: a few at least, so many at most each
function setTar(n) {
    if (lumpsNow >= LUMP_CAP) return;
    const seen = new Uint8Array(n);
    for (let i = 0; i < n && lumpsNow < LUMP_CAP; i++) {
        const meta = drops[i].customMeta;
        if (seen[i] || !meta.set || meta.consumed) continue;
        const group = [i];
        seen[i] = 1;
        for (let q = 0; q < group.length && group.length < LUMP_MOST; q++) {
            const a = drops[group[q]];
            const r = a.circleRadius + TAR_R + 1.5;
            eachDropNear(a.position.x - r, a.position.y - r, a.position.x + r, a.position.y + r, j => {
                if (seen[j] || group.length >= LUMP_MOST) return;
                const o = drops[j];
                if (!o.customMeta.set || o.customMeta.consumed) return;
                if (Math.hypot(o.position.x - a.position.x, o.position.y - a.position.y) > a.circleRadius + o.circleRadius + 1.5) return;
                seen[j] = 1;
                group.push(j);
            });
        }
        if (group.length < SET_LEAST) continue;
        makeLump(group.map(j => drops[j]));
        lumpsNow++;
    }
}

// A lump of set tar where the drops were: a body of one eight-sided part a drop
function makeLump(list) {
    const parts = list.map(d => {
        const r = d.circleRadius * 1.05;
        const poly = [];
        for (let k = 0; k < 8; k++) {
            const a = ((k + 0.5) / 8) * Math.PI * 2;
            poly.push({ x: d.position.x + Math.cos(a) * r, y: d.position.y + Math.sin(a) * r });
        }
        return Body.create({ position: centroidOf(poly), vertices: poly, friction: 0.9, frictionStatic: 1, restitution: 0.05 });
    });
    const lump = parts.length === 1 ? parts[0] : Body.create({ parts, friction: 0.9, frictionStatic: 1, restitution: 0.05 });
    lump.frictionAir = 0.01;
    Body.setDensity(lump, REALISTIC_DENSITY * LUMP_DENSITY);
    let vx = 0, vy = 0;
    for (const d of list) {
        vx += d.velocity.x / list.length;
        vy += d.velocity.y / list.length;
    }
    Body.setVelocity(lump, { x: vx, y: vy });
    lump.customMeta = { color: LUMP_COLOR, derived: true, wasConsumed: true, remains: PRODUCTS.lump };
    consumeBodies(list, false);
    fresh.push(lump);
}

// ---- Rubber softens ---------------------------------------------------------------------------------------
// From SOFT_FROM to SOFT_TO it loses its bounce and grips more; cooling, it gets them back (what the body had:
// a material's, or what the Select tool gave it)
function soften(b, meta) {
    const heat = surfaceHeat(b); // (one that holds cells: by its surface, what touches things: stage 5e)
    const soft = Math.max(0, Math.min(1, (heat - SOFT_FROM) / (SOFT_TO - SOFT_FROM)));
    const was = meta.rubberSoft || 0;
    if (Math.abs(soft - was) < SOFT_STEP && !(soft === 0 && was > 0) && !(soft === 1 && was < 1)) return;
    if (!meta.rubberWas) meta.rubberWas = [b.restitution, b.friction, b.frictionStatic];
    const [bounce, grip, gripStatic] = meta.rubberWas;
    b.restitution = bounce + (Math.min(bounce, SOFT_BOUNCE) - bounce) * soft;
    b.friction = grip * (1 + SOFT_GRIP * soft);
    b.frictionStatic = gripStatic * (1 + SOFT_GRIP * soft);
    meta.rubberSoft = soft;
    if (soft === 0) {
        meta.rubberWas = null;
        meta.rubberSoft = 0;
    }
}

// ---- Rewind and Retry ---------------------------------------------------------------------------------------
// Each drop's heat, cooking, fire, wetness, how long it has been cool and how much of it acid has eaten (the fuel
// group of js/matter/state.js: a drop with none of its listed fields set isn't kept), and how much each burning
// rubber body owes in tar
function snapshot() {
    const group = rewindGroup('fuel');
    const list = [];
    for (const d of drops) {
        const m = d.customMeta;
        if (m.consumed) continue;
        if (!group.lists(m)) continue;
        list.push(d);
    }
    const data = new Float64Array(list.length * group.size);
    for (let i = 0, o = 0; i < list.length; i++, o += group.size) group.keep(list[i].customMeta, data, o);
    return { list, data, row: group.size };
}

function restore(snap, all) {
    const group = rewindGroup('fuel');
    const clearDrop = retryOf('fuel');
    lit.clear();
    bursts = [];
    spits.length = 0;
    for (const b of all) {
        const m = b.customMeta;
        if (m && m.fuel) clearDrop(m);
    }
    if (!snap) return;
    const { list, data, row } = snap;
    for (let i = 0, o = 0; i < list.length; i++, o += row) {
        const b = list[i];
        const m = b.customMeta;
        group.putBack(m, data, o);
        m.fireSize = b.area * m.fireStrength * (FUELS[m.fluidKind].flames || 1);
        if (m.burning && !m.consumed) lit.add(b);
    }
}

// Retry and a cleared canvas: nothing burns, and rubber is as it was (what is set: js/matter/state.js, the fuel
// and fuelBody groups)
function reset(bodies) {
    const clearDrop = retryOf('fuel');
    const resetBody = retryOf('fuelBody');
    lit.clear();
    bursts = [];
    spits.length = 0;
    fresh.length = 0;
    for (const b of bodies) {
        const m = b.customMeta;
        if (!m) continue;
        if (m.fuel) clearDrop(m);
        if (m.rubberWas) {
            [b.restitution, b.friction, b.frictionStatic] = m.rubberWas;
            m.rubberWas = null;
        }
        // (etched metal's grip too, as Retry always has put it back: etch-effects.js etchGrip)
        if (m.etchGripWas) {
            [b.restitution, b.friction, b.frictionStatic] = m.etchGripWas;
            m.etchGripWas = null;
        }
        resetBody(m);
    }
}

// The burning drops (render/fire.js draws them, materials.js gathers them into its fires)
function fires() {
    return lit;
}

export function initFuels() {
    setFuelHooks({
        rules: RULES, fires, snapshot, restore, reset, spark: sparkOn,
        step(all, tick, upNow) {
            allNow = all;
            step(all, tick, upNow);
            allNow = [];
        },
        blast: blastOn
    });
    setMelter(meltRubber);
    setCinderMaker(makeCinder);
    checkPairFunctions(); // (every pair rule's function is in once these are)
    checkMixFunctions();
}

// For the fire lab (dev/firelab.js): how many drops of each fuel burn now
export function burningDropCounts() {
    const out = {};
    for (const d of lit) out[d.customMeta.fluidKind] = (out[d.customMeta.fluidKind] || 0) + 1;
    return out;
}
