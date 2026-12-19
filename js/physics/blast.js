// Blasts as waves that travel (docs/tnt-blast.md). TNT, the bomb tool, gunpowder going bang and a gas cloud popping
// all start one here. A blast has an energy E in blocks (a 36x36 block of TNT is 1) and everything about distance goes
// by the scaled distance Z = r / E^(1/3), as real blasts scale: four blocks reach 1.6 times as far.
//
// The front runs out as a strong blast wave does, r ∝ t^(2/5): very fast at first, slowing as it spreads (a block's
// crosses BLAST_REACH px in STEPS steps). A body is hit once, in the step the front reaches its nearest point (not its
// centre), nearest first. The push is the pressure there times the width the body shows the blast, over its mass: a
// sheet flies, a thick dense block hardly moves, a tall plank turns over. Under that it lights, breaks, pops and warms
// things as blasts always did (materials.js blastHits). TNT the front reaches close by goes off with it
// (sympathetically, wet or not); further out it lights the fuse of dry TNT.
// Solid things shelter what is behind them, and a charge closed in blows out of its open side (stage 2: Shelter).
// What the wave overpowers breaks its material's way, cracks, or is blown to dust, and joints let go (stage 3:
// Ripping apart). A charge by the ground digs a crater and scorches it, and the front kicks up dust along the
// ground as it runs (stage 4: The ground).
// Waves in flight are kept in Rewind's snapshots; the ring render/effects.js draws is the front.
import { playBoom, playBurst, playRumble } from '../audio/audio.js';
import { Body, Composite, REALISTIC_DENSITY, engine, world, worldAdd, worldRemove } from '../core/engine.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { FLAG, has } from '../matter/registry.js';
import { BLAST_CLOSES, BLAST_HOLDS, BLAST_STOPS } from '../matter/tables.js';
import { digGround, isGround } from '../terrain/dig.js';
import { burstSparks, consumeBodies } from '../toys/common.js';
import { noteFixedSwap } from '../toys/holes/ground.js';
import { wakeBody } from './body-utils.js';
import { charBlow } from './burning.js';
import { breakDebris, fractureBody } from './fracture.js';
import { pointInConvex } from './geometry.js';
import { burnsInCells } from './grid.js';
import { thicknessOf } from './heat.js';
import { MATERIALS, blastHits, detonate, processMaterialEvents } from './materials.js';
import { emitGas } from './gas.js';
import { strengthOf } from './solids.js';
import { noteSnapped, pulleysInWorld, ropeNearestOf, wakeRope } from './pulley-joints.js';
import { bodiesAndDrops, isDrop } from './drops/index.js';

export const BLAST_REACH = 320; // px: how far a block's wave reaches (where it would no longer move a grain of sand)...
const STEPS = 15; // ...in this many steps (the time scales as the reach does: E^(1/3))
const LEAST_STEPS = 4;
const Z0 = 50; // px (scaled): the fireball. Inside it the pressure is at its height; outside it falls as 1/Z²
const KICK = 28; // px a step: what a block's wave gives a 12 px plank of wood face on, inside the fireball
const PLANK = 12 * 0.4 * REALISTIC_DENSITY; // the mass of such a plank per px of width
const BY_MASS = 0.45; // the push goes as (exposed width over mass)^this: lighter for its size flies further
const FASTEST = 40; // px a step: no faster (Box2D would let it through what it hits)
const LIFT = 0.15; // a share of the push goes up, against gravity (things are thrown up off the ground)
const MOST_SPIN = 0.4; // rad a step
const SYMPATHETIC = 60; // px (scaled) from the charge's edge: TNT this close goes off with it...
const LIGHTS_FUSE = 0.08; // ...and dry TNT where the pressure is above this lights its fuse (about 160 px)

// { x, y, E, cube, reach, steps, t, half, heat, hit: Set, ring, base, shade (Shelter), channelled }
let waves = [];

// ---- Starting one -----------------------------------------------------------------------------------------
// A blast of energy E at pt. half: the size of the charge (half its width): distances are from its edge.
// heat: how much it warms what is at its centre (materials.js addHeat)
export function startBlast(pt, E, { half = 0, heat = 0 } = {}) {
    if (!(E > 0)) return;
    const cube = Math.cbrt(E);
    const reach = BLAST_REACH * cube + half;
    const ring = { x: pt.x, y: pt.y, maxR: reach, life: 1, r: 0 };
    state.shockwaves.push(ring);
    waves.push({
        x: pt.x, y: pt.y, E, cube, reach, steps: Math.max(LEAST_STEPS, Math.round(STEPS * cube)), t: 0, half, heat,
        hit: new Set(), ring, base: new Float32Array(BINS).fill(1), shade: new Array(BINS).fill(null), channelled: 1,
        grounded: false, ground: []
    });
    state.shake = Math.min(22, Math.max(state.shake, 6 + 8 * cube));
    burstSparks(pt.x, pt.y, Math.min(80, Math.round(36 * cube)), ['#fb923c', '#fde047', '#f43f5e'], 3 + 4 * cube);
    gravitas(pt, E, cube);
}

