// Turning a terrain plan into bodies: fixed strokes along the surface, made of the chosen surface, plus
// water (or lava) in its dips, loose sand on its crests, an ice lake's slab, snow on peaks, rubber on a stunt
// park's hump and the props: trees, rocks, crates, speed bumps, coal seams, TNT and glass, and a suspension
// bridge, all made of the game's materials.
import { Bodies, Body, Composite, Constraint, REALISTIC_DENSITY, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { recordPoseSnapshot } from '../physics/body-utils.js';
import { createPrimitiveShape, createStrokeRigidBody } from '../physics/factories.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { createDrop } from '../physics/drops/index.js';
import { MATERIALS, applyMaterial } from '../physics/materials.js';
import { GROUND_HALF, surfaceAt, tunnelHollow, tunnelPieces } from './generate.js';
import { applySurface, surfaceColor } from './surfaces.js';
import { countDrops } from '../physics/drops/index.js';

export const GROUND_THICKNESS = GROUND_HALF * 2; // thick enough that fast wheels don't tunnel through
export const GROUND_EPSILON = 2; // px the stroke may simplify away: hills stay round instead of angular
const CHUNK_POINTS = 25; // a stroke keeps at most 29 points, so long ground is split to keep its detail
const MAX_CHUNKS = 5;
const SLAB_THICKNESS = 12;

// A landscape brings at most this many drops, and none once the world already
// holds a lot of fluid
export const TERRAIN_DROP_BUDGET = 1000;
const GRAIN_BUDGET = 400; // of those, loose sand grains
const WORLD_FLUID_LIMIT = 4000; // (so a landscape brought past this leaves the world near the game's 5,000)
const BASE_SIZE = 14; // drops are sized like the liquid tool's at the default brush size (as kit.pool does)
const PROP_BUDGET = 25; // loose props (rocks, crates, TNT, glass) per landscape
const STRIP_THICKNESS = 10; // snow and rubber strips

// The ground along these points (left to right): a list of fixed stroke bodies whose ends overlap, so
// nothing catches on a seam. Each one carries customMeta.terrain, which the renderer fills under.
export function buildGround(points, surface, thickness = GROUND_THICKNESS) {
    if (points.length < 2) return [];
    // Few, long chunks for wide terrain rather than many short ones
    const per = Math.max(CHUNK_POINTS, Math.ceil((points.length - 1) / MAX_CHUNKS) + 1);
    const bodies = [];
    for (let start = 0; start < points.length - 1; start += per - 1) {
        const chunk = points.slice(start, start + per);
        if (chunk.length < 2) break;
        const body = createStrokeRigidBody(chunk, thickness, surfaceColor(surface), true, GROUND_EPSILON);
        if (!body) continue;
        applySurface(body, surface);
        bodies.push(body);
    }
    return bodies;
}

// The top of the ground under a circle of radius r centred at x: the highest point across its width
function groundTop(points, x, r) {
    let top = Infinity;
    for (const dx of [-r, 0, r]) {
        const y = surfaceAt(points, x + dx);
        if (y === null) return null;
        top = Math.min(top, y - GROUND_HALF);
    }
    return top;
}

const dropRadius = kind => BASE_SIZE * FLUID_TYPES[kind].radius;
const SAND_R = dropRadius('sand');

// Where a pond's drops go: rows from the bottom up to its water line, each a list of { x, y, kind }
function pondRows(points, pond) {
    const kind = pond.fluid || 'water';
    const r = dropRadius(kind);
    const step = r * 2 + 0.6;
    const rows = [];
    for (let y = pond.floorY - r - 1; y >= pond.waterY + r; y -= step) {
        const row = [];
        for (let x = pond.x0 + r; x <= pond.x1 - r; x += step) {
            const top = groundTop(points, x, r * 0.8);
            if (top !== null && y + r + 1 <= top) row.push({ x, y, kind });
        }
        if (row.length > 0) rows.push(row);
    }
    return rows;
}

// Where loose sand grains go: one row on the higher, gentler stretches of the surface
function looseSpots(points, budget) {
    const r = SAND_R;
    const step = r * 2 + 0.6;
    const ys = points.map(p => p.y);
    const high = Math.min(...ys);
    const low = Math.max(...ys);
    const crestLine = high + (low - high) * 0.6; // the upper part of the land gets the loose sand
    const spots = [];
    const x0 = points[0].x + r;
    const x1 = points[points.length - 1].x - r;
    // Spread thinner when the crests would take more than the budget
    let room = 0;
    for (let x = x0; x <= x1; x += step) {
        const y = surfaceAt(points, x);
        if (y !== null && y <= crestLine) room++;
    }
    const every = Math.max(1, Math.ceil(room / budget));
    let n = 0;
    for (let x = x0; x <= x1 && spots.length < budget; x += step) {
        const y = surfaceAt(points, x);
        if (y === null || y > crestLine) continue;
        if (n++ % every) continue;
        const slope = Math.abs((surfaceAt(points, x + 4) || y) - (surfaceAt(points, x - 4) || y)) / 8;
        if (slope > 0.65) continue; // past sand's angle of repose (about 33°) they would only slide off
        const top = groundTop(points, x, r);
        if (top !== null) spots.push({ x, y: top - r - 1, kind: 'sand' });
    }
    return spots;
}

// Where the top of the ground comes up to height y, walking from x towards dir (-1 left, 1 right)
function shore(points, x, y, dir) {
    const end = dir < 0 ? points[0].x : points[points.length - 1].x;
    for (; dir < 0 ? x > end : x < end; x += dir * 4) {
        const s = surfaceAt(points, x);
        if (s !== null && s - GROUND_HALF <= y) return x;
    }
    return end;
}

// A plan with its drops fitted into the budget: loose sand first, then each pond in whole rows from the
// bottom. A pond that can't be filled gets a lower water line, and an ice lake's slab comes down onto the
// water; a pond that gets no water at all is left out. Adds grains and water (the drops' spots) and
// partial (some water was left out). The ghost draws this, and buildTerrain builds it, so the two match.
export function fitPlan(plan, { loose = false } = {}) {
    const grains = loose && plan.points.length >= 2 ? looseSpots(plan.points, GRAIN_BUDGET) : [];
    let left = TERRAIN_DROP_BUDGET - grains.length;
    const ponds = [];
    const water = [];
    let partial = false;
    for (const pond of plan.ponds) {
        const rows = pondRows(plan.points, pond);
        const kept = [];
        for (const row of rows) {
            if (row.length > left) break;
            kept.push(row);
            left -= row.length;
        }
        if (kept.length < rows.length) partial = true;
        if (kept.length === 0) continue;
        kept.forEach(row => water.push(...row));
        if (kept.length === rows.length) {
            ponds.push(pond);
        } else {
            const top = kept[kept.length - 1];
            const r = dropRadius(pond.fluid || 'water');
            ponds.push({ ...pond, waterY: top[0].y - r - 0.5, x0: top[0].x - r, x1: top[top.length - 1].x + r });
        }
    }
    let slab = plan.slab;
    if (slab && plan.kind === 'icelake' && ponds.length > 0) {
        // The ice lies on the water, its ends running into the banks
        const lake = ponds[0];
        const y = lake.waterY - SLAB_THICKNESS / 2;
        const mid = (lake.x0 + lake.x1) / 2;
        slab = { x0: shore(plan.points, mid, y, -1) - 18, x1: shore(plan.points, mid, y, 1) + 18, y };
    }
    return { ...plan, ponds, slab, grains, water, partial };
}

// The fixed slab of ice over a lake: no earth under it, so it isn't filled
function buildSlab(slab) {
    const body = createStrokeRigidBody([{ x: slab.x0, y: slab.y }, { x: slab.x1, y: slab.y }], SLAB_THICKNESS, surfaceColor('ice'), true, GROUND_EPSILON);
    if (!body) return null;
    body.customMeta.terrain = { fill: false };
    return applySurface(body, 'ice');
}

function fluidsInWorld() {
    return countDrops(meta => !meta.consumed);
}

// A thin fixed strip lying on the ground, not filled under: snow along a mountain's peaks, rubber on a
// stunt park's hump
function buildStrip(strip) {
    const top = strip.points.map(p => ({ x: p.x, y: p.y - GROUND_HALF + STRIP_THICKNESS / 2 - 2 }));
    return buildGround(top, strip.surface, STRIP_THICKNESS).map(body => {
        body.customMeta.terrain.fill = false;
        return body;
    });
}

// Trees are scenery: fixed, and things pass through them (a car isn't stopped dead by a trunk), but heat
// still reaches them, so they burn. Leaves keep their own green over wood's colour, saved and loaded too.
export function setScenery(body) {
    body.isSensor = true;
    body.parts.forEach(part => { part.isSensor = true; });
    body.customMeta.scenery = true;
    return body;
}

const LEAVES = ['#15803d', '#16a34a', '#166534'];
const PALM_LEAF = '#65a30d';

function wood(body, leaf = null) {
    if (!body) return null;
    applyMaterial(body, 'wood');
    if (leaf) {
        body.customMeta.leaf = true;
        body.customMeta.color = leaf;
    }
    return setScenery(body);
}

const woodStroke = (pts, thickness, leaf = null) => wood(createStrokeRigidBody(pts, thickness, MATERIALS.wood.color, true), leaf);
const leafBall = (x, y, r, leaf) => wood(createPrimitiveShape('circle', x, y, r * 2, r * 2, leaf, true), leaf);

// An upward triangle whose base is centred on (x, y): the factory's triangles point left, so it is turned
function leafTier(x, y, R, leaf) {
    const body = createPrimitiveShape('triangle', x, y - R / 2, R / 0.58, R / 0.58, leaf, true);
    if (body) Body.setAngle(body, -Math.PI / 6);
    return wood(body, leaf);
}

function tree(p) {
    const top = p.y - p.h;
    return [
        woodStroke([{ x: p.x, y: p.y + 6 }, { x: p.x, y: top }], 8),
        leafBall(p.x - p.r * 0.75, top + p.r * 0.15, p.r * 0.72, LEAVES[1]),
        leafBall(p.x + p.r * 0.75, top + p.r * 0.2, p.r * 0.68, LEAVES[2]),
        leafBall(p.x, top - p.r * 0.35, p.r, LEAVES[0])
    ];
}

function pine(p) {
    const base = p.y - p.h * 0.22;
    const low = p.h * 0.34;
    const high = p.h * 0.26;
    return [
        woodStroke([{ x: p.x, y: p.y + 6 }, { x: p.x, y: base - low * 0.5 }], 7),
        leafTier(p.x, base, low, LEAVES[2]),
        leafTier(p.x, base - low * 0.8, high, LEAVES[0])
    ];
}

function palm(p) {
    const tx = p.x + p.lean * p.h;
    const ty = p.y - p.h;
    const trunk = woodStroke([{ x: p.x, y: p.y + 6 }, { x: p.x + p.lean * p.h * 0.35, y: p.y - p.h * 0.5 }, { x: tx, y: ty }], 7);
    // Fronds fan out from the top and droop at their tips
    const fronds = [-2.8, -2.2, -1.57, -0.95, -0.35].map(a => {
        const len = 34 + Math.abs(Math.cos(a)) * 8;
        const dx = Math.cos(a);
        return woodStroke([
            { x: tx, y: ty },
            { x: tx + dx * len * 0.55, y: ty + Math.sin(a) * len * 0.55 - 4 },
            { x: tx + dx * len, y: ty + Math.sin(a) * len * 0.4 + len * 0.3 }
        ], 5, PALM_LEAF);
    });
    return [trunk, ...fronds];
}

// A loose block of a material resting on the ground at x (above the highest point under it)
function looseBlock(points, kind, x, w, h, material, angle = 0) {
    const reach = Math.max(w, h) * 0.56; // a little past the factory's pentagon radius, whatever its turn
    const top = groundTop(points, x, reach);
    if (top === null) return null;
    const body = createPrimitiveShape(kind, x, top - reach - 1, w, h, MATERIALS[material].color, false);
    if (!body) return null;
    applyMaterial(body, material);
    if (angle) Body.setAngle(body, angle);
    return body;
}

// A rubber hump across a road
function bump(points, p) {
    const at = x => surfaceAt(points, x) - GROUND_HALF;
    const pts = [{ x: p.x - p.w / 2, y: at(p.x - p.w / 2) + 4 }, { x: p.x, y: at(p.x) - 4 }, { x: p.x + p.w / 2, y: at(p.x + p.w / 2) + 4 }];
    const body = createStrokeRigidBody(pts, 10, MATERIALS.rubber.color, true);
    return body ? applyMaterial(body, 'rubber') : null;
}

// Coal blocks set into a mountain face, one after another down the slope, poking out of the stone
function coalSeam(points, p) {
    const blocks = [];
    const dir = (surfaceAt(points, p.x + 6) || 0) > (surfaceAt(points, p.x - 6) || 0) ? 1 : -1; // downhill
    for (let i = 0, x = p.x; i < p.n; i++) {
        const y = surfaceAt(points, x);
        const ahead = surfaceAt(points, x + 6);
        const behind = surfaceAt(points, x - 6);
        if (y === null || ahead === null || behind === null) break;
        const angle = Math.atan2(ahead - behind, 12);
        const body = createPrimitiveShape('rectangle', x, y - 2, 24, 14, MATERIALS.coal.color, true);
        if (!body) break;
        Body.setAngle(body, angle);
        blocks.push(applyMaterial(body, 'coal'));
        x += dir * 23 * Math.cos(angle);
    }
    return blocks;
}

// The plan's props as bodies, one list per prop (a tree is its trunk and leaves), loose ones (rocks,
// crates, TNT, glass) within the budget
function buildProps(plan) {
    const props = [];
    let loose = 0;
    for (const p of plan.props || []) {
        let bodies;
        if (p.type === 'tree') bodies = tree(p);
        else if (p.type === 'pine') bodies = pine(p);
        else if (p.type === 'palm') bodies = palm(p);
        else if (p.type === 'bump') bodies = [bump(plan.points, p)];
        else if (p.type === 'coal') bodies = coalSeam(plan.points, p);
        else if (loose < PROP_BUDGET) {
            loose++;
            if (p.type === 'rock') bodies = [looseBlock(plan.points, 'pentagon', p.x, p.s, p.s, 'stone', p.angle)];
            else if (p.type === 'tnt') bodies = [looseBlock(plan.points, 'rectangle', p.x, p.s, p.s, 'tnt')];
            else if (p.type === 'glass') bodies = [looseBlock(plan.points, 'rectangle', p.x, p.w, p.h, 'glass')];
            else bodies = [looseBlock(plan.points, 'rectangle', p.x, p.s, p.s, 'wood')];
        }
        if (!bodies || bodies.some(b => !b)) continue; // all of a prop or none of it
        props.push(bodies);
    }
    return props;
}

// ---- The suspension bridge --------------------------------------------------------------------------
const PLANK_T = 12; // deck plank thickness (the factory's smallest rectangle)
const PLANK_GAP = 3;
const MAX_PLANKS = 20;
const TOWER_H = 110;
const TOWER_INSET = 14; // px the towers stand back from the cliff edges
const CABLE_R = 4;
const CABLE_CLEAR = 30; // px the cable's lowest point stays above the deck
const STEEL = '#94a3b8';
const HANGER = '#cbd5e1';
const HANGER_BREAK = 30; // px a hanger may stretch before it snaps (a joint made breakable snaps at 18)

const rot = (v, a) => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });
const offset = (body, p) => ({ x: p.x - body.position.x, y: p.y - body.position.y });

