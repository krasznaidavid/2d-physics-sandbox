// Drawing pulleys (docs/pulleys.md, section 6): the rope as straight strands and the arcs round its wheels, from the
// solver's own geometry (physics/pulleys.js ropePath), a slack rope sagging in its lowest strand; and a wheel's look,
// a grooved rim, spokes and a hub, the spokes turned by the rope that runs over it. Drawing writes nothing: how far a
// wheel has turned is worked out from the rope each time it is drawn (physics/pulley-joints.js wheelTurn). A rope that
// snapped (the laser, a blast, its own pull, fire) leaves two ends that fall away and fade (drawSnappedRopes). A wooden
// rope is brown and twisted; where it burns it is charred and glows, and its flames are the game's own (render/fire.js
// lays the burning stretch in as a thin piece of wood: ropeFlames). A metal cable is thinner and grey, glows as hot steel
// does as a current heats it, and has the pale dashes of a live wire crawling along it while it carries one.
import { ctx } from '../core/canvas.js';
import { engine } from '../core/engine.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { FULL_AMPS, cableAmps } from '../physics/electricity.js';
import { pulleyPath, pulleysInWorld, snappedRopes, wheelTurn } from '../physics/pulley-joints.js';
import { ropePath } from '../physics/pulleys.js';
import { METAL, cableHeatOf } from '../physics/rope-cable.js';
import { WOOD, ropeFireOf } from '../physics/rope-fire.js';
import { metalGlow } from './materials.js';

const TAU = Math.PI * 2;
const ROPE = '#e7d9b0';
const BREAKABLE_ROPE = '#fda4af'; // (a Breakable rope: rose, as a Breakable rod is)
const ROPE_EDGE = 'rgba(41,37,36,0.85)';
const WOOD_ROPE = '#b7793a'; // (a wooden rope: brown, twisted)
const WOOD_TWIST = '#6b3f17';
const CHAR = '#1c1917'; // (where it burns: charred, glowing)
const METAL_ROPE = '#a8b3c1'; // (a cable: grey, thinner, a bright line along it)
const METAL_SHINE = 'rgba(241,245,249,0.55)';
const LIVE_AMPS = 0.002; // a cable carrying less than this is drawn dead (render/workshop.js's LIVE for bodies)
const SPOKES = 5;
const SNAP_MS = 1000; // a snapped rope's ends fade out over this...
const SWING_MS = 450; // ...and swing from the way they ran to hanging down over this

