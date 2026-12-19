// What burning does to a body (docs/fire-and-materials.md, stage 2). materials.js runs the fire model and calls in
// here for what a fire does to the thing that burns:
// - It shrinks: a burning body loses size and mass by how far it has burnt (burnLeft over burnTotal, down to its
//   material's shrinksTo), a few times a second, so a pile settles and sinks as it burns.
// - It weakens and breaks: a joint or rope on a part burnt half through lets go, and charred wood with a load on
//   it snaps across where it is loaded, at a slant along its grain.
// - A fire front: a long plank or drawn stroke lit at one point is cut there, and only that piece burns. It is
//   pinned to the rest until it burns through; the rest lights from it in turn, is cut again, and so on, so the
//   fire runs along it and the burning end breaks off as it goes.
// - Remains: at the end of its flames wood breaks into a few glowing charcoal embers, coal crumbles in steps as
//   it burns, rubber leaves a black lump, and everything leaves ash in proportion to what burned: grains that
//   drift up in the plume, settle in drifts and fade. Budgets keep a big fire fast: so many remains bodies and ash
//   grains at most; past them, a small ember gives its fuel to one nearby, or is left as ash only.
// - Char is brittle: charred wood and charcoal knocked hard enough crumble into chunks and glowing cinders (grit
//   that burns by fuels.js's model, cheap enough for hundreds), the more easily the more charred: poke a fire and it
//   falls apart. Crumbs too small to be embers are cinders too.
// Everything made here is marked derived (a level's Retry clears it) and wasConsumed (Rewind takes it away again).
import { playFxNote } from '../audio/audio.js';
import { Bodies, Body, Composite, Constraint, REALISTIC_DENSITY, engine, world, worldAdd, worldRemove, worldReordered } from '../core/engine.js';
import { state } from '../core/state.js';
import { burstSparks, consumeBodies } from '../toys/common.js';
import { recordPoseSnapshot, wakeBody } from './body-utils.js';
import { createStrokeRigidBody } from './factories.js';
import { isPulley, jointAllIn, remakeJoint } from './joint-bodies.js';
import { addDrops, bodiesAndDrops, createDrop } from './drops/index.js';
import { addKick } from './forces.js';
import {
    BREAK_STYLES, attachRough, breakDebris, breakPattern, cells, centroidOf, clipHalf, fractureBody, longAxis, pieceMeta, piecesOf, polyArea, rng
} from './fracture.js';
import { BURNING, SPENT, adoptCells, burnsInCells, cellChunks, cellPieces, crackCells, fuelOf, gridOf, gridable, strengthAt, weakestCut } from './grid.js';
import { DT, THICK_FROM, chars, scaleThickness, thicknessOf } from './heat.js';
import { MATERIALS, applyMaterial, kindle } from './materials.js';
import { FLAG, has } from '../matter/registry.js';
import { BUDGETS, PRODUCTS } from '../matter/products.js';
import { physicsRandom } from './random.js';

// ---- Budgets ---------------------------------------------------------------------------------------------
const EMBER = PRODUCTS.ember; // what a body that leaves charcoal burns down to (embers, crumbs, lumps)
const REMAINS_CAP = BUDGETS.remains; // bodies fires have left (embers, crumbs, lumps) in the world at most: past it, embers give
// their fuel to one nearby (it glows longer) or are left as ash. Each is a body more for the physics to move.
const ASH_CAP = BUDGETS.ash; // grains of ash alive at most: a fire leaves no more until some have faded...
const ASH_CROWDED = 0.75; // ...and past this share of that they fade twice as fast

// Counted by materials.js each tick (noteRemains, ageAsh): what is in the world now, and what was last tick
let remainsList = [];
let remainsLast = [];
let ashNow = 0;
let ashLast = 0;
const fresh = []; // bodies made this tick, put in the world at its end (flushRemains)
const faded = []; // grains of ash that faded away this tick

export function beginRemainsTick() {
    const swap = remainsLast;
    remainsLast = remainsList;
    remainsList = swap;
    remainsList.length = 0;
    ashLast = ashNow;
    ashNow = 0;
}

export function noteRemains(b) {
    remainsList.push(b);
}

// How many more remains bodies there is room for
function roomForRemains() {
    return REMAINS_CAP - remainsLast.length - fresh.length;
}

// The bodies made this tick go into the world; faded ash leaves it
export function flushRemains(consume) {
    if (fresh.length > 0) {
        addDrops(fresh.slice());
        fresh.length = 0;
    }
    if (faded.length > 0) {
        consume(faded.slice());
        faded.length = 0;
    }
}

// ---- Shrinking -------------------------------------------------------------------------------------------
const SHRINK_EVERY = 6; // ticks between looks at a burning body's size (0.2 s), staggered by its id
const SHRINK_STEP = 0.1; // it is made smaller once it is due to lose this share of its width: each change builds
// its Box2D body again, so a body changes two to six times over its burn, never every tick
const SHRINKS_PER_TICK = 6; // bodies made smaller in one tick at most: a heap that catches at once shrinks over a
// few ticks rather than building hundreds of Box2D bodies again in one
let shrinkTick = -1;
let shrinksNow = 0;

// Fixed things (walls, the ground) keep their size: other things rest on them. So do a car's parts and jelly.
function shrinkable(b, meta) {
    return !b.isStatic && !meta.terrain && !meta.carWheel && !meta.carLook && !meta.isJellyNode && !meta.isHero;
}

// Its width now as a share of its width when it lit: its area goes from all of it down to its material's
// shrinksTo as it burns. A thick piece of something that chars (more than heat.js THICK_FROM px when it lit:
// burnTotal is its burnTime times that) burns back from its surface instead, at the speed a log does, down to a core
// as thick as such a log ends up: a beam a few hundred px thick is visibly smaller every few seconds, not the same
// size for minutes. (Rubber melts rather than charring: a tyre shrinks as before.)
const CORE_FROM = THICK_FROM;
function burnsBack(b, meta, mat) {
    return chars(b) && meta.burnTotal > 0 && mat.burnTime > 0 && meta.burnTotal / mat.burnTime > CORE_FROM;
}
function sizeFor(b, meta, mat) {
    const left = meta.burnTotal > 0 ? Math.min(1, Math.max(0, meta.burnLeft) / meta.burnTotal) : 1;
    const thick = meta.burnTotal > 0 && mat.burnTime > 0 ? meta.burnTotal / mat.burnTime : 0;
    if (!burnsBack(b, meta, mat)) return Math.sqrt(mat.shrinksTo + (1 - mat.shrinksTo) * left);
    const end = (Math.sqrt(mat.shrinksTo) * CORE_FROM) / thick;
    return end + (1 - end) * left;
}

// The share of its width it must be due to lose before it is made smaller: SHRINK_STEP, but a thick piece every
// STEP_PX of its thickness, so it burns down steadily rather than in jumps of tens of px
const STEP_PX = 3;
function stepFor(b, meta, mat, now) {
    if (!burnsBack(b, meta, mat)) return SHRINK_STEP;
    const thick = meta.burnTotal / mat.burnTime;
    return Math.min(SHRINK_STEP, STEP_PX / (thick * now));
}

// tick: the materials tick's count, so bodies take their turns; consume: materials.js's way of taking b out (a
// corner that burns off makes a new body of what is left: chipCorner)
export function shrinkBurning(b, meta, mat, tick, consume = null) {
    if (!mat.shrinksTo || (tick + b.id) % SHRINK_EVERY !== 0 || !shrinkable(b, meta)) return;
    const now = meta.shrunk || 1;
    const want = sizeFor(b, meta, mat);
    if (want > now * (1 - stepFor(b, meta, mat, now))) return;
    if (tick !== shrinkTick) {
        shrinkTick = tick;
        shrinksNow = 0;
    }
    if (++shrinksNow > SHRINKS_PER_TICK) return; // (its next turn comes in SHRINK_EVERY ticks)
    const area = b.area;
    if (consume && chipCorner(b, meta, mat, (want / now) ** 2, want, consume)) return;
    scaleBody(b, want / now);
    meta.shrunk = want;
    oweAsh(b, meta, mat, area - b.area, false);
}

// ---- Corners burn first ------------------------------------------------------------------------------------------
// Fire takes a corner from two sides at once, so a burning beam rounds off: its char cracks and falls away at the
// corners, the more so the one most open to the air (the top, where the flames are). So when wood burning in the open
// is due to shrink, part of what it loses burns off its most open corner, which falls as glowing cinders, and the
// rest off all round as before. A buried piece (little air) shrinks evenly.
const CHIP_SHARE = 0.7; // of the area a shrink takes, this share comes off the corner
const CHIP_FROM = 250; // px²: only a piece at least this big (one part, not a stroke) loses corners
const CHIP_AIR = 0.35; // ...burning at least this strongly (open to the air)
const CHIP_CINDERS = 2; // cinders a corner falls as, at most

// Makes b `keep` times its area (its size then `shrunk`: shrinkBurning): a corner off and the rest all round, as a new
// body in its place. Returns true when it did (b is out of the world then), false when b isn't such a piece.
function chipCorner(b, meta, mat, keep, shrunk, consume) {
    if (mat.leaves !== EMBER || has(meta.material, FLAG.allChar) || b.parts.length > 1 || b.circleRadius || meta.isStroke) return false;
    if (b.isStatic || b.area < CHIP_FROM || !((meta.fireStrength || 0) >= CHIP_AIR)) return false;
    const poly = b.vertices.map(v => ({ x: v.x, y: v.y }));
    if (poly.length < 4) return false;
    const area = polyArea(poly);
    const lose = area * (1 - keep);
    // All round first, then the corner
    const mid = centroidOf(poly);
    const round = scalePoly(poly, Math.sqrt((area - lose * (1 - CHIP_SHARE)) / area), mid);
    // The most open corner: the highest (against gravity)
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    const ux = gl > 0 ? -g.x / gl : 0;
    const uy = gl > 0 ? -g.y / gl : -1;
    let top = round[0];
    for (const p of round) if (p.x * ux + p.y * uy > top.x * ux + top.y * uy) top = p;
    const dx = top.x - mid.x;
    const dy = top.y - mid.y;
    const dl = Math.hypot(dx, dy) || 1;
    const nx = dx / dl;
    const ny = dy / dl;
    // Cut across that corner, as deep as takes the corner's share off (found by halving)
    const tip = top.x * nx + top.y * ny;
    const target = polyArea(round) - lose * CHIP_SHARE;
    let lo = 0, hi = dl;
    let cut = round;
    for (let i = 0; i < 14; i++) {
        const depth = (lo + hi) / 2;
        cut = clipHalf(round, nx, ny, tip - depth);
        if (polyArea(cut) > target) lo = depth;
        else hi = depth;
    }
    cut = clipHalf(round, nx, ny, tip - lo);
    if (cut.length < 3 || polyArea(cut) < 2) return false;
    const piece = bodyFromPolys([cut], b);
    madeLike(piece, b);
    const pm = piece.customMeta;
    attachRough(piece, [cut], [{ nx, ny, c: tip - lo }], BREAK_STYLES[EMBER], rng(b.id * 1.37 + state.stepCounter), !!meta.rough);
    pm.crackFlash = 0;
    const chip = polyArea(round) - polyArea(cut);
    const burnt = area - polyArea(round);
    const corner = { x: top.x - nx * lo * 0.4, y: top.y - ny * lo * 0.4 };
    swapIn(b, [piece], [], false, consume);
    kindle(piece, { burnLeft: meta.burnLeft, burnTotal: meta.burnTotal, heat: meta.heat, strength: meta.fireStrength, core: meta.core });
    Object.assign(pm, { shrunk, ashDue: meta.ashDue || 0, cook: 0 });
    gritFrom(piece, [corner], chip, null, meta.heat || mat.ignite, fresh, CHIP_CINDERS);
    oweAsh(piece, pm, mat, burnt, false);
    return true;
}

