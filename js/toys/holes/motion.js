// Holes on the move: thrown and drifting, pulling each other and merging; on a rail; fixed to a body.
// (holes/core.js says what a hole is, which hooks a feature has and how to keep things on a hole.)
//
// Drifting (the trait `drifts`). The hole keeps a speed (vx, vy: core.js moves it by them each step). It
// gets one when the grab tool throws it, every other hole pulls at it (a white hole pushes it away), drag
// wears the speed off, and the edges of the world turn it back. Two black holes whose cores meet become
// one; a black hole and a white hole put each other out. One of the two has to drift for that: holes
// without the trait leave each other alone, as they always have.
//
// A rail (railX, railY: its far end, from where the hole was placed). The hole patrols it there and back
// while gravity is on. Only the hole's place on the rail is kept (railAt), not where the rail is: the rail
// is wherever the hole is, so whatever moves the hole moves its rail too.
//
// Fixed to a body (anchorBody, anchorX, anchorY: core.js makes the hole follow the body). The Joint tool
// fixes one (tools/joints.js), the grab tool pulls it off again.
import { playBoom, playToneNote } from '../../audio/audio.js';
import { ctx } from '../../core/canvas.js';
import { Body, Composite, world } from '../../core/engine.js';
import { lowGraphics } from '../../core/settings.js';
import { state } from '../../core/state.js';
import { WORLD } from '../../core/view.js';
import { wakeBody } from '../../physics/body-utils.js';
import { showToast } from '../../ui/toast.js';
import { TAU, burstSparks } from '../common.js';
import { TRAIT_NAMES, markWellStart, removeWell } from './core.js';
import { discOf, horizonOf, powerOf, reachOf } from './size.js';
import { bodiesAndDrops } from '../../physics/drops/index.js';

// ---- Drifting ----
const THROW_MAX = 12; // px a step: the fastest the hand can throw a hole
const THROW_MIN = 2; // px a step: let go slower than this, the hole is put down, not thrown
const DRIFT_MAX = 16; // px a step: the fastest a hole ever drifts, however hard it is pulled
const GLIDE_KEEP = 0.994; // a step: what drag leaves of its speed while it glides alone (half is gone in 2 seconds)
const GLIDE_SLIDE = 0.01; // px a step²: what it loses on top of that, so it comes to a stop
const DRIFT_KEEP = 0.998; // a step: what drag leaves while other holes pull at it: little, so it can circle one
const HOLE_PULL = 0.1; // px a step²: the pull on a hole 100 px from one of strength 1 (a little less than world
// gravity, a fifth of what a body feels there). It falls off with distance as for bodies, but a black
// hole's has no end: two holes find each other from anywhere in the world.
const HOLE_NEAR = 25; // px: closer than this the pull stops growing, as it does for bodies
const SPIRAL_DRAG = 0.012; // a step: the extra drag right beside a black hole, fading out to the edge of its disc
const EDGE_BOUNCE = 0.5; // what a hole keeps of its speed when it bounces off the edge of the world
const EDGE_RETURN = 8; // px a step: how fast a hole left outside the world comes back in

// ---- Merging ----
const MERGE_POWER = 1.5; // strengths add up like this power: 1 + 1 makes about 1.6, 2 + 1 about 2.4
const MIN_STRENGTH = 0.2; // a hole's own strength stays within what a save allows:
const MAX_STRENGTH = 3; // what a merger adds beyond the most is kept in boost
const WAVE_REACH = 260; // px: how far the shove of a merger reaches...
const WAVE_REACH_MORE = 60; // ...plus this much for each 1x of the merged hole's strength
const WAVE_SHOVE = 11; // px a step: how fast something light right beside it is sent outwards, at strength 1
// (the merged hole pulls it back hard at once, so anything less is not seen)
const WAVE_SECONDS = 0.55; // how long the ring of a merger takes to run out and fade
const FLASH_REACH = 150; // px: how wide the flash of a black and a white hole meeting gets
const FLASH_SECONDS = 0.35; // how long the flash lasts
const MAX_RIPPLES = 8; // rings and flashes drawn at once

