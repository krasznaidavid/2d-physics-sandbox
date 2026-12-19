// Black holes and white holes.
import { Body, Composite, Constraint, REALISTIC_DENSITY, REALISTIC_GRAVITY_SCALE, REALISTIC_GRAVITY_Y, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { bodyTime, prevPosition, wakeBody } from '../physics/body-utils.js';
import { addDrag, addKick, addTorque } from '../physics/forces.js';
import { createStrokeRigidBody } from '../physics/factories.js';
import { attachRough, breakDebris, fractureBody, pieceMeta, rng, styleOf } from '../physics/fracture.js';
import { pointInConvex } from '../physics/geometry.js';
import { applyMaterial, heatBodyFrom, lightFuseOf, materialOf } from '../physics/materials.js';
import { refreshJellyMembers } from '../physics/jelly.js';
import { remakeJoint } from '../physics/joint-bodies.js';
import { strengthOf } from '../physics/solids.js';
import { autoSaveScene } from '../scene/serialize.js';
import { SURFACE, biteOut, trianglesOf } from '../terrain/clip.js';
import { digGround, earthGap, isGround } from '../terrain/dig.js';
import { surfaceFill } from '../terrain/surfaces.js';
import { burstSparks, consumeBodies } from './common.js';
import { addWell, makeWell, noteMeal, traitFields } from './holes/core.js';
import { FIXED_FAR_GAP, fixedBiteWait, noteFixedSwap } from './holes/ground.js';
import { discOf, horizonOf, powerOf, reachOf, spinOf } from './holes/size.js';
import { showToast } from '../ui/toast.js';
import { isDrop } from '../physics/drops/index.js';

// ---- Black holes & white holes --------------------------------------
// The hole the tool makes now: the panel's settings (a level fixes them), the other kind with invert.
// What is left at its default is left out, so a hole made with none of the newer options is exactly
// the hole it always was.
export function placeAttractor(pt, invert) {
    let mode = state.wellMode;
    if (invert) mode = mode === 'pull' ? 'push' : 'pull';
    const fields = { x: pt.x, y: pt.y, mode, strength: state.wellStrength, swallow: state.wellSwallow, ...traitFields(state.wellTraits) };
    if (state.wellSpin !== 1) fields.spin = state.wellSpin;
    if (fields.jets) fields.jetAngle = state.wellJetAngle;
    const well = addWell(makeWell(fields));
    state.actionHistory.push({ bodies: [], constraints: [], attractor: well });
    const live = state.gravityEnabled ? '' : ' Turn on gravity to set it loose.';
    showToast((mode === 'pull' ? 'Black Hole placed!' : 'White Hole placed!') + live);
    autoSaveScene();
    return well;
}

// The pull's sums are kept in one place: applyGravityWells makes them for the bodies each step, and
// pullOnPoint for a point that stands for a body (the path a thrown body will take, holes/orbits.js).
const WORLD_G = REALISTIC_GRAVITY_Y * REALISTIC_GRAVITY_SCALE; // forces below are in "world gravity" units
const CLOSEST = 25; // px: closer in than this, the pull stops growing

// The sideways tug that makes matter spiral in, as a part of the pull. A hole of clean orbits has none:
// there its spin bends paths instead, which speeds nothing up (holes/orbits.js).
function swirlOf(well) {
    return well.mode === 'pull' && !well.orbits ? 0.15 * spinOf(well) : 0;
}

// A hole's pull on a mass that is (dx, dy) short of the hole, dist away. One record, reused: read it at once.
const pull = { x: 0, y: 0 };
function pullOf(dx, dy, dist, closest, mass, sign, swirl, power) {
    // 8x world gravity at 50px, 1x at 400px: strong enough to beat gravity across most of the screen
    const accel = (WORLD_G * power * 4) / (Math.max(dist, closest) / 100);
    const f = accel * mass;
    const nx = dx / dist;
    const ny = dy / dist;
    pull.x = (nx * sign - ny * swirl) * f;
    pull.y = (ny * sign + nx * swirl) * f;
    return pull;
}

// Drag in the accretion disc: orbits decay, so things spiral in instead of circling forever. This is what
// it leaves of a body's speed in one step. timeScale: how fast the body's own time runs (holes/time.js):
// a slowed body takes more steps over the same stretch, and loses no more on it than at full speed.
function discKeep(power, disc, dist, timeScale) {
    return 1 - 0.05 * power * (1 - dist / disc) * timeScale;
}

export function applyGravityWells(bodies) {
    if (state.attractors.length === 0) return;
    for (let w = 0; w < state.attractors.length; w++) {
        const well = state.attractors[w];
        const sign = well.mode === 'push' ? -1 : 1;
        const swirl = swirlOf(well);
        const power = powerOf(well);
        const disc = discOf(well);
        const drags = sign > 0 && !well.orbits; // (no drag around a hole of clean orbits)
        const reach = reachOf(well);
        const byParts = sign > 0 && well.whirls === true && !well.orbits; // a whirlpool pulls a stroke part by part
        for (let i = 0; i < bodies.length; i++) {
            const b = bodies[i];
            if (b.isStatic || b === well.anchorBody) continue;
            if (byParts && b.parts.length > 2 && b.customMeta && b.customMeta.isStroke) {
                pullPartByPart(b, well, swirl, power, disc, reach, drags);
                continue;
            }
            let dx = well.x - b.position.x;
            let dy = well.y - b.position.y;
            let dist = Math.hypot(dx, dy);
            if (dist > reach) continue;
            // A body that wraps around a black hole (a ring, a U, what is left of a block bitten through the
            // middle) has its centre in the gap, right at the hole: pulled by its centre it would hover there
            // for good, with none of it in reach of the core. It is pulled by its nearest part instead,
            // which goes in first: gently, so the rest isn't flung away.
            let closest = CLOSEST;
            if (sign > 0 && b.parts.length > 1 && well.x > b.bounds.min.x && well.x < b.bounds.max.x
                && well.y > b.bounds.min.y && well.y < b.bounds.max.y) {
                const near = closestPointOnBody(b, well);
                const gap = Math.hypot(well.x - near.x, well.y - near.y);
                if (gap > 0.001) {
                    dx = well.x - near.x;
                    dy = well.y - near.y;
                    dist = gap;
                    closest = 100;
                }
            }
            if (dist < 0.001) continue;
            wakeBody(b);
            const p = pullOf(dx, dy, dist, closest, b.mass, sign, swirl, power);
            addKick(b, p.x, p.y); // (all of it this step, as Matter moved a body under a force: physics/forces.js)
            if (drags && dist < disc) addDrag(b, discKeep(power, disc, dist, bodyTime(b)));
        }
    }
}

// A whirlpool's pull on a drawn stroke, part by part, each as heavy as its share of the stroke: its near end
// is pulled harder than its far end, so it swings round to point that end at the core, and the swirl on
// every part turns all of it round the hole. (Pulled as a whole, a stroke wrapped round the core is pulled
// by its nearest part as if all of it were there, and once a whirlpool tears that part off before it
// arrives (tearStroke) nothing stops the rest from being flung about.) What wraps all the way round the
// core is pulled from every side at once and falls as it would without the hole, so it is nudged towards
// its nearest part as well, as if only that part were pulled.
function pullPartByPart(b, well, swirl, power, disc, reach, drags) {
    let fx = 0;
    let fy = 0;
    let torque = 0;
    let slow = 0; // the share of it in the disc, each part counted by how deep in it is
    let gap = Infinity;
    let near = null;
    for (let i = 1; i < b.parts.length; i++) {
        const part = b.parts[i];
        const dx = well.x - part.position.x;
        const dy = well.y - part.position.y;
        const dist = Math.hypot(dx, dy);
        if (dist > reach || dist < 0.001) continue;
        const share = part.area / b.area;
        const p = pullOf(dx, dy, dist, CLOSEST, b.mass * share, 1, swirl, power);
        fx += p.x;
        fy += p.y;
        torque += (part.position.x - b.position.x) * p.y - (part.position.y - b.position.y) * p.x;
        if (dist < disc) slow += share * (1 - dist / disc);
        if (dist < gap) {
            gap = dist;
            near = part;
        }
    }
    if (!near) return;
    if (well.x > b.bounds.min.x && well.x < b.bounds.max.x && well.y > b.bounds.min.y && well.y < b.bounds.max.y) {
        const p = pullOf(well.x - near.position.x, well.y - near.position.y, gap, CLOSEST, b.mass * (near.area / b.area), 1, swirl, power);
        fx += p.x;
        fy += p.y;
    }
    wakeBody(b);
    addKick(b, fx, fy);
    addTorque(b, torque);
    if (drags && slow > 0) addDrag(b, 1 - 0.05 * power * slow * bodyTime(b));
}

// The same pull on a point `mass` heavy that is (dx, dy) short of the hole, added to `force` ({ x, y }).
// Returns what the disc's drag leaves of the point's speed this step (1: all of it).
export function pullOnPoint(well, dx, dy, mass, timeScale, force) {
    const dist = Math.hypot(dx, dy);
    if (dist > reachOf(well) || dist < 0.001) return 1;
    const sign = well.mode === 'push' ? -1 : 1;
    const power = powerOf(well);
    const disc = discOf(well);
    const p = pullOf(dx, dy, dist, CLOSEST, mass, sign, swirlOf(well), power);
    force.x += p.x;
    force.y += p.y;
    return sign > 0 && !well.orbits && dist < disc ? discKeep(power, disc, dist, timeScale) : 1;
}

// How far point p is from body b: 0 when it is inside
function distanceToBody(b, p) {
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    let best = Infinity;
    for (const part of parts) {
        const v = part.vertices;
        if (pointInConvex(v, p)) return 0;
        for (let i = 0; i < v.length; i++) {
            const a = v[i];
            const c = v[(i + 1) % v.length];
            const ex = c.x - a.x;
            const ey = c.y - a.y;
            const len2 = ex * ex + ey * ey;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
            best = Math.min(best, Math.hypot(p.x - (a.x + ex * t), p.y - (a.y + ey * t)));
        }
    }
    return best;
}

// ---- Biting: a big body loses only the part that touches the core ----
// Polygons are lists of world points. A half-plane is { nx, ny, c }: the points p with p·n <= c.
function clipHalf(poly, nx, ny, c) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const da = a.x * nx + a.y * ny - c;
        const db = b.x * nx + b.y * ny - c;
        if (da <= 0) out.push(a);
        if ((da <= 0) !== (db <= 0)) {
            const t = da / (da - db);
            out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
    }
    return out;
}

