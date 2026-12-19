// The laser cutter (tools/laser.js): its aim while dragging, the beam's flash when it fires, and the fresh cut edges
// glowing white-hot to red as they cool.
import { ctx } from '../core/canvas.js';
import { Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { mirrorPath } from '../input/pointer.js';
import { beams, glowing } from '../tools/laser.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

const BEAM_FADE = 0.09; // a beam's flash, per frame
const EDGE_FADE = 0.012; // an edge's glow, per frame (about a second and a half)

function drawAim() {
    const paths = mirrorPath([state.laserStart, state.pointerPos]);
    ctx.save();
    ctx.lineCap = 'round';
    for (const [a, b] of paths) {
        if (!a || !b) continue;
        ctx.setLineDash([2, 6]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(248,113,113,0.85)';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        // The emitter, and where the beam stops
        ctx.fillStyle = '#f87171';
        ctx.beginPath();
        ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(254,202,202,0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 3, 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.restore();
}

function drawBeams() {
    let keep = 0;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < beams.length; i++) {
        const beam = beams[i];
        beam.life -= BEAM_FADE;
        if (beam.life <= 0) continue;
        beams[keep++] = beam;
        const l = beam.life;
        const line = (width, color) => {
            ctx.lineWidth = width;
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.moveTo(beam.a.x, beam.a.y);
            ctx.lineTo(beam.b.x, beam.b.y);
            ctx.stroke();
        };
        line(10 * l, `rgba(239,68,68,${0.25 * l})`);
        line(4 * l, `rgba(248,113,113,${0.6 * l})`);
        line(1.2 + l, `rgba(255,241,242,${l})`);
        // A flare where it went through something
        for (const h of beam.hits) {
            const g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 14 * l + 4);
            g.addColorStop(0, `rgba(255,237,213,${0.9 * l})`);
            g.addColorStop(1, 'rgba(239,68,68,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(h.x, h.y, 14 * l + 4, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    beams.length = keep;
    ctx.restore();
}

// White-hot, then yellow, orange and a dull red as it cools
function edgeColor(life) {
    const hue = 10 + 45 * life;
    const light = 45 + 45 * life * life;
    return `hsla(${hue.toFixed(0)}, 100%, ${light.toFixed(0)}%, ${Math.min(1, life * 1.6).toFixed(2)})`;
}

function drawEdges() {
    const present = new Set(bodiesAndDrops());
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const [b, glow] of glowing) {
        glow.life -= EDGE_FADE;
        if (glow.life <= 0 || !present.has(b)) {
            glowing.delete(b);
            continue;
        }
        const cos = Math.cos(b.angle);
        const sin = Math.sin(b.angle);
        const px = b.position.x;
        const py = b.position.y;
        ctx.beginPath();
        for (const [x0, y0, x1, y1] of glow.edges) {
            ctx.moveTo(px + x0 * cos - y0 * sin, py + x0 * sin + y0 * cos);
            ctx.lineTo(px + x1 * cos - y1 * sin, py + x1 * sin + y1 * cos);
        }
        ctx.lineWidth = 2 + 4 * glow.life;
        ctx.strokeStyle = `rgba(239,68,68,${(0.35 * glow.life).toFixed(2)})`;
        ctx.stroke();
        ctx.lineWidth = 1 + 1.5 * glow.life;
        ctx.strokeStyle = edgeColor(glow.life);
        ctx.stroke();
    }
    ctx.restore();
}

export function drawLaser() {
    if (glowing.size > 0) drawEdges();
    if (beams.length > 0) drawBeams();
    if (state.laserStart && state.pointerPos) drawAim();
}
