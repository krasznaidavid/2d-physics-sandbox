// The rope lab: stage R0 of docs/real-rope.md, the gate for a rope of real beads. The game doesn't load this module:
// import it from the console of a started page served by dev/serve.py,
//     const rl = await import('/js/dev/ropelab.js');
//     rl.names();                                  // its scenes (built with the fire lab's harness: firelab.addScenes)
//     await rl.measure('rope-atwood-16');          // one scene with beads against the same without: loads, line, wheels
//     await rl.gate();                             // every criterion with its number and pass or fail
//     await rl.variants();                         // the variants the plan leaves to the gate, side by side
//     await rl.speed();                            // µs a step a rope, with and without beads, alternated in one tab
//     await rl.repeats(); await rl.restores(); await rl.order();   // the same bit: two runs, Rewind and reload, order
//     await rl.fingerprints();                     // to compare with another device
//     await rl.picture('rope-atwood-40', 120, 'ropelab-taut');      // dev/lab/ropelab-taut.png, the rope drawn from its beads
// The beads are physics/rope-beads.js, a prototype nothing in the game imports. The lab makes them after the scene is
// built (or, with options.order 'early', right after each rope comes into the world), reads them back after every
// step, keeps a snapshot of them beside each Rewind snapshot, and leaves nothing behind (the world is emptied after
// each run, which drops them with it).
//
// Its scenes are built, seeded and stepped by js/dev/firelab.js (build, step) as js/dev/pulleylab.js's are, with the
// game's own wheels and ropes (physics/pulley-joints.js makeWheel, makePulley), which physicsStep solves itself.
import { Body, Composite, REALISTIC_GRAVITY_SCALE, REALISTIC_GRAVITY_Y, world, worldAdd, worldRemove } from '../core/engine.js';
import { canvas, ctx } from '../core/canvas.js';
import { state } from '../core/state.js';
import { useWorldTransform } from '../core/view.js';
import { physicsStep } from '../loop.js';
import { makePulley, makeWheel, pulleysInWorld, ropeShapeOfJoint } from '../physics/pulley-joints.js';
import { shapePointAt } from '../physics/pulleys.js';
import { seedPhysicsRandom } from '../physics/random.js';
import * as rb from '../physics/rope-beads.js';
import { deserializeScene, serializeScene } from '../scene/serialize.js';
import { setGravityState } from '../scene/simulation.js';
import { restoreRewindSnapshot } from '../toys/rewind.js';
import * as fire from './firelab.js';

const SEED = 20240229;
const STEP_MS2 = (1000 / 60) ** 2;
const { box, FLOOR } = fire.kit;
const G = () => REALISTIC_GRAVITY_Y * REALISTIC_GRAVITY_SCALE * STEP_MS2;

// How the lab makes beads: beads (false: the solved rope alone), order ('late': after the scene is built; 'early':
// right after each rope comes into the world), settings (physics/rope-beads.js beadSettings and its fields), drawBack
// (rule 7: the share of the way back to the line a taut rope's beads are moved each step, 0 for none)
export const options = { beads: true, order: 'late', settings: { ...rb.beadSettings }, drawBack: 1 };

// ---- Building --------------------------------------------------------------------------------------------
let ropes = [];

function weight(x, y, w, h, m) {
    const b = box(x, y, w, h);
    Body.setMass(b, m);
    return b;
}

function wheel(x, y, r = 16, on = null) {
    const made = makeWheel(x, y, r, on);
    worldAdd(made.wheel);
    if (made.pin) worldAdd(made.pin);
    return made.wheel;
}

const tie = (body, x, y) => ({ body, x, y });
const fixed = (x, y) => ({ body: null, x, y });
const over = (body, side) => ({ body, side });

function rope(a, wheels, b, slack = 0) {
    const c = makePulley(a, wheels, b);
    c.length += slack;
    worldAdd(c);
    ropes.push(c);
    if (options.beads && options.order === 'early') rb.makeBeads(c, options.settings);
    return c;
}

// Two weights over one fixed wheel of radius r: heavy against light, a box falling free beside them (made after the
// rope: for the order test, a body that touches nothing of the rope)
function atwood(r, heavyMass = 10, lightMass = 8.2) {
    return () => {
        const w = wheel(800, 300, r);
        const width = Math.min(40, 2 * r - 4);
        const heavy = weight(800 - r, 500, width, 30, heavyMass);
        const light = weight(800 + r, 500, width, 30, lightMass);
        const c = rope(tie(heavy, 800 - r, 485), [over(w, 1)], tie(light, 800 + r, 485));
        const free = box(1300, 300, 30, 30);
        return { watch: { heavy, light, free }, w, c };
    };
}

