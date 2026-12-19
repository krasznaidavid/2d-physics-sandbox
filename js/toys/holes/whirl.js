// Liquids around a hole: they spiral in as a stream, and boil near the core.
// (holes/core.js says what a hole is, which hooks a feature has and how to keep things on a hole.)
//
// A black hole with the whirls trait is a drain with the plug pulled. Water, acid and lava that come near
// it are taken up by a whirl: each drop is pushed towards the speed a bathtub vortex would have where the
// drop is, round the hole (faster the closer it is) and slowly in. A pool poured next to the hole winds
// into a spiral arm and goes down over a few seconds, instead of falling straight in and vanishing.
// In the ring around the core water boils off as steam and acid fizzes, a share of the drops that pass;
// lava stays molten there and glows hotter. Sand is grains, not a liquid: it falls in as it always did.
// A whirlpool unwinds long drawn strokes too: toys/wells.js does that (tearStroke, pullPartByPart).
// The whirl turns the way the hole's own swirl does (spinOf: none at 0, the other way below 0), is as big
// as the hole is now (size.js) and goes with a hole that moves. All of it is forces on the drops, added
// before toys/wells.js adds the hole's pull; nothing new is kept on the hole or on a drop.
import { playHiss } from '../../audio/audio.js';
import { ctx } from '../../core/canvas.js';
import { Composite, REALISTIC_GRAVITY_SCALE, REALISTIC_GRAVITY_Y, engine, world } from '../../core/engine.js';
import { lowGraphics } from '../../core/settings.js';
import { state } from '../../core/state.js';
import { FLAG, has } from '../../matter/registry.js';
import { HOLE_BOILS } from '../../matter/tables.js';
import { MAX_SPARKS } from '../../physics/collisions.js';
import { addForce, addKick } from '../../physics/forces.js';
import { consumeBodies } from '../common.js';
import { horizonOf, lookSizeOf, powerOf, reachOf, spinOf } from './size.js';
import { allDrops } from '../../physics/drops/index.js';

// ---- The whirl ------------------------------------------------------------------------------------------
const WHIRL_REACH = 6; // look sizes: how far from the core the whirl takes hold (228 px for a hole of strength 1)
const WHIRL_FULL = 0.45; // of that reach: this close in, a drop goes wholly where the whirl takes it
// The speeds below are for a hole of strength 1 and spin 1. They go up with the square root of the
// strength (as the speed of an orbit does), and the speed round the hole with the square root of the spin.
const WHIRL_ROUND = 400; // px² a step: a drop goes round the hole at this over its distance (4 px a step at 100 px)
const WHIRL_FASTEST = 7; // px a step: ...but no faster than this (which it reaches 57 px out)
const WHIRL_DRAIN = 40; // px² a step: and moves in at this over its distance (0.4 px a step at 100 px, 2.5 at the core)
const DRAIN_FASTEST = 4; // px a step: ...but no faster than this
const MOST_SPIN = 2; // a hole's spin counts up to this
const TURN_GAIN = 0.25; // of what a drop lacks of its speed round the hole, the share it is given each step
const DRAIN_GAIN = 0.3; // ...and of its speed towards the hole
const MOST_PUSH = 2.5; // px a step²: the hardest the whirl pushes a drop (20 times gravity)

// ---- The hot ring around the core -----------------------------------------------------------------------
const BOIL_REACH = 3.5; // horizons: water boils and acid fizzes this close to the core (56 px for strength 1)
const HOT_REACH = 5; // horizons: lava stays molten and glows hotter this close (80 px)
// How readily a drop is used up on its way through the ring. Of a pool of water a quarter boils off
// around a hole of strength 1 (up to half around stronger, weaker or slower ones, where it lingers), of
// acid under a tenth fizzes away; the hole swallows the rest.
const BOILS = HOLE_BOILS; // (each kind's holeBoils: water and acid)
const BOIL_SLOWEST = 0.3; // px a step: a drop that lingers in the ring boils as if it moved in this fast
const FIZZ_SPARKS = 0.12; // chance a step that a drop of acid right at the core spits a spark
const WISPS = 3; // puffs of steam a boiled drop leaves (one with low graphics)
const STEAM = 'rgba(241, 245, 249, 0.75)'; // as the steam in physics/materials.js
const FUMES = 'rgba(217, 249, 157, 0.7)';

const STEP_MS2 = (1000 / 60) ** 2; // a force over a mass, times this, is px a step²
// How hard a hole of strength 1 pulls, px a step², times the distance in px. toys/wells.js
// (applyGravityWells) has the law: four times gravity at 100 px, falling off with the distance, and no
// stronger closer in than PULL_CLOSEST.
const PULL = REALISTIC_GRAVITY_Y * REALISTIC_GRAVITY_SCALE * 4 * 100 * STEP_MS2;
const PULL_CLOSEST = 25; // px

