// Drawing rigid bodies, strokes, fluids and trails.
import { ctx } from '../core/canvas.js';
import { Composite, world } from '../core/engine.js';
import { perf, perfAdd, perfNote } from '../core/perf.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { FLAG, has } from '../matter/registry.js';
import { WELL_STRETCH } from '../matter/tables.js';
import { surfaceSkin } from '../terrain/surfaces.js';
import { horizonOf } from '../toys/holes/size.js';
import { etches } from '../physics/etch.js';
import { drawCarBody, drawCarWheel } from './cars.js';
import { drawLiquids } from './liquids.js';
import { drawFires } from './fire.js';
import { drawGas } from './gas.js';
import { drawSparks } from './sparks.js';
import { cellOverlayOn, drawCellOverlay } from './cells.js';
import { drawCrackFlash, drawMaterialBody, drawStrokeEnds, traceRough } from './materials.js';
import { drawDispenser, pourGhosts } from './dispensers.js';
import { beginBodies, drawsNothing, flushBodies, forgetGone, keepBody } from './bodies-gl.js';
import { drawBattery, drawFan, drawLamp, drawMagnet } from './workshop.js';
import { drawGadget } from './gadgets.js';
import { drawPulleyWheel } from './pulleys.js';
import { allDrops, bodiesAndDrops, isDrop } from '../physics/drops/index.js';

