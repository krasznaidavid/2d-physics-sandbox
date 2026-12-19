// A Box2D body for each of the game's bodies in the world. The game's body (js/physics/model/) keeps its
// shape and every field the game reads; body._b2 holds its Box2D body while it is in the world:
// - id: the b2BodyId; shapes: its b2ShapeIds
// - c, s: cosine and sine of its angle at the last step (step.js turns its corners by the change)
// - vx0, vy0: its velocity before the last step, for impacts
// - the friction, static friction, restitution, air friction, filter, sensor and static flag passed on to
//   Box2D, so a change the game makes to the body's fields can be noticed and passed on (passOnChanges)
// - joints: the game's joints on it, which Box2D destroys with it
import { keepImpact } from './contacts.js';
import { box2d as B } from './load.js';
import { PER_SECOND, b2, dampingOf } from './world.js';

const MAX_CORNERS = 8; // a Box2D polygon has at most 8 corners

let tmpVec = null;
let tmpRot = null;

// A list of the game's bodies or joints, each holding its index in the list in _b2.slot
export function listAdd(list, thing) {
    thing._b2.slot = list.length;
    list.push(thing);
}

export function listRemove(list, thing) {
    const slot = thing._b2.slot;
    const last = list.pop();
    if (last !== thing) {
        list[slot] = last;
        last._b2.slot = slot;
    }
}

function densityOf(body) {
    if (Number.isFinite(body.density) && body.density > 0) return body.density;
    const original = body._original && body._original.density;
    return Number.isFinite(original) && original > 0 ? original : 0.001;
}

// Matter's circles are polygons of 10 to 25 sides, smaller than the true circles Box2D makes of them (by 7%
// for a drop, 3% for a car's wheel). Such a part gets that much less density, so it weighs what the game
// takes it to weigh: the game works out its pulls and pushes as its mass times the speed-up it wants.
function densityOfPart(body, part) {
    const density = densityOf(body);
    const r = part && part.circleRadius;
    return r > 0 && part.area > 0 ? (density * part.area) / (Math.PI * r * r) : density;
}

// A static friction over 1 (tyres, rubber), in thousandths, for the friction mix (world.js); 0 for the rest
function gripOf(body) {
    return body.frictionStatic > 1 ? BigInt(Math.round(body.frictionStatic * 1000)) : 0n;
}

// How fast body's surface runs round its outline (a conveyor: docs/level-elements.md), as Box2D's tangent speed in px a
// second: its own surfaceSpeed (px a step, set by Body.setSurfaceSpeed), 0 for every other body. Box2D's runs
// anticlockwise on screen (y down) for a positive speed, whichever shape touches it (js/dev/gadgetlab.js surface()); the
// game's runs clockwise, like a wheel turning clockwise, so a flat belt's top carries things right: hence the minus.
function surfaceOf(body) {
    const v = body.surfaceSpeed;
    return v ? -v * PER_SECOND : 0;
}

// The shared body and shape definitions are written field by field, and each field written crosses into
// the module: only what differs from the last body is written (the pieces of one bitten or broken body,
// which come in a row, differ in little but where they are). What was last written into each:
const bdNow = { type: null, damping: NaN, fixedRotation: null };
const sdNow = { density: NaN, friction: NaN, restitution: NaN, grip: -1n, surface: NaN, group: NaN, category: NaN, mask: NaN, sensor: null };
let sdMaterial = null; // b2.shapeDef's material and filter: references into it (see world.js), never deleted
let sdFilter = null;

function setDensity(sd, density) {
    if (density !== sdNow.density) sd.density = sdNow.density = density;
}

// The shape definition, set up for body's shapes
function prepareShapeDef(body) {
    const sd = b2.shapeDef;
    const now = sdNow;
    if (!sdMaterial) {
        sdMaterial = sd.material;
        sdFilter = sd.filter;
        sd.enableSensorEvents = true;
        sd.enableContactEvents = true;
        sd.updateBodyMass = false; // once, after the last shape
    }
    setDensity(sd, densityOf(body));
    const m = sdMaterial;
    if (body.friction !== now.friction) m.friction = now.friction = body.friction;
    if (body.restitution !== now.restitution) m.restitution = now.restitution = body.restitution;
    const grip = gripOf(body);
    if (grip !== now.grip) m.userMaterialId = now.grip = grip;
    const surface = surfaceOf(body);
    if (surface !== now.surface) m.tangentSpeed = now.surface = surface;
    const filter = body.collisionFilter;
    const group = body.customMeta && body.customMeta.isJellyNode ? 0 : filter.group | 0;
    const category = filter.category >>> 0;
    const mask = filter.mask >>> 0;
    if (group !== now.group) sdFilter.groupIndex = now.group = group;
    if (category !== now.category) sdFilter.categoryBits = now.category = category;
    if (mask !== now.mask) sdFilter.maskBits = now.mask = mask;
    const sensor = !!body.isSensor;
    if (sensor !== now.sensor) sd.isSensor = now.sensor = sensor;
    return sd;
}