function polyArea(poly) {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
        const p = poly[i];
        const q = poly[(i + 1) % poly.length];
        a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) / 2;
}

function centroidOf(poly) {
    let x = 0, y = 0, a = 0;
    for (let i = 0; i < poly.length; i++) {
        const p = poly[i];
        const q = poly[(i + 1) % poly.length];
        const cross = p.x * q.y - q.x * p.y;
        a += cross;
        x += (p.x + q.x) * cross;
        y += (p.y + q.y) * cross;
    }
    if (Math.abs(a) < 1e-6) return { ...poly[0] };
    return { x: x / (3 * a), y: y / (3 * a) };
}

// Drop points that sit on top of each other: clipping leaves some behind
function tidy(poly) {
    const out = [];
    poly.forEach(p => {
        const last = out[out.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.05) out.push(p);
    });
    if (out.length > 1 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= 0.05) out.pop();
    return out;
}

function pointSegDist(p, a, b) {
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
    return Math.hypot(p.x - (a.x + ex * t), p.y - (a.y + ey * t));
}

// Pieces cut from one body share edges: those that touch still belong together
function polysTouch(p, q) {
    const near = (pts, poly) => pts.some(v => poly.some((a, i) => pointSegDist(v, a, poly[(i + 1) % poly.length]) < 0.75));
    return near(p, q) || near(q, p);
}

const MIN_PIECE_AREA = 6;

function closestPointOnBody(b, p) {
    let best = null;
    let bestDist = Infinity;
    for (const part of (b.parts.length > 1 ? b.parts.slice(1) : [b])) {
        const v = part.vertices;
        if (pointInConvex(v, p)) return { x: p.x, y: p.y };
        for (let i = 0; i < v.length; i++) {
            const a = v[i];
            const c = v[(i + 1) % v.length];
            const ex = c.x - a.x;
            const ey = c.y - a.y;
            const len2 = ex * ex + ey * ey;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
            const q = { x: a.x + ex * t, y: a.y + ey * t };
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d < bestDist) {
                bestDist = d;
                best = q;
            }
        }
    }
    return best || { x: p.x, y: p.y };
}

// Is the point boxed in by these pieces on all four sides (left, right, above, below)?
function surrounds(polys, p) {
    const hitsRay = (dx, dy) => polys.some(poly => poly.some((a, i) => {
        const c = poly[(i + 1) % poly.length];
        // Ray p + t*d (t >= 0) against segment a-c
        const ex = c.x - a.x;
        const ey = c.y - a.y;
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) return false;
        const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den;
        const u = ((a.x - p.x) * dy - (a.y - p.y) * dx) / den;
        return t >= 0 && u >= 0 && u <= 1;
    }));
    return hitsRay(1, 0) && hitsRay(-1, 0) && hitsRay(0, 1) && hitsRay(0, -1);
}
const BITE_GAP = 3; // steps between bites of the same body: 20 a second