function link(bodyA, pointA, bodyB, pointB, length, meta, stiffness = 0.9) {
    return Constraint.create({ bodyA, pointA, bodyB, pointB, length, stiffness, damping: 0.05, customMeta: meta });
}

// Two wooden towers on the cliff edges, a deck of loose wooden planks hung between them, and a steel cable
// sagging from tower top to tower top with hangers down to the deck. The planks and cable share one
// collision group, so they don't jam on each other. The towers are scenery (cars pass them) but hold
// everything up: burn one and its side of the bridge falls. Hangers snap under too much weight.
function buildBridge(br) {
    const dx = br.x1 - br.x0;
    const dy = br.y1 - br.y0;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const u = { x: dx / len, y: dy / len };
    const n = Math.max(3, Math.min(MAX_PLANKS, Math.round(len / 44)));
    const step = len / n;
    const plankLen = step - PLANK_GAP;
    const group = state.nextCollisionGroup--;
    const grouped = b => {
        b.collisionFilter.group = group;
        b.parts.forEach(p => { p.collisionFilter.group = group; });
        return b;
    };
    const constraints = [];

    const tower = (x, yTop) => wood(createStrokeRigidBody([{ x, y: yTop + 6 }, { x, y: yTop - TOWER_H }], 10, MATERIALS.wood.color, true));
    const left = tower(br.x0 - TOWER_INSET, br.y0);
    const right = tower(br.x1 + TOWER_INSET, br.y1);
    if (!left || !right) return null;

    // The deck: its top runs from one cliff top to the other
    const along = s => ({ x: br.x0 + u.x * s, y: br.y0 + u.y * s });
    const down = rot({ x: 0, y: PLANK_T / 2 }, angle);
    const planks = [];
    for (let i = 0; i < n; i++) {
        const c = along(step * (i + 0.5));
        const body = createPrimitiveShape('rectangle', c.x + down.x, c.y + down.y, plankLen, PLANK_T, MATERIALS.wood.color, false);
        if (!body) return null;
        applyMaterial(body, 'wood');
        Body.setAngle(body, angle);
        planks.push(grouped(body));
    }
    // Each plank's end corners (top, bottom), as offsets from its centre in the world's frame
    const corner = (end, side) => rot({ x: (end * plankLen) / 2, y: (side * PLANK_T) / 2 }, angle);
    const hidden = { jointType: 'chain', hidden: true };
    for (let i = 0; i + 1 < n; i++) {
        for (const side of [-1, 1]) constraints.push(link(planks[i], corner(1, side), planks[i + 1], corner(-1, side), PLANK_GAP, { ...hidden }));
    }
    // The end planks hang from the towers, top and bottom corners
    for (const side of [-1, 1]) {
        const a = planks[0];
        const z = planks[n - 1];
        const pa = corner(-1, side);
        const pz = corner(1, side);
        constraints.push(link(a, pa, left, offset(left, { x: a.position.x + pa.x, y: a.position.y + pa.y }), 0, { ...hidden }, 1));
        constraints.push(link(z, pz, right, offset(right, { x: z.position.x + pz.x, y: z.position.y + pz.y }), 0, { ...hidden }, 1));
    }

    // The cable: a sag from tower top to tower top, its lowest point CABLE_CLEAR above the middle of the deck
    const a = { x: left.position.x, y: br.y0 - TOWER_H };
    const b = { x: right.position.x, y: br.y1 - TOWER_H };
    const midDeck = (br.y0 + br.y1) / 2;
    const sag = midDeck - CABLE_CLEAR - (a.y + b.y) / 2;
    const m = Math.max(5, Math.min(14, Math.round(len / 50)));
    const nodes = [];
    for (let k = 1; k <= m; k++) {
        const t = k / (m + 1);
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t + sag * 4 * t * (1 - t);
        const node = Bodies.circle(x, y, CABLE_R, {
            friction: 0.4,
            frictionAir: 0.02,
            density: REALISTIC_DENSITY,
            customMeta: { color: STEEL, isChainNode: true, radius: CABLE_R }
        });
        recordPoseSnapshot(node);
        nodes.push(grouped(setScenery(node)));
    }
    const steel = { jointType: 'chain', color: STEEL };
    const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    constraints.push(link(nodes[0], { x: 0, y: 0 }, left, offset(left, a), dist(nodes[0].position, a), { ...steel }));
    for (let k = 0; k + 1 < m; k++) constraints.push(link(nodes[k], { x: 0, y: 0 }, nodes[k + 1], { x: 0, y: 0 }, dist(nodes[k].position, nodes[k + 1].position), { ...steel }));
    constraints.push(link(nodes[m - 1], { x: 0, y: 0 }, right, offset(right, b), dist(nodes[m - 1].position, b), { ...steel }));

    // Hangers from every other cable node straight down to the plank under it
    for (let k = 0; k < m; k += 2) {
        const node = nodes[k];
        const s = (node.position.x - br.x0) / u.x;
        const i = Math.max(0, Math.min(n - 1, Math.floor(s / step)));
        const plank = planks[i];
        const across = s - step * (i + 0.5); // along the plank from its centre
        const at = rot({ x: Math.max(-plankLen / 2 + 2, Math.min(plankLen / 2 - 2, across)), y: -PLANK_T / 2 }, angle);
        const top = { x: plank.position.x + at.x, y: plank.position.y + at.y };
        constraints.push(link(node, { x: 0, y: 0 }, plank, at, dist(node.position, top),
            { jointType: 'chain', color: HANGER, breakStress: HANGER_BREAK }, 0.7));
    }
    return { fixed: [left, right], loose: [...planks, ...nodes], constraints };
}

