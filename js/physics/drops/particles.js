// The drop store's particle backend (docs/particle-liquids.md, stage 3): drops of the kinds in PARTICLE_KINDS are
// not Box2D bodies but particles of the liquid solver (native/liquid/liquid.c, vendor/liquid/). On by default since
// 2026-12-19 (stage 3's play-test); ?liquid=bodies in the address turns it off, and then nothing here runs and every
// drop is a body, as before. So does a browser that can't load the solver.
//
// Each particle drop has a small object the rest of the game holds, shaped like a drop body as far as the game
// reads one (position, velocity, circleRadius, customMeta, id, mass, force...): a handle. Its place and speed are
// copied from the solver after every step, and writes to it (a speed set, a push, a move) go back before the next.
// worldAdd and worldRemove (core/engine.js) send handles here instead of to Box2D, so everything that adds or takes
// away drops (the brush, undo, the eraser, used-up drops) works on them unchanged.
//
// A step (physicsStep, after Box2D's): the bodies' shapes (when bodies came or went) and poses go in, the liquid
// steps against where the bodies ended up, and the pushes the drops gave the bodies come back as kicks.
// This module imports nothing of the game's but Box2D's bridge, so the engine can import it.
import { loadLiquid, newLiquidInstance } from '../../../vendor/liquid/liquid.js';
import { box2d as B } from '../box2d/load.js';
import { PER_SECOND, b2 } from '../box2d/world.js';
import { FLUID_TYPES } from '../../matter/tables.js';
import { nextDropId } from '../model/ids.js';

export let particlesOn = typeof location !== 'undefined' && new URLSearchParams(location.search).get('liquid') !== 'bodies';
if (particlesOn) {
    try {
        await loadLiquid();
    } catch (e) {
        console.warn('The liquid solver did not load: drops are bodies', e);
        particlesOn = false;
    }
}

// The kinds that are particles, and their index in the solver (with its mass relative to water's, viscosity,
// beading and grain flags)
const KINDS = {
    water: { index: 0, mass: 1, viscous: 0, tensile: false, powder: false },
    // (mass: the kind's density against water's, js/matter/drops.js: acid 0.8 to water's 0.7)
    acid: { index: 1, mass: 0.8 / 0.7, viscous: 0, tensile: false, powder: false },
    // (oil 0.55: lighter than water, so it floats; a little thick)
    oil: { index: 2, mass: 0.55 / 0.7, viscous: 0.1, tensile: false, powder: false },
    // (lava 1.8: it sinks under them all; thick, as the liquid lab tuned it)
    lava: { index: 3, mass: 1.8 / 0.7, viscous: 0.35, tensile: false, powder: false },
    // (tar 1.1: the thickest, and it holds to what it touches as if it were thicker still: Box2D's friction held a
    // body drop of tar on a slope. Its pull towards what it touches is fuels.js's, as before.)
    tar: { index: 4, mass: 1.1 / 0.7, viscous: 0.5, sticks: 1, tensile: false, powder: false },
    // (molten glass 1.5: it floats on lava; thick as lava)
    moltenGlass: { index: 5, mass: 1.5 / 0.7, viscous: 0.35, tensile: false, powder: false },
    // Grains (stage 5): each rests a grain's width (grain: its radius, px) from the grains and shapes it touches, holds
    // to them by friction and rolls on them against its rolling resistance, and meets the air as a body grain of its
    // kind did (js/matter/drops.js: density, friction, frictionAir; radius at the brush's size 14).
    sand: grainKind(6, 'sand', 3.6),
    powder: grainKind(7, 'powder', 3.6),
    ash: grainKind(8, 'ash', 2.8),
    slag: grainKind(9, 'slag', 3.2),
    cinder: grainKind(10, 'cinder', 2.8)
};
// A kind of grains, from its body grains' settings. It weighs what a body grain of radius r did: its density against
// water's, by its area against a drop of water's. Its rolling resistance is three times what Box2D gave body grains
// (0.045 times their static friction, box2d/body.js): with Box2D's, a poured pile of sand spread a sixth wider and
// stood a sixth lower than body sand's (dev/compare.js's pour: 76 px high and 348 wide, against 63 and 412; 72 and 369
// now). Slag, cinders and gunpowder pile within 13% of their bodies' too; ash a little lower and wider.
function grainKind(index, name, r) {
    const t = FLUID_TYPES[name];
    return {
        index, mass: (t.density / 0.7) * ((Math.PI * r * r) / 61.2), viscous: 0, tensile: false, powder: false,
        grain: r, friction: t.friction, roll: 3 * 0.045 * t.frictionStatic, air: t.frictionAir
    };
}
export const isParticleKind = kind => particlesOn && KINDS[kind] !== undefined;
// (the dev labs': the solver's exports and the kinds, to try settings on; null before the first particle drop)
export const solverForLab = () => (w ? { w, KINDS } : null);