// Makes b k times as wide about its middle: its outline, mass and spin inertia (Body.scale passes them to
// Box2D), the shape the game draws and saves (a stroke's points and thickness, a shape's size, a broken piece's
// rough outline), the spots its joints hold it at, and the thickness the fire model goes by (heat.js
// thicknessOf): a body burnt thinner burns, heats and cools as thin as it now is
export function scaleBody(b, k) {
    Body.scale(b, k, k);
    scaleThickness(b, k);
    const meta = b.customMeta;
    const times = p => ({ x: p.x * k, y: p.y * k });
    if (meta.localPoints) meta.localPoints = meta.localPoints.map(times);
    if (meta.thickness) meta.thickness *= k;
    if (meta.width) meta.width *= k;
    if (meta.height) meta.height *= k;
    if (meta.radius) meta.radius *= k;
    if (meta.rough) meta.rough = meta.rough.map(poly => poly.map(times));
    if (meta.pits) meta.pits.forEach(pit => { pit.x *= k; pit.y *= k; }); // (acid's pits: etch.js)
    // Its joints, and those it has lost for now (let go by fire, or taken with something consumed): Rewind and
    // Retry put them back on it as it is then
    const joints = new Set(Composite.allConstraints(world));
    letGo.forEach(c => joints.add(c));
    (b._lostConstraints || []).forEach(c => joints.add(c));
    joints.forEach(c => {
        if (c.bodyA === b) c.pointA = times(c.pointA);
        if (c.bodyB === b) c.pointB = times(c.pointB);
    });
    wakeBody(b);
}

// ---- Ash -------------------------------------------------------------------------------------------------
const ASH_GRAIN = 1000; // px² burnt (by the material's ash) for each grain of ash it leaves: a 32 px block of wood, one
const ASH_R = 2.6; // px: a grain of ash (sand's are 3.6)
const ASH_LIFE = 50; // seconds a grain lasts on average (0.6 to 1.4 of this): ash blows away little by little
const ASH_FADE = 12; // seconds over which it fades at the end of its life (drawn smaller: liquid-looks.js)
const ASH_THROWN = 1.2; // px a step a fresh grain is thrown up off the fire, at most
// It rides the plume: the hot air carries it up, slower the higher it is (heat.js plumeAt), and it spreads sideways
// as the plume widens; it cools as it goes, so it is carried less and less, falls back out of the plume, and settles
// around the fire, slowly (light ash in thick air: fluids.js), fluttering as it falls.
const ASH_LIFT = 4; // in a full plume a fresh grain is pushed up with this many times its weight...
const ASH_RIDE = 7; // ...less as it cools, none after this many seconds (0.6 to 1.4 of it): it rises, slows and falls back
const ASH_SPREAD = 0.5; // the plume pushes it out sideways, away from its middle, by up to this share of its weight,
// more the higher (the weaker the plume) it is...
const ASH_FLUTTER = 0.4; // ...and at random sideways by up to this share of its weight, in the plume and as it falls
const ASH_FALLING = 0.3; // px a step: a grain falling faster than this flutters (one lying in a drift doesn't)
const ASH_AT_ONCE = 6; // grains a body leaves at most in one go as it burns out (the rest is let go)
const BURIED = 2; // a body this deep in a pile (materials.js depth) keeps its ash until it is nearer the top

// What it has burnt leaves ash: owed until there is a grain's worth. last: it is burning out now, so the grains
// are left where it is
function oweAsh(b, meta, mat, area, last) {
    if (!(area > 0) || !mat.ash) return;
    meta.ashDue = (meta.ashDue || 0) + (area * mat.ash) / ASH_GRAIN;
    if (!last && (meta.depth || 0) >= BURIED) return;
    let n = 0;
    while (meta.ashDue >= 1 && n < (last ? ASH_AT_ONCE : 2)) {
        meta.ashDue -= 1;
        n++;
        spawnAsh(b, last);
    }
    if (last) {
        // (what is short of a grain leaves one by chance, so small things leave ash in proportion too)
        if (n < ASH_AT_ONCE && physicsRandom() < meta.ashDue) spawnAsh(b, true);
        meta.ashDue = 0;
    }
}

// A grain of ash: on top of b (against gravity), thrown up off it; inside it where b is going. out: where it goes
// (the bodies put in the world at the tick's end)
function spawnAsh(b, inside, out = fresh) {
    if (ashLast >= ASH_CAP) return;
    ashLast++;
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    const ux = gl > 0 ? -g.x / gl : 0;
    const uy = gl > 0 ? -g.y / gl : -1;
    const bb = b.bounds;
    const w = bb.max.x - bb.min.x;
    const h = bb.max.y - bb.min.y;
    let x = bb.min.x + w * (0.2 + 0.6 * physicsRandom());
    let y = bb.min.y + h * (0.2 + 0.6 * physicsRandom());
    if (!inside) {
        // At the top of it, along the way up from its middle
        const reach = Math.abs(ux) * w / 2 + Math.abs(uy) * h / 2 + ASH_R;
        x = b.position.x + ux * reach + (physicsRandom() - 0.5) * w * Math.abs(uy) * 0.8;
        y = b.position.y + uy * reach + (physicsRandom() - 0.5) * h * Math.abs(ux) * 0.8;
    }
    const grain = createDrop(x, y, 'ash', ASH_R);
    const m = grain.customMeta;
    m.derived = true;
    m.wasConsumed = true;
    m.ashLife = ASH_LIFE * (0.6 + 0.8 * physicsRandom());
    m.ashRide = ASH_RIDE * (0.6 + 0.8 * physicsRandom());
    m.fade = 1;
    const thrown = ASH_THROWN * (0.4 + 0.6 * physicsRandom());
    const side = (physicsRandom() - 0.5) * 0.8;
    Body.setVelocity(grain, { x: b.velocity.x + ux * thrown - uy * side, y: b.velocity.y + uy * thrown + ux * side });
    out.push(grain);
}

// A grain of ash where b is (a cinder that has burnt out or been put out: fuels.js)
export function leaveAsh(b) {
    spawnAsh(b, true);
}

const PLUME_EVERY = 3; // ticks between looks at the plume a grain is in (it is kicked each tick by the last look)
const across = { side: 0 }; // (plumeAt's answer: which way the plume's middle lies)

// Each grain of ash, each tick: the fire's ash ages and fades (ash painted with the brush stays: no ashLife, and not
// derived), and the hot air of a fire's plume carries it up and out while it is warm; as it falls it flutters.
// plume: (x, y, out) -> how strongly a plume rises there (materials.js, from heat.js plumeAt); tick: the materials tick
export function ageAsh(b, meta, plume, tick) {
    if (meta.ashLife !== undefined || meta.derived) {
        ashNow++;
        if (meta.ashLife === undefined) meta.ashLife = ASH_LIFE; // (fire's ash from a save)
        meta.ashLife -= DT * b.timeScale * (ashLast > ASH_CAP * ASH_CROWDED ? 2 : 1);
        meta.fade = Math.max(0, Math.min(1, meta.ashLife / ASH_FADE));
        if (meta.ashLife <= 0) {
            faded.push(b);
            return;
        }
    }
    rideAir(b, meta, plume, tick, ASH_LIFT, ASH_RIDE);
}

// Something light rides the plume while meta.ashRide (seconds) lasts: pushed up by up to `most` times its weight,
// less as the ride runs out (over its last `full` seconds), out from the plume's middle and at random; after it, falling, it flutters. Ash
// (ageAsh) and burning scraps of paper (liftScrap)
function rideAir(b, meta, plume, tick, most, full) {
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    if (!(gl > 0)) return;
    const ride = meta.ashRide || 0;
    if (ride > 0) meta.ashRide = Math.max(0, ride - DT * b.timeScale);
    const turn = (tick + b.id) % PLUME_EVERY === 0;
    if (turn) {
        meta.lift = ride > 0 ? plume(b.position.x, b.position.y, across) : 0;
        meta.lean = across.side;
    }
    const up = ride > 0 ? meta.lift || 0 : 0;
    let lift = 0;
    let side = 0;
    if (up > 0) {
        lift = most * up * Math.min(1, ride / full);
        // Out, away from the plume's middle (either way right above it), and at random
        const away = meta.lean > 0 ? -1 : meta.lean < 0 ? 1 : b.id % 2 ? 1 : -1;
        side = ASH_SPREAD * (1 - up) * away + (physicsRandom() - 0.5) * 2 * ASH_FLUTTER;
    } else {
        // Falling, it flutters: a push every few ticks, as big as those ticks' worth
        if (!turn || (b.velocity.x * g.x + b.velocity.y * g.y) / gl < ASH_FALLING) return;
        side = (physicsRandom() - 0.5) * 2 * ASH_FLUTTER * PLUME_EVERY;
    }
    // Two steps' worth (the materials step runs every second step): up against gravity by lift times its weight,
    // across by side times it
    const weight = b.mass * g.scale * 2;
    const vertical = Math.abs(g.y) >= Math.abs(g.x);
    addKick(b, (-g.x * lift + (vertical ? gl * side : 0)) * weight, (-g.y * lift + (vertical ? 0 : gl * side)) * weight);
}

