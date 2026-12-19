// A rope's beads (docs/real-rope.md): a PROTOTYPE for the plan's stage R0, the gate. Nothing in the game imports this
// module: the rope lab (js/dev/ropelab.js) drives it. The solved rope (physics/pulleys.js) still gives every pull; a
// chain of very light Box2D bodies the rope owns lies on its wheels by contact, sags and swings when it is slack, and
// is left as two loose ends when a link is cut.
//
// The beads are Box2D bodies made straight through the wasm API in the game's one Box2D world, not game bodies: the
// game's step writes nothing back for them, its contact lists skip them (box2d/contacts.js: a shape with no owner),
// and the eraser, materials, Rewind and saves never see them. Box2D steps them with everything else (gravity, its
// damping, the joints' tuning), and readBeads reads their places back in one call (a BodyStateBuffer of the chain's
// own).
//
// What they touch: a bead's category is BEAD_BIT and its mask TOUCH_BIT alone, so beads touch neither each other nor
// any game body (whose category is bit 1). A wheel the rope runs over is given TOUCH_BIT on its Box2D shapes here
// (wheelBits), so beads lie on it; the game's own filter on the wheel body is left as it is, so the game never passes
// it on again over ours (box2d/body.js passOnChanges compares the body's filter with what it passed on last).
//
// Two kinds of chain (settings.kind):
// - 'round': round beads (circles of settings.radius) with links that are distance joints between them. A link is a
//   rope (settings.link 'rope': at most its length, never pushing) or a rod (settings.link 'rod': exactly its length).
//   The two end links run from the rope's ties (points on its bodies, or fixed points on the world's ground body) to
//   the first and last bead, so a chain of N links has N - 1 beads.
// - 'capsule': N capsules end to end on pins (revolute joints): Box2D's usual rope, in touch with a wheel along its
//   length. The first and last are pinned to the ties.
// Each kind is laid along the rope's path at creation (layChain): the strands and the arcs round its wheels, with the
// slack, if any, as a V hung from the middle of its longest strand, so every link starts at its full length. Laying
// uses only + − × / and Math.sqrt (physics/pulleys.js shapePointAt, the cosine and sine series): it moves things.
//
// A chain: { c (the pulley joint), world (the b2WorldId it lives in), n (links), linkLength, kind, bodies [b2BodyId],
// joints [b2JointId] (link k: joints[k]), cut [bool per link], buf (BodyStateBuffer), x, y (Float64Array of the chain's
// points after readBeads: tie a, the beads or capsule ends, tie b), recA, recB, wheelRecs (the Box2D records seen) }.
// Each joint c carries its chain as c._beads while it has one.
//
// Same result everywhere: Box2D's are; here, only + − × / and Math.sqrt decide where a bead goes.
import { box2d as B } from './box2d/load.js';
import { PER_SECOND, b2, heap32, heap64 } from './box2d/world.js';
import { ropeShapeOfJoint } from './pulley-joints.js';
import { ropeShapeOf, shapePointAt } from './pulleys.js';

export const BEAD_BIT = 0x4000; // a bead's category
export const TOUCH_BIT = 0x8000; // what a bead touches: the wheels are given it

// What a chain is made with. The lab changes these between runs; a chain keeps what it was made with.
export const beadSettings = {
    kind: 'round',     // 'round' (beads on distance joints) or 'capsule' (capsules on pins)
    link: 'rope',      // a round chain's links: 'rope' (at most their length) or 'rod' (exactly)
    linkLength: 12,    // px a link at most: the chain has ceil(length / linkLength) links
    weight: 0.00005,   // a bead's (a capsule's) mass, in the game's units (a 40 px box of plain matter weighs 3.5)
    radius: 1.5,       // px
    hertz: 60,         // the links' constraint tuning (Box2D's default: 60 Hz, damped 2)
    dampingRatio: 2,
    bullet: false,     // beads as bullets (continuous against loose bodies too, not only fixed ones)
    damping: 0,        // linear damping, per second (the game's air friction 0.01 a step is about 0.6)
    friction: 0        // against the wheels
};