// The holes that whirl this step, with what the pass over the drops needs of each. The records are made
// once and filled in again every step.
const whirlers = [];
let whirling = 0;
const boiled = []; // drops that boil off this step: taken out of the world once the step is done

function fill(slot, well) {
    const power = powerOf(well);
    const spin = spinOf(well);
    const speedUp = Math.sqrt(power);
    const spinUp = Math.sqrt(Math.min(MOST_SPIN, Math.abs(spin)));
    const moves = !well.held; // a hole in the player's hand has no speed of its own to speak of
    slot.well = well;
    slot.x = well.x;
    slot.y = well.y;
    slot.vx = moves ? well.vx || 0 : 0;
    slot.vy = moves ? well.vy || 0 : 0;
    slot.reach = Math.min(reachOf(well), lookSizeOf(well) * WHIRL_REACH);
    slot.horizon = horizonOf(well);
    slot.turn = spin > 0 ? 1 : spin < 0 ? -1 : 0;
    slot.round = WHIRL_ROUND * speedUp * spinUp;
    slot.fastest = WHIRL_FASTEST * spinUp;
    slot.drain = WHIRL_DRAIN * speedUp;
    slot.pull = PULL * power;
}

// A small repeatable random sequence, started over every step: a scene replays the same
let seed = 1;
function rand() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
}

function beforeStep(bodies) {
    const wells = state.attractors;
    boiled.length = 0;
    whirling = 0;
    for (let i = 0; i < wells.length; i++) {
        const well = wells[i];
        if (!well.whirls || well.mode !== 'pull') continue; // white holes don't whirl
        if (whirling === whirlers.length) whirlers.push({});
        fill(whirlers[whirling++], well);
    }
    for (let i = whirling; i < whirlers.length && whirlers[i].well; i++) whirlers[i].well = null; // a hole that is gone
    if (whirling === 0) return;
    seed = (Math.imul(state.stepCounter + 1, 2654435761) >>> 0) || 1;
    const g = engine.gravity;
    const gx = g.x * g.scale * STEP_MS2;
    const gy = g.y * g.scale * STEP_MS2;
    const sparks = lowGraphics() ? FIZZ_SPARKS / 3 : FIZZ_SPARKS;
    for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        const meta = b.customMeta;
        if (!meta || !meta.isFluid || meta.consumed || b.isStatic) continue;
        const kind = meta.fluidKind;
        if (has(kind, FLAG.skipsWhirl)) continue; // (sand)
        // The hole whose whirl this drop is deepest in has it
        let hole = null;
        let depth = 0; // 0 at the edge of the whirl, 1 at the core
        let dx = 0;
        let dy = 0;
        let dist = 0;
        for (let w = 0; w < whirling; w++) {
            const o = whirlers[w];
            const ex = o.x - b.position.x;
            const ey = o.y - b.position.y;
            if (ex > o.reach || ex < -o.reach || ey > o.reach || ey < -o.reach) continue;
            const d = Math.sqrt(ex * ex + ey * ey);
            const s = 1 - d / o.reach;
            if (s > depth) {
                depth = s;
                hole = o;
                dx = ex;
                dy = ey;
                dist = d;
            }
        }
        if (!hole || dist < 0.001 || b === hole.well.anchorBody) continue;
        const horizon = hole.horizon;
        const nx = dx / dist;
        const ny = dy / dist;
        // The drop's speed as the hole sees it: towards the hole, and round it the way the hole spins
        const vx = b.velocity.x - hole.vx;
        const vy = b.velocity.y - hole.vy;
        const inward = vx * nx + vy * ny;
        if (hole.turn !== 0) {
            const turn = hole.turn;
            const round = (vy * nx - vx * ny) * turn;
            // Inside the core (of a hole that doesn't swallow) the whirl is as at its edge, and draws no further in
            const r = dist > horizon ? dist : horizon;
            const wantRound = Math.min(hole.fastest, hole.round / r);
            const wantIn = Math.min(DRAIN_FASTEST, hole.drain / r) * (dist / r);
            // What the drop is given: the speed it lacks, in place of the hole's own pull (taken off here,
            // as toys/wells.js adds it), and what keeps it on its circle at the speed it has
            let ar = DRAIN_GAIN * (wantIn - inward) - hole.pull / Math.max(dist, PULL_CLOSEST) + (round * round) / r;
            let at = TURN_GAIN * (wantRound - round);
            const push = Math.sqrt(ar * ar + at * at);
            if (push > MOST_PUSH) {
                ar *= MOST_PUSH / push;
                at *= MOST_PUSH / push;
            }
            // The whirl's hold: none at its edge, all of it from WHIRL_FULL of the reach inwards. As far
            // as it holds a drop, it also carries the drop's weight, so the whirl doesn't sag.
            let hold = Math.min(1, depth / (1 - WHIRL_FULL));
            hold = hold * hold * (3 - 2 * hold);
            const k = (b.mass * hold) / STEP_MS2;
            // The whirl's push goes as the hole's pull does, which it partly takes the place of
            // (physics/forces.js: addKick); the weight it carries goes as gravity does, a force, so that
            // the two cancel
            addKick(b, (nx * ar - ny * at * turn) * k, (ny * ar + nx * at * turn) * k);
            addForce(b, -gx * k, -gy * k);
        }
        if (has(kind, FLAG.hotInWhirl)) {
            // Close to the core lava doesn't cool (physics/materials.js hardens a drop once lavaCool reaches 1)
            if (meta.lavaCool > 0 && dist < horizon * HOT_REACH) meta.lavaCool = 0;
            continue;
        }
        const band = horizon * (BOIL_REACH - 1);
        const close = 1 - (dist - horizon) / band; // 0 at the ring's edge, 1 at the core
        if (close <= 0 || !BOILS[kind]) continue;
        // The chance goes by how much of the ring the drop crosses this step, so the same share boils off
        // whether the liquid creeps in or rushes in, around a small hole or a big one
        const crossed = Math.max(inward, BOIL_SLOWEST) / band;
        if (rand() < BOILS[kind] * close * crossed) boiled.push(b);
        else if (has(kind, FLAG.acidic) && rand() < sparks * close) fizz(b, nx, ny);
    }
}