// The bite: a square around the core, turned to face the body. Everything of the body inside it goes;
// what is left is cut into convex pieces (body minus square = outside side 1, or inside 1 and outside 2, ...).
function cutAway(polys, well, half, nx, ny) {
    const mx = -ny;
    const my = nx;
    const wn = well.x * nx + well.y * ny;
    const wm = well.x * mx + well.y * my;
    const sides = [
        { nx, ny, c: wn + half },
        { nx: -nx, ny: -ny, c: -wn + half },
        { nx: mx, ny: my, c: wm + half },
        { nx: -mx, ny: -my, c: -wm + half }
    ];
    const kept = [];
    let removed = 0;
    polys.forEach(poly => {
        // A piece the square doesn't reach stays whole: cutting it along the square's sides anyway would
        // leave a body bitten many times made of hundreds of slivers, and each bite slower than the last
        let bite = poly;
        for (const s of sides) {
            bite = tidy(clipHalf(bite, s.nx, s.ny, s.c));
            if (bite.length < 3) break;
        }
        if (bite.length < 3 || polyArea(bite) < 0.5) {
            if (polyArea(poly) > MIN_PIECE_AREA) kept.push(poly);
            return;
        }
        removed += polyArea(bite);
        let inside = poly;
        for (const s of sides) {
            const outside = tidy(clipHalf(inside, -s.nx, -s.ny, -s.c));
            if (outside.length >= 3 && polyArea(outside) > MIN_PIECE_AREA) kept.push(outside);
            inside = tidy(clipHalf(inside, s.nx, s.ny, s.c));
            if (inside.length < 3) break;
        }
    });
    return { kept, removed, sides };
}

// Group touching pieces: each group is one solid body (the laser cutter's too: tools/laser.js)
export function groupTouching(polys) {
    const parent = polys.map((_, i) => i);
    const root = i => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    for (let i = 0; i < polys.length; i++) {
        for (let j = i + 1; j < polys.length; j++) {
            if (root(i) !== root(j) && polysTouch(polys[i], polys[j])) parent[root(i)] = root(j);
        }
    }
    const groups = new Map();
    polys.forEach((p, i) => {
        const r = root(i);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(p);
    });
    return [...groups.values()];
}

// A leftover keeps moving the way that part of the body was moving, spin included
export function carryMotion(from, to) {
    const w = from.angularVelocity;
    Body.setVelocity(to, {
        x: from.velocity.x - w * (to.position.y - from.position.y),
        y: from.velocity.y + w * (to.position.x - from.position.x)
    });
    Body.setAngularVelocity(to, w);
}

export function solidFromPolys(polys, b) {
    const opts = {
        friction: b.friction,
        frictionStatic: b.frictionStatic,
        restitution: b.restitution,
        frictionAir: b.frictionAir,
        slop: b.slop,
        collisionFilter: { ...b.collisionFilter }
    };
    // What is left of something fixed is fixed from the start, parts and all: a fixed body's position is
    // then the plain middle of its parts, which is where a saved scene puts it again (scene/serialize.js)
    if (b.isStatic) opts.isStatic = true;
    const parts = polys.map(p => Body.create({ ...opts, position: centroidOf(p), vertices: p.map(v => ({ x: v.x, y: v.y })) }));
    const body = parts.length === 1 ? parts[0] : Body.create({ ...opts, parts });
    if (b.isStatic) fixLike(body, b);
    else Body.setDensity(body, b.density);
    body.customMeta = pieceMeta(b); // the same material, heat and flags
    return body;
}

// What is left of something fixed stays fixed. Making a body fixed resets its grip and bounce, so those
// are put back; scenery (a terrain tree) stays something things pass through.
function fixLike(body, b) {
    if (!body.isStatic) Body.setStatic(body, true);
    body.friction = b.friction;
    body.frictionStatic = b.frictionStatic;
    body.restitution = b.restitution;
    if (b.isSensor) {
        body.isSensor = true;
        body.parts.forEach(part => { part.isSensor = true; });
    }
}

// The outline of a fixed shape, in the world: one that a hole has bitten keeps it (customMeta.rough, with
// cutOutline set), one made of a single part is that part. null for anything else.
function fixedOutline(b) {
    const meta = b.customMeta || {};
    if (meta.cutOutline && meta.rough && meta.rough.length === 1) {
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        return meta.rough[0].map(p => ({ x: b.position.x + p.x * cos - p.y * sin, y: b.position.y + p.x * sin + p.y * cos }));
    }
    return b.parts.length === 1 ? b.vertices.map(v => ({ x: v.x, y: v.y })) : null;
}

// What is left of a fixed shape when a disc around the core is bitten out of it: fixed bodies, each with
// its outline kept so that it is drawn (and bitten again) as one clean shape. null when the disc doesn't
// reach it; undefined when it has no outline to cut, or the cut can't be made.
function fixedLeftovers(b, well, radius) {
    const shape = fixedOutline(b);
    if (!shape) return undefined;
    const cut = biteOut(shape.map(v => ({ x: v.x, y: v.y, f: SURFACE })), well.x, well.y, radius);
    if (!cut) return undefined;
    if (!cut.changed) return null;
    const pieces = [];
    for (const poly of cut.polys) {
        const triangles = trianglesOf(poly);
        if (!triangles) return undefined;
        if (triangles.length === 0) continue;
        const piece = solidFromPolys(triangles, b);
        piece.customMeta.rough = [poly.map(p => ({ x: p.x - piece.position.x, y: p.y - piece.position.y }))];
        piece.customMeta.cutOutline = true;
        pieces.push(piece);
    }
    return pieces;
}

// A fixed body has no mass of its own: what a hole is told it ate is `area` px² of it, as heavy as its
// material makes that
function fixedMeal(b, area) {
    const mat = materialOf(b);
    const meal = Object.create(b);
    meal.area = area;
    meal.mass = area * REALISTIC_DENSITY * (mat ? mat.density : 1);
    return meal;
}

export function worldStrokePoints(b) {
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    return b.customMeta.localPoints.map(p => ({ x: b.position.x + p.x * cos - p.y * sin, y: b.position.y + p.x * sin + p.y * cos }));
}

