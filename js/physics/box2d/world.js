// The Box2D world, and what the other box2d/ modules share about it. The game's bodies and joints stay
// Matter.js objects: Matter's Bodies and Body.create still build them, and they keep every field the game
// reads (position, vertices, parts, bounds, area, mass, customMeta, id). Box2D moves them: each body put
// into the world gets a Box2D body (body.js), each joint a Box2D joint (joints.js), and after every step
// the results are written back into the Matter objects (step.js). Matter's own solver never runs.
import { box2d as B } from './load.js';

// The time a step stands for, in seconds, and how many substeps Box2D splits it into
export const STEP_SECONDS = 1 / 60;
export const SUBSTEPS = 4;

// The game's units are Matter's: px per step for speed, rad per step for spin, mass·px/ms² for force.
// Box2D's are px/s, rad/s and mass·px/s².
export const PER_SECOND = 60;
export const FORCE_TO_BOX2D = 1e6; // 1 px/ms² is 10⁶ px/s²

export const b2 = {
    world: null,      // b2WorldId
    ground: null,     // a static body with no shapes at (0, 0): joints tied to a point in the world use it
    engine: null,     // the game's engine object: gravity is read from it
    gravityX: NaN,    // the gravity the Box2D world has: step.js passes the game's on when it differs
    gravityY: NaN,
    bodies: [],       // the game's bodies that have a Box2D body, in the order they came in
    listVersion: 0,   // changes whenever a body gets or loses its Box2D body (the particle liquid's shapes follow it)
    joints: [],       // the game's joints that have a Box2D joint
    shapeOwner: [],   // a shape's index1 → the game body it belongs to
    shapePart: [],    // a shape's index1 → the part of that body it was made from
    jointsWaiting: false, // a joint may be waiting for one of its bodies to come back
    bodyDef: null,    // definitions reused for every body and shape (filled in field by field)
    shapeDef: null,
    filter: null,     // a b2Filter of its own, reused to change a shape's filter
    scratch: 0,       // byte offset of the module's scratch block (results of the ...Into calls)
    states: null,     // a BodyStateBuffer: every body in bodies at its own slot, read in one call (step.js)
    stateSlots: 0,    // how many slots states has (it never shrinks: slots past the last body are empty)
    pages: -1,        // the heap's size when the views were made: a grown heap needs new ones
    f64: null,        // a Float64Array over the whole heap
    f32: null         // and a Float32Array
};

// About the bindings' objects (embind handles): a field of struct type (def.base, shapeDef.material,
// manifold.normal) reads as a reference into the struct, so changing it changes the struct, and it must
// never be deleted: that frees memory inside the struct and corrupts the heap. What a function or a method
// returns (b2DefaultShapeDef(), b2Contact_GetData(), manifold.GetPoint(i)) and what `new` makes are copies
// that belong to the caller, who deletes them.

// The heap as float64 or float32, current: wasm memory can grow (and its old views go empty) during any call
function refreshViews() {
    const pages = B.b2Heap_GetPageCount();
    if (pages !== b2.pages) {
        b2.pages = pages;
        B.b2Heap_RefreshViews();
        b2.f64 = new Float64Array(B.HEAPU8.buffer);
        b2.f32 = new Float32Array(B.HEAPU8.buffer);
    }
}

export function heap64() {
    refreshViews();
    return b2.f64;
}

export function heap32() {
    refreshViews();
    return b2.f32;
}

// How two things touching grip each other. Matter takes the lower friction of the two, so ice stays
// slippery against anything (Box2D's own mix, √(a·b), would make it grip 3 to 7 times better). Matter also
// holds still with the higher static friction of the two, which Box2D doesn't have. Where it mattered,
// tyres (1.6) and rubber (1.2) brought grip of their own: their static friction rides along as the shape's
// user material (body.js, in thousandths), and multiplies the lower friction, though never past the higher
// one or on something slippery. A car's tyres then hold the floor (0.5) at 0.8 and a drawn ramp (0.15) at
// 0.24, and ice stays at 0.02.
const SLIPPERY = 0.1;