// The strand the slack hangs in: the lowest (its middle furthest along gravity). It hangs as a rope of the strand's
// length and the slack does between the strand's two ends: a catenary, and between ends nearly above each other,
// where a catenary narrows to nothing, a loop that drops and turns back up. Returns the strand and the curve's
// points between its ends. (Drawing only: any maths will do.)
const HANG_POINTS = 24;
const LOOP_HALF = 5; // px: half the width of the loop a rope makes hanging from ends above each other
function sagOf(path, slack) {
    const g = engine.gravity;
    let gx = g.x, gy = g.y;
    const gl = Math.hypot(gx, gy);
    if (gl > 1e-9) {
        gx /= gl;
        gy /= gl;
    } else {
        gx = 0;
        gy = 1;
    }
    const pts = path.points;
    let best = -1, low = -Infinity;
    for (let k = 0; k + 1 < pts.length; k += 2) {
        const m = ((pts[k].x + pts[k + 1].x) / 2) * gx + ((pts[k].y + pts[k + 1].y) / 2) * gy;
        if (m > low) {
            low = m;
            best = k;
        }
    }
    if (best < 0) return null;
    const a = pts[best], b = pts[best + 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1) return null;
    // u: across gravity from a towards b, w: along gravity (down)
    let ex = -gy, ey = gx;
    let h = (b.x - a.x) * ex + (b.y - a.y) * ey;
    if (h < 0) {
        ex = -ex;
        ey = -ey;
        h = -h;
    }
    const v = (b.x - a.x) * gx + (b.y - a.y) * gy;
    const S = L + slack;
    const at = (u, w) => ({ x: a.x + ex * u + gx * w, y: a.y + ey * u + gy * w });
    const curve = [];
    const reach = Math.sqrt(Math.max(0, S * S - v * v));
    if (h > 2 * LOOP_HALF && reach / h < 30) {
        // The catenary of length S through (0, 0) and (h, v): sinh(q) / q = reach / h gives its width
        let lo = 1e-6, hi = 8;
        for (let i = 0; i < 48; i++) {
            const q = (lo + hi) / 2;
            if (Math.sinh(q) / q < reach / h) lo = q;
            else hi = q;
        }
        const c = h / (lo + hi);
        const u0 = h / 2 + c * Math.atanh(v / S);
        const base = Math.cosh(u0 / c);
        for (let i = 1; i < HANG_POINTS; i++) {
            const u = (h * i) / HANG_POINTS;
            curve.push(at(u, c * (base - Math.cosh((u - u0) / c))));
        }
    } else {
        // Ends above each other: down from each, round a half turn at the bottom
        const r = Math.max(LOOP_HALF, h / 2);
        const bottom = Math.max(0, v, (S - Math.PI * r + v) / 2);
        curve.push(at(h / 2 - r, bottom));
        for (let i = 1; i < 8; i++) {
            const t = (Math.PI * i) / 8;
            curve.push(at(h / 2 - r * Math.cos(t), bottom + r * Math.sin(t)));
        }
        curve.push(at(h / 2 + r, bottom));
    }
    return { strand: best, curve };
}

function tracePath(path, sag) {
    const pts = path.points;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 0; k + 1 < pts.length; k += 2) {
        const b = pts[k + 1];
        if (sag && sag.strand === k) for (let i = 0; i < sag.curve.length; i++) ctx.lineTo(sag.curve[i].x, sag.curve[i].y);
        ctx.lineTo(b.x, b.y);
        const w = path.wheels[k / 2];
        if (w) {
            const end = w.from + w.side * w.wrap;
            ctx.arc(w.x, w.y, w.r, w.from, end, w.side < 0);
        }
    }
}

// Rope c (a pulley joint), with its ties
export function drawPulleyRope(c, meta) {
    const path = pulleyPath(c);
    if (!path) return;
    const slack = c.length - path.length;
    const sag = slack > 0.5 ? sagOf(path, slack) : null;
    ctx.save();
    // (taken hold of by the Pulley tool: faint, where it was, under the rope in the hand)
    const held = state.pulleyDrag;
    // (or over a wheel it is moving: its ropes are drawn as they would run then)
    if (held && held.moved && (held.edit === c || (held.wheel && held.wheel.to && !held.wheel.to.blocked && c.via.includes(held.wheel.body)))) ctx.globalAlpha = 0.28;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    tracePath(path, sag);
    const isWood = meta.ropeKind === WOOD;
    const isMetal = meta.ropeKind === METAL;
    ctx.strokeStyle = ROPE_EDGE;
    ctx.lineWidth = isMetal ? 3 : 4;
    ctx.stroke();
    const cord = meta.color || (meta.breakLoad ? BREAKABLE_ROPE : isWood ? WOOD_ROPE : isMetal ? METAL_ROPE : ROPE);
    ctx.strokeStyle = cord;
    ctx.lineWidth = isWood ? 2.6 : isMetal ? 1.6 : 2.2;
    ctx.stroke();
    if (isMetal) drawCable(c, cableHeatOf(c));
    if (isWood) {
        // (twisted: short dark strokes across the cord)
        ctx.setLineDash([1.6, 2.4]);
        ctx.lineCap = 'butt';
        ctx.strokeStyle = WOOD_TWIST;
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineCap = 'round';
        const fire = ropeFireOf(c, path.length);
        if (fire) drawCharred(path, fire);
    }
    // The ties: a knot on a body, a peg in the world
    const pts = path.points;
    for (const [p, body] of [[pts[0], c.bodyA], [pts[pts.length - 1], c.bodyB]]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, body ? 3 : 3.5, 0, TAU);
        ctx.fillStyle = body ? cord : '#64748b';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = ROPE_EDGE;
        ctx.stroke();
    }
    ctx.restore();
}

