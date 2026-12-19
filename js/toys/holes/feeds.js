// A black hole that feeds a white hole: what it eats comes out of the nearest white hole, in pieces.
// (holes/core.js says what a hole is, which hooks a feature has and how to keep things on a hole.)
//
// A portal passes things through whole; this is a shredder. Each meal of a hole with the trait joins the
// queue of the white hole nearest to it at that moment: a small piece eaten whole as it was, a bite out of
// a big body as chunks of its material, liquid as drops, a jelly bead as a loose blob. A white hole lets
// its queue out a few things a step, just outside its core and flying outward, where its own push takes
// them on. With no white hole in the scene the hole eats as any other does. Dust (a piece or a bite under
// DUST_AREA) stays eaten: matter going round and round between the two holes is ground down and, in the
// end, gone, instead of filling the scene with crumbs.
// The queues are scratch: Rewind, Retry and Reset Pose empty them, and what was on its way is gone.
import { playToneNote } from '../../audio/audio.js';
import { ctx } from '../../core/canvas.js';
import { Bodies, Body, REALISTIC_AIR_FRICTION, REALISTIC_DENSITY, world, worldAdd } from '../../core/engine.js';
import { lowGraphics } from '../../core/settings.js';
import { state } from '../../core/state.js';
import { WORLD } from '../../core/view.js';
import { createStrokeRigidBody } from '../../physics/factories.js';
import { centroidOf, pieceMeta, rng } from '../../physics/fracture.js';
import { pointInConvex } from '../../physics/geometry.js';
import { MATERIALS, applyMaterial, heatBody, lightFuseOf } from '../../physics/materials.js';
import { TAU } from '../common.js';
import { makeChunk, makeDrop } from './matter.js';
import { horizonOf, lookSizeOf } from './size.js';
import { addDrops } from '../../physics/drops/index.js';

const QUEUE_MAX = 300; // things waiting at one white hole; what is eaten while it is full is gone for good
const POUR_PER_STEP = 4; // things a white hole lets out a step, at most
const POUR_AREA = 450; // px² a step it pours, on average: after a big piece it waits until that much has passed
const POUR_SPEED = 3.5; // px a step outward as a thing comes out...
const POUR_SPEED_MORE = 2; // ...plus up to this much, so they don't leave in ranks
const POUR_SPIN = 0.3; // radians a step at most: pieces come out tumbling
const POUR_GAP = 3; // px between the core and what comes out
const POUR_TRIES = 4; // directions tried for a thing a step, when something fixed is in the way
const FAR_STEP = 8; // px further out it tries, each step that every way out was walled up...
const FAR_MAX = 90; // ...up to this
const CHUNK_AREA = 600; // px²: a bigger bite comes out as several chunks...
const CHUNK_MOST = 4; // ...this many at most
const DUST_AREA = 30; // px²: a smaller bite or piece is dust, and dust doesn't come out again
const BLOB_SHARE = 0.7; // a loose jelly bead's radius as a share of the bead's (in a jelly the beads overlap)
const BLOB_SOFTER = 0.4; // how far a blob's colour is from the jelly's towards white
const GOLDEN = 2.399963; // radians: turning by the golden angle each time, things leave all around
const FLASH_S = 0.4; // seconds the white hole's flash lasts after it has poured
const FLASH_RINGS = 2.5; // rings a second that run out from a pouring white hole
const LINK_BOW = 0.22; // how far the dotted arc between the two holes bows out, as a share of its length
const LINK_BOW_MOST = 140; // px
const LINK_DRIFT = 22; // px a second its dots drift towards the white hole
const POUR_SOUND_MS = 170; // between two pouring sounds at least
const MAX_MOTES = 400; // no more sparks from pouring once this many particles are flying

// white hole -> { items, head, freeAt, turn, far, flashAt }: what waits there (from head on), the step it
// may pour again, how many directions it has used, how far out it has had to go, when it last poured
let pours = new WeakMap();
let waiting = 0; // things in all the queues together
const born = []; // what came out this step (emptied again each time)
const spot = { x: 0, y: 0 };
let lastSoundAt = 0;

// The white hole a black hole feeds now: the nearest one (not a shot from the hole gun)
function whiteHoleOf(well) {
    const wells = state.attractors;
    let best = null;
    let bestD2 = Infinity;
    for (let i = 0; i < wells.length; i++) {
        const w = wells[i];
        if (w.mode !== 'push' || w.shot) continue;
        const dx = w.x - well.x;
        const dy = w.y - well.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
            bestD2 = d2;
            best = w;
        }
    }
    return best;
}

