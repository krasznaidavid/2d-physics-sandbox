// Challenge mode: loading levels, counting pieces, the goal check and the HUD.
import { playToneNote } from '../audio/audio.js';
import { beginFeeding, feedingStep, overfedText, updateFeedMeter } from './feeding.js';
import { CHALLENGES, LEVEL_FILES } from './levels.js';
import { recordResult } from './progress.js';
import { formatTime, scoreRun } from './scoring.js';
import { Composite, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { prevPosition, recordPoseSnapshot } from '../physics/body-utils.js';
import { addJointsInOrder } from '../physics/burning.js';
import { resetMaterialState } from '../physics/materials.js';
import { BREAK_LOAD, WHEEL_R, snappedRopes } from '../physics/pulley-joints.js';
import { retryOf, reviver } from '../matter/state.js';
import { deserializeScene } from '../scene/serialize.js';
import { applyGravityDirection, resetAllPoses } from '../scene/simulation.js';
import { burstSparks, consumeBodies } from '../toys/common.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { PLAIN_DISPENSER_SETTINGS } from '../toys/dispensers.js';
import { PLAIN_HOLE_SETTINGS } from '../toys/holes/core.js';
import { bringBackEatenFixed, forgetFixedSwaps } from '../toys/holes/ground.js';
import { showToast } from '../ui/toast.js';
import { TOOL_META, selectTool } from '../ui/tools.js';
import { carDefaults } from '../tools/car.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

// Tools that never cost a piece and are always allowed
const FREE_TOOLS = ['eraser'];
// ...and never allowed in a level: moving pieces by hand once they are down, or throwing them, would be cheating.
// (Right-click quick-grab is off in levels too: input/pointer.js.)
const NEVER_IN_LEVELS = ['grab'];

// What the inspector sets for the tools. Levels hide it, so a level fixes these (its toolSettings over
// these defaults), and leaving the level brings back the sandbox's own. A level's player places holes as
// holes always were, with none of the newer behaviours, unless its toolSettings ask for them.
const LEVEL_TOOL_DEFAULTS = {
    brushSize: 14, fluidType: 'water', fluidRate: 1, fluidLimit: null, material: null, singleShapeType: 'rectangle', shapeTypes: null, ...PLAIN_HOLE_SETTINGS,
    car: carDefaults('buggy'), sprayShape: 'mixed', chainAnchor: false, motorEnabled: false, motorElectric: false, pinGenerator: false, magnetElectric: false, lampFixed: true,
    motorSpeed: 3, thrusterAuto: true, thrustPower: 1, jointType: 'rod', breakableJoint: false, jellyFirmness: 'classic',
    magnetStrength: 1, magnetFixed: true, batteryStrength: 1, batteryFixed: true, fanPower: 1, fanFixed: true, springHeight: 250, springFixed: true, bumperKick: 1, conveyorSpeed: 1.5,
    ...PLAIN_DISPENSER_SETTINGS, dispenserFixed: true, pulleyWheels: true, pulleyWheelR: WHEEL_R, pulleyBreakable: false, pulleyLoad: BREAK_LOAD, pulleyWood: false, pulleyMetal: false,
    gravityDir: 'down'
};
let sandboxToolSettings = null;

function useLevelToolSettings(overrides) {
    if (!sandboxToolSettings) {
        sandboxToolSettings = Object.fromEntries(Object.keys(LEVEL_TOOL_DEFAULTS).map(k => [k, state[k]]));
    }
    Object.assign(state, LEVEL_TOOL_DEFAULTS, overrides || {});
    // A level that lets the player pick between shapes (ui/shape-picker.js) starts on one of them
    if (state.shapeTypes && !state.shapeTypes.includes(state.singleShapeType)) state.singleShapeType = state.shapeTypes[0];
    applyGravityDirection(state.gravityDir, false, true); // a level may point gravity up, or switch it off
    window.dispatchEvent(new CustomEvent('gravity-sketch:tool-settings'));
}

function restoreSandboxToolSettings() {
    if (!sandboxToolSettings) return;
    Object.assign(state, sandboxToolSettings);
    sandboxToolSettings = null;
    applyGravityDirection(state.gravityDir, false, true);
    window.dispatchEvent(new CustomEvent('gravity-sketch:tool-settings'));
}

const PICKUP_RADIUS = 16; // the ball (radius 15) collects a star pickup when they overlap
const PHYSICS_STEPS_PER_SECOND = 60;
let challengeStrokeCounter = 0;

export function nextChallengeStrokeId() {
    return ++challengeStrokeCounter;
}

function difficultyStars(level) {
    const d = level.difficulty || 1;
    return '★'.repeat(d) + '☆'.repeat(5 - d);
}

export function isLockedInChallenge(body) {
    return !!(state.challenge && body && body.customMeta && body.customMeta.levelLocked);
}

// A campaign level, from its level file (levels/<id>.json)
export function loadChallenge(index) {
    const def = LEVEL_FILES[index];
    if (!def) return;
    startLevel(structuredClone(def), { index, level: def.level }); // a copy: the bodies' meta must not write into the file
    showToast(`Level ${index + 1}: ${def.level.title} — draw, then turn on gravity!`);
}

// A level made in the editor (scene format v4: a scene plus its level settings), under the same rules.
// levelId: where it is kept in My Levels (null for a shared level); prefix: before the title in the bar.
export function loadCustomLevel(def, levelId, prefix = '') {
    const meta = def && def.level;
    if (!meta) return false;
    const level = { title: meta.title || 'Untitled level', hint: meta.hint || '', difficulty: 0, prefix,
        toolSettings: meta.toolSettings, gravityDir: meta.gravityDir, gravityFlip: meta.gravityFlip };
    if (!startLevel(def, { index: null, custom: true, levelId, def, level })) return false;
    showToast(`${level.title} — draw, then turn on gravity!`);
    return true;
}

// Build a level's scene and start it. extra: { index, custom, levelId, def, level } for beginChallenge.
function startLevel(def, extra) {
    const meta = def.level;
    if (!deserializeScene(def)) return false; // also clears the canvas and turns gravity off
    const bodies = bodiesAndDrops().filter(b => !(b.customMeta && b.customMeta.isArenaBound));
    const hero = bodies.find(b => b.customMeta && b.customMeta.isHero) || null;
    beginChallenge({
        ...extra,
        pieces: meta.pieces,
        par: meta.par,
        tools: meta.tools,
        toolSettings: { ...meta.toolSettings, gravityDir: meta.gravityDir || 'down' },
        gravityFlip: meta.gravityFlip || 0,
        feed: meta.feed,
        goal: meta.goal,
        carZone: meta.carZone || null,
        pickups: meta.pickups || [],
        hero,
        bodies,
        constraints: Composite.allConstraints(world)
    });
    return true;
}

// The one way into a level, whichever kind: everything already in the world belongs to it
function beginChallenge(spec) {
    const bodies = spec.bodies.filter(Boolean);
    bodies.forEach(b => {
        b.customMeta.levelLocked = true;
        recordPoseSnapshot(b);
    });
    // Wells and portals that belong to the level: the eraser and the grab tool leave them alone
    state.attractors.forEach(w => { w.levelLocked = true; });
    state.portals.forEach(pp => { pp.levelLocked = true; });
    state.thrusters.forEach(t => { t.levelLocked = true; });
    state.actionHistory = [];
    state.redoStack = [];
    forgetFixedSwaps(); // what a ground-eating hole ate before this level is no business of its Retry
    useLevelToolSettings(spec.toolSettings);
    const pieces = Math.max(1, spec.pieces || 1);
    state.challenge = {
        index: spec.index,
        custom: !!spec.custom,
        levelId: spec.levelId || null,
        def: spec.def || null,
        level: spec.level,
        maxPieces: pieces,
        par: Math.min(pieces, spec.par || pieces),
        used: 0,
        pickups: spec.pickups.map(p => ({ x: p.x, y: p.y, taken: false })),
        steps: 0, // physics steps with gravity on: the level's clock
        result: null,
        goal: { ...spec.goal },
        carZone: spec.carZone || null, // where cars may be dropped (car levels)
        hero: spec.hero,
        // Moving pieces, and fixed ones that can burn, melt or break away
        levelBodies: bodies.filter(b => !b.isStatic || (b.customMeta && b.customMeta.material)),
        levelConstraints: spec.constraints || [],
        levelThrusters: [...state.thrusters],
        tools: spec.tools && spec.tools.length > 0 ? spec.tools : null,
        solved: false,
        insideSteps: 0,
        // Chimes the level wants rung before the goal counts; chimesInOrder: rung 1, 2, 3...
        chimes: bodies.filter(b => b.customMeta && b.customMeta.chime),
        chimesInOrder: bodies.some(b => b.customMeta && b.customMeta.chimeOrder > 0),
        // What the level's black holes must eat, or must not, before the goal counts (challenges/feeding.js)
        feed: beginFeeding(spec.feed),
        startGravityDir: state.gravityDir,
        gravityFlip: spec.gravityFlip || 0 // steps between flips of gravity, down and up (0: never)
    };
    const chimeReset = retryOf('chime');
    state.challenge.chimes.forEach(b => chimeReset(b.customMeta));
    const hud = document.getElementById('challengeHud');
    hud.classList.remove('hidden');
    hud.classList.add('flex');
    dimDisallowedTools();
    updateChallengeHud();
    window.dispatchEvent(new CustomEvent('gravity-sketch:level-reset'));
}

// Start the current level over without the player's pieces
export function restartChallenge() {
    const c = state.challenge;
    if (!c) return;
    if (c.custom) loadCustomLevel(c.def, c.levelId, c.level.prefix);
    else loadChallenge(c.index);
}

export function exitChallenge() {
    state.challenge = null;
    state.challengeStroke = null;
    restoreSandboxToolSettings();
    dimDisallowedTools();
    const hud = document.getElementById('challengeHud');
    if (hud) {
        hud.classList.add('hidden');
        hud.classList.remove('flex');
    }
}

export function retryChallenge() {
    const c = state.challenge;
    if (!c) return;
    // Pieces broken, bitten or melted off things go; level pieces that were eaten, burnt or melted come
    // back; then everything snaps back, cold. Walls and ground a hole ate (fixed, so not among the level's
    // moving pieces) are put back whole first.
    bringBackEatenFixed();
    const derived = bodiesAndDrops().filter(b => b.customMeta && b.customMeta.derived);
    if (derived.length > 0) consumeBodies(derived, false);
    const inWorld = new Set(bodiesAndDrops());
    const missing = c.levelBodies.filter(b => !inWorld.has(b));
    const comeBack = reviver(); // (what it sets: js/matter/state.js)
    c.levelBodies.forEach(b => comeBack(b.customMeta));
    if (missing.length > 0) worldAdd(missing);
    const inWorldConstraints = new Set(Composite.allConstraints(world));
    const lostConstraints = c.levelConstraints.filter(k => !inWorldConstraints.has(k));
    // (a rope among the others where it was, not after the player's: physics/burning.js)
    if (lostConstraints.length > 0) addJointsInOrder(lostConstraints);
    snappedRopes.length = 0; // (a snapped rope's ends falling away: drawing only, and its rope may be back)
    c.levelThrusters.forEach(t => { if (!state.thrusters.includes(t)) state.thrusters.push(t); });
    resetMaterialState(bodiesAndDrops());
    resetAllPoses(); // the holes too: as they were placed
    c.solved = false;
    c.insideSteps = 0;
    c.steps = 0;
    if (c.gravityFlip) applyGravityDirection(c.startGravityDir, false, true);
    c.result = null;
    c.pickups.forEach(p => { p.taken = false; });
    const chimeReset = retryOf('chime');
    c.chimes.forEach(b => chimeReset(b.customMeta));
    c.feed = beginFeeding(c.feed); // the holes are empty again: the count starts over
    updateChallengeHud();
    window.dispatchEvent(new CustomEvent('gravity-sketch:level-reset'));
}

// "lava, 60 drops at 15/s": what the player's dispenser pours in the level open now
function dispenserBrief() {
    const kind = FLUID_TYPES[state.dispenserKind] ? FLUID_TYPES[state.dispenserKind].label.toLowerCase() : 'water';
    const big = Math.abs(state.dispenserVolume - PLAIN_DISPENSER_SETTINGS.dispenserVolume) > 1e-9 ? `, ${state.dispenserVolume.toFixed(1)}x drops` : '';
    return `${kind}, ${Math.round(state.dispenserCapacity)} drops at ${Math.round(state.dispenserRate)}/s${big}`;
}

function toolLabel(tool) {
    return TOOL_META[tool] ? TOOL_META[tool].title : tool;
}

// Some levels only allow certain tools: the toolbar shows only those (and grab and the eraser)
function dimDisallowedTools() {
    const c = state.challenge;
    const tools = c && c.tools;
    const allowed = tool => !c || (!NEVER_IN_LEVELS.includes(tool) && (!tools || FREE_TOOLS.includes(tool) || tools.includes(tool)));
    document.querySelectorAll('.tool-btn').forEach(btn => {
        btn.style.display = allowed(btn.dataset.tool) ? '' : 'none';
    });
    if (!allowed(state.activeTool)) selectTool(tools ? tools[0] : 'freehand');
}

export function challengeAllowsTool(tool) {
    const c = state.challenge;
    if (c && NEVER_IN_LEVELS.includes(tool)) return false;
    if (!c || !c.tools || FREE_TOOLS.includes(tool) || c.tools.includes(tool)) return true;
    showToast(`This level only allows: ${c.tools.map(toolLabel).join(', ')}`);
    return false;
}

function chimesLeft(c) {
    return c.chimes.filter(b => !b.customMeta.chimeLit).length;
}

// Something rang one of the level's chimes: it lights up. In a level that wants them in order, the next one
// lights; a wrong one puts them all out again (and lights itself if it is the first).
export function ringChime(block) {
    const c = state.challenge;
    const meta = block.customMeta;
    if (!c || c.solved || !state.gravityEnabled || !c.chimes.includes(block) || meta.chimeLit) return;
    if (c.chimesInOrder) {
        const unlit = c.chimes.filter(b => !b.customMeta.chimeLit);
        const next = Math.min(...unlit.map(b => b.customMeta.chimeOrder));
        if (meta.chimeOrder !== next) {
            const any = c.chimes.some(b => b.customMeta.chimeLit);
            c.chimes.forEach(b => { b.customMeta.chimeLit = false; });
            if (meta.chimeOrder === 1) meta.chimeLit = true;
            if (any) showToast('Wrong note: start again from 1');
            updateChallengeHud();
            return;
        }
    }
    meta.chimeLit = true;
    if (chimesLeft(c) === 0) playToneNote('C6', 0.5, '16n');
    updateChallengeHud();
}

// The golden ball touched a hazard, or the level is lost some other way (why: what the toast says)
export function popHero(hero, why = '💥 Popped by the spikes! Press Retry to try again') {
    const c = state.challenge;
    if (!c || c.solved || hero.customMeta.consumed) return;
    burstSparks(hero.position.x, hero.position.y, 40, ['#facc15', '#ef4444', '#fde047'], 5);
    playToneNote('C2', 0.6, '8n');
    consumeBodies([hero], false);
    c.insideSteps = 0;
    showToast(why);
}

export function challengeAllowsNewPiece() {
    const c = state.challenge;
    if (!c || c.used < c.maxPieces) return true;
    showToast('No pieces left — Undo one (Ctrl+Z) or press Retry');
    return false;
}

export function finishChallengeStroke() {
    const stroke = state.challengeStroke;
    state.challengeStroke = null;
    const c = state.challenge;
    if (!stroke || !c) return;
    const hist = state.actionHistory;
    if (hist.length > stroke.histLen) {
        for (let i = stroke.histLen; i < hist.length; i++) hist[i].challengeStroke = stroke.id;
        c.used++;
        updateChallengeHud();
    }
}

export function refundChallengePiece(entry) {
    const c = state.challenge;
    if (!c || !entry.challengeStroke) return;
    if (state.actionHistory.some(e => e.challengeStroke === entry.challengeStroke)) return;
    c.used = Math.max(0, c.used - 1);
    updateChallengeHud();
}

// Redoing a piece costs it again; false if none are left
export function reclaimChallengePiece(entry) {
    const c = state.challenge;
    if (!c || !entry.challengeStroke) return true;
    if (state.actionHistory.some(e => e.challengeStroke === entry.challengeStroke)) return true;
    if (!challengeAllowsNewPiece()) return false;
    c.used++;
    updateChallengeHud();
    return true;
}

// Distance from point q to the segment a-b
function distanceToSegment(q, a, b) {
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey) / len2)) : 0;
    return Math.hypot(q.x - a.x - ex * t, q.y - a.y - ey * t);
}

