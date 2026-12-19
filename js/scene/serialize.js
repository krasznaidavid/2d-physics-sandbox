// Saving and loading scenes as JSON, and autosave.
import { Bodies, Body, Composite, Constraint, REALISTIC_DENSITY, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { WORLD } from '../core/view.js';
import { rebuildArenaBoundaries } from '../physics/arena.js';
import { makeHero } from '../challenges/levels.js';
import { recordPoseSnapshot } from '../physics/body-utils.js';
import { createPrimitiveShape, createStrokeRigidBody } from '../physics/factories.js';
import { Vertices } from '../physics/model/vertices.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { bodiesAndDrops, createDrop } from '../physics/drops/index.js';
import { FLAG, has } from '../matter/registry.js';
import { MATERIALS, applyMaterial } from '../physics/materials.js';
import { AFTER_MATERIAL_ON_LOAD, CARRIED_ON_LOAD, changing as changingOf, NEVER_SAVED, RUNTIME_KEYS, SAVED_AS } from '../matter/state.js';
import { applyTuned } from '../physics/body-props.js';
import { normalizeJellyPerimeter } from '../physics/jelly.js';
import { jointBodies } from '../physics/joint-bodies.js';
import { GROUND_EPSILON, setScenery } from '../terrain/build.js';
import { applySurface } from '../terrain/surfaces.js';
import { clearCanvas } from './editing.js';
import { setGravityState } from './simulation.js';
import { addWell, reframeWell, wellFromSave, wellToSave } from '../toys/holes/core.js';
import { newPortalId } from '../toys/portals.js';

export const AUTOSAVE_KEY = 'gravity_sketch_autosave_v1';

// The level editor keeps its own level: while it is open, autosaves go to it instead (ui/screens/editor.js)
let editorSaver = null;
export function setEditorSaver(fn) {
    editorSaver = fn;
}

export function serializeScene() {
    // Glass shards are left out: they have no shape a save can rebuild
    const bodies = bodiesAndDrops().filter(b => !(b.customMeta && (b.customMeta.isArenaBound || b.customMeta.shard)));
    const bodyIndexMap = new Map();
    bodies.forEach((b, idx) => bodyIndexMap.set(b.id, idx));

    // A body untouched since it was loaded is written as it was read, to the digit: a level file then changes
    // only where it was edited
    const serializedBodies = bodies.map(b => {
        const record = serializeBody(b);
        const was = loadedAs.get(b);
        return was && JSON.stringify(record) === was.fresh ? structuredClone(was.saved) : record;
    });

    const indexOf = b => bodyIndexMap.get(b.id);
    const serializedConstraints = Composite.allConstraints(world).map(c => constraintRecord(c, indexOf));
    const serializedJellies = state.jellyGroups.map(jg => jellyRecord(jg, indexOf));
    const serializedThrusters = state.thrusters.map(t => thrusterRecord(t, indexOf)).filter(t => t.bodyIdx !== undefined);

    return {
        version: 3,
        frame: 'world', // positions are in world units (older saves were in screen pixels)
        exact: true, // each body keeps its own grip and weight, and has its material only if it says so
        floorEnabled: state.floorEnabled,
        bodies: serializedBodies,
        constraints: serializedConstraints,
        jellies: serializedJellies,
        thrusters: serializedThrusters,
        // (a hole the simulation made itself, like a shot from the hole gun, isn't kept)
        attractors: state.attractors.filter(w => !w.spawned).map(w => wellToSave(w, body => bodyIndexMap.get(body.id))),
        portals: state.portals.map(pp => ({ a: pp.a, b: pp.b, r: pp.r }))
    };
}

// A pulley's rope also keeps its wheels as their places in the body list, as its ends are kept, and the side it
// passes each on (docs/pulleys.md: two fields more, the format's number the same; a game from before loads it as a
// rod between its ties)
function constraintRecord(c, indexOf) {
    const record = {
        idxA: c.bodyA ? indexOf(c.bodyA) : null,
        pointA: c.pointA,
        idxB: c.bodyB ? indexOf(c.bodyB) : null,
        pointB: c.pointB,
        length: c.length,
        stiffness: c.stiffness,
        damping: c.damping,
        meta: c.customMeta || {}
    };
    if (c.via) {
        record.via = c.via.map(indexOf);
        record.sides = c.sides.slice();
    }
    return record;
}

function jellyRecord(jg, indexOf) {
    return {
        nodeIndices: jg.nodes.map(indexOf).filter(idx => idx !== undefined),
        perimIndices: jg.perimeter.map(indexOf).filter(idx => idx !== undefined),
        nodeRadius: jg.nodeRadius,
        color: jg.color
    };
}

function thrusterRecord(t, indexOf) {
    return {
        bodyIdx: indexOf(t.body),
        localPos: t.localPos,
        localDir: t.localDir,
        power: t.power,
        autoFire: t.autoFire,
        color: t.color
    };
}

// Some of the scene's bodies as a piece of a save (the clipboard's), with what belongs to them: the joints among
// them or from one of them to a point in the world (a pulley only with all of its wheels), the jellies all of whose beads are among them, their rockets
// and the holes riding on them. A copy, as a save keeps it: shape, material and tuning, not fire, heat or wet.
export function serializeParts(bodies) {
    const kept = bodies.filter(b => !(b.customMeta && (b.customMeta.isArenaBound || b.customMeta.shard)));
    const index = new Map(kept.map((b, i) => [b, i]));
    const indexOf = b => index.get(b);
    const inside = b => !b || index.has(b);
    const parts = {
        frame: 'world',
        exact: true,
        bodies: kept.map(serializeBody),
        constraints: Composite.allConstraints(world)
            .filter(c => { const held = jointBodies(c); return held.length > 0 && held.every(inside); })
            .map(c => constraintRecord(c, indexOf)),
        jellies: state.jellyGroups.filter(jg => jg.nodes.every(n => index.has(n))).map(jg => jellyRecord(jg, indexOf)),
        thrusters: state.thrusters.filter(t => index.has(t.body)).map(t => thrusterRecord(t, indexOf)),
        attractors: state.attractors.filter(w => !w.spawned && w.anchorBody && index.has(w.anchorBody)).map(w => wellToSave(w, indexOf))
    };
    return JSON.parse(JSON.stringify(parts));
}

const roundPoint = p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

// body -> { fresh: what serializeBody gave right after it was loaded, saved: the record it was loaded from }
const loadedAs = new WeakMap();

// One body as a save keeps it. What it leaves out is declared in js/matter/state.js: save 'runtime' (state that
// changes as the game runs, its presence meaning the body's grip and weight are changed for now) and 'never' (the
// rest a save has no use for: scratch, caches, what the simulation made and took away)
function serializeBody(b) {
    const meta = { ...(b.customMeta || {}) };
    // Burning, wet or melting bodies have their bounce and grip changed for now: keep only what they are
    const changing = changingOf()(meta);
    RUNTIME_KEYS.forEach(k => delete meta[k]);
    NEVER_SAVED.forEach(k => delete meta[k]);
    if (meta.isHero) {
        const weight = Math.round((b.density / REALISTIC_DENSITY) * 1000) / 1000;
        if (weight !== 1) meta.weight = weight;
    }
    // A dispenser is saved (and copied, and put in a level) with a full tank: how far a run got is not kept (saveAs)
    if (meta.dispenser) {
        const d = { ...meta.dispenser };
        for (const k in SAVED_AS) d[k] = SAVED_AS[k] === 'full' ? Math.max(0, Math.round(d.capacity || 0)) : SAVED_AS[k];
        meta.dispenser = d;
    }
    const hull = hullOf(b, meta);
    if (hull) meta.hull = hull;
    if (meta.rough) meta.rough = meta.rough.map(poly => poly.map(roundPoint));
    const [restitution, friction] = (b.customMeta && (b.customMeta.rubberWas || b.customMeta.etchGripWas)) || [b.restitution, b.friction]; // (hot rubber, etched metal: as it was)
    return {
        x: Math.round(b.position.x * 10) / 10,
        y: Math.round(b.position.y * 10) / 10,
        angle: Math.round(b.angle * 1000) / 1000,
        isStatic: b.isStatic,
        restitution,
        friction,
        group: b.collisionFilter.group,
        circleRadius: b.circleRadius || null,
        ...(changing ? {} : exactProps(b, meta)),
        meta
    };
}

// What a factory and a material can't be trusted to set again exactly: a level may have changed them by hand
function exactProps(b, meta) {
    const out = { frictionStatic: b.frictionStatic, slop: b.slop };
    if (!b.isStatic && !meta.isHero) out.density = b.density;
    return out;
}

// A save's own grip, bounce and weight, on top of what the factory and the material gave the body
function applyExactProps(body, sb) {
    if (typeof sb.friction === 'number') body.friction = sb.friction;
    if (typeof sb.restitution === 'number') body.restitution = sb.restitution;
    if (typeof sb.frictionStatic === 'number') body.frictionStatic = sb.frictionStatic;
    if (typeof sb.slop === 'number') body.slop = sb.slop;
    if (typeof sb.density === 'number' && !body.isStatic && Math.abs(body.density - sb.density) > 1e-12) {
        Body.setDensity(body, sb.density);
    }
}

// A broken piece (black hole bite, tidal break, big glass piece) has no shape a factory can make again:
// keep its convex parts, unturned and around its position
function hullOf(b, meta) {
    if (b.circleRadius || meta.isStroke || meta.shapeKind || meta.isHero || meta.isFluid) return null;
    // A rough piece, or any shape of several parts (a crate frame a level built by hand)
    if (!meta.rough && !meta.derived && !meta.carLook && b.parts.length <= 1) return null;
    const cos = Math.cos(-b.angle);
    const sin = Math.sin(-b.angle);
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    return parts.map(part => part.vertices.map(v => {
        const dx = v.x - b.position.x;
        const dy = v.y - b.position.y;
        return roundPoint({ x: dx * cos - dy * sin, y: dx * sin + dy * cos });
    }));
}

const ROUNDING = 1e-6; // px: a part's centre of mass this near the average of its corners is that average

function bodyFromHull(sb, meta) {
    const opts = {
        isStatic: sb.isStatic,
        restitution: sb.restitution ?? 0.65,
        friction: sb.friction ?? 0.15
    };
    const parts = meta.hull.filter(poly => Array.isArray(poly) && poly.length >= 3).map(poly => {
        const pts = poly.map(p => ({ x: sb.x + p.x, y: sb.y + p.y }));
        // At its centre of mass, where the body puts it: at the average of its corners, a piece that isn't
        // symmetrical would be moved by the difference (the parts of a shape acid has worn pulled apart). Where the
        // two are the same but for rounding (a box, a symmetrical piece), the average, as scenes were always loaded
        const avg = pts.reduce((acc, p) => ({ x: acc.x + p.x / pts.length, y: acc.y + p.y / pts.length }), { x: 0, y: 0 });
        const mid = Vertices.centre(pts);
        const c = Math.abs(mid.x - avg.x) + Math.abs(mid.y - avg.y) > ROUNDING ? mid : avg;
        return Body.create({ ...opts, position: c, vertices: pts });
    });
    if (parts.length === 0) return null;
    const body = parts.length === 1 ? parts[0] : Body.create({ ...opts, parts });
    // A fixed shape acid has worn (physics/etch-shape.js) keeps its position at the middle of its area, where it
    // was saved from; built of fixed parts it would take the plain average of their middles, and be put off by
    // the difference when it is moved to where it was saved
    if (sb.isStatic && meta.etchShape && parts.length > 1) {
        let x = 0, y = 0, a = 0;
        body.parts.slice(1).forEach(p => { // (body.parts[0] is the body itself)
            x += p.position.x * p.area;
            y += p.position.y * p.area;
            a += p.area;
        });
        Body.setCentre(body, { x: x / a, y: y / a });
    }
    // (not a fixed piece, what a ground-eating hole left of a fixed shape: a density would undo its being fixed)
    if (!sb.isStatic) Body.setDensity(body, REALISTIC_DENSITY);
    // The rough outline is kept around the old position; the rebuilt body may sit a hair off it
    const shift = { x: body.position.x - sb.x, y: body.position.y - sb.y };
    const { hull, ...rest } = meta;
    body.customMeta = rest;
    if (rest.rough) rest.rough = rest.rough.map(poly => poly.map(p => ({ x: p.x - shift.x, y: p.y - shift.y })));
    return body;
}

// Scenes saved before the world frame are in the screen pixels of whatever window they were made in.
// Move them, and shrink them if they don't fit, so they sit inside the world above the floor.
function fitLegacyScene(data) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (x, y, r) => {
        minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
        minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
    };
    data.bodies.forEach(sb => {
        const m = sb.meta || {};
        if (m.isStroke && Array.isArray(m.localPoints) && m.localPoints.length > 0) {
            const cos = Math.cos(sb.angle || 0);
            const sin = Math.sin(sb.angle || 0);
            const r = (m.thickness || 14) / 2;
            m.localPoints.forEach(p => grow(sb.x + p.x * cos - p.y * sin, sb.y + p.x * sin + p.y * cos, r));
        } else if (sb.circleRadius) grow(sb.x, sb.y, sb.circleRadius);
        else if (m.shapeKind) grow(sb.x, sb.y, Math.hypot(m.width || 32, m.height || 32) / 2);
        else grow(sb.x, sb.y, 14);
    });
    (data.constraints || []).forEach(c => {
        if ((c.idxA === null || c.idxA === undefined) && c.pointA) grow(c.pointA.x, c.pointA.y, 0);
        if ((c.idxB === null || c.idxB === undefined) && c.pointB) grow(c.pointB.x, c.pointB.y, 0);
    });
    (data.attractors || []).forEach(w => grow(w.x, w.y, 30));
    (data.portals || []).forEach(pp => { grow(pp.a.x, pp.a.y, pp.r || 36); grow(pp.b.x, pp.b.y, pp.r || 36); });
    if (!isFinite(minX)) return;

    const floorTop = WORLD.h - 6;
    const s = Math.min(1, WORLD.w / (maxX - minX), floorTop / (maxY - minY));
    let dx = 0;
    let dy = 0;
    if (minX * s < 0) dx = -minX * s;
    else if (maxX * s > WORLD.w) dx = WORLD.w - maxX * s;
    if (minY * s < 0) dy = -minY * s;
    else if (maxY * s > floorTop) dy = floorTop - maxY * s;
    if (s === 1 && dx === 0 && dy === 0) return;

    const pt = p => p && { x: p.x * s + dx, y: p.y * s + dy };
    const vec = p => p && { x: p.x * s, y: p.y * s };
    data.bodies.forEach(sb => {
        sb.x = sb.x * s + dx;
        sb.y = sb.y * s + dy;
        if (sb.circleRadius) sb.circleRadius *= s;
        const m = sb.meta;
        if (!m || s === 1) return;
        if (Array.isArray(m.localPoints)) m.localPoints = m.localPoints.map(vec);
        ['thickness', 'width', 'height'].forEach(k => { if (typeof m[k] === 'number') m[k] *= s; });
    });
    if (s !== 1) {
        (data.constraints || []).forEach(c => {
            // A pin to the world is held at a world point; a joint end on a body at an offset from it
            c.pointA = c.idxA === null || c.idxA === undefined ? pt(c.pointA) : vec(c.pointA);
            c.pointB = c.idxB === null || c.idxB === undefined ? pt(c.pointB) : vec(c.pointB);
            if (typeof c.length === 'number') c.length *= s;
        });
        (data.jellies || []).forEach(j => { if (j.nodeRadius) j.nodeRadius *= s; });
        (data.thrusters || []).forEach(t => { t.localPos = vec(t.localPos); });
    } else {
        (data.constraints || []).forEach(c => {
            if (c.idxA === null || c.idxA === undefined) c.pointA = pt(c.pointA);
            if (c.idxB === null || c.idxB === undefined) c.pointB = pt(c.pointB);
        });
    }
    (data.attractors || []).forEach(w => reframeWell(w, s, dx, dy));
    (data.portals || []).forEach(pp => {
        pp.a = pt(pp.a);
        pp.b = pt(pp.b);
        if (pp.r) pp.r *= s;
    });
}