// n to 1 (pulleylab.js tackle): a load of 10 under n/2 riding wheels, a counterweight of ratio × what balances it
function tackle(n, ratio, x0 = 720, top = 300) {
    return () => {
        const pairs = n / 2;
        const r = 16;
        const load = weight(x0 + (pairs - 1) * 2 * r, top + 330, 60 + (pairs - 1) * 4 * r, 30, 10);
        const wheels = [];
        let loadMass = load.mass;
        for (let i = 0; i < pairs; i++) {
            const lw = wheel(x0 + i * 4 * r, top + 300, r, load);
            loadMass += lw.mass;
            const fw = wheel(x0 + 2 * r + i * 4 * r, top, r);
            wheels.push(over(lw, -1), over(fw, 1));
        }
        const cwX = x0 + (pairs - 1) * 4 * r + 3 * r;
        const cw = weight(cwX, top + 150, 24, 24, (ratio * loadMass) / n);
        rope(fixed(x0 - r, top - 150), wheels, tie(cw, cwX, top + 141));
        const free = box(x0 + 580, top, 30, 30);
        return { watch: { load, cw, free } };
    };
}

function twoRopes(x = 800) {
    const load = weight(x, 600, 80, 30, 10);
    const w1 = wheel(x - 52, 300), w2 = wheel(x + 52, 300);
    const cw1 = weight(x - 68, 450, 24, 24, 5);
    const cw2 = weight(x + 68, 450, 24, 24, 5);
    rope(tie(load, x - 36, 588), [over(w1, -1)], tie(cw1, x - 68, 441));
    rope(tie(load, x + 36, 588), [over(w2, 1)], tie(cw2, x + 68, 441));
    return { load, cw1, cw2 };
}

// Parts rope c at s px from tie a: the solved rope out of the world, and the chain's link there cut (as the laser, a
// blast or fire will in R2)
function part(c, s) {
    const chain = rb.beadsOf(c);
    worldRemove(c);
    if (chain) rb.cutLink(chain, Math.min(chain.joints.length - 1, Math.floor(s / chain.linkLength)));
}

const SCENES = {
    'rope-atwood-40': { about: '10 against 8.2 over one fixed wheel of radius 40', build: atwood(40) },
    'rope-atwood-16': { about: '10 against 8.2 over one fixed wheel of radius 16', build: atwood(16) },
    'rope-atwood-10': { about: '10 against 8.2 over one fixed wheel of radius 10 (the smallest)', build: atwood(10) },
    'rope-2to1': { about: 'a load of 10 on a riding wheel (2 to 1) against 1.2 times what balances it: the load rises', build: tackle(2, 1.2) },
    'rope-4to1': { about: 'a load of 10 on two riding wheels (4 to 1) against 1.2 times what balances it', build: tackle(4, 1.2) },
    'rope-balance': { about: 'a load of 10 on a riding wheel (2 to 1), balanced: it should not move', build: tackle(2, 1) },
    'rope-balance-4': { about: 'a load of 10 on two riding wheels (4 to 1), balanced', build: tackle(4, 1) },
    'rope-swing': {
        about: 'a load of 4 let go 200 px out to the side of a wheel (r 16), swinging wide under it; the rope runs over a second wheel 300 px away to a counterweight of 4, clear of the swing',
        build() {
            const w1 = wheel(600, 300, 16), w2 = wheel(900, 300, 16);
            const cw = weight(584, 450, 24, 24, 4);
            const load = weight(1116, 420, 24, 24, 4);
            rope(tie(cw, 584, 438), [over(w1, 1), over(w2, 1)], tie(load, 1116, 408));
            return { watch: { load, cw } };
        }
    },
    'rope-snatch': {
        about: 'a weight of 42 falls 80 px of slack and snatches a load of 5 off the floor over a wheel (r 40)',
        build() {
            const w = wheel(740, 300, 40);
            const heavy = weight(780, 400, 60, 60, 42);
            const load = weight(700, FLOOR - 20, 40, 40, 5);
            rope(tie(load, 700, FLOOR - 37), [over(w, 1)], tie(heavy, 780, 400 - 27), 80);
            return { watch: { heavy, load } };
        }
    },
    'rope-slack': {
        about: 'a rope between two fixed points over a wheel (r 16), 160 px longer than its path: it hangs',
        build() {
            const w = wheel(800, 300, 16);
            rope(fixed(640, 380), [over(w, 1)], fixed(960, 380), 160);
            const free = box(1300, 300, 30, 30);
            return { watch: { free } };
        }
    },
    'rope-slack-floor': {
        about: 'two weights of 3 on the floor, a rope over a wheel (r 16) between them 200 px longer than its path: the slack falls through the floor (beads touch only wheels)',
        build() {
            const w = wheel(800, 600, 16);
            const a = weight(650, FLOOR - 15, 30, 30, 3);
            const b = weight(950, FLOOR - 15, 30, 30, 3);
            rope(tie(a, 650, FLOOR - 28), [over(w, 1)], tie(b, 950, FLOOR - 28), 200);
            return { watch: { a, b } };
        }
    },
    'rope-two-ropes': {
        about: 'a load of 10 hung by two ropes, one from each end, each over its own wheel to a counterweight of 5',
        build() {
            return { watch: twoRopes() };
        }
    },
    'rope-part': {
        about: '10 against 8.2 over a wheel (r 40); at 1 s the rope parts 60 px below the wheel on the light side (the solved rope taken out, one link cut): both fall, each with its loose end',
        build() {
            const made = atwood(40)();
            const s = made.c.length - 140; // (from tie a: 60 px below the wheel's middle on tie b's side, at the start)
            return { watch: made.watch, events: [{ at: 1, what: 'the rope parted', run: () => part(made.c, s) }] };
        }
    },
    'rope-level4': {
        about: 'four ropes with a level\'s worth of other bodies: 10 against 8.2 (r 16), a 2 to 1, and a load on two ropes; ten loose boxes on a shelf',
        build() {
            const a = atwood(16)();
            tackle(2, 1.2, 380, 240)();
            const t = twoRopes(1150);
            box(400, 820, 600, 20, null, true);
            for (let i = 0; i < 10; i++) box(130 + i * 50, 790, 30, 30);
            return { watch: { heavy: a.watch.heavy, load: t.load } };
        }
    }
};