const chains = []; // every chain made and not yet removed, in the order made

// ---- Wheels ---------------------------------------------------------------------------------------------------------

let filter = null;

// Gives the Box2D shapes of rope c's wheels TOUCH_BIT, where not yet given (a wheel's Box2D body is made again when it
// leaves and comes back into the world, or the world is renewed: its record is then a new one)
export function wheelBits(c, seen = null) {
    if (!filter) filter = B.b2DefaultFilter();
    for (const body of c.via) {
        const rec = body._b2;
        if (!rec || (seen && seen.has(rec))) continue;
        const f = body.collisionFilter;
        filter.groupIndex = f.group | 0;
        filter.categoryBits = (f.category >>> 0) | TOUCH_BIT;
        filter.maskBits = f.mask >>> 0;
        for (const s of rec.shapes) B.b2Shape_SetFilter(s, filter);
        if (seen) seen.add(rec);
    }
}

// ---- Laying a chain along the rope's path ----------------------------------------------------------------------------

// The point s px along rope c's laying path into out { x, y }: its path now (strands and arcs), its slack (length −
// path) hung as a V from the middle of its longest strand, toward gravity (down: +y). lay: what layOf returned.
function layAt(lay, s, out) {
    const { shape, k, from, len, extra, ax, ay } = lay;
    if (extra <= 0 || s < from) return shapePointAt(shape, s, out);
    if (s > from + len + extra) return shapePointAt(shape, s - extra, out);
    // On the V: from the strand's start to the apex, then to its end, each half (len + extra) / 2 long
    const half = (len + extra) / 2;
    const st = shape.strands[k];
    const p = shape.nodes[k], q = shape.nodes[k + 1];
    const x0 = p.x - p.r * st.nx, y0 = p.y - p.r * st.ny;
    const x1 = q.x - q.r * st.nx, y1 = q.y - q.r * st.ny;
    const t = s - from;
    if (t <= half) {
        const u = t / half;
        out.x = x0 + (ax - x0) * u;
        out.y = y0 + (ay - y0) * u;
    } else {
        const u = (t - half) / half;
        out.x = ax + (x1 - ax) * u;
        out.y = ay + (y1 - ay) * u;
    }
    return out;
}

// How rope c is laid: its shape now, and where its slack goes; null while a body of it is out of the world
function layOf(c, length) {
    const shape = ropeShapeOfJoint(c);
    if (!shape) return null;
    const extra = length - shape.length;
    let k = 0;
    for (let i = 1; i < shape.strands.length; i++) if (shape.strands[i].len > shape.strands[k].len) k = i;
    // where strand k starts, counted along the path
    let from = 0;
    for (let i = 0; i < k; i++) {
        from += shape.strands[i].len;
        const node = shape.nodes[i + 1];
        from += (node.r < 0 ? -node.r : node.r) * shape.wraps[i];
    }
    const st = shape.strands[k];
    const len = st.len;
    let ax = 0, ay = 0;
    if (extra > 0) {
        const p = shape.nodes[k], q = shape.nodes[k + 1];
        const mx = (p.x - p.r * st.nx + q.x - q.r * st.nx) / 2;
        const my = (p.y - p.r * st.ny + q.y - q.r * st.ny) / 2;
        const half = (len + extra) / 2;
        const depth = Math.sqrt(half * half - (len / 2) * (len / 2));
        // the strand's normal, turned to point down the screen (gravity's way)
        const sgn = st.ny > 0 || (st.ny === 0 && st.nx >= 0) ? 1 : -1;
        ax = mx + sgn * st.nx * depth;
        ay = my + sgn * st.ny * depth;
    }
    return { shape, k, from, len, extra: extra > 0 ? extra : 0, ax, ay };
}

// ---- Making and removing ---------------------------------------------------------------------------------------------

let bodyDef = null, shapeDef = null, tmpVec = null, tmpRot = null;