// The ball collects any star pickup it passed through this step (its whole path, so fast balls count too)
function collectPickups(c, hero) {
    const reach = (hero.circleRadius || 15) + PICKUP_RADIUS;
    c.pickups.forEach(p => {
        if (p.taken || distanceToSegment(p, prevPosition(hero), hero.position) > reach) return;
        p.taken = true;
        burstSparks(p.x, p.y, 26, ['#fde047', '#facc15', '#fef9c3', '#22d3ee'], 4);
        playToneNote(c.pickups.every(q => q.taken) ? 'C6' : 'G5', 0.55, '16n');
        updateChallengeHud();
    });
}

function currentRun(c) {
    return {
        used: c.used,
        maxPieces: c.maxPieces,
        par: c.par,
        pickupsTaken: c.pickups.filter(p => p.taken).length,
        pickupsTotal: c.pickups.length,
        seconds: c.steps / PHYSICS_STEPS_PER_SECOND
    };
}

// The clock and the score the level would give right now, in the HUD
export function updateChallengeClock() {
    const c = state.challenge;
    if (!c) return;
    const run = currentRun(c);
    document.getElementById('challengeTime').textContent = formatTime(c.result ? c.result.time : run.seconds);
    document.getElementById('challengeScore').textContent = (c.result ? c.result.points : scoreRun(run).points).toLocaleString('en-US');
}