function scene(name) {
    const sc = SCENES[name];
    return {
        about: sc.about,
        build(rand) {
            ropes = [];
            const made = sc.build(rand) || {};
            currentWatchCache = made.watch || {};
            return made;
        }
    };
}

let added = false;
function register() {
    if (!added) fire.addScenes(Object.fromEntries(Object.keys(SCENES).map(n => [n, scene(n)])));
    added = true;
}

export function names() {
    register();
    return Object.keys(SCENES);
}

// ---- Running ---------------------------------------------------------------------------------------------
const beadSnaps = new WeakMap(); // a Rewind snapshot (state.history entry) → the chains' snapshots at that step
let lastHistory = null;

// Builds name (its beads as options say) and returns { watch }; the physics' random numbers seeded
async function buildIt(name) {
    register();
    rb.syncBeads([], false); // (whatever an earlier run left)
    const was = Math.random;
    Math.random = fire.kit.seeded(SEED);
    try {
        await fire.build(name);
    } finally {
        Math.random = was;
    }
    state.timePaused = true; // (only the lab's steps count: the Browser pane may run frames)
    if (options.beads && options.order === 'late') rb.syncBeads(pulleysInWorld(), true, options.settings);
    lastHistory = null;
}

// One step: rule 7 (if on), the game's step, then the beads kept up with the world and read back, and a snapshot of
// them beside each new Rewind snapshot
function stepper() {
    physicsStep();
    rb.syncBeads(pulleysInWorld(), options.beads, options.settings);
    if (options.drawBack > 0) drawBackAll(options.drawBack);
    const h = state.history;
    const newest = h.length > 0 ? h[h.length - 1] : null;
    if (newest && newest !== lastHistory) {
        lastHistory = newest;
        beadSnaps.set(newest, rb.allChains().map(ch => [ch, rb.snapshotBeads(ch)]));
    }
}

function stepN(n) {
    fire.step(n, stepper);
}

function finish() {
    fire.done();
    rb.syncBeads([], false);
    state.timePaused = false;
}

// ---- Rule 7: a taut rope's beads drawn back to its line ----------------------------------------------------------
// After each step, each bead of a taut rope (its solved overshoot C above −TAUT) is put share of the way back onto its
// own point of the rope's path (its wheels grown by the bead's radius: rope-beads.js beadLine), at that point's speed (physics/rope-beads.js drawBack). drawn: how far it moved a bead
// at most since it was last read (what Box2D's step had put the chain off its line).
const TAUT = 0.5;
export const drawn = { most: 0 };
function drawBackAll(share) {
    for (const chain of rb.allChains()) {
        const c = chain.c;
        if (!c._rope || !(c._rope.C > -TAUT) || chain.cut.some(Boolean)) {
            rb.loosen(chain);
            continue;
        }
        const shape = rb.beadLine(chain);
        if (!shape) continue;
        const moved = rb.drawBack(chain, shape, share);
        if (moved > drawn.most) drawn.most = moved;
    }
}

// ---- Measuring -------------------------------------------------------------------------------------------
const r2 = x => Math.round(x * 100) / 100;
const r3 = x => Math.round(x * 1000) / 1000;

