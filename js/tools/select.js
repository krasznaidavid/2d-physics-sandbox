// The Select tool: click an object to select it, shift-click to add or drop one, drag across empty space
// for a box that selects everything in it. Dragging a selected object moves the whole selection. A black
// or white hole can be selected too, one at a time and never together with objects: a click on its core
// picks it even with an object under it, a click on the rest of it only where no object is in the way.
// In the level editor the goal zone can be selected too, alone, to move and resize it (tools/select-goal.js).
// The panel (ui/select-panel.js) edits what is selected; every edit is one undo step.
import { Composite, world } from '../core/engine.js';
import { ctx } from '../core/canvas.js';
import { state } from '../core/state.js';
import { restoreProps, snapshotProps } from '../physics/body-props.js';
import { pointInBody } from '../physics/queries.js';
import { WORLD } from '../core/view.js';
import { mirrorBodies, moveBodies, poseOf, putPose, samePose, scaleBodies, scaleLimits, turnBodies } from '../physics/transform.js';
import {
    beginScale, beginTurn, dragScale, dragTurn, drawFrame, frameOf, handleUnder, onScaleHandle, onTurnHandle, showHandleCursor
} from './select-frame.js';
import { autoSaveScene } from '../scene/serialize.js';
import { drawGoalSelection, goalHandleCursor, goalPointerDown, goalPointerMove, goalPointerUp, goalSelected } from './select-goal.js';
import { TRAIT_NAMES, markWellStart, removeWell, setTrait } from '../toys/holes/core.js';
import { horizonOf, lookSizeOf } from '../toys/holes/size.js';
import { allDrops, bodiesAndDrops } from '../physics/drops/index.js';

const CORE_SLACK = 4; // px around a hole's core that still count as a click on it
const GLOW_REACH = 1.5; // where no object is in the way, a click this many times a hole's size from its centre picks it
const RING_GAP = 6; // px between a selected hole's glow and its selection ring
const AIM_REACH = 2.6; // a jet's arrow reaches this many times the hole's size from its centre
const AIM_TAIL = 1.5; // ...and the faint other half of the axis this many

// What can be selected: not the arena walls or the golden ball. Drops of liquid or sand can be selected to
// move or delete them, but the panel's settings (material, fixed, sliders, colour) leave them alone.
function selectable(b) {
    const m = b.customMeta;
    return !!m && !m.isArenaBound && !m.isHero && !m.consumed;
}

// What the panel's settings change: everything but drops
export function editable(b) {
    return !b.customMeta.isFluid;
}

const PUDDLE_REACH = 1.6; // drops this many times their radii apart count as one puddle

// A click on a drop takes the whole puddle it is part of: the drops of its kind that touch it, and so on
function puddleOf(drop) {
    const kind = drop.customMeta.fluidKind;
    const drops = allDrops().filter(b => b.customMeta.fluidKind === kind && selectable(b));
    const r = b => b.circleRadius || b.customMeta.radius || 4;
    const cell = 2 * PUDDLE_REACH * Math.max(...drops.map(r));
    const grid = new Map();
    const key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    for (const d of drops) {
        const k = key(d.position.x, d.position.y);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(d);
    }
    const out = new Set([drop]);
    const todo = [drop];
    while (todo.length > 0) {
        const a = todo.pop();
        const cx = Math.floor(a.position.x / cell);
        const cy = Math.floor(a.position.y / cell);
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
            for (let gy = cy - 1; gy <= cy + 1; gy++) {
                for (const b of grid.get(`${gx},${gy}`) || []) {
                    if (out.has(b)) continue;
                    const reach = PUDDLE_REACH * (r(a) + r(b));
                    if (Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y) <= reach) {
                        out.add(b);
                        todo.push(b);
                    }
                }
            }
        }
    }
    return [...out];
}

// A jelly is selected whole
function withGroups(bodies) {
    const out = new Set(bodies);
    for (const jg of state.jellyGroups) {
        if (jg.nodes.some(n => out.has(n))) jg.nodes.forEach(n => out.add(n));
    }
    return [...out];
}

function bodyAt(pt) {
    const all = bodiesAndDrops();
    for (let i = all.length - 1; i >= 0; i--) {
        const b = all[i];
        if (selectable(b) && pointInBody(b, pt)) return b;
    }
    return null;
}

