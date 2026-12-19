// Pulleys in the world (docs/pulleys.md, section 3): the wheel bodies, the rope as one of the game's joints, and the
// step that hands the world's ropes to the solver (physics/pulleys.js).
//
// A rope is a joint (physics/model/constraint.js) with customMeta.jointType 'pulley': bodyA/pointA and bodyB/pointB
// are its two ties (a point on a body, an offset from its middle turned with it, or a point in the world), length its
// length (always given), via its wheels in order and sides the side it passes each on (physics/joint-bodies.js). It
// has no Box2D joint (box2d/joints.js realizeJoint passes it by) and touches nothing. A metal one, a cable, conducts
// between its ties (physics/rope-cable.js, physics/electricity.js); plain and wooden ones don't.
//
// The solver's own form of a rope (pulleys.js makeRope's: ties in their bodies' own frames) is kept on the joint as
// c._rope, a scratch made again from the joint's fields whenever they change: a tie is taken into its body's frame
// (with the cosine and sine Box2D holds for the body, body._b2.c and .s) when its point is new or was changed by
// someone else (Select, a scale, acid wearing the body), and otherwise kept, so a tie doesn't creep as it is turned
// back and forth. After each step turnRopeEnds turns pointA and pointB with their bodies, as box2d/joints.js
// turnJointEnds does for the other joints. A rope waits while one of its bodies is out of the world.
//
// A wheel is a round body of its own (customMeta.pulleyWheel) with no material: fixed, or pinned by its middle to a
// loose body, and then not colliding with it. A wheel on a loose body passes its pull to that body at the pin, found
// from the pin itself (any stiff joint of no length between the wheel and another body), again whenever something
// comes into or leaves the world (worldVersion).
//
// Everything that moves things uses only + − × / and Math.sqrt (pulleys.js); drawing may use the rest.
//
// What snaps a rope (stage 3): the laser's beam where it crosses the rope's path (ropeCrossingOf), a blast that
// reaches it (ropeNearestOf, physics/blast.js), and, on a Breakable rope (customMeta.breakLoad), its own pull past
// that load (stepWorldPulleys). Each takes the rope out of the world and notes it here (noteSnapped), so its two ends
// are drawn falling away (render/pulleys.js), the same whatever snapped it.
import { Composite, Constraint, REALISTIC_GRAVITY_SCALE, REALISTIC_GRAVITY_Y, engine, world, worldRemove, worldVersion } from '../core/engine.js';
import { state } from '../core/state.js';
import { wakeBody } from './body-utils.js';
import { createPrimitiveShape } from './factories.js';
import { isPulley } from './joint-bodies.js';
import { PASSES, ropeCrossing, ropeNearest, ropePath, ropeShapeOf, stepPulleys } from './pulleys.js';
import { linkCollisionGroups } from './queries.js';

export const WHEEL_R = 16; // px: a wheel's radius by default...
export const WHEEL_R_MIN = 10; // ...and the least and most it may be
export const WHEEL_R_MAX = 40;
const WHEEL_COLOR = '#94a3b8';
const PIN_LENGTH = 0.5; // px: a stiff joint shorter than this is a pin (as box2d/joints.js has it)
const STEP_MS2 = (1000 / 60) ** 2;

// Breakable (stage 3): a rope's load is the weight it holds still under the game's gravity, so a load of 20 holds a
// weight of 20 hanging and snaps under 21; its pull is the solver's (rope.lambda, an impulse a step) over LOAD_UNIT.
// What other pulls come to (a snatch, a load wedged on its wheel) is measured in docs/pulleys.md, "Stage 3 results".
export const LOAD_UNIT = REALISTIC_GRAVITY_Y * REALISTIC_GRAVITY_SCALE * STEP_MS2; // the pull of a weight of 1
export const BREAK_LOAD = 20; // a Breakable rope's load by default...
export const BREAK_LOAD_MIN = 1; // ...and the least and most it may be set to
export const BREAK_LOAD_MAX = 200;

// The solver's passes a step (the lab may change it to compare)
export const pulleySettings = { passes: PASSES };

// ---- Making them -----------------------------------------------------------------------------------------------