// The path of rope c now as points every `every` px (strands and arcs), from its shape
function pathPoints(shape, every = 2) {
    const n = Math.max(2, Math.ceil(shape.length / every));
    const xs = new Float64Array(n + 1), ys = new Float64Array(n + 1);
    const out = { x: 0, y: 0, ux: 0, uy: 0 };
    for (let i = 0; i <= n; i++) {
        shapePointAt(shape, (i * shape.length) / n, out);
        xs[i] = out.x;
        ys[i] = out.y;
    }
    return { xs, ys };
}

function distToPolyline(px, py, poly) {
    const { xs, ys } = poly;
    let best = Infinity;
    for (let i = 0; i + 1 < xs.length; i++) {
        const ax = xs[i], ay = ys[i], ex = xs[i + 1] - ax, ey = ys[i + 1] - ay;
        const l2 = ex * ex + ey * ey;
        let t = l2 > 0 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = ax + ex * t - px, dy = ay + ey * t - py;
        const d = dx * dx + dy * dy;
        if (d < best) best = d;
    }
    return Math.sqrt(best);
}

const wheelsNow = () => Composite.allBodies(world).filter(b => b.customMeta && b.customMeta.pulleyWheel);

// The chain's points to test against a wheel: its beads (a capsule chain: its joined ends and each capsule's middle)
function testPoints(chain) {
    const pts = [];
    for (let i = 1; i < chain.n; i++) pts.push([chain.x[i], chain.y[i]]);
    if (chain.kind === 'capsule') for (let i = 0; i < chain.n; i++) pts.push([(chain.x[i] + chain.x[i + 1]) / 2, (chain.y[i] + chain.y[i + 1]) / 2]);
    return pts;
}

// Runs name for steps with the lab's options, measuring every step: for each rope with a chain, the chain's farthest
// point from the rope's line while the rope is taut (all taut steps, and those 30 or more steps after it last came
// taut), how far the chain's links ran past their length in all, the deepest a bead went into a wheel and how many
// beads had their middle inside one, and at the end any wheel the rope runs over whose arc has no bead near it (the
// chain on its wrong side). And each watched body's place at loadAt and at the end.
async function runMeasured(name, steps, loadAt = steps) {
    await buildIt(name);
    drawn.most = 0;
    const m = { offLine: 0, offLineSettled: 0, overrun: 0, deepest: -Infinity, inside: 0, wrongSide: 0, tautSteps: 0, at: {}, end: {} };
    const sinceTaut = new Map();
    const watch = currentWatch();
    const start = {};
    for (const [k, b] of Object.entries(watch)) start[k] = [b.position.x, b.position.y];
    try {
        for (let i = 1; i <= steps; i++) {
            stepN(1);
            if (i === loadAt) for (const [k, b] of Object.entries(watch)) m.at[k] = [b.position.x - start[k][0], b.position.y - start[k][1]];
            const wheels = wheelsNow();
            for (const chain of rb.allChains()) {
                const pts = testPoints(chain);
                const br = chain.settings.radius;
                for (const w of wheels) {
                    const R = w.circleRadius;
                    for (const [x, y] of pts) {
                        const dx = x - w.position.x, dy = y - w.position.y;
                        const D = Math.sqrt(dx * dx + dy * dy);
                        if (R + br - D > m.deepest) m.deepest = R + br - D;
                        if (D < R) m.inside++;
                    }
                }
                let chord = 0;
                for (let k = 0; k < chain.n; k++) {
                    if (chain.cut[k]) continue;
                    chord += Math.sqrt((chain.x[k + 1] - chain.x[k]) ** 2 + (chain.y[k + 1] - chain.y[k]) ** 2);
                }
                const c = chain.c;
                const parted = chain.cut.some(Boolean);
                if (!parted && chord - chain.length > m.overrun) m.overrun = chord - chain.length;
                const taut = !parted && c._rope && c._rope.C > -TAUT;
                if (!taut) {
                    sinceTaut.set(chain, -1);
                    continue;
                }
                const since = (sinceTaut.get(chain) ?? 1000) + 1;
                sinceTaut.set(chain, since);
                const shape = ropeShapeOfJoint(c);
                if (!shape) continue;
                const poly = pathPoints(shape);
                let most = 0;
                for (let k = 1; k < chain.n; k++) most = Math.max(most, distToPolyline(chain.x[k], chain.y[k], poly));
                m.tautSteps++;
                if (most > m.offLine) m.offLine = most;
                if (since >= 30 && most > m.offLineSettled) m.offLineSettled = most;
                if (i === steps) m.wrongSide += wrongSides(chain, shape);
            }
        }
        for (const [k, b] of Object.entries(watch)) m.end[k] = [b.position.x - start[k][0], b.position.y - start[k][1]];
        m.drawnMost = drawn.most;
        m.chains = rb.allChains().map(ch => ({ links: ch.n, beads: ch.bodies.length, link: r2(ch.linkLength) }));
    } finally {
        finish();
    }
    return m;
}