export function drawPhysicsBodies() {
    const bodies = bodiesAndDrops();

    // Update & draw motion trails for fast-moving objects
    if (state.gravityEnabled && !lowGraphics()) {
        for (let i = 0; i < bodies.length; i++) {
            const b = bodies[i];
            if (b.isStatic || isDrop(b) || (b.customMeta && b.customMeta.isJellyNode)) continue;
            const speed = Math.hypot(b.velocity.x, b.velocity.y);
            let trail = state.trails.get(b.id);
            if (speed > 4.2) {
                if (!trail) {
                    trail = [];
                    state.trails.set(b.id, trail);
                }
                trail.push({ x: b.position.x, y: b.position.y });
                if (trail.length > 10) trail.shift();
            } else if (trail && trail.length > 0) {
                trail.shift();
            }

            if (trail && trail.length > 1) {
                ctx.save();
                ctx.strokeStyle = (b.customMeta && b.customMeta.color) || '#818cf8';
                ctx.lineCap = 'round';
                for (let t = 1; t < trail.length; t++) {
                    ctx.globalAlpha = (t / trail.length) * 0.24;
                    ctx.lineWidth = (t / trail.length) * 6;
                    ctx.beginPath();
                    ctx.moveTo(trail[t - 1].x, trail[t - 1].y);
                    ctx.lineTo(trail[t].x, trail[t].y);
                    ctx.stroke();
                }
                ctx.restore();
            }
        }
    }

    // Bodies whose look doesn't change are drawn by WebGL from kept pictures (render/bodies-gl.js), the rest here, in
    // their turn: the queued ones are copied onto the canvas before a body drawn here, a few times a frame at most
    // (then the rest drawn here come after all of them)
    const gl = beginBodies();
    let runs = 0;
    const later = [];
    const draw = (b, meta, stretch) => {
        if (gl && keepBody(b, meta, drawRigidBody, stretch)) return;
        if (gl && runs >= MAX_RUNS) {
            later.push(b, meta, stretch);
            return;
        }
        if (gl && flushBodies(drawOnCanvas)) runs++;
        drawOnCanvas(b, meta, stretch);
    };

    // Scenery first (terrain trees), so cars and everything else pass in front of it
    for (let i = 0; i < bodies.length; i++) {
        const meta = bodies[i].customMeta;
        if (meta && meta.scenery) draw(bodies[i], meta, null);
    }

    // Draw each rigid body (the drops are drawn together below, from the drop store)
    const droplets = allDrops().slice();
    for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        const meta = b.customMeta || {};
        if (meta.isArenaBound || meta.isJellyNode || meta.scenery) continue;
        if (isDrop(b)) continue;
        if (drawsNothing(meta)) continue;
        draw(b, meta, stretchNearWell(b, meta));
    }
    if (gl) {
        flushBodies(drawOnCanvas);
        for (let i = 0; i < later.length; i += 3) drawOnCanvas(later[i], later[i + 1], later[i + 2]);
        if (++framesDrawn % 600 === 0) forgetGone(new Set(bodies.map(b => b.id)));
    }

    // Water, acid and lava as one liquid surface (low graphics: plain droplets); sand stays as grains
    let loose = droplets;
    if (perf.on) perfNote('drops', droplets.length);
    // (the blobs that join a dispenser's jet into one stream are drawn with the drops: render/dispensers.js)
    const ghosts = droplets.length > 0 && !lowGraphics() ? pourGhosts(bodies) : null;
    if (ghosts) droplets.push(...ghosts);
    if (droplets.length > 0 && !lowGraphics()) {
        const liquidsStart = perf.on ? performance.now() : 0;
        loose = drawLiquids(droplets);
        if (perf.on) perfAdd('liquids', performance.now() - liquidsStart);
    }
    const fluidBatches = new Map();
    loose.forEach(b => {
        const key = b.customMeta.color || '#38bdf8';
        if (!fluidBatches.has(key)) fluidBatches.set(key, []);
        fluidBatches.get(key).push(b);
    });
    if (fluidBatches.size > 0) {
        ctx.save();
        ctx.globalAlpha = 0.85;
        fluidBatches.forEach((list, color) => {
            const kind = list[0].customMeta.fluidKind;
            if (has(kind, FLAG.underGlow)) {
                // Soft glow under corrosive liquids (acid, lava)
                ctx.globalAlpha = 0.14;
                ctx.fillStyle = color;
                for (let k = 0; k < list.length; k++) {
                    const fb = list[k];
                    ctx.beginPath();
                    ctx.arc(fb.position.x, fb.position.y, fb.circleRadius * 2, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.globalAlpha = 0.85;
            }
            ctx.fillStyle = color;
            for (let k = 0; k < list.length; k++) {
                const fb = list[k];
                const r = fb.circleRadius * (fb.customMeta.fade ?? 1); // (ash fades away: physics/burning.js)
                if (r <= 0) continue;
                ctx.beginPath();
                ctx.arc(fb.position.x, fb.position.y, r, 0, Math.PI * 2);
                ctx.fill();
            }
        });
        ctx.restore();
    }

    // Gas (steam, smoke, fumes, hydrogen), then fire over everything that burns: one blaze, embers and sparks
    drawGas();
    drawFires();
    drawSparks(); // (fires' embers and coal's sparks: physics/sparks.js)
    if (cellOverlayOn()) drawCellOverlay(); // (F3: the material grid's cells)
}

const MAX_RUNS = 4; // times a frame the bodies WebGL drew are copied onto the canvas between bodies drawn here
let framesDrawn = 0;

function drawOnCanvas(b, meta, stretch) {
    if (stretch) {
        // Close to a black hole things are drawn out along the pull (and squeezed across it)
        ctx.save();
        ctx.translate(b.position.x, b.position.y);
        ctx.rotate(stretch.angle);
        ctx.scale(1 + stretch.s, 1 / (1 + stretch.s));
        ctx.rotate(-stretch.angle);
        ctx.translate(-b.position.x, -b.position.y);
        drawRigidBody(b, meta);
        ctx.restore();
    } else {
        drawRigidBody(b, meta);
    }
}

// How far a body is drawn out by the nearest black hole: null when it isn't close to one
const STRETCH_BY_MATERIAL = WELL_STRETCH; // (each kind's wellStretch: js/matter/solids.js)

function stretchNearWell(b, meta) {
    if (state.attractors.length === 0 || b.isStatic || meta.isHero) return null;
    let best = null;
    for (const well of state.attractors) {
        // (a shot from the hole gun bores through things: it doesn't draw them out)
        if (well.mode !== 'pull' || well.shot) continue;
        const horizon = horizonOf(well);
        const dx = well.x - b.position.x;
        const dy = well.y - b.position.y;
        const d = Math.hypot(dx, dy);
        if (d > horizon * 4) continue;
        const k = (horizon * 1.8) / Math.max(d, horizon * 0.8);
        const s = Math.min(0.6, 0.22 * k * k * (STRETCH_BY_MATERIAL[meta.material] || 1));
        if (s > 0.02 && (!best || s > best.s)) best = { s, angle: Math.atan2(dy, dx) };
    }
    return best;
}

// Spikes: a dark strip with sharp teeth standing out on both sides, evenly spaced along the whole line
const SPIKE_GAP = 11; // px from one tooth to the next
function drawSpikes(meta, meltFade) {
    const pts = meta.localPoints;
    const half = SPIKE_GAP / 2;
    const tall = meta.thickness * 0.85;
    const teeth = [];
    let carry = half;
    for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const len = Math.hypot(pts[k].x - a.x, pts[k].y - a.y);
        if (len < 0.01) continue;
        const ux = (pts[k].x - a.x) / len;
        const uy = (pts[k].y - a.y) / len;
        for (let d = carry; d <= len; d += SPIKE_GAP) teeth.push({ x: a.x + ux * d, y: a.y + uy * d, ux, uy });
        carry = carry > len ? carry - len : SPIKE_GAP - ((len - carry) % SPIKE_GAP);
    }
    ctx.globalAlpha = meltFade;
    ctx.lineJoin = 'miter';
    for (const side of [1, -1]) {
        ctx.beginPath();
        for (const t of teeth) {
            ctx.moveTo(t.x - t.ux * half, t.y - t.uy * half);
            ctx.lineTo(t.x - t.uy * tall * side, t.y + t.ux * tall * side);
            ctx.lineTo(t.x + t.ux * half, t.y + t.uy * half);
        }
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#7f1d1d';
        ctx.stroke();
        // A lit face on one side of each tooth
        ctx.beginPath();
        for (const t of teeth) {
            ctx.moveTo(t.x - t.ux * half * 0.6, t.y - t.uy * half * 0.6);
            ctx.lineTo(t.x - t.uy * tall * side * 0.92, t.y + t.ux * tall * side * 0.92);
        }
        ctx.strokeStyle = 'rgba(254,226,226,0.85)';
        ctx.stroke();
    }
    // The strip they stand on
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
    ctx.lineWidth = Math.max(3, meta.thickness * 0.4);
    ctx.strokeStyle = '#3f1d1d';
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(248,113,113,0.7)';
    ctx.stroke();
}