// ---- The look and the sound (stage 5) -----------------------------------------------------------------------
// Drawn and heard only, but for the smoke (gas.js) and the suck-back (below). A big blast (E >= BIG) holds the world for
// a few frames (loop.js hitStop) and flashes the view; every blast throws a fireball that rolls up into smoke, and
// sounds a crack, its boom (lower and longer for a bigger one; at most one every BOOM_GAP ms, so a chain is rolling
// thunder) and a rumble.
const BOOM_GAP = 90;
const BIG = 0.9; // (a drawn block of TNT comes out a little under 1: its corners are rounded)
let lastBoom = 0;
function gravitas(pt, E, cube) {
    if (E >= BIG) {
        state.hitStop = Math.max(state.hitStop || 0, Math.min(5, 2 + Math.round(cube * 1.5)));
        state.blastFlash = Math.min(1, Math.max(state.blastFlash || 0, 0.35 + 0.25 * cube));
        const amt = Math.min(0.06, 0.02 + 0.02 * cube);
        if (!state.zoomPunch || state.zoomPunch.amt < amt) state.zoomPunch = { x: pt.x, y: pt.y, amt };
    }
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    const ux = gl > 0 ? -g.x / gl : 0;
    const uy = gl > 0 ? -g.y / gl : -1;
    const balls = Math.round(Math.min(40, 10 + 14 * cube) * (lowGraphics() ? 0.4 : 1));
    const colors = ['#fff7ed', '#fef08a', '#fde047', '#fb923c', '#f97316', '#ea580c'];
    const size = Z0 * cube * 0.5;
    for (let i = 0; i < balls && state.particles.length < 700; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * size;
        const rise = 0.6 + Math.random() * 1.8 * cube;
        state.particles.push({
            x: pt.x + Math.cos(a) * r, y: pt.y + Math.sin(a) * r,
            vx: ux * rise + Math.cos(a) * Math.random() * 1.5, vy: uy * rise + Math.sin(a) * Math.random() * 1.5,
            ga: 0, life: 1, decay: 0.02 + Math.random() * 0.02, grow: true,
            size: 5 + Math.random() * 5 + 6 * cube, color: colors[Math.floor(Math.random() * colors.length)]
        });
    }
    if (E >= 0.05) emitGas('smoke', pt.x + ux * size, pt.y + uy * size, Math.min(30, 8 * E));
    playBurst('crack');
    const now = performance.now();
    if (now - lastBoom >= BOOM_GAP) {
        lastBoom = now;
        playBoom(0.4 + 0.6 * cube);
    }
    if (E >= 0.2) playRumble(cube);
}

// The suck-back: for SUCK steps after its front has passed, a gentle pull back towards where the blast was, on the
// light things it struck (the air rushing back in: a fifth of the push, spread over those steps)
const SUCK = 25;
const SUCK_SHARE = 0.2;
function suck(w) {
    for (const b of w.hit) {
        const meta = b.customMeta;
        if (!meta || meta.consumed || b.isStatic || b.mass > CHARGE * w.E) continue;
        const dx = w.x - b.position.x;
        const dy = w.y - b.position.y;
        const d = Math.hypot(dx, dy);
        if (d < 1 || d > w.reach) continue;
        const dv = (SUCK_SHARE * KICK * w.cube * pressure(Math.max(0, d - w.half) / w.cube)) / SUCK;
        Body.setVelocity(b, { x: b.velocity.x + (dx / d) * dv, y: b.velocity.y + (dy / d) * dv });
    }
}

// The pressure at scaled distance z, as a share of the fireball's
function pressure(z) {
    return z <= Z0 ? 1 : (Z0 / z) * (Z0 / z);
}

// ---- Where a body is ----------------------------------------------------------------------------------------
const near = { d: 0, x: 0, y: 0 };

// The point of b nearest (x, y), into near (d 0: inside it)
function nearestOf(b, x, y) {
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    let best = Infinity;
    for (const part of parts) {
        const vs = part.vertices;
        if (pointInConvex(vs, { x, y })) {
            near.d = 0;
            near.x = x;
            near.y = y;
            return near;
        }
        for (let i = 0; i < vs.length; i++) {
            const a = vs[i];
            const c = vs[(i + 1) % vs.length];
            const ex = c.x - a.x;
            const ey = c.y - a.y;
            const len2 = ex * ex + ey * ey;
            const s = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / len2)) : 0;
            const px = a.x + ex * s;
            const py = a.y + ey * s;
            const d = Math.hypot(px - x, py - y);
            if (d < best) {
                best = d;
                near.x = px;
                near.y = py;
            }
        }
    }
    near.d = best;
    return near;
}