// A wheel of radius r (WHEEL_R_MIN to WHEEL_R_MAX) at (x, y): fixed, or, given a loose body `on`, pinned by its middle to
// it and kept from colliding with it. Returns { wheel, pin } (pin null for a fixed wheel), not yet in the world: put
// in the wheel first, then the pin.
export function makeWheel(x, y, r = WHEEL_R, on = null) {
    const radius = Math.min(WHEEL_R_MAX, Math.max(WHEEL_R_MIN, r));
    const loose = !!on && !on.isStatic;
    const wheel = createPrimitiveShape('circle', x, y, 2 * radius, 2 * radius, WHEEL_COLOR, !loose);
    wheel.customMeta.pulleyWheel = true;
    if (!loose) return { wheel, pin: null };
    linkCollisionGroups(wheel, on);
    return { wheel, pin: makeWheelPin(wheel, on, x, y) };
}

// The pin that holds a wheel with its middle at (x, y) on the loose body `on` (not yet in the world)
export function makeWheelPin(wheel, on, x, y) {
    return Constraint.create({
        bodyA: wheel, pointA: { x: 0, y: 0 }, bodyB: on, pointB: { x: x - on.position.x, y: y - on.position.y },
        length: 0, stiffness: 1, customMeta: { jointType: 'pin', hidden: true, wheelPin: true }
    });
}

// The pin a wheel rides on, if it is in the world (null: a fixed wheel, or a loose one nothing holds)
export function wheelPinOf(wheel) {
    return Composite.allConstraints(world).find(c => c.bodyA === wheel && !!c.customMeta && !!c.customMeta.wheelPin) || null;
}

export const isWheel = b => !!b && !!b.customMeta && !!b.customMeta.pulleyWheel;

// A rope from tie a over wheels, in order, to tie b. a, b: { body, x, y }, a point in the world (body null: a fixed tie
// there); wheels: [{ body, side }] (side +1: the rope goes round it clockwise on the screen, over the top moving from a
// to b; -1 the other way); length: left out, the length of its path now (its wheels must then be in the world).
// Returns the joint, not yet in the world.
export function makePulley(a, wheels, b, length = undefined) {
    const end = t => (t.body ? { x: t.x - t.body.position.x, y: t.y - t.body.position.y } : { x: t.x, y: t.y });
    const c = Constraint.create({
        bodyA: a.body || undefined, pointA: end(a), bodyB: b.body || undefined, pointB: end(b),
        length: 0, stiffness: 1, damping: 0, customMeta: { jointType: 'pulley' },
        via: wheels.map(w => w.body), sides: wheels.map(w => (w.side < 0 ? -1 : 1))
    });
    if (length === undefined) {
        const path = pulleyPath(c);
        if (!path) throw new Error('makePulley: a wheel of the rope is not in the world');
        length = path.length;
    }
    c.length = length;
    return c;
}

// ---- The world's ropes -----------------------------------------------------------------------------------------

let seenVersion = -1;
let ropes = []; // the pulleys in the world, in its order
const pinnedTo = new Map(); // wheel -> the body it is pinned to
const ropeOver = new Map(); // wheel -> [the first rope over it, its place among the rope's wheels]

function refresh() {
    if (seenVersion === worldVersion()) return;
    seenVersion = worldVersion();
    const all = Composite.allConstraints(world);
    ropes = all.filter(isPulley);
    pinnedTo.clear();
    ropeOver.clear();
    if (ropes.length === 0) return;
    for (const c of ropes) c.via.forEach((w, i) => { if (!ropeOver.has(w)) ropeOver.set(w, [c, i]); });
    for (const c of all) {
        if (!c.bodyA || !c.bodyB || isPulley(c) || !(c.length < PIN_LENGTH) || !(c.stiffness >= 0.5)) continue;
        if (ropeOver.has(c.bodyA) && !pinnedTo.has(c.bodyA)) pinnedTo.set(c.bodyA, c.bodyB);
        if (ropeOver.has(c.bodyB) && !pinnedTo.has(c.bodyB)) pinnedTo.set(c.bodyB, c.bodyA);
    }
}

// The pulley ropes in the world, in its order (the same array until something comes or goes: don't change it)
export function pulleysInWorld() {
    refresh();
    return ropes;
}

function newTie() {
    return { body: null, x: 0, y: 0, lx: 0, ly: 0, seen: null, wx: 0, wy: 0 };
}

