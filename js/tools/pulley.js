// The Pulley tool (docs/pulleys.md, section 5): a click places a wheel, a drag threads a rope over the wheels it
// crosses. input/pointer.js hands it the press, the moves and the release; physics/pulley-joints.js makes the
// wheel and the rope.
//
// - A click (the pointer never got CLICK_MOUSE px from the press; a finger CLICK_TOUCH screen px) places a wheel
//   where it let go: fixed on empty space or on something fixed, pinned to something loose (it rides on it).
//   A level may allow ropes only (toolSettings.pulleyWheels false): then a click places nothing.
// - A drag threads a rope. It is tied where the press was (to the body there, or to the world on empty space) and
//   where it let go, and runs over each wheel the drag crossed, in order, on the side of the wheel's middle the
//   drag passed (side +1: clockwise on the screen, over the top moving right). A drag that crossed no wheel makes
//   nothing and says why. With Breakable on (state.pulleyBreakable, a level's tool setting too) the rope snaps
//   when it pulls harder than state.pulleyLoad (customMeta.breakLoad: physics/pulley-joints.js). With Wood on
//   (state.pulleyWood, a level's tool setting too) it is a wooden rope, which burns (customMeta.ropeKind 'wood':
//   physics/rope-fire.js); with Metal on (state.pulleyMetal, the same) a cable, which carries a current
//   (customMeta.ropeKind 'metal': physics/rope-cable.js; Metal wins if both are set); otherwise plain, which nothing
//   harms.
//
// The level AI replays a player's actions on other devices (js/dev/levelai/), so what is made from a drag uses
// only + − × / and Math.sqrt: which wheels it crosses and on which side are worked out on the segments between
// the drag's points (so playing the path back with more points along the same lines finds the same wheels), and
// the rope's length is the solver's own (physics/pulleys.js). The action that made each wheel and rope is kept on
// its undo step (pulleyAction) for the recorder: a wheel is a click at its middle, a rope the path the drag kept.
import { Composite, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { view } from '../core/view.js';
import { BREAK_LOAD, BREAK_LOAD_MAX, BREAK_LOAD_MIN, WHEEL_R, isWheel, makePulley, makeWheel } from '../physics/pulley-joints.js';
import { ropePath } from '../physics/pulleys.js';
import { pointInBody } from '../physics/queries.js';
import { showToast } from '../ui/toast.js';

const CLICK_MOUSE = 8; // world px: a mouse that moved less than this from the press clicked
const CLICK_TOUCH = 12; // screen px, for a finger (it never stays quite still)
const KEEP = 2; // world px between the points a drag keeps (the level AI plays a path back every 3 px or less)
const REACH = 4; // world px past a wheel's rim a drag still counts as crossing it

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

// ---- The tool --------------------------------------------------------------------------------------------------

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

function tieAt(pt) {
    const body = tieBodyAt(pt);
    if (!body) return { body: null, x: pt.x, y: pt.y };
    const rec = body._b2;
    const dx = pt.x - body.position.x, dy = pt.y - body.position.y;
    return {
        body, x: pt.x, y: pt.y, bx: body.position.x, by: body.position.y, angle: body.angle, rec: !!rec,
        lx: rec ? dx * rec.c + dy * rec.s : 0, ly: rec ? -dx * rec.s + dy * rec.c : 0
    };
}

// The press: the drag starts here (e is the pointer event, for how still a finger must stay to tap)
export function pulleyPointerDown(pt, e) {
    const touch = e && e.pointerType === 'touch';
    state.pulleyDrag = {
        start: { x: pt.x, y: pt.y },
        tie: tieAt(pt),
        path: [{ x: pt.x, y: pt.y }],
        moved: false,
        click: touch ? CLICK_TOUCH / Math.max(1e-6, view.scale) : CLICK_MOUSE
    };
}

export function pulleyPointerMove(pt) {
    const d = state.pulleyDrag;
    if (!d) return;
    const sx = pt.x - d.start.x, sy = pt.y - d.start.y;
    if (sx * sx + sy * sy >= d.click * d.click) d.moved = true;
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
    if (!d.moved) return placeWheel(pt, add);
    const path = d.path;
    const end = path[path.length - 1];
    if (end.x !== pt.x || end.y !== pt.y) path.push({ x: pt.x, y: pt.y });
    return threadRope(d.tie, path, add);
}

// A wheel at pt: fixed, or riding on the loose thing there
function placeWheel(pt, add) {
    if (state.challenge && state.pulleyWheels === false) {
        showToast('This level has its own wheels: drag a rope across them');
        return [];
    }
    if (wheelAt(pt)) {
        showToast('There is a wheel here already: drag across it to thread a rope');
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

// A rope tied at the press and where the drag let go, over the wheels it crossed (Breakable, with its load, when the
// panel or the level says so: customMeta.breakLoad)
function threadRope(pressTie, path, add) {
    const wheels = crossedWheels(path);
    if (wheels.length === 0) {
        showToast('A rope has to cross a wheel: drag it across one or more wheels (a click places a wheel)');
        return [];
    }
    const end = path[path.length - 1];
    const rope = makePulley(tieNow(pressTie), wheels, tieNow(tieAt(end)));
    if (state.pulleyBreakable) rope.customMeta.breakLoad = clampLoad(state.pulleyLoad);
    if (state.pulleyMetal) rope.customMeta.ropeKind = 'metal';
    else if (state.pulleyWood) rope.customMeta.ropeKind = 'wood';
    const added = add([{ bodies: [], constraints: [rope] }]);
    if (added.length > 0) {
        const args = path.flatMap(p => [p.x, p.y]);
        args.push(end.x, end.y); // (played back, the last point then comes out exactly: levelai/actions.js)
        state.actionHistory[state.actionHistory.length - 1].pulleyAction = { tool: 'pulley', args };
    }
    return added;
}

// The rope as it would be made now, for drawing while the drag goes on: ropePath's { length, points, wheels }, or
// null before it crosses a wheel
export function pulleyPreview() {
    const d = state.pulleyDrag;
    if (!d || !d.moved) return null;
    const pt = state.pointerPos;
    const path = d.path;
    const last = path[path.length - 1];
    const full = pt && (pt.x !== last.x || pt.y !== last.y) ? [...path, pt] : path;
    const wheels = crossedWheels(full);
    const a = tieNow(d.tie);
    const b = full[full.length - 1];
    return {
        path: wheels.length > 0
            ? ropePath({ a: { body: null, x: a.x, y: a.y }, b: { body: null, x: b.x, y: b.y }, wheels: wheels.map(w => ({ body: w.body, side: w.side, on: null })), length: 0 })
            : null,
        from: a,
        to: b
    };
}