// ---- Shelter and channelling (stage 2) --------------------------------------------------------------------
// Each wave looks out along BINS rays. Each ray keeps the shadows cast along it: [how far out, the share stopped].
// A body takes the pressure times how much of the wave reaches it along the rays it covers, each at the distance it
// starts along that ray (a little from the rays either side too: the wave bends round edges). Then it casts its own
// shadow along them: STOPS a 12 px thickness of it, by material, so a stone wall shelters what is behind it and a
// sheet of paper hardly does; a body the wave broke or popped stops half as much (it gave way). A shadow fills in
// with distance behind what cast it, gone FILL px (scaled) on.
// At the start, what closes the charge in (within CLOSE_IN of it, and not to be broken: fixed things, the ground,
// stone, metal and rubber at least HEAVIER times the charge's mass; a lighter one is what it throws) sends its share of the wave into the open rays: a charge on the ground throws more up and
// sideways, and one in a pipe fires out of its open end.
const BINS = 180;
const PER_RAD = BINS / (Math.PI * 2);
const STOPS = BLAST_STOPS; // (by material: each kind's blastStops, js/matter/solids.js)
const STOPS_PLAIN = 0.5; // a thing with no material...
const STOPS_FIXED = 0.7; // ...fixed (the ground, walls)...
const STOPS_DROP = 0.05; // ...a drop or a grain
const MOST_STOPPED = 0.95; // (nothing stops all of it: some always gets round or through)
const BENDS = 0.2; // the share that comes from each of the rays either side
const FILL = 500; // px (scaled)
const CLOSES = BLAST_CLOSES; // (the kinds with blastCloses: stone, metal and rubber)
const HEAVIER = 4;
const CHARGE = 36 * 36 * 0.7 * REALISTIC_DENSITY; // the mass of a block of TNT
const CLOSE_IN = 15; // px (scaled) from the charge's edge: what closes it in is about this close (tamped)
const CHANNEL = 0.8; // the share of what the closed sides would have taken that goes out of the open ones...
const MOST_CHANNEL = 4; // ...up to this many times the wave
const CONTACT = 6; // px from the charge's edge: touching it. Nothing shelters it (and in stage 3 it takes the brunt)

function stopsOf(b) {
    const meta = b.customMeta;
    if (isDrop(b)) return STOPS_DROP;
    const s = meta.material !== undefined && STOPS[meta.material] !== undefined ? STOPS[meta.material] : b.isStatic ? STOPS_FIXED : STOPS_PLAIN;
    return Math.min(MOST_STOPPED, (s * thicknessOf(b)) / 12);
}

// How far out along the ray from (x, y) at angle a the convex part starts (Infinity: it misses)
function entry(vs, x, y, a) {
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let best = Infinity;
    for (let i = 0; i < vs.length; i++) {
        const p = vs[i];
        const q = vs[(i + 1) % vs.length];
        const ex = q.x - p.x;
        const ey = q.y - p.y;
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((p.x - x) * ey - (p.y - y) * ex) / den;
        const u = ((p.x - x) * dy - (p.y - y) * dx) / den;
        if (t >= 0 && u >= 0 && u <= 1 && t < best) best = t;
    }
    return best;
}

// The rays b covers, seen from (x, y), and how far out along each it starts: into rays and dists. d: its nearest
// point, for a ray that only grazes it. A part that holds the point covers every ray from 0.
const rays = [];
const dists = [];
function raysOf(b, x, y, d) {
    rays.length = 0;
    dists.length = 0;
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    for (const part of parts) {
        const vs = part.vertices;
        if (pointInConvex(vs, { x, y })) {
            for (let k = 0; k < BINS; k++) {
                rays.push(k);
                dists.push(0);
            }
            continue;
        }
        const mid = Math.atan2(part.position.y - y, part.position.x - x);
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of vs) {
            let a = Math.atan2(v.y - y, v.x - x) - mid;
            if (a > Math.PI) a -= Math.PI * 2;
            else if (a < -Math.PI) a += Math.PI * 2;
            if (a < lo) lo = a;
            if (a > hi) hi = a;
        }
        const k0 = Math.floor((mid + lo) * PER_RAD);
        const k1 = Math.floor((mid + hi) * PER_RAD);
        for (let k = k0; k <= k1; k++) {
            const at = entry(vs, x, y, (k + 0.5) / PER_RAD);
            rays.push(((k % BINS) + BINS) % BINS);
            dists.push(Number.isFinite(at) ? at : d);
        }
    }
}

