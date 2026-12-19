// Fire on a wooden pulley rope (docs/pulleys.md, section 7; stage 4). A rope has no body and no cells, so fire reaches
// it by a rule of its own, run in the materials tick (materials.js stepMaterials) and by the blowtorch
// (tools/blowtorch.js), the way the game decides a body catches:
//
// - Catching: points along the rope, one every POINT_EVERY px, are each as hot as what burns near them: a fire (the
//   cells heat.js gatherFires found in this radiant pass: burning bodies and drops of fuel, their flames and their
//   plume), lava or a red-hot thing within HOT_REACH, the blowtorch's flame. Its hottest point cooks it as a body's
//   hottest cell cooks a body: above wood's lighting point it cooks by how much hotter it is, below it forgets its
//   cooking, and it catches at the hottest point once it has a stick's share (a rope counts as a stick ROPE_THICK px
//   thick: wood's cook × ROPE_THICK / 28, about a second in a wood fire's flames).
// - Burning: the fire runs both ways along the rope from where it caught, as fast as wood's flames lick its cells
//   (js/matter/cell-rules.js: up 40 px a second, sideways 12, down 4, by the way the rope runs there), and the place
//   it caught parts after wood's burnTime × ROPE_THICK seconds (4.8). The rope then leaves the world: its two ends
//   are drawn falling away charred (pulley-joints.js noteSnapped), and it goes on fire's list of joints let go
//   (burning.js letGoRope), so Rewind brings it back. Its own fire is then blank: what is left of it is drawing, and
//   anything else that puts it back (Redo) puts back the rope as it was made.
// - Passing it on: the burning stretch heats what it is tied to, once the fire reaches a tie, and the things it
//   crosses, as a small flame held to them (the blowtorch's sum, at ROPE_POWER), so it can serve as a fuse.
// - What it keeps (where it is alight, how far it has burnt, how far it has cooked) is on the joint's customMeta,
//   declared in js/matter/state.js (the rope group), which Rewind, Retry and saves use. Rewind and Retry set it on a
//   rope out of the world too (erased with its load, undone): the ropes that have had fire are kept in `fired`.
//
// A plain rope (no customMeta.ropeKind) is left alone: nothing here looks at it. Water doesn't put a rope out (the plan
// doesn't say it should, and a rope touches nothing: drops pass through it). One fire to a rope: a second place
// that gets hot while it burns doesn't start another.
//
// What decides that a rope catches, how its fire moves and where it parts uses only + − × / and Math.sqrt
// (physics/pulleys.js shapePointAt), so it is the same on every device.
import { Composite, world } from '../core/engine.js';
import { rewindGroup, retryOf } from '../matter/state.js';
import { MATERIALS } from '../matter/tables.js';
import { letGoRope, ropesPartedBack } from './burning.js';
import { cellRulesOf } from './cell-rules.js';
import { addHeatAt, gridable, heatAtPoint } from './grid.js';
import { DT, heatStoreOf, lastFireCells } from './heat.js';
import { isPulley } from './joint-bodies.js';
import { noteSnapped, pulleysInWorld, ropeNearestOf, ropeShapeOfJoint, wakeRope } from './pulley-joints.js';
import { shapePointAt } from './pulleys.js';
import { pointInBody } from './queries.js';

export const WOOD = 'wood'; // customMeta.ropeKind of a wooden rope
const ROPE_THICK = 8; // px: a rope lights and burns through as a wooden stick this thick does
const BLOCK_THICK = 28; // px: the thickness a material's cook is given for (materials.js)
const POINT_EVERY = 24; // px of rope between the points that are tested for heat
const HEAT_EVERY = 8; // px between the points of a burning stretch that heat what they cross
const TIE_REACH = 4; // px: the fire is at a tie once it is this close to the rope's end
const ROPE_POWER = 0.3; // a burning stretch heats what it crosses as the blowtorch does, at this power (the torch: 0.9)

const wood = () => MATERIALS.wood;
// What a rope has to cook to catch: a ROPE_THICK px stick's share
const cookShare = () => (wood().cook * ROPE_THICK) / BLOCK_THICK;
// Seconds from catching until the place it caught parts: as long as a ROPE_THICK px stick of wood burns
const partTime = () => wood().burnTime * ROPE_THICK;

export const isWoodRope = c => isPulley(c) && c.customMeta.ropeKind === WOOD;

const at = { x: 0, y: 0, ux: 0, uy: 0 };