// A jelly's beads share a collision group under Matter, whose joints don't keep joined bodies apart: its
// springs overlap the beads they join. Box2D's joints do (joints.js), so here the beads leave the group and
// bump into the beads of their own jelly that no spring joins, as into anything else.
function setFilter(f, body) {
    const filter = body.collisionFilter;
    f.groupIndex = body.customMeta && body.customMeta.isJellyNode ? 0 : filter.group | 0;
    f.categoryBits = filter.category >>> 0;
    f.maskBits = filter.mask >>> 0;
}

function remember(rec, shapeId, body, part) {
    rec.shapes.push(shapeId);
    b2.shapeOwner[shapeId.index1] = body;
    b2.shapePart[shapeId.index1] = part;
}

// A convex outline (body-local points) as one Box2D polygon, or none when Box2D finds it too thin
function addPolygon(rec, sd, pts, body, part) {
    const hull = B.b2ComputeHull(pts);
    if (hull.count >= 3) {
        const poly = B.b2MakePolygon(hull, 0);
        remember(rec, B.b2CreatePolygonShape(rec.id, sd, poly), body, part);
        poly.delete();
    }
    hull.delete();
}

// Adds a Box2D shape for each part of body: a true circle for Matter's circles, otherwise its outline,
// split into fans of at most 8 corners where it has more (Matter's parts have no dents)
function addShapes(body, rec) {
    const sd = prepareShapeDef(body);
    const px = body.position.x, py = body.position.y;
    const ca = Math.cos(body.angle), sa = Math.sin(body.angle);
    const localX = (x, y) => (x - px) * ca + (y - py) * sa;
    const localY = (x, y) => -(x - px) * sa + (y - py) * ca;
    const parts = body.parts;
    for (let i = parts.length > 1 ? 1 : 0; i < parts.length; i++) {
        const part = parts[i];
        if (part.circleRadius > 0) {
            const c = new B.b2Circle();
            const centre = new B.b2Vec2(localX(part.position.x, part.position.y), localY(part.position.x, part.position.y));
            c.center = centre;
            c.radius = part.circleRadius;
            setDensity(sd, densityOfPart(body, part));
            remember(rec, B.b2CreateCircleShape(rec.id, sd, c), body, part);
            setDensity(sd, densityOf(body));
            centre.delete();
            c.delete();
            continue;
        }
        const vs = part.vertices;
        const pts = vs.map(v => ({ x: localX(v.x, v.y), y: localY(v.x, v.y) }));
        if (pts.length <= MAX_CORNERS) {
            addPolygon(rec, sd, pts, body, part);
            continue;
        }
        for (let k = 1; k < pts.length - 1; k += MAX_CORNERS - 2) {
            addPolygon(rec, sd, [pts[0], ...pts.slice(k, k + MAX_CORNERS - 1)], body, part);
        }
    }
}