// How much of wave w gets out along ray k to distance d
function along(w, k, d) {
    let t = w.base[k];
    const sh = w.shade[k];
    if (sh) {
        const fill = FILL * w.cube;
        for (let i = 0; i < sh.length; i += 2) {
            const behind = d - sh[i];
            if (behind > 0.5) t *= 1 - sh[i + 1] * Math.max(0, 1 - behind / fill);
        }
    }
    return t;
}

// How much of wave w reaches the body over the rays it covers (raysOf first)
function openTo(w) {
    if (rays.length === 0) return 1;
    let sum = 0;
    for (let i = 0; i < rays.length; i++) {
        const k = rays[i];
        const d = dists[i];
        sum += along(w, k, d) * (1 - 2 * BENDS) + (along(w, (k + BINS - 1) % BINS, d) + along(w, (k + 1) % BINS, d)) * BENDS;
    }
    return sum / rays.length;
}

// The body casts its shadow along the rays it covers (raysOf first). Shadows that start within MERGE of the last one
// on a ray are one (a heap casts one shadow, not one per piece), and a ray keeps at most MOST_SHADES.
const MERGE = 12; // px
const MOST_SHADES = 8;
function block(w, share) {
    if (!(share > 0)) return;
    for (let i = 0; i < rays.length; i++) {
        const k = rays[i];
        const d = dists[i];
        const sh = w.shade[k] || (w.shade[k] = []);
        const n = sh.length;
        if (n > 0 && (Math.abs(d - sh[n - 2]) < MERGE || n >= MOST_SHADES * 2)) {
            sh[n - 2] = Math.min(sh[n - 2], d);
            sh[n - 1] = Math.min(MOST_STOPPED, 1 - (1 - sh[n - 1]) * (1 - share));
        } else {
            sh.push(d, share);
        }
    }
}

// What closes the charge in sends the wave out of the open sides (its first step)
function channel(w, all) {
    const r = CLOSE_IN * w.cube + w.half;
    const closed = new Uint8Array(BINS);
    for (const b of all) {
        const meta = b.customMeta;
        if (!meta || meta.consumed || meta.isFluid || b.isSensor) continue;
        if (!b.isStatic && !(CLOSES.has(meta.material) && b.mass >= HEAVIER * CHARGE * w.E)) continue;
        const bb = b.bounds;
        if (bb.min.x > w.x + r || bb.max.x < w.x - r || bb.min.y > w.y + r || bb.max.y < w.y - r) continue;
        const n = nearestOf(b, w.x, w.y);
        if (n.d > r) continue;
        raysOf(b, w.x, w.y, n.d);
        for (const k of rays) closed[k] = 1;
        if (b.isStatic) w.grounded = true;
    }
    let shut = 0;
    for (let k = 0; k < BINS; k++) shut += closed[k];
    if (shut === 0 || shut === BINS) return;
    const share = shut / BINS;
    const more = Math.min(MOST_CHANNEL, 1 + (CHANNEL * share) / (1 - share));
    for (let k = 0; k < BINS; k++) if (!closed[k]) w.base[k] = more;
    w.channelled = more;
}

// ---- The push -----------------------------------------------------------------------------------------------
// The push of wave w on body b, struck along (nx, ny); f: the pressure there
function push(w, b, nx, ny, f) {
    // The width b shows the blast: its outline across the way the blast goes, and the middle of that
    const px = -ny;
    const py = nx;
    let lo = Infinity;
    let hi = -Infinity;
    // (A particle drop has no outline: it is a circle, as wide as it is round, about its middle)
    const parts = b.isParticle ? [] : b.parts.length > 1 ? b.parts.slice(1) : [b];
    if (b.isParticle) {
        const mid = b.position.x * px + b.position.y * py;
        lo = mid - b.circleRadius;
        hi = mid + b.circleRadius;
    }
    for (const part of parts) {
        for (const v of part.vertices) {
            const s = v.x * px + v.y * py;
            if (s < lo) lo = s;
            if (s > hi) hi = s;
        }
    }
    const width = Math.max(1, hi - lo);
    const off = (lo + hi) / 2 - (b.position.x * px + b.position.y * py);
    const dv = Math.min(FASTEST, KICK * w.cube * f * Math.pow((width * PLANK) / Math.max(1e-6, b.mass), BY_MASS));
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    const ux = gl > 0 ? -g.x / gl : 0;
    const uy = gl > 0 ? -g.y / gl : 0;
    wakeBody(b);
    Body.setVelocity(b, { x: b.velocity.x + (nx + ux * LIFT) * dv, y: b.velocity.y + (ny + uy * LIFT) * dv });
    // Pushed off its middle, it turns
    const k2 = b.inertia / b.mass;
    if (Number.isFinite(k2) && k2 > 0) {
        const spin = Math.max(-MOST_SPIN, Math.min(MOST_SPIN, (-off * dv) / k2));
        Body.setAngularVelocity(b, b.angularVelocity + spin);
    }
}

