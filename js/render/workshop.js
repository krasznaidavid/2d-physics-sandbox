// The workshop tools' looks: the blowtorch's flame, the hammer's blows, the drill's bit and swarf, and the magnets
// and fans themselves (render/bodies.js hands them here). The laser cutter has its own (render/laser.js), the liquid
// dispensers theirs (render/dispensers.js).
import { ctx } from '../core/canvas.js';
import { state } from '../core/state.js';
import { torchRadius } from '../tools/blowtorch.js';
import { drillRadius, holes } from '../tools/drill.js';
import { blows } from '../tools/hammer.js';
import { sizeOf } from '../toys/dispensers.js';
import { FAN_H, FAN_W } from '../toys/fans.js';
import { MAGNET_H, MAGNET_W } from '../toys/magnets.js';
import { BATTERY_H, BATTERY_W } from '../toys/battery.js';
import { FULL_AMPS, boltFade, facingPoints, lampGlow, liveArcs, liveBodies, liveBolts, poweredShare } from '../physics/electricity.js';
import { LAMP_D } from '../toys/lamp.js';
import { isDrop } from '../physics/drops/index.js';

const TAU = Math.PI * 2;

function drawFlame(p, r, t) {
    // An outer orange plume licking upwards, a blue cone in it, and a white-hot core where it meets things
    const flick = 0.85 + 0.15 * Math.sin(t * 0.031 + p.x) * Math.sin(t * 0.017 + p.y);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    let g = ctx.createRadialGradient(p.x, p.y - r * 0.3, 0, p.x, p.y - r * 0.3, r * 1.6 * flick);
    g.addColorStop(0, 'rgba(253,186,116,0.55)');
    g.addColorStop(0.5, 'rgba(234,88,12,0.25)');
    g.addColorStop(1, 'rgba(234,88,12,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y - r * 0.3, r * 1.6 * flick, 0, TAU);
    ctx.fill();
    g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * flick);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.35, 'rgba(147,197,253,0.7)');
    g.addColorStop(1, 'rgba(59,130,246,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * flick, 0, TAU);
    ctx.fill();
    ctx.restore();
}

function drawRings(list, color, grow) {
    let keep = 0;
    for (let i = 0; i < list.length; i++) {
        const o = list[i];
        o.life -= 0.06;
        if (o.life <= 0) continue;
        list[keep++] = o;
        ctx.strokeStyle = color(o.life);
        ctx.lineWidth = 1 + 2.5 * o.life;
        ctx.beginPath();
        ctx.arc(o.x, o.y, (o.r || 0) + grow * (1 - o.life), 0, TAU);
        ctx.stroke();
    }
    list.length = keep;
}