// ---- Embers, crumbs and lumps ----------------------------------------------------------------------------
const EMBER_SHARE = 0.6; // of what is left of wood when its flames are done, this much (by area) is charcoal; the
// rest is ash
const EMBER_SIZE = 300; // px²: it breaks into embers about this big...
const MOST_EMBERS = 4; // ...a few at most
const EMBER_MIN = 40; // px²: an ember smaller than this isn't made: its fuel goes to an ember nearby, or it is ash
const MERGE_REACH = 30; // px: how near that ember has to be
const MERGE_MOST = 3; // an ember holds at most this many times its own fuel
const CRUMBLE_AT = [0.88, 0.6, 0.3]; // coal cracks and crumbles as it burns down past these shares of its burn...
const CRUMBLE_AREA = 500; // px²: ...while it is at least this big...
const CRUMBS = 3; // ...into about this many pieces
const LUMP_MIN = 150; // px²: rubber leaves a black lump if what is left of it is at least this big (a tyre does;
// the small bits of a heap leave only ash, or a burnt heap would be strewn with lumps)
const LUMP_ROOM = 0.5; // lumps only while this share of the remains budget is free: a burnt heap of rubber must
// leave room for the wood's embers
const LUMP_DENSITY = 1.1; // charred rubber, about as heavy as water
const LUMP_COLOR = '#18181b';

// A body's outline in the world: a list of convex polygons
function polysOf(b) {
    return (b.parts.length > 1 ? b.parts.slice(1) : [b]).map(p => p.vertices.map(v => ({ x: v.x, y: v.y })));
}

function scalePoly(poly, k, about) {
    return poly.map(p => ({ x: about.x + (p.x - about.x) * k, y: about.y + (p.y - about.y) * k }));
}

// The middle of a few polygons, by area
function middleOf(polys) {
    let x = 0, y = 0, a = 0;
    for (const p of polys) {
        const pa = polyArea(p);
        const c = centroidOf(p);
        x += c.x * pa;
        y += c.y * pa;
        a += pa;
    }
    return a > 0 ? { x: x / a, y: y / a } : centroidOf(polys[0]);
}

// A loose body of these polygons (world points), moving as `from` moved at that spot, with from's grip and
// collision group; its meta is from's but for its shape (pieceMeta), marked as made by the game (derived: a
// level's Retry clears it; wasConsumed: Rewind takes it away again)
function bodyFromPolys(polys, from) {
    const opts = {
        friction: from.friction,
        frictionStatic: from.frictionStatic,
        restitution: from.restitution,
        frictionAir: from.frictionAir,
        slop: from.slop,
        collisionFilter: { ...from.collisionFilter }
    };
    const parts = polys.map(p => Body.create({ ...opts, position: centroidOf(p), vertices: p.map(v => ({ x: v.x, y: v.y })) }));
    const body = parts.length === 1 ? parts[0] : Body.create({ ...opts, parts });
    body.customMeta = { ...pieceMeta(from), derived: true, wasConsumed: true };
    carryMotion(from, body);
    return body;
}

function carryMotion(from, to) {
    if (from.isStatic) return;
    const w = from.angularVelocity;
    Body.setVelocity(to, {
        x: from.velocity.x - w * (to.position.y - from.position.y),
        y: from.velocity.y + w * (to.position.x - from.position.x)
    });
    Body.setAngularVelocity(to, w);
}

// The live ember nearest (x, y) within reach, or null
function emberNear(x, y) {
    let best = null;
    let bestD = MERGE_REACH * MERGE_REACH;
    const look = list => {
        for (const e of list) {
            const m = e.customMeta;
            if (m.consumed || m.remains !== EMBER || !m.burning) continue;
            const d = (e.position.x - x) ** 2 + (e.position.y - y) ** 2;
            if (d < bestD) {
                bestD = d;
                best = e;
            }
        }
    };
    look(remainsLast);
    look(fresh);
    return best;
}

// An ember too small to make, or one there is no room for: its fuel goes to an ember nearby (which burns that
// much longer), if there is one, or it crumbles into cinders. Returns the area it took.
function giveFuel(b, area) {
    const e = emberNear(b.position.x, b.position.y);
    if (!e) return b.isStatic ? 0 : gritFrom(b, [b.position], area, null, b.customMeta.heat || 0, fresh, EMBER_CINDERS);
    const m = e.customMeta;
    m.burnLeft = Math.min(m.burnTotal * MERGE_MOST, m.burnLeft + (m.burnTotal * area) / e.area);
    return area;
}

// The polygons wood breaks into as embers: a single part in n cells; a body of several parts (a drawn stroke)
// its parts in n runs along it. Each entry is the polygons of one ember.
function emberPolys(b, n, rand) {
    const polys = polysOf(b);
    if (polys.length === 1) return n > 1 ? cells(polys[0], rand, n).polys.map(p => [p]) : [polys];
    const out = [];
    const per = Math.ceil(polys.length / n);
    for (let i = 0; i < polys.length; i += per) out.push(polys.slice(i, i + per));
    return out;
}

// Wood whose flames are done breaks into a few glowing embers of charcoal, smaller than it was (the rest is
// ash). Returns the area of charcoal it left (or gave to an ember nearby).
// A log that burns out lying still, left alone, keeps its shape: a ghost log, its embers glowing under a coat of
// white ash, which falls apart into embers and a puff of ash at the lightest touch (charBlow: GHOST_BLOW), or by
// itself as it burns down (crumbleEmber)
const GHOST_STILL = 0.25; // px a step: lying at least this still as it burns out...
const GHOST_LEAST = 250; // px²: ...and this big (as an ember), a log leaves a ghost
const GHOST_KEEPS = EMBER_SHARE; // of what is left of the log, the ghost is as much as its embers would be (by area)
const GHOST_BLOW = 0.15; // the blow that breaks a ghost 12 px thick (charcoal's is 2.5): a touch
const GHOST_HOLDS = 0.3; // it gives way under more than this share of its own weight lying on it
const GHOST_PUFF = 4; // grains of ash it leaves when it falls apart, over its crumbs
const GHOST_DUST = '#d6d3d1'; // and the dust it falls in

function makeEmbers(b, meta) {
    const area = b.area * EMBER_SHARE;
    const room = roomForRemains();
    if (area < EMBER_MIN || room <= 0 || b.isStatic) return giveFuel(b, area);
    const ghost = area >= GHOST_LEAST && Math.hypot(b.velocity.x, b.velocity.y) < GHOST_STILL &&
        Math.abs(b.angularVelocity) < 0.01 && !(meta.brokeAt !== undefined && state.stepCounter - meta.brokeAt < 60);
    const n = ghost ? 1 : Math.max(1, Math.min(MOST_EMBERS, room, Math.round(area / EMBER_SIZE)));
    const rand = rng(b.id * 5.17 + state.stepCounter);
    const k = Math.sqrt(ghost ? GHOST_KEEPS : EMBER_SHARE);
    let made = 0;
    for (const group of emberPolys(b, n, rand)) {
        const about = middleOf(group);
        const polys = group.map(p => scalePoly(p, k, about)).filter(p => polyArea(p) > 2);
        if (polys.length === 0) continue;
        const ember = bodyFromPolys(polys, b);
        ember.customMeta = { color: MATERIALS[EMBER].color, derived: true, wasConsumed: true, remains: EMBER };
        applyMaterial(ember, EMBER);
        attachRough(ember, polys, [], BREAK_STYLES[EMBER], rand, true); // crumbly all round
        ember.customMeta.crackFlash = 0;
        if (ghost) ember.customMeta.ghost = true;
        // (a ghost glows as long as the embers it stands for would: no longer for being one thick piece)
        const burnTotal = ghost ? MATERIALS[EMBER].burnTime * Math.min(thicknessOf(ember), Math.sqrt(EMBER_SIZE)) : 0;
        kindle(ember, { heat: meta.heat, strength: meta.fireStrength, core: meta.core, burnTotal, burnLeft: burnTotal });
        fresh.push(ember);
        made += ember.area;
    }
    return made;
}

// Rubber that has burnt away leaves a black lump of what is left of it, where there is no room for more tar
function makeLump(b) {
    if (b.isStatic || b.area < LUMP_MIN || roomForRemains() <= REMAINS_CAP * LUMP_ROOM) return 0;
    const lump = b.circleRadius
        ? Bodies.circle(b.position.x, b.position.y, b.circleRadius, { collisionFilter: { ...b.collisionFilter } })
        : bodyFromPolys(polysOf(b), b);
    if (b.circleRadius) carryMotion(b, lump);
    lump.customMeta = { color: LUMP_COLOR, derived: true, wasConsumed: true, remains: PRODUCTS.lump };
    lump.friction = 0.9;
    lump.frictionStatic = 1;
    lump.restitution = 0.05;
    lump.frictionAir = b.frictionAir;
    Body.setDensity(lump, REALISTIC_DENSITY * LUMP_DENSITY);
    fresh.push(lump);
    return lump.area;
}

// Rubber melts into tar (physics/fuels.js sets it: (body) => the area that melted, 0 for none)
let melter = null;
export function setMelter(fn) {
    melter = fn;
}

// A burning body whose fire has burnt all of it: what it leaves (embers, tar or a lump, ash). The caller takes it away.
export function burnOut(b, mat) {
    const meta = b.customMeta;
    let kept = 0;
    if (mat.leaves === EMBER) kept = makeEmbers(b, meta);
    else if (mat.leaves === PRODUCTS.lump) kept = (melter && melter(b)) || makeLump(b); // (no room for more tar: a lump)
    else if (mat.leaves === 'lump') kept = makeLump(b);
    oweAsh(b, meta, mat, b.area - kept, true);
}

// ---- Brittle char, and cinders -------------------------------------------------------------------------------
// Char is weak and brittle: a knock that a fresh plank shrugs off breaks a burnt one, and charcoal (all char) breaks
// at a tap. What a hit breaks crumbles: into a few chunks (as charcoal crumbles: in cubes) and glowing grit, cinders,
// which fly, heap and glow on; a cold piece's crumbs are only black dust and a little ash. The chunks get fresh air
// in the break and flare (kindled at full strength).
const CHAR_FROM = 0.3; // wood is brittle once it is charred this far through (as snapUnderLoad)...
const CHAR_BLOW = 60; // ...when a blow of this energy breaks a piece 12 px thick (glass: 37); charred further, by
// ((1 - char) / (1 - CHAR_FROM))², less...
const CHARCOAL_BLOW = 2.5; // ...down to charcoal's, which is all char: a glowing ember breaks when it lands from a
// fall of about 170 px or more (air drag holds it to about 7 px a step however far it falls)
const CHAR_PANE = 12; // px: the thickness those are for (a thicker piece takes more, up to 4 times: as glass)
const BROKE_RESTS = 20; // steps a piece just broken off takes no more breaks: its pieces fly apart against each other
const CHUNK = 260; // px²: it breaks into chunks about this big...
const CHUNKS_MOST = 5; // ...this many at most...
const CHUNK_LEAST = 80; // px²: ...and a piece smaller than this crumbles into cinders, as does all of a thing smaller
// than two of them
const BREAK_CRUMBS = 0.2; // a break crumbles this share of each chunk (by area) away: the chunks come out smaller
const GRIT_SHARE = 0.6; // of what crumbles, this share (by area) is cinders; the rest is dust and ash
const CINDER_R = [1.8, 3]; // px: a cinder's size, at least and at most
const CINDERS_MOST = 10; // one break makes this many cinders at most...
const EMBER_CINDERS = 3; // ...and an ember there is no room for this many (a burnt-out pile has many)
const CINDER_KEEPS = 0.5; // cinders of a burning ember burn at least this share of what it had left
const GRIT_KICK = 1.6; // px a step: cinders fly out from the break at up to this (and up a little)