// A drawn stroke is cut where it meets the core, so the pieces left still look like strokes
export function strokeLeftovers(b, well, radius) {
    const pts = worldStrokePoints(b);
    const t = b.customMeta.thickness || 10;
    const reach = radius + t / 2;
    const runs = [];
    let run = [];
    let runFromStart = true; // does this run still begin at the stroke's own start?
    const step = Math.max(3, t / 3);
    const flush = () => {
        if (run.length >= 2) {
            run.fromStart = runFromStart;
            runs.push(run);
        }
        run = [];
        runFromStart = false;
    };
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const c = pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.y - a.y) / step));
        for (let k = 0; k < n; k++) {
            const p = { x: a.x + ((c.x - a.x) * k) / n, y: a.y + ((c.y - a.y) * k) / n };
            if (Math.hypot(p.x - well.x, p.y - well.y) > reach) run.push(p);
            else flush();
        }
    }
    const last = pts[pts.length - 1];
    const lastKept = Math.hypot(last.x - well.x, last.y - well.y) > reach;
    if (lastKept) run.push(last);
    const finalRun = run;
    flush();
    if (lastKept && runs[runs.length - 1] === finalRun) finalRun.toEnd = true;
    if (runs.length === 1 && finalRun.fromStart && finalRun.toEnd) return null; // the core reached none of it
    const lengthOf = r => r.reduce((s, p, i) => (i ? s + Math.hypot(p.x - r[i - 1].x, p.y - r[i - 1].y) : 0), 0);
    return runs
        .filter(r => lengthOf(r) > t * 0.6)
        .map(r => strokePiece(b, r, r.fromStart, r.toEnd))
        .filter(Boolean);
}

// A stroke made of part of stroke b (r: its points, in the world), of the same thickness, colour and
// material. fromStart, toEnd: does it run from b's own start, or to its own end? Its other ends are torn.
export function strokePiece(b, r, fromStart, toEnd) {
    const t = b.customMeta.thickness || 10;
    const wasFrayed = b.customMeta.frayed || [false, false];
    const stroke = createStrokeRigidBody(r, t, b.customMeta.color, b.isStatic);
    if (!stroke) return null;
    // Same material; the ends where the core bit through are torn
    const own = stroke.customMeta;
    stroke.customMeta = {
        ...pieceMeta(b), ...own, frayed: [fromStart ? wasFrayed[0] : true, toEnd ? wasFrayed[1] : true]
    };
    if (materialOf(b)) {
        applyMaterial(stroke, b.customMeta.material);
        stroke.customMeta.color = own.color;
    } else if (!b.isStatic) {
        Body.setDensity(stroke, b.density);
    }
    if (b.isStatic) {
        fixLike(stroke, b);
        if (stroke.customMeta.terrain) {
            // A stroke of terrain (an ice slab, snow, a tunnel's ceiling) stays that; it carries no earth
            const { outline, at, piece, below, hollow, ...kept } = stroke.customMeta.terrain;
            stroke.customMeta.terrain = { ...kept, fill: false };
        }
    }
    return stroke;
}

// Where on its new pieces a joint that held the body is now attached (null if that spot was eaten).
// gone: the bodies the pieces take the place of
export function reattach(c, gone, pieces) {
    const opts = { length: c.length, stiffness: c.stiffness, damping: c.damping, customMeta: c.customMeta };
    for (const end of ['A', 'B']) {
        const body = c['body' + end];
        if (!gone.includes(body)) {
            opts['body' + end] = body;
            opts['point' + end] = { ...(end === 'A' ? c.pointA : c.pointB) };
            continue;
        }
        const at = end === 'A' ? Constraint.pointAWorld(c) : Constraint.pointBWorld(c);
        let best = null;
        let bestDist = Infinity;
        pieces.forEach(piece => {
            const d = distanceToBody(piece, at);
            if (d < bestDist) {
                bestDist = d;
                best = piece;
            }
        });
        if (!best || bestDist > 6) return null;
        opts['body' + end] = best;
        opts['point' + end] = { x: at.x - best.position.x, y: at.y - best.position.y };
    }
    return remakeJoint(c, opts);
}

// Tidal forces bite off only the part of a big body touching the core. What is left stays whole (or
// falls apart, if the bite went right through it) and is pulled in for the next bite. reach: how far
// from the core the bite can be taken (further than the horizon when the hole is starving).
function biteBody(b, well, horizon, reach = horizon) {
    const half = horizon * 1.4;
    // Something fixed (only a hole that eats ground gets here with one): what is left of it stays fixed
    const fixed = b.isStatic;
    let pieces;
    let gone = [b]; // the bodies the pieces take the place of
    let ground = null;
    if (fixed && isGround(b)) {
        // Terrain: the bite comes out of the earth under it, as wide as a stroke's would be, and what is
        // left are the strokes along that earth (every one of them is replaced)
        ground = digGround(b, well.x, well.y, half + reach - horizon + (b.customMeta.thickness || 26) / 2);
        if (!ground) return false;
        if (ground.orphan) ground = null; // its earth is gone: a stroke like any other
    }
    if (ground) {
        pieces = ground.pieces;
        gone = ground.gone;
    } else if (b.customMeta && b.customMeta.isStroke && b.customMeta.localPoints) {
        // A stroke is cut around the core itself, so the cut has to be as wide as the reach
        pieces = strokeLeftovers(b, well, half + reach - horizon);
        if (!pieces) return false;
    } else if (fixed && (pieces = fixedLeftovers(b, well, half + reach - horizon)) !== undefined) {
        // A fixed shape loses a round bite around the core, like a stroke
        if (!pieces) return false;
    } else {
        // The bite is taken where the body is closest to the core, facing the body
        const at = closestPointOnBody(b, well);
        let nx = b.position.x - at.x;
        let ny = b.position.y - at.y;
        if (Math.hypot(nx, ny) < 1) {
            nx = b.position.x - well.x;
            ny = b.position.y - well.y;
        }
        const len = Math.hypot(nx, ny);
        if (len < 1e-6) {
            nx = 1;
            ny = 0;
        } else {
            nx /= len;
            ny /= len;
        }
        const polys = (b.parts.length > 1 ? b.parts.slice(1) : [b]).map(part => part.vertices.map(v => ({ x: v.x, y: v.y })));
        const { kept, removed, sides } = cutAway(polys, at, half, nx, ny);
        if (removed < MIN_PIECE_AREA) return false; // nothing actually inside the bite yet
        const cuts = [...sides];
        let groups;
        if (surrounds(kept, well)) {
            // Still wrapped around the core, where its pull cancels out: tear it in two through the core,
            // so each half is pulled in on its own
            const mx = -ny;
            const my = nx;
            const wm = well.x * mx + well.y * my;
            cuts.push({ nx: mx, ny: my, c: wm });
            const side = sign => kept.map(poly => tidy(clipHalf(poly, mx * sign, my * sign, wm * sign)))
                .filter(poly => poly.length >= 3 && polyArea(poly) > MIN_PIECE_AREA);
            groups = [...groupTouching(side(1)), ...groupTouching(side(-1))];
        } else {
            groups = groupTouching(kept);
        }
        // Slivers too small to matter go down with the bite instead of flying off
        const sliver = horizon * horizon * 0.6;
        const rand = rng(b.id * 3.7 + state.stepCounter);
        const again = !!(b.customMeta && b.customMeta.rough);
        pieces = groups.filter(group => group.reduce((sum, poly) => sum + polyArea(poly), 0) > sliver)
            .map(group => {
                const piece = solidFromPolys(group, b);
                attachRough(piece, group, cuts, styleOf(b), rand, again);
                return piece;
            });
    }
    const color = (b.customMeta && b.customMeta.color) || '#a78bfa';
    const bitten = ground ? ground.area : Math.max(0, b.area - pieces.reduce((sum, p) => sum + p.area, 0));
    const wait = fixed ? fixedBiteWait(well, half) : BITE_GAP;
    pieces.forEach(p => {
        if (!fixed) carryMotion(b, p);
        // Rewinding to before the bite takes them away again (and a level's Retry); the next bite waits a moment
        p.customMeta = { ...p.customMeta, color, wasConsumed: true, derived: true, nextBiteAt: state.stepCounter + wait };
    });
    const joints = Composite.allConstraints(world).filter(c => gone.includes(c.bodyA) || gone.includes(c.bodyB));
    const moved = joints.map(c => reattach(c, gone, pieces)).filter(Boolean);
    consumeBodies(gone, false);
    if (pieces.length > 0) worldAdd([...pieces, ...moved]);
    if (fixed) {
        // Nothing is reeled in after something fixed; Rewind and Retry hear of the swap (holes/ground.js)
        noteFixedSwap(gone, pieces, moved);
    } else {
        // The leftovers, and whatever lost its hold on the eaten part, follow it in
        pieces.forEach(p => tugTowards(p, well));
        reelInNeighbours(b, well);
    }
    const name = (b.customMeta && b.customMeta.material) || 'plain';
    let where = closestPointOnBody(b, well);
    let dust = color;
    if (ground) {
        // The bite is round the core, however far off the stroke that stood for the earth is
        const far = Math.hypot(where.x - well.x, where.y - well.y);
        const k = Math.min(1, (half + reach - horizon) / (far || 1));
        where = { x: well.x + (where.x - well.x) * k, y: well.y + (where.y - well.y) * k };
        dust = surfaceFill(b.customMeta.terrain.surface);
    }
    breakDebris(name, where, dust, well, 0.45);
    burstSparks(well.x, well.y, 6, ['#c4b5fd', '#f472b6', '#818cf8'], 3);
    noteMeal(well, fixed ? fixedMeal(b, bitten) : b, bitten, where, true, pieces);
    return true;
}