// ---- Tunnels -------------------------------------------------------------------------------------------
// The ground with a tunnel through it: the land either side, a straight floor from portal to portal (which
// carries the tunnel's hollow, drawn in shadow), the rock over the tunnel (filled down to the ceiling, not to
// the bottom) and the ceiling itself, a stroke with no fill. Shapes the renderer needs are kept in the
// body's own frame (customMeta.terrain.below and .hollow), so they move with it and survive saving.
function buildTunnelGround(points, t, surface) {
    const { left, cap, right } = tunnelPieces(points, t);
    const [a, b] = t.ceiling;
    const ceilAt = x => a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    const local = (body, p) => ({ x: p.x - body.position.x, y: p.y - body.position.y });
    const rock = buildGround(cap, surface).map(body => {
        // The chunk's ends, from its points (it is not turned)
        const xs = body.customMeta.localPoints.map(p => p.x + body.position.x);
        const x0 = Math.min(...xs);
        const x1 = Math.max(...xs);
        body.customMeta.terrain.below = [local(body, { x: x1, y: ceilAt(x1) }), local(body, { x: x0, y: ceilAt(x0) })];
        return body;
    });
    const floor = buildGround(t.floor.map(p => ({ ...p })), surface);
    const hollow = tunnelHollow(points, t);
    floor.forEach(body => { body.customMeta.terrain.hollow = hollow.map(p => local(body, p)); });
    const ceiling = buildGround(t.ceiling.map(p => ({ ...p })), surface).map(body => {
        body.customMeta.terrain.fill = false;
        body.customMeta.terrain.ceiling = true;
        return applySurface(body, surface); // a ceiling under Earth or Sand is plain rock-coloured
    });
    return [...buildGround(left, surface), ...floor, ...buildGround(right, surface), ...rock, ...ceiling];
}