// ---- Rails ----
const RAIL_MIN = 30; // px: a shorter drag from a new hole leaves it where it is
const RAIL_SPEED = 1.5; // px a step along the rail (a hole can have its own: railSpeed)
const RAIL_EASE = 40; // px at each end over which it slows to a stop and speeds up again
const RAIL_MARGIN = 10; // px: a rail ends at least this far inside the world

// ---- Fixed to a body ----
const HOLE_GRAB = 14; // px beyond the core that still count as on the hole (as for the grab tool)
const PULL_OFF = 14; // px: dragged this far from its place on the body, a fixed hole comes off

let placing = null; // { well, x, y }: the hole the tool has just placed and where the pointer is dragging on to
const ripples = []; // { x, y, reach, flash, born }: the rings of mergers and the flashes, fading
// hole -> the body the player last fixed it to (as { body, x, y }), or null once they pulled it off. Rewind
// and Reset Pose put a hole back as it was; what the player did to it by hand stays done.
const chosen = new WeakMap();

const hasRail = well => !!(well.railX || well.railY);
const isShot = well => well.life > 0; // a shot from the hole gun: it neither pulls holes nor is pulled
// Does the hole go its own way: not carried by a body, a rail or the hand
const isFree = well => !well.anchorBody && !well.held && !hasRail(well);
const rgbOf = well => (well.mode === 'push' ? '165,243,252' : '196,181,253');

function isInWorld(body) {
    return !(body.customMeta && body.customMeta.consumed) && bodiesAndDrops().indexOf(body) >= 0;
}

// ---- Drifting ---------------------------------------------------------------------------------------

// The player let go of a hole they were dragging with the grab tool. velocity: how fast the pointer was
// moving it, px a step (input/pointer.js)
export function holeDropped(well, velocity) {
    if (!well.drifts || !isFree(well) || isShot(well)) return;
    let vx = velocity.x || 0;
    let vy = velocity.y || 0;
    const speed = Math.hypot(vx, vy);
    if (speed < THROW_MIN) {
        vx = 0;
        vy = 0;
    } else if (speed > THROW_MAX) {
        vx *= THROW_MAX / speed;
        vy *= THROW_MAX / speed;
    }
    well.vx = vx;
    well.vy = vy;
}

