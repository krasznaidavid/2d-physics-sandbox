// The level elements (docs/level-elements.md): spring pads, bumpers, conveyors, sticky patches, cannons, pressure
// plates, buttons and gates. Each is a body whose customMeta.gadget is { kind, ...its settings }: saved, copied,
// undone, erased and moved like any other body (a fan's customMeta.fan is the same idea). The world keeps the ones in
// it (core/engine.js worldGadgets), so a world without any pays one test a step here and nothing else.
//
// KINDS: kind -> what the step does with that kind, each optional:
//   sends: true for a switch (./channels.js)
//   before(body, g): before the physics step, after the channels are worked out (g: body.customMeta.gadget)
//   after(body, g): after the physics step (what touches it now: physics/contacts.js)
// The stages fill it in, one kind at a time.
import { worldGadgets } from '../../core/engine.js';
import { onImpact } from '../../physics/contacts.js';
import { clearChannels, updateChannels } from './channels.js';
import { carryDrops, keepSpeed } from './conveyor.js';
import { noteHit, throwHits } from './pads.js';

export const KINDS = {
    spring: {}, // (spring pads and bumpers throw from the step's impacts: ./pads.js)
    bumper: {},
    conveyor: { before: keepSpeed, after: carryDrops }
};

// Once, at start-up (main.js)
export function initGadgets() {
    onImpact(noteHit);
}

const sends = kind => !!(KINDS[kind] && KINDS[kind].sends);

// Before each physics step (loop.js): the channels, then each element's own step
export function gadgetsBeforeStep() {
    const set = worldGadgets();
    if (set.size === 0) {
        clearChannels();
        return;
    }
    updateChannels(set, sends);
    for (const b of set) {
        const g = b.customMeta.gadget;
        const k = KINDS[g.kind];
        if (k && k.before && !b.customMeta.consumed) k.before(b, g);
    }
}

// After each physics step (loop.js)
export function gadgetsAfterStep() {
    const set = worldGadgets();
    if (set.size === 0) return;
    throwHits();
    for (const b of set) {
        const g = b.customMeta.gadget;
        const k = KINDS[g.kind];
        if (k && k.after && !b.customMeta.consumed) k.after(b, g);
    }
}