// ---- Ripping apart (stage 3) --------------------------------------------------------------------------------
// A thing breaks where the pressure on it is more than it holds: HOLDS (the pressure, as a share of the fireball's,
// that breaks a piece 12 px thick), more for a thicker piece (by its thickness over 12, to the BY_THICK), times its
// strength now (solids.js strengthOf: hot steel, wet paper, etched metal) and less what earlier blasts cracked out of
// it. Charred wood holds as charcoal does. By the ratio of the pressure to that:
//   under WEARS: nothing; WEARS to 1: it cracks but stands (meta.blastWear: the next blast finds it weaker);
//   1 and over: it breaks its material's way (fracture.js; glass, ice and anything charred as a knock breaks it:
//   materials.js shatter), into more pieces the higher the ratio, each big piece broken again from AGAIN up; from
//   DUST up the small pieces are blown to dust.
// What touches the charge takes BRISANCE times the pressure. Rubber, balloons (they pop) and TNT (it goes off) don't break. A fixed thing breaks the same way and its pieces
// come loose; the ground, the arena, a level's own pieces in a challenge, cars and the like don't (as the hammer).
// At most BUDGET new bodies a step from all the blasts: past it, things only crack.
const HOLDS = BLAST_HOLDS; // (by material: each kind's blastHolds, js/matter/solids.js)
const HOLDS_PLAIN = 0.5;
const BY_THICK = 1.3;
const WEARS = 0.5;
const WEAR = 0.6; // of its strength lost for each unit of ratio over WEARS...
const MOST_WEAR = 0.6; // ...up to this
const AGAIN = 3;
const DUST = 6;
const CRUMB = 120; // px²: pieces this small are dust
const BUDGET = 80;
const BRISANCE = 2; // what touches the charge takes this many times the pressure: against a wall it breaches it
let budget = BUDGET;

function breaksHere(b) {
    const m = b.customMeta;
    if (m.isArenaBound || m.consumed || m.isFluid || m.isJellyNode || m.isChainNode || m.isHero || m.shard) return false;
    if (m.terrain || m.scenery || m.car || m.carLook || m.carWheel || m.note || m.hazard || m.magnet || m.fan || m.dispenser || m.gadget || b.isSensor) return false;
    if (m.pulleyWheel) return false; // (a pulley's wheel is never broken: docs/pulleys.md, stage 3)
    if (m.blastProof) return false; // (a preset's floor and frame: scene/material-presets.js)
    return !(state.challenge && m.levelLocked);
}

// Where a thing cracked, in its own frame, so the cracks ride on it (drawn by render/effects.js drawCracks): from
// the struck point into the body, away from the blast, longer the more worn it is. At most 3 a body
export const cracked = new Set();
function crack(b, at, nx, ny) {
    const meta = b.customMeta;
    const c = Math.cos(-b.angle);
    const s = Math.sin(-b.angle);
    const dx = at.x - b.position.x;
    const dy = at.y - b.position.y;
    const list = meta.blastCracks || (meta.blastCracks = []);
    if (list.length >= 3) list.shift();
    list.push({ x: dx * c - dy * s, y: dx * s + dy * c, a: Math.atan2(ny, nx) - b.angle, seed: (Math.random() * 1e9) | 0 });
    cracked.add(b);
}