// Cinders are drops of fuel (fuels.js): it makes them, given here so the two modules don't import each other.
// (x, y, r, vx, vy, heat, burn) -> a burning cinder not yet in the world (burning at least burn seconds), or null when there are as many as there may be
let cinderMaker = null;
export function setCinderMaker(fn) {
    cinderMaker = fn;
}

// The energy of a blow at `at` (world; its middle if not given) that breaks b (materials.js materialImpact), or 0 if
// it isn't charred brittle. A thing burning in its cells is as brittle as the weakest way across it through there
// (grid.js weakestCut): how much fresh wood that cut amounts to, against how far it crosses.
export function charBlow(b, at = null) {
    const meta = b.customMeta;
    if (!meta || b.isStatic || meta.consumed || meta.terrain || meta.carWheel || meta.carLook || meta.isJellyNode || meta.isHero) return 0;
    if (meta.brokeAt !== undefined && state.stepCounter - meta.brokeAt < BROKE_RESTS && state.stepCounter >= meta.brokeAt) return 0;
    if (burnsInCells(b)) {
        const mat = MATERIALS[meta.material];
        if (!mat || mat.leaves !== EMBER) return 0;
        const cut = weakestCut(b, at || b.position);
        if (!cut) return 0;
        const sound = cut.sound / cut.across;
        if (sound > 1 - CHAR_FROM) return 0;
        return Math.max(CHARCOAL_BLOW, CHAR_BLOW * (sound / (1 - CHAR_FROM)) ** 2) * Math.max(0.5, Math.min(4, cut.across / CHAR_PANE));
    }
    let blow;
    if (has(meta.material, FLAG.allChar)) blow = meta.ghost ? GHOST_BLOW : CHARCOAL_BLOW;
    else {
        const mat = MATERIALS[meta.material];
        if (!mat || mat.leaves !== EMBER || !(meta.burnTotal > 0)) return 0;
        const char = 1 - Math.max(0, meta.burnLeft) / meta.burnTotal;
        if (char < CHAR_FROM) return 0;
        blow = Math.max(CHARCOAL_BLOW, CHAR_BLOW * ((1 - char) / (1 - CHAR_FROM)) ** 2);
    }
    return blow * Math.max(0.5, Math.min(4, thicknessOf(b) / CHAR_PANE));
}

// Crumbs of b crumble into cinders: by area `area` in all, from around these points (world), flying out from `at` (or
// as b moves, if null). hot: b's heat; a cold thing's crumbs are ash only (and dust). out: where the bodies go;
// most: cinders at most; burn: seconds each burns at least (what an ember had left: crumbleChar). Returns the area of
// cinders made.
function gritFrom(b, spots, area, at, hot, out, most = CINDERS_MOST, burn = 0) {
    const grit = area * GRIT_SHARE;
    const n = Math.max(1, Math.min(most, Math.round(grit / (Math.PI * 2.4 * 2.4))));
    const r = Math.max(CINDER_R[0], Math.min(CINDER_R[1], Math.sqrt(grit / n / Math.PI)));
    const lit = cinderMaker && hot >= MATERIALS[EMBER].ignite;
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y) || 1;
    let made = 0;
    for (let i = 0; i < n; i++) {
        const spot = spots[i % spots.length];
        const x = spot.x + (physicsRandom() - 0.5) * r * 2;
        const y = spot.y + (physicsRandom() - 0.5) * r * 2;
        let vx = b.velocity.x;
        let vy = b.velocity.y;
        if (at) {
            const dx = x - at.x;
            const dy = y - at.y;
            const d = Math.hypot(dx, dy) || 1;
            const kick = GRIT_KICK * (0.3 + 0.7 * physicsRandom());
            const lift = GRIT_KICK * 0.4 * physicsRandom(); // (and up, against gravity)
            vx += (dx / d) * kick - (g.x / gl) * lift;
            vy += (dy / d) * kick - (g.y / gl) * lift;
        }
        const c = lit ? cinderMaker(x, y, r, vx, vy, hot, burn) : null;
        if (c) {
            out.push(c);
            made += c.area;
        } else if (i % 3 === 0) spawnAsh(b, true, out);
    }
    return made;
}

// b, charred brittle (charBlow), was hit hard enough at `at`: it crumbles into chunks and cinders. They are put in
// the world now (this runs after the physics step: materials.js processMaterialEvents; or in the materials tick, for
// an ember crumbling as it burns). count: chunks, if not by its size; kick: how hard they fly apart (1: a hit);
// quiet: softer, with less dust. Returns the chunks.
export function crumbleChar(b, at, { count = 0, kick: push = 1, quiet = false, burnDown = false } = {}) {
    const meta = b.customMeta;
    const mat = MATERIALS[meta.material];
    const hot = meta.burning ? Math.max(meta.heat || 0, mat.ignite) : meta.heat || 0;
    const rand = rng(b.id * 3.97 + state.stepCounter);
    const n = Math.min(CHUNKS_MOST, roomForRemains(), count || Math.round(b.area / CHUNK));
    let big = [];
    let lines = [];
    let small = [];
    if (b.area >= CHUNK_LEAST * 2 && n >= 2) {
        // (charred wood checks along its cracks, into blocks; charcoal is crumbly through)
        const style = has(meta.material, FLAG.charChecks) ? BREAK_STYLES.char : BREAK_STYLES[EMBER];
        const res = breakPattern(b, at, { x: 0, y: 1 }, rand, n, style);
        lines = res.lines;
        for (const p of res.polys) (polyArea(p) >= CHUNK_LEAST ? big : small).push(p);
        if (big.length > n) { // (a pattern may make more than asked: the smallest crumble)
            big.sort((p, q) => polyArea(q) - polyArea(p));
            small.push(...big.splice(n));
        }
        if (big.length === 1) { // (one chunk is no break: it all crumbles)
            small.push(big[0]);
            big = [];
        }
    } else small = polysOf(b);
    // Each chunk crumbles a little at its broken edges
    let crumbs = small.reduce((a, p) => a + polyArea(p), 0);
    const spots = small.map(centroidOf);
    big = big.map(p => {
        const c = centroidOf(p);
        crumbs += polyArea(p) * BREAK_CRUMBS;
        spots.push({ x: (c.x + at.x) / 2, y: (c.y + at.y) / 2 });
        return scalePoly(p, Math.sqrt(1 - BREAK_CRUMBS), c);
    });
    const made = [];
    if (meta.ghost) for (let i = 0; i < GHOST_PUFF; i++) spawnAsh(b, true, made); // (its coat of ash falls)
    const chunks = big.length > 0 ? piecesOf(b, big, lines, rand, BREAK_STYLES[EMBER]) : [];
    const burn = { burnLeft: meta.burnLeft, burnTotal: meta.burnTotal, heat: hot, strength: 1, core: meta.core };
    chunks.forEach((p, i) => {
        attachRough(p, [big[i]], [], BREAK_STYLES[EMBER], rand, true); // (crumbled all round)
        const pm = p.customMeta;
        pm.brokeAt = state.stepCounter;
        pm.shrunk = meta.shrunk;
        pm.ghost = false;
        // They fly apart from the break, as they were moving
        const dx = p.position.x - at.x;
        const dy = p.position.y - at.y;
        const d = Math.hypot(dx, dy) || 1;
        const kick = (0.4 + physicsRandom() * 0.8) * push;
        Body.setVelocity(p, { x: p.velocity.x + (dx / d) * kick, y: p.velocity.y + (dy / d) * kick });
        if (meta.burning) kindle(p, burn); // (fresh air in the break: it flares)
        else pm.burning = false;
        made.push(p);
    });
    // (an ember crumbling as it burns down: its cinders glow on with half of what it had left, so a bed of embers that
    // crumbles keeps glowing; knocked apart, they are cinders like any)
    const lasts = burnDown && has(meta.material, FLAG.allChar) && meta.burning ? meta.burnLeft * CINDER_KEEPS : 0;
    // (a ghost log is one big ember where there would have been several: it throws as few cinders as a small one)
    if (crumbs > 0) gritFrom(b, spots, crumbs, push >= 1 ? at : null, hot, made, meta.ghost ? EMBER_CINDERS : CINDERS_MOST, lasts);
    consumeBodies([b], true);
    if (made.length > 0) addDrops(made);
    const size = Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y);
    breakDebris(EMBER, at, meta.ghost ? GHOST_DUST : MATERIALS[EMBER].color, null, Math.min(1.4, 0.4 + size / 90) * (quiet ? 0.35 : 1));
    playFxNote(hot >= mat.ignite ? 'E3' : 'B3', quiet ? 0.12 : 0.3, 70);
    return chunks;
}

// A glowing ember of charcoal crumbles as it burns down, as coal does: past these shares of its burn it falls apart
// into two or three smaller embers and some cinders, which flare in the air the break lets in. So a burnt-out fire
// settles into a bed of glowing grit rather than a few blocks that fade.
const EMBER_CRUMBLE_AT = [0.65, 0.35];
const EMBER_CRUMBLE_AREA = 120; // px²: an ember smaller than this burns on as it is (it is nearly cinders already)
const EMBER_CHUNKS = 2; // chunks it breaks into (with its cinders); one too big for that, by its size
const EMBER_KICK = 0.25; // they come apart gently, as it settles, not as from a blow

function crumbleEmber(b, meta) {
    if (b.isStatic || b.area < EMBER_CRUMBLE_AREA || !(meta.burnTotal > 0)) return false;
    const step = meta.coalCrumbled || 0;
    if (step >= EMBER_CRUMBLE_AT.length || meta.burnLeft > EMBER_CRUMBLE_AT[step] * meta.burnTotal) return false;
    meta.coalCrumbled = step + 1; // (its chunks carry this on: they crumble once more at most)
    const count = Math.max(EMBER_CHUNKS, Math.round(b.area / CHUNK));
    crumbleChar(b, b.position, { count, kick: EMBER_KICK, quiet: true, burnDown: true });
    return true;
}

