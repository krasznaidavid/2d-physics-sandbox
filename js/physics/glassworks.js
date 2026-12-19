// Molten glass (docs/fire-and-materials.md, stage 3): sand and glass melt in lava into molten glass, a drop kind of
// its own (fluids.js), which sets into glass beads and small lumps as it cools. materials.js runs the step and
// calls in here:
// - Sand: a grain held in lava or in fresh molten glass, or lying on something hotter than 1.2 (1,200 °C: a coal fire
//   at its hottest), melts after a few seconds. Licence: real sand melts at about 1,700 °C, hotter than lava (1,100),
//   so lava couldn't do it; the game lets it. Loose sand is about a third air, so two grains in three make a drop and
//   the third goes into them.
// - Glass: a loose glass body hotter than its softening point (0.7) is soft: it stops bouncing, grips and settles
//   into the lava. Hotter than its melting point (0.85) it melts from its surface in, about a px a second from each
//   side from 1,000 °C (fixed glass keeps its shape: things rest on it), so a thin pane is gone in seconds and a thick block takes several times as long. It shrinks as it
//   goes and gives off drops by the area it lost; when little is left of it, it goes and leaves its last drops.
//   Glass that holds cells (material grid stage 5e) is soft by its surface and melts only where its cells are hot,
//   from the outside in, and is remade from the cells left (meltByCells).
// - Molten glass glows orange-yellow, is thick (it drags and doesn't bounce) and is lighter than lava, so it
//   floats on a pool of it. Each drop has a heat: lava keeps it molten, drops lying together share their heat and keep
//   each other hot (a layer on a lava pool stays molten, a puddle on stone for about 20 s); on its own, or on
//   something cold, a drop cools in seconds. Below 0.6 it sets, with the drops beside it that are nearly as cool: one
//   drop makes a bead, a few a small lump, a body of glass that glows dull red until it has cooled. It warms and lights what it touches as lava does, but only as hot
//   as it still is, and half as fast (materials.js touchLava). Fresh from the lava it keeps lava and glass molten as
//   lava does; cooler, it sets on them. Water on it sets it at once into a cracked shard, with a hiss and steam;
//   acid too, as it is mostly water, with a puff of fumes.
// - Caps: 200 drops of molten glass, 80 beads and shards. With the drops at their cap, sand and glass wait to melt;
//   with the beads at theirs, a drop that sets goes into the glass around it (it is taken away).
// What is made here is marked derived (a level's Retry clears it) and wasConsumed (Rewind takes it away again).
// glassSnapshot and restoreGlassSnapshot keep each drop's heat and how far sand and glass have melted for Rewind;
// a glass body's size goes with the materials snapshot (meta.shrunk, as burning things'), and resetGlass undoes it
// all for Retry.
import { Bodies, Body, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { retryOf, rewindGroup } from '../matter/state.js';
import { BUDGETS } from '../matter/products.js';
import { burstSparks, consumeBodies } from '../toys/common.js';
import { bodyTime } from './body-utils.js';
import { eatenDue, reshapeFromCells, scaleBody } from './burning.js';
import { addDrops, createDrop } from './drops/index.js';
import { BREAK_STYLES, attachRough, centroidOf, polyArea } from './fracture.js';
import { emitGas } from './gas.js';
import { DT, thicknessOf } from './heat.js';
import { MATERIALS, applyMaterial, steam, takeAway } from './materials.js';
import { meltSpots, meltSurface, surfaceHeat } from './grid.js';
import { physicsRandom } from './random.js';

export const MOLTEN_GLASS = 'moltenGlass';

// ---- Numbers ---------------------------------------------------------------------------------------------
// Molten glass (heat 1 is about 1,000 °C)
const MOLTEN_HEAT = 1.1; // as hot as the lava it came out of
const SETS = 0.6; // it sets below this (glass is solid below about 550 °C)
const JOINS = 0.15; // the drops beside one that sets join it when they are this close to setting...
const BEAD_MOST = 6; // ...this many drops to a lump at most
const COOLS = 0.0025; // heat lost a tick in the open: a drop on its own sets in about 7 s
const POOL_KEEPS = 0.3; // a drop touching two or more others cools this share as fast: a puddle stays molten longer
const ACID_FUMES = 2; // fumes a drop of acid gives off on it (as on lava: materials.js acidQuench)
const CHILL = 0.002; // heat lost a tick to each colder thing it touches, by how much colder: a drop on cold stone
// sets in about 4 s, and a puddle on it from the bottom up
const LAVA_WARMS = 0.03; // heat a tick from each drop of lava it touches, up to lava's heat: on a pool it stays molten
const SHARES = 0.05; // of the difference in heat, a tick, between two drops that touch
const LAVA_KEPT = 1; // a drop at least this hot keeps the lava it touches molten, as more lava would
// Sand
const SAND_MELTS = 0.004; // of the way to melting a tick, for each drop of lava a grain touches: about 4 s in a pool
const SAND_HOT = 1.2; // a grain on something hotter than this melts too...
const SAND_HOT_SPAN = 0.2; // ...as fast as in lava when it is this much hotter
const SAND_FORGETS = 0.002; // of the way, a tick away from the heat
const SAND_YIELD = 0.65; // a grain that melts makes a drop this often (loose sand is a third air)
const SAND_DROP = 1.15; // that drop's radius, in the grain's
// Glass bodies (softens and meltsAt are the material's: materials.js)
const SOFT_FRICTION = 0.9; // soft glass grips
const SOFT_EASES = 0.05; // it is hard again this much below its softening point
const MELT_SPEED = 1.2; // px a second it melts from each side at full heat...
const MELT_FULL = 0.15; // ...which is this far above its melting point (1,000 °C; lava is 1,100)
const MELT_STEP = 0.08; // its outline is made smaller each time it has melted this share of its width more
const MELT_GONE = 0.3; // at this share of its width it goes, all at once
const DROP_R = 4.2; // px: a drop it gives off (as a drop of water from the brush)
const DROP_AREA = Math.PI * DROP_R * DROP_R;
const DROPS_AT_ONCE = 3; // drops a melting body gives off in one tick at most (the rest are owed)
// Caps
const MOLTEN_CAP = BUDGETS.moltenGlass;
const BEAD_CAP = BUDGETS.beads;

// ---- Counting, tick by tick --------------------------------------------------------------------------
// The materials step calls glassSets, sandMelts or glassTick for every body but lava and ash every tick: drops and beads are counted as it goes (the count
// of the tick before is what the caps go by), and the drops that touched each other are noted in touch (GLASS_RULES moltenMeetsMolten)
let tickAt = -1;
let moltenNow = 0;
let moltenLast = 0;
let beadsNow = 0;
let beadsLast = 0;
let madeDrops = 0; // made this tick
let madeBeads = 0;
const pairs = new Map(); // drop of molten glass -> the drops of it touching it, this tick

function sameTick() {
    if (tickAt === state.stepCounter) return;
    tickAt = state.stepCounter;
    moltenLast = moltenNow;
    beadsLast = beadsNow;
    moltenNow = beadsNow = madeDrops = madeBeads = 0;
    pairs.clear();
}

const roomForDrops = () => moltenLast + madeDrops < MOLTEN_CAP;
const live = b => b.customMeta && !b.customMeta.consumed;

// ---- Touching ------------------------------------------------------------------------------------------------
// The pair rules for molten glass meeting lava, water, acid, more molten glass, sand or something cold, and sand in
// lava (js/matter/pairs.js TOUCH_RULES; materials.js touchPair calls them): each gets the two in its row's order
export const GLASS_RULES = {
    moltenMeetsMolten(drop, other) {
        sameTick();
        const m = drop.customMeta;
        const om = other.customMeta;
        m.moltenNear = (m.moltenNear || 0) + 1;
        om.moltenNear = (om.moltenNear || 0) + 1;
        // Heat passes between them: the drops on a pool of lava keep the layer above them molten
        const q = (heatOf(om) - heatOf(m)) * SHARES;
        m.heat += q;
        om.heat -= q;
        notePair(drop, other);
        notePair(other, drop);
    },
    moltenOnLava(drop, lava) {
        const m = drop.customMeta;
        m.heat = Math.min(MOLTEN_HEAT, heatOf(m) + LAVA_WARMS);
        // (and molten glass as hot as lava keeps it molten as the lava around it would: materials.js coolLava)
        if (m.heat >= LAVA_KEPT) lava.customMeta.near = (lava.customMeta.near || 0) + 1;
    },
    // (acid is mostly water: it flashes off as steam, with a puff of fumes)
    moltenQuenched: (drop, water, contact, n) => quench(drop, water, n.acid),
    // (molten glass as hot as lava melts sand as lava does: a heap of sand on a pool melts from the bottom up)
    moltenOnSand(drop, sand) {
        if (heatOf(drop.customMeta) >= LAVA_KEPT) sandInLava(sand);
    },
    moltenChilled(drop) {
        const m = drop.customMeta;
        m.chill = (m.chill || 0) + CHILL * heatOf(m); // the floor, a wall, a plain thing: cold
    },
    sandInLava: grain => sandInLava(grain)
};

function notePair(a, b) {
    const list = pairs.get(a);
    if (list) list.push(b);
    else pairs.set(a, [b]);
}

// A drop of molten glass touching a thing of a material: it loses heat to it if that is colder, and gives it heat
// as lava would (materials.js touchLava), as hot as the drop is: glass in a pool of fresh molten glass goes on melting
export function moltenTouches(drop, b) {
    const m = drop.customMeta;
    const heat = heatOf(m);
    const other = b.customMeta.heat || 0;
    if (heat > other) m.chill = (m.chill || 0) + CHILL * (heat - other);
    return heat;
}

// A grain of sand on a thing this hot (materials.js touchSand)
export function heatSand(grain, heat) {
    if (heat <= SAND_HOT) return;
    const m = grain.customMeta;
    m.sandToGlass = (m.sandToGlass || 0) + (SAND_MELTS * Math.min(1, (heat - SAND_HOT) / SAND_HOT_SPAN));
    m.meltTouch = state.stepCounter;
}

function sandInLava(grain) {
    const m = grain.customMeta;
    m.sandToGlass = (m.sandToGlass || 0) + SAND_MELTS;
    m.meltTouch = state.stepCounter;
}

// A drop from a save, the brush or a black hole has no heat yet: it is as hot as fresh molten glass
function heatOf(m) {
    if (m.heat === undefined) m.heat = MOLTEN_HEAT;
    return m.heat;
}

// ---- Each tick ---------------------------------------------------------------------------------------------
// Every body, every tick (materials.js stepMaterials). Returns true for a drop of molten glass or a grain of sand,
// which the materials step has nothing more to do with.
// Molten glass's own tick (the registry's ownTick): it cools and sets
export function glassSets(b, meta) {
    sameTick();
    moltenNow++;
    coolDrop(b, meta);
}

// Sand's own tick: a grain heated past glass's melt turns
export function sandMelts(b, meta) {
    sameTick();
    if (meta.sandToGlass > 0) sandTick(b, meta);
}

// Every other body: beads are counted
export function glassTick(meta) {
    sameTick();
    if (meta.bead) beadsNow++;
}

function coolDrop(b, meta) {
    const heat = heatOf(meta) - COOLS * ((meta.moltenNear || 0) >= 2 ? POOL_KEEPS : 1) * bodyTime(b) - (meta.chill || 0);
    meta.heat = Math.max(0, heat);
    meta.moltenNear = 0;
    meta.chill = 0;
    if (heat < SETS) setDrop(b);
}

function sandTick(b, meta) {
    if (meta.meltTouch !== state.stepCounter) meta.sandToGlass = Math.max(0, meta.sandToGlass - SAND_FORGETS);
    if (meta.sandToGlass < 1 || !roomForDrops()) return;
    // It melts where it is, moving as it moved
    if (physicsRandom() < SAND_YIELD) {
        const drop = moltenDrop(b.position.x, b.position.y, (b.circleRadius || 3.6) * SAND_DROP, MOLTEN_HEAT);
        Body.setVelocity(drop, { x: b.velocity.x, y: b.velocity.y });
        addDrops(drop);
    }
    consumeBodies([b], false);
}

function moltenDrop(x, y, r, heat) {
    const drop = createDrop(x, y, MOLTEN_GLASS, r);
    Object.assign(drop.customMeta, { derived: true, wasConsumed: true, heat });
    madeDrops++;
    return drop;
}

// ---- Setting ---------------------------------------------------------------------------------------------
// A drop cool enough sets, with the drops touching it (and those touching them) that are nearly as cool: a bead, or
// a small lump of them
function setDrop(b) {
    const group = [b];
    const seen = new Set(group);
    for (let i = 0; i < group.length && group.length < BEAD_MOST; i++) {
        for (const d of pairs.get(group[i]) || []) {
            if (seen.has(d) || !live(d) || !(heatOf(d.customMeta) < SETS + JOINS)) continue;
            seen.add(d);
            group.push(d);
            if (group.length >= BEAD_MOST) break;
        }
    }
    if (beadsLast + madeBeads >= BEAD_CAP) {
        // No room for more beads: it goes into the glass around it
        consumeBodies(group, false);
        return;
    }
    const bead = makeBead(group);
    consumeBodies(group, false);
    worldAdd(bead);
}

// A body of glass where these drops were: a bead for one, a lump around them for more, with as much glass in it as
// they had. It keeps their heat (it glows dull red until it cools) and their motion.
function makeBead(group) {
    let vx = 0, vy = 0, heat = 0, area = 0;
    for (const d of group) {
        vx += d.velocity.x;
        vy += d.velocity.y;
        heat += heatOf(d.customMeta);
        area += Math.PI * d.circleRadius * d.circleRadius;
    }
    const n = group.length;
    let bead;
    if (n === 1) {
        const d = group[0];
        bead = Bodies.circle(d.position.x, d.position.y, d.circleRadius, { customMeta: {} });
    } else {
        const points = [];
        for (const d of group) {
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * Math.PI * 2 + d.id;
                points.push({ x: d.position.x + Math.cos(a) * d.circleRadius, y: d.position.y + Math.sin(a) * d.circleRadius });
            }
        }
        let poly = hull(points);
        // (the drops leave gaps between them: the lump is no bigger than the glass in them)
        const k = Math.sqrt(area / polyArea(poly));
        if (k < 1) {
            const c = centroidOf(poly);
            poly = poly.map(p => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k }));
        }
        bead = Body.create({ position: centroidOf(poly), vertices: poly });
        bead.customMeta = {};
    }
    asGlass(bead, heat / n);
    Body.setVelocity(bead, { x: vx / n, y: vy / n });
    return bead;
}

