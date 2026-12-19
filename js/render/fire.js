// Fire drawn as one blaze rather than a flame per burning body. Every burning body is laid into a coarse grid
// over the world (a few world units a cell). Where its surface faces open air it feeds heat into the air cell
// beside it; that heat rises against gravity, wavers and cools, and each cell is coloured by how hot it is:
// dark red where it is cool or the fire is weak, orange to yellow in strong flames, white only in the hottest
// core. Flames of pieces side by side merge, and a burning mass grows taller flames the more of it burns
// together (with the square root of the burning area near it). Inside a pile, where no air reaches, the
// pieces glow as embers instead. The grid is put on the canvas as one small picture, smoothed, with a soft
// glow around it. Sparks have a pool of their own, apart from state.particles; smoke is gas (physics/gas.js, drawn
// by render/gas.js).
// This only reads the world (the burning bodies, their heat and fireStrength, and gravity): it never changes
// it, and its randomness is its own, so drawing can't shift anything the physics draws from Math.random.
import { ctx } from '../core/canvas.js';
import { Composite, world, worldVersion } from '../core/engine.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { FLAME_LOOKS } from '../matter/tables.js';
import { WORLD } from '../core/view.js';
import { BURNING, GONE, burnsInCells, eachCellState } from '../physics/grid.js';
import { burningBodies, burningDrops } from '../physics/materials.js';
import { ropeFlames } from './pulleys.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

// How each material burns in the picture: flame (how tall), ember (how much it glows inside), soot (darker,
// redder flames) and sparks
const KINDS = FLAME_LOOKS; // (each kind's flameLook: js/matter/solids.js and drops.js)
const kindOf = meta => KINDS[meta.material] || KINDS[meta.fluidKind] || KINDS.wood;

// World units a cell: as fine as 2 for a small fire, coarser for a big one, so a blaze never needs more than
// about MAX_CELLS cells (a big fire is big on the screen: its cells don't show). The finest size only while
// the fires are few and small (FINEST_CELLS).
const SIZES = [2, 3, 4, 5, 6, 7, 8];
const MAX_CELLS = 20000;
const FINEST_CELLS = 9000;
const LOW_SIZES = [6, 8, 10, 12]; // low graphics: coarser, and half as many
const LOW_MAX_CELLS = 10000;
const FLAME_K = 0.9; // flame height in world units per square root of the burning area around it
const FLAME_MIN = 6;
const FLAME_MAX = 320;
const MASS_REACH = 150; // world units: burning within this distance adds up into one fire
const SIDE_ROOM = 18; // world units of room beside a fire
const SITES = 48; // places along the flames' base kept each frame for sparks to rise from
const SPARK_MAX = 120;
const LOW_SPARK_MAX = 30;

// Colour by heat (premultiplied, 0..255 a channel): [heat, r, g, b, alpha]
const FLAME_STOPS = [
    [0, 0, 0, 0, 0], [0.1, 70, 4, 0, 0], [0.2, 120, 14, 2, 0.35], [0.38, 200, 42, 6, 0.65], [0.55, 245, 92, 14, 0.85],
    [0.72, 255, 142, 32, 0.95], [0.88, 255, 186, 62, 1], [1, 255, 214, 102, 1], [1.15, 255, 236, 168, 1],
    [1.35, 255, 250, 228, 1], [1.6, 255, 252, 240, 1]
];
const EMBER_STOPS = [
    [0, 0, 0, 0, 0], [0.15, 70, 6, 0, 0.4], [0.35, 150, 22, 3, 0.6], [0.6, 215, 60, 8, 0.75], [0.85, 250, 108, 20, 0.85],
    [1.1, 255, 160, 50, 0.9], [1.28, 255, 200, 92, 0.95]
];
const FLAME_SCALE = 170; // table steps per unit of heat
const EMBER_SCALE = 200;
const SOOT_STEPS = 4; // flame tables from clean (0) to sooty (3)

function table(stops, scale, tint) {
    const out = new Float32Array(256 * 3);
    for (let k = 0; k < 256; k++) {
        const x = k / scale;
        let s = 0;
        while (s < stops.length - 2 && stops[s + 1][0] < x) s++;
        const a = stops[s];
        const b = stops[s + 1];
        const t = Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0])));
        const alpha = (a[4] + (b[4] - a[4]) * t) * tint[3];
        for (let c = 0; c < 3; c++) out[k * 3 + c] = (a[c + 1] + (b[c + 1] - a[c + 1]) * t) * tint[c] * alpha;
    }
    return out;
}

const FLAME_TABLES = [];
for (let q = 0; q < SOOT_STEPS; q++) {
    const s = q / (SOOT_STEPS - 1);
    FLAME_TABLES.push(table(FLAME_STOPS, FLAME_SCALE, [1 - 0.12 * s, 1 - 0.42 * s, 1 - 0.7 * s, 1 - 0.2 * s]));
}
const EMBER_TABLE = table(EMBER_STOPS, EMBER_SCALE, [1, 1, 1, 1]);
const JITTER = [-1, 0, 0, 1];

// Drawing's own random numbers (xorshift)
let seed = 0x2545f491;
function rnd() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
}

