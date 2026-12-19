// A test bench for fire and heat (docs/fire-and-materials.md, stage 0). The game doesn't load this module:
// import it from the console on the Sandbox screen of http://localhost:8137/ (dev/serve.py),
//     const lab = await import('/js/dev/firelab.js');
//     await lab.scenes();                        // the scene names ('tuz' only where dev/lab/fire-tuz.json is)
//     await lab.build('campfire'); lab.step(600); lab.frame();   // build one and step it by hand (events too)
//     const r = await lab.run('campfire', 60);   // { summary, timeline }: sampled every second
//     await lab.report(['campfire', 'tower']);   // a compact table, a row a scene
//     await lab.saveReport('before');            // every scene, into dev/lab/fire-before.json
//     await lab.shots('campfire', [3, 10, 20]);  // pictures at those seconds: dev/lab/fire-campfire-10s.png ...
//     await lab.takeBaseline(); await lab.saveBaseline();   ... after a change:   await lab.check();   // []
// Every scene is built in an emptied world with body ids, Math.random and the physics' own random numbers
// (physics/random.js) started over, so it repeats to the bit, frames drawn or not. Its lighting event says
// what is heated, when and how; heatBody(.., 1.5) there is held for a second, as a torch would (light). Times
// are seconds from the start of the scene; the report gives them from the lighting event ('+s').
//
// The measures, sampled every second: for each material how many are in the world, burning, hot (not burning,
// heat > 0.3) and gone (seen before, not in the world now); per step: when each material first caught, how
// many ever burned, the most burning at once, when nothing burns any more; at the end what is left (bodies
// by material, drops and grains by kind); ms a physics step and ms a frame (renderLoop called by hand: rAF
// doesn't run in the Browser pane). Size scenes watch single bodies: when each lit, went out and went, its
// highest heat and until when it was hot. What fires leave (stage 2, physics/burning.js): charcoal pieces now
// and at most, live ash grains and remains bodies at most (each second), the most bodies in the world at once
// (each step), when the flames were over (the last step wood or rubber burned) and where the fire was (the
// burning bodies' x span, each second: a fire front runs along a plank). Gas (stages 4 and 5, physics/gas.js): how
// much of each kind there is each second and at most, slag grains at most, drops made from steam, hydrogen pops,
// and what the gas costs a physics step, in the second with the most gas and at worst. Sparks (stage 5,
// physics/sparks.js): how many were thrown, landed, landed on fuel and lit it, the most in the air at once, and the
// highest and farthest one flew from where it was thrown.
//
// check() compares fingerprints (every body's position, angle, speed, heat, fire, wetness, to the last bit,
// every 10 s) against dev/lab/firebaseline.json, through dev/serve.py (POST /__out/<name>, GET /__lab/<name>).
// Long runs give the page a breath every 10 s of scene time; status says where a run is.
import { Bodies, Body, Composite, Constraint, Engine, engine, setNextId, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { FINGERPRINT } from '../matter/state.js';
import { physicsStep } from '../loop.js';
import { createPrimitiveShape, createStrokeRigidBody } from '../physics/factories.js';
import { makeFluidDrop } from '../physics/fluids.js';
import { allDrops } from '../physics/drops/index.js';
import { gasStats, gasTotals } from '../physics/gas.js';
import { burningDropCounts } from '../physics/fuels.js';
import { MATERIALS, applyMaterial, burningBodies, burningDrops, heatBody } from '../physics/materials.js';
import { seedPhysicsRandom } from '../physics/random.js';
import { sparkStats } from '../physics/sparks.js';
import { menuDemoRunning, startMenuDemo, stopMenuDemo } from '../scene/demo.js';
import { clearCanvas } from '../scene/editing.js';
import { deserializeScene } from '../scene/serialize.js';
import { applyGravityDirection, setGravityState } from '../scene/simulation.js';
import { buildCar, carDefaults } from '../tools/car.js';
import { addWell, makeWell } from '../toys/holes/core.js';
import { frame, gameStarted, shot } from './holelab.js';

export { frame };

const FIRST_ID = 1000000;
const STEP_MS = 1000 / 60;
const SEED = 20240229;
const SECONDS = 60;
const FLOOR = 894; // the top of the arena floor
const HOT = 0.3;
const PLAIN = '#38bdf8';
const BASELINE_FILE = 'firebaseline.json';

export const status = { scene: null, second: 0 };

// mulberry32, as holelab.js
function seeded(seed) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ---- Building ------------------------------------------------------------------------------------------
const colorOf = m => (m && MATERIALS[m] ? MATERIALS[m].color : PLAIN);

function add(body, material) {
    if (material) applyMaterial(body, material);
    worldAdd(body);
    return body;
}

function shape(kind, x, y, w, h, material = null, fixed = false, angle = 0) {
    const body = createPrimitiveShape(kind, x, y, w, h, colorOf(material), fixed);
    if (angle) Body.setAngle(body, angle);
    return add(body, material);
}

const box = (x, y, w, h, material = null, fixed = false, angle = 0) => shape('rectangle', x, y, w, h, material, fixed, angle);

function stroke(points, thickness, material = null, fixed = false) {
    return add(createStrokeRigidBody(points.map(([x, y]) => ({ x, y })), thickness, colorOf(material), fixed), material);
}

// count drops of a liquid (or grains of sand) in rows from (x, y) going up
function drops(x, y, count, kind, perRow = 16, r = 4.2) {
    const list = [];
    const gap = r * 2 + 0.6;
    for (let i = 0; i < count; i++) list.push(makeFluidDrop(x + (i % perRow) * gap, y - Math.floor(i / perRow) * gap, kind, r));
    worldAdd(list);
    return list;
}

// A heap of drops (or grains): rows of them from (x, y) going up, each row centred on the one below and lying in its
// gaps (a stack of rows all as wide would be no deeper than a trail the brush pours slowly)
function mound(x, y, rows, kind, r = 4.2) {
    const list = [];
    const gap = r * 2 + 0.6;
    rows.forEach((n, k) => {
        for (let i = 0; i < n; i++) list.push(makeFluidDrop(x + ((rows[0] - n) / 2 + i) * gap, y - k * gap * 0.87, kind, r));
    });
    worldAdd(list);
    return list;
}

// Blocks in a grid, cols x rows, standing on y (the bottom row's underside), centred on x
function heap(x, y, cols, rows, size, material) {
    const list = [];
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) list.push(box(x + (c - (cols - 1) / 2) * size, y - size / 2 - r * size, size, size, material));
    }
    return list;
}

const bottomMiddle = (list, cols) => list[Math.floor(cols / 2)];
// Lighting: a flame held to it for a second (heatBody at 1.5 every step, as a torch would): a piece buried in a
// heap lights only from a strong, steady heat (materials.js HOT_LIGHTS)
const HOLD = 60; // steps
const light = (b, steps = HOLD) => {
    heatBody(b, 1.5);
    if (current) current.holds.push([b, current.steps + steps]);
};

// The scenario's pile: coal at the bottom, wood in the middle, rubber on top, 300 pieces each of mixed small
// shapes (the shape factory's smallest: squares and circles 14-18 px, triangles and stars a little bigger)
const PILE_GAP = 28;
function pile(rand) {
    const kinds = ['rectangle', 'circle', 'triangle', 'star-hull'];
    const perRow = Math.floor(1500 / PILE_GAP);
    let n = 0;
    for (const material of ['coal', 'wood', 'rubber']) {
        for (let i = 0; i < 300; i++, n++) {
            const row = Math.floor(n / perRow);
            const col = n % perRow;
            const x = 50 + col * PILE_GAP + (row % 2) * (PILE_GAP / 2) + (rand() - 0.5) * 4;
            const y = FLOOR - 16 - row * PILE_GAP + (rand() - 0.5) * 4;
            const size = 14 + rand() * 4;
            shape(kinds[Math.floor(rand() * kinds.length)], x, y, size, size, material, false, rand() * Math.PI * 2);
        }
    }
}

// A loose heap: count pieces of mixed small shapes (16-22 px, turned at random) in staggered rows of 5 above
// the floor, centred on x, that fall together with gaps between them
function looseHeap(rand, x, count, material) {
    const kinds = ['rectangle', 'circle', 'triangle', 'star-hull'];
    const list = [];
    for (let n = 0; n < count; n++) {
        const row = Math.floor(n / 5);
        const px = x - 56 + (n % 5) * PILE_GAP + (row % 2) * (PILE_GAP / 2) + (rand() - 0.5) * 6;
        const py = FLOOR - 16 - row * PILE_GAP + (rand() - 0.5) * 4;
        const size = 16 + rand() * 6;
        list.push(shape(kinds[Math.floor(rand() * kinds.length)], px, py, size, size, material, false, rand() * Math.PI * 2));
    }
    return list;
}

function pileTop() {
    let top = FLOOR;
    Composite.allBodies(world).forEach(b => {
        if (b.customMeta && b.customMeta.material && !b.isStatic) top = Math.min(top, b.bounds.min.y);
    });
    return top;
}

// The wood piece nearest the middle of the wood
function middleWood() {
    const wood = Composite.allBodies(world).filter(b => b.customMeta && b.customMeta.material === 'wood');
    const cy = wood.reduce((s, b) => s + b.position.y, 0) / wood.length;
    let best = null;
    let bestD = Infinity;
    wood.forEach(b => {
        const d = Math.hypot(b.position.x - 800, b.position.y - cy);
        if (d < bestD) {
            bestD = d;
            best = b;
        }
    });
    return best;
}

function link(bodyA, pointA, bodyB, pointB, length, stiffness = 0.9) {
    return Constraint.create({ bodyA, pointA, bodyB, pointB, length, stiffness, damping: 0.05, customMeta: { jointType: 'chain', hidden: true } });
}

// A racer that drives itself to the right (state.material would make it of a material: not here)
function car(x, y) {
    const material = state.material;
    state.material = null;
    try {
        const made = buildCar({ ...carDefaults('racer'), drive: 'auto' }, { x, y }, 1);
        worldAdd([...made.bodies, ...made.constraints]);
        state.thrusters.push(...made.thrusters);
        return made.bodies[0];
    } finally {
        state.material = material;
    }
}

// Kindling: a 3x2 heap of 12 px sticks on the floor, its right side at x
function kindlingAt(x) {
    return heap(x - 18, FLOOR, 3, 2, 12, 'wood');
}

// A small wooden fire (a 3x3 heap of 22 px blocks) for the gravity and hole scenes
function smallFire(x, y) {
    const list = heap(x, y, 3, 3, 22, 'wood');
    return { list, lit: list[1] };
}

// ---- The scenes ----------------------------------------------------------------------------------------
// build(rand) makes the bodies and returns { events: [{ at, what, run }], watch: { label: body }, before() (run before
// every step, optional) }; gravity:
// 'down' (default), 'zero' or 'up'.
let tuzData; // undefined: not looked for yet; null: there is no dev/lab/fire-tuz.json here
let bigData; // the same for dev/lab/bigwood.json
const fileScene = n => (n === 'tuz' ? tuzData : ['bigwood', 'bigpaper', 'bigcoal', 'bigrubber'].includes(n) ? bigData : true);