// One step of a drifting hole: the other holes pull at it, drag slows it, the world's edges turn it back
function driftStep(well, wells) {
    if (well.held) {
        // In the hand it has no speed of its own: it gets one when it is thrown
        well.vx = 0;
        well.vy = 0;
        return;
    }
    let vx = well.vx || 0;
    let vy = well.vy || 0;
    let pulled = false;
    for (let j = 0; j < wells.length; j++) {
        const other = wells[j];
        if (other === well || isShot(other)) continue;
        const dx = other.x - well.x;
        const dy = other.y - well.y;
        const dist = Math.hypot(dx, dy);
        const pull = other.mode !== 'push';
        // A black hole pulls at it from anywhere (unless it was given a short range of its own); a white
        // hole pushes it only as far as it pushes anything, or it would end up pinned in a corner
        if (dist < 0.001 || dist > (pull ? other.range || Infinity : reachOf(other))) continue;
        const accel = ((HOLE_PULL * powerOf(other) * 100) / Math.max(dist, HOLE_NEAR)) * (pull ? 1 : -1);
        vx += (dx / dist) * accel;
        vy += (dy / dist) * accel;
        pulled = true;
        // Circling a black hole close by, it loses speed to it and spirals in, as matter does in the disc
        const disc = discOf(other);
        if (pull && dist < disc) {
            const lost = SPIRAL_DRAG * (1 - dist / disc);
            const ovx = other.held ? 0 : other.vx || 0;
            const ovy = other.held ? 0 : other.vy || 0;
            vx -= (vx - ovx) * lost;
            vy -= (vy - ovy) * lost;
        }
    }
    const keep = pulled ? DRIFT_KEEP : GLIDE_KEEP;
    vx *= keep;
    vy *= keep;
    // The edges of the world: it bounces softly, and one that ended up outside comes back in
    const edge = horizonOf(well);
    if (well.x < edge) {
        well.x += Math.min(edge - well.x, EDGE_RETURN);
        if (vx < 0) vx = -vx * EDGE_BOUNCE;
    } else if (well.x > WORLD.w - edge) {
        well.x -= Math.min(well.x - (WORLD.w - edge), EDGE_RETURN);
        if (vx > 0) vx = -vx * EDGE_BOUNCE;
    }
    if (well.y < edge) {
        well.y += Math.min(edge - well.y, EDGE_RETURN);
        if (vy < 0) vy = -vy * EDGE_BOUNCE;
    } else if (well.y > WORLD.h - edge) {
        well.y -= Math.min(well.y - (WORLD.h - edge), EDGE_RETURN);
        if (vy > 0) vy = -vy * EDGE_BOUNCE;
    }
    const speed = Math.hypot(vx, vy);
    if (speed > DRIFT_MAX) {
        vx *= DRIFT_MAX / speed;
        vy *= DRIFT_MAX / speed;
    } else if (!pulled && speed > 0) {
        // Gliding on its own it loses a little more each step, so it comes to a stop instead of creeping on
        const left = Math.max(0, speed - GLIDE_SLIDE) / speed;
        vx *= left;
        vy *= left;
    }
    well.vx = vx;
    well.vy = vy;
}

// ---- Merging ----------------------------------------------------------------------------------------

// How fast a hole is moving (px a step); one in the hand counts as standing still
const vxOf = well => (well.held ? 0 : well.vx || 0);
const vyOf = well => (well.held ? 0 : well.vy || 0);
const weightOf = well => Math.max(0.05, powerOf(well));

// Of two black holes that merge, is `a` the one that stays? The one in the player's hand stays there; one
// the scene keeps beats one the simulation made; then the bigger; of equals, the one that is held in place.
function staysOf(a, b) {
    if (!a.held !== !b.held) return !!a.held;
    if (!a.spawned !== !b.spawned) return !a.spawned;
    const pa = powerOf(a);
    const pb = powerOf(b);
    if (pa !== pb) return pa > pb;
    return !isFree(a) || isFree(b);
}

// Two black holes become one: the one that stays gets the strength of both (less than the sum), the
// traits of both and, if it goes its own way, their shared place and momentum
function merge(a, b, bodies) {
    const keep = staysOf(a, b) ? a : b;
    const gone = keep === a ? b : a;
    const wk = weightOf(keep);
    const wg = weightOf(gone);
    const total = Math.pow(Math.pow(wk, MERGE_POWER) + Math.pow(wg, MERGE_POWER), 1 / MERGE_POWER);
    if (isFree(keep)) {
        const share = wg / (wk + wg);
        const vx = vxOf(keep) + (vxOf(gone) - vxOf(keep)) * share;
        const vy = vyOf(keep) + (vyOf(gone) - vyOf(keep)) * share;
        keep.x += (gone.x - keep.x) * share;
        keep.y += (gone.y - keep.y) * share;
        keep.vx = vx;
        keep.vy = vy;
    }
    TRAIT_NAMES.forEach(name => { if (gone[name]) keep[name] = true; });
    if (keep.jets && keep.jetAngle === undefined && gone.jetAngle !== undefined) keep.jetAngle = gone.jetAngle;
    // What it has grown by eating (boost) stays as it is; its own strength takes up the rest, as far as that goes
    const boost = keep.boost || 0;
    const made = total - boost;
    keep.strength = Math.max(MIN_STRENGTH, Math.min(MAX_STRENGTH, made));
    if (made > MAX_STRENGTH) keep.boost = boost + made - MAX_STRENGTH;
    if (gone.eaten) keep.eaten = (keep.eaten || 0) + gone.eaten;
    if (gone.meals) keep.meals = (keep.meals || 0) + gone.meals;
    removeWell(gone, 'merged');
    gravityWave(keep, total, bodies);
}

