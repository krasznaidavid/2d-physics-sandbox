// The stress tests (pause menu → Load a preset → Stress tests): big scenes for seeing how the game holds up
// with hundreds of bodies, drops, rope beads or burning planks at once. scene/benchmarks.js times four of them.
// Built in world coordinates (1600 x 900, the floor's top at 894; the top bar covers about the first 90), and the
// same every time: Math.random is seeded while one is built.
import { Constraint } from '../core/engine.js';
import { recordPoseSnapshot } from '../physics/body-utils.js';
import { createPrimitiveShape, createStrokeRigidBody } from '../physics/factories.js';
import { createSoftBodyJelly } from '../physics/jelly.js';
import { kit } from '../challenges/kit.js';

const K = kit((x, y) => ({ x, y }));
const FLOOR = 894;
const WALL = '#6366f1';
const SHAPES = ['rectangle', 'circle', 'triangle', 'pentagon', 'square', 'star-hull'];

// Runs fn with Math.random seeded (mulberry32), so a scene comes out the same each time
function seeded(seed, fn) {
    const random = Math.random;
    let s = seed;
    Math.random = () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    try {
        return fn();
    } finally {
        Math.random = random;
    }
}

function wall(points, thickness = 16) {
    return createStrokeRigidBody(points.map(([x, y]) => ({ x, y })), thickness, WALL, true);
}

// The i-th of a mix of shapes, size across
function shape(i, x, y, size) {
    const kind = SHAPES[i % SHAPES.length];
    const color = `hsl(${(i * 47) % 360}, 80%, 64%)`;
    return createPrimitiveShape(kind, x, y, size, kind === 'rectangle' ? size * 0.7 : size, color, false);
}

