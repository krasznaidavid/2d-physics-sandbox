// How each material looks: wood grain, metal sheen and rivets, coal speckles, ice and glass, TNT bands,
// balloons; heat glow and char (render/char.js). The flames themselves are render/fire.js.
import { ctx } from '../core/canvas.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { FLAG, has, kindOf } from '../matter/registry.js';
import { BURN_LOOKED, CRACK_FLASHES } from '../matter/tables.js';
import { rng } from '../physics/fracture.js';
import { MATERIALS } from '../physics/materials.js';
import { burnLayers, drawBurnLook } from './burn-look.js';
import { cellOutline } from './cell-outline.js';
import { BURNING, GONE, SPENT, burnsInCells } from '../physics/grid.js';
import { cellGlowLayer, drawCellGlow, drawEatenDark } from './cells.js';
import { charWash, crackColor, cracksOf, drawCharSolid, drawCharStroke, fissures, heatingOf, strokeCrackWidth } from './char.js';
import { drawEtchMarks, drawEtchSolid, drawEtchStroke, etchedOutline } from './etch-look.js';

const TAU = Math.PI * 2;

// A small repeatable random sequence per body, so its grain and speckles stay put from frame to frame
function bodyRng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        return ((s >>> 0) % 10000) / 10000;
    };
}

// Red, then orange, then yellow-white as heat rises from 0.3 to 1.2
function heatRGB(heat) {
    const t = Math.max(0, Math.min(1, (heat - 0.3) / 0.9));
    return [255, Math.round(40 + 200 * t), Math.round(20 + 120 * Math.max(0, t - 0.6))];
}

function heatColor(heat, alpha) {
    const [r, g, b] = heatRGB(heat);
    return `rgba(${r},${g},${b},${alpha})`;
}

// Hot steel's own light, as a smith reads it: nothing below about 480 °C, then dull red at 500-600, cherry at
// 700-800, orange at 900, yellow at 1,100 and near white at 1,300. [heat, r, g, b, alpha]
const STEEL_GLOW = [
    [0.48, 90, 10, 5, 0], [0.55, 130, 18, 8, 0.4], [0.65, 175, 25, 12, 0.55], [0.75, 215, 40, 18, 0.65],
    [0.85, 245, 85, 25, 0.75], [0.95, 255, 135, 35, 0.82], [1.1, 255, 200, 80, 0.88], [1.2, 255, 232, 150, 0.9],
    [1.3, 255, 248, 220, 0.92]
];

// Steel darkens as it heats (its oxide), so its dull red shows: the dark it is drawn over, 0 cold
function metalDark(heat) {
    return heat > 0.3 ? `rgba(41,37,36,${Math.min(0.65, (heat - 0.3) * 2.2).toFixed(3)})` : null;
}

// The colour hot metal glows at this heat (null: too cool to glow), its alpha times k
function metalGlowRGBA(heat) {
    if (heat <= STEEL_GLOW[0][0]) return null;
    let i = 1;
    while (i < STEEL_GLOW.length - 1 && heat > STEEL_GLOW[i][0]) i++;
    const a = STEEL_GLOW[i - 1];
    const z = STEEL_GLOW[i];
    const t = Math.max(0, Math.min(1, (heat - a[0]) / (z[0] - a[0])));
    const c = j => Math.round(a[j] + (z[j] - a[j]) * t);
    return [c(1), c(2), c(3), a[4] + (z[4] - a[4]) * t];
}

export function metalGlow(heat, k = 1) {
    const g = metalGlowRGBA(heat);
    return g ? `rgba(${g[0]},${g[1]},${g[2]},${(g[3] * k).toFixed(3)})` : null;
}

// One cell's colour (render/cells.js): metal's dark oxide with its glow over it, or the red glow of anything else hot
function metalCell(heat) {
    if (heat <= 0.3) return null;
    const ad = Math.min(0.65, (heat - 0.3) * 2.2);
    const g = metalGlowRGBA(heat);
    if (!g) return [41, 37, 36, ad];
    const ag = g[3];
    const a = ag + ad * (1 - ag);
    const mix = j => Math.round((g[j] * ag + [41, 37, 36][j] * ad * (1 - ag)) / a);
    return [mix(0), mix(1), mix(2), a];
}

function hotCell(heat) {
    if (heat <= 0.3) return null;
    const c = heatRGB(heat);
    c.push(Math.min(0.7, heat - 0.25));
    return c;
}

// Its heat drawn cell by cell when it holds cells, in its own frame (clipped to it); false: draw it as a whole
function cellHeat(b, meta, name) {
    if (!b._grid) return false;
    if (burnsInCells(b)) {
        // (wood, paper, coal, charcoal and rubber char into glowing blocks: render/burn-look.js)
        if (CHAR_LOOK.has(name) && !lowGraphics()) return drawBurnLook(b, name, state.stepCounter / 60);
        return drawCellGlow(b, fireCell);
    }
    if (meta.burning) return false;
    return drawCellGlow(b, has(name, FLAG.incandescent) ? metalCell : hotCell);
}

const CHAR_LOOK = BURN_LOOKED; // (the kinds with a burnLook: wood, paper, coal, charcoal, rubber)
const ACID_DARK = [22, 15, 11]; // acid blackens wood and paper where it eats them (drawEatenDark)...
const ACID_DARK_REACH = 14; // ...fading out this many px in from the bite

