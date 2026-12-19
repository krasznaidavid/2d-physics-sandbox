// Level AI, stage 1 (docs/level-ai.md): the player's tools as data. An action is { tool, args } in world
// coordinates; applyAction plays it through the game's own pointer handlers (playPointer in
// js/input/pointer.js), so it costs a piece, obeys the level's tools and settings, and is refused where the
// player's drawing would be. The placement tools, by the shape of their arguments:
//   two ends   wall, note, joint, laser      [x1, y1, x2, y2]  a press at one end, let go at the other (the laser
//                                                               fires on release: a shot before Go)
//   a box      shape                          [cx, cy, w, h]    the level's shape, w x h around its middle
//                                                               (a circle, triangle, pentagon or star: pressed at its
//                                                               middle, let go where its corners reach)
//   a path     freehand, fluid, spray, chain, [x0, y0, x1, y1, ...] dragged through these points, straight
//              jelly                                            between them (a jelly shorter than 26 px is a block)
//   a point    blackhole, magnet, bomb,       [x, y]            a click (a bomb or a zap also turns gravity on: Go)
//              battery, lamp, zap
//   a fan      fan, dispenser                 [x, y, angle]     pressed at x, y, dragged the way it blows (or pours)
//   two clicks portal                         [ax, ay, bx, by]  the orange portal, then the blue one
//   pulley     a click or a path              [x, y]            a wheel (a click there)
//                                             [x0, y0, ...]     a rope, dragged through these points (the last one
//                                                               twice, so it is played back exactly where it was)
// capture() turns the pieces the player has drawn in the level open now back into actions (the recorder).
import { Composite, world } from '../../core/engine.js';
import { state } from '../../core/state.js';
import { FAMILY, playAction, strokesOf } from '../../challenges/solutions.js';

// The game plays solutions too (the level bar's lightbulb): one copy of how an action is played, there
export { FAMILY, strokesOf };
export const TOOLS = Object.keys(FAMILY);
export const applyAction = playAction;

const r1 = x => Math.round(x * 10) / 10;
const isPulleyRope = c => !!c.customMeta && c.customMeta.jointType === 'pulley';
const isPulleyWheel = b => !!b.customMeta && !!b.customMeta.pulleyWheel;

// Where a stroke body's points are in the world, at its pose before Go (state.initialSnapshots keeps that pose
// for loose bodies; fixed ones never move)
function strokePoints(body) {
    const pose = (!body.isStatic && state.initialSnapshots.get(body.id)) || { x: body.position.x, y: body.position.y, angle: body.angle };
    const cos = Math.cos(pose.angle), sin = Math.sin(pose.angle);
    return body.customMeta.localPoints.map(p => ({ x: pose.x + p.x * cos - p.y * sin, y: pose.y + p.x * sin + p.y * cos }));
}

// The recorder: the player's pieces in the level open now, as actions, in the order they were drawn. Throws
// for a piece it can't describe yet (another tool).
export function capture() {
    const c = state.challenge;
    if (!c) throw new Error('No level is open');
    const actions = [];
    // A wheel or a rope is played back as the last step that says how it is made: the step that made it (the action
    // the Pulley tool was given, as it was given: tools/pulley.js keeps it, so playing it back makes the same wheel
    // and the same rope to the last bit), or a later step that moved the wheel (scene/editing.js moveWheel, no
    // piece of its own: the wheel where it is now, then the ropes over it along their own lines). It is played at
    // that step, when all it needs is there. A rope that is gone is passed by: one taken hold of and tied again is
    // a new rope, a later step (scene/editing.js replaceRope).
    const said = entry => (entry.wheelMove
        ? entry.wheelMove.actions
        : entry.pulleyAction && entry.challengeStroke
            ? [{ of: (entry.bodies || []).find(isPulleyWheel) || (entry.constraints || []).find(isPulleyRope), action: entry.pulleyAction }]
            : []);
    const lastSaid = new Map();
    state.actionHistory.forEach((entry, i) => said(entry).forEach(s => lastSaid.set(s.of, i)));
    const ropes = new Set(Composite.allConstraints(world));
    for (let i = 0; i < state.actionHistory.length; i++) {
        const entry = state.actionHistory[i];
        if (entry.wheelMove || (entry.pulleyAction && entry.challengeStroke)) {
            for (const s of said(entry)) {
                if (lastSaid.get(s.of) !== i || (s.of && isPulleyRope(s.of) && !ropes.has(s.of))) continue;
                if (!s.action) throw new Error('A rope whose wheel was moved now runs as no drag would make it: not one the recorder can play back');
                actions.push({ tool: 'pulley', args: [...s.action.args] });
            }
            continue;
        }
        if (!entry.challengeStroke) continue;
        if (entry.laserAction) {
            // A laser shot before Go: its two ends as the pointer gave them (it may have cut no body of its own)
            actions.push({ tool: 'laser', args: [...entry.laserAction.args] });
            continue;
        }
        if (entry.portal) {
            const pp = entry.portal;
            actions.push({ tool: 'portal', args: [r1(pp.a.x), r1(pp.a.y), r1(pp.b.x), r1(pp.b.y)] });
            continue;
        }
        const bodies = entry.bodies || [];
        if (bodies.length !== 1 || (entry.constraints && entry.constraints.length) || (entry.jellyGroups && entry.jellyGroups.length)) {
            throw new Error('A piece made of several bodies or joints: not a tool the recorder knows yet');
        }
        const b = bodies[0];
        const m = b.customMeta || {};
        // (fans, dispensers and magnets are rectangles: before the Shape tool's own)
        const pose = () => (!b.isStatic && state.initialSnapshots.get(b.id)) || { x: b.position.x, y: b.position.y, angle: b.angle };
        if (m.fan || m.dispenser) {
            const p = pose();
            actions.push({ tool: m.fan ? 'fan' : 'dispenser', args: [r1(p.x), r1(p.y), Math.round(p.angle * 1000) / 1000] });
        } else if (m.magnet || m.battery || m.lamp) {
            const p = pose();
            actions.push({ tool: m.magnet ? 'magnet' : m.battery ? 'battery' : 'lamp', args: [r1(p.x), r1(p.y)] });
        } else if (m.isStroke && b.isStatic && m.localPoints.length === 2) {
            const [p, q] = strokePoints(b);
            actions.push({ tool: 'wall', args: [r1(p.x), r1(p.y), r1(q.x), r1(q.y)] });
        } else if (m.isStroke && !b.isStatic) {
            actions.push({ tool: 'freehand', args: strokePoints(b).flatMap(p => [r1(p.x), r1(p.y)]) });
        } else if (m.shapeKind) {
            const pose = state.initialSnapshots.get(b.id) || b.position;
            const w = m.width || m.radius * 2, h = m.height || m.radius * 2;
            actions.push({ tool: 'shape', args: [r1(pose.x), r1(pose.y), r1(w), r1(h)] });
        } else {
            throw new Error(`A piece the recorder doesn't know yet (${b.label})`);
        }
    }
    return actions;
}