export function checkChallengeGoal() {
    const c = state.challenge;
    if (!c || c.solved) return;
    const hero = c.hero;
    if (!hero || (hero.customMeta && hero.customMeta.consumed)) {
        c.insideSteps = 0;
        return;
    }
    c.steps++;
    if (c.gravityFlip && state.gravityEnabled && c.steps % c.gravityFlip === 0) flipGravity();
    if (c.pickups.length > 0) collectPickups(c, hero);
    // A feeding level: holes that ate too much lose it, like a popped ball; hungry ones hold the goal shut
    const feeding = c.feed ? feedingStep(c) : 'fed';
    if (feeding === 'lost') {
        popHero(hero, overfedText(c));
        return;
    }
    const p = hero.position;
    const g = c.goal;
    const inside = p.x > g.x && p.x < g.x + g.w && p.y > g.y && p.y < g.y + g.h && chimesLeft(c) === 0 && feeding === 'fed';
    c.insideSteps = inside ? c.insideSteps + 1 : 0;
    if (c.insideSteps > 45) challengeSolved();
}

// A flip-flop level turns gravity over every few seconds
function flipGravity() {
    applyGravityDirection(state.gravityDir === 'up' ? 'down' : 'up', false, true);
    playToneNote(state.gravityDir === 'up' ? 'G4' : 'C4', 0.4, '16n');
    showToast(state.gravityDir === 'up' ? '⇧ Gravity flipped: up' : '⇩ Gravity flipped: down');
}

