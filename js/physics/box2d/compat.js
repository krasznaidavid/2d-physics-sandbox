// What js/core/engine.js hands the game, under the names Matter.js gave them (the game was first built on
// it). The game's own model (js/physics/model/) builds the bodies and joints and keeps the list of what is
// in the world, the way Matter 0.19 did, to the last bit; what moves them is Box2D:
// - Engine.update steps the Box2D world (step.js)
// - each Body function that moves a body or changes what it is made of runs the model's own and then passes
//   the change on to the body's Box2D body (body.js)
// - box2dAdded, box2dRemoved and box2dCleared, called by worldAdd, worldRemove and worldClear, give what
//   comes into the world a Box2D body or joint and take it away from what leaves
// A drop (a particle's handle, drops/particles.js) is no Box2D body and has no corners: a move or a new speed goes
// to the liquid solver; turning one only moves it round the point turned about (a drop is round, its angle stays 0);
// a scale only moves it; and what would make it fixed or give it a shape (setStatic, setVertices, setParts,
// setCentre) leaves it as it is. So a save of the old game's drops (Box2D circles, turned as they rolled), a Select
// turn or scale of a group with drops in it, and the rest, can hand a drop to any of these.
import {
    destroyBody, passOnInertia, passOnMass, passOnSpin, passOnSurfaceSpeed, passOnTransform, passOnType, passOnVelocity, rebuildBody,
    realizeBody
} from './body.js';
import { forgetContacts } from './contacts.js';
import { destroyJoint, realizeJoint } from './joints.js';
import { stepWorld } from './step.js';
import { particleMoved } from '../drops/particles.js';
import { b2, createWorld, renewWorld } from './world.js';
import { Bodies } from '../model/bodies.js';
import { Body as ModelBody } from '../model/body.js';
import { Constraint } from '../model/constraint.js';
import { Vector } from '../model/vector.js';
import { Composite } from '../model/world.js';

const Body = Object.create(ModelBody);
// The model's Body.nextGroup counts on its own object: the game's reads and writes go there
Object.defineProperty(Body, '_nextNonCollidingGroupId', {
    get: () => ModelBody._nextNonCollidingGroupId,
    set: id => { ModelBody._nextNonCollidingGroupId = id; }
});
Object.assign(Body, {
    setPosition(body, position, updateVelocity) {
        ModelBody.setPosition(body, position, updateVelocity);
        if (body.isParticle) return particleMoved(body);
        passOnTransform(body);
        if (updateVelocity) passOnVelocity(body);
    },
    setAngle(body, angle, updateVelocity) {
        if (body.isParticle) return;
        ModelBody.setAngle(body, angle, updateVelocity);
        passOnTransform(body);
        if (updateVelocity) passOnSpin(body);
    },
    translate(body, translation, updateVelocity) {
        ModelBody.translate(body, translation, updateVelocity);
        if (body.isParticle) return particleMoved(body);
        passOnTransform(body);
        if (updateVelocity) passOnVelocity(body);
    },
    rotate(body, rotation, point, updateVelocity) {
        if (body.isParticle) {
            if (!point) return;
            const c = Math.cos(rotation), s = Math.sin(rotation);
            const dx = body.position.x - point.x, dy = body.position.y - point.y;
            return Body.setPosition(body, { x: point.x + (dx * c - dy * s), y: point.y + (dx * s + dy * c) }, updateVelocity);
        }
        ModelBody.rotate(body, rotation, point, updateVelocity);
        passOnTransform(body);
        if (updateVelocity) {
            passOnVelocity(body);
            passOnSpin(body);
        }
    },
    setVelocity(body, velocity) {
        ModelBody.setVelocity(body, velocity);
        if (body.isParticle) return particleMoved(body);
        passOnVelocity(body);
    },
    setSpeed(body, speed) {
        ModelBody.setSpeed(body, speed);
        if (body.isParticle) return particleMoved(body);
        passOnVelocity(body);
    },
    // How fast body's surface runs round its outline, px a step, clockwise on screen (a flat belt's top carries things
    // right, its underside left: a conveyor, docs/level-elements.md); 0 for none. Not Matter's: the game's own, kept on
    // the body as surfaceSpeed.
    setSurfaceSpeed(body, speed) {
        body.surfaceSpeed = speed || 0;
        passOnSurfaceSpeed(body);
    },
    setAngularVelocity(body, velocity) {
        if (body.isParticle) return;
        ModelBody.setAngularVelocity(body, velocity);
        passOnSpin(body);
    },
    setAngularSpeed(body, speed) {
        if (body.isParticle) return;
        ModelBody.setAngularSpeed(body, speed);
        passOnSpin(body);
    },
    setStatic(body, isStatic) {
        if (body.isParticle) return;
        ModelBody.setStatic(body, isStatic);
        passOnType(body);
    },
    setDensity(body, density) {
        ModelBody.setDensity(body, density);
        passOnMass(body);
    },
    setMass(body, mass) {
        ModelBody.setMass(body, mass);
        passOnMass(body);
    },
    setInertia(body, inertia) {
        ModelBody.setInertia(body, inertia);
        passOnInertia(body);
    },
    scale(body, scaleX, scaleY, point) {
        if (body.isParticle) {
            if (!point) return;
            const p = { x: point.x + (body.position.x - point.x) * scaleX, y: point.y + (body.position.y - point.y) * scaleY };
            return Body.setPosition(body, p);
        }
        ModelBody.scale(body, scaleX, scaleY, point);
        rebuildBody(body);
    },
    setVertices(body, vertices) {
        if (body.isParticle) return;
        ModelBody.setVertices(body, vertices);
        rebuildBody(body);
    },
    setParts(body, parts, autoHull) {
        if (body.isParticle) return;
        ModelBody.setParts(body, parts, autoHull);
        rebuildBody(body);
    },
    setCentre(body, centre, relative) {
        if (body.isParticle) return;
        ModelBody.setCentre(body, centre, relative);
        rebuildBody(body);
    }
});

