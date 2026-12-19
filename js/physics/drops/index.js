// The drop store (docs/particle-liquids.md, stages 2 and 3): the one way the game makes, finds, counts, pushes and
// lists drops (the liquid and grain kinds of js/matter/drops.js). It has two backends: Box2D circle bodies in the
// world list, and the particle solver (particles.js), for the kinds it takes, and only with ?liquid=particles. A
// particle drop is a handle shaped like a drop body; it is not in the world list, but allDrops() has it.
//
// A drop is a body whose customMeta has isFluid (its kind in fluidKind; fuel drops also have fuel). Code that loops
// over every body and means "and the drops too" (pushes, sweeps, the eraser) takes its list from bodiesAndDrops(), so
// stage 3 can find it; code that wants drops alone takes allDrops().
import { Bodies, Body, Composite, REALISTIC_DENSITY, world, worldAdd, worldVersion } from '../../core/engine.js';
import { state } from '../../core/state.js';
import { FLUID_TYPES } from '../../matter/tables.js';
import { recordPoseSnapshot } from '../body-utils.js';
import { addDrag, addForce, addKick } from '../forces.js';
import { isParticleKind, makeParticle, particleHandles, particleVersion } from './particles.js';

export const isDrop = b => !!(b && b.customMeta && b.customMeta.isFluid);

// One drop (or grain) of a kind, not yet in the world. While gravity is off it hangs still in thick air, unless
// frictionAir is given. opts.meta: more fields for its customMeta, after the usual ones; opts.snapshot false: no start
// pose for Reset Pose (melted ice's water has none).
export function createDrop(x, y, kind, r, frictionAir = null, opts = null) {
    const type = FLUID_TYPES[kind];
    const meta = type.fuel ? { color: type.color, isFluid: true, fluidKind: kind, radius: r, fuel: true } : { color: type.color, isFluid: true, fluidKind: kind, radius: r };
    if (opts && opts.meta) Object.assign(meta, opts.meta);
    if (isParticleKind(kind)) return makeParticle(x, y, kind, r, meta);
    const p = Bodies.circle(x, y, r, {
        restitution: type.restitution,
        friction: type.friction,
        frictionStatic: type.frictionStatic,
        density: REALISTIC_DENSITY * type.density,
        frictionAir: frictionAir !== null ? frictionAir : state.gravityEnabled ? type.frictionAir : 0.12,
        customMeta: meta
    });
    if (type.alwaysAwake) p.sleepThreshold = Infinity;
    if (!opts || opts.snapshot !== false) recordPoseSnapshot(p);
    return p;
}

// Puts drops made by createDrop into the world (a list may hold other bodies too: they go in with them, in order).
// An empty list still counts as a change of the world, as worldAdd's does.
export function addDrops(list) {
    worldAdd(list);
}

// Every body and every drop, in the world's order: for loops that mean the drops too
// (with particle drops, a list of its own: the world's bodies, then the particle drops' handles)
let mixedFor = -1, mixedParticles = -1, mixed = [];
export function bodiesAndDrops() {
    const handles = particleHandles();
    if (handles.length === 0) return Composite.allBodies(world);
    const v = worldVersion(), pv = particleVersion();
    if (v !== mixedFor || pv !== mixedParticles) {
        mixedFor = v;
        mixedParticles = pv;
        mixed = Composite.allBodies(world).concat(handles);
    }
    return mixed;
}

// The drops in the world, in the world's order (a list kept until something comes or goes: don't change it)
// (particle drops after the bodies, in the order they came)
let dropsVersion = -1, particlesFor = -1, drops = [];
export function allDrops() {
    const v = worldVersion(), pv = particleVersion();
    if (v !== dropsVersion || pv !== particlesFor) {
        dropsVersion = v;
        particlesFor = pv;
        drops = Composite.allBodies(world).filter(isDrop);
        const handles = particleHandles();
        if (handles.length > 0) drops = drops.concat(handles);
    }
    return drops;
}

// How many drops pass test(meta, body) (all of them with no test), as a scan of the world would count them now
export function countDrops(test = null) {
    const list = allDrops();
    if (!test) return list.length;
    let n = 0;
    for (let i = 0; i < list.length; i++) if (test(list[i].customMeta, list[i])) n++;
    return n;
}

// The drops whose centres lie within r of (x, y), in the world's order
export function dropsNear(x, y, r) {
    const out = [], r2 = r * r, list = allDrops();
    for (let i = 0; i < list.length; i++) {
        const p = list[i].position, dx = p.x - x, dy = p.y - y;
        if (dx * dx + dy * dy <= r2) out.push(list[i]);
    }
    return out;
}

// Writes: a drop's speed, a push for this step, a kick (a change of speed), drag, and a move to another place
export const setDropVelocity = (d, vx, vy) => Body.setVelocity(d, { x: vx, y: vy });
export const pushDrop = (d, fx, fy) => addForce(d, fx, fy);
export const kickDrop = (d, fx, fy) => addKick(d, fx, fy);
export const dragDrop = (d, keep) => addDrag(d, keep);
export const moveDrop = (d, x, y) => Body.setPosition(d, { x, y });
