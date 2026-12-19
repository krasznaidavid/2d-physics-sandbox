// Gas (docs/fire-and-materials.md, stages 4 and 5): steam, smoke, fumes and hydrogen, as a field rather than
// bodies. The world is cut into a grid of CELL px cells, fixed to it, with an amount of each kind of gas in each
// cell (1 is a thick cell of it). Each tick (every second physics step, with the materials step) the gas
//   - is pushed out of cells a solid body covers (up first: smoke from a buried fire seeps up through the pile),
//   - rises against gravity (hydrogen fast, fumes slowly) into the cell above unless a solid body is there,
//   - spreads to the cells beside it, faster along a ceiling, so it fills a cup from the top down and drifts out
//     from under an edge, and thins out (each kind fades by its half-life; out of the top of the world it is gone).
// In zero gravity it only spreads. Steam next to a cold solid (a ceiling) condenses there, and every DROP_STEAM
// of it makes a drop of water: steam under a cold ceiling drips. Hydrogen that reaches fire, lava or a thing
// hotter than about 500 °C burns, the whole cloud it is part of at once: a pop (a small blast) and a flash.
// The kinds come from materials.js (steam where water boils, smoke from what burns), fluids.js and acid.js
// (fumes and hydrogen from what acid eats). With no gas anywhere a tick costs nothing. Drawn by render/gas.js.
// Randomness that moves things (where a drop forms) comes from physicsRandom, so the fire lab repeats.
import { Composite, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import {
    GAS_CAP as CAP, GAS_FULL as FULL, GAS_HALF_LIFE as HALF_LIFE, GAS_INDEX as KIND, GAS_KINDS, GAS_RISE as RISE, GAS_SPREAD as SPREAD,
    SMOKES as KIND_SMOKES
} from '../matter/tables.js';
import { FLAG, has } from '../matter/registry.js';
import { BUDGETS } from '../matter/products.js';
import { WORLD } from '../core/view.js';
import { createDrop } from './drops/index.js';
import { DT, upward } from './heat.js';
import { physicsRandom } from './random.js';
import { countDrops } from './drops/index.js';

export const CELL = 12; // px
export const GW = Math.ceil(WORLD.w / CELL);
export const GH = Math.ceil(WORLD.h / CELL);
const N = GW * GH;
// The kinds (steam, smoke, soot: black smoke from rubber, fumes, hydrogen) and their numbers are in js/matter/gases.js:
// GAS_KINDS in the order of the field's layers, KIND a kind's layer
export { GAS_KINDS };
const K = GAS_KINDS.length;
const STEAM = KIND.steam;
const SMOKE = KIND.smoke;
const SOOT = KIND.soot;
const HYDROGEN = KIND.hydrogen;
const TICK = 2; // physics steps a gas tick (with the materials step)

// By kind (js/matter/gases.js): RISE cells a second it rises (a share of each cell's gas moves up each tick), the less
// the more of it the cell above already holds, none into a cell FULL of it; SPREAD the share that evens out with each
// neighbour a tick; HALF_LIFE seconds in the open: steam, smoke and fumes thin out as they rise...
const ROOFED_SMOKE = 30; // ...but smoke gathered under a ceiling (one or two cells under it) clears slowly...
const STILL_SMOKE = 12; // ...and with no gravity, where hot air doesn't rise, it lingers
const PLUME_RISE = 2; // in a fire's flames gas rises this many times as fast
// (CAP: the most of each in the world at once)
const UNDER_ROOF = 0.08; // more sideways spread for gas under a ceiling: it runs along it like an upturned puddle
const EMPTY = 0.001; // less than this in a cell is none
const RISES = RISE.map(r => Math.min(0.9, r * DT));
const KEEPS = HALF_LIFE.map(h => Math.pow(0.5, DT / h));
const KEEP_ROOFED = Math.pow(0.5, DT / ROOFED_SMOKE);
const KEEP_STILL = Math.pow(0.5, DT / STILL_SMOKE);

// Steam on cold things
const COLD = 0.05; // a solid cooler than this (about 50 °C) makes steam beside it condense
const CONDENSES = 0.15; // share of the steam next to a cold ceiling that condenses a tick (beside a cold wall, half)
export const DROP_STEAM = 6; // steam that makes one drop of water: no more than a drop boiling off gives (materials.js)
const DRIP_R = 3.6; // px
const DRIPS_AT_ONCE = 3; // drops made a tick at most
const DRIP_CAP = BUDGETS.dew; // drops made from steam in the world at once, at most
const DEW_KEEPS = 0.995; // condensed steam not yet a drop dries off slowly

// Hydrogen burning
const LIGHTS_AT = 0.5; // heat (500 °C) of a thing that lights hydrogen touching it
const H_LIGHTS = 0.03; // hydrogen in a cell that catches from a flame next to it...
const H_BURNS = 0.005; // ...and the cloud burns through every cell joined to it with at least this much
const H_POP = 3; // a cloud with this much goes off with a pop; less just flashes
const H_WATER = 0.4; // steam left by each unit burnt (hydrogen burns into water)

// Smoke from what burns: by material, how much (a 40x40 block of wood burning in the open gives about 5 a
// second) and which: black from rubber, grey from wood, little from coal and less from charcoal. Wet wood gives
// steam with it: white smoke.
const SMOKE_PER_AREA = 5 / 1600; // a second, per px² burning (fireSize: area x how strongly)
const SMOKES = { ...KIND_SMOKES, other: { kind: SMOKE, rate: 0.5 } }; // (each kind's: js/matter, its smokes)
const WET_SMOKES = 0.05; // wetter than this, wood smokes white
const PUFF = 0.04; // a burning thing lets its smoke out this much at a time, into one cell along its top in turn
let owed = new WeakMap(); // burning body -> smoke not yet let out
const WHITE = 1.4; // steam a wet thing gives, by its smoke rate
const FLAME_K = 0.9; // a fire's flames reach 0.9 x the square root of its area (render/fire.js FLAME_K): hydrogen there lights

// ---- The field -------------------------------------------------------------------------------------------
const g = new Float32Array(K * N); // by kind, then cell (row by row)
const tmp = new Float32Array(N);
const dew = new Float32Array(N);
const flags = new Uint8Array(N); // what is in each cell, worked out each tick for the cells near the gas
const SOLID = 1;
const WARM = 2; // a solid there is warmer than COLD
const HOT = 4; // fire, its flames, lava, or a thing hotter than LIGHTS_AT
const total = new Float64Array(K);
let bx0 = GW, by0 = GH, bx1 = -1, by1 = -1; // the cells with gas: an empty box when bx1 < bx0
let pop = null; // (point, power, radius) => void: a blast (set by initGas: toys/bomb.js)
const flashes = []; // hydrogen burning, for render/gas.js to draw
let dripsNow = 0; // drops made from steam in the world (counted each tick)
export const gasStats = { ms: 0, msTotal: 0, ticks: 0, drips: 0, pops: 0, flashes: 0, burnt: 0 };

// blast: toys/bomb.js's (passed in by main.js, so this module and the bomb don't import each other)
export function initGas(blast) {
    pop = blast;
}

function grow(cx, cy) {
    if (cx < bx0) bx0 = cx;
    if (cx > bx1) bx1 = cx;
    if (cy < by0) by0 = cy;
    if (cy > by1) by1 = cy;
}

// amount of a kind ('steam', 'smoke', 'soot', 'fumes', 'hydrogen') let out at (x, y)
export function emitGas(kind, x, y, amount) {
    const k = KIND[kind];
    if (!(amount > 0) || k === undefined) return;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    if (cx < 0 || cy < 0 || cx >= GW || cy >= GH) return;
    const room = CAP[k] - total[k];
    if (room <= 0) return;
    const a = Math.min(amount, room);
    g[k * N + cy * GW + cx] += a;
    total[k] += a;
    grow(cx, cy);
}

// Smoke from everything burning (materials.js, each tick): at the top of each thing (against gravity), across it.
// up: heat.js upward()
export function smokeFrom(burning, up) {
    for (const b of burning) {
        const meta = b.customMeta;
        if (!meta || meta.consumed || !(meta.fireSize > 0)) continue;
        const look = SMOKES[meta.material] || SMOKES[meta.fluidKind] || SMOKES.other;
        const amount = (owed.get(b) || 0) + SMOKE_PER_AREA * look.rate * meta.fireSize * DT;
        if (amount < PUFF) {
            owed.set(b, amount);
            continue;
        }
        owed.set(b, 0);
        const bb = b.bounds;
        const y = !up ? b.position.y : up.up < 0 ? bb.min.y - 2 : bb.max.y + 2;
        // Along its top, a cell at a time
        const x0 = Math.floor(bb.min.x / CELL);
        const cells = Math.floor(bb.max.x / CELL) - x0 + 1;
        const x = (x0 + ((state.stepCounter / TICK + b.id) % cells) + 0.5) * CELL;
        if (meta.wet > WET_SMOKES && look.kind !== SOOT) {
            emitGas('steam', x, y, amount * WHITE);
            emitGas('smoke', x, y, amount * 0.3);
        } else emitGas(GAS_KINDS[look.kind], x, y, amount);
    }
}

// ---- Each tick -------------------------------------------------------------------------------------------
// Wind (toys/fans.js): in the cone from (x, y) along (dx, dy), reach px long, a share of each cell's gas moves one
// cell downwind (to the nearest of its eight neighbours that way), less the further out. Moves are worked out from
// the gas as it is, then made, so nothing goes more than a cell a call.
const blown = [];
export function blowGas(x, y, dx, dy, reach, strength) {
    if (bx1 < bx0) return;
    const sx = Math.abs(dx) > 0.38 ? Math.sign(dx) : 0;
    const sy = Math.abs(dy) > 0.38 ? Math.sign(dy) : 0;
    if (!sx && !sy) return;
    const share = Math.min(0.5, 0.35 * strength);
    const ex = x + dx * reach;
    const ey = y + dy * reach;
    const pad = 20 + reach * 0.3;
    const cx0 = Math.max(bx0, Math.floor((Math.min(x, ex) - pad) / CELL));
    const cx1 = Math.min(bx1, Math.floor((Math.max(x, ex) + pad) / CELL));
    const cy0 = Math.max(by0, Math.floor((Math.min(y, ey) - pad) / CELL));
    const cy1 = Math.min(by1, Math.floor((Math.max(y, ey) + pad) / CELL));
    blown.length = 0;
    for (let cy = cy0; cy <= cy1; cy++) {
        const ty = cy + sy;
        if (ty < 0 || ty >= GH) continue;
        for (let cx = cx0; cx <= cx1; cx++) {
            const tx = cx + sx;
            if (tx < 0 || tx >= GW) continue;
            const rx = (cx + 0.5) * CELL - x;
            const ry = (cy + 0.5) * CELL - y;
            const along = rx * dx + ry * dy;
            if (along < 0 || along > reach || Math.abs(rx * dy - ry * dx) > 20 + along * 0.3) continue;
            const i = cy * GW + cx;
            const j = ty * GW + tx;
            const k0 = share * (1 - along / reach);
            for (let k = 0; k < K; k++) {
                const v = g[k * N + i];
                if (v > EMPTY) blown.push(k * N + i, k * N + j, v * k0);
            }
            if (tx < bx0) bx0 = tx;
            if (tx > bx1) bx1 = tx;
            if (ty < by0) by0 = ty;
            if (ty > by1) by1 = ty;
        }
    }
    for (let n = 0; n < blown.length; n += 3) {
        g[blown[n]] -= blown[n + 2];
        g[blown[n + 1]] += blown[n + 2];
    }
}

export function stepGas() {
    if (state.stepCounter % TICK !== 0 || !state.gravityEnabled || bx1 < bx0) return;
    const t0 = performance.now();
    // The cells near the gas: it moves at most a cell a pass, three passes a tick
    const x0 = Math.max(0, bx0 - 3);
    const y0 = Math.max(0, by0 - 3);
    const x1 = Math.min(GW - 1, bx1 + 3);
    const y1 = Math.min(GH - 1, by1 + 3);
    const up = upward();
    const dir = up ? (up.vertical ? up.up : 0) : 0; // (gravity is only ever down, up or none)
    lay(x0, y0, x1, y1, up);
    for (let k = 0; k < K; k++) {
        if (total[k] <= 0) continue;
        evict(k, x0, y0, x1, y1, dir);
        if (dir) rise(k, x0, y0, x1, y1, dir);
        spread(k, x0, y0, x1, y1, dir);
    }
    if (total[STEAM] > 0) condense(x0, y0, x1, y1, dir);
    fade(x0, y0, x1, y1, dir);
    if (total[HYDROGEN] > 0) lightHydrogen(x0, y0, x1, y1);
    const ms = performance.now() - t0;
    gasStats.ms = ms;
    gasStats.msTotal += ms;
    gasStats.ticks++;
}

// What covers each cell near the gas: solid bodies (by the cell's middle), how warm they are, and where fire,
// its flames and lava are. Drops and grains are not solid to gas (lava drops are hot).
function lay(x0, y0, x1, y1, up) {
    for (let y = y0; y <= y1; y++) flags.fill(0, y * GW + x0, y * GW + x1 + 1);
    const px0 = x0 * CELL, px1 = (x1 + 1) * CELL, py0 = y0 * CELL, py1 = (y1 + 1) * CELL;
    const all = Composite.allBodies(world);
    dripsNow = countDrops(meta => meta.dewDrop);
    for (let n = 0; n < all.length; n++) {
        const b = all[n];
        const meta = b.customMeta;
        const bb = b.bounds;
        if (bb.max.x < px0 || bb.min.x > px1 || bb.max.y < py0 || bb.min.y > py1 || b.isSensor) continue;
        if (meta && (meta.consumed || meta.isFluid)) {
            if (has(meta.fluidKind, FLAG.lightsHydrogen) && !meta.consumed) {
                // Lava, and the air just over it (about 1,000 °C)
                const cx = Math.floor(b.position.x / CELL);
                const cy = Math.floor(b.position.y / CELL);
                const d = up && up.vertical ? up.up : 0;
                for (let s = 0; s <= (d ? 2 : 0); s++) mark(cx, cy + s * d, HOT, x0, y0, x1, y1);
            }
            continue;
        }
        const heat = (meta && meta.heat) || 0;
        const burning = !!(meta && meta.burning);
        const bits = SOLID | (heat >= COLD || burning ? WARM : 0) | (heat >= LIGHTS_AT || burning ? HOT : 0);
        if (b.circleRadius) layCircle(b.position.x, b.position.y, b.circleRadius, bits, x0, y0, x1, y1);
        else {
            const parts = b.parts;
            for (let p = parts.length > 1 ? 1 : 0; p < parts.length; p++) layPolygon(parts[p], bits, x0, y0, x1, y1);
        }
        if (burning) layFlames(b, up, x0, y0, x1, y1);
    }
}

function mark(cx, cy, bits, x0, y0, x1, y1) {
    if (cx < x0 || cx > x1 || cy < y0 || cy > y1) return;
    flags[cy * GW + cx] |= bits;
}

// The cells whose middles a convex part covers, a row at a time
function layPolygon(part, bits, x0, y0, x1, y1) {
    const vs = part.vertices;
    const bb = part.bounds;
    const r0 = Math.max(y0, Math.ceil(bb.min.y / CELL - 0.5));
    const r1 = Math.min(y1, Math.floor(bb.max.y / CELL - 0.5));
    for (let cy = r0; cy <= r1; cy++) {
        const yc = (cy + 0.5) * CELL;
        let xl = Infinity, xr = -Infinity;
        for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
            const a = vs[j], c = vs[i];
            if ((a.y <= yc && c.y > yc) || (c.y <= yc && a.y > yc)) {
                const x = a.x + ((yc - a.y) * (c.x - a.x)) / (c.y - a.y);
                if (x < xl) xl = x;
                if (x > xr) xr = x;
            }
        }
        if (xr < xl) continue;
        const c0 = Math.max(x0, Math.ceil(xl / CELL - 0.5));
        const c1 = Math.min(x1, Math.floor(xr / CELL - 0.5));
        for (let cx = c0, i = cy * GW + c0; cx <= c1; cx++, i++) flags[i] |= bits;
    }
}