// A plain object, so the speed bench (js/dev/bench.js) can wrap Engine.update
const Engine = {
    update(engine, delta = 1000 / 60) {
        stepWorld(engine, delta, () => Composite.allConstraints(engine.world));
        return engine;
    }
};

export const compat = { Engine, Bodies, Body, Composite, Constraint, Vector };

// Creates the Box2D world for the game's engine object (once)
export function startBox2D(engine) {
    createWorld(engine);
}

// things: what worldAdd/worldRemove were given: a body, a joint, a composite, or a list of them, mixed
function sortOut(things, bodies, joints) {
    if (Array.isArray(things)) {
        for (const thing of things) sortOut(thing, bodies, joints);
    } else if (things.type === 'body') {
        bodies.push(things);
    } else if (things.type === 'constraint') {
        joints.push(things);
    } else if (things.type === 'composite') {
        bodies.push(...Composite.allBodies(things));
        joints.push(...Composite.allConstraints(things));
    }
}

export function box2dAdded(things) {
    const bodies = [], joints = [];
    sortOut(things, bodies, joints);
    for (const body of bodies) realizeBody(body);
    for (const joint of joints) realizeJoint(joint);
}

export function box2dRemoved(things) {
    const bodies = [], joints = [];
    sortOut(things, bodies, joints);
    for (const joint of joints) destroyJoint(joint);
    for (const body of bodies) destroyBody(body);
}

// Everything left the world: the game's bodies and joints let go of their Box2D ones, and a new world takes
// the place of the old (world.js: renewWorld), so a scene built after this moves as on a fresh page.
// Rewind and Undo never clear the world: they take bodies out and put them back.
export function box2dCleared() {
    for (const c of b2.joints) c._b2 = null;
    for (const body of b2.bodies) body._b2 = null;
    b2.joints.length = 0;
    b2.bodies.length = 0;
    forgetContacts();
    b2.jointsWaiting = false;
    renewWorld();
}
