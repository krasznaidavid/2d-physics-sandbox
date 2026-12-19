// Pointer handling: what each tool does on press, drag and release.
import { audioReady } from '../audio/audio.js';
import {
    challengeAllowsNewPiece, challengeAllowsTool, finishChallengeStroke, isLockedInChallenge, nextChallengeStrokeId
} from '../challenges/challenge.js';
import { canvas } from '../core/canvas.js';
import { EDITOR_TOOLS, editorPointerDown, editorPointerUp, goalAt, pickupAt } from '../editor/level.js';
import { Bodies, Body, Composite, Constraint, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { WORLD, screenToWorld } from '../core/view.js';
import { moveGrabbed, recordPoseSnapshot, wakeBody } from '../physics/body-utils.js';
import { CENTRE_DRAWN, createPrimitiveShape, createStrokeRigidBody, getCommonBodyOptions } from '../physics/factories.js';
import { spawnFluidParticles } from '../physics/fluids.js';
import { MATERIALS, MATERIAL_TOOLS, applyMaterial } from '../physics/materials.js';
import { createSoftBodyJelly, createSoftBodyJellyStroke, jellyBlockReach, jellyRibbonReach } from '../physics/jelly.js';
import { bodiesTouch, centreTaken, coversPoint, insideJelly, jellyEnclosesScene } from '../physics/overlap.js';
import { computeSymmetryPoints, getUserBodyAtPoint, linkCollisionGroups, worldToLocal } from '../physics/queries.js';
import { eraseAtPoint, joinActionsSince } from '../scene/editing.js';
import { autoSaveScene } from '../scene/serialize.js';
import { buildCar, carPlacement } from '../tools/car.js';
import { finalizeJointCreation } from '../tools/joints.js';
import { drillAt, drillRadius } from '../tools/drill.js';
import { hammerAt } from '../tools/hammer.js';
import { fireLaser } from '../tools/laser.js';
import { pulleyGrab, pulleyPointerDown, pulleyPointerMove, pulleyPointerUp } from '../tools/pulley.js';
import { weldAlong } from '../tools/welder.js';
import { dispenserAngle, makeDispenser } from '../toys/dispensers.js';
import { makeFan } from '../toys/fans.js';
import { makeBumper, makeSpringPad } from '../toys/gadgets/pads.js';
import { makeConveyor } from '../toys/gadgets/conveyor.js';
import { makeMagnet } from '../toys/magnets.js';
import { makeBattery } from '../toys/battery.js';
import { makeLamp } from '../toys/lamp.js';
import { duplicateInPlace } from '../tools/clipboard.js';
import { selectHover, selectPointerDown, selectPointerMove, selectPointerUp } from '../tools/select.js';
import { terrainPointerDown, terrainPointerMove, terrainPointerUp } from '../tools/terrain.js';
import { finalizeThrusterCreation } from '../tools/thrusters.js';
import { detonateBomb } from '../toys/bomb.js';
import { zap } from '../toys/zap.js';
import { createNoteBlock, ringNoteBlock } from '../toys/notes.js';
import { handlePortalClick } from '../toys/portals.js';
import { markWellStart } from '../toys/holes/core.js';
import { gunPointerDown, gunPointerUp } from '../toys/holes/gun.js';
import { holeDragged, holeDropped, holePlaced } from '../toys/holes/motion.js';
import { horizonOf } from '../toys/holes/size.js';
import { placeAttractor } from '../toys/wells.js';
import { getNextColor } from '../ui/colors.js';
import { AIM_TOOLS, loupeEnd, loupeFor, loupeMove, loupeStart } from '../ui/loupe.js';
import { showToast } from '../ui/toast.js';
import { TOOL_META } from '../ui/tools.js';
import { isDrop } from '../physics/drops/index.js';

// Black holes, white holes and portal ends aren't bodies, but the grab tool moves them too.
// A challenge level's own ones stay put.
function grabToyAt(pt) {
    const locked = t => t.levelLocked && state.challenge;
    let toy = null;
    for (let i = state.attractors.length - 1; i >= 0 && !toy; i--) {
        const w = state.attractors[i];
        if (!locked(w) && Math.hypot(w.x - pt.x, w.y - pt.y) <= horizonOf(w) + 14) toy = w;
    }
    const hole = toy;
    for (let i = state.portals.length - 1; i >= 0 && !toy; i--) {
        const pair = state.portals[i];
        if (locked(pair)) continue;
        toy = [pair.a, pair.b].find(end => Math.hypot(end.x - pt.x, end.y - pt.y) <= pair.r) || null;
    }
    if (!toy) return false;
    state.grabbedToy = toy;
    state.grabOffset = { x: pt.x - toy.x, y: pt.y - toy.y };
    state.grabVelocity = { x: 0, y: 0 };
    if (hole) hole.held = true; // it stays in the hand while it is dragged, whatever pulls at it
    canvas.style.cursor = 'grabbing';
    return true;
}

function getCanvasCoords(e) {
    if (e.worldPt) return { x: e.worldPt.x, y: e.worldPt.y }; // a press from playPointer
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return screenToWorld(clientX - rect.left, clientY - rect.top);
}

// ---- Kaleidoscope mode: every brush is copied around the centre of the screen ----
// (not in challenges: copies would be free pieces)
export function kaleidoscopeOn() {
    return state.kaleidoscope && !state.challenge;
}

export function mirrorsOf(pt) {
    return kaleidoscopeOn() ? computeSymmetryPoints(pt, state.symmetryAxes) : [pt];
}

export function mirrorAngle(i) {
    return kaleidoscopeOn() ? (i * 2 * Math.PI) / state.symmetryAxes : 0;
}

// One copy of the path per mirror
export function mirrorPath(points) {
    const copies = kaleidoscopeOn() ? state.symmetryAxes : 1;
    const branches = Array.from({ length: copies }, () => []);
    points.forEach(p => mirrorsOf(p).forEach((m, i) => branches[i].push(m)));
    return branches;
}

// ---- The world's frame -------------------------------------------------------------------------
// Things are made only inside the world: the dark border round it is not part of it, and the walls stand
// just past its sides, under the floor. A press out there makes nothing. A stroke dragged out there runs
// along the edge instead, held far enough in that what it lays down doesn't start inside a wall (a jelly
// drawn across one stays threaded through it).
function inWorld(pt) {
    return pt.x >= 0 && pt.x <= WORLD.w && pt.y >= 0 && pt.y <= WORLD.h;
}

function keepInWorld(pt, inset = 0) {
    const m = Math.min(inset, WORLD.w / 2, WORLD.h / 2);
    return { x: Math.max(m, Math.min(WORLD.w - m, pt.x)), y: Math.max(m, Math.min(WORLD.h - m, pt.y)) };
}

// The jelly tool's ribbon thickness and block size, from the brush
const jellyThickness = () => state.brushSize * 1.35;
const jellyBlockSize = () => state.brushSize * 1.15;

// How far from the line being drawn what the tool lays down reaches
function drawReach(tool) {
    if (tool === 'jelly') return jellyRibbonReach(jellyThickness());
    if (tool === 'freehand') return state.brushSize / 2;
    return 0;
}

// ---- A drawing that lands on something ---------------------------------------------------------
// Whatever a tool makes goes in as it was drawn, across whatever is there: once the world runs, the
// simulation pushes the two apart. Three places are closed to it, as nothing could push it out again:
// - the inside of a jelly, the empty space within its ring of beads
// - for a new jelly, the same the other way round: its own inside has to be empty
// - in a level, the middle of the ball. A piece may touch the ball, which then gives way by less than its
//   own radius. One drawn over its middle would push the ball right out of the piece, through a floor if
//   that is the nearest way.
// The answer is why it can't go in, or null when it can.
function clashes(item, accepted) {
    const hero = state.challenge && state.challenge.hero;
    if (hero && coversPoint(item.bodies, hero.position)) return "Can't draw over the middle of the ball";
    if (insideJelly(item.bodies)) return "Can't draw inside a jelly";
    if (item.jellyGroup && jellyEnclosesScene(item.jellyGroup)) return "A jelly can't be drawn around something";
    // Kaleidoscope copies of a jelly can't cross each other, or anything else drawn with them
    const taken = accepted.filter(a => a.jellyGroup || item.jellyGroup).flatMap(a => a.bodies);
    if (item.bodies.some(b => taken.some(t => bodiesTouch(b, t)))) return "Can't draw a jelly across another";
    return null;
}

// A freehand line, as drawn
function strokeItem(path) {
    const body = createStrokeRigidBody(path, state.brushSize, state.activeStrokeColor, false);
    return body && { bodies: [body], constraints: [] };
}

// The Shape tool's shape dragged from start to pt: its centre and the size of the box it was dragged out in
// (Shift: a square box). A circle, triangle, pentagon or star is drawn from its centre instead, fitting the circle
// the drag is the radius of (round: true). Also the shape's ghost while it is dragged (render/overlays.js).
export function shapeDrag(start, pt, square) {
    // A circle, triangle, pentagon or star: from its centre, the drag reaching its corners (a circle's edge)
    const reach = CENTRE_DRAWN[state.singleShapeType];
    if (reach) {
        const size = Math.hypot(pt.x - start.x, pt.y - start.y) / reach;
        return { centre: { x: start.x, y: start.y }, w: size, h: size, round: true };
    }
    let dx = pt.x - start.x;
    let dy = pt.y - start.y;
    if (square) {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        dx = Math.sign(dx || 1) * side;
        dy = Math.sign(dy || 1) * side;
    }
    return { centre: { x: start.x + dx / 2, y: start.y + dy / 2 }, w: Math.abs(dx), h: Math.abs(dy) };
}

// The size the shape tool makes a w x h shape: no side under 14 px, but a rectangle of a material drawn in sheets
// (paper) may be as thin as a sheet of it, if it is 14 px long
const SHAPE_LEAST = 14;
export function shapeSize(w, h) {
    const mat = state.material && MATERIALS[state.material];
    const sheet = state.singleShapeType === 'rectangle' && mat && mat.sheet ? mat.sheet : SHAPE_LEAST;
    let sw = Math.max(sheet, w);
    let sh = Math.max(sheet, h);
    if (Math.max(sw, sh) < SHAPE_LEAST) {
        if (sw >= sh) sw = SHAPE_LEAST;
        else sh = SHAPE_LEAST;
    }
    return { sw, sh };
}

// The shape tool's shape, w x h around c
function shapeItem(c, w, h, angle) {
    const { sw, sh } = shapeSize(w, h);
    const body = createPrimitiveShape(state.singleShapeType, c.x, c.y, sw, sh, state.activeStrokeColor, state.singleShapeStatic);
    if (!body) return null;
    if (angle) {
        Body.rotate(body, angle);
        recordPoseSnapshot(body);
    }
    return { bodies: [body], constraints: [] };
}

// Add what a drawing tool made, as one undo step, unless it lands where nothing could push it out (see
// clashes). items: [{ bodies, constraints, jellyGroup }]. Kaleidoscope copies that cross each other are
// kept, but they don't collide with each other, so they don't blow apart. Exported for buttons that
// build things (the Terrain panel's Fill width).
export function addDrawn(items) {
    const accepted = [];
    let blocked = 0;
    let why = '';
    for (const item of items) {
        const reason = clashes(item, accepted);
        if (reason) {
            blocked++;
            why = reason;
            if (item.jellyGroup) state.jellyGroups = state.jellyGroups.filter(g => g !== item.jellyGroup);
            item.bodies.forEach(b => state.initialSnapshots.delete(b.id));
            continue;
        }
        accepted.push(item);
    }
    const solids = accepted.filter(a => !a.jellyGroup).flatMap(a => a.bodies).filter(b => !b.isStatic);
    for (let i = 0; i < solids.length; i++) {
        for (let j = i + 1; j < solids.length; j++) {
            if (bodiesTouch(solids[i], solids[j])) linkCollisionGroups(solids[i], solids[j]);
        }
    }
    if (blocked > 0) showToast(blocked === items.length ? why : `${why}: skipped ${blocked} of ${items.length}`);
    if (accepted.length === 0) return [];
    const bodies = accepted.flatMap(a => a.bodies);
    if (state.material && MATERIAL_TOOLS.includes(state.activeTool)) {
        bodies.forEach(b => { if (!isDrop(b)) applyMaterial(b, state.material); });
    }
    const constraints = accepted.flatMap(a => a.constraints || []);
    const jellyGroups = accepted.map(a => a.jellyGroup).filter(Boolean);
    const thrusters = accepted.flatMap(a => a.thrusters || []);
    worldAdd([...bodies, ...constraints]);
    state.thrusters.push(...thrusters);
    state.actionHistory.push({ bodies, constraints, jellyGroups, thrusters });
    return accepted;
}

// Grab and right-click drag: what's under the pointer. In the level editor that includes the fixed walls and
// the star pickups, so a level can be rearranged; in play only loose bodies move.
function grabAt(pt) {
    if (state.mode === 'editor') {
        // A star first (it may sit inside the goal), then the goal zone; both are {x, y, ...} the editor saves
        const spot = pickupAt(pt) || (!getUserBodyAtPoint(pt, true) && goalAt(pt));
        if (spot) {
            state.grabbedPickup = spot;
            state.grabOffset = { x: pt.x - spot.x, y: pt.y - spot.y };
            canvas.style.cursor = 'grabbing';
            return true;
        }
    }
    const target = getUserBodyAtPoint(pt, state.mode === 'editor');
    if (!target || isLockedInChallenge(target)) return false;
    wakeBody(target);
    state.grabbedBody = target;
    state.grabOffset = { x: pt.x - target.position.x, y: pt.y - target.position.y };
    state.grabPrevPos = { x: target.position.x, y: target.position.y };
    state.grabVelocity = { x: 0, y: 0 };
    canvas.style.cursor = 'grabbing';
    return true;
}

// A finger's press on the world: the loupe comes up, and a tool that acts on one tap waits for the finger to
// lift, so it can be slid to the exact spot first (ui/loupe.js)
function handlePointerDown(e) {
    loupeStart(e);
    if (loupeFor(e) && AIM_TOOLS.includes(state.activeTool)) {
        state.touchAim = e.pointerId;
        state.pointerPos = getCanvasCoords(e);
        return;
    }
    pointerDownAt(e);
}

function pointerDownAt(e) {
    if (e.button === 2 || e.button === 1) {
        e.preventDefault();
    }
    audioReady(); // browsers only allow sound to start from a click
    const pt = getCanvasCoords(e);
    state.pointerPos = pt;

    // Right-click or middle-click quick-grab in ANY tool, but never in a level (no grabbing there: challenge.js)
    if (e.button === 2 || e.button === 1) {
        if (state.challenge) return;
        if (grabToyAt(pt)) {
            state.isQuickGrabbing = true;
            return;
        }
        if (grabAt(pt)) state.isQuickGrabbing = true;
        return;
    }

    const tool = state.activeTool;

    if (tool === 'grab') {
        if (state.challenge) return;
        if (grabToyAt(pt)) return;
        grabAt(pt);
        return;
    }

    if (tool === 'eraser') {
        state.isDrawing = true;
        eraseAtPoint(pt);
        return;
    }

    if (tool === 'select') {
        selectPointerDown(pt, state.shiftHeld || e.shiftKey, e.altKey, duplicateInPlace);
        return;
    }

    // The level editor's own tools: the ball, goal zone, star pickups, spikes and crates
    if (EDITOR_TOOLS.includes(tool)) {
        if (state.mode !== 'editor') return;
        editorPointerDown(tool, pt, addDrawn);
        if (!state.editorDrag) autoSaveScene();
        return;
    }

    // Everything below creates something, and only inside the world (see keepInWorld)
    if (!inWorld(pt)) return;

    // The Pulley tool takes hold of the end of a rope there is, to tie it again, or of a wheel, to move it: no
    // new piece (tools/pulley.js)
    if (tool === 'pulley' && (!state.challenge || !state.challenge.tools || state.challenge.tools.includes(tool)) && pulleyGrab(pt, e)) return;

    // In challenge mode that costs a piece. The blowtorch makes nothing and costs none, so it still works
    // once the pieces are spent
    if (!challengeAllowsTool(tool) || (tool !== 'blowtorch' && !challengeAllowsNewPiece())) return;
    if (state.challenge) {
        state.challengeStroke = { histLen: state.actionHistory.length, id: nextChallengeStrokeId() };
    }

    if (tool === 'bomb') {
        detonateBomb(pt);
        return;
    }
    if (tool === 'zap') {
        zap(pt);
        return;
    }
    if (tool === 'blackhole') {
        // The hole is there at once; dragging on from it is the hole's own business (toys/holes/motion.js)
        state.wellPlacing = placeAttractor(pt, state.shiftHeld || e.shiftKey);
        return;
    }
    if (tool === 'holegun') {
        gunPointerDown(pt);
        return;
    }
    if (tool === 'laser') {
        state.laserStart = pt; // it fires on release (tools/laser.js)
        return;
    }
    if (tool === 'blowtorch') {
        state.torchAt = mirrorsOf(pt); // it heats while held (tools/blowtorch.js)
        return;
    }
    if (tool === 'hammer') {
        hammerAt(mirrorsOf(pt));
        autoSaveScene();
        return;
    }
    if (tool === 'drill') {
        drillAt(mirrorsOf(pt), drillRadius(state.brushSize));
        autoSaveScene();
        return;
    }
    if (tool === 'welder') {
        state.weldStart = pt;
        return;
    }
    if (tool === 'lamp') {
        addDrawn(mirrorsOf(pt).map((p, i) => {
            const lamp = makeLamp(p, mirrorAngle(i));
            return lamp && { bodies: [lamp], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }
    if (tool === 'battery') {
        addDrawn(mirrorsOf(pt).map((p, i) => {
            const battery = makeBattery(p, mirrorAngle(i));
            return battery && { bodies: [battery], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }
    if (tool === 'magnet') {
        const repel = state.shiftHeld || e.shiftKey;
        addDrawn(mirrorsOf(pt).map((p, i) => {
            const magnet = makeMagnet(p, repel, mirrorAngle(i));
            return magnet && { bodies: [magnet], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }
    if (tool === 'fan') {
        state.fanStart = pt;
        return;
    }
    if (tool === 'conveyor') {
        state.conveyorStart = pt; // it is laid on release, from here to there
        return;
    }
    if (tool === 'springpad') {
        state.springStart = pt; // it is placed on release, throwing the way of the drag
        return;
    }
    if (tool === 'bumper') {
        addDrawn(mirrorsOf(pt).map(p => {
            const bumper = makeBumper(p, state.bumperKick);
            return bumper && { bodies: [bumper], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }
    if (tool === 'dispenser') {
        state.dispenserStart = pt; // it pours on release, aimed by the drag (toys/dispensers.js)
        return;
    }
    if (tool === 'portal') {
        handlePortalClick(pt);
        return;
    }
    if (tool === 'pulley') {
        // A click places a wheel, a drag pulls a rope round wheels (tools/pulley.js). One rope at a time: the
        // kaleidoscope's copies are left out, as the terrain's are.
        pulleyPointerDown(pt, e);
        return;
    }

    if (tool === 'joint') {
        const hit = getUserBodyAtPoint(pt, true);
        state.jointStart = {
            x: pt.x,
            y: pt.y,
            body: hit,
            localPt: hit ? worldToLocal(hit, pt) : null
        };
        return;
    }

    if (tool === 'thruster') {
        const hit = getUserBodyAtPoint(pt, false);
        if (!hit) {
            showToast('Click directly on a dynamic shape to mount a rocket thruster!');
            return;
        }
        if (state.challenge && hit.customMeta && hit.customMeta.isHero) {
            showToast('Rockets can’t go on the golden ball: mount one on something that carries it');
            return;
        }
        state.thrusterStart = {
            x: pt.x,
            y: pt.y,
            body: hit,
            localPos: worldToLocal(hit, pt)
        };
        return;
    }

    state.isDrawing = true;
    state.activeStrokeColor = getNextColor();

    if (tool === 'freehand' || tool === 'jelly') {
        state.currentPoints = [keepInWorld(pt, drawReach(tool))];
    } else if (tool === 'fluid') {
        state.currentPoints = [pt];
        state.dragHistoryFrom = state.actionHistory.length; // the whole pour is one undo step
        state.pourLeft = state.challenge && state.fluidLimit > 0 ? state.fluidLimit : null;
        pourAt(pt);
    } else if (tool === 'spray') {
        state.currentPoints = [pt];
        state.dragHistoryFrom = state.actionHistory.length; // the whole spray is one undo step
        spawnSprayItems(pt);
    } else if (tool === 'wall') {
        state.wallStart = pt;
    } else if (tool === 'shape') {
        state.shapeStart = pt;
    } else if (tool === 'note') {
        state.noteStart = pt;
    } else if (tool === 'car') {
        state.carStart = pt;
    } else if (tool === 'terrain') {
        terrainPointerDown(pt);
    } else if (tool === 'chain') {
        state.chainBranches = mirrorsOf(pt).map(() => []);
        state.chainLastPt = pt;
        state.chainTies = [];
        // With Tie ends on, a rope started on something is tied to it (one tie per kaleidoscope copy)
        state.chainStartTies = state.chainAnchor ? mirrorsOf(pt).map(p => ({ pt: p, body: bodyToTieTo(p, []) })) : [];
        addChainNodes(pt);
    }
}

// What a rope end drawn at pt ties onto: the body there, or within a few pixels (a bead can't sit inside
// it, so the rope starts just beside it). Never the rope's own beads, liquid or the challenge ball.
function bodyToTieTo(pt, ownBeads) {
    const offsets = [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9], [7, 7], [-7, 7], [7, -7], [-7, -7]];
    for (const [dx, dy] of offsets) {
        const b = getUserBodyAtPoint({ x: pt.x + dx, y: pt.y + dy });
        const meta = b && b.customMeta;
        if (!b || ownBeads.includes(b) || (meta && (meta.isFluid || meta.isHero || meta.isJellyNode))) continue;
        return b;
    }
    return null;
}

// Tie a rope's end bead to the point it was drawn from: to the world if the body there is fixed, to the
// body itself if it is loose (the joint keeps pointB turning with the body from here on: box2d/joints.js)
function tieRopeEnd(bead, at, body) {
    const length = Math.hypot(bead.position.x - at.x, bead.position.y - at.y);
    const customMeta = { color: state.activeStrokeColor, jointType: 'chain', ropeTie: true };
    const c = body.isStatic
        ? Constraint.create({ bodyA: bead, pointB: { x: at.x, y: at.y }, length, stiffness: 0.85, damping: 0.05, customMeta })
        : Constraint.create({ bodyA: bead, bodyB: body, pointB: { x: at.x - body.position.x, y: at.y - body.position.y }, length, stiffness: 0.85, damping: 0.05, customMeta });
    worldAdd(c);
    state.chainTies.push(c);
}

function makeChainNode(p) {
    const node = Bodies.circle(p.x, p.y, Math.max(5, state.brushSize * 0.42), {
        ...getCommonBodyOptions(state.activeStrokeColor, false),
        customMeta: { color: state.activeStrokeColor, isChainNode: true }
    });
    recordPoseSnapshot(node);
    return node;
}

// Extend each rope (one per kaleidoscope mirror) to this point, skipping spots that are taken
function addChainNodes(pt) {
    mirrorsOf(pt).forEach((p, i) => {
        const branch = state.chainBranches[i];
        const prev = branch[branch.length - 1];
        const node = makeChainNode(p);
        if (centreTaken(node) || insideJelly([node])) return;
        const added = [node];
        if (prev) {
            added.push(Constraint.create({
                bodyA: prev,
                bodyB: node,
                length: Math.hypot(p.x - prev.position.x, p.y - prev.position.y),
                stiffness: 0.85,
                damping: 0.05,
                customMeta: { color: state.activeStrokeColor, jointType: 'chain' }
            }));
        }
        worldAdd(added);
        branch.push(node);
        const tie = !prev && state.chainStartTies[i];
        if (tie && tie.body) tieRopeEnd(node, tie.pt, tie.body);
    });
}

// The Liquid tool's drops at pt (one lot per kaleidoscope copy), out of what is left of a level's pour
function pourAt(pt) {
    mirrorsOf(pt).forEach(p => {
        if (state.pourLeft === null) spawnFluidParticles(p.x, p.y);
        else if (state.pourLeft > 0) state.pourLeft -= spawnFluidParticles(p.x, p.y, state.pourLeft);
    });
}

function spawnSprayItems(pt) {
    // (the spray's pentagon is the upright one its stars made before real stars: physics/factories.js star-hull)
    const mix = ['circle', 'square', 'triangle', 'pentagon', 'star'];
    const picked = state.sprayShape === 'mixed'
        ? mix[Math.floor(Math.random() * mix.length)]
        : state.sprayShape;
    const kind = picked === 'pentagon' ? 'star-hull' : picked;
    const color = getNextColor();
    const sz = state.brushSize * (1.2 + Math.random() * 0.7);
    const jitter = { x: (Math.random() - 0.5) * 18, y: (Math.random() - 0.5) * 18 };
    const spin = Math.random() * Math.PI * 2;
    const items = mirrorsOf({ x: pt.x + jitter.x, y: pt.y + jitter.y }).map((p, i) => {
        const body = createPrimitiveShape(kind, p.x, p.y, sz, sz, color, false);
        if (!body) return null;
        Body.setAngle(body, spin + mirrorAngle(i));
        recordPoseSnapshot(body);
        return { bodies: [body], constraints: [] };
    }).filter(Boolean);
    // Spray may land across what is there, but quietly skips a spot whose middle is taken (or inside a jelly)
    // instead of complaining on every puff
    const free = items.filter(it => !centreTaken(it.bodies[0]) && !insideJelly(it.bodies));
    if (free.length > 0) addDrawn(free);
}

function handlePointerMove(e) {
    loupeMove(e);
    if (state.touchAim !== null && e.pointerId === state.touchAim) {
        state.pointerPos = getCanvasCoords(e); // aiming: nothing happens until the finger lifts
        return;
    }
    let pt = getCanvasCoords(e);
    state.pointerPos = pt;
    state.pointerInCanvas = e.target === canvas;
    if (state.torchAt) state.torchAt = mirrorsOf(pt); // (the flame follows the pointer)

    if (state.grabbedToy) {
        const toy = state.grabbedToy;
        const x = pt.x - state.grabOffset.x;
        const y = pt.y - state.grabOffset.y;
        state.grabVelocity = { x: (x - toy.x) * 0.65, y: (y - toy.y) * 0.65 };
        toy.x = x;
        toy.y = y;
        return;
    }

    if (state.wellPlacing) {
        holeDragged(state.wellPlacing, pt);
        return;
    }

    if (state.selectDrag) {
        selectPointerMove(pt);
        return;
    }
    if (state.activeTool === 'select') selectHover(pt);

    if (state.grabbedPickup) {
        const spot = state.grabbedPickup; // a star, or the goal zone (kept wholly inside the world)
        spot.x = Math.max(0, Math.min(WORLD.w - (spot.w || 0), pt.x - state.grabOffset.x));
        spot.y = Math.max(0, Math.min(WORLD.h - (spot.h || 0), pt.y - state.grabOffset.y));
        return;
    }

    // Active object grabbing (either Grab tool or right-click quick-grab)
    if (state.grabbedBody) {
        let targetX = pt.x - state.grabOffset.x;
        let targetY = pt.y - state.grabOffset.y;
        if (state.mode === 'editor') { // a level's pieces stay inside the world, where the player can see them
            targetX = Math.max(0, Math.min(WORLD.w, targetX));
            targetY = Math.max(0, Math.min(WORLD.h, targetY));
        }
        state.grabVelocity = {
            x: (targetX - state.grabPrevPos.x) * 0.65,
            y: (targetY - state.grabPrevPos.y) * 0.65
        };
        state.grabPrevPos = { x: targetX, y: targetY };

        wakeBody(state.grabbedBody);
        moveGrabbed(state.grabbedBody, targetX, targetY);

        if (!state.gravityEnabled) {
            recordPoseSnapshot(state.grabbedBody);
        }
        return;
    }

    if (state.pulleyDrag) {
        pt = keepInWorld(pt);
        state.pointerPos = pt;
        pulleyPointerMove(pt);
        return;
    }

    if (!state.isDrawing) return;
    const tool = state.activeTool;

    if (tool === 'eraser') {
        eraseAtPoint(pt);
        return;
    }

    // A stroke runs along the world's edge rather than out of it; the preview follows it there
    pt = keepInWorld(pt, drawReach(tool));
    state.pointerPos = pt;

    if (tool === 'freehand' || tool === 'jelly') {
        const last = state.currentPoints[state.currentPoints.length - 1];
        const gap = tool === 'jelly' ? 6 : 5;
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= gap) {
            state.currentPoints.push(pt);
        }
    } else if (tool === 'fluid') {
        // Space pours by particle size so big particles don't stack on every pointer move
        const last = state.currentPoints[0];
        const minGap = Math.max(4, state.brushSize * 0.45);
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minGap) {
            state.currentPoints = [pt];
            pourAt(pt);
        }
    } else if (tool === 'spray') {
        const last = state.currentPoints[0];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 24) {
            state.currentPoints = [pt];
            spawnSprayItems(pt);
        }
    } else if (tool === 'chain') {
        const step = Math.max(14, state.brushSize * 1.15);
        if (Math.hypot(pt.x - state.chainLastPt.x, pt.y - state.chainLastPt.y) >= step) {
            addChainNodes(pt);
            state.chainLastPt = pt;
        }
    } else if (tool === 'terrain') {
        terrainPointerMove(pt);
    }
}

function handlePointerUp(e) {
    loupeEnd(e);
    if (state.touchAim !== null) {
        if (e.pointerId !== state.touchAim) return;
        state.touchAim = null;
        pointerDownAt(e); // the tap, where the finger lifted
    }
    handlePointerUpInner(e);
    if (state.dragHistoryFrom !== null) {
        joinActionsSince(state.dragHistoryFrom);
        state.dragHistoryFrom = null;
    }
    finishChallengeStroke();
}

function handlePointerUpInner(e) {
    let pt = e ? getCanvasCoords(e) : state.pointerPos;

    if (state.grabbedToy) {
        const toy = state.grabbedToy;
        state.grabbedToy = null;
        if (toy.held) {
            // A hole: let go while things are moving it flies on as thrown (if it is one that can); let
            // go while gravity is off, this is where it now starts from
            delete toy.held;
            if (state.gravityEnabled) holeDropped(toy, state.grabVelocity);
            else markWellStart(toy);
        }
        state.isQuickGrabbing = false;
        canvas.style.cursor = TOOL_META[state.activeTool].cursor;
        autoSaveScene();
        return;
    }

    if (state.wellPlacing) {
        const well = state.wellPlacing;
        state.wellPlacing = null;
        holePlaced(well);
        markWellStart(well);
        autoSaveScene();
        return;
    }

    if (state.gunStart) {
        gunPointerUp(pt);
        return;
    }

    if (state.torchAt) {
        state.torchAt = null;
        return;
    }

    if (state.weldStart) {
        const ends = mirrorsOf(pt);
        weldAlong(mirrorsOf(state.weldStart).map((a, i) => [a, ends[i]]));
        state.weldStart = null;
        autoSaveScene();
        return;
    }

    if (state.fanStart) {
        // It blows the way of the drag (a click: to the right)
        const from = state.fanStart;
        state.fanStart = null;
        const angle = Math.hypot(pt.x - from.x, pt.y - from.y) >= 10 ? Math.atan2(pt.y - from.y, pt.x - from.x) : 0;
        addDrawn(mirrorsOf(from).map((p, i) => {
            const fan = makeFan(p, angle + mirrorAngle(i));
            return fan && { bodies: [fan], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }

    if (state.conveyorStart) {
        const from = state.conveyorStart;
        state.conveyorStart = null;
        const ends = mirrorsOf(pt);
        const made = mirrorsOf(from).map((a, i) => {
            const belt = makeConveyor(a, ends[i], state.conveyorSpeed);
            return belt && { bodies: [belt], constraints: [] };
        }).filter(Boolean);
        if (made.length > 0) {
            addDrawn(made);
            autoSaveScene();
        }
        return;
    }

    if (state.springStart) {
        // It throws the way of the drag (a click: straight up): its up is the drag's way
        const from = state.springStart;
        state.springStart = null;
        const dx = pt.x - from.x;
        const dy = pt.y - from.y;
        const angle = Math.hypot(dx, dy) >= 10 ? Math.atan2(dx, -dy) : 0;
        addDrawn(mirrorsOf(from).map((p, i) => {
            const pad = makeSpringPad(p, angle + mirrorAngle(i), state.springHeight, state.springFixed);
            return pad && { bodies: [pad], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }

    if (state.dispenserStart) {
        // It pours the way of the drag (a click: straight down)
        const from = state.dispenserStart;
        state.dispenserStart = null;
        const angle = dispenserAngle(from, pt);
        addDrawn(mirrorsOf(from).map((p, i) => {
            const dispenser = makeDispenser(p, angle + mirrorAngle(i));
            return dispenser && { bodies: [dispenser], constraints: [] };
        }).filter(Boolean));
        autoSaveScene();
        return;
    }

    if (state.laserStart) {
        const ends = mirrorsOf(pt);
        const histLen = state.actionHistory.length;
        fireLaser(mirrorsOf(state.laserStart).map((a, i) => [a, ends[i]]));
        // The shot, as the pointer gave it, on its undo step: the level AI's recorder reads it (laser: two ends)
        if (state.actionHistory.length > histLen) {
            state.actionHistory[state.actionHistory.length - 1].laserAction = { tool: 'laser', args: [state.laserStart.x, state.laserStart.y, pt.x, pt.y] };
        }
        state.laserStart = null;
        autoSaveScene();
        return;
    }

    if (state.grabbedPickup) {
        state.grabbedPickup = null;
        state.isQuickGrabbing = false;
        canvas.style.cursor = TOOL_META[state.activeTool].cursor;
        autoSaveScene();
        return;
    }

    // Release grabbed object (with throw velocity if gravity is live!)
    if (state.grabbedBody) {
        wakeBody(state.grabbedBody);
        if (state.gravityEnabled) {
            const maxThrow = 22;
            const vx = Math.max(-maxThrow, Math.min(maxThrow, state.grabVelocity.x));
            const vy = Math.max(-maxThrow, Math.min(maxThrow, state.grabVelocity.y));
            Body.setVelocity(state.grabbedBody, { x: vx, y: vy });
        } else {
            recordPoseSnapshot(state.grabbedBody);
        }
        state.grabbedBody = null;
        state.isQuickGrabbing = false;
        canvas.style.cursor = TOOL_META[state.activeTool].cursor;
        autoSaveScene();
        return;
    }

    // A wheel placed, or a rope threaded (tools/pulley.js)
    if (state.pulleyDrag) {
        pulleyPointerUp(keepInWorld(pt), addDrawn);
        autoSaveScene();
        return;
    }

    // Finalize Joint / Spring / Pin connector
    if (state.jointStart) {
        finalizeJointCreation(state.jointStart, pt);
        state.jointStart = null;
        autoSaveScene();
        return;
    }

    // Finalize Rocket Thruster attachment
    if (state.thrusterStart) {
        finalizeThrusterCreation(state.thrusterStart, pt);
        state.thrusterStart = null;
        autoSaveScene();
        return;
    }

    if (state.editorDrag) {
        editorPointerUp(pt, addDrawn);
        autoSaveScene();
        return;
    }

    if (state.selectDrag) {
        selectPointerUp();
        return;
    }

    if (!state.isDrawing) return;
    state.isDrawing = false;
    const tool = state.activeTool;
    pt = keepInWorld(pt, drawReach(tool));

    if (tool === 'freehand') {
        if (state.currentPoints.length >= 2) {
            addDrawn(mirrorPath(state.currentPoints).map(path => strokeItem(path)).filter(Boolean));
        } else if (state.currentPoints.length === 1) {
            addDrawn(mirrorsOf(pt).map(p => {
                const dot = createPrimitiveShape('circle', p.x, p.y, state.brushSize, state.brushSize, state.activeStrokeColor, false);
                return dot && { bodies: [dot], constraints: [] };
            }).filter(Boolean));
        }
        state.currentPoints = [];
    } else if (tool === 'jelly') {
        const pts = state.currentPoints.length > 0 ? state.currentPoints : [pt];
        const totalDist = pts.length >= 2
            ? Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y)
            : 0;
        const ribbon = pts.length >= 3 && totalDist > 26;
        addDrawn(mirrorPath(pts).map(path => {
            // (a click makes a block round where it was, which reaches further than a ribbon)
            const at = ribbon ? null : keepInWorld(path[0], jellyBlockReach(jellyBlockSize()));
            const res = ribbon
                ? createSoftBodyJellyStroke(path, jellyThickness(), state.activeStrokeColor)
                : createSoftBodyJelly(at.x, at.y, jellyBlockSize(), state.activeStrokeColor);
            return res && { bodies: res.bodies, constraints: res.constraints, jellyGroup: res.jellyGroup };
        }).filter(Boolean));
        state.currentPoints = [];
    } else if (tool === 'wall' && state.wallStart) {
        const dist = Math.hypot(pt.x - state.wallStart.x, pt.y - state.wallStart.y);
        if (dist >= 12) {
            const ends = mirrorsOf(pt);
            addDrawn(mirrorsOf(state.wallStart).map((a, i) => {
                const wallBody = createStrokeRigidBody([a, ends[i]], Math.max(10, state.brushSize), state.activeStrokeColor, true);
                return wallBody && { bodies: [wallBody], constraints: [] };
            }).filter(Boolean));
        }
        state.wallStart = null;
    } else if (tool === 'shape' && state.shapeStart) {
        const { centre, w, h } = shapeDrag(state.shapeStart, pt, state.shiftHeld);
        if (w >= 10 || h >= 10) {
            addDrawn(mirrorsOf(centre).map((c, i) => shapeItem(c, w, h, mirrorAngle(i))).filter(Boolean));
        }
        state.shapeStart = null;
    } else if (tool === 'note' && state.noteStart) {
        const ends = mirrorsOf(pt);
        const added = addDrawn(mirrorsOf(state.noteStart).map((a, i) => {
            const noteBlock = createNoteBlock(a, ends[i]);
            return noteBlock && { bodies: [noteBlock], constraints: [] };
        }).filter(Boolean));
        if (added.length > 0) ringNoteBlock(added[0].bodies[0], 5);
        state.noteStart = null;
    } else if (tool === 'car' && state.carStart) {
        // Kaleidoscope copies face the other way every other time
        const { at, facing, length } = carPlacement(state.carStart, pt);
        const zone = state.challenge && state.challenge.carZone;
        if (zone && !(at.x >= zone.x && at.x <= zone.x + zone.w && at.y >= zone.y && at.y <= zone.y + zone.h)) {
            showToast('Drop your car inside the green START area');
        } else {
            addDrawn(mirrorsOf(at).map((p, i) => buildCar(state.car, p, i % 2 ? -facing : facing, length)));
        }
        state.carStart = null;
    } else if (tool === 'terrain') {
        terrainPointerUp(pt, addDrawn); // terrain ignores the kaleidoscope: one landscape at a time
    } else if (tool === 'chain') {
        const nodes = state.chainBranches.flat();
        // Tie ends: the far end ties onto whatever the rope was drawn to
        if (state.chainAnchor) {
            mirrorsOf(pt).forEach((p, i) => {
                const branch = state.chainBranches[i] || [];
                const last = branch[branch.length - 1];
                const body = last && branch.length > 1 && bodyToTieTo(p, branch);
                if (body) tieRopeEnd(last, p, body);
            });
        }
        if (nodes.length > 0) {
            const set = new Set(nodes);
            const links = Composite.allConstraints(world).filter(c => set.has(c.bodyA) && set.has(c.bodyB));
            state.actionHistory.push({ bodies: nodes, constraints: [...links, ...(state.chainTies || [])] });
        }
        state.chainBranches = [];
        state.chainTies = [];
        state.chainStartTies = [];
    }

    autoSaveScene();
}

// A press, drag and release given in world coordinates, through the same handlers as the mouse. The level AI
// (js/dev/levelai/) plays the player's tools this way, so every rule a player meets applies to it too.
// points: where the press starts, the points the pointer passes through, and where it lets go.
export function playPointer(points) {
    if (!points || points.length === 0) return;
    const ev = pt => ({ worldPt: pt, button: 0, pointerId: -1, pointerType: 'mouse', isPrimary: true, target: canvas, preventDefault() {} });
    pointerDownAt(ev(points[0]));
    for (let i = 1; i < points.length; i++) handlePointerMove(ev(points[i]));
    handlePointerUp(ev(points[points.length - 1]));
}

export function initPointerInput() {
    canvas.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    // A touch the browser takes over (a system gesture): no loupe, and an aimed tap is dropped, not made
    window.addEventListener('pointercancel', e => {
        loupeEnd(e);
        if (e.pointerId === state.touchAim) state.touchAim = null;
        state.pulleyDrag = null; // (a wheel or rope half made is dropped)
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    // The canvas keeps touches and the wheel to itself: a tap makes no click after it, a long press no
    // menu or selection, and ctrl+wheel over the world doesn't zoom the page
    const keep = e => e.preventDefault();
    for (const type of ['touchstart', 'touchmove', 'touchend', 'wheel']) canvas.addEventListener(type, keep, { passive: false });
}