function layCircle(x, y, r, bits, x0, y0, x1, y1) {
    const r0 = Math.max(y0, Math.ceil((y - r) / CELL - 0.5));
    const r1 = Math.min(y1, Math.floor((y + r) / CELL - 0.5));
    for (let cy = r0; cy <= r1; cy++) {
        const dy = (cy + 0.5) * CELL - y;
        const half = Math.sqrt(Math.max(0, r * r - dy * dy));
        const c0 = Math.max(x0, Math.ceil((x - half) / CELL - 0.5));
        const c1 = Math.min(x1, Math.floor((x + half) / CELL - 0.5));
        for (let cx = c0, i = cy * GW + c0; cx <= c1; cx++, i++) flags[i] |= bits;
    }
}

// A burning thing's flames: the cells above it (against gravity) as high as its flames reach; in zero gravity a
// ring around it
function layFlames(b, up, x0, y0, x1, y1) {
    const bb = b.bounds;
    const c0 = Math.floor(bb.min.x / CELL), c1 = Math.floor(bb.max.x / CELL);
    const r0 = Math.floor(bb.min.y / CELL), r1 = Math.floor(bb.max.y / CELL);
    if (!up || !up.vertical) {
        for (let cx = c0 - 1; cx <= c1 + 1; cx++) {
            mark(cx, r0 - 1, HOT, x0, y0, x1, y1);
            mark(cx, r1 + 1, HOT, x0, y0, x1, y1);
        }
        for (let cy = r0; cy <= r1; cy++) {
            mark(c0 - 1, cy, HOT, x0, y0, x1, y1);
            mark(c1 + 1, cy, HOT, x0, y0, x1, y1);
        }
        return;
    }
    const tall = Math.min(6, 1 + Math.round((FLAME_K * Math.sqrt(b.area * Math.max(0.3, b.customMeta.fireStrength || 0))) / CELL));
    const from = up.up < 0 ? r0 : r1;
    for (let s = 1; s <= tall; s++) {
        for (let cx = c0; cx <= c1; cx++) mark(cx, from + s * up.up, HOT, x0, y0, x1, y1);
    }
}