// Gives body a Box2D body, where it stands and moving as it moves now
export function realizeBody(body) {
    if (body._b2) return;
    if (!tmpVec) {
        tmpVec = new B.b2Vec2(0, 0);
        tmpRot = new B.b2Rot();
    }
    const isStatic = !!body.isStatic;
    const bd = b2.bodyDef;
    const was = bdNow;
    if (was.type === null) {
        bd.gravityScale = 1;
        bd.enableSleep = false;
        bd.isAwake = true;
    }
    const type = isStatic ? B.b2BodyType.b2_staticBody : B.b2BodyType.b2_dynamicBody;
    if (type !== was.type) bd.type = was.type = type;
    tmpVec.x = body.position.x;
    tmpVec.y = body.position.y;
    bd.position = tmpVec;
    const ca = Math.cos(body.angle), sa = Math.sin(body.angle);
    tmpRot.c = ca;
    tmpRot.s = sa;
    bd.rotation = tmpRot;
    tmpVec.x = isStatic ? 0 : body.velocity.x * PER_SECOND;
    tmpVec.y = isStatic ? 0 : body.velocity.y * PER_SECOND;
    bd.linearVelocity = tmpVec;
    bd.angularVelocity = isStatic ? 0 : body.angularVelocity * PER_SECOND;
    const damping = isStatic ? 0 : dampingOf(body.frictionAir);
    if (damping !== was.damping) {
        bd.linearDamping = damping;
        bd.angularDamping = damping;
        was.damping = damping;
    }
    const fixedRotation = !isStatic && body.inertia === Infinity;
    if (fixedRotation !== was.fixedRotation) bd.fixedRotation = was.fixedRotation = fixedRotation;
    const id = B.b2CreateBody(b2.world, bd);
    const filter = body.collisionFilter;
    const rec = {
        id, slot: -1, shapes: [], joints: [],
        c: ca, s: sa, vx0: 0, vy0: 0, scaled: false,
        friction: body.friction, frictionStatic: body.frictionStatic, restitution: body.restitution, frictionAir: body.frictionAir,
        group: filter.group, category: filter.category, mask: filter.mask,
        sensor: !!body.isSensor, isStatic
    };
    body._b2 = rec;
    addShapes(body, rec);
    if (!isStatic) B.b2Body_UpdateMassFromShapes(id);
    listAdd(b2.bodies, body);
    b2.listVersion++;
    // Its slot in the state buffer is its place in b2.bodies
    if (rec.slot < b2.stateSlots) {
        b2.states.Set(rec.slot, id);
    } else {
        b2.states.Add(id);
        b2.stateSlots++;
    }
}

// Takes body's Box2D body away (its joints with it: they wait for it to come back)
export function destroyBody(body) {
    const rec = body._b2;
    if (!rec) return;
    keepImpact(); // (its contacts end with it)
    for (const shape of rec.shapes) {
        b2.shapeOwner[shape.index1] = undefined;
        b2.shapePart[shape.index1] = undefined;
    }
    for (const c of rec.joints) forgetJoint(c);
    B.b2DestroyBody(rec.id);
    listRemove(b2.bodies, body);
    b2.listVersion++;
    // The state buffer follows the list: the last body took this one's place (unless this was the last),
    // and the slot it left is empty
    const last = b2.bodies.length;
    if (rec.slot < last) b2.states.Set(rec.slot, b2.bodies[rec.slot]._b2.id);
    b2.states.Remove(last);
    body._b2 = null;
}

// A joint Box2D destroyed with one of its bodies: it is made again once both are in the world
function forgetJoint(c) {
    if (!c._b2) return;
    for (const other of [c.bodyA, c.bodyB]) {
        const list = other && other._b2 && other._b2.joints;
        if (!list) continue;
        const at = list.indexOf(c);
        if (at >= 0) list.splice(at, 1);
    }
    listRemove(b2.joints, c);
    c._b2 = null;
    b2.jointsWaiting = true;
}

// Builds body's Box2D body again, for a change to its shape
export function rebuildBody(body) {
    if (!body._b2) return;
    destroyBody(body);
    realizeBody(body);
    b2.jointsWaiting = true;
}

// The air friction body meets in the coming step: none when the game has spared it the air for the step
// (body._airless, set by spareFromAir in physics/body-utils.js and cleared after the step by step.js).
// A body in slowed time (toys/holes/time.js) lives through only timeScale of the step, and meets that
// share of its air, as under Matter: Box2D's damping goes by the step's whole length.
function airOf(body) {
    return body._airless ? 0 : body.frictionAir * body.timeScale;
}