// The selection, without anything erased, eaten or undone since
export function selection() {
    if (state.selection.length === 0) return state.selection;
    const present = new Set(bodiesAndDrops());
    const kept = state.selection.filter(b => present.has(b) && !b.customMeta.consumed);
    if (kept.length !== state.selection.length) setSelection(kept);
    return state.selection;
}

function announce() {
    window.dispatchEvent(new CustomEvent('gravity-sketch:selection'));
}

export function setSelection(bodies) {
    state.selection = bodies;
    if (bodies.length > 0) {
        dropHole(); // objects, a hole or the goal, never two of them
        state.goalSelected = false;
    }
    announce();
}

export function clearSelection() {
    if (state.selection.length > 0 || state.selectedHole || state.goalSelected || state.selectDrag) {
        letGoOfHole(state.selectDrag);
        state.selectDrag = null;
        dropHole();
        state.goalSelected = false;
        setSelection([]);
    }
}

// The level editor's goal zone, selected alone
function selectGoal() {
    dropHole();
    state.selection = [];
    state.goalSelected = true;
    announce();
}

export function selectAll() {
    setSelection(withGroups(bodiesAndDrops().filter(selectable)));
}

// ---- A selected hole ------------------------------------------------------------------------------

// Not a level's own holes, and not a shot from the hole gun (gone in a moment)
function holeSelectable(well) {
    return !(well.levelLocked && state.challenge) && !well.shot;
}

// The hole a click at pt picks, the newest first. onCore: only a click on its core counts (what it takes
// to win over an object under the pointer); otherwise anywhere on the hole as it is drawn, out to where
// its glow fades.
function holeAt(pt, onCore) {
    const wells = state.attractors;
    for (let i = wells.length - 1; i >= 0; i--) {
        const well = wells[i];
        if (!holeSelectable(well)) continue;
        const r = onCore ? horizonOf(well) + CORE_SLACK : lookSizeOf(well) * GLOW_REACH;
        if (Math.hypot(well.x - pt.x, well.y - pt.y) <= r) return well;
    }
    return null;
}

// The selected hole, or null: also once it has been erased, undone, eaten up by the simulation or
// locked into a level
export function selectedHole() {
    const well = state.selectedHole;
    if (!well) return null;
    if (state.attractors.includes(well) && holeSelectable(well)) return well;
    dropHole();
    announce();
    return null;
}

export function selectHole(well) {
    if (state.selectedHole !== well) dropHole();
    state.selectedHole = well;
    state.selection = [];
    state.goalSelected = false;
    announce();
}

function dropHole() {
    endHoleEdit();
    state.selectedHole = null;
}

// A hole stays in the hand while the Select tool drags it (toys/holes/core.js: held) and is put down
// standing still, as dragged objects are: Select places a hole, the Grab tool is the one that throws it
function letGoOfHole(drag) {
    if (!drag || drag.mode !== 'hole' || !drag.moved) return;
    const well = drag.well;
    delete well.held;
    if (well.vx) well.vx = 0;
    if (well.vy) well.vy = 0;
}

// What the panel changes on a hole, and what a drag does. Everything else on it is the simulation's.
const PANEL_FIELDS = ['mode', 'strength', 'swallow', 'spin', 'jetAngle', ...TRAIT_NAMES];
const PLACE_FIELDS = ['x', 'y', 'anchorX', 'anchorY'];

function holeFields(well, keys) {
    const out = {};
    keys.forEach(k => { if (well[k] !== undefined) out[k] = well[k]; });
    return out;
}

// Sets the named fields as they are in `fields`; one that is missing there is taken off the hole
function putHoleFields(well, keys, fields) {
    keys.forEach(k => {
        if (fields[k] === undefined) delete well[k];
        else well[k] = fields[k];
    });
}

// One change to the selected hole, as the panel's controls name it: 'mode', 'strength', 'swallow', 'spin',
// 'jetAngle', or a trait's name with true or false. A field at its default is left off the hole (spin 1,
// a trait that is off, a jet angle without jets), so a hole changed back to plain is exactly a plain hole.
export function setHoleField(field, value) {
    const well = selectedHole();
    if (!well) return;
    if (field === 'spin') {
        if (value === 1) delete well.spin;
        else well.spin = value;
    } else if (field === 'jetAngle') {
        if (well.jets) well.jetAngle = value;
    } else if (TRAIT_NAMES.includes(field)) {
        setTrait(well, field, !!value);
        if (field === 'jets') {
            if (!value) delete well.jetAngle;
            else if (well.jetAngle === undefined) well.jetAngle = state.wellJetAngle;
        }
    } else {
        well[field] = value;
    }
    // Changed while nothing moves, this is the hole Reset Pose and a level's Retry go back to
    if (!state.gravityEnabled) markWellStart(well);
}