const RADIUS = 5.8;                 // the solver's drop radius (its drops interact within a diameter of each other)
const DROP_AREA = 61.2;             // px² a drop of water takes up at rest (js/dev/liquidlab/bodies.js)
const WATER_DENSITY = 0.0022 * 0.7; // water's, as a body drop has it (core/engine.js REALISTIC_DENSITY, matter tables)
const DROP_MASS = DROP_AREA * WATER_DENSITY;
const STEP_MS = 1000 / 60;
const MAX_DROPS = 20000;
const BODY_IN = 11;
const MAX_BODIES = 2048;
// lq_ptr's arrays
const P = { x: 0, y: 1, vx: 2, vy: 3, kind: 4, bodyIn: 9, impulse: 10, id: 14, touchDrop: 15, touchBody: 16, touchNx: 17, touchNy: 18, touchW: 19, pairA: 20, pairB: 21, pairW: 22, clock: 23 };

let w = null;                 // the solver's exports, made on the first particle drop
let buffer = null, X, Y, VX, VY, ID, IMP, IN;
const handles = [];           // every particle drop's handle in the world, in the order they came
const byId = new Map();       // solver id → handle
let version = 0;              // changes whenever a particle drop comes or goes
let shapesFor = -1;           // the Box2D body list's version the solver's shapes were made for
let gravityX = NaN, gravityY = NaN;

function start() {
    w = newLiquidInstance();
    w.lq_init(MAX_DROPS, 1600, 900, RADIUS, 0.1188, 2, 0.05, 0.25, 1, 0.2, 0.2, 0.5);
    for (const k of Object.values(KINDS)) {
        w.lq_set_kind(k.index, k.mass, k.viscous, k.tensile ? 1 : 0, k.powder ? 1 : 0);
        if (k.sticks) w.lq_set_sticks(k.index, k.sticks);
        if (k.grain) w.lq_set_grain(k.index, k.grain, k.friction);
        if (k.roll) w.lq_set_grain_roll(k.index, k.roll);
        if (k.air !== undefined) w.lq_set_air(k.index, k.air);
    }
    w.lq_set(4, DROP_MASS);
    // The air slows a drop as it slows a body drop of water (its frictionAir: Box2D's linear damping)
    w.lq_set(17, FLUID_TYPES.water.frictionAir);
}

// The solver's arrays: views into its memory, made again when the memory grew or sorting swapped them
function views() {
    const buf = w.memory.buffer;
    const at = which => w.lq_ptr(which);
    if (!X || buf !== buffer || X.byteOffset !== at(P.x) || ID.byteOffset !== at(P.id)) {
        buffer = buf;
        X = new Float32Array(buf, at(P.x), MAX_DROPS);
        Y = new Float32Array(buf, at(P.y), MAX_DROPS);
        VX = new Float32Array(buf, at(P.vx), MAX_DROPS);
        VY = new Float32Array(buf, at(P.vy), MAX_DROPS);
        ID = new Int32Array(buf, at(P.id), MAX_DROPS);
        IMP = new Float32Array(buf, at(P.impulse), MAX_BODIES * 3);
        IN = new Float32Array(buf, at(P.bodyIn), MAX_BODIES * BODY_IN);
    }
}

export const particleVersion = () => version;
export const particleHandles = () => handles;
export const particleCount = () => handles.length;

// A drop of a particle kind, not yet in the world: its handle (createDrop's answer for such a kind)
export function makeParticle(x, y, kind, r, meta) {
    const t = FLUID_TYPES[kind] || FLUID_TYPES.water;
    const h = {
        id: nextDropId(), type: 'body', isParticle: true, kind,
        position: { x, y }, positionPrev: { x, y }, velocity: { x: 0, y: 0 }, speed: 0,
        angle: 0, anglePrev: 0, angularVelocity: 0, angularSpeed: 0,
        circleRadius: r, area: Math.PI * r * r, mass: DROP_MASS, inverseMass: 1 / DROP_MASS, inertia: Infinity,
        force: { x: 0, y: 0 }, torque: 0, deltaTime: STEP_MS, timeScale: 1,
        isStatic: false, isSensor: false, isSleeping: false, vertices: [], parts: null,
        bounds: { min: { x, y }, max: { x, y } }, collisionFilter: { group: 0, category: 1, mask: 0xFFFFFFFF },
        // (the kind's, as a body drop has them: what it turns into takes them on, as a pebble of lava its air)
        frictionAir: t.frictionAir, friction: t.friction, restitution: t.restitution, density: t.density,
        customMeta: meta, _pid: -1, _i: -1
    };
    h.parts = [h];
    return h;
}