// Passes on what the game changed in body's fields since the last step. Returns true when body has to be
// built again (it became or stopped being a sensor), which the caller does after its loop over the bodies.
export function passOnChanges(body) {
    const rec = body._b2;
    if (body.friction !== rec.friction) {
        rec.friction = body.friction;
        for (const s of rec.shapes) B.b2Shape_SetFriction(s, body.friction);
    }
    if (body.frictionStatic !== rec.frictionStatic) {
        rec.frictionStatic = body.frictionStatic;
        const grip = gripOf(body);
        for (const s of rec.shapes) B.b2Shape_SetUserMaterial(s, grip);
    }
    if (body.restitution !== rec.restitution) {
        rec.restitution = body.restitution;
        for (const s of rec.shapes) B.b2Shape_SetRestitution(s, body.restitution);
    }
    const air = airOf(body);
    if (air !== rec.frictionAir) {
        rec.frictionAir = air;
        const damping = rec.isStatic ? 0 : dampingOf(air);
        B.b2Body_SetLinearDamping(rec.id, damping);
        B.b2Body_SetAngularDamping(rec.id, damping);
    }
    const filter = body.collisionFilter;
    if (filter.group !== rec.group || filter.category !== rec.category || filter.mask !== rec.mask) {
        rec.group = filter.group;
        rec.category = filter.category;
        rec.mask = filter.mask;
        setFilter(b2.filter, body);
        for (const s of rec.shapes) B.b2Shape_SetFilter(s, b2.filter);
    }
    if (!!body.isStatic !== rec.isStatic) passOnType(body);
    return !!body.isSensor !== rec.sensor;
}

// ---- What the game's Body functions change ---------------------------------------------------------
// Each runs after the model's own function (js/physics/model/body.js) has changed the game's body.

export function passOnTransform(body) {
    const rec = body._b2;
    if (!rec) return;
    rec.c = Math.cos(body.angle);
    rec.s = Math.sin(body.angle);
    B.b2Body_SetTransformXY(rec.id, body.position.x, body.position.y, rec.c, rec.s);
}

export function passOnVelocity(body) {
    const rec = body._b2;
    if (!rec || rec.isStatic) return;
    B.b2Body_SetLinearVelocityXY(rec.id, body.velocity.x * PER_SECOND, body.velocity.y * PER_SECOND);
}

export function passOnSpin(body) {
    const rec = body._b2;
    if (!rec || rec.isStatic) return;
    B.b2Body_SetAngularVelocity(rec.id, body.angularVelocity * PER_SECOND);
}

// A new surface speed (Body.setSurfaceSpeed): each shape's surface material gets it. Box2D reads it for each contact
// as the step begins, so the next step carries things at the new speed.
export function passOnSurfaceSpeed(body) {
    const rec = body._b2;
    if (!rec) return; // (realizeBody gives a body put in the world its speed: prepareShapeDef)
    const surface = surfaceOf(body);
    for (const s of rec.shapes) {
        const mat = B.b2Shape_GetSurfaceMaterial(s); // a copy: deleted below
        mat.tangentSpeed = surface;
        B.b2Shape_SetSurfaceMaterial(s, mat);
        mat.delete();
    }
}

// Fixed in place or loose (Matter's Body.setStatic)
export function passOnType(body) {
    const rec = body._b2;
    if (!rec) return;
    rec.isStatic = !!body.isStatic;
    keepImpact(); // (a new type ends its contacts)
    B.b2Body_SetType(rec.id, rec.isStatic ? B.b2BodyType.b2_staticBody : B.b2BodyType.b2_dynamicBody);
    if (rec.isStatic) return;
    passOnMass(body);
    const damping = dampingOf(airOf(body));
    B.b2Body_SetLinearDamping(rec.id, damping);
    B.b2Body_SetAngularDamping(rec.id, damping);
    rec.frictionAir = airOf(body);
    passOnVelocity(body);
    passOnSpin(body);
}

// A new density or mass: Box2D works mass and spin inertia out from the shapes again
export function passOnMass(body) {
    const rec = body._b2;
    if (!rec || rec.isStatic) return;
    for (const s of rec.shapes) B.b2Shape_SetDensity(s, densityOfPart(body, b2.shapePart[s.index1]), false);
    B.b2Body_UpdateMassFromShapes(rec.id);
}

// Matter's Body.setInertia. Box2D keeps the true spin inertia of the shape (Matter's is 4 times that), so
// only Infinity, a body that never turns, is passed on.
export function passOnInertia(body) {
    const rec = body._b2;
    if (!rec || rec.isStatic) return;
    B.b2Body_SetFixedRotation(rec.id, body.inertia === Infinity);
}

export function wake(body) {
    const rec = body._b2;
    if (rec && !rec.isStatic) B.b2Body_SetAwake(rec.id, true);
}
