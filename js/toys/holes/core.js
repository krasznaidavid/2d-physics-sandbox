// Black and white holes: what one is made of, and where its behaviours hook in.
//
// A hole (a "well") is a plain object in state.attractors:
//     x, y        where its core is
//     mode        'pull' (a black hole) or 'push' (a white hole)
//     strength    how strong it was made (the slider: 0.3 to 3)
//     swallow     does a black hole eat what reaches its core
//     traits      booleans (WELL_TRAITS below), each switching one behaviour on. A hole with none behaves
//                 as holes always have: every level and preset made before the traits counts on that.
//     and what the simulation keeps on it (WELL_SAVED and the feature modules say what).
// How big a hole is and how hard it pulls comes from size.js (powerOf, horizonOf...), not from strength.
//
// A behaviour is a feature module in this folder: an object with some of the hooks below, listed in
// features.js. A feature acts only on holes that carry its trait. Besides hooks it may list
//     saved: ['field', ...]      fields it keeps on a hole that a scene should save
//     lengths: ['field', ...]    the ones among them that are lengths or speeds (see WELL_LENGTHS)
//     leaves: { trait: [...] }   fields a trait leaves on a hole, taken off when the trait is switched off
//     beforeStep(bodies)     each physics step, before the pull is applied and the engine moves things
//     afterStep(bodies)      each physics step, after the holes have eaten (bodies: what is left)
//     ate(meal)              a hole ate something (noteMeal says what a meal holds)
//     added(well)            a hole was placed, loaded, or made by the simulation
//     removed(well, why)     a hole is gone: 'erased', 'undone', 'cleared', or by the simulation
//                            'evaporated', 'merged', 'spent'
//     restored()             Rewind, Retry or Reset Pose put the holes back as they were
//     drawUnder(well, t)     each frame, for each hole: under the bodies, after the hole itself is drawn
//     drawOver(well, t)      each frame, for each hole: over the bodies
//     drawOnce(t)            each frame, once, over the bodies (t: seconds)
//
// What a feature keeps for a hole goes on the hole itself, as numbers, strings and booleans. Rewind, Retry
// and Reset Pose copy holes field by field, so a list or object kept on a hole is replaced by a new one
// when it changes, never changed in place. Private scratch that needn't survive a rewind can live in a
// WeakMap keyed by the hole.
import { Composite, world } from '../../core/engine.js';
import { state } from '../../core/state.js';
import { bodiesAndDrops, isDrop } from '../../physics/drops/index.js';

// trait -> its name in the tool's panel
export const WELL_TRAITS = {
    grows: 'Grows', // life.js: bigger with every meal, smaller again when it starves
    evaporates: 'Evaporates', // life.js: starved long enough, it shrinks to nothing and goes out with a flash
    reacts: 'Reacts to food', // life.js: TNT makes it burp, lava heats its disc, ice chills it
    drifts: 'Drifts', // motion.js: it can be thrown, holes pull each other and merge
    feeds: 'Feeds white hole', // feeds.js: what it eats comes out of the nearest white hole, in pieces
    jets: 'Jets', // jets.js: feeding fast, it fires a beam along its jet angle
    slowsTime: 'Slows time', // time.js: things move and burn slower close to it
    orbits: 'Clean orbits', // orbits.js: things circle it without spiralling in
    whirls: 'Whirlpool', // whirl.js: liquids spiral in as a stream and boil near the core (and wells.js: long strokes are torn up)
    eatsGround: 'Eats ground' // ground.js: it bites through walls and terrain too
};
export const TRAIT_NAMES = Object.keys(WELL_TRAITS);

// What a scene saves of a hole, besides its traits (and what the features list as saved)
export const WELL_SAVED = [
    'x', 'y', 'mode', 'strength', 'swallow',
    'vx', 'vy', // a hole on the move, px a step
    'eaten', 'meals', // what it has eaten so far (px² and how many bites)
    'spin', // orbits.js: which way and how hard it swirls what it pulls (1 when left out)
    'jetAngle' // jets.js: degrees, 0 pointing right and -90 up
];
// The saved fields that are lengths or speeds: they stretch with the frame when a scene is fitted to the
// world or a level to its play area
export const WELL_LENGTHS = ['vx', 'vy'];
// Fields a save leaves out at zero. Any other zero says something (spin 0: no swirl; jetAngle 0: to the right).
const ZERO_IS_NOTHING = ['vx', 'vy', 'eaten', 'meals'];