// The wheels rope c runs over (in its shape) whose arc's middle has no point of the chain within the wheel's radius
function wrongSides(chain, shape) {
    let wrong = 0;
    let along = 0;
    const out = { x: 0, y: 0, ux: 0, uy: 0 };
    for (let k = 0; k < shape.strands.length; k++) {
        along += shape.strands[k].len;
        if (k + 1 >= shape.strands.length) break;
        const node = shape.nodes[k + 1];
        const R = Math.abs(node.r);
        const arc = R * shape.wraps[k];
        if (arc > 1) {
            shapePointAt(shape, along + arc / 2, out);
            let near = Infinity;
            for (let i = 0; i <= chain.n; i++) near = Math.min(near, Math.hypot(chain.x[i] - out.x, chain.y[i] - out.y));
            if (near > R) wrong++;
        }
        along += arc;
    }
    return wrong;
}

// The watched bodies of the scene built last
let currentWatchCache = {};
function currentWatch() {
    return currentWatchCache;
}

// One scene with beads against the same scene without: the loads (each watched body's move at loadAt and at the end,
// and how far the bead run's is from the plain run's, as a share of the plain move), the chain's line and the wheels
const LOAD_STEPS = 240;
export async function measure(name, steps = 600, settings = null) {
    const keep = { ...options };
    if (settings) options.settings = { ...rb.beadSettings, ...settings };
    try {
        options.beads = false;
        const plain = await runMeasured(name, steps, LOAD_STEPS);
        options.beads = true;
        const beads = await runMeasured(name, steps, LOAD_STEPS);
        const loads = {};
        let worst = 0;
        for (const k of Object.keys(plain.at)) {
            const p = plain.at[k], b = beads.at[k];
            const moved = Math.hypot(p[0], p[1]);
            const off = Math.hypot(b[0] - p[0], b[1] - p[1]);
            loads[k] = { moved: r2(moved), off: r3(off), share: moved > 5 ? r3((100 * off) / moved) : null };
            if (moved > 5 && off / moved > worst) worst = off / moved;
        }
        const drift = {};
        for (const k of Object.keys(beads.end)) drift[k] = { plain: r3(Math.hypot(...plain.end[k])), beads: r3(Math.hypot(...beads.end[k])) };
        return {
            loads, 'loads off at most (%)': r3(100 * worst), drift,
            'off the line, taut (px)': r2(beads.offLine), 'off the line, taut 30 steps on (px)': r2(beads.offLineSettled),
            'links past their length (px)': r2(beads.overrun), 'deepest into a wheel (px)': r2(beads.deepest),
            'bead middles inside a wheel (bead-steps)': beads.inside, 'wheels with the chain on the wrong side at the end': beads.wrongSide,
            'rule 7 moved a bead at most (px a step)': r2(beads.drawnMost), 'taut steps measured': beads.tautSteps, chains: beads.chains
        };
    } finally {
        Object.assign(options, keep);
    }
}

// ---- Speed -------------------------------------------------------------------------------------------------
// µs a step with beads and without, the two alternated `rounds` times in this tab, `steps` steps each, after 60 steps
// to settle; the median of the rounds. Per rope: (with − without) / ropes.
export async function speed(list = ['rope-atwood-16', 'rope-2to1', 'rope-4to1', 'rope-two-ropes', 'rope-level4'], rounds = 5, steps = 300, settings = null) {
    const keep = { ...options };
    if (settings) options.settings = { ...rb.beadSettings, ...settings };
    const out = {};
    try {
        for (const name of list) {
            const t = { with: [], without: [] };
            let ropesN = 0, beadsN = 0;
            for (let r = 0; r < rounds; r++) {
                for (const withBeads of [true, false]) {
                    options.beads = withBeads;
                    await buildIt(name);
                    stepN(60);
                    if (withBeads) {
                        ropesN = rb.allChains().length;
                        beadsN = rb.allChains().reduce((s, ch) => s + ch.bodies.length, 0);
                    }
                    const t0 = performance.now();
                    stepN(steps);
                    t[withBeads ? 'with' : 'without'].push(((performance.now() - t0) * 1000) / steps);
                    finish();
                }
            }
            const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
            const w = med(t.with), wo = med(t.without);
            out[name] = { ropes: ropesN, beads: beadsN, 'µs a step, beads': r2(w), 'µs a step, none': r2(wo), 'µs a step a rope': r2((w - wo) / Math.max(1, ropesN)) };
        }
    } finally {
        Object.assign(options, keep);
    }
    return out;
}

// ---- The same bit ---------------------------------------------------------------------------------------------
function hash(values) {
    const f = new Float64Array(values);
    const bytes = new Uint8Array(f.buffer);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
}

// The world's fingerprint (the fire lab's: every body) and the beads' (every chain's beads: place, turn, speed)
function print() {
    return `${fire.fingerprint()}|beads:${hash(rb.beadNumbers())}`;
}