// A cell of a thing burning in its cells: burning, a bright glow; burnt out, charcoal, glowing red while hot
const CHAR_RGB = [28, 25, 23];
function fireCell(heat, state) {
    if (state === BURNING) {
        const c = heatRGB(Math.max(heat, 0.9));
        c.push(0.55);
        return c;
    }
    if (state === GONE) return [20, 18, 17, 0.95]; // (burnt away: its shape loses it at the next remake)
    if (state === SPENT) {
        const glow = Math.max(0, Math.min(1, (heat - 0.3) / 0.6));
        return [Math.round(CHAR_RGB[0] + (200 - CHAR_RGB[0]) * glow), Math.round(CHAR_RGB[1] + (50 - CHAR_RGB[1]) * glow), Math.round(CHAR_RGB[2] + (20 - CHAR_RGB[2]) * glow), 0.92];
    }
    // (unlit: its heat's glow)
    return heat > 0.3 ? hotCell(heat) : null;
}

// The glow a hot thing gives off around it: metal from cherry red up, brighter the hotter (added light)
function haloColor(meta) {
    const heat = meta.heat || 0;
    if (!has(meta.material, FLAG.incandescent) || heat < 0.65 || lowGraphics()) return null;
    return metalGlow(heat, Math.min(0.45, (heat - 0.6) * 0.9));
}

function drawHalo(b, meta, trace, width) {
    const glow = haloColor(meta);
    if (!glow) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const w of [width + 10, width + 4]) {
        trace();
        ctx.lineWidth = w;
        ctx.strokeStyle = glow;
        ctx.stroke();
    }
    ctx.restore();
}

// The body's extent in its own turned frame: half-width, half-height and whether it is longer than tall
function localExtent(b) {
    const cos = Math.cos(-b.angle);
    const sin = Math.sin(-b.angle);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    for (const part of parts) {
        for (const v of part.vertices) {
            const dx = v.x - b.position.x;
            const dy = v.y - b.position.y;
            const x = dx * cos - dy * sin;
            const y = dx * sin + dy * cos;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
    }
    return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY };
}

// A broken piece's rough outline (kept in its own frame, physics/fracture.js), turned with it
export function traceRough(b) {
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const px = b.position.x;
    const py = b.position.y;
    ctx.beginPath();
    for (const poly of b.customMeta.rough) {
        for (let i = 0; i < poly.length; i++) {
            const p = poly[i];
            const x = px + p.x * cos - p.y * sin;
            const y = py + p.x * sin + p.y * cos;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
    }
}

// The bright line along fresh cracks, fading over half a second
const FLASH_COLORS = CRACK_FLASHES; // (each kind's crackFlash: js/matter/solids.js)

export function drawCrackFlash(b, meta) {
    const flash = meta.crackFlash || 0;
    if (flash <= 0 || !meta.rough) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = flash;
    traceRough(b);
    ctx.strokeStyle = FLASH_COLORS[meta.material] || '#ffffff';
    ctx.lineWidth = 0.6 + 2.4 * flash;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
    meta.crackFlash = flash - 0.045;
}

// The ends of a stroke a black hole bit through are torn: jagged instead of round, and those the laser cut ('cut')
// flat (the stroke itself is drawn with flat ends, so the round ends are drawn here too). Call in the stroke's own frame.
export function drawStrokeEnds(meta, color) {
    const pts = meta.localPoints;
    const t = meta.thickness;
    const ends = [
        [pts[0], pts[1], meta.frayed[0], 1],
        [pts[pts.length - 1], pts[pts.length - 2], meta.frayed[1], 2]
    ];
    ctx.fillStyle = color;
    for (const [end, prev, torn, salt] of ends) {
        if (torn === 'cut') continue; // (cut by the laser: flat, as the stroke is drawn)
        if (!torn) {
            ctx.beginPath();
            ctx.arc(end.x, end.y, t / 2, 0, TAU);
            ctx.fill();
            continue;
        }
        const dx = end.x - prev.x;
        const dy = end.y - prev.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;
        const rand = rng(Math.round(end.x * 13 + end.y * 7) + salt);
        const teeth = Math.max(3, Math.round(t / 3));
        ctx.beginPath();
        ctx.moveTo(end.x + nx * t / 2, end.y + ny * t / 2);
        for (let k = 0; k <= teeth; k++) {
            const across = t / 2 - (k / teeth) * t;
            const out = (k % 2 === 0 ? 0.25 : 0.55 + rand() * 0.45) * (t / 2) * (0.4 + rand() * 0.6);
            ctx.lineTo(end.x + nx * across + ux * out, end.y + ny * across + uy * out);
        }
        ctx.lineTo(end.x - nx * t / 2, end.y - ny * t / 2);
        ctx.closePath();
        ctx.fill();
    }
}

function tracePolygons(b) {
    if (b.customMeta && b.customMeta.rough) {
        traceRough(b);
        return;
    }
    ctx.beginPath();
    if (b.circleRadius) {
        ctx.arc(b.position.x, b.position.y, b.circleRadius, 0, TAU);
        return;
    }
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    for (const part of parts) {
        const verts = part.vertices;
        ctx.moveTo(verts[0].x, verts[0].y);
        for (let v = 1; v < verts.length; v++) ctx.lineTo(verts[v].x, verts[v].y);
        ctx.closePath();
    }
}

// Which way a body's parts go round, in the world's frame: true anticlockwise on screen (for discs added to the same
// path to join them, not cut holes in them, under the nonzero rule)
function partsTurn(b) {
    const v = (b.parts.length > 1 ? b.parts[1] : b).vertices;
    let area = 0;
    for (let i = 0; i < v.length; i++) {
        const p = v[i];
        const q = v[(i + 1) % v.length];
        area += p.x * q.y - q.x * p.y;
    }
    return area < 0;
}

// Adds to the path a stroke's round bends, and its round ends when it has them (not torn), in its own frame
function traceRounds(meta, ends, anticlockwise) {
    const pts = meta.localPoints;
    const r = meta.thickness / 2;
    for (let k = ends ? 0 : 1; k < (ends ? pts.length : pts.length - 1); k++) {
        const p = pts[k];
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, anticlockwise ? -TAU : TAU, anticlockwise);
    }
}

