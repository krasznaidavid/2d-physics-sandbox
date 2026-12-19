// Electricity (docs/electricity.md): current and resistance. While a source (a battery) is in the world, every
// materials tick (materials.js, after the heat flows) this module
//   1. makes the circuit from what touches: every conducting body is a node, a two-ended body (a battery) two; every
//      two conductors touching (contacts), joined (joints) or fixed side by side is a branch of conductance
//      1 / (contact + half of each body's resistance), a body's resistance its length over its width and conducts;
//   2. joins the branches into groups (union-find, the lower root winning) and solves each group that holds a source:
//      Jacobi-preconditioned conjugate gradients in float64, started from each body's potential at the last tick
//      (volts), within a budget of branch-visits a tick (the same on every device), skipped when nothing changed;
//   3. heats what carries a current by I² R (a thin wire most), melts a thin metal piece through past its blowsAt,
//      and sets amps on every body a current runs through (drawing, sound, the level AI).
// It keeps nothing between ticks but volts, volts2 and amps on the bodies (js/matter/state.js, Rewind's 'electric'
// group). No random numbers. Without a source it costs one test a tick.
// A metal pulley rope, a cable (physics/rope-cable.js, docs/pulleys.md section 8), is a branch between the two bodies
// it is tied to, with a thin wire's resistance of its own: the I² R of that warms the cable (its ropeHeat), not its
// ends, and past its kind's blowsAt it melts through. A plain or wooden rope is no branch.
import { Body, Composite, Constraint, world, worldGenerators, worldSources } from '../core/engine.js';
import { state } from '../core/state.js';
import { idOf, kindOf, numbersOf } from '../matter/registry.js';
import { rewindGroup } from '../matter/state.js';
import { MATERIALS } from '../matter/tables.js';
import { contactPoints, eachContact, touchingAny } from './contacts.js';
import { along, cutAcross, pointAlong, spanOf, strokeAt, swapIn } from './burning.js';
import { addHeatAt, cellPoint, gridOf, syncGrid } from './grid.js';
import { applyMaterial, fixedLinks, setElectricHooks, takeAway } from './materials.js';
import { heatStoreOf, thicknessOf } from './heat.js';
import { isPulley } from './joint-bodies.js';
import { cableMaterial, cableResistance, cableStore, coolCables, heatBeforeCooling, meltCable, ropeConducts, ropeWaits, warmCable } from './rope-cable.js';
import { sparkBurst } from './sparks.js';
import { bodiesAndDrops, isDrop } from './drops/index.js';
import { eachDropPair } from './drops/particles.js';

// ---- Numbers ----------------------------------------------------------------------------------------------------
const R_CONTACT = 0.1; // the resistance where two things touch, against a compact piece of metal's 1
export const BATTERY_V = 6; // a battery of strength 1 pushes this many volts (the game's own units)
const BATTERY_R = 40; // and has this much resistance inside it: about a wire's, so a thin wire, not a thick one, takes
// most of a short circuit's heat (with a battery that holds its volts whatever is drawn, every wire of one length heats alike)
const TERMINAL = 0.25; // a battery's ends are its outer quarter at each end along its length; the middle insulates
export const FULL_AMPS = BATTERY_V / BATTERY_R; // what a short draws from a strength-1 battery (drawing, sound)
const BUDGET = 6000; // branch-visits of the solve a tick, over every live circuit
const TOLERANCE = 1e-6; // a solve is finished at this residual against what drives it
const KH = 0.07; // heat a tick from I² R, against a 40x40 block of wood's heat store
const WARMING = 2e-4; // heat a tick: a thin piece warming faster than this is still on its way to melting through
const TAU = 90; // ticks: a current heats a body towards its heating a tick times this, no further (what it sheds),
// so a thick wire on a strength-1 battery settles warm and a thin short one blows in under 2 s
// ---- The generator (stage 5) ----
const GEN_K = 40; // volts for each rad a step its joint's two bodies turn against each other (0.15: a battery's 6)
const GEN_MOST = 12; // volts at most (a strength-2 battery's)
const GEN_R = 40; // its resistance inside, a battery's
const GEN_LOAD = 0.02; // the current it gives slows its spin: this share a tick for each unit of power, ...
const GEN_LOAD_MOST = 0.05; // ...this share at most
const genAmps = new Map(); // generator joint -> the current it gave at the last tick (drawing and sound only)
// ---- Powered things (stage 4) ----
const LAMP_R = 30; // a lamp's resistance: on a strength-1 battery with short wires it draws 0.09 A, about 0.2 of power
const LAMP_FULL = 0.2; // the power a lamp is fully lit by
const COIL_R = 8; // an electromagnet's coil
const THIN = 6.5; // px: a metal piece this thin or thinner melts through past its blowsAt while a current runs
const STATIC_EVERY = 15; // ticks between looks for fixed conductors against a fixed battery

const CONDUCTS = numbersOf('conducts');

// How well a body carries a current (0: not at all): a drop by its own kind (water a little, acid well, lava some), a
// solid by its kind or, wet, by the water in it as water does, whichever is more. (Wet is read in tenths, so a body
// drying doesn't make its circuit solved again every tick.)
const WET_CONDUCTS = Math.max(0, CONDUCTS[idOf('water')] || 0);
function conductsOf(b) {
    const m = b.customMeta;
    if (!m || m.consumed) return 0;
    if (m.lamp || (m.magnet && m.magnet.electric)) return 1; // (their resistance is their own: LAMP_R, COIL_R)
    if (isDrop(b)) {
        const c = CONDUCTS[idOf(m.fluidKind)];
        return c > 0 ? c : 0;
    }
    if (!m.material) return 0;
    const c = CONDUCTS[idOf(m.material)];
    const own = c > 0 ? c : 0;
    const wet = m.wet > 0.05 ? (Math.round(m.wet * 10) / 10) * WET_CONDUCTS : 0;
    return own > wet ? own : wet;
}

// A body's resistance from one end to the other: its length over its width, over conducts
function resistanceOf(b, c) {
    const t = Math.max(1, thicknessOf(b));
    return Math.max(0.05, b.area / (t * t)) / c;
}

const isSource = b => !!(b.customMeta && b.customMeta.battery && !b.customMeta.consumed);

// Which end of a two-ended body (its long axis) a world point is on: 1 the + end, -1 the − end, 0 neither
function endOf(b, x, y) {
    const len = b.customMeta.battery.length || 56;
    // (the cosine and sine Box2D holds for the body; worked out only for one not in the engine yet)
    const r = b._b2;
    const c = r ? r.c : Math.cos(b.angle);
    const s = r ? r.s : Math.sin(b.angle);
    const along = (x - b.position.x) * c + (y - b.position.y) * s;
    if (along > len * TERMINAL) return 1;
    if (along < -len * TERMINAL) return -1;
    return 0;
}