// Coal crumbles in steps as it burns: into smaller glowing pieces, which burn on as it would have. Returns true
// when b broke (it is out of the world then).
// ---- Paper falls apart as it burns ----------------------------------------------------------------------------
// A burning sheet curls and splits: the char is too weak to hold it, so halfway through its burn a sheet tears into
// a few burning scraps, which the hot air takes up a little, fluttering (more air drag) as they burn away. A stroke
// of paper is a fuse and stays whole.
const PAPER_TEARS_AT = 0.5; // share of its burn left when a sheet tears
const PAPER_TEAR_AREA = 250; // px²: a smaller scrap burns away whole
const PAPER_SCRAPS = 3; // pieces, about
const PAPER_LIFT = 1.2; // px a step the scraps are thrown up, at most
const PAPER_DRAG = 0.05; // a scrap's air drag (a sheet's is 0.01): it flutters
const PAPER_RIDE = 4; // seconds a scrap rides the hot air (ash's ASH_RIDE is 7)...
const PAPER_FLOATS = 3; // ...pushed up by up to this many times its weight in a full plume: it rises over the fire

// A burning scrap of paper rides the plume (materials.js, each tick, for each burning scrap)
export function liftScrap(b, meta, plume, tick) {
    if (meta.ashRide > 0) rideAir(b, meta, plume, tick, PAPER_FLOATS, PAPER_RIDE);
}

function tearPaper(b, meta) {
    if (b.isStatic || meta.isStroke || meta.paperTorn || b.area < PAPER_TEAR_AREA || !(meta.burnTotal > 0) || burnsInCells(b)) return false; // (a block of it burning in its cells flakes away as they do)
    if (meta.burnLeft > PAPER_TEARS_AT * meta.burnTotal) return false;
    meta.paperTorn = 1;
    if (roomForRemains() < PAPER_SCRAPS) return false;
    const burn = { burnLeft: meta.burnLeft, burnTotal: meta.burnTotal, heat: meta.heat, strength: 1, core: meta.core };
    const pieces = fractureBody(b, b.position, { x: 0, y: 1 }, { quiet: true, count: PAPER_SCRAPS });
    if (pieces.length === 0) return false;
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y) || 1;
    pieces.forEach(p => {
        const pm = p.customMeta;
        pm.paperTorn = 1;
        pm.shrunk = meta.shrunk;
        p.frictionAir = PAPER_DRAG;
        pm.ashRide = PAPER_RIDE;
        const lift = PAPER_LIFT * (0.3 + 0.7 * physicsRandom());
        const side = (physicsRandom() - 0.5) * PAPER_LIFT;
        Body.setVelocity(p, { x: p.velocity.x - (g.x / gl) * lift + (g.y / gl) * side, y: p.velocity.y - (g.y / gl) * lift - (g.x / gl) * side });
        kindle(p, burn); // (the tear lets the air in: it flares)
    });
    return true;
}

export function crumble(b, meta, mat) {
    if (has(meta.material, FLAG.allChar)) return crumbleEmber(b, meta);
    if (has(meta.material, FLAG.tearsCharred)) return tearPaper(b, meta);
    if (!mat.crumbles || b.isStatic || b.area < CRUMBLE_AREA || b._grid) return false; // (in cells: it burns away as they do)
    const step = meta.coalCrumbled || 0;
    if (step >= CRUMBLE_AT.length || meta.burnLeft > CRUMBLE_AT[step] * meta.burnTotal) return false;
    meta.coalCrumbled = step + 1;
    if (roomForRemains() < CRUMBS) return false;
    const state0 = { burnLeft: meta.burnLeft, burnTotal: meta.burnTotal, heat: meta.heat, strength: meta.fireStrength, core: meta.core };
    const pieces = fractureBody(b, b.position, { x: 0, y: 1 }, { quiet: true, count: CRUMBS });
    if (pieces.length === 0) return false;
    pieces.forEach(p => {
        p.customMeta.remains = 'coal';
        p.customMeta.coalCrumbled = step + 1;
        p.customMeta.shrunk = meta.shrunk;
        kindle(p, state0);
    });
    playFxNote('C3', 0.2, 60);
    return true;
}

// ---- Joints that let go ----------------------------------------------------------------------------------
const LETS_GO = 0.5; // a joint or rope on a part burnt this far through (1 - burnLeft / burnTotal) lets go: the
// wood it was tied to has burnt away
const letGo = []; // the joints fire let go, in order, so Rewind can put them back...
let letGoNow = 0; // ...and how many of them are let go at the moment the world is at: Rewind moves this back and
// forth over the list; a joint let go after a rewind drops the ones it had moved back over (that future is gone)

// (a joint on a thing burning in its cells holds by the cell under it: it lets go when that cell is charred half
// through; on another, when the thing is)
function burntThrough(b, at) {
    const m = b && b.customMeta;
    if (!m) return false;
    if (burnsInCells(b)) return strengthAt(b, at.x, at.y) < 1 - LETS_GO;
    return m.burning && m.burnTotal > 0 && 1 - m.burnLeft / m.burnTotal >= LETS_GO;
}

// Every joint on a part burnt through lets go
export function releaseBurntJoints() {
    const joints = Composite.allConstraints(world);
    let out = null;
    for (let i = 0; i < joints.length; i++) {
        const c = joints[i];
        if ((c.bodyA && burntThrough(c.bodyA, Constraint.pointAWorld(c))) || (c.bodyB && burntThrough(c.bodyB, Constraint.pointBWorld(c)))) (out || (out = [])).push(c);
    }
    if (!out) return;
    worldRemove(out);
    letGo.length = letGoNow;
    out.forEach(c => {
        letGo.push(c);
        const at = c.bodyA ? Constraint.pointAWorld(c) : Constraint.pointBWorld(c);
        burstSparks(at.x, at.y, 6, ['#f97316', '#fde047', '#57534e'], 2);
        wakeBody(c.bodyA);
        wakeBody(c.bodyB);
    });
    letGoNow = letGo.length;
}

// For Rewind: how many joints fire had let go at a moment, and going back (or forward again) to that moment: the
// ones let go since are put back, the ones let go by then that were put back are taken away again
export function letGoMark() {
    return letGoNow;
}

// A joint the player took away (the eraser, Undo, the laser, hammer and drill: scene/editing.js, tools/swap.js) is not
// fire's to put back, even if fire had let it go before: Rewind and Retry pass it by until the player puts it back
// (Undo, Redo) or something else does (addJointsInOrder)
let takenAway = new WeakSet();
export function markTakenAway(joints) {
    for (const c of joints) takenAway.add(c);
}
export function unmarkTakenAway(joints) {
    for (const c of joints) takenAway.delete(c);
}

const waiting = []; // the ropes Rewind would put back but for a fixed body of theirs that comes back after (restoreLetGoLate)

export function restoreLetGo(mark) {
    waiting.length = 0;
    const to = Math.min(mark, letGo.length);
    if (to === letGoNow) return;
    const present = new Set(bodiesAndDrops());
    const joined = new Set(Composite.allConstraints(world));
    const add = [];
    const remove = [];
    for (let i = Math.min(to, letGoNow); i < Math.max(to, letGoNow); i++) {
        const c = letGo[i];
        if (i < to) {
            if (joined.has(c)) remove.push(c);
        } else if (!joined.has(c) && !takenAway.has(c)) {
            if (jointAllIn(c, present)) add.push(c);
            else if (isPulley(c)) waiting.push(c);
        }
    }
    letGoNow = to;
    if (add.length > 0) addJointsInOrder(add);
    if (remove.length > 0) worldRemove(remove);
}

// After restoreLetGo, once the fixed bodies burnt since are back (materials.js restoreMaterialSnapshot): the ropes that
// waited for one of them. (A rope only: other joints let go keep the order they had, and wait for nothing.)
export function restoreLetGoLate() {
    if (waiting.length === 0) return;
    const present = new Set(bodiesAndDrops());
    const back = waiting.filter(c => jointAllIn(c, present));
    waiting.length = 0;
    if (back.length > 0) addJointsInOrder(back);
}

// Puts joints back in the world (Rewind, Retry): a pulley rope where it stands among the world's ropes in the order
// they were made (their ids, physics/model/ids.js), not at the end. Ropes are solved in the world's order
// (physics/pulleys.js stepPulleys), and two on one load pull it a little differently in the other order.
export function addJointsInOrder(joints) {
    if (joints.length === 0) return;
    unmarkTakenAway(joints);
    worldAdd(joints);
    const k = world.constraints;
    let moved = false;
    for (const c of joints) {
        if (!isPulley(c)) continue;
        const from = k.indexOf(c);
        let to = 0;
        while (to < k.length && !(isPulley(k[to]) && k[to].id > c.id)) to++;
        if (to >= from) continue; // (no rope made after it comes before it)
        k.splice(from, 1);
        k.splice(to, 0, c);
        moved = true;
    }
    if (moved) worldReordered();
}

// A wooden pulley rope its own fire parted (physics/rope-fire.js): taken out of the world here and put on the same
// list, so Rewind brings it back as it brings back a joint fire let go. (docs/pulleys.md, section 7)
let fireParted = new WeakSet();
export function letGoRope(c) {
    worldRemove([c]);
    letGo.length = letGoNow;
    letGo.push(c);
    letGoNow = letGo.length;
    fireParted.add(c);
}

// A level's Retry (materials.js resetMaterialState, before forgetLetGo): the ropes their own fire parted come back,
// whole once rope-fire.js resets them, where everything they hold is in the world. They are read from the list of
// what fire let go up to the moment the world is at, so a rope a Rewind has put back since is not among them, and one
// the player took away is passed by.
export function ropesPartedBack() {
    const add = [];
    let present = null, joined = null;
    for (let i = 0; i < letGoNow; i++) {
        const c = letGo[i];
        if (!fireParted.has(c) || takenAway.has(c)) continue;
        if (present === null) {
            present = new Set(bodiesAndDrops());
            joined = new Set(Composite.allConstraints(world));
        }
        if (!joined.has(c) && jointAllIn(c, present)) add.push(c);
    }
    if (add.length > 0) addJointsInOrder(add);
}

export function forgetLetGo() {
    letGo.length = 0;
    letGoNow = 0;
    waiting.length = 0;
    fireParted = new WeakSet();
    takenAway = new WeakSet();
    shrinkTick = -1; // (a world started over can count its ticks from 0 again: the test benches do)
}

