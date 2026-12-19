// Creating joints, motors and breakable links between two bodies, and fixing a hole to a body.
import { isLockedInChallenge } from '../challenges/challenge.js';
import { Composite, Constraint, world, worldAdd } from '../core/engine.js';
import { state } from '../core/state.js';
import { getUserBodyAtPoint, linkCollisionGroups, pointInBody, worldToLocal } from '../physics/queries.js';
import { fixHoleToBody, holeAt } from '../toys/holes/motion.js';
import { getNextColor } from '../ui/colors.js';
import { showToast } from '../ui/toast.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

const MIN_JOINT_LENGTH = 10; // px: a shorter drag makes nothing

// A rod or spring dragged between a body and a black or white hole doesn't join the two: it fixes the hole
// to the body, which carries it from then on (toys/holes/motion.js). An end is on a hole when it is on the
// hole's core and not on a second body, so two bodies are joined as always, even across a hole. One body
// with both ends on it and one of them on a hole (the hole sits on the body) carries that hole too.
// In a level, the level's own holes and pieces stay as they are. True if the drag was about a hole.
function fixedHoleInstead(start, endPt, endBody) {
    if (Math.hypot(endPt.x - start.x, endPt.y - start.y) < MIN_JOINT_LENGTH) return false;
    const startBody = start.body;
    if (startBody && endBody && startBody !== endBody) return false;
    const body = startBody || endBody;
    if (!body || (body.customMeta && (body.customMeta.isFluid || body.customMeta.isArenaBound))) return false;
    let well;
    if (!endBody) well = holeAt(endPt);
    else if (!startBody) well = holeAt(start);
    else well = holeAt(endPt) || holeAt(start);
    if (!well) return false;
    if (isLockedInChallenge(body)) {
        showToast('A piece of the level can’t carry a hole');
        return true;
    }
    fixHoleToBody(well, body);
    return true;
}

export function finalizeJointCreation(start, endPt) {
    const jType = state.jointType;
    const color = getNextColor();
    const breakStress = state.breakableJoint ? 18 : null;

    // Pin / Axle Motor mode (single click or short drag on overlapping shapes or world anchor)
    if (jType === 'pin') {
        const allBodies = bodiesAndDrops().filter(b => !(b.customMeta && b.customMeta.isArenaBound));
        const hits = [];
        for (let i = allBodies.length - 1; i >= 0; i--) {
            const b = allBodies[i];
            if (pointInBody(b, endPt)) {
                hits.push(b);
                if (hits.length === 2) break;
            }
        }

        if (hits.length === 2) {
            const [bodyA, bodyB] = hits;
            linkCollisionGroups(bodyA, bodyB);
            const c = Constraint.create({
                bodyA,
                pointA: worldToLocal(bodyA, endPt),
                bodyB,
                pointB: worldToLocal(bodyB, endPt),
                length: 0,
                stiffness: 0.95,
                damping: 0.05,
                customMeta: {
                    color,
                    jointType: 'pin',
                    motorEnabled: state.motorEnabled,
                    motorSpeed: state.motorSpeed,
                    ...(state.motorEnabled && state.motorElectric ? { motorElectric: true } : {}),
                    ...(!state.motorEnabled && state.pinGenerator ? { generator: true } : {}),
                    breakStress
                }
            });
            worldAdd(c);
            state.actionHistory.push({ bodies: [], constraints: [c] });
            showToast(state.motorEnabled ? 'Motorized Axle Pin Attached!' : 'Pivot Pin Attached!');
        } else if (hits.length === 1) {
            const bodyA = hits[0];
            if (bodyA.isStatic) {
                showToast('Cannot pin a static wall to empty space');
                return;
            }
            const c = Constraint.create({
                bodyA,
                pointA: worldToLocal(bodyA, endPt),
                pointB: { x: endPt.x, y: endPt.y },
                length: 0,
                stiffness: 0.95,
                damping: 0.05,
                customMeta: {
                    color,
                    jointType: 'pin',
                    motorEnabled: state.motorEnabled,
                    motorSpeed: state.motorSpeed,
                    ...(state.motorEnabled && state.motorElectric ? { motorElectric: true } : {}),
                    ...(!state.motorEnabled && state.pinGenerator ? { generator: true } : {}),
                    breakStress
                }
            });
            worldAdd(c);
            state.actionHistory.push({ bodies: [], constraints: [c] });
            showToast(state.motorEnabled ? 'Motorized World Anchor Created!' : 'Pinned to World Pivot!');
        } else {
            showToast('Click on an object (or two overlapping objects) to place a Pin!');
        }
        return;
    }

    // Rigid Rod or Elastic Spring between start & endPt
    const endBody = getUserBodyAtPoint(endPt, true);
    if (fixedHoleInstead(start, endPt, endBody)) return;
    const bodyA = start.body;
    const bodyB = endBody;

    if (!bodyA && !bodyB) {
        showToast('Start or end a joint on an object!');
        return;
    }
    if (bodyA && bodyB && bodyA === bodyB) {
        showToast('Drag between two different objects or to a world anchor!');
        return;
    }

    const dist = Math.hypot(endPt.x - start.x, endPt.y - start.y);
    if (dist < MIN_JOINT_LENGTH) return;

    if (bodyA && bodyB) {
        linkCollisionGroups(bodyA, bodyB);
    }

    const cOpts = {
        length: dist,
        stiffness: jType === 'spring' ? 0.035 : 0.95,
        damping: jType === 'spring' ? 0.03 : 0.05,
        customMeta: {
            color,
            jointType: jType,
            breakStress
        }
    };

    if (bodyA) {
        cOpts.bodyA = bodyA;
        cOpts.pointA = start.localPt;
    } else {
        cOpts.pointA = { x: start.x, y: start.y };
    }

    if (bodyB) {
        cOpts.bodyB = bodyB;
        cOpts.pointB = worldToLocal(bodyB, endPt);
    } else {
        cOpts.pointB = { x: endPt.x, y: endPt.y };
    }

    const constraint = Constraint.create(cOpts);
    worldAdd(constraint);
    state.actionHistory.push({ bodies: [], constraints: [constraint] });
    showToast(jType === 'spring' ? 'Elastic Spring Attached!' : 'Rigid Rod Connected!');
}