function traceStroke(meta) {
    const pts = meta.localPoints;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
}

// How far a wooden or rubber thing has burnt: 0 fresh, 1 about to fall to ash
function charOf(meta, b) {
    if (b && burnsInCells(b)) return meta.blackened || 0; // (its char is drawn cell by cell: cellHeat)
    const burnt = meta.burnTotal ? 1 - Math.max(0, meta.burnLeft) / meta.burnTotal : 0;
    return meta.blackened > burnt ? meta.blackened : burnt; // (acid blackens wood: physics/acid.js)
}

// Soaked wood and TNT are darker until they dry: wet, they won't light
function wetShade(meta) {
    return `rgba(15,23,42,${(0.4 * Math.min(1, meta.wet)).toFixed(2)})`;
}

// ---- Strokes (freehand and walls): the material's look along the line ----------------------------
function drawStroke(b, meta, mat, fade) {
    const t = meta.thickness;
    const name = meta.material;
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    if (part === 'aux') return paintStrokeAux(b, meta, t);
    if (part === 'edge') return; // (a line has no outline)
    const torn = meta.frayed && (meta.frayed[0] || meta.frayed[1]);
    ctx.lineCap = torn ? 'butt' : 'round';
    ctx.lineJoin = 'round';
    traceStroke(meta);
    const see = kindOf(name).seeThrough; // (glass, ice)
    ctx.globalAlpha = fade * (see ? see.stroke : 1);
    ctx.lineWidth = t;
    ctx.strokeStyle = meta.color;
    ctx.stroke();
    if (torn) {
        drawStrokeEnds(meta, meta.color);
        traceStroke(meta);
    }
    ctx.globalAlpha = fade;
    if (lowGraphics()) {
        if (meta.pits) drawEtchMarks(meta, t); // (where acid has eaten into it: etch-look.js)
        return;
    }
    const line = (width, style, dash) => {
        ctx.lineWidth = width;
        ctx.strokeStyle = style;
        ctx.setLineDash(dash || []);
        ctx.stroke();
    };
    switch (meta.leaf ? 'leaf' : kindOf(name).painter) { // (its painter's pattern, as lines along it)
        case 'leaf':
            // A palm frond: a pale rib down the middle
            line(Math.max(1, t * 0.25), 'rgba(236,252,203,0.45)');
            break;
        case 'grain': // (wood)
            line(t * 0.55, 'rgba(120,53,15,0.45)');
            line(Math.max(1, t * 0.12), 'rgba(69,26,3,0.5)', [14, 7, 4, 7]);
            break;
        case 'sheen': // (metal)
            line(t * 0.4, 'rgba(241,245,249,0.35)');
            ctx.lineCap = 'round';
            line(Math.max(2, t * 0.22), 'rgba(51,65,85,0.8)', [0.1, 22]);
            break;
        case 'speckled': // (coal)
            line(Math.max(1.5, t * 0.15), 'rgba(168,162,158,0.35)', [0.1, 6]);
            break;
        case 'checks': // (charcoal)
            // Silvery checks across it, as on a burnt stick
            line(t * 0.8, 'rgba(212,212,216,0.22)', [1.2, 5, 0.8, 7]);
            break;
        case 'ruled': // (paper)
            // A sheet seen edge on: a brighter middle, and a faint ruled line
            line(t * 0.5, 'rgba(255,255,255,0.45)');
            line(Math.max(0.8, t * 0.1), 'rgba(96,165,250,0.35)', [10, 6]);
            break;
        case 'flecks': // (stone)
            line(Math.max(2, t * 0.2), 'rgba(41,37,36,0.45)', [0.1, 7]);
            line(Math.max(1.5, t * 0.12), 'rgba(214,211,209,0.3)', [0.1, 11]);
            break;
        case 'matte': // (rubber)
            line(t * 0.6, 'rgba(131,24,67,0.35)');
            break;
        case 'band': // (TNT)
            line(t, '#18181b', [7, 16]);
            break;
        default:
            if (see) {
                line(Math.max(1.5, t * 0.15), 'rgba(255,255,255,0.65)', [18, 10]);
            }
    }
    ctx.setLineDash([]);
    if (b.isStatic && !see) line(1.5, 'rgba(0,0,0,0.4)', [4, 6]);
    ctx.setLineDash([]);
    if (part === 'inside' && meta.burning) return;
    // Char: darker, with cracks that glow while it burns
    drawCharStroke(b, meta, charOf(meta, b), () => traceStroke(meta));
    if (part === 'inside') return;
    traceStroke(meta);
    if (meta.wet > 0.05 && !meta.burning) line(t, wetShade(meta));
    const heat = meta.heat || 0;
    if (b._grid && (!meta.burning || burnsInCells(b))) {
        // (cell by cell: clipped to its parts, which lie in the world's frame, and the round ends and bends it is
        // drawn with, which they leave out)
        ctx.save();
        ctx.rotate(-b.angle);
        ctx.translate(-b.position.x, -b.position.y);
        tracePolygons(b);
        const turn = partsTurn(b);
        ctx.translate(b.position.x, b.position.y);
        ctx.rotate(b.angle);
        traceRounds(meta, !(meta.frayed && (meta.frayed[0] || meta.frayed[1])), turn);
        ctx.clip();
        cellHeat(b, meta, name);
        ctx.restore();
        if (has(name, FLAG.incandescent)) drawHalo(b, meta, () => traceStroke(meta), t);
    } else if (has(name, FLAG.incandescent)) {
        const dark = metalDark(heat);
        if (dark) line(t, dark);
        const glow = metalGlow(heat);
        if (glow) line(t, glow);
        drawHalo(b, meta, () => traceStroke(meta), t);
    } else if (heat > 0.3 && !meta.burning) line(t, heatColor(heat, Math.min(0.75, heat - 0.25)));
    if (meta.pits) drawEtchStroke(b, meta, () => traceStroke(meta), t); // (where acid has eaten into it: etch-look.js)
}

