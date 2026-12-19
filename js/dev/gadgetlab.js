// The level elements' lab (docs/level-elements.md). The game doesn't load this module: import it from the console of a
// started page served by dev/serve.py,
//     const gl = await import('/js/dev/gadgetlab.js');
//     gl.names();                                  // its scenes (built with the fire lab's harness: firelab.addScenes)
//     await gl.plumbing();                         // the world's list of elements, the channels, saves ({ wrong: [] })
//     await gl.surface();                          // conveyor surfaces: how fast what lies on them goes, each face
//     await gl.plates();                           // a pressure plate's load against the weight resting on it
//     await gl.takeBaseline(); await gl.saveBaseline();   ... after a change:   await gl.check();   // []
// Its scenes are built, seeded and stepped by js/dev/firelab.js (build, step, fingerprints), so they repeat to the bit
// as the fire lab's do, and the Rewind check takes them by name: rw.check(gl.names()). Its baseline is its own,
// dev/lab/gadgetbaseline.json: the fire lab's check() and scenes() never list these scenes.
import { Body, Composite, world, worldAdd, worldClear, worldGadgets, worldRemove } from '../core/engine.js';
import { weightOn } from '../physics/contacts.js';
import { rebuildBody } from '../physics/box2d/body.js';
import { deserializeScene, serializeScene } from '../scene/serialize.js';
import { CHANNELS, channelOn, channelsOn, clearChannels, updateChannels } from '../toys/gadgets/channels.js';
import { gadgetsBeforeStep } from '../toys/gadgets/index.js';
import { makeBumper, makeSpringPad } from '../toys/gadgets/pads.js';
import { makeConveyor } from '../toys/gadgets/conveyor.js';
import { makeHero } from '../challenges/kit.js';
import * as fire from './firelab.js';

const BASELINE_FILE = 'gadgetbaseline.json';
const SECONDS = 10;
const { box, shape, drops, FLOOR } = fire.kit;

// ---- Scenes ------------------------------------------------------------------------------------------------
const BELT_SPEED = 1; // px a step: 60 px a second
const BELT_Y = 600;

// Two fixed stone belts 320 x 20 at BELT_Y, the left one running right (+) and the right one left (−), each with a box,
// a ball and a triangle on the face that gravity presses things onto (above it, or under it with gravity up)
function belts(under) {
    const watch = {};
    const side = under ? 1 : -1; // where the load lies: −1 above the belt, +1 under it
    [[500, BELT_SPEED, 'right'], [1100, -BELT_SPEED, 'left']].forEach(([x, speed, name]) => {
        const belt = box(x, BELT_Y, 320, 20, 'stone', true);
        Body.setSurfaceSpeed(belt, speed);
        watch[`${name}Belt`] = belt;
        watch[`${name}Box`] = box(x - 100, BELT_Y + side * 26, 30, 30, 'wood');
        watch[`${name}Ball`] = shape('circle', x, BELT_Y + side * 26, 30, 30, 'rubber');
        watch[`${name}Tri`] = shape('triangle', x + 100, BELT_Y + side * 28, 32, 32, 'stone');
    });
    return watch;
}

// A fixed stone pressure plate 240 x 16 at x on the floor; on it a stack of five wooden blocks (30 px) at its left
// and a metal block (40 px) at its right
function plate(x) {
    const p = box(x, FLOOR - 8, 240, 16, 'stone', true);
    const top = FLOOR - 16;
    const stack = [];
    for (let i = 0; i < 5; i++) stack.push(box(x - 70, top - 15 - i * 30.5, 30, 30, 'wood'));
    const metal = box(x + 70, top - 20.5, 40, 40, 'metal');
    return { plate: p, stack, metal };
}

// A spring pad (or a bumper) put in the world
function pad(x, y, height, angle = 0, fixed = true) {
    const b = makeSpringPad({ x, y }, angle, height, fixed);
    worldAdd(b);
    return b;
}

function bumper(x, y, kick = 1) {
    const b = makeBumper({ x, y }, kick);
    worldAdd(b);
    return b;
}

const PAD_Y = FLOOR - 9; // a pad lying on the floor
const PAD_HEIGHTS = [150, 300, 500];

// A conveyor from (x0, y0) to (x1, y1) at speed, put in the world
function belt(x0, y0, x1, y1, speed) {
    const b = makeConveyor({ x: x0, y: y0 }, { x: x1, y: y1 }, speed);
    worldAdd(b);
    return b;
}