function drawRigidBody(b, meta) {
    const color = meta.color || '#818cf8';
    // Eaten by acid it fades, but metal doesn't: it is bitten into where the acid is (render/etch-look.js) and
    // worn away there (physics/etch-shape.js)
    const meltFade = meta.melt && !etches(b) ? 1 - 0.6 * Math.min(1, meta.melt) : 1;
    if (meta.magnet) return drawMagnet(b, meta);
    if (meta.battery) return drawBattery(b, meta);
    if (meta.lamp) return drawLamp(b, meta);
    if (meta.pulleyWheel && b.circleRadius) return drawPulleyWheel(b);
    if (meta.fan) return drawFan(b, meta);
    if (meta.gadget) return drawGadget(b, meta);
    if (meta.dispenser) return drawDispenser(b, meta);
    if (meta.carWheel && b.circleRadius) return drawCarWheel(b, meta, meltFade);
    if (meta.carLook) return drawCarBody(b, meta, color, meltFade);
    // Earth, Sand and Asphalt ground: render/terrain.js draws their grass, ripples and road markings
    if (meta.terrain && meta.isStroke && surfaceSkin(meta.terrain.surface)) return;
    // ...and a tunnel's ceiling, the rock's underside in shadow
    if (meta.terrain && meta.isStroke && meta.terrain.ceiling) return;
    if (meta.material && drawMaterialBody(b, meta, meltFade)) return;
    ctx.save();

    // 1. Custom Freehand / Wall Stroke (rendered as seamless rounded capsule polyline)
    if (meta.isStroke && meta.localPoints && meta.localPoints.length >= 2) {
        ctx.globalAlpha = meltFade;
        ctx.translate(b.position.x, b.position.y);
        ctx.rotate(b.angle);
        if (meta.hazard) {
            drawSpikes(meta, meltFade);
            ctx.restore();
            return;
        }
        const torn = meta.frayed && (meta.frayed[0] || meta.frayed[1]);
        ctx.lineCap = torn ? 'butt' : 'round';
        ctx.lineJoin = 'round';

        ctx.beginPath();
        ctx.moveTo(meta.localPoints[0].x, meta.localPoints[0].y);
        for (let k = 1; k < meta.localPoints.length; k++) {
            ctx.lineTo(meta.localPoints[k].x, meta.localPoints[k].y);
        }

        ctx.lineWidth = meta.thickness;
        ctx.strokeStyle = color;
        ctx.stroke();
        if (torn) {
            // Torn where a black hole bit through: jagged ends
            drawStrokeEnds(meta, color);
            ctx.beginPath();
            ctx.moveTo(meta.localPoints[0].x, meta.localPoints[0].y);
            for (let k = 1; k < meta.localPoints.length; k++) ctx.lineTo(meta.localPoints[k].x, meta.localPoints[k].y);
        }

        // Inner highlight core
        ctx.lineWidth = Math.max(2, meta.thickness * 0.25);
        ctx.strokeStyle = b.isStatic ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.28)';
        ctx.stroke();

        if (b.isStatic && !meta.note) {
            ctx.setLineDash([4, 6]);
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(0,0,0,0.45)';
            ctx.stroke();
        }

        if (meta.note) {
            const flash = meta.flash || 0;
            if (flash > 0) {
                ctx.lineWidth = meta.thickness + 12 * flash;
                ctx.strokeStyle = `rgba(255,255,255,${0.45 * flash})`;
                ctx.stroke();
                meta.flash = Math.max(0, flash - 0.06);
            }
            // A level's chime: dim until rung, then ringed in gold. One rung in order shows its number.
            const chime = meta.chime && state.challenge;
            if (chime && meta.chimeLit) {
                ctx.lineWidth = meta.thickness + 6;
                ctx.strokeStyle = 'rgba(250,204,21,0.6)';
                ctx.globalCompositeOperation = 'destination-over';
                ctx.stroke();
                ctx.globalCompositeOperation = 'source-over';
            } else if (chime) {
                ctx.lineWidth = meta.thickness;
                ctx.strokeStyle = 'rgba(9,9,11,0.55)';
                ctx.stroke();
            }
            ctx.fillStyle = chime && !meta.chimeLit ? 'rgba(244,244,245,0.85)' : 'rgba(9,9,11,0.8)';
            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const label = meta.chimeOrder ? `${meta.chimeOrder} · ${meta.note}` : meta.note;
            ctx.fillText(chime && !meta.chimeOrder ? `♪ ${label}` : label, 0, 0.5);
        }

        ctx.restore();
        return;
    }

    // 2. Circle / Fluid / Chain Node
    if (b.circleRadius) {
        ctx.beginPath();
        ctx.arc(b.position.x, b.position.y, b.circleRadius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = (meta.isFluid ? 0.85 : 0.92) * meltFade;
        ctx.fill();

        if (meta.isHero) {
            const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260);
            ctx.save();
            ctx.beginPath();
            ctx.arc(b.position.x, b.position.y, b.circleRadius + 5 + pulse * 3, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(250,204,21,${0.35 + pulse * 0.3})`;
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.restore();
            ctx.beginPath();
            ctx.arc(b.position.x, b.position.y, b.circleRadius, 0, Math.PI * 2);
        }

        if (!meta.isFluid) {
            ctx.lineWidth = 1.8;
            ctx.strokeStyle = 'rgba(255,255,255,0.35)';
            ctx.stroke();

            // Orientation spoke so rolling/motor rotation is visible
            ctx.beginPath();
            ctx.moveTo(b.position.x, b.position.y);
            ctx.lineTo(
                b.position.x + Math.cos(b.angle) * (b.circleRadius * 0.78),
                b.position.y + Math.sin(b.angle) * (b.circleRadius * 0.78)
            );
            ctx.strokeStyle = 'rgba(255,255,255,0.55)';
            ctx.lineWidth = 2;
            ctx.stroke();
        }
        ctx.restore();
        return;
    }

    // 3. Polygons / Stars / Rectangles (a broken piece: its rough outline)
    if (meta.rough) {
        traceRough(b);
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.88 * meltFade;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.stroke();
        ctx.restore();
        drawCrackFlash(b, meta);
        return;
    }
    // A real star (a pentagon and five points, physics/factories.js): filled as one, and outlined only round its
    // outside, not along the seams between its parts
    if (meta.shapeKind === 'star' && b.parts.length > 2) {
        const traceParts = () => {
            for (const part of b.parts.slice(1)) {
                const verts = part.vertices;
                ctx.moveTo(verts[0].x, verts[0].y);
                for (let v = 1; v < verts.length; v++) ctx.lineTo(verts[v].x, verts[v].y);
                ctx.closePath();
            }
        };
        ctx.beginPath();
        traceParts();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.88 * meltFade;
        ctx.fill();
        ctx.beginPath();
        const bb = b.bounds;
        ctx.rect(bb.min.x - 10, bb.min.y - 10, bb.max.x - bb.min.x + 20, bb.max.y - bb.min.y + 20);
        traceParts();
        ctx.clip('evenodd'); // (outside the star: the outer half of a line twice as wide)
        ctx.beginPath();
        traceParts();
        ctx.lineWidth = 4;
        ctx.strokeStyle = b.isStatic ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.3)';
        ctx.stroke();
        ctx.restore();
        return;
    }
    const partsToDraw = b.parts.length > 1 ? b.parts.slice(1) : [b];
    for (let p = 0; p < partsToDraw.length; p++) {
        const part = partsToDraw[p];
        const verts = part.vertices;
        if (!verts || verts.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(verts[0].x, verts[0].y);
        for (let v = 1; v < verts.length; v++) {
            ctx.lineTo(verts[v].x, verts[v].y);
        }
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.88 * meltFade;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = b.isStatic ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.3)';
        ctx.stroke();
    }

    ctx.restore();
}