// Do draw in b's own frame (unturned, from its position)
function inFrame(b, draw) {
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    draw();
    ctx.restore();
}

// ---- Solid shapes: fill, clip to the outline, and draw the material in the body's own frame --------
function drawSolid(b, meta, mat, fade) {
    const name = meta.material;
    // Where acid has eaten into it, its outline is bitten in (etch-look.js): the fill, the clip and the edge.
    // That outline is in its own frame.
    // One remade from its cells (burnt, physics/burning.js) has a rough outline round them (cell-outline.js), also in
    // its own frame.
    const etched = lowGraphics() ? null : meta.pits ? etchedOutline(b, meta) : meta.cellShape ? cellOutline(b) : null;
    const rule = meta.pits ? 'nonzero' : 'evenodd';
    const see = kindOf(name).seeThrough; // (glass, ice)
    if (part === 'aux') return paintSolidAux(b, meta, etched, rule);
    if (part !== 'edge') fillSolid(b, meta, fade, name, etched, rule, see);
    if (part === 'inside') return;
    ctx.globalAlpha = fade;
    drawSolidEdge(b, meta, etched, see);
}

// A solid's fill, pattern, char and the colours laid over it
function fillSolid(b, meta, fade, name, etched, rule, see) {
    if (!etched) tracePolygons(b);
    ctx.globalAlpha = fade * (see ? see.shape : 0.94);
    ctx.fillStyle = meta.color;
    if (etched) inFrame(b, () => ctx.fill(etched, rule));
    else ctx.fill();
    ctx.globalAlpha = fade;
    if (lowGraphics() && meta.pits) {
        // Low graphics: only dark marks where acid has eaten into it (etch-look.js)
        const e = localExtent(b);
        inFrame(b, () => drawEtchMarks(meta, Math.min(e.w, e.h)));
    }
    if (!lowGraphics()) {
        ctx.save();
        if (!etched) ctx.clip();
        ctx.translate(b.position.x, b.position.y);
        ctx.rotate(b.angle);
        if (etched) ctx.clip(etched, rule);
        const e = localExtent(b);
        const rand = bodyRng(b.id);
        const painter = meta.leaf ? PAINTERS.leaf : PAINTERS[kindOf(name).painter];
        if (painter) painter(e, rand, meta, b);
        if (meta.pits) drawEtchSolid(b, meta, e); // (where acid has eaten into it: etch-look.js)
        if (part === 'inside' && meta.burning) {
            ctx.restore();
            return;
        }
        // Char: darker, with cracks that glow while it burns
        // (wood, paper, coal and rubber burning in their cells have their own char, cracks and glow, burn-look.js: only acid's
        // blackening here)
        if (CHAR_LOOK.has(name) && burnsInCells(b) && !lowGraphics()) {
            // (acid blackens a thing it eats by its cells where it ate, not all over: render/cells.js)
            if (meta.blackened > 0 && !drawEatenDark(b, ACID_DARK, 0.85, ACID_DARK_REACH)) {
                ctx.fillStyle = `rgba(22,15,11,${(0.72 * meta.blackened).toFixed(3)})`;
                ctx.fillRect(e.minX, e.minY, e.w, e.h);
            }
        } else drawCharSolid(b, meta, e, charOf(meta, b));
        if (part === 'inside') {
            ctx.restore();
            return;
        }
        if (meta.wet > 0.05 && !meta.burning) {
            ctx.fillStyle = wetShade(meta);
            ctx.fillRect(e.minX, e.minY, e.w, e.h);
        }
        const heat = meta.heat || 0;
        if (!cellHeat(b, meta, name)) {
            const glows = has(name, FLAG.incandescent);
            const dark = glows ? metalDark(heat) : null;
            if (dark) {
                ctx.fillStyle = dark;
                ctx.fillRect(e.minX, e.minY, e.w, e.h);
            }
            const glow = glows ? metalGlow(heat) : heat > 0.3 && !meta.burning ? heatColor(heat, Math.min(0.7, heat - 0.25)) : null;
            if (glow) {
                ctx.fillStyle = glow;
                ctx.fillRect(e.minX, e.minY, e.w, e.h);
            }
        }
        ctx.restore();
        drawHalo(b, meta, () => tracePolygons(b), 0);
        if (meta.fuse > 0 && Math.floor(meta.fuse / 6) % 2 === 0) {
            tracePolygons(b);
            ctx.fillStyle = 'rgba(255,255,255,0.45)';
            ctx.fill();
        }
    }
}