// The tie at one end, as the joint has it now: false while its body is out of the world
function syncTie(tie, body, point) {
    if (!body) {
        tie.body = null;
        tie.seen = null;
        tie.x = point.x;
        tie.y = point.y;
        return true;
    }
    const rec = body._b2;
    if (!rec) return false;
    if (tie.body !== body || tie.seen !== point || tie.wx !== point.x || tie.wy !== point.y) {
        // A new point, or one changed since it was last turned: into the body's own frame
        tie.body = body;
        tie.lx = point.x * rec.c + point.y * rec.s;
        tie.ly = -point.x * rec.s + point.y * rec.c;
        tie.seen = point;
        tie.wx = point.x;
        tie.wy = point.y;
    }
    return true;
}

// Joint c as the solver's rope (c._rope, brought up to date), or null while one of its bodies is out of the world
function ropeOf(c) {
    let r = c._rope;
    if (!r) r = c._rope = { a: newTie(), b: newTie(), wheels: [], length: 0, C: 0, lambda: 0, active: 0 };
    if (!syncTie(r.a, c.bodyA, c.pointA) || !syncTie(r.b, c.bodyB, c.pointB)) return null;
    const via = c.via;
    const ws = r.wheels;
    while (ws.length < via.length) ws.push({ body: null, side: 1, on: null });
    ws.length = via.length;
    for (let i = 0; i < via.length; i++) {
        const body = via[i];
        if (!body._b2) return null;
        const w = ws[i];
        w.body = body;
        w.side = c.sides[i] < 0 ? -1 : 1;
        w.on = pinnedTo.get(body) || null;
    }
    r.length = c.length;
    const load = c.customMeta.breakLoad;
    r.limit = typeof load === 'number' && load > 0 ? load * LOAD_UNIT : 0;
    r.joint = c;
    return r;
}

const live = [];
const gStep = { x: 0, y: 0 };

// One step of every rope in the world, in its order: the last thing before Box2D's step (loop.js physicsStep), since
// the pull counts what the step will add (gravity, and the forces already given)
export function stepWorldPulleys() {
    const list = pulleysInWorld();
    if (list.length === 0) return;
    live.length = 0;
    for (let i = 0; i < list.length; i++) {
        const r = ropeOf(list[i]);
        if (r) live.push(r);
    }
    if (live.length === 0) return;
    const g = engine.gravity;
    gStep.x = g.x * g.scale * STEP_MS2;
    gStep.y = g.y * g.scale * STEP_MS2;
    const snapped = stepPulleys(live, gStep, pulleySettings.passes);
    if (snapped.length === 0) return;
    // Breakable ropes that pulled past their load this step snap (as mechanisms.js breaks a stretched rod): they
    // gave nothing this step
    const gone = snapped.map(r => r.joint);
    for (const c of gone) noteSnapped(c, midStrand(c));
    worldRemove(gone);
    for (const c of gone) wakeRope(c);
}

// Wakes what rope c holds
export function wakeRope(c) {
    wakeBody(c.bodyA);
    wakeBody(c.bodyB);
    c.via.forEach(wakeBody);
}

// ---- Snapping ----------------------------------------------------------------------------------------------------
// The ropes snapped lately, for drawing their ends falling away (render/pulleys.js fades them out): drawing only, never
// read by what moves. Each: { a, b: the two halves, color, born (ms, performance.now) }; a half is { body (or null: a
// fixed tie), lx, ly (the tie in the body's own frame, or the point in the world), wheels: [{ body, side, x, y }] (the
// wheels it had run over from its tie before the snap, in order, each's side as seen going from that tie, and where it
// left the wheel, from its middle), length (px of rope from the tie to the snap), dx, dy (the way it ran at the snap,
// away from the tie), turn (±1: the way it swings down when it ran straight up) }.
export const snappedRopes = [];
const SNAPPED_MOST = 24;

