// The drop store's particle backend (docs/particle-liquids.md, stage 3): drops of the kinds in PARTICLE_KINDS are
// not Box2D bodies but particles of the liquid solver (native/liquid/liquid.c, vendor/liquid/). Only with
// ?liquid=particles in the address for now; without it nothing here runs and every drop is a body, as before.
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

export const particlesOn = typeof location !== 'undefined' && new URLSearchParams(location.search).get('liquid') === 'particles';
if (particlesOn) await loadLiquid();

// The kinds that are particles, and their index in the solver (with its mass relative to water's, viscosity,
// beading and grain flags)
const KINDS = { water: { index: 0, mass: 1, viscous: 0, tensile: false, powder: false } };
export const isParticleKind = kind => particlesOn && KINDS[kind] !== undefined;

const RADIUS = 5.8;                 // the solver's drop radius (its drops interact within a diameter of each other)
const DROP_AREA = 61.2;             // px² a drop of water takes up at rest (js/dev/liquidlab/bodies.js)
const WATER_DENSITY = 0.0022 * 0.7; // water's, as a body drop has it (core/engine.js REALISTIC_DENSITY, matter tables)
const DROP_MASS = DROP_AREA * WATER_DENSITY;
const STEP_MS = 1000 / 60;
const MAX_DROPS = 20000;
const BODY_IN = 11;
const MAX_BODIES = 2048;
// lq_ptr's arrays
const P = { x: 0, y: 1, vx: 2, vy: 3, kind: 4, bodyIn: 9, impulse: 10, id: 14, touchDrop: 15, touchBody: 16, touchNx: 17, touchNy: 18, touchW: 19 };

let w = null;                 // the solver's exports, made on the first particle drop
let buffer = null, X, Y, VX, VY, ID, IMP, IN;
const handles = [];           // every particle drop's handle in the world, in the order they came
const byId = new Map();       // solver id → handle
let version = 0;              // changes whenever a particle drop comes or goes
let shapesFor = -1;           // the Box2D body list's version the solver's shapes were made for
let gravityX = NaN, gravityY = NaN;
let nextHandleId = 2e9;       // handles' ids, far from the bodies' (trails, sets and maps key on id)

function start() {
    w = newLiquidInstance();
    w.lq_init(MAX_DROPS, 1600, 900, RADIUS, 0.1188, 2, 0.05, 0.25, 1, 0.2, 0.2, 0.5);
    for (const k of Object.values(KINDS)) w.lq_set_kind(k.index, k.mass, k.viscous, k.tensile ? 1 : 0, k.powder ? 1 : 0);
    w.lq_set(4, DROP_MASS);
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
    const h = {
        id: nextHandleId++, type: 'body', isParticle: true, kind,
        position: { x, y }, positionPrev: { x, y }, velocity: { x: 0, y: 0 }, speed: 0,
        angle: 0, anglePrev: 0, angularVelocity: 0, angularSpeed: 0,
        circleRadius: r, area: Math.PI * r * r, mass: DROP_MASS, inverseMass: 1 / DROP_MASS, inertia: Infinity,
        force: { x: 0, y: 0 }, torque: 0, deltaTime: STEP_MS, timeScale: 1,
        isStatic: false, isSensor: false, isSleeping: false, vertices: [], parts: null,
        bounds: { min: { x, y }, max: { x, y } }, collisionFilter: { group: 0, category: 1, mask: 0xFFFFFFFF },
        customMeta: meta, _pid: -1, _i: -1
    };
    h.parts = [h];
    return h;
}

// worldAdd's part: handles into the solver (a full solver turns the rest away: they are used up at once)
export function addParticles(list) {
    if (!w) start();
    views();
    for (const h of list) {
        if (h._pid >= 0) continue;
        const k = KINDS[h.kind];
        const id = w.lq_add(h.position.x, h.position.y, h.velocity.x, h.velocity.y, k.index);
        if (id < 0) {
            h.customMeta.consumed = true;
            continue;
        }
        h._pid = id;
        h._i = w.lq_get(0) - 1;
        h.customMeta.consumed = false;
        byId.set(id, h);
        handles.push(h);
    }
    version++;
}

// worldRemove's part: handles out of the solver
export function removeParticles(list) {
    if (!w) return;
    views();
    let gone = 0;
    for (const h of list) {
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
        for (let i = 0; i < handles.length; i++) if (handles[i]._pid >= 0) handles[k++] = handles[i];
        handles.length = k;
        version++;
    }
}

export function clearParticles() {
    if (!w) return;
    w.lq_clear();
    for (const h of handles) { h._pid = -1; h._i = -1; }
    handles.length = 0;
    byId.clear();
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
    if (!w || handles.length === 0) return;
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
    passBodies();
    passPushes();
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
    if (n < handles.length) {
        let k = 0;
        for (let j = 0; j < handles.length; j++) {
            const h = handles[j];
            if (h._seen === seen) handles[k++] = h;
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
}
let stamp = 0;

// ---- Touches: a drop against a body, from the solver's last sub-step ----------------------------------------------
// One a drop and body (the closest of its shapes), only where the drop's drawn circle reaches the body. Read by
// physics/contacts.js: eachContact, contactPoints, touchingAny. Bodies that only sense (sensors) are not shapes to
// the liquid, so they see no particle drops yet.
const touchA = [], touchB = [], touchDepth = [], touchX = [], touchY = [];
let touches = 0;
const nearest = new Map();
function readTouches() {
    touches = 0;
    const count = w.lq_get(3);
    if (count === 0) return;
    const buf = w.memory.buffer;
    const di = new Int32Array(buf, w.lq_ptr(P.touchDrop), count), bs = new Int32Array(buf, w.lq_ptr(P.touchBody), count);
    const nx = new Float32Array(buf, w.lq_ptr(P.touchNx), count), ny = new Float32Array(buf, w.lq_ptr(P.touchNy), count);
    const cw = new Float32Array(buf, w.lq_ptr(P.touchW), count);
    const bodies = b2.bodies, D = RADIUS * 2;
    nearest.clear();
    for (let c = 0; c < count; c++) {
        const slot = bs[c];
        if (slot < 0 || slot >= bodies.length) continue;
        const h = byId.get(ID[di[c]]);
        if (!h) continue;
        const d = (1 - cw[c]) * D;           // the drop's centre to the shape
        if (d > h.circleRadius + 1) continue;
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
