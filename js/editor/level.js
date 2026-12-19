// The level being built in the editor, scene format v4, the checks a level must pass, and the editor's
// own tools: the ball, the goal zone, star pickups, spikes and blocks (wooden crates, or any material).
//
// Scene format v4 = a v3 scene (bodies, joints, wells, portals...) plus
//   level: { title, hint, pieces, par, tools, toolSettings, gravityDir, goal: {x, y, w, h}, pickups: [{x, y}], feed }
// toolSettings (optional): what the player's pieces are made of and which liquid they pour, see TOOL_SETTINGS
// tools: the tools the player may use, null for any; an empty list is a level not ready to play (levelProblems)
// feed (optional): what the black holes must eat, or must not, see challenges/feeding.js and cleanFeed
// The ball is the body whose meta has isHero. Everything in the scene belongs to the level.
import { makeCrate, makeHero, makeSpikes } from '../challenges/levels.js';
import { Body, Composite, world, worldAdd, worldRemove } from '../core/engine.js';
import { state } from '../core/state.js';
import { FLAG, has } from '../matter/registry.js';
import { FEED_FOODS } from '../matter/tables.js';
import { WORLD } from '../core/view.js';
import { recordPoseSnapshot } from '../physics/body-utils.js';
import { createPrimitiveShape } from '../physics/factories.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { MATERIALS, MATERIAL_NAMES, applyMaterial } from '../physics/materials.js';
import { BREAK_LOAD_MAX, BREAK_LOAD_MIN, WHEEL_R_MAX, WHEEL_R_MIN } from '../physics/pulley-joints.js';
import { TRAIT_NAMES } from '../toys/holes/core.js';
import { DISPENSER_KINDS, DISPENSER_LIMITS } from '../toys/dispensers.js';
import { overlapsScene } from '../physics/overlap.js';
import { clearCanvas } from '../scene/editing.js';
import { deserializeScene, serializeScene } from '../scene/serialize.js';
import { setGravityState } from '../scene/simulation.js';
import { showToast } from '../ui/toast.js';

export const LEVEL_VERSION = 4;
export const EDITOR_TOOLS = ['ball', 'goal', 'pickup', 'spikes', 'crate'];
// What a level may allow the player (grab and eraser are always free)
export const PLAYER_TOOLS = [
    'freehand', 'shape', 'spray', 'jelly', 'fluid', 'chain', 'wall', 'joint', 'thruster', 'bomb', 'blackhole',
    'holegun', 'laser', 'blowtorch', 'hammer', 'drill', 'welder', 'magnet', 'battery', 'zap', 'lamp', 'fan', 'dispenser', 'portal', 'note', 'car',
    'pulley', 'springpad', 'bumper', 'conveyor'
];
// What the Shape tool draws (physics/factories.js createPrimitiveShape); a level may allow some of them
export const SHAPE_TYPES = ['rectangle', 'square', 'circle', 'triangle', 'pentagon', 'star'];
export const MAX_PICKUPS = 3;
export const FLUID_LIMIT_MAX = 1000; // the most a level's pour may be limited to (drops)
export const MAX_PIECES = 10;
const MIN_GOAL = 40;
const MIN_CRATE = 14;
const PICKUP_HIT = 20;

export function defaultMeta() {
    return { title: 'Untitled level', hint: '', pieces: 3, par: 2, tools: null, toolSettings: null, gravityDir: 'down' };
}

const within = (v, { min, max }) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