// A ring (of a merger) or a flash to draw, fading from now on. It fades by the clock, not by the frame or
// the step: it is only a picture, and takes as long on any screen. Only a few are kept: the oldest goes first.
function addRipple(x, y, reach, flash) {
    if (ripples.length >= MAX_RIPPLES) ripples.shift();
    ripples.push({ x, y, reach, flash, born: performance.now() / 1000 });
}

// The merger is felt all around: a ring runs outwards and shoves everything it passes, the screen shakes
function gravityWave(well, power, bodies) {
    const x = well.x;
    const y = well.y;
    const reach = WAVE_REACH + WAVE_REACH_MORE * power;
    const shove = WAVE_SHOVE * Math.sqrt(power);
    for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.isStatic || b === well.anchorBody) continue;
        const dx = b.position.x - x;
        const dy = b.position.y - y;
        const dist = Math.hypot(dx, dy);
        if (dist > reach) continue;
        // Heavy things budge less than light ones, as in a blast
        const kick = (shove * (1 - dist / reach)) / Math.pow(Math.max(0.5, b.mass), 0.25);
        const nx = dist > 0.001 ? dx / dist : 0;
        const ny = dist > 0.001 ? dy / dist : -1;
        // Whatever was falling in is turned around: it leaves at the wave's speed, not at what is left of
        // it after its fall (near two holes about to merge, everything is falling fast)
        const outward = b.velocity.x * nx + b.velocity.y * ny;
        if (outward >= kick) continue;
        wakeBody(b);
        Body.setVelocity(b, { x: b.velocity.x + nx * (kick - outward), y: b.velocity.y + ny * (kick - outward) });
    }
    // Other drifting holes ride the wave too
    const wells = state.attractors;
    for (let i = 0; i < wells.length; i++) {
        const other = wells[i];
        if (other === well || !other.drifts || !isFree(other) || isShot(other)) continue;
        const dx = other.x - x;
        const dy = other.y - y;
        const dist = Math.hypot(dx, dy);
        if (dist > reach || dist < 0.001) continue;
        const kick = (shove * (1 - dist / reach)) / Math.sqrt(weightOf(other));
        other.vx = (other.vx || 0) + (dx / dist) * kick;
        other.vy = (other.vy || 0) + (dy / dist) * kick;
    }
    addRipple(x, y, reach, false);
    state.shake = Math.min(18, Math.max(state.shake, 5 + power * 3));
    burstSparks(x, y, 28, ['#c4b5fd', '#f472b6', '#818cf8', '#ffffff'], 5);
    playBoom(0.4 + power * 0.4);
}

// A black hole and a white hole meet: both go out, in a flash of light and a chime instead of a boom
function annihilate(a, b) {
    const wa = weightOf(a);
    const wb = weightOf(b);
    const x = (a.x * wa + b.x * wb) / (wa + wb);
    const y = (a.y * wa + b.y * wb) / (wa + wb);
    removeWell(a, 'merged');
    removeWell(b, 'merged');
    addRipple(x, y, FLASH_REACH + 30 * (wa + wb), true);
    state.shake = Math.max(state.shake, 4);
    burstSparks(x, y, 40, ['#ffffff', '#a5f3fc', '#c4b5fd'], 6);
    playToneNote('E6', 0.7, '8n');
    playToneNote('B6', 0.5, '8n');
}