function defs() {
    if (bodyDef) return;
    bodyDef = B.b2DefaultBodyDef();
    bodyDef.type = B.b2BodyType.b2_dynamicBody;
    bodyDef.enableSleep = false;
    bodyDef.isAwake = true;
    shapeDef = B.b2DefaultShapeDef();
    shapeDef.enableContactEvents = false;
    shapeDef.enableSensorEvents = false;
    const f = shapeDef.filter; // (a reference into shapeDef: never deleted)
    f.categoryBits = BEAD_BIT;
    f.maskBits = TOUCH_BIT;
    f.groupIndex = 0;
    tmpVec = new B.b2Vec2(0, 0);
    tmpRot = new B.b2Rot();
}

// A tie of rope c as a Box2D body and a point in its frame: { id, lx, ly, rec }
function tieOf(body, point) {
    if (!body) return { id: b2.ground, lx: point.x, ly: point.y, rec: null };
    const rec = body._b2;
    // (pointA/pointB: an offset from the body's middle, turned with it; into its own frame with Box2D's cosine and sine)
    return { id: rec.id, lx: point.x * rec.c + point.y * rec.s, ly: -point.x * rec.s + point.y * rec.c, rec };
}

function setFrame(frame, x, y) {
    const t = new B.b2Transform();
    const p = new B.b2Vec2(x, y);
    const q = new B.b2Rot();
    q.c = 1;
    q.s = 0;
    t.p = p;
    t.q = q;
    frame(t);
    t.delete();
    p.delete();
    q.delete();
}

function makeBody(set, x, y, c, s, vx, vy, w) {
    tmpVec.x = x;
    tmpVec.y = y;
    bodyDef.position = tmpVec;
    tmpRot.c = c;
    tmpRot.s = s;
    bodyDef.rotation = tmpRot;
    tmpVec.x = vx;
    tmpVec.y = vy;
    bodyDef.linearVelocity = tmpVec;
    bodyDef.angularVelocity = w;
    bodyDef.linearDamping = set.damping;
    bodyDef.angularDamping = set.damping;
    bodyDef.isBullet = !!set.bullet;
    bodyDef.fixedRotation = set.kind === 'round';
    return B.b2CreateBody(b2.world, bodyDef);
}

function link(set, idA, ax, ay, idB, bx, by, length) {
    if (set.kind === 'capsule') {
        const def = B.b2DefaultRevoluteJointDef();
        const base = def.base;
        base.bodyIdA = idA;
        base.bodyIdB = idB;
        setFrame(t => { base.localFrameA = t; }, ax, ay);
        setFrame(t => { base.localFrameB = t; }, bx, by);
        base.collideConnected = false;
        base.constraintHertz = set.hertz;
        base.constraintDampingRatio = set.dampingRatio;
        const id = B.b2CreateRevoluteJoint(b2.world, def);
        def.delete();
        return id;
    }
    const def = B.b2DefaultDistanceJointDef();
    const base = def.base;
    base.bodyIdA = idA;
    base.bodyIdB = idB;
    setFrame(t => { base.localFrameA = t; }, ax, ay);
    setFrame(t => { base.localFrameB = t; }, bx, by);
    base.collideConnected = false;
    base.constraintHertz = set.hertz;
    base.constraintDampingRatio = set.dampingRatio;
    def.length = length;
    if (set.link === 'rope') {
        // A rope: no spring force, free from 0 to its length
        def.enableSpring = true;
        def.hertz = 0;
        def.dampingRatio = 0;
        def.enableLimit = true;
        def.minLength = 0;
        def.maxLength = length;
    }
    const id = B.b2CreateDistanceJoint(b2.world, def);
    def.delete();
    return id;
}