// ---- A cable: its shine, its glow, its current -----------------------------------------------------------------

// Over the cable's path (still the current path): a bright line along it, the glow of hot steel by its heat, and,
// while a current runs along it, pale dashes crawling the way render/workshop.js draws them on live bodies
function drawCable(c, heat) {
    ctx.strokeStyle = METAL_SHINE;
    ctx.lineWidth = 0.6;
    ctx.stroke();
    const glow = metalGlow(heat);
    if (glow) {
        ctx.strokeStyle = glow;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        if (!lowGraphics()) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = metalGlow(heat, 0.35);
            ctx.lineWidth = 6;
            ctx.stroke();
            ctx.restore();
        }
    }
    const amps = cableAmps(c);
    if (amps > LIVE_AMPS) {
        const share = Math.min(1, amps / FULL_AMPS);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.setLineDash([4, 9]);
        ctx.lineDashOffset = -performance.now() / 22;
        ctx.strokeStyle = `rgba(254,240,138,${(0.3 + 0.6 * share).toFixed(3)})`;
        ctx.lineWidth = 1.2 + share;
        ctx.stroke();
        ctx.restore();
    }
}

// ---- A burning wooden rope ------------------------------------------------------------------------------------

// The stretch of a drawn path from s0 to s1 px along it, into the current path (drawing only: the sag is left out)
function traceStretch(path, s0, s1) {
    const pts = path.points;
    let run = 0;
    let started = false;
    const go = (x, y) => {
        if (started) ctx.lineTo(x, y);
        else {
            ctx.moveTo(x, y);
            started = true;
        }
    };
    for (let k = 0; k + 1 < pts.length; k += 2) {
        const p = pts[k], q = pts[k + 1];
        const L = Math.hypot(q.x - p.x, q.y - p.y);
        if (s1 >= run && s0 <= run + L && L > 0) {
            const a = Math.max(0, (s0 - run) / L), b = Math.min(1, (s1 - run) / L);
            go(p.x + (q.x - p.x) * a, p.y + (q.y - p.y) * a);
            ctx.lineTo(p.x + (q.x - p.x) * b, p.y + (q.y - p.y) * b);
        }
        run += L;
        const w = path.wheels[k / 2];
        if (!w) continue;
        const arc = w.r * w.wrap;
        if (s1 >= run && s0 <= run + arc && arc > 0) {
            const a = Math.max(0, s0 - run) / w.r, b = Math.min(arc, s1 - run) / w.r;
            const from = w.from + w.side * a;
            go(w.x + Math.cos(from) * w.r, w.y + Math.sin(from) * w.r);
            ctx.arc(w.x, w.y, w.r, from, w.from + w.side * b, w.side < 0);
        }
        run += arc;
    }
    return started;
}