// The first pair of holes whose cores have met merges (or goes out); true if there was one
function mergeOnePair(bodies) {
    const wells = state.attractors;
    for (let i = 0; i < wells.length; i++) {
        const a = wells[i];
        if (isShot(a)) continue;
        for (let j = i + 1; j < wells.length; j++) {
            const b = wells[j];
            if (isShot(b) || !(a.drifts || b.drifts)) continue;
            if (a.mode === 'push' && b.mode === 'push') continue; // two white holes only push each other away
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const meet = horizonOf(a) + horizonOf(b);
            if (dx * dx + dy * dy >= meet * meet) continue;
            if (a.mode === b.mode) merge(a, b, bodies);
            else annihilate(a, b);
            return true;
        }
    }
    return false;
}

// ---- Rails ------------------------------------------------------------------------------------------

// How far along its rail (0 to 1) a hole is at `at` of the way through its round trip (0 to 1: out in the
// first half, back in the second). leg is one way, counted in steps at full speed: the rail's length, plus
// what the slow ends cost. It gains speed evenly over the first `ease` px and loses it over the last.
function railPlace(at, length, ease, leg) {
    let d = at * 2 * leg;
    if (d > leg) d = 2 * leg - d;
    let s;
    if (d < 2 * ease) s = (d * d) / (4 * ease);
    else if (d > leg - 2 * ease) s = length - ((leg - d) * (leg - d)) / (4 * ease);
    else s = d - ease;
    return s / length;
}

// Where on its rail the hole is now. core.js moves the hole by (vx, vy) at the start of the next step, and
// railAt already counts that move in: hence the speed here.
function railPlaceOf(well) {
    const length = Math.hypot(well.railX || 0, well.railY || 0);
    const ease = Math.min(RAIL_EASE, length / 2);
    return railPlace(well.railAt || 0, length, ease, length + 2 * ease);
}

// One step of a hole on a rail: on by its speed, and (vx, vy) set so that core.js takes it there
function railStep(well) {
    // In the hand it waits (core.js doesn't move it either, so the move it was about to make keeps); let
    // go, it carries on from where it was on its rail
    if (well.held) return;
    const rx = well.railX || 0;
    const ry = well.railY || 0;
    const length = Math.hypot(rx, ry);
    const ease = Math.min(RAIL_EASE, length / 2);
    const leg = length + 2 * ease;
    const from = railPlace(well.railAt || 0, length, ease, leg);
    let at = (well.railAt || 0) + (well.railSpeed || RAIL_SPEED) / (2 * leg);
    at -= Math.floor(at);
    const to = railPlace(at, length, ease, leg);
    well.railAt = at;
    well.vx = rx * (to - from);
    well.vy = ry * (to - from);
}

function dropRail(well) {
    delete well.railX;
    delete well.railY;
    delete well.railAt;
    delete well.railSpeed;
}

// In a level the player's holes get no rails unless the level hands them out (its toolSettings: wellRails)
const railsAllowed = () => !state.challenge || !!state.wellRails;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The player is dragging on from where the hole tool has just placed this hole: pt is the pointer now
// (input/pointer.js calls this on every move, and holePlaced once the button is let go)
export function holeDragged(well, pt) {
    placing = {
        well,
        x: clamp(pt.x, RAIL_MARGIN, WORLD.w - RAIL_MARGIN),
        y: clamp(pt.y, RAIL_MARGIN, WORLD.h - RAIL_MARGIN)
    };
}

// Dragged far enough, the hole gets a rail from where it is to where the pointer was let go
export function holePlaced(well) {
    const drag = placing;
    placing = null;
    if (!drag || drag.well !== well || !railsAllowed() || !state.attractors.includes(well)) return;
    const rx = drag.x - well.x;
    const ry = drag.y - well.y;
    if (Math.hypot(rx, ry) < RAIL_MIN) return;
    well.railX = rx;
    well.railY = ry;
    well.railAt = 0;
    well.vx = 0;
    well.vy = 0;
    showToast('Hole on a rail: it goes back and forth while gravity is on');
}

// ---- Fixed to a body --------------------------------------------------------------------------------

