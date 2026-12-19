// The Pulley tool (docs/pulleys.md, section 5): a click places a wheel, a drag pulls a rope round wheels, and a
// press on the end of a rope takes hold of it again. input/pointer.js hands it the press, the moves and the release;
// physics/pulley-joints.js makes the wheel and the rope.
//
// - A click (the pointer never got CLICK_MOUSE px from the press; a finger CLICK_TOUCH screen px) places a wheel
//   where it let go: fixed on empty space or on something fixed, pinned to something loose (it rides on it).
//   A level may allow ropes only (toolSettings.pulleyWheels false): then a click places nothing.
// - A drag pulls a rope out of the press: it is tied there (to the body there, or to the world on empty space) and
//   where it lets go. In the hand it is a string held taut (the rope in the hand, below): it catches a wheel it is
//   pulled against, on the side it meets it, wraps further the further round it is pulled, and comes off again when
//   it is pulled back the way it came. What shows while it is dragged is the rope that letting go would make. A
//   rope over no wheel makes nothing and says why. With Breakable on (state.pulleyBreakable, a level's tool
//   setting too) the rope snaps when it pulls harder than state.pulleyLoad (customMeta.breakLoad:
//   physics/pulley-joints.js). With Wood on (state.pulleyWood, a level's tool setting too) it is a wooden rope,
//   which burns (customMeta.ropeKind 'wood': physics/rope-fire.js); with Metal on (state.pulleyMetal, the same) a
//   cable, which carries a current (customMeta.ropeKind 'metal': physics/rope-cable.js; Metal wins if both are
//   set); otherwise plain, which nothing harms.
// - A press on the end of a rope (not a level's own; Shift starts a new rope there instead) takes that end in the
//   hand, the rope still over its wheels: it can be pulled round more wheels, off the ones it has, and tied
//   somewhere else. Letting go puts a new rope of the same kind in the old one's place, as one undo step
//   (scene/editing.js replaceRope), and in a level as the same piece.
// - An end let go near the middle of the body under it (SNAP screen px) ties to the middle, where a load hangs
//   straight; so does a wheel placed there.
// - A press on a wheel (not a level's own, and in a level only before Go; Shift starts a rope there instead) takes
//   the wheel: dragged, it goes where it is let go, as a wheel placed afresh there would be (fixed on empty space or
//   on something fixed, riding on something loose, its middle on the body's middle when near it), and its ropes
//   grow or shrink with their way round it, so nothing is hauled. One undo step (scene/editing.js moveWheel), and
//   no piece in a level.
//
// The level AI replays a player's actions on other devices (js/dev/levelai/), so what is made from a drag uses
// only + − × / and Math.sqrt: an action is a path, and which wheels it crosses and on which side are worked out
// on the segments between its points (crossedWheels: playing the path back with more points along the same lines
// finds the same wheels), and the rope's length is the solver's own (physics/pulleys.js). The hand is in no
// replay, so the rope in the hand may use any maths; but what it makes is read from a path too: the taut rope's
// own line (tautPoints), read by crossedWheels, and that path is the action kept on the undo step (pulleyAction)
// for the recorder. A wheel is a click at its middle. A path played back (playPointer: pointer id −1) is read as
// it is, with no rope in the hand and no snapping.
import { Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { WORLD, view } from '../core/view.js';
import {
    BREAK_LOAD, BREAK_LOAD_MAX, BREAK_LOAD_MIN, WHEEL_R, isWheel, makePulley, makeWheel, pulleyPath, pulleysInWorld
} from '../physics/pulley-joints.js';
import { ropePath } from '../physics/pulleys.js';
import { pointInBody } from '../physics/queries.js';
import { moveWheel, replaceRope } from '../scene/editing.js';
import { showToast } from '../ui/toast.js';

const CLICK_MOUSE = 8; // world px: a mouse that moved less than this from the press clicked
const CLICK_TOUCH = 12; // screen px, for a finger (it never stays quite still)
const KEEP = 2; // world px between the points a drag keeps (the level AI plays a path back every 3 px or less)
const REACH = 4; // world px past a wheel's rim a drag still counts as crossing it
const STEP = 2; // world px: the rope in the hand is pulled on in steps no longer than this
const ARC = 5; // world px between the points the taut rope's line keeps along a wheel's rim
const SNAP = 7; // screen px: an end this near the middle of the body under it ties to the middle
const GRAB = 11; // screen px: a press this near a rope's end takes hold of it

// ---- What is under a point -------------------------------------------------------------------------------

// The body a rope's end ties to at pt: the topmost there that isn't a wheel, a drop or the world's frame; null
// for empty space (a fixed tie)
export function tieBodyAt(pt) {
    const all = Composite.allBodies(world);
    for (let i = all.length - 1; i >= 0; i--) {
        const b = all[i];
        const m = b.customMeta || {};
        if (m.isArenaBound || m.pulleyWheel || m.isFluid) continue;
        if (pointInBody(b, pt)) return b;
    }
    return null;
}

// The wheel at pt, if one is there
function wheelAt(pt) {
    const all = Composite.allBodies(world);
    for (let i = all.length - 1; i >= 0; i--) {
        const b = all[i];
        if (!isWheel(b)) continue;
        const dx = pt.x - b.position.x, dy = pt.y - b.position.y;
        if (dx * dx + dy * dy <= b.circleRadius * b.circleRadius) return b;
    }
    return null;
}

const wheelsInWorld = () => Composite.allBodies(world).filter(isWheel);

// ---- Which wheels a drag crosses -----------------------------------------------------------------------------

// The squared distance from c to the segment p-q, how far along it the closest point is, and which side of the segment c lies on (+1: on the right of
// the way it runs on the screen, which is where a wheel's middle is when the drag passes over its top moving right)
function segmentTo(p, q, c, out) {
    const ex = q.x - p.x, ey = q.y - p.y;
    const len2 = ex * ex + ey * ey;
    let t = 0;
    if (len2 > 0) {
        t = ((c.x - p.x) * ex + (c.y - p.y) * ey) / len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
    }
    out.along = t < 1 ? t : 0.999999; // (how far along the segment it comes closest: orders wheels on one segment)
    const dx = c.x - (p.x + ex * t), dy = c.y - (p.y + ey * t);
    out.d2 = dx * dx + dy * dy;
    out.cross = ex * dy - ey * dx;
}

// The wheels the drag along path crosses, in order, each { body, side }. A crossing is a run of the path's segments
// that come within REACH of a wheel's rim; its side is where the wheel's middle lay from the segment that came
// closest. A run that starts at the press, or ends where the drag let go, on the wheel itself doesn't count: the
// drag began or ended there. The same wheel twice in a row (in, out and in again) is threaded once.
export function crossedWheels(path, wheels = wheelsInWorld()) {
    const found = [];
    if (path.length < 2) return found;
    const seg = { d2: 0, cross: 0, along: 0 };
    const last = path.length - 2; // the last segment's index
    for (const body of wheels) {
        const c = body.position;
        const r = body.circleRadius;
        const reach2 = (r + REACH) * (r + REACH);
        const r2 = r * r;
        const on = p => (p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y) <= r2;
        let run = null; // { from, best, cross }
        const close = to => {
            const fromPress = run.from === 0 && on(path[0]);
            const toEnd = to === last && on(path[path.length - 1]);
            if (!fromPress && !toEnd) found.push({ body, at: run.from + run.along, side: run.cross < 0 ? -1 : 1 });
            run = null;
        };
        for (let k = 0; k <= last; k++) {
            segmentTo(path[k], path[k + 1], c, seg);
            if (seg.d2 < reach2) {
                if (!run) run = { from: k, along: seg.along, best: seg.d2, cross: seg.cross };
                else if (seg.d2 < run.best) {
                    run.best = seg.d2;
                    run.cross = seg.cross;
                }
            } else if (run) close(k - 1);
        }
        if (run) close(last);
    }
    // In the order the drag reached them (a wheel's runs in order too, as found)
    found.sort((a, b) => a.at - b.at);
    const out = [];
    for (const f of found) {
        if (out.length > 0 && out[out.length - 1].body === f.body) continue;
        out.push({ body: f.body, side: f.side });
    }
    return out;
}

// ---- Ties -------------------------------------------------------------------------------------------------------

// Where a tie on body, pressed at pt when the body stood at pose, is now: the same point if the body hasn't moved
// (as before Go), otherwise carried with it
function tieNow(t) {
    const b = t.body;
    if (!b) return { body: null, x: t.x, y: t.y };
    if (b.position.x === t.bx && b.position.y === t.by && b.angle === t.angle) return { body: b, x: t.x, y: t.y };
    const rec = b._b2;
    if (!rec || !t.rec) return { body: b, x: t.x, y: t.y };
    return { body: b, x: b.position.x + t.lx * rec.c - t.ly * rec.s, y: b.position.y + t.lx * rec.s + t.ly * rec.c };
}

// A tie at pt on body (null: on the world)
function tieOn(body, pt) {
    if (!body) return { body: null, x: pt.x, y: pt.y };
    const rec = body._b2;
    const dx = pt.x - body.position.x, dy = pt.y - body.position.y;
    return {
        body, x: pt.x, y: pt.y, bx: body.position.x, by: body.position.y, angle: body.angle, rec: !!rec,
        lx: rec ? dx * rec.c + dy * rec.s : 0, ly: rec ? -dx * rec.s + dy * rec.c : 0
    };
}

const tieAt = pt => tieOn(tieBodyAt(pt), pt);

// Where an end (or a wheel) held at pt goes: the middle of the body under it when pt is within SNAP screen px of
// it and the middle is on that body (a bent stroke's may not be), otherwise pt. { x, y, body, snapped }
function snapTie(pt) {
    const body = tieBodyAt(pt);
    if (body) {
        const c = body.position;
        const dx = pt.x - c.x, dy = pt.y - c.y;
        const near = SNAP / Math.max(1e-6, view.scale);
        if (dx * dx + dy * dy <= near * near && tieBodyAt(c) === body) return { x: c.x, y: c.y, body, snapped: true };
    }
    return { x: pt.x, y: pt.y, body, snapped: false };
}

// ---- The rope in the hand --------------------------------------------------------------------------------------
// While a rope is dragged by hand it is a string held taut from its tie to the pointer: band, the wheels it runs
// over, each { body, side }. Pulled on to a point, it lets go of the wheels it has lifted off (the solver's own
// test: physics/pulleys.js leaves those out of a rope's shape) and catches the wheel its last strand has been
// pulled into, on the side it meets it. So a wheel is wrapped by going round it, the way it is gone round, and
// unwrapped by going back. A wheel the pointer is on is neither caught nor let go until the pointer leaves it.

const onWheel = (w, p) => {
    const dx = p.x - w.position.x, dy = p.y - w.position.y;
    return dx * dx + dy * dy <= w.circleRadius * w.circleRadius;
};

// The taut rope from a over wheels to q, as the solver shapes it (ropePath's { length, points, wheels })
function handPath(a, wheels, q) {
    return ropePath({
        a: { body: null, x: a.x, y: a.y }, b: { body: null, x: q.x, y: q.y },
        wheels: wheels.map(w => ({ body: w.body, side: w.side, on: null })), length: 0
    });
}

// The first wheel the strand from p to q runs into (not skip, the wheel it leaves, nor one an end is on):
// { body, side }, its side where its middle lies from the strand, as crossedWheels reads a side
function firstWheelOn(p, q, wheels, skip) {
    const ex = q.x - p.x, ey = q.y - p.y;
    const len2 = ex * ex + ey * ey;
    if (!(len2 > 1e-12)) return null;
    let best = null, first = Infinity;
    for (const body of wheels) {
        if (body === skip || onWheel(body, p) || onWheel(body, q)) continue;
        const c = body.position;
        const t = ((c.x - p.x) * ex + (c.y - p.y) * ey) / len2;
        if (t <= 0 || t >= 1) continue; // (closest at an end, and the ends are off it)
        const dx = c.x - (p.x + ex * t), dy = c.y - (p.y + ey * t);
        if (dx * dx + dy * dy >= body.circleRadius * body.circleRadius) continue;
        if (t < first) {
            first = t;
            best = { body, side: ex * dy - ey * dx < 0 ? -1 : 1 };
        }
    }
    return best;
}

// Pulls the rope in the hand on to q
function pullBand(d, q) {
    const all = wheelsInWorld();
    for (let guard = 0; guard < 24; guard++) {
        const band = d.band;
        const n = band.length;
        if (n > 0 && onWheel(band[n - 1].body, q)) return;
        const path = handPath(tieNow(d.tie), band, q);
        if (!path) {
            // (a wheel of it has left the world)
            d.band = band.filter(w => all.includes(w.body));
            if (d.band.length === n) return;
            continue;
        }
        if (path.wheels.length < n) {
            const touched = new Set(path.wheels.map(w => w.index));
            d.band = band.filter((w, i) => touched.has(i));
            continue;
        }
        const pts = path.points;
        const hit = firstWheelOn(pts[pts.length - 2], q, all, n > 0 ? band[n - 1].body : null);
        if (!hit) return;
        band.push(hit);
    }
}

// The pointer has moved to pt: the rope follows it there, a short step at a time (so a fast hand goes round a
// wheel as a slow one does)
function pullTo(d, pt) {
    const x0 = d.at.x, y0 = d.at.y;
    const dx = pt.x - x0, dy = pt.y - y0;
    const n = Math.min(800, Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / STEP)));
    for (let i = 1; i <= n; i++) pullBand(d, { x: x0 + (dx * i) / n, y: y0 + (dy * i) / n });
    d.at = { x: pt.x, y: pt.y };
}