// Where rope c burns: charred black from where it caught out to its fronts, glowing as it goes
function drawCharred(path, fire) {
    const flicker = 0.75 + 0.25 * Math.sin(performance.now() / 90);
    ctx.beginPath();
    if (!traceStretch(path, fire.lo, fire.hi)) return;
    ctx.strokeStyle = CHAR;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = `rgba(249,115,22,${(0.55 * flicker * (1 - 0.5 * fire.burnt)).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // (where it caught, burning through: thinner, and glowing hotter)
    const half = 3 + 5 * fire.burnt;
    ctx.beginPath();
    if (traceStretch(path, fire.at - half, fire.at + half)) {
        ctx.strokeStyle = `rgba(253,224,71,${(0.5 + 0.4 * fire.burnt * flicker).toFixed(3)})`;
        ctx.lineWidth = 2.2 - 1.2 * fire.burnt;
        ctx.stroke();
    }
}

// Every burning wooden rope's burning stretch, for render/fire.js to draw flames over: each a stand-in for a burning
// body (bounds, and its outline as thin pieces in customMeta.rough, in world coordinates), a piece of wood burning as
// strongly as the rope does. Made each frame; drawing only.
const NO_FLAMES = [];
const ROPE_FLAME_WIDTH = 4; // px: how thick the burning stretch counts as
export function ropeFlames() {
    const list = pulleysInWorld();
    if (list.length === 0) return NO_FLAMES;
    let out = null;
    for (const c of list) {
        if (c.customMeta.ropeKind !== WOOD || !c.customMeta.ropeLit) continue;
        const path = pulleyPath(c);
        if (!path) continue;
        const fire = ropeFireOf(c, path.length);
        const pts = stretchPoints(path, fire.lo, fire.hi, 5);
        if (pts.length < 2) continue;
        const rough = [];
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const h = ROPE_FLAME_WIDTH / 2;
        for (let k = 0; k + 1 < pts.length; k++) {
            const p = pts[k], q = pts[k + 1];
            const L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
            const nx = (-(q.y - p.y) / L) * h, ny = ((q.x - p.x) / L) * h;
            rough.push([{ x: p.x + nx, y: p.y + ny }, { x: q.x + nx, y: q.y + ny }, { x: q.x - nx, y: q.y - ny }, { x: p.x - nx, y: p.y - ny }]);
            x0 = Math.min(x0, p.x - h, q.x - h);
            y0 = Math.min(y0, p.y - h, q.y - h);
            x1 = Math.max(x1, p.x + h, q.x + h);
            y1 = Math.max(y1, p.y + h, q.y + h);
        }
        const area = Math.max(1, (fire.hi - fire.lo) * ROPE_FLAME_WIDTH);
        const strength = 0.8;
        (out || (out = [])).push({
            bounds: { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } },
            position: { x: 0, y: 0 }, angle: 0, area, parts: [],
            customMeta: { material: 'wood', heat: 1, fireStrength: strength, fireSize: area * strength, burnTotal: 1, burnLeft: 1 - fire.burnt, rough }
        });
    }
    return out || NO_FLAMES;
}

// Points every `step` px along a drawn path from s0 to s1 (drawing only)
function stretchPoints(path, s0, s1, step) {
    const out = [];
    const n = Math.max(1, Math.ceil((s1 - s0) / step));
    for (let k = 0; k <= n; k++) out.push(pointOnPath(path, s0 + ((s1 - s0) * k) / n));
    return out;
}

function pointOnPath(path, s) {
    const pts = path.points;
    let run = 0;
    for (let k = 0; k + 1 < pts.length; k += 2) {
        const p = pts[k], q = pts[k + 1];
        const L = Math.hypot(q.x - p.x, q.y - p.y);
        if (s <= run + L || k + 2 >= pts.length) {
            const t = L > 0 ? Math.max(0, Math.min(1, (s - run) / L)) : 0;
            return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        }
        run += L;
        const w = path.wheels[k / 2];
        if (!w) continue;
        if (s <= run + w.r * w.wrap) {
            const ang = w.from + (w.side * (s - run)) / w.r;
            return { x: w.x + Math.cos(ang) * w.r, y: w.y + Math.sin(ang) * w.r };
        }
        run += w.r * w.wrap;
    }
    const last = pts[pts.length - 1];
    return { x: last.x, y: last.y };
}

// ---- A snapped rope's ends ------------------------------------------------------------------------------------
// Each half hangs from its tie, or from the last wheel it still runs over, and swings down from the way it ran when it
// snapped, fading. The tie rides on its body; the part from the tie over the wheels is the solver's own path, and when
// the tied body has pulled more of it over the last wheel than there was, the rope runs off that wheel. Drawing only:
// what it keeps (h.tail, a wheel run off) is in the drawing's own list (physics/pulley-joints.js snappedRopes).

function gravityDir() {
    const g = engine.gravity;
    const gl = Math.hypot(g.x, g.y);
    return gl > 1e-9 ? { x: g.x / gl, y: g.y / gl } : { x: 0, y: 1 };
}

const inWorld = b => !!b && !!b._b2 && !(b.customMeta && b.customMeta.consumed);

function tiePoint(h) {
    if (!h.body) return { x: h.lx, y: h.ly };
    const cs = Math.cos(h.body.angle), sn = Math.sin(h.body.angle);
    return { x: h.body.position.x + h.lx * cs - h.ly * sn, y: h.body.position.y + h.lx * sn + h.ly * cs };
}

// Half h of a snapped rope, e of the way through its swing (0 to 1), into the current path (not stroked)
function traceHalf(h, e, down) {
    if (h.body && !inWorld(h.body)) return false;
    const tie = tiePoint(h);
    // The wheels it still runs over: those still in the world, up to the first that is gone
    let n = 0;
    while (n < h.wheels.length && inWorld(h.wheels[n].body)) n++;
    if (n < h.wheels.length) h.wheels.length = n;
    // It swings from the way it ran to hanging down, the short way round (or h.turn's way, if it ran nearly straight up)
    const from = Math.atan2(h.dy, h.dx);
    let swing = Math.atan2(down.y, down.x) - from;
    while (swing > Math.PI) swing -= TAU;
    while (swing <= -Math.PI) swing += TAU;
    if (Math.abs(swing) > 2.6 && Math.sign(swing) !== h.turn) swing -= Math.sign(swing) * TAU;
    const dir = { x: Math.cos(from + swing * e), y: Math.sin(from + swing * e) };
    const bend = { x: Math.cos(from + swing * e * 0.6), y: Math.sin(from + swing * e * 0.6) };
    for (;;) {
        let pivot = tie, path = null, tail = h.length;
        if (h.wheels.length > 0) {
            const last = h.wheels[h.wheels.length - 1];
            pivot = { x: last.body.position.x + last.x, y: last.body.position.y + last.y };
            const reach = h.tail === undefined ? 0 : h.tail;
            const end = { x: pivot.x + dir.x * Math.max(4, reach), y: pivot.y + dir.y * Math.max(4, reach) };
            path = ropePath({
                a: { body: null, x: tie.x, y: tie.y }, b: { body: null, x: end.x, y: end.y },
                wheels: h.wheels.map(w => ({ body: w.body, side: w.side, on: null })), length: 0
            });
            if (!path) return false;
            const pts = path.points;
            const lastLen = Math.hypot(pts[pts.length - 1].x - pts[pts.length - 2].x, pts[pts.length - 1].y - pts[pts.length - 2].y);
            const draped = path.length - lastLen;
            if (draped >= h.length) {
                // The tied body has pulled all of it over the last wheel: it runs off that wheel
                h.wheels.pop();
                h.tail = undefined;
                continue;
            }
            tail = h.length - draped;
            if (h.tail === undefined) {
                h.tail = tail;
                continue; // (once more, now that the tail's length is known)
            }
            h.tail = tail;
            pivot = pts[pts.length - 2];
        }
        // The draped part: from the tie over the wheels, as the solver's path has it
        ctx.moveTo(tie.x, tie.y);
        if (path) {
            const pts = path.points;
            for (let k = 0; k + 1 < pts.length; k += 2) {
                if (k > 0) ctx.lineTo(pts[k].x, pts[k].y);
                if (k + 2 < pts.length) {
                    ctx.lineTo(pts[k + 1].x, pts[k + 1].y);
                    const w = path.wheels[k / 2];
                    if (w) ctx.arc(w.x, w.y, w.r, w.from, w.from + w.side * w.wrap, w.side < 0);
                }
            }
            ctx.moveTo(pivot.x, pivot.y);
        }
        // The loose tail, swinging down
        const L = Math.min(tail, 600);
        ctx.quadraticCurveTo(pivot.x + bend.x * L * 0.5, pivot.y + bend.y * L * 0.5, pivot.x + dir.x * L * 0.92, pivot.y + dir.y * L * 0.92);
        return true;
    }
}

// The ends of the ropes snapped lately (render/constraints.js, after the ropes)
export function drawSnappedRopes() {
    if (snappedRopes.length === 0) return;
    const now = performance.now();
    const down = gravityDir();
    let keep = 0;
    for (let i = 0; i < snappedRopes.length; i++) {
        const snap = snappedRopes[i];
        const age = now - snap.born;
        if (age >= SNAP_MS || age < 0) continue;
        snappedRopes[keep++] = snap;
        const k = Math.min(1, age / SWING_MS);
        const e = 1 - (1 - k) * (1 - k);
        const fade = 1 - (age / SNAP_MS) * (age / SNAP_MS);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalAlpha = fade;
        ctx.beginPath();
        const any = traceHalf(snap.a, e, down) | traceHalf(snap.b, e, down);
        if (any) {
            ctx.strokeStyle = ROPE_EDGE;
            ctx.lineWidth = 4;
            ctx.stroke();
            ctx.strokeStyle = snap.burnt ? CHAR : snap.color || ROPE;
            ctx.lineWidth = snap.melted ? 1.6 : 2.2;
            ctx.stroke();
            if (snap.burnt || snap.melted) {
                // (burnt or melted through: the ends glow as they fall, and go out)
                ctx.strokeStyle = snap.melted ? `rgba(253,186,116,${(0.7 * (1 - e)).toFixed(3)})` : `rgba(249,115,22,${(0.6 * (1 - e)).toFixed(3)})`;
                ctx.lineWidth = 1.2;
                ctx.stroke();
            }
        }
        ctx.restore();
    }
    snappedRopes.length = keep;
}

// ---- The Pulley tool's guides ------------------------------------------------------------------------------------
// What the tool would do, drawn over the world (tools/pulley.js works it out; drawing only, in the world's units
// but sized in screen pixels where a thing is a mark and not a part of the world).

const GUIDE = '125,211,252'; // (the guides' own colour: none of the ropes')

const cordOf = kind => kind.color || (kind.breakLoad ? BREAKABLE_ROPE : kind.ropeKind === WOOD ? WOOD_ROPE : kind.ropeKind === METAL ? METAL_ROPE : ROPE);

function guideRing(x, y, r, alpha, width, dash) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = `rgba(${GUIDE},${alpha.toFixed(3)})`;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
}

// A tie: a knot in the cord's colour on a body, a grey peg in the world; ringed (the rope in the hand's: dashed
// round a peg), and with a cross through it where it has gone to the body's middle
function guideTie(t, cord, k, ringed = true) {
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.body ? 3.2 : 3.6, 0, TAU);
    ctx.fillStyle = t.body ? cord : '#64748b';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = ROPE_EDGE;
    ctx.stroke();
    if (ringed) guideRing(t.x, t.y, 7 * k, 0.8, 1.4 * k, t.body ? null : [3 * k, 3 * k]);
    if (t.snapped) guideCross(t.x, t.y, 9 * k, 14 * k, k);
}

// Four ticks round (x, y), from `from` out to `to`: it has gone to the middle of the body under it
function guideCross(x, y, from, to, k) {
    ctx.beginPath();
    for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(x + ux * from, y + uy * from);
        ctx.lineTo(x + ux * to, y + uy * to);
    }
    ctx.strokeStyle = `rgba(${GUIDE},0.9)`;
    ctx.lineWidth = 1.4 * k;
    ctx.stroke();
}

function guideLabel(text, x, y, k) {
    ctx.font = `600 ${12 * k}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4 * k;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.strokeText(text, x + 16 * k, y - 16 * k);
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(text, x + 16 * k, y - 16 * k);
}

