// Removing things: undo, clear and the eraser.
import { exitChallenge, isLockedInChallenge, reclaimChallengePiece, refundChallengePiece } from '../challenges/challenge.js';
import { Body, Composite, Constraint, world, worldAdd, worldClear, worldRemove } from '../core/engine.js';
import { state } from '../core/state.js';
import { rebuildArenaBoundaries } from '../physics/arena.js';
import { recordPoseSnapshot, wakeAllBodies, wakeBody } from '../physics/body-utils.js';
import { erasePickupAt } from '../editor/level.js';
import { redoGoalEdit, undoGoalEdit } from '../tools/select-goal.js';
import { getUserBodyAtPoint, linkCollisionGroups, localToWorld } from '../physics/queries.js';
import { isPulley, jointAllIn, jointTouches } from '../physics/joint-bodies.js';
import { distanceToRope, makeWheelPin, pulleyPath, pulleysInWorld, snappedRopes, wheelPinOf } from '../physics/pulley-joints.js';
import { setFixed } from '../physics/body-props.js';
import { autoSaveScene } from './serialize.js';
import { clearWells, removeWell, restoreWell } from '../toys/holes/core.js';
import { horizonOf } from '../toys/holes/size.js';
import { clearRewindHistory } from '../toys/rewind.js';
import { showToast } from '../ui/toast.js';
import { clearBlasts } from '../physics/blast.js';
import { markTakenAway, unmarkTakenAway } from '../physics/burning.js';
import { rejoinFire, resetMaterialState } from '../physics/materials.js';
import { rejoinGrid } from '../physics/grid.js';
import {
    redoEdits, redoHoleEdit, redoMirror, redoPose, redoScale, undoEdits, undoHoleEdit, undoMirror, undoPose, undoScale
} from '../tools/select.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

// Returns the joints that went with the removed bodies
function removeEntities(bodiesToRemove = [], constraintsToRemove = [], jellyGroupToRemove = null, thrusterToRemove = null) {
    let orphanConstraints = [];
    if (constraintsToRemove.length > 0) {
        worldRemove(constraintsToRemove);
        markTakenAway(constraintsToRemove); // (not fire's to put back: physics/burning.js)
    }
    if (bodiesToRemove.length > 0) {
        const bodySet = new Set(bodiesToRemove);
        // Remove any constraints attached to deleted bodies (a pulley's with any of its wheels)
        orphanConstraints = Composite.allConstraints(world).filter(c => jointTouches(c, bodySet));
        if (orphanConstraints.length > 0) {
            worldRemove(orphanConstraints);
            markTakenAway(orphanConstraints);
        }
        bodiesToRemove.forEach(b => {
            state.initialSnapshots.delete(b.id);
            state.trails.delete(b.id);
        });
        state.thrusters = state.thrusters.filter(t => !bodySet.has(t.body));
        worldRemove(bodiesToRemove);
    }
    if (jellyGroupToRemove) {
        state.jellyGroups = state.jellyGroups.filter(g => g !== jellyGroupToRemove);
    }
    if (thrusterToRemove) {
        state.thrusters = state.thrusters.filter(t => t !== thrusterToRemove);
    }
    // Whatever rested on (or hung from) the removed things must fall again
    if (bodiesToRemove.length > 0 || constraintsToRemove.length > 0) {
        wakeAllBodies();
    }
    return orphanConstraints;
}

// Undone actions, newest last, for Redo. Each remembers how the history looked right after it was undone:
// once something new has been done since, the redo list is out of date and is dropped.
function redoIsStale(rec) {
    const h = state.actionHistory;
    return rec.historyLen !== h.length || rec.historyTop !== h[h.length - 1];
}

function dropStaleRedo() {
    const stack = state.redoStack;
    if (stack.length > 0 && redoIsStale(stack[stack.length - 1])) stack.length = 0;
}

