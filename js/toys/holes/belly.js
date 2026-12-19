// What a hole has eaten: the list of it, and spitting it all back out.
// (holes/core.js says what a hole is, which hooks a feature has and how to keep things on a hole.)
//
// Every hole keeps the list, whatever its traits: it changes nothing about how a hole behaves.
//     well.belly    { material: [count, px²] }: what it has eaten so far, by material (a material's name,
//                   'plain', or a liquid's kind). Something that is neither a material nor a liquid also
//                   keeps the colour of the last such thing eaten: [count, px², '#colour']. Left out while
//                   the hole is empty. Read it with bellyOf().
//     well.spit     steps left of pushing after spitOut(): the hole is a white hole until they run out
import { playFxNote } from '../../audio/audio.js';
import { Body, Composite, world, worldAdd } from '../../core/engine.js';
import { state } from '../../core/state.js';
import { WORLD } from '../../core/view.js';
import { FLUID_TYPES } from '../../physics/fluids.js';
import { rng } from '../../physics/fracture.js';
import { MATERIALS } from '../../physics/materials.js';
import { bandHitsAny } from '../../physics/queries.js';
import { showToast } from '../../ui/toast.js';
import { TAU, burstSparks } from '../common.js';
import { markWellStart } from './core.js';
import { makeChunk, makeDrop } from './matter.js';
import { horizonOf } from './size.js';
import { addDrops } from '../../physics/drops/index.js';

const SPIT_STEPS = 90; // steps a hole pushes after spitting: a second and a half
const SPIT_MAX_CHUNKS = 40; // solid pieces in one spit at most
const SPIT_MAX_DROPS = 150; // drops and grains at most
const CHUNK_AREA = 900; // px²: the size of a chunk, while the cap leaves room for that many
const MIN_SPIT_AREA = 12; // px²: less of a material than this stays down
const DROP_MIN_RADIUS = 2; // px
const DROP_MAX_RADIUS = 14; // px: a drop any bigger would not flow
const DROP_AREA = 2.94; // a drop of radius r is a ten-sided shape of this times r² px²
const SPIT_SPEED = 3; // px a step: how fast the nearest things leave (the push does the rest)
const SPIT_GAP = 3; // px between things as they appear
const SPIT_REACH = 480; // px from the core: things appear no further out than this (the fullest belly
// the caps allow needs about 400)
const MAX_KINDS = 24; // materials in a belly read from a save at most
const KIND_NAME = /^[a-z][a-z0-9_-]{0,23}$/i;
const PLAIN_COLOR = '#a78bfa';

const hundredth = v => Math.round(v * 100) / 100;

// ---- The belly ---------------------------------------------------------------------------------------

// hole -> Map(material -> [count, px², colour]): this step's meals. A hole can eat hundreds of drops in
// a step, so they are added up here and written on the hole once, after the step
const fresh = new Map();

function writeDown(well, tally) {
    const next = { ...well.belly };
    tally.forEach((got, material) => {
        const had = next[material];
        const entry = [(had ? had[0] : 0) + got[0], hundredth((had ? had[1] : 0) + got[1])];
        if (got[2]) entry.push(got[2]);
        next[material] = entry;
    });
    well.belly = next;
}

// Is this a belly as writeDown leaves one? (one read from a save or a share link may be anything)
function isBelly(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const kinds = Object.keys(raw);
    return kinds.length > 0 && kinds.length <= MAX_KINDS && kinds.every(kind => {
        const e = raw[kind];
        return KIND_NAME.test(kind) && Array.isArray(e) && e.length <= 3 && Number.isInteger(e[0]) && e[0] > 0
            && Number.isFinite(e[1]) && e[1] >= 0 && (e[2] === undefined || (typeof e[2] === 'string' && e[2].length <= 32));
    });
}

// What can be kept of a belly that isn't one
function mendedBelly(raw) {
    const out = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        Object.keys(raw).slice(0, MAX_KINDS).forEach(kind => {
            const e = raw[kind];
            if (isBelly({ [kind]: e })) out[kind] = e.slice();
        });
    }
    return Object.keys(out).length > 0 ? out : null;
}

