// The fixed-timestep physics step and the render loop.
import { electricSoundFrame } from './audio/electric-sound.js';
import { fireSoundFrame } from './audio/fire-sound.js';
import { pourSoundFrame } from './audio/pour-sound.js';
import { checkChallengeGoal, updateChallengeClock } from './challenges/challenge.js';
import { canvas, ctx } from './core/canvas.js';
import { Composite, Engine, engine, world } from './core/engine.js';
import { fpsFrame, frameDone, perf, perfAdd, perfFrame, perfNote } from './core/perf.js';
import { state } from './core/state.js';
import { WORLD, useScreenTransform, useWorldTransform, view } from './core/view.js';
import { arenaBounds } from './physics/arena.js';
import { flushAcid } from './physics/acid.js';
import { steerGrabbed } from './physics/body-utils.js';
import { processDissolves, soakStep } from './physics/fluids.js';
import { stepEtch } from './physics/etch.js';
import { crushCrumbs } from './physics/fracture.js';
import { stepGas } from './physics/gas.js';
import { stepBlasts } from './physics/blast.js';
import { applyBalloonLift, burningBodies, electricNow, stepMaterials } from './physics/materials.js';
import { stepSoftBodies } from './physics/jelly.js';
import { stepMotorsThrustersAndBreakables } from './physics/mechanisms.js';
import { stepWorldPulleys, turnRopeEnds } from './physics/pulley-joints.js';
import { drawKeptBackdrop, keepBackdrop } from './render/backdrop-cache.js';
import { drawBackgroundGrid } from './render/background.js';
import { drawPhysicsBodies } from './render/bodies.js';
import { drawConstraintsAndThrusters } from './render/constraints.js';
import {
    drawChallengeGoal, drawChallengePickups, drawEditorGoal, drawEditorOverlay, drawShockwaves, drawWellsAndPortals
} from './render/effects.js';
import { drawHolesOver } from './render/holes.js';
import { drawSoftBodyJellies } from './render/jellies.js';
import { drawLaser } from './render/laser.js';
import { drawWorkshop } from './render/workshop.js';
import { torchStep } from './tools/blowtorch.js';
import { applyDispensers, pouringNow } from './toys/dispensers.js';
import { applyFans } from './toys/fans.js';
import { gadgetsAfterStep, gadgetsBeforeStep } from './toys/gadgets/index.js';
import { applyMagnets } from './toys/magnets.js';
import { drawInteractivePreviews, drawParticles } from './render/overlays.js';
import { resolutionFrame } from './render/resolution.js';
import { drawSelection } from './tools/select.js';
import { drawTerrain } from './render/terrain.js';
import { collectConstrainedBodies } from './toys/common.js';
import { holesAfterStep, holesBeforeStep } from './toys/holes/core.js';
import { stepPortals } from './toys/portals.js';
import { REWIND_EVERY_STEPS, recordRewindSnapshot, stepRewindPlayback, updateRewindUi } from './toys/rewind.js';
import { applyGravityWells, swallowIntoWells } from './toys/wells.js';
import { drawLoupe, loupeActive } from './ui/loupe.js';
import { sceneStatus } from './render/scene-gl.js';
import { bodiesAndDrops } from './physics/drops/index.js';
import { stepParticles } from './physics/drops/particles.js';

// Refresh-rate independent fixed-timestep simulation loop
const FIXED_DT = 1000 / 60;
// Catch-up steps stop once a frame has spent this long on physics (one step always runs). A scene too
// heavy for real time then plays in slow motion at a usable frame rate, instead of piling up catch-up
// steps that make every frame slower still.
const MAX_STEPS_PER_FRAME = 3;
const PHYSICS_BUDGET_MS = 12;
let lastFrameTime = performance.now();
let lastScriptMs = 0; // how long the last frame's own work took
let accumulator = 0;

export function resetAccumulator() {
    accumulator = 0;
}
let frameCounter = 0;
let lastBodyCount = -1;

// One simulation step plus everything the new toys do around it
export function physicsStep() {
    const all = bodiesAndDrops();
    steerGrabbed();
    holesBeforeStep(all);
    applyGravityWells(all);
    applyBalloonLift(all);
    applyMagnets(all);
    applyFans(all);
    applyDispensers(all);
    gadgetsBeforeStep();
    torchStep();
    stepMotorsThrustersAndBreakables();
    stepSoftBodies();
    stepBlasts();
    stepWorldPulleys(); // (last: a rope's pull counts the forces given before it: docs/pulleys.md)
    Engine.update(engine, FIXED_DT);
    turnRopeEnds();
    stepParticles(engine);
    gadgetsAfterStep();
    if (state.portals.length > 0 || state.attractors.length > 0) {
        const bodies = bodiesAndDrops();
        const constrained = collectConstrainedBodies();
        if (state.portals.length > 0) stepPortals(bodies, constrained);
        if (state.attractors.length > 0) {
            swallowIntoWells(bodies, constrained);
            holesAfterStep();
        }
    }
    stepMaterials();
    soakStep();
    crushCrumbs();
    if (state.pendingDissolve.size > 0) processDissolves();
    flushAcid();
    stepEtch();
    stepGas();
    if (state.challenge) checkChallengeGoal();
    if (++state.stepCounter % REWIND_EVERY_STEPS === 0) recordRewindSnapshot();
}

