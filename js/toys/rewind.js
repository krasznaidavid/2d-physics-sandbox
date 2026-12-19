// Recording the last 10 seconds and scrubbing, replaying or resuming from them.
import { resetAccumulator } from '../loop.js';
import { Body, Composite, world, worldAdd, worldRemove, worldVersion } from '../core/engine.js';
import { state } from '../core/state.js';
import { openTimeRow, setTimeAvailable } from '../ui/timebar.js';
import { refreshJellyMembers } from '../physics/jelly.js';
import { detachConstraints } from './common.js';
import { jointAllIn } from '../physics/joint-bodies.js';
import { dispenserSnapshot, restoreDispenserSnapshot } from './dispensers.js';
import { electricSnapshot, restoreElectricSnapshot } from '../physics/electricity.js';
import { restoreWellSnapshot, wellSnapshot } from './holes/core.js';
import { dropFixedSwapsBefore, fixedSwapMark, forgetFixedSwaps, restoreFixedSwaps } from './holes/ground.js';
import { acidSnapshot, restoreAcid } from '../physics/acid.js';
import { blastSnapshot, restoreBlasts } from '../physics/blast.js';
import { addJointsInOrder } from '../physics/burning.js';
import { gasSnapshot, restoreGas } from '../physics/gas.js';
import { materialSnapshot, restoreMaterialSnapshot } from '../physics/materials.js';
import { MOTION, motionKeeper, reviver } from '../matter/state.js';
import { bodiesAndDrops } from '../physics/drops/index.js';
import { bodiesJumped } from '../physics/drops/particles.js';

export const REWIND_EVERY_STEPS = 2; // 30 snapshots per simulated second
const REWIND_MAX = 300; // 10 seconds
const REPLAY_RATE = 0.125; // snapshots per frame: 0.25x speed at 60 fps
let snapshotBodies = null;
let snapshotVersion = -1;
let spareData = null;
let lastRewindUiKey = '';

// Loose things, and the fixed ones that come and go: the crust on a lava pool (materials.js) and the pieces a fire
// cuts a fixed plank into as it burns along it (burning.js frontCut)
function comesAndGoes(b) {
    return !b.isStatic || (b.customMeta && (b.customMeta.crust || b.customMeta.cutFrom));
}

export function recordRewindSnapshot() {
    if (!snapshotBodies || snapshotVersion !== worldVersion()) {
        // Snapshots share one body list until something is added or removed. Fixed things are left out,
        // except those that come and go like loose things (comesAndGoes)
        snapshotBodies = bodiesAndDrops().filter(comesAndGoes);
        snapshotVersion = worldVersion();
    }
    const bodies = snapshotBodies;
    // Each body's moving numbers as float32 (declared in js/matter/state.js, the motion group: place, angle and
    // speeds). The array of the snapshot that last dropped off the far end is filled again, when it is the right size
    const row = MOTION.length;
    const keep = motionKeeper();
    const data = spareData && spareData.length === bodies.length * row ? spareData : new Float32Array(bodies.length * row);
    spareData = null;
    keep(bodies, data);
    // Heat, fires and fuses too (static bodies included: a burnt bridge comes back), the holes, and how
    // many fixed things a ground-eating hole has bitten so far (holes/ground.js puts those back); how far acid has
    // eaten things, and the gas (physics/gas.js keeps it every few snapshots)
    state.history.push({
        bodies, data, mat: materialSnapshot(), blast: blastSnapshot(), wells: wellSnapshot(), fixed: fixedSwapMark(), acid: acidSnapshot(),
        gas: gasSnapshot(), dispensers: dispenserSnapshot(), elec: electricSnapshot()
    });
    if (state.history.length > REWIND_MAX) {
        spareData = state.history.shift().data;
        // (what a hole ate before the oldest snapshot left can't be rewound to; a level's Retry still needs it)
        if (!state.challenge) dropFixedSwapsBefore(state.history[0].fixed);
    }
}