// A chain for pulley joint c, its bodies in the world (null if one is out of it). settings: beadSettings unless
// given. from: a snapshot (snapshotBeads) to make it from, the beads where and as fast as they were then; left out,
// laid along the rope's path at rest.
export function makeBeads(c, settings = beadSettings, from = null) {
    if (c._beads) return c._beads;
    if ((c.bodyA && !c.bodyA._b2) || (c.bodyB && !c.bodyB._b2) || c.via.some(w => !w._b2)) return null;
    defs();
    const set = { ...(from ? from.settings : settings) };
    const length = from ? from.length : c.length;
    const lay = from ? null : layOf(c, length);
    if (!from && !lay) return null;
    const n = from ? from.n : Math.max(2, Math.ceil(length / set.linkLength));
    const linkLength = length / n;
    // The chain's points as laid: n + 1 of them, tie a to tie b
    const px = new Float64Array(n + 1), py = new Float64Array(n + 1);
    if (!from) {
        const out = { x: 0, y: 0, ux: 0, uy: 0 };
        for (let i = 0; i <= n; i++) {
            layAt(lay, (i * length) / n, out);
            px[i] = out.x;
            py[i] = out.y;
        }
    }
    // Shapes: density from the weight wanted
    const r = set.radius;
    const sd = shapeDef;
    sd.material.friction = set.friction;
    sd.material.restitution = 0;
    const capsule = set.kind === 'capsule';
    const half = linkLength / 2;
    const area = capsule ? Math.PI * r * r + 2 * r * linkLength : Math.PI * r * r;
    sd.density = set.weight / area;

    const bodies = [];
    const count = capsule ? n : n - 1;
    for (let i = 0; i < count; i++) {
        let x, y, cc = 1, ss = 0, vx = 0, vy = 0, w = 0;
        if (from) {
            const o = i * 7, d = from.data;
            x = d[o]; y = d[o + 1]; cc = d[o + 2]; ss = d[o + 3]; vx = d[o + 4]; vy = d[o + 5]; w = d[o + 6];
        } else if (capsule) {
            // capsule i from point i to point i + 1, turned along it
            const dx = px[i + 1] - px[i], dy = py[i + 1] - py[i];
            const d = Math.sqrt(dx * dx + dy * dy);
            x = (px[i] + px[i + 1]) / 2;
            y = (py[i] + py[i + 1]) / 2;
            if (d > 1e-9) {
                cc = dx / d;
                ss = dy / d;
            }
        } else {
            x = px[i + 1];
            y = py[i + 1];
        }
        const id = makeBody(set, x, y, cc, ss, vx, vy, w);
        if (capsule) {
            const cap = new B.b2Capsule();
            const c1 = new B.b2Vec2(-half, 0), c2 = new B.b2Vec2(half, 0);
            cap.center1 = c1;
            cap.center2 = c2;
            cap.radius = r;
            B.b2CreateCapsuleShape(id, sd, cap);
            c1.delete();
            c2.delete();
            cap.delete();
        } else {
            const circle = new B.b2Circle();
            const centre = new B.b2Vec2(0, 0);
            circle.center = centre;
            circle.radius = r;
            B.b2CreateCircleShape(id, sd, circle);
            centre.delete();
            circle.delete();
        }
        bodies.push(id);
    }
    // Links, in order from tie a
    const ta = tieOf(c.bodyA, c.pointA), tb = tieOf(c.bodyB, c.pointB);
    const joints = [];
    if (capsule) {
        joints.push(link(set, ta.id, ta.lx, ta.ly, bodies[0], -half, 0, 0));
        for (let i = 0; i + 1 < n; i++) joints.push(link(set, bodies[i], half, 0, bodies[i + 1], -half, 0, 0));
        joints.push(link(set, bodies[n - 1], half, 0, tb.id, tb.lx, tb.ly, 0));
    } else {
        joints.push(link(set, ta.id, ta.lx, ta.ly, bodies[0], 0, 0, linkLength));
        for (let i = 0; i + 2 < n; i++) joints.push(link(set, bodies[i], 0, 0, bodies[i + 1], 0, 0, linkLength));
        joints.push(link(set, bodies[n - 2], 0, 0, tb.id, tb.lx, tb.ly, linkLength));
    }
    const cut = new Array(joints.length).fill(false);
    if (from && from.cut) {
        from.cut.forEach((gone, k) => {
            if (!gone) return;
            B.b2DestroyJoint(joints[k]);
            cut[k] = true;
        });
    }
    const buf = new B.BodyStateBuffer(bodies.length);
    for (const id of bodies) buf.Add(id);
    const chain = {
        c, world: b2.world, n, length, linkLength, kind: set.kind, settings: set, bodies, joints, cut, buf,
        x: new Float64Array(n + 1), y: new Float64Array(n + 1), recA: ta.rec, recB: tb.rec, wheelRecs: new Set(),
        tieA: { lx: ta.lx, ly: ta.ly }, tieB: { lx: tb.lx, ly: tb.ly }
    };
    wheelBits(c, chain.wheelRecs);
    c._beads = chain;
    chains.push(chain);
    readBeads(chain);
    return chain;
}