// The tool settings a level may fix (the inspector is hidden in levels): each key's check
const TOOL_SETTINGS = {
    material: v => typeof v === 'string' && !!MATERIALS[v],
    fluidType: v => typeof v === 'string' && !!FLUID_TYPES[v],
    wellMode: v => v === 'pull' || v === 'push',
    wellStrength: v => typeof v === 'number' && Number.isFinite(v) && v >= 0.2 && v <= 3,
    wellSwallow: v => typeof v === 'boolean',
    wellSpin: v => typeof v === 'number' && Number.isFinite(v) && v >= -2 && v <= 2,
    wellJetAngle: v => typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180,
    wellTraits: v => !!v && typeof v === 'object' && Object.keys(v).every(k => TRAIT_NAMES.includes(k) && typeof v[k] === 'boolean'),
    gunPower: v => typeof v === 'number' && Number.isFinite(v) && v >= 0.4 && v <= 3,
    fluidRate: v => typeof v === 'number' && Number.isFinite(v) && v >= 0.25 && v <= 3, // the Liquid tool's flow
    fluidLimit: v => Number.isInteger(v) && v >= 1 && v <= FLUID_LIMIT_MAX, // the most drops in one pour
    wellRails: v => typeof v === 'boolean',
    brushSize: v => typeof v === 'number' && Number.isFinite(v) && v >= 4 && v <= 60,
    singleShapeType: v => SHAPE_TYPES.includes(v), // the shape the Shape tool starts with
    // The shapes the player may pick between (two or more; with one, singleShapeType says which)
    shapeTypes: v => Array.isArray(v) && v.length > 1 && v.every(t => SHAPE_TYPES.includes(t)) && new Set(v).size === v.length,
    // The player's dispenser: what it pours, and its drop size, rate and tank (toys/dispensers.js)
    dispenserKind: v => DISPENSER_KINDS.includes(v),
    dispenserVolume: v => within(v, DISPENSER_LIMITS.volume),
    dispenserRate: v => within(v, DISPENSER_LIMITS.rate),
    dispenserCapacity: v => Number.isInteger(v) && within(v, DISPENSER_LIMITS.capacity),
    // The player's battery (docs/electricity.md): how strong, and whether it is fixed where it is placed
    batteryStrength: v => typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && v <= 3,
    batteryFixed: v => typeof v === 'boolean',
    // The player's Pulley tool (docs/pulleys.md): whether it may place wheels (false: ropes over the level's own
    // wheels only), the wheels' radius, whether its ropes are Breakable, with the pull they snap over, and wooden
    pulleyWheels: v => typeof v === 'boolean',
    pulleyWheelR: v => typeof v === 'number' && Number.isFinite(v) && v >= WHEEL_R_MIN && v <= WHEEL_R_MAX,
    pulleyBreakable: v => typeof v === 'boolean',
    pulleyWood: v => typeof v === 'boolean', // (wooden ropes, which burn: physics/rope-fire.js)
    pulleyMetal: v => typeof v === 'boolean', // (metal cables, which carry a current: physics/rope-cable.js)
    pulleyLoad: v => typeof v === 'number' && Number.isFinite(v) && v >= BREAK_LOAD_MIN && v <= BREAK_LOAD_MAX
};

// What a feeding rule may name as food: a material, plain things or a liquid (as a hole's belly keeps them)
export { FEED_FOODS }; // (the solids, plain and the drops, in the registry's order)
export const FEED_MAX = 400000; // px²: about 250 crates, far more than a level can hold

// A feeding rule with only what challenges/feeding.js reads, within limits; null for none
export function cleanFeed(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const amount = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= FEED_MAX;
    const foods = v => {
        const list = (Array.isArray(v) ? v : [v]).filter(n => FEED_FOODS.includes(n));
        return list.length > 0 ? [...new Set(list)] : null;
    };
    const out = {};
    if (amount(raw.atLeast) && raw.atLeast > 0) out.atLeast = raw.atLeast;
    if (amount(raw.atMost)) out.atMost = Math.max(raw.atMost, out.atLeast || 0);
    if (raw.starve === true) out.starve = true;
    if (Object.keys(out).length === 0) return null;
    const only = foods(raw.only);
    const not = foods(raw.not);
    if (only) out.only = only;
    else if (not) out.not = not;
    return out;
}

// Only known settings with sensible values; null when nothing is left
export function cleanToolSettings(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = {};
    Object.keys(TOOL_SETTINGS).forEach(k => { if (TOOL_SETTINGS[k](raw[k])) out[k] = raw[k]; });
    return Object.keys(out).length > 0 ? out : null;
}

function heroes() {
    return Composite.allBodies(world).filter(b => b.customMeta && b.customMeta.isHero);
}

// A fresh level: a ball on the left and a goal on the floor on the right
export function startNewLevel() {
    clearCanvas(true);
    setGravityState(false, true);
    const hero = makeHero(260, 360);
    worldAdd(hero);
    state.editorLevel = {
        meta: defaultMeta(),
        goal: { x: 1040, y: WORLD.h - 136, w: 150, h: 124 },
        pickups: []
    };
}