// An edit starts on the first change (a slider's first move, the first step of a drag) and is kept as
// one undo step on the last (the release). It keeps only the fields that changed, out of the ones it is
// about (the panel's, or for a drag the hole's place): undoing a new strength long after doesn't also
// put the hole back where it stood then.
let holePending = null;

export function beginHoleEdit(fields = PANEL_FIELDS) {
    const well = selectedHole();
    if (holePending && (holePending.well !== well || holePending.fields !== fields)) endHoleEdit();
    if (!well || holePending) return;
    holePending = { well, fields, before: holeFields(well, fields) };
}

export function endHoleEdit() {
    if (!holePending) return;
    const { well, fields, before } = holePending;
    holePending = null;
    const after = holeFields(well, fields);
    const keys = fields.filter(k => before[k] !== after[k]);
    if (keys.length === 0) return;
    state.actionHistory.push({ bodies: [], constraints: [], holeEdit: { well, keys, before, after } });
    if (!state.gravityEnabled) markWellStart(well);
    autoSaveScene();
}

function replayHoleEdit(edit, fields) {
    putHoleFields(edit.well, edit.keys, fields);
    if (!state.gravityEnabled) markWellStart(edit.well);
    announce();
}

export function undoHoleEdit(entry) {
    replayHoleEdit(entry.holeEdit, entry.holeEdit.before);
}

export function redoHoleEdit(entry) {
    replayHoleEdit(entry.holeEdit, entry.holeEdit.after);
}

// Delete on a selected hole, as one undo step (scene/editing.js puts it back). False when none is selected.
export function deleteSelectedHole() {
    const well = selectedHole();
    if (!well) return false;
    clearSelection();
    removeWell(well, 'erased');
    state.actionHistory.push({ bodies: [], constraints: [], holeDeleted: well });
    autoSaveScene();
    return true;
}

// Moves the hole being dragged. One fixed to a body is moved on that body: its place there is kept from
// the body's centre, unturned (toys/holes/core.js).
function dragHole(well, dx, dy) {
    well.x += dx;
    well.y += dy;
    const body = well.anchorBody;
    if (!body) return;
    const cos = Math.cos(-body.angle);
    const sin = Math.sin(-body.angle);
    const ox = well.x - body.position.x;
    const oy = well.y - body.position.y;
    well.anchorX = ox * cos - oy * sin;
    well.anchorY = ox * sin + oy * cos;
}

// ---- The pointer ----------------------------------------------------------------------------------

// alt: Alt held. duplicate: Alt-drag's (tools/clipboard.js duplicateInPlace): copies the selection where it is and
// selects the copies, for the drag to carry away.
export function selectPointerDown(pt, shift, alt = false, duplicate = null) {
    // The frame's handles come before anything under them (Shift on them snaps; Alt on a corner scales about the
    // frame's middle)
    const current = selection();
    if (current.length > 0) {
        const frame = frameOf(current);
        if (onTurnHandle(frame, pt)) {
            state.selectDrag = beginTurn(current, frame, pt, poseOf(current));
            return;
        }
        const corner = onScaleHandle(frame, pt);
        if (corner) {
            state.selectDrag = beginScale(current, frame, corner, alt, poseOf(current));
            return;
        }
    }
    if (!alt) duplicate = null;
    const hit = bodyAt(pt);
    // The level editor's goal zone: the selected goal's handles, or the goal where nothing is on top of it
    const goalDrag = shift ? null : goalPointerDown(pt, hit || holeAt(pt, true));
    if (goalDrag) {
        if (!goalSelected()) selectGoal();
        state.selectDrag = goalDrag;
        return;
    }
    // Shift-click builds up a selection of objects: a hole is left out of that
    const adding = shift && selection().length > 0;
    const hole = adding ? null : holeAt(pt, true) || (hit ? null : holeAt(pt, false));
    if (hole) {
        selectHole(hole);
        state.selectDrag = { mode: 'hole', well: hole, last: pt, moved: false };
        return;
    }
    if (!hit) {
        state.selectDrag = { mode: 'box', start: pt, end: pt, add: shift };
        return;
    }
    const group = hit.customMeta.isFluid ? puddleOf(hit) : withGroups([hit]);
    const sel = selection();
    if (shift) {
        // Shift-click adds an object, or drops it if it was selected
        const picked = sel.includes(hit);
        setSelection(picked ? sel.filter(b => !group.includes(b)) : [...sel, ...group.filter(b => !sel.includes(b))]);
        if (picked) return;
    } else if (!sel.includes(hit)) {
        setSelection(group);
    }
    // Alt-drag carries a copy away and leaves the original. The copy is one undo step, and moving it is part of
    // that step: undoing takes it away wherever it went.
    if (duplicate && !shift && duplicate()) {
        state.selectDrag = { mode: 'move', last: pt, moved: false, narrowTo: null, fresh: true };
        return;
    }
    // A plain click (no drag) on one of several selected objects selects just that one
    state.selectDrag = { mode: 'move', last: pt, moved: false, narrowTo: shift ? null : group };
}