// ---- The grid ------------------------------------------------------------------------------------------
let C = 0; // world units a cell
let GW = 0;
let GH = 0;
// Kept from frame to frame: heat in the air, how fast it cools as it rises, and how sooty it is
let heat, cool, soot;
// Worked out each frame: what is solid, the burning fuel (its strength), which burning body it is (who: its slot
// in the looks below, from 1) and the embers
let occ, fuel, who, ember;
let mottle, phase; // fixed per cell: how bright its embers are (0..255) and when they flicker
let sat; // the burning fuel added up (a summed-area table), for the burning mass near a point
let cap = 0; // cells the arrays have room for (they only grow; a coarser grid uses the start of them)
// By row, the cells that may hold heat (hotLo..hotHi) and fuel (fuelLo..fuelHi): the rest is skipped
let hotLo, hotHi, fuelLo, fuelHi;
// Each burning body's looks this frame, by slot: heat at the flames' base, flame height, embers, soot
let slots = 0;
let bTemp = new Float32Array(256);
let bFlame = new Float32Array(256);
let bEmber = new Float32Array(256);
let bSoot = new Float32Array(256);
const SIN = new Float32Array(256).map((_, k) => Math.sin((k / 256) * Math.PI * 2));
// A sine from the table (close enough for wavering flames)
function sinOf(a) {
    return SIN[((a * 40.743665) | 0) & 255];
}

// The cells worked on this frame: x from RX0 to RX1 - 1, y from RY0 to RY1 - 1
let RX0 = 0, RY0 = 0, RX1 = 0, RY1 = 0;
let prevBoxes = []; // last frame's boxes of cells
let glowing = false; // anything drawn last frame
let dying = 0; // frames the flames have been dying down with nothing burning
const DIE_FRAMES = 240;
const NO_BODIES = [];
let tick = 0;
let lastNow = 0;

// A grid of cells this size (world units): the arrays grow if they must, and the heat starts afresh
function allocate(cell) {
    C = cell;
    GW = Math.ceil(WORLD.w / C);
    GH = Math.ceil(WORLD.h / C);
    const n = GW * GH;
    if (n > cap) {
        cap = n;
        heat = new Float32Array(n);
        cool = new Float32Array(n);
        soot = new Float32Array(n);
        occ = new Uint8Array(n);
        fuel = new Float32Array(n);
        who = new Uint16Array(n);
        ember = new Float32Array(n);
        mottle = new Uint8Array(n);
        phase = new Uint8Array(n);
        sat = new Float32Array(n + Math.ceil(WORLD.w / SIZES[0]) + Math.ceil(WORLD.h / SIZES[0]) + 1);
    } else {
        heat.fill(0, 0, n);
        cool.fill(0, 0, n);
        soot.fill(0, 0, n);
    }
    // Embers glow in patches a few cells across, brighter and dimmer, flickering out of step
    const L = 4;
    const lw = Math.ceil(GW / L) + 2;
    const lh = Math.ceil(GH / L) + 2;
    const glowAt = new Float32Array(lw * lh);
    const whenAt = new Float32Array(lw * lh);
    for (let k = 0; k < lw * lh; k++) {
        glowAt[k] = rnd();
        whenAt[k] = rnd();
    }
    for (let y = 0; y < GH; y++) {
        const ly = (y / L) | 0;
        let ty = y / L - ly;
        ty = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < GW; x++) {
            const lx = (x / L) | 0;
            let tx = x / L - lx;
            tx = tx * tx * (3 - 2 * tx);
            const k = ly * lw + lx;
            const g = (glowAt[k] * (1 - tx) + glowAt[k + 1] * tx) * (1 - ty) + (glowAt[k + lw] * (1 - tx) + glowAt[k + lw + 1] * tx) * ty;
            const w = (whenAt[k] * (1 - tx) + whenAt[k + 1] * tx) * (1 - ty) + (whenAt[k + lw] * (1 - tx) + whenAt[k + lw + 1] * tx) * ty;
            mottle[y * GW + x] = (g * g * (0.7 + 0.3 * rnd()) * 255) | 0;
            phase[y * GW + x] = ((w * 512 + rnd() * 24) | 0) & 255;
        }
    }
    hotLo = new Int32Array(GH).fill(GW);
    hotHi = new Int32Array(GH).fill(-1);
    fuelLo = new Int32Array(GH).fill(GW);
    fuelHi = new Int32Array(GH).fill(-1);
    prevBoxes = [];
    glowing = false;
}

// A slot for one more burning body's looks this frame
function newSlot() {
    if (slots + 1 >= bTemp.length) {
        const grow = (a, T) => {
            const b = new T(a.length * 2);
            b.set(a);
            return b;
        };
        bTemp = grow(bTemp, Float32Array);
        bFlame = grow(bFlame, Float32Array);
        bEmber = grow(bEmber, Float32Array);
        bSoot = grow(bSoot, Float32Array);
    }
    return ++slots;
}

// ---- Laying bodies into the grid --------------------------------------------------------------------------
// What the body being laid in writes into each cell it covers (mode 0: only that it is solid)
let mode = 0;
let vFuel = 0, vSlot = 0;
const xs = new Float64Array(256);
const ys = new Float64Array(256);

function mark(i) {
    occ[i] = 1;
    if (mode === 1 && vFuel > fuel[i]) {
        fuel[i] = vFuel;
        who[i] = vSlot;
    }
}

// The cells of one row whose centres lie between xa and xb (at least one: thin things still show)
function span(row, xa, xb) {
    let c0 = Math.ceil(xa / C - 0.5);
    let c1 = Math.floor(xb / C - 0.5);
    if (c0 > c1) c0 = c1 = Math.floor((xa + xb) / (2 * C));
    if (c0 < RX0) c0 = RX0;
    if (c1 >= RX1) c1 = RX1 - 1;
    if (c0 > c1) return;
    if (mode === 1) {
        if (c0 < fuelLo[row]) fuelLo[row] = c0;
        if (c1 > fuelHi[row]) fuelHi[row] = c1;
    }
    const base = row * GW;
    for (let c = c0; c <= c1; c++) mark(base + c);
}

