// A hole that eats the ground: it bites through walls and terrain too.
// (holes/core.js says what a hole is, which hooks a feature has and how to keep things on a hole.)
//
// A hole with the trait (eatsGround) bites fixed things the way it bites big loose ones, and what is left
// stays fixed where it was: toys/wells.js does the biting (swallowIntoWells and biteBody), terrain/dig.js
// cuts the earth under terrain. Fixed things don't fall in, so a hole that stands still eats only what its
// starving reach gets to: it carves a crater as wide as its disc and stops; one on the move cuts a tunnel.
//
// This module sets the pace of that, and remembers every fixed thing a hole has eaten, so that Rewind and
// a level's Retry can put it back: Rewind's snapshots leave fixed bodies out, and Retry only knows the
// level's moving pieces.
import { Composite, world, worldAdd, worldRemove } from '../../core/engine.js';
import { lowGraphics } from '../../core/settings.js';
import { state } from '../../core/state.js';
import { surfaceFill } from '../../terrain/surfaces.js';
import { detachConstraints } from '../common.js';
import { jointAllIn, jointTouches } from '../../physics/joint-bodies.js';
import { bodiesAndDrops } from '../../physics/drops/index.js';

// ---- The pace ----------------------------------------------------------------------------------------
// Loose things are bitten 20 times a second as they are pulled into the core. Fixed ones go slower:
export const FIXED_BITE_GAP = 6; // steps between bites of one fixed thing the core touches: 10 a second
export const FIXED_FAR_GAP = 22; // steps a hole chews after a far bite of something fixed: its reach holds still
const TUNNEL_STEP = 0.5; // a hole on the move bites again once it has gone this share of its bite's size

// Steps until a fixed thing just bitten can be bitten again. A hole on the move doesn't wait the whole
// gap: it bites again before it has left the room its last bite made, so its tunnel has no gaps.
export function fixedBiteWait(well, biteSize) {
    const speed = Math.hypot(well.vx || 0, well.vy || 0);
    if (speed < 0.01) return FIXED_BITE_GAP;
    return Math.max(1, Math.min(FIXED_BITE_GAP, Math.floor((biteSize * TUNNEL_STEP) / speed)));
}

// ---- What was eaten, for Rewind and Retry --------------------------------------------------------------
// Each bite of something fixed is a swap: the bodies that went (out) for the ones left in their place
// (left; none when it went whole), with the joints the first had (joints) and the ones made for the second
// in their stead (moved). The swaps are kept in the order they happened. The first `done` of them are in
// the world now, the rest have been taken back by Rewind (and are done again when it scrubs forwards).
// Swaps are counted from the first one ever: `dropped` of them are no longer kept.
let swaps = [];
let done = 0;
let dropped = 0;

// A hole bit something fixed: `out` has just left the world (consumeBodies), `left` took its place
export function noteFixedSwap(out, left, moved = []) {
    // Whatever Rewind took back and time has since moved on from can't come again
    if (done < swaps.length) swaps.length = done;
    const joints = [];
    out.forEach(b => (b._lostConstraints || []).forEach(c => { if (!joints.includes(c)) joints.push(c); }));
    swaps.push({ out, left, joints, moved, hidden: null, back: null });
    done = swaps.length;
}

// How many swaps have happened so far: Rewind keeps this number with each snapshot
export function fixedSwapMark() {
    return dropped + done;
}

function putIn(bodies, joints) {
    if (bodies.length === 0) return;
    bodies.forEach(b => { b.customMeta.consumed = false; });
    worldAdd(bodies);
    // Their joints too, where the other end is there: the ones they had at the swap, and any they lost
    // when they were last taken out
    const present = new Set(bodiesAndDrops());
    const joined = new Set(Composite.allConstraints(world));
    const back = [];
    const add = c => {
        if (joined.has(c) || !jointAllIn(c, present)) return;
        joined.add(c);
        back.push(c);
    };
    const these = new Set(bodies);
    joints.forEach(c => { if (jointTouches(c, these)) add(c); });
    bodies.forEach(b => (b._lostConstraints || []).forEach(add));
    if (back.length > 0) worldAdd(back);
}

function takeOut(bodies) {
    if (bodies.length === 0) return;
    bodies.forEach(b => { b.customMeta.consumed = true; });
    detachConstraints(new Set(bodies));
    worldRemove(bodies);
}

// Takes a swap back: the leftovers go, what was eaten is whole again. Only what is still as the swap left
// it is touched: a leftover the player erased since stays erased.
function undo(swap) {
    const inWorld = new Set(bodiesAndDrops());
    swap.hidden = swap.left.filter(b => inWorld.has(b));
    takeOut(swap.hidden);
    swap.back = swap.out.filter(b => !inWorld.has(b) && b.customMeta.consumed);
    putIn(swap.back, swap.joints);
}

function redo(swap) {
    const inWorld = new Set(bodiesAndDrops());
    takeOut((swap.back || []).filter(b => inWorld.has(b)));
    putIn((swap.hidden || []).filter(b => !inWorld.has(b)), swap.moved);
}

// The fixed things as they were when `mark` swaps had happened (Rewind going to a snapshot)
export function restoreFixedSwaps(mark) {
    if (mark === undefined) return;
    const to = Math.max(0, Math.min(swaps.length, mark - dropped));
    while (done > to) undo(swaps[--done]);
    while (done < to) redo(swaps[done++]);
}

// Swaps from before `mark` can't be rewound to any more (Rewind's oldest snapshot is from after them):
// they, and the bodies they hold on to, are let go
export function dropFixedSwapsBefore(mark) {
    const n = Math.min(done, mark - dropped);
    if (!(n > 0)) return;
    swaps.splice(0, n);
    done -= n;
    dropped += n;
}

// Every fixed thing the holes ate is back, and the leftovers are gone (a level's Retry)
export function bringBackEatenFixed() {
    while (done > 0) undo(swaps[--done]);
    dropped += swaps.length;
    swaps = [];
}

// Nothing is remembered any more: the scene was cleared, or a level begins
export function forgetFixedSwaps() {
    dropped += swaps.length;
    swaps = [];
    done = 0;
}

// ---- Looks -------------------------------------------------------------------------------------------
const DUST_PER_BITE = 7; // puffs of dirt where a bite of earth is taken

export const groundFeature = {
    // Earth and sand have no material to break like: their bites go up in dust, which the hole draws in
    ate(meal) {
        const well = meal.well;
        if (!well.eatsGround || !meal.bite) return;
        const meta = meal.body.customMeta;
        if (!meta || !meta.terrain || meta.material) return;
        const color = surfaceFill(meta.terrain.surface);
        const count = lowGraphics() ? 2 : DUST_PER_BITE;
        // Between the bite and the core, so it is seen to come off the ground
        for (let i = 0; i < count && state.particles.length < 600; i++) {
            const k = 0.5 + Math.random() * 0.6;
            const angle = Math.random() * Math.PI * 2;
            const speed = 0.3 + Math.random() * 1.4;
            state.particles.push({
                x: well.x + (meal.x - well.x) * k + (Math.random() - 0.5) * 16,
                y: well.y + (meal.y - well.y) * k + (Math.random() - 0.5) * 16,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                life: 1,
                color,
                size: 2.5 + Math.random() * 3,
                decay: 0.014,
                grow: true,
                streak: false,
                well
            });
        }
    }
};