export const SCENES = {
    'pile-lava': {
        about: 'the layered pile (300 rubber on top, 300 wood, 300 coal), settled 3 s, then 3 lava drops falling on top',
        build(rand) {
            pile(rand);
            return {
                events: [{
                    at: 3, what: '3 lava drops let go 320 px above the pile top, at x 800',
                    run() {
                        const y = Math.max(20, pileTop() - 320);
                        worldAdd([[800, y], [804, y + 3], [797, y + 1]].map(([x, yy]) => makeFluidDrop(x, yy, 'lava', 4.76)));
                    }
                }]
            };
        }
    },
    'pile-inside': {
        about: 'the same pile, settled 3 s, then the wood piece nearest the middle of the wood heated',
        build(rand) {
            pile(rand);
            return { events: [{ at: 3, what: 'heatBody(middle wood piece, 1.5)', run: () => light(middleWood()) }] };
        }
    },
    tuz: {
        about: "the user's own scene (dev/lab/fire-tuz.json): 392 rubber, 296 wood, 291 coal, 3 lava drops above",
        build() {
            deserializeScene(structuredClone(tuzData));
            return { events: [{ at: 0, what: 'the 3 lava drops in the save fall on the pile', run() {} }] };
        }
    },
    bigwood: {
        about: "the user's own scene (dev/lab/bigwood.json): an 829x445 wood block with lava drops on top: it should light where the lava lies within seconds",
        build() {
            deserializeScene(structuredClone(bigData));
            return { events: [{ at: 0, what: 'the lava in the save falls on the block', run() {} }] };
        }
    },
    bigcoal: {
        about: 'the same scene (dev/lab/bigwood.json) with the block made of coal: a big lump should catch where the lava lies and burn in from there, as the wood does',
        build() {
            const data = structuredClone(bigData);
            for (const d of data.bodies) if (d.meta && d.meta.material === 'wood') Object.assign(d.meta, { material: 'coal', color: '#1f2937' });
            deserializeScene(data);
            return { events: [{ at: 0, what: 'the lava in the save falls on the block', run() {} }] };
        }
    },
    bigrubber: {
        about: 'the same scene (dev/lab/bigwood.json) with the block made of rubber: a big slab should catch where the lava lies and burn in from there, dripping tar, as the wood does',
        build() {
            const data = structuredClone(bigData);
            for (const d of data.bodies) if (d.meta && d.meta.material === 'wood') Object.assign(d.meta, { material: 'rubber', color: '#ec4899' });
            deserializeScene(data);
            return { events: [{ at: 0, what: 'the lava in the save falls on the block', run() {} }] };
        }
    },
    bigpaper: {
        about: 'the same scene (dev/lab/bigwood.json) with the block made of paper: a big sheet should burn in from where the lava lies, as the wood does',
        build() {
            const data = structuredClone(bigData);
            for (const d of data.bodies) if (d.meta && d.meta.material === 'wood') Object.assign(d.meta, { material: 'paper', color: '#f3ecd8' });
            deserializeScene(data);
            return { events: [{ at: 0, what: 'the lava in the save falls on the block', run() {} }] };
        }
    },
    'old-drops': {
        about: "a save as the game before particle drops wrote one (its drops Box2D circles, turned as they rolled): 160 water drops and 120 grains of sand in a stone tub and 24 lava drops on a wooden block, each saved turned, half with an old body's exact settings and a group; at 2 s all of them turned and scaled about the tub's middle, as the Select tool does a group, and one set fixed, turned and spun (a drop takes none of it). Loading it must not throw (it did on 169f5bf)",
        build() {
            const saved = (x, y, kind, color, r, i) => ({
                x, y, angle: Math.round((((i * 2.399) % 6.283) - 3.1416) * 1000) / 1000, isStatic: false,
                restitution: kind === 'sand' ? 0.05 : 0.15, friction: kind === 'sand' ? 0.75 : 0.002, group: i % 4 === 0 ? -7 : 0,
                circleRadius: r, ...(i % 2 ? { frictionStatic: 0.5, slop: 0.05 } : {}),
                meta: { color, isFluid: true, fluidKind: kind, radius: r }
            });
            const bodies = [];
            for (let i = 0; i < 160; i++) bodies.push(saved(640 + (i % 20) * 9, FLOOR - 8 - Math.floor(i / 20) * 9, 'water', '#38bdf8', 4.2, i));
            for (let i = 0; i < 120; i++) bodies.push(saved(642 + (i % 20) * 8, FLOOR - 90 - Math.floor(i / 20) * 8, 'sand', '#fbbf24', 3.64, i));
            for (let i = 0; i < 24; i++) bodies.push(saved(1160 + (i % 8) * 10, FLOOR - 70 - Math.floor(i / 8) * 10, 'lava', '#f97316', 4.76, i));
            deserializeScene({ version: 3, frame: 'world', exact: true, floorEnabled: true, jellies: [], thrusters: [], attractors: [], portals: [], bodies, constraints: [] });
            box(630, FLOOR - 70, 12, 140, 'stone', true);
            box(830, FLOOR - 70, 12, 140, 'stone', true);
            box(1195, FLOOR - 25, 120, 50, 'wood');
            return {
                events: [{
                    at: 2, what: 'every drop turned 0.05 rad and scaled 1.02 about (730, 820); one drop set fixed, turned and spun',
                    run() {
                        const drops = allDrops();
                        const mid = { x: 730, y: 820 };
                        for (const d of drops) {
                            Body.rotate(d, 0.05, mid);
                            Body.scale(d, 1.02, 1.02, mid);
                        }
                        const one = drops[0];
                        if (one) {
                            Body.setStatic(one, true);
                            Body.setAngle(one, 1);
                            Body.setAngularVelocity(one, 0.3);
                        }
                    }
                }]
            };
        }
    },
    campfire: {
        about: 'two logs leaning together on a flat log over a bed of coal, lit with a small piece of wood',
        build() {
            heap(800, FLOOR, 12, 2, 16, 'coal');
            box(800, 853, 160, 18, 'wood');
            box(768, 811, 90, 16, 'wood', false, -Math.PI / 4);
            box(832, 811, 90, 16, 'wood', false, Math.PI / 4);
            const kindling = box(800, 837, 14, 14, 'wood');
            return { events: [{ at: 1, what: 'heatBody(14 px kindling between the logs, 1.5)', run: () => light(kindling) }] };
        }
    },
    tower: {
        about: 'a wooden frame of 5 storeys (posts 12x60, beams 120x12), lit at its foot',
        build() {
            for (let i = 0; i < 5; i++) {
                const base = FLOOR - i * 72;
                box(760, base - 30, 12, 60, 'wood');
                box(840, base - 30, 12, 60, 'wood');
                box(800, base - 66, 120, 12, 'wood');
            }
            const kindling = box(747, FLOOR - 8, 16, 16, 'wood'); // against the left post's foot (1 px into it)
            return { events: [{ at: 1, what: 'heatBody(16 px kindling against the left post\'s foot, 1.5)', run: () => light(kindling) }] };
        }
    },
    bridge: {
        about: 'a deck of 12 wooden planks between two stone banks, a fire on a pillar under its middle, a car driving across from 6 s',
        build() {
            const left = box(250, 750, 500, 300, 'stone', true);
            const right = box(1350, 750, 500, 300, 'stone', true);
            const n = 12;
            const step = 600 / n;
            const len = step - 3;
            const group = state.nextCollisionGroup--;
            const planks = [];
            for (let i = 0; i < n; i++) {
                const p = box(500 + step * (i + 0.5), 606, len, 12, 'wood');
                p.collisionFilter.group = group;
                p.parts.forEach(q => { q.collisionFilter.group = group; });
                planks.push(p);
            }
            const corner = (end, side) => ({ x: (end * len) / 2, y: (side * 12) / 2 });
            const joints = [];
            for (let i = 0; i + 1 < n; i++) {
                for (const side of [-1, 1]) joints.push(link(planks[i], corner(1, side), planks[i + 1], corner(-1, side), 3));
            }
            for (const side of [-1, 1]) {
                const a = planks[0];
                const z = planks[n - 1];
                const pa = corner(-1, side);
                const pz = corner(1, side);
                joints.push(link(a, pa, left, { x: a.position.x + pa.x - left.position.x, y: a.position.y + pa.y - left.position.y }, 0, 1));
                joints.push(link(z, pz, right, { x: z.position.x + pz.x - right.position.x, y: z.position.y + pz.y - right.position.y }, 0, 1));
            }
            worldAdd(joints);
            box(800, 781, 60, 226, 'stone', true);
            const fire = heap(800, 668, 3, 2, 20, 'wood');
            return {
                events: [
                    { at: 1, what: 'heatBody(bottom middle block of a 3x2 wood fire 16 px under the deck, 1.5)', run: () => light(bottomMiddle(fire, 3)) },
                    { at: 6, what: 'a racer (auto drive) set on the left bank', run: () => car(200, 570) }
                ]
            };
        }
    },
    tyre: {
        about: 'a rubber wheel (68 px) on a 3x2 wood fire between two stone blocks',
        build() {
            box(740, FLOOR - 30, 40, 60, 'stone', true);
            box(860, FLOOR - 30, 40, 60, 'stone', true);
            const fire = heap(800, FLOOR, 3, 2, 20, 'wood');
            const tyre = shape('circle', 800, 819, 68, 68, 'rubber');
            return { events: [{ at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 3)) }], watch: { tyre } };
        }
    },
    pan: {
        about: 'a metal plate on two stone blocks, 20 px over a 6x2 wood fire, 3 ice cubes on it',
        build() {
            box(690, FLOOR - 30, 30, 60, 'stone', true);
            box(910, FLOOR - 30, 30, 60, 'stone', true);
            const fire = heap(800, FLOOR, 6, 2, 20, 'wood');
            const plate = box(800, 828, 260, 12, 'metal');
            [760, 800, 840].forEach(x => box(x, 810, 22, 22, 'ice'));
            return { events: [{ at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 6)) }], watch: { plate } };
        }
    },
    coalbed: {
        about: 'a bed of 60 coal blocks (16 px), 24 lava drops poured on it',
        build() {
            heap(800, FLOOR, 20, 3, 16, 'coal');
            return { events: [{ at: 1, what: '24 lava drops let go 80 px above the bed', run: () => drops(750, 760, 24, 'lava', 12) }] };
        }
    },
    douse: {
        // (stage 2: a loose heap, burning well, rather than a tight 5x4 block of crates lit at one corner that had
        // hardly caught when the water came: water has to be able to run in between the pieces, as it does in a
        // real fire, and there has to be a fire for it to put out)
        about: 'a loose heap of 30 wooden pieces (mixed shapes 16-22 px), lit along its foot; 200 water drops poured on '
            + 'it 20 s after lighting',
        build(rand) {
            const list = looseHeap(rand, 800, 30, 'wood');
            const foot = () => [...list].sort((a, b) => b.position.y - a.position.y).slice(0, 4);
            return {
                events: [
                    { at: 1, what: 'heatBody(the 4 lowest pieces, 1.5)', run: () => foot().forEach(b => light(b)) },
                    { at: 21, what: '200 water drops let go above the heap', run: () => drops(730, 640, 200, 'water', 16) }
                ]
            };
        }
    },
    smother: {
        about: 'the same burning heap; 200 grains of sand poured on it 10 s after lighting',
        build() {
            const fire = heap(800, FLOOR, 5, 4, 22, 'wood');
            return {
                events: [
                    { at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 5)) },
                    { at: 11, what: '200 sand grains let go above the heap', run: () => drops(735, 700, 200, 'sand', 16, 3.6) }
                ]
            };
        }
    },
    'glass-lava': {
        about: 'a pool of 160 lava drops between two walls, 6 glass blocks (30 px) dropped into it',
        build() {
            lavaPool();
            for (let i = 0; i < 6; i++) box(680 + i * 48, 760, 30, 30, 'glass');
            return { events: [{ at: 0, what: 'the glass falls into the pool', run() {} }] };
        }
    },
    'zero-g': {
        about: 'a 3x3 heap of wood (22 px) in zero gravity, its middle block lit',
        gravity: 'zero',
        build() {
            const fire = smallFire(800, 500);
            return { events: [{ at: 1, what: 'heatBody(bottom middle block, 1.5)', run: () => light(fire.lit) }] };
        }
    },
    'upside-down': {
        about: 'a 3x3 heap of wood (22 px) under a fixed slab, gravity up',
        gravity: 'up',
        build() {
            box(800, 300, 400, 20, null, true);
            const list = [];
            for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) list.push(box(800 + (c - 1) * 22, 310 + 11 + r * 22, 22, 22, 'wood'));
            return { events: [{ at: 1, what: 'heatBody(middle block against the slab, 1.5)', run: () => light(list[1]) }] };
        }
    },
    hole: {
        about: 'a 3x3 heap of wood (22 px) on the floor, a black hole (strength 1) 300 px to its right',
        build() {
            const fire = smallFire(600, FLOOR);
            addWell(makeWell({ x: 900, y: 700 }));
            return { events: [{ at: 1, what: 'heatBody(bottom middle block, 1.5)', run: () => light(fire.lit) }] };
        }
    },
    acid: {
        about: 'a 40 px block of each material on the floor, 6 drops of acid let go over each',
        build() {
            ['wood', 'coal', 'rubber', 'metal', 'stone', 'glass', 'ice', 'tnt'].forEach((m, i) => {
                const x = 240 + i * 160;
                box(x, FLOOR - 20, 40, 40, m);
                drops(x - 9, FLOOR - 70, 6, 'acid', 3);
            });
            return { events: [{ at: 0, what: 'the acid falls on the blocks', run() {} }] };
        }
    },
    'size-burn': {
        about: 'wood 160 px long: a twig (4 px thick), a plank (12), a log (30) and a beam (60), 400 px apart, each lit alone',
        build() {
            const watch = {};
            [['twig', 4], ['plank', 12], ['log', 30], ['beam', 60]].forEach(([name, t], i) => {
                const x = 200 + i * 400;
                watch[name] = stroke([[x - 80, FLOOR - t / 2], [x + 80, FLOOR - t / 2]], t, 'wood');
            });
            return { events: [{ at: 1, what: 'heatBody(each of the four, 1.5)', run: () => Object.values(watch).forEach(b => light(b)) }], watch };
        }
    },
    'size-reach': {
        about: 'a small wood fire (one 20 px block) and a big one (6x5 blocks); a 30 px wooden crate 40 px beside each '
            + '(loose, on the floor) and one 40 px above each (fixed)',
        build() {
            const small = [box(400, FLOOR - 10, 20, 20, 'wood')];
            const big = heap(1100, FLOOR, 6, 5, 20, 'wood');
            const watch = {
                smallSide: box(465, FLOOR - 15, 30, 30, 'wood'),
                smallAbove: box(400, FLOOR - 20 - 40 - 15, 30, 30, 'wood', true),
                bigSide: box(1215, FLOOR - 15, 30, 30, 'wood'),
                bigAbove: box(1100, FLOOR - 100 - 40 - 15, 30, 30, 'wood', true)
            };
            return { events: [{ at: 1, what: 'heatBody(every block of both fires, 1.5)', run: () => [...small, ...big].forEach(b => light(b)) }], watch };
        }
    },
    'lone-log': {
        about: 'a log (160x30) alone on the floor, lit by kindling (a 3x2 heap of 12 px sticks) against its end',
        build() {
            const log = box(400, FLOOR - 15, 160, 30, 'wood');
            const kindling = kindlingAt(320);
            return { events: [{ at: 1, what: 'heatBody(each piece of kindling, 1.5)', run: () => kindling.forEach(b => light(b)) }], watch: { log } };
        }
    },
    stack: {
        about: 'four such logs stacked, lit by the same kindling against the bottom one',
        build() {
            const logs = [0, 1, 2, 3].map(i => box(400 + (i % 2) * 12, FLOOR - 15 - i * 30, 160, 30, 'wood'));
            const kindling = kindlingAt(320);
            return {
                events: [{ at: 1, what: 'heatBody(each piece of kindling, 1.5)', run: () => kindling.forEach(b => light(b)) }],
                watch: { bottom: logs[0], second: logs[1], top: logs[3] }
            };
        }
    },
    'plank-front': {
        about: 'a plank (240x12) laid from a stone block (24 px) to a heap of kindling (3x2 of 12 px sticks) under its left end',
        build() {
            box(890, FLOOR - 12, 24, 24, 'stone');
            const plank = box(800, FLOOR - 30, 240, 12, 'wood');
            const kindling = kindlingAt(710);
            return { events: [{ at: 1, what: 'heatBody(each piece of kindling, 1.5)', run: () => kindling.forEach(b => light(b)) }], watch: { plank } };
        }
    },
    'stroke-front': {
        about: 'a drawn wooden stroke (10 px thick, 360 px long, bent) on the floor, 8 lava drops let fall on its left end',
        build() {
            const line = stroke([[560, FLOOR - 5], [680, FLOOR - 5], [760, FLOOR - 14], [840, FLOOR - 5], [920, FLOOR - 5]], 10, 'wood');
            return {
                events: [{ at: 1, what: '8 lava drops let go 30 px above its left end', run: () => drops(566, FLOOR - 40, 8, 'lava', 4, 4.76) }],
                watch: { line }
            };
        }
    },
    'fixed-plank': {
        about: 'a fixed wooden plank (300x12) 120 px over the floor, 6 lava drops let fall on its left end: it burns along '
            + 'from there in fixed pieces',
        build() {
            const plank = box(800, FLOOR - 120, 300, 12, 'wood', true);
            return {
                events: [{ at: 1, what: '6 lava drops let go 20 px above its left end', run: () => drops(660, FLOOR - 146, 6, 'lava', 3, 4.76) }],
                watch: { plank }
            };
        }
    },
    'fixed-floor': {
        about: 'a fixed wooden platform (400x12) 60 px over the floor with a 3x3 wood fire (22 px blocks) on its middle: '
            + 'it burns through under the fire and stays fixed either side',
        build() {
            const floor = box(800, FLOOR - 60, 400, 12, 'wood', true);
            const fire = smallFire(800, FLOOR - 66);
            return { events: [{ at: 1, what: 'heatBody(bottom middle block of the fire, 1.5)', run: () => light(fire.lit) }], watch: { floor } };
        }
    },
    shelf: {
        about: 'a wooden shelf (200x12) hung by two ropes from fixed points, 2 stone blocks on it, a 4x3 wood fire 20 px '
            + 'under its left end: it burns through there, the rope lets go and the shelf swings down',
        build() {
            const y = FLOOR - 86;
            const plank = box(800, y, 200, 12, 'wood');
            const ropes = [-1, 1].map(side => {
                const at = { x: 800 + side * 94, y: y - 150 };
                return Constraint.create({ pointA: at, bodyB: plank, pointB: { x: side * 94, y: 0 }, length: 150 - 6, stiffness: 0.9, damping: 0.05, customMeta: { jointType: 'chain' } });
            });
            worldAdd(ropes);
            box(840, y - 21, 30, 30, 'stone');
            box(870, y - 21, 30, 30, 'stone');
            const fire = heap(712, FLOOR, 4, 3, 20, 'wood');
            return { events: [{ at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 4)) }], watch: { plank } };
        }
    },
    'cell-shelf': {
        about: 'a thick wooden shelf (240x36, burns in cells) hung by two ropes from fixed points, a 4x3 wood fire 20 px '
            + 'under its left end: the left rope lets go once the wood under it is charred (stage 3: joints hold by their cell)',
        build() {
            const y = FLOOR - 100;
            const plank = box(800, y, 240, 36, 'wood');
            const ropes = [-1, 1].map(side => {
                const at = { x: 800 + side * 110, y: y - 150 };
                return Constraint.create({ pointA: at, bodyB: plank, pointB: { x: side * 110, y: 0 }, length: 150 - 6, stiffness: 0.9, damping: 0.05, customMeta: { jointType: 'chain' } });
            });
            worldAdd(ropes);
            const fire = heap(690, FLOOR, 4, 3, 20, 'wood');
            return { events: [{ at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 4)) }], watch: { plank } };
        }
    },
    'cell-douse': {
        about: 'a log (240x40) burning all along, at 10 s 8 water drops (too few to douse all of it) let fall on its '
            + 'left end: its top there goes out, the rest burns on (wet per cell, material grid stage 5b)',
        build() {
            const log = box(500, FLOOR - 20.5, 240, 40, 'wood');
            return {
                events: [
                    { at: 1, what: 'heatBody(the log, 1.5)', run: () => light(log) },
                    { at: 10, what: '8 water drops let go 30 px above its left end', run: () => drops(388, FLOOR - 70, 8, 'water', 8) }
                ],
                watch: { log }
            };
        }
    },
    'ice-lava': {
        about: 'a block of ice (160x60) on the floor, 12 lava drops let fall on its left end at 1 s: it melts there first, '
            + 'into water, and the rest of it stays (ice melting by cells, material grid stage 5c)',
        build() {
            const ice = box(500, FLOOR - 30.5, 160, 60, 'ice');
            return {
                events: [{ at: 1, what: '12 lava drops let go 20 px above its left end', run: () => drops(432, FLOOR - 80, 12, 'lava', 6) }],
                watch: { ice }
            };
        }
    },
    'ice-fire': {
        about: 'a block of ice (80x80) 25 px from the right end of a log (160x30) lit all along at 1 s, each on a stone '
            + 'pedestal 20 px high, so its meltwater runs into the trench between (not into the fire): its side towards '
            + 'the fire melts first',
        build() {
            box(400, FLOOR - 10, 160, 20, 'stone', true);
            box(545, FLOOR - 10, 80, 20, 'stone', true);
            const log = box(400, FLOOR - 35, 160, 30, 'wood');
            const ice = box(545, FLOOR - 60.5, 80, 80, 'ice');
            return { events: [{ at: 1, what: 'heatBody(the log, 1.5)', run: () => light(log) }], watch: { ice, log } };
        }
    },
    'acid-wood': {
        about: 'a block of wood (160x60) on the floor, 24 acid drops let fall on its left end at 1 s: acid eats that end '
            + 'away, cell by cell (material grid stage 5d), and the rest stays as it was',
        build() {
            const block = box(500, FLOOR - 30.5, 160, 60, 'wood');
            return {
                events: [{ at: 1, what: '24 acid drops let go 20 px above its left end', run: () => drops(428, FLOOR - 80, 24, 'acid', 6) }],
                watch: { block }
            };
        }
    },
    'acid-through': {
        about: 'a block of wood (40x40) on the floor, 64 acid drops poured on it at 1 s: acid eats it through, cell by '
            + 'cell, and it leaves slag',
        build() {
            const block = box(500, FLOOR - 20.5, 40, 40, 'wood');
            return {
                events: [{ at: 1, what: '64 acid drops let go 30 px above it', run: () => drops(470, FLOOR - 80, 64, 'acid', 8) }],
                watch: { block }
            };
        }
    },
    'acid-gate': {
        about: 'a fixed wooden plank (240x24) 100 px over the floor, 30 acid drops let fall on its middle at 1 s: acid eats '
            + 'down through it in cells, and the fixed pieces either side stay where they are',
        build() {
            const plank = box(500, FLOOR - 112, 240, 24, 'wood', true);
            return {
                events: [{ at: 1, what: '30 acid drops let go 30 px above its middle', run: () => drops(488, FLOOR - 160, 30, 'acid', 4) }],
                watch: { plank }
            };
        }
    },
    'acid-stroke': {
        about: 'a drawn stroke with no material (200 px, 16 thick) on the floor, 30 acid drops let fall on its right end at '
            + '1 s: acid eats that end away in cells',
        build() {
            const line = stroke([[400, FLOOR - 9], [600, FLOOR - 9]], 16);
            return {
                events: [{ at: 1, what: '30 acid drops let go 30 px above its right end', run: () => drops(560, FLOOR - 60, 30, 'acid', 8) }],
                watch: { line }
            };
        }
    },
    'cell-snap': {
        about: 'a thick wooden beam (300x34, burns in cells) on two fixed stone posts 260 apart, a 60x60 stone block on its '
            + 'middle, a 4x3 wood fire under its middle: it chars from below and snaps under the stone (stage 3)',
        build() {
            const top = FLOOR - 120;
            box(670, FLOOR - 52, 20, 104, 'stone', true);
            box(930, FLOOR - 52, 20, 104, 'stone', true);
            const beam = box(800, top - 17 + 16, 300, 34, 'wood');
            box(800, top - 34 + 16 - 31, 60, 60, 'stone');
            const fire = heap(800, FLOOR, 4, 3, 20, 'wood');
            return { events: [{ at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 4)) }], watch: { beam } };
        }
    },
    relight: {
        about: 'a burnt-out fire: a cold heap of charcoal (8x2 of 14 px); one wooden stick (40x8), lit, dropped on it at 1 s',
        build() {
            heap(800, FLOOR, 8, 2, 14, 'charcoal');
            return {
                events: [{
                    at: 1, what: 'a 40x8 wooden stick made 60 px above the heap and heatBody(it, 1.5)',
                    run() {
                        const stick = box(800, FLOOR - 28 - 60, 40, 8, 'wood', false, 0.3);
                        light(stick);
                    }
                }]
            };
        }
    },
    'coal-lump': {
        about: 'a coal lump (48 px) alone on the floor, a torch held to it for 40 s: does it crumble as it burns?',
        build() {
            const lump = box(800, FLOOR - 24, 48, 48, 'coal');
            return { events: [{ at: 1, what: 'heatBody(the lump, 1.5) held 40 s', run: () => light(lump, 40 * 60) }], watch: { lump } };
        }
    },
    'size-store': {
        about: 'a small (20 px) and a big (80 px) stone block heated to the same heat, a 30 px wooden crate touching each',
        build() {
            const watch = {
                smallStone: box(400, FLOOR - 10, 20, 20, 'stone'),
                smallCrate: box(425, FLOOR - 15, 30, 30, 'wood'),
                bigStone: box(1100, FLOOR - 40, 80, 80, 'stone'),
                bigCrate: box(1155, FLOOR - 15, 30, 30, 'wood')
            };
            return { events: [{ at: 1, what: 'heatBody(each stone, 1)', run: () => [watch.smallStone, watch.bigStone].forEach(b => heatBody(b, 1)) }], watch };
        }
    },

    // ---- glass: sand and glass melt in lava into molten glass, which sets into beads (physics/glassworks.js) ----
    'sand-lava': {
        about: 'the glass-lava pool (160 lava drops between two walls); 120 grains of sand let fall on it at 1 s',
        build() {
            lavaPool();
            return { events: [{ at: 1, what: '120 sand grains let go 120 px above the pool', run: () => drops(720, FLOOR - 130, 120, 'sand', 15, 3.6) }] };
        }
    },
    'pane-lava': {
        about: 'the same pool; a thin glass pane (160x8) dropped flat into it',
        build() {
            lavaPool();
            const pane = box(800, 790, 160, 8, 'glass');
            return { events: [{ at: 0, what: 'the pane falls into the pool', run() {} }], watch: { pane } };
        }
    },
    'block-lava': {
        about: 'the same pool; a thick glass block (60x60) dropped into it',
        build() {
            lavaPool();
            const block = box(800, 760, 60, 60, 'glass');
            return { events: [{ at: 0, what: 'the block falls into the pool', run() {} }], watch: { block } };
        }
    },
    'glass-end': {
        about: 'a glass block (160x40) on the floor, 30 lava drops let fall on its left end at 1 s: that end softens and '
            + 'melts into molten glass, the rest stays (material grid stage 5e)',
        build() {
            const block = box(500, FLOOR - 20.5, 160, 40, 'glass');
            return {
                events: [{ at: 1, what: '30 lava drops let go 20 px above its left end', run: () => drops(424, FLOOR - 70, 30, 'lava', 6) }],
                watch: { block }
            };
        }
    },
    'molten-stone': {
        about: 'a fixed stone slab (400x24) on the floor; 120 drops of molten glass poured onto it from 1 s to 3 s: they set into beads',
        build(rand) {
            const slab = box(800, FLOOR - 12, 400, 24, 'stone', true);
            const events = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({
                at: 1 + i / 4, what: `15 drops of molten glass let go 100 px above the slab (${i + 1} of 8)`,
                run: () => pour(800, FLOOR - 124, 15, 'moltenGlass', rand)
            }));
            return { events, watch: { slab } };
        }
    },
    'molten-water': {
        about: 'a puddle of 100 drops of molten glass in a fixed stone basin; 120 water drops poured on it at 2 s',
        build(rand) {
            box(800, FLOOR - 8, 300, 16, 'stone', true);
            box(644, FLOOR - 40, 12, 80, 'stone', true);
            box(956, FLOOR - 40, 12, 80, 'stone', true);
            pour(800, FLOOR - 60, 100, 'moltenGlass', rand, 240, 60);
            return { events: [{ at: 2, what: '120 water drops let go 120 px above the puddle', run: () => drops(730, FLOOR - 140, 120, 'water', 16) }] };
        }
    },
    // ---- gas (stages 4 and 5: physics/gas.js, physics/acid.js) ----
    'gas-acid': {
        about: 'a 40 px block of each material (and a plain one) on the floor, 14 drops of acid let go over each: what it '
            + 'eats fizzes into fumes (hydrogen from metal), shrinks and leaves slag',
        build() {
            const watch = {};
            ['wood', 'coal', 'rubber', 'metal', 'stone', 'glass', 'ice', 'tnt', 'charcoal', null].forEach((m, i) => {
                const x = 170 + i * 140;
                watch[m || 'plain'] = box(x, FLOOR - 20, 40, 40, m);
                drops(x - 13, FLOOR - 70, 14, 'acid', 4);
            });
            return { events: [{ at: 0, what: 'the acid falls on the blocks', run() {} }], watch };
        }
    },
    'gas-pop': {
        about: 'a 40 px metal block in a pool of 24 acid drops (between two low stone walls), under an upturned stone cup '
            + '(fixed: 180 wide, 120 deep, its rim 74 px over the floor), a stone post (fixed) beside the block up into the cup; '
            + 'at 10 s a lit wooden stick is laid on the post',
        build() {
            box(735, FLOOR - 12, 10, 24, 'stone', true);
            box(865, FLOOR - 12, 10, 24, 'stone', true);
            const block = box(795, FLOOR - 20, 40, 40, 'metal');
            drops(748, FLOOR - 50, 24, 'acid', 12);
            box(800, FLOOR - 200, 180, 12, 'stone', true);
            box(716, FLOOR - 134, 12, 120, 'stone', true);
            box(884, FLOOR - 134, 12, 120, 'stone', true);
            box(848, FLOOR - 62, 16, 124, 'stone', true);
            return {
                events: [{
                    at: 10, what: 'a 36x8 wooden stick laid on the post (in the cup, 76 px under its roof), and heatBody(it, 1.5)',
                    run() { light(box(848, FLOOR - 128, 36, 8, 'wood')); }
                }],
                watch: { block }
            };
        }
    },
    // ---- acid etching metal (physics/etch.js and the etch-*.js beside it) ----
    'etch-tub': {
        about: 'a metal tub of acid: two fixed metal posts (40x330) with a loose metal slab (238x109) on the floor '
            + 'between them, 370 drops of acid let go over the slab (a scene a player made)',
        build() {
            const left = box(548, FLOOR - 165, 40, 330, 'metal', true);
            const right = box(828, FLOOR - 170, 40, 340, 'metal', true);
            const slab = box(688, FLOOR - 55, 238, 109, 'metal');
            drops(572, FLOOR - 118, 370, 'acid', 25);
            return { events: [{ at: 0, what: 'the acid falls into the tub', run() {} }], watch: { left, right, slab } };
        }
    },
    'etch-tank': {
        about: 'a tank with a thin metal floor: a loose metal plate (200x10) on two stone posts, fixed stone walls '
            + 'at its ends; 120 drops of acid let go into it. The plate should be eaten through and the acid drain',
        build() {
            box(612, FLOOR - 40, 16, 80, 'stone', true);
            box(788, FLOOR - 40, 16, 80, 'stone', true);
            const plate = box(700, FLOOR - 85, 200, 10, 'metal');
            box(594, FLOOR - 140, 12, 120, 'stone', true);
            box(806, FLOOR - 140, 12, 120, 'stone', true);
            drops(608, FLOOR - 100, 120, 'acid', 20);
            return { events: [{ at: 0, what: 'the acid falls on the plate', run() {} }], watch: { plate } };
        }
    },
    'etch-beam': {
        about: 'a metal beam (320x14) across two fixed stone posts 260 apart, a 60 px stone block on its middle; '
            + 'at 1 s 50 drops of acid let go onto the beam beside the block. The beam should weaken and give way',
        build() {
            box(570, FLOOR - 100, 30, 200, 'stone', true);
            box(830, FLOOR - 100, 30, 200, 'stone', true);
            const beam = box(700, FLOOR - 207, 320, 14, 'metal');
            const load = box(700, FLOOR - 244, 60, 60, 'stone');
            return {
                events: [{ at: 1, what: '50 drops of acid let go 60 px over the beam, left of the block', run: () => drops(615, FLOOR - 280, 50, 'acid', 6) }],
                watch: { beam, load }
            };
        }
    },
    'etch-wall': {
        about: 'a fixed metal wall (30x260) standing on the floor, a fixed stone wall 120 px to its left; 161 drops of '
            + 'acid let go between them. The wall should wear away on its wet side, below where the acid stands',
        build() {
            const wall = box(760, FLOOR - 130, 30, 260, 'metal', true);
            box(624, FLOOR - 130, 12, 260, 'stone', true);
            mound(640, FLOOR - 6, [12, 11, 12, 11, 12, 11, 12, 11, 12, 11, 12, 11, 12, 11], 'acid'); // (staggered rows press
            // on the walls, as a pool does: columns would stand on each other)
            return { events: [{ at: 0, what: 'the acid falls between the walls', run() {} }], watch: { wall } };
        }
    },
    'etch-cup': {
        about: 'a cup drawn in metal (a loose U-shaped stroke 12 thick, 160 wide, 110 deep) on the floor, 80 drops of '
            + 'acid let go into it',
        build() {
            const cup = stroke([[620, FLOOR - 120], [624, FLOOR - 20], [640, FLOOR - 8], [760, FLOOR - 8], [776, FLOOR - 20], [780, FLOOR - 120]], 12, 'metal');
            drops(640, FLOOR - 40, 80, 'acid', 14);
            return { events: [{ at: 0, what: 'the acid falls into the cup', run() {} }], watch: { cup } };
        }
    },
    'etch-drip': {
        about: 'a loose metal plate (160x24) on the floor, 8 drops of acid let go over it one by one, a second apart: '
            + 'a few small pits',
        build() {
            const plate = box(700, FLOOR - 12, 160, 24, 'metal');
            const events = [];
            for (let i = 0; i < 8; i++) {
                const x = 640 + i * 17;
                events.push({ at: i, what: `a drop of acid let go 80 px over the plate at x ${x}`, run: () => drops(x, FLOOR - 100, 1, 'acid') });
            }
            return { events, watch: { plate } };
        }
    },
    'gas-rain': {
        about: 'a pool of 120 lava drops between two walls, a cold stone slab (fixed, 420 wide) 300 px over it; 90 water '
            + 'drops let go between them at 2 s: the steam gathers under the slab and drips back',
        build() {
            box(640, FLOOR - 54, 12, 108, null, true);
            box(960, FLOOR - 54, 12, 108, null, true);
            drops(652, FLOOR - 5, 120, 'lava', 34);
            box(800, FLOOR - 330, 420, 20, 'stone', true);
            return { events: [{ at: 2, what: '90 water drops let go 120 px over the lava', run: () => drops(740, FLOOR - 120, 90, 'water', 10) }] };
        }
    },
    'gas-ceiling': {
        about: 'a 5x3 heap of wood (20 px) with a fixed slab (500x16, plain) 260 px over the floor, lit along its foot: the '
            + 'smoke gathers under the slab and drifts out past its ends',
        build() {
            const fire = heap(800, FLOOR, 5, 3, 20, 'wood');
            box(800, FLOOR - 260, 500, 16, null, true);
            return { events: [{ at: 1, what: 'heatBody(the 5 bottom blocks, 1.5)', run: () => fire.slice(0, 5).forEach(b => light(b)) }] };
        }
    },
    'gas-zero-g': {
        about: 'a 3x3 heap of wood (22 px) with a 22 px rubber block beside it, in zero gravity, its middle lit: the smoke '
            + 'only spreads',
        gravity: 'zero',
        build() {
            const fire = smallFire(800, 500);
            box(845, 467, 22, 22, 'rubber');
            return { events: [{ at: 1, what: 'heatBody(bottom middle block, 1.5)', run: () => light(fire.lit) }] };
        }
    },
    'gas-upside-down': {
        about: 'a 3x3 heap of wood (22 px) against a fixed slab, gravity up; a second fixed slab 300 px under it: the smoke '
            + 'goes down and gathers on it',
        gravity: 'up',
        build() {
            box(800, 300, 400, 20, null, true);
            box(800, 700, 400, 20, null, true);
            const list = [];
            for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) list.push(box(800 + (c - 1) * 22, 310 + 11 + r * 22, 22, 22, 'wood'));
            return { events: [{ at: 1, what: 'heatBody(middle block against the slab, 1.5)', run: () => light(list[1]) }] };
        }
    },
    // ---- solids: metal, stone and coal in heat (stage 3), and paper (stage 4): physics/solids.js ----
    'metal-glow': {
        about: 'a metal bar (300x16) on the floor, its left end in a pool of 10 lava drops held between a stone wall and '
            + 'a fixed stone block resting on the bar: it glows dull red, cherry, orange and yellow',
        build() {
            box(548, FLOOR - 30, 16, 60, 'stone', true);
            const bar = box(706, FLOOR - 8, 300, 16, 'metal');
            box(614, FLOOR - 16 - 25, 16, 50, 'stone', true);
            return { events: [{ at: 1, what: '10 lava drops let go 40 px above the bar between the wall and the block', run: () => drops(564, FLOOR - 56, 10, 'lava', 5) }], watch: { bar } };
        }
    },
    'hot-beam': {
        about: 'two metal beams (300x12) across stone posts, a 70 px stone block set on the middle of each at 2 s: the left '
            + 'one cold, the right one heated to 900 °C at 1 s over a 6x3 wood fire (lit), which folds under the weight; and a '
            + 'metal block (40 px) hung by a rope (120 px) from a fixed point, heated to 1,000 °C at 1 s: the rope stretches',
        build() {
            const beams = [420, 1060].map(x => {
                box(x - 140, FLOOR - 40, 30, 80, 'stone', true);
                box(x + 140, FLOOR - 40, 30, 80, 'stone', true);
                return box(x, FLOOR - 86, 300, 12, 'metal');
            });
            const fire = heap(1060, FLOOR, 6, 3, 20, 'wood');
            const block = box(740, FLOOR - 300, 40, 40, 'metal');
            worldAdd(Constraint.create({ pointA: { x: 740, y: FLOOR - 440 }, bodyB: block, pointB: { x: 0, y: -20 }, length: 120, stiffness: 0.9, damping: 0.05, customMeta: { jointType: 'chain' } }));
            return {
                events: [
                    {
                        at: 1, what: 'heatBody(the right beam, 0.9), heatBody(the hung block, 1), heatBody(bottom middle wood block, 1.5)',
                        run() {
                            heatBody(beams[1], 0.9);
                            heatBody(block, 1);
                            light(bottomMiddle(fire, 6));
                        }
                    },
                    { at: 2, what: 'a 70 px stone block made on the middle of each beam', run: () => beams.forEach(b => box(b.position.x, FLOOR - 92 - 36, 70, 70, 'stone')) }
                ],
                watch: { cold: beams[0], hot: beams[1], block }
            };
        }
    },
    'stone-quench': {
        about: 'a stone block (64 px) heated to 800 °C, 90 water drops poured on it at 2 s: it cracks apart',
        build() {
            const stone = box(800, FLOOR - 32, 64, 64, 'stone');
            return {
                events: [
                    { at: 1, what: 'heatBody(the stone, 0.8)', run: () => heatBody(stone, 0.8) },
                    { at: 2, what: '90 water drops let go 40 px above it', run: () => drops(768, FLOOR - 110, 90, 'water', 8) }
                ],
                watch: { stone }
            };
        }
    },
    'coal-pops': {
        about: 'a bed of 24 coal lumps (12x2 of 18 px), its top row held in a torch for 20 s; a drawn paper strip (80 px, '
            + '4 thick) and a wooden stick (60x8) on the floor beside it: it cracks, pops and throws sparks',
        build() {
            const bed = heap(800, FLOOR, 12, 2, 18, 'coal');
            const watch = { sheet: stroke([[922, FLOOR - 2], [1002, FLOOR - 2]], 4, 'paper'), stick: box(640, FLOOR - 4, 60, 8, 'wood') };
            return {
                events: [{ at: 1, what: 'heatBody(each lump of the top row, 1.5) held 20 s', run: () => bed.slice(12).forEach(b => light(b, 20 * 60)) }],
                watch
            };
        }
    },
    'paper-fuse': {
        about: 'a drawn paper stroke (5 px thick, 450 px long) on the floor, its right end under a crate of TNT (40 px), 6 '
            + 'lava drops let fall on its left end: the fire runs along it and sets the TNT off',
        build() {
            const fuse = stroke([[480, FLOOR - 2.5], [600, FLOOR - 2.5], [700, FLOOR - 9], [800, FLOOR - 2.5], [930, FLOOR - 2.5]], 5, 'paper');
            const crate = box(920, FLOOR - 25.5, 40, 40, 'tnt');
            return {
                events: [{ at: 1, what: '6 lava drops let go 25 px above its left end', run: () => drops(482, FLOOR - 30, 6, 'lava', 3, 4.76) }],
                watch: { fuse, crate }
            };
        }
    },
    'tnt-end': {
        about: 'a long bar of TNT (200x40) on the floor, 6 lava drops let fall on its left end: it goes off from the '
            + 'hot end (material grid stage 5a), not once its mean heat is up',
        build() {
            const bar = box(700, FLOOR - 20.5, 200, 40, 'tnt');
            return {
                events: [{ at: 1, what: '6 lava drops let go 25 px above its left end', run: () => drops(612, FLOOR - 65, 6, 'lava', 3, 4.76) }],
                watch: { bar }
            };
        }
    },
    'paper-candle': {
        about: 'a drawn paper sheet (180 px, 4 thick) on two stone posts, 10 px over a candle-sized fire (a 10x30 wooden '
            + 'stick standing, lit)',
        build() {
            box(720, FLOOR - 21, 20, 42, 'stone', true);
            box(880, FLOOR - 21, 20, 42, 'stone', true);
            const candle = box(800, FLOOR - 15, 10, 30, 'wood');
            const sheet = stroke([[712, FLOOR - 44], [888, FLOOR - 44]], 4, 'paper');
            return { events: [{ at: 1, what: 'heatBody(the candle, 1.5)', run: () => light(candle) }], watch: { sheet, candle } };
        }
    },
    'wet-paper': {
        about: 'two drawn paper strips (5 thick: 220 px across two stone posts, 200 px on the floor), 60 water drops on each at 1 s, a torch '
            + 'held to the one on the floor for a second at 5 s: the one across tears under its own weight, neither lights',
        build() {
            box(590, FLOOR - 40, 20, 80, 'stone', true);
            box(790, FLOOR - 40, 20, 80, 'stone', true);
            const across = stroke([[582, FLOOR - 82.5], [798, FLOOR - 82.5]], 5, 'paper');
            const flat = stroke([[900, FLOOR - 2.5], [1100, FLOOR - 2.5]], 5, 'paper');
            return {
                events: [
                    {
                        at: 1, what: '60 water drops let go 30 px above each strip',
                        run() {
                            drops(650, FLOOR - 120, 60, 'water', 10);
                            drops(960, FLOOR - 40, 60, 'water', 10);
                        }
                    },
                    { at: 5, what: 'heatBody(the strip on the floor, 1.5) held 1 s', run: () => light(flat) }
                ],
                watch: { across, flat }
            };
        }
    },

    // ---- fuels (physics/fuels.js): oil, gunpowder, rubber dripping tar ----
    'oil-slick': {
        about: 'a pond (360 water drops between a stone wall and a low stone bank 400 px apart) with 90 drops of oil poured '
            + 'on it, some running onto the bank; at 2 s its leftmost drop of oil heated; a wooden crate (30 px) on the bank',
        build() {
            box(590, FLOOR - 60, 20, 120, 'stone', true);
            box(1040, FLOOR - 39, 80, 78, 'stone', true);
            drops(605, FLOOR - 5, 360, 'water', 44);
            const oil = drops(605, FLOOR - 100, 90, 'oil', 44);
            const crate = box(1030, FLOOR - 93, 30, 30, 'wood');
            return { events: [{ at: 2, what: 'heatBody(the leftmost drop of oil, 1.5)', run: () => light(most(oil, b => -b.position.x)) }], watch: { crate } };
        }
    },
    'oil-water': {
        about: 'a pan of oil: 120 drops of oil between two stone walls 200 px apart, its top left drop heated at 1 s; 60 '
            + 'drops of water poured on it at 6 s',
        build() {
            const oil = oilPan();
            return {
                events: [
                    { at: 1, what: 'heatBody(the top left drop of oil, 1.5)', run: () => light(most(oil, b => -b.position.x - b.position.y)) },
                    { at: 6, what: '60 water drops let go 150 px above the oil', run: () => drops(760, FLOOR - 200, 60, 'water', 10) }
                ]
            };
        }
    },
    'oil-sand': {
        about: 'the same pan of oil, lit the same way; 150 grains of sand poured on it at 6 s',
        build() {
            const oil = oilPan();
            return {
                events: [
                    { at: 1, what: 'heatBody(the top left drop of oil, 1.5)', run: () => light(most(oil, b => -b.position.x - b.position.y)) },
                    { at: 6, what: '150 sand grains let go 150 px above the oil', run: () => drops(735, FLOOR - 200, 150, 'sand', 18, 3.6) }
                ]
            };
        }
    },
    'powder-trail': {
        about: 'a trail of gunpowder (2 grains deep, 500 px long) on the floor, ending in a small heap (40 grains piled 7 '
            + 'deep) against a wooden crate (40 px); its left end heated at 1 s',
        build() {
            const trail = drops(400, FLOOR - 4, 126, 'powder', 63, POWDER_R);
            mound(898, FLOOR - 4, [9, 8, 7, 6, 5, 4, 1], 'powder', POWDER_R);
            const crate = box(985, FLOOR - 20, 40, 40, 'wood');
            return { events: [{ at: 1, what: 'heatBody(the leftmost grain, 1.5)', run: () => light(most(trail, b => -b.position.x)) }], watch: { crate } };
        }
    },
    'powder-heap': {
        about: 'a heap of 240 grains of gunpowder on the floor, a wooden crate (30 px) 30 px from each side; its foot heated at 2 s',
        build() {
            const heap0 = drops(706, FLOOR - 4, 240, 'powder', 24, POWDER_R);
            const watch = { left: box(661, FLOOR - 15, 30, 30, 'wood'), right: box(939, FLOOR - 15, 30, 30, 'wood') };
            return { events: [{ at: 2, what: 'heatBody(the lowest leftmost grain, 1.5)', run: () => light(most(heap0, b => b.position.y - b.position.x)) }], watch };
        }
    },
    'powder-box': {
        about: 'a closed wooden box (walls 10x100, a lid 130x10) packed with 150 grains of gunpowder, a stone block (30 px) '
            + 'on the lid; a grain in the middle heated at 2 s',
        build() {
            box(740, FLOOR - 50, 10, 100, 'wood');
            box(860, FLOOR - 50, 10, 100, 'wood');
            const lid = box(800, FLOOR - 105, 130, 10, 'wood');
            const stone = box(800, FLOOR - 125, 30, 30, 'stone');
            const powder = drops(751, FLOOR - 4, 150, 'powder', 13, POWDER_R);
            return {
                events: [{ at: 2, what: 'heatBody(the grain nearest the middle of the powder, 1.5)', run: () => light(nearest(powder, 800, FLOOR - 45)) }],
                watch: { lid, stone }
            };
        }
    },
    'powder-acid': {
        about: 'a heap of 120 grains of gunpowder, 30 drops of acid poured on it at 0.5 s: they eat in and set it off (a chemical fuse)',
        build() {
            drops(740, FLOOR - 4, 120, 'powder', 16, POWDER_R);
            return { events: [{ at: 0.5, what: '30 acid drops let go 60 px above the heap', run: () => drops(770, FLOOR - 120, 30, 'acid', 10) }] };
        }
    },
    'powder-thin-acid': {
        about: 'a heap of 120 grains of gunpowder, 30 drops of acid thinned once by water (half as strong) poured on it at 0.5 s: they eat grains but light none',
        build() {
            drops(740, FLOOR - 4, 120, 'powder', 16, POWDER_R);
            const thin = list => list.forEach(d => { d.customMeta.strength = 0.5; });
            return { events: [{ at: 0.5, what: '30 thinned acid drops let go 60 px above the heap', run: () => thin(drops(770, FLOOR - 120, 30, 'acid', 10)) }] };
        }
    },
    'powder-wet': {
        about: 'a heap of 120 grains of gunpowder, 80 water drops poured on it at 0.5 s; at 4 s a grain on top of it heated for a second',
        build() {
            const powder = drops(740, FLOOR - 4, 120, 'powder', 16, POWDER_R);
            return {
                events: [
                    { at: 0.5, what: '80 water drops let go 60 px above the heap', run: () => drops(740, FLOOR - 120, 80, 'water', 16) },
                    { at: 4, what: 'heatBody(the highest grain, 1.5)', run: () => light(most(powder, b => -b.position.y)) }
                ]
            };
        }
    },
    'tyre-tar': {
        about: 'a rubber tyre (68 px) on a grill of two fixed metal bars 15 px over a 4x2 wood fire: it softens, burns and drips tar',
        build() {
            const fire = heap(800, FLOOR, 4, 2, 20, 'wood');
            box(780, FLOOR - 55, 8, 8, 'metal', true);
            box(820, FLOOR - 55, 8, 8, 'metal', true);
            const tyre = shape('circle', 800, FLOOR - 89, 68, 68, 'rubber');
            return { events: [{ at: 1, what: 'heatBody(bottom middle wood block, 1.5)', run: () => light(bottomMiddle(fire, 4)) }], watch: { tyre } };
        }
    },
    'tar-wood': {
        about: 'a wooden plank (140x12) on two stone blocks; 36 drops of tar, heated, let fall on it from 100 px above in three '
            + 'pours of a row of 12 at 1, 2 and 3 s',
        build() {
            box(740, FLOOR - 15, 30, 30, 'stone');
            box(860, FLOOR - 15, 30, 30, 'stone');
            const plank = box(800, FLOOR - 36, 140, 12, 'wood');
            const pour = at => ({
                at, what: 'a row of 12 drops of tar let go 100 px above the plank, each lit',
                run: () => drops(760, FLOOR - 150, 12, 'tar', 12, 3.4).forEach(d => light(d))
            });
            return { events: [pour(1), pour(2), pour(3)], watch: { plank } };
        }
    },

    // ---- sparks (stage 5, physics/sparks.js): a big fire's embers ride its plume and can start fires across a gap ----
    'sparks-campfire': {
        about: 'the campfire (two logs leaning on a flat log over a bed of coal), its three logs lit; a paper sheet (80 px, 4 '
            + 'thick) on a fixed stone post (40x94) 60 px to the side of the coal bed, as high as the logs\' tops',
        build() {
            heap(800, FLOOR, 12, 2, 16, 'coal');
            const logs = [box(800, 853, 160, 18, 'wood'), box(768, 811, 90, 16, 'wood', false, -Math.PI / 4), box(832, 811, 90, 16, 'wood', false, Math.PI / 4)];
            box(996, FLOOR - 47, 40, 94, 'stone', true);
            const sheet = stroke([[956, FLOOR - 96], [1036, FLOOR - 96]], 4, 'paper');
            return { events: [{ at: 1, what: 'heatBody(each of the three logs, 1.5)', run: () => logs.forEach(b => light(b)) }], watch: { sheet } };
        }
    },
    'sparks-powder': {
        about: 'a big wood fire (a 6x5 heap of 20 px blocks), all of it lit; a trail of gunpowder (2 grains deep, 300 px long) '
            + 'on the floor, its end 100 px from the heap',
        build() {
            const fire = heap(800, FLOOR, 6, 5, 20, 'wood');
            drops(960 + POWDER_R, FLOOR - POWDER_R, 76, 'powder', 38, POWDER_R);
            return { events: [{ at: 1, what: 'heatBody(every block of the heap, 1.5)', run: () => fire.forEach(b => light(b)) }] };
        }
    },
    'sparks-kindling': {
        about: 'the same big fire, all of it lit; kindling (a 3x2 heap of 12 px sticks) 80 px to its left; 80 px to its right a log (120x30) '
            + 'with a rubber block and a coal lump (24 px) on it',
        build() {
            const fire = heap(800, FLOOR, 6, 5, 20, 'wood');
            const kindling = kindlingAt(660);
            const log = box(1000, FLOOR - 15, 120, 30, 'wood');
            const rubber = box(970, FLOOR - 42, 24, 24, 'rubber');
            const coal = box(1030, FLOOR - 42, 24, 24, 'coal');
            return {
                events: [{ at: 1, what: 'heatBody(every block of the heap, 1.5)', run: () => fire.forEach(b => light(b)) }],
                watch: { kindling: kindling[4], log, rubber, coal }
            };
        }
    },
    'sparks-small': {
        about: 'a small wood fire (a 2x2 heap of 20 px blocks) lit at its foot; a paper sheet (80 px, 4 thick) on the floor '
            + '80 px to its side: it must not light',
        build() {
            const fire = heap(800, FLOOR, 2, 2, 20, 'wood');
            const sheet = stroke([[900, FLOOR - 2], [980, FLOOR - 2]], 4, 'paper');
            return { events: [{ at: 1, what: 'heatBody(both bottom blocks, 1.5)', run: () => fire.slice(0, 2).forEach(b => light(b)) }], watch: { sheet } };
        }
    },
    'sparks-ceiling': {
        about: 'the same big fire, all of it lit, under a fixed stone slab (400x20) 100 px over the heap: no spark gets higher than the slab',
        build() {
            const fire = heap(800, FLOOR, 6, 5, 20, 'wood');
            box(800, FLOOR - 100 - 100 - 10, 400, 20, 'stone', true);
            return { events: [{ at: 1, what: 'heatBody(every block of the heap, 1.5)', run: () => fire.forEach(b => light(b)) }] };
        }
    }
};

