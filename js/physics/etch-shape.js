// How acid wears metal away where it is wet, and eats through it (physics/etch.js has the pits).
//
// A solid thing (a box, a slab, a broken piece: one convex outline) keeps the outline it had before acid
// touched it, its base, and how deep each face of that is worn, stretch by stretch (BIN px along the face):
// what the pits on a stretch have eaten, over the stretch's length. The face is moved in by that much, on a
// straight slope from the middle of one stretch to the middle of the next, so the wet side wears away and
// the dry sides stay where they were: a slab with acid on it gets thinner from the top, a wall with acid
// against it wears only below where the acid stands. Such a shape has dents, so it is built of convex
// pieces (Box2D takes no others): the base is cut into strips across each worn face, each strip cut off at the
// worn surface, and the outline round them all is cut again into as few convex pieces as it takes (8 to 12 for a
// slab worn along its top). That one outline is kept to draw it by (customMeta.rough, as a broken piece's is).
// Its position stays the middle of its mass, as the game and Box2D take it to be (a contact's point is worked
// out from it: box2d/contacts.js), so its frame moves with each change: what is kept in its frame moves back by
// as much (its pits, its joints' ends, thrusters). The shape's data is kept in a frame of its own that doesn't
// move, the base frame: the thing's frame before acid touched it.
// Where a stretch is worn as deep as the thing is thick there, it is eaten through: it is cut in two across
// that face there, a hole HOLE px wide between the pieces, and the acid runs out. The pieces take its place
// as a fire's cuts do (burning.js swapIn) and go on being eaten as it was.
// A stroke (a line drawn in metal) keeps its shape until it is eaten through somewhere: then it is cut there.
// Rewind and Retry: acid.js keeps etchShapeSnapshot(b) with the rest of its state for each thing it ate; the
// pieces come and go with Rewind as other cut pieces do (derived, wasConsumed; cutFrom for fixed ones).
// The shape is kept in customMeta.etchShape (plain data, so a saved scene keeps it):
//   id: the body it belongs to; seed: for its grain (GRAIN); base: the outline before; edges: its faces, each { nx, ny: outward, c: n·p on
//   it, sa, sb: where it runs (along t = (-ny, nx)), so: where its stretches start }; built: the wear the body
//   is built to now, null for none, else { bins: per face null or { k0: first stretch, d: px worn of each
//   stretch from there } , off: where the body's position is then, floor: as bins, how deep each stretch is worn
//   as built (a face drawn coarser is worn a little deeper than its pits ate: the wear due is never less) }
//   (never changed: Rewind keeps it as it is);
//   off: where the body's position is now; whole: what Retry puts back (verts and meta keys of the thing as it
//   was, or for a piece the wear it was cut with); at: the step it last changed; area, parts: its area and
//   number of parts then. All in the base frame.
import { Body, Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { consumeBodies } from '../toys/common.js';
import { recordPoseSnapshot } from './body-utils.js';
import { rebuildBody } from './box2d/body.js';
import { along, cutAcross, spanOf, swapIn } from './burning.js';
import { markEaten } from './acid.js';
import { restorePits, toLocal, toWorld } from './etch.js';
import { centroidOf, clipHalf, pieceMeta, polyArea } from './fracture.js';
import { Axes } from './model/axes.js';
import { Body as ModelBody } from './model/body.js';
import { Bounds } from './model/bounds.js';
import { Vertices } from './model/vertices.js';
import { bodiesAndDrops } from './drops/index.js';

const BIN = 8; // px: a face is worn stretch by stretch, each this long
const GRAIN = 0.35; // metal isn't the same all through: a stretch wears up to this share faster or slower than the
// rest (the same stretches each time: by the thing and the stretch), so a face wet all along wears rough and is
// eaten through at its weakest spot first
const STROKE_BIN = 10; // px: ...a stroke's line, to know where it is eaten through
const MOVE_MIN = 1; // px: the shape is built again once a face is due to move this far in somewhere (each change
// builds its Box2D body again)
const RESHAPE_EVERY = 8; // steps: a thing changes shape at most once in this many
const RESHAPES_AT_ONCE = 6; // things that change shape in one step at most (acid.js SHRINKS_AT_ONCE)
const THIN_MIN = 1.5; // px: metal thinner than this left at a spot is eaten through there (fracture.js MIN_THICKNESS)
const HOLE = 12; // px: a hole eaten through is this wide (a drop of acid, 8.4 px across, falls through it)
const PIECE_MIN = 20; // px²: a piece smaller than this is eaten with the hole
const STROKE_PIECE_MIN = 6; // px: a stroke's piece shorter than this along its line is eaten with the hole
const FACING_PX = 10; // px: a pit is on the face nearest it, a face turned away from the pit's way out counting
// as this much farther for each 1 its cosine is under 1 (a pit on the wall of a groove belongs to the face the
// groove is in, not to the far end it faces)
const TURNED_AWAY = -0.2; // ...and never on a face turned further from it than this cosine
const FACE_MIN = 6; // px: a face shorter than this (a box's rounded corner) isn't worn: its pits go to the face beside it
const FLAT = 0.4; // px: a worn face is drawn through fewer points where they stay this near it...
const POINTS_MAX = 14; // ...no more than this many points along one face (FLAT is doubled until it fits)...
const COARSE_MAX = 2; // ...but never past this (px): a face drawn coarser eats a little deeper than its pits did, and
// no more than this, so it doesn't cut into metal the acid never reached (it then has more points)...
const PARTS_MAX = 40; // ...and no more than this many convex pieces to a thing (Box2D builds each as a shape)
const SAVED_AREA = 0.01; // a body with a thing's etchShape is that thing saved and loaded again when its area is
// within this share of it (a saved scene rounds its corners) and it has as many parts
const SAME_LINE = 0.01; // px: edges of two pieces this near one line are where the pieces meet
const JOIN = 0.05; // px: ends of the outline's edges this near each other are joined
const OUTLINE_SHARE = 0.9; // the outline holds at least this share of what holds together, or it isn't used
const CORNERS_MAX = 8; // the convex pieces a worn thing is built of have no more corners than this (a Box2D
// polygon's most: box2d/body.js splits bigger ones)

let shapeStep = -1; // the step the count below is for
let shapesNow = 0; // things that changed shape in that step
const strokeLooked = new WeakMap(); // stroke -> the step its pits were last gone over
const ALONG = { nx: 0, ny: 0 }; // (a stroke's line, as a face, for grainOf)

// b was bitten this step (acid.js flushAcid): change its shape for it. True: this module looks after its shape
// (changed or not), and acid.js doesn't shrink it.
export function etchShape(b) {
    const meta = b.customMeta;
    if (meta.consumed || b.circleRadius || meta.terrain || meta.carLook || meta.carWheel || meta.isJellyNode || meta.isHero) return false;
    if (meta.isStroke) return strokeEtch(b, meta);
    const st = stateOf(b, true);
    if (!st) return false; // (a thing of several parts not made here: acid.js shrinks it)
    const now = state.stepCounter;
    if (now - st.at < RESHAPE_EVERY && now >= st.at) return true;
    if (now !== shapeStep) {
        shapeStep = now;
        shapesNow = 0;
    }
    if (shapesNow >= RESHAPES_AT_ONCE) return true;
    const want = atLeastBuilt(wearOf(st, inBase(st, meta.pits)), st.built);
    const through = throughOf(st, want);
    if (through) {
        shapesNow++;
        eatThrough(b, st, want, through);
        return true;
    }
    if (!movedOn(want, st.built)) return true;
    shapesNow++;
    build(b, st, want);
    return true;
}

// What of b's shape this module changed, as plain data, for Rewind and Retry (acid.js acidSnapshot); null: nothing
export function etchShapeSnapshot(b) {
    const st = b.customMeta && b.customMeta.etchShape;
    return st && st.id === b.id ? st.built : null;
}

// b's shape back as it was when etchShapeSnapshot gave data (null: whole again)
export function etchShapeRestore(b, data) {
    const st = b.customMeta && stateOf(b, false);
    if (!st) return;
    const want = data || st.whole.built || null;
    st.at = -Infinity;
    if (want === st.built) return;
    // (a loose thing has been put where it was then by Rewind, its frame with it; a fixed one hasn't moved)
    const from = b.isStatic ? st.off : want ? want.off : st.whole.off;
    if (want) build(b, st, want, from);
    else becomeWhole(b, st, from);
}

// Pits (body frame) in the base frame: copies
const inBase = (st, pits) => (pits || []).map(p => ({ ...p, x: p.x + st.off.x, y: p.y + st.off.y }));

// A point in the base frame, in the world, with b's position at `from` in that frame
function baseToWorld(b, from, p) {
    return toWorld(b, { x: p.x - from.x, y: p.y - from.y });
}

// b's frame moved by (dx, dy) (in it): what is kept in it moves back by as much, so it stays where it was on the
// thing. pits: its pits too (not when Rewind has put them back as they were).
function frameMoved(b, dx, dy, pits) {
    if (Math.abs(dx) + Math.abs(dy) < 1e-9) return;
    const c = Math.cos(b.angle);
    const s = Math.sin(b.angle);
    const wx = dx * c - dy * s;
    const wy = dx * s + dy * c;
    const joints = new Set(Composite.allConstraints(world));
    (b._lostConstraints || []).forEach(j => joints.add(j));
    joints.forEach(j => {
        if (j.bodyA === b && j.pointA) j.pointA = { x: j.pointA.x - wx, y: j.pointA.y - wy };
        if (j.bodyB === b && j.pointB) j.pointB = { x: j.pointB.x - wx, y: j.pointB.y - wy };
    });
    for (const t of state.thrusters) if (t.body === b && t.localPos) t.localPos = { x: t.localPos.x - dx, y: t.localPos.y - dy };
    if (pits) {
        for (const pit of b.customMeta.pits || []) {
            pit.x -= dx;
            pit.y -= dy;
        }
    }
}

// ---- The shape's data --------------------------------------------------------------------------------------
// b's etchShape, if it is b's own (made: start one, for a thing of one convex outline)
function stateOf(b, make) {
    const meta = b.customMeta;
    let st = meta.etchShape;
    if (st && st.id !== b.id) {
        // Copied with its meta onto another body: a scene saved and loaded again keeps it (built again around
        // the middle of its mass, where it was), anything else (a piece a tear or a fire cut off) starts afresh
        st = st.built && Math.abs(st.area - b.area) < SAVED_AREA * st.area && st.parts === b.parts.length - 1 ? { ...st, id: b.id, at: -Infinity } : null;
        if (st) meta.etchShape = st;
        else delete meta.etchShape;
    }
    if (st || !make || b.parts.length !== 1 || !(b.vertices.length >= 3)) return st || null;
    const base = b.vertices.map(v => toLocal(b, v));
    const keys = {};
    for (const k of ['shapeKind', 'width', 'height', 'radius', 'rough', 'cutOutline']) if (meta[k] !== undefined) keys[k] = meta[k];
    const off = { x: 0, y: 0 };
    st = { id: b.id, seed: b.id, base, edges: edgesOf(base), built: null, off, whole: { verts: base, keys, off }, at: -Infinity, area: b.area, parts: 0 };
    meta.etchShape = st;
    return st;
}

// The faces of a convex outline
function edgesOf(poly) {
    const mid = centroidOf(poly);
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const q = poly[(i + 1) % poly.length];
        const len = Math.hypot(q.x - a.x, q.y - a.y);
        if (len < 1e-6) continue;
        let nx = (q.y - a.y) / len;
        let ny = -(q.x - a.x) / len;
        if ((mid.x - a.x) * nx + (mid.y - a.y) * ny > 0) {
            nx = -nx;
            ny = -ny;
        }
        const sa = -ny * a.x + nx * a.y;
        const sq = -ny * q.x + nx * q.y;
        out.push({ nx, ny, c: a.x * nx + a.y * ny, sa: Math.min(sa, sq), sb: Math.max(sa, sq), so: Math.min(sa, sq) });
    }
    return out;
}

