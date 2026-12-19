// What touches what, from Box2D's events: a contact goes on the list when two shapes begin to touch and
// comes off when they stop (or when either body leaves the world), and a sensor overlap the same way. The
// game reads them through js/physics/contacts.js, as under Matter.
import { box2d as B } from './load.js';
import { b2, heap32 } from './world.js';

// A contact's index1 → { gen, id, a, b, recA, recB, partA, partB }: the contact (its generation tells a
// reused index apart), the game's two bodies, their Box2D records when it began (a body that left the
// world since has a new one, or none), and the parts of them that touch
const touching = new Map();
// A sensor shape's index1 · 2²¹ + the other shape's index1 → { key, a, b, recA, recB }, a being the sensor
const sensing = new Map();
const SHAPE_KEY = 2 ** 21;

const begun = []; // the contacts that began in the last step
const impactFns = [];

// The record handed to eachContact's fn, reused for every contact. depth and point are read from Box2D
// only when the fn asks for them.
const contact = {
    sensor: false,
    entry: null,
    fetched: false,
    depthNow: 0,
    pointNow: { x: 0, y: 0 },
    hasPoint: false,
    get depth() {
        if (!this.fetched) fetchContact(this);
        return this.depthNow;
    },
    get point() {
        if (!this.fetched) fetchContact(this);
        return this.hasPoint ? this.pointNow : null;
    }
};

// ---- Box2D's structs read where they lie ------------------------------------------------------------
// The contact data and the events are read from the WebAssembly heap in place, after the one call that hands them
// over, instead of field by field through the bindings: each field read that way is a call, and each point or event
// a copy made and freed (a manifold took 1.9 µs that way on the PC, 0.5 µs now, nearly all of it the one call).
// The numbers are the same: Box2D's own float32 and ints. The layouts are those of the shipped file
// (vendor/box2d3-wasm, 7.0.1), in 4-byte words, checked against the bindings' own fields by js/dev/steplab.js
// contactReads(); a new file must be checked again.
// - b2ContactData: the contact's id (3 words), the shapes' ids (2 and 2), then its manifold: the normal (2), the
//   rolling impulse (1), two points of 11 words (anchorA (2), anchorB (2), separation, ...), the point count.
// - b2ContactEvents: where the begin, end and hit events are, then how many of each. A begin or end event is
//   7 words: shape A's id (index1, then world and generation in one word), shape B's, the contact's id (index1,
//   world and padding, generation).
const MANIFOLD = 7, POINT_AT = 3, POINT_SIZE = 11, SEPARATION = 4, POINT_COUNT = 25;
const EVENT_SIZE = 7, SHAPE_B = 2, CONTACT = 4;
let heapF32 = null, heapI32 = null, heapU16 = null, heapI16 = null;
// Current views of the heap. Any call into Box2D can grow it, which empties the old views.
function views() {
    if (heapF32 === null || heapF32.length === 0) {
        heapF32 = heap32();
        heapI32 = new Int32Array(heapF32.buffer);
        heapU16 = new Uint16Array(heapF32.buffer);
        heapI16 = new Int16Array(heapF32.buffer);
    }
}

// A contact's id as the bindings give it, from an event at word k
function contactIdAt(k) {
    const c = k + CONTACT;
    return { index1: heapI32[c], world0: heapU16[(c + 1) * 2], padding: heapI16[(c + 1) * 2 + 1], generation: heapI32[c + 2] >>> 0 };
}

// Reads the touching points of contact entry e: into out.depthNow (the deepest overlap, px) and
// out.pointNow (the first point), and the normal from a to b into normalNow. The point is a new object each
// time, as the game may keep it past the call (materials.js keeps where glass was hit, and breaks it there
// after the step): one object for every contact, it took the point of whatever was read after.
const normalNow = { x: 0, y: 0 };
function readManifold(e, out) {
    out.fetched = true;
    out.depthNow = 0;
    out.hasPoint = false;
    normalNow.x = 0;
    normalNow.y = 0;
    if (!e.id || !B.b2Contact_IsValid(e.id)) return;
    const data = B.b2Contact_GetData(e.id); // a copy: deleted below
    views();
    const m = (data.$$.ptr >> 2) + MANIFOLD;
    normalNow.x = heapF32[m];
    normalNow.y = heapF32[m + 1];
    const count = heapI32[m + POINT_COUNT];
    for (let i = 0; i < count; i++) {
        const p = m + POINT_AT + i * POINT_SIZE;
        const separation = heapF32[p + SEPARATION];
        if (-separation > out.depthNow) out.depthNow = -separation;
        if (i === 0) {
            out.pointNow = { x: e.a.position.x + heapF32[p], y: e.a.position.y + heapF32[p + 1] };
            out.hasPoint = true;
        }
    }
    data.delete();
}