// game: a campaign level from levels/, whose settings are kept as they are, the ones the editor has no
// controls for included (id, difficulty, gravityFlip, carZone, every tool setting)
export function loadLevelIntoEditor(def, { game = false } = {}) {
    if (!def || !deserializeScene(def)) return false;
    const level = def.level || {};
    const meta = { ...defaultMeta() };
    if (game) {
        const { goal, pickups, ...rest } = structuredClone(level);
        Object.assign(meta, rest);
    }
    ['title', 'hint', 'pieces', 'par', 'gravityDir'].forEach(k => { if (level[k] !== undefined) meta[k] = level[k]; });
    meta.tools = Array.isArray(level.tools) ? [...level.tools] : null;
    meta.toolSettings = game ? structuredClone(level.toolSettings || null) : cleanToolSettings(level.toolSettings);
    const feed = cleanFeed(level.feed);
    if (feed) meta.feed = feed; // a level without one says nothing about feeding, as levels always have
    state.editorLevel = {
        meta,
        goal: level.goal ? { ...level.goal } : null,
        pickups: (level.pickups || []).map(p => ({ x: p.x, y: p.y }))
    };
    setGravityState(false, true);
    return true;
}

export function buildLevelDef() {
    const ed = state.editorLevel;
    const round = v => Math.round(v * 10) / 10;
    return {
        ...serializeScene(),
        version: LEVEL_VERSION,
        level: {
            ...ed.meta,
            goal: ed.goal && { x: round(ed.goal.x), y: round(ed.goal.y), w: round(ed.goal.w), h: round(ed.goal.h) },
            pickups: ed.pickups.map(p => ({ x: round(p.x), y: round(p.y) }))
        }
    };
}

const GRAVITY_DIRS = ['down', 'zero', 'up'];
const MAX_BODIES = 4000; // a level bigger than this would only freeze the page
const TITLE_MAX = 40;
const HINT_MAX = 120;

// A level from outside (a share link, a file, storage): its settings brought within the limits, or null if it
// isn't a level at all
export function sanitizeLevelDef(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.bodies) || raw.bodies.length > MAX_BODIES) return null;
    const L = raw.level;
    if (!L || typeof L !== 'object') return null;
    const finite = v => typeof v === 'number' && Number.isFinite(v);
    const within = (v, lo, hi, fallback) => (finite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback);
    const pieces = within(L.pieces, 1, MAX_PIECES, 3);
    const g = L.goal;
    const goal = g && finite(g.x) && finite(g.y) && finite(g.w) && finite(g.h) && g.w > 0 && g.h > 0
        ? { x: g.x, y: g.y, w: g.w, h: g.h }
        : null;
    const tools = Array.isArray(L.tools) ? [...new Set(L.tools.filter(t => PLAYER_TOOLS.includes(t)))] : [];
    const feed = cleanFeed(L.feed);
    return {
        ...raw,
        version: LEVEL_VERSION,
        frame: 'world',
        level: {
            title: String(L.title || '').trim().slice(0, TITLE_MAX) || 'Untitled level',
            hint: String(L.hint || '').trim().slice(0, HINT_MAX),
            pieces,
            par: within(L.par, 1, pieces, pieces),
            tools: Array.isArray(L.tools) ? tools : null, // (an empty list stays: levelProblems asks for a tool)
            toolSettings: cleanToolSettings(L.toolSettings),
            gravityDir: GRAVITY_DIRS.includes(L.gravityDir) ? L.gravityDir : 'down',
            goal,
            pickups: (Array.isArray(L.pickups) ? L.pickups : [])
                .filter(p => p && finite(p.x) && finite(p.y))
                .slice(0, MAX_PICKUPS)
                .map(p => ({ x: p.x, y: p.y })),
            ...(feed ? { feed } : {})
        }
    };
}

// What stops the level from being played; an empty list when it is ready
export function levelProblems(def) {
    const problems = [];
    const level = def.level || {};
    const balls = def.bodies.filter(b => b.meta && b.meta.isHero);
    if (balls.length === 0) problems.push('Place the ball');
    else if (balls.length > 1) problems.push('Keep only one ball');
    if (!level.goal) problems.push('Draw the goal zone');
    else if (balls.length === 1) {
        const b = balls[0];
        const g = level.goal;
        const r = b.circleRadius || 15;
        if (b.x + r > g.x && b.x - r < g.x + g.w && b.y + r > g.y && b.y - r < g.y + g.h) {
            problems.push('Move the ball out of the goal');
        }
    }
    if (!(level.pieces >= 1)) problems.push('Allow at least one piece');
    if (Array.isArray(level.tools) && level.tools.length === 0) problems.push('Allow at least one tool');
    return problems;
}

