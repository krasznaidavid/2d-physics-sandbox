// A metal pulley rope: a cable (docs/pulleys.md, section 8; stage 6). customMeta.ropeKind 'metal' on the joint, as a
// wooden rope's is 'wood' (physics/rope-fire.js). What a rope does with a current comes from its kind's own numbers in
// the registry (js/matter/), not from its name: it conducts by its kind's conducts (metal 1; wood 0, so a wooden rope
// doesn't; a plain rope has no kind and doesn't either), heats as a CABLE_THICK px wire of its kind would, and melts
// through at its kind's blowsAt.
//
// - A branch (physics/electricity.js): a cable joins the two bodies it is tied to, with the resistance of a
//   CABLE_THICK px wire of its length (its length as made, so a rope going slack doesn't make its circuit solved
//   again). The wheels it runs over have no material and are not on the way. A cable tied to the world at an end (a
//   fixed tie on empty space) joins nothing there.
// - Heat: the I² R of its own resistance warms it (one number on the joint, ropeHeat, declared in js/matter/state.js:
//   Rewind's and Retry's rope group), as a current warms a body (electricity.js heat); it loses heat to the air as a
//   body of its kind that thin does (materials.js AIR_COOLS, the kind's airCools), every materials tick.
// - Past its kind's blowsAt it melts through in the middle, with the sparks and the snap of a blown wire: it leaves
//   the world on fire's list of joints let go (burning.js letGoRope), so Rewind and a level's Retry bring it back as
//   they bring back a rope fire parted, and its two ends are drawn falling away (pulley-joints.js noteSnapped).
// Nothing else heats a cable (fire, lava and the blowtorch pass it by: rope-fire.js lights wooden ropes only), and it
// doesn't burn. Everything here that decides uses only + − × / and Math.sqrt.
import { MATERIALS } from '../matter/tables.js';
import { idOf, kindOf, numbersOf } from '../matter/registry.js';
import { rewindGroup } from '../matter/state.js';
import { letGoRope } from './burning.js';
import { DT, heatStoreOf } from './heat.js';
import { AIR_COOLS } from './materials.js';
import { noteSnapped, pulleysInWorld, ropeShapeOfJoint, wakeRope } from './pulley-joints.js';
import { shapePointAt } from './pulleys.js';
import { keepRopeState } from './rope-fire.js';
import { sparkBurst } from './sparks.js';

export const METAL = 'metal'; // customMeta.ropeKind of a cable
export const CABLE_THICK = 3; // px: a cable carries a current and heats as a wire this thick
const COLD = 1e-3; // a cable cooled below this heat is cold (0), and no longer kept by Rewind

const CONDUCTS = numbersOf('conducts');

// How well rope c carries a current: its kind's conducts, 0 for a rope of no kind (plain) or one that doesn't conduct
export function ropeConducts(c) {
    const kind = c.customMeta && c.customMeta.ropeKind;
    if (!kind) return 0;
    const k = CONDUCTS[idOf(kind)];
    return k > 0 ? k : 0;
}

// Its resistance from one tie to the other: a CABLE_THICK px wire of its length (a body's resistance is its length over
// its width, over conducts: electricity.js resistanceOf)
export function cableResistance(c, k) {
    return Math.max(0.05, c.length / CABLE_THICK) / k;
}

// Is rope c waiting (one of its bodies, or a wheel, out of the world)? Then it carries nothing, as it pulls nothing.
export function ropeWaits(c) {
    if (c.bodyA && !c.bodyA._b2) return true;
    if (c.bodyB && !c.bodyB._b2) return true;
    const via = c.via;
    for (let i = 0; i < via.length; i++) if (!via[i]._b2) return true;
    return false;
}

// What a cable of its kind holds at heat 1 (heat.js heatStoreOf of a CABLE_THICK px wire of its length)
const wire = { area: 0, customMeta: null };
export function cableStore(c, mat) {
    wire.area = CABLE_THICK * Math.max(1, c.length);
    return heatStoreOf(wire, mat);
}

// The kind's material (heat numbers), or null
export const cableMaterial = c => MATERIALS[c.customMeta.ropeKind] || null;

// A current's heat into cable c this tick, `heat` its share by its heat store (electricity.js works it out as it does
// a body's): kept, and true once it is past its kind's blowsAt
export function warmCable(c, heat) {
    const m = c.customMeta;
    m.ropeHeat = Math.min(1.5, (m.ropeHeat || 0) + heat);
    keepRopeState(c);
    const blowsAt = kindOf(m.ropeKind).blowsAt;
    return blowsAt > 0 && m.ropeHeat >= blowsAt;
}

// Every materials tick (electricity.js stepElectricity, first, with or without a battery): the hot cables in the world
// lose heat to the air, as a body of their kind does by its open surface for the heat it holds
// (what each held before, so electricity.js can tell a cable still warming from one at rest: heatBeforeCooling)
const before = new Map();
export function coolCables() {
    before.clear();
    const list = pulleysInWorld();
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const m = c.customMeta;
        if (!(m.ropeHeat > 0)) continue;
        before.set(c, m.ropeHeat);
        const mat = cableMaterial(c);
        if (!mat) continue;
        const surface = 2 * (Math.max(1, c.length) + CABLE_THICK);
        const k = 1 - Math.min(0.5, (AIR_COOLS * (mat.airCools || 1) * surface * DT) / cableStore(c, mat));
        m.ropeHeat *= k;
        if (m.ropeHeat < COLD) m.ropeHeat = 0;
    }
}

// Cable c's heat at the start of this materials tick, before the air took its share (0: it was cold)
export function heatBeforeCooling(c) {
    return before.get(c) || 0;
}

// Cable c is past its blowsAt: it melts through in the middle, sparks fly there, and it leaves the world (Rewind and
// Retry bring it back, cold: its own heat is blanked as it goes)
const at = { x: 0, y: 0, ux: 0, uy: 0 };
export function meltCable(c) {
    const shape = ropeShapeOfJoint(c);
    if (shape) {
        shapePointAt(shape, shape.length / 2, at);
        sparkBurst(at.x, at.y, 6);
        noteSnapped(c, shape.length / 2, { melted: true });
    }
    letGoRope(c);
    wakeRope(c);
    rewindGroup('rope').blank(c.customMeta);
}

// How hot a cable is, for drawing (render/pulleys.js): 0 to 1.5
export const cableHeatOf = c => c.customMeta.ropeHeat || 0;