// The face a pit is on (an index into st.edges), or -1
function faceOf(st, pit) {
    let best = -1;
    let bestScore = Infinity;
    st.edges.forEach((e, i) => {
        const facing = pit.nx * e.nx + pit.ny * e.ny;
        if (facing < TURNED_AWAY || e.sb - e.sa < FACE_MIN) return;
        const s = -e.ny * pit.x + e.nx * pit.y;
        const off = s < e.sa ? e.sa - s : s > e.sb ? s - e.sb : 0;
        const score = Math.abs(e.c - (pit.x * e.nx + pit.y * e.ny)) + off + (1 - facing) * FACING_PX;
        if (score < bestScore) {
            bestScore = score;
            best = i;
        }
    });
    return best;
}

const kOf = (e, s) => Math.floor((s - e.so) / BIN);

// px of the stretch k of face e that lie on the face
function binWidth(e, k) {
    const lo = Math.max(e.sa, e.so + k * BIN);
    const hi = Math.min(e.sb, e.so + (k + 1) * BIN);
    return Math.max(1, hi - lo);
}

// How wide what a pit ate is spread: a half disc of its area across (etch.js pitRadius, unbounded), never
// narrower than a stretch
const spreadOf = (area, least) => Math.max(least / 2, Math.sqrt((2 * area) / Math.PI));