// ---- The graph, made again each tick ----------------------------------------------------------------------------
const nodeOf = new Map(); // body -> its node (a battery: its + node; its − node is the next), -1: it doesn't conduct
let nodeBody = []; // node -> body
let nodeEnd = []; // node -> 0 for a plain conductor, 1 / -1 for a source's + / − end
let parent = new Int32Array(256);
let nodes = 0;
let eA = new Int32Array(1024), eB = new Int32Array(1024);
let eG = new Float64Array(1024), eRa = new Float64Array(1024), eRb = new Float64Array(1024);
let eX = new Float64Array(1024); // a branch's own resistance besides its ends' (an arc's: R_ARC and more), 0 for a touch
let eI = new Float64Array(1024); // the current along a branch this tick
const eRope = []; // branch -> the cable it is (its own resistance is eX, and its heat the cable's), or null
let edges = 0;
let nodeR = new Float64Array(256); // node -> its body's resistance (0: a source's end)
let nodeAmps = new Float64Array(256), nodeHeat = new Float64Array(256); // node -> the current through it, the heat it gets
const sources = []; // the sources met this tick, in the world's order: [body, + node, − node]

function grow(old, Make, n) {
    const out = new Make(Math.max(n, old.length * 2));
    out.set(old);
    return out;
}

function addNode(b, end) {
    const i = nodes++;
    if (i >= parent.length) {
        parent = grow(parent, Int32Array, i + 1);
        nodeR = grow(nodeR, Float64Array, i + 1);
        nodeAmps = grow(nodeAmps, Float64Array, i + 1);
        nodeHeat = grow(nodeHeat, Float64Array, i + 1);
    }
    parent[i] = i;
    nodeR[i] = 0;
    nodeBody[i] = b;
    nodeEnd[i] = end;
    return i;
}

// b's node (a source: its + end's), made the first time b is met this tick; -1 for a body that doesn't conduct
// (kept too: one look-up a body a tick, whatever it touches)
function nodeFor(b) {
    let i = nodeOf.get(b);
    if (i !== undefined) return i;
    if (isSource(b)) {
        i = addNode(b, 1);
        addNode(b, -1);
        join(i, i + 1); // (its two ends are one circuit through its inside)
        sources.push([b, i, i + 1, BATTERY_V * (b.customMeta.battery.strength || 1), BATTERY_R]);
    } else {
        const c = conductsOf(b);
        if (c > 0) {
            const m = b.customMeta;
            i = addNode(b, 0);
            nodeR[i] = m.lamp ? LAMP_R : m.magnet && m.magnet.electric ? COIL_R : resistanceOf(b, c);
        } else i = -1;
    }
    nodeOf.set(b, i);
    return i;
}

function find(i) {
    while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    return i;
}

function join(i, j) {
    const ri = find(i);
    const rj = find(j);
    if (ri !== rj) parent[ri < rj ? rj : ri] = ri < rj ? ri : rj;
}

// One branch per two nodes, however many contacts they touch by (a body is often several shapes in the engine).
// A cable is a branch of its own whatever else joins its two nodes (own): two cables side by side, or a cable
// beside a touch or a rod, share the current by their resistances, in whatever order they are walked.
const edgeKeys = new Set();

function addEdge(i, j, extra = 0, own = false) {
    if (!own) {
        const lo = i < j ? i : j;
        const hi = i < j ? j : i;
        const key = hi < 32768 ? lo * 32768 + hi : lo * 1073741824 + hi; // (a small integer while it can be: faster)
        if (edgeKeys.has(key)) return -1;
        edgeKeys.add(key);
    }
    if (edges >= eA.length) {
        eA = grow(eA, Int32Array, edges + 1);
        eB = grow(eB, Int32Array, edges + 1);
        eG = grow(eG, Float64Array, edges + 1);
        eRa = grow(eRa, Float64Array, edges + 1);
        eRb = grow(eRb, Float64Array, edges + 1);
        eX = grow(eX, Float64Array, edges + 1);
        eI = grow(eI, Float64Array, edges + 1);
    }
    const ra = nodeR[i];
    const rb = nodeR[j];
    eA[edges] = i;
    eB[edges] = j;
    eRa[edges] = ra;
    eRb[edges] = rb;
    eX[edges] = extra;
    eG[edges] = 1 / (R_CONTACT + extra + 0.5 * ra + 0.5 * rb);
    eRope[edges] = null;
    join(i, j);
    return edges++;
}

// A branch between a and b meeting them at world point (x, y), which picks a source's end (none on its casing)
function branch(a, b, x, y) {
    let i = nodeFor(a);
    if (i < 0) return;
    let j = nodeFor(b);
    if (j < 0) return;
    if (nodeEnd[i] !== 0) {
        if (nodeEnd[j] !== 0) return; // (two batteries end to end: not in this stage)
        const end = endOf(a, x, y);
        if (end === 0) return;
        if (end === -1) i++;
    } else if (nodeEnd[j] !== 0) {
        const end = endOf(b, x, y);
        if (end === 0) return;
        if (end === -1) j++;
    }
    addEdge(i, j);
}

const pts = [0, 0, 0, 0];
function visitContact(a, b, contact) {
    if (contact.sensor) return;
    const i = nodeFor(a);
    if (i < 0) return;
    const j = nodeFor(b);
    if (j < 0) return;
    const sa = nodeEnd[i] !== 0;
    const sb = nodeEnd[j] !== 0;
    if (!sa && !sb) {
        addEdge(i, j);
        return;
    }
    // A source: which of its ends each touching point is on (a bar across both ends: two branches, one each)
    const count = contactPoints(contact, pts);
    if (count === 0) {
        const other = sa ? b : a;
        branch(a, b, other.position.x, other.position.y);
        return;
    }
    const s = sa ? a : b;
    branch(a, b, pts[0], pts[1]);
    if (count === 2 && endOf(s, pts[2], pts[3]) !== endOf(s, pts[0], pts[1])) branch(a, b, pts[2], pts[3]);
}