// Rope c's path as drawn when it snapped, s px along it from tie a: noted for drawing (before it leaves the world).
// Drawing only: it may use anything.
export function noteSnapped(c, s, extra = null) {
    const path = pulleyPath(c);
    if (!path) return;
    const total = Math.max(path.length, c.length);
    const cut = Math.max(0, Math.min(path.length, s));
    // Along the path from tie a: for each touched wheel, where the rope meets it and leaves it (px from tie a)
    const pts = path.points;
    let run = 0;
    const marks = []; // [meets, leaves, wheel]
    for (let j = 0; j < path.wheels.length; j++) {
        run += Math.hypot(pts[2 * j + 1].x - pts[2 * j].x, pts[2 * j + 1].y - pts[2 * j].y);
        const w = path.wheels[j];
        marks.push([run, run + w.r * w.wrap, j]);
        run += w.r * w.wrap;
    }
    // The way the rope runs at the cut, from tie a towards tie b
    const dir = directionAt(path, cut);
    const half = (body, point, wheelsBefore, length, dx, dy, other) => {
        let lx = point.x, ly = point.y;
        if (body) {
            const ox = point.x - body.position.x, oy = point.y - body.position.y;
            const cs = Math.cos(body.angle), sn = Math.sin(body.angle);
            lx = ox * cs + oy * sn;
            ly = -ox * sn + oy * cs;
        }
        // (it swings down away from the other tie, when it ran straight up and could go either way)
        const across = dx * (other.y - point.y) - dy * (other.x - point.x);
        return { body: body || null, lx, ly, wheels: wheelsBefore, length, dx, dy, turn: across > 0 ? -1 : 1 };
    };
    // Half a: the wheels it had fully left before the cut; half b: those after the cut, from tie b's end
    const wheelsA = [];
    const wheelsB = [];
    for (const [meets, leaves, j] of marks) {
        const w = path.wheels[j];
        const body = c.via[w.index];
        if (leaves <= cut) {
            const p = pts[2 * j + 2]; // where it leaves the wheel, towards b
            wheelsA.push({ body, side: w.side, x: p.x - w.x, y: p.y - w.y });
        } else if (meets >= cut) {
            const p = pts[2 * j + 1]; // where it meets the wheel from a: leaving it, towards a
            wheelsB.unshift({ body, side: -w.side, x: p.x - w.x, y: p.y - w.y }); // (from b the rope goes round the other way)
        }
    }
    snappedRopes.push({
        a: half(c.bodyA, pts[0], wheelsA, cut, dir.x, dir.y, pts[pts.length - 1]),
        b: half(c.bodyB, pts[pts.length - 1], wheelsB, total - cut, -dir.x, -dir.y, pts[0]),
        color: c.customMeta.color || (c.customMeta.breakLoad ? '#fda4af' : c.customMeta.ropeKind === 'wood' ? '#b7793a' : c.customMeta.ropeKind === 'metal' ? '#a8b3c1' : null),
        born: performance.now(),
        burnt: !!(extra && extra.burnt), // (fire parted it: its ends are drawn charred, the tips glowing)
        melted: !!(extra && extra.melted) // (a current melted it through: a cable's ends, glowing as they fall)
    });
    if (snappedRopes.length > SNAPPED_MOST) snappedRopes.shift();
    // A puff of fibres where it parted
    const at = pointAt(path, cut);
    for (let k = 0; k < 7; k++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.8 + Math.random() * 2.2;
        const burnt = extra && (extra.burnt || extra.melted);
        state.particles.push({ x: at.x, y: at.y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 0.8, color: burnt ? (k % 2 ? '#f97316' : '#fde047') : k % 2 ? '#e7d9b0' : '#a8a29e' });
    }
}

// The point s px along a drawn path, and the rope's direction there (drawing only)
function walkPath(path, s) {
    const pts = path.points;
    let run = 0;
    for (let j = 0; j * 2 + 1 < pts.length; j++) {
        const p = pts[2 * j], q = pts[2 * j + 1];
        const L = Math.hypot(q.x - p.x, q.y - p.y);
        if (s <= run + L || 2 * j + 2 >= pts.length) {
            const k = L > 0 ? Math.max(0, Math.min(1, (s - run) / L)) : 0;
            return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, dx: L > 0 ? (q.x - p.x) / L : 1, dy: L > 0 ? (q.y - p.y) / L : 0 };
        }
        run += L;
        const w = path.wheels[j];
        const arc = w.r * w.wrap;
        if (s <= run + arc) {
            const ang = w.from + w.side * ((s - run) / w.r);
            return { x: w.x + Math.cos(ang) * w.r, y: w.y + Math.sin(ang) * w.r, dx: -Math.sin(ang) * w.side, dy: Math.cos(ang) * w.side };
        }
        run += arc;
    }
    const last = pts[pts.length - 1];
    return { x: last.x, y: last.y, dx: 1, dy: 0 };
}
const pointAt = (path, s) => walkPath(path, s);
const directionAt = (path, s) => { const w = walkPath(path, s); return { x: w.dx, y: w.dy }; };