// count drops of a liquid at random in a w x h box centred on (x, y): a pour, which runs (drops in rows stand in a column)
function pour(x, y, count, kind, rand, w = 40, h = 40, r = 4.2) {
    const list = [];
    for (let i = 0; i < count; i++) list.push(makeFluidDrop(x + (rand() - 0.5) * w, y + (rand() - 0.5) * h, kind, r));
    worldAdd(list);
    return list;
}

// The glass-lava scene's pool: 160 drops of lava between two fixed walls
function lavaPool() {
    box(640, FLOOR - 54, 12, 108, null, true);
    box(960, FLOOR - 54, 12, 108, null, true);
    drops(652, FLOOR - 5, 160, 'lava', 34);
}

// ---- For the fuel scenes ---------------------------------------------------------------------------------
const POWDER_R = 14 * 0.26; // a grain of gunpowder as the brush pours it at its size 14

// The body of list with the most of key(b)
function most(list, key) {
    return list.reduce((best, b) => (key(b) > key(best) ? b : best), list[0]);
}

// The body of list nearest (x, y)
function nearest(list, x, y) {
    return most(list, b => -Math.hypot(b.position.x - x, b.position.y - y));
}

// A pan of oil: 120 drops between two stone walls 200 px apart
function oilPan() {
    box(690, FLOOR - 40, 20, 80, 'stone', true);
    box(910, FLOOR - 40, 20, 80, 'stone', true);
    return drops(706, FLOOR - 5, 120, 'oil', 20);
}