// Acid spits a bright spark away from the core
function fizz(b, nx, ny) {
    if (state.particles.length >= MAX_SPARKS) return;
    const speed = 1.5 + rand() * 2;
    const side = rand() - 0.5;
    state.particles.push({
        x: b.position.x,
        y: b.position.y,
        vx: (-nx - ny * side) * speed,
        vy: (-ny + nx * side) * speed,
        life: 0.9,
        color: rand() < 0.5 ? '#d9f99d' : '#f7fee7',
        size: 2,
        streak: true
    });
}

// Wisps of steam (or of acid fumes) where a drop boiled off: they rise, drifting the way the drop went
function wisps(b, color) {
    const count = lowGraphics() ? 1 : WISPS;
    for (let i = 0; i < count && state.particles.length < MAX_SPARKS; i++) {
        state.particles.push({
            x: b.position.x + (rand() - 0.5) * 8,
            y: b.position.y + (rand() - 0.5) * 8,
            vx: b.velocity.x * 0.15 + (rand() - 0.5) * 0.8,
            vy: b.velocity.y * 0.15 - 0.4 - rand() * 0.6,
            life: 1,
            color,
            size: 3.5,
            grow: true,
            decay: 0.025
        });
    }
}

// The drops that boiled this step are used up (Rewind brings them back, like anything a hole eats)
function afterStep() {
    if (boiled.length === 0) return;
    let gone = null;
    for (let i = 0; i < boiled.length; i++) {
        const b = boiled[i];
        if (b.customMeta.consumed) continue; // the hole got it first
        wisps(b, has(b.customMeta.fluidKind, FLAG.acidic) ? FUMES : STEAM);
        (gone || (gone = [])).push(b);
    }
    boiled.length = 0;
    if (!gone) return;
    consumeBodies(gone, false);
    playHiss();
}

// ---- Lava glows hotter close to the core ----------------------------------------------------------------
const GLOW_SIZE = 2.6; // drop radii: how far the glow of one drop spreads
let glowSprite = null;

// A soft yellow-white blob, added to what is under it
function glow() {
    if (glowSprite) return glowSprite;
    glowSprite = document.createElement('canvas');
    glowSprite.width = glowSprite.height = 64;
    const g = glowSprite.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255, 244, 190, 0.9)');
    grad.addColorStop(0.4, 'rgba(253, 186, 60, 0.45)');
    grad.addColorStop(1, 'rgba(249, 115, 22, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return glowSprite;
}

// Over the bodies: each drop of lava in the hot ring is lit up, more the closer it is to the core. The
// drops are looked up here, not remembered from the last step, so the glow is right while time is
// stopped or rewinding too.
function drawOver(well) {
    if (!well.whirls || well.mode !== 'pull' || lowGraphics()) return;
    const hot = horizonOf(well) * HOT_REACH;
    const all = allDrops();
    let drawing = false;
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const meta = b.customMeta;
        if (!meta || !has(meta.fluidKind, FLAG.hotInWhirl)) continue;
        const dx = b.position.x - well.x;
        const dy = b.position.y - well.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= hot * hot) continue;
        if (!drawing) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            drawing = true;
        }
        const r = (b.circleRadius || 4) * GLOW_SIZE;
        ctx.globalAlpha = Math.min(1, (1 - Math.sqrt(d2) / hot) * 1.4);
        ctx.drawImage(glow(), b.position.x - r, b.position.y - r, r * 2, r * 2);
    }
    if (drawing) ctx.restore();
}

export const whirlFeature = { beforeStep, afterStep, drawOver };
