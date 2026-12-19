// Water, sand, acid, lava, ash, oil, tar and gunpowder particles, and how acid and lava melt things. (Molten
// glass: glassworks.js; the fuels' fire: fuels.js.)
import { playFxNote, playHiss } from '../audio/audio.js';
import { Body, Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { FLAG, has, kindOf } from '../matter/registry.js';
import { FLUID_HINTS, FLUID_TYPES } from '../matter/tables.js';
import { addDrops, allDrops, createDrop, isDrop } from './drops/index.js';
import { eachContact } from './contacts.js';
import { eachDropPair } from './drops/particles.js';
import { acidBite, acidGone, acidMeetsAsh, shareSpent, spendAcid, thinAcid, wholeAreaOf } from './acid.js';
import { acidMeltsIce, materialOf } from './materials.js';
import { physicsRandom } from './random.js';
import { MIX_RULES } from '../matter/pairs.js';
import { cellOf, compilePairs, contactKind } from './pairs.js';
import { burstSparks, consumeBodies } from '../toys/common.js';

// Liquid or Sand particle emitter
// The drop kinds (water, sand, acid, lava, ash, molten glass, slag, oil, tar, gunpowder, cinders): each defined in
// js/matter/drops.js, FLUID_TYPES[kind] its label, emoji, colour, how many the brush makes at once, its radius (a
// share of the Brush / Shape Size slider), bounce, grip, density and drag, and whether it is never put to sleep or
// is a fuel; FLUID_HINTS the hint under the brush's button for the ones it pours (js/matter/tables.js).
export { FLUID_HINTS, FLUID_TYPES };

// Drops are made by the drop store (js/physics/drops/): makeFluidDrop is its createDrop, kept for the dev labs
export { createDrop as makeFluidDrop };

// The Liquid tool's drops at (x, y): the liquid's own count times the flow (state.fluidRate), at least one, and no
// more than `most` (what is left of a level's pour). Returns how many it made.
export function spawnFluidParticles(x, y, most = Infinity) {
    const kind = FLUID_TYPES[state.fluidType] ? state.fluidType : 'water';
    const type = FLUID_TYPES[kind];
    const r = Math.max(2, state.brushSize * type.radius);
    const spread = Math.max(state.brushSize * 1.1, r * 4);
    const spawned = [];
    const count = Math.min(most, Math.max(1, Math.round(type.count * (state.fluidRate || 1))));
    for (let i = 0; i < count; i++) {
        const ox = x + (physicsRandom() - 0.5) * spread;
        const oy = y + (physicsRandom() - 0.5) * spread;
        spawned.push(createDrop(ox, oy, kind, r));
    }
    if (spawned.length > 0) {
        addDrops(spawned);
        state.actionHistory.push({ bodies: spawned, constraints: [] });
    }
    return spawned.length;
}

// ---- Acid & lava -----------------------------------------------------
const BALLOON_POPS = 0.1; // share of a balloon eaten that pops it
const SPLASH = 2; // px a step: acid landing on a thing this fast or faster (a fall of 7 px) bites it in full

// How much of a splash a drop that just touched a thing is (collisions.js): acid that only jostles against it in
// a pool bites about as acid lying there does (soakStep), not as one landing on it. Lava splashes in full.
export function splashOf(drop, approach) {
    return has(drop.customMeta.fluidKind, FLAG.acidic) ? Math.min(1, Math.max(0, approach) / SPLASH) : 1;
}

// share: 1 for a splash, less for a drop that is just lying there (soakStep)
// at: where they touch (or null)
export function corrode(victim, drop, at, share = 1) {
    const meta = victim.customMeta || (victim.customMeta = {});
    if (meta.isFluid || meta.isJellyNode || meta.acidProof || meta.isArenaBound || meta.consumed || !(share > 0)) return;
    const kind = drop.customMeta.fluidKind;
    const type = FLUID_TYPES[kind];
    // A body with a material: lava heats it instead (physics/materials.js); acid eats some materials
    // faster than others (its acid), and glass and stone not at all
    const mat = materialOf(victim);
    if (mat && (has(kind, FLAG.heatsMaterials) || !mat.acid)) return;
    // Fixed things are safe (walls, the ground), except fixed pieces of a material acid eats: a wooden gate
    if (victim.isStatic && (!mat || meta.terrain)) return;
    // A splash eats up to 140 px² of a thing with no material (a material: its acid times that), so bigger things
    // take more hits: a 26 px block ~10, a long stroke ~35. A small thing takes at least 5 (a material: 5 times its
    // acid), so a chip goes faster than a block. Fragile things go faster (a crate: it is hollow), thinned acid
    // (mixFluids) slower. By its size before anything ate it, so it doesn't go faster as it shrinks.
    const acid = mat ? mat.acid : 1;
    const whole = wholeAreaOf(victim);
    const strength = has(kind, FLAG.acidic) ? drop.customMeta.strength || 1 : 1;
    const bite = share * (meta.fragile || 1) * acid * strength * type.corrosion / (5 * acid + whole / 140);
    const pt = at || victim.position;
    if (!has(kind, FLAG.acidic)) {
        meta.melt = (meta.melt || 0) + bite;
    } else if (mat && mat.melts) {
        // Ice it melts into water, as salt does (materials.js), and the water then thins the acid
        acidMeltsIce(victim, bite, at);
        spendAcid(drop, victim, bite * whole);
    } else {
        // Acid fizzes, gives off fumes, shrinks what it eats and leaves slag as it goes, and is used up by what it
        // eats (physics/acid.js). A balloon pops once it is eaten a little.
        const before = meta.melt || 0;
        meta.melt = before + bite;
        acidBite(victim, Math.min(1, meta.melt) - Math.min(1, before), pt, drop);
        if (mat && mat.pops && meta.melt >= BALLOON_POPS) state.pendingPop.add(victim);
    }
    if (share >= 1 || Math.random() < share) {
        burstSparks(pt.x, pt.y, 2, kindOf(kind).splashSparks, 2);
        playHiss();
    }
    if (meta.melt >= 1) state.pendingDissolve.add(victim);
    // Each splash of lava uses up some of it
    if (has(kind, FLAG.spentBySplash) && physicsRandom() < share * 0.08) state.pendingDissolve.add(drop);
}

// ---- Acid at rest ----------------------------------------------------
const SOAK_EVERY = 8; // steps between passes
const SOAK = 0.12; // of a splash, each pass, for every drop lying against a thing

// A splash bites once, as it lands (collisions.js). Acid lying against a thing keeps eating it, slowly: a
// block at the bottom of a pool goes on dissolving, and a puddle against a wooden gate is through it in a
// few seconds. (Lava too, on things with no material; a material it heats instead.)
export function soakStep() {
    if (state.stepCounter % SOAK_EVERY !== 0 || !state.gravityEnabled || !anyCorrosive()) return;
    soaked.clear();
    eachContact(soakPair);
    eachDropPair(soakPair); // (particle drops lying against each other: not in eachContact)
}

// The drops that have bitten each thing this pass: a drop bites a thing once a pass, however many of its parts it
// touches (a thing remade from its cells is made of many: material grid stage 5d)
const soaked = new Map();
function soakedYet(drop, b) {
    let by = soaked.get(b);
    if (!by) soaked.set(b, (by = new Set()));
    if (by.has(drop)) return true;
    by.add(drop);
    return false;
}

// Is there a drop of acid or lava in the world? Without one a pass does nothing (soakPair: only those eat, and
// only acid mixes), and the contacts needn't be gone over: a pile has thousands
function anyCorrosive() {
    const all = allDrops();
    for (let i = 0; i < all.length; i++) {
        const kind = all[i].customMeta && all[i].customMeta.fluidKind;
        if (kind && FLUID_TYPES[kind] && FLUID_TYPES[kind].corrosion) return true;
    }
    return false;
}

function soakPair(a, b, contact) {
    const ka = a.customMeta && a.customMeta.fluidKind;
    const kb = b.customMeta && b.customMeta.fluidKind;
    if (ka && kb) {
        // Acid and water lying side by side go on mixing where they meet; what acid has eaten spreads through it
        if (ka !== kb) mixFluids(a, b, THIN_AT_REST);
        else if (has(ka, FLAG.acidic) && !a.customMeta.consumed && !b.customMeta.consumed) shareSpent(a, b);
        return;
    }
    if (!ka && !kb) return;
    const drop = ka ? a : b;
    if (!FLUID_TYPES[ka || kb].corrosion || drop.customMeta.consumed) return;
    const victim = ka ? b : a;
    if (soakedYet(drop, victim.parent || victim)) return;
    corrode(victim, drop, contact.point, SOAK);
}

// ---- Acid in water ---------------------------------------------------
const THIN_CHANCE = 0.5; // that a drop of water thins the drop of acid it runs into
const THIN_AT_REST = 0.1; // and each pass of soakStep, while the two lie against each other

// Two drops of different liquids met. Water thins acid by steps: the drop of water turns a little sour (it can't
// thin any more acid) and the acid is half as strong, and half as much, each time; the third drop of water leaves
// sour water (physics/acid.js thinAcid). So a splash of acid is lost in a pond, and a cup of water barely weakens
// a pool of acid. Ash, which is alkaline, fizzes away in acid and uses some of it up (acidMeetsAsh).
// (js/matter/pairs.js MIX_RULES: each rule gets the acid, the other drop and the chance)
export function mixFluids(a, b, chance = THIN_CHANCE) {
    const rule = cellOf(mixTable || (mixTable = compilePairs(MIX_RULES, MIX)), contactKind(a.customMeta), contactKind(b.customMeta));
    if (rule) rule(a, b, chance);
}
let mixTable = null; // (made on first use)
// Start-up (fuels.js initFuels, with the touch rules): every mix rule a row names has its function
export function checkMixFunctions() {
    const missing = MIX_RULES.filter(row => row[2] !== null && typeof MIX[row[2]] !== 'function').map(row => row[2]);
    if (missing.length > 0) throw new Error(`matter: mix rules with no function: ${missing.join(', ')}`);
}
const MIX = {
    acidEatsAsh(acid, ash, chance) {
        if (acid.customMeta.consumed || ash.customMeta.consumed || state.pendingDissolve.has(ash) || physicsRandom() > chance) return;
        acidMeetsAsh(acid, ash);
        if (Math.random() < 0.3) playHiss();
    },
    acidThins(acid, water, chance) {
        if (water.customMeta.sour) return;
        if (acid.customMeta.thinned || water.customMeta.thinned || physicsRandom() > chance) return;
        water.customMeta.thinned = true;
        state.pendingDissolve.add(water);
        if (thinAcid(acid)) {
            acid.customMeta.thinned = true;
            state.pendingDissolve.add(acid);
        }
    }
};

// The drop of sour water a thinned drop turns into, moving the way it was
function sourWater(drop) {
    const r = drop.circleRadius || 4;
    const d = createDrop(drop.position.x, drop.position.y, 'water', r, drop.frictionAir);
    Object.assign(d.customMeta, { sour: true, derived: true, wasConsumed: true });
    Body.setVelocity(d, { x: drop.velocity.x, y: drop.velocity.y });
    return d;
}

export function processDissolves() {
    const list = [...state.pendingDissolve];
    state.pendingDissolve.clear();
    const melted = list.filter(b => !isDrop(b));
    const slag = [];
    melted.forEach(b => {
        burstSparks(b.position.x, b.position.y, 18, ['#d9f99d', '#a3e635', '#fde047', '#71717a'], 3);
        slag.push(...acidGone(b)); // (what acid ate through leaves the last of its slag and fumes)
    });
    if (melted.length > 0) playFxNote('G3', 0.35, 100);
    // Thinned drops are replaced, not changed, so Rewind and Retry bring the acid and the water back
    const thinned = list.filter(b => b.customMeta && b.customMeta.thinned);
    const sour = [];
    thinned.forEach(b => {
        b.customMeta.thinned = false;
        if (!b.customMeta.consumed) sour.push(sourWater(b));
    });
    consumeBodies(list, true);
    if (sour.length > 0) addDrops(sour);
    if (slag.length > 0) addDrops(slag);
}