// Gas in a cell a solid covers goes to the open cell above, else to the open sides, else below; with no open
// cell round it, up into the solid above (it seeps up through a pile). With no gravity, to every open neighbour.
function evict(k, x0, y0, x1, y1, dir) {
    const o = k * N;
    for (let y = y0; y <= y1; y++) {
        for (let x = x0, i = y * GW + x0; x <= x1; x++, i++) {
            if (!(flags[i] & SOLID)) continue;
            const a = g[o + i];
            if (a <= 0) continue;
            const l = x > x0 && !(flags[i - 1] & SOLID) ? i - 1 : -1;
            const r = x < x1 && !(flags[i + 1] & SOLID) ? i + 1 : -1;
            const t = y > y0 && !(flags[i - GW] & SOLID) ? i - GW : -1;
            const d = y < y1 && !(flags[i + GW] & SOLID) ? i + GW : -1;
            let to0 = -1, to1 = -1;
            if (dir) {
                const above = dir < 0 ? t : d;
                const below = dir < 0 ? d : t;
                if (above >= 0) to0 = above;
                else if (l >= 0 || r >= 0) {
                    to0 = l;
                    to1 = r;
                } else if (below >= 0) to0 = below;
                else {
                    const ya = y + dir;
                    if (ya < y0 || ya > y1) continue;
                    to0 = i + dir * GW; // (seeps up)
                }
                g[o + i] = 0;
                if (to0 >= 0 && to1 >= 0) {
                    g[o + to0] += a / 2;
                    g[o + to1] += a / 2;
                } else g[o + (to0 >= 0 ? to0 : to1)] += a;
                continue;
            }
            const n = (l >= 0) + (r >= 0) + (t >= 0) + (d >= 0);
            if (n === 0) continue;
            g[o + i] = 0;
            const each = a / n;
            if (l >= 0) g[o + l] += each;
            if (r >= 0) g[o + r] += each;
            if (t >= 0) g[o + t] += each;
            if (d >= 0) g[o + d] += each;
        }
    }
}