export const bellyFeature = {
    saved: ['belly', 'spit'],

    ate(meal) {
        let tally = fresh.get(meal.well);
        if (!tally) fresh.set(meal.well, (tally = new Map()));
        const got = tally.get(meal.material);
        if (got) {
            got[0]++;
            got[1] += meal.area;
        } else {
            const known = meal.fluid || MATERIALS[meal.material];
            tally.set(meal.material, [1, meal.area, known ? null : meal.color]);
        }
    },

    // A hole that has spat pulls again once its time is up
    beforeStep() {
        const wells = state.attractors;
        for (let i = 0; i < wells.length; i++) {
            const well = wells[i];
            if (well.spit > 0 && --well.spit <= 0) {
                delete well.spit;
                well.mode = 'pull';
            }
        }
    },

    afterStep() {
        if (fresh.size === 0) return;
        fresh.forEach((tally, well) => writeDown(well, tally));
        fresh.clear();
    },

    // A belly and a spit from a save are taken as they are when they are sound; anything else is mended or
    // dropped, here and in what the hole remembers of how it was placed
    added(well) {
        let mended = false;
        if (well.spit !== undefined && !(Number.isInteger(well.spit) && well.spit > 0 && well.spit <= SPIT_STEPS)) {
            delete well.spit;
            mended = true;
        }
        if (well.belly !== undefined && !isBelly(well.belly)) {
            const kept = mendedBelly(well.belly);
            if (kept) well.belly = kept;
            else delete well.belly;
            mended = true;
        }
        if (mended && !well.spawned) markWellStart(well);
    },

    // A hole that goes in the step it ate in takes that meal with it
    removed(well) {
        const tally = fresh.get(well);
        if (!tally) return;
        fresh.delete(well);
        writeDown(well, tally);
    },

    restored() {
        fresh.clear();
    }
};

// What this hole has eaten so far, biggest share first: [{ material, count, area }] (material as in a
// meal: a material's name, 'plain', or a liquid's kind; color too, for what is neither)
export function bellyOf(well) {
    const belly = well && well.belly;
    if (!belly) return [];
    return Object.keys(belly)
        .map(material => {
            const [count, area, color] = belly[material];
            return color ? { material, count, area, color } : { material, count, area };
        })
        .sort((a, b) => b.area - a.area);
}

// ---- Spitting out --------------------------------------------------------------------------------------

// No more than cap things in all: every kind gives up its share (and keeps one)
function capTo(kinds, cap) {
    const total = kinds.reduce((sum, m) => sum + m.n, 0);
    if (total <= cap) return;
    kinds.forEach(m => { m.n = Math.max(1, Math.floor((m.n * cap) / total)); });
}

// What a spit throws out, biggest first: [{ material, drop, area, size, color }] (area: px² of a chunk;
// size: how far it reaches from its middle, px). Solids come as chunks of about CHUNK_AREA, never more
// of them than bites were taken, and bigger ones once the cap is reached; liquids as the drops they were,
// bigger ones past the cap.
function spitPlan(well) {
    const solids = [];
    const liquids = [];
    bellyOf(well).forEach(m => {
        if (m.area < MIN_SPIT_AREA) return;
        if (FLUID_TYPES[m.material]) liquids.push({ ...m, n: Math.max(1, m.count) });
        else solids.push({ ...m, n: Math.max(1, Math.min(m.count, Math.round(m.area / CHUNK_AREA))) });
    });
    capTo(solids, SPIT_MAX_CHUNKS);
    capTo(liquids, SPIT_MAX_DROPS);
    const things = [];
    solids.forEach(m => {
        const area = m.area / m.n;
        for (let i = 0; i < m.n; i++) things.push({ material: m.material, drop: false, area, size: Math.sqrt(area / 2), color: m.color || PLAIN_COLOR });
    });
    liquids.forEach(m => {
        const size = Math.max(DROP_MIN_RADIUS, Math.min(DROP_MAX_RADIUS, Math.sqrt(m.area / m.n / DROP_AREA)));
        for (let i = 0; i < m.n; i++) things.push({ material: m.material, drop: true, size });
    });
    return things.sort((a, b) => b.size - a.size);
}