// ---- Cutting along a long thing: the fire front, and snapping under load ------------------------------------
const FRONT_MIN = 60; // px: a thing at least this long...
const FRONT_ASPECT = 4; // ...and this many times as long as it is thick burns from where it was lit, a piece at a time...
const FRONT_THICK = 24; // px: ...when it is no thicker than this: a plank, a stick or a drawn line. A log holds the heat
// in its bulk, and lights and burns as one (a lone log goes out, a stack burns: heat.js selfThick)
const FRONT_PIECE = 2.5; // the piece that burns is this many times as long as the thing is thick...
const FRONT_PIECE_MIN = 24; // ...and never shorter than this (px)
const FRONT_REST_HEAT = 0.8; // the rest of it, away from the fire, keeps at most this share of its lighting point
const PIN_IN = 0.7; // the pins that hold a burning piece to the rest sit this share of the way out to its sides
const SNAP_STRENGTH = 14; // the load (mass) a beam holds across its middle is 4 x this x thickness² / length, and
// less as it chars, by (1 - char)²: a fresh 200x12 plank holds 40 (five stone blocks of 40 px), charred halfway 10
const SNAP_CHAR = 0.3; // only wood charred this far through snaps under a load...
const SNAP_ASPECT = 2.5; // ...and only a thing long enough to bend...
const SNAP_LEAST = 24; // px: ...and no shorter than this (a charred crumb, burnt thin, crumbles away as it burns)
const SNAP_SLANT = 0.35; // radians: it snaps at a slant, along its grain

// Could b be long enough for a fire front (frontCut)? Only a look at its box: the fire model keeps where heat came
// from only for things that may need it
export function mayCut(b) {
    const bb = b.bounds;
    return Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y) >= FRONT_MIN * Math.SQRT1_2;
}

// Where a long thing lies: its axis, how far along it it reaches (lo, hi), its thickness, and for a stroke the
// world points of its line. null for what isn't long enough (least: its length at least, as its box shows it),
// or can't be cut (the ground, cars, jelly). A fixed thing is cut into fixed pieces.
export function spanOf(b, meta, least) {
    if (meta.terrain || meta.carLook || meta.carWheel || meta.isJellyNode || meta.isHero || b.circleRadius) return null;
    // (a thing turned at 45 degrees has a box side of its length / sqrt 2: most things in a heap are too short)
    const bb = b.bounds;
    if (Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y) < least * Math.SQRT1_2) return null;
    if (meta.isStroke && meta.localPoints && meta.localPoints.length >= 2) {
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        const pts = meta.localPoints.map(p => ({ x: b.position.x + p.x * cos - p.y * sin, y: b.position.y + p.x * sin + p.y * cos }));
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        return { pts, lo: 0, hi: len, thick: meta.thickness };
    }
    const axis = longAxis(b);
    let lo = Infinity, hi = -Infinity;
    for (const poly of polysOf(b)) {
        for (const p of poly) {
            const s = p.x * axis.x + p.y * axis.y;
            if (s < lo) lo = s;
            if (s > hi) hi = s;
        }
    }
    return { axis, lo, hi, thick: thicknessOf(b) };
}

// How far along a span a point lies (for a stroke: along its line, to the nearest point of it)
export function along(span, at) {
    if (!span.pts) return Math.max(span.lo, Math.min(span.hi, at.x * span.axis.x + at.y * span.axis.y));
    let best = 0;
    let bestD = Infinity;
    let run = 0;
    const pts = span.pts;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const c = pts[i];
        const ex = c.x - a.x;
        const ey = c.y - a.y;
        const len = Math.hypot(ex, ey);
        if (len <= 0) continue;
        const t = Math.max(0, Math.min(1, ((at.x - a.x) * ex + (at.y - a.y) * ey) / (len * len)));
        const d = Math.hypot(at.x - (a.x + ex * t), at.y - (a.y + ey * t));
        if (d < bestD) {
            bestD = d;
            best = run + t * len;
        }
        run += len;
    }
    return best;
}

// A stroke's line from s0 to s1 (px along it): its points, and where and which way it runs at each end
function strokeRun(pts, s0, s1) {
    const out = [];
    let run = 0;
    const pointAt = (a, c, len, s) => ({ x: a.x + ((c.x - a.x) * (s - run)) / len, y: a.y + ((c.y - a.y) * (s - run)) / len });
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const c = pts[i];
        const len = Math.hypot(c.x - a.x, c.y - a.y);
        if (len <= 0) continue;
        if (run + len >= s0 && run <= s1) {
            if (out.length === 0) out.push(pointAt(a, c, len, Math.max(s0, run)));
            out.push(run + len <= s1 ? { x: c.x, y: c.y } : pointAt(a, c, len, s1));
        }
        run += len;
    }
    return out;
}

// Where a stroke's line is at s (px along it), and which way it runs there
export function strokeAt(pts, s) {
    let run = 0;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const c = pts[i];
        const len = Math.hypot(c.x - a.x, c.y - a.y);
        if (len <= 0) continue;
        if (run + len >= s || i === pts.length - 1) {
            const t = Math.max(0, Math.min(1, (s - run) / len));
            return { x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t, dx: (c.x - a.x) / len, dy: (c.y - a.y) / len };
        }
        run += len;
    }
    return { x: pts[0].x, y: pts[0].y, dx: 1, dy: 0 };
}

// Cuts b across at the given distances along it (ascending). tilt: radians the cuts lean off square (a snap
// along the grain); rough: the cut edges are broken (a snap), else clean (the fire front's cuts: the pieces are
// pinned together and look like one). Returns { pieces, pins }: the pieces in order along it, not yet in the
// world, and for each cut the two points (world) where the pieces on either side meet, inset towards the
// middle. null when a piece would come out empty.
export function cutAcross(b, span, cutsAt, tilt, rough) {
    const meta = b.customMeta;
    const bounds = [span.lo, ...cutsAt, span.hi];
    const pieces = [];
    const pins = [];
    if (span.pts) {
        for (let i = 0; i + 1 < bounds.length; i++) {
            const run = strokeRun(span.pts, bounds[i], bounds[i + 1]);
            const piece = run.length >= 2 ? createStrokeRigidBody(run, meta.thickness, meta.color, b.isStatic) : null;
            if (!piece) return null;
            const own = piece.customMeta;
            const was = meta.frayed || [false, false];
            piece.customMeta = {
                ...pieceMeta(b), ...own, derived: true, wasConsumed: true,
                frayed: rough ? [i === 0 ? was[0] : true, i + 2 === bounds.length ? was[1] : true] : was
            };
            madeLike(piece, b);
            carryMotion(b, piece);
            pieces.push(piece);
        }
        for (const s of cutsAt) {
            const p = strokeAt(span.pts, s);
            const half = (meta.thickness / 2) * PIN_IN;
            pins.push([{ x: p.x - p.dy * half, y: p.y + p.dx * half }, { x: p.x + p.dy * half, y: p.y - p.dx * half }]);
        }
        return { pieces, pins };
    }
    const ax = span.axis.x;
    const ay = span.axis.y;
    const lines = cutsAt.map(c => {
        // A cut through the middle line at c, leaning by tilt: the points p with p·n = c'
        const mid = { x: ax * c, y: ay * c };
        const n = { x: Math.cos(tilt) * ax - Math.sin(tilt) * ay, y: Math.sin(tilt) * ax + Math.cos(tilt) * ay };
        const centre = b.position.x * -ay + b.position.y * ax; // (the middle line's offset across the axis)
        const at = { x: mid.x - ay * centre, y: mid.y + ax * centre };
        return { nx: n.x, ny: n.y, c: at.x * n.x + at.y * n.y };
    });
    const polys = polysOf(b);
    const rand = rng(b.id * 2.71 + state.stepCounter);
    for (let i = 0; i <= lines.length; i++) {
        const mine = [];
        for (const poly of polys) {
            let p = poly;
            if (i > 0) p = clipHalf(p, -lines[i - 1].nx, -lines[i - 1].ny, -lines[i - 1].c);
            if (i < lines.length && p.length >= 3) p = clipHalf(p, lines[i].nx, lines[i].ny, lines[i].c);
            if (p.length >= 3 && polyArea(p) > 2) mine.push(p);
        }
        if (mine.length === 0) return null;
        const piece = bodyFromPolys(mine, b);
        madeLike(piece, b);
        if (rough) {
            attachRough(piece, mine, lines, BREAK_STYLES[meta.material] || BREAK_STYLES.plain, rand, !!meta.rough);
            piece.customMeta.crackFlash = 0;
        }
        pieces.push(piece);
    }
    // The pins: where each cut crosses the outline, inset
    for (const l of lines) {
        let lo = null, hi = null, loS = Infinity, hiS = -Infinity;
        for (const poly of polys) {
            for (let i = 0; i < poly.length; i++) {
                const a = poly[i];
                const c = poly[(i + 1) % poly.length];
                const da = a.x * l.nx + a.y * l.ny - l.c;
                const dc = c.x * l.nx + c.y * l.ny - l.c;
                if ((da <= 0) === (dc <= 0)) continue;
                const t = da / (da - dc);
                const q = { x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t };
                const s = -q.x * l.ny + q.y * l.nx;
                if (s < loS) { loS = s; lo = q; }
                if (s > hiS) { hiS = s; hi = q; }
            }
        }
        if (!lo || !hi) return null;
        const k = (1 - PIN_IN) / 2;
        pins.push([{ x: lo.x + (hi.x - lo.x) * k, y: lo.y + (hi.y - lo.y) * k }, { x: hi.x + (lo.x - hi.x) * k, y: hi.y + (lo.y - hi.y) * k }]);
    }
    return { pieces, pins };
}

// A piece cut from b is made of what b is made of, as b has it now: its density, grip, bounce, air drag, sleep and
// collision group (its material's, or what the Select tool or rubber's softening made them), and fixed if b is.
// Its meta (material, colour, heat, wetness: what paper's thin and wetStrength go with) comes with pieceMeta.
function madeLike(piece, b) {
    if (!piece.isStatic) {
        // (a fixed body's own density is put by while it is fixed: Body.setStatic; its material's is the one)
        const mat = MATERIALS[b.customMeta.material];
        const own = b._original ? b._original.density : piece.density;
        Body.setDensity(piece, !b.isStatic ? b.density : mat ? REALISTIC_DENSITY * mat.density : own);
        recordPoseSnapshot(piece);
        if (b.isStatic) Body.setStatic(piece, true); // (what was fixed stays fixed)
    }
    // (after Body.setStatic, which makes a fixed thing grip fully and not bounce: b's own, as applyMaterial gives them)
    piece.friction = b.friction;
    piece.frictionStatic = b.frictionStatic;
    piece.restitution = b.restitution;
    piece.frictionAir = b.frictionAir;
    piece.sleepThreshold = b.sleepThreshold;
    piece.collisionFilter = { ...b.collisionFilter };
}

