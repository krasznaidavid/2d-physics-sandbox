// The hammer: click something to hit it there. It breaks the way its material breaks (glass cracks out from the
// blow, wood splinters along the grain, stone and ice crumble into chunks: physics/fracture.js), and the pieces fly
// a little from the blow. Burning or charred wood breaks as any blow breaks it (materials.js shatter): along its
// weakest, charred cells, or crumbling into chunks and cinders. Metal doesn't break: it rings and is knocked.
// Rubber bounces off, a balloon pops, and something fixed only thuds. One blow is one undo step, as a cut is
// (tools/swap.js).
import { playBurst, playFxNote } from '../audio/audio.js';
import { Body, Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { wakeBody } from '../physics/body-utils.js';
import { breakInCells, charBlow, crumbleChar } from '../physics/burning.js';
import { burnsInCells } from '../physics/grid.js';
import { BREAK_NOTES, breakDebris, breakPattern, piecesOf, rng } from '../physics/fracture.js';
import { popBalloon } from '../physics/materials.js';
import { getUserBodyAtPoint } from '../physics/queries.js';
import { kindOf } from '../matter/registry.js';
import { burstSparks } from '../toys/common.js';
import { newRecord, pushRecord, retire, swapBody, workable } from './swap.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

const KNOCK = 3.5; // px a step: how hard a blow knocks a thing it doesn't break...
const BOUNCE = 8; // ...rubber
const SCATTER = 2.5; // ...and the pieces of a thing it breaks, at most

export const blows = []; // { x, y, life }: where the hammer came down lately (render/workshop.js draws the rings)

// Knock b away from the blow at pt by `speed` px a step
function knock(b, pt, speed) {
    let dx = b.position.x - pt.x;
    let dy = b.position.y - pt.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) {
        dx = 0;
        dy = 1;
    } else {
        dx /= d;
        dy /= d;
    }
    wakeBody(b);
    Body.setVelocity(b, { x: b.velocity.x + dx * speed, y: b.velocity.y + dy * speed });
    Body.setAngularVelocity(b, b.angularVelocity + (Math.random() - 0.5) * 0.08);
}

// Burning or charred wood under the blow breaks the fire's way (burning.js): one burning in its cells cracks along
// its weakest cells, charred wood crumbles. Those make their pieces themselves: what they made and took away goes into
// rec. False if b isn't such a thing (or doesn't break there).
function breakByFire(b, pt, rec) {
    const inCells = burnsInCells(b);
    if (!inCells && charBlow(b, pt) <= 0) return false;
    const before = new Set(bodiesAndDrops());
    const joints = Composite.allConstraints(world).filter(c => c.bodyA === b || c.bodyB === b);
    const hot = b.customMeta.burning;
    // (breaking in its cells cracks them through on b itself: kept as they were, for Undo to put b back whole)
    const g = b._grid;
    const was = g && { state: g.state.slice(), gone: g.gone };
    if (!(inCells && breakInCells(b, pt))) {
        if (charBlow(b, pt) <= 0) return false;
        crumbleChar(b, pt);
    }
    if (was && b._grid === g) {
        g.state.set(was.state);
        g.gone = was.gone;
    }
    if (!b.customMeta.consumed) return false;
    retire(rec.made, rec.gone, b);
    for (const x of bodiesAndDrops()) if (!before.has(x)) rec.made.add(x);
    const still = new Set(Composite.allConstraints(world));
    joints.forEach(c => { if (!still.has(c)) retire(rec.madeJoints, rec.lostJoints, c); });
    if (hot) burstSparks(pt.x, pt.y, 14, ['#fde68a', '#fb923c', '#f97316', '#ffffff'], 4);
    return true;
}

// One blow at pt, into rec. Returns true if it hit anything.
function hit(pt, rec) {
    const b = getUserBodyAtPoint(pt, true);
    if (!b || !b.customMeta || b.customMeta.isArenaBound) return false;
    const meta = b.customMeta;
    const name = meta.material || 'plain';
    const color = meta.color || '#a78bfa';
    blows.push({ x: pt.x, y: pt.y, life: 1 });
    if (state.challenge && meta.levelLocked) {
        playBurst('pop');
        return true;
    }
    const struck = kindOf(meta.material).struck; // (what a blow does to it: js/matter/solids.js)
    if (struck === 'pops') { // (balloons)
        popBalloon(b);
        return true;
    }
    if (b.isStatic || !workable(b, 0)) {
        // Fixed things, jelly, liquid, ropes, the ball: a knock and a thud
        if (!b.isStatic) knock(b, pt, KNOCK);
        breakDebris(name, pt, color, null, 0.3);
        playFxNote('C3', 0.35, 60);
        return true;
    }
    if (struck === 'rings') { // (metal)
        burstSparks(pt.x, pt.y, 10, ['#fde047', '#fb923c', '#ffffff'], 4);
        playFxNote('A5', 0.5, 40);
        playFxNote('E6', 0.3, 40);
        knock(b, pt, KNOCK);
        return true;
    }
    if (struck === 'bounces') { // (rubber)
        playFxNote('G3', 0.4, 60);
        knock(b, pt, BOUNCE);
        return true;
    }
    if (breakByFire(b, pt, rec)) {
        playFxNote('D3', 0.4, 60);
        playBurst('crack');
        return true;
    }
    let pull = { x: b.position.x - pt.x, y: b.position.y - pt.y };
    const len = Math.hypot(pull.x, pull.y);
    pull = len > 1 ? { x: pull.x / len, y: pull.y / len } : { x: 0, y: 1 };
    const rand = rng(b.id * 5.3 + state.stepCounter);
    const { polys, lines } = breakPattern(b, pt, pull, rand);
    if (polys.length < 2) {
        // Too small to break: knocked away
        knock(b, pt, KNOCK);
        breakDebris(name, pt, color, null, 0.3);
        playFxNote('C4', 0.3, 60);
        return true;
    }
    const pieces = piecesOf(b, polys, lines, rand);
    swapBody(b, pieces, rec);
    pieces.forEach(p => {
        const d = Math.hypot(p.position.x - pt.x, p.position.y - pt.y);
        knock(p, pt, SCATTER * Math.max(0.3, 1 - d / 120) * (0.6 + rand() * 0.4));
    });
    const size = Math.max(b.bounds.max.x - b.bounds.min.x, b.bounds.max.y - b.bounds.min.y);
    breakDebris(name, pt, color, null, Math.min(1.6, 0.5 + size / 80));
    const [n1, n2] = BREAK_NOTES[name] || BREAK_NOTES.plain;
    playFxNote(n1, 0.45, 50);
    playFxNote(n2, 0.35, 50);
    playBurst('crack');
    return true;
}

// The hammer comes down at each of these points (one per kaleidoscope copy), as one undo step
export function hammerAt(points) {
    const rec = newRecord();
    let any = false;
    for (const pt of points) any = hit(pt, rec) || any;
    pushRecord(rec);
    return any;
}