const HOOKS = ['beforeStep', 'afterStep', 'ate', 'added', 'removed', 'restored', 'drawUnder', 'drawOver', 'drawOnce'];
const hooks = Object.fromEntries(HOOKS.map(name => [name, []]));
const leaves = {}; // trait -> the fields it leaves on a hole (see setTrait)

export function registerHoleFeature(feature) {
    HOOKS.forEach(name => {
        if (typeof feature[name] === 'function' && !hooks[name].includes(feature)) hooks[name].push(feature);
    });
    (feature.saved || []).forEach(k => { if (!WELL_SAVED.includes(k)) WELL_SAVED.push(k); });
    (feature.lengths || []).forEach(k => { if (!WELL_LENGTHS.includes(k)) WELL_LENGTHS.push(k); });
    Object.entries(feature.leaves || {}).forEach(([trait, fields]) => {
        leaves[trait] = [...(leaves[trait] || []), ...fields];
    });
}

function run(name, a, b) {
    const list = hooks[name];
    for (let i = 0; i < list.length; i++) list[i][name](a, b);
}

// ---- Making and removing ----------------------------------------------------------------------------

// A hole that isn't in the world yet
export function makeWell(fields) {
    return { mode: 'pull', strength: 1, swallow: true, ...fields };
}

// Switches a behaviour on or off on a hole that is already in the scene. Off, it takes what the behaviour
// kept on the hole with it: a hole that stops growing is its placed size again, one that stops drifting
// stands still.
export function setTrait(well, name, on) {
    if (!TRAIT_NAMES.includes(name)) return;
    if (on) {
        well[name] = true;
        return;
    }
    delete well[name];
    (leaves[name] || []).forEach(k => delete well[k]);
}

// The hole tools' settings that make a hole as holes always were: what a level gives the player unless the
// level says otherwise, and what the level editor leaves out of a level. wellRails: whether the player may
// drag a rail out of a new hole (holes/motion.js); the sandbox always may.
export const PLAIN_HOLE_SETTINGS = Object.freeze({
    wellMode: 'pull', wellStrength: 1, wellSwallow: true, wellSpin: 1, wellJetAngle: -90,
    wellTraits: Object.freeze({}), gunPower: 1, wellRails: false
});

// The traits switched on in a set like state.wellTraits, as fields for makeWell
export function traitFields(traits) {
    const out = {};
    TRAIT_NAMES.forEach(name => { if (traits && traits[name]) out[name] = true; });
    return out;
}

const starts = new WeakMap(); // hole -> how it was placed (for Reset Pose and a level's Retry)
let lost = []; // holes the simulation removed since the scene was made: they come back with Retry
// hole -> why the simulation last took it ('merged'...). Kept when Rewind brings the hole back: replayed
// past that moment, it goes again (restoreWellSnapshot)
const takenBy = new WeakMap();

// Fields that say where a hole stands in the app, not how it is: copying a hole back leaves them alone
const NOT_STATE = ['levelLocked', 'held'];

function copyOf(well) {
    return { ...well };
}

function putBack(well, copy) {
    Object.keys(well).forEach(k => { if (!(k in copy) && !NOT_STATE.includes(k)) delete well[k]; });
    Object.keys(copy).forEach(k => { if (!NOT_STATE.includes(k)) well[k] = copy[k]; });
}

// Remembers how a hole is now as the way it was placed. Call it after the player moves or changes one
// while gravity is off.
export function markWellStart(well) {
    starts.set(well, copyOf(well));
}

// Puts a hole into the world. One the simulation made itself (a merged hole, a shot from the hole gun)
// says so with spawned: true: it isn't saved with the scene, and Rewind and Retry take it away again.
export function addWell(well) {
    state.attractors.push(well);
    if (!well.spawned) markWellStart(well);
    run('added', well);
    return well;
}

const BY_SIMULATION = ['evaporated', 'merged', 'spent'];

// Takes a hole out of the world. why: see the removed hook above.
export function removeWell(well, why = 'erased') {
    const i = state.attractors.indexOf(well);
    if (i < 0) return false;
    state.attractors.splice(i, 1);
    if (BY_SIMULATION.includes(why)) {
        well.lost = why;
        takenBy.set(well, why);
        if (!well.spawned) lost.push(well);
    }
    if (state.grabbedToy === well) state.grabbedToy = null;
    run('removed', well, why);
    return true;
}