// Where a rope snaps by its own pull: the middle of its longest strand (drawing only: the rope goes either way), as
// px along it from tie a
function midStrand(c) {
    const path = pulleyPath(c);
    if (!path) return 0;
    const pts = path.points;
    let run = 0, best = -1, at = 0;
    for (let j = 0; j * 2 + 1 < pts.length; j++) {
        const L = Math.hypot(pts[2 * j + 1].x - pts[2 * j].x, pts[2 * j + 1].y - pts[2 * j].y);
        if (L > best) {
            best = L;
            at = run + L / 2;
        }
        run += L;
        const w = path.wheels[j];
        if (w) run += w.r * w.wrap;
    }
    return at;
}

// Where segment p–q first crosses rope c's path ({ x, y, t, s }: physics/pulleys.js ropeCrossing), or null. Only
// + − × / and Math.sqrt, from the joint's own fields: the laser decides with it.
export function ropeCrossingOf(c, p, q) {
    return ropeCrossing(ropeView(c), p, q);
}

// The nearest point of rope c's path to point p ({ d, x, y, s }: physics/pulleys.js ropeNearest), or null while it
// can't be worked out (a body of it out of the world). Only + − × / and Math.sqrt: a blast decides with it.
export function ropeNearestOf(c, p) {
    return ropeNearest(ropeView(c), p);
}

// Rope c's shape now (physics/pulleys.js ropeShapeOf: { nodes, strands, wraps, length }), from the joint's own ends,
// or null while a body of it is out of the world. Only + − × / and Math.sqrt: fire on a rope decides with it.
export function ropeShapeOfJoint(c) {
    return ropeShapeOf(ropeView(c));
}

// Turns every rope's pointA and pointB with their bodies (after Box2D's step, and after Select moves or turns things),
// as box2d/joints.js turnJointEnds does for the joints Box2D holds
export function turnRopeEnds() {
    const list = pulleysInWorld();
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const r = ropeOf(c);
        if (!r) continue;
        turnTie(r.a, c.pointA);
        turnTie(r.b, c.pointB);
        if (c.bodyA) c.angleA = c.bodyA.angle;
        if (c.bodyB) c.angleB = c.bodyB.angle;
    }
}

function turnTie(tie, point) {
    const body = tie.body;
    if (!body) return;
    const rec = body._b2;
    point.x = tie.lx * rec.c - tie.ly * rec.s;
    point.y = tie.lx * rec.s + tie.ly * rec.c;
    tie.wx = point.x;
    tie.wy = point.y;
}

// ---- Its shape, for drawing, the eraser and the level editor ----------------------------------------------------

// Rope c's path as it is drawn: physics/pulleys.js ropePath of its ties where they are now ({ length, points (the ties
// and the tangent points, in order), wheels: [{ index, x, y, r, from, wrap, side }] }), or null while a wheel is out of
// the world. Reads the joint only.
export function pulleyPath(c) {
    return ropePath(ropeView(c));
}

// Joint c as the solver's rope, its ties fixed where they are now (for its shape only)
function ropeView(c) {
    const pa = Constraint.pointAWorld(c);
    const pb = Constraint.pointBWorld(c);
    return {
        a: { body: null, x: pa.x, y: pa.y },
        b: { body: null, x: pb.x, y: pb.y },
        wheels: c.via.map((body, i) => ({ body, side: c.sides[i] < 0 ? -1 : 1, on: null })),
        length: c.length
    };
}

