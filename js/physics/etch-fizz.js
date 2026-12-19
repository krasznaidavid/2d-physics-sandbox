// Bubbles and the hiss from metal acid is eating (physics/etch.js has the pits and how fast each is eaten).
//   - Streams of small hydrogen bubbles leave the pits that are eating, more of them the faster the pit goes. Each
//     rises through the acid to its surface (found from the drops of acid above it) and pops there, leaving a bit
//     of foam that fades. They are particles (state.particles), so they are drawn and aged like sparks are.
//   - One hiss for the whole scene (audio/audio.js setEtchHiss), as loud as metal is being eaten all in all. It is
//     told every step, and it stops by itself when the eating does.
// All of it is to be seen and heard, nothing moves: the bubbles' random numbers are Math.random's.
import { setEtchHiss } from '../audio/audio.js';
import { Composite, world } from '../core/engine.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { FLAG, has } from '../matter/registry.js';
import { toWorld } from './etch.js';
import { upward } from './heat.js';
import { allDrops } from './drops/index.js';

// ---- The hiss ----------------------------------------------------------------------------------------------
const HISS_FULL = 40; // px² eaten a step, in all, for the loudest hiss (a pour onto a slab: 10 to 90; one drop: 3)
const HISS_LEAST = 0.01; // px² a step: less than this in all is silence

// ---- Bubbles -------------------------------------------------------------------------------------------------
const PIT_LEAST = 0.02; // px² a step: a pit eaten slower than this gives no bubbles
const BUBBLES_PER_AREA = 0.7; // bubbles for each px² eaten
const BUBBLES_PER_PIT = 2; // bubbles one pit lets go in a step at most
const BUBBLES_AT_ONCE = 8; // bubbles all the pits let go in a step at most
const LOW_SHARE = 0.3; // low graphics: this share of the bubbles, and no foam
const PARTICLES_MOST = 450; // no more bubbles once this many particles are flying (the cap is 600)
const RISE_FASTEST = 2; // px a frame: how fast a bubble rises at most...
const RISE_SLOWEST = 1.1; // ...and at least
const RISE_LEAST = 3; // px: acid shallower than this over a pit is only a film: foam, no bubbles
const FRAMES_LEAST = 8; // frames and...
const FRAMES_MOST = 300; // ...a bubble's life at most (a very deep tank: it fades before the top)
const SPAWN_LIFT = 2.5; // px: a bubble starts this far out of the pit (towards the acid)
const DOWN = -0.5; // a pit whose way out points this far against the way up (a ceiling) lets go no bubbles
const BUBBLE_SIZE = 1.5; // px: a bubble's radius as it leaves (it grows as it rises: render/overlays.js grow)
const BUBBLE_COLOR = 'rgba(236, 252, 203, 0.85)'; // pale acid green, as acid.js fizz

// Finding the surface above a pit: the drops of acid in the column over it, from the pit up while there is no gap
const SURFACE_EVERY = 6; // steps between looks at where the acid is
const COLUMN = 9; // px: a drop of acid this far to either side of a pit's way up counts
const GAP = 14; // px: a gap between two drops, or a drop and the pit, bigger than this ends the acid
const BELOW = 6; // px: a drop's middle this far below the pit's spot still counts (it lies against the pit)

// ---- Foam ------------------------------------------------------------------------------------------------
const FOAM_CHANCE = 0.8; // that a bubble that pops leaves foam
const FOAM_SIZE = 3; // px: a bit of foam's radius
const FOAM_DECAY = 0.025; // life lost a frame: it fades in about 40 frames
const FOAM_COLOR = 'rgba(240, 253, 214, 0.8)';
const POPS_MOST = 200; // bubbles on their way up that are waited for at most

const acid = { xs: [], ys: [], rs: [], n: 0, at: -SURFACE_EVERY };
let pops = []; // [step it reaches the top, x, y of the surface] of the bubbles on their way, in order of arrival
let popsDue = 0; // the first of those not yet popped

// Where the acid is now (every SURFACE_EVERY steps): each drop's middle and its radius
function lookForAcid() {
    if (state.stepCounter - acid.at < SURFACE_EVERY && state.stepCounter >= acid.at) return;
    acid.at = state.stepCounter;
    const all = allDrops();
    let n = 0;
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        const meta = b.customMeta;
        if (!meta || !has(meta.fluidKind, FLAG.acidic) || meta.consumed) continue;
        acid.xs[n] = b.position.x;
        acid.ys[n] = b.position.y;
        acid.rs[n] = b.circleRadius || 4;
        n++;
    }
    acid.n = n;
}