// The scene is being emptied
export function clearWells() {
    const gone = state.attractors;
    state.attractors = [];
    lost = [];
    gone.forEach(well => run('removed', well, 'cleared'));
}

// Undo takes a placed hole away, Redo puts it back
export function restoreWell(well) {
    if (state.attractors.includes(well)) return;
    delete well.lost;
    state.attractors.push(well);
    run('added', well);
}

// ---- Each step ---------------------------------------------------------------------------------------

function bodyIsThere(body) {
    return !(body.customMeta && body.customMeta.consumed) && Composite.get(world, body.id, 'body') === body;
}

// A hole fixed to a body (anchorBody, at anchorX, anchorY from its centre, unturned) goes where it goes
function followAnchor(well) {
    const body = well.anchorBody;
    if (!bodyIsThere(body)) {
        well.anchorBody = null;
        return;
    }
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    const ax = well.anchorX || 0;
    const ay = well.anchorY || 0;
    const x = body.position.x + ax * cos - ay * sin;
    const y = body.position.y + ax * sin + ay * cos;
    well.vx = x - well.x;
    well.vy = y - well.y;
    well.x = x;
    well.y = y;
}

// Moves the holes that move (vx, vy: px a step; held: the player is dragging it), counts down the ones
// with a set life (life: steps left), then the features' turn
export function holesBeforeStep(bodies) {
    const wells = state.attractors;
    if (wells.length === 0) return;
    for (let i = wells.length - 1; i >= 0; i--) {
        const well = wells[i];
        if (well.anchorBody) followAnchor(well);
        else if ((well.vx || well.vy) && !well.held) {
            well.x += well.vx || 0;
            well.y += well.vy || 0;
        }
        if (well.life > 0 && --well.life <= 0) removeWell(well, 'spent');
    }
    run('beforeStep', bodies);
}

const FED_FADES = 0.97; // a step: how fast "fed lately" wears off (to a tenth in about 75 steps)

export function holesAfterStep() {
    const wells = state.attractors;
    if (wells.length === 0) return;
    for (let i = 0; i < wells.length; i++) {
        const well = wells[i];
        if (well.fed > 0) well.fed = well.fed > 1 ? well.fed * FED_FADES : 0;
    }
    if (hooks.afterStep.length > 0) run('afterStep', bodiesAndDrops());
}

// A hole ate: the whole body, or (bite) only `area` px² of it, at the point `at`. The body is out of the
// world already but still holds what it was. The hole's own count goes up (eaten: px² so far, meals: how
// many, fed: px² lately, fading), and the features hear of it:
//     meal = { well, body, area, mass, bite, pieces, x, y, material, fluid, color }
//     pieces: what is left of a bitten body, in the world now ([] when nothing is left)
//     material: the body's material, 'plain', or the liquid's kind ('water', 'lava', 'acid', 'sand')
export function noteMeal(well, body, area, at, bite = false, pieces = []) {
    well.eaten = (well.eaten || 0) + area;
    well.meals = (well.meals || 0) + 1;
    well.fed = (well.fed || 0) + area;
    if (hooks.ate.length === 0) return;
    const meta = body.customMeta || {};
    run('ate', {
        well,
        body,
        area,
        mass: body.area > 0 ? body.mass * Math.min(1, area / body.area) : 0,
        bite,
        pieces,
        x: at.x,
        y: at.y,
        material: isDrop(body) ? meta.fluidKind || 'water' : meta.material || 'plain',
        fluid: isDrop(body),
        color: meta.color || '#a78bfa'
    });
}

// ---- Drawing -----------------------------------------------------------------------------------------

export function holesDrawUnder(well, t) {
    run('drawUnder', well, t);
}

export function holesDrawOver(t) {
    if (hooks.drawOver.length > 0) {
        const wells = state.attractors;
        for (let i = 0; i < wells.length; i++) run('drawOver', wells[i], t);
    }
    run('drawOnce', t);
}

// ---- Rewind, Retry and Reset Pose --------------------------------------------------------------------

// Every hole as it is now, for Rewind
const NO_WELLS = [];
export function wellSnapshot() {
    const wells = state.attractors;
    if (wells.length === 0) return NO_WELLS;
    return wells.map(well => ({ well, at: copyOf(well) }));
}