// Beads and lumps save (as a circle or a hull: scene/serialize.js); a shard is too small to break again
// (materials.js shatter) and, as glass shards are, is left out of saves
function asGlass(body, heat, shard = false) {
    Object.assign(body.customMeta, { derived: true, wasConsumed: true, bead: true });
    if (shard) body.customMeta.shard = true;
    applyMaterial(body, 'glass');
    body.customMeta.heat = heat;
    madeBeads++;
}

// Water on molten glass: the drop sets at once and cracks, a jagged shard of glass, still hot inside; the water
// boils off it
function quench(drop, water, acid = false) {
    if (!live(drop) || !live(water)) return;
    const r = drop.circleRadius;
    const points = [];
    for (let k = 0; k < 6; k++) {
        const a = ((k + (physicsRandom() - 0.5) * 0.7) / 6) * Math.PI * 2;
        const d = r * (0.75 + physicsRandom() * 0.45);
        points.push({ x: drop.position.x + Math.cos(a) * d, y: drop.position.y + Math.sin(a) * d });
    }
    const poly = hull(points);
    const shard = Body.create({ position: centroidOf(poly), vertices: poly });
    shard.customMeta = {};
    sameTick();
    asGlass(shard, heatOf(drop.customMeta) * 0.5, true);
    attachRough(shard, [poly], [], BREAK_STYLES.glass, physicsRandom, true); // its edges flash: it cracked
    Body.setVelocity(shard, { x: drop.velocity.x * 0.5, y: drop.velocity.y * 0.5 - 0.6 });
    consumeBodies([drop, water], false);
    worldAdd(shard);
    burstSparks(shard.position.x, shard.position.y, 3, ['#fde68a', '#e0f2fe'], 1.5);
    steam(shard.position.x, shard.position.y, 3);
    if (acid) emitGas('fumes', shard.position.x, shard.position.y, ACID_FUMES);
}