// A convex outline (n corners in xs, ys), row by row
function fillOutline(n) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let k = 0; k < n; k++) {
        if (xs[k] < minX) minX = xs[k];
        if (xs[k] > maxX) maxX = xs[k];
        if (ys[k] < minY) minY = ys[k];
        if (ys[k] > maxY) maxY = ys[k];
    }
    let r0 = Math.ceil(minY / C - 0.5);
    let r1 = Math.floor(maxY / C - 0.5);
    if (r0 > r1) {
        // Thinner than a cell: the row through its middle
        const r = Math.floor((minY + maxY) / (2 * C));
        if (r >= RY0 && r < RY1) span(r, minX, maxX);
        return;
    }
    if (r0 < RY0) r0 = RY0;
    if (r1 >= RY1) r1 = RY1 - 1;
    for (let r = r0; r <= r1; r++) {
        const cy = (r + 0.5) * C;
        let lo = Infinity, hi = -Infinity;
        for (let k = 0, j = n - 1; k < n; j = k++) {
            const ay = ys[j];
            const by = ys[k];
            if ((ay <= cy) !== (by <= cy)) {
                const x = xs[j] + ((cy - ay) / (by - ay)) * (xs[k] - xs[j]);
                if (x < lo) lo = x;
                if (x > hi) hi = x;
            }
        }
        if (lo <= hi) span(r, lo, hi);
    }
}

function fillCircle(cx, cy, rad) {
    let r0 = Math.ceil((cy - rad) / C - 0.5);
    let r1 = Math.floor((cy + rad) / C - 0.5);
    if (r0 > r1) {
        const r = Math.floor(cy / C);
        if (r >= RY0 && r < RY1) span(r, cx - rad, cx + rad);
        return;
    }
    if (r0 < RY0) r0 = RY0;
    if (r1 >= RY1) r1 = RY1 - 1;
    for (let r = r0; r <= r1; r++) {
        const dy = (r + 0.5) * C - cy;
        const half = Math.sqrt(Math.max(0, rad * rad - dy * dy));
        span(r, cx - half, cx + half);
    }
}

function layBody(b) {
    const bb = b.bounds;
    if (bb.max.x < RX0 * C || bb.min.x > RX1 * C || bb.max.y < RY0 * C || bb.min.y > RY1 * C) return;
    const meta = b.customMeta;
    if (burnsInCells(b)) {
        // (its cells that burn as fire, the rest as solid: physics/grid.js)
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        const px = b.position.x;
        const py = b.position.y;
        const was = mode;
        eachCellState(b, (x, y, s, st) => {
            if (st === GONE) return;
            mode = st === BURNING ? was : 0;
            const cx = [x, x + s, x + s, x];
            const cy = [y, y, y + s, y + s];
            for (let k = 0; k < 4; k++) {
                xs[k] = px + cx[k] * cos - cy[k] * sin;
                ys[k] = py + cx[k] * sin + cy[k] * cos;
            }
            fillOutline(4);
        });
        mode = was;
        return;
    }
    if (meta && meta.rough) {
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        for (const poly of meta.rough) {
            const n = Math.min(poly.length, xs.length);
            for (let k = 0; k < n; k++) {
                xs[k] = b.position.x + poly[k].x * cos - poly[k].y * sin;
                ys[k] = b.position.y + poly[k].x * sin + poly[k].y * cos;
            }
            fillOutline(n);
        }
        return;
    }
    if (b.circleRadius && b.parts.length <= 1) {
        fillCircle(b.position.x, b.position.y, b.circleRadius);
        return;
    }
    const parts = b.parts;
    for (let p = parts.length > 1 ? 1 : 0; p < parts.length; p++) {
        const v = parts[p].vertices;
        const n = Math.min(v.length, xs.length);
        for (let k = 0; k < n; k++) {
            xs[k] = v[k].x;
            ys[k] = v[k].y;
        }
        fillOutline(n);
    }
}

// ---- One frame of fire ---------------------------------------------------------------------------------
const lit = []; // the burning bodies drawn this frame
const colMod = new Float32Array(2048); // tongues: flame height along the fire, by column
const rowSway = new Int8Array(1024); // the flames' sideways drift, by row
const site = { x: new Float32Array(SITES), y: new Float32Array(SITES), tall: new Float32Array(SITES), sparks: new Float32Array(SITES), strength: new Float32Array(SITES) };
let sites = 0;
let openSeen = 0;

function within(boxes, x, y) {
    for (const b of boxes) if (x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1) return true;
    return false;
}

// Heat that was in last frame's boxes but is outside this frame's goes
function forgetOutside(boxes) {
    for (const p of prevBoxes) {
        if (boxes.some(b => b.x0 === p.x0 && b.y0 === p.y0 && b.x1 === p.x1 && b.y1 === p.y1)) continue;
        for (let y = p.y0; y < p.y1; y++) {
            for (let x = p.x0; x < p.x1; x++) {
                if (within(boxes, x, y)) continue;
                const i = y * GW + x;
                heat[i] = 0;
                cool[i] = 0;
                soot[i] = 0;
            }
        }
    }
}

// A row's heat range after a box has worked on it: its own part, and whatever of the old range lies outside it
// (another box's, in the same rows)
function keepRange(y, lo, hi) {
    const outLo = hotLo[y] < RX0 ? hotLo[y] : GW;
    const outHi = hotHi[y] > RX1 - 1 ? hotHi[y] : -1;
    hotLo[y] = Math.min(lo, outLo);
    hotHi[y] = Math.max(hi, outHi);
}