// Everything a fitted plan (see fitPlan) needs. ground: the fixed ground, slab and strips (checked for overlap
// before building); drops: water, lava and sand; props: trees, rocks and the rest, a list of bodies for each
// (so a tree can be left out whole if it would land in something); bridge: { fixed, loose, constraints } or
// null; note: why some water was left out
export function buildTerrain(plan, surface) {
    const ground = plan.tunnel ? buildTunnelGround(plan.points, plan.tunnel, surface) : buildGround(plan.points, surface);
    if (plan.slab) {
        const slab = buildSlab(plan.slab);
        if (slab) ground.push(slab);
    }
    for (const strip of plan.strips || []) ground.push(...buildStrip(strip));
    const grains = plan.grains || [];
    const water = plan.water || [];
    let drops = [];
    let note = null;
    if (grains.length + water.length > 0 && fluidsInWorld() > WORLD_FLUID_LIMIT) {
        note = 'The world already holds a lot of water and sand, so this one comes dry';
    } else {
        drops = [...grains, ...water].map(p => createDrop(p.x, p.y, p.kind, dropRadius(p.kind)));
        if (plan.partial) note = 'Big ponds are only partly filled, to keep the game smooth';
    }
    const bridge = plan.bridge ? buildBridge(plan.bridge) : null;
    return { ground, drops, props: buildProps(plan), bridge, note };
}
