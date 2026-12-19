// What the cutting tools (laser cutter, drill, hammer) share: putting a body's pieces in its place, with what it
// carried, as one undo step. Each piece moves as that part of the body was moving; the joints that held the body
// hold the piece their end is on (or go, if that spot is gone); its rockets go on the piece under them. The body
// is taken out as consumed, so Rewind brings it back and takes the pieces away (derived, wasConsumed); a fixed
// one is noted for Rewind as a hole's bite is (toys/holes/ground.js). A piece of something burning or hot takes over
// its cells where it lies (physics/grid.js inheritCells): a piece with fire in it burns on, char stays char.
import { Composite, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { markTakenAway } from '../physics/burning.js';
import { inheritCells } from '../physics/grid.js';
import { thicknessOf } from '../physics/heat.js';
import { MATERIALS, kindle } from '../physics/materials.js';
import { consumeBodies } from '../toys/common.js';
import { noteFixedSwap } from '../toys/holes/ground.js';
import { carryMotion, reattach } from '../toys/wells.js';

// What one use of a tool changed: bodies, joints and rockets it made, and those it took away. Something made and
// taken away again in the same use (a piece cut again by a kaleidoscope copy) is in neither.
export function newRecord() {
    return {
        made: new Set(), gone: [], madeJoints: new Set(), lostJoints: [], madeRockets: new Set(), lostRockets: [],
        madeJellies: new Set(), lostJellies: [] // (a jelly the laser cut in two: the jelly, and its pieces)
    };
}

export function retire(set, list, x) {
    if (set.has(x)) set.delete(x);
    else list.push(x);
}

// The record as one undo step (editing.js puts the bodies back and takes the pieces away). False if nothing changed.
export function pushRecord(rec) {
    if (rec.made.size + rec.gone.length + rec.lostJoints.length + rec.madeJoints.size + rec.lostJellies.length === 0) return false;
    markTakenAway(rec.lostJoints); // (cut or broken off: not fire's to put back, physics/burning.js)
    state.actionHistory.push({
        bodies: [...rec.made],
        constraints: [...rec.madeJoints],
        jellyGroups: [...rec.madeJellies],
        thrusters: [...rec.madeRockets],
        deleted: { bodies: rec.gone, constraints: rec.lostJoints, jellyGroups: rec.lostJellies, thrusters: rec.lostRockets }
    });
    return true;
}

export function distToSegment(p, a, b) {
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const l2 = ex * ex + ey * ey;
    const k = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
    return Math.hypot(p.x - a.x - ex * k, p.y - a.y - ey * k);
}

export function insideConvex(v, p) {
    let sign = 0;
    for (let i = 0; i < v.length; i++) {
        const a = v[i];
        const b = v[(i + 1) % v.length];
        const s = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
        if (s === 0) continue;
        if (sign === 0) sign = s;
        else if (s !== sign) return false;
    }
    return true;
}

// How far point p is from body b: 0 inside it
export function distToBody(b, p) {
    let best = Infinity;
    for (const part of b.parts.length > 1 ? b.parts.slice(1) : [b]) {
        const v = part.vertices;
        if (insideConvex(v, p)) return 0;
        for (let i = 0; i < v.length; i++) best = Math.min(best, distToSegment(p, v[i], v[(i + 1) % v.length]));
    }
    return best;
}

export function toLocal(body, p) {
    const dx = p.x - body.position.x;
    const dy = p.y - body.position.y;
    const cos = Math.cos(-body.angle);
    const sin = Math.sin(-body.angle);
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

// A rocket on b goes on the piece its mount is on (within a few px)
function moveRockets(b, pieces, rec) {
    for (const t of state.thrusters.filter(r => r.body === b)) {
        retire(rec.madeRockets, rec.lostRockets, t);
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        const at = { x: b.position.x + t.localPos.x * cos - t.localPos.y * sin, y: b.position.y + t.localPos.x * sin + t.localPos.y * cos };
        const dir = { x: t.localDir.x * cos - t.localDir.y * sin, y: t.localDir.x * sin + t.localDir.y * cos };
        let best = null;
        let bestDist = 6;
        for (const piece of pieces) {
            const d = distToBody(piece, at);
            if (d < bestDist) {
                bestDist = d;
                best = piece;
            }
        }
        if (!best) continue;
        const c2 = Math.cos(-best.angle);
        const s2 = Math.sin(-best.angle);
        const moved = { ...t, body: best, localPos: toLocal(best, at), localDir: { x: dir.x * c2 - dir.y * s2, y: dir.x * s2 + dir.y * c2 } };
        rec.madeRockets.add(moved);
        state.thrusters.push(moved);
    }
}

// Put pieces in b's place (they are not in the world yet), into rec
// Each piece takes over b's cells where it lies, and burns on if fire was in them (or, b burning as a whole, if b
// was). The piece's meta came from b's, burning and all: without this it would say it burns while no fire ran it.
// The ash and charcoal b still owed (burning.js) are shared out by area, not owed again by every piece. A piece too
// small to hold cells burns as long as its own thickness lets it (a thin sliver off a log doesn't burn as long as
// the log); one that holds cells keeps b's time, as a piece the fire itself cuts off does (burning.js).
function carryFire(b, pieces) {
    const meta = b.customMeta;
    const area = pieces.reduce((sum, p) => sum + p.area, 0) || 1;
    const mat = MATERIALS[meta.material];
    for (const p of pieces) {
        const pm = p.customMeta;
        if (meta.ashDue) pm.ashDue = meta.ashDue * p.area / area;
        if (meta.charDue) pm.charDue = meta.charDue * p.area / area;
        const got = inheritCells(p, b);
        pm.burning = false;
        pm.fireStrength = 0;
        pm.fireSize = 0;
        if (!meta.burning || (got && !got.lit)) continue;
        const heat = pm.heat;
        const hottest = pm.hottest;
        let total = meta.burnTotal || 0;
        let left = got ? got.fuel * total : meta.burnLeft;
        if (!got && total > 0 && mat && mat.burnTime) {
            const own = Math.min(total, mat.burnTime * thicknessOf(p, false));
            left = own * Math.max(0, meta.burnLeft) / total;
            total = own;
        }
        kindle(p, { heat: meta.heat, strength: meta.fireStrength, core: meta.core, burnTotal: total, burnLeft: Math.max(1e-3, left) });
        if (got) {
            // (kindle sets its heat as a whole: the cells it took over hold it instead)
            pm.heat = heat;
            pm.hottest = hottest;
        }
    }
}

export function swapBody(b, pieces, rec) {
    const meta = b.customMeta;
    pieces.forEach(p => {
        if (!b.isStatic) carryMotion(b, p);
        p.customMeta = { ...p.customMeta, color: meta.color, wasConsumed: true, derived: true };
    });
    carryFire(b, pieces);
    const joints = Composite.allConstraints(world).filter(c => c.bodyA === b || c.bodyB === b);
    const moved = joints.map(c => reattach(c, [b], pieces)).filter(Boolean);
    joints.forEach(c => retire(rec.madeJoints, rec.lostJoints, c));
    moved.forEach(c => rec.madeJoints.add(c));
    moveRockets(b, pieces, rec);
    consumeBodies([b], true);
    retire(rec.made, rec.gone, b);
    if (pieces.length > 0) worldAdd([...pieces, ...moved]);
    if (b.isStatic) noteFixedSwap([b], pieces, moved); // (Rewind puts it back whole)
    pieces.forEach(p => rec.made.add(p));
}

// Can a tool cut, drill or break b? Not liquid, jelly, rope beads, the golden ball, terrain, cars, note blocks,
// spikes, magnets and fans, pulley wheels (docs/pulleys.md: so swapBody never has a rope threaded over b), a level's
// own pieces, or crumbs.
export function workable(b, least = 20) {
    const m = b.customMeta;
    if (!m || m.isArenaBound || m.consumed || m.isFluid || m.isJellyNode || m.isChainNode || m.isHero) return false;
    if (m.terrain || m.scenery || m.car || m.carLook || m.note || m.hazard || m.magnet || m.fan || m.dispenser || m.gadget || m.pulleyWheel || b.isSensor) return false;
    return !(state.challenge && m.levelLocked) && b.area >= least;
}