// The scene names; 'tuz' only where dev/lab/fire-tuz.json is (dev/lab is kept per machine)
// Scenes another lab builds with this one's harness (js/dev/eleclab.js): build(), step(), run() and fingerprints()
// find them by name, and the Rewind check through build(); scenes() and check() leave them out, so this lab's
// baseline is only ever its own scenes. kit is what they are built with.
const EXTRA = {};
export function addScenes(more) {
    Object.assign(EXTRA, more);
}
export const kit = { box, shape, stroke, drops, mound, heap, looseHeap, light, link, seeded, FLOOR };

export async function scenes() {
    await findTuz();
    return Object.keys(SCENES).filter(n => fileScene(n));
}

async function findTuz() {
    if (tuzData !== undefined) return;
    const res = await fetch('/__lab/fire-tuz.json', { cache: 'reload' });
    tuzData = res.ok ? await res.json() : null;
    const big = await fetch('/__lab/bigwood.json', { cache: 'reload' });
    bigData = big.ok ? await big.json() : null;
}

// ---- Building and stepping by hand ---------------------------------------------------------------------
let current = null; // { events (still to come), watch, steps } of the scene built last

function emptyWorld() {
    state.menuPaused = true;
    setNextId(FIRST_ID);
    state.nextCollisionGroup = -1;
    state.floorEnabled = true;
    clearCanvas(true);
    Engine.update(engine, STEP_MS); // the last scene's contacts are forgotten
    state.stepCounter = 0;
    state.gravityDir = 'down';
    state.shake = 0;
    state.driveInput = 0;
}