// How fast the pieces joined to an eaten one are reeled in after it, per step
const REEL_SPEED = 2;
let lastGulpAt = 0;

// Everything goes down piece by piece: each step, only the piece of an object closest to the core and
// inside the horizon is cut off, and whatever it was joined to (jelly springs, welds, joints) is pulled
// in after it, until the whole object is gone.
function tugTowards(n, well) {
    if (!n || n.isStatic || (n.customMeta && n.customMeta.consumed)) return;
    const dx = well.x - n.position.x;
    const dy = well.y - n.position.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    const want = REEL_SPEED * (1 + powerOf(well));
    const inward = n.velocity.x * ux + n.velocity.y * uy;
    if (inward < want) Body.setVelocity(n, { x: n.velocity.x + ux * (want - inward), y: n.velocity.y + uy * (want - inward) });
    wakeBody(n);
}

function reelInNeighbours(piece, well) {
    (piece._lostConstraints || []).forEach(c => tugTowards(c.bodyA === piece ? c.bodyB : c.bodyA, well));
}

// Which object a piece belongs to: only one piece of each is eaten per step
function objectOf(b) {
    const m = b.customMeta || {};
    if (m.isJellyNode) return state.jellyGroups.find(g => g.nodes.includes(b)) || b;
    return b;
}

// ---- Tidal forces: the pull on a body's near side beats the pull on its far side, and tears it apart ----
// A body breaks once it is closer than tidal x sqrt(size x strength) to the core, its material's way
// (physics/fracture.js): glass far out, then ice, coal, stone and wood; metal and rubber hold until the
// core is close. Big pieces break again further in. Close in, the squeeze heats things up too: wood
// catches fire, metal glows, ice melts, TNT goes off, and balloons pop long before.
const TIDAL_MIN_SIZE = 16; // smaller pieces just go down whole
const TIDAL_MAX_GEN = 4; // pieces of pieces of pieces...
const TIDAL_GAP = 10; // steps before a new piece can break again
const TIDAL_PER_STEP = 3; // breaks per step at most, so a big pile doesn't stall a frame
const TIDAL_SPREAD = 0.05; // how fast pieces are drawn apart along the pull

function tidalStep(bodies) {
    if (!state.gravityEnabled) return;
    let breaks = 0;
    for (let w = 0; w < state.attractors.length; w++) {
        const well = state.attractors[w];
        if (well.mode !== 'pull' || !well.swallow) continue;
        const horizon = horizonOf(well);
        const power = powerOf(well);
        for (let i = 0; i < bodies.length; i++) {
            const b = bodies[i];
            const meta = b.customMeta;
            if (b.isStatic || !meta || meta.consumed || meta.isHero || meta.isFluid || meta.isJellyNode) continue;
            if (b === well.anchorBody) continue;
            const mat = materialOf(b);
            if (!mat) continue;
            const dx = well.x - b.position.x;
            const dy = well.y - b.position.y;
            const d = Math.hypot(dx, dy);
            if (d > 420) continue;
            if (mat.pops && d < horizon * 10) {
                state.pendingPop.add(b);
                continue;
            }
            // Tidal heating close to the core
            const heatReach = horizon * 7;
            if (d < heatReach) {
                const k = 1 - d / heatReach;
                heatBodyFrom(b, 0.012 * power * k * k, well.x, well.y); // (on the side facing the core)
                if (mat.fuse && d < horizon * 4) lightFuseOf(b, 20);
            }
            if (!mat.tidal || breaks >= TIDAL_PER_STEP) continue;
            if ((meta.gen || 0) >= TIDAL_MAX_GEN || meta.nextFractureAt > state.stepCounter) continue;
            const size = Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y);
            if (size < TIDAL_MIN_SIZE) continue;
            // (hot metal and wet paper tear far more easily: physics/solids.js)
            const reach = (mat.tidal * Math.sqrt(size * power)) / Math.sqrt(strengthOf(b));
            if (d - size * 0.25 > reach) continue;
            const ux = dx / (d || 1);
            const uy = dy / (d || 1);
            const from = { x: b.position.x, y: b.position.y };
            const pieces = fractureBody(b, closestPointOnBody(b, well), { x: ux, y: uy }, { well });
            if (pieces.length === 0) {
                meta.nextFractureAt = state.stepCounter + TIDAL_GAP;
                continue;
            }
            breaks++;
            pieces.forEach(p => {
                // Pieces on the near side are pulled harder than those behind: the body is drawn out
                const ahead = (p.position.x - from.x) * ux + (p.position.y - from.y) * uy;
                Body.setVelocity(p, {
                    x: p.velocity.x + ux * ahead * TIDAL_SPREAD * power,
                    y: p.velocity.y + uy * ahead * TIDAL_SPREAD * power
                });
                p.customMeta.nextFractureAt = state.stepCounter + TIDAL_GAP;
                p.customMeta.nextBiteAt = state.stepCounter + BITE_GAP;
            });
        }
    }
}