// Fixed conductors against a fixed source's ends (two fixed bodies never touch in Box2D), looked for every few ticks:
// each part of a fixed conductor whose box reaches the source's box meets the ends that box spans along the source's
// length (near enough for fixed things: a stroke across both ends meets both)
let fixedPairs = [];
let poweredPairs = []; // [powered, conductor]: a fixed lamp or electromagnet against a fixed conductor it touches
let fixedStale = true; // (look again next tick: the world was put back, or a fixed piece blew)
const REACH = 3; // px
function findFixedPairs(all, srcs) {
    fixedPairs = [];
    for (const s of srcs) {
        if (!s.isStatic) continue;
        const sb = s.bounds;
        const len = s.customMeta.battery.length || 56;
        const c = Math.cos(s.angle);
        const sn = Math.sin(s.angle);
        for (const b of all) {
            if (b === s || !b.isStatic || conductsOf(b) === 0) continue;
            if (b.bounds.min.x > sb.max.x + REACH || b.bounds.max.x < sb.min.x - REACH) continue;
            if (b.bounds.min.y > sb.max.y + REACH || b.bounds.max.y < sb.min.y - REACH) continue;
            let plus = false;
            let minus = false;
            for (const part of b.parts.length > 1 ? b.parts.slice(1) : [b]) {
                const x0 = Math.max(part.bounds.min.x, sb.min.x - REACH), x1 = Math.min(part.bounds.max.x, sb.max.x + REACH);
                const y0 = Math.max(part.bounds.min.y, sb.min.y - REACH), y1 = Math.min(part.bounds.max.y, sb.max.y + REACH);
                if (x0 > x1 || y0 > y1) continue;
                let lo = Infinity;
                let hi = -Infinity;
                for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
                    const along = (x - s.position.x) * c + (y - s.position.y) * sn;
                    if (along < lo) lo = along;
                    if (along > hi) hi = along;
                }
                if (hi > len * TERMINAL) plus = true;
                if (lo < -len * TERMINAL) minus = true;
            }
            const at = len * (0.5 + TERMINAL) * 0.5; // (the middle of an end)
            if (plus) fixedPairs.push([s, b, s.position.x + c * at, s.position.y + sn * at]);
            if (minus) fixedPairs.push([s, b, s.position.x - c * at, s.position.y - sn * at]);
        }
    }
    // Fixed lamps and electromagnets against the fixed conductors they touch (no material: the heat model's links
    // don't hold them)
    poweredPairs = [];
    let powered = null;
    for (const p of all) {
        const m = p.customMeta;
        if (p.isStatic && m && !m.consumed && (m.lamp || (m.magnet && m.magnet.electric))) (powered || (powered = [])).push(p);
    }
    if (powered === null) return;
    for (const p of powered) {
        const pb = p.bounds;
        for (const b of all) {
            if (b === p || !b.isStatic || isSource(b) || conductsOf(b) === 0) continue;
            if (b.bounds.min.x > pb.max.x + REACH || b.bounds.max.x < pb.min.x - REACH) continue;
            if (b.bounds.min.y > pb.max.y + REACH || b.bounds.max.y < pb.min.y - REACH) continue;
            for (const part of b.parts.length > 1 ? b.parts.slice(1) : [b]) {
                if (part.bounds.min.x > pb.max.x + REACH || part.bounds.max.x < pb.min.x - REACH) continue;
                if (part.bounds.min.y > pb.max.y + REACH || part.bounds.max.y < pb.min.y - REACH) continue;
                poweredPairs.push([p, b]);
                break;
            }
        }
    }
}

// ---- The solve ---------------------------------------------------------------------------------------------------
let local = new Int32Array(256);
let V = new Float64Array(256), Rr = new Float64Array(256), Pp = new Float64Array(256), AP = new Float64Array(256);
let Dg = new Float64Array(256), Bs = new Float64Array(256);
const signatures = new Map(); // a live group's first source -> [signature, finished]

function sized(n) {
    if (local.length >= n) return;
    const k = n * 2;
    local = new Int32Array(k);
    V = new Float64Array(k);
    Rr = new Float64Array(k);
    Pp = new Float64Array(k);
    AP = new Float64Array(k);
    Dg = new Float64Array(k);
    Bs = new Float64Array(k);
}

const voltsOf = i => {
    const m = nodeBody[i].customMeta;
    const v = nodeEnd[i] === -1 ? m.volts2 : m.volts;
    return typeof v === 'number' ? v : NaN;
};

// The solve's residual and search direction at node i, carried between ticks on the body (NaN: none)
function cgOf(i) {
    const m = nodeBody[i].customMeta;
    const r = nodeEnd[i] === -1 ? m.cgR2 : m.cgR;
    const p = nodeEnd[i] === -1 ? m.cgP2 : m.cgP;
    cgPair[0] = typeof r === 'number' ? r : NaN;
    cgPair[1] = typeof p === 'number' ? p : NaN;
    return cgPair;
}
const cgPair = [0, 0];

function setCg(i, r, p) {
    const m = nodeBody[i].customMeta;
    if (nodeEnd[i] === -1) {
        m.cgR2 = r;
        m.cgP2 = p;
    } else {
        m.cgR = r;
        m.cgP = p;
    }
}

function setVolts(i, v) {
    const m = nodeBody[i].customMeta;
    if (nodeEnd[i] === -1) m.volts2 = v;
    else m.volts = v;
}

// Solves one live group (its root) within budget branch-visits; returns what it spent. ground: the node held at 0.
// resume: the circuit is the one the last tick's solve of it didn't finish, so its conjugate gradients carry on from
// the residual and direction kept on the bodies (restarted every tick, they would crawl: a heap of 600 pieces was at
// 1e-2 after 24 s); else it starts afresh from the potentials kept (volts)
function solveGroup(root, ground, budget, groupEdges, resume) {
    // Number the group's free nodes; the ground is held at 0
    let n = 0;
    for (let i = 0; i < nodes; i++) local[i] = find(i) === root && i !== ground ? n++ : -1;
    for (let k = 0; k < n; k++) {
        Dg[k] = 0;
        Bs[k] = 0;
    }
    for (let i = 0; i < nodes; i++) {
        const l = local[i];
        if (l < 0) continue;
        const v = voltsOf(i);
        V[l] = v === v ? v : 0;
    }
    for (const e of groupEdges) {
        const la = local[eA[e]];
        const lb = local[eB[e]];
        if (la >= 0) Dg[la] += eG[e];
        if (lb >= 0) Dg[lb] += eG[e];
    }
    // Each source: its inside conductance between its ends, and its push (a current from − to +)
    for (const [, plus, minus, volts, r] of sources) {
        if (find(plus) !== root) continue;
        const g = 1 / r;
        const push = volts / r;
        const lp = local[plus];
        const lm = local[minus];
        if (lp >= 0) {
            Dg[lp] += g;
            Bs[lp] += push;
        }
        if (lm >= 0) {
            Dg[lm] += g;
            Bs[lm] -= push;
        }
    }
    const inside = [];
    for (const [, plus, minus, , r] of sources) if (find(plus) === root) inside.push([local[plus], local[minus], 1 / r]);
    const apply = (x, out) => {
        for (let k = 0; k < n; k++) out[k] = Dg[k] * x[k];
        for (const e of groupEdges) {
            const la = local[eA[e]];
            const lb = local[eB[e]];
            if (la >= 0 && lb >= 0) {
                out[la] -= eG[e] * x[lb];
                out[lb] -= eG[e] * x[la];
            }
        }
        for (const [lp, lm, g] of inside) {
            if (lp >= 0 && lm >= 0) {
                out[lp] -= x[lm] * g;
                out[lm] -= x[lp] * g;
            }
        }
    };
    const visits = groupEdges.length + inside.length + n;
    let rz = 0;
    let rr = 0;
    let bb = 0;
    let spent = 0;
    if (resume) {
        for (let i = 0; i < nodes && resume; i++) {
            const l = local[i];
            if (l < 0) continue;
            const [r, p] = cgOf(i);
            if (r !== r || p !== p) resume = false;
            Rr[l] = r;
            Pp[l] = p;
        }
    }
    if (resume) {
        for (let k = 0; k < n; k++) {
            rz += (Rr[k] * Rr[k]) / (Dg[k] || 1);
            rr += Rr[k] * Rr[k];
            bb += Bs[k] * Bs[k];
        }
    } else {
        apply(V, AP);
        spent = visits;
        for (let k = 0; k < n; k++) {
            Rr[k] = Bs[k] - AP[k];
            Pp[k] = Rr[k] / (Dg[k] || 1);
            rz += Rr[k] * Pp[k];
            rr += Rr[k] * Rr[k];
            bb += Bs[k] * Bs[k];
        }
    }
    const goal = TOLERANCE * TOLERANCE * (bb || 1);
    while (rr > goal && spent + visits <= budget) {
        apply(Pp, AP);
        spent += visits;
        let pap = 0;
        for (let k = 0; k < n; k++) pap += Pp[k] * AP[k];
        if (!(pap > 0)) break;
        const alpha = rz / pap;
        rr = 0;
        for (let k = 0; k < n; k++) {
            V[k] += alpha * Pp[k];
            Rr[k] -= alpha * AP[k];
            rr += Rr[k] * Rr[k];
        }
        let rzNew = 0;
        for (let k = 0; k < n; k++) {
            AP[k] = Rr[k] / (Dg[k] || 1);
            rzNew += Rr[k] * AP[k];
        }
        const beta = rzNew / rz;
        rz = rzNew;
        for (let k = 0; k < n; k++) Pp[k] = AP[k] + beta * Pp[k];
    }
    for (let i = 0; i < nodes; i++) {
        const l = local[i];
        if (l >= 0) {
            setVolts(i, V[l]);
            setCg(i, Rr[l], Pp[l]);
        } else if (i === ground) setVolts(i, 0);
    }
    electricStats.residual = Math.sqrt(rr / (bb || 1));
    return { spent, finished: rr <= goal };
}

