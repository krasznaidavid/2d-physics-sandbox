// What acid does to what it eats (docs/fire-and-materials.md, stage 4). fluids.js decides how fast a thing is
// eaten (corrode: its melt goes from 0 to 1); here, as it goes, the thing
//   - fizzes and gives off fumes (pale, harmless, gone in seconds: physics/gas.js), or hydrogen from metal,
//   - is eaten away where the acid is, in its cells (physics/grid.js meltAt, material grid stage 5d), and remade from
//     those left; a thing too small for cells shrinks, down to a fifth of its area, before the last of it goes,
//   - and leaves slag: grey-green grains (fluids.js FLUID_TYPES.slag) that settle like sand and stay, a grain for
//     every SLAG_GRAIN px² eaten, by its material. Wood blackens first, as it does in strong acid. Metal leaves
//     little: most of it goes into the acid as metal salts (which is why the drop is murkier: render/liquid-looks.js),
//     and the hydrogen coming off it lifts the slag near it and tumbles it aside, so it never seals the metal.
// A drop of acid is used up by what it eats: it goes once it has eaten its share (EATS: eats). Water thins it by
// steps and ash uses it up (fluids.js mixFluids). Gunpowder it eats grain by grain, and strong acid sets it off
// (fuels.js acidOnPowder). Stone and glass it doesn't touch (their acid is 0); ice it melts
// into water (fluids.js). Rewind and Retry put back how far each thing was eaten, and how much of each drop is used
// up and how strong it is.
import { Body, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { eatenDue, reshapeFromCells, scaleBody } from './burning.js';
import { gridable, meltAt } from './grid.js';
import { MATERIALS, takeAway } from './materials.js';
import { addDrops, createDrop } from './drops/index.js';
import { ACID_EATS } from '../matter/tables.js';
import { retryOf, rewindGroup } from '../matter/state.js';
import { BUDGETS, PRODUCTS } from '../matter/products.js';
import { etchAt, etches, pitsSnapshot, resetEtch, restorePits, setEtchingMaterials } from './etch.js';
import { baseArea, etchShape, etchShapeRestore, etchShapeSnapshot } from './etch-shape.js';
import { emitGas } from './gas.js';
import { upward } from './heat.js';
import { physicsRandom } from './random.js';

// By material (no material: plain; each kind's acidEats in js/matter/solids.js): px² of it a drop of acid eats before it is used up (a drop is about 55 px²:
// metal uses acid up fastest, as it does in life: it turns into metal salts and hydrogen); fumes it gives off, by
// area eaten (metal gives hydrogen); slag it leaves (metal's mostly dissolves into the acid: little is left)
const EATS = ACID_EATS; // (each kind's acidEats: js/matter)
const FUMES_PER_AREA = 0.02; // a 40x40 block of wood gives 32 in all
const HYDROGEN_PER_AREA = 0.08; // a 40x40 block of metal gives 128, a pool of 24 drops eats about half of one: a
// cupful pops
const BLACKENS = 10; // wood is black once a tenth of it is eaten
const SHRINKS_TO = 0.2; // share of its area left when it is eaten through (then it goes)
const SHRINK_STEP = 0.08; // it is made smaller once it is due to lose this share of its width (each change builds
// its Box2D body again)
const SHRINKS_AT_ONCE = 6; // things made smaller in one step at most
const SLAG_GRAIN = 260; // px² eaten (by the material's slag) for each grain: a 40x40 block of metal leaves 7
const SLAG_R = 3.2; // px (sand's are 3.6)
const SLAG_CAP = BUDGETS.slag; // grains of slag in the world at most
const SLAG_AT_ONCE = 4; // grains a thing leaves in one step at most (the rest later)
// Hydrogen coming off metal that is being eaten lifts the slag lying near it: a push, not a gas (the bubbles drawn
// are etch-fizz.js's)
const BUBBLE_REACH = 18; // px: slag this near a spot where metal was just bitten is pushed
const BUBBLE_LIFT = 1.4; // px a step: how fast a grain is thrown up (against gravity), at most; each gets 0.5 to 1 of it
const BUBBLE_SIDE = 1; // px a step: ...and aside, away from the spot, at most
const BUBBLES_MAX = 24; // spots kept in one step (the rest of the bites that step push nothing more)

const eaten = new Set(); // everything acid has bitten since the scene began (for Rewind and Retry)
const spending = new Set(); // every drop of acid that has eaten something (for Rewind and Retry)
const bitten = new Map(); // bitten this step -> where
let slag = []; // the grains made (counted for the cap)
let bubbling = []; // x, y of each spot where metal was bitten this step (hydrogen came off it)

const kindOf = meta => EATS[meta.material] || EATS.plain;
setEtchingMaterials(Object.keys(EATS).filter(k => EATS[k].etches));

// px² of b before anything ate it: what it is eaten against (so it isn't eaten faster as it goes). A thing worn
// where it is wet (etch-shape.js): its shape before; one made smaller: its size before
export function wholeAreaOf(b) {
    const meta = b.customMeta;
    const base = etches(b) ? baseArea(b) : 0;
    if (base > 0) return base;
    if (meta.wholeArea > 0) return meta.wholeArea; // (one acid eats by its cells: how big it was at the first bite)
    const shrunk = meta.shrunk || 1;
    return b.area / (shrunk * shrunk);
}

// A piece cut from a thing acid is eating (etch-shape.js): Rewind and Retry keep how far it is eaten, as they do
// for what acid has bitten
export function markEaten(b) {
    eaten.add(b);
}

// The drop of acid ate area px² of b: it goes once it has eaten its share (b null: area is the share itself)
export function spendAcid(drop, b, area) {
    const m = drop.customMeta;
    m.acidSpent = (m.acidSpent || 0) + (b ? area / kindOf(b.customMeta).eats : area);
    spending.add(drop);
    if (m.acidSpent >= 1) state.pendingDissolve.add(drop);
}

// What a drop has eaten spreads through the acid it lies against, as dissolved metal salts do: a pool clouds over
// as one (render/liquid-looks.js), and the drops in its middle, that never touch what it eats, are used up too. But
// a drop is used up (and goes) only by eating: what spreads fills the others no further than SHARED_UP_TO.
const SHARES = 0.3; // share of the difference between two drops lying against each other that evens out, each pass
// of soakStep (fluids.js: every 8 steps)
const SHARED_UP_TO = 0.9; // acidSpent: a drop takes no more than this from the others

// Two drops of acid lying against each other (fluids.js soakStep): what they have eaten evens out a little
export function shareSpent(a, b) {
    const ma = a.customMeta;
    const mb = b.customMeta;
    const sa = ma.acidSpent || 0;
    const sb = mb.acidSpent || 0;
    const [hi, lo] = sa > sb ? [ma, mb] : [mb, ma];
    const low = lo.acidSpent || 0;
    const move = Math.min((((hi.acidSpent || 0) - low) * SHARES) / 2, SHARED_UP_TO - low);
    if (!(move > 1e-4)) return;
    hi.acidSpent -= move;
    lo.acidSpent = low + move;
    spending.add(a);
    spending.add(b);
}

const WEAKEST = 0.25; // acid thinned weaker than this is sour water (fluids.js mixFluids)
const ASH_NEUTRALISES = 0.25; // share of a drop of acid a grain of ash uses up

// A drop of water thinned this drop of acid (fluids.js mixFluids): it is half as strong (it eats half as fast) and
// half of what was left of it went into the water. True once it is too weak to be acid: it turns to sour water.
export function thinAcid(drop) {
    const m = drop.customMeta;
    m.strength = (m.strength || 1) / 2;
    m.acidSpent = 1 - (1 - (m.acidSpent || 0)) / 2;
    spending.add(drop);
    return m.strength < WEAKEST;
}

// A grain of ash met a drop of acid: ash is alkaline, so the two fizz, the grain goes and some of the acid is used up
export function acidMeetsAsh(drop, grain) {
    state.pendingDissolve.add(grain);
    spendAcid(drop, null, ASH_NEUTRALISES);
    fizz(grain.position, 4);
}

// Gunpowder in acid (fuels.js acidOnPowder): the saltpetre dissolves, so a grain fizzes away into fumes and uses
// the acid up as it goes; strong acid heats it too, and it lights (fuels.js). A drop eats POWDER_PER_DROP grains.
const POWDER_PER_DROP = 3;

// A drop of acid lay on a grain of powder for a tick in which it ate share of the grain (of 1: all of it)
export function acidOnGrain(drop, grain, share) {
    spendAcid(drop, null, share / POWDER_PER_DROP);
    emitGas('fumes', grain.position.x, grain.position.y, share * grain.area * FUMES_PER_AREA * 1.2);
    if (physicsRandom() < 0.3) fizz(grain.position, 1);
}

function fizz(at, n) {
    for (let k = 0; k < n && state.particles.length < 600; k++) {
        state.particles.push({
            x: at.x + (Math.random() - 0.5) * 8, y: at.y, vx: (Math.random() - 0.5) * 0.4, vy: -0.4 - Math.random() * 0.6,
            life: 0.7, color: 'rgba(236, 252, 203, 0.8)', size: 1.6, decay: 0.04
        });
    }
}

// share of b eaten just now, by the drop of acid touching it at `at` (fluids.js corrode)
export function acidBite(b, share, at, drop) {
    if (!(share > 0)) return;
    const meta = b.customMeta;
    const kind = kindOf(meta);
    const area = (share * wholeAreaOf(b)) / (meta.fragile || 1); // (of it whole; a fragile thing, a crate,
    // is hollow: there is less of it to eat)
    eaten.add(b);
    spendAcid(drop, b, area);
    if (kind.hydrogen) {
        emitGas('hydrogen', at.x, at.y, area * HYDROGEN_PER_AREA);
        if (bubbling.length < BUBBLES_MAX * 2) bubbling.push(at.x, at.y);
    } else emitGas('fumes', at.x, at.y, area * FUMES_PER_AREA * kind.fumes);
    if (kind.blackens) meta.blackened = Math.min(1, (meta.blackened || 0) + share * BLACKENS);
    meta.slagDue = (meta.slagDue || 0) + (area * kind.slag) / SLAG_GRAIN;
    if (kind.etches && etches(b)) etchAt(b, at, drop.position, area);
    // (a thing with cells is eaten where the acid is, cell by cell: material grid stage 5d. Metal keeps its pits.)
    else if (cellEaten(b, meta)) {
        if (!(meta.wholeArea > 0)) meta.wholeArea = wholeAreaOf(b);
        meltAt(b, at.x, at.y, (share * meta.wholeArea) / b.area); // (its cells are what is left of it)
    }
    bitten.set(b, { x: at.x, y: at.y });
    fizz(at, 2); // (a few bubbles rising off it)
}

// What acid eats cell by cell (material grid stage 5d): what holds cells (not the ground) but a car's parts, jelly
// and the golden ball; fixed pieces too (a wooden gate)
function cellEaten(b, meta) {
    return !meta.carWheel && !meta.carLook && !meta.isJellyNode && !meta.isHero && (!!b._grid || gridable(b));
}

// Fixed things (walls, the ground), a car's parts, jelly and the golden ball keep their size
function shrinkable(b, meta) {
    return !b.isStatic && !meta.terrain && !meta.carWheel && !meta.carLook && !meta.isJellyNode && !meta.isHero;
}

function roomForSlag() {
    if (slag.length > SLAG_CAP / 2) slag = slag.filter(s => !s.customMeta.consumed);
    return SLAG_CAP - slag.length;
}

function makeSlag(x, y, out) {
    const grain = createDrop(x, y, PRODUCTS.slag, SLAG_R);
    grain.customMeta.derived = true;
    grain.customMeta.wasConsumed = true;
    out.push(grain);
    slag.push(grain);
}

// The hydrogen that came off metal this step throws the slag near it up and aside, so grains settle somewhere else
// and the metal stays bare where the acid is eating it (with no gravity, straight away from the spot)
function liftSlag() {
    const up = upward();
    const ux = up ? (up.vertical ? 0 : up.up) : 0;
    const uy = up ? (up.vertical ? up.up : 0) : 0;
    const reach2 = BUBBLE_REACH * BUBBLE_REACH;
    for (let n = 0; n < slag.length; n++) {
        const grain = slag[n];
        if (grain.customMeta.consumed) continue;
        for (let i = 0; i < bubbling.length; i += 2) {
            const dx = grain.position.x - bubbling[i];
            const dy = grain.position.y - bubbling[i + 1];
            if (dx * dx + dy * dy > reach2) continue;
            const d = Math.hypot(dx, dy) || 1;
            const lift = up ? BUBBLE_LIFT : 0;
            const side = BUBBLE_SIDE * (0.5 + 0.5 * physicsRandom());
            const power = 0.5 + 0.5 * physicsRandom();
            // (aside is along the surface the grain lies on: across the way up)
            const sx = up ? (up.vertical ? Math.sign(dx) || 1 : 0) : dx / d;
            const sy = up ? (up.vertical ? 0 : Math.sign(dy) || 1) : dy / d;
            Body.setVelocity(grain, {
                x: grain.velocity.x + (ux * lift + sx * side) * power,
                y: grain.velocity.y + (uy * lift + sy * side) * power
            });
            break;
        }
    }
    bubbling.length = 0;
}

// Each step, after the acid has bitten (loop.js): the slag owed, and things made smaller
export function flushAcid() {
    if (bitten.size === 0) return;
    const fresh = [];
    let shrinks = 0;
    bitten.forEach((at, b) => {
        const meta = b.customMeta;
        if (meta.consumed) return; // (eaten through: acidGone)
        // Its slag, where the acid is
        for (let n = 0; n < SLAG_AT_ONCE && meta.slagDue >= 1 && roomForSlag() > 0; n++) {
            meta.slagDue -= 1;
            const dx = at.x - b.position.x;
            const dy = at.y - b.position.y;
            const d = Math.hypot(dx, dy) || 1;
            makeSlag(at.x + (dx / d) * SLAG_R + (physicsRandom() - 0.5) * 4, at.y + (dy / d) * SLAG_R + (physicsRandom() - 0.5) * 4, fresh);
        }
        // Worn away where it is wet (etch-shape.js), or in its cells (remade from those left), or else smaller all
        // over, by how much is eaten
        if (etches(b) && etchShape(b)) return;
        if (b._grid && b._grid.eaten) {
            if (eatenDue(b)) {
                if (b._grid.gone >= b._grid.n) state.pendingDissolve.add(b); // (eaten through: acidGone)
                else reshapeFromCells(b, meta, MATERIALS[meta.material] || {}, takeAway);
            }
            return;
        }
        if (!shrinkable(b, meta) || shrinks >= SHRINKS_AT_ONCE) return;
        // (a piece of one eaten by its cells, too small to hold cells, goes on shrinking from the size it is)
        const now = meta.wholeArea > 0 ? Math.sqrt(b.area / meta.wholeArea) : meta.shrunk || 1;
        const want = Math.sqrt(1 - (1 - SHRINKS_TO) * Math.min(1, meta.melt || 0));
        if (want > now * (1 - SHRINK_STEP)) return;
        scaleBody(b, want / now);
        meta.shrunk = want;
        shrinks++;
    });
    bitten.clear();
    if (bubbling.length > 0) liftSlag();
    if (fresh.length > 0) addDrops(fresh);
}

// b is eaten through (fluids.js processDissolves): the last of it goes to fumes (or hydrogen) and slag, across
// where it was. Returns the grains, for the caller to put in the world.
export function acidGone(b) {
    if (!eaten.has(b)) return [];
    const meta = b.customMeta;
    const kind = kindOf(meta);
    const left = b.area / (meta.fragile || 1); // (what is left of it: all of it, for a fixed thing)
    if (kind.hydrogen) emitGas('hydrogen', b.position.x, b.position.y, left * HYDROGEN_PER_AREA);
    else emitGas('fumes', b.position.x, b.position.y, left * FUMES_PER_AREA * kind.fumes);
    let due = (meta.slagDue || 0) + (left * kind.slag) / SLAG_GRAIN;
    meta.slagDue = 0;
    const out = [];
    const bb = b.bounds;
    while (due > 0 && roomForSlag() > 0 && out.length < 12) {
        if (due < 1 && physicsRandom() >= due) break;
        due -= 1;
        const x = bb.min.x + (bb.max.x - bb.min.x) * (0.2 + 0.6 * physicsRandom());
        const y = bb.min.y + (bb.max.y - bb.min.y) * (0.2 + 0.6 * physicsRandom());
        makeSlag(x, y, out);
    }
    return out;
}

// ---- Rewind and Retry ---------------------------------------------------------------------------------------
// How far each thing acid has bitten was eaten at this moment (its size too, for things with no material:
// materials.js keeps the size of the rest)
// and how much of each drop was used up. A row: [body, its numbers (the eaten or the acid group of
// js/matter/state.js), and for an eaten thing its size, pits and shape, which this module keeps itself]
export function acidSnapshot() {
    if (eaten.size === 0 && spending.size === 0) return null;
    const ate = rewindGroup('eaten');
    const acid = rewindGroup('acid');
    const out = [];
    eaten.forEach(b => {
        const m = b.customMeta;
        const v = new Float64Array(ate.size);
        ate.keep(m, v, 0);
        out.push([b, v, m.shrunk || 1, pitsSnapshot(b), etchShapeSnapshot(b)]);
    });
    spending.forEach(d => {
        const v = new Float64Array(acid.size);
        acid.keep(d.customMeta, v, 0);
        out.push([d, v]);
    });
    return out;
}

export function restoreAcid(snap) {
    bitten.clear();
    bubbling.length = 0;
    if (eaten.size === 0 && spending.size === 0) return;
    const then = new Map();
    if (snap) snap.forEach(row => then.set(row[0], row));
    const ate = rewindGroup('eaten');
    const acid = rewindGroup('acid');
    spending.forEach(d => {
        const row = then.get(d);
        if (row) acid.putBack(d.customMeta, row[1], 0);
        else acid.blank(d.customMeta); // (not used or thinned yet then: whole again)
    });
    eaten.forEach(b => {
        const m = b.customMeta;
        // (not bitten yet then: whole again)
        const row = then.get(b);
        const [, , shrunk, pits, shape] = row || [b, null, 1, null, null];
        if (row) ate.putBack(m, row[1], 0);
        else ate.blank(m);
        restorePits(b, pits);
        etchShapeRestore(b, shape);
        const now = m.shrunk || 1;
        if (!m.material && Math.abs(now - shrunk) > 1e-6) {
            scaleBody(b, shrunk / now);
            m.shrunk = shrunk;
        }
    });
}

// Nothing eaten (a level's Retry: things are whole again, materials.js resets their size; a cleared canvas)
export function resetAcid() {
    const eatenReset = retryOf('eaten'); // (what is set: js/matter/state.js)
    const acidReset = retryOf('acid');
    eaten.forEach(b => eatenReset(b.customMeta));
    spending.forEach(d => acidReset(d.customMeta));
    eaten.forEach(b => etchShapeRestore(b, null));
    resetEtch();
    eaten.clear();
    spending.clear();
    bitten.clear();
    bubbling.length = 0;
    slag = [];
}