// ---- Coming in: a drop waits for room -------------------------------------------------------------------------------
// The brush and the levels' pours put drops much closer together than water at rest (a stroke drawn over itself, five
// deep). Body drops were pushed apart gently; the solver's pressure throws such a crowd apart hard. So a drop that would
// start closer than GAP to another waits where it was put (WAITING: in the world and drawn, not yet in the liquid), and
// each step lets in those that have room by then, in the order they came: the brush's water builds up at the brush and
// runs off as the water ahead of it moves away, and none is lost.
const WAITING = -2;
const GAP = 6;                // px between centres (water at rest: 7.8)
const waiting = [];
const cells = new Map();
const cellKey = (x, y) => Math.floor(x / GAP) * 65536 + Math.floor(y / GAP);
function fillCells() {
    cells.clear();
    const n = w.lq_get(0);
    for (let i = 0; i < n; i++) markCell(X[i], Y[i]);
}
function markCell(x, y) {
    const k = cellKey(x, y);
    const list = cells.get(k);
    if (list) list.push(x, y);
    else cells.set(k, [x, y]);
}
// (a grain waits only while it lies over half into another: grains are moved apart gently, not by pressure, and two
// grains of ash rest closer than GAP)
function crowded(h) {
    const x = h.position.x, y = h.position.y, k = KINDS[h.customMeta.fluidKind], gap = k && k.grain ? k.grain : GAP;
    const cx = Math.floor(x / GAP), cy = Math.floor(y / GAP);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const list = cells.get((cx + i) * 65536 + cy + j);
        if (!list) continue;
        for (let k = 0; k < list.length; k += 2) {
            const dx = list[k] - x, dy = list[k + 1] - y;
            if (dx * dx + dy * dy < gap * gap) return true;
        }
    }
    return false;
}
// A drop put down inside a body or against it (a pour across a wire, meltwater beside its ice): out from the nearest
// edge to where water rests off a surface, as Box2D would push a body drop out. (Inside a shape the solver has no side
// it came from, and throws it out hard; closer than water rests, it pushes it off hard, and the body the other way:
// meltwater would shove its ice away from the fire.)
const OUT = 6.5;              // px from the edge (water rests 7 px off a wall)
function pushOut(h) {
    const pos = h.position;
    const bodies = b2.bodies;
    for (let pass = 0; pass < 2; pass++) {
        let moved = false;
        for (let i = 0; i < bodies.length; i++) {
            const body = bodies[i];
            const bb = body.bounds;
            if (body.isSensor || pos.x < bb.min.x - OUT || pos.x > bb.max.x + OUT || pos.y < bb.min.y - OUT || pos.y > bb.max.y + OUT) continue;
            const parts = body.parts;
            for (let p = parts.length > 1 ? 1 : 0; p < parts.length; p++) {
                const part = parts[p];
                if (part.circleRadius > 0) {
                    const dx = pos.x - part.position.x, dy = pos.y - part.position.y, d = Math.hypot(dx, dy);
                    if (d >= part.circleRadius + OUT) continue;
                    const ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : -1;
                    pos.x = part.position.x + ux * (part.circleRadius + OUT);
                    pos.y = part.position.y + uy * (part.circleRadius + OUT);
                    moved = true;
                    continue;
                }
                const vs = part.vertices;
                let cx = 0, cy = 0;
                for (const v of vs) { cx += v.x; cy += v.y; }
                cx /= vs.length; cy /= vs.length;
                let best = -Infinity, bx = 0, by = 0;
                for (let k = 0; k < vs.length; k++) {
                    const a = vs[k], b = vs[(k + 1) % vs.length];
                    let nx = b.y - a.y, ny = a.x - b.x;
                    const len = Math.hypot(nx, ny);
                    if (len < 1e-9) continue;
                    nx /= len; ny /= len;
                    if ((a.x - cx) * nx + (a.y - cy) * ny < 0) { nx = -nx; ny = -ny; }
                    const sep = (pos.x - a.x) * nx + (pos.y - a.y) * ny;
                    if (sep > best) { best = sep; bx = nx; by = ny; }
                }
                if (best >= OUT) continue;
                pos.x += bx * (OUT - best);
                pos.y += by * (OUT - best);
                moved = true;
            }
        }
        if (!moved) break;
    }
}

// Into the liquid now (false: the solver is full, and the drop is used up)
function enter(h) {
    pushOut(h);
    const id = w.lq_add(h.position.x, h.position.y, h.velocity.x, h.velocity.y, KINDS[h.kind].index);
    if (id < 0) return false;
    h._pid = id;
    h._i = w.lq_get(0) - 1;
    byId.set(id, h);
    views();
    markCell(h.position.x, h.position.y);
    return true;
}