// The wheels the rope in the hand runs over with its end at q: not the last one while the end is on it
function handWheels(d, q) {
    const n = d.band.length;
    return n > 0 && onWheel(d.band[n - 1].body, q) ? d.band.slice(0, n - 1) : d.band;
}

// The taut rope's own line from a over wheels to q, as points: its ties, where it meets and leaves each wheel,
// and points along each rim between (ARC px apart)
function tautPoints(a, wheels, q) {
    const path = wheels.length > 0 ? handPath(a, wheels, q) : null;
    if (!path) return [{ x: a.x, y: a.y }, { x: q.x, y: q.y }];
    const pts = path.points;
    const out = [];
    for (let k = 0; k + 1 < pts.length; k += 2) {
        out.push({ x: pts[k].x, y: pts[k].y }, { x: pts[k + 1].x, y: pts[k + 1].y });
        const w = path.wheels[k / 2];
        if (!w) continue;
        const n = Math.ceil((w.r * w.wrap) / ARC);
        for (let i = 1; i < n; i++) {
            const t = w.from + (w.side * w.wrap * i) / n;
            out.push({ x: w.x + Math.cos(t) * w.r, y: w.y + Math.sin(t) * w.r });
        }
    }
    return out;
}

// points as a drag keeps them: each KEEP px or more from the one kept before it, and the last one always. Played
// back (challenges/solutions.js: a point every 3 px along the same lines), a path kept like this comes out as the
// same line, so it makes the same rope.
function keptPath(points) {
    const out = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
        const last = out[out.length - 1];
        const dx = points[i].x - last.x, dy = points[i].y - last.y;
        if (dx * dx + dy * dy >= KEEP * KEEP) out.push(points[i]);
    }
    const end = points[points.length - 1];
    const last = out[out.length - 1];
    if (last.x !== end.x || last.y !== end.y) out.push(end);
    return out;
}