// The wooden ropes that have cooked or caught since the world started over, in or out of it (a rope erased with its
// load, an undone one): Rewind and Retry set their fire too, so one put back later by Undo is as the moment is
// (and the cables a current has warmed: physics/rope-cable.js keepRopeState, so their heat is kept the same way)
const fired = new Set();
const hasFire = m => !!m.ropeLit || m.ropeCook > 0;
const hasState = m => hasFire(m) || m.ropeHeat > 0; // (anything of the rope group on it: fire, or a cable's heat)

// A rope with state of the rope group that isn't fire (a cable's heat): kept with the ones that have had fire
export function keepRopeState(c) {
    fired.add(c);
}

// Is a wooden rope in the world alight, or cooking towards it? (The level AI waits for it: materials.js reactionsRunning.)
export function ropesAlight() {
    const list = pulleysInWorld();
    for (let i = 0; i < list.length; i++) {
        const m = list[i].customMeta;
        if (m.ropeKind === WOOD && hasFire(m)) return true;
    }
    return false;
}

// ---- Catching ------------------------------------------------------------------------------------------------

// Rope c's hottest point has heat `heat`, u px along it (from its first tie), for dt seconds: it cooks, or forgets
// its cooking, and catches there once it has its share. Returns true when it caught.
export function cookRope(c, heat, u, dt) {
    const m = c.customMeta;
    if (m.ropeLit) return false;
    const w = wood();
    if (heat > w.ignite) {
        m.ropeCook = (m.ropeCook || 0) + (heat - w.ignite) * dt;
        fired.add(c);
        if (m.ropeCook >= cookShare()) {
            lightRope(c, u);
            return true;
        }
    } else if (m.ropeCook > 0) m.ropeCook = Math.max(0, m.ropeCook - (rules ? rules.COOK_FADES : 0.1) * dt * cookShare());
    return false;
}

function lightRope(c, u) {
    const m = c.customMeta;
    m.ropeLit = true;
    fired.add(c);
    m.ropeLitAt = u;
    m.ropeLo = u;
    m.ropeHi = u;
    m.ropeBurnt = 0;
    m.ropeCook = 0;
    wakeRope(c);
}

// The test points of a rope of length L: u px from its first tie, the middles of POINT_EVERY px pieces
function pointCount(L) {
    return Math.max(1, Math.ceil(L / POINT_EVERY));
}

let rules = null; // materials.js's reach of fire, lava and hot things (set by each stepRopeFire)

// How hot what burns near (x, y) makes it: the hottest of the fires (their flames and their plume), lava and red-hot
// things near it. hot: [bodies] (lava drops and hot things near the rope this pass)
function heatAt(x, y, cells, hot, up) {
    const R = rules;
    let best = 0;
    for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (!(c.size > 0)) continue;
        const share = Math.min(1, c.size / R.CELL_FULL);
        const root = Math.sqrt(c.fire);
        const reach = Math.max(R.HOT_REACH, R.FIRE_REACH * root);
        const dx = Math.max(0, c.x0 - x, x - c.x1);
        const dy = Math.max(0, c.y0 - y, y - c.y1);
        const gap = Math.sqrt(dx * dx + dy * dy);
        let k = gap < reach ? 1 - (gap / reach) * (gap / reach) : 0;
        let plume = 0;
        if (up) {
            const rise = R.PLUME * root;
            const across = up.vertical ? x >= c.x0 && x <= c.x1 : y >= c.y0 && y <= c.y1;
            const along = up.vertical ? (up.up < 0 ? c.y0 - y : y - c.y1) : (up.up < 0 ? c.x0 - x : x - c.x1);
            if (across && along > -R.HOT_REACH && along < rise) plume = 1 - Math.max(0, along) / rise;
            // (flames rise: under a fire, only its glow)
            const beneath = up.vertical ? (up.up < 0 ? y - c.y1 : c.y0 - y) : (up.up < 0 ? x - c.x1 : c.x0 - x);
            if (beneath > 0) k *= R.FLAME_DOWN;
        }
        const e = c.heat * share * Math.min(1, Math.max(k * R.FLAMES_SHINE, plume));
        if (e > best) best = e;
    }
    for (let i = 0; i < hot.length; i++) {
        const b = hot[i];
        const meta = b.customMeta;
        let gap, heat;
        if (meta.fluidKind === 'lava') {
            const dx = x - b.position.x, dy = y - b.position.y;
            gap = Math.sqrt(dx * dx + dy * dy) - (b.circleRadius || 0);
            heat = R.LAVA_HEAT;
        } else {
            const bb = b.bounds;
            const dx = Math.max(0, bb.min.x - x, x - bb.max.x);
            const dy = Math.max(0, bb.min.y - y, y - bb.max.y);
            gap = Math.sqrt(dx * dx + dy * dy);
            heat = meta.heat || 0;
        }
        if (gap >= R.HOT_REACH) continue;
        const e = heat * (1 - Math.max(0, gap) / R.HOT_REACH);
        if (e > best) best = e;
    }
    return best;
}

