// Liquid and sand dispensers: drag to place one pouring the way of the drag (a click pours straight down). While
// the simulation runs it drips drops of its material at the set rate, each drop as big as its volume, until it has
// poured as many drops as its capacity. A dispenser is a body (meta.dispenser: { kind, volume, rate, capacity,
// size, remaining, carry }), saved, undone, erased and moved as any other; size is what the Select tool scaled it
// by. Its drops are derived pieces: a level's Retry clears them and Rewind takes them away again. Acid and lava
// leave it alone (its own puddle would eat it). Its settings are changed through setDispenserField, from the
// tool's panel and the Select panel alike (ui/dispenser-panel.js). render/dispensers.js draws it, and joins the
// newest drops of a liquid to the nozzle so they read as one pour (streamOf keeps them).
import { Body, Composite, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { DISPENSER_KINDS, GRAINY } from '../matter/tables.js';
import { rewindGroup } from '../matter/state.js';
import { recordPoseSnapshot } from '../physics/body-utils.js';
import { createPrimitiveShape } from '../physics/factories.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { physicsRandom } from '../physics/random.js';
import { makeDrop } from './holes/matter.js';
import { addDrops, countDrops } from '../physics/drops/index.js';

export const DISPENSER_W = 40; // the tank, along the way it pours...
export const DISPENSER_H = 46; // ...and across
export const NOZZLE_LEN = 12; // the cone's painted length past the tank
// What a dispenser pours (the kinds with dispensed: water, sand, acid, lava, ash, oil, gunpowder), and what it pours
// as grains, a trickle, not a jet (pouredAsGrains: sand, ash, gunpowder)
export { DISPENSER_KINDS, GRAINY };
export const DISPENSER_DEFAULT_ANGLE = Math.PI / 2; // a click pours straight down

const BASE_RADIUS = 4.2; // a drop at volume 1 (a water drop at the brush's default size, 14 * 0.3)
const PUSH_SPEED = 2.2; // px a step a fresh drop is pushed out of the nozzle at 15 a second...
const PUSH_BY_RATE = 0.6; // ...and this much more at 60 a second: a faster pour is a stronger jet
const SPREAD = 0.05; // radians either way a liquid's drop leaves at...
const GRAIN_SPREAD = 0.12; // ...and a grain's
const STEP_RATE = 60; // physics steps a second: the rate is drops a second
const MOST_PER_STEP = 2; // even a rate set past the sliders' limit can't flood one step
const MOST_LIVE = 1500; // dispensed drops in the world at once: past this every dispenser waits
const STREAM = 10; // newest drops a dispenser keeps for its pour's look

// What each setting may be: the panel's sliders, and what a level may fix (editor/level.js)
export const DISPENSER_LIMITS = {
    volume: { min: 0.5, max: 2.5, step: 0.1, plain: 1 },
    rate: { min: 1, max: 60, step: 1, plain: 15 },
    capacity: { min: 10, max: 500, step: 10, plain: 120 }
};
// The settings a dispenser is made with: what the panel changes and a save, a copy or an undo keeps. The rest of
// meta.dispenser is how far it has poured, and size is the Select tool's.
export const DISPENSER_FIELDS = ['kind', 'volume', 'rate', 'capacity'];
// The Dispenser tool's settings as a level hands them to its player unless it says otherwise (challenges/
// challenge.js), and as the level editor leaves them out of a level's toolSettings
export const PLAIN_DISPENSER_SETTINGS = {
    dispenserKind: 'water',
    dispenserVolume: DISPENSER_LIMITS.volume.plain,
    dispenserRate: DISPENSER_LIMITS.rate.plain,
    dispenserCapacity: DISPENSER_LIMITS.capacity.plain
};

// How the nozzle points: the way of the drag, or straight down for a click
export function dispenserAngle(from, to) {
    return Math.hypot(to.x - from.x, to.y - from.y) >= 10 ? Math.atan2(to.y - from.y, to.x - from.x) : DISPENSER_DEFAULT_ANGLE;
}

function kindOf(kind) {
    return DISPENSER_KINDS.includes(kind) ? kind : 'water';
}

const clamp = (v, { min, max }) => Math.max(min, Math.min(max, v));

// One setting, kept within its limits. A new capacity keeps what has been poured: a tank half-way through a run
// that is made bigger pours the difference, one made smaller than what it has poured is empty.
export function setDispenserField(d, field, value) {
    if (field === 'kind') {
        d.kind = kindOf(value);
        return;
    }
    const limits = DISPENSER_LIMITS[field];
    if (!limits || !Number.isFinite(value)) return;
    if (field !== 'capacity') {
        d[field] = clamp(value, limits);
        return;
    }
    const poured = Math.max(0, (d.capacity || 0) - (d.remaining || 0));
    d.capacity = Math.round(clamp(value, limits));
    d.remaining = Math.max(0, d.capacity - poured);
    if (d.remaining === 0) d.carry = 0;
}

// The tank full again (the Select panel's Refill, a new run, Reset Pose, a level's Retry, a save)
export function refillDispenser(d) {
    d.remaining = Math.max(0, Math.round(d.capacity || 0));
    d.carry = 0;
}

// How big it is drawn and pours from: 1 as placed, more or less once the Select tool has scaled it
export const sizeOf = d => (d && d.size > 0 ? d.size : 1);

export function makeDispenser(p, angle) {
    const kind = kindOf(state.dispenserKind);
    const body = createPrimitiveShape('rectangle', p.x, p.y, DISPENSER_W, DISPENSER_H, FLUID_TYPES[kind].color, state.dispenserFixed);
    if (!body) return null;
    const d = { kind, volume: 1, rate: 15, capacity: 120, size: 1, remaining: 0, carry: 0 };
    setDispenserField(d, 'volume', state.dispenserVolume);
    setDispenserField(d, 'rate', state.dispenserRate);
    d.capacity = Math.round(clamp(state.dispenserCapacity, DISPENSER_LIMITS.capacity));
    refillDispenser(d);
    body.customMeta.dispenser = d;
    body.customMeta.acidProof = true;
    if (angle) Body.rotate(body, angle);
    recordPoseSnapshot(body);
    return body;
}

// The radius of a dispenser's drops, the speed they leave the nozzle at (px a step), and where they appear: this
// far from the dispenser's middle along the way it points. The aiming ghost works out the same (render/dispensers.js).
export const dropRadius = d => Math.max(1.6, BASE_RADIUS * Math.max(0.2, d.volume || 1));
export const pourSpeed = d => PUSH_SPEED * (1 + PUSH_BY_RATE * Math.max(0, Math.min(1, ((d.rate || 0) - 15) / 45)));
export const mouthOf = d => (DISPENSER_W / 2 + NOZZLE_LEN) * sizeOf(d) + dropRadius(d) + 1;
// How fast the head of the stream really leaves: a drop born overlapping the one before shoves it on, so a fast pour
// of big drops carries further than one drop would (measured: up to a third more speed at 60 a second, volume 2)
export function streamSpeed(d) {
    const speed = pourSpeed(d);
    const gap = (speed * STEP_RATE) / Math.max(1, d.rate || 0);
    const overlap = Math.max(0, Math.min(1, 1 - gap / (2 * dropRadius(d))));
    return speed * (1 + 0.4 * overlap);
}

// The newest drops a dispenser poured, newest first (for its look: they may have gone since)
const streams = new WeakMap();

// What poured at the last step, for its sound (audio/pour-sound.js): { kind, rate, volume } a dispenser that still
// had some left and wasn't held back by MOST_LIVE. Empty once none pours.
const NONE = Object.freeze([]);
let flowing = NONE;
export const pouringNow = () => flowing;
export function streamOf(b) {
    return streams.get(b) || null;
}

// Each physics step (loop.js): pour out of every dispenser that still has some left. The drops spawn just past
// the nozzle, pushed the way it points with a little spread. Too many dispensed drops in the world, and they wait.
export function applyDispensers(all) {
    let spawned = null;
    let taps = null;
    let live = countDrops(meta => meta.dispensed && !meta.consumed);
    for (let i = 0; i < all.length; i++) {
        const meta = all[i].customMeta;
        if (!meta || meta.dispensed) continue;
        if (meta.dispenser && !meta.consumed) (taps || (taps = [])).push(all[i]);
    }
    flowing = NONE;
    if (!taps) return;
    for (const b of taps) {
        const d = b.customMeta.dispenser;
        if (!(d.remaining > 0)) {
            d.carry = 0;
            continue;
        }
        if (live < MOST_LIVE && d.rate > 0) (flowing === NONE ? (flowing = []) : flowing).push({ kind: kindOf(d.kind), rate: d.rate, volume: d.volume || 1 });
        const perStep = Math.min(MOST_PER_STEP, Math.max(0, d.rate || 0) / STEP_RATE);
        d.carry = Math.min(MOST_PER_STEP, Math.max(0, d.carry || 0) + perStep);
        let n = 0;
        while (d.carry >= 1 - 1e-9 && d.remaining > 0 && n < MOST_PER_STEP && live < MOST_LIVE) {
            d.carry -= 1;
            d.remaining -= 1;
            n++;
            live++;
            const drop = spawnDrop(b, d);
            if (!drop) continue;
            (spawned || (spawned = [])).push(drop);
            const stream = streams.get(b) || [];
            stream.unshift(drop);
            if (stream.length > STREAM) stream.length = STREAM;
            streams.set(b, stream);
        }
        if (d.remaining <= 0) d.carry = 0;
    }
    if (spawned) addDrops(spawned);
}

function spawnDrop(b, d) {
    const kind = kindOf(d.kind);
    const grainy = GRAINY.includes(kind);
    const r = dropRadius(d);
    const dx = Math.cos(b.angle);
    const dy = Math.sin(b.angle);
    const turn = (physicsRandom() - 0.5) * 2 * (grainy ? GRAIN_SPREAD : SPREAD);
    const ax = dx * Math.cos(turn) - dy * Math.sin(turn);
    const ay = dx * Math.sin(turn) + dy * Math.cos(turn);
    // Out of the nozzle's mouth: a liquid as one narrow jet, grains a little wider
    const across = (physicsRandom() - 0.5) * r * (grainy ? 1.6 : 0.7);
    const out = mouthOf(d);
    const x = b.position.x + dx * out - dy * across;
    const y = b.position.y + dy * out + dx * across;
    const drop = makeDrop(kind, x, y, r);
    if (!drop) return null;
    drop.customMeta.dispensed = true; // (counted against MOST_LIVE)
    const speed = pourSpeed(d) * (0.95 + 0.1 * physicsRandom());
    Body.setVelocity(drop, { x: ax * speed, y: ay * speed });
    return drop;
}

// Every dispenser back to a full tank (a new run of the simulation, Reset Pose, a level's Retry)
export function resetDispensers() {
    const all = Composite.allBodies(world);
    for (let i = 0; i < all.length; i++) {
        const d = all[i].customMeta && all[i].customMeta.dispenser;
        if (d) refillDispenser(d);
    }
}

// ---- Rewind -------------------------------------------------------------------------------------------------
// How much each dispenser had left at this moment, so scrubbing back fills its tank back up (the dispenser group
// of js/matter/state.js: a row is [body, its fields])
export function dispenserSnapshot() {
    const group = rewindGroup('dispenser');
    const all = Composite.allBodies(world);
    let out = null;
    for (let i = 0; i < all.length; i++) {
        const d = all[i].customMeta && all[i].customMeta.dispenser;
        if (!d) continue;
        const v = new Array(group.size);
        group.keep(d, v, 0);
        (out || (out = [])).push([all[i], v]);
    }
    return out;
}

export function restoreDispenserSnapshot(snap) {
    if (!snap) return;
    const group = rewindGroup('dispenser');
    for (let i = 0; i < snap.length; i++) {
        const [b, v] = snap[i];
        const d = b.customMeta && b.customMeta.dispenser;
        if (!d) continue;
        group.putBack(d, v, 0);
    }
}