// Each scene run for steps, its fingerprint at the end
export async function fingerprints(list = names(), steps = 600) {
    const out = {};
    for (const name of list) {
        await buildIt(name);
        try {
            stepN(steps);
            out[name] = print();
        } finally {
            finish();
        }
    }
    return out;
}

// Every scene run twice: those whose two runs differ ([] is right)
export async function repeats(list = names(), steps = 600) {
    const a = await fingerprints(list, steps);
    const b = await fingerprints(list, steps);
    return list.filter(n => a[n] !== b[n]);
}

// Rewind and reload, each restored twice from the same moment: does each carry on to the same bit as the other (the
// gate's test), and as the run that never went back (reported)? at: the step to go back to; on: the steps after it.
export async function restores(list = ['rope-atwood-16', 'rope-2to1', 'rope-snatch', 'rope-swing', 'rope-part', 'rope-slack'], at = 240, on = 120) {
    const out = {};
    for (const name of list) {
        // The run that never went back
        await buildIt(name);
        stepN(at + on);
        const straight = print();
        finish();
        // Rewind: run past `at`, go back to the snapshot at `at` (as Rewind's Resume does), on; twice
        await buildIt(name);
        stepN(at + on);
        const index = at / 2 - 1; // (a snapshot every 2 steps: toys/rewind.js)
        const mark = fire.harnessMark();
        mark.steps = at;
        const rewound = [], rewoundGame = [];
        for (let k = 0; k < 2; k++) {
            const snap = state.history[index];
            restoreRewindSnapshot(index);
            putBeadsBack(beadSnaps.get(snap) || []);
            fire.harnessRestore(mark);
            seedPhysicsRandom(SEED);
            stepN(on);
            rewound.push(print());
            rewoundGame.push(fire.fingerprint());
        }
        finish();
        // Reload: the scene saved at `at` with its beads, loaded (a world cleared and built again), its beads made from
        // the save, on; twice
        await buildIt(name);
        stepN(at);
        const saved = JSON.stringify(serializeScene());
        const beadSave = rb.allChains().map(ch => ({ rope: pulleysInWorld().indexOf(ch.c), snap: rb.snapshotBeads(ch) }));
        const markR = fire.harnessMark();
        const reloaded = [];
        for (let k = 0; k < 2; k++) {
            rb.syncBeads([], false);
            deserializeScene(JSON.parse(saved));
            setGravityState(true, true);
            state.timePaused = true;
            const list2 = pulleysInWorld();
            for (const { rope: i, snap } of beadSave) if (i >= 0 && list2[i]) rb.makeBeads(list2[i], snap.settings, snap);
            fire.harnessRestore(markR);
            seedPhysicsRandom(SEED);
            stepN(on);
            reloaded.push(print());
        }
        finish();
        out[name] = {
            'Rewind twice: same bit': rewound[0] === rewound[1], 'Rewind twice: the game\'s bodies the same bit': rewoundGame[0] === rewoundGame[1],
            'Rewind as the straight run': rewound[0] === straight,
            'reload twice: same bit': reloaded[0] === reloaded[1], 'reload as the straight run': reloaded[0] === straight
        };
    }
    return out;
}

// The chains as a Rewind snapshot's beside it had them (chains made since are removed, those gone are not brought back
// here: the lab's scenes make none mid-run)
function putBeadsBack(list) {
    const keepChains = new Set(list.map(([ch]) => ch.c));
    for (const ch of [...rb.allChains()]) if (!keepChains.has(ch.c)) rb.removeBeads(ch);
    for (const [ch, snap] of list) {
        const now = ch.c._beads;
        if (now) rb.restoreBeads(now, snap);
        else rb.makeBeads(ch.c, snap.settings, snap);
    }
}

// Does making the beads earlier or later among the scene's bodies change anything else in it? For each scene: the
// world's fingerprint (the game's bodies only, not the beads) with the beads made after the scene ('late') against
// right after each rope ('early'), and every body that touches no rope (the free box) against the scene with no beads.
export async function order(list = ['rope-atwood-16', 'rope-2to1', 'rope-4to1', 'rope-two-ropes', 'rope-level4', 'rope-snatch'], steps = 600) {
    const keep = { ...options };
    const out = {};
    try {
        for (const name of list) {
            const got = {};
            for (const mode of ['late', 'early', 'none']) {
                options.beads = mode !== 'none';
                options.order = mode === 'early' ? 'early' : 'late';
                await buildIt(name);
                try {
                    stepN(steps);
                    const free = currentWatch().free;
                    got[mode] = { world: fire.fingerprint(), free: free ? [free.position.x, free.position.y, free.angle].join(',') : null, beads: hash(rb.beadNumbers()) };
                } finally {
                    finish();
                }
            }
            out[name] = {
                'game bodies, late = early': got.late.world === got.early.world,
                'beads, late = early': got.late.beads === got.early.beads,
                'free box, beads = none': got.late.free === got.none.free,
                'game bodies, beads = none': got.late.world === got.none.world
            };
        }
    } finally {
        Object.assign(options, keep);
    }
    return out;
}