// ---- Each tick ---------------------------------------------------------------------------------------------------
let carrying = new Set(); // bodies with amps last tick
const blowing = new Set(); // thin pieces hot enough to melt through this tick (reactionsRunning: a short heating)
let warming = false; // a thin piece that can melt through still warming up this tick (reactionsRunning too: the level
// AI's run waits for it, so a wire heating up on a level isn't taken for one at rest)
// Each thin piece's heat just after the current warmed it, last tick (was) and this one (next): the rise over a whole
// tick, whatever the air and its neighbours took in between, says whether it is still warming. (The level AI's only;
// nothing that moves or melts reads it.)
let wasHeat = new Map();
let nextHeat = new Map();
export const electricStats = { ticks: 0, solved: 0, visits: 0, live: 0, nodes: 0, branches: 0, changed: 0, unfinished: 0, residual: 0 };

function clearCarrying() {
    for (const b of carrying) if (b.customMeta) b.customMeta.amps = 0;
    carrying = new Set();
}

// Does a source touch a conductor, by a contact or a joint? (The engine's own list for each source: a few µs each, where
// a walk over every contact in a big scene would cost a tenth of a millisecond)
const conducting = o => isSource(o) || conductsOf(o) > 0;
function sourceTouches(srcs) {
    for (const s of srcs) if (touchingAny(s, conducting)) return true;
    for (const c of Composite.allConstraints(world)) {
        if (isPulley(c)) {
            // (a cable conducts between its ties, a source to a source too: two of its own ends, or two batteries in
            // a row; a plain or wooden rope doesn't)
            const a = c.bodyA;
            const b = c.bodyB;
            if (a && b && ropeConducts(c) > 0 && !ropeWaits(c) && ((isSource(a) && conducting(b)) || (isSource(b) && conducting(a)))) return true;
            continue;
        }
        const a = c.bodyA;
        const b = c.bodyB;
        if (a && b && ((isSource(a) && conductsOf(b) > 0) || (isSource(b) && conductsOf(a) > 0))) return true;
    }
    return false;
}

// A generator's push: by how fast its two bodies turn against each other, either way (in eighths of a volt, so a
// steady spin doesn't make its circuit solved again every tick)
function generatorVolts(c) {
    const wa = c.bodyA && !c.bodyA.isStatic ? c.bodyA.angularVelocity : 0;
    const wb = c.bodyB && !c.bodyB.isStatic ? c.bodyB.angularVelocity : 0;
    const v = Math.max(-GEN_MOST, Math.min(GEN_MOST, GEN_K * (wa - wb)));
    return Math.round(v * 8) / 8;
}

// The power it gives slows what turns it (a weight on a rope falls slower while a lamp is lit)
function load(c, power) {
    const k = 1 - Math.min(GEN_LOAD_MOST, GEN_LOAD * power);
    if (!(k < 1)) return;
    for (const b of [c.bodyA, c.bodyB]) if (b && !b.isStatic) Body.setAngularVelocity(b, b.angularVelocity * k);
}

// Does any generator join two things that conduct?
function generatorsJoin(gens) {
    for (const c of gens) {
        const a = c.bodyA;
        const b = c.bodyB;
        if (a && b && !gone(a) && !gone(b) && conductsOf(a) > 0 && conductsOf(b) > 0) return true;
    }
    return false;
}

// The current a generator gives (render/constraints.js)
export function generatorAmps(c) {
    return genAmps.get(c) || 0;
}

// How lit a lamp is, 0 to 1, by the power through it at the last tick (render/workshop.js)
export function lampGlow(meta) {
    const a = meta.amps || 0;
    return Math.min(1, (a * a * LAMP_R) / LAMP_FULL);
}

// How strong an electromagnet or an electric motor is against its setting, 0 to 1.5, by the current through it: full
// at two thirds of a short's current (toys/magnets.js, physics/mechanisms.js)
export function poweredShare(amps) {
    return amps > 0 ? Math.min(1.5, (1.5 * amps) / FULL_AMPS) : 0;
}

// ---- Sparks where a current breaks, and arcs -------------------------------------------------------------------------
// Two things carrying a current that part throw sparks where they were touching; carrying more and still close, the
// current goes on across the gap as an arc for a moment (more resistance the wider it gets), heating both sides and
// spitting sparks, until the gap is too wide or the arc has burnt out. Only pairs that carried a current are looked at.
const SPARK_AMPS = 0.015; // a pair carrying this much throws sparks as it parts (a tenth of what a short draws)
const ARC_AMPS = 0.04; // ...and this much draws an arc across the gap
const ARC_GAP = 7; // px: an arc holds while the gap is narrower than this
const ARC_TICKS = 24; // ...and this long at most (about 0.8 s)
const ARC_MOST = 8; // arcs at once
const R_ARC = 4; // an arc's resistance across no gap, and more for each px it is wide
const R_ARC_PX = 6;
let held = []; // [a, b, a's end, b's end, amps]: the pairs carrying past SPARK_AMPS at the last tick
let arcs = []; // { a, b, endA, endB, age, amps }
let arcEdges = []; // (this tick's branch of each arc)