// The pieces take b's place: b's joints move to the piece at their spot (or let go, if none is there), and
// pinned: the pieces on either side of each cut are pinned together where they meet (not fixed pieces: they stay
// where they are)
export function swapIn(b, pieces, pins, pinned, consume) {
    const joints = Composite.allConstraints(world).filter(c => c.bodyA === b || c.bodyB === b);
    const moved = [];
    for (const c of joints) {
        const opts = { length: c.length, stiffness: c.stiffness, damping: c.damping, customMeta: c.customMeta };
        let ok = true;
        for (const end of ['A', 'B']) {
            const body = c['body' + end];
            const point = end === 'A' ? c.pointA : c.pointB;
            if (body !== b) {
                opts['body' + end] = body;
                opts['point' + end] = { ...point };
                continue;
            }
            const at = end === 'A' ? Constraint.pointAWorld(c) : Constraint.pointBWorld(c);
            const host = pieces.find(p => (p.parts.length > 1 ? p.parts.slice(1) : [p]).some(part => insideOrNear(part.vertices, at)));
            if (!host) {
                ok = false;
                break;
            }
            opts['body' + end] = host;
            opts['point' + end] = { x: at.x - host.position.x, y: at.y - host.position.y };
        }
        if (ok) moved.push(remakeJoint(c, opts));
    }
    const links = [];
    if (pinned && !b.isStatic) {
        pins.forEach(([p, q], i) => {
            const a = pieces[i];
            const z = pieces[i + 1];
            for (const at of [p, q]) {
                links.push(Constraint.create({
                    bodyA: a, pointA: { x: at.x - a.position.x, y: at.y - a.position.y },
                    bodyB: z, pointB: { x: at.x - z.position.x, y: at.y - z.position.y },
                    length: 0, stiffness: 1, damping: 0,
                    customMeta: { jointType: 'chain', hidden: true, burnPin: true }
                }));
            }
        });
    }
    consume([b]);
    worldAdd([...pieces, ...moved, ...links]);
}

// Within a few px of a convex outline
function insideOrNear(v, p) {
    let inside = true;
    let near = Infinity;
    for (let i = 0; i < v.length; i++) {
        const a = v[i];
        const c = v[(i + 1) % v.length];
        const ex = c.x - a.x;
        const ey = c.y - a.y;
        if ((p.x - a.x) * ey - (p.y - a.y) * ex > 0) inside = false;
        const len2 = ex * ex + ey * ey;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
        near = Math.min(near, Math.hypot(p.x - (a.x + ex * t), p.y - (a.y + ey * t)));
    }
    return inside || near < 6;
}

// Heat that goes into a long thing stays near where it went in: a plank held in a fire at one end chars there
// and lights there long before the far end is warm. The game keeps one heat per body, so a long thing with a
// fire next to it (`at`: the hottest thing there) is cut there, and the piece at the fire heats, lights and burns
// as a small thing would. The pieces are pinned together (they move as one) until a piece has burnt through and
// its pins let go: the burning end breaks off. A fixed thing's pieces are fixed: what burns of it goes, the rest
// stays where it was (a fixed plank lit at one end burns along it; a fixed platform under a fire burns through there). Each piece lights the next where they meet, which is cut in turn,
// so the fire runs along it. lit: it has caught fire already (it was lit all at once): only the piece at the
// fire burns on. Returns the piece at the fire (in the world), or null where nothing was cut.
// consume: materials.js's way of taking b out (consumeBodies)
export function frontCut(b, meta, mat, at, consume, lit = true) {
    if (!at || !mat.burnTime) return null;
    const span = spanOf(b, meta, FRONT_MIN);
    if (!span) return null;
    const length = span.hi - span.lo;
    if (length < FRONT_MIN || length < FRONT_ASPECT * span.thick || span.thick > FRONT_THICK) return null;
    const s = along(span, at);
    const piece = Math.max(FRONT_PIECE_MIN, FRONT_PIECE * span.thick);
    let cutsAt;
    if (s - span.lo <= piece) cutsAt = [span.lo + piece];
    else if (span.hi - s <= piece) cutsAt = [span.hi - piece];
    else cutsAt = [s - piece / 2, s + piece / 2].filter(c => c - span.lo >= piece / 2 && span.hi - c >= piece / 2);
    if (cutsAt.length === 0) return null;
    const cut = cutAcross(b, span, cutsAt, 0, false);
    if (!cut) return null;
    const hot = cut.pieces[cutsAt.length === 2 ? 1 : s < cutsAt[0] ? 0 : 1];
    const whole = meta.cutFrom || b.id; // (pieces of one thing don't keep each other's fires going: materials.js)
    cut.pieces.forEach(p => {
        const m = p.customMeta;
        Object.assign(m, { burning: false, burnLeft: 0, burnTotal: 0, fireStrength: 0, fireSize: 0, core: 0, shrunk: 1, ashDue: 0, cutFrom: whole });
        if (p !== hot) {
            m.heat = Math.min(meta.heat || 0, mat.ignite * FRONT_REST_HEAT);
            m.cook = 0;
        }
    });
    swapIn(b, cut.pieces, cut.pins, true, consume);
    if (lit) kindle(hot, { heat: meta.heat, strength: meta.fireStrength, core: meta.core });
    return hot;
}

// Charred wood with a load on it snaps across where it is loaded, at a slant along its grain, when the load is
// more than its charred strength. load: the mass lying on it; at: where the heaviest of that lies. Returns true
// when it snapped (it is out of the world then).
export function snapUnderLoad(b, meta, mat, load, at, consume) {
    if (burnsInCells(b)) {
        const r = snapInCells(b, meta, mat, load, at, consume);
        if (r !== null) return r;
    }
    if (meta.ghost) {
        // A ghost log holds up next to nothing: under more than a share of its own weight its ash gives way
        if (!(load > b.mass * GHOST_HOLDS)) return false;
        crumbleChar(b, at, { kick: 0.3, quiet: true });
        return true;
    }
    if (b.isStatic || mat.leaves !== EMBER || !(meta.burnTotal > 0)) return false; // (a fixed thing holds)
    const char = 1 - meta.burnLeft / meta.burnTotal;
    if (char < SNAP_CHAR || !(load > 0)) return false;
    // (a beam at least SNAP_ASPECT times as long as it is thick)
    const thick = thicknessOf(b);
    const span = spanOf(b, meta, Math.max(SNAP_LEAST, thick * SNAP_ASPECT));
    if (!span) return false;
    const length = span.hi - span.lo;
    if (length < SNAP_LEAST || length < SNAP_ASPECT * span.thick) return false;
    const holds = (4 * SNAP_STRENGTH * span.thick * span.thick * (1 - char) * (1 - char)) / length;
    if (load + b.mass / 2 <= holds) return false;
    const s = Math.max(span.lo + span.thick, Math.min(span.hi - span.thick, along(span, at || b.position)));
    const tilt = (physicsRandom() < 0.5 ? -1 : 1) * SNAP_SLANT;
    const cut = cutAcross(b, span, [s], span.pts ? 0 : tilt, true);
    if (!cut) return false;
    const burn = { burnLeft: meta.burnLeft, burnTotal: meta.burnTotal, heat: meta.heat, strength: meta.fireStrength, core: meta.core };
    swapIn(b, cut.pieces, cut.pins, false, consume);
    cut.pieces.forEach(p => {
        p.customMeta.shrunk = meta.shrunk;
        kindle(p, burn);
    });
    const p = span.pts ? strokeAt(span.pts, s) : pointAlong(b, span, s);
    burstSparks(p.x, p.y, 12, ['#f97316', '#fde047', '#78350f'], 3);
    playFxNote('A2', 0.35, 90);
    return true;
}

// The point s along a body's middle line
export function pointAlong(b, span, s) {
    const off = s - (b.position.x * span.axis.x + b.position.y * span.axis.y);
    return { x: b.position.x + span.axis.x * off, y: b.position.y + span.axis.y * off };
}

// ---- The shape follows its cells (material grid, stage 2) ---------------------------------------------------------
// A thing burning in its cells (grid.js) loses the cells that have burnt away. Once enough have, it is made again
// from the cells it has left: rectangles of them as its parts, a piece for each bit no longer joined to the rest,
// each taking its own cells (their heat, fuel and fire). What burnt away falls off as it goes: wood's char as glowing
// charcoal embers (as much as the whole-body model left at the end: shrinksTo x EMBER_SHARE of it), the rest, and bits
// of a few cells, as ash. A thing burning in its cells leaves no ghost and doesn't crumble by thresholds: its embers
// are the char that fell off it.
const RESHAPE_PX = 500; // px² of its cells gone, it is made again (a few cells at a time, at any cell size: a big thing
// waiting for a share of its cells would lose a whole layer at once)
const CRUMB = 3; // cells: a bit this small falls off with what burnt away

export function reshapeDue(b) {
    const g = b._grid;
    return !!g && g.gone > 0 && (g.gone >= g.n || g.gone * g.cell * g.cell >= RESHAPE_PX);
}

// One eaten by acid or melting (stage 5d): remade once that many px² of its cells are gone, the same at any cell
// size, so a pit shows as soon at 16 px as at 4 (a 16 px cell is more: one is enough)
const EATEN_LEAST = 150;
export function eatenDue(b) {
    const g = b._grid;
    return !!g && g.gone > 0 && (g.gone >= g.n || g.gone * g.cell * g.cell >= EATEN_LEAST);
}