const alive = chain => chain.world === b2.world;

// Takes chain's beads out of the world (their links go with them). Beads made last first, so Box2D's id pools hand
// the same ids out again to a chain made the same way next.
export function removeBeads(chain) {
    if (alive(chain)) {
        for (let k = chain.joints.length - 1; k >= 0; k--) {
            if (!chain.cut[k] && B.b2Joint_IsValid(chain.joints[k])) B.b2DestroyJoint(chain.joints[k]);
        }
        for (let i = chain.bodies.length - 1; i >= 0; i--) {
            if (B.b2Body_IsValid(chain.bodies[i])) B.b2DestroyBody(chain.bodies[i]);
        }
    }
    chain.buf.delete();
    chain.buf = null;
    if (chain.c._beads === chain) chain.c._beads = null;
    const at = chains.indexOf(chain);
    if (at >= 0) chains.splice(at, 1);
}

export function allChains() {
    return chains;
}

// Every chain away (the lab, between scenes)
export function removeAllBeads() {
    for (let i = chains.length - 1; i >= 0; i--) removeBeads(chains[i]);
}

// Cuts link k of chain (0: the one from tie a): the chain is two loose ends from then on
export function cutLink(chain, k) {
    if (chain.cut[k]) return;
    if (alive(chain) && B.b2Joint_IsValid(chain.joints[k])) B.b2DestroyJoint(chain.joints[k]);
    chain.cut[k] = true;
}

// ---- Reading them back -------------------------------------------------------------------------------------------------

// The chain's points now into chain.x, chain.y: tie a, each bead (a capsule chain: the capsules' joined ends), tie b.
// A tie whose link is cut stays where its body holds it; the loose end is the bead's own place.
export function readBeads(chain) {
    if (!alive(chain)) return false;
    const buf = chain.buf;
    buf.Update();
    const f = heap32();
    const base = buf.GetDataPointer() >> 2;
    const n = chain.n, X = chain.x, Y = chain.y;
    if (chain.kind === 'capsule') {
        const h = chain.linkLength / 2;
        for (let i = 0; i < n; i++) {
            const k = base + i * 8;
            const x = f[k], y = f[k + 1], cc = f[k + 2], ss = f[k + 3];
            if (i === 0) {
                X[0] = x - h * cc;
                Y[0] = y - h * ss;
            }
            X[i + 1] = x + h * cc;
            Y[i + 1] = y + h * ss;
        }
    } else {
        for (let i = 0; i + 1 < n; i++) {
            const k = base + i * 8;
            X[i + 1] = f[k];
            Y[i + 1] = f[k + 1];
        }
        tiePlace(chain.c.bodyA, chain.tieA, X, Y, 0);
        tiePlace(chain.c.bodyB, chain.tieB, X, Y, n);
    }
    return true;
}

// Where a tie is now, from its point in its body's own frame and the cosine and sine Box2D holds for the body (a
// parted rope's joint is out of the world, and nothing turns its pointA and pointB any more)
function tiePlace(body, tie, X, Y, i) {
    const rec = body && body._b2;
    if (!rec) {
        X[i] = tie.lx;
        Y[i] = tie.ly;
        return;
    }
    X[i] = body.position.x + tie.lx * rec.c - tie.ly * rec.s;
    Y[i] = body.position.y + tie.lx * rec.s + tie.ly * rec.c;
}