// Wave w, pressure f, at the point `at`, struck along (nx, ny): does b break? It breaks now (its pieces in the world,
// pushed if it was fixed); true if it did
function rip(w, b, f, at, nx, ny, contact) {
    if (!breaksHere(b)) return false;
    const meta = b.customMeta;
    const name = meta.material || 'plain';
    const charred = charBlow(b, at) > 0;
    const holds = charred ? HOLDS.charcoal : HOLDS[name] !== undefined ? HOLDS[name] : HOLDS_PLAIN;
    if (!Number.isFinite(holds)) return false;
    const wear = meta.blastWear || 0;
    const need = holds * Math.pow(Math.max(4, thicknessOf(b)) / 12, BY_THICK) * strengthOf(b) * (1 - wear);
    const ratio = (contact ? f * BRISANCE : f) / need;
    if (ratio < WEARS) return false;
    if (ratio < 1 || budget <= 0) {
        meta.blastWear = Math.min(MOST_WEAR, wear + WEAR * (Math.min(1, ratio) - WEARS));
        meta.crackFlash = 1;
        crack(b, at, nx, ny);
        return false;
    }
    const mat = MATERIALS[name];
    if (charred || burnsInCells(b) || (mat && mat.brittle)) {
        state.pendingShatter.set(b, at); // (its own way: shards, chunks and cinders)
        budget -= 6;
        return true;
    }
    const pull = { x: nx, y: ny };
    const fixed = b.isStatic;
    let pieces = fractureBody(b, at, pull, { count: Math.round(Math.max(2, Math.min(12, 2 * Math.pow(ratio, 0.75)))) });
    if (pieces.length === 0) {
        meta.blastWear = MOST_WEAR;
        return false;
    }
    if (ratio >= AGAIN) {
        pieces = pieces.flatMap(p => {
            if (p.area < CRUMB * 2) return [p];
            const again = fractureBody(p, at, pull, { quiet: true });
            return again.length > 0 ? again : [p];
        });
    }
    if (ratio >= DUST) {
        const dust = pieces.filter(p => p.area < CRUMB);
        if (dust.length > 0) {
            dust.forEach(p => breakDebris(name, p.position, meta.color || '#a8a29e', null, 0.4));
            consumeBodies(dust, false);
            pieces = pieces.filter(p => p.area >= CRUMB);
        }
    }
    budget -= pieces.length;
    for (const p of pieces) {
        w.hit.add(p);
        if (fixed) push(w, p, nx, ny, f); // (a loose thing was pushed before it broke, and its pieces kept that)
    }
    return true;
}

// Joints whose ends the wave flung apart let go: by how fast it threw one end from the other, along the joint and
// across it, against what the joint holds (px a step)
// A pulley's rope (docs/pulleys.md, stage 3) has no bodies of its own: it snaps by the speed the wave would give a
// 12 px plank face on at the nearest point of its path (KICK times the pressure there), against its line here
// (snapRopes).
const JOINT_HOLDS = { chain: 3, spring: 3, pin: 4.5, rod: 5.5, weld: 8, pulley: 5.5 };
function snapJoints(struck) {
    if (struck.size === 0) return;
    const gone = [];
    for (const c of Composite.allConstraints(world)) {
        const a = c.bodyA;
        const b = c.bodyB;
        if (!(a && struck.has(a)) && !(b && struck.has(b))) continue;
        const type = c.customMeta && c.customMeta.jointType;
        const holds = type !== 'pulley' && JOINT_HOLDS[type]; // (a rope's line is snapRopes')
        if (!holds) continue;
        const ax = a && !a.isStatic ? a.velocity.x : 0;
        const ay = a && !a.isStatic ? a.velocity.y : 0;
        const bx = b && !b.isStatic ? b.velocity.x : 0;
        const by = b && !b.isStatic ? b.velocity.y : 0;
        const weakest = Math.min(a ? strengthOf(a) : 1, b ? strengthOf(b) : 1);
        if (Math.hypot(ax - bx, ay - by) > holds * weakest) gone.push(c);
    }
    if (gone.length === 0) return;
    for (const c of gone) {
        const p = c.bodyA ? c.bodyA.position : c.pointA;
        if (p) burstSparks(p.x, p.y, 6, ['#fde047', '#ffffff'], 3);
    }
    worldRemove(gone);
}

// Pulley ropes the front of wave w reached this step (its t, just moved on) and threw hard enough snap: the front
// reaches a rope when it passes the nearest point of its path, and the speed it gives there is KICK × cube ×
// pressure, as for a plank face on (push), against JOINT_HOLDS.pulley. It doesn't look at shelter (the rays use
// Math.atan2) and doesn't use cube or Math.pow: whether and when a rope snaps is decided with + − × / and
// Math.sqrt on the wave's own E, half, reach and steps, as the level AI replays bombs on other devices. Outside the
// fireball KICK·cube·(Z0·cube/edge)² is KICK·Z0²·E/edge², inside it KICK·cube, compared as cubes.
function snapRopes(w, gone) {
    const list = pulleysInWorld();
    if (list.length === 0) return;
    const holds = JOINT_HOLDS.pulley;
    const r5 = w.reach * w.reach * w.reach * w.reach * w.reach;
    const s2 = w.steps * w.steps;
    const t = w.t;
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (gone.includes(c)) continue;
        const near = ropeNearestOf(c, w);
        if (!near) continue;
        const d = near.d;
        const d5s2 = d * d * d * d * d * s2;
        // (reach·(t/steps)^0.4 >= d is d⁵·steps² <= reach⁵·t²: reached now, and not the step before)
        if (!(d5s2 <= r5 * t * t) || (t > 1 && d5s2 <= r5 * (t - 1) * (t - 1))) continue;
        const edge = d > w.half ? d - w.half : 0;
        const inFireball = edge * edge * edge <= Z0 * Z0 * Z0 * w.E;
        const snaps = inFireball ? KICK * KICK * KICK * w.E > holds * holds * holds : KICK * Z0 * Z0 * w.E > holds * edge * edge;
        if (!snaps) continue;
        noteSnapped(c, near.s);
        gone.push(c);
    }
}