// Returns the pieces when b was made again (it is out of the world then: none when nothing was left), else false
export function reshapeFromCells(b, meta, mat, consume) {
    const g = gridOf(b);
    const bits = cellPieces(b);
    if (!g || !bits) return false;
    const cell2 = g.cell * g.cell;
    const ca = Math.cos(b.angle);
    const sa = Math.sin(b.angle);
    const pieces = [];
    const off = g.eaten ? bits.gone.filter(c => !g.eaten[c]) : bits.gone.slice(); // (the cells that fall off: not
    // those acid ate, or ice that melted)
    for (const bit of bits) {
        if (bit.cells.length < CRUMB || bit.rects.length === 0) {
            for (const c of bit.cells) off.push(c);
            continue;
        }
        // (built unturned about b's middle, then turned as b is)
        const polys = bit.rects.map(([x0, y0, x1, y1]) => [
            { x: b.position.x + x0, y: b.position.y + y0 }, { x: b.position.x + x1, y: b.position.y + y0 },
            { x: b.position.x + x1, y: b.position.y + y1 }, { x: b.position.x + x0, y: b.position.y + y1 }
        ]);
        const piece = bodyFromPolys(polys, b);
        const dx = piece.position.x - b.position.x;
        const dy = piece.position.y - b.position.y;
        Body.setAngle(piece, b.angle);
        Body.setPosition(piece, { x: b.position.x + dx * ca - dy * sa, y: b.position.y + dx * sa + dy * ca });
        madeLike(piece, b);
        carryMotion(b, piece);
        const pm = piece.customMeta;
        pm.cellShape = true; // (drawn with a rough outline round its cells: render/cell-outline.js)
        pm.cellSize = g.cell; // (and the size of its cells, and its area then: one too small to hold cells is drawn
        pm.cellsArea = piece.area; // round the cells its parts cover, render/cell-outline.js)
        if (b.isStatic) pm.cutFrom = meta.cutFrom || b.id; // (pieces of a fixed thing come and go with Rewind)
        let lit = false;
        for (const c of bit.cells) if (g.state[c] === BURNING || (g.state[c] === SPENT && meta.burning)) lit = true; // (smouldering counts)
        const share = fuelOf(b, bit.cells);
        pm.burning = false;
        pm.fireStrength = 0;
        pm.fireSize = 0;
        if (lit) {
            const total = meta.burnTotal > 0 ? meta.burnTotal : mat.burnTime * thicknessOf(piece);
            kindle(piece, { heat: meta.heat, strength: meta.fireStrength, core: meta.core, burnLeft: Math.max(1e-3, share * total), burnTotal: total });
        }
        if (gridable(piece)) adoptCells(piece, b, bit.cells, dx, dy);
        pieces.push(piece);
    }
    const kept = embersFromCells(b, meta, mat, off, cell2, pieces.length === 0);
    // (the ash it owes falls a little at a time, as while it shrinks: what is still owed goes on with its biggest piece)
    oweAsh(b, meta, mat, off.length * cell2 - kept, pieces.length === 0);
    if (pieces.length === 0) {
        consume([b]);
        return pieces;
    }
    const heir = pieces.reduce((a, p) => (p.area > a.area ? p : a));
    heir.customMeta.ashDue = meta.ashDue || 0;
    heir.customMeta.charDue = meta.charDue || 0;
    for (const p of pieces) if (p !== heir) p.customMeta.ashDue = p.customMeta.charDue = 0;
    swapIn(b, pieces, [], false, consume);
    return pieces;
}

// Wood's char that fell off b (these cells) as glowing charcoal embers: it owes shrinksTo x EMBER_SHARE of their area
// as charcoal (charDue), and each EMBER_SIZE of that, about (half to one and a half of it), falls as one flake of char
// lying flat just outside where the char was, somewhere on a bit of it, the biggest bits first. The rest it owes goes on with what is left of it, or, when nothing is, as one last
// smaller ember. Embers are the same size at any cell size. Returns the area they take (the rest is ash).
const SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]];
// Coal crumbles the same way, into small lumps of burning coal (COAL_CRUMB of EMBER_SIZE, rounder and turned any way).
const COAL_CRUMB = 0.5;
function embersFromCells(b, meta, mat, cells, cell2, last) {
    const coal = has(meta.material, FLAG.crumbsOfItself); // (coal)
    if ((mat.leaves !== EMBER && !coal) || cells.length === 0 || b.isStatic) return 0;
    const into = coal ? meta.material : EMBER;
    const unit = coal ? EMBER_SIZE * COAL_CRUMB : EMBER_SIZE;
    const yieldShare = (mat.shrinksTo || 1) * EMBER_SHARE;
    meta.charDue = (meta.charDue || 0) + cells.length * cell2 * yieldShare;
    const chunks = cellChunks(b, cells, Math.max(1, Math.round(unit / yieldShare / cell2)))
        .sort((p, q) => q.cells.length - p.cells.length);
    const g = b._grid;
    const leaving = new Uint8Array(g.cols * g.rows);
    for (const c of cells) leaving[c] = 1;
    const ca = Math.cos(b.angle);
    const sa = Math.sin(b.angle);
    const rand = rng(b.id * 3.71 + state.stepCounter);
    let made = 0;
    for (let i = 0; chunks.length > 0; i++) {
        // (sizes vary, half to one and a half times EMBER_SIZE, so they don't fall as a row of like cubes)
        const want = unit * (0.5 + rand());
        const size = meta.charDue >= want ? want : last && meta.charDue >= EMBER_MIN ? meta.charDue : 0;
        if (size === 0 || roomForRemains() <= 0) break;
        // (somewhere on a bit of char, moved out of what is left of b: towards the air round those cells, which is
        // where none of b's cells stay)
        const chunk = chunks[i % chunks.length];
        let nx = 0, ny = 0;
        for (const c of chunk.cells) {
            const ci = c % g.cols;
            const cj = Math.floor(c / g.cols);
            for (const [di, dj] of SIDES) {
                const oi = ci + di, oj = cj + dj;
                const o = oj * g.cols + oi;
                if (oi < 0 || oj < 0 || oi >= g.cols || oj >= g.rows || !g.mask[o] || leaving[o]) {
                    nx += di;
                    ny += dj;
                }
            }
        }
        const at = chunk.cells[Math.floor(rand() * chunk.cells.length)];
        let lx = g.x0 + ((at % g.cols) + rand()) * g.cell;
        let ly = g.y0 + (Math.floor(at / g.cols) + rand()) * g.cell;
        let d = Math.hypot(nx, ny);
        if (d < 1e-6) {
            nx = lx;
            ny = ly;
            d = Math.hypot(nx, ny);
        }
        if (d > 1e-6) {
            nx /= d;
            ny /= d;
        } else {
            nx = 0;
            ny = -1;
        }
        // A flake of char: flat along the side it came off, its corners uneven (six round an oval, as long as 1.5 to
        // 2.3 times its thickness), turned a little
        const aspect = coal ? 1 + 0.35 * rand() : 1.5 + 0.8 * rand();
        const ab = size / 2.598; // (a hexagon round an oval of half-axes a, b takes 2.598 ab)
        const a = Math.sqrt(ab * aspect);
        const thick = Math.sqrt(ab / aspect);
        const out = Math.max(0, thick - g.cell / 2) + 0.5 + (i >= chunks.length ? 2 * thick : 0);
        lx += nx * out;
        ly += ny * out;
        const turn = coal ? rand() * Math.PI : Math.atan2(nx, -ny) + (rand() - 0.5) * 0.5; // (along the side: across the way out)
        const ct = Math.cos(b.angle + turn);
        const st = Math.sin(b.angle + turn);
        const cx = b.position.x + lx * ca - ly * sa;
        const cy = b.position.y + lx * sa + ly * ca;
        const poly = [];
        for (let k = 0; k < 6; k++) {
            const t = ((k + 0.3 * (rand() - 0.5)) / 6) * Math.PI * 2;
            const r = 0.85 + 0.25 * rand();
            const x = Math.cos(t) * a * r;
            const y = Math.sin(t) * thick * r;
            poly.push({ x: cx + x * ct - y * st, y: cy + x * st + y * ct });
        }
        const ember = bodyFromPolys([poly], b);
        ember.customMeta = { color: MATERIALS[into].color, derived: true, wasConsumed: true, remains: into };
        applyMaterial(ember, into);
        attachRough(ember, [poly], [], BREAK_STYLES[EMBER], rand, true); // crumbly all round
        ember.customMeta.crackFlash = 0;
        kindle(ember, { heat: meta.heat, strength: meta.fireStrength, core: meta.core });
        fresh.push(ember);
        made += ember.area;
        meta.charDue -= size;
    }
    if (last) meta.charDue = 0;
    return made;
}

// ---- Breaking along weak cells (material grid, stage 3) ----------------------------------------------------------
// A thing burning in its cells breaks along the weakest way across it (grid.js weakestCut): the cells on it crack
// through, and it is made again from what is left (reshapeFromCells), in two or more pieces, which come apart from
// the break. Char is weak, so it breaks where it is charred, not along a drawn pattern.

// b breaks through `at` (world). kick: how hard the pieces fly apart (1: a hit); stress: along heat steps too (a
// quench); cut: the way across, if found already; consume: how b leaves the world. Returns the pieces, or null when
// b doesn't break in its cells.
export function breakInCells(b, at, { kick: push = 1, quiet = false, stress = false, cut = null, consume = null } = {}) {
    const meta = b.customMeta;
    const mat = MATERIALS[meta.material];
    if (!burnsInCells(b) || !mat) return null;
    const way = cut || weakestCut(b, at, { stress });
    if (!way || way.cells.length === 0) return null;
    const hot = meta.burning || (meta.hottest || meta.heat || 0) >= mat.ignite;
    crackCells(b, way.cells);
    const pieces = reshapeFromCells(b, meta, mat, consume || (bs => consumeBodies(bs, true)));
    if (!pieces) return null;
    for (const p of pieces) {
        p.customMeta.brokeAt = state.stepCounter;
        const dx = p.position.x - at.x;
        const dy = p.position.y - at.y;
        const d = Math.hypot(dx, dy) || 1;
        const k = (0.4 + physicsRandom() * 0.8) * push;
        Body.setVelocity(p, { x: p.velocity.x + (dx / d) * k, y: p.velocity.y + (dy / d) * k });
    }
    if (hot) burstSparks(at.x, at.y, 10, ['#f97316', '#fde047', '#78350f'], 2.5);
    const size = Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y);
    breakDebris(EMBER, at, MATERIALS[EMBER].color, null, Math.min(1.4, 0.4 + size / 90) * (quiet ? 0.35 : 1));
    playFxNote(hot ? 'E3' : 'B3', quiet ? 0.12 : 0.3, 70);
    return pieces;
}

// A charred beam burning in its cells, with a load on it, snaps at the weakest way across it near the load, when the
// load is more than that cross-section holds (as snapUnderLoad, with the fresh wood left in the cut for the beam's
// thickness). Returns true when it snapped, false when it holds, null when it isn't a beam (snapUnderLoad goes on).
const SNAP_TURN = 1.2; // radians: the cut may lean this far either way off straight across...
const SNAP_SHIFT = 2; // ...and lie up to this many cells either side of the load
function snapInCells(b, meta, mat, load, at, consume) {
    if (b.isStatic || mat.leaves !== EMBER || !(load > 0)) return false;
    const thick = thicknessOf(b);
    const span = spanOf(b, meta, Math.max(SNAP_LEAST, thick * SNAP_ASPECT));
    if (!span || span.pts) return null; // (a stroke snaps as before)
    const length = span.hi - span.lo;
    if (length < SNAP_LEAST || length < SNAP_ASPECT * span.thick) return false;
    const where = at || b.position;
    const cut = weakestCut(b, where, {
        angle: Math.atan2(span.axis.y, span.axis.x) + Math.PI / 2, spread: SNAP_TURN, tries: 5, shifts: SNAP_SHIFT, along: span.axis
    });
    if (!cut || cut.sound / cut.across > 1 - SNAP_CHAR) return false;
    const holds = (4 * SNAP_STRENGTH * cut.sound * cut.sound) / length;
    if (load + b.mass / 2 <= holds) return false;
    return !!breakInCells(b, where, { kick: 0.3, quiet: true, cut, consume });
}
