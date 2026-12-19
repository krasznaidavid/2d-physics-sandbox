// The level kit: the golden hero ball, spikes, crates, and kit(P)'s shorthands, which the material presets and
// the dev scenes build with (the campaign's levels are files in levels/ now).
import { Bodies, Body, Constraint, REALISTIC_DENSITY } from '../core/engine.js';
import { state } from '../core/state.js';
import { recordPoseSnapshot } from '../physics/body-utils.js';
import { createPrimitiveShape, createStrokeRigidBody } from '../physics/factories.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { createDrop } from '../physics/drops/index.js';
import { MATERIALS, applyMaterial } from '../physics/materials.js';
import { surfaceAt } from '../terrain/generate.js';
import { terrainStretch } from '../terrain/stretch.js';
import { TERRAIN_KINDS } from '../tools/terrain.js';
import { noteHue } from '../toys/notes.js';

const HERO_AIR_FRICTION = 0.004;

// weight: how many times heavier than the usual ball (a level where it has to sink in lava)
export function makeHero(x, y, weight = 1) {
    const hero = Bodies.circle(x, y, 15, {
        restitution: 0.25,
        friction: 0.25,
        frictionAir: state.gravityEnabled ? HERO_AIR_FRICTION : 0.14,
        density: REALISTIC_DENSITY * weight,
        customMeta: { color: '#facc15', isHero: true, acidProof: true, airFriction: HERO_AIR_FRICTION }
    });
    // Roll like a real ball: a solid disc's spin inertia (under Matter, whose bodies resisted turning 4 times
    // as much, balls crawled down slopes), and its own low air drag above
    Body.setInertia(hero, (hero.mass * 15 * 15) / 2);
    hero.sleepThreshold = Infinity; // a slow start on a gentle slope must not put it to sleep
    recordPoseSnapshot(hero);
    return hero;
}

export const LEVEL_COLOR = '#818cf8';
export const CUP_COLOR = '#a78bfa';
export const HAZARD_COLOR = '#ef4444';
export const WOOD_COLOR = '#b45309';
export const SPIKE_THICKNESS = 12;

// Red spikes along a line of world points: they pop the ball
export function makeSpikes(points) {
    const body = createStrokeRigidBody(points, SPIKE_THICKNESS, HAZARD_COLOR, true);
    if (body) body.customMeta.hazard = true;
    return body;
}

// A wooden crate centred on (x, y): loose, and acid eats it (fragile times faster)
export function makeCrate(x, y, w, h, fragile = 1) {
    const body = createPrimitiveShape('rectangle', x, y, w, h, WOOD_COLOR, false);
    if (!body) return null;
    body.customMeta.isGate = true;
    applyMaterial(body, 'wood');
    if (fragile !== 1) body.customMeta.fragile = fragile;
    return body;
}