export function selectPointerMove(pt) {
    const drag = state.selectDrag;
    if (!drag) return;
    if (drag.mode === 'turn') {
        dragTurn(drag, selection(), pt, state.shiftHeld);
        return;
    }
    if (drag.mode === 'scale') {
        dragScale(drag, selection(), pt, state.shiftHeld);
        return;
    }
    if (drag.mode === 'box') {
        drag.end = pt;
        return;
    }
    if (drag.mode === 'goal') {
        goalPointerMove(drag, pt);
        return;
    }
    const dx = pt.x - drag.last.x;
    const dy = pt.y - drag.last.y;
    if (dx === 0 && dy === 0) return;
    drag.last = pt;
    if (drag.mode === 'hole') {
        if (selectedHole() !== drag.well) return; // it went while it was being dragged
        if (!drag.moved) {
            beginHoleEdit(PLACE_FIELDS);
            drag.well.held = true;
        }
        drag.moved = true;
        dragHole(drag.well, dx, dy);
        return;
    }
    if (!drag.moved) drag.before = poseOf(selection());
    drag.moved = true;
    moveBodies(selection(), dx, dy);
}

export function selectPointerUp() {
    const drag = state.selectDrag;
    state.selectDrag = null;
    if (!drag) return;
    if (drag.mode === 'turn') {
        keepPoseChange(drag.before, selection()); // the whole turn is one undo step
        announce();
        return;
    }
    if (drag.mode === 'scale') {
        keepScaleChange(selection(), drag.anchor, drag.scaled, drag.before); // ...and so is a scaling
        announce();
        return;
    }
    if (drag.mode === 'hole') {
        letGoOfHole(drag);
        endHoleEdit(); // the move is one undo step
        if (drag.moved) announce();
        return;
    }
    if (drag.mode === 'goal') {
        goalPointerUp(drag); // ...and so is a goal's move or resize
        return;
    }
    if (drag.mode === 'move') {
        if (!drag.moved && drag.narrowTo && selection().length > drag.narrowTo.length) setSelection(drag.narrowTo);
        if (drag.moved && drag.fresh) autoSaveScene();
        else if (drag.moved) keepPoseChange(drag.before, selection());
        return;
    }
    const x0 = Math.min(drag.start.x, drag.end.x);
    const x1 = Math.max(drag.start.x, drag.end.x);
    const y0 = Math.min(drag.start.y, drag.end.y);
    const y1 = Math.max(drag.start.y, drag.end.y);
    const prev = drag.add ? selection() : [];
    // A click or a box anywhere else lets go of a selected hole (with shift it adds to the objects, and
    // a hole stays unless objects join)
    if (!drag.add) {
        dropHole();
        state.goalSelected = false;
    }
    if (x1 - x0 < 4 && y1 - y0 < 4) {
        // A click on empty space drops the selection (shift-click keeps it)
        if (!drag.add) setSelection([]);
        return;
    }
    // Everything whose centre is in the box
    const inBox = bodiesAndDrops().filter(b => selectable(b)
        && b.position.x >= x0 && b.position.x <= x1 && b.position.y >= y0 && b.position.y <= y1);
    setSelection(withGroups([...prev, ...inBox.filter(b => !prev.includes(b))]));
}

// The pointer over the world with nothing pressed: a handle's cursor over the frame's handles
export function selectHover(pt) {
    const idle = state.activeTool === 'select' && !state.selectDrag;
    const sel = idle ? selection() : [];
    if (idle && goalSelected()) showHandleCursor(goalHandleCursor(pt));
    else showHandleCursor(sel.length > 0 ? handleUnder(frameOf(sel), pt) : null);
}

