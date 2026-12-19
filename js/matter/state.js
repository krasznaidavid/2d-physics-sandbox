// Every piece of material state, declared once (docs/material-framework.md, stage 2): where it lives, what it is,
// and what Rewind, saves, a level's Retry and the labs do with it. The lists those use are made from here: Rewind's
// snapshot and restore of each group (materials.js, fuels.js, acid.js, glassworks.js, grid.js, toys/dispensers.js,
// toys/rewind.js), the keys a save drops and the ones a loaded body carries over (scene/serialize.js), what Retry
// sets (materials.js resetMaterialState and the modules it calls, challenges/challenge.js), the fire lab's
// fingerprint and the F3 overlay. Importing this module only defines values: the lists are made here, from the
// declarations, and made again when a named change is switched (switchChange).
//
// A field: f(where, type, of, means, how). where: 'meta' (a key of body.customMeta), 'body' (a field of the body
// itself), 'dispenser' (a key of customMeta.dispenser), 'joint' (a key of a joint's customMeta: a joint's customMeta is
// saved, copied and written into a level whole, so save is 'kept' for these). how, each optional:
//   rewind: { group: codec }: which of Rewind's groups keeps it, and how (below). Not there: Rewind doesn't keep it
//     (stage 0's rewindlab lists what that leaves behind).
//   retry: { group: value }: what a level's Retry (and a cleared canvas) sets it to, in that group's reset; [value,
//     'if set'] only where it is set already (a key not there stays not there, which a save can tell apart).
//   restore: { group: value }: what a Rewind restore sets it to without keeping it: 'all' members of the group before
//     the kept ones are put back ('cleared'), or each member put back ('restarted'): restore: { lava: [false, 'all'] }.
//   save: 'runtime' (a save leaves it out, and a body that has it is changing for now: its grip and weight are not
//     written exactly), 'never' (a save leaves it out, nothing else) or 'kept' (written as it is; also every key
//     not declared here). saveAs: what a save writes instead of its value ('full': a dispenser's full tank).
//   load: 'carried' (a loaded body made by a factory, which makes its customMeta new, takes it from the save, in
//     this order), 'after material' (the same, after the material and the save's own grip are put on, and only in
//     an exact save). Bodies that keep the save's customMeta whole (balls, plain boxes, hull pieces) need no list.
//   revive: value: what it is set to when Rewind or a level's Retry brings back a body that was taken away.
//   path: where a body field is on the body (position.x).
//   fingerprint: true: the fire lab's fingerprint holds it (in this order, after the six moving numbers).
//   empty: what it reads as when not set (0 unless said: shrunk, strength 1).
//
// Codecs (a snapshot is a Float64Array of numbers a member, or a list for 'as is'):
//   'number' kept as meta[k] || empty, put back as it is; 'flag' kept as 1 or 0, put back as v > 0;
//   'number, lists' / 'flag, lists': the same, and a member is kept only if one of these is set (fuels.js: a drop
//   with nothing going on isn't in the snapshot); 'as is': kept and put back unchanged (dispenser's remaining);
//   'or none': a number or not set (NaN in the snapshot: ash's life, which painted ash doesn't have);
//   'hook': the group's own code keeps it (it is more than a copy: a set the module keeps, a size to scale back to,
//   a shape); 'derived': made again from what is kept (hottest from the cells, a fuel drop's fire size).

// Rewind's groups, by who their members are and which module keeps them
export const REWIND_GROUPS = {
    material: 'every body with a material, fixed ones too (physics/materials.js materialSnapshot)',
    lava: 'drops of lava that are cooling (materials.js, with the material group)',
    ash: 'drops of ash (materials.js, with the material group)',
    fuel: 'drops of fuel: oil, gunpowder, tar, cinders (physics/fuels.js snapshot)',
    eaten: 'everything acid has bitten (physics/acid.js acidSnapshot)',
    acid: 'acid drops that have eaten something (physics/acid.js acidSnapshot)',
    melting: 'sand and glass that have started to melt (physics/glassworks.js glassSnapshot)',
    molten: 'drops of molten glass (physics/glassworks.js glassSnapshot)',
    dispenser: 'every dispenser (toys/dispensers.js dispenserSnapshot)',
    motion: 'every loose body and the fixed ones that come and go, as float32 (toys/rewind.js)',
    cells: 'the cells of every body that holds them (physics/grid.js gridSnapshot)',
    electric: 'every body a current has reached (physics/electricity.js electricSnapshot)',
    rope: 'every pulley rope with fire or heat on it, in the world or out of it (physics/rope-fire.js ropeFireSnapshot, kept with the material group)'
};

// Retry's groups (and a cleared canvas's), by who they are set on
export const RETRY_GROUPS = {
    material: 'every body (physics/materials.js resetMaterialState)',
    fuel: 'drops of fuel (physics/fuels.js reset; a restore clears them the same way before it puts back what it kept)',
    fuelBody: 'every body (physics/fuels.js reset: rubber softening and dripping tar)',
    eaten: 'everything acid has bitten (physics/acid.js resetAcid)',
    acid: 'acid drops that have eaten (physics/acid.js resetAcid)',
    melting: 'every body (physics/glassworks.js resetGlass)',
    chime: "the level's chimes (challenges/challenge.js)",
    rope: 'every pulley rope (physics/rope-fire.js resetRopeFire, from materials.js resetMaterialState)'
};

