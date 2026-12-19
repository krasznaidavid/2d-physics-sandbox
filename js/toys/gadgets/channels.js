// Switch channels (docs/level-elements.md, section 5): a switch (a pressure plate, a button) sends on one of six
// channels, and a target (a gate, a cannon, a conveyor, a fan...) listens to one. A channel is on while any switch on
// it is on. Worked out once a step, before anything reads it (gadgetsBeforeStep in ./index.js), from the switches
// alone, so it is never kept: Rewind, saves and Retry put the switches back and the channels follow.
//
// A switch: a body whose customMeta.gadget has a kind that sends (KINDS[kind].sends in ./index.js), a channel 1 to 6
// and on (true while it is on). A target: anything with a channel it listens to (customMeta.gadget.channel, or a
// toy's customMeta.listen.channel from stage 5): it reads channelOn(n).

export const CHANNELS = 6;

// The six colours, in the order of the Select panel's chips (channel 1 first)
export const CHANNEL_COLORS = ['#f43f5e', '#f59e0b', '#22c55e', '#06b6d4', '#8b5cf6', '#ec4899'];

const on = new Uint8Array(CHANNELS + 1); // (index 0 unused)
let anyOn = false;

export function isChannel(n) {
    return Number.isInteger(n) && n >= 1 && n <= CHANNELS;
}

// Whether channel n is on now (false for no channel)
export function channelOn(n) {
    return anyOn && isChannel(n) && on[n] === 1;
}

// From the switches in gadgets (the world's level elements); sends(kind): whether that kind is a switch
export function updateChannels(gadgets, sends) {
    if (anyOn) on.fill(0);
    anyOn = false;
    for (const b of gadgets) {
        const g = b.customMeta.gadget;
        if (!g.on || !isChannel(g.channel) || !sends(g.kind) || b.customMeta.consumed) continue;
        on[g.channel] = 1;
        anyOn = true;
    }
}

// Every channel off (no element left in the world)
export function clearChannels() {
    if (!anyOn) return;
    on.fill(0);
    anyOn = false;
}

// Which channels are on, as a list (the lab and the F3 overlay)
export function channelsOn() {
    const out = [];
    if (anyOn) for (let n = 1; n <= CHANNELS; n++) if (on[n]) out.push(n);
    return out;
}