// The Pulley tool's rope while it is dragged (tools/pulley.js pulleyPreview): the rope letting go would make, taut
// over its wheels in its own colour, or, over no wheel yet, a dashed line from where it is tied, with what to do.
// Its wheels are ringed, with an arrow the way the rope runs round each; the wheels it could still go round are
// ringed faintly; each end shows what it ties to. k: world px a screen pixel.
// A wheel in the hand (tools/pulley.js wheelPreview): the wheel where it would go, as it would be there (a fixed
// one has its dashed ring), ringed; its ropes as they would run then; a dashed ring where it is now and a line
// from there; a cross where it has gone to a body's middle, and a word where it would ride or can't go
function drawWheelMove(m, k) {
    const { from, to } = m;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    guideRing(from.x, from.y, from.r + 3.5, 0.55, 1.4 * k, [4 * k, 5 * k]);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.setLineDash([3 * k, 6 * k]);
    ctx.strokeStyle = `rgba(${GUIDE},0.35)`;
    ctx.lineWidth = 1.2 * k;
    ctx.stroke();
    ctx.setLineDash([]);
    if (!to.blocked) {
        for (const r of m.ropes) {
            tracePath(r.path, null);
            ctx.strokeStyle = `rgba(${GUIDE},0.22)`;
            ctx.lineWidth = 9;
            ctx.stroke();
            ctx.strokeStyle = ROPE_EDGE;
            ctx.lineWidth = 4;
            ctx.stroke();
            ctx.strokeStyle = cordOf(r.kind);
            ctx.lineWidth = r.kind.ropeKind === METAL ? 1.6 : 2.2;
            ctx.stroke();
        }
    }
    ctx.globalAlpha = to.blocked ? 0.35 : 0.92;
    drawPulleyWheel(m.ghost);
    ctx.globalAlpha = 1;
    if (to.blocked) {
        ctx.beginPath();
        ctx.arc(to.x, to.y, to.r + 3.5, 0, TAU);
        ctx.strokeStyle = 'rgba(253,164,175,0.95)';
        ctx.lineWidth = 2 * k;
        ctx.stroke();
        guideLabel('A wheel is in the way', to.x + to.r * 0.7, to.y - to.r * 0.7, k);
    } else {
        guideRing(to.x, to.y, to.r + 3.5, 0.95, 2 * k);
        if (to.snapped) guideCross(to.x, to.y, to.r + 7 * k, to.r + 13 * k, k);
        if (!m.ghost.isStatic) guideLabel('Rides on this', to.x + to.r * 0.7, to.y - to.r * 0.7, k);
    }
    ctx.restore();
}