function f(where, type, of, means, how = {}) {
    return { where, type, of, means, ...how };
}

const MAT = 'bodies with a material';
const ANY = 'any body';
const FUEL = 'drops of fuel';

export const FIELDS = {
    // ---- Heat, fire and cooking -----------------------------------------------------------------------------------
    heat: f('meta', 'number', `${MAT}, drops of fuel, molten glass`, 'how hot it is (0 the room, 1 about 1,000 °C); a body with cells: their mean', {
        rewind: { material: 'number', fuel: 'number, lists', molten: 'hook' }, retry: { material: 0, fuel: 0 }, save: 'runtime', fingerprint: true }),
    burning: f('meta', 'flag', `${MAT}, drops of fuel`, 'on fire (bodies: also the set burning in materials.js)', {
        rewind: { material: 'hook', fuel: 'flag, lists' }, retry: { material: false, fuel: false }, save: 'runtime', fingerprint: true }),
    burnLeft: f('meta', 'number', `${MAT}, drops of fuel`, 'how much of it is left to burn', {
        rewind: { material: 'number', fuel: 'number' }, retry: { material: 0, fuel: 0 }, save: 'runtime', fingerprint: true }),
    burnTotal: f('meta', 'number', `${MAT}, drops of fuel`, 'how much there was to burn when it caught', {
        rewind: { material: 'number', fuel: 'number' }, retry: { material: 0, fuel: 0 }, save: 'runtime' }),
    cook: f('meta', 'number', `${MAT}, drops of fuel`, 'how far heat has cooked it towards catching', {
        rewind: { material: 'number', fuel: 'number, lists' }, retry: { material: 0, fuel: 0 }, save: 'runtime' }),
    fireStrength: f('meta', 'number', `${MAT}, drops of fuel`, 'how strongly it burns', {
        rewind: { material: 'number', fuel: 'number' }, retry: { material: 0, fuel: 0 }, save: 'runtime' }),
    fireSize: f('meta', 'number', `${MAT}, drops of fuel`, 'how big its fire is (a drop of fuel: its area x strength x its flames)', {
        rewind: { material: 'number', fuel: 'derived' }, retry: { material: 0, fuel: 0 }, save: 'runtime' }),
    core: f('meta', 'number', MAT, 'the heat held deep inside a thick burning body', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    fuse: f('meta', 'number', 'TNT', 'seconds left on its lit fuse (also the set fuses in materials.js)', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    iceMelt: f('meta', 'number', 'ice', 'how far it has melted (also the set melting in materials.js)', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    wet: f('meta', 'number', `${MAT}, drops of fuel`, 'how wet it is', {
        rewind: { material: 'number', fuel: 'number, lists' }, retry: { material: 0, fuel: 0 }, save: 'runtime', fingerprint: true }),
    coalCrumbled: f('meta', 'number', 'coal, charcoal embers', 'how many steps of crumbling it has been through as it burnt (burning.js crumble)', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    paperTorn: f('meta', 'number', 'paper', 'torn as it burnt (1), so it tears no more (burning.js tearPaper)', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    ashDue: f('meta', 'number', MAT, 'ash it owes, made a little at a time', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    charDue: f('meta', 'number', MAT, 'charcoal it owes as it burns', {
        rewind: { material: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    shrunk: f('meta', 'number', `${MAT}, things acid ate`, 'its size against its own as it was made (fire and acid shrink things)', {
        rewind: { material: 'hook', eaten: 'hook' }, retry: { material: 'hook' }, save: 'runtime', empty: 1 }),
    smother: f('meta', 'number', MAT, 'how smothered its fire is (sand, ash, a lid)', {
        retry: { material: 0 }, rewind: { material: 'number' }, save: 'runtime' }),
    shocked: f('meta', 'number', 'stone, glass', 'thermal shock, from a quick change of heat (physics/solids.js)', {
        retry: { material: 0 }, rewind: { material: 'number' }, save: 'runtime' }),
    hottest: f('meta', 'number', ANY, 'its hottest cell (its heat when it holds no cells)', {
        rewind: { material: 'derived' }, save: 'runtime' }),
    faceChar: f('meta', 'number', 'wood, coal, charcoal', 'how charred its face is (drawn; heat.js)', { rewind: { material: 'number' }, save: 'runtime' }),
    litTick: f('meta', 'tick', MAT, 'the step it caught fire at', { rewind: { material: 'number' }, save: 'runtime' }),
    litX: f('meta', 'number', MAT, 'where it caught, across', { rewind: { material: 'number' }, save: 'runtime' }),
    litY: f('meta', 'number', MAT, 'where it caught, down', { rewind: { material: 'number' }, save: 'runtime' }),
    near: f('meta', 'number', MAT, 'what is near it this tick (materials.js, glassworks.js)', { save: 'runtime' }),
    popAt: f('meta', 'tick', 'coal', 'when it next pops a spark (physics/sparks.js)', { save: 'runtime' }),
    cutFrom: f('meta', 'object', 'a fixed plank a fire cuts', 'the piece a fire front cut it from (burning.js frontCut)', { save: 'runtime' }),
    depth: f('meta', 'number', MAT, 'how deep it lies in a heap, worked out each tick', { save: 'never' }),
    slot: f('meta', 'number', MAT, "its place in this tick's list of bodies (scratch)", { save: 'never' }),
    fireThick: f('meta', 'number', MAT, 'how thick it is for the fire model (heat.js thicknessOf, kept)', { save: 'never' }),
    fireThickOf: f('meta', 'number', MAT, 'the area fireThick was worked out for', { save: 'never' }),

    // ---- Lava and ash ---------------------------------------------------------------------------------------------
    lavaCool: f('meta', 'number', 'lava drops', 'how far it has cooled towards stone (0 to 1: it sets at 1)', {
        rewind: { lava: 'number' }, retry: { material: 0 }, save: 'runtime' }),
    tarCool: f('meta', 'number', 'tar drops', 'seconds it has been cool (fuels.js coolTar: it sets, and goes at last)', {
        rewind: { fuel: 'number, lists' }, retry: { fuel: 0 }, save: 'runtime' }),
    pooled: f('meta', 'flag', 'lava drops', 'lying in a pool of lava', {
        restore: { lava: [false, 'all'] }, retry: { material: false }, save: 'runtime' }),
    crust: f('meta', 'flag', 'fixed crust on lava', 'a crust made on a pool of lava (comes and goes with Rewind)', {}),
    ashLife: f('meta', 'number', 'ash drops', 'how long it has left before it fades (painted ash has none)', {
        rewind: { ash: 'or none' }, save: 'runtime' }),
    fade: f('meta', 'number', 'ash drops', 'how faded it is', { restore: { ash: [1, 'each'] }, save: 'runtime' }),
    ashRide: f('meta', 'number', 'ash drops', 'how long it has ridden a plume', { rewind: { ash: 'number' }, save: 'runtime' }),
    lift: f('meta', 'number', 'ash drops', 'how a plume lifts it', { rewind: { ash: 'number' }, save: 'runtime' }),
    lean: f('meta', 'number', 'ash drops', 'which way it drifts', { rewind: { ash: 'number' }, save: 'runtime' }),

    // ---- Drops of fuel (fuels.js) ---------------------------------------------------------------------------------
    burntOut: f('meta', 'flag', FUEL, 'burnt out (tar: it lights no more)', {
        rewind: { fuel: 'flag, lists' }, retry: { fuel: false }, save: 'runtime' }),
    flare: f('meta', 'number', FUEL, 'a flare as it catches', { rewind: { fuel: 'number' }, retry: { fuel: 0 }, save: 'runtime' }),
    set: f('meta', 'flag', FUEL, 'set solid (tar)', { rewind: { fuel: 'flag, lists' }, retry: { fuel: false }, save: 'runtime' }),
    acidEaten: f('meta', 'number', FUEL, 'how much acid has eaten of it', { rewind: { fuel: 'number, lists' }, retry: { fuel: 0 } }),
    acidOn: f('meta', 'number', FUEL, 'acid on it this tick', { retry: { fuel: 0 } }),
    acidHot: f('meta', 'number', FUEL, 'heat from acid on it', { retry: { fuel: 0 } }),
    hot: f('meta', 'number', FUEL, 'hot enough to catch from a neighbour', { save: 'runtime' }),
    flame: f('meta', 'number', FUEL, 'its flame, drawn', { save: 'runtime' }),
    doused: f('meta', 'number', FUEL, 'put out by water', { save: 'runtime' }),

    // ---- Softening, grip changed for now, and tar (fuels.js, glassworks.js, etch-effects.js) ----------------------
    rubberSoft: f('meta', 'number', 'rubber', 'how soft heat has made it, 0 to 1', { retry: { fuelBody: 0 }, save: 'runtime' }),
    glassSoft: f('meta', 'flag', 'glass', 'soft with heat: it stops bouncing and grips (glassworks.js soften)', { retry: { fuelBody: false }, save: 'runtime' }),
    rubberWas: f('meta', 'list', 'rubber', 'its bounce and grip before it softened', { retry: { fuelBody: 'hook' }, save: 'runtime' }),
    etchGripWas: f('meta', 'list', 'etched metal', 'its bounce and grip before acid roughened it (etch-effects.js)', {
        retry: { fuelBody: 'hook' }, save: 'runtime' }),
    tarDue: f('meta', 'number', 'rubber', 'tar it owes as it burns', { retry: { fuelBody: 0 }, rewind: { material: 'number' }, save: 'runtime' }),
    tarFrom: f('meta', 'number', 'rubber', 'where its tar comes from', { retry: { fuelBody: 0 }, rewind: { material: 'number' }, save: 'runtime' }),
    etchRough: f('meta', 'number', 'metal', 'how rough acid has made it (its grip)', { rewind: { material: 'number' }, save: 'runtime' }),

    // ---- Acid (acid.js, etch.js, etch-shape.js) --------------------------------------------------------------------
    melt: f('meta', 'number', 'things acid ate; things melted away', 'how far it is eaten or melted away', {
        rewind: { eaten: 'number' }, retry: { eaten: 0 }, revive: 0 }),
    blackened: f('meta', 'number', 'things acid ate', 'how blackened acid has left it', {
        rewind: { eaten: 'number' }, retry: { eaten: 0 }, save: 'runtime' }),
    slagDue: f('meta', 'number', 'metal acid ate', 'slag it owes', { rewind: { eaten: 'number' }, retry: { eaten: 0 }, save: 'runtime' }),
    pits: f('meta', 'list', 'metal acid ate', 'its pits (etch.js)', { rewind: { eaten: 'hook' } }),
    etchShape: f('meta', 'object', 'things acid ate', 'what of its shape acid changed (etch-shape.js)', { rewind: { eaten: 'hook' } }),
    acidSpent: f('meta', 'number', 'acid drops', 'how much of it is used up by eating (it goes at 1; acid.js spendAcid)', {
        rewind: { acid: 'number' }, retry: { acid: 0 }, save: 'runtime' }),
    strength: f('meta', 'number', 'acid drops', 'how strong it is still (thinned by water)', {
        rewind: { acid: 'number' }, retry: { acid: 1 }, empty: 1 }),

    // ---- Glass and sand melting (glassworks.js) -------------------------------------------------------------------
    glassMelt: f('meta', 'number', 'glass', 'how far it has melted', { rewind: { melting: 'number' }, retry: { melting: [0, 'if set'] }, save: 'runtime' }),
    sandToGlass: f('meta', 'number', 'sand', 'how far it is on its way to melting into glass (it melts at 1)', {
        rewind: { melting: 'number' }, retry: { melting: [0, 'if set'] }, save: 'runtime' }),
    meltDue: f('meta', 'number', 'sand, glass', 'drops of molten glass it owes', { rewind: { melting: 'number' }, retry: { melting: [0, 'if set'] }, save: 'runtime' }),
    chill: f('meta', 'number', 'molten glass drops', 'how fast it is cooling', { save: 'runtime' }),
    moltenNear: f('meta', 'number', 'sand, glass', 'molten glass near it this tick', { save: 'runtime' }),
    meltTouch: f('meta', 'number', 'sand, glass', 'melting things it touches', { save: 'runtime' }),

    // ---- Coming and going ------------------------------------------------------------------------------------------
    consumed: f('meta', 'flag', ANY, 'taken out of the world by the simulation (eaten, burnt, melted)', { save: 'never', revive: false }),
    wasConsumed: f('meta', 'flag', ANY, 'made by the simulation: Rewind takes it away again where a snapshot is from before it', { save: 'never' }),
    gen: f('meta', 'number', 'broken pieces', 'how many times broken', { save: 'never' }),
    crackFlash: f('meta', 'number', 'broken pieces', 'the flash of a fresh crack, drawn', { save: 'never' }),
    nextFractureAt: f('meta', 'tick', 'broken pieces', 'the step it may break again from', { save: 'never' }),
    nextBiteAt: f('meta', 'tick', 'pieces a black hole bit', 'the step it may be bitten again from', { save: 'never' }),
    nextTearAt: f('meta', 'tick', 'strokes a black hole tore', 'the step it may be torn again from', { save: 'never' }),
    blastWear: f('meta', 'number', 'things blasts hit', 'strength lost to blasts (blast.js; Rewind keeps it on bodies with a material; saved, kept on load by balls, boxes and hull pieces only)', { rewind: { material: 'number' }, save: 'kept' }),
    chimeLit: f('meta', 'flag', "a level's chimes", 'rung', { save: 'never', retry: { chime: false } }),

    // ---- Saved as they are only because nothing says otherwise (save 'kept', the default): each is a gap ------------
    // (a loaded ball, plain box or hull piece keeps them, as it keeps its whole customMeta; a stroke, shape or drop,
    // made new by its factory, doesn't)
    derived: f('meta', 'flag', 'what the simulation made', "a level's Retry takes it away", { save: 'kept' }),
    etchArea: f('meta', 'number', 'metal acid ate', 'the area acid has etched (etch.js)', { save: 'kept' }),
    blastCracks: f('meta', 'list', 'things blasts hit', 'the cracks a blast drew on it (blast.js)', { save: 'kept' }),
    streakUntil: f('meta', 'clock', 'fast blast debris', 'when its streak ends, by the wall clock (blast.js)', { save: 'never' }),
    thinned: f('meta', 'flag', 'water and acid drops', 'mixed, waiting to be replaced (fluids.js)', { save: 'kept' }),
    sour: f('meta', 'flag', 'water drops', 'thinned acid (fluids.js)', { save: 'kept' }),
    dewDrop: f('meta', 'flag', 'water drops', 'condensed from steam (gas.js)', { save: 'kept' }),
    quenched: f('meta', 'flag', 'coal, charcoal', 'doused hot, to crack (materials.js)', { save: 'kept' }),
    brokeAt: f('meta', 'tick', 'char chunks, pieces of cells', 'the step it broke at (burning.js)', { save: 'never' }),
    ghost: f('meta', 'flag', 'charcoal embers', 'the ember of a log still lying there (burning.js)', { save: 'kept' }),
    bead: f('meta', 'flag', 'glass beads and lumps', 'set molten glass (glassworks.js)', { save: 'kept' }),
    cellShape: f('meta', 'flag', 'pieces made from cells', 'drawn by its cells (burning.js)', { save: 'kept' }),
    cellSize: f('meta', 'number', 'pieces made from cells', 'the cell size it was made at', { save: 'kept' }),
    cellsArea: f('meta', 'number', 'pieces made from cells', 'its area when it was made', { save: 'kept' }),
    wholeArea: f('meta', 'number', 'things acid eats by cells', 'its area at the first bite (acid.js)', { save: 'kept' }),
    _lastRing: f('meta', 'clock', 'note blocks', 'when it last rang, by the wall clock (toys/notes.js)', { save: 'never' }),
    flash: f('meta', 'number', 'note blocks', 'its ring flash, faded as it is drawn', { save: 'never' }),

    // ---- What a body is, carried over when a save is loaded (scene/serialize.js addParts) ---------------------------
    note: f('meta', 'text', 'note blocks', 'its note', { load: 'carried' }),
    levelLocked: f('meta', 'flag', "a level's own things", 'the player can\'t move or erase it', { load: 'carried' }),
    isHero: f('meta', 'flag', 'the golden ball', 'the golden ball', { load: 'carried' }),
    isGate: f('meta', 'flag', 'crates', 'a crate of a level', { load: 'carried' }),
    acidProof: f('meta', 'flag', ANY, 'acid leaves it alone', { load: 'carried' }),
    hazard: f('meta', 'flag', 'spikes', 'pops the golden ball', { load: 'carried' }),
    fragile: f('meta', 'flag', 'glass things of a level', 'breaks easily', { load: 'carried' }),
    obsidian: f('meta', 'flag', 'stone from lava', 'obsidian', { load: 'carried' }),
    terrain: f('meta', 'object', 'terrain', 'what of the terrain it is', { load: 'carried' }),
    scenery: f('meta', 'flag', 'terrain trees', 'things pass through it', { load: 'carried' }),
    leaf: f('meta', 'flag', 'terrain leaves', 'a leaf', { load: 'carried' }),
    tuned: f('meta', 'object', ANY, 'what the Select tool changed', { load: 'carried' }),
    chime: f('meta', 'flag', 'note blocks of a level', 'must be rung', { load: 'carried' }),
    chimeOrder: f('meta', 'number', 'note blocks of a level', 'its place in the order', { load: 'carried' }),
    remains: f('meta', 'text', 'embers, lumps, beads', 'what fire or heat left it as', { load: 'carried' }),
    magnet: f('meta', 'object', 'magnets', 'its magnet', { load: 'carried' }),
    fan: f('meta', 'object', 'fans', 'its fan', { load: 'carried' }),
    dispenser: f('meta', 'object', 'dispensers', 'its dispenser (the fields below)', { load: 'carried' }),
    battery: f('meta', 'object', 'batteries', 'its battery: strength, length (docs/electricity.md)', { load: 'carried' }),
    lamp: f('meta', 'object', 'lamps', 'its lamp: size (docs/electricity.md)', { load: 'carried' }),
    gadget: f('meta', 'object', 'level elements', 'its element: kind, settings and state (docs/level-elements.md)', { load: 'carried' }),
    // ---- Electricity (physics/electricity.js) --------------------------------------------------------------------
    volts: f('meta', 'number', 'bodies a current has reached', 'its potential at the last solve (a battery: its + end); the next solve starts from it', {
        rewind: { electric: 'or none' }, save: 'runtime' }),
    volts2: f('meta', 'number', 'batteries a current has reached', 'its − end\'s potential at the last solve', { rewind: { electric: 'or none' }, save: 'runtime' }),
    amps: f('meta', 'number', 'bodies a current has reached', 'the current through it this tick', { rewind: { electric: 'number' }, save: 'runtime' }),
    cgR: f('meta', 'number', 'bodies a current has reached', 'the solve\'s residual at it, carried to the next tick while its circuit is unchanged and unsolved', {
        rewind: { electric: 'or none' }, save: 'runtime' }),
    cgP: f('meta', 'number', 'bodies a current has reached', 'the solve\'s search direction at it (the same)', { rewind: { electric: 'or none' }, save: 'runtime' }),
    cgR2: f('meta', 'number', 'batteries a current has reached', 'cgR at its − end', { rewind: { electric: 'or none' }, save: 'runtime' }),
    cgP2: f('meta', 'number', 'batteries a current has reached', 'cgP at its − end', { rewind: { electric: 'or none' }, save: 'runtime' }),
    airFriction: f('meta', 'number', ANY, 'its own drag in the air', { load: 'after material' }),

    // ---- A dispenser (customMeta.dispenser) -----------------------------------------------------------------------
    remaining: f('dispenser', 'number', 'dispensers', 'drops it has left', { rewind: { dispenser: 'as is' }, saveAs: 'full' }),
    carry: f('dispenser', 'number', 'dispensers', 'part of a drop owed from the last step', { rewind: { dispenser: 'number' }, saveAs: 0 }),

    // ---- A wooden pulley rope on fire (physics/rope-fire.js, docs/pulleys.md section 7): on the joint --------------
    // (u: px of rope from its first tie, along the rope as it is made)
    ropeCook: f('joint', 'number', 'wooden pulley ropes', 'how far heat has cooked it towards catching (by its hottest point)', {
        rewind: { rope: 'number' }, retry: { rope: [0, 'if set'] } }),
    ropeLit: f('joint', 'flag', 'wooden pulley ropes', 'on fire', { rewind: { rope: 'flag' }, retry: { rope: [false, 'if set'] } }),
    ropeLitAt: f('joint', 'number', 'wooden pulley ropes', 'u where it caught: it parts there', { rewind: { rope: 'number' }, retry: { rope: [0, 'if set'] } }),
    ropeLo: f('joint', 'number', 'wooden pulley ropes', 'u of the end of its burning stretch nearer its first tie', {
        rewind: { rope: 'number' }, retry: { rope: [0, 'if set'] } }),
    ropeHi: f('joint', 'number', 'wooden pulley ropes', 'u of the other end of its burning stretch', { rewind: { rope: 'number' }, retry: { rope: [0, 'if set'] } }),
    ropeBurnt: f('joint', 'number', 'wooden pulley ropes', 'seconds it has burnt since it caught', { rewind: { rope: 'number' }, retry: { rope: [0, 'if set'] } }),
    // ---- A metal pulley rope, a cable, carrying a current (physics/rope-cable.js, docs/pulleys.md section 8) --------
    ropeHeat: f('joint', 'number', 'metal pulley ropes (cables)', 'how hot the current has made it (as a body\'s heat: it melts through at metal\'s blowsAt)', {
        rewind: { rope: 'number' }, retry: { rope: [0, 'if set'] } }),

    // ---- The body itself ------------------------------------------------------------------------------------------
    x: f('body', 'number', 'every body', 'where it is, across', { path: 'position.x', rewind: { motion: 'float32' } }),
    y: f('body', 'number', 'every body', 'where it is, down', { path: 'position.y', rewind: { motion: 'float32' } }),
    angle: f('body', 'number', 'every body', 'how it is turned', { path: 'angle', rewind: { motion: 'float32' } }),
    vx: f('body', 'number', 'every body', 'its speed across', { path: 'velocity.x', rewind: { motion: 'float32' } }),
    vy: f('body', 'number', 'every body', 'its speed down', { path: 'velocity.y', rewind: { motion: 'float32' } }),
    spin: f('body', 'number', 'every body', 'how fast it turns', { path: 'angularVelocity', rewind: { motion: 'float32' } })
};

// The planes of a body's cell grid (physics/grid.js): one number a cell, or one a grid. kept: when gridSnapshot keeps
// it (always, only once the grid has burnt, only where the plane is there); blank: what a plane not kept is filled
// with on a restore; overlay: what F3 shows.
export const CELL_FIELDS = {
    heat: { type: 'Float32Array', per: 'cell', means: 'heat of the cell', rewind: 'always', overlay: true },
    fuel: { type: 'Float32Array', per: 'cell', means: 'fuel left (1 fresh, below 0 smouldering)', rewind: 'if burnt', blank: 1 },
    state: { type: 'Uint8Array', per: 'cell', means: 'unlit, burning, spent or gone', rewind: 'if burnt', blank: 'UNLIT' },
    wet: { type: 'Float32Array or null', per: 'cell', means: 'how wet the cell is', rewind: 'if there' },
    eaten: { type: 'Float32Array or null', per: 'cell', means: 'how far acid has eaten the cell', rewind: 'if there' },
    owed: { type: 'number', per: 'grid', means: 'what the cells owe (ash, char)', rewind: 'always' },
    tarLeft: { type: 'number', per: 'grid', means: 'tar left in a burning rubber body (fuels.js)' },
    spare: { type: 'Float32Array', per: 'cell', means: 'scratch for the heat step (swapped with heat)' },
    gone: { type: 'number', per: 'grid', means: 'cells gone, counted again on a restore', derived: true },
    mean: { type: 'number', per: 'grid', means: 'mean heat, worked out again on a restore', derived: true },
    hot: { type: 'number', per: 'grid', means: 'hottest cell, worked out again on a restore', derived: true }
};

// ---- Named changes (docs/material-framework.md, "Stage 2: state (design)") ---------------------------------------
// Each is a change to how the game behaves that the user has to say yes to by name. Each changes declarations
// only: switchChange(name, true) and initState() put it into the lists (the dev check does this to measure it);
// none is on in the game.
// Each entry: means (what changes, in a line), fields: { key: what is put into its declaration }.
export const CHANGES = {
    retryClearsMarks: {
        means: "A level's Retry takes away a face's char and what blasts wore off a thing (today wood stays black, and a wall a blast cracked stays weaker, after Retry)",
        fields: { faceChar: { retry: { material: [0, 'if set'] } }, blastWear: { retry: { material: [0, 'if set'] } } }
    }
};
const switched = new Set();

export function switchChange(name, on) {
    if (!CHANGES[name]) throw new Error(`No named change ${name}`);
    if (on) switched.add(name);
    else switched.delete(name);
    built = false;
    initState();
}

export function changesOn() {
    return [...switched];
}

// The declarations with the switched-on changes put in
function fieldsNow() {
    if (switched.size === 0) return FIELDS;
    const out = { ...FIELDS };
    for (const name of switched) {
        for (const [key, how] of Object.entries(CHANGES[name].fields)) {
            const was = out[key] || {};
            const next = { ...was };
            for (const [k, v] of Object.entries(how)) next[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...was[k], ...v } : v;
            out[key] = next;
        }
    }
    return out;
}

// ---- The lists ----------------------------------------------------------------------------------------------------
// Arrays and objects filled in place by initState, so a module may hold them from import on.
export const RUNTIME_KEYS = []; // a save leaves these out, and a body with one of them set is changing for now (changing())
export const NEVER_SAVED = []; // a save leaves these out too
export const CARRIED_ON_LOAD = []; // a loaded body made by a factory takes these from the save, in this order
export const AFTER_MATERIAL_ON_LOAD = []; // ...and these after its material and grip, in an exact save
export const FINGERPRINT = []; // [key, 'number' | 'flag'] the fire lab's fingerprint holds after the moving numbers
export const SAVED_AS = {}; // dispenser key -> what a save writes for it
export const MOTION = []; // Rewind's moving numbers, in their order in a snapshot
export const CELL_PLANES = { always: [], ifBurnt: [], ifThere: [], perGrid: [], overlay: 'heat' };
const groups = {}; // rewind group -> { keys, size, keep, putBack, blank, lists, clear, restart }
const resets = {}; // retry group -> function(meta)
let reviveNow = null;
let changingNow = null;
let keepMotion = null;
let built = false;

const prop = k => `m[${JSON.stringify(k)}]`;
const lit = v => (v === undefined ? 'undefined' : JSON.stringify(v));

function codecOf(c) {
    return { kept: /^(number|flag|as is|or none)/.test(c), flag: c.startsWith('flag'), lists: c.endsWith(', lists'), asIs: c === 'as is', orNone: c === 'or none' };
}

// The code of one group's copying, written from its fields
function compileGroup(fields, group) {
    const kept = [];
    const cleared = [];
    const restarted = [];
    for (const [key, d] of Object.entries(fields)) {
        const c = d.rewind && d.rewind[group];
        if (c && codecOf(c).kept) kept.push([key, codecOf(c), d.empty === undefined ? 0 : d.empty]);
        const r = d.restore && d.restore[group];
        if (r) (r[1] === 'all' ? cleared : restarted).push([key, r[0]]);
    }
    const keep = kept.map(([k, c, e], j) => {
        const v = prop(k);
        if (c.asIs) return `out[o + ${j}] = ${v};`;
        if (c.orNone) return `out[o + ${j}] = ${v} === undefined ? NaN : ${v};`;
        if (c.flag) return `out[o + ${j}] = ${v} ? 1 : 0;`;
        return `out[o + ${j}] = ${v} || ${lit(e)};`;
    });
    const put = kept.map(([k, c], j) => {
        const v = `v[o + ${j}]`;
        if (c.asIs) return `${prop(k)} = ${v};`;
        if (c.orNone) return `${prop(k)} = Number.isNaN(${v}) ? undefined : ${v};`;
        if (c.flag) return `${prop(k)} = ${v} > 0;`;
        return `${prop(k)} = ${v};`;
    });
    const blank = kept.map(([k, c, e]) => `${prop(k)} = ${c.flag ? 'false' : lit(e)};`);
    // whether a row just kept puts back what blank() writes: `value || empty` is empty only then, a flag is 0, and a
    // value kept as is must be the empty one to the bit (orNone puts NaN back as undefined: never blank if empty is NaN)
    const isBlank = kept.map(([, c, e], j) => {
        if (c.flag) return `out[o + ${j}] === 0`;
        if (c.orNone && Number.isNaN(e)) return 'false';
        if (c.asIs || c.orNone) return `Object.is(out[o + ${j}], ${lit(e)})`;
        return `out[o + ${j}] === ${lit(e)}`;
    });
    const listed = kept.filter(([, c]) => c.lists).map(([k, c]) => (c.flag ? `${prop(k)}` : `${prop(k)} > 0`));
    /* eslint-disable no-new-func */
    return {
        keys: kept.map(([k]) => k),
        size: kept.length,
        keep: new Function('m', 'out', 'o', keep.join('\n')),
        // only the rows that put back more than blank() writes, one after another (Rewind leaves the rest out): rowOf
        // gets a member's row or -1, and a member is left out only where also free (1) says the caller's own columns
        // are blank; the caller writes those (from column size on). Returns how many rows are kept.
        keepSome: new Function('bodies', 'out', 'row', 'rowOf', 'free', `let kept = 0;\nfor (let i = 0; i < bodies.length; i++) {\nconst m = bodies[i].customMeta;\nconst o = kept * row;\n${keep.join('\n')}\nif (free[i] === 1 && ${isBlank.length ? isBlank.join(' && ') : 'true'}) rowOf[i] = -1;\nelse rowOf[i] = kept++;\n}\nreturn kept;`),
        putBack: new Function('m', 'v', 'o', put.join('\n')),
        blank: new Function('m', blank.join('\n')),
        lists: new Function('m', `return ${listed.length ? listed.join(' || ') : 'true'};`),
        clear: new Function('m', cleared.map(([k, v]) => `${prop(k)} = ${lit(v)};`).join('\n')),
        restart: new Function('m', restarted.map(([k, v]) => `${prop(k)} = ${lit(v)};`).join('\n'))
    };
}

function compileReset(fields, group) {
    const lines = [];
    for (const [key, d] of Object.entries(fields)) {
        const r = d.retry && d.retry[group];
        if (r === undefined || r === 'hook') continue;
        if (Array.isArray(r) && r[1] === 'if set') lines.push(`if (${prop(key)}) ${prop(key)} = ${lit(r[0])};`);
        else lines.push(`${prop(key)} = ${lit(r)};`);
    }
    return new Function('m', lines.join('\n'));
}

function fill(list, items) {
    list.length = 0;
    list.push(...items);
}

export function initState() {
    if (built) return;
    const fields = fieldsNow();
    const entries = Object.entries(fields);
    const where = (key, d, w) => (d.where || 'meta') === w;
    fill(RUNTIME_KEYS, entries.filter(([k, d]) => where(k, d, 'meta') && d.save === 'runtime').map(([k]) => k));
    fill(NEVER_SAVED, entries.filter(([k, d]) => where(k, d, 'meta') && d.save === 'never').map(([k]) => k));
    fill(CARRIED_ON_LOAD, entries.filter(([, d]) => d.load === 'carried').map(([k]) => k));
    fill(AFTER_MATERIAL_ON_LOAD, entries.filter(([, d]) => d.load === 'after material').map(([k]) => k));
    fill(FINGERPRINT, entries.filter(([, d]) => d.fingerprint).map(([k, d]) => [k, d.type === 'flag' ? 'flag' : 'number']));
    fill(MOTION, entries.filter(([, d]) => d.rewind && d.rewind.motion).map(([k]) => k));
    for (const k of Object.keys(SAVED_AS)) delete SAVED_AS[k];
    for (const [k, d] of entries) if (d.saveAs !== undefined) SAVED_AS[k] = d.saveAs;
    for (const g of Object.keys(REWIND_GROUPS)) groups[g] = compileGroup(fields, g);
    for (const g of Object.keys(RETRY_GROUPS)) resets[g] = compileReset(fields, g);
    // (a key at its empty value, as Rewind and Retry leave every body with a material, is not changing)
    changingNow = new Function('m', `return !!(${RUNTIME_KEYS.map(k => `(${prop(k)} && ${prop(k)} !== ${lit(fields[k].empty === undefined ? 0 : fields[k].empty)})`).join(' || ') || 'false'});`);
    reviveNow = new Function('m', entries.filter(([, d]) => d.revive !== undefined).map(([k, d]) => `${prop(k)} = ${lit(d.revive)};`).join('\n'));
    keepMotion = new Function('bodies', 'out', `for (let i = 0, o = 0; i < bodies.length; i++, o += ${MOTION.length}) {\nconst b = bodies[i];\n${MOTION.map((k, j) => `out[o + ${j}] = b.${fields[k].path};`).join('\n')}\n}`);
    const cells = Object.entries(CELL_FIELDS);
    fill(CELL_PLANES.always, cells.filter(([, c]) => c.per === 'cell' && c.rewind === 'always').map(([k]) => k));
    fill(CELL_PLANES.ifBurnt, cells.filter(([, c]) => c.rewind === 'if burnt').map(([k, c]) => [k, c.blank]));
    fill(CELL_PLANES.ifThere, cells.filter(([, c]) => c.rewind === 'if there').map(([k]) => k));
    fill(CELL_PLANES.perGrid, cells.filter(([, c]) => c.per === 'grid' && c.rewind === 'always').map(([k]) => k));
    CELL_PLANES.overlay = cells.find(([, c]) => c.overlay)[0];
    built = true;
}

// One Rewind group's copying: { keys, size, keep(meta, out, o), putBack(meta, values, o), blank(meta) (a member not
// in the snapshot: its kept fields as when not set), lists(meta) (is it kept at all: fuels.js), clear(meta) (the
// group's 'all' restore values), restart(meta) (its 'each' restore values) }
export function rewindGroup(group) {
    if (!built) initState();
    return groups[group];
}

// What Retry sets in one group: a function of a customMeta
export function retryOf(group) {
    if (!built) initState();
    return resets[group];
}

// Whether a body's grip, bounce and weight are changed for now, so a save doesn't write them exactly: one of its
// runtime keys holds more than its empty value (a function of a customMeta)
export function changing() {
    if (!built) initState();
    return changingNow;
}

// What Rewind or Retry sets on a body it brings back (a function of a customMeta)
export function reviver() {
    if (!built) initState();
    return reviveNow;
}

// Rewind's moving numbers of every body of a list into out, a row each (float32: toys/rewind.js)
export function motionKeeper() {
    if (!built) initState();
    return keepMotion;
}

initState();