// worldAdd's part: handles into the liquid, or to wait for room
export function addParticles(list) {
    if (!w) start();
    views();
    fillCells();
    for (const h of list) {
        if (h._pid !== -1) continue;
        h.customMeta.consumed = false;
        if (waiting.length > 0 || crowded(h)) {
            h._pid = WAITING;
            waiting.push(h);
        } else if (!enter(h)) {
            h.customMeta.consumed = true;
            continue;
        }
        handles.push(h);
    }
    version++;
}

// Each step, before the liquid's: the waiting drops that have room now go in
function letIn() {
    fillCells();
    let k = 0;
    for (let j = 0; j < waiting.length; j++) {
        const h = waiting[j];
        if (h._pid !== WAITING) continue;
        if (crowded(h)) waiting[k++] = h;
        else {
            h._pid = -1;
            if (!enter(h)) {
                h.customMeta.consumed = true;
                h.customMeta.wasConsumed = true;
                dropHandle(h);
            }
        }
    }
    waiting.length = k;
}
function dropHandle(h) {
    const at = handles.indexOf(h);
    if (at >= 0) handles.splice(at, 1);
    version++;
}

// worldRemove's part: handles out of the solver
export function removeParticles(list) {
    if (!w) return;
    views();
    let gone = 0;
    for (const h of list) {
        if (h._pid === WAITING) {
            const at = waiting.indexOf(h);
            if (at >= 0) waiting.splice(at, 1);
            h._pid = -1;
            h._i = -1;
            gone++;
            continue;
        }
        if (h._pid < 0) continue;
        const i = h._i;
        const n = w.lq_get(0);
        if (i >= 0 && i < n && ID[i] === h._pid) {
            w.lq_remove_at(i);
            if (i < n - 1) {
                const moved = byId.get(ID[i]);
                if (moved) moved._i = i;
            }
        }
        byId.delete(h._pid);
        h._pid = -1;
        h._i = -1;
        gone++;
    }
    if (gone > 0) {
        let k = 0;
        for (let i = 0; i < handles.length; i++) if (handles[i]._pid !== -1) handles[k++] = handles[i];
        handles.length = k;
        version++;
    }
}

export function clearParticles() {
    if (!w) return;
    w.lq_clear();
    for (const h of handles) { h._pid = -1; h._i = -1; }
    handles.length = 0;
    waiting.length = 0;
    byId.clear();
    forgetTouches();
    version++;
}

// A speed or a place the game set on a handle (Body.setVelocity, Body.setPosition, the store's writes): into the
// solver now, so the next step starts from it
export function particleMoved(h) {
    if (h._pid < 0 || !w) return;
    views();
    const i = h._i;
    if (i < 0 || ID[i] !== h._pid) return;
    X[i] = h.position.x;
    Y[i] = h.position.y;
    VX[i] = h.velocity.x;
    VY[i] = h.velocity.y;
}

// Every body jumped to where it is (Rewind put the world back): the solver's next step starts each where it is,
// rather than sweeping it there through the liquid. A sweep pushed the drops it crossed out of its way and took
// their push back: a cinder swept through a pool of tar flew off at thousands of px a step.
export function bodiesJumped() {
    if (!w) return;
    const n = Math.min(b2.bodies.length, MAX_BODIES);
    for (let i = 0; i < n; i++) w.lq_body_reset(i);
}

// The shapes of every body in Box2D (but sensors), in the body's own frame, each on the body's slot
function passShapes() {
    const list = [];
    const bodies = b2.bodies;
    for (let i = 0; i < Math.min(bodies.length, MAX_BODIES); i++) {
        const body = bodies[i];
        if (body.isSensor) continue;
        const rec = body._b2;
        const px = body.position.x, py = body.position.y, c = rec.c, s = rec.s;
        const parts = body.parts;
        for (let p = parts.length > 1 ? 1 : 0; p < parts.length; p++) {
            const part = parts[p];
            if (part.circleRadius > 0) {
                const dx = part.position.x - px, dy = part.position.y - py;
                list.push(1, i, 1, c * dx + s * dy, -s * dx + c * dy, part.circleRadius);
                continue;
            }
            const vs = part.vertices;
            list.push(0, i, vs.length);
            for (const v of vs) {
                const dx = v.x - px, dy = v.y - py;
                list.push(c * dx + s * dy, -s * dx + c * dy);
            }
        }
    }
    // Into the solver: three i32 a shape, then their floats
    let count = 0, floats = 0;
    for (let k = 0; k < list.length;) {
        const nums = list[k] === 1 ? 3 : list[k + 2] * 2;
        count++;
        floats += nums;
        k += 3 + nums;
    }
    const headAt = w.lq_shapes_begin(count, floats), dataAt = w.lq_shapes_input_data();
    const head = new Int32Array(w.memory.buffer, headAt, count * 3), data = new Float32Array(w.memory.buffer, dataAt, floats);
    let h = 0, d = 0;
    for (let k = 0; k < list.length;) {
        const circle = list[k] === 1, nums = circle ? 3 : list[k + 2] * 2;
        head[h++] = list[k]; head[h++] = list[k + 1]; head[h++] = circle ? 1 : list[k + 2];
        for (let j = 0; j < nums; j++) data[d++] = list[k + 3 + j];
        k += 3 + nums;
    }
    w.lq_shapes_end();
    // The bodies' slots may hold other bodies now: every body starts its next step where it is
    w.lq_bodies(0);
    buffer = null;
}