// The points' convex hull, in order round it (monotone chain)
function hull(points) {
    const p = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    const upper = [];
    for (const q of p) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
        lower.push(q);
    }
    for (let i = p.length - 1; i >= 0; i--) {
        const q = p[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
        upper.push(q);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
}

// ---- Glass bodies soften and melt ----------------------------------------------------------------------------
// A hot glass body, each tick (materials.js stepMaterials, for a material with meltsAt)
export function meltGlass(b, meta, mat) {
    // Fixed glass (a wall, the ground: other things rest on it) and a car's parts keep their shape, and their bounce
    if (b.isStatic || meta.terrain || meta.carWheel || meta.carLook) return;
    // (one that holds cells is soft by its surface, what touches things, and melts by its cells: stage 5e)
    const heat = b._grid ? surfaceHeat(b) : meta.heat || 0;
    soften(b, meta, mat, heat >= mat.softens || (!!meta.glassSoft && heat >= mat.softens - SOFT_EASES));
    if (b._grid) {
        if (roomForDrops()) meltByCells(b, meta, mat);
        return;
    }
    if (heat < mat.meltsAt || !roomForDrops()) return;
    // It melts inward from its surface: a share of its width by how thick it was (heat.js keeps that)
    const speed = Math.min(1, (heat - mat.meltsAt) / MELT_FULL);
    meta.glassMelt = Math.min(1, (meta.glassMelt || 0) + (2 * MELT_SPEED * speed * DT * bodyTime(b)) / thicknessOf(b));
    const want = 1 - meta.glassMelt;
    if (want <= MELT_GONE) {
        meltAway(b, meta);
        return;
    }
    const now = meta.shrunk || 1;
    if (want < now * (1 - MELT_STEP)) {
        const area = b.area;
        scaleBody(b, want / now);
        meta.shrunk = want;
        meta.meltDue = (meta.meltDue || 0) + (area - b.area) / DROP_AREA;
    }
    for (let n = 0; meta.meltDue >= 1 && n < DROPS_AT_ONCE && roomForDrops(); n++) {
        meta.meltDue -= 1;
        giveOff(b, heat);
    }
}

// Glass that holds cells melts from its surface in, where it is hot (grid.js meltSurface), as fast as a whole body
// does at that heat. Once 150 px² of it is gone it is made again from the cells left (burning.js reshapeFromCells),
// and drops of molten glass come from where the cells were, a drop for each DROP_AREA of them.
function meltByCells(b, meta, mat) {
    const g = b._grid;
    meltSurface(b, mat.meltsAt, MELT_FULL, MELT_SPEED * bodyTime(b), DT);
    if (!eatenDue(b)) return;
    if (g.gone >= g.n) {
        meltAway(b, meta);
        return;
    }
    const heat = Math.max(meta.hottest || 0, mat.meltsAt);
    const due = (meta.meltDue || 0) + (g.gone * g.cell * g.cell) / DROP_AREA;
    const spots = meltSpots(b, DROP_R, DROP_AREA);
    const vel = { x: b.velocity.x, y: b.velocity.y };
    const pieces = reshapeFromCells(b, meta, mat, takeAway);
    if (!pieces) return;
    for (const p of pieces) p.customMeta.meltDue = 0;
    // (the drops spread over where the cells were; with more spots than drops, every so many)
    let count = Math.floor(due);
    const keep = due - count;
    const every = spots.length / Math.max(1, count);
    for (let k = 0; k < count && spots.length > 0 && roomForDrops(); k++) {
        const at = spots[Math.min(spots.length - 1, Math.floor(k * every + physicsRandom() * every))];
        const drop = moltenDrop(at.x, at.y, DROP_R, Math.max(heat, SETS + JOINS));
        Body.setVelocity(drop, vel);
        addDrops(drop);
    }
    if (pieces.length > 0) pieces.reduce((a, p) => (p.area > a.area ? p : a)).customMeta.meltDue = keep;
}

// Soft glass doesn't bounce and grips; hard again, it is as its material is
function soften(b, meta, mat, soft) {
    // (a piece broken off soft glass has its meta but its material's bounce)
    if (!!meta.glassSoft === soft && (!soft || b.restitution === 0)) return;
    meta.glassSoft = soft;
    b.restitution = soft ? 0 : mat.restitution;
    b.friction = soft ? SOFT_FRICTION : mat.friction;
}

// What is left of it melts all at once: the drops it still owes and those it is
function meltAway(b, meta) {
    const owed = Math.max(1, Math.round((meta.meltDue || 0) + b.area / DROP_AREA));
    for (let n = 0; n < owed && roomForDrops(); n++) giveOff(b, meta.heat);
    meta.meltDue = 0;
    burstSparks(b.position.x, b.position.y, 6, ['#fde68a', '#fdba74'], 1.5);
    consumeBodies([b], true);
}

// A drop of molten glass off its surface, at a place round its outline, moving as that part of it moves
function giveOff(b, heat) {
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    const part = parts[Math.floor(physicsRandom() * parts.length)];
    const vs = part.vertices;
    const i = Math.floor(physicsRandom() * vs.length);
    const v = vs[i];
    const w = vs[(i + 1) % vs.length];
    const t = physicsRandom();
    const x = v.x + (w.x - v.x) * t;
    const y = v.y + (w.y - v.y) * t;
    const dx = x - b.position.x;
    const dy = y - b.position.y;
    const d = Math.hypot(dx, dy) || 1;
    const drop = moltenDrop(x + (dx / d) * DROP_R, y + (dy / d) * DROP_R, DROP_R, Math.max(heat, SETS + JOINS));
    const spin = b.angularVelocity;
    Body.setVelocity(drop, { x: b.velocity.x - spin * dy, y: b.velocity.y + spin * dx });
    addDrops(drop);
}

// ---- Rewind and Retry ----------------------------------------------------------------------------------------
// Each drop's heat, and how far each grain of sand and glass body has melted (with what it owes in drops: the
// melting group of js/matter/state.js)
export function glassSnapshot(all) {
    const group = rewindGroup('melting');
    const out = [];
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const m = b.customMeta;
        if (!m) continue;
        // (a drop's heat in the first place: a drop that is something else by the time it is put back takes it as
        // its melt, as it always has)
        if (m.fluidKind === MOLTEN_GLASS) {
            const v = new Float64Array(group.size);
            v[0] = heatOf(m);
            out.push([b, v]);
        } else if (m.glassMelt > 0 || m.sandToGlass > 0) {
            const v = new Float64Array(group.size);
            group.keep(m, v, 0);
            out.push([b, v]);
        }
    }
    return out;
}