export function undoLastAction() {
    while (state.actionHistory.length > 0) {
        dropStaleRedo();
        const entry = state.actionHistory.pop();
        const orphans = removeEntities(entry.bodies || [], entry.constraints || [], entry.jellyGroup || null, entry.thruster || null);
        if (entry.jellyGroups) state.jellyGroups = state.jellyGroups.filter(g => !entry.jellyGroups.includes(g));
        if (entry.attractor) removeWell(entry.attractor, 'undone');
        if (entry.portal) state.portals = state.portals.filter(pp => pp !== entry.portal);
        if (entry.edits) undoEdits(entry);
        if (entry.pose) undoPose(entry); // the Select tool moved or turned things...
        if (entry.scale) undoScale(entry); // ...or scaled them...
        if (entry.mirror) undoMirror(entry); // ...or mirrored them
        if (entry.attractors) entry.attractors.forEach(w => removeWell(w, 'undone'));
        if (entry.holeEdit) undoHoleEdit(entry); // the Select tool changed or moved a hole...
        if (entry.holeDeleted) restoreWell(entry.holeDeleted); // ...or deleted it
        if (entry.goalEdit) undoGoalEdit(entry); // the level editor's goal zone, moved or resized
        if (entry.wheelMove) shiftWheel(entry.wheelMove.wheel, entry.wheelMove.before); // the Pulley tool moved a wheel
        if (entry.deleted) restoreDeleted(entry.deleted);
        refundChallengePiece(entry);
        const h = state.actionHistory;
        state.redoStack.push({ entry, orphans, historyLen: h.length, historyTop: h[h.length - 1] });
        showToast('Undid last action');
        autoSaveScene();
        return;
    }
    showToast('Nothing left to undo');
}

// What one drag of the pointer added (a pour of liquid, a spray of shapes) as one undo step: the entries pushed
// since the history was `from` long are joined into one. Only plain additions are joined; with anything else
// among them the history is left as it is.
const ADDED_KEYS = new Set(['bodies', 'constraints', 'jellyGroup', 'jellyGroups', 'thruster', 'thrusters']);

export function joinActionsSince(from) {
    const h = state.actionHistory;
    if (from < 0 || h.length - from < 2) return;
    const parts = h.slice(from);
    if (!parts.every(e => Object.keys(e).every(k => ADDED_KEYS.has(k)))) return;
    const joined = { bodies: [], constraints: [], jellyGroups: [], thrusters: [] };
    for (const e of parts) {
        joined.bodies.push(...(e.bodies || []));
        joined.constraints.push(...(e.constraints || []));
        joined.jellyGroups.push(...(e.jellyGroups || []), ...(e.jellyGroup ? [e.jellyGroup] : []));
        joined.thrusters.push(...(e.thrusters || []), ...(e.thruster ? [e.thruster] : []));
    }
    h.splice(from, parts.length, joined);
}

export function redoLastAction() {
    dropStaleRedo();
    const rec = state.redoStack.pop();
    if (!rec) {
        showToast('Nothing to redo');
        return;
    }
    const { entry } = rec;
    if (!reclaimChallengePiece(entry)) {
        state.redoStack.push(rec);
        return;
    }
    // Things a black hole ate or acid melted before the undo stay gone
    const bodies = (entry.bodies || []).filter(b => !(b.customMeta && b.customMeta.consumed));
    if (bodies.length > 0) {
        worldAdd(bodies);
        bodies.forEach(recordPoseSnapshot);
    }
    // Joints come back only if all they hold is there (both ends, a pulley's wheels)
    const present = new Set(bodiesAndDrops());
    const joints = [...new Set([...(entry.constraints || []), ...rec.orphans])].filter(c => jointAllIn(c, present));
    if (joints.length > 0) {
        worldAdd(joints);
        unmarkTakenAway(joints);
    }
    [entry.jellyGroup, ...(entry.jellyGroups || [])].forEach(g => {
        if (g && !state.jellyGroups.includes(g)) state.jellyGroups.push(g);
    });
    if (entry.attractor) restoreWell(entry.attractor);
    if (entry.portal) state.portals.push(entry.portal);
    if (entry.thruster && present.has(entry.thruster.body)) state.thrusters.push(entry.thruster);
    (entry.thrusters || []).forEach(t => { if (present.has(t.body)) state.thrusters.push(t); });
    if (entry.edits) redoEdits(entry);
    if (entry.pose) redoPose(entry);
    if (entry.scale) redoScale(entry);
    if (entry.mirror) redoMirror(entry);
    (entry.attractors || []).forEach(restoreWell);
    if (entry.holeEdit) redoHoleEdit(entry);
    if (entry.holeDeleted) removeWell(entry.holeDeleted, 'erased');
    if (entry.goalEdit) redoGoalEdit(entry);
    if (entry.wheelMove) shiftWheel(entry.wheelMove.wheel, entry.wheelMove.after);
    if (entry.deleted) removeDeleted(entry.deleted);
    state.actionHistory.push(entry);
    wakeAllBodies();
    showToast('Redid last action');
    autoSaveScene();
}