// The bars around the world frame, and a faint edge where the world ends
function drawLetterbox() {
    useScreenTransform(ctx);
    ctx.fillStyle = '#030305';
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
    if (view.ox > 1 || view.oy > 1) {
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.18)';
        ctx.lineWidth = 1;
        ctx.strokeRect(view.ox - 0.5, view.oy - 0.5, WORLD.w * view.scale + 1, WORLD.h * view.scale + 1);
    }
}

export function renderLoop(now) {
    const rawDelta = now - lastFrameTime;
    lastFrameTime = now;
    const clampedDelta = Math.min(rawDelta, 50);
    const frameStart = performance.now();
    fpsFrame(now);
    resolutionFrame(rawDelta, lastScriptMs, frameStart);

    const allBodiesNow = bodiesAndDrops();

    let steps = 0;
    let physicsMs = 0;
    if (state.gravityEnabled && !state.timePaused && !state.menuPaused) {
        // A big blast holds the world still for a few frames (physics/blast.js): drawing goes on, no time is lost
        if (state.hitStop > 0) state.hitStop--;
        else accumulator += clampedDelta * state.timeScale;
        const physicsStart = performance.now();
        while (accumulator >= FIXED_DT) {
            physicsStep();
            accumulator -= FIXED_DT;
            steps++;
            if (steps >= MAX_STEPS_PER_FRAME || performance.now() - physicsStart > PHYSICS_BUDGET_MS) {
                // Drop the time we couldn't simulate rather than owing it to the next frame
                accumulator = Math.min(accumulator, FIXED_DT);
                break;
            }
        }
        physicsMs = performance.now() - physicsStart;
        perfAdd('physics', physicsMs);
    } else {
        accumulator = 0;
    }
    if (state.timePaused) stepRewindPlayback();

    // Screen shake after a bomb
    let shakeX = 0;
    let shakeY = 0;
    if (state.shake > 0.3) {
        // A smooth shudder rather than a new jitter every frame
        const t = now / 1000;
        shakeX = state.shake * 0.5 * (Math.sin(t * 41) + 0.6 * Math.sin(t * 67 + 1.3)) / 1.6;
        shakeY = state.shake * 0.5 * (Math.sin(t * 37 + 2.1) + 0.6 * Math.sin(t * 59 + 0.4)) / 1.6;
        state.shake *= 0.86;
    } else {
        state.shake = 0;
    }

    const drawStart = perf.on ? performance.now() : 0;
    // The bars, the backdrop and the terrain come from a kept picture when they haven't changed (a shaking
    // screen draws them itself)
    // A big blast's zoom punch (physics/blast.js): the view leans in on it for a few frames
    const punch = state.zoomPunch;
    const punching = !!punch && punch.amt > 0.002;
    if (punch && !punching) state.zoomPunch = null;
    const shaking = shakeX !== 0 || shakeY !== 0 || punching;
    const kept = !shaking && drawKeptBackdrop();
    if (!kept) drawLetterbox();
    ctx.save();
    useWorldTransform(ctx);
    // Nothing is drawn outside the world frame
    ctx.beginPath();
    ctx.rect(0, 0, WORLD.w, WORLD.h);
    ctx.clip();
    ctx.save();
    ctx.translate(shakeX, shakeY);
    if (punching) {
        const z = 1 + punch.amt;
        ctx.translate(punch.x, punch.y);
        ctx.scale(z, z);
        ctx.translate(-punch.x, -punch.y);
        punch.amt *= 0.82;
    }
    if (!kept) {
        drawBackgroundGrid();
        drawTerrain();
        if (!shaking) keepBackdrop();
    }
    drawWellsAndPortals();
    drawChallengeGoal();
    drawEditorGoal();
    drawSoftBodyJellies();
    drawPhysicsBodies();
    drawChallengePickups();
    drawEditorOverlay();
    drawConstraintsAndThrusters();
    drawParticles();
    drawLaser();
    drawWorkshop();
    drawHolesOver();
    drawInteractivePreviews();
    drawSelection();
    drawShockwaves();
    ctx.restore(); // (the shake and the punch)
    if (state.timePaused) {
        // Cool tint while time is stopped
        ctx.fillStyle = 'rgba(56,189,248,0.06)';
        ctx.fillRect(0, 0, WORLD.w, WORLD.h);
    }
    ctx.restore();
    if (loupeActive()) drawLoupe(); // (copies the frame just drawn)
    if (perf.on) {
        perfAdd('draw', performance.now() - drawStart);
        perfNote('canvas', `${canvas.width} x ${canvas.height}   sharpness ${view.dpr}`);
        perfNote('backdrop', kept ? 'kept' : 'drawn');
        perfNote('scene', sceneStatus());
        perfFrame(rawDelta, steps, allBodiesNow.length - arenaBounds.length);
    }
    fireSoundFrame(burningBodies()); // (silent while paused, rewinding or behind a menu)
    pourSoundFrame(pouringNow()); // (the same)
    electricSoundFrame(electricNow()); // (the same)
    if (state.timePaused || frameCounter % 10 === 0) updateRewindUi(false);
    if (state.challenge && frameCounter % 6 === 0) updateChallengeClock();

    // Update live body counter periodically
    if (frameCounter++ % 15 === 0) {
        const totalUserBodies = allBodiesNow.length - arenaBounds.length;
        if (totalUserBodies !== lastBodyCount) {
            lastBodyCount = totalUserBodies;
            document.getElementById('bodyCountVal').textContent = totalUserBodies;
        }
    }

    lastScriptMs = performance.now() - frameStart;
    frameDone(rawDelta, physicsMs, steps, lastScriptMs, allBodiesNow.length - arenaBounds.length);
    requestAnimationFrame(renderLoop);
}
