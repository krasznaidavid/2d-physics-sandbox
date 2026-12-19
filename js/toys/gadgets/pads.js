// Spring pads and bumpers (docs/level-elements.md, section 1). Both throw what lands on them, from the impacts the
// physics reports (physics/contacts.js onImpact), after the step that made them (gadgetsAfterStep in ./index.js):
// - A spring pad points along its own up (the body's −y axis, turning with it). What lands on its face is thrown along
//   that up to a set height: its speed along the up becomes the speed that reaches that height against gravity and its
//   own air drag, and its speed across is kept, so a ball rolling over it goes up and on. Things heavier than HEAVY are
//   thrown lower (the same push), so a pad can't throw a building. A loose pad is pushed back as hard as it throws.
// - A bumper, a fixed post, sends what hits it away from its middle at its kick speed, or as fast as it came in if
//   that was faster.
// Each is a body whose customMeta.gadget is { kind: 'spring', height } or { kind: 'bumper', kick } (and size, when the
// Select tool scaled it). They keep no state of their own: Rewind, saves and Retry have nothing to put back. When one
// last threw is kept for its drawing only (thrownAt), never read by the simulation.
import { playFxNote, playSlideNote } from '../../audio/audio.js';
import { Body, engine, REALISTIC_GRAVITY_SCALE, REALISTIC_GRAVITY_Y, worldGadgets } from '../../core/engine.js';
import { state } from '../../core/state.js';
import { recordPoseSnapshot, wakeBody } from '../../physics/body-utils.js';
import { SUBSTEPS } from '../../physics/box2d/world.js';
import { createPrimitiveShape } from '../../physics/factories.js';

export const PAD_W = 64;
export const PAD_H = 18;
export const BUMPER_R = 20;
const STEP_MS = 1000 / 60;
const HEAVY = 40; // a mass past this is thrown lower (a 40 px block of stone is about 8, a car 30 to 60)
const KICK = 7; // px a step: a bumper's kick at strength 1

// The settings each kind's controls show (ui/gadget-panel.js), and what they are when nothing set them
export const PAD_SETTINGS = {
    spring: [{ field: 'height', label: 'Throws to', title: 'How high it throws what lands on it', min: 40, max: 800, step: 10, start: 250, show: v => `${Math.round(v)} px` }],
    bumper: [{ field: 'kick', label: 'Kick', title: 'How hard it sends things away', min: 0.5, max: 3, step: 0.1, start: 1, show: v => `${v.toFixed(1)}x` }]
};

// A spring pad at p, its up turned by angle from straight up; fixed unless told
export function makeSpringPad(p, angle, height, fixed = true) {
    const body = createPrimitiveShape('rectangle', p.x, p.y, PAD_W, PAD_H, '#22c55e', fixed);
    if (!body) return null;
    body.customMeta.gadget = { kind: 'spring', height };
    body.customMeta.acidProof = true;
    body.restitution = 0;
    if (angle) Body.rotate(body, angle);
    recordPoseSnapshot(body);
    return body;
}

// A bumper at p: always fixed
export function makeBumper(p, kick) {
    const body = createPrimitiveShape('circle', p.x, p.y, BUMPER_R * 2, BUMPER_R * 2, '#f472b6', true);
    if (!body) return null;
    body.customMeta.gadget = { kind: 'bumper', kick };
    body.customMeta.acidProof = true;
    body.restitution = 0;
    recordPoseSnapshot(body);
    return body;
}

// ---- Throwing --------------------------------------------------------------------------------------------
const hits = []; // [pad or bumper, the other thing, how fast they met] from the last step's impacts
export const thrownAt = new WeakMap(); // pad or bumper -> performance.now() when it last threw (drawing only)

// physics/contacts.js onImpact: notes the impacts with a pad or a bumper, for gadgetsAfterStep
export function noteHit(a, b, impact) {
    if (worldGadgets().size === 0) return;
    const ga = a.customMeta && a.customMeta.gadget;
    const gb = b.customMeta && b.customMeta.gadget;
    if (ga && THROWS[ga.kind]) hits.push(a, b, impact.approach);
    if (gb && THROWS[gb.kind]) hits.push(b, a, impact.approach);
}

// Gravity's pull now, px a step per step; normal gravity's when there is none (a pad throws as high as it would there)
function gravityPerStep() {
    const g = engine.gravity;
    const now = Math.hypot(g.x, g.y) * g.scale * STEP_MS * STEP_MS;
    return now > 0 ? now : REALISTIC_GRAVITY_Y * REALISTIC_GRAVITY_SCALE * STEP_MS * STEP_MS;
}