export const STRESS_PRESETS = {
    // About 500 mixed shapes hang over three rows of pegs, then rain down and pile up
    avalanche: {
        toast: 'Loaded Shape Avalanche: about 500 shapes over a field of pegs. Turn on gravity!',
        build() {
            const bodies = [];
            let i = 0;
            for (let y = 100; y <= 480; y += 34) {
                for (let x = 70; x <= 1530; x += 36) bodies.push(shape(i++, x + (Math.random() - 0.5) * 4, y, 16 + Math.random() * 10));
            }
            for (let row = 0; row < 3; row++) {
                for (let x = 60 + (row % 2) * 55; x < 1560; x += 110) bodies.push(createPrimitiveShape('circle', x, 540 + row * 70, 18, 18, WALL, true));
            }
            return bodies;
        }
    },
    // A pyramid of 465 bricks, 30 rows high, and a metal ball that rolls off a ramp into its side
    pyramid: {
        toast: 'Loaded Brick Pyramid: 465 bricks and a cannonball. Turn on gravity!',
        build() {
            const bodies = [];
            const rows = 30;
            const bw = 40;
            const bh = 20;
            for (let r = 0; r < rows; r++) {
                const count = rows - r;
                const y = FLOOR - bh / 2 - r * (bh + 0.2);
                const x0 = 800 - ((count - 1) * (bw + 1)) / 2;
                const color = `hsl(${18 + r * 2}, 70%, ${50 + (r % 2) * 6}%)`;
                for (let k = 0; k < count; k++) bodies.push(createPrimitiveShape('rectangle', x0 + k * (bw + 1), y, bw, bh, color, false));
            }
            bodies.push(wall([[110, 190], [330, 300]]), K.ball(150, 140, 26, 'metal'));
            return bodies;
        }
    },
    // About 5,000 water drops, the most the game aims for: a block hangs over a ramp and pours down past a wall into
    // a pool of wooden crates, and a second falls on the crates from above
    flood: {
        toast: 'Loaded Liquid Flood: about 5,000 drops of water. Turn on gravity!',
        build() {
            const bodies = [
                wall([[40, 420], [800, 640]]),
                wall([[742, 720], [742, FLOOR]]),
                ...K.pool(60, 40, 700, 340, 'water'),
                ...K.pool(840, 40, 1540, 340, 'water')
            ];
            for (let i = 0; i < 12; i++) bodies.push(K.block(800 + (i % 6) * 125, FLOOR - 22 - Math.floor(i / 6) * 46, 52, 40, 'wood'));
            return bodies;
        }
    },
    // Blocks of water, lava and sand fall into one funnel: the lava boils the water into steam and stone
    liquidMix: {
        toast: 'Loaded Water, Lava & Sand: about 2,000 drops into one funnel. Turn on gravity!',
        build() {
            return [
                wall([[60, 460], [740, 700]]),
                wall([[1540, 460], [860, 700]]),
                ...K.pool(120, 110, 520, 250, 'water'),
                ...K.pool(600, 110, 1000, 250, 'lava'),
                ...K.pool(1080, 110, 1480, 250, 'sand')
            ];
        }
    },
    // 26 ropes of 44 beads hang from pins, and a metal wrecking ball on a rod swings down through them from the
    // left (on a rope of its own it would drape over the ropes' tops and stay there)
    ropes: {
        toast: 'Loaded Rope Curtain: 26 long ropes and a wrecking ball. Turn on gravity!',
        build() {
            const bodies = [];
            for (let i = 0; i < 26; i++) {
                const x = 370 + i * 42;
                const rope = K.rope([[x, 194], [x, 760]], { material: i % 3 === 0 ? 'wood' : null, ends: [[x, 180], null] });
                bodies.push(...rope.bodies, ...rope.constraints);
            }
            const ball = K.ball(200, 140, 30, 'metal');
            const rod = Constraint.create({
                bodyA: ball,
                pointB: { x: 800, y: 140 },
                length: 600,
                stiffness: 0.99,
                damping: 0,
                customMeta: { jointType: 'rod', color: '#cbd5e1' }
            });
            bodies.push(ball, rod);
            return bodies;
        }
    },
    // 48 jellies drop into a funnel and squeeze through its neck
    jellies: {
        toast: 'Loaded Jelly Pile: 48 jellies over a funnel. Turn on gravity!',
        build() {
            const bodies = [wall([[80, 470], [720, 680]]), wall([[1520, 470], [880, 680]])];
            const colors = ['#ec4899', '#a855f7', '#38bdf8', '#34d399', '#fbbf24', '#f97316'];
            let i = 0;
            for (let y = 130; y <= 400; y += 90) {
                for (let x = 140; x <= 1460; x += 120) {
                    const jelly = createSoftBodyJelly(x, y, 16, colors[i++ % colors.length]);
                    bodies.push(...jelly.bodies, ...jelly.constraints);
                }
            }
            return bodies;
        }
    },
    // Three wooden towers and a heap of coal stand on a pit of lava, which sets them all alight
    inferno: {
        toast: 'Loaded Inferno: three wooden towers on a lava pit. Turn on gravity!',
        build() {
            const bodies = [
                K.plank([[182, 800], [182, FLOOR + 4]], 'stone', true, 16),
                K.plank([[1418, 800], [1418, FLOOR + 4]], 'stone', true, 16),
                ...K.pool(190, 846, 1410, FLOOR, 'lava')
            ];
            for (const cx of [420, 800, 1180]) {
                let y = 832;
                for (let floor = 0; floor < 8; floor++) {
                    const w = 220 - floor * 18;
                    bodies.push(K.block(cx, y, w, 14, 'wood'), K.block(cx - w / 2 + 12, y - 37, 14, 60, 'wood'),
                        K.block(cx + w / 2 - 12, y - 37, 14, 60, 'wood'));
                    y -= 74;
                }
                bodies.push(K.block(cx, y, 80, 14, 'wood'));
            }
            for (let i = 0; i < 36; i++) {
                const x = (i % 2 ? 930 : 570) + (i % 6) * 22 + (Math.random() - 0.5) * 4;
                bodies.push(K.ball(x, 826 - Math.floor(i / 6) * 20, 9, 'coal'));
            }
            return bodies;
        }
    }
};

// The bodies and joints of a stress test, with its toast, or null for another name
export function buildStressPreset(name) {
    const preset = STRESS_PRESETS[name];
    if (!preset) return null;
    const list = seeded(1, () => preset.build()).filter(Boolean);
    list.forEach(b => { if (b.position) recordPoseSnapshot(b); });
    return { list, toast: preset.toast };
}