// A share of each open cell's gas moves into the cell above, if that is open and not full; from the top row, out of
// the world. Twice as fast in a fire's flames. The rows are taken from the top down, so gas moves one cell a tick
// at most.
function rise(k, x0, y0, x1, y1, dir) {
    const o = k * N;
    const f = RISES[k];
    const full = FULL[k];
    const edge = dir < 0 ? 0 : GH - 1;
    for (let s = 0; s <= y1 - y0; s++) {
        const y = dir < 0 ? y0 + s : y1 - s;
        for (let x = x0, i = y * GW + x0; x <= x1; x++, i++) {
            const a = g[o + i];
            if (a <= 0 || flags[i] & SOLID) continue;
            const m = flags[i] & HOT ? a * Math.min(0.9, f * PLUME_RISE) : a * f;
            if (y === edge) {
                g[o + i] = a - m; // (gone into the sky)
                continue;
            }
            const j = i + dir * GW;
            if (flags[j] & SOLID) continue;
            const room = 1 - g[o + j] / full;
            if (room <= 0) continue;
            g[o + i] = a - m * room;
            g[o + j] += m * room;
        }
    }
}

// Each pair of open cells side by side evens out a share of their difference; along a ceiling faster
function spread(k, x0, y0, x1, y1, dir) {
    const o = k * N;
    const d = SPREAD[k];
    for (let y = y0; y <= y1; y++) tmp.set(g.subarray(o + y * GW + x0, o + y * GW + x1 + 1), y * GW + x0);
    const roofStep = dir * GW;
    for (let y = y0; y <= y1; y++) {
        const roofRow = dir ? y + dir >= y0 && y + dir <= y1 : false;
        for (let x = x0, i = y * GW + x0; x <= x1; x++, i++) {
            if (flags[i] & SOLID) continue;
            const a = tmp[i];
            if (x < x1 && !(flags[i + 1] & SOLID)) {
                const b = tmp[i + 1];
                if (a > 0 || b > 0) {
                    const roofed = roofRow && (flags[i + roofStep] & SOLID || flags[i + 1 + roofStep] & SOLID);
                    const flux = (roofed ? d + UNDER_ROOF : d) * (a - b);
                    g[o + i] -= flux;
                    g[o + i + 1] += flux;
                }
            }
            if (y < y1 && !(flags[i + GW] & SOLID)) {
                const b = tmp[i + GW];
                if (a > 0 || b > 0) {
                    const flux = d * (a - b);
                    g[o + i] -= flux;
                    g[o + i + GW] += flux;
                }
            }
        }
    }
}