// Where the things appear: on rings around the core, the biggest closest in, each where nothing fixed
// stands between it and the hole (so nothing comes out on the far side of a wall or below the floor).
// Returns [{ x, y, ux, uy, ring }], fewer than there are things when there is no room for them all.
function spotsAround(well, things) {
    const walls = Composite.allBodies(world).filter(b => b.isStatic && !b.isSensor);
    const from = { x: well.x, y: well.y };
    const first = horizonOf(well) + SPIT_GAP + things[0].size;
    const spots = [];
    let ring = first;
    let widest = things[0].size;
    let used = 0;
    let turn = -Math.PI / 2;
    while (spots.length < things.length) {
        const size = things[spots.length].size;
        // The angle a thing takes up on its ring, so that neighbours just clear each other
        const step = 2 * Math.asin(Math.min(1, (size + SPIT_GAP / 2) / ring));
        if (used + step > TAU) {
            // This ring is full: the next one out, turned a little so the gaps don't line up
            ring += widest + size + SPIT_GAP;
            if (ring > SPIT_REACH) break;
            widest = size;
            used = 0;
            turn += 0.7;
            continue;
        }
        const angle = turn + used + step / 2;
        used += step;
        const ux = Math.cos(angle);
        const uy = Math.sin(angle);
        const x = well.x + ux * ring;
        const y = well.y + uy * ring;
        if (x < size || x > WORLD.w - size || y < size || y > WORLD.h - size) continue;
        const end = { x: x + ux * size * 0.8, y: y + uy * size * 0.8 };
        if (bandHitsAny(walls, from, end, size)) continue;
        spots.push({ x, y, ux, uy, ring: ring / first });
    }
    return spots;
}

// Throws everything the hole has eaten back out around it. Returns how many things came out.
// The hole is empty afterwards and as small as it was made, and for a second and a half it pushes
// instead of pulling (a white hole, to look at), so what it threw out gets away.
export function spitOut(well) {
    if (!well || !state.attractors.includes(well)) return 0;
    if (!state.gravityEnabled) {
        showToast('Turn on gravity first: nothing can fly out while time stands still');
        return 0;
    }
    if (state.timePaused) {
        showToast('Resume time first: a hole can\'t spit while time is rewound');
        return 0;
    }
    const things = spitPlan(well);
    if (things.length === 0) {
        showToast(well.belly ? 'What this hole has eaten is too little to spit out' : 'This hole hasn\'t eaten anything yet');
        return 0;
    }
    // Empty and back to its own size, then the things go around the hole as big as it is now
    delete well.belly;
    well.eaten = 0;
    well.meals = 0;
    if (well.mass) well.mass = 0;
    if (well.boost) well.boost = 0;
    well.hungry = 0;
    well.grown = 0;
    if (well.mode === 'pull') {
        well.mode = 'push';
        well.spit = SPIT_STEPS;
    }
    const rand = rng(well.x * 3.1 + well.y * 7.3 + state.stepCounter);
    const spots = spotsAround(well, things);
    const found = spots.length;
    const bodies = [];
    things.forEach((thing, i) => {
        let spot = spots[i];
        if (!spot) {
            // No room left in sight of the hole: it shares a spot (or, walled in on every side, comes out
            // right at the core) and the push sorts them out
            const angle = rand() * TAU;
            const ring = horizonOf(well) + SPIT_GAP + thing.size;
            spot = found > 0 ? spots[i % found] : { x: well.x + Math.cos(angle) * ring, y: well.y + Math.sin(angle) * ring, ux: Math.cos(angle), uy: Math.sin(angle), ring: 1 };
            spot = { ...spot, x: spot.x + rand() * 2 - 1, y: spot.y + rand() * 2 - 1 };
        }
        const body = thing.drop
            ? makeDrop(thing.material, spot.x, spot.y, thing.size)
            : makeChunk(thing.material, thing.area, spot.x, spot.y, thing.color, rand);
        if (!body) return;
        // Faster the further out it starts, so the ones behind don't run into it
        const speed = SPIT_SPEED * Math.min(2, spot.ring) * (0.85 + rand() * 0.3);
        Body.setVelocity(body, { x: (well.vx || 0) + spot.ux * speed, y: (well.vy || 0) + spot.uy * speed });
        if (!thing.drop) Body.setAngularVelocity(body, (rand() - 0.5) * 0.2);
        bodies.push(body);
    });
    if (bodies.length > 0) addDrops(bodies);
    burstSparks(well.x, well.y, 26, ['#ffffff', '#a5f3fc', '#c4b5fd'], 6);
    playFxNote('C2', 0.6, 120);
    return bodies.length;
}