export function drawRopePreview(preview, k) {
    if (!preview) return;
    if (preview.wheelMove) {
        drawWheelMove(preview.wheelMove, k);
        return;
    }
    const cord = cordOf(preview.kind);
    const beat = 0.5 + 0.5 * Math.sin(performance.now() / 260);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const w of preview.loose) guideRing(w.x, w.y, w.r + 4, 0.22 + 0.2 * beat, 1.4, [4, 5]);
    if (preview.path) {
        tracePath(preview.path, null);
        ctx.strokeStyle = `rgba(${GUIDE},0.22)`;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = ROPE_EDGE;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = cord;
        ctx.lineWidth = preview.kind.ropeKind === METAL ? 1.6 : 2.2;
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.moveTo(preview.from.x, preview.from.y);
        ctx.lineTo(preview.to.x, preview.to.y);
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = 'rgba(231,217,176,0.7)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
    }
    for (const w of preview.wheels) guideRing(w.x, w.y, w.r + 3.5, 0.95, 2);
    if (preview.path) {
        // The way the rope runs round each wheel it touches: an arrow curved round it, outside its ring, over the
        // rope's turn (and no shorter than a readable arrow)
        ctx.beginPath();
        for (const w of preview.path.wheels) {
            const R = w.r + 9;
            const span = Math.max(w.wrap, 1.1);
            const tip = w.from + (w.side * (w.wrap + span)) / 2;
            const tail = tip - w.side * span;
            ctx.moveTo(w.x + Math.cos(tail) * R, w.y + Math.sin(tail) * R);
            ctx.arc(w.x, w.y, R, tail, tip, w.side < 0);
            const nx = Math.cos(tip), ny = Math.sin(tip);
            const tx = -ny * w.side, ty = nx * w.side;
            const x = w.x + nx * R, y = w.y + ny * R;
            ctx.moveTo(x - tx * 6 + nx * 4.5, y - ty * 6 + ny * 4.5);
            ctx.lineTo(x, y);
            ctx.lineTo(x - tx * 6 - nx * 4.5, y - ty * 6 - ny * 4.5);
        }
        ctx.strokeStyle = `rgba(${GUIDE},0.95)`;
        ctx.lineWidth = 1.8;
        ctx.stroke();
    }
    guideTie(preview.from, cord, k);
    guideTie(preview.to, cord, k);
    if (!preview.path) guideLabel(preview.edit ? 'Round a wheel (let go: as it was)' : 'Pull it round a wheel', preview.to.x, preview.to.y, k);
    ctx.restore();
}