// Steam beside a cold solid condenses on it; each DROP_STEAM of it makes a drop of water there. Under a ceiling
// (the solid above) all of CONDENSES a tick, beside a wall half; with no gravity, half on any side.
function condense(x0, y0, x1, y1, dir) {
    const fresh = [];
    const cold = i => (flags[i] & (SOLID | WARM)) === SOLID;
    for (let y = y0; y <= y1; y++) {
        for (let x = x0, i = y * GW + x0; x <= x1; x++, i++) {
            const a = g[i];
            if (a <= 0 || flags[i] & SOLID) {
                if (dew[i] > 0) dew[i] *= DEW_KEEPS;
                continue;
            }
            let w = 0;
            if (x > x0 && cold(i - 1)) w += 0.5;
            if (x < x1 && cold(i + 1)) w += 0.5;
            if (dir) {
                const ya = y + dir;
                if (ya >= y0 && ya <= y1 && cold(i + dir * GW)) w += 1;
            } else {
                if (y > y0 && cold(i - GW)) w += 0.5;
                if (y < y1 && cold(i + GW)) w += 0.5;
            }
            if (w === 0) {
                if (dew[i] > 0) dew[i] *= DEW_KEEPS;
                continue;
            }
            const c = a * Math.min(1, CONDENSES * w);
            g[i] = a - c;
            dew[i] += c;
            if (dew[i] < DROP_STEAM) continue;
            if (fresh.length >= DRIPS_AT_ONCE || dripsNow + fresh.length >= DRIP_CAP) {
                dew[i] = DROP_STEAM; // (it waits for room)
                continue;
            }
            dew[i] -= DROP_STEAM;
            const px = (x + 0.5 + (physicsRandom() - 0.5) * 0.5) * CELL;
            const py = (y + 0.5 - dir * 0.15) * CELL;
            const drop = createDrop(px, py, 'water', DRIP_R);
            Object.assign(drop.customMeta, { derived: true, wasConsumed: true, dewDrop: true });
            fresh.push(drop);
        }
    }
    if (fresh.length > 0) {
        worldAdd(fresh);
        gasStats.drips += fresh.length;
        dripsNow += fresh.length;
    }
}

