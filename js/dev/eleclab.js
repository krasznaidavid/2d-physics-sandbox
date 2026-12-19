// The electricity lab (docs/electricity.md). The game doesn't load this module: import it from the console of a
// started page served by dev/serve.py,
//     const el = await import('/js/dev/eleclab.js');
//     el.names();                                  // its scenes (built with the fire lab's harness: firelab.addScenes)
//     await el.measure('elec-metal-pile');         // the connectivity prototype on one scene (below)
//     await el.measureAll();                       // every prototype scene, a row each
//     await el.takeBaseline(); await el.saveBaseline();   ... after a change:   await el.check();   // []
//     await el.cables();                           // the cable scenes (docs/pulleys.md, stage 6): current, heat, melting
//     await el.cableState();                       // a hot cable saved and loaded, Rewound and Retried ({ wrong: [] })
// Its scenes are built, seeded and stepped by js/dev/firelab.js (build, step, fingerprints), so they repeat to the bit
// as the fire lab's do, and the Rewind check takes them by name: rw.check(el.names()). Its baseline is its own,
// dev/lab/elecbaseline.json: the fire lab's check() and scenes() never list these scenes.
//
// The prototype (nothing in the game reads conducts yet). Every materials tick (every second step) of a scene, after
// the game's own step, and changing nothing:
//   - full: walk the contacts (eachContact, as the pair pass does), keep the pairs where both things conduct (a kind's
//     conducts, or water's where it is wet), join them into groups (union-find), and mark the groups a source touches;
//   - circuit: the same, and whether two poles (the two conductors farthest apart) are in one group;
//   - split: on the poles' group, the potential at every conductor with the poles held at 1 and 0 and each touching
//     pair a conductance (the smaller conducts of the two): conjugate gradients to a residual of 1e-9, then the current
//     through every pair;
//   - changes: how often the set of conducting pairs differs from the last tick's (what a scheme kept up by Box2D's
//     begin and end events would rebuild for).
// Each pass runs REPS times a tick and is timed together; ms are per tick (a tick is every second step).
import { Body, Composite, Constraint, world, worldAdd } from '../core/engine.js';
import { eachContact } from '../physics/contacts.js';
import { idOf, numbersOf } from '../matter/registry.js';
import { makeBattery } from '../toys/battery.js';
import { makeLamp } from '../toys/lamp.js';
import { makeMagnet } from '../toys/magnets.js';
import { state } from '../core/state.js';
import { cableAmps, lampGlow, zapAt } from '../physics/electricity.js';
import { makePulley, makeWheel } from '../physics/pulley-joints.js';
import { fireLaser } from '../tools/laser.js';
import { deserializeScene, serializeScene } from '../scene/serialize.js';
import { setGravityState } from '../scene/simulation.js';
import { resumeFromRewind } from '../toys/rewind.js';
import * as fire from './firelab.js';

const REPS = 40;
const BASELINE_FILE = 'elecbaseline.json';
const SECONDS = 20;
const { box, shape, stroke, drops, link, seeded, FLOOR } = fire.kit;

// ---- Scenes ------------------------------------------------------------------------------------------------
// A pile of count small mixed shapes (14-18 px, turned at random) in staggered rows, as the fire lab's pile-lava,
// each piece's material from pick(rand, n)
function pile(rand, count, pick) {
    const kinds = ['rectangle', 'circle', 'triangle', 'star-hull'];
    const gap = 28;
    const perRow = Math.floor(1500 / gap);
    for (let n = 0; n < count; n++) {
        const row = Math.floor(n / perRow);
        const col = n % perRow;
        const x = 50 + col * gap + (row % 2) * (gap / 2) + (rand() - 0.5) * 4;
        const y = FLOOR - 16 - row * gap + (rand() - 0.5) * 4;
        const size = 14 + rand() * 4;
        shape(kinds[Math.floor(rand() * kinds.length)], x, y, size, size, pick(rand, n), false, rand() * Math.PI * 2);
    }
}

// A battery (js/toys/battery.js) at (x, y), fixed unless told, its + end to the right
function battery(x, y, strength = 1, fixed = true, angle = 0) {
    const b = makeBattery({ x, y }, angle, strength, fixed);
    worldAdd(b);
    return b;
}