// Puts area px², eaten at s, into the stretches of a line (of `bin` px from so) that its spread reaches, by how
// much of each it covers (sums: stretch -> area). lo, hi: where the line runs.
function spread(sums, area, s, lo, hi, so, bin) {
    const r = spreadOf(area, bin);
    const from = Math.max(lo, s - r);
    const to = Math.min(hi, s + r);
    if (!(to > from)) {
        const k = Math.floor((Math.max(lo, Math.min(hi - 1e-6, s)) - so) / bin);
        sums.set(k, (sums.get(k) || 0) + area);
        return;
    }
    for (let k = Math.floor((from - so) / bin); so + k * bin < to; k++) {
        const part = Math.min(to, so + (k + 1) * bin) - Math.max(from, so + k * bin);
        if (part > 0) sums.set(k, (sums.get(k) || 0) + (area * part) / (to - from));
    }
}

// How deep each stretch of each face is due to be worn, by the pits: { bins } as in `built`
function wearOf(st, pits) {
    const sums = st.edges.map(() => null);
    for (const pit of pits || []) {
        const i = faceOf(st, pit);
        if (i < 0) continue;
        const e = st.edges[i];
        spread(sums[i] || (sums[i] = new Map()), pit.area, -e.ny * pit.x + e.nx * pit.y, e.sa, e.sb, e.so, BIN);
    }
    return {
        bins: sums.map((m, i) => {
            if (!m) return null;
            const ks = [...m.keys()];
            const k0 = Math.min(...ks);
            const d = new Array(Math.max(...ks) - k0 + 1).fill(0);
            const e = st.edges[i];
            m.forEach((area, k) => { d[k - k0] = (area / binWidth(e, k)) * grainOf(st.seed, e, k); });
            return { k0, d };
        })
    };
}

// How much faster than the rest stretch k of face e of a thing wears (1 - GRAIN to 1 + GRAIN): a hash of the
// thing (seed: its pieces keep it), the way the face looks and the stretch
function grainOf(seed, e, k) {
    let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.round(e.nx * 64) + 3 * Math.round(e.ny * 64), 0xc2b2ae35) ^ Math.imul(k, 0x27d4eb2f);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return 1 + GRAIN * (((h >>> 0) % 10000) / 5000 - 1);
}

// The wear due, but nowhere less deep than b is built to now (built.floor): a face drawn coarser may have been worn
// a little deeper than its pits ate (fewer), and building it again must not put that metal back
function atLeastBuilt(want, built) {
    const floor = built && built.floor;
    if (!floor) return want;
    return {
        bins: want.bins.map((bins, i) => {
            const was = floor[i];
            if (!was) return bins;
            if (!bins) return was;
            const k0 = Math.min(bins.k0, was.k0);
            const k1 = Math.max(bins.k0 + bins.d.length, was.k0 + was.d.length);
            const d = [];
            for (let k = k0; k < k1; k++) d.push(Math.max(depthIn(bins, k), depthIn(was, k)));
            return { k0, d };
        })
    };
}

// How deep each stretch of each face is worn as built (at the middle of the stretch), from the profiles it was
// built to (shapeOf): { k0, d } per face, null where none is worn
function floorOf(edges, profiles) {
    return edges.map((e, i) => {
        const profile = profiles[i];
        if (!profile) return null;
        const k0 = kOf(e, e.sa);
        const d = [];
        for (let k = k0; k <= kOf(e, e.sb - 1e-6); k++) {
            d.push(depthAt(profile, Math.max(e.sa, Math.min(e.sb, e.so + (k + 0.5) * BIN))));
        }
        return { k0, d };
    });
}

const depthIn = (bins, k) => (bins && k >= bins.k0 && k < bins.k0 + bins.d.length ? bins.d[k - bins.k0] : 0);

// Has the wear due moved on from what is built by MOVE_MIN somewhere?
function movedOn(want, built) {
    return want.bins.some((bins, i) => {
        if (!bins) return false;
        const was = built && built.bins[i];
        return bins.d.some((d, j) => d - depthIn(was, bins.k0 + j) >= MOVE_MIN);
    });
}