function mixFriction(frictionA, gripA, frictionB, gripB) {
    const f = Math.min(frictionA, frictionB);
    if (f < SLIPPERY) return f;
    const grip = Number(gripA > gripB ? gripA : gripB) / 1000;
    return grip > 1 ? Math.min(f * grip, Math.max(frictionA, frictionB)) : f;
}

// Air friction f (Matter's share of speed lost per step) as Box2D's linear damping c (per second). Box2D
// multiplies speed by 1 / (1 + c·h) every substep of h seconds, so that over a step it keeps 1 - f.
export function dampingOf(frictionAir) {
    if (!(frictionAir > 0)) return 0;
    const keep = 1 - Math.min(frictionAir, 0.99);
    return (Math.pow(keep, -1 / SUBSTEPS) - 1) * SUBSTEPS * PER_SECOND;
}

// Room for this many bodies' states before the buffer has to grow (it grows by itself)
const STATE_SLOTS_AT_START = 2048;

// Creates the world, and what is reused for every body and shape (once). engine: the game's engine object;
// its gravity is read every step.
export function createWorld(engine) {
    b2.engine = engine;
    makeWorld();
    b2.bodyDef = B.b2DefaultBodyDef();
    b2.shapeDef = B.b2DefaultShapeDef();
    b2.filter = B.b2DefaultFilter();
    b2.scratch = B.b2Scratch_GetPointer();
    b2.states = new B.BodyStateBuffer(STATE_SLOTS_AT_START);
}

// A new, empty world in place of the old one, for a scene built from nothing (the world is cleared). Box2D
// is deterministic, but a world that has had other things in it hands out the ids of what left in another
// order and keeps its broadphase tree's shape, so the same scene would not move the same; built in a new
// world it moves to the last bit as on a fresh page. What was in the old world is forgotten, not taken out
// one by one: the caller has let go of every body and joint (compat.js: box2dCleared).
export function renewWorld() {
    B.b2DestroyWorld(b2.world);
    b2.shapeOwner.length = 0;
    b2.shapePart.length = 0;
    b2.states.Clear();
    b2.stateSlots = 0;
    makeWorld();
}

function makeWorld() {
    const def = B.b2DefaultWorldDef();
    // The game's gravity as it is now. step.js passes it on when the game's differs from the world's, so the
    // world's is noted here: a world made while gravity is off, then turned on before the next step, would
    // otherwise be compared against the old world's and never get it (a level opened after playing).
    const eg = b2.engine.gravity;
    b2.gravityX = eg.x * eg.scale * FORCE_TO_BOX2D;
    b2.gravityY = eg.y * eg.scale * FORCE_TO_BOX2D;
    const g = new B.b2Vec2(b2.gravityX, b2.gravityY);
    def.gravity = g;
    g.delete();
    // No sleeping, as under Matter: resting things that dozed off missed joints and things moving under them
    def.enableSleep = false;
    // Things can be drawn across each other, and the world has to push them apart once gravity is on. With
    // Box2D's own contact settings (30 Hz, damping ratio 10) two boxes drawn half over each other take 27
    // steps to come apart; at 60 Hz (the most Box2D takes with 4 substeps) and 5 they take 15, a pile of
    // circles drawn into one another 14 instead of 43, and a pool of 1,000 drops stays as still. Matter
    // snapped them apart within 5 steps. contactSpeed caps how fast an overlap is pushed out (px/s).
    def.contactHertz = 60;
    def.contactDampingRatio = 5;
    def.contactSpeed = 400;
    b2.world = B.b2CreateWorld(def);
    def.delete();
    B.b2World_EnableProfiling(b2.world, false);
    B.b2World_SetFrictionCallback(b2.world, mixFriction);

    const bd = B.b2DefaultBodyDef(); // its own: body.js keeps track of what b2.bodyDef holds
    bd.type = B.b2BodyType.b2_staticBody;
    b2.ground = B.b2CreateBody(b2.world, bd);
    bd.delete();
}