// Each kind fades by its half-life (smoke under a ceiling, or with no gravity, slower); a cell with next to none
// has none. Then the box around what is left, and the totals.
function fade(x0, y0, x1, y1, dir) {
    let nx0 = GW, ny0 = GH, nx1 = -1, ny1 = -1;
    for (let k = 0; k < K; k++) {
        if (total[k] <= 0) continue;
        const o = k * N;
        const smoke = k === SMOKE || k === SOOT;
        const open = smoke && !dir ? KEEP_STILL : KEEPS[k];
        let sum = 0;
        for (let y = y0; y <= y1; y++) {
            let any = false;
            const r1 = smoke && dir && y + dir >= y0 && y + dir <= y1 ? (y + dir) * GW : -1;
            const r2 = smoke && dir && y + 2 * dir >= y0 && y + 2 * dir <= y1 ? (y + 2 * dir) * GW : -1;
            for (let x = x0, i = o + y * GW + x0; x <= x1; x++, i++) {
                if (g[i] === 0) continue;
                const roofed = (r1 >= 0 && flags[r1 + x] & SOLID) || (r2 >= 0 && flags[r2 + x] & SOLID);
                const a = g[i] * (roofed ? KEEP_ROOFED : open);
                if (a < EMPTY) {
                    g[i] = 0;
                    continue;
                }
                g[i] = a;
                sum += a;
                any = true;
                if (x < nx0) nx0 = x;
                if (x > nx1) nx1 = x;
            }
            if (any) {
                if (y < ny0) ny0 = y;
                if (y > ny1) ny1 = y;
            }
        }
        total[k] = sum;
    }
    bx0 = nx0;
    by0 = ny0;
    bx1 = nx1;
    by1 = ny1;
}