// A line of points through the corners, a point every 6 px (a stroke as the brush would draw it)
function path(corners) {
    const pts = [];
    for (let k = 0; k + 1 < corners.length; k++) {
        const [x0, y0] = corners[k];
        const [x1, y1] = corners[k + 1];
        const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
        for (let i = 0; i < n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
    }
    pts.push(corners[corners.length - 1]);
    return pts;
}

const TOP = FLOOR - 22; // the top of a battery lying on the floor (it is 22 px tall)

// A metal arch thickness t, height h, standing on the two ends of a battery lying on the floor at x
function arch(x, t, h, fixed = false) {
    const y = TOP - t / 2 - 0.5;
    return stroke(path([[x + 21, y], [x + 21, y - h], [x - 21, y - h], [x - 21, y]]), t, 'metal', fixed);
}

// A fixed pulley wheel (physics/pulley-joints.js makeWheel), in the world
function cableWheel(x, y, r = 16) {
    const made = makeWheel(x, y, r);
    worldAdd(made.wheel);
    return made.wheel;
}

// A fixed battery at (x, 600) of strength s, a rope of kind (null: plain) from its + end over a fixed wheel to a fixed
// lamp, and a fixed metal wire (6 px) from the lamp round under it back to the battery's − end
// The fixed body under world point (x, y): a scene's fixed wire, found by where it runs
function wireOf(x, y) {
    return Composite.allBodies(world).find(b => b.isStatic && b.customMeta && b.customMeta.material === 'metal' && b.bounds.min.x <= x && x <= b.bounds.max.x && b.bounds.min.y <= y && y <= b.bounds.max.y);
}

function cableLamp(x, kind, s) {
    const bat = battery(x, 600, s);
    const w = cableWheel(x + 45, 560);
    const lamp = makeLamp({ x: x + 90, y: 600 }, 0, true);
    worldAdd(lamp);
    stroke(path([[x - 24, 606], [x - 24, 640], [x + 90, 640], [x + 90, 613]]), 6, 'metal', true);
    const c = makePulley({ body: bat, x: x + 22, y: 600 }, [{ body: w, side: 1 }], { body: lamp, x: x + 90, y: 600 });
    if (kind) c.customMeta.ropeKind = kind;
    worldAdd(c);
    return { watch: { lamp }, rope: c };
}

const SCENES = {
    'elec-short-thin': {
        about: 'a thin metal arch (4 px) across a fixed battery: a short circuit; the wire glows and blows in about 2 s',
        build() {
            battery(800, FLOOR - 11);
            arch(800, 4, 40);
        }
    },
    'elec-short-thick': {
        about: 'a thick metal arch (14 px) across a fixed battery: it warms and settles there',
        build() {
            battery(800, FLOOR - 11);
            arch(800, 14, 20);
        }
    },
    'elec-long-thin': {
        about: 'a tall thin arch (4 px, 240 px of wire) on a battery: it glows orange and holds',
        build() {
            battery(800, FLOOR - 11);
            arch(800, 4, 100);
        }
    },
    'elec-loose': {
        about: 'a loose battery of strength 2 dropped on a fixed metal plate (shorted through it), a metal ball rolling onto the plate',
        build() {
            box(800, FLOOR - 7, 240, 14, 'metal', true);
            battery(790, FLOOR - 60, 2, false, 0.2);
            shape('circle', 600, FLOOR - 60, 24, 24, 'metal');
        }
    },
    'elec-fixed-wire': {
        about: 'a fixed battery in the air with a fixed thin wire drawn across both its ends: it blows into fixed pieces',
        build() {
            battery(800, 600);
            stroke(path([[766, 588], [834, 588]]), 4, 'metal', true);
        }
    },
    'elec-joint': {
        about: 'a bar on each end of a battery, and a third above held to both by rigid links: the links carry the current (joined things never touch)',
        build() {
            battery(800, FLOOR - 11);
            box(866, FLOOR - 11, 12, 22, 'stone', true);
            box(734, FLOOR - 11, 12, 22, 'stone', true);
            const y = TOP - 4.5;
            const a = stroke(path([[815, y], [870, y]]), 8, 'metal');
            const b = stroke(path([[730, y], [785, y]]), 8, 'metal');
            const c = stroke(path([[776, y - 14], [824, y - 14]]), 8, 'metal');
            const rel = (body, x, yy) => ({ x: x - body.position.x, y: yy - body.position.y });
            worldAdd([link(a, rel(a, 820, y), c, rel(c, 820, y - 14), 14, 1), link(b, rel(b, 780, y), c, rel(c, 780, y - 14), 14, 1)]);
        }
    },
    'elec-switch': {
        about: 'a metal ball rolls down a fixed wire from a battery and closes the circuit against a hanging wire from its other end',
        build() {
            battery(800, FLOOR - 11);
            stroke(path([[1050, TOP - 43], [812, TOP - 3]]), 6, 'metal', true);
            stroke(path([[780, TOP - 3], [780, TOP - 120], [900, TOP - 120], [900, TOP - 36]]), 6, 'metal', true);
            shape('circle', 1030, TOP - 70, 28, 28, 'metal');
        }
    },
    'elec-fuse-tnt': {
        about: 'a short through a thin arch lights a paper strip lying on it, and the burning paper sets off the TNT block on it',
        build() {
            battery(800, FLOOR - 11);
            arch(800, 4, 40);
            const paperY = TOP - 40 - 2 - 6 - 0.5;
            box(800, paperY, 60, 12, 'paper');
            box(800, paperY - 6 - 15.5, 30, 30, 'tnt');
        }
    },
    'elec-break': {
        about: 'a metal bar lying across the ends of a fixed battery tilted 0.35 rad slides off: sparks where it parts, an arc as it goes',
        build() {
            battery(800, 600, 1, true, 0.35);
            const c = Math.cos(0.35), sn = Math.sin(0.35);
            const at = d => [800 + c * d + sn * 14, 600 + sn * d - c * 14];
            stroke(path([at(-24), at(24)]), 6, 'metal');
        }
    },
    'elec-zap-wire': {
        about: 'the Zap tool strikes the top of a thin metal pole standing on the floor at 1 s: the jolt runs down it to the floor and melts it through',
        build() {
            const pole = stroke(path([[800, FLOOR - 4], [800, FLOOR - 120]]), 4, 'metal', true);
            return { events: [{ at: 1, what: 'zapAt(the pole\'s top)', run: () => zapAt({ x: 800, y: FLOOR - 118 }, pole) }] };
        }
    },
    'elec-zap-chain': {
        about: 'the Zap tool strikes a thick metal ball resting on a metal block on a wooden plank at 1 s: through the ball and block to the floor; the plank, struck at 2 s, catches fire',
        build() {
            const plank = box(600, FLOOR - 6, 160, 12, 'wood');
            const block = box(900, FLOOR - 20, 40, 40, 'metal');
            const ball = shape('circle', 900, FLOOR - 54, 28, 28, 'metal');
            return {
                events: [
                    { at: 1, what: 'zapAt(the ball)', run: () => zapAt({ x: 900, y: FLOOR - 60 }, ball) },
                    { at: 2, what: 'zapAt(the plank)', run: () => zapAt({ x: 600, y: FLOOR - 8 }, plank) }
                ]
            };
        }
    },
    'elec-pool': {
        about: 'a fixed battery on the floor of a stone tub, 400 water drops poured over it: the current runs through the water between its ends',
        build() {
            box(800, FLOOR - 6, 280, 12, 'stone', true);
            box(666, FLOOR - 70, 12, 140, 'stone', true);
            box(934, FLOOR - 70, 12, 140, 'stone', true);
            battery(800, FLOOR - 23);
            drops(680, FLOOR - 60, 400, 'water', 26);
        }
    },
    'elec-wet-wood': {
        about: 'two fixed batteries, each with a wooden plank across its ends: the soaked one (left) carries a little current and warms, the dry one none',
        build() {
            battery(650, FLOOR - 11);
            battery(950, FLOOR - 11);
            const wet = stroke(path([[620, TOP - 3.5], [680, TOP - 3.5]]), 6, 'wood');
            stroke(path([[920, TOP - 3.5], [980, TOP - 3.5]]), 6, 'wood');
            wet.customMeta.wet = 1;
        }
    },
    'elec-acid': {
        about: 'a fixed battery in a stone cup, 120 acid drops over it: acid carries a current well, and eats what it can',
        build() {
            box(800, FLOOR - 6, 140, 12, 'stone', true);
            box(736, FLOOR - 40, 12, 80, 'stone', true);
            box(864, FLOOR - 40, 12, 80, 'stone', true);
            battery(800, FLOOR - 23);
            drops(748, FLOOR - 50, 120, 'acid', 12);
        }
    },
    'elec-lamp': {
        about: 'a bar on each end of a fixed battery, a loose lamp hung from both by rigid links: the current runs through the lamp and lights it',
        build() {
            battery(800, FLOOR - 11);
            box(866, FLOOR - 11, 12, 22, 'stone', true);
            box(734, FLOOR - 11, 12, 22, 'stone', true);
            const y = TOP - 4.5;
            const a = stroke(path([[815, y], [870, y]]), 8, 'metal');
            const b = stroke(path([[730, y], [785, y]]), 8, 'metal');
            const lamp = makeLamp({ x: 800, y: y - 26 }, 0, false);
            worldAdd(lamp);
            const rel = (body, x, yy) => ({ x: x - body.position.x, y: yy - body.position.y });
            worldAdd([link(a, rel(a, 822, y), lamp, rel(lamp, 811, y - 26), 24, 1), link(b, rel(b, 778, y), lamp, rel(lamp, 789, y - 26), 24, 1)]);
        }
    },
    'elec-motor': {
        about: 'a metal wheel pinned by an electric motor to a fixed metal arm on the battery\'s − end, its rim on the + end: the current through the pin turns it',
        build() {
            battery(800, FLOOR - 11);
            const arm = stroke(path([[779, TOP - 2], [779, TOP - 44], [821, TOP - 44]]), 6, 'metal', true);
            const wheel = shape('circle', 821, TOP - 16.5, 33, 33, 'metal');
            worldAdd(Constraint.create({
                bodyA: wheel, pointA: { x: 0, y: 0 }, bodyB: arm, pointB: { x: 821 - arm.position.x, y: TOP - 16.5 - arm.position.y },
                length: 0, stiffness: 0.95, damping: 0.05,
                customMeta: { jointType: 'pin', motorEnabled: true, motorSpeed: 5, motorElectric: true }
            }));
            return { wheel };
        }
    },
    'elec-magnet': {
        about: 'a fixed electromagnet 90 px above two steel balls on a stone shelf, wired by fixed metal to a fixed battery: the current through it lifts them',
        build() {
            const was = state.magnetElectric;
            state.magnetElectric = true;
            const wasFixed = state.magnetFixed;
            state.magnetFixed = true;
            const mag = makeMagnet({ x: 800, y: 740 }, false);
            state.magnetElectric = was;
            state.magnetFixed = wasFixed;
            worldAdd(mag);
            battery(800, 660, 1.5);
            stroke(path([[828, 668], [840, 668], [840, 736], [826, 736]]), 6, 'metal', true);
            stroke(path([[772, 668], [760, 668], [760, 736], [774, 736]]), 6, 'metal', true);
            box(800, 861, 120, 8, 'stone', true);
            shape('circle', 780, 845, 24, 24, 'metal');
            shape('circle', 820, 845, 24, 24, 'metal');
        }
    },
    'elec-generator': {
        about: 'a metal wheel spun at 0.3 rad a step on a generator pin to a fixed metal arm, a fixed lamp touching its rim and the arm: the lamp lights, dimming as the wheel slows under the load',
        build() {
            const arm = stroke(path([[830, 743], [830, 770], [870, 770]]), 6, 'metal', true); // (clear of the wheel: the pin holds it from off the arm)
            const wheel = shape('circle', 800, 700, 60, 60, 'metal');
            worldAdd(Constraint.create({
                bodyA: wheel, pointA: { x: 0, y: 0 }, bodyB: arm, pointB: { x: 800 - arm.position.x, y: 700 - arm.position.y },
                length: 0, stiffness: 0.95, damping: 0.05,
                customMeta: { jointType: 'pin', motorEnabled: false, generator: true }
            }));
            const lamp = makeLamp({ x: 829.7, y: 729.7 }, 0, true);
            worldAdd(lamp);
            Body.setAngularVelocity(wheel, 0.3);
            return { wheel, lamp };
        }
    },
    // ---- Cables: metal pulley ropes (docs/pulleys.md, stage 6) ----
    'elec-cable-lamp': {
        about: 'a cable from a fixed battery\'s + end over a fixed wheel to a fixed lamp, a fixed metal wire from the lamp back to its − end: the lamp lights, the cable warms and holds',
        build() {
            return cableLamp(800, 'metal', 1);
        }
    },
    'elec-cable-insulated': {
        about: 'the same circuit twice, a plain rope (left) and a wooden rope (right) in the cable\'s place: neither carries a current, both lamps stay dark',
        build() {
            cableLamp(650, null, 1);
            cableLamp(950, 'wood', 1);
        }
    },
    'elec-cable-cut': {
        about: 'the cable and lamp of elec-cable-lamp, the laser across the cable\'s first strand at 2 s: the circuit opens, the lamp goes out, the cable cools',
        build() {
            const made = cableLamp(800, 'metal', 1);
            made.events = [{ at: 2, what: 'the laser across the cable\'s first strand', run: () => fireLaser([[{ x: 805, y: 585 }, { x: 838, y: 585 }]]) }];
            return made;
        }
    },
    'elec-cable-fuse': {
        about: 'a metal weight hung by two short cables over two fixed wheels from the two ends of a fixed battery of strength 2: a short through the cables: they carry one current and heat alike, glow, and melt through together, and the weight falls',
        build() {
            const bat = battery(800, 250, 2);
            const left = cableWheel(770, 300);
            const right = cableWheel(830, 300);
            const weight = box(800, 380, 40, 40, 'metal');
            const a = makePulley({ body: bat, x: 778, y: 250 }, [{ body: left, side: -1 }], { body: weight, x: 785, y: 362 });
            const b = makePulley({ body: bat, x: 822, y: 250 }, [{ body: right, side: 1 }], { body: weight, x: 815, y: 362 });
            a.customMeta.ropeKind = 'metal';
            b.customMeta.ropeKind = 'metal';
            worldAdd([a, b]);
            return { watch: { weight } };
        }
    },
    'elec-cable-loop': {
        about: 'a cable from a fixed battery\'s − end over a fixed wheel above it to its own + end, nothing else: a short through the cable from the first tick; it warms to about 0.6 and holds',
        build() {
            const bat = battery(800, 600, 1);
            const w = cableWheel(800, 480);
            const c = makePulley({ body: bat, x: 778, y: 600 }, [{ body: w, side: 1 }], { body: bat, x: 822, y: 600 });
            c.customMeta.ropeKind = 'metal';
            worldAdd(c);
            return { watch: { bat } };
        }
    },
    'elec-cable-twin': {
        about: 'elec-cable-lamp with a second cable beside the first, the same way over the same wheel: the two share the current half and half and warm alike',
        build() {
            const made = cableLamp(800, 'metal', 1);
            const c = makePulley({ body: made.rope.bodyA, x: 822, y: 600 }, [{ body: made.rope.via[0], side: 1 }], { body: made.watch.lamp, x: 890, y: 600 });
            c.customMeta.ropeKind = 'metal';
            worldAdd(c);
            return { watch: made.watch };
        }
    },
    'elec-cable-beside': {
        about: 'elec-cable-lamp with a second cable from the lamp round a small wheel to the fixed return wire it touches: the cable beside the touch carries its share of the current',
        build() {
            const made = cableLamp(800, 'metal', 1);
            const w = cableWheel(915, 625, 8);
            const c = makePulley({ body: made.watch.lamp, x: 890, y: 606 }, [{ body: w, side: 1 }], { body: wireOf(890, 640), x: 890, y: 640 });
            c.customMeta.ropeKind = 'metal';
            worldAdd(c);
            return { watch: made.watch };
        }
    },
    'elec-live-pile': {
        about: '600 small metal pieces falling on a fixed battery: a live heap, the solve at its budget (the worst case)',
        build(rand) {
            battery(800, FLOOR - 11);
            pile(rand, 600, () => 'metal');
        }
    },
    'elec-metal-pile': {
        about: '600 small metal pieces dropped in a heap: every touching pair conducts (the prototype\'s worst case for solids)',
        build(rand) {
            pile(rand, 600, () => 'metal');
        }
    },
    'elec-metal-pile-big': {
        about: '1,200 small metal pieces: the same, twice as many',
        build(rand) {
            pile(rand, 1200, () => 'metal');
        }
    },
    'elec-mixed-pile': {
        about: '900 pieces, metal, wood and stone at random: conductors among insulators',
        build(rand) {
            const mats = ['metal', 'wood', 'stone'];
            pile(rand, 900, r => mats[Math.floor(r() * 3)]);
        }
    },
    'elec-water': {
        about: '1,000 water drops in a fixed stone tub: a pool where every drop conducts a little',
        build() {
            box(800, FLOOR - 6, 520, 12, 'stone', true);
            box(546, FLOOR - 120, 12, 240, 'stone', true);
            box(1054, FLOOR - 120, 12, 240, 'stone', true);
            drops(560, FLOOR - 20, 1000, 'water', 56);
        }
    },
    'elec-cold': {
        about: '600 plain shapes: nothing conducts (what a world without electricity must cost: nothing)',
        build(rand) {
            pile(rand, 600, () => null);
        }
    }
};

let added = false;
function register() {
    if (!added) fire.addScenes(SCENES);
    added = true;
}

export function names() {
    register(); // (so drawlab.pair and the fire lab's harness can build them at once)
    return Object.keys(SCENES);
}

// ---- What conducts -----------------------------------------------------------------------------------------
const CONDUCTS = numbersOf('conducts');
const WATER = CONDUCTS[idOf('water')];
const WET = 0.2; // wetter than this, a thing carries a current by its water

function conductsOf(b) {
    const m = b.customMeta;
    if (!m) return 0;
    const id = idOf(m.fluidKind || m.material || 'plain');
    let c = id < 0 ? 0 : CONDUCTS[id];
    if (!(c > 0)) c = 0;
    if (m.wet > WET && c < WATER * m.wet) c = WATER * m.wet;
    return c;
}

// ---- The passes --------------------------------------------------------------------------------------------
// Scratch, grown as needed
let parent = new Int32Array(1024);
let edgeA = new Int32Array(4096);
let edgeB = new Int32Array(4096);
let edgeG = new Float64Array(4096);
const nodeOf = new Map(); // body id -> node
let nodeBody = [];
let nodes = 0;
let edges = 0;

function find(i) {
    while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    return i;
}

function node(b) {
    let i = nodeOf.get(b.id);
    if (i === undefined) {
        i = nodes++;
        if (i >= parent.length) {
            const p = new Int32Array(parent.length * 2);
            p.set(parent);
            parent = p;
        }
        parent[i] = i;
        nodeOf.set(b.id, i);
        nodeBody[i] = b;
    }
    return i;
}

function addEdge(i, j, g) {
    if (edges >= edgeA.length) {
        const grow = (old, Make) => {
            const n = new Make(old.length * 2);
            n.set(old);
            return n;
        };
        edgeA = grow(edgeA, Int32Array);
        edgeB = grow(edgeB, Int32Array);
        edgeG = grow(edgeG, Float64Array);
    }
    edgeA[edges] = i;
    edgeB[edges] = j;
    edgeG[edges] = g;
    edges++;
}

function visit(a, b) {
    const ca = conductsOf(a);
    if (ca === 0) return;
    const cb = conductsOf(b);
    if (cb === 0) return;
    const i = node(a);
    const j = node(b);
    addEdge(i, j, ca < cb ? ca : cb);
    const ri = find(i);
    const rj = find(j);
    if (ri !== rj) parent[ri < rj ? rj : ri] = ri < rj ? ri : rj; // (the lower root wins: the same on every run)
}

// The full pass: the conducting graph from the contacts, its groups, and how many conductors a source's group holds
function fullPass(sources) {
    nodeOf.clear();
    nodes = 0;
    edges = 0;
    eachContact(visit);
    let live = 0;
    const liveRoots = new Set();
    for (const s of sources) {
        const i = nodeOf.get(s.id);
        if (i !== undefined) liveRoots.add(find(i));
    }
    if (liveRoots.size > 0) for (let i = 0; i < nodes; i++) if (liveRoots.has(find(i))) live++;
    return live;
}

// The poles in one group? (after fullPass)
function closed(p, q) {
    const i = nodeOf.get(p.id);
    const j = nodeOf.get(q.id);
    return i !== undefined && j !== undefined && find(i) === find(j);
}

// The current split by conductance on the poles' group (after fullPass): conjugate gradients on the group's
// Laplacian with the poles held at 1 and 0. Returns { n, iterations, residual, current } (current: the total from p)
let V = new Float64Array(0), R = V, P = V, AP = V, D = V, local = new Int32Array(0);
function split(p, q) {
    const ip = nodeOf.get(p.id);
    const iq = nodeOf.get(q.id);
    const root = find(ip);
    if (local.length < nodes) {
        local = new Int32Array(nodes * 2);
        V = new Float64Array(nodes * 2);
        R = new Float64Array(nodes * 2);
        P = new Float64Array(nodes * 2);
        AP = new Float64Array(nodes * 2);
        D = new Float64Array(nodes * 2);
    }
    // The group's nodes, numbered 0..n-1; the poles are fixed (left out of the unknowns)
    let n = 0;
    for (let i = 0; i < nodes; i++) local[i] = find(i) === root && i !== ip && i !== iq ? n++ : -1;
    V.fill(0, 0, n);
    R.fill(0, 0, n);
    D.fill(0, 0, n);
    // b = what the pole at 1 pushes in; D the diagonal
    for (let e = 0; e < edges; e++) {
        const a = edgeA[e];
        const b = edgeB[e];
        const g = edgeG[e];
        const la = local[a];
        const lb = local[b];
        if (la >= 0) D[la] += g;
        if (lb >= 0) D[lb] += g;
        if (la >= 0 && b === ip) R[la] += g;
        if (lb >= 0 && a === ip) R[lb] += g;
    }
    // Jacobi-preconditioned CG from V = 0: r = b
    const apply = (x, out) => {
        for (let i = 0; i < n; i++) out[i] = D[i] * x[i];
        for (let e = 0; e < edges; e++) {
            const la = local[edgeA[e]];
            const lb = local[edgeB[e]];
            if (la >= 0 && lb >= 0) {
                const g = edgeG[e];
                out[la] -= g * x[lb];
                out[lb] -= g * x[la];
            }
        }
    };
    let rz = 0;
    let bb = 0;
    for (let i = 0; i < n; i++) {
        const di = D[i] > 0 ? D[i] : 1;
        P[i] = R[i] / di;
        rz += R[i] * P[i];
        bb += R[i] * R[i];
    }
    let it = 0;
    let rr = bb;
    while (it < 500 && rr > 1e-18 * (bb || 1)) {
        apply(P, AP);
        let pap = 0;
        for (let i = 0; i < n; i++) pap += P[i] * AP[i];
        if (!(pap > 0)) break;
        const alpha = rz / pap;
        let rzNew = 0;
        rr = 0;
        for (let i = 0; i < n; i++) {
            V[i] += alpha * P[i];
            R[i] -= alpha * AP[i];
            rr += R[i] * R[i];
        }
        // z = R / D, kept in AP
        for (let i = 0; i < n; i++) {
            AP[i] = R[i] / (D[i] > 0 ? D[i] : 1);
            rzNew += R[i] * AP[i];
        }
        const beta = rzNew / rz;
        rz = rzNew;
        for (let i = 0; i < n; i++) P[i] = AP[i] + beta * P[i];
        it++;
    }
    // The current out of p: the sum over its pairs of g x (1 - V of the other end)
    let current = 0;
    for (let e = 0; e < edges; e++) {
        const a = edgeA[e];
        const b = edgeB[e];
        if (a !== ip && b !== ip) continue;
        const other = a === ip ? b : a;
        const vo = other === iq ? 0 : local[other] >= 0 ? V[local[other]] : 0;
        current += edgeG[e] * (1 - vo);
    }
    return { n: n + 2, iterations: it, residual: Math.sqrt(rr / (bb || 1)), current };
}

// The solve as the game would run it (docs/electricity.md, "The solve"): the poles' group, each pair a branch of
// conductance 1 / (contact + half of each body's resistance), the poles held at 1 and 0, Jacobi-preconditioned CG
// started from the potentials of the last solve (warm: body id -> volts) and stopped after maxIt iterations or a
// residual of tol. Returns { n, iterations, residual } and fills warm with this solve's potentials.
const R_CONTACT = 0.1;
function solve(p, q, warm, maxIt, tol) {
    const ip = nodeOf.get(p.id);
    const iq = nodeOf.get(q.id);
    const root = find(ip);
    if (local.length < nodes) {
        local = new Int32Array(nodes * 2);
        V = new Float64Array(nodes * 2);
        R = new Float64Array(nodes * 2);
        P = new Float64Array(nodes * 2);
        AP = new Float64Array(nodes * 2);
        D = new Float64Array(nodes * 2);
    }
    let n = 0;
    for (let i = 0; i < nodes; i++) local[i] = find(i) === root && i !== ip && i !== iq ? n++ : -1;
    const gOf = e => 1 / (R_CONTACT + 0.5 / conductsOf(nodeBody[edgeA[e]]) + 0.5 / conductsOf(nodeBody[edgeB[e]]));
    const G = new Float64Array(edges);
    for (let e = 0; e < edges; e++) G[e] = gOf(e);
    D.fill(0, 0, n);
    const B = new Float64Array(n);
    for (let i = 0; i < nodes; i++) {
        const l = local[i];
        if (l >= 0) {
            const w = warm.get(nodeBody[i].id);
            V[l] = w === undefined ? 0.5 : w;
        }
    }
    for (let e = 0; e < edges; e++) {
        const a = edgeA[e], b = edgeB[e], g = G[e], la = local[a], lb = local[b];
        if (la >= 0) D[la] += g;
        if (lb >= 0) D[lb] += g;
        if (la >= 0 && b === ip) B[la] += g;
        if (lb >= 0 && a === ip) B[lb] += g;
    }
    const apply = (x, out) => {
        for (let i = 0; i < n; i++) out[i] = D[i] * x[i];
        for (let e = 0; e < edges; e++) {
            const la = local[edgeA[e]], lb = local[edgeB[e]];
            if (la >= 0 && lb >= 0) {
                out[la] -= G[e] * x[lb];
                out[lb] -= G[e] * x[la];
            }
        }
    };
    apply(V, AP);
    let rz = 0, bb = 0, rr = 0;
    for (let i = 0; i < n; i++) {
        R[i] = B[i] - AP[i];
        P[i] = R[i] / (D[i] || 1);
        rz += R[i] * P[i];
        rr += R[i] * R[i];
        bb += B[i] * B[i];
    }
    let it = 0;
    while (it < maxIt && rr > tol * tol * (bb || 1)) {
        apply(P, AP);
        let pap = 0;
        for (let i = 0; i < n; i++) pap += P[i] * AP[i];
        if (!(pap > 0)) break;
        const alpha = rz / pap;
        let rzNew = 0;
        rr = 0;
        for (let i = 0; i < n; i++) {
            V[i] += alpha * P[i];
            R[i] -= alpha * AP[i];
            rr += R[i] * R[i];
        }
        for (let i = 0; i < n; i++) {
            AP[i] = R[i] / (D[i] || 1);
            rzNew += R[i] * AP[i];
        }
        const beta = rzNew / rz;
        rz = rzNew;
        for (let i = 0; i < n; i++) P[i] = AP[i] + beta * P[i];
        it++;
    }
    for (let i = 0; i < nodes; i++) if (local[i] >= 0) warm.set(nodeBody[i].id, V[local[i]]);
    return { n: n + 2, iterations: it, residual: Math.sqrt(rr / (bb || 1)) };
}

// The solve over ticks of a scene: cold (from nothing, to 1e-9), warm (from last tick's potentials, to 1e-6), and
// a fixed budget a tick (budget iterations, carried on next tick). ms a tick and ms an iteration.
export async function solveBench(name, { settle = 1, ticks = 100, budget = 20 } = {}) {
    register();
    await fire.build(name);
    try {
        fire.step(settle * 60);
        // the poles: the two conductors farthest apart in x in the biggest group
        fullPass([]);
        const count = new Map();
        for (let i = 0; i < nodes; i++) count.set(find(i), (count.get(find(i)) || 0) + 1);
        let big = -1;
        for (const [r, c] of count) if (big < 0 || c > count.get(big)) big = r;
        let lo = null, hi = null;
        for (let i = 0; i < nodes; i++) {
            if (find(i) !== big) continue;
            const b = nodeBody[i];
            if (!lo || b.position.x < lo.position.x) lo = b;
            if (!hi || b.position.x > hi.position.x) hi = b;
        }
        const pq = [lo, hi];
        const warm = new Map();
        const budgeted = new Map();
        const t = { cold: [], coldIt: [], warm: [], warmIt: [], bud: [], budRes: [], perIt: [], n: [] };
        for (let k = 0; k < ticks; k++) {
            fire.step(2);
            fullPass([pq[0]]);
            if (!closed(pq[0], pq[1])) continue;
            let t0 = performance.now();
            const c = solve(pq[0], pq[1], new Map(), 2000, 1e-9);
            const coldMs = performance.now() - t0;
            t.cold.push(coldMs);
            t.coldIt.push(c.iterations);
            t.perIt.push(coldMs / Math.max(1, c.iterations));
            t.n.push(c.n);
            t0 = performance.now();
            const w = solve(pq[0], pq[1], warm, 2000, 1e-6);
            t.warm.push(performance.now() - t0);
            t.warmIt.push(w.iterations);
            t0 = performance.now();
            const b = solve(pq[0], pq[1], budgeted, budget, 1e-6);
            t.bud.push(performance.now() - t0);
            t.budRes.push(b.residual);
        }
        return {
            scene: name, settle, group: median(t.n),
            'cold ms (median)': r4(median(t.cold)), 'cold iterations (median)': median(t.coldIt),
            'ms an iteration (median)': r4(median(t.perIt)),
            'warm to 1e-6 ms (median, most)': `${r4(median(t.warm))}, ${r4(Math.max(0, ...t.warm))}`,
            'warm iterations (median, most)': `${median(t.warmIt)}, ${Math.max(0, ...t.warmIt)}`,
            [`budget ${budget} ms (median)`]: r4(median(t.bud)),
            'budget residual (median, last)': `${median(t.budRes).toExponential(2)}, ${(t.budRes[t.budRes.length - 1] || 0).toExponential(2)}`
        };
    } finally {
        fire.done();
    }
}

// A signature of the set of conducting pairs this tick (after fullPass), to count the ticks it changes
function signature() {
    let h = edges;
    let x = 0;
    for (let e = 0; e < edges; e++) {
        const a = nodeBody[edgeA[e]].id;
        const b = nodeBody[edgeB[e]].id;
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        x ^= Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca77);
        h = (h + Math.imul(lo, 31) + hi) | 0;
    }
    return `${edges}:${x}:${h}`;
}