// ---- Keeping up with the world -----------------------------------------------------------------------------------------

// After the world changed (or each step, cheaply): chains whose world was renewed are dropped (their bodies went with
// it); a chain whose tie body's or wheel's Box2D body was made again is made again from where its beads were; ropes in
// list without a chain get one (laid along their path) when make is true; chains whose rope is not in list are removed.
// Then every chain's points are read back. list: the pulley joints in the world, in its order.
export function syncBeads(list, make = true, settings = beadSettings) {
    const inList = new Set(list);
    for (let i = chains.length - 1; i >= 0; i--) {
        const chain = chains[i];
        if (!alive(chain)) {
            // (its bodies and joints went with the old world: nothing to destroy)
            chain.buf.delete();
            chain.buf = null;
            if (chain.c._beads === chain) chain.c._beads = null;
            chains.splice(i, 1);
            continue;
        }
        // (a chain with a cut link is two loose ends: it stays when its rope has gone)
        if (!inList.has(chain.c) && !chain.cut.some(Boolean)) removeBeads(chain);
    }
    for (const c of list) {
        let chain = c._beads;
        if (chain) {
            const a = c.bodyA ? c.bodyA._b2 : null, b = c.bodyB ? c.bodyB._b2 : null;
            if ((c.bodyA && a !== chain.recA) || (c.bodyB && b !== chain.recB)) {
                if ((c.bodyA && !a) || (c.bodyB && !b)) {
                    removeBeads(chain);
                    continue;
                }
                const snap = snapshotBeads(chain);
                removeBeads(chain);
                makeBeads(c, settings, snap);
                continue;
            }
            wheelBits(c, chain.wheelRecs);
        } else if (make) {
            makeBeads(c, settings);
        }
    }
    for (const chain of chains) readBeads(chain);
}

// Rope c's chain, or null
export function beadsOf(c) {
    return c._beads || null;
}

// ---- Rule 7: drawn back to the line (the gate showed it is needed) -----------------------------------------------------

const backOut = { x: 0, y: 0, ux: 0, uy: 0 };
// Puts each bead of a taut round chain share of the way onto its own point of the rope's path (bead i at i/n of the
// path from tie a), after a step, and its speed share of the way to the speed of that point (how far the point moved
// since the last draw-back, a step ago; the bead's own speed if there was none). shape: the rope's shape now
// (ropeShapeOfJoint); the chain's points fresh (readBeads). Only + − × / and Math.sqrt (shapePointAt). Returns how far
// it moved a bead at most (px): what Box2D's step had put the chain off its line. A chain whose rope is not taut calls
// loosen() instead, so the next draw-back doesn't take a speed from a point it never saw.
export function drawBack(chain, shape, share) {
    if (chain.kind !== 'round' || !alive(chain)) return 0;
    const n = chain.n;
    if (!chain.lastT || chain.lastT.length !== 2 * (n + 1)) {
        chain.lastT = new Float64Array(2 * (n + 1));
        chain.lastOk = false;
    }
    const T = chain.lastT;
    const known = chain.lastOk;
    let moved = 0;
    for (let i = 1; i < n; i++) {
        shapePointAt(shape, (i * shape.length) / n, backOut);
        const x = chain.x[i], y = chain.y[i];
        const dx = backOut.x - x, dy = backOut.y - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > moved) moved = d;
        const id = chain.bodies[i - 1];
        let vx = 0, vy = 0;
        if (share < 1 || !known) {
            B.b2Body_GetStateInto(id, b2.scratch);
            const h = heap64(), k = b2.scratch >> 3;
            vx = h[k + 4];
            vy = h[k + 5];
        }
        if (known) {
            const lx = (backOut.x - T[2 * i]) * PER_SECOND, ly = (backOut.y - T[2 * i + 1]) * PER_SECOND;
            vx += (lx - vx) * share;
            vy += (ly - vy) * share;
        }
        const nx = x + dx * share, ny = y + dy * share;
        B.b2Body_SetTransformXY(id, nx, ny, 1, 0);
        B.b2Body_SetLinearVelocityXY(id, vx, vy);
        chain.x[i] = nx;
        chain.y[i] = ny;
        T[2 * i] = backOut.x;
        T[2 * i + 1] = backOut.y;
    }
    chain.lastOk = true;
    return moved;
}