function enqueue(to, item) {
    let q = pours.get(to);
    if (!q) {
        q = { items: [], head: 0, freeAt: 0, turn: 0, far: 0, flashAt: -1 };
        pours.set(to, q);
    }
    if (q.items.length - q.head >= QUEUE_MAX) return; // full: this one stays eaten
    q.items.push(item);
    waiting++;
}

// ---- What comes out -----------------------------------------------------------------------------------

// #rrggbb or hsl(): the same colour, paler
function softer(color) {
    const hex = /^#([0-9a-f]{6})$/i.exec(color);
    if (hex) {
        const n = parseInt(hex[1], 16);
        const mix = v => Math.round(v + (255 - v) * BLOB_SOFTER).toString(16).padStart(2, '0');
        return `#${mix(n >> 16)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
    }
    const hsl = /^hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/i.exec(color);
    if (hsl) return `hsl(${hsl[1]}, ${Math.round(hsl[2] * 0.8)}%, ${Math.round(Number(hsl[3]) + (100 - hsl[3]) * BLOB_SOFTER)}%)`;
    return color;
}

// A bead of jelly on its own: a small bouncy ball, paler than the jelly it came from
function makeBlob(x, y, r, color) {
    return Bodies.circle(x, y, r, {
        restitution: 0.78,
        friction: 0.04,
        frictionStatic: 0.05,
        slop: 0.02,
        density: REALISTIC_DENSITY * 0.85,
        frictionAir: REALISTIC_AIR_FRICTION,
        customMeta: { color: softer(color), derived: true, wasConsumed: true }
    });
}

function worldStrokePoints(b) {
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    return b.customMeta.localPoints.map(p => ({ x: b.position.x + p.x * cos - p.y * sin, y: b.position.y + p.x * sin + p.y * cos }));
}

// An eaten body made again where it was eaten: the same shape, material and colour, loose, and marked as
// a broken-off piece (a level's Retry clears it, Rewind takes it away again). null when it has no shape.
function madeAgain(b) {
    const meta = b.customMeta || {};
    const mat = MATERIALS[meta.material];
    const opts = {
        friction: b.friction,
        frictionStatic: b.frictionStatic,
        restitution: b.restitution,
        // (a fixed thing never had its drag set for running time)
        frictionAir: b.isStatic ? meta.airFriction || REALISTIC_AIR_FRICTION : b.frictionAir,
        slop: b.slop
    };
    let body = null;
    if (b.circleRadius) {
        body = Bodies.circle(b.position.x, b.position.y, b.circleRadius, opts);
    } else if (meta.isStroke && meta.localPoints && meta.localPoints.length >= 2) {
        // A drawn stroke stays a stroke, torn ends and all
        body = createStrokeRigidBody(worldStrokePoints(b), meta.thickness || 10, meta.color, false);
        if (body) {
            const own = body.customMeta;
            body.customMeta = { ...pieceMeta(b), ...own };
            if (meta.frayed) body.customMeta.frayed = [meta.frayed[0], meta.frayed[1]];
            if (mat) {
                applyMaterial(body, meta.material);
                body.customMeta.color = own.color;
            }
        }
    }
    if (!body) {
        // Its outline, built unturned and then turned as it was: its grain and its rough edges (kept in
        // its own frame) still lie along it
        const cos = Math.cos(-b.angle);
        const sin = Math.sin(-b.angle);
        const parts = [];
        for (let j = b.parts.length > 1 ? 1 : 0; j < b.parts.length; j++) {
            const pts = b.parts[j].vertices.map(v => {
                const dx = v.x - b.position.x;
                const dy = v.y - b.position.y;
                return { x: b.position.x + dx * cos - dy * sin, y: b.position.y + dx * sin + dy * cos };
            });
            if (pts.length >= 3) parts.push(Body.create({ ...opts, position: centroidOf(pts), vertices: pts }));
        }
        if (parts.length === 0) return null;
        body = parts.length === 1 ? parts[0] : Body.create({ ...opts, parts });
        Body.setAngle(body, b.angle);
    }
    if (!body.customMeta || !body.customMeta.isStroke) {
        body.customMeta = pieceMeta(b);
        if (meta.rough) {
            body.customMeta.rough = meta.rough;
            body.customMeta.crackFlash = 0.6; // a glint along its broken edges as it comes out
        }
    }
    if (!body.customMeta.isStroke || !mat) Body.setDensity(body, b.isStatic ? REALISTIC_DENSITY * (mat ? mat.density : 1) : b.density);
    body.sleepThreshold = b.sleepThreshold; // (TNT and coal never sleep: a lit fuse must keep counting)
    // Cold and unlit for now: warm() gives it back the heat it went in with
    Object.assign(body.customMeta, { derived: true, wasConsumed: true, heat: 0, burning: false, fuse: 0 });
    return body;
}

// Hot or burning food comes out hot (and catches fire again by itself), a lit fuse still lit
function warm(body, item) {
    if (!MATERIALS[body.customMeta.material]) return;
    if (item.heat > 0) heatBody(body, item.heat);
    if (item.fuse > 0) lightFuseOf(body, item.fuse);
}

// The body an item of a queue turns into, at (x, y) and not yet in the world; null for one there is
// nothing to make of
function build(item, x, y, rand) {
    if (item.kind === 'drop') {
        const drop = makeDrop(item.fluid, x, y, item.r);
        if (!drop) return null;
        if (item.sour) drop.customMeta.sour = true; // thinned acid stays thinned
        // lava is as far cooled as it was, tar as long cool
        if (item.cool > 0) drop.customMeta[item.fluid === 'tar' ? 'tarCool' : 'lavaCool'] = item.cool;
        return drop;
    }
    if (item.kind === 'blob') return makeBlob(x, y, item.r, item.color);
    if (item.kind === 'chunk') {
        const chunk = makeChunk(item.material, item.area, x, y, item.color, rand);
        chunk.customMeta.color = item.color; // charred, or a leaf: its own colour over the material's
        warm(chunk, item);
        return chunk;
    }
    const piece = madeAgain(item.body);
    if (!piece) return null;
    Body.setPosition(piece, { x, y });
    warm(piece, item);
    return piece;
}

// How much room an item needs around the point it comes out at (px)
function sizeOf(item) {
    if (item.kind === 'drop' || item.kind === 'blob') return item.r;
    if (item.kind === 'chunk') return Math.sqrt(item.area / Math.PI) * 1.2;
    const bb = item.body.bounds;
    return Math.hypot(bb.max.x - bb.min.x, bb.max.y - bb.min.y) / 2;
}

// Is this point inside something fixed (or the body the hole is fixed to), or outside the walls?
function walledUp(bodies, x, y, well) {
    if (state.floorEnabled && (x < 0 || x > WORLD.w || y > WORLD.h)) return true;
    spot.x = x;
    spot.y = y;
    for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if ((!b.isStatic && b !== well.anchorBody) || b.isSensor) continue;
        const bb = b.bounds;
        if (x < bb.min.x || x > bb.max.x || y < bb.min.y || y > bb.max.y) continue;
        const parts = b.parts;
        for (let j = parts.length > 1 ? 1 : 0; j < parts.length; j++) {
            if (pointInConvex(parts[j].vertices, spot)) return true;
        }
    }
    return false;
}

function puff(x, y, ux, uy, color, rand) {
    if (lowGraphics() || state.particles.length >= MAX_MOTES) return;
    const speed = 2 + rand() * 3;
    const side = (rand() - 0.5) * 2.4;
    state.particles.push({
        x, y,
        vx: ux * speed - uy * side,
        vy: uy * speed + ux * side,
        life: 0.8,
        color: rand() < 0.5 ? '#ffffff' : color,
        size: 2,
        decay: 0.045
    });
}

// One white hole lets out what its queue and its rate allow this step
function pour(well, q, bodies) {
    const now = state.stepCounter;
    const rand = rng(now * 7.13 + q.turn + 1);
    const horizon = horizonOf(well);
    const carried = well.held ? 0 : 1; // a hole on the move throws things on with its own speed
    let out = 0;
    while (out < POUR_PER_STEP && q.head < q.items.length && q.freeAt < now + 1) {
        const item = q.items[q.head];
        const size = sizeOf(item);
        const dist = horizon + POUR_GAP + size + q.far;
        let ux = 0;
        let uy = 0;
        let free = false;
        for (let tries = 0; tries < POUR_TRIES && !free; tries++) {
            const a = q.turn++ * GOLDEN + (rand() - 0.5) * 0.6;
            ux = Math.cos(a);
            uy = Math.sin(a);
            // (its middle and its far side: its near side is at the core, which is clear)
            free = !walledUp(bodies, well.x + ux * dist, well.y + uy * dist, well)
                && !walledUp(bodies, well.x + ux * (dist + size), well.y + uy * (dist + size), well);
        }
        if (!free) {
            // Walled up all round: further out next step
            q.far = Math.min(FAR_MAX, q.far + FAR_STEP);
            break;
        }
        q.far = Math.max(0, q.far - 0.5);
        q.items[q.head++] = null;
        const x = well.x + ux * dist;
        const y = well.y + uy * dist;
        const body = build(item, x, y, rand);
        if (!body) continue;
        const speed = POUR_SPEED + rand() * POUR_SPEED_MORE;
        Body.setVelocity(body, { x: ux * speed + (well.vx || 0) * carried, y: uy * speed + (well.vy || 0) * carried });
        if (item.kind !== 'drop') Body.setAngularVelocity(body, (rand() - 0.5) * 2 * POUR_SPIN);
        // Reset Pose leaves it where it lies, like any broken-off piece (it has no place it was drawn at)
        state.initialSnapshots.delete(body.id);
        born.push(body);
        puff(x, y, ux, uy, body.customMeta.color || '#a5f3fc', rand);
        q.freeAt = Math.max(q.freeAt, now) + item.area / POUR_AREA;
        out++;
    }
    // The used-up front of the list is dropped now and then, and at once when nothing is left
    if (q.head === q.items.length) {
        q.items.length = 0;
        q.head = 0;
    } else if (q.head >= 64) {
        q.items.splice(0, q.head);
        q.head = 0;
    }
    if (out === 0) return;
    addDrops(born);
    born.length = 0;
    q.flashAt = performance.now() / 1000;
    if (q.flashAt * 1000 - lastSoundAt > POUR_SOUND_MS) {
        lastSoundAt = q.flashAt * 1000;
        playToneNote(out > 2 ? 'E5' : 'D5', 0.12, '32n');
    }
}

// ---- Drawing ------------------------------------------------------------------------------------------

// The white hole lights up while it pours, more the more is still waiting, and quick white rings run out
// from its core (its own ripples are slow and blue); it fades within FLASH_S of the last thing out
function drawFlash(well, q, t) {
    const k = Math.min(1, 1 - (t - q.flashAt) / FLASH_S);
    if (!(k > 0)) return;
    const size = lookSizeOf(well);
    const horizon = horizonOf(well);
    const backlog = Math.min(1, (q.items.length - q.head) / QUEUE_MAX);
    const flicker = 0.85 + 0.15 * Math.sin(t * 31);
    const low = lowGraphics();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (!low) {
        const r = size * (1.5 + 0.6 * backlog);
        const g = ctx.createRadialGradient(well.x, well.y, 0, well.x, well.y, r);
        g.addColorStop(0, `rgba(255,255,255,${k * flicker})`);
        g.addColorStop(0.3, `rgba(207,250,254,${0.7 * k * flicker})`);
        g.addColorStop(1, 'rgba(165,243,252,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(well.x, well.y, r, 0, TAU);
        ctx.fill();
    }
    for (let i = low ? 1 : 0; i < 2; i++) {
        const phase = (t * FLASH_RINGS + i / 2) % 1;
        ctx.strokeStyle = `rgba(255,255,255,${0.8 * k * (1 - phase)})`;
        ctx.lineWidth = 1 + 2.5 * (1 - phase);
        ctx.beginPath();
        ctx.arc(well.x, well.y, horizon + size * 1.4 * phase, 0, TAU);
        ctx.stroke();
    }
    ctx.restore();
}

// A faint dotted arc from a feeding black hole to its white hole, its dots drifting that way; brighter,
// with motes running along it, while the black hole is eating or the white one still has things to pour
function drawLink(well, t) {
    const to = whiteHoleOf(well);
    if (!to) return;
    const dx = to.x - well.x;
    const dy = to.y - well.y;
    const d = Math.hypot(dx, dy);
    const r0 = horizonOf(well) + 5;
    const r1 = horizonOf(to) + 5;
    if (d < r0 + r1 + 16) return;
    const ux = dx / d;
    const uy = dy / d;
    const ax = well.x + ux * r0;
    const ay = well.y + uy * r0;
    const bx = to.x - ux * r1;
    const by = to.y - uy * r1;
    // It bows upward (sideways, to the right, when one hole is straight above the other)
    let px = uy;
    let py = -ux;
    if (py > 0 || (py === 0 && px < 0)) {
        px = -px;
        py = -py;
    }
    const bow = Math.min(LINK_BOW_MOST, d * LINK_BOW);
    const cx = (ax + bx) / 2 + px * bow * 2; // (a curve passes half as far out as its control point)
    const cy = (ay + by) / 2 + py * bow * 2;
    const q = pours.get(to);
    const busy = Math.min(1, (well.fed || 0) / 1500 + (q && q.head < q.items.length ? 0.4 : 0));
    const low = lowGraphics();
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([0.5, 11.5]);
    ctx.lineDashOffset = -((t * LINK_DRIFT) % 12);
    ctx.globalAlpha = 0.3 + 0.5 * busy;
    if (low) ctx.strokeStyle = '#c4b5fd';
    else {
        const g = ctx.createLinearGradient(ax, ay, bx, by);
        g.addColorStop(0, '#c4b5fd');
        g.addColorStop(1, '#a5f3fc');
        ctx.strokeStyle = g;
    }
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(cx, cy, bx, by);
    ctx.stroke();
    if (busy > 0.05 && !low) {
        ctx.setLineDash([]);
        ctx.fillStyle = '#e0e7ff';
        for (let k = 0; k < 4; k++) {
            const s = (t * 0.9 + k / 4) % 1;
            const m = 1 - s;
            ctx.globalAlpha = Math.sin(Math.PI * s) * (0.3 + 0.6 * busy);
            ctx.beginPath();
            ctx.arc(m * m * ax + 2 * m * s * cx + s * s * bx, m * m * ay + 2 * m * s * cy + s * s * by, 2 + busy, 0, TAU);
            ctx.fill();
        }
    }
    ctx.restore();
}

export const feedsFeature = {
    // A meal of a hole with the trait goes to the white hole nearest to it now
    ate(meal) {
        const from = meal.well;
        if (!from.feeds || from.shot || !meal.body) return;
        const to = whiteHoleOf(from);
        if (!to) return;
        const body = meal.body;
        const meta = body.customMeta || {};
        const heat = meta.heat || 0;
        const fuse = meta.fuse > 0 ? meta.fuse : 0;
        if (meal.fluid) {
            enqueue(to, { kind: 'drop', area: meal.area, fluid: meal.material, r: body.circleRadius || 4.2, sour: !!meta.sour, cool: (meal.material === 'tar' ? meta.tarCool : meta.lavaCool) || 0 });
        } else if (meta.isJellyNode) {
            const r = Math.max(4, (body.circleRadius || 8) * BLOB_SHARE);
            enqueue(to, { kind: 'blob', area: meal.area, r, color: meal.color });
        } else if (meal.bite) {
            if (meal.area < DUST_AREA) return;
            const count = Math.min(CHUNK_MOST, Math.ceil(meal.area / CHUNK_AREA));
            for (let i = 0; i < count; i++) {
                enqueue(to, { kind: 'chunk', area: meal.area / count, material: meal.material, color: meal.color, heat, fuse });
            }
        } else if (body.area >= DUST_AREA) {
            // (the eaten body is out of the world but still holds what it was: it is made again as it pours)
            enqueue(to, { kind: 'whole', area: body.area, body, heat, fuse });
        }
    },

    afterStep(bodies) {
        if (waiting === 0) return;
        const wells = state.attractors;
        let left = 0;
        for (let i = 0; i < wells.length; i++) {
            const well = wells[i];
            const q = pours.get(well);
            if (!q) continue;
            if (well.mode !== 'push') {
                pours.delete(well);
                continue;
            }
            if (q.head < q.items.length) pour(well, q, bodies);
            left += q.items.length - q.head;
        }
        waiting = left; // (counted again each step: a queue whose hole has gone no longer counts)
    },

    // A white hole that goes takes what was waiting at it along
    removed(well) {
        const q = pours.get(well);
        if (!q) return;
        waiting = Math.max(0, waiting - (q.items.length - q.head));
        pours.delete(well);
    },

    restored() {
        pours = new WeakMap();
        waiting = 0;
    },

    drawUnder(well, t) {
        if (well.shot) return;
        if (well.mode === 'push') {
            const q = pours.get(well);
            if (q) drawFlash(well, q, t);
        } else if (well.feeds && well.swallow) drawLink(well, t); // (a hole that swallows nothing feeds nothing)
    }
};

// How many things wait at this white hole to come out (0 for a hole nothing is on its way to)
export function waitingAt(well) {
    const q = pours.get(well);
    return q ? q.items.length - q.head : 0;
}