// The rope's test points' places this tick, and the box round them
const pts = [];
const box = { x0: 0, y0: 0, x1: 0, y1: 0 };
function placePoints(c, shape) {
    const L = c.length;
    const n = pointCount(L);
    const scale = L > 0 ? shape.length / L : 1;
    while (pts.length < n) pts.push({ x: 0, y: 0, u: 0 });
    pts.length = n;
    box.x0 = box.y0 = Infinity;
    box.x1 = box.y1 = -Infinity;
    for (let k = 0; k < n; k++) {
        const u = ((k + 0.5) * L) / n;
        shapePointAt(shape, u * scale, at);
        const p = pts[k];
        p.x = at.x;
        p.y = at.y;
        p.u = u;
        if (at.x < box.x0) box.x0 = at.x;
        if (at.x > box.x1) box.x1 = at.x;
        if (at.y < box.y0) box.y0 = at.y;
        if (at.y > box.y1) box.y1 = at.y;
    }
}

// ---- Burning -------------------------------------------------------------------------------------------------

// How fast the fire runs along the rope where it is going (ux, uy: the way the front moves), px a second: wood's
// flames' lick, up, sideways or down by the way it runs against gravity (sideways all along with no gravity)
function frontSpeed(ux, uy, up) {
    const lick = cellRulesOf(WOOD).burning.lick;
    if (!up) return lick.side;
    const w = up.vertical ? uy * up.up : ux * up.up; // (1: straight up, −1: straight down)
    return w >= 0 ? lick.side + (lick.up - lick.side) * w : lick.side + (lick.down - lick.side) * -w;
}

const heated = new Set();

// Heats body b at (x, y) as a small flame held to it for dt seconds (the blowtorch's sum)
function heatFrom(b, x, y, dt, isBurning) {
    const meta = b.customMeta;
    const mat = meta && meta.material ? MATERIALS[meta.material] : null;
    if (!mat || meta.consumed || meta.isFluid || isBurning(b) || heated.has(b)) return;
    heated.add(b);
    const flame = wood().burnHeat;
    const own = gridable(b) ? heatAtPoint(b, x, y) : meta.heat || 0;
    if (own >= flame) return;
    addHeatAt(b, x, y, (flame - own) * Math.min(0.5, (ROPE_POWER * dt) / heatStoreOf(b, mat)), flame);
}

// One tick of a burning rope: its fronts move, it heats what it is tied to and what it crosses; true once the place
// it caught has burnt through
function burnRope(c, shape, dt, up, bodies, isBurning) {
    const m = c.customMeta;
    const L = c.length;
    const scale = L > 0 ? shape.length / L : 1;
    m.ropeBurnt = (m.ropeBurnt || 0) + dt;
    let lo = m.ropeLo || 0, hi = m.ropeHi || 0;
    if (lo > 0) {
        shapePointAt(shape, lo * scale, at);
        lo = Math.max(0, lo - frontSpeed(-at.ux, -at.uy, up) * dt);
    }
    if (hi < L) {
        shapePointAt(shape, hi * scale, at);
        hi = Math.min(L, hi + frontSpeed(at.ux, at.uy, up) * dt);
    }
    m.ropeLo = lo;
    m.ropeHi = hi;
    // What it is tied to, once the fire is there, and what the burning stretch crosses
    heated.clear();
    if (lo <= TIE_REACH && c.bodyA) {
        shapePointAt(shape, 0, at);
        heatFrom(c.bodyA, at.x, at.y, dt, isBurning);
    }
    if (hi >= L - TIE_REACH && c.bodyB) {
        shapePointAt(shape, shape.length, at);
        heatFrom(c.bodyB, at.x, at.y, dt, isBurning);
    }
    const n = Math.max(1, Math.ceil((hi - lo) / HEAT_EVERY));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const stretch = [];
    for (let k = 0; k <= n; k++) {
        shapePointAt(shape, (lo + ((hi - lo) * k) / n) * scale, at);
        stretch.push(at.x, at.y);
        if (at.x < x0) x0 = at.x;
        if (at.x > x1) x1 = at.x;
        if (at.y < y0) y0 = at.y;
        if (at.y > y1) y1 = at.y;
    }
    const p = { x: 0, y: 0 };
    for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        const meta = b.customMeta;
        if (!meta || !meta.material || meta.isFluid || meta.consumed || heated.has(b)) continue;
        const bb = b.bounds;
        if (bb.max.x < x0 || bb.min.x > x1 || bb.max.y < y0 || bb.min.y > y1) continue;
        for (let k = 0; k < stretch.length; k += 2) {
            p.x = stretch[k];
            p.y = stretch[k + 1];
            if (pointInBody(b, p)) {
                heatFrom(b, p.x, p.y, dt, isBurning);
                break;
            }
        }
    }
    return m.ropeBurnt >= partTime();
}

