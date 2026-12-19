// The level elements' looks (docs/level-elements.md), drawn on the canvas as the fan is (render/bodies.js hands them
// here; render/bodies-gl.js leaves them out of its kept pictures, since they move as they work).
// - A spring pad: a base, a coiled spring and a top plate, in its own frame with its up along −y. When it throws, the
//   plate squashes down and springs back up past where it rests, then settles.
// - A bumper: a post with a lit ring, which flashes and swells a little when it kicks.
// - A conveyor: a belt round two rollers, its treads moving at its speed (the top one way, the underside the other),
//   with chevrons along it pointing the way its top carries.
import { ctx } from '../core/canvas.js';
import { BELT_H } from '../toys/gadgets/conveyor.js';
import { PAD_H, PAD_W, thrownAt } from '../toys/gadgets/pads.js';

const TAU = Math.PI * 2;
const SPRING_MS = 260; // how long a pad's plate takes to settle after a throw
const FLASH_MS = 220; // how long a bumper's flash lasts

const sizeOf = g => (g.size > 0 ? g.size : 1);

function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

// How far a pad's plate is pushed down now (px, negative: above where it rests), from when it last threw
function plateDip(b, now) {
    const at = thrownAt.get(b);
    if (at === undefined) return 0;
    const t = (now - at) / SPRING_MS;
    if (t >= 1) return 0;
    return 5 * Math.cos(t * Math.PI * 2.5) * (1 - t) * (1 - t);
}

function drawSpringPad(b, meta) {
    const g = meta.gadget;
    const now = performance.now();
    const w = PAD_W;
    const h = PAD_H;
    const color = meta.color || '#22c55e';
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    ctx.scale(sizeOf(g), sizeOf(g));
    const dip = plateDip(b, now);
    const base = h / 2 - 4; // the top of the base
    const plate = -h / 2 + 2 + Math.max(-3, Math.min(6, dip)); // the bottom of the plate
    // Base
    ctx.fillStyle = '#1f2937';
    roundRect(-w / 2, base, w, 4, 2);
    ctx.fill();
    // The spring: a zigzag from the base up to the plate, light on its near turns
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const turns = 3;
    for (let k = 0; k <= turns * 2; k++) {
        const y = base + ((plate - base) * k) / (turns * 2);
        const x = (k % 2 === 0 ? -1 : 1) * (w / 2 - 12);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // Plate, with an arrow showing the way it throws
    ctx.fillStyle = color;
    roundRect(-w / 2, plate - 5, w, 5, 2.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-5, plate - 9);
    ctx.lineTo(0, plate - 14);
    ctx.lineTo(5, plate - 9);
    ctx.stroke();
    ctx.restore();
}

function drawBumper(b, meta) {
    const r = b.circleRadius || 20;
    const at = thrownAt.get(b);
    const t = at === undefined ? 1 : Math.min(1, (performance.now() - at) / FLASH_MS);
    const flash = 1 - t;
    const color = meta.color || '#f472b6';
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    const swell = 1 + 0.12 * flash;
    // Glow when it kicks
    if (flash > 0) {
        const glow = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 2);
        glow.addColorStop(0, `rgba(244,114,182,${(0.5 * flash).toFixed(3)})`);
        glow.addColorStop(1, 'rgba(244,114,182,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, r * 2, 0, TAU);
        ctx.fill();
    }
    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.arc(0, 0, r * swell, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, r * swell - 2, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = flash > 0 ? `rgba(255,255,255,${(0.35 + 0.65 * flash).toFixed(3)})` : 'rgba(253,242,248,0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, 0, TAU);
    ctx.fill();
    ctx.restore();
}

const TREAD_GAP = 10; // px between a belt's treads

function drawConveyor(b, meta) {
    const g = meta.gadget;
    const k = sizeOf(g);
    const len = (meta.width || 100) * k;
    const h = BELT_H * k;
    const speed = Number.isFinite(g.speed) ? g.speed : 0;
    const shift = (((performance.now() / 1000) * speed * 60) % TREAD_GAP + TREAD_GAP) % TREAD_GAP;
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    // Belt
    ctx.fillStyle = '#1e293b';
    roundRect(-len / 2, -h / 2, len, h, h / 2);
    ctx.fill();
    ctx.strokeStyle = meta.color || '#64748b';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Treads: the top runs +x, the underside −x
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = -len / 2 + h / 2 + shift; x < len / 2 - h / 2; x += TREAD_GAP) {
        ctx.moveTo(x, -h / 2 + 1);
        ctx.lineTo(x, -h / 2 + 4);
    }
    for (let x = len / 2 - h / 2 - shift; x > -len / 2 + h / 2; x -= TREAD_GAP) {
        ctx.moveTo(x, h / 2 - 1);
        ctx.lineTo(x, h / 2 - 4);
    }
    ctx.stroke();
    // Rollers, turning with the belt
    const turn = (performance.now() / 1000) * speed * 60 / (h / 2);
    for (const x of [-len / 2 + h / 2, len / 2 - h / 2]) {
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.arc(x, 0, h / 2 - 3, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + Math.cos(turn) * (h / 2 - 4), Math.sin(turn) * (h / 2 - 4));
        ctx.stroke();
    }
    // Chevrons the way the top carries
    if (Math.abs(speed) >= 0.05) {
        const dir = speed > 0 ? 1 : -1;
        ctx.strokeStyle = 'rgba(250,204,21,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const n = Math.max(1, Math.floor((len - h * 2) / 40));
        for (let i = 0; i < n; i++) {
            const x = (i - (n - 1) / 2) * 40;
            ctx.moveTo(x - 3 * dir, -4);
            ctx.lineTo(x + 3 * dir, 0);
            ctx.lineTo(x - 3 * dir, 4);
        }
        ctx.stroke();
    }
    ctx.restore();
}

const DRAW = { spring: drawSpringPad, bumper: drawBumper, conveyor: drawConveyor };

// From render/bodies.js: a body whose customMeta.gadget is a level element
export function drawGadget(b, meta) {
    const draw = DRAW[meta.gadget.kind];
    if (draw) draw(b, meta);
}