// The hole at a point, for the Joint tool: the topmost one whose core is there. Not a shot from the hole
// gun, and in a level not one of the level's own.
export function holeAt(pt) {
    const wells = state.attractors;
    for (let i = wells.length - 1; i >= 0; i--) {
        const well = wells[i];
        if (isShot(well) || well.shot || (well.levelLocked && state.challenge)) continue;
        if (Math.hypot(well.x - pt.x, well.y - pt.y) <= horizonOf(well) + HOLE_GRAB) return well;
    }
    return null;
}

function anchorTo(well, body, x, y) {
    dropRail(well);
    well.anchorBody = body;
    well.anchorX = x;
    well.anchorY = y;
    well.vx = 0;
    well.vy = 0;
}

// Fixes a hole to a body, where the two are now: from here on the body carries it (core.js), and the hole
// neither pulls nor eats that body (toys/wells.js). It comes off a rail for it.
export function fixHoleToBody(well, body) {
    // Where the hole is from the body's centre, with the body unturned
    const dx = well.x - body.position.x;
    const dy = well.y - body.position.y;
    const cos = Math.cos(-body.angle);
    const sin = Math.sin(-body.angle);
    anchorTo(well, body, dx * cos - dy * sin, dx * sin + dy * cos);
    chosen.set(well, { body, x: well.anchorX, y: well.anchorY });
    if (!state.gravityEnabled) markWellStart(well);
    showToast(`${well.mode === 'push' ? 'White' : 'Black'} hole fixed on: it goes where this goes. Drag it off with the grab tool.`);
}

function letGo(well) {
    well.anchorBody = null;
    delete well.anchorX;
    delete well.anchorY;
    delete well.riding;
    well.vx = 0;
    well.vy = 0;
}

// Sets (sx, sy) to the hole's place on the body that carries it
let sx = 0;
let sy = 0;
function findSpot(well) {
    const body = well.anchorBody;
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    const ax = well.anchorX || 0;
    const ay = well.anchorY || 0;
    sx = body.position.x + ax * cos - ay * sin;
    sy = body.position.y + ax * sin + ay * cos;
}

// The player has a fixed hole in the hand: dragged far enough from its place, it comes off (true then)
function pulledOff(well) {
    if (state.grabbedToy !== well) return false;
    findSpot(well);
    const x = state.pointerPos.x - state.grabOffset.x;
    const y = state.pointerPos.y - state.grabOffset.y;
    if (Math.hypot(x - sx, y - sy) < PULL_OFF) return false;
    letGo(well);
    chosen.set(well, null);
    well.x = x;
    well.y = y;
    showToast('Hole pulled off: it is on its own again');
    return true;
}

// ---- The hooks --------------------------------------------------------------------------------------

function beforeStep(bodies) {
    const wells = state.attractors;
    let drifters = 0;
    let moving = false; // is any hole thrown, on a rail or carried?
    for (let i = 0; i < wells.length; i++) {
        const well = wells[i];
        if (well.drifts) drifters++;
        if (well.drifts || well.anchorBody || well.riding || well.railX || well.railY) moving = true;
    }
    if (!moving) return;
    if (drifters > 0 && wells.length > 1) {
        while (mergeOnePair(bodies)) { /* until no two cores touch */ }
    }
    for (let i = 0; i < wells.length; i++) {
        const well = wells[i];
        if (well.anchorBody) {
            // (core.js has moved it with its body already)
            if (!well.riding) well.riding = true;
            if (well.held) pulledOff(well);
            continue;
        }
        if (well.riding) {
            // The body that carried it is gone. A hole that drifts flies on as the body was moving; any
            // other stays where it was left.
            delete well.riding;
            if (!well.drifts || hasRail(well)) {
                well.vx = 0;
                well.vy = 0;
            }
        }
        if (hasRail(well)) railStep(well);
        else if (well.drifts && !isShot(well)) driftStep(well, wells);
    }
}