// How high a thing thrown up at v (px a step) rises against gravity g (px a step²), keeping keep of its speed each step,
// stepped as Box2D steps it: four substeps, each giving the speed gravity's quarter and the air its share, then moving
// by a quarter of the speed (physics/box2d/world.js dampingOf)
function riseOf(v, g, keep) {
    const keepSub = Math.pow(keep, 1 / SUBSTEPS);
    const gSub = g / SUBSTEPS;
    let y = 0;
    for (let n = 0; n < 4000; n++) {
        v = (v - gSub) * keepSub;
        if (v <= 0) return y;
        y += v / SUBSTEPS;
    }
    return y;
}

// The speed (px a step) that rises height px against gravity g (px a step²) losing air share of its speed each step
// (Matter's frictionAir), found by halving: the rise grows with the speed
export function launchSpeed(height, g, air) {
    const keep = 1 - Math.min(Math.max(air || 0, 0), 0.5);
    let lo = 0;
    let hi = Math.sqrt(2 * g * height) * 2 + 1;
    while (riseOf(hi, g, keep) < height && hi < 1e4) hi *= 2;
    for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        if (riseOf(mid, g, keep) < height) lo = mid;
        else hi = mid;
    }
    return hi;
}

function isFree(b) {
    const m = b.customMeta;
    return !b.isStatic && !(m && (m.consumed || m.isArenaBound));
}

// What a heavy thing gets of a throw
const share = mass => (mass > HEAVY ? Math.sqrt(HEAVY / mass) : 1);

function throwFromPad(pad, other) {
    const g = pad.customMeta.gadget;
    const ux = Math.sin(pad.angle);
    const uy = -Math.cos(pad.angle);
    // Only what lies on its face: its middle on the up side of the pad's own middle line
    if ((other.position.x - pad.position.x) * ux + (other.position.y - pad.position.y) * uy <= 0) return false;
    const v = other.velocity;
    const pv = pad.velocity;
    const along = (v.x - pv.x) * ux + (v.y - pv.y) * uy;
    const want = launchSpeed(g.height, gravityPerStep(), other.frictionAir) * share(other.mass || 1);
    if (along >= want) return false; // (already going away faster)
    const dv = want - along;
    Body.setVelocity(other, { x: v.x + ux * dv, y: v.y + uy * dv });
    wakeBody(other);
    if (!pad.isStatic && pad.mass > 0) {
        const k = (dv * (other.mass || 0)) / pad.mass;
        Body.setVelocity(pad, { x: pv.x - ux * k, y: pv.y - uy * k });
        wakeBody(pad);
    }
    return true;
}

function throwFromBumper(bumper, other, approach) {
    const g = bumper.customMeta.gadget;
    let nx = other.position.x - bumper.position.x;
    let ny = other.position.y - bumper.position.y;
    const d = Math.hypot(nx, ny);
    if (d === 0) return false;
    nx /= d;
    ny /= d;
    const v = other.velocity;
    const vn = v.x * nx + v.y * ny;
    const out = Math.max(KICK * g.kick * share(other.mass || 1), approach || 0);
    if (vn >= out) return false;
    Body.setVelocity(other, { x: v.x + nx * (out - vn), y: v.y + ny * (out - vn) });
    wakeBody(other);
    return true;
}

const THROWS = { spring: throwFromPad, bumper: throwFromBumper };

// After each step (gadgetsAfterStep): throws what hit a pad or a bumper in it, in the order the physics reported them
export function throwHits() {
    if (hits.length === 0) return;
    let pads = 0;
    let bumpers = 0;
    for (let i = 0; i < hits.length; i += 3) {
        const from = hits[i];
        const other = hits[i + 1];
        if (!from.customMeta.gadget || from.customMeta.consumed || !isFree(other)) continue;
        const kind = from.customMeta.gadget.kind;
        if (!THROWS[kind](from, other, hits[i + 2])) continue;
        thrownAt.set(from, performance.now());
        if (kind === 'spring') pads++;
        else bumpers++;
    }
    hits.length = 0;
    if (!state.gravityEnabled) return;
    if (pads > 0) playSlideNote('C4', 0.35, 0.22, 2.2); // (a boing: the note slides up)
    if (bumpers > 0) playFxNote('E6', 0.4, 60);
}

// The impacts of a step not stepped through (Rewind, a cleared world): none carry over
export function forgetHits() {
    hits.length = 0;
}
