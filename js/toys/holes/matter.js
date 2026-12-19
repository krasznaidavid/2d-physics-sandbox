// Making matter out of nothing: what a white hole pours out and what a hole spits back.
import { Body } from '../../core/engine.js';
import { getCommonBodyOptions } from '../../physics/factories.js';
import { FLUID_TYPES } from '../../physics/fluids.js';
import { createDrop } from '../../physics/drops/index.js';
import { centroidOf } from '../../physics/fracture.js';
import { MATERIALS, applyMaterial } from '../../physics/materials.js';

// A loose chunk of about `area` px² of a material around (x, y), not yet in the world. A material that
// isn't one (a meal's 'plain', say) gives a plain chunk in `color`. rand: a function giving numbers from 0
// to 1 (physics/fracture.js rng(seed) gives one that repeats). The chunk counts as a broken-off piece: a
// level's Retry clears it, Rewind takes it away again, and a save keeps its shape.
export function makeChunk(material, area, x, y, color = '#a78bfa', rand = Math.random) {
    const corners = 5 + Math.floor(rand() * 3);
    const turn = rand() * Math.PI * 2;
    const pts = [];
    for (let i = 0; i < corners; i++) {
        const a = turn + ((i + 0.15 + rand() * 0.7) / corners) * Math.PI * 2;
        pts.push({ x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10 });
    }
    const body = Body.create({ ...getCommonBodyOptions(color), position: centroidOf(pts), vertices: pts });
    const k = Math.sqrt(Math.max(12, area) / body.area);
    Body.scale(body, k, k);
    Body.setPosition(body, { x, y });
    if (MATERIALS[material]) applyMaterial(body, material);
    body.customMeta = { ...body.customMeta, derived: true, wasConsumed: true };
    return body;
}

// A drop of a liquid (or a grain of sand) at (x, y), not yet in the world; null for a kind there isn't.
// Like a chunk, it goes with Retry and Rewind.
export function makeDrop(kind, x, y, r = 4.2) {
    if (!FLUID_TYPES[kind]) return null;
    const drop = createDrop(x, y, kind, r);
    drop.customMeta.derived = true;
    drop.customMeta.wasConsumed = true;
    return drop;
}