// Hydrogen next to fire, its flames, lava or a hot thing burns: the whole cloud joined to it at once
function lightHydrogen(x0, y0, x1, y1) {
    const o = HYDROGEN * N;
    if (bx1 < bx0) return;
    for (let y = by0; y <= by1; y++) {
        for (let x = bx0, i = y * GW + bx0; x <= bx1; x++, i++) {
            if (g[o + i] < H_LIGHTS) continue;
            const hot = flags[i] & HOT || (x > x0 && flags[i - 1] & HOT) || (x < x1 && flags[i + 1] & HOT)
                || (y > y0 && flags[i - GW] & HOT) || (y < y1 && flags[i + GW] & HOT);
            if (hot) burnCloud(i);
        }
    }
}

const stack = [];
const cloud = [];
function burnCloud(start) {
    const o = HYDROGEN * N;
    let sum = 0, sx = 0, sy = 0;
    stack.length = 0;
    cloud.length = 0;
    stack.push(start);
    const seen = g[o + start];
    g[o + start] = -seen; // (taken: negative until burnt)
    while (stack.length > 0) {
        const i = stack.pop();
        const a = -g[o + i];
        g[o + i] = 0;
        cloud.push(i, a);
        const x = i % GW;
        const y = (i - x) / GW;
        sum += a;
        sx += (x + 0.5) * CELL * a;
        sy += (y + 0.5) * CELL * a;
        const next = j => {
            if (g[o + j] >= H_BURNS) {
                g[o + j] = -g[o + j];
                stack.push(j);
            }
        };
        if (x > 0) next(i - 1);
        if (x < GW - 1) next(i + 1);
        if (y > 0) next(i - GW);
        if (y < GH - 1) next(i + GW);
    }
    total[HYDROGEN] = Math.max(0, total[HYDROGEN] - sum);
    // It burns into water: a little steam where it was
    for (let n = 0; n < cloud.length; n += 2) {
        const i = cloud[n];
        const x = i % GW;
        const y = (i - x) / GW;
        emitGas('steam', (x + 0.5) * CELL, (y + 0.5) * CELL, cloud[n + 1] * H_WATER);
    }
    const at = { x: sx / sum, y: sy / sum };
    const cells = cloud.length / 2;
    const big = sum >= H_POP;
    flashes.push({ x: at.x, y: at.y, r: CELL * (1.2 + Math.sqrt(cells) * 0.8), big });
    if (flashes.length > 20) flashes.shift();
    gasStats.flashes++;
    gasStats.burnt += sum;
    if (big && pop) {
        gasStats.pops++;
        const root = Math.sqrt(sum);
        pop(at, 40 + 10 * root, Math.min(1.4, 0.15 + 0.06 * root), { heat: 0.7 });
    }
}