// Over everything (loop.js)
export function drawWorkshop() {
    const t = performance.now();
    if (liveBodies().size > 0) drawCurrents(t);
    if (liveArcs().length > 0) drawArcs();
    if (liveBolts().length > 0) drawBolts();
    if (state.torchAt) for (const p of state.torchAt) drawFlame(p, torchRadius(), t);
    if (blows.length || holes.length) {
        ctx.save();
        drawRings(blows, l => `rgba(255,255,255,${(0.7 * l).toFixed(2)})`, 26);
        drawRings(holes, l => `rgba(253,186,116,${(0.8 * l).toFixed(2)})`, 8);
        ctx.restore();
    }
    // What a click would do, where the pointer is
    const tool = state.activeTool;
    if (state.pointerInCanvas && !state.isDrawing && !state.grabbedBody && (tool === 'drill' || (tool === 'blowtorch' && !state.torchAt))) {
        const p = state.pointerPos;
        ctx.save();
        ctx.setLineDash([3, 5]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = tool === 'drill' ? 'rgba(229,231,235,0.7)' : 'rgba(251,146,60,0.7)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, tool === 'drill' ? drillRadius(state.brushSize) : torchRadius(), 0, TAU);
        ctx.stroke();
        ctx.restore();
    }
}

// ---- Magnets and fans (from render/bodies.js, as bodies) ------------------------------------------------------------
function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

// A horseshoe magnet in its own frame, the poles facing down (+y), and its field pulsing round it
export function drawMagnet(b, meta) {
    const { pull, electric } = meta.magnet;
    const strength = electric ? meta.magnet.strength * poweredShare(meta.amps) : meta.magnet.strength;
    const w = MAGNET_W;
    const h = MAGNET_H;
    const t = performance.now();
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    // The field: rings that run in (pulling) or out (pushing)
    const phase = ((t / 900) % 1);
    for (let k = 0; k < (strength > 0 ? 2 : 0); k++) {
        const f = (phase + k / 2) % 1;
        const r = 30 + 70 * Math.sqrt(strength) * (pull ? 1 - f : f);
        ctx.strokeStyle = pull ? `rgba(248,113,113,${(0.22 * Math.sin(f * Math.PI)).toFixed(2)})` : `rgba(96,165,250,${(0.22 * Math.sin(f * Math.PI)).toFixed(2)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();
    }
    // The horseshoe: a thick U, red (pulling) or blue (pushing), with steel tips, as big as the Select tool made it
    const size = sizeOf(meta.magnet);
    ctx.scale(size, size);
    const body = meta.color || (pull ? '#ef4444' : '#3b82f6');
    const arm = w * 0.3;
    ctx.fillStyle = body;
    roundRect(-w / 2, -h / 2, w, h * 0.55, 8);
    ctx.fill();
    ctx.fillRect(-w / 2, -h / 2 + 6, arm, h - 6);
    ctx.fillRect(w / 2 - arm, -h / 2 + 6, arm, h - 6);
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(-w / 2, h / 2 - 8, arm, 8);
    ctx.fillRect(w / 2 - arm, h / 2 - 8, arm, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(-w / 2 + 3, -h / 2 + 3, w - 6, 3);
    if (electric) {
        // An electromagnet: copper wire wound round its top, glowing a little while a current runs
        const live = Math.min(1, strength / Math.max(0.01, meta.magnet.strength));
        ctx.strokeStyle = live > 0 ? `rgb(${Math.round(200 + 55 * live)},${Math.round(120 + 80 * live)},60)` : '#b45309';
        ctx.lineWidth = 2;
        for (let x = -w / 2 + 6; x <= w / 2 - 6; x += 4) {
            ctx.beginPath();
            ctx.moveTo(x, -h / 2 + 1);
            ctx.lineTo(x + 2, -h / 2 + h * 0.55 - 1);
            ctx.stroke();
        }
    }
    if (b.isStatic) {
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.5;
        roundRect(-w / 2, -h / 2, w, h, 6);
        ctx.stroke();
    }
    ctx.restore();
}

// A box fan in its own frame, blowing along +x: a housing, blades spinning, and streaks of wind ahead of it
export function drawFan(b, meta) {
    const power = meta.fan.power;
    const w = FAN_W;
    const h = FAN_H;
    const t = performance.now();
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    // Wind streaks
    const reach = 340 * Math.sqrt(power);
    const size = sizeOf(meta.fan);
    ctx.lineCap = 'round';
    for (let k = 0; k < 7; k++) {
        const f = ((t / (700 / power)) + k / 7) % 1;
        const x = (w / 2) * size + f * reach;
        const y = Math.sin(k * 2.3) * (22 + f * reach * 0.3) * 0.8;
        ctx.strokeStyle = `rgba(186,230,253,${(0.35 * Math.sin(f * Math.PI)).toFixed(2)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 14 + 10 * power, y);
        ctx.stroke();
    }
    // Housing, as big as the Select tool made it
    ctx.scale(size, size);
    ctx.fillStyle = '#1e293b';
    roundRect(-w / 2, -h / 2, w, h, 5);
    ctx.fill();
    ctx.strokeStyle = meta.color || '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Blades, seen edge-on from the side: they sweep up and down the opening
    const spin = t * 0.02 * power;
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 3;
    for (let k = 0; k < 3; k++) {
        const y = Math.sin(spin + (k * TAU) / 3) * (h / 2 - 6);
        ctx.beginPath();
        ctx.moveTo(w / 2 - 6, y - 3);
        ctx.lineTo(w / 2 - 2, y + 3);
        ctx.stroke();
    }
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(-2, 0, 4, 0, TAU);
    ctx.fill();
    if (b.isStatic) {
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.5;
        roundRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4, 6);
        ctx.stroke();
    }
    ctx.restore();
}

// A battery: a dark cell with a copper + end (red band) and a − end (grey band); while a current runs, its ends glow
// and a small spark of light runs along its label
// ---- Electricity ------------------------------------------------------------------------------------------------
const LIVE = 0.002; // amps: less than this draws as no current
const MOST_DRAWN = 300; // live bodies drawn at most a frame (a live heap of metal: the first ones)

// A jagged line from (x0, y0) to (x1, y1) in pieces about every px apart, each corner pushed aside by up to jag px.
// The jag comes from a hash of seed and the corner, not a random number: drawing takes none of the simulation's
function jagged(x0, y0, x1, y1, every, jag, seed) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const n = Math.max(2, Math.ceil(len / every));
    const nx = -dy / len, ny = dx / len;
    ctx.moveTo(x0, y0);
    for (let k = 1; k < n; k++) {
        let h = Math.imul(seed * 374761393 + k * 668265263, 0x27d4eb2d);
        h = ((h ^ (h >>> 15)) >>> 0) / 4294967296 - 0.5;
        const f = k / n;
        ctx.lineTo(x0 + dx * f + nx * h * 2 * jag, y0 + dy * f + ny * h * 2 * jag);
    }
    ctx.lineTo(x1, y1);
}