// ---- A whirlpool unwinds a long stroke -----------------------------------------------------------
// A drawn stroke is one rigid body, however long. Far longer than the hole is wide, it can't come to the
// core whole: wrapped round the hole, or lying on the floor with one end near it, it hangs there and is
// nibbled from a distance by the starving reach. A hole that whirls (holes/whirl.js) tears it instead,
// whatever it is made of, once it comes as close as charcoal would break (tidalStep: the bigger, the
// further out): the stretch nearest the core comes off as a stroke of its own, about as long as it is far
// from the core, and swings in round the hole the way it spins, while the rest stays where it was until
// its next stretch comes near (pullPartByPart draws it in). A piece that is still long tears again
// further in, so a long stroke goes down as a stream of shorter and shorter bits, its torn ends ragged.
const TEAR_TIDAL = 8; // a stroke tears closer than this x sqrt(size x strength) to the core (charcoal breaks there)
const TEAR_PIECE = 0.8; // the stretch torn off is this many times its distance from the core long...
const TEAR_SHORTEST = 3; // ...but no shorter than this many horizons
const TEAR_LEAVES = 0.5; // of a stretch: what would be left at an end shorter than this goes with it
const TEAR_GAP = 12; // steps before a stroke, or a piece torn off it, tears again
const TEAR_PER_STEP = 2; // tears per step at most
const TEAR_SWING = 0.6; // of the speed of an orbit where it is torn off: the speed round the hole a piece is given
// A pull's speed of orbit, px a step, for a hole of strength 1: the pull falls off as 1 / distance
// (pullOf), so an orbit is as fast at any distance
const ORBIT_SPEED = Math.sqrt(WORLD_G * 400 * (1000 / 60) ** 2);

function tearStep(bodies) {
    if (!state.gravityEnabled) return;
    let tears = 0;
    for (let w = 0; w < state.attractors.length && tears < TEAR_PER_STEP; w++) {
        const well = state.attractors[w];
        // (a hole of clean orbits takes only what comes to its core: what circles it is left to circle)
        if (!well.whirls || well.orbits || well.mode !== 'pull' || !well.swallow) continue;
        const horizon = horizonOf(well);
        const power = powerOf(well);
        for (let i = 0; i < bodies.length && tears < TEAR_PER_STEP; i++) {
            const b = bodies[i];
            if (!tearable(b, well) || b.customMeta.nextTearAt > state.stepCounter) continue;
            const size = Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y);
            const range = TEAR_TIDAL * Math.sqrt(size * power);
            if (well.x < b.bounds.min.x - range || well.x > b.bounds.max.x + range
                || well.y < b.bounds.min.y - range || well.y > b.bounds.max.y + range) continue;
            if (tearStroke(b, well, horizon, range)) tears++;
        }
    }
}

// Is b a loose stroke a whirlpool may tear?
function tearable(b, well) {
    const meta = b.customMeta;
    return !b.isStatic && !!meta && meta.isStroke === true && !!meta.localPoints && !meta.consumed && !meta.isHero
        && b !== well.anchorBody;
}

// Tears the stretch of stroke b nearest the core off, when it is within range. Returns whether it did.
function tearStroke(b, well, horizon, range) {
    const pts = worldStrokePoints(b);
    const along = [0]; // how far along the stroke each point is
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const total = along[along.length - 1];
    // The point of it nearest the core
    let gap = Infinity;
    let s = 0;
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const c = pts[i + 1];
        const len = along[i + 1] - along[i];
        const t = len > 0 ? Math.max(0, Math.min(1, ((well.x - a.x) * (c.x - a.x) + (well.y - a.y) * (c.y - a.y)) / (len * len))) : 0;
        const d = Math.hypot(well.x - (a.x + (c.x - a.x) * t), well.y - (a.y + (c.y - a.y) * t));
        if (d < gap) {
            gap = d;
            s = along[i] + len * t;
        }
    }
    gap = Math.max(0, gap - (b.customMeta.thickness || 10) / 2);
    if (gap > range) return false;
    const piece = Math.max(horizon * TEAR_SHORTEST, gap * TEAR_PIECE);
    let from = Math.max(0, Math.min(total - piece, s - piece / 2));
    let to = Math.min(total, from + piece);
    if (from < piece * TEAR_LEAVES) from = 0;
    if (total - to < piece * TEAR_LEAVES) to = total;
    if (from === 0 && to === total) return false; // short enough to go in whole
    // The stroke's points from distance s0 to s1 along it
    const stretch = (s0, s1) => {
        const out = [];
        for (let i = 0; i < pts.length - 1; i++) {
            const a = along[i];
            const c = along[i + 1];
            if (c < s0 || a > s1 || c === a) continue;
            const p = pts[i];
            const q = pts[i + 1];
            const at = k => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
            if (out.length === 0) out.push(at(Math.max(0, (s0 - a) / (c - a))));
            out.push(at(Math.min(1, (s1 - a) / (c - a))));
        }
        return out;
    };
    const runs = [];
    if (from > 0) runs.push({ pts: stretch(0, from), fromStart: true, toEnd: false });
    const torn = { pts: stretch(from, to), fromStart: from === 0, toEnd: to === total, torn: true };
    runs.push(torn);
    if (to < total) runs.push({ pts: stretch(to, total), fromStart: false, toEnd: true });
    const color = b.customMeta.color || '#a78bfa';
    const pieces = [];
    let swung = null;
    for (const run of runs) {
        const p = run.pts.length >= 2 ? strokePiece(b, run.pts, run.fromStart, run.toEnd) : null;
        if (!p) {
            if (run.torn) return false;
            continue;
        }
        carryMotion(b, p);
        // As slippery and bouncy as the stroke was (a new stroke takes the sliders'), in its collision group
        if (!materialOf(b)) {
            p.friction = b.friction;
            p.frictionStatic = b.frictionStatic;
            p.restitution = b.restitution;
        }
        p.collisionFilter = { ...b.collisionFilter };
        p.customMeta = { ...p.customMeta, color, wasConsumed: true, derived: true, nextTearAt: state.stepCounter + TEAR_GAP };
        if (run.torn) swung = p;
        pieces.push(p);
    }
    // The torn piece swings round the hole the way it spins, as it falls in
    const spin = Math.sign(spinOf(well));
    if (swung && spin !== 0) {
        const dx = swung.position.x - well.x;
        const dy = swung.position.y - well.y;
        const d = Math.hypot(dx, dy) || 1;
        const want = TEAR_SWING * ORBIT_SPEED * Math.sqrt(powerOf(well));
        // (sideways as pullOf swirls what it pulls)
        const ux = (dy / d) * spin;
        const uy = (-dx / d) * spin;
        const round = swung.velocity.x * ux + swung.velocity.y * uy;
        if (round < want) Body.setVelocity(swung, { x: swung.velocity.x + ux * (want - round), y: swung.velocity.y + uy * (want - round) });
    }
    const joints = Composite.allConstraints(world).filter(c => c.bodyA === b || c.bodyB === b);
    const moved = joints.map(c => reattach(c, [b], pieces)).filter(Boolean);
    consumeBodies([b], false);
    worldAdd([...pieces, ...moved]);
    // Dust spirals in from where it tore
    const name = b.customMeta.material || 'plain';
    [from > 0 ? from : null, to < total ? to : null].forEach(cut => {
        if (cut === null) return;
        const p = stretch(cut, cut)[0];
        if (p) breakDebris(name, p, color, well, 0.25);
    });
    return true;
}

