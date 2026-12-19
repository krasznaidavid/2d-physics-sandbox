// What happens on impact: sparks, chimes, note blocks, corrosion and challenge spikes.
import { popHero, ringChime } from '../challenges/challenge.js';
import { playCollisionNote } from '../audio/audio.js';
import { state } from '../core/state.js';
import { onImpact } from './contacts.js';
import { FLUID_TYPES, corrode, mixFluids, splashOf } from './fluids.js';
import { materialImpact } from './materials.js';
import { ringNoteBlock } from '../toys/notes.js';
import { isDrop } from './drops/index.js';

export const MAX_SPARKS = 400;

export function initCollisions() {
    onImpact(hit);
}

// A drop splashes a thing once a step, however many of its parts it lands on (a thing remade from its cells is made
// of many: material grid stage 5d)
const splashed = new Set();
let splashStep = -1;
function splashedYet(drop, victim) {
    if (state.stepCounter !== splashStep) {
        splashed.clear();
        splashStep = state.stepCounter;
    }
    const key = drop.id + '/' + victim.id;
    if (splashed.has(key)) return true;
    splashed.add(key);
    return false;
}

function hit(a, b, impact) {
    const metaA = a.customMeta;
    const metaB = b.customMeta;

    // Acid & lava eat whatever they touch
    const corrosiveA = !!(metaA && metaA.fluidKind && FLUID_TYPES[metaA.fluidKind] && FLUID_TYPES[metaA.fluidKind].corrosion);
    const corrosiveB = !!(metaB && metaB.fluidKind && FLUID_TYPES[metaB.fluidKind] && FLUID_TYPES[metaB.fluidKind].corrosion);
    if (corrosiveA !== corrosiveB) {
        const drop = corrosiveA ? a : b;
        const victim = corrosiveA ? b : a;
        if (!splashedYet(drop, victim)) corrode(victim, drop, impact.point, splashOf(drop, impact.approach));
    }
    // Water thins acid
    if (metaA && metaB && metaA.fluidKind && metaB.fluidKind && metaA.fluidKind !== metaB.fluidKind) {
        mixFluids(a, b);
    }

    // Glass and ice break and TNT goes off on a hard enough hit, balloons pop on spikes and shards
    if ((metaA && metaA.material) || (metaB && metaB.material)) {
        materialImpact(a, b, impact.approach, impact.point, impact);
    }

    // Challenge spikes pop the golden ball
    if (metaA && metaB && ((metaA.isHero && metaB.hazard) || (metaB.isHero && metaA.hazard))) {
        popHero(metaA.isHero ? a : b);
    }

    // Note blocks sing instead of the usual chime
    const noteBlock = metaA && metaA.note ? a : (metaB && metaB.note ? b : null);
    if (noteBlock) {
        const hitter = noteBlock === a ? b : a;
        const hitSpeed = noteBlock === a ? impact.speedB : impact.speedA;
        const minSpeed = isDrop(hitter) ? 3 : 0.8;
        if (hitSpeed > minSpeed) {
            ringNoteBlock(noteBlock, hitSpeed);
            if (noteBlock.customMeta.chime) ringChime(noteBlock);
        }
    } else if (impact.speed > 2.6) {
        playCollisionNote(impact.speed, impact.mass);
    }

    const fluidOnFluid = isDrop(a) && isDrop(b);
    if (!fluidOnFluid && impact.speed > 5.2 && state.particles.length < MAX_SPARKS && impact.point) {
        const pt = impact.point;
        const sparkColor = (metaA && metaA.color) || (metaB && metaB.color) || '#fde047';
        const count = Math.min(8, Math.floor(impact.speed * 0.7));
        for (let s = 0; s < count; s++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.5 + Math.random() * 4.5;
            state.particles.push({
                x: pt.x,
                y: pt.y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                life: 1.0,
                color: sparkColor
            });
        }
    }
}