function buildNow(name) {
    const scene = SCENES[name] || EXTRA[name];
    if (!scene) throw new Error(`No such scene: ${name}. There are: ${[...Object.keys(SCENES), ...Object.keys(EXTRA)].join(', ')}`);
    if (!fileScene(name)) throw new Error(`No dev/lab file for ${name} here`);
    gameStarted(); // (a page whose main.js didn't run burns without its fuels: holelab.js)
    seedPhysicsRandom(SEED);
    emptyWorld();
    const made = scene.build(seeded(SEED)) || {};
    const dir = scene.gravity || 'down';
    state.gravityDir = dir;
    setGravityState(true, true);
    if (dir !== 'down') applyGravityDirection(dir, false, true);
    current = { events: [...(made.events || [])].sort((a, b) => a.at - b.at), watch: made.watch || {}, steps: 0, holds: [], before: made.before || null };
    return current;
}

// Builds a scene to look at or step by hand. The physics' random numbers stay seeded until done().
export async function build(name) {
    await findTuz();
    stopMenuDemo(); // (its shapes would rain into the scene)
    const made = buildNow(name);
    return { about: (SCENES[name] || EXTRA[name]).about, events: made.events.map(e => `${e.at} s: ${e.what}`), watch: Object.keys(made.watch) };
}