// ---- The materials tick ----------------------------------------------------------------------------------------

// Each materials tick (materials.js stepMaterials, after the radiant pass): wooden ropes cook on radiant ticks
// (radiant: the fires heat.js gathered are this pass's; dt: the seconds since the last radiant pass), and the
// burning ones burn every tick. reach: materials.js's numbers for fire, lava and hot things (HOT_REACH, FIRE_REACH,
// PLUME, CELL_FULL, FLAMES_SHINE, FLAME_DOWN, LAVA_HEAT, HOT_GLOWS, COOK_FADES); up: heat.js upward(); all: the
// bodies in the world this tick; isBurning: materials.js's.
const parted = [];
export function stepRopeFire(all, radiant, radiantDt, reach, up, isBurning) {
    const list = pulleysInWorld();
    if (list.length === 0) return;
    rules = reach;
    let cells = null;
    let hotAll = null;
    parted.length = 0;
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.customMeta.ropeKind !== WOOD) continue;
        const m = c.customMeta;
        if (!m.ropeLit && !radiant) continue;
        const shape = ropeShapeOfJoint(c);
        if (!shape) continue; // (waiting: a body of it is out of the world)
        if (m.ropeLit) {
            fired.add(c); // (one loaded alight from a save has not been through lightRope)
            if (burnRope(c, shape, DT, up, all, isBurning)) parted.push([c, shape]);
            continue;
        }
        // Its hottest point, from the fires, lava and hot things near it
        if (cells === null) {
            cells = lastFireCells();
            hotAll = [];
            for (let j = 0; j < all.length; j++) {
                const b = all[j];
                const meta = b.customMeta;
                if (!meta || meta.consumed) continue;
                if (meta.fluidKind === 'lava' || (meta.material && !isBurning(b) && (meta.heat || 0) >= reach.HOT_GLOWS && !meta.terrain)) hotAll.push(b);
            }
        }
        placePoints(c, shape);
        const hot = [];
        const R = reach.HOT_REACH;
        for (let j = 0; j < hotAll.length; j++) {
            const bb = hotAll[j].bounds;
            if (bb.max.x >= box.x0 - R && bb.min.x <= box.x1 + R && bb.max.y >= box.y0 - R && bb.min.y <= box.y1 + R) hot.push(hotAll[j]);
        }
        let peak = 0, where = 0;
        if (cells.length > 0 || hot.length > 0) {
            for (let k = 0; k < pts.length; k++) {
                const h = heatAt(pts[k].x, pts[k].y, cells, hot, up);
                if (h > peak) {
                    peak = h;
                    where = pts[k].u;
                }
            }
        }
        cookRope(c, peak, where, radiantDt);
    }
    for (const [c, shape] of parted) partRope(c, shape);
    parted.length = 0;
}

// The place it caught has burnt through: the rope parts there and leaves the world (Rewind brings it back, with its
// fire as it was then), its own fire blank
function partRope(c, shape) {
    const m = c.customMeta;
    const L = c.length;
    const scale = L > 0 ? shape.length / L : 1;
    noteSnapped(c, (m.ropeLitAt || 0) * scale, { burnt: true });
    letGoRope(c);
    wakeRope(c);
    rewindGroup('rope').blank(m);
    fired.delete(c);
}