// ---- The gate --------------------------------------------------------------------------------------------------
const GATE_SCENES = ['rope-atwood-40', 'rope-atwood-16', 'rope-atwood-10', 'rope-2to1', 'rope-4to1', 'rope-swing', 'rope-snatch', 'rope-two-ropes'];

// Every criterion of the gate on this device with the lab's options: its number, and pass or fail
export async function gate(settings = null) {
    const keep = { ...options };
    if (settings) options.settings = { ...rb.beadSettings, ...settings };
    const rows = [];
    const add = (what, value, pass) => rows.push({ criterion: what, value, verdict: pass ? 'pass' : 'FAIL' });
    try {
        const per = {};
        for (const name of GATE_SCENES) per[name] = await measure(name);
        let loads = 0, line = 0, settled = 0, deep = -Infinity, inside = 0, wrong = 0;
        for (const [name, m] of Object.entries(per)) {
            if (name !== 'rope-snatch' && name !== 'rope-swing') loads = Math.max(loads, m['loads off at most (%)']);
            line = Math.max(line, m['off the line, taut (px)']);
            settled = Math.max(settled, m['off the line, taut 30 steps on (px)']);
            deep = Math.max(deep, m['deepest into a wheel (px)']);
            inside += m['bead middles inside a wheel (bead-steps)'];
            wrong += m['wheels with the chain on the wrong side at the end'];
        }
        add('loads within 1% of the solved rope alone (Atwood r 40/16/10, 2 to 1, 4 to 1, two ropes; at step 240)', `${loads}%`, loads < 1);
        const snatchLoads = per['rope-snatch']['loads off at most (%)'], swingLoads = per['rope-swing']['loads off at most (%)'];
        add('the snatch and the swing\'s loads within 1%', `${snatchLoads}%, ${swingLoads}%`, snatchLoads < 1 && swingLoads < 1);
        for (const name of ['rope-balance', 'rope-balance-4']) {
            const m = await measure(name, 600);
            add(`${name}: drift in 600 steps under 0.5 px (beads; the solved rope alone in brackets)`, `${m.drift.load.beads} px (${m.drift.load.plain})`, m.drift.load.beads < 0.5);
        }
        add('a taut rope\'s chain within 2 px of its line throughout (every gate scene)', `${line} px`, line <= 2);
        add('...from 30 steps after it last came taut', `${settled} px`, settled <= 2);
        add('no bead through a wheel (bead middles inside a wheel; the deepest overlap in brackets)', `${inside} (${r2(deep)} px)`, inside === 0);
        add('none on the wrong side of a wheel at the end', wrong, wrong === 0);
        for (const [name, m] of Object.entries(per)) rows.push({ criterion: `  ${name}`, value: `loads ${m['loads off at most (%)']}%, line ${m['off the line, taut (px)']} / ${m['off the line, taut 30 steps on (px)']} px, links past ${m['links past their length (px)']} px, deepest ${m['deepest into a wheel (px)']} px`, verdict: '' });
        const sp = await speed(['rope-atwood-16', 'rope-4to1', 'rope-level4']);
        const perRope = Math.max(...Object.values(sp).map(s => s['µs a step a rope']));
        add('under 40 µs a step a rope on this device (worst of Atwood, 4 to 1, the four-rope level)', `${perRope} µs`, perRope < 40);
        add('  the four-rope level: µs a step with beads, without', `${sp['rope-level4']['µs a step, beads']}, ${sp['rope-level4']['µs a step, none']}`, true);
        const rep = await repeats(GATE_SCENES.concat(['rope-part', 'rope-slack']));
        add('two runs equal to the last bit', rep.length === 0 ? 'all' : rep.join(', '), rep.length === 0);
        const rs = await restores();
        const rw = Object.entries(rs).filter(([, v]) => !v['Rewind twice: same bit']).map(([n]) => n);
        const rl = Object.entries(rs).filter(([, v]) => !v['reload twice: same bit']).map(([n]) => n);
        add('a Rewind restored twice carries on to the same bit', rw.length === 0 ? 'all' : rw.join(', '), rw.length === 0);
        add('a reload (world cleared and built again from the save) twice: the same bit', rl.length === 0 ? 'all' : rl.join(', '), rl.length === 0);
        const od = await order();
        const moved = Object.entries(od).filter(([, v]) => !v['game bodies, late = early']).map(([n]) => n);
        add('beads made earlier or later: the game\'s bodies the same', moved.length === 0 ? 'all' : `differ: ${moved.join(', ')}`, moved.length === 0);
        return { rows, per, restores: rs, order: od, speed: sp };
    } finally {
        Object.assign(options, keep);
    }
}