// ---- The editor's tools ----
// add(items): pointer.js's addDrawn, which refuses things that land inside something and makes undo steps

function inWorld(pt) {
    return pt.x >= 0 && pt.x <= WORLD.w && pt.y >= 0 && pt.y <= WORLD.h;
}

export function editorPointerDown(tool, pt, add) {
    const ed = state.editorLevel;
    if (!ed) return;
    if (!inWorld(pt)) return; // the dark border around the world is not part of the level
    if (tool === 'ball') {
        const [hero, ...extra] = heroes();
        if (hero) {
            const from = { x: hero.position.x, y: hero.position.y };
            Body.setPosition(hero, pt);
            if (overlapsScene([hero])) {
                Body.setPosition(hero, from);
                showToast("Can't put the ball inside another object");
                return;
            }
            recordPoseSnapshot(hero);
            if (extra.length > 0) worldRemove(extra);
        } else {
            add([{ bodies: [makeHero(pt.x, pt.y)], constraints: [] }]);
        }
    } else if (tool === 'pickup') {
        if (ed.pickups.some(p => Math.hypot(p.x - pt.x, p.y - pt.y) < PICKUP_HIT * 2)) {
            showToast('There is a star pickup here already');
            return;
        }
        if (ed.pickups.length >= MAX_PICKUPS) {
            showToast(`A level has at most ${MAX_PICKUPS} star pickups. Erase one first.`);
            return;
        }
        ed.pickups.push({ x: pt.x, y: pt.y });
    } else {
        state.editorDrag = { tool, start: pt };
    }
}

// The star pickup at pt, if there is one, so the Grab tool can move it
export function pickupAt(pt) {
    const ed = state.editorLevel;
    if (!ed) return null;
    return ed.pickups.find(p => Math.hypot(p.x - pt.x, p.y - pt.y) <= PICKUP_HIT) || null;
}

// The goal zone, if pt is inside it, so the Grab tool can move it
export function goalAt(pt) {
    const g = state.editorLevel && state.editorLevel.goal;
    return g && pt.x >= g.x && pt.x <= g.x + g.w && pt.y >= g.y && pt.y <= g.y + g.h ? g : null;
}

// The rectangle between two corners
export function dragRect(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

export function editorPointerUp(pt, add) {
    const drag = state.editorDrag;
    state.editorDrag = null;
    const ed = state.editorLevel;
    if (!drag || !ed) return;
    const end = { x: Math.max(0, Math.min(WORLD.w, pt.x)), y: Math.max(0, Math.min(WORLD.h, pt.y)) };
    const r = dragRect(drag.start, end);
    if (drag.tool === 'goal') {
        if (r.w < MIN_GOAL || r.h < MIN_GOAL) {
            showToast(`Drag a goal zone at least ${MIN_GOAL} × ${MIN_GOAL}`);
            return;
        }
        ed.goal = r;
    } else if (drag.tool === 'spikes') {
        if (Math.hypot(end.x - drag.start.x, end.y - drag.start.y) < 12) return;
        const body = makeSpikes([drag.start, end]);
        if (body) add([{ bodies: [body], constraints: [] }]);
    } else if (drag.tool === 'crate') {
        if (r.w < MIN_CRATE && r.h < MIN_CRATE) return;
        const body = makeBlock(r.x + r.w / 2, r.y + r.h / 2, Math.max(MIN_CRATE, r.w), Math.max(MIN_CRATE, r.h));
        if (body) {
            recordPoseSnapshot(body);
            add([{ bodies: [body], constraints: [] }]);
        }
    }
}

// A loose block of the inspector's material: a wooden crate unless another material is picked
function makeBlock(x, y, w, h) {
    const material = state.material || 'wood';
    if (has(material, FLAG.madeAsCrate)) return makeCrate(x, y, w, h);
    const body = createPrimitiveShape('rectangle', x, y, w, h, MATERIALS[material].color, false);
    return body && applyMaterial(body, material);
}

// The eraser takes star pickups too
export function erasePickupAt(pt, radius) {
    const ed = state.editorLevel;
    if (state.mode !== 'editor' || !ed) return false;
    const i = ed.pickups.findIndex(p => Math.hypot(p.x - pt.x, p.y - pt.y) <= radius + PICKUP_HIT);
    if (i < 0) return false;
    ed.pickups.splice(i, 1);
    return true;
}