export function clearCanvas(silent = false) {
    worldClear();
    state.actionHistory = [];
    state.redoStack = [];
    state.initialSnapshots.clear();
    state.jellyGroups = [];
    state.thrusters = [];
    state.trails.clear();
    state.particles = [];
    state.grabbedBody = null;
    state.jointStart = null;
    state.thrusterStart = null;
    state.pulleyDrag = null;
    clearWells();
    state.portals = [];
    state.portalPending = null;
    state.shockwaves = [];
    clearBlasts();
    snappedRopes.length = 0;
    state.pendingDissolve.clear();
    resetMaterialState([]);
    state.noteStart = null;
    clearRewindHistory();
    if (state.challenge) exitChallenge();
    rebuildArenaBoundaries();
    if (!silent) {
        showToast('Canvas Cleared');
        autoSaveScene();
    }
}

// Removes bodies as the eraser would (a jelly goes whole, a car's body takes the car with it), as one undo
// step: Undo puts them back with their joints, jellies and rockets
export function removeBodies(bodies) {
    const out = new Set(bodies.filter(b => !isLockedInChallenge(b)));
    for (const b of [...out]) {
        const meta = b.customMeta || {};
        if (meta.carLook && meta.carLook.type !== 'trailer') {
            Composite.allBodies(world).forEach(o => { if (o.customMeta && o.customMeta.car === meta.car) out.add(o); });
        }
    }
    const jellyGroups = state.jellyGroups.filter(g => g.nodes.some(n => out.has(n)));
    jellyGroups.forEach(g => g.nodes.forEach(n => out.add(n)));
    if (out.size === 0) return 0;
    const deleted = { bodies: [...out], constraints: [], jellyGroups, thrusters: state.thrusters.filter(t => out.has(t.body)) };
    deleted.constraints = removeDeleted(deleted);
    state.actionHistory.push({ bodies: [], constraints: [], deleted });
    autoSaveScene();
    return out.size;
}

function removeDeleted(deleted) {
    const joints = removeEntities(deleted.bodies, deleted.constraints, null, null);
    state.jellyGroups = state.jellyGroups.filter(g => !deleted.jellyGroups.includes(g));
    return joints;
}

function restoreDeleted(deleted) {
    // (what the laser cut was taken out as consumed: tools/laser.js)
    deleted.bodies.forEach(b => { if (b.customMeta) b.customMeta.consumed = false; });
    worldAdd(deleted.bodies);
    deleted.bodies.forEach(b => {
        recordPoseSnapshot(b);
        rejoinGrid(b); // (its cells, and its fire, as they were when it went)
        rejoinFire(b);
    });
    const present = new Set(bodiesAndDrops());
    const joints = deleted.constraints.filter(c => jointAllIn(c, present));
    if (joints.length > 0) {
        worldAdd(joints);
        unmarkTakenAway(joints);
    }
    deleted.jellyGroups.forEach(g => { if (!state.jellyGroups.includes(g)) state.jellyGroups.push(g); });
    deleted.thrusters.forEach(t => { if (!state.thrusters.includes(t)) state.thrusters.push(t); });
    wakeAllBodies();
}

// A rope taken hold of and tied again (tools/pulley.js): rope goes into the world in old's place, as one undo
// step. Undo takes rope out and puts old back; Redo the other way. In a level it is the piece old was (the step
// carries old's stroke, so no piece is spent, refunded or cost again); pulleyAction is the drag that would make
// rope, for the recorder (which passes by the step whose rope is gone: dev/levelai/actions.js).
export function replaceRope(old, rope, pulleyAction) {
    const h = state.actionHistory;
    let made = null;
    for (let i = h.length - 1; i >= 0 && !made; i--) if ((h[i].constraints || []).includes(old)) made = h[i];
    const deleted = { bodies: [], constraints: [old], jellyGroups: [], thrusters: [] };
    removeDeleted(deleted);
    worldAdd(rope);
    const entry = { bodies: [], constraints: [rope], deleted, pulleyAction };
    if (made && made.challengeStroke) entry.challengeStroke = made.challengeStroke;
    h.push(entry);
    for (const b of [old.bodyA, old.bodyB, rope.bodyA, rope.bodyB]) if (b) wakeBody(b);
    autoSaveScene();
}