// What the Pulley tool would do at the pointer, while nothing is dragged (tools/pulley.js pulleyHover): the ends
// of ropes a press can take hold of, ringed (the one under the pointer brightly, with what a drag does); a wheel
// under the pointer, ringed; otherwise the wheel a click would place and where a rope pressed here would be tied
export function drawPulleyHover(hover, k) {
    ctx.save();
    hover.ends.forEach((e, i) => {
        if (i === hover.hot) return;
        guideRing(e.x, e.y, 6 * k, 0.4, 1.3 * k);
    });
    if (hover.hot >= 0) {
        const e = hover.ends[hover.hot];
        guideRing(e.x, e.y, 8 * k, 1, 2 * k);
        guideLabel('Drag to tie it again', e.x, e.y, k);
    } else if (hover.wheel) {
        const w = hover.wheel;
        guideRing(w.x, w.y, w.r + 3.5, w.movable ? 1 : 0.6, w.movable ? 2 : 1.4);
        if (w.movable) guideLabel('Drag to move it', w.x + w.r * 0.7, w.y - w.r * 0.7, k);
    } else if (hover.tie) {
        const t = hover.tie;
        if (hover.place) guideRing(t.x, t.y, hover.place.r, 0.7, 1.5, [5, 6]);
        guideTie(t, ROPE, k, false);
    }
    ctx.restore();
}

