// Ids for bodies, their parts and joints: one counter for all of them, used up in the order things are made,
// as Matter.js's Common.nextId did (bodies, parts and joints shared it). Fracture and other randomness that
// starts from an id depend on that order. The test benches (js/dev/) set it with setNextId, so a scene gets
// the same ids, and so the same random numbers, on every run.
let next = 0;
// Particle drops' ids (drops/particles.js), far from the bodies' (trails, sets and maps key on id); setNextId starts
// them again too, so a test bench's scene gets the same ones on every run (ash takes its turns in a plume by its id)
const FIRST_DROP_ID = 2e9;
let nextDrop = FIRST_DROP_ID;

export function nextId() {
    return next++;
}

export function nextDropId() {
    return nextDrop++;
}

export function setNextId(id) {
    next = id;
    nextDrop = FIRST_DROP_ID;
}
