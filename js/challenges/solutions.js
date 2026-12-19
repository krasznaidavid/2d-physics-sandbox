// A campaign level's saved solution, for the player to look at: levels/solutions/<id>.json, found by the level AI
// (js/dev/levelai/, docs/level-ai.md). The lightbulb in the level bar puts its pieces in, through the player's
// own tools; solving the level that way earns no stars and saves nothing (challengeSolved).
// An action is { tool, args } in world coordinates, played through the pointer handlers (playPointer), so it
// costs a piece and obeys the level's tools and settings. The tools, by the shape of their arguments:
//   two ends   wall, note, joint, laser      [x1, y1, x2, y2]  a press at one end, let go at the other (the laser
//                                                               fires on release: a shot before Go)
//   a box      shape                          [cx, cy, w, h]    the level's shape, w x h around its middle (a
//                                                               circle: pressed at its middle, let go one radius away)
//   a path     freehand, fluid, spray, chain, [x0, y0, x1, y1, ...] dragged through these points, straight
//              jelly                                            between them (a jelly shorter than 26 px is a block)
//   a point    blackhole, magnet, bomb,       [x, y]            a click (a bomb also turns gravity on: Go)
//              bumper
//   a fan      fan, dispenser, springpad      [x, y, angle]     pressed at x, y, dragged the way it blows (pours, throws)
//   two clicks portal                         [ax, ay, bx, by]  the orange portal, then the blue one
//   pulley     a click or a path              [x, y]            a wheel there (one point: a click)
//                                             [x0, y0, ...]     a rope: pressed at the first point, dragged through the
//                                                               rest, let go at the last (tools/pulley.js)
import { state } from '../core/state.js';
import { CENTRE_DRAWN } from '../physics/factories.js';
import { playPointer } from '../input/pointer.js';
import { showToast } from '../ui/toast.js';
import { restartChallenge } from './challenge.js';

export const FAMILY = {
    wall: 'ends', note: 'ends', joint: 'ends', laser: 'ends', conveyor: 'ends',
    shape: 'box',
    freehand: 'path', fluid: 'path', spray: 'path', chain: 'path', jelly: 'path',
    blackhole: 'point', magnet: 'point', bomb: 'point', battery: 'point', lamp: 'point', zap: 'point',
    fan: 'fan', dispenser: 'fan', springpad: 'fan',
    bumper: 'point',
    portal: 'clicks',
    pulley: 'path' // (one point is a click: a wheel)
};

const PATH_SPACING = 3; // px between the pointer positions of a drag (ink keeps one every 5 px, rope every 14)

function densify(pts) {
    const path = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], q = pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / PATH_SPACING));
        for (let k = 1; k <= n; k++) path.push({ x: p.x + (q.x - p.x) * k / n, y: p.y + (q.y - p.y) * k / n });
    }
    return path;
}

// The pointer's strokes for an action, each a press, moves and release (two clicks for portals)
export function strokesOf(action) {
    const a = action.args;
    const family = FAMILY[action.tool];
    if (family === 'ends') return [[{ x: a[0], y: a[1] }, { x: a[2], y: a[3] }]];
    const reach = family === 'box' && CENTRE_DRAWN[state.singleShapeType];
    if (reach) {
        // Drawn from its centre: let go where its corners (a circle's edge) reach, for its size
        const size = state.singleShapeType === 'circle' ? Math.min(a[2], a[3]) : Math.max(a[2], a[3]);
        return [[{ x: a[0], y: a[1] }, { x: a[0] + size * reach, y: a[1] }]];
    }
    if (family === 'box') return [[{ x: a[0] - a[2] / 2, y: a[1] - a[3] / 2 }, { x: a[0] + a[2] / 2, y: a[1] + a[3] / 2 }]];
    if (family === 'path') {
        const pts = [];
        for (let i = 0; i + 1 < a.length; i += 2) pts.push({ x: a[i], y: a[i + 1] });
        return [densify(pts)];
    }
    if (family === 'point') return [[{ x: a[0], y: a[1] }]];
    if (family === 'fan') return [[{ x: a[0], y: a[1] }, { x: a[0] + Math.cos(a[2]) * 30, y: a[1] + Math.sin(a[2]) * 30 }]];
    if (family === 'clicks') return [[{ x: a[0], y: a[1] }], [{ x: a[2], y: a[3] }]];
    throw new Error(`No way to play the ${action.tool} tool`);
}

// Play one action in the level open now (before Go). Returns whether it made a piece.
export function playAction(action) {
    const c = state.challenge;
    const count = () => (c ? c.used : 0) + (state.portals ? state.portals.length : 0);
    const before = count();
    const tool = state.activeTool;
    state.activeTool = action.tool;
    state.portalPending = null;
    try {
        for (const stroke of strokesOf(action)) playPointer(stroke);
    } finally {
        state.activeTool = tool;
        state.portalPending = null; // an orange portal left without its blue one makes nothing
    }
    return count() > before;
}

// The saved solution for a campaign level, or null (fetched once per level; the path stays relative, so the
// game runs from any folder)
const cache = new Map();
export function solutionFor(id) {
    if (!cache.has(id)) {
        cache.set(id, fetch(`levels/solutions/${id}.json`)
            .then(res => (res.ok ? res.json() : null))
            .catch(() => null));
    }
    return cache.get(id);
}

// The campaign level open now, by id (shared and own levels have no saved solutions)
function openLevelId() {
    const c = state.challenge;
    return c && !c.custom && c.index !== null && c.level ? c.level.id : null;
}

// Start the level over with the solution's pieces in, before Go
export async function showSolution() {
    const id = openLevelId();
    const sol = id && await solutionFor(id);
    if (!sol || openLevelId() !== id) return false;
    restartChallenge();
    const c = state.challenge;
    sol.actions.forEach(playAction);
    c.usedSolution = true;
    showToast(sol.actions.length === 0
        ? '💡 This one needs no pieces: just press Go. No stars when solved this way'
        : '💡 The solution’s pieces are in: press Go. No stars when solved this way');
    return true;
}

// The lightbulb shows only in levels that have a saved solution
export function initSolutionButton() {
    const btn = document.getElementById('levelSolutionBtn');
    if (!btn) return;
    btn.style.display = 'none';
    btn.addEventListener('click', () => { showSolution(); });
    window.addEventListener('gravity-sketch:level-reset', async () => {
        const id = openLevelId();
        btn.style.display = 'none';
        if (id && await solutionFor(id) && openLevelId() === id) btn.style.display = '';
    });
}