const gone = b => !b._b2 || !b.customMeta || b.customMeta.consumed;
function nodeAt(b, end) {
    const i = nodeFor(b);
    return i < 0 ? -1 : end === -1 ? i + 1 : i;
}
const keyOf = (i, j) => {
    const lo = i < j ? i : j;
    const hi = i < j ? j : i;
    return hi < 32768 ? lo * 32768 + hi : lo * 1073741824 + hi;
};
// px between two bodies' boxes (0: they overlap)
function gapOf(a, b) {
    const x = Math.max(0, a.bounds.min.x - b.bounds.max.x, b.bounds.min.x - a.bounds.max.x);
    const y = Math.max(0, a.bounds.min.y - b.bounds.max.y, b.bounds.min.y - a.bounds.max.y);
    return Math.hypot(x, y);
}
// Where two bodies face each other across a gap: each one's point nearest the other's middle, by their boxes
const facing = [0, 0, 0, 0];
export function facingPoints(a, b, out = facing) {
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    out[0] = clamp(b.position.x, a.bounds.min.x, a.bounds.max.x);
    out[1] = clamp(b.position.y, a.bounds.min.y, a.bounds.max.y);
    out[2] = clamp(a.position.x, b.bounds.min.x, b.bounds.max.x);
    out[3] = clamp(a.position.y, b.bounds.min.y, b.bounds.max.y);
    return out;
}

function arcBranch(arc) {
    const i = nodeAt(arc.a, arc.endA);
    const j = nodeAt(arc.b, arc.endB);
    if (i < 0 || j < 0 || edgeKeys.has(keyOf(i, j))) return -1; // (touching again: no arc)
    return addEdge(i, j, R_ARC + R_ARC_PX * gapOf(arc.a, arc.b));
}

function keepArcs() {
    arcEdges.length = 0;
    let n = 0;
    for (const arc of arcs) {
        if (gone(arc.a) || gone(arc.b) || arc.age >= ARC_TICKS || gapOf(arc.a, arc.b) > ARC_GAP) continue;
        const e = arcBranch(arc);
        if (e < 0) continue;
        arc.age++;
        arcs[n++] = arc;
        arcEdges.push(e);
    }
    arcs.length = n;
}

function breaks() {
    for (const [a, b, endA, endB, amps] of held) {
        if (gone(a) || gone(b)) continue; // (taken away: a wire melting through throws its own)
        const i = nodeAt(a, endA);
        const j = nodeAt(b, endB);
        if (i >= 0 && j >= 0 && edgeKeys.has(keyOf(i, j))) continue; // (still touching, or arcing)
        const p = facingPoints(a, b);
        const x = (p[0] + p[2]) / 2, y = (p[1] + p[3]) / 2;
        sparkBurst(x, y, Math.min(8, 2 + Math.round((6 * amps) / FULL_AMPS)));
        snaps++;
        if (amps >= ARC_AMPS && arcs.length < ARC_MOST && gapOf(a, b) <= ARC_GAP) {
            const arc = { a, b, endA, endB, age: 0, amps };
            const e = arcBranch(arc);
            if (e >= 0) {
                arcs.push(arc);
                arcEdges.push(e);
            }
        }
    }
}

// After the currents: the pairs carrying enough to spark if they part, and each arc's current (an arc spits sparks)
function hold() {
    held.length = 0;
    for (let e = 0; e < edges; e++) {
        const I = Math.abs(eI[e]);
        if (I < SPARK_AMPS || eX[e] > 0) continue;
        held.push([nodeBody[eA[e]], nodeBody[eB[e]], nodeEnd[eA[e]], nodeEnd[eB[e]], I]);
    }
    for (let k = 0; k < arcs.length; k++) {
        const arc = arcs[k];
        arc.amps = Math.abs(eI[arcEdges[k]]);
        if (arc.amps > 0 && arc.age % 3 === 1) {
            const p = facingPoints(arc.a, arc.b);
            sparkBurst((p[0] + p[2]) / 2, (p[1] + p[3]) / 2, 1);
        }
    }
}

// What drawing needs of the arcs (render/workshop.js)
export function liveArcs() {
    return arcs;
}