// After the materials snapshot is put back (heat and size): drops as hot, sand and glass as far melted as then
export function restoreGlassSnapshot(snap, all) {
    const group = rewindGroup('melting');
    const melt = new Map();
    snap.forEach(([b, x]) => melt.set(b, x));
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const m = b.customMeta;
        if (!m) continue;
        const was = melt.get(b);
        if (m.fluidKind === MOLTEN_GLASS) {
            m.heat = was ? was[0] : MOLTEN_HEAT;
            continue;
        }
        if (m.glassMelt > 0 || m.sandToGlass > 0 || was) {
            if (was) group.putBack(m, was, 0);
            else group.blank(m);
        }
        const mat = MATERIALS[m.material];
        if (mat && mat.meltsAt) soften(b, m, mat, (m.heat || 0) >= mat.softens);
    }
}

// A level's Retry, a cleared canvas: nothing melted, drops fresh (materials.js resetMaterialState has put sizes back)
export function resetGlass(bodies) {
    const reset = retryOf('melting');
    bodies.forEach(b => {
        const m = b.customMeta;
        if (!m) return;
        if (m.fluidKind === MOLTEN_GLASS) m.heat = MOLTEN_HEAT;
        reset(m); // (what is set: js/matter/state.js, the melting group)
        const mat = MATERIALS[m.material];
        if (mat && mat.meltsAt) soften(b, m, mat, false);
    });
    pairs.clear();
}