// The blowtorch's flame on the ropes (tools/blowtorch.js torchStep, every materials tick it is held): flame, its heat;
// points, where it is; r, its reach. Each wooden rope cooks, dt seconds, at the point of its path nearest the flame (not
// at the test points: a small flame between two of them would miss it), as hot as a body that far from the flame.
export function torchRopes(points, r, flame, dt) {
    const list = pulleysInWorld();
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.customMeta.ropeKind !== WOOD || c.customMeta.ropeLit) continue;
        const shape = ropeShapeOfJoint(c);
        if (!shape) continue;
        // (passed by unless the flame is near the box round its ties and wheels)
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const n of shape.nodes) {
            const R = n.r < 0 ? -n.r : n.r;
            if (n.x - R < x0) x0 = n.x - R;
            if (n.x + R > x1) x1 = n.x + R;
            if (n.y - R < y0) y0 = n.y - R;
            if (n.y + R > y1) y1 = n.y + R;
        }
        if (x1 < points.minX - r || x0 > points.maxX + r || y1 < points.minY - r || y0 > points.maxY + r) continue;
        const toU = shape.length > 0 ? c.length / shape.length : 1;
        let peak = 0, where = 0;
        for (const q of points.at) {
            const near = ropeNearestOf(c, q);
            if (!near || near.d > r) continue;
            const h = flame * (1 - (0.6 * near.d) / r);
            if (h > peak) {
                peak = h;
                where = near.s * toU;
            }
        }
        if (peak > wood().ignite) cookRope(c, peak, where, dt);
    }
}

// The burning stretch of rope c for drawing, in px along its path from its first tie: { lo, hi, at, burnt (0 to 1:
// how far the place it caught has burnt through) }, or null when it isn't burning
export function ropeFireOf(c, pathLength) {
    const m = c.customMeta;
    if (!m.ropeLit) return null;
    const scale = c.length > 0 ? pathLength / c.length : 1;
    return { lo: (m.ropeLo || 0) * scale, hi: (m.ropeHi || 0) * scale, at: (m.ropeLitAt || 0) * scale, burnt: Math.min(1, (m.ropeBurnt || 0) / partTime()) };
}

// ---- Rewind and Retry ------------------------------------------------------------------------------------------
// (kept with the material group's snapshot: materials.js materialSnapshot; the rows are the rope group's, declared in
// js/matter/state.js)

// The ropes that have fire (wooden ones) or heat (cables): in the world (in its order), then those out of it that have
// had either
function ropesWithFire() {
    const out = [];
    const list = pulleysInWorld();
    for (const c of list) if (hasState(c.customMeta)) out.push(c);
    if (fired.size > out.length) {
        const seen = new Set(out);
        for (const c of fired) if (!seen.has(c) && hasState(c.customMeta)) out.push(c);
    }
    return out;
}

// Every rope that has cooked, caught or been warmed by a current (out of the world too: `fired`), and its numbers
export function ropeFireSnapshot() {
    if (fired.size === 0 && pulleysInWorld().length === 0) return null;
    const group = rewindGroup('rope');
    const ropes = ropesWithFire();
    if (ropes.length === 0) return null;
    const values = new Float64Array(ropes.length * group.size);
    ropes.forEach((c, k) => group.keep(c.customMeta, values, k * group.size));
    return { ropes, values };
}

// Back to a snapshot (after Rewind has put back the ropes let go since: materials.js restoreMaterialSnapshot): the
// ropes in it as they were, every other one that has fire or heat, in the world or out of it, cold
export function restoreRopeFire(snap) {
    const group = rewindGroup('rope');
    const others = ropesWithFire();
    if (snap) {
        snap.ropes.forEach((c, k) => {
            group.putBack(c.customMeta, snap.values, k * group.size);
            fired.add(c);
        });
    }
    const kept = snap ? new Set(snap.ropes) : null;
    for (const c of others) {
        if (kept && kept.has(c)) continue;
        group.blank(c.customMeta);
        fired.delete(c);
    }
}

// A level's Retry, a cleared canvas (materials.js resetMaterialState): the ropes fire parted come back, and every rope
// is whole and cold again, those out of the world too
export function resetRopeFire() {
    ropesPartedBack();
    const reset = retryOf('rope');
    for (const c of Composite.allConstraints(world)) if (isPulley(c)) reset(c.customMeta);
    for (const c of fired) reset(c.customMeta);
    fired.clear();
}