// ---- The ground (stage 4) -------------------------------------------------------------------------------------
// A charge within CLOSE_IN of the ground (terrain) digs a crater out of it, CRATER of its fireball across (terrain/
// dig.js, as a black hole's bite: Rewind and Retry put the ground back), throwing earth. A charge by anything fixed
// leaves a scorch mark (drawn only: render/effects.js), fading over SCORCH_SECONDS. Where the front runs along fixed
// ground it struck, it kicks up a skirt of dust that rolls out with it (drawn only).
const CRATER = 0.6;
const SCORCH_SECONDS = 20;
const EARTH = ['#78716c', '#57534e', '#a8a29e'];
export const scorches = []; // { x, y, r, born (s) }

function crater(w, all) {
    const r = CLOSE_IN * w.cube + w.half;
    for (const b of all) {
        const meta = b.customMeta;
        if (!b.isStatic || !meta || meta.consumed || !isGround(b)) continue;
        const bb = b.bounds;
        if (bb.min.x > w.x + r || bb.max.x < w.x - r || bb.min.y > w.y + r || bb.max.y < w.y - r) continue;
        if (nearestOf(b, w.x, w.y).d > r) continue;
        const dug = digGround(b, w.x, w.y, CRATER * (Z0 * w.cube + w.half));
        if (!dug || dug.orphan) continue;
        consumeBodies(dug.gone, false);
        if (dug.pieces.length > 0) worldAdd(dug.pieces);
        noteFixedSwap(dug.gone, dug.pieces, []);
        const n = Math.min(40, Math.round(dug.area / 60)) * (lowGraphics() ? 0.35 : 1);
        for (let i = 0; i < n; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
            const v = 2 + Math.random() * 5 * w.cube;
            state.particles.push({
                x: w.x + (Math.random() - 0.5) * r, y: w.y + (Math.random() - 0.5) * r * 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
                life: 1, color: EARTH[i % EARTH.length], size: 1.5 + Math.random() * 2.5, decay: 0.012
            });
        }
        return; // (one dig takes the bite out of all the strokes along that earth)
    }
}

function scorch(w) {
    if (scorches.length >= 24) scorches.shift();
    scorches.push({ x: w.x, y: w.y, r: (Z0 * w.cube + w.half) * 1.1, born: performance.now() / 1000, seconds: SCORCH_SECONDS });
}

// Dust where the front meets the ground it struck, on either side, rolling outwards
function skirt(w, to) {
    if (w.ground.length === 0) return;
    const per = lowGraphics() ? 1 : 3;
    for (const g of w.ground) {
        if (g.customMeta.consumed) continue;
        for (const side of [-1, 1]) {
            const px = w.x + side * to;
            const n = nearestOf(g, px, w.y);
            if (Math.abs(n.x - px) > 24 || n.d > 140 * w.cube) continue;
            for (let i = 0; i < per; i++) {
                state.particles.push({
                    x: n.x + (Math.random() - 0.5) * 10, y: n.y - Math.random() * 6,
                    vx: side * (1 + Math.random() * 2.5), vy: -0.3 - Math.random() * 1.2,
                    life: 1, color: 'rgba(168,162,158,0.45)', size: 3 + Math.random() * 3 * w.cube, decay: 0.014, grow: true
                });
            }
        }
    }
}