// n physics steps of the scene built last, its events on time (stepper: what steps the world, physicsStep unless a
// timing tool hands in its own: js/dev/steplab.js)
export function step(n = 1, stepper = physicsStep) {
    for (let i = 0; i < n; i++) stepOnce(stepper);
}

function stepOnce(stepper = physicsStep) {
    const c = current;
    if (c) {
        while (c.events.length > 0 && c.events[0].at * 60 <= c.steps) c.events.shift().run();
        if (c.holds.length > 0) {
            c.holds = c.holds.filter(([, until]) => until > c.steps);
            c.holds.forEach(([b]) => heatBody(b, 1.5));
        }
        if (c.before) c.before(); // (what another lab runs before each step: js/dev/pulleylab.js's ropes)
        c.steps++;
    }
    stepper();
}

// The bodies the scene built last watches, by name (another lab's measuring: js/dev/gadgetlab.js)
export function watched() {
    return current ? current.watch : {};
}

// For the Rewind check (rewindlab.js): where the scene built last stands (its step count, the torches still held
// and the events still to come), and that put back, so the same steps can be stepped twice
export function harnessMark() {
    return current ? { steps: current.steps, holds: current.holds.map(h => [...h]), events: [...current.events] } : null;
}

export function harnessRestore(mark) {
    if (!current || !mark) return;
    current.steps = mark.steps;
    current.holds = mark.holds.map(h => [...h]);
    current.events = [...mark.events];
}