// A save leaves out what is 0, so a hole moving straight along one axis comes back with only one of vx and
// vy, and core.js adds both to its place each step: the missing one has to be 0, not nothing
function bothSpeeds(well) {
    if (well.vx === undefined && well.vy === undefined) return;
    well.vx = well.vx || 0;
    well.vy = well.vy || 0;
}

function added(well) {
    bothSpeeds(well);
}

function removed(well, why) {
    // (core.js has taken it out of the player's hand; Rewind may bring the hole back, and then it is free)
    if (well.held) delete well.held;
    if (placing && placing.well === well) placing = null;
    if (why === 'cleared') ripples.length = 0; // a new scene doesn't start with the last one's rings
}

// Rewind, Retry or Reset Pose put the holes back as they were: what the player fixed by hand since stays
// fixed, what they pulled off stays off
function restored() {
    const wells = state.attractors;
    for (let i = 0; i < wells.length; i++) {
        const well = wells[i];
        bothSpeeds(well); // (Reset Pose goes back to the hole as it was loaded)
        if (!chosen.has(well)) continue;
        const pick = chosen.get(well);
        if (!pick) {
            if (well.anchorBody) letGo(well);
        } else if (well.anchorBody !== pick.body && isInWorld(pick.body)) {
            anchorTo(well, pick.body, pick.x, pick.y);
        }
    }
}

// ---- Drawing ----------------------------------------------------------------------------------------

// A rail: a dashed line with a stop across each end
function drawRail(x0, y0, x1, y1, rgb, alpha) {
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length < 1) return;
    const nx = (-(y1 - y0) / length) * 7;
    const ny = ((x1 - x0) / length) * 7;
    ctx.save();
    ctx.strokeStyle = `rgba(${rgb},${alpha})`;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x0 - nx, y0 - ny);
    ctx.lineTo(x0 + nx, y0 + ny);
    ctx.moveTo(x1 - nx, y1 - ny);
    ctx.lineTo(x1 + nx, y1 + ny);
    ctx.stroke();
    ctx.restore();
}

// Under the bodies: a hole's rail (or the one a drag would give it), and the arm that holds a hole to its body
function drawUnder(well) {
    if (placing && placing.well === well) {
        if (railsAllowed() && Math.hypot(placing.x - well.x, placing.y - well.y) >= RAIL_MIN) {
            drawRail(well.x, well.y, placing.x, placing.y, rgbOf(well), 0.75);
        }
        return;
    }
    const body = well.anchorBody;
    if (body) {
        if (!isInWorld(body)) return; // gone: core.js lets go of it at the next step
        if (well.held && pulledOff(well)) return;
        findSpot(well);
        if (!state.gravityEnabled) {
            // Nothing steps while gravity is off, but the body may be moved by hand: the hole goes with it
            well.x = sx;
            well.y = sy;
        }
        if (Math.hypot(sx - body.position.x, sy - body.position.y) > 6) {
            ctx.save();
            ctx.strokeStyle = `rgba(${rgbOf(well)},0.55)`;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(body.position.x, body.position.y);
            ctx.lineTo(well.x, well.y);
            ctx.stroke();
            ctx.restore();
        }
        return;
    }
    if (hasRail(well)) {
        // The rail is wherever the hole is: back from the hole by how far along it is
        const place = railPlaceOf(well);
        const rx = well.railX || 0;
        const ry = well.railY || 0;
        const x0 = well.x + (well.vx || 0) - rx * place;
        const y0 = well.y + (well.vy || 0) - ry * place;
        drawRail(x0, y0, x0 + rx, y0 + ry, rgbOf(well), 0.32);
    } else if (well.held && well.drifts && !state.gravityEnabled && (well.vx || well.vy)) {
        // Picked up while gravity is off: it starts from rest where it is put down
        well.vx = 0;
        well.vy = 0;
    }
}