const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const median = list => {
    const s = [...list].sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const r4 = x => Math.round(x * 1e4) / 1e4;

// The two conductors farthest apart in x (the poles), or null
function poles() {
    let lo = null;
    let hi = null;
    for (const b of Composite.allBodies(world)) {
        if (b.isStatic || conductsOf(b) === 0) continue;
        if (!lo || b.position.x < lo.position.x) lo = b;
        if (!hi || b.position.x > hi.position.x) hi = b;
    }
    return lo && hi && lo !== hi ? [lo, hi] : null;
}

// The prototype on one scene: settle seconds, then ticks materials ticks measured
export async function measure(name, { settle = 10, ticks = 150 } = {}) {
    register();
    await fire.build(name);
    try {
        fire.step(settle * 60);
        const all = Composite.allBodies(world);
        const conductors = all.filter(b => conductsOf(b) > 0).length;
        const pq = poles();
        const t = { step: [], full: [], circuit: [], split: [], iterations: [], nodes: [], edges: [], live: [], group: [] };
        let changes = 0;
        let last = null;
        let isClosed = 0;
        let resid = 0;
        for (let k = 0; k < ticks; k++) {
            let t0 = performance.now();
            fire.step(2);
            t.step.push((performance.now() - t0) / 2);
            // full: the graph, its groups, and the group a source (the first pole) touches
            const sources = pq ? [pq[0]] : [];
            let live = 0;
            t0 = performance.now();
            for (let r = 0; r < REPS; r++) live = fullPass(sources);
            t.full.push((performance.now() - t0) / REPS);
            t.nodes.push(nodes);
            t.edges.push(edges);
            t.live.push(live);
            const sig = signature();
            if (last !== null && sig !== last) changes++;
            last = sig;
            if (!pq) continue;
            // circuit: the same, and the poles' test
            let c = false;
            t0 = performance.now();
            for (let r = 0; r < REPS; r++) {
                fullPass(sources);
                c = closed(pq[0], pq[1]);
            }
            t.circuit.push((performance.now() - t0) / REPS);
            if (!c) continue;
            isClosed++;
            // split: the solve alone (the graph from the last full pass)
            let s = null;
            t0 = performance.now();
            for (let r = 0; r < REPS; r++) s = split(pq[0], pq[1]);
            t.split.push((performance.now() - t0) / REPS);
            t.iterations.push(s.iterations);
            t.group.push(s.n);
            resid = Math.max(resid, s.residual);
        }
        return {
            scene: name,
            bodies: all.length,
            conductors,
            'pairs (median)': median(t.edges),
            'conductors touching (median)': median(t.nodes),
            'live from one source (median)': median(t.live),
            'step ms (mean)': r4(mean(t.step)),
            'full ms a tick': r4(mean(t.full)),
            'circuit ms a tick': r4(mean(t.circuit)),
            'closed ticks': `${isClosed} of ${ticks}`,
            'split ms a tick': r4(mean(t.split)),
            'split group (median)': median(t.group),
            'split iterations (median, most)': `${median(t.iterations)}, ${Math.max(0, ...t.iterations)}`,
            'split worst residual': resid,
            'ticks the graph changed': `${changes} of ${ticks - 1}`
        };
    } finally {
        fire.done();
    }
}

export async function measureAll(opts = {}) {
    const out = [];
    for (const name of names()) out.push(await measure(name, opts));
    return out;
}

// The same pass twice on one world gives the same groups and currents to the bit (it reads the contacts in the
// engine's order and nothing else)
export async function repeats(name = 'elec-metal-pile') {
    register();
    await fire.build(name);
    try {
        fire.step(600);
        const pq = poles();
        const once = () => {
            fullPass([pq[0]]);
            const groups = Array.from({ length: nodes }, (_, i) => `${nodeBody[i].id}>${nodeBody[find(i)].id}`).join(',');
            const s = closed(pq[0], pq[1]) ? split(pq[0], pq[1]) : null;
            return `${groups}|${s ? s.current : 'open'}|${s ? s.iterations : ''}`;
        };
        return once() === once();
    } finally {
        fire.done();
    }
}

// ---- The lab's own baseline --------------------------------------------------------------------------------
const taken = {};

export async function takeBaseline(list = names(), seconds = SECONDS) {
    register();
    Object.assign(taken, await fire.fingerprints(list, seconds));
    return Object.keys(taken).length;
}

export async function saveBaseline() {
    await fetch(`/__out/${BASELINE_FILE}`, { method: 'POST', body: JSON.stringify({ seconds: SECONDS, scenes: taken }, null, 1) });
    return Object.keys(taken).length;
}

// The scenes that no longer run as in the baseline ([] is right)
export async function check(list = null) {
    register();
    const res = await fetch(`/__lab/${BASELINE_FILE}`, { cache: 'reload' });
    if (!res.ok) throw new Error(`No ${BASELINE_FILE} yet: takeBaseline() and saveBaseline() first`);
    const baseline = await res.json();
    const all = list || Object.keys(baseline.scenes);
    const now = await fire.fingerprints(all, baseline.seconds);
    return all.filter(n => now[n] !== baseline.scenes[n]);
}

// ---- Cables (docs/pulleys.md, stage 6) ---------------------------------------------------------------------------
const cablesNow = () => Composite.allConstraints(world).filter(c => c.customMeta && c.customMeta.jointType === 'pulley' && c.customMeta.ropeKind === 'metal');
const lampsNow = () => Composite.allBodies(world).filter(b => b.customMeta && b.customMeta.lamp);

// Each cable scene, a row every half second for its first 3 s and then every 2 s to 10 s: each rope's kind, heat and
// current, each lamp's glow and current
export async function cables() {
    register();
    const out = {};
    for (const name of names().filter(n => n.startsWith('elec-cable'))) {
        await fire.build(name);
        const rows = [];
        try {
            for (let t = 0; t < 10;) {
                const dt = t < 3 ? 0.5 : 2;
                fire.step(Math.round(dt * 60));
                t += dt;
                const ropes = Composite.allConstraints(world).filter(c => c.customMeta && c.customMeta.jointType === 'pulley');
                rows.push(`${t} s: ${ropes.map(c => `${c.customMeta.ropeKind || 'plain'} heat ${(c.customMeta.ropeHeat || 0).toFixed(3)} ${cableAmps(c).toFixed(4)} A`).join(', ') || 'no rope'}; lamps ${lampsNow().map(l => `${lampGlow(l.customMeta).toFixed(3)} (${(l.customMeta.amps || 0).toFixed(4)} A)`).join(', ') || 'none'}`);
            }
        } finally {
            fire.done();
        }
        out[name] = rows;
    }
    return out;
}

// What a save, Rewind and Retry do to a hot cable. elec-cable-fuse: its two cables melt through together at a step;
//  - saved and loaded hot (at step 20), they have the same heat to the bit and melt at the same step;
//  - Rewound 0.5 s from after they melted, they are back in the world with their heat as it was at the snapshot's step
//    (the run not rewound's, to the bit), and melt again on the next materials tick, as that run did (Rewind leaves
//    state.stepCounter as it was, so the tick may come a step later than in that run);
//  - Retry after they melted brings them back, cold.
// elec-cable-lamp saved and loaded: the lamp's current the same once the circuit has run a tick.
// Returns { wrong: [names of the cases that came out wrong], numbers }.
export async function cableState() {
    const { resetMaterialState } = await import('../physics/materials.js');
    register();
    const wrong = [];
    const numbers = {};
    const check = (name, ok, value) => {
        numbers[name] = value;
        if (!ok) wrong.push(name);
    };
    const heats = () => cablesNow().map(c => c.customMeta.ropeHeat || 0);
    const meltStep = (from, most = 600) => {
        for (let i = 1; i <= most; i++) {
            fire.step(1);
            if (cablesNow().length < 2) return from + i;
        }
        return null;
    };
    // Not saved: when they melt, and their heat after each step until then
    await fire.build('elec-cable-fuse');
    let plain = null;
    const heatAt = [];
    try {
        for (let i = 1; i <= 600 && plain === null; i++) {
            fire.step(1);
            if (cablesNow().length < 2) plain = i;
            else heatAt[i] = heats();
        }
    } finally {
        fire.done();
    }
    check('melts unsaved', plain !== null, plain);
    // Saved and loaded at step 20
    await fire.build('elec-cable-fuse');
    try {
        fire.step(20);
        const before = heats();
        deserializeScene(JSON.parse(JSON.stringify(serializeScene())));
        setGravityState(true, true);
        const after = heats();
        check('heat kept by a save', before.length === 2 && before.every((v, k) => Object.is(v, after[k])) && before[0] > 0, [before, after]);
        check('kind kept by a save', cablesNow().length === 2, cablesNow().map(c => c.customMeta.ropeKind));
        const loaded = meltStep(20);
        check('loaded: melts at the same step', loaded === plain, loaded);
        // Retry after they melted
        resetMaterialState(Composite.allBodies(world));
        const back = cablesNow();
        check('Retry: both back, cold', back.length === 2 && back.every(c => !(c.customMeta.ropeHeat > 0)), back.map(c => c.customMeta.ropeHeat));
    } finally {
        fire.done();
    }
    // Rewind from 30 steps after they melted to 0.5 s back
    await fire.build('elec-cable-fuse');
    try {
        fire.step(plain + 30);
        const back = Math.round((0.5 * 60) / 2); // (a snapshot every 2 steps, the k-th taken after step 2(k + 1))
        state.timePaused = true;
        state.rewindCursor = Math.max(0, state.history.length - 1 - back);
        const at = 2 * (state.rewindCursor + 1);
        resumeFromRewind();
        check('Rewind: both back', cablesNow().length === 2, cablesNow().length);
        const hot = heats();
        const was = heatAt[at] || [];
        check('Rewind: their heat as at the snapshot', hot.length === 2 && hot.every((h, k) => Object.is(h, was[k])), [at, hot, was]);
        // (the next tick after the snapshot melted them in the run not rewound: here too, within the next two steps)
        const again = meltStep(at, 2);
        check('Rewind: melt on the next tick', again !== null && plain - at <= 2, [plain, again]);
    } finally {
        fire.done();
    }
    // The lamp circuit saved and loaded
    await fire.build('elec-cable-lamp');
    try {
        fire.step(120);
        const was = lampsNow()[0].customMeta.amps;
        deserializeScene(JSON.parse(JSON.stringify(serializeScene())));
        setGravityState(true, true);
        fire.step(2);
        const now = lampsNow()[0].customMeta.amps;
        check('lamp lit the same after a save', Math.abs(now - was) < 1e-9 && now > 0, [was, now]);
    } finally {
        fire.done();
    }
    return { wrong, numbers };
}