// The line a taut chain's beads lie on: rope c's path with every wheel's radius grown by the beads' radius, so a bead
// drawn back onto it rests on the wheel's rim instead of half inside it ({ nodes, strands, wraps, length }, as
// ropeShapeOfJoint; null while a body of it is out of the world). Only + − × / and Math.sqrt.
export function beadLine(chain) {
    const c = chain.c;
    const grow = chain.settings.radius;
    const end = (body, point) => (body ? { body: null, x: body.position.x + point.x, y: body.position.y + point.y } : { body: null, x: point.x, y: point.y });
    const wheels = c.via.map((body, i) => ({
        body: { position: body.position, circleRadius: body.circleRadius + grow, _b2: body._b2 }, side: c.sides[i] < 0 ? -1 : 1, on: null
    }));
    return ropeShapeOf({ a: end(c.bodyA, c.pointA), b: end(c.bodyB, c.pointB), wheels, length: c.length });
}

export function loosen(chain) {
    chain.lastOk = false;
}

// ---- Snapshots ---------------------------------------------------------------------------------------------------------

// The chain's state: every bead's place, turn and speed as Box2D holds them (float32, kept here as float64: exact),
// and what it was made with. makeBeads(c, _, snapshot) makes it again from this.
export function snapshotBeads(chain) {
    const data = new Float64Array(chain.bodies.length * 7);
    if (alive(chain)) {
        const ptr = b2.scratch;
        for (let i = 0; i < chain.bodies.length; i++) {
            B.b2Body_GetStateInto(chain.bodies[i], ptr);
            const h = heap64(); // (a call may grow the heap)
            const k = ptr >> 3, o = i * 7;
            for (let j = 0; j < 7; j++) data[o + j] = h[k + j];
        }
    }
    return { settings: { ...chain.settings }, n: chain.n, length: chain.length, cut: [...chain.cut], data };
}

// How restoreBeads puts a chain back: in place (the same Box2D bodies moved back, as Rewind moves the game's bodies),
// or made again from the snapshot
export const restoreInPlace = { on: false };

// Puts chain back as snapshot had it: in place when restoreInPlace.on and the chain is the same; otherwise its beads made again from it (fresh links: Box2D's warm starting from nothing),
// so two restores of one snapshot carry on alike. Returns the new chain.
export function restoreBeads(chain, snapshot) {
    const c = chain.c;
    if (restoreInPlace.on && alive(chain) && chain.bodies.length * 7 === snapshot.data.length && chain.cut.every((x, k) => x === snapshot.cut[k])) {
        // The same beads put back where and as fast as they were (their ids, links and contacts kept)
        const d = snapshot.data;
        for (let i = 0; i < chain.bodies.length; i++) {
            const o = i * 7, id = chain.bodies[i];
            B.b2Body_SetTransformXY(id, d[o], d[o + 1], d[o + 2], d[o + 3]);
            B.b2Body_SetLinearVelocityXY(id, d[o + 4], d[o + 5]);
            B.b2Body_SetAngularVelocity(id, d[o + 6]);
        }
        chain.lastOk = false;
        readBeads(chain);
        return chain;
    }
    removeBeads(chain);
    return makeBeads(c, snapshot.settings, snapshot);
}

// The beads' state as one number list, for fingerprints (every chain, in the order made): place, turn, speed
export function beadNumbers() {
    const out = [];
    for (const chain of chains) {
        const s = snapshotBeads(chain);
        for (let i = 0; i < s.data.length; i++) out.push(s.data[i]);
        out.push(s.cut.filter(Boolean).length);
    }
    return out;
}

// Box2D's units → the game's, for a reader: speed px a step
export const BEAD_SPEED_TO_STEP = 1 / PER_SECOND;