const SCENES = {
    'gadget-conveyor': {
        about: 'three conveyors (400 px): one level at 1.5 px a step with a wooden box, a stone block and a rubber ball on it; '
            + 'one sloping up 10° to the right at 2 with a box on it; one level (500 px) at −1.5 with 60 grains of sand and 60 drops of water on it',
        build() {
            const flat = belt(200, 500, 600, 500, 1.5);
            const watch = {
                flat,
                box: box(260, 475, 30, 30, 'wood'),
                stone: box(330, 465, 50, 50, 'stone'),
                ball: shape('circle', 400, 475, 30, 30, 'rubber')
            };
            belt(800, 520, 1194, 450, 2);
            watch.climber = box(860, 490, 30, 30, 'wood');
            belt(860, 760, 1360, 760, -1.5);
            watch.sand = drops(910, 742, 60, 'sand', 20)[0];
            watch.water = drops(1130, 742, 60, 'water', 20)[0];
            return { watch };
        }
    },

    'gadget-pads': {
        about: 'three fixed spring pads on the floor set to throw 150, 300 and 500 px; over each, from 60 px up, a golden ball, '
            + 'and beside them over three more a wooden box (30 px), a stone block (60 px) and a rubber ball (30 px), all to 300',
        build() {
            const watch = {};
            PAD_HEIGHTS.forEach((h, i) => {
                pad(250 + i * 200, PAD_Y, h);
                const hero = makeHero(250 + i * 200, PAD_Y - 69);
                worldAdd(hero);
                watch[`hero${h}`] = hero;
            });
            [['box', 'rectangle', 30, 'wood'], ['stone', 'rectangle', 60, 'stone'], ['ball', 'circle', 30, 'rubber']].forEach(([name, kind, size, mat], i) => {
                pad(900 + i * 200, PAD_Y, 300);
                watch[name] = shape(kind, 900 + i * 200, PAD_Y - 60 - size / 2, size, size, mat);
            });
            return { watch };
        }
    },
    'gadget-pad-angled': {
        about: 'a spring pad turned 45° to the right, set to 300, with a golden ball dropped on it from 80 px up, and a loose pad '
            + 'on the floor (set to 300) with a wooden box (30 px) on it',
        build() {
            pad(400, PAD_Y - 40, 300, Math.PI / 4);
            const hero = makeHero(400, PAD_Y - 140);
            worldAdd(hero);
            const loose = pad(1000, PAD_Y, 300, 0, false);
            return { watch: { hero, loose, box: box(1000, PAD_Y - 30, 30, 30, 'wood') } };
        }
    },
    'gadget-bumpers': {
        about: 'a row of five bumpers (kick 1) 80 px apart at y 600 with a wooden ramp (fixed) leading to them; ten golden balls '
            + 'roll down the ramp one after the other',
        build() {
            for (let i = 0; i < 5; i++) bumper(700 + i * 80, 600 + (i % 2) * 40, 1);
            box(450, 480, 360, 16, 'wood', true, 0.35);
            const watch = {};
            for (let i = 0; i < 10; i++) {
                const hero = makeHero(300 + i * 34, 380 - i * 4);
                worldAdd(hero);
                watch[`hero${i}`] = hero;
            }
            return { watch };
        }
    },

    'gadget-belt': {
        about: 'two fixed stone belts (320x20) running 60 px a second, the left one right and the right one left, each with '
            + 'a wooden box, a rubber ball and a stone triangle on top',
        build() {
            return { watch: belts(false) };
        }
    },
    'gadget-belt-under': {
        about: 'the same belts with gravity up: the box, ball and triangle press on their undersides',
        gravity: 'up',
        build() {
            return { watch: belts(true) };
        }
    },
    'gadget-plate': {
        about: 'a fixed stone plate (240x16) on the floor with a stack of five wooden blocks (30 px) and a metal block (40 px) '
            + 'on it; at 2 s a wooden ball (30 px) drops onto its middle from 200 px up',
        build() {
            const made = plate(800);
            return {
                watch: { plate: made.plate, metal: made.metal, top: made.stack[4] },
                events: [{ at: 2, what: 'a wooden ball (30 px) at (800, FLOOR − 216)', run: () => { made.ball = shape('circle', 800, FLOOR - 216, 30, 30, 'wood'); } }]
            };
        }
    }
};

let added = false;
function register() {
    if (!added) fire.addScenes(SCENES);
    added = true;
}

export function names() {
    register();
    return Object.keys(SCENES);
}