// Every body's pose and speeds as Box2D left them, at its slot
function passBodies() {
    const bodies = b2.bodies;
    const count = Math.min(bodies.length, MAX_BODIES);
    for (let i = 0; i < count; i++) {
        const body = bodies[i];
        const rec = body._b2;
        const o = i * BODY_IN;
        IN[o] = body.position.x; IN[o + 1] = body.position.y; IN[o + 2] = rec.c; IN[o + 3] = rec.s;
        if (rec.isStatic) {
            IN[o + 4] = 0; IN[o + 5] = 0; IN[o + 6] = 0; IN[o + 9] = 0; IN[o + 10] = 0;
        } else {
            IN[o + 4] = body.velocity.x; IN[o + 5] = body.velocity.y; IN[o + 6] = body.angularVelocity;
            IN[o + 9] = body.mass > 0 ? 1 / body.mass : 0;
            // (the game's inertia is Matter's, 4 times the shape's true one, which Box2D and the solver use)
            IN[o + 10] = body.inertia > 0 && body.inertia !== Infinity ? 4 / body.inertia : 0;
        }
        IN[o + 7] = body.position.x; IN[o + 8] = body.position.y;
    }
    w.lq_bodies(count);
}

// The game's pushes on handles since the last step (forces.js: force, kicks, drags), and its own air
// Each drop's clock (body.timeScale: holes/time.js slows time near a hole), into the solver while any drop's isn't 1
let clocksOn = false;
function passClocks() {
    let any = false;
    for (let k = 0; k < handles.length; k++) if (handles[k].timeScale !== 1) { any = true; break; }
    if (!any && !clocksOn) return;
    const clock = new Float32Array(w.memory.buffer, w.lq_ptr(P.clock), MAX_DROPS);
    for (let k = 0; k < handles.length; k++) {
        const h = handles[k], i = h._i;
        if (i >= 0 && ID[i] === h._pid) clock[i] = h.timeScale;
    }
    if (any !== clocksOn) {
        clocksOn = any;
        w.lq_set(18, any ? 1 : 0);
    }
}

function passPushes() {
    for (let k = 0; k < handles.length; k++) {
        const h = handles[k];
        const f = h.force;
        const keep = h._keep;
        const kx = h._kickX;
        if (f.x === 0 && f.y === 0 && (keep === undefined || keep === 1) && (kx === undefined || (kx === 0 && h._kickY === 0))) continue;
        const i = h._i;
        if (i < 0 || ID[i] !== h._pid) continue;
        const m = keep === undefined ? 1 : keep;
        VX[i] = VX[i] * m + (kx || 0) + (f.x * STEP_MS * STEP_MS) / h.mass;
        VY[i] = VY[i] * m + (h._kickY || 0) + (f.y * STEP_MS * STEP_MS) / h.mass;
        f.x = 0; f.y = 0;
        h._keep = 1; h._kickX = 0; h._kickY = 0;
    }
}