// ---- A wheel moved by the Pulley tool (tools/pulley.js) --------------------------------------------------------
// A wheel's place is { x, y, fixed, on, pin, onX, onY }: its middle, whether it is fixed, the loose body it rides on
// (null: none), the pin that holds it there and where that body was then. Moved, it is as a wheel placed afresh at
// the new spot would be: fixed on empty space or on something fixed, riding on something loose. Its ropes are made
// as much longer or shorter as their way round it has become, so a taut rope stays taut and nothing is hauled or
// dropped by the move (a slack one keeps its slack). Undo and Redo move it the same way, so they haul nothing
// either, whatever has happened since.

// Puts wheel in place: fixed or loose, its old pin out and this place's in, colliding with all but what it rides on
function putWheel(wheel, place) {
    // (what it rode on may be gone by the time a move is undone, burnt or blown up: then it is loose there)
    const on = place.on && Composite.allBodies(world).includes(place.on) ? place.on : null;
    const pin = wheelPinOf(wheel);
    if (pin && pin !== place.pin) {
        worldRemove(pin);
        markTakenAway([pin]);
    }
    setFixed(wheel, place.fixed);
    // (on a body that has moved since, where its pin now is)
    const carried = !!on && (on.position.x !== place.onX || on.position.y !== place.onY);
    Body.setPosition(wheel, carried
        ? { x: on.position.x + place.pin.pointB.x, y: on.position.y + place.pin.pointB.y }
        : { x: place.x, y: place.y });
    Body.setVelocity(wheel, { x: 0, y: 0 });
    Body.setAngularVelocity(wheel, 0);
    wheel.collisionFilter.group = 0;
    if (on) {
        linkCollisionGroups(wheel, on);
        if (!Composite.allConstraints(world).includes(place.pin)) {
            worldAdd(place.pin);
            unmarkTakenAway([place.pin]);
        }
        wakeBody(on);
    }
    if (wheel.isStatic) state.initialSnapshots.delete(wheel.id);
    else recordPoseSnapshot(wheel); // (where Reset Pose puts it back)
    wakeBody(wheel);
}

// Puts wheel in place and takes its ropes' lengths along. Returns those ropes.
function shiftWheel(wheel, place) {
    if (!Composite.allBodies(world).includes(wheel)) return [];
    const ropes = pulleysInWorld().filter(c => c.via.includes(wheel));
    const slack = ropes.map(c => {
        const path = pulleyPath(c);
        return path ? Math.max(0, c.length - path.length) : null;
    });
    putWheel(wheel, place);
    ropes.forEach((c, i) => {
        const path = slack[i] === null ? null : pulleyPath(c);
        if (path) c.length = path.length + slack[i];
        for (const b of [c.bodyA, c.bodyB]) if (b) wakeBody(b);
    });
    return ropes;
}

// Moves wheel so its middle is at (x, y), riding on `on` if that is a loose body, as one undo step. Returns the
// step (its wheelMove.ropes: the ropes over the wheel), so the tool can say how its pieces would be made now
// (wheelMove.actions, for the recorder).
export function moveWheel(wheel, x, y, on) {
    const pin = wheelPinOf(wheel);
    const held = pin ? pin.bodyB : null;
    const before = {
        x: wheel.position.x, y: wheel.position.y, fixed: wheel.isStatic, on: held, pin,
        onX: held ? held.position.x : 0, onY: held ? held.position.y : 0
    };
    const loose = !!on && !on.isStatic;
    const after = {
        x, y, fixed: !loose, on: loose ? on : null, pin: loose ? makeWheelPin(wheel, on, x, y) : null,
        onX: loose ? on.position.x : 0, onY: loose ? on.position.y : 0
    };
    const ropes = shiftWheel(wheel, after);
    const entry = { bodies: [], constraints: [], wheelMove: { wheel, before, after, ropes, actions: [] } };
    state.actionHistory.push(entry);
    autoSaveScene();
    return entry;
}