// An empty sandbox again, and the physics' random numbers back on Math.random
export function done() {
    current = null;
    seedPhysicsRandom(null);
    clearCanvas(true);
    state.gravityDir = 'down';
    setGravityState(false, true);
}

// ---- Measuring -----------------------------------------------------------------------------------------
const r2 = x => Math.round(x * 100) / 100;
const r3 = x => Math.round(x * 1000) / 1000;
const kindOf = b => b.customMeta.material || (b.isStatic ? 'fixed' : 'plain');
// A breath for the page: a message, not a timer, as a hidden tab's timers are held back to one a second or less
const pause = () => new Promise(done => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => done();
    channel.port2.postMessage(0);
});
const clock = () => performance.now();

function fingerprint() {
    const all = Composite.allBodies(world);
    const row = 6 + FINGERPRINT.length;
    const values = new Float64Array(all.length * row);
    for (let i = 0, o = 0; i < all.length; i++, o += row) {
        const b = all[i];
        const m = b.customMeta || {};
        values[o] = b.position.x;
        values[o + 1] = b.position.y;
        values[o + 2] = b.angle;
        values[o + 3] = b.velocity.x;
        values[o + 4] = b.velocity.y;
        values[o + 5] = b.angularVelocity;
        // (then the state declared fingerprint in js/matter/state.js: heat, burning, burnLeft, wet)
        for (let j = 0; j < FINGERPRINT.length; j++) {
            const [k, type] = FINGERPRINT[j];
            values[o + 6 + j] = type === 'flag' ? (m[k] ? 1 : 0) : m[k] || 0;
        }
    }
    const bytes = new Uint8Array(values.buffer);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < bytes.length; i++) {
        h1 = Math.imul(h1 ^ bytes[i], 0x01000193);
        h2 = Math.imul(h2 + bytes[i], 0x85ebca6b) ^ (h2 >>> 13);
    }
    const hex = h => (h >>> 0).toString(16).padStart(8, '0');
    return `${all.length}:${hex(h1)}${hex(h2)}${electricPrint(all)}${ropeFirePrint()}${cablePrint()}`;
}

// A world with a wooden pulley rope adds each one's fire (js/matter/state.js, the rope group: how far it has cooked,
// where it caught, its burning stretch, how long it has burnt), to the last bit; one with none adds nothing, so every
// fingerprint taken before stage 4 of docs/pulleys.md stays as it was
const ROPE_FIRE_KEYS = ['ropeCook', 'ropeLit', 'ropeLitAt', 'ropeLo', 'ropeHi', 'ropeBurnt'];
function ropeFirePrint() {
    const wood = Composite.allConstraints(world).filter(c => c.customMeta && c.customMeta.jointType === 'pulley' && c.customMeta.ropeKind === 'wood');
    if (wood.length === 0) return '';
    const values = new Float64Array(wood.length * ROPE_FIRE_KEYS.length);
    wood.forEach((c, i) => ROPE_FIRE_KEYS.forEach((k, j) => { values[i * ROPE_FIRE_KEYS.length + j] = Number(c.customMeta[k] || 0); }));
    const bytes = new Uint8Array(values.buffer);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    return `|rope${wood.length}:${(h >>> 0).toString(16).padStart(8, '0')}`;
}

// A world with a metal pulley rope (a cable: physics/rope-cable.js) adds each one's heat, to the last bit; one with none
// adds nothing, so every fingerprint taken before stage 6 of docs/pulleys.md stays as it was
function cablePrint() {
    const metal = Composite.allConstraints(world).filter(c => c.customMeta && c.customMeta.jointType === 'pulley' && c.customMeta.ropeKind === 'metal');
    if (metal.length === 0) return '';
    const values = new Float64Array(metal.length);
    metal.forEach((c, i) => { values[i] = Number(c.customMeta.ropeHeat || 0); });
    const bytes = new Uint8Array(values.buffer);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    return `|cable${metal.length}:${(h >>> 0).toString(16).padStart(8, '0')}`;
}

// A world a current has reached adds its bodies' volts and amps (physics/electricity.js), to the last bit; one it
// hasn't adds nothing, so every fingerprint taken before electricity stays as it was
function electricPrint(all) {
    let any = false;
    for (const b of all) {
        const m = b.customMeta;
        if (m && (m.volts !== undefined || m.volts2 !== undefined || m.amps)) {
            any = true;
            break;
        }
    }
    if (!any) return '';
    const values = new Float64Array(all.length * 3);
    for (let i = 0; i < all.length; i++) {
        const m = all[i].customMeta || {};
        values[i * 3] = typeof m.volts === 'number' ? m.volts : -1e9;
        values[i * 3 + 1] = typeof m.volts2 === 'number' ? m.volts2 : -1e9;
        values[i * 3 + 2] = m.amps || 0;
    }
    const bytes = new Uint8Array(values.buffer);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    return `:e${(h >>> 0).toString(16).padStart(8, '0')}`;
}