// The stretches worn through: { e, ks } on the face with the most of them, or null. A stretch is worn through
// when what is worn is within THIN_MIN of how deep the thing reaches under it.
function throughOf(st, want) {
    let out = null;
    want.bins.forEach((bins, i) => {
        if (!bins) return;
        const e = st.edges[i];
        const ks = [];
        bins.d.forEach((d, j) => {
            if (d <= 0) return;
            const k = bins.k0 + j;
            const strip = stripOf(st.base, e, Math.max(e.sa, e.so + k * BIN), Math.min(e.sb, e.so + (k + 1) * BIN));
            if (strip.length < 3) return;
            let deep = 0;
            for (const v of strip) deep = Math.max(deep, e.c - (v.x * e.nx + v.y * e.ny));
            if (d + THIN_MIN >= deep) ks.push(k);
        });
        if (ks.length > 0 && (!out || ks.length > out.ks.length)) out = { e: i, ks };
    });
    return out;
}

// The part of poly from lo to hi along face e
function stripOf(poly, e, lo, hi) {
    const tx = -e.ny;
    const ty = e.nx;
    let p = clipHalf(poly, -tx, -ty, -lo);
    if (p.length >= 3) p = clipHalf(p, tx, ty, hi);
    return p;
}

// ---- The shape built from the wear ------------------------------------------------------------------------
// Face e's worn surface as points { s, d } (along it, worn depth), in order, from the wear of its stretches,
// drawn through as few as stay within flat px of it (and POINTS_MAX at most); null where none is worn
function profileOf(e, bins, flat = FLAT) {
    if (!bins || !bins.d.some(d => d > 0)) return null;
    const pts = [{ s: e.sa, d: depthIn(bins, kOf(e, e.sa)) }];
    const kEnd = kOf(e, e.sb - 1e-6);
    for (let k = Math.max(bins.k0 - 1, kOf(e, e.sa)); k <= Math.min(bins.k0 + bins.d.length, kEnd); k++) {
        const s = e.so + (k + 0.5) * BIN;
        if (s > e.sa && s < e.sb) pts.push({ s, d: depthIn(bins, k) });
    }
    pts.push({ s: e.sb, d: depthIn(bins, kEnd) });
    for (let tol = Math.min(flat, COARSE_MAX); ; tol *= 2) {
        const out = fewer(pts, tol);
        if (out.length <= POINTS_MAX || tol * 2 > COARSE_MAX) return out;
    }
}

// The points of a line { s, d } that keep it within tol of what it was (Douglas and Peucker's way), and never
// shallower than it: a coarser face eats a little deeper where the acid ate less (tol at most), it never leaves
// metal on that the acid has eaten. (It used to leave metal on, and a face drawn coarser as it wore rougher grew
// back: atLeastBuilt keeps what a coarse face ate.)
function fewer(pts, tol) {
    const keep = new Array(pts.length).fill(false);
    keep[0] = keep[pts.length - 1] = true;
    const look = (i, j) => {
        const a = pts[i];
        const q = pts[j];
        let far = -1;
        let most = 1;
        for (let m = i + 1; m < j; m++) {
            const p = pts[m];
            const line = a.d + ((q.d - a.d) * (p.s - a.s)) / (q.s - a.s || 1);
            const off = p.d > line + 1e-6 ? Infinity : (line - p.d) / tol;
            if (off > most) {
                most = off;
                far = m;
            }
        }
        if (far < 0) return;
        keep[far] = true;
        look(i, far);
        look(far, j);
    };
    look(0, pts.length - 1);
    return pts.filter((_, i) => keep[i]);
}

// How deep a profile is at s
function depthAt(profile, s) {
    if (!profile) return 0;
    for (let i = 1; i < profile.length; i++) {
        const a = profile[i - 1];
        const q = profile[i];
        if (s <= q.s || i === profile.length - 1) {
            const t = q.s > a.s ? Math.max(0, Math.min(1, (s - a.s) / (q.s - a.s))) : 0;
            return a.d + (q.d - a.d) * t;
        }
    }
    return 0;
}

const keep = p => p.length >= 3 && polyArea(p) > 0.5;

// The convex pieces left of `parts` with face e worn to its profile: each piece that reaches into what is worn
// away is cut into strips across the face, and each strip cut off at the worn surface
function wearAlong(parts, e, profile) {
    const tx = -e.ny;
    const ty = e.nx;
    const out = [];
    for (const part of parts) {
        let rest = part;
        for (let i = 1; i < profile.length && rest.length >= 3; i++) {
            const a = profile[i - 1];
            const q = profile[i];
            if (a.d <= 0.05 && q.d <= 0.05) continue;
            // What is kept of the strip: n·p + d(s) <= c, d going straight from a to q
            const g = (q.d - a.d) / (q.s - a.s || 1);
            const nx = e.nx + g * tx;
            const ny = e.ny + g * ty;
            const c = e.c - a.d + g * a.s;
            const strip = stripOf(rest, e, a.s, q.s);
            if (strip.length < 3 || !strip.some(v => v.x * nx + v.y * ny > c + 1e-6)) continue;
            const before = clipHalf(rest, tx, ty, a.s);
            if (keep(before)) out.push(before);
            const kept = clipHalf(strip, nx, ny, c);
            if (keep(kept)) out.push(kept);
            rest = clipHalf(rest, -tx, -ty, -q.s);
        }
        if (keep(rest)) out.push(rest);
    }
    return out;
}

// The convex pieces of base worn by `built` (body frame): PARTS_MAX at most, its faces drawn coarser if need be
function shapeOf(base, edges, built) {
    for (let flat = FLAT; ; flat *= 2) {
        let parts = [base];
        const profiles = edges.map((e, i) => {
            const profile = profileOf(e, built && built.bins[i], flat);
            if (profile) parts = wearAlong(parts, e, profile);
            return profile;
        });
        if (parts.length <= PARTS_MAX || flat * 2 > COARSE_MAX) {
            parts.coarse = flat; // (how coarse its faces came out: onSurface)
            parts.profiles = profiles; // (the worn faces it was built to: floorOf)
            return parts;
        }
    }
}