// Back to a snapshot: holes are as they were then; ones the simulation has removed since are back, ones
// it has made since are gone. A hole the player erased since stays erased, one placed since stays. One
// that Rewind brought back after the simulation took it, and that isn't in the snapshot, is taken again:
// the snapshot is from after that (Replay, or scrubbing forward again past a merger).
export function restoreWellSnapshot(snap) {
    if (snap.length === 0 && state.attractors.length === 0) return;
    const now = new Set(state.attractors);
    const then = new Set();
    const list = [];
    snap.forEach(({ well, at }) => {
        then.add(well);
        if (!now.has(well) && !well.lost) return; // erased or undone by the player
        putBack(well, at);
        delete well.lost;
        list.push(well);
    });
    state.attractors.forEach(well => {
        if (then.has(well) || well.spawned) return;
        const why = takenBy.get(well);
        if (!why) {
            list.push(well);
            return;
        }
        well.lost = why;
        if (!lost.includes(well)) lost.push(well);
    });
    lost = lost.filter(well => !list.includes(well));
    state.attractors = list;
    run('restored');
}

// Every hole back to how it was placed (Reset Pose, a level's Retry)
export function resetWells() {
    if (state.attractors.length === 0 && lost.length === 0) return;
    const list = state.attractors.filter(well => !well.spawned);
    lost.forEach(well => {
        delete well.lost;
        list.push(well);
    });
    lost = [];
    list.forEach(well => {
        const start = starts.get(well);
        if (start) putBack(well, start);
    });
    state.attractors = list;
    run('restored');
}

// ---- Saving and loading ------------------------------------------------------------------------------

// What a scene keeps of a hole. indexOfBody: the place of a body in the saved list (for a hole fixed to one)
export function wellToSave(well, indexOfBody) {
    const out = {};
    WELL_SAVED.forEach(k => {
        const v = well[k];
        if (v !== undefined && v !== null && !(v === 0 && ZERO_IS_NOTHING.includes(k))) out[k] = v;
    });
    out.x = well.x;
    out.y = well.y;
    out.swallow = !!well.swallow;
    TRAIT_NAMES.forEach(k => { if (well[k]) out[k] = true; });
    if (well.anchorBody) {
        const body = indexOfBody(well.anchorBody);
        if (body !== undefined) out.anchor = { body, x: well.anchorX || 0, y: well.anchorY || 0 };
    }
    return out;
}

// A hole from what a scene kept (null when that makes no sense). bodyAt: the body at a place in the list
export function wellFromSave(data, bodyAt) {
    if (!data || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return null;
    const fields = {};
    WELL_SAVED.forEach(k => {
        const v = data[k];
        if (v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v))) return;
        fields[k] = v;
    });
    fields.mode = data.mode === 'push' ? 'push' : 'pull';
    fields.strength = Math.max(0.2, Math.min(3, Number(data.strength) || 1));
    fields.swallow = data.swallow !== false;
    TRAIT_NAMES.forEach(k => { if (data[k] === true) fields[k] = true; });
    const well = makeWell(fields);
    const anchor = data.anchor;
    const body = anchor && bodyAt(anchor.body);
    if (body) {
        well.anchorBody = body;
        well.anchorX = Number(anchor.x) || 0;
        well.anchorY = Number(anchor.y) || 0;
    }
    return well;
}

// A saved hole moved into another frame: positions times s plus (dx, dy), lengths and speeds times s
export function reframeWell(data, s, dx, dy) {
    data.x = data.x * s + dx;
    data.y = data.y * s + dy;
    if (s === 1) return;
    WELL_LENGTHS.forEach(k => { if (typeof data[k] === 'number') data[k] *= s; });
    if (data.anchor) {
        data.anchor.x *= s;
        data.anchor.y *= s;
    }
}

// A hole a level or preset asks for: w is what its build() gave (x, y in its own units, plus any fields
// and traits), at where that is in the world, k how many world units one of its units is
export function builtWell(w, at, k = 1) {
    const fields = { ...w, x: at.x, y: at.y, mode: w.mode || 'pull', strength: w.strength || 1, swallow: w.swallow !== false };
    if (k !== 1) WELL_LENGTHS.forEach(key => { if (typeof fields[key] === 'number') fields[key] *= k; });
    return makeWell(fields);
}