// An arc across a gap a current is jumping (physics/electricity.js liveArcs): a flickering blue-white spark line
const arcPts = [0, 0, 0, 0];
function drawArcs() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const tick = state.stepCounter >> 1;
    for (const arc of liveArcs()) {
        if (!(arc.amps > LIVE)) continue;
        const p = facingPoints(arc.a, arc.b, arcPts);
        const share = Math.min(1, arc.amps / FULL_AMPS);
        for (const [w, a] of [[5, 0.18], [1.6, 0.9]]) {
            ctx.strokeStyle = `rgba(191,219,254,${(a * (0.5 + 0.5 * share)).toFixed(3)})`;
            ctx.lineWidth = w;
            ctx.beginPath();
            jagged(p[0], p[1], p[2], p[3], 3, 2.5, tick * 31 + arc.a.id);
            ctx.stroke();
        }
    }
    ctx.restore();
}

// The Zap tool's bolts (liveBolts): from high above down to where it struck, then along the way the jolt went to the
// ground; bright at first, fading over a fraction of a second
function drawBolts() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const bolt of liveBolts()) {
        const left = 1 - boltFade(bolt);
        const flick = (state.stepCounter >> 2) & 1 ? 1 : 0.7;
        for (const [w, a] of [[9, 0.12], [4, 0.3], [1.8, 1]]) {
            ctx.strokeStyle = `rgba(219,234,254,${(a * left * flick).toFixed(3)})`;
            ctx.lineWidth = w;
            ctx.beginPath();
            jagged(bolt.x + 60 * Math.sin(bolt.seed), bolt.y - 1400, bolt.x, bolt.y, 22, 14, bolt.seed);
            const way = bolt.path;
            for (let k = 2; k + 1 < way.length; k += 2) jagged(way[k - 2], way[k - 1], way[k], way[k + 1], 8, 3, bolt.seed + k);
            ctx.stroke();
        }
    }
    ctx.restore();
}

const MOST_DROPS = 600; // live drops drawn at most (render/liquids draws the drops themselves)
const liveDrops = [];