// Every touching point (up to two) of the contact eachBox2DContact's fn was just handed, into out as
// [x0, y0, x1, y1]; returns how many. For electricity (physics/electricity.js), where a bar lying across both
// ends of a battery touches it at two points in one contact. A call into Box2D: read it only where it matters.
export function contactPointsOf(c, out) {
    const e = c.entry;
    if (c.sensor || !e || !e.id || !B.b2Contact_IsValid(e.id)) return 0;
    const data = B.b2Contact_GetData(e.id); // a copy: deleted below
    views();
    const m = (data.$$.ptr >> 2) + MANIFOLD;
    const count = Math.min(2, heapI32[m + POINT_COUNT]);
    for (let i = 0; i < count; i++) {
        const p = m + POINT_AT + i * POINT_SIZE;
        out[i * 2] = e.a.position.x + heapF32[p];
        out[i * 2 + 1] = e.a.position.y + heapF32[p + 1];
    }
    data.delete();
    return count;
}

// fn(other) for each thing touching body now (a whole body), until fn returns true; returns whether one did. Box2D's own
// list for the one body (its touching contacts only): about 5 µs on the PC, so for a few bodies, where a walk over every
// contact would cost more (electricity.js: does a battery touch anything that conducts?)
export function someTouching(body, fn) {
    const rec = body._b2;
    if (!rec || !rec.id) return false;
    const cap = B.b2Body_GetContactCapacity(rec.id);
    if (cap === 0) return false;
    const list = B.b2Body_GetContactData(rec.id, cap); // (copies: deleted below)
    let hit = false;
    for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!hit) {
            const a = b2.shapeOwner[d.shapeIdA.index1];
            const z = b2.shapeOwner[d.shapeIdB.index1];
            const other = a === body ? z : a;
            if (other && other !== body && fn(other)) hit = true;
        }
        d.delete();
    }
    return hit;
}

// How hard things pressed on body in the last step: Box2D's totalNormalImpulse at every point where something touches it,
// added up (mass x px a second; drops are not in it). The total is what the contact gave over the whole step, all four
// substeps: a resting stack reads its weight exactly and steadily (js/dev/gadgetlab.js plates()); normalImpulse is the
// last substep's alone (a quarter of it). A pressure plate's load (docs/level-elements.md): a few bodies, read through
// the bindings.
export function pushOnBody(body) {
    const rec = body._b2;
    if (!rec || !rec.id) return 0;
    const cap = B.b2Body_GetContactCapacity(rec.id);
    if (cap === 0) return 0;
    const list = B.b2Body_GetContactData(rec.id, cap); // (copies: deleted below)
    let sum = 0;
    for (let i = 0; i < list.length; i++) {
        const d = list[i];
        const m = d.manifold; // (a reference into d: never deleted)
        for (let q = 0; q < m.pointCount; q++) {
            const p = m.GetPoint(q); // (a copy)
            sum += p.totalNormalImpulse;
            p.delete();
        }
        d.delete();
    }
    return sum;
}

// For the check in js/dev/steplab.js: what the game reads of contact entry e
export function manifoldOf(e) {
    const out = { fetched: false, depthNow: 0, pointNow: null, hasPoint: false };
    readManifold(e, out);
    return { depth: out.depthNow, point: out.hasPoint ? out.pointNow : null, normal: { x: normalNow.x, y: normalNow.y } };
}

function fetchContact(c) {
    if (c.sensor) {
        c.fetched = true;
        c.depthNow = 0;
        c.hasPoint = false;
        return;
    }
    readManifold(c.entry, c);
}

function stillHere(e) {
    return e.a._b2 === e.recA && e.b._b2 === e.recB;
}

// fn(a, b, contact) for each two things touching after the last step, then each overlap with a sensor.
// (Over the maps' values: a loop over their entries makes a [key, value] pair for each, thousands a pass
// in a pool, every few steps.)
export function eachBox2DContact(fn) {
    for (const e of touching.values()) {
        if (!stillHere(e)) {
            touching.delete(e.id.index1);
            continue;
        }
        contact.sensor = false;
        contact.entry = e;
        contact.fetched = false;
        fn(e.a, e.b, contact);
    }
    for (const e of sensing.values()) {
        if (!stillHere(e)) {
            sensing.delete(e.key);
            continue;
        }
        contact.sensor = true;
        contact.entry = e;
        contact.fetched = false;
        fn(e.a, e.b, contact);
    }
    contact.entry = null;
}

// fn(a, b, impact) each time two things begin to touch (see js/physics/contacts.js for impact's fields)
export function onBox2DImpact(fn) {
    impactFns.push(fn);
}