// Heat rises one cell a step (v of a step this frame) against gravity, drifting sideways, and cools
function rise(dir, v) {
    const yFirst = dir < 0 ? RY0 : RY1 - 1;
    const yEnd = dir < 0 ? RY1 : RY0 - 1;
    const yStep = dir < 0 ? 1 : -1;
    const keep = 1 - v;
    for (let y = yFirst; y !== yEnd; y += yStep) {
        const sy = y - dir; // where the heat comes from
        const hasSource = sy >= RY0 && sy < RY1;
        // Only where there was heat in this row or the one it comes from
        let lo = hotLo[y];
        let hi = hotHi[y];
        if (hasSource && hotLo[sy] <= hotHi[sy]) {
            if (hotLo[sy] - 2 < lo) lo = hotLo[sy] - 2;
            if (hotHi[sy] + 2 > hi) hi = hotHi[sy] + 2;
        }
        if (lo < RX0) lo = RX0;
        if (hi > RX1 - 1) hi = RX1 - 1;
        let newLo = GW;
        let newHi = -1;
        const drift = rowSway[y - RY0];
        const row = y * GW;
        const srow = sy * GW;
        for (let x = lo; x <= hi; x++) {
            const i = row + x;
            if (occ[i] === 1) {
                heat[i] = 0;
                continue;
            }
            // (nothing here and nothing below to rise into it)
            const below = srow + x + drift;
            if (heat[i] === 0 && (!hasSource || (heat[below - 1] === 0 && heat[below] === 0 && heat[below + 1] === 0))) continue;
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            const r = seed >>> 0;
            let h = heat[i] * keep;
            let d = cool[i] * keep;
            let s = soot[i] * keep;
            if (hasSource) {
                let sx = x + drift + JITTER[r & 3];
                if (sx < RX0) sx = RX0;
                else if (sx >= RX1) sx = RX1 - 1;
                const j = srow + sx;
                h += heat[j] * v;
                d += cool[j] * v;
                s += soot[j] * v;
            }
            h -= d * (((r >>> 8) & 255) / 128) * v;
            if (h > 0) {
                heat[i] = h;
                cool[i] = d;
                soot[i] = s;
                if (x < newLo) newLo = x;
                newHi = x;
            } else heat[i] = 0;
        }
        keepRange(y, newLo, newHi);
    }
}

// With no gravity heat doesn't rise: it spreads evenly and dies close by, so flames burn small and round
function spread(v) {
    let aboveLo = GW;
    let aboveHi = -1;
    for (let y = RY0; y < RY1; y++) {
        const row = y * GW;
        const up = y > RY0 ? -GW : 0;
        const down = y < RY1 - 1 ? GW : 0;
        let lo = Math.min(hotLo[y], aboveLo, y < RY1 - 1 ? hotLo[y + 1] : GW) - 1;
        let hi = Math.max(hotHi[y], aboveHi, y < RY1 - 1 ? hotHi[y + 1] : -1) + 1;
        aboveLo = hotLo[y];
        aboveHi = hotHi[y];
        if (lo < RX0) lo = RX0;
        if (hi > RX1 - 1) hi = RX1 - 1;
        let newLo = GW;
        let newHi = -1;
        for (let x = lo; x <= hi; x++) {
            const i = row + x;
            if (occ[i] === 1) {
                heat[i] = 0;
                continue;
            }
            const l = x > RX0 ? i - 1 : i;
            const rr = x < RX1 - 1 ? i + 1 : i;
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            const r = seed >>> 0;
            const around = heat[l] + heat[rr] + heat[i + up] + heat[i + down];
            const d = Math.max(cool[i], cool[l], cool[rr], cool[i + up], cool[i + down]) * 0.98;
            let h = heat[i] * (1 - 0.48 * v) + around * 0.12 * v;
            h -= d * (((r >>> 8) & 255) / 128) * v;
            if (h > 0) {
                heat[i] = h;
                cool[i] = d;
                if (x < newLo) newLo = x;
                newHi = x;
            } else heat[i] = 0;
        }
        keepRange(y, newLo, newHi);
    }
}

// Feeding heat into an air cell beside the fuel
function feed(t, h, d, s) {
    if (h > heat[t]) {
        heat[t] = h;
        cool[t] = d;
    }
    soot[t] = s;
    const x = t % GW;
    const y = (t - x) / GW;
    if (x < hotLo[y]) hotLo[y] = x;
    if (x > hotHi[y]) hotHi[y] = x;
}

// at: the air cell the flames rise from; from: the fuel cell that feeds them
function keepSite(at, from, tall, strength) {
    openSeen++;
    let k = sites;
    if (sites < SITES) sites++;
    else {
        k = Math.floor(rnd() * openSeen);
        if (k >= SITES) return;
    }
    const x = at % GW;
    const y = (at - x) / GW;
    site.x[k] = (x + 0.5) * C;
    site.y[k] = (y + 0.5) * C;
    site.tall[k] = tall;
    const slot = who[from];
    site.strength[k] = strength;
    const kind = bSoot[slot] === KINDS.rubber.soot ? KINDS.rubber : bFlame[slot] < 0.5 ? KINDS.coal : KINDS.wood;
    site.sparks[k] = kind.sparks;
}