function challengeSolved() {
    const c = state.challenge;
    c.solved = true;
    const hero = c.hero.position;
    burstSparks(hero.x, hero.y, 70, ['#f43f5e', '#facc15', '#22d3ee', '#a3e635', '#c084fc'], 7);
    ['C5', 'E5', 'G5', 'C6'].forEach((note, i) => setTimeout(() => playToneNote(note, 0.7, '8n'), i * 110));
    const run = currentRun(c);
    const score = scoreRun(run);
    const time = Math.round(run.seconds * 10) / 10;
    c.result = { ...score, time };
    // Solved with the level's saved solution (the lightbulb): no stars, nothing saved
    const withSolution = !!c.usedSolution;
    const saved = c.custom || withSolution
        ? { record: null, newBest: false, previous: null }
        : recordResult(c.index, { stars: score.stars, points: score.points, pieces: c.used, time });
    showToast(withSolution
        ? '🎉 Solved with the solution. Now try it your own way for stars!'
        : `🎉 Solved! ${'★'.repeat(score.stars)}${'☆'.repeat(3 - score.stars)}  ${score.points.toLocaleString('en-US')} points`);
    updateChallengeHud();
    updateChallengeClock();
    window.dispatchEvent(new CustomEvent('gravity-sketch:level-solved', {
        detail: {
            index: c.index, custom: c.custom, levelId: c.levelId, run, score, time, withSolution,
            record: saved.record, newBest: saved.newBest, previous: saved.previous
        }
    }));
}