// How far up (px, against gravity) the acid goes over (x, y), and where its surface is (y): contiguous from the
// spot up. 0 when there is no acid over it.
function surfaceAbove(x, y) {
    // The drops in the column, from the nearest to the spot up (a short list: insertion sort)
    const near = [];
    for (let i = 0; i < acid.n; i++) {
        if (Math.abs(acid.xs[i] - x) > COLUMN || acid.ys[i] > y + BELOW) continue;
        const d = y - acid.ys[i];
        let k = near.length;
        near.push(i);
        while (k > 0 && y - acid.ys[near[k - 1]] > d) {
            near[k] = near[k - 1];
            k--;
        }
        near[k] = i;
    }
    let top = y;
    for (let k = 0; k < near.length; k++) {
        const i = near[k];
        if (top - acid.ys[i] > GAP) break;
        top = Math.min(top, acid.ys[i] - acid.rs[i]);
    }
    return top < y - RISE_LEAST ? top : y;
}

function foamAt(x, y) {
    if (state.particles.length >= PARTICLES_MOST + 100) return;
    state.particles.push({
        x: x + (Math.random() - 0.5) * 5, y: y - 1, vx: (Math.random() - 0.5) * 0.12, vy: 0,
        life: 1, color: FOAM_COLOR, size: FOAM_SIZE * (0.7 + Math.random() * 0.6), decay: FOAM_DECAY * (0.8 + Math.random() * 0.4)
    });
}

// The bubbles that have reached the top pop, and may leave foam
function popDue(low) {
    const now = state.stepCounter;
    while (popsDue < pops.length && pops[popsDue][0] <= now) {
        const [, x, y] = pops[popsDue++];
        if (!low && Math.random() < FOAM_CHANCE) foamAt(x, y);
    }
    if (popsDue === pops.length) {
        pops = [];
        popsDue = 0;
    } else if (popsDue > 64) {
        pops = pops.slice(popsDue);
        popsDue = 0;
    }
}

// A bubble leaves the pit at (x, y), rising through the acid up to its surface (y of the surface: top)
function bubble(x, y, top, low) {
    const rise = y - top;
    if (rise < RISE_LEAST) {
        if (!low) foamAt(x, y - 1);
        return;
    }
    const speed = RISE_SLOWEST + Math.random() * (RISE_FASTEST - RISE_SLOWEST);
    const frames = Math.max(FRAMES_LEAST, Math.min(FRAMES_MOST, rise / speed));
    state.particles.push({
        x, y, vx: (Math.random() - 0.5) * 0.16, vy: -rise / frames,
        life: 1, color: BUBBLE_COLOR, size: BUBBLE_SIZE * (0.7 + Math.random() * 0.7), decay: 1 / frames, grow: true
    });
    if (frames < FRAMES_MOST && pops.length < POPS_MOST) {
        const at = state.stepCounter + Math.round(frames);
        // (in order of arrival: a faster bubble that left later may arrive first)
        let k = pops.length;
        pops.push(null);
        while (k > popsDue && pops[k - 1][0] > at) {
            pops[k] = pops[k - 1];
            k--;
        }
        pops[k] = [at, x, top];
    }
}

// Each step (etch.js stepEtch): bodies, every body with pits
export function etchFizz(bodies) {
    let total = 0;
    bodies.forEach(b => {
        const pits = b.customMeta && b.customMeta.pits;
        if (pits) for (let i = 0; i < pits.length; i++) total += pits[i].rate;
    });
    // The hiss: as loud as the rate in all, by its square root (a faint sizzle is still heard, a pour doesn't deafen)
    setEtchHiss(total > HISS_LEAST ? Math.sqrt(Math.min(1, total / HISS_FULL)) : 0);
    const low = lowGraphics();
    if (pops.length > 0) popDue(low);
    if (total <= PIT_LEAST) return;
    const up = upward();
    if (!up || !up.vertical) return; // (no gravity, or sideways: bubbles don't rise)
    const share = low ? LOW_SHARE : 1;
    let left = BUBBLES_AT_ONCE;
    let looked = false;
    bodies.forEach(b => {
        const pits = b.customMeta && b.customMeta.pits;
        if (!pits || left <= 0) return;
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        for (let i = 0; i < pits.length && left > 0; i++) {
            const pit = pits[i];
            if (pit.rate < PIT_LEAST) continue;
            if (state.particles.length >= PARTICLES_MOST) return;
            // Its way out, in the world: not a pit on the underside of something
            const nx = pit.nx * cos - pit.ny * sin;
            const ny = pit.nx * sin + pit.ny * cos;
            if (ny * -up.up < DOWN) continue;
            let n = Math.min(BUBBLES_PER_PIT, Math.floor(pit.rate * BUBBLES_PER_AREA * share + Math.random()), left);
            if (n <= 0) continue;
            if (!looked) {
                lookForAcid();
                looked = true;
            }
            const at = toWorld(b, pit);
            for (; n > 0; n--, left--) {
                const spread = (Math.random() - 0.5) * 2 * Math.min(4, 1 + pit.area / 20);
                const x = at.x + nx * SPAWN_LIFT - ny * spread;
                const y = at.y + ny * SPAWN_LIFT + nx * spread;
                bubble(x, y, surfaceAbove(x, y), low);
            }
        }
    });
}