// Where the fuel meets air it feeds flames; where it doesn't it glows as embers
function feedFlames(dir, now) {
    const rw = RX1 - RX0;
    const rh = RY1 - RY0;
    const sw = rw + 1;
    // The burning fuel added up, so any point knows the burning mass around it (over the rows with fuel)
    let fy0 = rh;
    let fy1 = -1;
    for (let y = RY0; y < RY1; y++) {
        if (fuelLo[y] > fuelHi[y]) continue;
        if (y - RY0 < fy0) fy0 = y - RY0;
        fy1 = y - RY0;
    }
    if (fy1 < 0) return;
    for (let x = 0; x <= rw; x++) sat[fy0 * sw + x] = 0;
    for (let y = fy0; y <= fy1; y++) {
        let sum = 0;
        const row = (RY0 + y) * GW + RX0;
        const o = (y + 1) * sw;
        sat[o] = 0;
        for (let x = 0; x < rw; x++) {
            sum += fuel[row + x];
            sat[o + x + 1] = sat[o - sw + x + 1] + sum;
        }
    }
    const reach = Math.max(2, Math.round(MASS_REACH / C));
    const flick = (tick * 2) & 255;
    const sideways = dir === 0 ? 1 : 0.72;
    for (let y = RY0 + fy0; y <= RY0 + fy1; y++) {
        const ly = y - RY0;
        const ay = Math.max(fy0, ly - reach);
        const by = Math.min(fy1, ly + reach);
        for (let x = fuelLo[y]; x <= fuelHi[y]; x++) {
            const i = y * GW + x;
            const f = fuel[i];
            if (f === 0) continue;
            const above = dir < 0 ? (y > RY0 ? i - GW : -1) : dir > 0 ? (y < RY1 - 1 ? i + GW : -1) : -1;
            const openUp = above >= 0 && occ[above] === 0;
            const openL = x > RX0 && occ[i - 1] === 0;
            const openR = x < RX1 - 1 && occ[i + 1] === 0;
            const openN = dir === 0 && y > RY0 && occ[i - GW] === 0;
            const openS = dir === 0 && y < RY1 - 1 && occ[i + GW] === 0;
            const slot = who[i];
            const glow = bEmber[slot] * f * (0.12 + 0.00345 * mottle[i]) * (0.6 + 0.4 * SIN[(phase[i] + flick) & 255]);
            if (!(openUp || openL || openR || openN || openS)) {
                ember[i] = glow * 0.45; // buried: embers only
                continue;
            }
            ember[i] = glow * 0.8;
            // The burning mass around here sets the flames' height
            const lx = x - RX0;
            const ax = Math.max(0, lx - reach);
            const bx = Math.min(rw - 1, lx + reach);
            const mass = (sat[(by + 1) * sw + bx + 1] - sat[ay * sw + bx + 1] - sat[(by + 1) * sw + ax] + sat[ay * sw + ax]) * C * C;
            const root = Math.sqrt(mass);
            let tall = FLAME_K * root * bFlame[slot] * (0.4 + 0.6 * f) * colMod[lx] * (dir === 0 ? 0.4 : 1);
            if (tall < FLAME_MIN) tall = FLAME_MIN;
            else if (tall > FLAME_MAX) tall = FLAME_MAX;
            const h0 = bTemp[slot] + 0.18 * Math.max(0, Math.min(1, (root - 50) / 250));
            const d = (h0 * C) / tall;
            const s = bSoot[slot];
            if (openUp) {
                feed(above, h0, d, s);
                keepSite(above, i, tall, f);
            }
            if (openL) feed(i - 1, h0 * sideways, d * (dir === 0 ? 1 : 1.8), s);
            if (openR) feed(i + 1, h0 * sideways, d * (dir === 0 ? 1 : 1.8), s);
            if (openN) {
                feed(i - GW, h0, d, s);
                if (!openUp) keepSite(i - GW, i, tall, f);
            }
            if (openS) feed(i + GW, h0, d, s);
        }
    }
}

// The grid as a picture: flames over embers, added (premultiplied, on black). Every box is painted side by side
// into one picture (an atlas, ATLAS_GAP cells apart), so all of them go to the canvas in one piece.
const ATLAS_GAP = 3;
const picture = document.createElement('canvas');
const pictureCtx = picture.getContext('2d');
let atlas = null; // its pixels: grown as needed, used from the top-left corner
let atlasPixels = null;
let usedW = 0;
let usedH = 0;

// Room in the atlas for these boxes, each at its own x (box.ax), cleared to black
function layOutAtlas(boxes) {
    usedW = 0;
    usedH = 0;
    for (const box of boxes) {
        box.ax = usedW;
        usedW += box.x1 - box.x0 + ATLAS_GAP;
        usedH = Math.max(usedH, box.y1 - box.y0);
    }
    if (!atlas || atlas.width < usedW || atlas.height < usedH) {
        atlas = pictureCtx.createImageData(Math.max(usedW, atlas ? atlas.width : 0), Math.max(usedH, atlas ? atlas.height : 0));
        atlasPixels = new Uint32Array(atlas.data.buffer);
    }
    const stride = atlas.width;
    for (let y = 0; y < usedH; y++) atlasPixels.fill(0xff000000, y * stride, y * stride + usedW);
}

// The current box into the atlas at ax; returns whether anything shows
function paint(ax) {
    const pixels = atlasPixels;
    const stride = atlas.width;
    let any = false;
    for (let y = RY0; y < RY1; y++) {
        let lo = Math.min(hotLo[y], fuelLo[y]);
        let hi = Math.max(hotHi[y], fuelHi[y]);
        if (lo < RX0) lo = RX0;
        if (hi > RX1 - 1) hi = RX1 - 1;
        const row = y * GW;
        let p = (y - RY0) * stride + ax + (lo - RX0);
        for (let x = lo; x <= hi; x++, p++) {
            const i = row + x;
            const h = heat[i];
            const e = ember[i];
            let fk = h > 0.02 ? (h * FLAME_SCALE) | 0 : 0;
            let ek = e > 0.02 ? (e * EMBER_SCALE) | 0 : 0;
            if (fk === 0 && ek === 0) continue;
            any = true;
            if (fk > 255) fk = 255;
            if (ek > 255) ek = 255;
            let q = (soot[i] * (SOOT_STEPS - 1) + 0.5) | 0;
            if (q > SOOT_STEPS - 1) q = SOOT_STEPS - 1;
            const F = FLAME_TABLES[q];
            let r = F[fk * 3] + EMBER_TABLE[ek * 3];
            let g = F[fk * 3 + 1] + EMBER_TABLE[ek * 3 + 1];
            let b = F[fk * 3 + 2] + EMBER_TABLE[ek * 3 + 2];
            if (r > 255) r = 255;
            if (g > 255) g = 255;
            if (b > 255) b = 255;
            pixels[p] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
        }
    }
    return any;
}