// ---- The plumbing ----------------------------------------------------------------------------------------
// What stage 0 put in, each checked: the world's list of elements follows worldAdd, worldRemove and worldClear (and a
// save loaded), the channels follow the switches, and a surface speed survives the body being built again.
// { wrong: [] } is right.
export async function plumbing() {
    register();
    const wrong = [];
    const expect = (ok, what) => { if (!ok) wrong.push(what); };
    fire.done();
    // The list
    // (box() puts a body in the world: each is taken out, made an element and put back, as a factory would make it)
    const element = (x, gadget) => {
        const body = box(x, 400, 40, 40, null, true);
        worldRemove(body);
        body.customMeta.gadget = gadget;
        worldAdd(body);
        return body;
    };
    const a = element(400, { kind: 'lab', channel: 2, on: true });
    const b = element(500, { kind: 'lab' });
    expect(worldGadgets().size === 2, `two elements in the list, not ${worldGadgets().size}`);
    worldRemove(a);
    expect(worldGadgets().size === 1 && worldGadgets().has(b), 'the removed one left the list');
    worldAdd(a);
    const saved = serializeScene();
    worldClear();
    expect(worldGadgets().size === 0, 'a cleared world has none');
    deserializeScene(saved);
    const back = [...worldGadgets()];
    expect(back.length === 2, `a save loaded brings both back, not ${back.length}`);
    expect(back.some(x => x.customMeta.gadget.channel === 2 && x.customMeta.gadget.on === true), "a save keeps an element's settings");
    // The channels: only a kind that sends turns its channel on
    const sends = kind => kind === 'lab';
    updateChannels(worldGadgets(), sends);
    expect(channelOn(2) && channelsOn().join() === '2', `channel 2 alone on, not [${channelsOn()}]`);
    updateChannels(worldGadgets(), () => false);
    expect(channelsOn().length === 0, 'no channel on when nothing sends');
    const fake = [1, 3, 3, 6, 7, 0].map((channel, i) => ({ customMeta: { gadget: { kind: 'lab', channel, on: i !== 2 } } }));
    updateChannels(fake, sends);
    expect(channelsOn().join() === '1,3,6', `channels 1, 3, 6 on (7 and 0 are none), not [${channelsOn()}]`);
    expect(!channelOn(0) && !channelOn(CHANNELS + 1) && !channelOn(null), 'no channel out of range is on');
    clearChannels();
    expect(channelsOn().length === 0, 'cleared');
    // The step: a world with elements works out the channels (the lab kind is in no table: it sends nothing)
    updateChannels(fake, sends);
    gadgetsBeforeStep();
    expect(channelsOn().length === 0, 'the step works the channels out again from the world');
    // A surface speed survives the body built again (a sensor turned on and off, a cut)
    worldClear();
    const belt = box(800, 600, 200, 20, 'stone', true);
    Body.setSurfaceSpeed(belt, 2);
    rebuildBody(belt);
    const { box2d: B } = await import('../physics/box2d/load.js');
    const mat = B.b2Shape_GetSurfaceMaterial(belt._b2.shapes[0]);
    expect(Math.abs(mat.tangentSpeed + 120) < 1e-6, `rebuilt belt runs 120 px a second clockwise (Box2D's −120), not ${mat.tangentSpeed}`);
    mat.delete();
    const plain = box(800, 400, 200, 20, 'stone', true);
    const pm = B.b2Shape_GetSurfaceMaterial(plain._b2.shapes[0]);
    expect(pm.tangentSpeed === 0, `the next body made has no surface speed, not ${pm.tangentSpeed}`);
    pm.delete();
    fire.done();
    expect(worldGadgets().size === 0, 'done() leaves no element');
    return { wrong };
}

// ---- Conveyor surfaces -------------------------------------------------------------------------------------
// Each belt scene: what lies on each belt, its speed along the belt (px a step, averaged over steps 90 to 150) against
// the belt's own (± BELT_SPEED), and where it is at 150 steps. A belt's speed is clockwise: on top, things go the belt's
// way; underneath (gravity up), the other way. A ball rolls, so it goes slower than the belt; a box off the end (y 799)
// lies on the floor.
export async function surface() {
    register();
    const rows = [];
    for (const name of ['gadget-belt', 'gadget-belt-under']) {
        const made = await fire.build(name);
        const w = fire.watched();
        fire.step(90);
        const sum = {};
        for (let i = 0; i < 60; i++) {
            fire.step(1);
            for (const k of made.watch) if (!k.endsWith('Belt')) sum[k] = (sum[k] || 0) + w[k].velocity.x / 60;
        }
        for (const k of Object.keys(sum)) {
            const belt = k.startsWith('left') ? w.leftBelt : w.rightBelt;
            rows.push({ scene: name, thing: k, belt: belt.surfaceSpeed, vx: +sum[k].toFixed(3), x: Math.round(w[k].position.x), y: Math.round(w[k].position.y) });
        }
    }
    fire.done();
    console.table(rows);
    return rows;
}