// Over the bodies: a hole fixed to a body shows where its core is (the body may hide the hole itself)
// and the bolt that holds it, which turns with the body
function drawOver(well) {
    const body = well.anchorBody;
    if (!body || !isInWorld(body)) return;
    const rgb = rgbOf(well);
    ctx.save();
    ctx.translate(well.x, well.y);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = `rgba(${rgb},0.6)`;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, horizonOf(well), 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.rotate(body.angle);
    ctx.fillStyle = '#18181b';
    ctx.strokeStyle = `rgb(${rgb})`;
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-3, 0);
    ctx.lineTo(3, 0);
    ctx.moveTo(0, -3);
    ctx.lineTo(0, 3);
    ctx.stroke();
    ctx.restore();
}

// The ring of a merger and the flash of a black and a white hole going out, over everything
function drawOnce(t) {
    if (ripples.length === 0) return;
    const low = lowGraphics();
    let keep = 0;
    ctx.save();
    for (let i = 0; i < ripples.length; i++) {
        const r = ripples[i];
        // What is left of it: 1 as it starts, 0 when it is gone
        const life = 1 - (t - r.born) / (r.flash ? FLASH_SECONDS : WAVE_SECONDS);
        if (life <= 0) continue;
        ripples[keep++] = r;
        const radius = r.reach * (1 - life * life);
        if (r.flash) {
            if (!low) {
                // For a moment the whole world is lit, then a ball of light spreads and fades
                if (life > 0.6) {
                    ctx.fillStyle = `rgba(236,254,255,${(life - 0.6) * 0.45})`;
                    ctx.fillRect(0, 0, WORLD.w, WORLD.h);
                }
                const ball = r.reach * 0.3 + radius * 0.7; // it is there at once, not grown from a point
                const g = ctx.createRadialGradient(r.x, r.y, 0, r.x, r.y, ball);
                g.addColorStop(0, `rgba(255,255,255,${life})`);
                g.addColorStop(0.4, `rgba(255,255,255,${life * 0.85})`);
                g.addColorStop(0.75, `rgba(165,243,252,${life * 0.5})`);
                g.addColorStop(1, 'rgba(165,243,252,0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(r.x, r.y, ball, 0, TAU);
                ctx.fill();
            }
            ctx.strokeStyle = `rgba(255,255,255,${life * 0.9})`;
            ctx.lineWidth = 1 + 3 * life;
            ctx.beginPath();
            ctx.arc(r.x, r.y, radius, 0, TAU);
            ctx.stroke();
            continue;
        }
        if (!low && life > 0.7) {
            // The moment of the merger: a bright core
            ctx.fillStyle = `rgba(237,233,254,${(life - 0.7) * 2.6})`;
            ctx.beginPath();
            ctx.arc(r.x, r.y, Math.max(10, radius * 0.5), 0, TAU);
            ctx.fill();
        }
        // The wave: a ring, and a fainter one running after it
        ctx.strokeStyle = `rgba(196,181,253,${life * 0.85})`;
        ctx.lineWidth = 2 + 8 * life;
        ctx.beginPath();
        ctx.arc(r.x, r.y, radius, 0, TAU);
        ctx.stroke();
        if (!low) {
            ctx.strokeStyle = `rgba(244,114,182,${life * 0.5})`;
            ctx.lineWidth = 1 + 4 * life;
            ctx.beginPath();
            ctx.arc(r.x, r.y, radius * 0.7, 0, TAU);
            ctx.stroke();
        }
    }
    ripples.length = keep;
    ctx.restore();
}

export const motionFeature = {
    // railAt: how far through its round trip a hole on a rail is (0 to 1). boost: life.js's, listed here
    // too as a merger can put strength there
    saved: ['railX', 'railY', 'railAt', 'railSpeed', 'boost'],
    lengths: ['railX', 'railY', 'railSpeed'],
    leaves: { drifts: ['vx', 'vy'] },
    beforeStep,
    added,
    removed,
    restored,
    drawUnder,
    drawOver,
    drawOnce
};