// A solid's outline, and the spoke on a ball
function drawSolidEdge(b, meta, etched, see) {
    const name = meta.material;
    // Outline: bright on glass and ice, a light edge on the rest
    if (!etched) tracePolygons(b);
    if (see) {
        ctx.lineWidth = see.edgeWidth;
        ctx.strokeStyle = see.edgeColor;
    } else {
        // (the crust on a lava pool is fixed too, but its pieces look like loose pebbles)
        const fixed = b.isStatic && !meta.crust;
        ctx.lineWidth = fixed ? 2 : 1.4;
        ctx.strokeStyle = fixed ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.35)';
    }
    if (etched) inFrame(b, () => ctx.stroke(etched));
    else if (b.parts.length > 2 && !b.circleRadius && !meta.rough) {
        // (one made of several parts, as a thing remade from its cells is: only round its outside, not along the seams
        // between its parts, as the outer half of a line twice as wide)
        ctx.save();
        ctx.beginPath();
        const bb = b.bounds;
        ctx.rect(bb.min.x - 10, bb.min.y - 10, bb.max.x - bb.min.x + 20, bb.max.y - bb.min.y + 20);
        for (const part of b.parts.slice(1)) {
            const verts = part.vertices;
            ctx.moveTo(verts[0].x, verts[0].y);
            for (let v = 1; v < verts.length; v++) ctx.lineTo(verts[v].x, verts[v].y);
            ctx.closePath();
        }
        ctx.clip('evenodd');
        tracePolygons(b);
        ctx.lineWidth *= 2;
        ctx.stroke();
        ctx.restore();
    } else ctx.stroke();
    drawCrackFlash(b, meta);
    const knotted = has(name, FLAG.knotted); // (balloons)
    if (b.circleRadius && !knotted && !lowGraphics()) {
        // A spoke, so a rolling ball shows that it rolls
        ctx.beginPath();
        ctx.moveTo(b.position.x, b.position.y);
        ctx.lineTo(b.position.x + Math.cos(b.angle) * b.circleRadius * 0.75, b.position.y + Math.sin(b.angle) * b.circleRadius * 0.75);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }
    if (knotted) drawKnot(b, meta);
}