// The variants the plan leaves to the gate, each over the gate's scenes: { variant: summary }
export const VARIANTS = {
    'round 12, rope links, 0.0002': { weight: 0.0002 },
    'round 12, 0.00005 (chosen)': {},
    'round 8': { linkLength: 8 },
    'round 16': { linkLength: 16 },
    'round 12, rod links': { link: 'rod' },
    'round 12, 0.001': { weight: 0.001 },
    'round 12, 0.00005': { weight: 0.00005 },
    'round 12, bullets': { bullet: true },
    'round 12, joints 30 Hz': { hertz: 30 },
    'round 12, joints 120 Hz': { hertz: 120 },
    'round 12, air 0.6/s': { damping: 0.6 },
    'capsules 12 on pins': { kind: 'capsule' },
    'capsules 8 on pins': { kind: 'capsule', linkLength: 8 },
    'capsules 16 on pins': { kind: 'capsule', linkLength: 16 }
};

export async function variants(which = Object.keys(VARIANTS), list = GATE_SCENES, withSpeed = false) {
    const out = {};
    for (const v of which) {
        const settings = { ...rb.beadSettings, ...VARIANTS[v] };
        let loads = 0, line = 0, settled = 0, deep = -Infinity, inside = 0, wrong = 0, over = 0;
        const worstAt = {};
        for (const name of list) {
            const m = await measure(name, 600, settings);
            if (m['loads off at most (%)'] > loads) { loads = m['loads off at most (%)']; worstAt.loads = name; }
            if (m['off the line, taut (px)'] > line) { line = m['off the line, taut (px)']; worstAt.line = name; }
            if (m['off the line, taut 30 steps on (px)'] > settled) { settled = m['off the line, taut 30 steps on (px)']; worstAt.settled = name; }
            if (m['deepest into a wheel (px)'] > deep) { deep = m['deepest into a wheel (px)']; worstAt.deep = name; }
            inside += m['bead middles inside a wheel (bead-steps)'];
            wrong += m['wheels with the chain on the wrong side at the end'];
            over = Math.max(over, m['links past their length (px)']);
        }
        const sp = withSpeed ? await speed(['rope-atwood-16', 'rope-4to1'], 3, 300, settings) : { none: { 'µs a step a rope': null } };
        out[v] = {
            'loads (%)': loads, 'line (px)': line, 'line settled (px)': settled, 'deepest (px)': r2(deep), inside, wrong,
            'links past (px)': over, 'µs/rope': Math.max(...Object.values(sp).map(s => s['µs a step a rope'])), worst: worstAt
        };
    }
    return out;
}

// ---- Pictures ------------------------------------------------------------------------------------------------
// The scene after `steps`, the game's own drawing of the rope hidden and the rope drawn from its beads instead (its
// beads as dots), saved as dev/lab/<file>.png. region: { x, y, w, h } in world units, or the whole canvas.
export async function picture(name, steps, file, region = null) {
    await buildIt(name);
    try {
        stepN(steps);
        for (const c of Composite.allConstraints(world)) if (c.customMeta && c.customMeta.jointType === 'pulley') c.customMeta.hidden = true;
        fire.frame();
        drawChains();
        let from = canvas;
        if (region) {
            const { view } = await import('../core/view.js');
            const k = view.dpr * view.scale;
            from = document.createElement('canvas');
            from.width = 900;
            from.height = Math.round((900 * region.h) / region.w);
            from.getContext('2d').drawImage(canvas, view.dpr * view.ox + region.x * k, view.dpr * view.oy + region.y * k, region.w * k, region.h * k, 0, 0, from.width, from.height);
        }
        const blob = await new Promise(done => from.toBlob(done, 'image/png'));
        await fetch(`/__out/${file}.png`, { method: 'POST', body: blob });
        return `${file}.png`;
    } finally {
        finish();
    }
}

export function drawChains() {
    ctx.save();
    useWorldTransform(ctx);
    for (const chain of rb.allChains()) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let k = 0; k <= chain.n; k++) {
            if (k === 0 || chain.cut[k - 1]) ctx.moveTo(chain.x[k], chain.y[k]);
            else ctx.lineTo(chain.x[k], chain.y[k]);
        }
        ctx.stroke();
        ctx.fillStyle = '#f97316';
        for (let k = 1; k < chain.n; k++) {
            ctx.beginPath();
            ctx.arc(chain.x[k], chain.y[k], chain.settings.radius, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

// For trying things by hand: build a scene (with the lab's options) and step it; finish() empties the world
export async function build(name) {
    await buildIt(name);
    return { ropes: ropes.length, chains: rb.allChains().length };
}
export const step = stepN;
export { finish, print };