// The outline round the convex pieces, to draw, and the fewest convex pieces to build that outline of. Pieces
// meet where an edge of one runs along an edge of another (as wearAlong makes them). Only the biggest lot that
// holds together is kept, and of its outline the biggest loop: what the wear has cut off (a lip left at a
// corner worn from both sides, hanging on by a corner or not at all) is eaten with it. Returns { polys, rough }:
// rough is the one outline, polys the pieces; where their edges don't join up (seldom) both are the pieces as
// they were.
function outlined(polys) {
    const segs = [];
    const root = polys.map((_, i) => i);
    const find = i => (root[i] === i ? i : (root[i] = find(root[i])));
    polys.forEach((poly, i) => {
        for (let a = 0; a < poly.length; a++) {
            const p = poly[a];
            const q = poly[(a + 1) % poly.length];
            const ex = q.x - p.x;
            const ey = q.y - p.y;
            const len2 = ex * ex + ey * ey;
            if (len2 < 1e-6) continue;
            const len = Math.sqrt(len2);
            let free = [[0, 1]];
            polys.forEach((other, j) => {
                if (j === i) return;
                for (let b = 0; b < other.length; b++) {
                    const u = other[b];
                    const w = other[(b + 1) % other.length];
                    if ((w.x - u.x) * ex + (w.y - u.y) * ey >= 0) continue;
                    if (Math.abs((u.x - p.x) * ey - (u.y - p.y) * ex) / len > SAME_LINE) continue;
                    if (Math.abs((w.x - p.x) * ey - (w.y - p.y) * ex) / len > SAME_LINE) continue;
                    const tu = ((u.x - p.x) * ex + (u.y - p.y) * ey) / len2;
                    const tw = ((w.x - p.x) * ex + (w.y - p.y) * ey) / len2;
                    const lo = Math.max(0, Math.min(tu, tw));
                    const hi = Math.min(1, Math.max(tu, tw));
                    if ((hi - lo) * len <= SAME_LINE) continue;
                    root[find(i)] = find(j);
                    free = free.flatMap(([f0, f1]) => [[f0, Math.min(f1, lo)], [Math.max(f0, hi), f1]]).filter(([f0, f1]) => (f1 - f0) * len > 1e-3);
                }
            });
            for (const [f0, f1] of free) {
                segs.push({ i, a: { x: p.x + ex * f0, y: p.y + ey * f0 }, b: { x: p.x + ex * f1, y: p.y + ey * f1 } });
            }
        }
    });
    // The biggest lot that holds together
    const area = new Map();
    polys.forEach((poly, i) => area.set(find(i), (area.get(find(i)) || 0) + polyArea(poly)));
    let big = -1;
    area.forEach((a, r) => { if (big < 0 || a > area.get(big)) big = r; });
    const mine = polys.map((_, i) => find(i) === big);
    let outline = loopOf(segs.filter(sg => mine[sg.i]));
    if (outline && Math.abs(signedArea(outline)) < OUTLINE_SHARE * area.get(big)) outline = null;
    let out = outline && convexOf(outline);
    if (!out) {
        out = polys.filter((_, i) => mine[i]);
        out.coarse = polys.coarse;
        return { polys: out, rough: out };
    }
    out.coarse = polys.coarse;
    return { polys: out, rough: [outline] };
}

// A simple polygon cut into few convex pieces of CORNERS_MAX corners at most: cut into triangles (ear by
// ear), then each two that meet joined while what they make stays convex (Hertel and Mehlhorn's way); null if
// it can't be
function convexOf(poly) {
    const pts = signedArea(poly) < 0 ? poly.slice().reverse() : poly.slice();
    const turn = (a, p, q) => (p.x - a.x) * (q.y - p.y) - (p.y - a.y) * (q.x - p.x); // > 0: turns the way round it goes
    const inside = (p, a, q, c) => turn(a, q, p) >= 0 && turn(q, c, p) >= 0 && turn(c, a, p) >= 0;
    // Triangles (corner numbers)
    const left = pts.map((_, i) => i);
    const tris = [];
    while (left.length > 3) {
        let ear = -1;
        let most = -Infinity;
        for (let n = 0; n < left.length && ear < 0; n++) {
            const ia = left[(n + left.length - 1) % left.length];
            const ib = left[n];
            const ic = left[(n + 1) % left.length];
            const t = turn(pts[ia], pts[ib], pts[ic]);
            if (t > most) most = t;
            if (t <= 1e-9) continue;
            if (left.some(j => j !== ia && j !== ib && j !== ic && inside(pts[j], pts[ia], pts[ib], pts[ic]))) continue;
            ear = n;
        }
        if (ear < 0) return null;
        tris.push([left[(ear + left.length - 1) % left.length], left[ear], left[(ear + 1) % left.length]]);
        left.splice(ear, 1);
    }
    tris.push(left);
    // Joined up where they stay convex
    const convex = idx => idx.every((ib, n) => turn(pts[idx[(n + idx.length - 1) % idx.length]], pts[ib], pts[idx[(n + 1) % idx.length]]) >= -1e-6);
    const pieces = tris.filter(t => Math.abs(signedArea(t.map(i => pts[i]))) > 1e-6);
    for (let joined = true; joined; ) {
        joined = false;
        for (let i = 0; i < pieces.length && !joined; i++) {
            for (let j = i + 1; j < pieces.length && !joined; j++) {
                const both = joinOf(pieces[i], pieces[j]);
                if (!both || both.length > CORNERS_MAX || !convex(both)) continue;
                pieces[i] = both;
                pieces.splice(j, 1);
                joined = true;
            }
        }
    }
    return pieces.map(idx => idx.map(i => ({ x: pts[i].x, y: pts[i].y })));
}

// Two pieces (corner numbers, both going round the same way) joined across an edge they share, or null
function joinOf(p, q) {
    for (let n = 0; n < p.length; n++) {
        const a = p[n];
        const b = p[(n + 1) % p.length];
        const m = q.findIndex((c, k) => c === b && q[(k + 1) % q.length] === a);
        if (m < 0) continue;
        const fromP = [];
        for (let k = 0; k < p.length; k++) fromP.push(p[(n + 1 + k) % p.length]); // b ... a
        const fromQ = [];
        for (let k = 2; k < q.length; k++) fromQ.push(q[(m + k) % q.length]); // what q has between a and b
        return [...fromP, ...fromQ];
    }
    return null;
}