// Shorthands for building a level in play-area offsets: points are [x, y] pairs
export function kit(P) {
    const at = ([x, y]) => P(x, y);
    return {
        wall: (pts, thickness = 16) => createStrokeRigidBody(pts.map(at), thickness, LEVEL_COLOR, true),
        cup: pts => createStrokeRigidBody(pts.map(at), 14, CUP_COLOR, true),
        spikes: pts => makeSpikes(pts.map(at)),
        crate(x, y, w, h, fragile = 1) {
            const c = P(x, y);
            return makeCrate(c.x, c.y, w, h, fragile);
        },
        hero(x, y, weight = 1) {
            const c = P(x, y);
            return makeHero(c.x, c.y, weight);
        },
        // A loose wooden cage, size x size, with walls t thick: one body, so a black hole bites it apart.
        // angle: how far it is turned (to sit on a slope)
        cage(x, y, size, t, angle = 0) {
            const c = P(x, y);
            const h = size / 2;
            const parts = [
                Bodies.rectangle(c.x, c.y - h + t / 2, size, t),
                Bodies.rectangle(c.x, c.y + h - t / 2, size, t),
                Bodies.rectangle(c.x - h + t / 2, c.y, t, size - 2 * t),
                Bodies.rectangle(c.x + h - t / 2, c.y, t, size - 2 * t)
            ];
            const body = Body.create({ parts, friction: 0.6, density: REALISTIC_DENSITY });
            if (angle) Body.setAngle(body, angle);
            body.customMeta = { color: WOOD_COLOR, isGate: true };
            return applyMaterial(body, 'wood');
        },
        // A block of a material centred on (x, y); loose unless fixed
        block(x, y, w, h, material, fixed = false) {
            const c = P(x, y);
            const body = createPrimitiveShape('rectangle', c.x, c.y, w, h, MATERIALS[material].color, fixed);
            return applyMaterial(body, material);
        },
        // A plank of a material along points (fixed unless told otherwise)
        plank(pts, material, fixed = true, thickness = 14) {
            const body = createStrokeRigidBody(pts.map(at), thickness, MATERIALS[material].color, fixed);
            return applyMaterial(body, material);
        },
        tnt(x, y, size = 36) {
            return this.block(x, y, size, size, 'tnt');
        },
        // A pool of liquid filling the box from (x0, y0) to (x1, y1), drop by drop: a list of bodies.
        // packed: laid the way settled drops lie, each row in the gaps of the one below, so the pool
        // doesn't slump on Go (for a level where the height of its surface matters)
        pool(x0, y0, x1, y1, kind, packed = false) {
            const type = FLUID_TYPES[kind];
            const r = 14 * type.radius;
            const step = r * 2 + 0.6;
            const rise = packed ? step * 0.866 : step;
            const drops = [];
            let row = 0;
            for (let y = y1 - r; y >= y0 + r; y -= rise, row++) {
                for (let x = x0 + r + (packed && row % 2 ? step / 2 : 0); x <= x1 - r; x += step) {
                    const c = P(x, y);
                    drops.push(createDrop(c.x, c.y, kind, r, 0.12));
                }
            }
            return drops;
        },
        // A balloon on a string, tied to a point on a body (at: offset from its centre), or to the fixed
        // point at when body is null: [balloon, string]
        balloon(x, y, r, body = null, at = { x: 0, y: 0 }) {
            const c = P(x, y);
            const b = applyMaterial(createPrimitiveShape('circle', c.x, c.y, r * 2, r * 2, MATERIALS.balloon.color, false), 'balloon');
            const end = body ? { x: body.position.x + at.x, y: body.position.y + at.y } : P(at.x, at.y);
            const string = Constraint.create({
                bodyA: b,
                pointA: { x: 0, y: r * 0.9 },
                ...(body ? { bodyB: body, pointB: at } : { pointB: end }),
                length: Math.hypot(end.x - c.x, end.y - c.y - r * 0.9),
                stiffness: 0.9,
                damping: 0.05,
                customMeta: { jointType: 'rod', color: '#e4e4e7' }
            });
            return [b, string];
        },
        // Pin a body's centre to a fixed point so it can only rotate (seesaws, flaps)
        pin(body) {
            const c = { x: body.position.x, y: body.position.y };
            return Constraint.create({
                bodyA: body,
                pointA: { x: 0, y: 0 },
                pointB: c,
                length: 0,
                stiffness: 1,
                customMeta: { jointType: 'pin', color: '#f43f5e' }
            });
        },
        // Pin a body to the fixed point (x, y), so it turns about that point (a seesaw's pivot)
        pinAt(body, x, y) {
            const c = P(x, y);
            return Constraint.create({
                bodyA: body,
                pointA: { x: c.x - body.position.x, y: c.y - body.position.y },
                pointB: c,
                length: 0,
                stiffness: 1,
                customMeta: { jointType: 'pin', color: '#f43f5e' }
            });
        },
        // A chime: a fixed note block the ball (or anything) has to ring before the goal counts. order: its
        // place in a level that wants them rung in order (1, 2, 3...), or 0
        chime(pts, note, order = 0) {
            const body = createStrokeRigidBody(pts.map(at), 14, `hsl(${noteHue(note)}, 85%, 60%)`, true);
            body.customMeta.note = note;
            body.customMeta.chime = true;
            body.customMeta.chimeOrder = order;
            return body;
        },
        // Terrain from offset x0 to x1, its ends at heights y0 and y1, laid like the Terrain tool lays it (the
        // same land every time for the same seed). opts: surface (else the kind's own), height, seed,
        // roughness, ponds, props, lava, loose, tunnel, clear (offset x-ranges kept free of props).
        // Returns { bodies, constraints, groundY(x): the ground's top at offset x (a tunnel's floor inside one),
        // tunnel: the plan's tunnel or null }.
        terrain(kind, x0, x1, y0, y1, opts = {}) {
            const a = P(x0, y0);
            const b = P(x1, y1);
            const toWorldX = ([l, r]) => [P(l, 0).x, P(r, 0).x];
            const surface = opts.surface || (TERRAIN_KINDS[kind] && TERRAIN_KINDS[kind].surface) || 'earth';
            const t = terrainStretch(kind, a.x, b.x, a.y, b.y, surface, {
                height: 120, seed: 1, ponds: false, props: true, ...opts, clear: null,
                clearAlso: (opts.clear || []).map(toWorldX)
            });
            const origin = P(0, 0);
            const tun = t.plan.tunnel;
            // The top of the ground at offset x: in a tunnel, its floor
            const groundY = x => {
                const wx = P(x, 0).x;
                if (tun && wx > tun.x0 && wx < tun.x1) {
                    const [f0, f1] = tun.floor;
                    return f0.y + ((f1.y - f0.y) * (wx - f0.x)) / (f1.x - f0.x) - origin.y;
                }
                return surfaceAt(t.points, wx) - origin.y;
            };
            return {
                bodies: t.bodies.filter(x => x.type !== 'constraint'),
                constraints: t.bodies.filter(x => x.type === 'constraint'),
                groundY,
                tunnel: tun
            };
        },
        // A loose ball of a material, radius r
        ball(x, y, r, material) {
            const c = P(x, y);
            const body = createPrimitiveShape('circle', c.x, c.y, r * 2, r * 2, MATERIALS[material].color, false);
            return applyMaterial(body, material);
        },
        // One loose body of rectangles [x, y, w, h] (centres in offsets), made of a material: a seesaw with a
        // bucket on one end, a sled. fixed makes it immovable.
        compound(rects, material, fixed = false) {
            const parts = rects.map(([x, y, w, h]) => {
                const c = P(x, y);
                return Bodies.rectangle(c.x, c.y, w, h);
            });
            const body = Body.create({ parts, friction: 0.6, density: REALISTIC_DENSITY, isStatic: fixed });
            body.customMeta = { color: MATERIALS[material].color };
            return applyMaterial(body, material);
        },
        // A rope of beads along points, joined like the Chain tool's links; wooden beads burn through.
        // ends: what the first and last bead are tied to: a fixed point [x, y], { body, x, y } (a point on a
        // loose body, in offsets), or null. Returns { bodies, constraints }.
        rope(points, { material = null, r = 6, ends = [null, null] } = {}) {
            const bodies = [];
            const constraints = [];
            const color = material ? MATERIALS[material].color : '#e4e4e7';
            const step = r * 2.2;
            const pts = [];
            for (let i = 0; i < points.length - 1; i++) {
                const [x0, y0] = points[i];
                const [x1, y1] = points[i + 1];
                const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
                for (let k = 0; k < n; k++) pts.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
            }
            pts.push(points[points.length - 1]);
            pts.forEach(([x, y], i) => {
                const c = P(x, y);
                const bead = Bodies.circle(c.x, c.y, r, { friction: 0.6, density: REALISTIC_DENSITY, frictionAir: 0.02 });
                bead.customMeta = { color, isChainNode: true };
                if (material) applyMaterial(bead, material);
                bead.customMeta.color = color;
                recordPoseSnapshot(bead);
                bodies.push(bead);
                if (i > 0) {
                    const prev = bodies[i - 1];
                    constraints.push(Constraint.create({
                        bodyA: prev,
                        bodyB: bead,
                        length: Math.hypot(bead.position.x - prev.position.x, bead.position.y - prev.position.y),
                        stiffness: 0.85,
                        damping: 0.05,
                        customMeta: { color, jointType: 'chain' }
                    }));
                }
            });
            [bodies[0], bodies[bodies.length - 1]].forEach((bead, i) => {
                const end = ends[i];
                if (!end) return;
                const meta = { color, jointType: 'chain' };
                if (Array.isArray(end)) {
                    const at = P(end[0], end[1]);
                    const length = Math.hypot(bead.position.x - at.x, bead.position.y - at.y);
                    constraints.push(Constraint.create({ bodyA: bead, pointB: at, length, stiffness: 0.9, customMeta: meta }));
                } else {
                    const at = P(end.x, end.y);
                    const length = Math.hypot(bead.position.x - at.x, bead.position.y - at.y);
                    const pointB = { x: at.x - end.body.position.x, y: at.y - end.body.position.y };
                    constraints.push(Constraint.create({ bodyA: bead, bodyB: end.body, pointB, length, stiffness: 0.9, customMeta: meta }));
                }
            });
            return { bodies, constraints };
        }
    };
}