export function deserializeScene(data) {
    if (!data || !Array.isArray(data.bodies)) return false;
    if (data.frame !== 'world') fitLegacyScene(data);
    clearCanvas(true);
    setGravityState(false);

    if (typeof data.floorEnabled === 'boolean') {
        state.floorEnabled = data.floorEnabled;
        document.getElementById('floorToggle').checked = data.floorEnabled;
        rebuildArenaBoundaries();
    }

    const originals = data.bodies.map(sb => structuredClone(sb)); // as read, before anything uses them
    const createdBodies = addParts(data).created;
    if (Array.isArray(data.portals)) {
        data.portals.forEach(pp => {
            if (pp.a && pp.b) state.portals.push({ id: newPortalId(), a: pp.a, b: pp.b, r: pp.r || 36 });
        });
    }
    createdBodies.forEach((body, i) => {
        if (body) loadedAs.set(body, { fresh: JSON.stringify(serializeBody(body)), saved: originals[i] });
    });
    return true;
}

// Builds the bodies, joints, jellies, holes and rockets of a save (or a piece of one: serializeParts) and adds them
// to the world, without clearing it. Returns what it made; created has a place (or null) for each saved body.
export function addParts(data) {
    const made = { created: [], bodies: [], constraints: [], jellyGroups: [], thrusters: [], attractors: [] };
    const createdBodies = data.bodies.map(sb => {
        const meta = sb.meta || {};
        const color = meta.color || '#818cf8';
        let body = null;

        if (meta.isHero) {
            body = makeHero(sb.x, sb.y, meta.weight || 1); // the golden ball rolls in its own way
        } else if (meta.isFluid && FLUID_TYPES[meta.fluidKind] && sb.circleRadius) {
            body = createDrop(sb.x, sb.y, meta.fluidKind, sb.circleRadius);
        } else if (meta.isStroke && Array.isArray(meta.localPoints) && meta.localPoints.length >= 2) {
            const cos = Math.cos(sb.angle);
            const sin = Math.sin(sb.angle);
            const worldPts = meta.localPoints.map(lp => ({
                x: sb.x + (lp.x * cos - lp.y * sin),
                y: sb.y + (lp.x * sin + lp.y * cos)
            }));
            // Terrain was simplified less than a drawn stroke: rebuild it the same way, or it loses its curves
            body = meta.terrain
                ? createStrokeRigidBody(worldPts, meta.thickness || 14, color, sb.isStatic, GROUND_EPSILON)
                : createStrokeRigidBody(worldPts, meta.thickness || 14, color, sb.isStatic);
        } else if (sb.circleRadius) {
            body = Bodies.circle(sb.x, sb.y, sb.circleRadius, {
                isStatic: sb.isStatic,
                restitution: sb.restitution ?? 0.65,
                friction: sb.friction ?? 0.15,
                frictionAir: 0.14,
                density: REALISTIC_DENSITY,
                customMeta: meta
            });
        } else if (Array.isArray(meta.hull)) {
            body = bodyFromHull(sb, meta);
        } else if (meta.shapeKind) {
            // (a star without points is the upright pentagon stars were before real stars, physics/factories.js. One saved
            // before 2026-12-16 has no size either and comes back 32 px across, as it always has.)
            const kind = meta.shapeKind === 'star' && !meta.points ? 'star-hull' : meta.shapeKind;
            body = createPrimitiveShape(kind, sb.x, sb.y, meta.width || 32, meta.height || 32, color, sb.isStatic);
        } else {
            body = Bodies.rectangle(sb.x, sb.y, 28, 28, {
                isStatic: sb.isStatic,
                restitution: sb.restitution ?? 0.65,
                friction: sb.friction ?? 0.15,
                customMeta: meta
            });
        }

        if (body) {
            // Factories rebuild customMeta: carry over the flags the new toys rely on (load 'carried' in
            // js/matter/state.js)
            CARRIED_ON_LOAD.forEach(key => {
                if (meta[key] !== undefined) body.customMeta[key] = meta[key];
            });
            // A material sets how the body moves and looks again; crates saved before materials are wood
            const material = meta.material || (meta.isGate && !data.exact ? 'wood' : null);
            if (meta.terrain && meta.isStroke) {
                applySurface(body, meta.terrain.surface); // terrain ground: Earth's grip, or its material
            } else if (MATERIALS[material]) {
                applyMaterial(body, material);
                if (meta.obsidian || meta.leaf || has(material, FLAG.variedColors)) body.customMeta.color = color;
            }
            applyTuned(body); // what the Select tool changed, on top of the material
            if (data.exact) {
                applyExactProps(body, sb);
                AFTER_MATERIAL_ON_LOAD.forEach(key => { // (airFriction: after the material's)
                    if (meta[key] !== undefined) body.customMeta[key] = meta[key];
                });
            }
            if (meta.scenery) setScenery(body); // a terrain tree: things pass through it
            if (meta.fluidKind && FLUID_TYPES[meta.fluidKind] && FLUID_TYPES[meta.fluidKind].alwaysAwake) {
                body.sleepThreshold = Infinity;
            }
            Body.setPosition(body, { x: sb.x, y: sb.y });
            Body.setAngle(body, sb.angle || 0);
            if (sb.group && sb.group < 0) {
                body.collisionFilter.group = sb.group;
                if (body.parts) body.parts.forEach(p => { p.collisionFilter.group = sb.group; });
            }
            recordPoseSnapshot(body);
        }
        return body;
    });

    const validBodies = createdBodies.filter(Boolean);
    // Groups made from now on (a rope, a car) must not be one of the loaded ones, or they'd pass through them
    const lowestGroup = Math.min(0, ...validBodies.map(b => b.collisionFilter.group));
    if (lowestGroup < 0) Body._nextNonCollidingGroupId = Math.min(Body._nextNonCollidingGroupId, lowestGroup - 1);
    if (validBodies.length > 0) {
        worldAdd(validBodies);
    }

    if (Array.isArray(data.constraints)) {
        const createdConstraints = [];
        data.constraints.forEach(sc => {
            const bA = sc.idxA !== null && sc.idxA !== undefined ? createdBodies[sc.idxA] : null;
            const bB = sc.idxB !== null && sc.idxB !== undefined ? createdBodies[sc.idxB] : null;
            if ((sc.idxA !== null && !bA) || (sc.idxB !== null && !bB)) return;
            const options = {
                bodyA: bA || undefined,
                pointA: sc.pointA,
                bodyB: bB || undefined,
                pointB: sc.pointB,
                length: sc.length,
                stiffness: sc.stiffness,
                damping: sc.damping,
                customMeta: sc.meta || {}
            };
            if (Array.isArray(sc.via)) {
                // A pulley's rope: only with every one of its wheels
                const via = sc.via.map(i => (typeof i === 'number' ? createdBodies[i] : null));
                if (via.some(w => !w)) return;
                options.via = via;
                options.sides = sc.via.map((_, i) => (Array.isArray(sc.sides) && sc.sides[i] < 0 ? -1 : 1));
            }
            createdConstraints.push(Constraint.create(options));
        });
        if (createdConstraints.length > 0) {
            worldAdd(createdConstraints);
        }
        made.constraints = createdConstraints;
    }

    if (Array.isArray(data.jellies)) {
        data.jellies.forEach(sj => {
            const nodes = sj.nodeIndices.map(i => createdBodies[i]).filter(Boolean);
            const perimeter = sj.perimIndices.map(i => createdBodies[i]).filter(Boolean);
            if (nodes.length > 0 && perimeter.length >= 3) {
                const restArea = normalizeJellyPerimeter(perimeter);
                const group = {
                    nodes,
                    perimeter,
                    nodeRadius: sj.nodeRadius || 8,
                    color: sj.color || '#ec4899',
                    restArea
                };
                state.jellyGroups.push(group);
                made.jellyGroups.push(group);
            }
        });
    }

    if (Array.isArray(data.attractors)) {
        data.attractors.forEach(w => {
            const well = wellFromSave(w, i => createdBodies[i]);
            if (well) made.attractors.push(addWell(well));
        });
    }

    if (Array.isArray(data.thrusters)) {
        data.thrusters.forEach(st => {
            const body = createdBodies[st.bodyIdx];
            if (body) {
                const thruster = {
                    body,
                    localPos: st.localPos,
                    localDir: st.localDir,
                    power: st.power || 1.0,
                    autoFire: st.autoFire !== false,
                    color: st.color || '#f97316'
                };
                state.thrusters.push(thruster);
                made.thrusters.push(thruster);
            }
        });
    }

    made.created = createdBodies;
    made.bodies = createdBodies.filter(Boolean);
    return made;
}

export function autoSaveScene() {
    if (state.mode === 'editor' && editorSaver) {
        editorSaver();
        return;
    }
    if (state.mode !== 'sandbox' || state.challenge) return; // only the sandbox is kept, not levels or the menu's demo
    try {
        const json = JSON.stringify(serializeScene());
        localStorage.setItem(AUTOSAVE_KEY, json);
    } catch (e) {
        // Ignore storage quota issues
    }
}