const signedArea = poly => poly.reduce((sum, p, i) => {
    const q = poly[(i + 1) % poly.length];
    return sum + p.x * q.y - q.x * p.y;
}, 0) / 2;

// The edges joined up into closed outlines: the biggest of them, or null (bits of edge shorter than JOIN are
// left out: the ends round them join up anyway)
function loopOf(segs) {
    segs = segs.filter(sg => Math.abs(sg.b.x - sg.a.x) + Math.abs(sg.b.y - sg.a.y) > JOIN / 2);
    const used = new Array(segs.length).fill(false);
    let best = null;
    let bestArea = 0;
    for (let s0 = 0; s0 < segs.length; s0++) {
        if (used[s0]) continue;
        used[s0] = true;
        const loop = [segs[s0].a];
        let end = segs[s0].b;
        for (;;) {
            let next = -1;
            let near = JOIN;
            segs.forEach((sg, i) => {
                if (used[i]) return;
                const d = Math.abs(sg.a.x - end.x) + Math.abs(sg.a.y - end.y);
                if (d < near) {
                    near = d;
                    next = i;
                }
            });
            if (next < 0) break;
            used[next] = true;
            loop.push(segs[next].a);
            end = segs[next].b;
        }
        if (loop.length < 3 || Math.abs(end.x - loop[0].x) + Math.abs(end.y - loop[0].y) > JOIN) continue;
        const area = Math.abs(signedArea(loop));
        if (area > bestArea) {
            bestArea = area;
            best = loop;
        }
    }
    if (!best) return null;
    // (corners on a straight line between their neighbours add nothing)
    const out = best.filter((p, i) => {
        const a = best[(i + best.length - 1) % best.length];
        const q = best[(i + 1) % best.length];
        const cross = (p.x - a.x) * (q.y - p.y) - (p.y - a.y) * (q.x - p.x);
        return Math.abs(cross) > 1e-4 * (Math.hypot(p.x - a.x, p.y - a.y) + Math.hypot(q.x - p.x, q.y - p.y));
    });
    return out.length >= 3 ? out : null;
}

// The middle of a few polygons, by area
function middleOf(polys) {
    let x = 0, y = 0, a = 0;
    for (const p of polys) {
        const pa = polyArea(p);
        const c = centroidOf(p);
        x += c.x * pa;
        y += c.y * pa;
        a += pa;
    }
    return a > 0 ? { x: x / a, y: y / a } : { x: 0, y: 0 };
}

const partsOf = b => (b.parts.length > 1 ? b.parts.slice(1) : [b]);

// b built to the wear `built`: its shape, its outline to draw, its pits on its surface. from: where b's position
// is now in the base frame (Rewind: where it was then); without it, b is changing as it goes on being eaten.
function build(b, st, built, from = null) {
    const parts = shapeOf(st.base, st.edges, built);
    const { polys, rough } = outlined(parts);
    if (polys.length === 0) return;
    const off = middleOf(polys);
    if (!built.off) built.off = off; // (where its position is, built so)
    if (!built.floor) built.floor = floorOf(st.edges, parts.profiles); // (how deep it is worn, built so)
    setShape(b, polys.map(p => p.map(v => baseToWorld(b, from || st.off, v))));
    frameMoved(b, off.x - st.off.x, off.y - st.off.y, !from);
    st.off = off;
    const meta = b.customMeta;
    meta.rough = rough.map(p => p.map(v => ({ x: v.x - off.x, y: v.y - off.y })));
    if (b.isStatic) meta.cutOutline = rough.length === 1; // (a hole bites it as one outline: toys/wells.js)
    for (const k of ['shapeKind', 'width', 'height', 'radius']) delete meta[k]; // (saved as its parts: scene/serialize.js)
    delete meta.fireThick; // (how thick it is, for the fire model and its strength: heat.js thicknessOf works it out again)
    delete meta.fireThickOf;
    st.built = built;
    st.at = state.stepCounter;
    st.area = b.area;
    st.parts = polys.length;
    if (!from) onSurface(st, meta.pits, polys.coarse);
}

// b as it was before acid touched it (from: as for build)
function becomeWhole(b, st, from) {
    const meta = b.customMeta;
    if (st.whole.verts) {
        const keep = { friction: b.friction, frictionStatic: b.frictionStatic, restitution: b.restitution };
        const fixed = b.isStatic;
        const v = { x: b.velocity.x, y: b.velocity.y };
        const w = b.angularVelocity;
        if (fixed) ModelBody.setStatic(b, false);
        const density = b.density;
        const pts = st.whole.verts.map(p => baseToWorld(b, from, p));
        ModelBody.setParts(b, [b]);
        ModelBody.setVertices(b, pts); // (round its position: then moved to its middle)
        ModelBody.setPosition(b, baseToWorld(b, from, st.whole.off));
        ModelBody.setDensity(b, density);
        if (fixed) {
            ModelBody.setStatic(b, true);
            Object.assign(b, keep);
        }
        ModelBody.setVelocity(b, v);
        ModelBody.setAngularVelocity(b, w);
        rebuildBody(b);
        frameMoved(b, st.whole.off.x - st.off.x, st.whole.off.y - st.off.y, false);
        st.off = st.whole.off;
        for (const k of ['rough', 'cutOutline']) delete meta[k];
        Object.assign(meta, st.whole.keys);
        delete meta.fireThick;
        delete meta.fireThickOf;
    }
    st.built = null;
    st.area = b.area;
    st.parts = b.parts.length - 1;
}