// materials.js, every materials tick, after the heat flows (handed over by initElectricity: setElectricity)
export function stepElectricity(all) {
    coolCables(); // (a hot cable cools with or without a battery in the world)
    cables.clear();
    const srcs = worldSources();
    const gens = worldGenerators();
    if (srcs.size === 0 && gens.size === 0) {
        if (carrying.size > 0) clearCarrying();
        genAmps.clear();
        blowing.clear();
        warming = false;
        wasHeat.clear();
        held.length = 0;
        arcs.length = 0;
        return;
    }
    // (on the same ticks on every run, as materials.js finds its fixed links, and at once after a change)
    if ((state.stepCounter >> 1) % STATIC_EVERY === 0 || fixedStale) {
        findFixedPairs(all, srcs);
        fixedStale = false;
    }
    // A first look, cheap: does any battery touch a conductor (by a contact, a joint or a fixed pair)? If none does,
    // nothing carries a current and the rest is skipped (a battery lying alone beside a big heap costs no more)
    if (fixedPairs.length === 0 && held.length === 0 && arcs.length === 0 && !sourceTouches(srcs) && !generatorsJoin(gens)) {
        genAmps.clear();
        if (carrying.size > 0) clearCarrying();
        blowing.clear();
        warming = false;
        wasHeat.clear();
        return;
    }
    electricStats.ticks++;
    nodeOf.clear();
    sources.length = 0;
    nodes = 0;
    edges = 0;
    eRope.length = 0;
    edgeKeys.clear();
    // Branches: contacts, joints, fixed pairs
    eachContact(visitContact);
    eachDropPair(visitContact);
    for (const c of Composite.allConstraints(world)) {
        if (c.customMeta && c.customMeta.generator) continue; // (a generator: its own branch, below)
        if (isPulley(c)) {
            cableBranch(c); // (a cable: a branch with a wire's resistance; a plain or wooden rope: none)
            continue;
        }
        const a = c.bodyA;
        const b = c.bodyB;
        if (!a || !b) continue;
        const i = nodeFor(a);
        if (i < 0) continue;
        const j = nodeFor(b);
        if (j < 0) continue;
        if (nodeEnd[i] === 0 && nodeEnd[j] === 0) addEdge(i, j);
        else {
            const p = nodeEnd[i] !== 0 ? Constraint.pointAWorld(c) : Constraint.pointBWorld(c);
            branch(a, b, p.x, p.y);
        }
    }
    for (const [p, b] of poweredPairs) if (!gone(p) && !gone(b)) branch(p, b, 0, 0);
    for (const [s, b, x, y] of fixedPairs) {
        if (!s.customMeta.consumed && !b.customMeta.consumed) branch(s, b, x, y);
    }
    // (fixed conductors side by side: the heat model's own list, materials.js)
    for (const [a, b] of fixedLinks()) {
        if (!a.customMeta.consumed && !b.customMeta.consumed) branch(a, b, 0, 0);
    }
    // The sources not touching anything are still nodes (so their ends are kept at 0 current)
    for (const s of srcs) nodeFor(s);
    // Generators: a source between their joint's two bodies (each must conduct)
    for (const c of gens) {
        const a = c.bodyA;
        const b = c.bodyB;
        if (!a || !b || gone(a) || gone(b)) continue;
        const i = nodeFor(a);
        const j = nodeFor(b);
        if (i < 0 || j < 0 || i === j || nodeEnd[i] !== 0 || nodeEnd[j] !== 0) continue;
        join(i, j);
        sources.push([c, i, j, generatorVolts(c), GEN_R]);
    }
    // Arcs still burning, then the pairs that carried a current last tick and have parted
    keepArcs();
    breaks();
    sources.sort((p, q) => p[1] - q[1]);
    // Groups that hold a source, each with its branches
    const groupEdges = new Map();
    const groundOf = new Map();
    for (const [, plus, minus] of sources) {
        const r = find(plus);
        if (!groundOf.has(r)) groundOf.set(r, minus);
        if (!groupEdges.has(r)) groupEdges.set(r, []);
    }
    for (let e = 0; e < edges; e++) {
        const list = groupEdges.get(find(eA[e]));
        if (list) list.push(e);
    }
    sized(nodes + 1);
    let budget = BUDGET;
    electricStats.live = groundOf.size;
    electricStats.nodes = nodes;
    electricStats.branches = edges;
    for (const [root, ground] of groundOf) {
        const list = groupEdges.get(root);
        const sig = signatureOf(root, list);
        const was = signatures.get(nodeBody[ground]);
        if (was && was[0] === sig && was[1]) continue;
        const same = !!was && was[0] === sig;
        if (same) electricStats.unfinished++;
        else electricStats.changed++;
        if (budget <= 0) continue;
        const { spent, finished } = solveGroup(root, ground, budget, list, same);
        budget -= spent;
        electricStats.solved++;
        electricStats.visits += spent;
        signatures.set(nodeBody[ground], [sig, finished]);
    }
    // Currents, heat, amps
    const now = new Set();
    for (let i = 0; i < nodes; i++) {
        nodeAmps[i] = 0;
        nodeHeat[i] = 0;
    }
    for (let e = 0; e < edges; e++) {
        eI[e] = 0;
        if (!groundOf.has(find(eA[e]))) continue;
        const i = eA[e];
        const j = eB[e];
        const va = voltsOf(i), vb = voltsOf(j);
        const I = eG[e] * ((va === va ? va : 0) - (vb === vb ? vb : 0));
        const half = Math.abs(I) * 0.5;
        nodeAmps[i] += half;
        nodeAmps[j] += half;
        eI[e] = I;
        if (eRope[e] !== null) {
            // (a cable: its ends heat by their own halves, the cable by its own resistance)
            nodeHeat[i] += I * I * 0.5 * eRa[e];
            nodeHeat[j] += I * I * 0.5 * eRb[e];
            if (I !== 0) cables.set(eRope[e], Math.abs(I));
            continue;
        }
        nodeHeat[i] += I * I * 0.5 * (eRa[e] + eX[e]);
        nodeHeat[j] += I * I * 0.5 * (eRb[e] + eX[e]);
    }
    hold();
    // A source carries what goes through it: the current along its inside
    genAmps.clear();
    for (const [b, plus, minus, volts, r] of sources) {
        if (!groundOf.has(find(plus))) continue;
        const vp = voltsOf(plus), vm = voltsOf(minus);
        const I = (volts - ((vp === vp ? vp : 0) - (vm === vm ? vm : 0))) / r;
        if (b.type === 'constraint') {
            genAmps.set(b, Math.abs(I));
            load(b, Math.abs(I * volts));
            continue;
        }
        b.customMeta.amps = Math.abs(I);
        now.add(b);
    }
    for (let i = 0; i < nodes; i++) {
        if (nodeEnd[i] !== 0 || !(nodeAmps[i] > 0)) continue;
        const b = nodeBody[i];
        b.customMeta.amps = nodeAmps[i];
        now.add(b);
    }
    for (const b of carrying) if (!now.has(b) && b.customMeta) b.customMeta.amps = 0;
    carrying = now;
    blowing.clear();
    warming = false;
    nextHeat.clear();
    for (let i = 0; i < nodes; i++) if (nodeHeat[i] > 0 && nodeEnd[i] === 0) heat(nodeBody[i], nodeHeat[i]);
    const swap = wasHeat;
    wasHeat = nextHeat;
    nextHeat = swap;
    if (cables.size > 0) heatCables();
}

// ---- Cables (metal pulley ropes: physics/rope-cable.js) -------------------------------------------------------------
const cables = new Map(); // cable -> the current along it this tick (heat; drawing: cableAmps)

// Rope c as a branch between the bodies it is tied to, if it conducts, is in the world whole and both its ends conduct.
// A tie on a battery meets the end it is tied on (none on its casing); a cable tied by both ends to one battery's two
// ends is a short through it.
function cableBranch(c) {
    const k = ropeConducts(c);
    if (!(k > 0)) return;
    const a = c.bodyA;
    const b = c.bodyB;
    if (!a || !b || gone(a) || gone(b) || ropeWaits(c)) return;
    let i = nodeFor(a);
    if (i < 0) return;
    let j = nodeFor(b);
    if (j < 0) return;
    if (nodeEnd[i] !== 0) {
        const p = Constraint.pointAWorld(c);
        const end = endOf(a, p.x, p.y);
        if (end === 0) return;
        if (end === -1) i++;
    }
    if (nodeEnd[j] !== 0) {
        const p = Constraint.pointBWorld(c);
        const end = endOf(b, p.x, p.y);
        if (end === 0) return;
        if (end === -1) j++;
    }
    if (i === j) return;
    eRope[addEdge(i, j, cableResistance(c, k), true)] = c; // (its own branch, beside any touch or joint of the two)
}