// One step of the liquid (physicsStep, after Box2D's). engine: the game's (its gravity)
export function stepParticles(engine) {
    if (!w) return;
    if (handles.length === 0) {
        if (touches > 0 || lastTouch.size > 0) forgetTouches();
        return;
    }
    const g = engine.gravity;
    const gx = g.x * g.scale * STEP_MS * STEP_MS, gy = g.y * g.scale * STEP_MS * STEP_MS;
    if (gx !== gravityX || gy !== gravityY) {
        gravityX = gx;
        gravityY = gy;
        w.lq_set(15, gx);
        w.lq_set(16, gy);
    }
    if (shapesFor !== b2.listVersion) {
        shapesFor = b2.listVersion;
        passShapes();
    }
    views();
    if (kindsFor !== version) {
        kindsFor = version;
        const seen = new Set();
        for (let k = 0; k < handles.length && seen.size < 2; k++) seen.add(handles[k].kind);
        kindsMet = seen.size;
    }
    if (waiting.length > 0) letIn();
    passBodies();
    passPushes();
    passClocks();
    w.lq_step(1);
    views();
    // The drops' pushes on the bodies: a kick for the push (forces.js addKick's way), Box2D's own for the turn
    const bodies = b2.bodies;
    const count = Math.min(bodies.length, MAX_BODIES);
    for (let i = 0; i < count; i++) {
        const jx = IMP[i * 3], jy = IMP[i * 3 + 1], ja = IMP[i * 3 + 2];
        if (jx === 0 && jy === 0 && ja === 0) continue;
        const body = bodies[i];
        const rec = body._b2;
        if (rec.isStatic || !(body.mass > 0)) continue;
        if (jx !== 0 || jy !== 0) {
            body._kickX = (body._kickX || 0) + jx / body.mass;
            body._kickY = (body._kickY || 0) + jy / body.mass;
        }
        if (ja !== 0 && body.inertia !== Infinity) B.b2Body_ApplyAngularImpulse(rec.id, ja * PER_SECOND, true);
    }
    readTouches();
    // Where every drop is now; a drop the solver let go of (it left the world) is used up
    const n = w.lq_get(0);
    const seen = ++stamp;
    for (let i = 0; i < n; i++) {
        const h = byId.get(ID[i]);
        handleAt[i] = h;
        if (!h) continue;
        h._i = i;
        h._seen = seen;
        const pos = h.position, vel = h.velocity;
        h.positionPrev.x = pos.x;
        h.positionPrev.y = pos.y;
        pos.x = X[i];
        pos.y = Y[i];
        vel.x = VX[i];
        vel.y = VY[i];
        h.speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
        const r = h.circleRadius, b = h.bounds;
        b.min.x = pos.x - r; b.min.y = pos.y - r; b.max.x = pos.x + r; b.max.y = pos.y + r;
    }
    if (n < handles.length - waiting.length) {
        let k = 0;
        for (let j = 0; j < handles.length; j++) {
            const h = handles[j];
            if (h._seen === seen || h._pid === WAITING) handles[k++] = h;
            else {
                byId.delete(h._pid);
                h._pid = -1;
                h._i = -1;
                h.customMeta.consumed = true;
                h.customMeta.wasConsumed = true;
            }
        }
        handles.length = k;
        version++;
    }
    if (kindsMet > 1) readPairHits();
    if (hits > 0) fireImpacts();
}
let stamp = 0;
const handleAt = [];          // the drop at each index of the solver's arrays after the last step

// ---- Drop against drop ---------------------------------------------------------------------------------------------
// fn(a, b, contact) for each two drops touching after the last step (their drawn circles within a px of meeting), of
// kinds, as Box2D handed out every drop touching a drop: the rules pick the pairs they mean (electricity.js: those
// that conduct; fluids.js soakStep: acid with water or acid). Not part of eachContact: a pool has thousands of these,
// and only those rules ask for them.
const pairContact = { sensor: false, depth: 0, point: null, entry: null, particle: -1 };
export function eachDropPair(fn) {
    if (!w || handles.length === 0) return;
    const count = w.lq_get(2);
    if (count === 0) return;
    const buf = w.memory.buffer;
    const pa = new Int32Array(buf, w.lq_ptr(P.pairA), count), pb = new Int32Array(buf, w.lq_ptr(P.pairB), count);
    const pw = new Float32Array(buf, w.lq_ptr(P.pairW), count);
    const D = RADIUS * 2;
    for (let c = 0; c < count; c++) {
        const a = handleAt[pa[c]], b = handleAt[pb[c]];
        if (!a || !b || a._pid < 0 || b._pid < 0) continue;
        const d = (1 - pw[c]) * D;
        if (d > a.circleRadius + b.circleRadius + 1) continue;
        pairContact.depth = Math.max(0, a.circleRadius + b.circleRadius - d);
        fn(a, b, pairContact);
    }
}