// The pits on their faces moved in or out to where the face is now (the drawing puts them there; the way each
// faces stays as acid bit it)
function onSurface(st, pits, flat = FLAT) {
    if (!pits) return;
    const profiles = st.edges.map((e, i) => profileOf(e, st.built && st.built.bins[i], flat));
    for (const pit of pits) {
        const p = { ...pit, x: pit.x + st.off.x, y: pit.y + st.off.y };
        const i = faceOf(st, p);
        if (i < 0) continue;
        const e = st.edges[i];
        const s = Math.max(e.sa, Math.min(e.sb, -e.ny * p.x + e.nx * p.y));
        const c = e.c - depthAt(profiles[i], s);
        pit.x = -e.ny * s + e.nx * c - st.off.x;
        pit.y = e.nx * s + e.ny * c - st.off.y;
    }
}

// Makes b of these convex polygons (world points), its position the middle of their mass, moving as that point
// of it moved, its density and fixedness as they were, and builds its Box2D body again. Always a body of parts
// (one part too), as Matter makes them: b itself holds the outline round them all. (Also the Select tool's mirror:
// physics/transform.js.)
export function setShape(b, polys) {
    const keep = { friction: b.friction, frictionStatic: b.frictionStatic, restitution: b.restitution };
    const fixed = b.isStatic;
    const at = { x: b.position.x, y: b.position.y };
    const v = { x: b.velocity.x, y: b.velocity.y };
    const w = b.angularVelocity;
    if (fixed) ModelBody.setStatic(b, false); // (its own mass and density back, to make the parts with)
    const density = b.density;
    const opts = { friction: b.friction, frictionStatic: b.frictionStatic, restitution: b.restitution, isSensor: b.isSensor };
    const parts = polys.map(p => {
        const part = ModelBody.create({ ...opts, position: centroidOf(p), vertices: p, collisionFilter: { ...b.collisionFilter } });
        part.angle = part.anglePrev = b.angle;
        return part;
    });
    ModelBody.setParts(b, parts, false);
    const hull = Vertices.hull(parts.flatMap(part => part.vertices.map(c => ({ x: c.x, y: c.y }))));
    b.vertices = Vertices.create(hull, b);
    b.axes = Axes.fromVertices(b.vertices);
    ModelBody.setDensity(b, density);
    Bounds.update(b.bounds, b.vertices, b.velocity);
    if (fixed) {
        ModelBody.setStatic(b, true);
        Object.assign(b, keep);
    }
    ModelBody.setVelocity(b, { x: v.x - w * (b.position.y - at.y), y: v.y + w * (b.position.x - at.x) });
    ModelBody.setAngularVelocity(b, w);
    rebuildBody(b);
}

// ---- Eaten through -----------------------------------------------------------------------------------------
// b is worn through at the stretches `through.ks` of one face: it is cut across that face there, a hole HOLE px
// wide at each, and its pieces take its place, each worn as it was
function eatThrough(b, st, want, through) {
    const e = st.edges[through.e];
    const tx = -e.ny;
    const ty = e.nx;
    // The holes, joined where they meet, and the stretches between them
    const holes = [];
    for (const k of through.ks.sort((p, q) => p - q)) {
        const mid = e.so + (k + 0.5) * BIN;
        const lo = mid - Math.max(HOLE, BIN) / 2;
        const hi = mid + Math.max(HOLE, BIN) / 2;
        const last = holes[holes.length - 1];
        if (last && lo <= last.hi) last.hi = hi;
        else holes.push({ lo, hi });
    }
    const spans = [];
    let from = -Infinity;
    for (const h of holes) {
        spans.push([from, h.lo]);
        from = h.hi;
    }
    spans.push([from, Infinity]);
    const pits = inBase(st, b.customMeta.pits);
    const pieces = [];
    for (const [lo, hi] of spans) {
        let base = st.base;
        if (lo > -Infinity) base = clipHalf(base, -tx, -ty, -lo);
        if (base.length >= 3 && hi < Infinity) base = clipHalf(base, tx, ty, hi);
        if (!keep(base)) continue;
        // Its faces: those it keeps of b's go on with their stretches and wear, the cut ones are fresh
        const edges = edgesOf(base);
        const bins = edges.map(pe => {
            const i = st.edges.findIndex(se => se.nx * pe.nx + se.ny * pe.ny > 0.9999 && Math.abs(se.c - pe.c) < SAME_LINE);
            if (i < 0) return null;
            pe.so = st.edges[i].so;
            return want.bins[i];
        });
        const parts = shapeOf(base, edges, { bins });
        const { polys, rough } = outlined(parts);
        const built = { bins, off: middleOf(polys), floor: floorOf(edges, parts.profiles) };
        if (polys.reduce((sum, p) => sum + polyArea(p), 0) < PIECE_MIN) continue;
        const mine = pits.filter(p => {
            const s = tx * p.x + ty * p.y;
            return s >= lo && s <= hi;
        });
        pieces.push(pieceOf(b, st, { base, edges, built, polys, rough }, mine));
    }
    state.pendingDissolve.delete(b);
    if (pieces.length === 0) {
        state.pendingDissolve.add(b); // (all of it eaten: acid.js acidGone)
        return;
    }
    swapIn(b, pieces, [], false, list => consumeBodies(list, true));
    pieces.forEach(p => {
        restorePits(p, p.customMeta.pits);
        markEaten(p); // (Rewind and Retry keep how far it is eaten from now on, though no drop has bitten it yet)
    });
}