// The hand (body-utils.js steerGrabbed) gives a held body its speed each step, and a rope's pull is a force, which
// stops a speed only by the step's end: by then the body is a third of the way there, and the rope that much too
// long. So the speed itself is cut here: what of v (px/step, changed in place) would take a rope past its length is
// taken out, and the body slides round on the rope's end instead. That goes for a rope tied to the body and for one
// over a wheel that rides on it. Slack is the hand's to use up first; a rope already too long is the solver's to
// take back. The hand is in no replay, so the path's drawing maths will do.
const HOLD_NUDGE = 0.5; // px: the nudge that finds which way a rope grows
const HOLD_SLOP = 0.05; // px over its length a held rope is left
const riders = [];
export function holdOnRopes(body, v) {
    const list = pulleysInWorld();
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        // The wheels of this rope that go where the body goes (c._rope: as the last step found them)
        riders.length = 0;
        const ws = c._rope ? c._rope.wheels : null;
        for (let k = 0; k < c.via.length; k++) {
            if (c.via[k] === body) continue;
            if (ws && ws[k] && ws[k].on === body) riders.push(c.via[k]);
        }
        if (c.bodyA !== body && c.bodyB !== body && riders.length === 0 && c.via.indexOf(body) < 0) continue;
        const now = pulleyPath(c);
        if (!now) continue;
        const right = nudgedLength(c, body, HOLD_NUDGE, 0);
        const down = nudgedLength(c, body, 0, HOLD_NUDGE);
        if (right === null || down === null) continue;
        const gx = (right - now.length) / HOLD_NUDGE, gy = (down - now.length) / HOLD_NUDGE;
        const g2 = gx * gx + gy * gy;
        if (!(g2 > 1e-6)) continue;
        const over = Math.min(now.length - c.length, 0) + gx * v.x + gy * v.y;
        if (over > 0) {
            v.x -= (gx * over) / g2;
            v.y -= (gy * over) / g2;
        }
        // That cut was along a line and the rope's end goes round a curve: at the hand's speed the line leaves it by
        // several px a step. So what the rope would still be over where v leads is taken out there, twice at most.
        const most = now.length > c.length ? now.length : c.length;
        for (let pass = 0; pass < 2; pass++) {
            const there = nudgedLength(c, body, v.x, v.y);
            if (there === null || !(there - most > HOLD_SLOP)) break;
            const r2 = nudgedLength(c, body, v.x + HOLD_NUDGE, v.y);
            const d2 = nudgedLength(c, body, v.x, v.y + HOLD_NUDGE);
            if (r2 === null || d2 === null) break;
            const hx = (r2 - there) / HOLD_NUDGE, hy = (d2 - there) / HOLD_NUDGE;
            const h2 = hx * hx + hy * hy;
            if (!(h2 > 1e-6)) break;
            v.x -= (hx * (there - most)) / h2;
            v.y -= (hy * (there - most)) / h2;
        }
    }
    riders.length = 0;
}

// Rope c's length were body, and the wheels riding on it, (dx, dy) from where they are
function nudgedLength(c, body, dx, dy) {
    const shift = (b, sx, sy) => {
        b.position.x += sx;
        b.position.y += sy;
    };
    shift(body, dx, dy);
    for (let k = 0; k < riders.length; k++) shift(riders[k], dx, dy);
    const path = pulleyPath(c);
    shift(body, -dx, -dy);
    for (let k = 0; k < riders.length; k++) shift(riders[k], -dx, -dy);
    return path ? path.length : null;
}

// How far point p is from rope c's nearest strand (Infinity while it can't be drawn)
export function distanceToRope(c, p) {
    const path = pulleyPath(c);
    if (!path) return Infinity;
    let best = Infinity;
    const pts = path.points;
    for (let k = 0; k + 1 < pts.length; k += 2) best = Math.min(best, distanceToSegment(p, pts[k], pts[k + 1]));
    return best;
}

function distanceToSegment(p, a, b) {
    const ex = b.x - a.x, ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
    return Math.hypot(a.x + ex * t - p.x, a.y + ey * t - p.y);
}

// How far round wheel body has been turned by the rope that runs over it (rad, clockwise on the screen): the length
// of rope on one side of it (from the rope's first tie to where it meets the wheel) over its radius, worked out now,
// so drawing keeps nothing. 0 for a wheel no rope touches.
export function wheelTurn(body) {
    refresh();
    const over = ropeOver.get(body);
    if (!over) return 0;
    const [c, index] = over;
    const path = pulleyPath(c);
    if (!path) return 0;
    let before = 0;
    const pts = path.points;
    for (let j = 0; j < path.wheels.length; j++) {
        const w = path.wheels[j];
        before += Math.hypot(pts[2 * j + 1].x - pts[2 * j].x, pts[2 * j + 1].y - pts[2 * j].y);
        if (w.index === index) return (-w.side * before) / w.r;
        before += w.r * w.wrap;
    }
    return 0;
}

// Where nothing moves by itself (the level editor, and anywhere the world stands still: the sandbox before gravity
// is on, a pause): a rope whose things were moved, turned, scaled or mirrored is measured again, so it stays taut as
// things are laid out. Left as it was, a body moved away would be snatched back on Go and one moved closer would
// hang in a great bow. set: the bodies that were moved.
export function remeasureRopes(set) {
    const list = pulleysInWorld();
    if (list.length === 0) return;
    turnRopeEnds();
    for (const c of list) {
        const touched = (c.bodyA && set.has(c.bodyA)) || (c.bodyB && set.has(c.bodyB)) || c.via.some(w => set.has(w));
        if (!touched) continue;
        const path = pulleyPath(c);
        if (path) c.length = path.length;
    }
}
