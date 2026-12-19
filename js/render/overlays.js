// Drawing tool previews, ghosts and sparks.
import { ctx } from '../core/canvas.js';
import { view } from '../core/view.js';
import { state } from '../core/state.js';
import { mirrorAngle, mirrorPath, mirrorsOf, shapeDrag, shapeSize } from '../input/pointer.js';
import { primitiveOutline } from '../physics/factories.js';
import { carLayout, carPlacement } from '../tools/car.js';
import { drawJetAim } from '../tools/select.js';
import { horizonOf, lookSizeOf } from '../toys/holes/size.js';
import { DISPENSER_DEFAULT_ANGLE, dispenserAngle } from '../toys/dispensers.js';
import { drawDispenserGhost } from './dispensers.js';
import { drawTerrainGhost } from './terrain.js';
import { drawPulleyHover, drawRopePreview } from './pulleys.js';
import { pulleyHover, pulleyPreview } from '../tools/pulley.js';
import { noteForHeight, noteHue } from '../toys/notes.js';

// A level's pour under way: how many drops are left of it, by the pointer
function drawPourLeft() {
    const pt = state.pointerPos;
    const left = state.pourLeft;
    const text = left > 0 ? `${left} left` : 'Empty: let go';
    const k = 1 / view.scale; // (screen pixels, whatever the window)
    ctx.save();
    ctx.font = `600 ${12 * k}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4 * k;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.strokeText(text, pt.x + 16 * k, pt.y - 14 * k);
    ctx.fillStyle = left > 0 ? '#e0f2fe' : '#fda4af';
    ctx.fillText(text, pt.x + 16 * k, pt.y - 14 * k);
    ctx.restore();
}

// The Shape tool's shape while it is dragged out: the outline it will have (and each kaleidoscope copy's), dashed
// in the brush colour, and for a circle (drawn from its centre) the radius being dragged. Nothing shows until the
// drag is big enough to make one (input/pointer.js).
function drawShapeGhost() {
    const { centre, w, h, round } = shapeDrag(state.shapeStart, state.pointerPos, state.shiftHeld);
    if (w < 10 && h < 10) return;
    const { sw, sh } = shapeSize(w, h);
    const outline = primitiveOutline(state.singleShapeType, sw, sh);
    if (!outline) return;
    ctx.strokeStyle = state.activeStrokeColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    const pt = state.pointerPos;
    const along = Math.atan2(pt.y - centre.y, pt.x - centre.x);
    // A shape drawn from its centre: how far it reaches (a circle's edge, the others' corners)
    const reach = !round ? 0 : outline.circle || Math.max(...outline.points.map(p => Math.hypot(p.x, p.y)));
    mirrorsOf(centre).forEach((c, i) => {
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(mirrorAngle(i));
        if (round) {
            // The radius, from the centre the drag started at to the edge, and (but for a circle, which is its own)
            // the faint circle the shape fits in
            ctx.save();
            ctx.globalAlpha = 0.6;
            ctx.setLineDash([]);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(along) * reach, Math.sin(along) * reach);
            ctx.stroke();
            if (!outline.circle) {
                ctx.globalAlpha = 0.25;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(0, 0, reach, 0, Math.PI * 2);
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = state.activeStrokeColor;
            ctx.fill();
            ctx.restore();
        }
        ctx.beginPath();
        if (outline.circle) ctx.arc(0, 0, outline.circle, 0, Math.PI * 2);
        else if (outline.rect) ctx.roundRect(-outline.rect.w / 2, -outline.rect.h / 2, outline.rect.w, outline.rect.h, outline.round);
        else {
            outline.points.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.closePath();
        }
        ctx.stroke();
        ctx.restore();
    });
}

// A dashed ghost of the car(s) a release would place (one per kaleidoscope copy)
function drawCarGhost(start, end) {
    const { at, facing, length } = carPlacement(start, end);
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.5;
    mirrorsOf(at).forEach((p, i) => {
        const lay = carLayout(state.car, p, i % 2 ? -facing : facing, length);
        ctx.strokeStyle = lay.color;
        ctx.fillStyle = lay.color;
        const polys = [...lay.parts, ...(lay.trailer ? lay.trailer.parts : [])];
        polys.forEach(poly => {
            ctx.beginPath();
            poly.forEach((v, k) => (k ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
            ctx.closePath();
            ctx.globalAlpha = 0.15;
            ctx.fill();
            ctx.globalAlpha = 0.8;
            ctx.stroke();
        });
        ctx.strokeStyle = '#e4e4e7';
        [...lay.wheels, ...(lay.trailer ? [lay.trailer.wheel] : [])].forEach(w => {
            ctx.beginPath();
            ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
            ctx.stroke();
        });
        // Which way it will drive
        const nose = lay.facing > 0 ? Math.max(...lay.parts.flat().map(v => v.x)) : Math.min(...lay.parts.flat().map(v => v.x));
        ctx.setLineDash([]);
        ctx.fillStyle = '#e4e4e7';
        ctx.globalAlpha = 0.8;
        ctx.beginPath();
        ctx.moveTo(nose + lay.facing * 14, p.y);
        ctx.lineTo(nose + lay.facing * 4, p.y - 6);
        ctx.lineTo(nose + lay.facing * 4, p.y + 6);
        ctx.closePath();
        ctx.fill();
        ctx.setLineDash([5, 5]);
    });
    ctx.restore();
}

export function drawInteractivePreviews() {
    // 1. Live stroke / jelly / wall previews while drawing (one per kaleidoscope copy)
    if (state.isDrawing) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        const tracePaths = paths => paths.forEach(path => {
            if (path.length < 2) return;
            ctx.beginPath();
            ctx.moveTo(path[0].x, path[0].y);
            for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
            ctx.stroke();
        });
        if ((state.activeTool === 'freehand' || state.activeTool === 'jelly') && state.currentPoints.length > 1) {
            ctx.lineWidth = state.activeTool === 'jelly' ? state.brushSize * 1.35 : state.brushSize;
            ctx.strokeStyle = state.activeStrokeColor;
            ctx.globalAlpha = state.activeTool === 'jelly' ? 0.45 : 0.85;
            tracePaths(mirrorPath(state.currentPoints));
        } else if (state.activeTool === 'wall' && state.wallStart) {
            ctx.lineWidth = Math.max(10, state.brushSize);
            ctx.strokeStyle = state.activeStrokeColor;
            ctx.globalAlpha = 0.7;
            tracePaths(mirrorPath([state.wallStart, state.pointerPos]));
        } else if (state.activeTool === 'note' && state.noteStart) {
            const note = state.notePitch === 'auto'
                ? noteForHeight((state.noteStart.y + state.pointerPos.y) / 2)
                : state.notePitch;
            ctx.lineWidth = Math.max(12, state.brushSize);
            ctx.strokeStyle = `hsl(${noteHue(note)}, 85%, 60%)`;
            ctx.globalAlpha = 0.7;
            tracePaths(mirrorPath([state.noteStart, state.pointerPos]));
        } else if (state.activeTool === 'shape' && state.shapeStart) {
            drawShapeGhost();
        } else if (state.activeTool === 'fluid' && state.pourLeft !== null) {
            drawPourLeft();
        }
        ctx.restore();
        if (state.activeTool === 'car' && state.carStart) drawCarGhost(state.carStart, state.pointerPos);
    }
    // The Terrain tool's ghost, while dragging and while hovering
    if (state.activeTool === 'terrain') drawTerrainGhost();

    // 1b. Ghost of what a click would place
    if (!state.isDrawing && !state.grabbedBody && state.pointerInCanvas) {
        const gp = state.pointerPos;
        ctx.save();
        ctx.setLineDash([5, 6]);
        ctx.lineWidth = 1.5;
        if (state.activeTool === 'bomb') {
            ctx.strokeStyle = 'rgba(251,146,60,0.55)';
            ctx.beginPath();
            ctx.arc(gp.x, gp.y, 110 + state.brushSize * 6, 0, Math.PI * 2);
            ctx.stroke();
        } else if (state.activeTool === 'portal') {
            ctx.strokeStyle = state.portalPending ? 'rgba(56,189,248,0.7)' : 'rgba(251,146,60,0.7)';
            ctx.beginPath();
            ctx.arc(gp.x, gp.y, 22 + state.brushSize, 0, Math.PI * 2);
            ctx.stroke();
        } else if (state.activeTool === 'car') {
            drawCarGhost(gp, gp);
        } else if (state.activeTool === 'dispenser' && !state.dispenserStart) {
            // A click places one pouring straight down; the drag's own ghost is drawn below
            drawDispenserGhost(gp.x, gp.y, DISPENSER_DEFAULT_ANGLE);
        } else if (state.activeTool === 'blackhole') {
            // The hole a click would place: as big as it will be drawn, with the core that swallows inside
            // it and, for one with jets, where they will fire
            const pull = (state.wellMode === 'pull') !== state.shiftHeld;
            const made = { strength: state.wellStrength };
            const color = pull ? 'rgba(192,132,252,0.7)' : 'rgba(165,243,252,0.7)';
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.arc(gp.x, gp.y, lookSizeOf(made), 0, Math.PI * 2);
            ctx.stroke();
            if (pull) {
                ctx.setLineDash([2, 4]);
                ctx.beginPath();
                ctx.arc(gp.x, gp.y, horizonOf(made), 0, Math.PI * 2);
                ctx.stroke();
                if (state.wellTraits && state.wellTraits.jets) drawJetAim(gp.x, gp.y, lookSizeOf(made), state.wellJetAngle, color);
            }
        }
        ctx.restore();
    }

    // 1c. Dispenser being aimed: the ghost pours the way of the drag (one per kaleidoscope copy)
    if (state.dispenserStart) {
        const from = state.dispenserStart;
        const angle = dispenserAngle(from, state.pointerPos);
        mirrorsOf(from).forEach((p, i) => drawDispenserGhost(p.x, p.y, angle + mirrorAngle(i)));
    }

    // 1d. The Pulley tool: the rope in the hand, as letting go would make it; otherwise the ends of ropes it can
    // take hold of, and what a press at the pointer would do
    if (state.pulleyDrag && state.pulleyDrag.moved) drawRopePreview(pulleyPreview(), 1 / view.scale);
    else if (state.activeTool === 'pulley') {
        drawPulleyHover(pulleyHover(!state.pulleyDrag && !state.isDrawing && !state.grabbedBody && state.pointerInCanvas), 1 / view.scale);
    }

    // 2. Joint creation preview line
    if (state.jointStart) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(state.jointStart.x, state.jointStart.y);
        ctx.lineTo(state.pointerPos.x, state.pointerPos.y);
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();
    }

    // 3. Thruster aim direction preview arrow
    if (state.thrusterStart) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(state.thrusterStart.x, state.thrusterStart.y);
        ctx.lineTo(state.pointerPos.x, state.pointerPos.y);
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(state.pointerPos.x, state.pointerPos.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#fb923c';
        ctx.fill();
        ctx.restore();
    }
}

// Collision sparks, thruster exhaust, smoke, and the dust a black hole draws in. Drawn before the holes'
// own overlays, so a black hole's lens bends them and its dark middle hides what has gone in.
export function drawParticles() {
    const sparks = state.particles;
    if (sparks.length > 0) {
        ctx.save();
        let keep = 0;
        for (let i = 0; i < sparks.length; i++) {
            const p = sparks[i];
            if (p.well) {
                // Debris from something a black hole broke spirals in after it
                const dx = p.well.x - p.x;
                const dy = p.well.y - p.y;
                const d = Math.hypot(dx, dy) || 1;
                if (d < 6) continue;
                const pull = Math.min(0.5, 24 / d);
                p.vx = (p.vx + (dx / d) * pull - (dy / d) * pull * 0.45) * 0.97;
                p.vy = (p.vy + (dy / d) * pull + (dx / d) * pull * 0.45) * 0.97;
            }
            p.x += p.vx;
            p.y += p.vy;
            if (p.ga) p.vy += p.ga; // flames and smoke rise (ga < 0), embers fall
            p.life -= p.decay || 0.035;
            if (p.life <= 0) continue;
            sparks[keep++] = p;
            ctx.globalAlpha = p.grow ? p.life * 0.7 : p.life;
            if (p.streak) {
                // A spark or splinter: a short streak along its flight
                ctx.strokeStyle = p.color;
                ctx.lineWidth = p.size || 1.6;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - p.vx * 2.2, p.y - p.vy * 2.2);
                ctx.stroke();
                continue;
            }
            ctx.fillStyle = p.color;
            ctx.beginPath();
            // Sparks shrink as they fade; smoke and steam (grow) spread out
            const r = p.grow ? (p.size || 3) * (2.2 - p.life * 1.2) : (p.size || 2.6) * p.life;
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        sparks.length = keep;
        ctx.restore();
    }
}