// Dots in turn of each colour, each colour filled at once (the same dots as one by one)
function speckles(e, rand, count, colors, size) {
    const n = colors.length;
    const at = [];
    for (let i = 0; i < count; i++) at.push(e.minX + rand() * e.w, e.minY + rand() * e.h, size * (0.5 + rand()));
    for (let c = 0; c < n; c++) {
        ctx.beginPath();
        for (let i = c; i < count; i += n) {
            const x = at[i * 3];
            const y = at[i * 3 + 1];
            const r = at[i * 3 + 2];
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fillStyle = colors[c];
        ctx.fill();
    }
}

// The surfaces solids are painted with, by name: a kind names its own as its painter (js/matter/solids.js), so a
// new kind can take one of these
const PAINTERS = {
    // Leaves (wooden, so they burn, but green): light and dark dabs of foliage
    leaf(e, rand) {
        speckles(e, rand, Math.min(26, Math.round((e.w * e.h) / 70)), ['rgba(190,242,100,0.35)', 'rgba(5,46,22,0.35)'], 2.4);
    },
    grain(e, rand) {
        // Grain along the long side, slightly wavy, and a knot or two on bigger pieces
        const along = e.w >= e.h;
        const span = along ? e.h : e.w;
        const len = along ? e.w : e.h;
        const gap = 5 + rand() * 2;
        ctx.strokeStyle = 'rgba(69,26,3,0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let o = -span / 2 + gap * rand(); o < span / 2; o += gap) {
            const wave = 1 + rand() * 1.5;
            const phase = rand() * TAU;
            for (let s = -len / 2; s <= len / 2 + 6; s += 6) {
                const off = o + Math.sin(s / 18 + phase) * wave;
                const x = along ? s + (e.minX + e.maxX) / 2 : off + (e.minX + e.maxX) / 2;
                const y = along ? off + (e.minY + e.maxY) / 2 : s + (e.minY + e.maxY) / 2;
                if (s === -len / 2) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
        }
        ctx.stroke();
        if (e.w * e.h > 1600) {
            ctx.strokeStyle = 'rgba(69,26,3,0.45)';
            const kx = e.minX + e.w * (0.2 + rand() * 0.6);
            const ky = e.minY + e.h * (0.2 + rand() * 0.6);
            ctx.beginPath();
            ctx.ellipse(kx, ky, along ? 5 : 2.5, along ? 2.5 : 5, 0, 0, TAU);
            ctx.stroke();
        }
    },
    sheen(e, rand, meta, b) {
        const g = ctx.createLinearGradient(e.minX, e.minY, e.maxX, e.maxY);
        g.addColorStop(0, 'rgba(255,255,255,0.35)');
        g.addColorStop(0.45, 'rgba(255,255,255,0.05)');
        g.addColorStop(0.55, 'rgba(15,23,42,0.12)');
        g.addColorStop(1, 'rgba(255,255,255,0.18)');
        ctx.fillStyle = g;
        ctx.fillRect(e.minX, e.minY, e.w, e.h);
        // Brushed lines
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        for (let y = e.minY + 3; y < e.maxY; y += 3) {
            ctx.beginPath();
            ctx.moveTo(e.minX, y);
            ctx.lineTo(e.maxX, y);
            ctx.stroke();
        }
        // Rivets in the corners of pieces big enough to have them
        if (!b.circleRadius && e.w > 22 && e.h > 22) {
            const ix = Math.min(6, e.w / 4);
            const iy = Math.min(6, e.h / 4);
            [[e.minX + ix, e.minY + iy], [e.maxX - ix, e.minY + iy], [e.minX + ix, e.maxY - iy], [e.maxX - ix, e.maxY - iy]].forEach(([x, y]) => {
                ctx.fillStyle = 'rgba(30,41,59,0.6)';
                ctx.beginPath();
                ctx.arc(x, y, 2, 0, TAU);
                ctx.fill();
                ctx.fillStyle = 'rgba(255,255,255,0.55)';
                ctx.beginPath();
                ctx.arc(x - 0.6, y - 0.6, 0.8, 0, TAU);
                ctx.fill();
            });
        }
    },
    speckled(e, rand) {
        // (burning coal glows in its cracks: render/char.js)
        speckles(e, rand, Math.min(40, Math.round((e.w * e.h) / 60)), ['rgba(168,162,158,0.3)', 'rgba(87,83,78,0.5)'], 1.1);
    },
    checks(e, rand) {
        // Charcoal: matte black with a silvery sheen in a grid of checks (the "alligator" skin of burnt wood)
        ctx.strokeStyle = 'rgba(212,212,216,0.28)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        const step = 7;
        for (let y = e.minY + step * rand(); y < e.maxY; y += step + 2 * rand()) {
            ctx.moveTo(e.minX, y);
            ctx.lineTo(e.maxX, y + (rand() - 0.5) * 2);
        }
        for (let x = e.minX + step * rand(); x < e.maxX; x += step + 3 * rand()) {
            const y0 = e.minY + rand() * e.h;
            ctx.moveTo(x, y0);
            ctx.lineTo(x + (rand() - 0.5) * 1.5, Math.min(e.maxY, y0 + 4 + rand() * 6));
        }
        ctx.stroke();
        speckles(e, rand, Math.min(24, Math.round((e.w * e.h) / 80)), ['rgba(244,244,245,0.25)', 'rgba(9,9,11,0.5)'], 0.9);
    },
    frost(e, rand, meta) {
        speckles(e, rand, Math.min(30, Math.round((e.w * e.h) / 90)), ['rgba(255,255,255,0.45)'], 0.8);
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(e.minX + e.w * 0.15, e.minY + e.h * 0.55);
        ctx.lineTo(e.minX + e.w * 0.45, e.minY + e.h * 0.15);
        ctx.stroke();
        if (meta.iceMelt > 0) {
            // Melting: wetter and clearer
            ctx.fillStyle = `rgba(56,189,248,${0.35 * Math.min(1, meta.iceMelt)})`;
            ctx.fillRect(e.minX, e.minY, e.w, e.h);
        }
    },
    panes(e) {
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 2.5;
        const d = Math.min(e.w, e.h);
        ctx.beginPath();
        ctx.moveTo(e.minX + e.w * 0.2, e.maxY - d * 0.2);
        ctx.lineTo(e.minX + e.w * 0.2 + d * 0.5, e.maxY - d * 0.7);
        ctx.stroke();
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(e.minX + e.w * 0.2 + d * 0.25, e.maxY - d * 0.15);
        ctx.lineTo(e.minX + e.w * 0.2 + d * 0.6, e.maxY - d * 0.5);
        ctx.stroke();
    },
    ruled(e, rand, meta) {
        // Ruled lines along the long side, a margin on a big sheet, and a little shade at one end, as of a curl.
        // Wet, it is greyer and the lines run
        const along = e.w >= e.h;
        const len = along ? e.w : e.h;
        const span = along ? e.h : e.w;
        const cx = (e.minX + e.maxX) / 2;
        const cy = (e.minY + e.maxY) / 2;
        const seg = (s0, o0, s1, o1) => {
            if (along) {
                ctx.moveTo(cx + s0, cy + o0);
                ctx.lineTo(cx + s1, cy + o1);
            } else {
                ctx.moveTo(cx + o0, cy + s0);
                ctx.lineTo(cx + o1, cy + s1);
            }
        };
        const wet = Math.min(1, meta.wet || 0);
        if (span >= 9) {
            ctx.strokeStyle = `rgba(96,165,250,${(0.4 - 0.2 * wet).toFixed(2)})`;
            ctx.lineWidth = 1 + wet;
            ctx.beginPath();
            for (let o = -span / 2 + 6; o < span / 2 - 2; o += 7) seg(-len / 2, o, len / 2, o);
            ctx.stroke();
            if (len >= 60 && span >= 30) {
                ctx.strokeStyle = 'rgba(248,113,113,0.4)';
                ctx.beginPath();
                seg(-len / 2 + 12, -span / 2, -len / 2 + 12, span / 2);
                ctx.stroke();
            }
        }
        const g = along ? ctx.createLinearGradient(e.maxX - Math.min(16, len / 3), 0, e.maxX, 0)
            : ctx.createLinearGradient(0, e.maxY - Math.min(16, len / 3), 0, e.maxY);
        g.addColorStop(0, 'rgba(120,113,108,0)');
        g.addColorStop(1, 'rgba(120,113,108,0.22)');
        ctx.fillStyle = g;
        ctx.fillRect(e.minX, e.minY, e.w, e.h);
        if (wet > 0.05) {
            ctx.fillStyle = `rgba(148,163,184,${(0.35 * wet).toFixed(2)})`;
            ctx.fillRect(e.minX, e.minY, e.w, e.h);
        }
    },
    matte(e) {
        const g = ctx.createLinearGradient(0, e.minY, 0, e.maxY);
        g.addColorStop(0, 'rgba(255,255,255,0.12)');
        g.addColorStop(1, 'rgba(0,0,0,0.25)');
        ctx.fillStyle = g;
        ctx.fillRect(e.minX, e.minY, e.w, e.h);
    },
    flecks(e, rand, meta) {
        if (meta.obsidian) {
            ctx.strokeStyle = 'rgba(167,139,250,0.35)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(e.minX, e.minY + e.h * 0.3);
            ctx.lineTo(e.maxX, e.minY + e.h * 0.6);
            ctx.stroke();
            return;
        }
        speckles(e, rand, Math.min(50, Math.round((e.w * e.h) / 45)), ['rgba(41,37,36,0.4)', 'rgba(231,229,228,0.25)', 'rgba(120,113,108,0.6)'], 1.3);
    },
    band(e) {
        // A black band across the short way, with TNT on it when there is room
        const along = e.w >= e.h;
        const cx = (e.minX + e.maxX) / 2;
        const cy = (e.minY + e.maxY) / 2;
        ctx.fillStyle = '#18181b';
        const band = (along ? e.w : e.h) * 0.42;
        if (along) ctx.fillRect(cx - band / 2, e.minY, band, e.h);
        else ctx.fillRect(e.minX, cy - band / 2, e.w, band);
        const size = Math.min(band * 0.38, (along ? e.h : e.w) * 0.42);
        if (size >= 6) {
            ctx.save();
            ctx.translate(cx, cy);
            if (!along) ctx.rotate(-Math.PI / 2);
            ctx.fillStyle = '#fef2f2';
            ctx.font = `800 ${Math.round(size)}px "Inter", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('TNT', 0, 0.5);
            ctx.restore();
        }
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(e.minX, e.minY, e.w, Math.max(2, e.h * 0.15));
    },
    gloss(e) {
        const g = ctx.createRadialGradient(e.minX + e.w * 0.32, e.minY + e.h * 0.3, 1, 0, 0, Math.max(e.w, e.h) * 0.7);
        g.addColorStop(0, 'rgba(255,255,255,0.75)');
        g.addColorStop(0.25, 'rgba(255,255,255,0.12)');
        g.addColorStop(1, 'rgba(0,0,0,0.2)');
        ctx.fillStyle = g;
        ctx.fillRect(e.minX, e.minY, e.w, e.h);
    }
};

// The little knot under a balloon, on the side away from the way it floats
function drawKnot(b, meta) {
    const r = b.circleRadius || Math.sqrt(b.area / Math.PI);
    const x = b.position.x;
    const y = b.position.y + r * (state.gravityDir === 'up' ? -1 : 1);
    const s = state.gravityDir === 'up' ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(x - 3, y + s * 4);
    ctx.lineTo(x + 3, y + s * 4);
    ctx.lineTo(x, y - s * 1);
    ctx.closePath();
    ctx.fillStyle = meta.color;
    ctx.fill();
}

// Draw a body with a material. Returns false for bodies this module doesn't draw.
export function drawMaterialBody(b, meta, fade) {
    const mat = MATERIALS[meta.material];
    if (!mat) return false;
    ctx.save();
    if (meta.isStroke && meta.localPoints && meta.localPoints.length >= 2) drawStroke(b, meta, mat, fade);
    else drawSolid(b, meta, mat, fade);
    ctx.restore();
    return true;
}

// ---- Its changing look, for the graphics card (render/bodies-gl.js) ----------------------------------------------
// A body whose look changes from frame to frame only by colours laid over all of it (wet, heat, a fuse, the char
// and the glowing cracks of a fire) is kept as three pictures painted by the code above, and those colours are laid
// over them by the graphics card, as above: 'inside' (its fill and pattern, and its char once the fire is out),
// 'aux' (where the colours go: red its shape, green half its halo, blue its cracks) and 'edge' (its outline and
// spoke). 'all' draws the whole body, as on the canvas.
let part = 'all';

export function paintingPart(which, fn) {
    const was = part;
    part = which;
    try {
        return fn();
    } finally {
        part = was;
    }
}

// The red, green, blue (0 to 1) and alpha of a colour drawn above as 'rgba(r,g,b,a)' (null: none)
const parsed = new Map();
function rgbaOf(css) {
    if (!css) return null;
    let c = parsed.get(css);
    if (!c) {
        const n = css.slice(css.indexOf('(') + 1, -1).split(',').map(Number);
        c = [n[0] / 255, n[1] / 255, n[2] / 255, n[3]];
        if (parsed.size > 4096) parsed.clear();
        parsed.set(css, c);
    }
    return c;
}
const alphaOf = css => (css ? rgbaOf(css)[3] : 0);

// What changes in b's look this frame, worked out by the code that draws it above: null when the graphics card can't
// lay it over kept pictures (acid's bites, a ghost log, melting ice, wet paper, coal heating or burning, cells hot or
// burnt, a balloon's knot), else { layered (false: one picture of all of it), charIn (the char in the picture, -1
// none), charA, crack, wetA, darkA, glow, halo, fuseA, cells }, the colours as [r, g, b, a] (the object is reused).
// cells: its cells' pictures when they show (cellHeat): { burn } (render/burn-look.js burnLayers) or { glow }
// (render/cells.js cellGlowLayer), or null
const look = { layered: false, charIn: -1, charA: 0, crack: null, wetA: 0, darkA: 0, glow: null, halo: null, fuseA: 0, cells: null };
// Image data to paint cells into, cleared, one of each size by i (the caller copies it out before asking again)
const blanks = [];
function blank(i, w, h) {
    let d = blanks[i];
    if (!d || d.width !== w || d.height !== h) d = blanks[i] = new ImageData(w, h);
    else d.data.fill(0);
    return d;
}

export function changingLook(b, meta) {
    const name = meta.material;
    if (meta.pits || meta.blackened > 0 || meta.ghost || meta.iceMelt > 0 || meta.melt > 0) return null;
    if (has(name, FLAG.knotted)) return null;
    if (meta.wet > 0 && kindOf(name).painter === 'ruled') return null; // (its ruled lines run as it gets wet)
    // (coal's fissures open; not over one burning in its cells, which has its own char)
    if (heatingOf(meta) > 0 || (meta.burning && fissures(meta) && !(CHAR_LOOK.has(name) && burnsInCells(b)))) return null;
    const heat = meta.heat || 0;
    const g = b._grid;
    const stroke = meta.isStroke && meta.localPoints && meta.localPoints.length >= 2;
    const low = lowGraphics();
    // Heat shown cell by cell (cellHeat): all of it but a fire that chars it as a whole; never at Low
    const byCells = !!g && !(meta.burning && !burnsInCells(b));
    const cellsShow = !low && byCells && (g.burnt || g.hot > 0.3 || heat > 0.3 || meta.burning);
    if (cellsShow && stroke) return null; // (a line's cells are cut to its parts and the round ends it is drawn with)
    if (meta.fuse > 0 && meta.cellShape && !stroke) return null; // (its fuse's flash isn't its outline's shape)
    const char = charOf(meta, b);
    look.charIn = low || meta.burning ? -1 : char;
    look.layered = !low && !!(meta.burning || meta.wet > 0.05 || heat > 0.3 || meta.fuse > 0 || cellsShow);
    look.charA = look.wetA = look.darkA = look.fuseA = 0;
    look.crack = look.glow = look.halo = look.cells = null;
    if (!look.layered) return look;
    if (meta.burning && !(CHAR_LOOK.has(name) && burnsInCells(b))) { // (one burning in its cells has its own char)
        look.charA = alphaOf(charWash(meta, char));
        look.crack = rgbaOf(crackColor(b, meta, char));
    }
    if (meta.wet > 0.05 && !meta.burning) look.wetA = alphaOf(wetShade(meta));
    if (cellsShow) {
        if (look.charA > 0 || look.crack) return null; // (a char over all of it as well: the canvas)
        const cells = burnsInCells(b) && CHAR_LOOK.has(name) ? { burn: burnLayers(b, name, state.stepCounter / 60, blank) }
            : { glow: cellGlowLayer(b, burnsInCells(b) ? fireCell : has(name, FLAG.incandescent) ? metalCell : hotCell, (w, h) => blank(4, w, h)) };
        const got = 'burn' in cells ? cells.burn : cells.glow;
        if (got === null) return null; // (no cells after all: drawn as a whole, on the canvas)
        if (got) look.cells = cells;
    }
    if (byCells) {
        // (its heat is in its cells: no dark or glow over all of it, only hot metal's halo)
        look.halo = has(name, FLAG.incandescent) ? rgbaOf(haloColor(meta)) : null;
    } else if (has(name, FLAG.incandescent)) {
        look.darkA = alphaOf(metalDark(heat));
        look.glow = rgbaOf(metalGlow(heat));
        look.halo = rgbaOf(haloColor(meta));
    } else if (heat > 0.3 && !meta.burning) look.glow = rgbaOf(heatColor(heat, Math.min(stroke ? 0.75 : 0.7, heat - 0.25)));
    if (!stroke && meta.fuse > 0 && Math.floor(meta.fuse / 6) % 2 === 0) look.fuseA = 0.45;
    return look;
}

// The 'aux' picture of a solid: where its colours are laid (its clip), its halo and its cracks
function paintSolidAux(b, meta, etched, rule) {
    ctx.fillStyle = '#ff0000';
    if (etched) inFrame(b, () => ctx.fill(etched, rule));
    else {
        tracePolygons(b);
        ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    if (has(meta.material, FLAG.incandescent)) haloAux(() => tracePolygons(b), 0);
    if (meta.burning) {
        ctx.save();
        if (!etched) {
            tracePolygons(b);
            ctx.clip();
        }
        ctx.translate(b.position.x, b.position.y);
        ctx.rotate(b.angle);
        if (etched) ctx.clip(etched, rule);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#0000ff';
        ctx.stroke(cracksOf(b, meta, localExtent(b)));
        ctx.restore();
    }
}

// ...and of a line, in its own frame: the colours go along it as wide as it is, with the ends it has then
function paintStrokeAux(b, meta, t) {
    const torn = meta.frayed && (meta.frayed[0] || meta.frayed[1]);
    const sheen = !lowGraphics() && !meta.leaf && kindOf(meta.material).painter === 'sheen'; // (its rivets leave round ends)
    ctx.lineCap = torn && !sheen ? 'butt' : 'round';
    ctx.lineJoin = 'round';
    traceStroke(meta);
    ctx.lineWidth = t;
    ctx.strokeStyle = '#ff0000';
    ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    if (has(meta.material, FLAG.incandescent)) haloAux(() => traceStroke(meta), t);
    if (meta.burning) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = strokeCrackWidth(t);
        ctx.strokeStyle = '#0000ff';
        ctx.stroke(cracksOf(b, meta, null));
    }
}

// The halo's two strokes (drawHalo), each at half in green
function haloAux(trace, width) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const w of [width + 10, width + 4]) {
        trace();
        ctx.lineWidth = w;
        ctx.strokeStyle = 'rgba(0,255,0,0.5)';
        ctx.stroke();
    }
}