// After each step: the contacts and sensor overlaps that began and ended, then the impacts
export function readContactEvents() {
    const ev = B.b2World_GetContactEvents(b2.world); // a copy of the counts and where the events are: deleted below
    views();
    const h = ev.$$.ptr >> 2;
    const begins = heapI32[h] >> 2, ends = heapI32[h + 1] >> 2;
    const beginCount = heapI32[h + 3], endCount = heapI32[h + 4];
    ev.delete();
    for (let i = 0, k = ends; i < endCount; i++, k += EVENT_SIZE) {
        const index1 = heapI32[k + CONTACT];
        const e = touching.get(index1);
        if (e && e.gen === heapI32[k + CONTACT + 2] >>> 0) touching.delete(index1);
    }
    begun.length = 0;
    for (let i = 0, k = begins; i < beginCount; i++, k += EVENT_SIZE) {
        const shapeA = heapI32[k], shapeB = heapI32[k + SHAPE_B];
        const a = b2.shapeOwner[shapeA], b = b2.shapeOwner[shapeB];
        if (!a || !b) continue;
        const id = contactIdAt(k);
        const e = {
            gen: id.generation, id, a, b, recA: a._b2, recB: b._b2,
            partA: b2.shapePart[shapeA], partB: b2.shapePart[shapeB]
        };
        touching.set(id.index1, e);
        begun.push(e);
    }

    const sv = B.b2World_GetSensorEvents(b2.world);
    for (let i = 0; i < sv.endCount; i++) {
        const event = sv.GetEndEvent(i);
        sensing.delete(event.sensorShapeId.index1 * SHAPE_KEY + event.visitorShapeId.index1);
    }
    for (let i = 0; i < sv.beginCount; i++) {
        const event = sv.GetBeginEvent(i);
        const a = b2.shapeOwner[event.sensorShapeId.index1], b = b2.shapeOwner[event.visitorShapeId.index1];
        if (!a || !b) continue;
        const key = event.sensorShapeId.index1 * SHAPE_KEY + event.visitorShapeId.index1;
        sensing.set(key, { key, a, b, recA: a._b2, recB: b._b2 });
    }
    sv.delete();

    if (impactFns.length > 0 && begun.length > 0) fireImpacts();
}

// Everything goes (the world was cleared)
export function forgetContacts() {
    keepImpact(); // (cleared by an impact fn: the hit it was handed keeps its manifold)
    touching.clear();
    sensing.clear();
    begun.length = 0;
}

// ---- Impacts --------------------------------------------------------------------------------------
// The record handed to the impact fns, reused for every hit. Its point and approach come from the contact's
// manifold, a few calls into Box2D, so they are read when first asked for: most hits never need them (drops
// landing on drops). They read as they would have when the hit was handed out: should a fn take a body out
// of the world first, which ends its contacts, the manifold is read just before (keepImpact).
const probe = { fetched: false, depthNow: 0, pointNow: { x: 0, y: 0 }, hasPoint: false };
const impact = {
    speed: 0,
    mass: 0,
    speedA: 0,
    speedB: 0,
    entry: null, // the contact being handed out, until its manifold is read
    dvx: 0, // a's speed less b's, going into the step
    dvy: 0,
    approachNow: 0,
    get point() {
        if (this.entry) fetchImpact();
        return probe.hasPoint ? probe.pointNow : null;
    },
    get approach() {
        if (this.entry) fetchImpact();
        return this.approachNow;
    }
};

function fetchImpact() {
    readManifold(impact.entry, probe);
    impact.entry = null;
    impact.approachNow = Math.abs(impact.dvx * normalNow.x + impact.dvy * normalNow.y);
}

// Before a body leaves the world or changes type, or the world is cleared, while a hit is being handed out:
// the hit keeps its manifold (box2d/body.js)
export function keepImpact() {
    if (impact.entry) fetchImpact();
}

// The speeds are the ones the bodies had going into the step. Speed and mass are those of the part that
// hit, as under Matter, where a part of a body made of several never has a speed of its own.
function fireImpacts() {
    for (let i = 0; i < begun.length; i++) {
        const e = begun[i];
        const a = e.a, b = e.b, pa = e.partA, pb = e.partB;
        const vax = e.recA.vx0, vay = e.recA.vy0, vbx = e.recB.vx0, vby = e.recB.vy0;
        const pax = pa === a ? vax : pa.velocity.x, pay = pa === a ? vay : pa.velocity.y;
        const pbx = pb === b ? vbx : pb.velocity.x, pby = pb === b ? vby : pb.velocity.y;
        impact.entry = e;
        impact.dvx = vax - vbx;
        impact.dvy = vay - vby;
        impact.speed = Math.hypot(pax - pbx, pay - pby);
        impact.mass = pa.isStatic ? pb.mass : (pb.isStatic ? pa.mass : Math.min(pa.mass, pb.mass));
        impact.speedA = Math.hypot(vax, vay);
        impact.speedB = Math.hypot(vbx, vby);
        for (let k = 0; k < impactFns.length; k++) impactFns[k](a, b, impact);
    }
    impact.entry = null;
    begun.length = 0;
}