export function eraseAtPoint(pt) {
    const radius = Math.max(14, state.brushSize);

    if (erasePickupAt(pt, radius)) {
        autoSaveScene();
        return;
    }

    // 0. Gravity wells and portals near the pointer
    for (let i = state.attractors.length - 1; i >= 0; i--) {
        const well = state.attractors[i];
        if (well.levelLocked && state.challenge) continue;
        if (Math.hypot(well.x - pt.x, well.y - pt.y) <= radius + Math.max(18, horizonOf(well))) {
            removeWell(well, 'erased');
            autoSaveScene();
            return;
        }
    }
    for (let i = state.portals.length - 1; i >= 0; i--) {
        const pair = state.portals[i];
        if (pair.levelLocked && state.challenge) continue;
        if (Math.hypot(pair.a.x - pt.x, pair.a.y - pt.y) <= pair.r || Math.hypot(pair.b.x - pt.x, pair.b.y - pt.y) <= pair.r) {
            state.portals.splice(i, 1);
            autoSaveScene();
            return;
        }
    }
    if (state.portalPending && Math.hypot(state.portalPending.x - pt.x, state.portalPending.y - pt.y) <= state.portalPending.r) {
        state.portalPending = null;
        return;
    }

    // 1. Check thrusters near pointer
    for (let i = state.thrusters.length - 1; i >= 0; i--) {
        const t = state.thrusters[i];
        if (t.levelLocked && state.challenge) continue; // a level's own rockets stay
        const wp = localToWorld(t.body, t.localPos);
        if (Math.hypot(wp.x - pt.x, wp.y - pt.y) <= radius + 8) {
            state.thrusters.splice(i, 1);
            autoSaveScene();
            return;
        }
    }

    // 2. Check constraints near pointer (a pulley's rope near any of its strands; a wheel's own pin is passed by,
    // so the wheel itself is erased, and its rope with it)
    const constraints = Composite.allConstraints(world);
    for (let i = constraints.length - 1; i >= 0; i--) {
        const c = constraints[i];
        if (c.customMeta && c.customMeta.wheelPin) continue;
        // (a level's own ropes stay, as its wheels do: they are locked bodies)
        if (isPulley(c) && state.challenge && state.challenge.levelConstraints.includes(c)) continue;
        let near;
        if (isPulley(c)) {
            // (not over one of its wheels: that is the wheel, and the rope goes with it)
            near = distanceToRope(c, pt) <= radius && !c.via.some(w => Math.hypot(w.position.x - pt.x, w.position.y - pt.y) < w.circleRadius);
        } else {
            const pA = Constraint.pointAWorld(c);
            const pB = Constraint.pointBWorld(c);
            const midX = (pA.x + pB.x) / 2;
            const midY = (pA.y + pB.y) / 2;
            near = Math.hypot(midX - pt.x, midY - pt.y) <= radius || Math.hypot(pA.x - pt.x, pA.y - pt.y) <= radius;
        }
        if (near) {
            // If part of a jelly group, remove the entire jelly group cleanly
            const jg = state.jellyGroups.find(g => g.nodes.includes(c.bodyA) || g.nodes.includes(c.bodyB));
            if (jg) {
                removeEntities(jg.nodes, [], jg, null);
            } else {
                worldRemove(c);
                markTakenAway([c]);
                wakeBody(c.bodyA);
                wakeBody(c.bodyB);
            }
            autoSaveScene();
            return;
        }
    }

    // 3. Check user bodies near pointer
    const hitBody = getUserBodyAtPoint(pt, true);
    if (hitBody && !isLockedInChallenge(hitBody)) {
        const jg = state.jellyGroups.find(g => g.nodes.includes(hitBody));
        const meta = hitBody.customMeta || {};
        if (jg) {
            removeEntities(jg.nodes, [], jg, null);
        } else if (meta.carLook && meta.carLook.type !== 'trailer') {
            // A car's body takes the whole car with it (erasing near an axle or the hitch takes just that joint)
            removeEntities(Composite.allBodies(world).filter(b => b.customMeta && b.customMeta.car === meta.car), [], null, null);
        } else {
            removeEntities([hitBody], [], null, null);
        }
        autoSaveScene();
    }
}