// The path the rope in the hand would be made from now, with its end at q: its own taut line, as a drag keeps it
const handLine = (d, q) => keptPath(tautPoints(tieNow(d.tie), handWheels(d, q), q));

// ---- The ends of the ropes there are ---------------------------------------------------------------------------

// The ends a press can take hold of: each rope's two (not a level's own ropes), { rope, end: 'a' | 'b', x, y }
function ropeEnds() {
    const out = [];
    const locked = state.challenge ? state.challenge.levelConstraints : null;
    for (const c of pulleysInWorld()) {
        if (locked && locked.includes(c)) continue;
        const path = pulleyPath(c);
        if (!path) continue;
        const pts = path.points;
        out.push({ rope: c, end: 'a', x: pts[0].x, y: pts[0].y }, { rope: c, end: 'b', x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
    }
    return out;
}

// Which of ends pt is on (the nearest within GRAB screen px), or -1
function endAt(pt, ends) {
    const reach = GRAB / Math.max(1e-6, view.scale);
    let best = -1, least = reach * reach;
    for (let i = 0; i < ends.length; i++) {
        const dx = pt.x - ends[i].x, dy = pt.y - ends[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= least) {
            least = d2;
            best = i;
        }
    }
    return best;
}

const clickOf = e => (e && e.pointerType === 'touch' ? CLICK_TOUCH / Math.max(1e-6, view.scale) : CLICK_MOUSE);

// ---- The tool --------------------------------------------------------------------------------------------------

// A press on the end of a rope: that end is in the hand, the rope still over its wheels, tied at its other end.
// Or, on a wheel that can be moved: the wheel is in the hand (Moving a wheel, below). True if it took one (then
// the press makes no new piece: input/pointer.js asks before a level counts one).
export function pulleyGrab(pt, e) {
    if (e && (e.pointerId === -1 || e.shiftKey)) return false; // (a path played back; Shift: a new rope from here)
    if (state.shiftHeld) return false;
    const ends = ropeEnds();
    const i = endAt(pt, ends);
    if (i < 0) {
        // Not an end: a wheel that can be moved
        const wheel = movableWheelAt(pt);
        if (!wheel) return false;
        state.pulleyDrag = {
            start: { x: pt.x, y: pt.y }, tie: null, path: [], moved: false, click: clickOf(e), played: false,
            band: [], at: { x: pt.x, y: pt.y }, edit: null,
            wheel: { body: wheel, dx: pt.x - wheel.position.x, dy: pt.y - wheel.position.y, to: null }
        };
        return true;
    }
    const { rope, end } = ends[i];
    const other = ends[end === 'a' ? i + 1 : i - 1];
    // Its wheels in order from the end that stays (read the other way along, a wheel is on the rope's other side)
    const band = rope.via.map((body, k) => ({ body, side: rope.sides[k] < 0 ? -1 : 1 }));
    if (end === 'a') {
        band.reverse();
        band.forEach(w => { w.side = -w.side; });
    }
    state.pulleyDrag = {
        start: { x: pt.x, y: pt.y },
        tie: tieOn((end === 'a' ? rope.bodyB : rope.bodyA) || null, other),
        path: [], moved: false, click: clickOf(e), played: false,
        band, at: { x: ends[i].x, y: ends[i].y }, edit: rope
    };
    return true;
}

// The press: the drag starts here (e is the pointer event: how still a finger must stay to tap, and whether the
// press is played back)
export function pulleyPointerDown(pt, e) {
    const played = !!e && e.pointerId === -1;
    const press = played ? pt : snapTie(pt);
    state.pulleyDrag = {
        start: { x: pt.x, y: pt.y },
        tie: tieAt(press),
        path: [{ x: pt.x, y: pt.y }], // (a path played back: the points it is read from)
        moved: false, click: clickOf(e), played,
        band: [], at: { x: press.x, y: press.y }, edit: null
    };
}

export function pulleyPointerMove(pt) {
    const d = state.pulleyDrag;
    if (!d) return;
    const sx = pt.x - d.start.x, sy = pt.y - d.start.y;
    if (sx * sx + sy * sy >= d.click * d.click) d.moved = true;
    if (d.wheel) {
        if (d.moved) d.wheel.to = wheelSpot(d.wheel, pt);
        return;
    }
    if (!d.played) {
        if (d.moved) pullTo(d, snapTie(pt));
        return;
    }
    const last = d.path[d.path.length - 1];
    const dx = pt.x - last.x, dy = pt.y - last.y;
    if (dx * dx + dy * dy >= KEEP * KEEP) d.path.push({ x: pt.x, y: pt.y });
}

// The release. add: pointer.js's addDrawn (one undo step, refused where nothing could push it out). Returns what
// was added, or [].
export function pulleyPointerUp(pt, add) {
    const d = state.pulleyDrag;
    state.pulleyDrag = null;
    if (!d) return [];
    if (d.played) {
        if (!d.moved) return placeWheel(pt, add);
        const path = d.path;
        const end = path[path.length - 1];
        if (end.x !== pt.x || end.y !== pt.y) path.push({ x: pt.x, y: pt.y });
        return threadRope(tieNow(d.tie), path, tieNow(tieAt(pt)), add, null);
    }
    if (d.wheel) return dropWheel(d, pt);
    if (!d.moved) return d.edit ? [] : placeWheel(snapTie(pt), add);
    const q = snapTie(pt);
    pullTo(d, q);
    return threadRope(tieNow(d.tie), handLine(d, q), tieNow(tieOn(q.body, q)), add, d);
}

// A wheel at pt: fixed, or riding on the loose thing there
function placeWheel(pt, add) {
    if (state.challenge && state.pulleyWheels === false) {
        showToast('This level has its own wheels: pull a rope round them');
        return [];
    }
    if (wheelAt(pt)) {
        showToast('There is a wheel here already: drag a rope round it');
        return [];
    }
    const on = tieBodyAt(pt);
    const { wheel, pin } = makeWheel(pt.x, pt.y, state.pulleyWheelR || WHEEL_R, on);
    const added = add([{ bodies: [wheel], constraints: pin ? [pin] : [] }]);
    if (added.length > 0) state.actionHistory[state.actionHistory.length - 1].pulleyAction = { tool: 'pulley', args: [pt.x, pt.y] };
    return added;
}

// A Breakable rope's load as the panel or the level sets it, within its limits
const clampLoad = v => (typeof v === 'number' && Number.isFinite(v) ? Math.min(BREAK_LOAD_MAX, Math.max(BREAK_LOAD_MIN, v)) : BREAK_LOAD);

// A rope's kind as the panel or the level sets it: { ropeKind, breakLoad }, each left out when it has none
function kindNow() {
    const kind = {};
    if (state.pulleyBreakable) kind.breakLoad = clampLoad(state.pulleyLoad);
    if (state.pulleyMetal) kind.ropeKind = 'metal';
    else if (state.pulleyWood) kind.ropeKind = 'wood';
    return kind;
}

// The kind rope c is
function kindOf(c) {
    const m = c.customMeta || {};
    const kind = {};
    if (m.breakLoad) kind.breakLoad = m.breakLoad;
    if (m.ropeKind) kind.ropeKind = m.ropeKind;
    if (m.color) kind.color = m.color;
    return kind;
}

// A rope tied at a and b over the wheels path crosses (Breakable, with its load, when the panel or the level says
// so: customMeta.breakLoad). hand: the drag it was pulled by, for a rope made by hand (null: a path played back);
// a rope taken hold of (hand.edit) is replaced by it and gives it its kind.
function threadRope(a, path, b, add, hand) {
    const wheels = crossedWheels(path);
    const end = path[path.length - 1];
    const old = hand ? hand.edit : null;
    if (old && !pulleysInWorld().includes(old)) return []; // (undone, erased or burnt through while it was held)
    if (wheels.length === 0) {
        if (old) showToast('A rope has to run round a wheel: it is left as it was');
        else {
            // (by hand, let go where it was pressed: taken back, so nothing to say)
            const dx = end.x - path[0].x, dy = end.y - path[0].y;
            if (!hand || dx * dx + dy * dy >= hand.click * hand.click) {
                showToast('A rope has to run round a wheel: pull it round one or more (a click places a wheel)');
            }
        }
        return [];
    }
    // (played back, a path that stays within a click of its press is a click: such a rope is not made by hand)
    if (hand && !path.some(p => (p.x - path[0].x) * (p.x - path[0].x) + (p.y - path[0].y) * (p.y - path[0].y) >= CLICK_MOUSE * CLICK_MOUSE)) return [];
    const rope = makePulley(a, wheels, b);
    Object.assign(rope.customMeta, old ? kindOf(old) : kindNow());
    const args = path.flatMap(p => [p.x, p.y]);
    args.push(end.x, end.y); // (played back, the last point then comes out exactly: levelai/actions.js)
    const pulleyAction = { tool: 'pulley', args };
    if (old) {
        replaceRope(old, rope, pulleyAction);
        return [{ bodies: [], constraints: [rope] }];
    }
    const added = add([{ bodies: [], constraints: [rope] }]);
    if (added.length > 0) state.actionHistory[state.actionHistory.length - 1].pulleyAction = pulleyAction;
    return added;
}

// ---- Moving a wheel --------------------------------------------------------------------------------------------

// The wheel at pt that a press can take: in a level not one of the level's own, and only before Go (gravity is
// off until then): after it a wheel that could be moved at no cost would be a bat to play the ball with
function movableWheelAt(pt) {
    if (state.challenge && state.gravityEnabled) return null;
    const w = wheelAt(pt);
    if (!w || (state.challenge && w.customMeta.levelLocked)) return null;
    return w;
}

// Where the wheel in the hand would go with the pointer at pt: its middle kept in the world and on the middle of
// the body under it when near (snapTie), { x, y, body, snapped, blocked: another wheel's middle is in the way }
function wheelSpot(held, pt) {
    const x = Math.max(0, Math.min(WORLD.w, pt.x - held.dx)), y = Math.max(0, Math.min(WORLD.h, pt.y - held.dy));
    const spot = snapTie({ x, y });
    const r = held.body.circleRadius;
    spot.blocked = wheelsInWorld().some(w => {
        if (w === held.body) return false;
        const dx = spot.x - w.position.x, dy = spot.y - w.position.y;
        const reach = Math.max(r, w.circleRadius);
        return dx * dx + dy * dy < reach * reach;
    });
    return spot;
}

// The path a rope there is would be drawn by hand along now: its own taut line, as a drag keeps it. Null where
// playing that back would make another rope: it has let a wheel go, or now runs through a wheel it isn't round.
function ropeAction(c) {
    const now = pulleyPath(c);
    if (!now) return null;
    const pts = now.points;
    const wheels = c.via.map((body, k) => ({ body, side: c.sides[k] < 0 ? -1 : 1 }));
    const path = keptPath(tautPoints(pts[0], wheels, pts[pts.length - 1]));
    const crossed = crossedWheels(path);
    if (crossed.length !== wheels.length || crossed.some((w, k) => w.body !== wheels[k].body || w.side !== wheels[k].side)) return null;
    const end = path[path.length - 1];
    const args = path.flatMap(p => [p.x, p.y]);
    args.push(end.x, end.y);
    return { tool: 'pulley', args };
}

// The wheel in the hand let go. A click (it never moved) says what a drag would do.
function dropWheel(d, pt) {
    const wheel = d.wheel.body;
    if (!d.moved) {
        showToast('Drag the wheel to move it, or pull a rope round it from beside it');
        return [];
    }
    if (movableWheelAt(wheel.position) !== wheel) return []; // (undone or erased while it was held, or Go pressed)
    const spot = wheelSpot(d.wheel, pt);
    if (spot.blocked) {
        showToast('There is a wheel here already: it is left where it was');
        return [];
    }
    if (spot.x === wheel.position.x && spot.y === wheel.position.y) return [];
    const step = moveWheel(wheel, spot.x, spot.y, spot.body);
    // How the wheel and the ropes over it would be made now, for the recorder (dev/levelai/actions.js): a click
    // at the wheel's middle, and each rope's own taut line (action null: one that can't be played back)
    const actions = [{ of: wheel, action: { tool: 'pulley', args: [wheel.position.x, wheel.position.y] } }];
    for (const rope of step.wheelMove.ropes) actions.push({ of: rope, action: ropeAction(rope) });
    step.wheelMove.actions = actions;
    return [];
}

// ---- What drawing shows (render/pulleys.js) --------------------------------------------------------------------

const ring = w => ({ x: w.position.x, y: w.position.y, r: w.circleRadius });

// The rope as letting go would make it now, while it is dragged by hand: { path: ropePath's { length, points,
// wheels } (null: over no wheel yet), from, to: its ties ({ x, y, body, snapped }), wheels: the wheels it would
// run over, loose: the other wheels there are, kind: { ropeKind, breakLoad }, edit: a rope taken hold of }; null
// before the drag has moved
export function pulleyPreview() {
    const d = state.pulleyDrag;
    if (!d || !d.moved || d.played) return null;
    if (d.wheel) return wheelPreview(d.wheel);
    const q = d.at;
    const a = tieNow(d.tie);
    const wheels = crossedWheels(handLine(d, q));
    const all = wheelsInWorld();
    const body = tieBodyAt(q);
    return {
        path: wheels.length > 0 ? handPath(a, wheels, q) : null,
        from: a,
        to: { x: q.x, y: q.y, body, snapped: !!body && q.x === body.position.x && q.y === body.position.y },
        wheels: wheels.map(w => ring(w.body)),
        loose: all.filter(w => !wheels.some(x => x.body === w)).map(ring),
        kind: d.edit ? kindOf(d.edit) : kindNow(),
        edit: d.edit
    };
}

// The wheel in the hand, for drawing: { wheelMove: { from: where it is, to: where it would go ({ x, y, r, body,
// snapped, blocked }), ghost: a wheel there for render/pulleys.js to draw (riding or fixed as it would be),
// ropes: [{ path, kind }] its ropes as they would run then } }; null until it has moved
function wheelPreview(held) {
    const wheel = held.body;
    const to = held.to;
    if (!to) return null;
    const ghost = {
        position: { x: to.x, y: to.y }, circleRadius: wheel.circleRadius, angle: wheel.angle,
        isStatic: !(to.body && !to.body.isStatic), customMeta: wheel.customMeta, _b2: true
    };
    const ropes = [];
    for (const c of pulleysInWorld()) {
        if (!c.via.includes(wheel)) continue;
        const now = pulleyPath(c);
        if (!now) continue;
        const pts = now.points;
        const path = handPath(pts[0], c.via.map((body, k) => ({ body: body === wheel ? ghost : body, side: c.sides[k] })), pts[pts.length - 1]);
        if (path) ropes.push({ path, kind: kindOf(c) });
    }
    return { wheelMove: { from: ring(wheel), to: { ...to, r: wheel.circleRadius }, ghost, ropes } };
}

// What the tool would do at the pointer, while nothing is dragged: { ends: [{ x, y }] the ends a press can take,
// hot: the one the pointer is on (-1: none), wheel: the wheel under the pointer (movable: a drag would move it), tie: where a rope pressed here
// would be tied ({ x, y, body, snapped }), place: the wheel a click here would place ({ x, y, r }) }. pointer:
// whether the pointer is over the world.
export function pulleyHover(pointer) {
    const ends = ropeEnds();
    const out = { ends, hot: -1, wheel: null, tie: null, place: null };
    const pt = state.pointerPos;
    if (!pointer || !pt) return out;
    if (!state.shiftHeld) out.hot = endAt(pt, ends);
    if (out.hot >= 0) return out;
    const w = wheelAt(pt);
    if (w) {
        out.wheel = ring(w);
        out.wheel.movable = !state.shiftHeld && movableWheelAt(pt) === w;
        return out;
    }
    out.tie = snapTie(pt);
    if (!(state.challenge && state.pulleyWheels === false)) out.place = { x: out.tie.x, y: out.tie.y, r: state.pulleyWheelR || WHEEL_R };
    return out;
}