// A piece of b (not in the world yet), of `shape` (base frame, as b's): its position the middle of its mass,
// turned as b is, made of what b is made of and moving as that part of b moved. Its shape's data stays in b's
// base frame.
function pieceOf(b, st, shape, pits) {
    const mid = shape.built.off;
    const world = shape.polys.map(p => p.map(v => baseToWorld(b, st.off, v)));
    const at = baseToWorld(b, st.off, mid);
    const piece = Body.create({
        position: at, vertices: world[0], friction: b.friction, frictionStatic: b.frictionStatic,
        restitution: b.restitution, frictionAir: b.frictionAir, slop: b.slop, collisionFilter: { ...b.collisionFilter }
    });
    piece.angle = piece.anglePrev = b.angle;
    const density = b.isStatic ? (b._original && b._original.density) || piece.density : b.density;
    ModelBody.setDensity(piece, density);
    setShape(piece, world);
    if (b.isStatic) Body.setStatic(piece, true); // (what was fixed stays fixed)
    piece.friction = b.friction;
    piece.frictionStatic = b.frictionStatic;
    piece.restitution = b.restitution;
    piece.sleepThreshold = b.sleepThreshold;
    if (!b.isStatic) {
        const w = b.angularVelocity;
        Body.setVelocity(piece, { x: b.velocity.x - w * (at.y - b.position.y), y: b.velocity.y + w * (at.x - b.position.x) });
        Body.setAngularVelocity(piece, w);
        recordPoseSnapshot(piece);
    }
    const own = {
        id: piece.id, seed: st.seed, base: shape.base, edges: shape.edges, built: shape.built, off: mid, whole: { built: shape.built },
        at: state.stepCounter, area: piece.area, parts: shape.polys.length
    };
    const meta = { ...pieceMeta(b), derived: true, wasConsumed: true, etchShape: own };
    meta.melt = Math.max(0, 1 - piece.area / polyArea(shape.base)); // (how much of it is eaten: of its own part of b)
    if (b.isStatic) meta.cutFrom = b.customMeta.cutFrom || b.id; // (Rewind takes it away and brings b back)
    meta.rough = shape.rough.map(p => p.map(v => ({ x: v.x - mid.x, y: v.y - mid.y })));
    if (b.isStatic) meta.cutOutline = shape.rough.length === 1;
    meta.pits = pits.map(p => ({ ...p, x: p.x - mid.x, y: p.y - mid.y }));
    onSurface(own, meta.pits, shape.polys.coarse);
    piece.customMeta = meta;
    return piece;
}

// ---- Strokes ----------------------------------------------------------------------------------------------
// A stroke is eaten through where what its pits have eaten along a stretch of it (STROKE_BIN long, with its
// grain: GRAIN) is as deep as it is thick: it is cut there, a hole HOLE px long taken out of it, its torn ends frayed
function strokeEtch(b, meta) {
    const pits = meta.pits;
    if (!pits || pits.length === 0 || !(meta.thickness > 0)) return true;
    const now = state.stepCounter;
    const last = strokeLooked.has(b) ? strokeLooked.get(b) : -Infinity;
    if (now - last < RESHAPE_EVERY && now >= last) return true;
    strokeLooked.set(b, now);
    const span = spanOf(b, meta, 0);
    if (!span || !span.pts) return true;
    const sums = new Map();
    const at = new Map();
    for (const pit of pits) {
        const s = along(span, toWorld(b, pit));
        spread(sums, pit.area, s, span.lo, span.hi, 0, STROKE_BIN);
        at.set(pit, s);
    }
    let worst = null;
    let most = 0;
    sums.forEach((area, k) => {
        const d = (area / Math.max(1, Math.min(span.hi, (k + 1) * STROKE_BIN) - Math.max(span.lo, k * STROKE_BIN))) * grainOf(b.id, ALONG, k);
        if (d + THIN_MIN >= meta.thickness && d > most) {
            most = d;
            worst = k;
        }
    });
    if (worst === null) return true;
    if (now !== shapeStep) {
        shapeStep = now;
        shapesNow = 0;
    }
    if (shapesNow >= RESHAPES_AT_ONCE) return true;
    shapesNow++;
    const mid = (worst + 0.5) * STROKE_BIN;
    const lo = mid - HOLE / 2;
    const hi = mid + HOLE / 2;
    const cutsAt = [];
    if (lo - span.lo >= STROKE_PIECE_MIN) cutsAt.push(lo);
    if (span.hi - hi >= STROKE_PIECE_MIN) cutsAt.push(hi);
    state.pendingDissolve.delete(b);
    if (cutsAt.length === 0) {
        state.pendingDissolve.add(b); // (all of it eaten: acid.js acidGone)
        return true;
    }
    const cut = cutAcross(b, span, cutsAt, 0, true);
    if (!cut) return true;
    // The pieces either side of the hole stay; the one in it is eaten
    const runs = [];
    let from = span.lo;
    for (const c of cutsAt) {
        runs.push([from, c]);
        from = c;
    }
    runs.push([from, span.hi]);
    const kept = [];
    cut.pieces.forEach((piece, i) => {
        const [r0, r1] = runs[i];
        if (r0 >= lo - 1e-6 && r1 <= hi + 1e-6) return;
        if (b.isStatic) piece.customMeta.cutFrom = meta.cutFrom || b.id;
        strokeLooked.set(piece, now); // (it isn't looked at again for a while, as b wouldn't have been)
        piece.customMeta.pits = pits.filter(p => at.get(p) >= r0 && at.get(p) <= r1).map(p => ({ ...p, ...toLocal(piece, toWorld(b, p)) }));
        kept.push(piece);
    });
    swapIn(b, kept, [], false, list => consumeBodies(list, true));
    kept.forEach(p => {
        restorePits(p, p.customMeta.pits.length > 0 ? p.customMeta.pits : null);
        markEaten(p);
    });
    return true;
}

// px² of b before acid wore it (0: this module doesn't keep its shape). acid.js measures what is eaten against
// this, as it does a shrunk thing against its size before, so a worn thing isn't eaten faster as it goes
export function baseArea(b) {
    const st = b.customMeta && b.customMeta.etchShape;
    return st && st.id === b.id ? polyArea(st.base) : 0;
}

// (for the lab: the convex pieces and outline of b's shape now, in its frame)
export function etchShapeOf(b) {
    const st = b.customMeta && b.customMeta.etchShape;
    return { parts: partsOf(b).map(p => p.vertices.map(v => toLocal(b, v))), outline: b.customMeta.rough, st, inWorld: bodiesAndDrops().includes(b) };
}

// (for the lab: the steps a shape is built by)
export const etchShapeSteps = { shapeOf, outlined, loopOf, convexOf };
