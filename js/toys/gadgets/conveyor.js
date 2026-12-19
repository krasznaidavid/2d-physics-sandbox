// Conveyors (docs/level-elements.md, section 2): a fixed bar dragged out like a wall, whose surface runs round it at
// its speed (px a step; positive: clockwise on screen, so its top carries things right and its underside left, as a
// belt round two rollers does). Box2D carries the bodies on it: the bar's surface speed (Body.setSurfaceSpeed, its
// shapes' tangent speed), so friction does it, and a light box slides where a heavy one is carried. Drops and grains are
// the liquid solver's, not Box2D's: each step the drops touching a belt's top or underside are nudged towards its speed
// along it (carryDrops).
// customMeta.gadget = { kind: 'conveyor', speed }. Its body's surface speed is made from that each step it differs
// (keepSpeed), so a save loaded, an undo or the Select panel's change takes effect without anything else to keep.
import { Body } from '../../core/engine.js';
import { recordPoseSnapshot } from '../../physics/body-utils.js';
import { someParticleTouching } from '../../physics/drops/particles.js';
import { createPrimitiveShape } from '../../physics/factories.js';

export const BELT_H = 20;
export const MIN_BELT = 40; // px: a shorter drag makes no conveyor
const DROP_GRIP = 0.25; // share of the gap to the belt's speed a drop on it makes up each step

export const CONVEYOR_SETTINGS = {
    conveyor: [{ field: 'speed', label: 'Speed', title: 'How fast the belt runs: → carries things on top to the right, ← to the left',
        min: -4, max: 4, step: 0.1, start: 1.5, show: v => (Math.abs(v) < 0.05 ? 'stopped' : `${v > 0 ? '→' : '←'} ${Math.round(Math.abs(v) * 60)} px/s`) }]
};

// A conveyor from a to b (a fixed bar BELT_H thick), running at speed; null if too short
export function makeConveyor(a, b, speed) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < MIN_BELT) return null;
    const body = createPrimitiveShape('rectangle', (a.x + b.x) / 2, (a.y + b.y) / 2, len, BELT_H, '#64748b', true);
    if (!body) return null;
    body.customMeta.gadget = { kind: 'conveyor', speed };
    body.customMeta.acidProof = true;
    body.friction = 0.9;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (angle) Body.rotate(body, angle);
    Body.setSurfaceSpeed(body, speed);
    recordPoseSnapshot(body);
    return body;
}

// Before each step: the body's surface runs at the conveyor's speed
export function keepSpeed(body, g) {
    const speed = Number.isFinite(g.speed) ? g.speed : 0;
    if (body.surfaceSpeed !== speed) Body.setSurfaceSpeed(body, speed);
}

// After each step: the drops on its top or underside move along it towards its speed. Its top (the body's −y side) runs
// along its +x, its underside along −x (clockwise); a drop at an end is left alone.
export function carryDrops(body, g) {
    const speed = g.speed;
    if (!speed) return;
    const c = Math.cos(body.angle);
    const s = Math.sin(body.angle);
    const halfLen = (body.customMeta.width || 0) / 2 * (g.size > 0 ? g.size : 1);
    someParticleTouching(body, drop => {
        const rx = drop.position.x - body.position.x;
        const ry = drop.position.y - body.position.y;
        const along = rx * c + ry * s;
        if (halfLen > 0 && Math.abs(along) > halfLen) return false;
        const across = -rx * s + ry * c; // (negative: on its top)
        const want = across < 0 ? speed : -speed;
        const v = drop.velocity;
        const now = v.x * c + v.y * s;
        const dv = (want - now) * DROP_GRIP;
        Body.setVelocity(drop, { x: v.x + c * dv, y: v.y + s * dv });
        return false;
    });
}