// The atlas onto its canvas, smoothed: twice the size and softened, so its cells don't show as squares when
// stretched (low graphics: as it is). Returns the canvas and how many of its pixels make one cell.
const smooth = document.createElement('canvas');
const smoothCtx = smooth.getContext('2d');

function finishPicture(low) {
    if (picture.width < usedW) picture.width = usedW;
    if (picture.height < usedH) picture.height = usedH;
    pictureCtx.putImageData(atlas, 0, 0, 0, 0, usedW, usedH);
    if (low) return { canvas: picture, scale: 1 };
    const w = usedW * 2;
    const h = usedH * 2;
    if (smooth.width < w) smooth.width = w;
    if (smooth.height < h) smooth.height = h;
    smoothCtx.globalCompositeOperation = 'copy';
    smoothCtx.imageSmoothingEnabled = true;
    smoothCtx.filter = 'blur(1.2px)';
    smoothCtx.drawImage(picture, 0, 0, usedW, usedH, 0, 0, w, h);
    smoothCtx.filter = 'none';
    return { canvas: smooth, scale: 2 };
}

// The light a fire casts around it: a soft warm oval over the fire, reaching further the more burns (the
// square root of the burning area) and dimmer where the fire is weak
function drawLight(box, dir) {
    const root = Math.sqrt(box.area);
    const reach = Math.min(360, 26 + 0.9 * root);
    const rx = (box.maxX - box.minX) / 2 + reach;
    const ry = (box.maxY - box.minY) / 2 + reach * (dir === 0 ? 1 : 0.85);
    const cx = (box.minX + box.maxX) / 2;
    const cy = (box.minY + box.maxY) / 2 + (dir === 0 ? 0 : dir * reach * 0.3);
    const alpha = (0.13 + 0.08 * Math.min(1, root / 220)) * (0.35 + 0.65 * box.strength);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,138,40,${alpha.toFixed(3)})`);
    g.addColorStop(0.45, `rgba(255,110,30,${(alpha * 0.42).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,90,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
}

// ---- Sparks: their own pool --------------------------------------------------------------------------------
const sparks = {
    n: 0, x: new Float32Array(SPARK_MAX), y: new Float32Array(SPARK_MAX), vx: new Float32Array(SPARK_MAX),
    vy: new Float32Array(SPARK_MAX), life: new Float32Array(SPARK_MAX), end: new Float32Array(SPARK_MAX),
    hue: new Uint8Array(SPARK_MAX)
};
function spawn(dir, v, low) {
    if (sites === 0) return;
    const sparkMax = low ? LOW_SPARK_MAX : SPARK_MAX;
    sparkTries(dir, v, Math.sqrt(openSeen), sparkMax);
}

// Sparks from the flames' base, more from coal
function sparkTries(dir, v, root, sparkMax) {
    const sparkCount = Math.floor((0.05 + 0.03 * root) * v + rnd());
    for (let k = 0; k < sparkCount && sparks.n < sparkMax; k++) {
        const s = Math.floor(rnd() * sites);
        if (rnd() * 2 > site.sparks[s]) continue;
        const n = sparks.n++;
        const lift = 1 + site.tall[s] / 250;
        sparks.x[n] = site.x[s] + (rnd() - 0.5) * C * 2;
        sparks.y[n] = site.y[s];
        if (dir === 0) {
            const a = rnd() * Math.PI * 2;
            sparks.vx[n] = Math.cos(a) * (0.6 + rnd());
            sparks.vy[n] = Math.sin(a) * (0.6 + rnd());
        } else {
            sparks.vx[n] = (rnd() - 0.5) * 1.4;
            sparks.vy[n] = dir * (1.2 + rnd() * 2.2) * lift;
        }
        sparks.life[n] = 0;
        sparks.end[n] = 25 + rnd() * 45;
        sparks.hue[n] = rnd() < 0.5 ? 0 : 1;
    }
}

function drawSparks(v, dir) {
    if (sparks.n === 0) return;
    const paths = [new Path2D(), new Path2D()];
    for (let n = 0; n < sparks.n; n++) {
        sparks.life[n] += v;
        if (sparks.life[n] >= sparks.end[n]) {
            const last = --sparks.n;
            sparks.x[n] = sparks.x[last]; sparks.y[n] = sparks.y[last]; sparks.vx[n] = sparks.vx[last]; sparks.vy[n] = sparks.vy[last];
            sparks.life[n] = sparks.life[last]; sparks.end[n] = sparks.end[last]; sparks.hue[n] = sparks.hue[last];
            n--;
            continue;
        }
        sparks.vx[n] += (rnd() - 0.5) * 0.3 * v;
        if (dir !== 0) sparks.vy[n] *= 1 - 0.012 * v;
        sparks.x[n] += sparks.vx[n] * v;
        sparks.y[n] += sparks.vy[n] * v;
        const left = 1 - sparks.life[n] / sparks.end[n];
        const k = 1.6 * left;
        paths[sparks.hue[n]].moveTo(sparks.x[n], sparks.y[n]);
        paths[sparks.hue[n]].lineTo(sparks.x[n] - sparks.vx[n] * k, sparks.y[n] - sparks.vy[n] * k);
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#fde68a';
    ctx.stroke(paths[0]);
    ctx.strokeStyle = '#fb923c';
    ctx.stroke(paths[1]);
}

// ---- Drawing -------------------------------------------------------------------------------------------
// Burning bodies closer than this along x burn in one box of cells; fires further apart get boxes of their own,
// so the empty space between them costs nothing
const GROUP_GAP = 100;

function strengthOf(meta) {
    return meta.fireStrength === undefined ? 1 : Math.max(0, Math.min(1, meta.fireStrength));
}

// How much of a body burns (px²): the fire model's own fireSize (physics/materials.js), else its area by strength
function sizeOfFire(b, meta) {
    return meta.fireSize !== undefined ? Math.max(0, meta.fireSize) : (b.area || 0) * strengthOf(meta);
}

// The bodies in the world, as a set, made again when something is put in or taken out: a thing erased while it burns
// is still on the fire list until the next tick of the fires, which doesn't come while the world is paused
let inWorld = null;
let inWorldAt = -1;
function worldSet() {
    const v = worldVersion();
    if (v !== inWorldAt) {
        inWorld = new Set(bodiesAndDrops());
        inWorldAt = v;
    }
    return inWorld;
}

function gather() {
    lit.length = 0;
    const here = worldSet();
    for (const b of burningBodies()) {
        const meta = b.customMeta;
        if (meta && !meta.consumed && here.has(b)) lit.push(b);
    }
    for (const b of burningDrops()) if (!b.customMeta.consumed) lit.push(b); // (drops of fuel: small flames)
    // (burning wooden pulley ropes: their burning stretch, laid in as a thin piece of wood: render/pulleys.js)
    const ropes = ropeFlames();
    for (let i = 0; i < ropes.length; i++) lit.push(ropes[i]);
    return lit.length;
}

function overlap(a, b) {
    return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

// The boxes of cells to work on: around each group of fires, with room for their flames to rise (in whole
// blocks of 4 cells, so a box changes only when its fire has grown or moved a little way)
function boxesFor(dir, low) {
    lit.sort((a, b) => a.bounds.min.x - b.bounds.min.x);
    const groups = [];
    let g = null;
    for (const b of lit) {
        const bb = b.bounds;
        const meta = b.customMeta;
        if (!g || bb.min.x - GROUP_GAP > g.maxX) {
            g = { minX: bb.min.x, minY: bb.min.y, maxX: bb.max.x, maxY: bb.max.y, area: 0, full: 0, flame: 0, bodies: [] };
            groups.push(g);
        }
        if (bb.min.y < g.minY) g.minY = bb.min.y;
        if (bb.max.x > g.maxX) g.maxX = bb.max.x;
        if (bb.max.y > g.maxY) g.maxY = bb.max.y;
        g.area += sizeOfFire(b, meta);
        g.full += b.area || 0;
        const kind = kindOf(meta);
        if (kind.flame > g.flame) g.flame = kind.flame;
        g.bodies.push(b);
    }
    let area = 0;
    for (const g of groups) {
        const tall = Math.min(FLAME_MAX * 1.15, Math.max(24, FLAME_K * Math.sqrt(g.area) * g.flame * 1.3)) * (dir === 0 ? 0.5 : 1);
        g.x0 = g.minX - SIDE_ROOM - tall * 0.25;
        g.x1 = g.maxX + SIDE_ROOM + tall * 0.25;
        if (dir < 0) {
            g.y0 = g.minY - tall - 10;
            g.y1 = g.maxY + 6;
        } else if (dir > 0) {
            g.y0 = g.minY - 6;
            g.y1 = g.maxY + tall + 10;
        } else {
            g.x0 -= tall * 0.75;
            g.x1 += tall * 0.75;
            g.y0 = g.minY - tall - 6;
            g.y1 = g.maxY + tall + 6;
        }
        g.x0 = Math.max(0, g.x0);
        g.y0 = Math.max(0, g.y0);
        g.x1 = Math.min(WORLD.w, g.x1);
        g.y1 = Math.min(WORLD.h, g.y1);
        area += Math.max(0, g.x1 - g.x0) * Math.max(0, g.y1 - g.y0);
    }
    // The finest cells that keep the count down (going finer again only once it is well under the limit)
    const sizes = low ? LOW_SIZES : SIZES;
    const most = low ? LOW_MAX_CELLS : MAX_CELLS;
    let cell = sizes[sizes.length - 1];
    for (const size of sizes) {
        const limit = !low && size === SIZES[0] ? FINEST_CELLS : most;
        if (area / (size * size) <= (size < C ? limit * 0.7 : limit)) {
            cell = size;
            break;
        }
    }
    if (cell !== C) allocate(cell);
    const boxes = groups.map(g => ({
        x0: Math.max(0, Math.floor(g.x0 / C / 4) * 4),
        y0: Math.max(0, Math.floor(g.y0 / C / 4) * 4),
        x1: Math.min(GW, Math.ceil(g.x1 / C / 4) * 4),
        y1: Math.min(GH, Math.ceil(g.y1 / C / 4) * 4),
        bodies: g.bodies,
        area: g.area,
        full: g.full,
        minX: g.minX,
        minY: g.minY,
        maxX: g.maxX,
        maxY: g.maxY
    })).filter(b => b.x1 > b.x0 && b.y1 > b.y0);
    // Boxes that overlap become one
    for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
            if (!overlap(boxes[i], boxes[j])) continue;
            const a = boxes[i];
            const b = boxes.splice(j, 1)[0];
            a.x0 = Math.min(a.x0, b.x0);
            a.y0 = Math.min(a.y0, b.y0);
            a.x1 = Math.max(a.x1, b.x1);
            a.y1 = Math.max(a.y1, b.y1);
            a.bodies = a.bodies.concat(b.bodies);
            a.area += b.area;
            a.full += b.full;
            a.minX = Math.min(a.minX, b.minX);
            a.minY = Math.min(a.minY, b.minY);
            a.maxX = Math.max(a.maxX, b.maxX);
            a.maxY = Math.max(a.maxY, b.maxY);
            j = i;
        }
    }
    for (const b of boxes) b.strength = b.full > 0 ? b.area / b.full : 1;
    return boxes;
}

// One box's fire: lay in what burns and what is solid, let the heat rise and the fuel feed it, and paint it.
// Returns whether anything shows.
function burnBox(box, dir, v, now, fires, bodies) {
    RX0 = box.x0;
    RY0 = box.y0;
    RX1 = box.x1;
    RY1 = box.y1;
    const rw = RX1 - RX0;
    const rh = RY1 - RY0;
    for (let y = RY0; y < RY1; y++) {
        const a = y * GW + RX0;
        occ.fill(0, a, a + rw);
        fuel.fill(0, a, a + rw);
        ember.fill(0, a, a + rw);
        fuelLo[y] = GW;
        fuelHi[y] = -1;
    }
    mode = 1;
    for (const b of box.bodies) {
        const meta = b.customMeta;
        const kind = kindOf(meta);
        const strength = strengthOf(meta);
        const temp = Math.max(0.2, Math.min(1.2, ((meta.heat || 1) - 0.3) / 1.0));
        vFuel = Math.max(0.001, strength);
        vSlot = newSlot();
        bTemp[vSlot] = 0.3 + 0.75 * strength * (0.55 + 0.45 * temp);
        bFlame[vSlot] = kind.flame;
        // Coal and charcoal glow from the start; wood and rubber glow as embers more the further they have burnt
        const burnt = meta.burnTotal ? 1 - Math.max(0, meta.burnLeft) / meta.burnTotal : 0;
        bEmber[vSlot] = kind.ember * (0.8 + 0.3 * temp) * (kind.glows ? 1 : 0.3 + 0.7 * burnt);
        bSoot[vSlot] = kind.soot;
        layBody(b);
    }
    mode = 0;
    for (let n = 0; n < bodies.length; n++) {
        const b = bodies[n];
        if (b.isSensor || fires.has(b)) continue;
        const meta = b.customMeta;
        if (meta && (meta.isFluid || meta.consumed)) continue;
        layBody(b);
    }
    // Tongues along the fire and its drift, then the heat rises and the fuel feeds it
    const T = now / 1000;
    for (let x = 0; x < rw && x < colMod.length; x++) {
        const wx = (RX0 + x + 0.5) * C;
        colMod[x] = 0.84 + 0.12 * sinOf(wx * 0.4 + T * 4.7) + 0.12 * sinOf(wx * 0.13 + T * 3.1) + 0.1 * sinOf(wx * 0.055 - T * 2.3) + 0.08 * sinOf(wx * 0.021 + T * 1.3);
    }
    for (let y = 0; y < rh && y < rowSway.length; y++) {
        const wy = (RY0 + y + 0.5) * C;
        rowSway[y] = Math.round(0.6 * sinOf(wy * 0.07 + T * 4.3) + 0.5 * sinOf(wy * 0.023 - T * 2.2));
    }
    if (dir === 0) spread(v);
    else rise(dir, v);
    feedFlames(dir, now);
    return paint(box.ax);
}

// Flames, embers, the glow and sparks of everything burning (called after the bodies are drawn)
export function drawFires() {
    const now = performance.now();
    const dt = lastNow ? Math.min(50, Math.max(0, now - lastNow)) : 16.7;
    lastNow = now;
    const v = Math.min(1, Math.max(0.5, dt / 16.7));
    const low = lowGraphics();
    const dir = state.gravityDir === 'up' ? 1 : state.gravityDir === 'zero' ? 0 : -1;
    const count = gather();
    // Flames that haven't died down after this long never will (in zero gravity the heat only spreads): let them go
    if (count === 0 && glowing && ++dying > DIE_FRAMES) {
        forgetOutside([]);
        glowing = false;
    }
    if (count === 0 && !glowing) {
        prevBoxes = [];
        if (sparks.n === 0) return;
        ctx.save();
        drawSparks(v, dir);
        ctx.restore();
        return;
    }
    tick++;
    if (C === 0 || (low && C < LOW_SIZES[0])) allocate(low ? LOW_SIZES[0] : SIZES[0]);
    // Around the fires, or while flames die down after them, where they were. Then with nothing to feed them: what
    // burnt there has gone out, or is gone (erased, a cleared canvas, another level), and laid in again as fuel it
    // would keep its last flame alight for ever
    let boxes;
    if (count > 0) {
        boxes = boxesFor(dir, low);
        dying = 0;
    } else {
        boxes = prevBoxes;
        for (const box of boxes) box.bodies = NO_BODIES;
    }
    forgetOutside(boxes);
    prevBoxes = boxes;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'lighter';
    sites = 0;
    openSeen = 0;
    glowing = false;
    const fires = burningBodies();
    const bodies = Composite.allBodies(world);
    layOutAtlas(boxes);
    slots = 0;
    for (const box of boxes) {
        box.shows = burnBox(box, dir, v, now, fires, bodies);
        if (!box.shows) continue;
        glowing = true;
        if (!low && box.bodies.length > 0) drawLight(box, dir);
    }
    if (glowing) {
        const { canvas, scale } = finishPicture(low);
        for (const box of boxes) {
            if (!box.shows) continue;
            const w = box.x1 - box.x0;
            const h = box.y1 - box.y0;
            ctx.drawImage(canvas, box.ax * scale, 0, w * scale, h * scale, box.x0 * C, box.y0 * C, w * C, h * C);
        }
    }
    spawn(dir, v, low);
    drawSparks(v, dir);
    ctx.restore();
    if (!glowing && count === 0) prevBoxes = [];
}

// The flames as in a page just opened: no heat, no sparks, the flicker and the drawing's random numbers at their
// start. The game doesn't call this: it is for the picture lab (js/dev/piclab.js), whose pictures of a burning
// scene have to come out the same every time
export function startFlamesOver() {
    seed = 0x2545f491;
    tick = 0;
    lastNow = 0;
    C = 0; // (the next fire lays the grid again, in new arrays)
    cap = 0;
    prevBoxes = [];
    glowing = false;
    dying = 0;
    sparks.n = 0;
}