// ---- Pressure plates ----------------------------------------------------------------------------------------
// The plate scene, every step from 1 s to 6 s: weightOn(plate) against the mass resting on it (the stack and the metal
// block, and the ball while it is over the plate), summed up in windows: the stack settled (1 to 2 s), the ball falling
// (2 to 2.9 s), landing and bouncing (2.9 to 5 s), all at rest (5 to 6 s). ratio 1 is a load read exactly. (Box2D's
// normalImpulse, the last substep's alone, read a quarter: physics/box2d/contacts.js pushOnBody.)
export async function plates() {
    register();
    await fire.build('gadget-plate');
    const w = fire.watched();
    const resting = () => {
        let m = 0;
        for (const b of plateLoad(w)) m += b.mass;
        return m;
    };
    const windows = [['settled', 60, 120], ['ball falling', 120, 174], ['landing', 174, 300], ['at rest', 300, 360]];
    const seen = windows.map(() => ({ load: [], mass: [] }));
    fire.step(60);
    for (let s = 60; s < 360; s++) {
        fire.step(1);
        windows.forEach(([, from, to], i) => {
            if (s < from || s >= to) return;
            seen[i].load.push(weightOn(w.plate));
            seen[i].mass.push(resting());
        });
    }
    const out = windows.map(([label], i) => {
        const ratios = seen[i].load.map((l, k) => l / seen[i].mass[k]);
        const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
        return { window: label, mass: +seen[i].mass[seen[i].mass.length - 1].toFixed(2), min: +Math.min(...ratios).toFixed(3), mean: +mean.toFixed(3), max: +Math.max(...ratios).toFixed(3) };
    });
    fire.done();
    console.table(out);
    return out;
}

// The loose things on the plate scene's plate: the watched ones and whatever else lies over its top (the ball)
function plateLoad(w) {
    const p = w.plate;
    const out = new Set();
    for (const b of Composite.allBodies(world)) {
        if (b.isStatic || b.bounds.max.x < p.bounds.min.x || b.bounds.min.x > p.bounds.max.x || b.bounds.max.y > p.bounds.min.y + 2) continue;
        out.add(b);
    }
    return out;
}

// ---- Conveyors -------------------------------------------------------------------------------------------
// The conveyor scene: each watched thing's mean speed along x over steps 60 to 120 (px a step), and where it is then
export async function conveyors() {
    register();
    await fire.build('gadget-conveyor');
    const w = fire.watched();
    fire.step(60);
    const sum = {};
    for (let i = 0; i < 60; i++) {
        fire.step(1);
        for (const k of Object.keys(w)) sum[k] = (sum[k] || 0) + w[k].velocity.x / 60;
    }
    const rows = Object.keys(w).filter(k => k !== 'flat').map(k => ({ thing: k, vx: +sum[k].toFixed(3), x: Math.round(w[k].position.x), y: Math.round(w[k].position.y) }));
    fire.done();
    console.table(rows);
    return rows;
}

// ---- Spring pads ------------------------------------------------------------------------------------------
// The pad scenes: how high each watched thing gets above where it left its pad (the highest of its first two throws),
// against the pad's height, and a ratio (1 is right). A thing heavier than the pads' HEAVY goes lower on purpose.
export async function apex() {
    register();
    const rows = [];
    await fire.build('gadget-pads');
    const w = fire.watched();
    const top = {};
    const low = {};
    for (let s = 0; s < 420; s++) {
        fire.step(1);
        for (const k of Object.keys(w)) {
            const y = w[k].position.y;
            top[k] = Math.min(top[k] ?? Infinity, y);
            if (s < 40) low[k] = Math.max(low[k] ?? -Infinity, y);
        }
    }
    for (const k of Object.keys(w)) {
        const h = k.startsWith('hero') ? +k.slice(4) : 300;
        const rise = low[k] - top[k];
        rows.push({ thing: k, mass: +w[k].mass.toFixed(2), set: h, rose: Math.round(rise), ratio: +(rise / h).toFixed(3) });
    }
    fire.done();
    console.table(rows);
    return rows;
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