// ---- Drawing, measuring, Rewind and Retry ------------------------------------------------------------------
// What render/gas.js draws: the field, the box of cells with gas (null for none) and the flashes since it last looked
export function gasView() {
    return { g, N, box: bx1 < bx0 ? null : [bx0, by0, bx1, by1], flashes };
}

export function gasTotals() {
    const out = {};
    for (let k = 0; k < K; k++) if (total[k] > 0) out[GAS_KINDS[k]] = total[k];
    return out;
}

// No gas anywhere (a level's Retry, a cleared canvas, a scene loaded)
export function clearGas() {
    g.fill(0);
    dew.fill(0);
    total.fill(0);
    bx0 = GW;
    by0 = GH;
    bx1 = by1 = -1;
    flashes.length = 0;
    dripsNow = 0;
    owed = new WeakMap();
    sinceKept = KEEP_EVERY;
}

// Rewind: the gas is kept every KEEP_EVERY snapshots (the cells with any, sparse), null when there is none;
// undefined in between, where the last one kept stands for it
const KEEP_EVERY = 8;
let sinceKept = KEEP_EVERY;

export function gasSnapshot() {
    if (bx1 < bx0) {
        sinceKept = KEEP_EVERY;
        return null;
    }
    if (++sinceKept < KEEP_EVERY) return undefined;
    sinceKept = 0;
    const cells = [];
    for (let y = by0; y <= by1; y++) {
        for (let x = bx0, i = y * GW + bx0; x <= bx1; x++, i++) {
            for (let k = 0; k < K; k++) {
                if (g[k * N + i] > 0) {
                    cells.push(i);
                    break;
                }
            }
        }
    }
    const idx = new Uint16Array(cells);
    const amounts = new Float32Array(cells.length * K);
    for (let n = 0; n < cells.length; n++) for (let k = 0; k < K; k++) amounts[n * K + k] = g[k * N + cells[n]];
    return { idx, amounts, box: [bx0, by0, bx1, by1] };
}

// The gas as it was at snapshot `at` of history (the last one kept at or before it): none from the future stays
export function restoreGas(history, at) {
    let snap = null;
    for (let s = Math.min(history.length - 1, Math.floor(at)); s >= 0; s--) {
        if (history[s].gas !== undefined) {
            snap = history[s].gas;
            break;
        }
    }
    clearGas();
    sinceKept = 0;
    if (!snap) return;
    const { idx, amounts, box } = snap;
    for (let n = 0; n < idx.length; n++) {
        for (let k = 0; k < K; k++) {
            const a = amounts[n * K + k];
            g[k * N + idx[n]] = a;
            total[k] += a;
        }
    }
    [bx0, by0, bx1, by1] = box;
}
