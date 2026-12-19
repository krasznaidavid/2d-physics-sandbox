// Hit-testing, symmetry, collision groups and local/world coordinate helpers.
import { Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { WORLD } from '../core/view.js';
import { pointInConvex } from './geometry.js';
import { bandHits, convexOverlap } from './model/sat.js';
import { bodiesAndDrops } from './drops/index.js';

// ---- Hit tests: the game's own, so the rest of the game asks these and not the physics engine ----------

function boundsHold(bounds, pt) {
    return pt.x >= bounds.min.x && pt.x <= bounds.max.x && pt.y >= bounds.min.y && pt.y <= bounds.max.y;
}

// Is pt inside body: inside any one of its pieces? (Matter's Query.point, sum for sum.)
export function pointInBody(body, pt) {
    if (!boundsHold(body.bounds, pt)) return false;
    const parts = body.parts;
    for (let j = parts.length === 1 ? 0 : 1; j < parts.length; j++) {
        if (boundsHold(parts[j].bounds, pt) && pointInConvex(parts[j].vertices, pt)) return true;
    }
    return false;
}

// Do two convex pieces of bodies (parts) overlap? Touching isn't overlapping. (Matter's Collision.collides,
// answer for answer: model/sat.js.)
export function partsOverlap(p, q) {
    return convexOverlap(p, q);
}

// Does a band `width` wide, from `from` to `to`, cross any of bodies? (Matter's Query.ray, answer for answer.)
export function bandHitsAny(bodies, from, to, width) {
    return bandHits(bodies, from, to, width);
}

// Kaleidoscope radial symmetry helper
export function computeSymmetryPoints(pt, axes) {
    const cx = WORLD.w / 2;
    const cy = WORLD.h / 2;
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    const results = [];
    for (let i = 0; i < axes; i++) {
        const theta = (i * 2 * Math.PI) / axes;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        results.push({
            x: cx + dx * cos - dy * sin,
            y: cy + dx * sin + dy * cos
        });
    }
    return results;
}

// Assign shared negative collision group so joined/pinned parts don't collide with each other
export function linkCollisionGroups(bodyA, bodyB) {
    if (!bodyA || !bodyB || bodyA.isStatic || bodyB.isStatic) return;
    const gA = bodyA.collisionFilter.group;
    const gB = bodyB.collisionFilter.group;
    let sharedGroup = gA < 0 ? gA : (gB < 0 ? gB : state.nextCollisionGroup--);
    const setGroup = (b, grp) => {
        b.collisionFilter.group = grp;
        if (b.parts && b.parts.length > 1) {
            b.parts.forEach(part => { part.collisionFilter.group = grp; });
        }
    };
    setGroup(bodyA, sharedGroup);
    setGroup(bodyB, sharedGroup);
}

// Find topmost user body under screen coordinates
export function getUserBodyAtPoint(pt, includeStatic = true) {
    const allBodies = bodiesAndDrops();
    for (let i = allBodies.length - 1; i >= 0; i--) {
        const b = allBodies[i];
        if (b.customMeta && b.customMeta.isArenaBound) continue;
        if (!includeStatic && b.isStatic) continue;
        if (pointInBody(b, pt)) return b;
    }
    return null;
}

// Convert world point to body-local coordinates
export function worldToLocal(body, worldPt) {
    const dx = worldPt.x - body.position.x;
    const dy = worldPt.y - body.position.y;
    const cos = Math.cos(-body.angle);
    const sin = Math.sin(-body.angle);
    return {
        x: dx * cos - dy * sin,
        y: dx * sin + dy * cos
    };
}

// Convert body-local point to world coordinates
export function localToWorld(body, localPt) {
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    return {
        x: body.position.x + (localPt.x * cos - localPt.y * sin),
        y: body.position.y + (localPt.x * sin + localPt.y * cos)
    };
}