// Runs fn with the saved game, settings and floor put back afterwards. The menu's live scene drops shapes
// into the world on a timer, which fires while a long run gives the page a breath: it is stopped for the run.
async function keeping(fn) {
    const kept = {};
    for (let i = 0; i < localStorage.length; i++) kept[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
    const was = { paused: state.menuPaused, floor: state.floorEnabled, random: Math.random, demo: menuDemoRunning() };
    if (was.demo) stopMenuDemo();
    try {
        return await fn();
    } finally {
        Math.random = was.random;
        current = null;
        seedPhysicsRandom(null);
        state.floorEnabled = was.floor;
        clearCanvas(true); // (the floor as it was)
        state.gravityDir = 'down';
        setGravityState(false, true);
        localStorage.clear();
        Object.keys(kept).forEach(k => localStorage.setItem(k, kept[k]));
        state.menuPaused = was.paused;
        status.scene = null;
        if (was.demo) startMenuDemo();
    }
}

// One scene, seconds long. frameEvery: draw a frame every that many steps (0: none); shotsAt: seconds to
// take a picture at (dev/lab/fire-<scene>-<s>s.png). The world is left as the run ends.
async function simulate(name, seconds, { frameEvery = 0, shotsAt = [] } = {}) {
    Math.random = seeded(SEED);
    const made = buildNow(name);
    const lit = made.events.length > 0 ? made.events[0].at : 0;
    const events = made.events.map(e => `${e.at} s: ${e.what}`);
    const watched = Object.entries(made.watch).map(([label, b]) => ({ label, b, max: 0, hotUntil: null, lit: null, out: null, gone: null }));
    const steps = Math.round(seconds * 60);
    const burning = burningBodies();
    const litDrops = burningDrops(); // (drops of fuel: physics/fuels.js)
    const ever = new Set();
    const firstCatch = {};
    const everBurned = {};
    const firstGone = {};
    const seen = new Map();
    const timeline = [];
    const marks = [];
    let peak = { n: 0, at: null };
    let lastBurning = 0;
    let lastFlames = 0; // the last step wood or rubber burned
    let mostBodies = 0;
    const most = { charcoal: 0, ash: 0, remains: 0 };
    let stepMs = 0;
    let stepMax = 0;
    let frameMs = 0;
    let frameMax = 0;
    let frames = 0;
    const gas0 = { ms: gasStats.msTotal, drips: gasStats.drips, pops: gasStats.pops, flashes: gasStats.flashes };
    const gasMost = {};
    let gasMsSecond = gas0.ms;
    let gasPeak = null; // the second with the most gas: { t, total, msStep }
    let gasMsWorst = 0; // ms a step, the worst second
    for (const k in sparkStats) if (typeof sparkStats[k] === 'number') sparkStats[k] = 0;
    status.scene = name;

    const sample = t => {
        const all = Composite.allBodies(world);
        const inWorld = new Set(all);
        const mats = {};
        const fluids = {};
        let remains = 0;
        let x0 = Infinity, x1 = -Infinity;
        for (const b of all) {
            const meta = b.customMeta;
            if (!meta || meta.isArenaBound) continue;
            if (meta.remains) remains++;
            if (meta.burning) {
                x0 = Math.min(x0, b.bounds.min.x);
                x1 = Math.max(x1, b.bounds.max.x);
            }
            if (meta.isFluid) {
                fluids[meta.fluidKind] = (fluids[meta.fluidKind] || 0) + 1;
                continue;
            }
            const kind = kindOf(b);
            if (!seen.has(b)) seen.set(b, kind);
            const row = mats[kind] || (mats[kind] = [0, 0, 0, 0]);
            row[0]++;
            if (meta.burning) row[1]++;
            else if ((meta.heat || 0) > HOT) row[2]++;
        }
        seen.forEach((kind, b) => {
            if (inWorld.has(b)) return;
            const row = mats[kind] || (mats[kind] = [0, 0, 0, 0]);
            row[3]++;
            if (firstGone[kind] === undefined) firstGone[kind] = t;
        });
        const charcoal = mats.charcoal ? mats.charcoal[0] : 0;
        most.charcoal = Math.max(most.charcoal, charcoal);
        most.ash = Math.max(most.ash, fluids.ash || 0);
        most.remains = Math.max(most.remains, remains);
        const row = { t, burning: burning.size, mats, drops: fluids, remains };
        const gas = gasTotals();
        if (Object.keys(gas).length > 0) row.gas = Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, r2(v)]));
        if (litDrops.size > 0) row.lit = burningDropCounts();
        if (x1 > x0) row.fire = [Math.round(x0), Math.round(x1)];
        if (watched.length > 0) row.watch = Object.fromEntries(watched.map(w => [w.label, w.b.customMeta.consumed ? 'gone' : r3(w.b.customMeta.heat || 0)]));
        return row;
    };

    timeline.push(sample(0));
    for (let i = 1; i <= steps; i++) {
        const t0 = clock();
        stepOnce();
        const ms = clock() - t0;
        stepMs += ms;
        if (ms > stepMax) stepMax = ms;
        const t = i / 60;
        const now = burning.size + litDrops.size;
        if (now > peak.n) peak = { n: now, at: r2(t) };
        if (now > 0) lastBurning = i;
        const bodies = Composite.allBodies(world).length;
        if (bodies > mostBodies) mostBodies = bodies;
        for (const b of burning) {
            const m0 = b.customMeta.material;
            if (m0 === 'wood' || m0 === 'rubber') lastFlames = i;
            if (ever.has(b)) continue;
            ever.add(b);
            const m = b.customMeta.material;
            everBurned[m] = (everBurned[m] || 0) + 1;
            if (firstCatch[m] === undefined) firstCatch[m] = r2(t);
        }
        for (const b of litDrops) {
            const k = b.customMeta.fluidKind;
            if (k === 'oil' || k === 'tar') lastFlames = i;
            if (ever.has(b)) continue;
            ever.add(b);
            everBurned[k] = (everBurned[k] || 0) + 1;
            if (firstCatch[k] === undefined) firstCatch[k] = r2(t);
        }
        for (const w of watched) {
            const meta = w.b.customMeta;
            const heat = meta.heat || 0;
            if (heat > w.max) w.max = heat;
            if (heat > HOT && !meta.consumed) w.hotUntil = r2(t);
            if (meta.burning && w.lit === null) w.lit = r2(t);
            if (w.lit !== null && w.out === null && !meta.burning) w.out = r2(t);
            if (meta.consumed && w.gone === null) w.gone = r2(t);
        }
        if (frameEvery > 0 && i % frameEvery === 0) {
            const f0 = clock();
            frame();
            const fm = clock() - f0;
            frameMs += fm;
            if (fm > frameMax) frameMax = fm;
            frames++;
        }
        const gas = gasTotals();
        let gasNow = 0;
        for (const k in gas) {
            gasNow += gas[k];
            if (!(gasMost[k] >= gas[k])) gasMost[k] = gas[k];
        }
        if (i % 60 === 0) {
            timeline.push(sample(i / 60));
            const ms = (gasStats.msTotal - gasMsSecond) / 60;
            gasMsSecond = gasStats.msTotal;
            if (ms > gasMsWorst) gasMsWorst = ms;
            if (gasNow > 0 && (!gasPeak || gasNow > gasPeak.total)) gasPeak = { t: i / 60, total: r2(gasNow), msStep: r3(ms) };
        }
        if (i % 600 === 0 || i === steps) marks.push(fingerprint());
        if (shotsAt.includes(i / 60)) await shot(`fire-${name}-${i / 60}s`);
        if (i % 600 === 0) {
            status.second = i / 60;
            await pause();
        }
    }

    const end = timeline[timeline.length - 1];
    const left = {};
    Object.entries(end.mats).forEach(([kind, row]) => { if (row[0] > 0) left[kind] = row[0]; });
    const summary = {
        scene: name,
        seconds,
        lit,
        events,
        firstCatch,
        everBurned,
        peak,
        out: burning.size + litDrops.size > 0 ? null : lastBurning > 0 ? r2((lastBurning + 1) / 60) : 'never lit',
        stillBurning: burning.size + litDrops.size,
        flamesOver: lastFlames > 0 && lastFlames < steps ? r2((lastFlames + 1) / 60) : lastFlames > 0 ? null : '-',
        remains: { charcoalNow: end.mats.charcoal ? end.mats.charcoal[0] : 0, charcoalMost: most.charcoal, ashMost: most.ash, ashNow: end.drops.ash || 0,
            remainsMost: most.remains, bodiesMost: mostBodies },
        firstGone,
        left: { bodies: left, drops: end.drops },
        gas: {
            most: Object.fromEntries(Object.entries(gasMost).map(([k, v]) => [k, r2(v)])),
            peak: gasPeak,
            msStepWorst: r3(gasMsWorst),
            msStepMean: r3((gasStats.msTotal - gas0.ms) / steps),
            slagMost: Math.max(0, ...timeline.map(row => row.drops.slag || 0)),
            slagNow: end.drops.slag || 0,
            drips: gasStats.drips - gas0.drips,
            pops: gasStats.pops - gas0.pops,
            flashes: gasStats.flashes - gas0.flashes
        },
        sparks: { thrown: sparkStats.thrown, fromFires: sparkStats.fromFires, landed: sparkStats.landed, onFuel: sparkStats.onFuel, lit: sparkStats.lit,
            most: sparkStats.most, highest: Math.round(sparkStats.highest), farthest: Math.round(sparkStats.farthest) },
        msStep: r3(stepMs / steps),
        msStepMax: r2(stepMax),
        msFrame: frames > 0 ? r3(frameMs / frames) : null,
        msFrameMax: frames > 0 ? r2(frameMax) : null,
        frames,
        fingerprint: marks.join(' ')
    };
    if (watched.length > 0) {
        summary.watch = Object.fromEntries(watched.map(w => [w.label, {
            maxHeat: r3(w.max), hotUntil: w.hotUntil, lit: w.lit, out: w.out, gone: w.gone,
            burnTime: w.lit !== null && w.out !== null ? r2(w.out - w.lit) : null
        }]));
    }
    return { summary, timeline };
}

// One scene: { summary, timeline }. Frames are drawn every step (frameEvery: 0 for none) to time them.
export async function run(name, seconds = SECONDS, { frameEvery = 1 } = {}) {
    await findTuz();
    return keeping(() => simulate(name, seconds, { frameEvery }));
}

// Pictures of a scene at the given seconds, in dev/lab/fire-<scene>-<s>s.png (frames drawn every step, as in play)
export async function shots(name, at, seconds = Math.max(...at)) {
    await findTuz();
    await keeping(() => simulate(name, seconds, { frameEvery: 1, shotsAt: at }));
    return at.map(s => `dev/lab/fire-${name}-${s}s.png`);
}

// ---- The report ----------------------------------------------------------------------------------------
const since = (t, lit) => (t === null || t === undefined ? '-' : `+${r2(t - lit)}`);
const list = o => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ');

function row(s) {
    const watch = s.watch
        ? Object.entries(s.watch).map(([k, w]) => `${k}: max ${w.maxHeat}${w.lit !== null ? `, lit ${since(w.lit, s.lit)}` : ''}`
            + `${w.burnTime !== null ? `, burnt ${w.burnTime} s` : ''}${w.hotUntil !== null ? `, hot to ${since(w.hotUntil, s.lit)}` : ''}`).join('; ')
        : '';
    return {
        scene: s.scene,
        lit: `${s.lit} s`,
        firstCatch: Object.entries(s.firstCatch).map(([m, t]) => `${m} ${since(t, s.lit)}`).join(', ') || '-',
        everBurned: list(s.everBurned) || '-',
        peak: s.peak.n > 0 ? `${s.peak.n} at ${since(s.peak.at, s.lit)}` : '0',
        out: s.out === null ? `burning (${s.stillBurning})` : typeof s.out === 'number' ? since(s.out, s.lit) : s.out,
        flamesOver: s.flamesOver === null ? 'flaming' : typeof s.flamesOver === 'number' ? since(s.flamesOver, s.lit) : s.flamesOver,
        remains: s.remains ? `charcoal ${s.remains.charcoalNow} (most ${s.remains.charcoalMost}), ash most ${s.remains.ashMost}, `
            + `remains most ${s.remains.remainsMost}, bodies most ${s.remains.bodiesMost}` : '-',
        left: `${list(s.left.bodies)}${Object.keys(s.left.drops).length > 0 ? ` | ${list(s.left.drops)}` : ''}`,
        gas: s.gas && Object.keys(s.gas.most).length > 0
            ? `${list(s.gas.most)}; peak ${s.gas.peak ? `${s.gas.peak.total} at ${since(s.gas.peak.t, s.lit)}, ${s.gas.peak.msStep} ms/step` : '-'}`
                + `${s.gas.slagMost ? `; slag most ${s.gas.slagMost}, now ${s.gas.slagNow}` : ''}${s.gas.drips ? `; drips ${s.gas.drips}` : ''}`
                + `${s.gas.pops || s.gas.flashes ? `; pops ${s.gas.pops}, flashes ${s.gas.flashes}` : ''}`
            : '-',
        sparks: s.sparks && s.sparks.thrown > 0 ? `${s.sparks.thrown} thrown (${s.sparks.fromFires} by fires), ${s.sparks.landed} landed, ${s.sparks.onFuel} on fuel, `
            + `${s.sparks.lit} lit it; most ${s.sparks.most} at once, ${s.sparks.highest} px up, ${s.sparks.farthest} px off at most` : '-',
        msStep: s.msStep,
        msFrame: s.msFrame,
        watch
    };
}

const results = {}; // the last run of each scene, by name

async function runAll(names, seconds, frameEvery = 1) {
    await findTuz();
    const all = names || (await scenes());
    return keeping(async () => {
        for (const name of all) results[name] = await simulate(name, seconds, { frameEvery });
        return all;
    });
}

// A row a scene (seconds from the lighting event). Runs the scenes named, all of them if none are.
// frameEvery: 0 for no frames (a long run, for the physics alone)
export async function report(names = null, seconds = SECONDS, { frameEvery = 1 } = {}) {
    const ran = await runAll(names, seconds, frameEvery);
    return ran.map(name => row(results[name].summary));
}

// Runs every scene (or those named) and writes dev/lab/fire-<label>.json: each scene's summary and timeline
export async function saveReport(label, names = null, seconds = SECONDS, { frameEvery = 1 } = {}) {
    const ran = await runAll(names, seconds, frameEvery);
    const out = { taken: new Date().toISOString(), seconds, frameEvery, scenes: Object.fromEntries(ran.map(n => [n, results[n]])) };
    await fetch(`/__out/fire-${label}.json`, { method: 'POST', body: JSON.stringify(out) });
    return ran.map(name => row(results[name].summary));
}

// ---- Baseline ------------------------------------------------------------------------------------------
// takeBaseline(); await saveBaseline();   then, after a change:   await check();   // [] for each: nothing changed
// Each takes about a minute for all the scenes; pass names to do a part.
const taken = {};

async function fingerprints(names = null, seconds = SECONDS) {
    await findTuz();
    const all = names || (await scenes());
    return keeping(async () => {
        const out = {};
        for (const name of all) out[name] = (await simulate(name, seconds)).summary.fingerprint;
        return out;
    });
}

export async function takeBaseline(names = null, seconds = SECONDS) {
    Object.assign(taken, await fingerprints(names, seconds));
    return Object.keys(taken).length;
}

export async function saveBaseline() {
    await fetch(`/__out/${BASELINE_FILE}`, { method: 'POST', body: JSON.stringify({ seconds: SECONDS, scenes: taken }, null, 1) });
    return Object.keys(taken).length;
}

// The scenes that no longer run as in the baseline ([] is what a change that moves nothing gives)
export async function check(names = null) {
    await findTuz();
    const res = await fetch(`/__lab/${BASELINE_FILE}`, { cache: 'reload' });
    if (!res.ok) throw new Error(`No ${BASELINE_FILE} yet: takeBaseline() and saveBaseline() first`);
    const baseline = await res.json();
    const all = (names || Object.keys(baseline.scenes)).filter(n => fileScene(n));
    const now = await fingerprints(all, baseline.seconds);
    return all.filter(name => now[name] !== baseline.scenes[name]);
}

// The fingerprints of the scenes now, to compare runs by hand; and the world's fingerprint as it stands (rewindlab.js)
export { fingerprints, fingerprint };