// Mirrors the selection left to right (vertical: top to bottom) about its pivot, as one undo step: F and Shift+F, and
// the panel's buttons. A flip undoes itself, so Undo flips again and puts the pose back as it was.
export function mirrorSelection(vertical = false) {
    const sel = selection();
    if (sel.length === 0) return;
    const pivot = frameOf(sel).pivot;
    const before = poseOf(sel);
    mirrorBodies(sel, pivot, vertical);
    state.actionHistory.push({ bodies: [], constraints: [], mirror: { bodies: [...sel], pivot, vertical, before, after: poseOf(sel) } });
    autoSaveScene();
    announce();
}

export function undoMirror(entry) {
    const { bodies, pivot, vertical, before } = entry.mirror;
    mirrorBodies(bodies, pivot, vertical);
    putPose(before);
    announce();
}

export function redoMirror(entry) {
    const { bodies, pivot, vertical, after } = entry.mirror;
    mirrorBodies(bodies, pivot, vertical);
    putPose(after);
    announce();
}

// Scales the selection by k about its pivot (within what it may be scaled by), as one undo step: the panel's size
export function scaleSelection(k) {
    const sel = selection();
    if (sel.length === 0 || !(k > 0) || k === 1) return;
    const frame = frameOf(sel);
    const b = sel.reduce((box, o) => ({
        x0: Math.min(box.x0, o.bounds.min.x), y0: Math.min(box.y0, o.bounds.min.y),
        x1: Math.max(box.x1, o.bounds.max.x), y1: Math.max(box.y1, o.bounds.max.y)
    }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    const { least, most } = scaleLimits(sel, b.x1 - b.x0, b.y1 - b.y0, WORLD.w, WORLD.h);
    const by = Math.min(most, Math.max(least, k));
    const before = poseOf(sel);
    scaleBodies(sel, frame.pivot, by);
    keepScaleChange(sel, frame.pivot, by, before);
    announce();
}

// A scaling of these bodies by k about pivot, as one undo step. Undo scales back and puts the pose back as it was
// (so rounding can't move anything).
function keepScaleChange(bodies, pivot, k, before) {
    if (Math.abs(k - 1) < 1e-9) return;
    state.actionHistory.push({ bodies: [], constraints: [], scale: { bodies: [...bodies], pivot, k, before, after: poseOf(bodies) } });
    autoSaveScene();
}

export function undoScale(entry) {
    const { bodies, pivot, k, before } = entry.scale;
    scaleBodies(bodies, pivot, 1 / k);
    putPose(before);
    announce();
}

export function redoScale(entry) {
    const { bodies, pivot, k, after } = entry.scale;
    scaleBodies(bodies, pivot, k);
    putPose(after);
    announce();
}

// Turns the selection by `degrees` (clockwise on the screen) about its pivot, as one undo step: Q and E, and the
// panel's buttons and angle
export function turnSelection(degrees) {
    const sel = selection();
    if (sel.length === 0 || !degrees) return;
    const before = poseOf(sel);
    turnBodies(sel, frameOf(sel).pivot, (degrees * Math.PI) / 180);
    keepPoseChange(before, sel);
    announce();
}

// ---- Edits as undo steps --------------------------------------------------------------------------

// A move or a turn of these bodies, from where they were (`before`, poseOf), as one undo step
export function keepPoseChange(before, bodies) {
    const after = poseOf(bodies);
    if (samePose(before, after)) return;
    state.actionHistory.push({ bodies: [], constraints: [], pose: { before, after } });
    autoSaveScene();
}

export function undoPose(entry) {
    putPose(entry.pose.before);
    announce();
}

export function redoPose(entry) {
    putPose(entry.pose.after);
    announce();
}

// An edit starts on the first change (a slider's first move) and is kept on the last (its release)
let pending = null;

export function beginEdit() {
    if (pending) return;
    pending = selection().map(b => ({ body: b, before: snapshotProps(b) }));
}

export function endEdit() {
    if (!pending) return;
    const edits = pending
        .map(e => ({ ...e, after: snapshotProps(e.body) }))
        .filter(e => JSON.stringify(e.before) !== JSON.stringify(e.after));
    pending = null;
    if (edits.length === 0) return;
    state.actionHistory.push({ bodies: [], constraints: [], edits });
    autoSaveScene();
}

// One edit applied to every selected body, kept as one undo step
export function editSelection(fn) {
    beginEdit();
    selection().filter(editable).forEach(fn);
    endEdit();
    announce();
}

export function undoEdits(entry) {
    entry.edits.forEach(e => restoreProps(e.body, e.before));
    announce();
}

export function redoEdits(entry) {
    entry.edits.forEach(e => restoreProps(e.body, e.after));
    announce();
}

// ---- Drawing --------------------------------------------------------------------------------------

// Where a hole of this size at (x, y) fires its jet: a dashed line along the jet's axis with an arrow at
// the end it fires from (angle in degrees, 0 pointing right and -90 up). Also the Black Hole tool's ghost
// (render/overlays.js).
export function drawJetAim(x, y, size, angle, color) {
    const a = (angle * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const tip = size * AIM_REACH;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(x + cos * size, y + sin * size);
    ctx.lineTo(x + cos * (tip - 8), y + sin * (tip - 8));
    ctx.stroke();
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(x - cos * size, y - sin * size);
    ctx.lineTo(x - cos * size * AIM_TAIL, y - sin * size * AIM_TAIL);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(x + cos * tip, y + sin * tip);
    ctx.lineTo(x + cos * (tip - 11) - sin * 6, y + sin * (tip - 11) + cos * 6);
    ctx.lineTo(x + cos * (tip - 11) + sin * 6, y + sin * (tip - 11) - cos * 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

// A dashed box round each selected object, a ring round a selected hole (with its jet's aim), and the
// selection box being dragged
export function drawSelection() {
    const active = state.activeTool === 'select';
    const sel = active ? selection() : [];
    const hole = active ? selectedHole() : null;
    const drag = state.selectDrag;
    if (active) drawGoalSelection(drag);
    if (sel.length === 0 && !hole && !(drag && drag.mode === 'box')) return;
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(56,189,248,0.95)';
    ctx.setLineDash([5, 4]);
    if (hole) {
        const size = lookSizeOf(hole);
        ctx.beginPath();
        ctx.arc(hole.x, hole.y, size + RING_GAP, 0, Math.PI * 2);
        ctx.stroke();
        if (hole.jets && hole.mode === 'pull') drawJetAim(hole.x, hole.y, size + RING_GAP, hole.jetAngle || 0, 'rgba(56,189,248,0.95)');
    }
    // A jelly gets one box round all its beads
    const boxes = [];
    const inJelly = new Set();
    const selSet = new Set(sel);
    for (const jg of state.jellyGroups) {
        if (!jg.nodes.some(n => selSet.has(n))) continue;
        jg.nodes.forEach(n => inJelly.add(n));
        boxes.push(jg.nodes.reduce((bx, n) => ({
            x0: Math.min(bx.x0, n.bounds.min.x), y0: Math.min(bx.y0, n.bounds.min.y),
            x1: Math.max(bx.x1, n.bounds.max.x), y1: Math.max(bx.y1, n.bounds.max.y)
        }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
    }
    sel.filter(b => !inJelly.has(b) && editable(b)).forEach(b => boxes.push({ x0: b.bounds.min.x, y0: b.bounds.min.y, x1: b.bounds.max.x, y1: b.bounds.max.y }));
    if (boxes.length === 1) boxes.length = 0; // (one thing: the frame is its box)
    // (the frame round all of it holds the handles; with several objects each keeps a fainter box of its own)
    if (sel.length > 0 && !hole) {
        ctx.save();
        drawFrame(frameOf(sel), drag);
        ctx.restore();
        ctx.globalAlpha = 0.55;
    }
    if (!(drag && drag.mode === 'turn')) for (const bx of boxes) ctx.strokeRect(bx.x0 - 3, bx.y0 - 3, bx.x1 - bx.x0 + 6, bx.y1 - bx.y0 + 6);
    // Selected drops get a plain ring each, all in one path: a dashed box round every drop would be a blur
    const drops = sel.filter(b => !editable(b));
    if (drops.length > 0) {
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const d of drops) {
            const r = (d.circleRadius || 4) + 2;
            ctx.moveTo(d.position.x + r, d.position.y);
            ctx.arc(d.position.x, d.position.y, r, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.setLineDash([5, 4]);
    }
    if (drag && drag.mode === 'box') {
        const x = Math.min(drag.start.x, drag.end.x);
        const y = Math.min(drag.start.y, drag.end.y);
        const w = Math.abs(drag.end.x - drag.start.x);
        const h = Math.abs(drag.end.y - drag.start.y);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(56,189,248,0.1)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(56,189,248,0.8)';
        ctx.strokeRect(x, y, w, h);
    }
    ctx.restore();
}