// The cables a current ran along this tick: each warms by the I² R of its own resistance, as a body does (heat),
// towards that a tick times TAU and no further; one past its kind's blowsAt melts through
function heatCables() {
    let melted = null;
    for (const [c, I] of cables) {
        const mat = cableMaterial(c);
        if (!mat) continue;
        const power = I * I * cableResistance(c, ropeConducts(c));
        const d = (KH * power) / Math.max(1e-6, cableStore(c, mat)) - (c.customMeta.ropeHeat || 0) / TAU;
        if (!(d > 0)) continue;
        const melts = warmCable(c, d);
        if (melts) (melted || (melted = [])).push(c);
        // Still warming: its heat rose by more than WARMING over the whole tick, the air's share (taken first, in
        // coolCables) counted. A cable at rest gains each tick what the air takes, and is not warming.
        else if (c.customMeta.ropeHeat - heatBeforeCooling(c) > WARMING && kindOf(c.customMeta.ropeKind).blowsAt > 0) warming = true;
    }
    if (melted === null) return;
    for (const c of melted) {
        blowing.add(c);
        snaps++;
        cables.delete(c);
        meltCable(c);
    }
}

// The current along a cable at the last tick (render/pulleys.js: the dashes along it), 0 for none
export function cableAmps(c) {
    return cables.get(c) || 0;
}

// What the group's circuit is: its branches and their conductances, its sources' strengths. The same whatever order
// the branches come in (after Rewind the engine may hand the contacts over in another order)
function signatureOf(root, list) {
    let x = 0;
    let y = 0;
    for (const e of list) {
        let a = nodeBody[eA[e]].id * 4 + nodeEnd[eA[e]] + 1;
        let b = nodeBody[eB[e]].id * 4 + nodeEnd[eB[e]] + 1;
        if (a > b) [a, b] = [b, a];
        const g = Math.round(eG[e] * 1e6);
        const k = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca77) ^ g;
        x = (x + k) | 0;
        y ^= Math.imul(k ^ (k >>> 15), 0x2c1b3c6d);
    }
    for (const [b, plus, , volts, r] of sources) if (find(plus) === root) x = (x + Math.imul(b.id | 0, 31) + Math.round(volts * 1e6) + r) | 0;
    return `${list.length}:${x}:${y}`;
}

// The heat a current makes in b this tick (I² R), by its heat store; a thin metal piece past its blowsAt melts through
function heat(b, power) {
    const m = b.customMeta;
    const mat = MATERIALS[m.material];
    if (!mat || !(power > 0)) return;
    const d = (KH * power) / Math.max(1e-6, heatStoreOf(b, mat)) - (m.heat || 0) / TAU;
    if (!(d > 0)) return;
    m.heat = Math.min(1.5, (m.heat || 0) + d);
    const thin = thicknessOf(b) <= THIN;
    if (thin && kindOf(m.material).blowsAt > 0) {
        // Still warming: its heat rose by more than WARMING since the current warmed it last tick (the air and its
        // neighbours' share counted). At rest it gains each tick what they take, and is not warming. A piece the
        // current didn't warm last tick is warming while this tick's gain is over WARMING.
        const was = wasHeat.get(b);
        if (was === undefined ? d > WARMING : m.heat - was > WARMING) warming = true;
        nextHeat.set(b, m.heat);
    }
    if (gridOf(b)) syncGrid(b);
    else m.hottest = Math.max(m.heat, m.hottest || 0);
    const blowsAt = kindOf(m.material).blowsAt;
    if (blowsAt > 0 && (m.hottest || m.heat) >= blowsAt && thin) blow(b);
}

// A thin piece melts through where it is hottest (its hottest cell, or its middle while its heat is even): a gap
// as long as it is thick goes there, and the two pieces either side stay, as hot metal gives way (solids.js). A piece
// under six times as long as it is thick melts away (so the bits of a wire that fall back across a battery don't
// part again and again). Sparks fly from the spot.
function blow(b) {
    blowing.add(b);
    snaps++;
    if (b.isStatic) fixedStale = true;
    const m = b.customMeta;
    const t = thicknessOf(b);
    const span = spanOf(b, m, t * 6);
    let at = null;
    const g = gridOf(b);
    if (g) {
        let best = -1;
        let hot = -1;
        for (let q = 0; q < g.n; q++) {
            const c = g.idx[q];
            if (g.heat[c] > hot) {
                hot = g.heat[c];
                best = c;
            }
        }
        if (best >= 0) at = cellPoint(b, best);
    }
    if (span && span.hi - span.lo >= t * 6) {
        const sAt = Math.max(span.lo + t * 1.5, Math.min(span.hi - t * 1.5, at ? along(span, at) : (span.lo + span.hi) / 2));
        const cut = cutAcross(b, span, [sAt - t / 2, sAt + t / 2], 0, false);
        if (cut) {
            // (the pieces of a stroke are made as plain strokes: they are given its material again, as in solids.js)
            if (span.pts) {
                cut.pieces.forEach(piece => {
                    applyMaterial(piece, m.material);
                    piece.customMeta.color = m.color;
                });
            }
            const p = span.pts ? strokeAt(span.pts, sAt) : pointAlong(b, span, sAt);
            sparkBurst(p.x, p.y, 6);
            swapIn(b, [cut.pieces[0], cut.pieces[2]], [], false, takeAway);
            return;
        }
    }
    sparkBurst(b.position.x, b.position.y, 6);
    takeAway([b]);
}

// What the current is doing, for its sound (audio/electric-sound.js, by way of materials.js electricNow): null with no
// battery in the world, else how much flows (0 to 1: every battery's current over what a short would draw from a
// strength-1 one, at most 1) and how many pieces have melted through so far (a count for the sound only: nothing in
// the simulation reads it)
let snaps = 0; // things that went snap so far: a wire melting through, a current breaking (3 for a zap)
let zaps = 0;

// ---- The Zap tool -------------------------------------------------------------------------------------------------
// A bolt from the sky to the point. What it strikes, if it conducts, carries the jolt by the shortest way through
// conducting things touching each other down to the ground (anything resting on a fixed body or the world's edge): each
// piece on the way gets a burst of heat by its heat store (a thin wire melts through, a thick bar warms), sparks fly
// where it strikes and where it goes to ground. Something that doesn't conduct is heated where it is struck (paper and
// wood light). Drawing keeps the bolt a moment (liveBolts); nothing the simulation reads.
const ZAP_HEAT = 0.2; // heat a jolt gives a piece 14 px thick, against a 40x40 block of wood's heat store; by the
// square of how much thinner a piece is, as I² R goes (a 4 px wire: 12 times, a 28 px ball a quarter)
const ZAP_THICK = 14;
const ZAP_SPOT = 1.2; // heat where it strikes something that doesn't conduct (paper and dry wood light)
const ZAP_PATH_MOST = 64; // pieces on the way down at most
const BOLT_STEPS = 24; // a bolt is drawn this many steps
const bolts = []; // { x, y, path: [x, y, ...] the way down, born (state.stepCounter), seed }