// index may be fractional: positions are blended between neighbouring snapshots for smooth slow-mo
export function restoreRewindSnapshot(index) {
    const len = state.history.length;
    if (len === 0) return;
    index = Math.max(0, Math.min(len - 1, index));
    const i0 = Math.floor(index);
    const i1 = Math.min(len - 1, i0 + 1);
    const snap = state.history[i0];
    const next = state.history[i1];
    const t = index - i0;
    const blend = t > 0.001 && next.bodies === snap.bodies;

    const inWorld = new Set(bodiesAndDrops());
    const inSnap = new Set(snap.bodies);
    const revive = [];
    const banish = [];
    const comeBack = reviver();
    // Eaten/melted things that hadn't been eaten yet at this moment come back...
    // (x, y, angle, vx, vy, spin: the order of the motion group in js/matter/state.js)
    for (let i = 0, o = 0; i < snap.bodies.length; i++, o += MOTION.length) {
        const b = snap.bodies[i];
        if (!inWorld.has(b)) {
            if (!(b.customMeta && b.customMeta.consumed)) continue; // erased or undone: stays gone
            comeBack(b.customMeta);
            revive.push(b);
        }
        const d = snap.data;
        const n = next.data;
        const lerp = k => (blend ? d[o + k] + (n[o + k] - d[o + k]) * t : d[o + k]);
        Body.setPosition(b, { x: lerp(0), y: lerp(1) });
        Body.setAngle(b, lerp(2));
        Body.setVelocity(b, { x: d[o + 3], y: d[o + 4] });
        Body.setAngularVelocity(b, d[o + 5]);
        b._portalLock = null;
    }
    // ...and ones that were already gone by then disappear again
    inWorld.forEach(b => {
        const meta = b.customMeta;
        if (meta && meta.wasConsumed && comesAndGoes(b) && !inSnap.has(b)) banish.push(b);
    });
    if (revive.length > 0) worldAdd(revive);
    if (banish.length > 0) {
        banish.forEach(b => { b.customMeta.consumed = true; });
        detachConstraints(new Set(banish));
        worldRemove(banish);
    }
    // Walls and ground a hole has eaten since are whole again (holes/ground.js), before the joints below:
    // what hung from them is joined to them again
    restoreFixedSwaps(snap.fixed);
    if (revive.length > 0) {
        // Joints and jelly springs come back with the bodies, if whatever they joined is there too
        const present = new Set(bodiesAndDrops());
        const joined = new Set(Composite.allConstraints(world));
        const back = [];
        revive.forEach(b => (b._lostConstraints || []).forEach(c => {
            if (joined.has(c) || !jointAllIn(c, present)) return;
            joined.add(c);
            back.push(c);
        }));
        if (back.length > 0) addJointsInOrder(back); // (a rope among the others where it was: physics/burning.js)
    }
    if (snap.mat) restoreMaterialSnapshot(snap.mat);
    restoreBlasts(snap.blast);
    restoreAcid(snap.acid);
    restoreGas(state.history, i0);
    if (snap.wells) restoreWellSnapshot(snap.wells);
    restoreDispenserSnapshot(snap.dispensers);
    restoreElectricSnapshot(snap.elec);
    const isBead = b => b.customMeta && b.customMeta.isJellyNode;
    if (revive.some(isBead) || banish.some(isBead)) refreshJellyMembers();
    bodiesJumped(); // (the liquid's solver: they jumped here, they didn't sweep through it)
    snapshotBodies = null;
    state.trails.clear();
    state.rewindCursor = index;
}

export function clearRewindHistory() {
    state.history = [];
    // With no snapshots left, eaten walls and ground can't be rewound to; a level keeps them for its Retry
    if (!state.challenge) forgetFixedSwaps();
    state.timePaused = false;
    state.rewindHeld = false;
    state.replaying = false;
    snapshotBodies = null;
    spareData = null;
    updateRewindUi(true);
}

export function pauseForRewind() {
    if (state.timePaused || state.history.length < 2) return false;
    state.timePaused = true;
    state.rewindCursor = state.history.length - 1;
    return true;
}

export function resumeFromRewind() {
    if (!state.timePaused) return;
    // The future after this point is dropped, like in a time-travel game
    state.history.length = Math.max(1, Math.min(state.history.length, Math.round(state.rewindCursor) + 1));
    restoreRewindSnapshot(state.history.length - 1);
    state.timePaused = false;
    state.replaying = false;
    state.rewindHeld = false;
    resetAccumulator();
    updateRewindUi(true);
}

export function startRewindHold() {
    if (!state.gravityEnabled) return;
    if (!state.timePaused && !pauseForRewind()) return;
    state.replaying = false;
    state.rewindHeld = true;
}

export function endRewindHold() {
    if (!state.rewindHeld) return;
    state.rewindHeld = false;
    resumeFromRewind();
}

export function startReplay() {
    if (!state.timePaused && !pauseForRewind()) return;
    if (state.rewindCursor >= state.history.length - 1) state.rewindCursor = 0;
    state.replaying = true;
    state.rewindHeld = false;
}

export function stepRewindPlayback() {
    if (state.rewindHeld) {
        restoreRewindSnapshot(Math.max(0, Math.floor(state.rewindCursor) - 1)); // 2x speed backwards
    } else if (state.replaying) {
        const target = state.rewindCursor + REPLAY_RATE;
        if (target >= state.history.length - 1) {
            resumeFromRewind();
        } else {
            restoreRewindSnapshot(target);
        }
    }
}

export function updateRewindUi(force) {
    const bar = document.getElementById('rewindBar');
    if (!bar) return;
    const len = state.history.length;
    const show = state.gravityEnabled && len > 15;
    const cursor = state.timePaused ? Math.round(state.rewindCursor) : len - 1;
    const key = `${show}|${len}|${cursor}|${state.timePaused}|${state.replaying}`;
    if (!force && key === lastRewindUiKey) return;
    lastRewindUiKey = key;
    setTimeAvailable(show);
    if (!show) return;
    if (state.timePaused) openTimeRow(); // rewinding (R held, say): the row shows where in time the world is
    const slider = document.getElementById('rewindSlider');
    slider.max = String(Math.max(0, len - 1));
    slider.value = String(cursor);
    const secondsBack = ((len - 1 - cursor) * REWIND_EVERY_STEPS) / 60;
    document.getElementById('rewindLabel').textContent = state.timePaused ? `-${secondsBack.toFixed(1)}s` : 'live';
    const resume = document.getElementById('rewindResumeBtn');
    resume.classList.toggle('bg-emerald-500/30', state.timePaused);
    resume.classList.toggle('bg-white/5', !state.timePaused);
}