// ---- Touches: a drop against a body, from the solver's last sub-step ----------------------------------------------
// (The solver keeps water off shapes by its own pressure: a drop at rest stays about 7 px from a wall beside it, its
// centre to the wall, and 7 to 11 px above what it lies on (11 under a deep pool of acid). So a touch reaches past
// that, further below a drop than beside it: a drop in a corner by a wall, or under a thing's edge, doesn't touch
// the thing beside it from as far as a drop lying on a thing touches what it lies on. A body drop's 4.2 px reach,
// in the solver's terms.)
const TOUCH_BELOW = 11;       // px: a shape under the drop (its normal within 60° of gravity)
const TOUCH = 7.5;            // px: any other way
// One a drop and body (the closest of its shapes), within its touch of it. Read by
// physics/contacts.js: eachContact, contactPoints, touchingAny. Bodies that only sense (sensors) are not shapes to
// the liquid, so they see no particle drops yet.
const touchA = [], touchB = [], touchDepth = [], touchX = [], touchY = [];
let touches = 0;
const nearest = new Map();
function readTouches() {
    touches = 0;
    hits = 0;
    hitNow.clear();
    touchStep++;
    // Now and then, forget the touches long over
    if ((touchStep & 63) === 0) for (const [pair, last] of lastTouch) if (touchStep - last > REST_STEPS) lastTouch.delete(pair);
    const count = w.lq_get(3);
    if (count === 0) return;
    const buf = w.memory.buffer;
    const di = new Int32Array(buf, w.lq_ptr(P.touchDrop), count), bs = new Int32Array(buf, w.lq_ptr(P.touchBody), count);
    const nx = new Float32Array(buf, w.lq_ptr(P.touchNx), count), ny = new Float32Array(buf, w.lq_ptr(P.touchNy), count);
    const cw = new Float32Array(buf, w.lq_ptr(P.touchW), count);
    const bodies = b2.bodies, D = RADIUS * 2;
    const gl = Math.hypot(gravityX, gravityY);
    const downX = gl > 0 ? gravityX / gl : 0, downY = gl > 0 ? gravityY / gl : 1;
    nearest.clear();
    for (let c = 0; c < count; c++) {
        const slot = bs[c];
        if (slot < 0 || slot >= bodies.length) continue;
        const h = byId.get(ID[di[c]]);
        if (!h) continue;
        const d = (1 - cw[c]) * D;           // the drop's centre to the shape
        // (Every touch the solver lists is within its reach of the body: the drop is near it this step)
        const pair = h._pid * PAIR_SPAN + (bodies[slot].id % PAIR_SPAN);
        // Coming within reach after a while out of it: a hit (fireImpacts), with the speed it came in at (the solver
        // slows it from here on)
        const last = lastTouch.get(pair);
        const fresh = last === undefined || touchStep - last > REST_STEPS;
        if (fresh && d > HIT_REACH) continue;     // not near it yet: still out of reach for the next step's hit
        if (fresh && h.velocity.x * nx[c] + h.velocity.y * ny[c] > 0 && !hitNow.has(pair)) {
            hitNow.add(pair);
            const k = hits++;
            hitA[k] = h;
            hitB[k] = bodies[slot];
            hitVx[k] = h.velocity.x;
            hitVy[k] = h.velocity.y;
            hitNx[k] = nx[c];
            hitNy[k] = ny[c];
            hitX[k] = X[di[c]] + nx[c] * d;
            hitY[k] = Y[di[c]] + ny[c] * d;
        }
        near.push(pair);
        if (d > TOUCH && (d > TOUCH_BELOW || nx[c] * downX + ny[c] * downY < 0.5)) continue;
        const key = h._pid * MAX_BODIES + slot;
        const was = nearest.get(key);
        if (was !== undefined) {
            if (touchDepth[was] < h.circleRadius - d) {
                touchDepth[was] = h.circleRadius - d;
                touchX[was] = X[di[c]] + nx[c] * d;
                touchY[was] = Y[di[c]] + ny[c] * d;
            }
            continue;
        }
        nearest.set(key, touches);
        touchA[touches] = h;
        touchB[touches] = bodies[slot];
        touchDepth[touches] = Math.max(0, h.circleRadius - d);
        touchX[touches] = X[di[c]] + nx[c] * d;
        touchY[touches] = Y[di[c]] + ny[c] * d;
        touches++;
    }
    for (let k = 0; k < near.length; k++) lastTouch.set(near[k], touchStep);
    near.length = 0;
}

// ---- Hits: a drop that starts to touch a body, handed to the impact fns as Box2D's hits are (contacts.js onImpact)
// Water lying on a thing drifts in and out of touching it, but stays within the solver's reach of it: only a touch
// after REST_STEPS steps out of reach is a hit.
const PAIR_SPAN = 1 << 22;
const REST_STEPS = 4;
const HIT_REACH = 10;         // px: a hit is a drop coming this close, moving in (the solver's reach is 11.6)
const lastTouch = new Map();  // drop and body -> the last step the drop was within reach of the body
const near = [];
const hitNow = new Set();
const hitA = [], hitB = [], hitVx = [], hitVy = [], hitNx = [], hitNy = [], hitX = [], hitY = [];
let hits = 0;
let touchStep = 0;
const impactFns = [];
// (The solver gives ids out again once their drops are gone: a touch remembered from an old drop must not hide a new
// one's hit)
function forgetTouches() {
    touches = 0;
    lastTouch.clear();
    lastPair.clear();
    hits = 0;
}