export function zapAt(pt, hit, power = 1) {
    const path = [];
    if (hit && !gone(hit) && conductsOf(hit) > 0) {
        for (const b of wayDown(hit)) path.push(b);
        for (const b of path) jolt(b, b === hit ? pt : b.position, power);
        const end = path[path.length - 1];
        sparkBurst(end.position.x, end.bounds.max.y, 5);
    } else if (hit && hit.customMeta && hit.customMeta.material && MATERIALS[hit.customMeta.material]) {
        addHeatAt(hit, pt.x, pt.y, ZAP_SPOT * power);
    }
    sparkBurst(pt.x, pt.y, 8);
    snaps += 3;
    zaps++;
    const way = [pt.x, pt.y];
    for (let k = 1; k < path.length; k++) way.push(path[k].position.x, path[k].position.y);
    bolts.push({ x: pt.x, y: pt.y, path: way, born: state.stepCounter, seed: zaps });
}

// The struck body and the conducting pieces from it to the ground, by the fewest touches (just it if none is grounded)
function wayDown(hit) {
    const near = new Map(); // conductor -> the conductors it touches
    const grounded = new Set();
    eachContact((a, b, contact) => {
        if (contact.sensor) return;
        const ca = conductsOf(a) > 0, cb = conductsOf(b) > 0;
        if (ca && b.isStatic) grounded.add(a);
        if (cb && a.isStatic) grounded.add(b);
        if (!ca || !cb) return;
        if (!near.has(a)) near.set(a, []);
        if (!near.has(b)) near.set(b, []);
        near.get(a).push(b);
        near.get(b).push(a);
    });
    const from = new Map([[hit, null]]);
    const queue = [hit];
    for (let q = 0; q < queue.length && queue.length < 4096; q++) {
        const b = queue[q];
        if (b.isStatic || grounded.has(b)) {
            const way = [];
            for (let c = b; c !== null && way.length < ZAP_PATH_MOST; c = from.get(c)) way.push(c);
            return way.reverse();
        }
        for (const o of near.get(b) || []) {
            if (from.has(o)) continue;
            from.set(o, b);
            queue.push(o);
        }
    }
    return [hit];
}

function jolt(b, p, power) {
    const m = b.customMeta;
    const mat = MATERIALS[m.material];
    if (!mat || isSource(b)) return;
    const thin = Math.min(16, (ZAP_THICK / Math.max(2, thicknessOf(b))) ** 2);
    const d = (ZAP_HEAT * power * thin) / Math.max(1e-6, heatStoreOf(b, mat));
    if (gridOf(b)) addHeatAt(b, p.x, p.y, d);
    else {
        m.heat = Math.min(1.5, (m.heat || 0) + d);
        m.hottest = Math.max(m.heat, m.hottest || 0);
    }
    const blowsAt = kindOf(m.material).blowsAt;
    if (blowsAt > 0 && (m.hottest || m.heat) >= blowsAt && thicknessOf(b) <= THIN) blow(b);
}

// The bolts still drawn (render/workshop.js), and how far each has faded, 0 to 1
export function liveBolts() {
    let n = 0;
    for (const bolt of bolts) {
        const age = state.stepCounter - bolt.born;
        if (age >= 0 && age < BOLT_STEPS) bolts[n++] = bolt;
    }
    bolts.length = n;
    return bolts;
}
export const boltFade = bolt => Math.min(1, Math.max(0, (state.stepCounter - bolt.born) / BOLT_STEPS));
const nowOut = { level: 0, snaps: 0 };
export function electricNow() {
    const srcs = worldSources();
    if (srcs.size === 0 && genAmps.size === 0 && liveBolts().length === 0) return null; // (a bolt: its crack is heard with no battery)
    let amps = 0;
    for (const s of srcs) amps += s.customMeta.amps || 0;
    for (const a of genAmps.values()) amps += a;
    nowOut.level = Math.min(1, amps / FULL_AMPS);
    nowOut.snaps = snaps;
    return nowOut;
}

// The bodies a current ran through at the last tick, for drawing (render/workshop.js drawCurrents): read it, don't
// change it
export function liveBodies() {
    return carrying;
}

// Is a current heating something to melting (the level AI waits for it: materials.js reactionsRunning)?
export function electricityRunning() {
    return blowing.size > 0 || warming;
}

// ---- Rewind and Retry ---------------------------------------------------------------------------------------------
export function electricSnapshot() {
    if (worldSources().size === 0 && carrying.size === 0 && held.length === 0 && arcs.length === 0) return null;
    const sigs = [...signatures];
    const group = rewindGroup('electric');
    const out = [];
    for (const b of bodiesAndDrops()) {
        const m = b.customMeta;
        if (!m || (m.volts === undefined && m.volts2 === undefined && !m.amps)) continue;
        const v = new Array(group.size);
        group.keep(m, v, 0);
        out.push([b, v]);
    }
    // (the cables' currents are for drawing only, the next tick finds them again: kept so a live cable keeps its
    // dashes while Rewind scrubs, as the wires beside it keep theirs)
    return { bodies: out, sigs, held: held.map(h => h.slice()), arcs: arcs.map(a => ({ ...a })), cables: [...cables] };
}

export function restoreElectricSnapshot(snap) {
    const group = rewindGroup('electric');
    for (const b of bodiesAndDrops()) {
        const m = b.customMeta;
        if (m && (m.volts !== undefined || m.volts2 !== undefined || m.amps)) group.blank(m);
    }
    carrying = new Set();
    cables.clear();
    wasHeat.clear();
    signatures.clear();
    fixedStale = true;
    held = snap && snap.held ? snap.held.map(h => h.slice()) : [];
    arcs = snap && snap.arcs ? snap.arcs.map(a => ({ ...a })) : [];
    if (snap) {
        for (const [ground, was] of snap.sigs) signatures.set(ground, was.slice());
        for (const [b, v] of snap.bodies) {
            if (!b.customMeta) continue;
            group.putBack(b.customMeta, v, 0);
            if (b.customMeta.amps) carrying.add(b);
        }
        if (snap.cables) for (const [c, I] of snap.cables) cables.set(c, I);
    }
}

// Retry and a cleared canvas
export function resetElectricity() {
    for (const b of bodiesAndDrops()) {
        const m = b.customMeta;
        if (!m) continue;
        delete m.volts;
        delete m.volts2;
        delete m.cgR;
        delete m.cgP;
        delete m.cgR2;
        delete m.cgP2;
        if (m.amps) m.amps = 0;
    }
    carrying = new Set();
    cables.clear();
    blowing.clear();
    warming = false;
    wasHeat.clear();
    signatures.clear();
    fixedStale = true;
    held = [];
    arcs = [];
    bolts.length = 0;
    genAmps.clear();
}

// Start-up (main.js): hands the materials step its hooks
export function initElectricity() {
    setElectricHooks({ step: stepElectricity, running: electricityRunning, reset: resetElectricity, now: electricNow });
}