// A pulley wheel (customMeta.pulleyWheel): a dark grooved rim, a grey face, spokes turned by the rope and a hub. A
// fixed one has a dashed ring round it, as the game's other fixed toys do.
export function drawPulleyWheel(b) {
    const r = b.circleRadius;
    const turn = b.angle + wheelTurn(b);
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    // The rim and its groove
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r - 1.6, 0, TAU);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    // The face
    const face = Math.max(3, r - 4);
    ctx.beginPath();
    ctx.arc(0, 0, face, 0, TAU);
    ctx.fillStyle = '#94a3b8';
    ctx.fill();
    // The spokes
    ctx.rotate(turn);
    const hub = Math.max(2.5, r * 0.28);
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, r * 0.12);
    ctx.strokeStyle = '#475569';
    ctx.beginPath();
    for (let k = 0; k < SPOKES; k++) {
        const a = (k * TAU) / SPOKES;
        ctx.moveTo(Math.cos(a) * hub, Math.sin(a) * hub);
        ctx.lineTo(Math.cos(a) * (face - 1), Math.sin(a) * (face - 1));
    }
    ctx.stroke();
    // The hub
    ctx.beginPath();
    ctx.arc(0, 0, hub, 0, TAU);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#475569';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, hub * 0.35), 0, TAU);
    ctx.fillStyle = '#334155';
    ctx.fill();
    if (b.isStatic) {
        ctx.strokeStyle = 'rgba(0,0,0,0.4)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, r + 1.5, 0, TAU);
        ctx.stroke();
    }
    ctx.restore();
}