// Two drops of different kinds meeting (acid running into water) are a hit too, as two body drops meeting were: the
// impact fns mix them (collisions.js, fluids.js mixFluids). With the speeds they have after the step.
const lastPair = new Map();   // two drops -> the last step they were within reach of each other
const nearPairs = [];
let kindsMet = 0;             // how many kinds are in the liquid (pairs of one kind make no hits)
let kindsFor = -1;            // the version kindsMet was counted for
function readPairHits() {
    const count = w.lq_get(2);
    if (count > 0) {
        const buf = w.memory.buffer;
        const pa = new Int32Array(buf, w.lq_ptr(P.pairA), count), pb = new Int32Array(buf, w.lq_ptr(P.pairB), count);
        const pw = new Float32Array(buf, w.lq_ptr(P.pairW), count);
        const D = RADIUS * 2;
        for (let c = 0; c < count; c++) {
            const a = handleAt[pa[c]], b = handleAt[pb[c]];
            if (!a || !b || a.kind === b.kind || a._pid < 0 || b._pid < 0) continue;
            const pair = a._pid < b._pid ? a._pid * PAIR_SPAN + b._pid : b._pid * PAIR_SPAN + a._pid;
            const last = lastPair.get(pair);
            nearPairs.push(pair);
            if (last !== undefined && touchStep - last <= REST_STEPS) continue;
            const d = (1 - pw[c]) * D;
            if (d > a.circleRadius + b.circleRadius + 1) { nearPairs.pop(); continue; }
            const k = hits++;
            hitA[k] = a;
            hitB[k] = b;
            hitVx[k] = a.velocity.x;
            hitVy[k] = a.velocity.y;
            const dx = b.position.x - a.position.x, dy = b.position.y - a.position.y, dl = Math.hypot(dx, dy) || 1;
            hitNx[k] = dx / dl;
            hitNy[k] = dy / dl;
            hitX[k] = (a.position.x + b.position.x) / 2;
            hitY[k] = (a.position.y + b.position.y) / 2;
        }
    }
    for (let k = 0; k < nearPairs.length; k++) lastPair.set(nearPairs[k], touchStep);
    nearPairs.length = 0;
    if ((touchStep & 63) === 0) for (const [pair, last] of lastPair) if (touchStep - last > REST_STEPS) lastPair.delete(pair);
}
export function onParticleImpact(fn) {
    impactFns.push(fn);
}

const impact = { speed: 0, mass: 0, speedA: 0, speedB: 0, approach: 0, point: null };
function fireImpacts() {
    const n = hits;
    hits = 0;
    for (let k = 0; k < n; k++) {
        const h = hitA[k], body = hitB[k];
        if (h._pid < 0 || (body.isParticle ? body._pid < 0 : !body._b2)) continue;
        const vx = hitVx[k], vy = hitVy[k];
        const bv = body.velocity;
        const dvx = vx - bv.x, dvy = vy - bv.y;
        impact.speed = Math.hypot(dvx, dvy);
        impact.approach = Math.abs(dvx * hitNx[k] + dvy * hitNy[k]);
        impact.mass = body.isStatic ? h.mass : Math.min(h.mass, body.mass);
        impact.speedA = Math.hypot(vx, vy);
        impact.speedB = Math.hypot(bv.x, bv.y);
        // A fresh point each hit: a fn may keep it
        impact.point = { x: hitX[k], y: hitY[k] };
        for (let f = 0; f < impactFns.length; f++) impactFns[f](h, body, impact);
    }
}

const contact = { sensor: false, depth: 0, point: null, entry: null, particle: -1 };
const point = { x: 0, y: 0 };
// fn(drop, body, contact) for each drop touching a body after the last step
export function eachParticleTouch(fn) {
    for (let k = 0; k < touches; k++) {
        const h = touchA[k];
        if (h._pid < 0) continue;
        contact.depth = touchDepth[k];
        point.x = touchX[k];
        point.y = touchY[k];
        contact.point = point;
        contact.particle = k;
        fn(h, touchB[k], contact);
    }
    contact.particle = -1;
}

// The point of a touch eachParticleTouch handed out, into out as [x, y]: 1
export function particleTouchPoint(c, out) {
    out[0] = touchX[c.particle];
    out[1] = touchY[c.particle];
    return 1;
}

// fn(other) for each drop touching body now (or the body a drop touches), until fn returns true
export function someParticleTouching(body, fn) {
    for (let k = 0; k < touches; k++) {
        if (touchA[k]._pid < 0) continue;
        if (touchB[k] === body && fn(touchA[k])) return true;
        if (touchA[k] === body && fn(touchB[k])) return true;
    }
    return false;
}