// A current running through a thing: pale dashes crawling along it (a stroke's middle line, else its outline),
// brighter with more current. Over the bodies on the canvas, as for either way of drawing them; only the bodies a
// current ran through at the last tick (physics/electricity.js liveBodies)
function drawCurrents(t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setLineDash([4, 9]);
    ctx.lineDashOffset = -t / 22;
    ctx.lineCap = 'round';
    let n = 0;
    liveDrops.length = 0;
    for (const b of liveBodies()) {
        const m = b.customMeta;
        if (!m || m.consumed || m.battery || m.lamp || !(m.amps > LIVE)) continue;
        if (isDrop(b)) {
            if (liveDrops.length < MOST_DROPS) liveDrops.push(b);
            continue;
        }
        if (++n > MOST_DRAWN) break;
        const share = Math.min(1, m.amps / FULL_AMPS);
        ctx.strokeStyle = `rgba(254,240,138,${(0.3 + 0.6 * share).toFixed(3)})`;
        ctx.lineWidth = 1.2 + share;
        ctx.beginPath();
        if (m.isStroke && m.localPoints && m.localPoints.length >= 2) {
            const c = Math.cos(b.angle);
            const s = Math.sin(b.angle);
            m.localPoints.forEach((p, i) => {
                const x = b.position.x + p.x * c - p.y * s;
                const y = b.position.y + p.x * s + p.y * c;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            });
        } else if (b.circleRadius) {
            ctx.arc(b.position.x, b.position.y, b.circleRadius * 0.7, 0, TAU);
        } else {
            for (const part of b.parts.length > 1 ? b.parts.slice(1) : [b]) {
                const v = part.vertices;
                ctx.moveTo(v[0].x, v[0].y);
                for (let i = 1; i < v.length; i++) ctx.lineTo(v[i].x, v[i].y);
                ctx.closePath();
            }
        }
        ctx.stroke();
    }
    ctx.restore();
    // Drops carrying a current: a twinkle of pale blue in each (a live pool shimmers), brighter the more it carries
    ctx.setLineDash([]);
    const tick = Math.floor(t / 70);
    for (const b of liveDrops) {
        const m = b.customMeta;
        let h = Math.imul(b.id * 374761393 + tick * 668265263, 0x27d4eb2d);
        h = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
        const share = Math.min(1, (m.amps * 8) / FULL_AMPS);
        ctx.fillStyle = `rgba(207,250,254,${((0.15 + 0.55 * share) * (0.4 + 0.6 * h)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(b.position.x, b.position.y, (m.radius || 4) * 0.55, 0, TAU);
        ctx.fill();
    }
}

// A bulb: a glass globe with a filament and a metal cap. Lit by the power through it (lampGlow): the filament goes
// orange to white and a warm halo spreads round it
export function drawLamp(b, meta) {
    const glow = lampGlow(meta);
    const r = LAMP_D / 2;
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    if (glow > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        const reach = r + 70 * glow;
        const g = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, reach);
        g.addColorStop(0, `rgba(255,236,170,${(0.55 * glow).toFixed(3)})`);
        g.addColorStop(0.4, `rgba(253,200,90,${(0.22 * glow).toFixed(3)})`);
        g.addColorStop(1, 'rgba(253,186,60,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, reach, 0, TAU);
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
    }
    ctx.rotate(b.angle);
    // The globe
    ctx.fillStyle = glow > 0.01 ? `rgba(255,${Math.round(240 + 15 * glow)},${Math.round(200 + 40 * glow)},${(0.35 + 0.6 * glow).toFixed(3)})` : 'rgba(226,232,240,0.28)';
    ctx.beginPath();
    ctx.arc(0, -2, r - 2, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(241,245,249,0.7)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // The cap
    ctx.fillStyle = '#9ca3af';
    roundRect(-r * 0.45, r - 7, r * 0.9, 7, 2);
    ctx.fill();
    ctx.fillStyle = '#6b7280';
    ctx.fillRect(-r * 0.45, r - 4.5, r * 0.9, 1.2);
    // The filament
    ctx.strokeStyle = glow > 0.01 ? `rgb(255,${Math.round(150 + 105 * glow)},${Math.round(60 + 195 * glow * glow)})` : '#78716c';
    ctx.lineWidth = glow > 0.01 ? 1.6 : 1.1;
    ctx.beginPath();
    ctx.moveTo(-4, r - 7);
    ctx.lineTo(-3, -2);
    for (let k = 0; k < 4; k++) ctx.lineTo(-3 + (k + 0.5) * 1.5, k % 2 ? -1 : -4);
    ctx.lineTo(3, -2);
    ctx.lineTo(4, r - 7);
    ctx.stroke();
    if (b.isStatic) {
        ctx.strokeStyle = 'rgba(0,0,0,0.4)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();
    }
    ctx.restore();
}

export function drawBattery(b, meta) {
    const w = BATTERY_W;
    const h = BATTERY_H;
    const amps = meta.amps || 0;
    const t = performance.now();
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    // The casing
    ctx.fillStyle = '#27272a';
    roundRect(-w / 2, -h / 2, w, h, 5);
    ctx.fill();
    // The ends: + (red, right) and − (grey, left), each its outer quarter
    const q = w * 0.25;
    ctx.fillStyle = '#dc2626';
    roundRect(w / 2 - q, -h / 2, q, h, 5);
    ctx.fill();
    ctx.fillStyle = '#71717a';
    roundRect(-w / 2, -h / 2, q, h, 5);
    ctx.fill();
    // The nub on the + end
    ctx.fillStyle = '#d4d4d8';
    ctx.fillRect(w / 2 - 2, -h * 0.22, 4, h * 0.44);
    // The signs
    ctx.fillStyle = '#fafafa';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', w / 2 - q / 2 - 1, 0.5);
    ctx.fillText('\u2212', -w / 2 + q / 2, 0.5);
    // Its strength as bars on the label
    const bars = Math.max(1, Math.min(3, Math.round(meta.battery.strength || 1)));
    ctx.fillStyle = amps > LIVE ? '#fde047' : '#52525b';
    for (let k = 0; k < bars; k++) ctx.fillRect(-6 + k * 5, -3, 3, 6);
    // Live: the ends glow, more with more current
    if (amps > LIVE) {
        const glow = Math.min(1, 0.25 + (0.75 * amps) / FULL_AMPS) * (0.85 + 0.15 * Math.sin(t / 60));
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(253,224,71,${(0.35 * glow).toFixed(3)})`;
        roundRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4, 7);
        ctx.fill();
    }
    ctx.restore();
}