// ---- A starving hole reaches further --------------------------------------------------------------
// Pieces wedged against each other around a hole hold each other just outside its horizon, and a harder
// pull only wedges them tighter. So a hole with matter in its disc and nothing eaten for a while reaches
// out: further each step, until it touches something, and takes a bite of that (a small thing whole).
// It goes on, a bite at a time from whatever is nearest, until matter comes to its core again.
// well.hungry: steps in a row with matter in the disc and nothing eaten; well.grown: px it reaches past
// its horizon now (render/effects.js draws a ring there); well.chewing, on a hole that eats ground: steps
// its reach still holds after a far bite of something fixed (holes/ground.js). None of them is saved.
const STARVE_AFTER = 30; // hungry steps before it starts to reach: half a second
const STARVE_AGAIN = 8; // hungry steps from one far bite to the next
const STARVE_GROW = 0.5; // px a step
const STARVE_EASE = 1; // px a step back, once it is fed at its core or its disc is empty

// How far out a starving hole reaches at most: its disc, smaller for a weak hole (it pulls about twice as
// hard as gravity there)
function starveRange(well) {
    return discOf(well) * Math.min(1, powerOf(well));
}

// How far from its core the hole reaches this step (called once a step). holds: its reach stays where it
// is (a hole that eats ground, chewing on its last far bite of something fixed)
function starvingReach(well, horizon, holds = false) {
    if (well.orbits) return horizon; // a hole of clean orbits takes only what comes to its core: what circles it is left to circle
    const hungry = well.hungry || 0;
    let grown = well.grown || 0;
    if (hungry === 0) grown = Math.max(0, grown - STARVE_EASE);
    else if (!holds && hungry >= (grown > 0 ? STARVE_AGAIN : STARVE_AFTER)) {
        grown = Math.min(Math.max(0, starveRange(well) - horizon), grown + STARVE_GROW);
    }
    well.grown = grown;
    return horizon + grown;
}

// Is this fixed thing bitten piece by piece (terrain always is), or small enough to go whole?
function fixedIsBig(b, horizon) {
    return isGround(b) || Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y) > horizon * 2.4;
}