export function updateChallengeHud() {
    const c = state.challenge;
    if (!c) return;
    document.getElementById('challengeTitle').textContent = c.custom
        ? `${c.level.prefix || ''}${c.level.title}`
        : `Level ${c.index + 1}/${CHALLENGES.length}: ${c.level.title}  ${difficultyStars(c.level)}`;
    const tools = c.tools ? ` Tools: ${c.tools.map(toolLabel).join(', ')}.` : '';
    const liquid = state.fluidLimit > 0 && (!c.tools || c.tools.includes('fluid')) ? ` Liquid: ${state.fluidLimit} drops a pour.` : '';
    // The player can't see the Dispenser tool's panel in a level: say what it pours where the level lists it
    const dispenser = c.tools && c.tools.includes('dispenser') ? ` Dispenser: ${dispenserBrief()}.` : '';
    const hint = document.getElementById('challengeHint');
    hint.textContent = (c.level.hint + tools + liquid + dispenser).trim();
    hint.title = hint.textContent;
    // Pieces: filled dots are left to use; the ones past par are rimmed in red (using them loses par's star)
    const pieces = document.getElementById('challengePieces');
    pieces.innerHTML = '';
    for (let i = 0; i < c.maxPieces; i++) {
        const dot = document.createElement('span');
        const spent = i < c.used;
        const overPar = i >= c.par;
        dot.className = 'w-2.5 h-2.5 rounded-full ' + (spent
            ? `border ${overPar ? 'border-rose-400/70' : 'border-zinc-500'}`
            : `${overPar ? 'bg-rose-400/80 shadow-rose-400/40' : 'bg-amber-400 shadow-amber-400/50'} shadow`);
        pieces.appendChild(dot);
    }
    const left = c.maxPieces - c.used;
    pieces.title = `${left} of ${c.maxPieces} pieces left. Par: ${c.par} (use no more for a star)`;
    const pickupBox = document.getElementById('challengePickups');
    pickupBox.classList.toggle('hidden', c.pickups.length === 0);
    pickupBox.textContent = c.pickups.map(p => (p.taken ? '★' : '☆')).join('');
    pickupBox.title = `Star pickups: ${c.pickups.filter(p => p.taken).length} of ${c.pickups.length} collected`;
    const chimeBox = document.getElementById('challengeChimes');
    if (chimeBox) {
        const rung = c.chimes.length - chimesLeft(c);
        chimeBox.classList.toggle('hidden', c.chimes.length === 0);
        chimeBox.textContent = `♪ ${rung}/${c.chimes.length}`;
        chimeBox.title = `Chimes rung${c.chimesInOrder ? ' in order' : ''}: ${rung} of ${c.chimes.length}. `
            + 'Ring them all, then reach the goal.';
    }
    updateFeedMeter(c);
    updateChallengeClock();
    const status = document.getElementById('challengeStatus');
    status.classList.toggle('hidden', !c.solved);
    document.getElementById('challengeExitBtn').title = c.custom ? 'Leave the level' : 'Level select';
}