// ---- Each step --------------------------------------------------------------------------------------------
export const blastTimes = { waves: 0, rays: 0, breaks: 0 }; // ms in all, for js/dev/blastlab.js
// Moves every wave's front on and hits what it reaches this step, nearest first (before the physics step: loop.js)
const ropesGone = []; // (pulley ropes a wave snapped this step)
export function stepBlasts() {
    if (waves.length === 0) return;
    const t0 = performance.now();
    let inRays = 0;
    budget = BUDGET;
    const struck = new Set();
    const all = bodiesAndDrops();
    const going = waves;
    const boom = [];
    waves = [];
    for (const w of going) {
        if (w.t >= w.steps) {
            suck(w);
            if (++w.t < w.steps + SUCK) waves.push(w);
            continue;
        }
        if (w.t === 0) {
            channel(w, all);
            if (w.grounded) {
                crater(w, all);
                scorch(w);
            }
        }
        const from = w.t === 0 ? -1 : w.reach * Math.pow(w.t / w.steps, 0.4);
        w.t++;
        const to = w.reach * Math.pow(w.t / w.steps, 0.4);
        w.ring.r = to;
        const hits = [];
        for (let i = 0; i < all.length; i++) {
            const b = all[i];
            const meta = b.customMeta;
            if (!meta || meta.consumed || w.hit.has(b)) continue;
            const bb = b.bounds;
            // (outside the ring's box: not reached yet)
            if (bb.min.x > w.x + to || bb.max.x < w.x - to || bb.min.y > w.y + to || bb.max.y < w.y - to) continue;
            const n = nearestOf(b, w.x, w.y);
            if (n.d > to || n.d <= from) continue;
            hits.push({ b, d: n.d, x: n.x, y: n.y });
        }
        hits.sort((p, q) => p.d - q.d);
        for (const h of hits) {
            const b = h.b;
            if (b.customMeta.consumed) continue;
            w.hit.add(b);
            const edge = Math.max(0, h.d - w.half);
            const contact = edge < CONTACT;
            const r0 = performance.now();
            raysOf(b, w.x, w.y, h.d);
            const open = openTo(w);
            inRays += performance.now() - r0;
            const f = pressure(edge / w.cube) * (contact ? Math.max(1, open) : open);
            let nx = h.x - w.x;
            let ny = h.y - w.y;
            let len = Math.hypot(nx, ny);
            if (len < 0.5) {
                nx = b.position.x - w.x;
                ny = b.position.y - w.y;
                len = Math.hypot(nx, ny);
            }
            if (len > 0.001) {
                nx /= len;
                ny /= len;
            } else {
                nx = 0;
                ny = -1;
            }
            if (has(b.customMeta.material, FLAG.setOffByBlast) && edge < SYMPATHETIC * w.cube && (contact || open > 0.5)) {
                boom.push(b);
                block(w, stopsOf(b));
                continue;
            }
            const at = { x: h.x, y: h.y };
            if (!b.isStatic) push(w, b, nx, ny, f);
            blastHits(b, Math.min(1, f), w.heat, at, f > LIGHTS_FUSE);
            const stops = stopsOf(b);
            const broke = !b.customMeta.consumed && rip(w, b, f, at, nx, ny, contact);
            block(w, broke || state.pendingShatter.has(b) || state.pendingPop.has(b) ? stops / 2 : stops);
            if (!b.isStatic) struck.add(b);
            else if (w.ground.length < 4 && (isGround(b) || b.customMeta.isArenaBound)) w.ground.push(b);
        }
        skirt(w, to);
        snapRopes(w, ropesGone);
        waves.push(w); // (then the suck-back)
    }
    // What the wave broke breaks now, where it struck, and its pieces fly as it was pushed
    const t1 = performance.now();
    processMaterialEvents();
    blastTimes.breaks += performance.now() - t1;
    blastTimes.waves += t1 - t0;
    blastTimes.rays += inRays;
    snapJoints(struck);
    if (ropesGone.length > 0) {
        const still = new Set(Composite.allConstraints(world)); // (one may have gone with a body the wave broke)
        const gone = ropesGone.filter(c => still.has(c));
        ropesGone.length = 0;
        worldRemove(gone);
        gone.forEach(wakeRope); // (noteSnapped puffed fibres where each parted)
    }
    heatStreaks();
    boom.forEach(detonate);
}

// Pieces a wave sends flying fast get a short glowing streak behind them for a moment (drawn only: render/
// effects.js drawStreaks)
const STREAK_SPEED = 9; // px a step
const STREAK_MS = 380;
export const streaks = new Set();
function heatStreaks() {
    const until = performance.now() + STREAK_MS;
    for (const w of waves) {
        if (w.t > w.steps) continue;
        for (const b of w.hit) {
            const meta = b.customMeta;
            if (b.isStatic || !meta || meta.consumed || streaks.has(b)) continue;
            if (Math.hypot(b.velocity.x, b.velocity.y) < STREAK_SPEED) continue;
            meta.streakUntil = until;
            streaks.add(b);
        }
    }
}

// ---- Rewind and Clear ---------------------------------------------------------------------------------------
const copyWave = (w, hit) => ({ ...w, hit, base: w.base.slice(), shade: w.shade.map(sh => sh && sh.slice()), ground: w.ground.slice() });

// Is a blast wave still spreading? (the level AI waits for it before calling a run over)
export function blastsRunning() {
    return waves.length > 0;
}

export function blastSnapshot() {
    return waves.length === 0 ? null : waves.map(w => copyWave(w, [...w.hit]));
}

export function restoreBlasts(snap) {
    waves = snap ? snap.map(w => copyWave(w, new Set(w.hit))) : [];
}

export function clearBlasts() {
    waves = [];
    cracked.clear();
    streaks.clear();
    state.zoomPunch = null;
    scorches.length = 0;
}