export function swallowIntoWells(bodies) {
    tidalStep(bodies);
    tearStep(bodies);
    let bites = null; // { body, well, d2 } for everything inside a horizon
    let bitten = null;
    let starved = null; // { well, horizon, body, gap, big }: what each starving hole reaches for
    for (let w = 0; w < state.attractors.length; w++) {
        const well = state.attractors[w];
        if (well.mode !== 'pull' || !well.swallow) continue;
        const horizon = horizonOf(well);
        const h2 = horizon * horizon;
        // A hole that eats ground (holes/ground.js) bites fixed things too. They don't fall in, so they
        // count as matter in its disc, and its starving reach is what gets to them: after each far bite
        // of something fixed it chews for a while (well.chewing: steps left), its reach holding still.
        const eatsFixed = well.eatsGround === true;
        const chewing = eatsFixed && well.chewing > 0;
        if (chewing) well.chewing--;
        const reach = starvingReach(well, horizon, chewing);
        const near = starveRange(well);
        const hunts = reach > horizon && well.hungry >= STARVE_AGAIN; // may it take a far bite this step?
        let close = false; // is there matter in its disc?
        let prey = null; // the nearest thing past the horizon and within reach
        let preyGap = reach;
        let preyBig = false;
        let fixedNear = null; // the fixed things a far bite would reach: body, gap, body, gap...
        for (let i = 0; i < bodies.length; i++) {
            const b = bodies[i];
            if (b.isStatic) {
                if (!eatsFixed) continue;
                const fmeta = b.customMeta || {};
                // (never the arena's own walls and floor)
                if (fmeta.consumed || fmeta.isArenaBound || b === well.anchorBody) continue;
                const waits = fmeta.nextBiteAt > state.stepCounter;
                if (waits && close) continue;
                const farBite = hunts && !chewing;
                const pad = !close ? near : farBite ? reach + horizon * 0.4 : horizon;
                let gap;
                if (fmeta.terrain && fmeta.terrain.fill === true && fmeta.isStroke) {
                    // Ground is the earth under it too: a hole deep inside a hill touches it
                    gap = earthGap(b, well.x, well.y, pad);
                    if (gap === Infinity) continue;
                } else {
                    if (!(well.x > b.bounds.min.x - pad && well.x < b.bounds.max.x + pad
                        && well.y > b.bounds.min.y - pad && well.y < b.bounds.max.y + pad)) continue;
                    gap = distanceToBody(b, well);
                }
                if (gap <= near) close = true;
                if (waits) continue;
                if (gap <= horizon) {
                    // The core touches it: a bite where it touches, or all of a small thing
                    if (fixedIsBig(b, horizon)) (bitten || (bitten = new Map())).set(b, { well, horizon });
                    else (bites || (bites = [])).push({ body: b, well, d2: gap * gap });
                } else if (farBite) {
                    if (gap < reach + horizon * 0.4) (fixedNear || (fixedNear = [])).push(b, gap);
                    if (gap < preyGap) {
                        prey = b;
                        preyGap = gap;
                        preyBig = true;
                    }
                }
                continue;
            }
            const meta = b.customMeta || {};
            if (meta.consumed || meta.isHero || b === well.anchorBody) continue; // the golden ball is too dense to eat
            // A big solid touching the core loses a bite where it touches, a few times a second
            const isBig = !meta.isJellyNode && !meta.isFluid
                && Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y) > horizon * 2.4;
            if (isBig) {
                const waits = meta.nextBiteAt > state.stepCounter;
                // How far it is matters only for a body that could be bitten now, or until the disc is
                // known not to be empty
                const pad = !close ? near : hunts ? reach : horizon;
                if ((!waits || !close)
                    && well.x > b.bounds.min.x - pad && well.x < b.bounds.max.x + pad
                    && well.y > b.bounds.min.y - pad && well.y < b.bounds.max.y + pad) {
                    const gap = distanceToBody(b, well);
                    if (gap <= near) close = true;
                    if (waits) continue;
                    if (gap <= horizon) (bitten || (bitten = new Map())).set(b, { well, horizon });
                    else if (hunts && gap < preyGap) {
                        prey = b;
                        preyGap = gap;
                        preyBig = true;
                    }
                }
                continue;
            }
            // Closest point of this step's path, so fast bodies can't skip over the core
            const prev = prevPosition(b);
            const px = prev.x;
            const py = prev.y;
            const sx = b.position.x - px;
            const sy = b.position.y - py;
            const len2 = sx * sx + sy * sy;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((well.x - px) * sx + (well.y - py) * sy) / len2)) : 1;
            const dx = well.x - (px + sx * t);
            const dy = well.y - (py + sy * t);
            const d2 = dx * dx + dy * dy;
            if (d2 < h2) (bites || (bites = [])).push({ body: b, well, d2 });
            else {
                if (d2 < near * near) close = true;
                if (hunts && d2 < preyGap * preyGap) {
                    prey = b;
                    preyGap = Math.sqrt(d2);
                    preyBig = false;
                }
            }
        }
        well.hungry = close ? (well.hungry || 0) + 1 : 0;
        if (prey) (starved || (starved = [])).push({ well, horizon, body: prey, gap: preyGap, big: preyBig, fixedNear });
    }
    const fed = new Set(); // the holes that ate at their core this step
    if (bitten) {
        bitten.forEach(({ well, horizon }, b) => {
            // (a bite of terrain replaces every stroke along that earth: the others are gone by their turn)
            if (b.customMeta && b.customMeta.consumed) return;
            if (biteBody(b, well, horizon)) fed.add(well);
        });
    }

    // Fluid goes down all at once; any other object one piece per step, the one closest to its hole
    const eaten = [];
    if (bites) {
        const closest = new Map();
        bites.forEach(bite => {
            if (isDrop(bite.body)) {
                eaten.push(bite);
                return;
            }
            const key = objectOf(bite.body);
            const prev = closest.get(key);
            if (!prev || bite.d2 < prev.d2) closest.set(key, bite);
        });
        eaten.push(...closest.values());
        eaten.forEach(x => fed.add(x.well));
    }
    // A starving hole that got nothing at its core takes its far bite. It stays hungry (1, not 0): it keeps
    // its reach, and the next far bite follows STARVE_AGAIN steps later
    if (starved) {
        starved.forEach(({ well, horizon, body, gap, big, fixedNear }) => {
            if (fed.has(well) || (body.customMeta && body.customMeta.consumed)) return;
            if (body.isStatic) {
                // Something fixed is nearest: one round bite out of every fixed thing that near, so a
                // crater grows evenly through walls, terrain and what stands on it
                let ate = false;
                for (let i = 0; i < fixedNear.length; i += 2) {
                    const o = fixedNear[i];
                    if (fixedNear[i + 1] > gap + horizon * 0.4 || (o.customMeta && o.customMeta.consumed)) continue;
                    if (fixedIsBig(o, horizon)) ate = biteBody(o, well, horizon, gap) || ate;
                    else {
                        const ometa = o.customMeta || {};
                        breakDebris(ometa.material || 'plain', o.position, ometa.color || '#a78bfa', well, 0.3);
                        eaten.push({ body: o, well });
                        ate = true;
                    }
                }
                if (ate) {
                    well.hungry = 1;
                    well.chewing = FIXED_FAR_GAP;
                }
                return;
            }
            if (big) {
                // (a whirlpool tears off the stretch of a stroke it reaches, which falls in)
                const tears = well.whirls === true && !well.orbits && tearable(body, well) && tearStroke(body, well, horizon, Infinity);
                if (tears || biteBody(body, well, horizon, gap)) well.hungry = 1;
                return;
            }
            const meta = body.customMeta || {};
            // Its dust spirals into the core, so it is seen to go there
            if (!isDrop(body)) breakDebris(meta.material || 'plain', body.position, meta.color || '#a78bfa', well, 0.3);
            eaten.push({ body, well });
            well.hungry = 1;
        });
    }
    fed.forEach(well => { well.hungry = 0; });
    if (eaten.length === 0) return;
    consumeBodies(eaten.map(x => x.body), false);
    eaten.forEach(x => {
        // (a fixed thing a ground-eating hole ate whole: nothing is reeled in, and Rewind hears of it)
        if (x.body.isStatic) noteFixedSwap([x.body], []);
        else reelInNeighbours(x.body, x.well);
    });
    eaten.forEach(x => noteMeal(x.well, x.body.isStatic ? fixedMeal(x.body, x.body.area) : x.body, x.body.area, x.body.position));
    if (eaten.some(x => x.body.customMeta.isJellyNode)) {
        // What is left of a bitten jelly closes up; scraps too small to be a jelly go down too
        const crumbs = refreshJellyMembers();
        if (crumbs.length > 0) {
            consumeBodies(crumbs, false);
            refreshJellyMembers();
        }
    }
    const solid = eaten.find(x => !x.body.customMeta.isFluid);
    const now = performance.now();
    if (solid && now - lastGulpAt > 140) {
        lastGulpAt = now;
        const b = solid.body;
        burstSparks(b.position.x, b.position.y, 6, ['#c4b5fd', '#f472b6', '#818cf8', b.customMeta.color || '#a78bfa'], 2.5);
        // (the sound of a meal is holes/voice.js's: a sliding note as big as what went down)
    }
}
