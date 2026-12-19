// The particle liquid's solver, in C for WebAssembly (docs/particle-liquids.md): js/dev/liquidlab/solver.js ported
// with 32-bit floats throughout (stage 0), then given bodies and a firmer, calmer liquid (stage 1). Built
// freestanding for wasm32 with no C library by dev/build-liquid.py into vendor/liquid/liquid.wasm;
// vendor/liquid/liquid.js loads it.
//
// One instance of the module is one liquid. A drop is a point with a speed. Each sub-step:
//   1. the drops are sorted into a grid one diameter wide, and every pair closer than a diameter is a contact with
//      a weight (1 touching centre to centre, 0 a diameter apart) and a normal;
//   2. each drop near a shape gets a contact with it the same way, the shape where its body will be at the end of
//      the sub-step;
//   3. a drop's weights add up to how crowded it is, and crowding over 1 is pressure, which pushes the pair apart;
//      static pressure, carried from step to step, adds what a column of liquid above a drop weighs (stage 1);
//   4. damping takes away the speed two drops (or a drop and a body) close at, a thick liquid also shares its speed
//      sideways (viscous), a beading one pulls its surface in (tensile), and grains only push apart (powder);
//   5. a drop whose path, seen from the shape as the shape moves, would enter a shape stops just outside it, and a
//      drop found inside a shape is put back out by the nearest side; then every drop moves.
// Every push between a drop and a body's shape is an impulse, and the body gets the opposite one: they are summed
// a body for the caller to give to Box2D.
// Lengths are px and times are physics steps (one step is 1/60 s), as in the game.
//
// Same result on every device: only + - * / and square roots on 32-bit floats, which WebAssembly defines to the
// last bit, no fused multiply-adds (the build passes -ffp-contract=off) and nothing from script but the inputs. A
// body's turn comes in as its cosine and sine.

typedef float f32;
typedef int i32;
typedef unsigned int u32;
typedef unsigned char u8;

#define EXPORT(name) __attribute__((export_name(#name)))
#define INF __builtin_inff()

static f32 sqrtf_(f32 v) { return __builtin_sqrtf(v); }
static f32 floorf_(f32 v) { return __builtin_floorf(v); }
static f32 ceilf_(f32 v) { return __builtin_ceilf(v); }
static f32 minf(f32 a, f32 b) { return a < b ? a : b; }
static f32 maxf(f32 a, f32 b) { return a > b ? a : b; }
static i32 mini(i32 a, i32 b) { return a < b ? a : b; }
static i32 maxi(i32 a, i32 b) { return a > b ? a : b; }

// A float's grid cell, 0 to count - 1: below 0 (or not a number) is 0, past the end the last
static i32 cellIndex(f32 v, i32 count) {
    if (!(v >= 1)) return 0;
    if (v >= (f32)count) return count - 1;
    return (i32)v;
}

// ---- Memory: a bump allocator over the module's linear memory, grown as needed ---------------------------------

extern u8 __heap_base;
static u32 heapTop;     // first free byte
static u32 shapeMark;   // where the shapes' arrays start, so new shapes reuse their space

static void *alloc(u32 bytes) {
    u32 at = (heapTop + 15u) & ~15u, end = at + bytes;
    u32 have = (u32)__builtin_wasm_memory_size(0) * 65536u;
    if (end > have) {
        u32 pages = (end - have + 65535u) / 65536u;
        if (__builtin_wasm_memory_grow(0, pages) < 0) __builtin_trap();
    }
    heapTop = end;
    u8 *p = (u8 *)at;
    for (u32 i = 0; i < bytes; i++) p[i] = 0;
    return p;
}
#define NEW(type, count) ((type *)alloc((u32)(count) * (u32)sizeof(type)))

// ---- Settings and state --------------------------------------------------------------------------------------

#define MIN_WEIGHT 1.0f      // crowding below this makes no pressure (LiquidFun's b2_minParticleWeight)
#define MAX_WEIGHT 5.0f      // b2_maxParticleWeight
#define POWDER_MIN 0.25f     // grains push apart past this weight (1 - b2_particleStride)
#define MAX_TENSION 0.5f     // b2_maxParticleForce
#define SLOP 0.1f            // px a stopped drop is left outside the edge it hit
#define SHAPE_CELL 32.0f     // px, the grid the shapes are sorted into
#define MAXK 16
#define MAXB 2048            // bodies
#define BODY_IN 11           // floats a body in: x, y, cos, sin, vx, vy, spin, centre x, centre y, 1/mass, 1/inertia
#define POLYGON 0
#define CIRCLE 1

static i32 maxDrops, n, steps, iterations;
static f32 airDrag;  // the share of its speed a drop loses to the air each step (the game's frictionAir); 0 in the lab
static f32 width, height, gravity, gravityX, pressure, maxPressure, damping, tensionPressure, tensionNormal, powderStrength;
static f32 D, inv, ox, oy;
static i32 cols, rows, cells;

// Stage 1's settings (lq_set): LiquidFun's static pressure, the mass of a drop of a kind of mass 1, and the calming
// of fast drops at the surface
static f32 staticStrength = 0.2f, staticRelaxation = 0.2f, maxStatic = 0.25f, dropMass = 1;
static i32 staticIterations = 0;
static f32 surfaceDamping = 0;   // share of a lone drop's speed above `calmSpeed` taken a sub-step
static f32 calmSpeed = 0;        // px a step
static f32 surfaceWeight = 1.0f; // a drop crowded less than this is at the surface
static f32 densityGain = 0;      // kept pressure gained a sub-step for each unit of crowding over restWeight
static f32 restWeight = 1.0f;    // the crowding a drop at rest in the liquid has
static f32 densityLeak = 0;      // share of its kept pressure a drop loses a sub-step
static i32 limitIterations = 0;  // passes of the density limit a sub-step (0: off)
static f32 limitWeight = 1.2f;   // the most crowding the limit lets a drop have
static f32 limitRelax = 0.5f;    // share of a pass's correction taken
static f32 limitSpeed = 1.0f;    // share of the correction that becomes speed (the rest only moves the drop)

static i32 *cellStart, *cursor, *cellOf, *sCell, *dropId, *sDropId;
static i32 nextId;
static f32 *x, *y, *vx, *vy, *sx, *sy, *svx, *svy, *sp, *ssp, *weight, *accum, *ax, *ay;
static f32 *om, *som;     // each drop's spin, radians a step (only grains spin: they roll on what they touch)
static f32 *clk, *sclk;   // each drop's clock: the part of a step it lives through (slowed time near a hole), 1 elsewhere
static i32 anyClock;      // some drop's clock isn't 1 (lq_set 18, from the game)
static u8 *kind, *skind;

static i32 capC, contacts, overflow;
static i32 *ca, *cb;
static f32 *cw, *cnx, *cny;
static i32 capB, bodyContacts;
static i32 *bi, *bbody;
static f32 *bw, *bnx, *bny;
static i32 hits;

static i32 K;
static f32 kMass[MAXK], kInvMass[MAXK], kViscous[MAXK], share[MAXK * MAXK], pairViscous[MAXK * MAXK];
static u8 kTensile[MAXK], kPowder[MAXK], kNoPressure[MAXK];
static f32 kSticks[MAXK]; // how hard a kind holds to the shapes it touches (lq_set_sticks): 0 for most
// Grains (lq_set_grain): a kind that is grains rests a grain's width from other grains and from shapes, and holds to
// them by friction, rather than being pushed by the liquid's pressure
static u8 kGrain[MAXK];
static f32 kGrainR[MAXK], kGrainMu[MAXK], kGrainRoll[MAXK];
static f32 kAir[MAXK];   // a kind's own air drag (lq_set_air: ash drifts), or below 0 for the liquid's (airDrag)
static f32 *lamN, *lamT, *lamR, *blamN, *blamT, *blamR;   // a sub-step's impulses so far, contact by contact (grains)
static f32 *gnx, *gny, *ggap, *bgap;     // a grain contact's normal and gap where the grains are now
static i32 *gList, *gbList;             // the grain contacts that may touch in this step (pairs, shapes)
static i32 grainIterations = 4;   // Gauss-Seidel passes over the grains' contacts a step
static i32 grainSub = 2;       // a grain's steps in each of the liquid's sub-steps (it meets impacts in finer steps)
static i32 grainSplit = 1;     // an overlap is undone by moving the grains, not by speed that stays with them
static f32 grainWarm = 1.0f;   // share of last sub-step's impulse a grain contact starts from (warm starting)
// Each grain contact's impulse at the end of a sub-step, kept for the next by the drops' ids (a pair: the lower id,
// the higher, and the impulse on the higher one's drop; a grain on a shape: its id, -1 - the shape, the impulse on
// the drop). Two hash tables, the last sub-step's and this one's; a slot counts only if its stamp is the table's.
static i32 wsSize, wsGen = 1, wsCur = 0;
static i32 *wsKa[2], *wsKb[2], *wsStamp[2];
static f32 *wsPx[2], *wsPy[2];
static i32 *bshape;
#define GRAIN_BETA 0.3f      // share of an overlap between grains undone a sub-step

// Bodies: the pose the last step ended at (0) and this step's (1), speeds, mass, and the impulses given to them
static i32 bodies;
static f32 bodyIn[MAXB * BODY_IN];
static f32 b0x[MAXB], b0y[MAXB], b0c[MAXB], b0s[MAXB], b1x[MAXB], b1y[MAXB], b1c[MAXB], b1s[MAXB];
static f32 bLcx[MAXB], bLcy[MAXB];                   // the centre of mass in the body's own frame
static f32 bVx[MAXB], bVy[MAXB], bAng[MAXB], bInvM[MAXB], bInvI[MAXB];
static f32 bImpulse[MAXB * 3];                       // x, y, turning: summed over the step
static u8 bKnown[MAXB], bMoving[MAXB];
// Where each body is at the start (a) and end (b) of the current sub-step, and its centre at the end
static f32 tax[MAXB], tay[MAXB], tac[MAXB], tas[MAXB], tbx[MAXB], tby[MAXB], tbc[MAXB], tbs[MAXB], tcx[MAXB], tcy[MAXB];

// Shapes: convex polygons and circles, each on a body (-1: on none, fixed in the world), in the body's own frame.
// A circle keeps its centre as its one vertex and its radius in SR.
static i32 shapes, shapeVerts, anyMoving, gridBuilt, needPlace;
static i32 *pStart, *sType, *sBody, *inHead;
static f32 *inData, *LX, *LY, *LNX, *LNY, *PX, *PY, *NX, *NY, *EL2, *SR, *minX, *minY, *maxX, *maxY;
static i32 gcols, grows, gcap;
static f32 gox, goy;
static i32 *gStart, *gFill, *gItems;

static void setShapesEmpty(void);

// Called once, first: the world's size and the liquid's settings (solver.js's constructor options)
EXPORT(lq_init)
void lq_init(i32 max, f32 w, f32 h, f32 r, f32 g, i32 iters, f32 press, f32 maxPress, f32 damp, f32 tensP, f32 tensN, f32 powder) {
    heapTop = (u32)&__heap_base;
    maxDrops = max; width = w; height = h; gravity = g; gravityX = 0; airDrag = 0; anyClock = 0; iterations = iters;
    pressure = press; maxPressure = maxPress; damping = damp; tensionPressure = tensP; tensionNormal = tensN; powderStrength = powder;
    D = r * 2; inv = 1 / D;
    n = 0; steps = 0; contacts = 0; bodyContacts = 0; overflow = 0; hits = 0; bodies = 0;
    // The grid reaches past the world, so a splash over the top or a drop on its way out is still sorted
    ox = -D * 4;
    oy = -400;
    cols = (i32)ceilf_((w - ox * 2) * inv);
    rows = (i32)ceilf_((h - oy + D * 4) * inv);
    cells = cols * rows;
    cellStart = NEW(i32, cells + 1); cursor = NEW(i32, cells + 1);
    x = NEW(f32, max); y = NEW(f32, max); vx = NEW(f32, max); vy = NEW(f32, max); sp = NEW(f32, max);
    sx = NEW(f32, max); sy = NEW(f32, max); svx = NEW(f32, max); svy = NEW(f32, max); ssp = NEW(f32, max);
    kind = NEW(u8, max); skind = NEW(u8, max);
    clk = NEW(f32, max); sclk = NEW(f32, max); om = NEW(f32, max); som = NEW(f32, max);
    cellOf = NEW(i32, max); sCell = NEW(i32, max);
    dropId = NEW(i32, max); sDropId = NEW(i32, max); nextId = 0;
    weight = NEW(f32, max); accum = NEW(f32, max); ax = NEW(f32, max); ay = NEW(f32, max);
    capC = max * 12;
    ca = NEW(i32, capC); cb = NEW(i32, capC); cw = NEW(f32, capC); cnx = NEW(f32, capC); cny = NEW(f32, capC);
    lamN = NEW(f32, capC); lamT = NEW(f32, capC); lamR = NEW(f32, capC);
    gnx = NEW(f32, capC); gny = NEW(f32, capC); ggap = NEW(f32, capC); gList = NEW(i32, capC);
    capB = max * 4;
    bi = NEW(i32, capB); bbody = NEW(i32, capB); bw = NEW(f32, capB); bnx = NEW(f32, capB); bny = NEW(f32, capB);
    blamN = NEW(f32, capB); blamT = NEW(f32, capB); blamR = NEW(f32, capB); bgap = NEW(f32, capB); gbList = NEW(i32, capB); bshape = NEW(i32, capB);
    wsSize = 1024;
    while (wsSize < max * 4) wsSize *= 2;
    for (i32 t = 0; t < 2; t++) {
        wsKa[t] = NEW(i32, wsSize); wsKb[t] = NEW(i32, wsSize); wsStamp[t] = NEW(i32, wsSize);
        wsPx[t] = NEW(f32, wsSize); wsPy[t] = NEW(f32, wsSize);
    }
    wsGen = 1; wsCur = 0;
    gox = ox; goy = oy;
    gcols = (i32)ceilf_((w - gox * 2) / SHAPE_CELL);
    grows = (i32)ceilf_((h - goy + D * 4) / SHAPE_CELL);
    gStart = NEW(i32, gcols * grows + 1); gFill = NEW(i32, gcols * grows + 1);
    K = 0;
    for (i32 k = 0; k < MAXK; k++) { kGrain[k] = 0; kGrainR[k] = 0; kGrainMu[k] = 0; kGrainRoll[k] = 0; kAir[k] = -1; kSticks[k] = 0; }
    shapeMark = heapTop;
    setShapesEmpty();
}

// Stage 1's settings: 0 static pressure strength, 1 its relaxation, 2 its iterations a sub-step (0: off), 3 the
// most static pressure, 4 a drop's mass (of a kind of mass 1), 5 surface damping, 6 calm speed, 7 surface weight
EXPORT(lq_set)
void lq_set(i32 which, f32 v) {
    switch (which) {
        case 0: staticStrength = v; break;
        case 1: staticRelaxation = v; break;
        case 2: staticIterations = (i32)v; break;
        case 3: maxStatic = v; break;
        case 4: dropMass = v; break;
        case 5: surfaceDamping = v; break;
        case 6: calmSpeed = v; break;
        case 7: surfaceWeight = v; break;
        case 8: densityGain = v; break;
        case 9: restWeight = v; break;
        case 10: densityLeak = v; break;
        case 11: limitIterations = (i32)v; break;
        case 12: limitWeight = v; break;
        case 13: limitRelax = v; break;
        case 14: limitSpeed = v; break;
        case 15: gravityX = v; break;   // (the game's gravity can point any way: 15 across, 16 down)
        case 16: gravity = v; break;
        case 17: airDrag = v; break;
        case 18: anyClock = v != 0; break;
        case 19: grainIterations = (i32)v; break;
        case 20: grainWarm = v; break;
        case 21: grainSplit = v != 0; break;
        case 22: grainSub = (i32)v; break;
        default: break;
    }
    for (i32 k = 0; k < K; k++) kInvMass[k] = 1 / (kMass[k] * dropMass);
}

// A sticky kind (tar): it is slowed to the speed of a shape it touches as a drop of viscosity `sticks` would be,
// however thick it is between its own drops (viscosity near 1 there passes speeds back and forth until they blow up)
EXPORT(lq_set_sticks)
void lq_set_sticks(i32 k, f32 sticks) {
    if (k < 0 || k >= MAXK) return;
    kSticks[k] = sticks;
}

// A kind of grains: each rests `radius` px from the centre of a grain it touches (the sum of their two) and from a
// shape's surface, and slides on them only past `friction` times how hard they press. After lq_set_kind.
EXPORT(lq_set_grain)
void lq_set_grain(i32 k, f32 radius, f32 friction) {
    if (k < 0 || k >= MAXK) return;
    kGrain[k] = radius > 0 ? 1 : 0;
    kGrainR[k] = radius; kGrainMu[k] = friction;
    if (kGrain[k]) kNoPressure[k] = 1;
}

// A kind of grains' own air drag, the share of its speed and spin it loses a step (the game's frictionAir), in
// place of the liquid's. After lq_set_grain.
EXPORT(lq_set_air)
void lq_set_air(i32 k, f32 air) {
    if (k < 0 || k >= MAXK) return;
    kAir[k] = air;
}

// How hard a kind of grains resists rolling: the most turning a contact takes from it is `roll` times its radius
// times how hard it presses (Box2D's rolling resistance, which the game's body grains had)
EXPORT(lq_set_grain_roll)
void lq_set_grain_roll(i32 k, f32 roll) {
    if (k < 0 || k >= MAXK) return;
    kGrainRoll[k] = roll;
}

// A kind of drop: index k (in order from 0), its mass, viscosity, and whether it beads (tensile) or is a powder
EXPORT(lq_set_kind)
void lq_set_kind(i32 k, f32 mass, f32 viscous, i32 tensile, i32 powder) {
    if (k < 0 || k >= MAXK) return;
    kMass[k] = mass; kViscous[k] = viscous; kTensile[k] = tensile ? 1 : 0; kPowder[k] = powder ? 1 : 0;
    kNoPressure[k] = (tensile || powder) ? 1 : 0;
    kInvMass[k] = 1 / (mass * dropMass);
    if (k + 1 > K) K = k + 1;
    // How a push between two drops is shared by their masses (1 and 1 for equal ones)
    for (i32 a = 0; a < K; a++) for (i32 b = 0; b < K; b++) {
        share[a * MAXK + b] = (2 * kMass[b]) / (kMass[a] + kMass[b]);
        pairViscous[a * MAXK + b] = maxf(kViscous[a], kViscous[b]);
    }
}

// ---- Bodies -----------------------------------------------------------------------------------------------------
// Every step, before lq_step: the bodies' state as Box2D left it, BODY_IN floats each at lq_ptr(9), then
// lq_bodies(count). Speeds are px and radians a step. A static body has 1/mass and 1/inertia 0 (and may still move,
// as a kinematic one does). A body seen for the first time (or after lq_body_reset) starts the step where it ends.

EXPORT(lq_bodies)
void lq_bodies(i32 count) {
    if (count > MAXB) count = MAXB;
    for (i32 b = bodies; b < count; b++) bKnown[b] = 0;
    bodies = count;
    for (i32 b = 0; b < count; b++) if (!bKnown[b]) needPlace = 1;
    anyMoving = 0;
    for (i32 b = 0; b < count; b++) {
        const f32 *in = bodyIn + b * BODY_IN;
        f32 px = in[0], py = in[1], c = in[2], s = in[3];
        if (bKnown[b]) { b0x[b] = b1x[b]; b0y[b] = b1y[b]; b0c[b] = b1c[b]; b0s[b] = b1s[b]; }
        else { b0x[b] = px; b0y[b] = py; b0c[b] = c; b0s[b] = s; bKnown[b] = 1; }
        b1x[b] = px; b1y[b] = py; b1c[b] = c; b1s[b] = s;
        bMoving[b] = (b0x[b] != px || b0y[b] != py || b0c[b] != c || b0s[b] != s) ? 1 : 0;
        if (bMoving[b]) anyMoving = 1;
        bVx[b] = in[4]; bVy[b] = in[5]; bAng[b] = in[6];
        f32 dx = in[7] - px, dy = in[8] - py;
        bLcx[b] = c * dx + s * dy; bLcy[b] = -s * dx + c * dy;
        bInvM[b] = in[9]; bInvI[b] = in[10];
    }
}

// A body that jumped (a teleport, a new body in an old slot): its next step starts where it ends
EXPORT(lq_body_reset)
void lq_body_reset(i32 b) { if (b >= 0 && b < MAXB) { bKnown[b] = 0; needPlace = 1; } }

// A body's pose a share t of the way through the step, cosine and sine blended and made a unit again
static void poseAt(i32 b, f32 t, f32 *px, f32 *py, f32 *pc, f32 *ps) {
    if (!bMoving[b] || t >= 1) { *px = b1x[b]; *py = b1y[b]; *pc = b1c[b]; *ps = b1s[b]; return; }
    f32 c = b0c[b] + (b1c[b] - b0c[b]) * t, s = b0s[b] + (b1s[b] - b0s[b]) * t;
    f32 len = sqrtf_(c * c + s * s);
    if (len > 0) { c /= len; s /= len; } else { c = 1; s = 0; }
    *px = b0x[b] + (b1x[b] - b0x[b]) * t; *py = b0y[b] + (b1y[b] - b0y[b]) * t; *pc = c; *ps = s;
}

// ---- Shapes -----------------------------------------------------------------------------------------------------
// lq_shapes_begin(count, floats) returns where to write them: 3 i32 a shape (type, body, vertices), then at
// lq_shapes_input_data() the floats, shape after shape: a polygon's vertices x, y (convex, either winding), a
// circle's centre x, y and radius. On a body they are in its own frame (Box2D's local coordinates); on none (-1),
// in the world's. lq_shapes_end() takes them.

EXPORT(lq_shapes_begin)
u32 lq_shapes_begin(i32 count, i32 floats) {
    heapTop = shapeMark;
    shapes = count; shapeVerts = floats;   // (as many vertices as floats, at most)
    inHead = NEW(i32, count * 3 + 1);
    inData = NEW(f32, floats + 2);
    return (u32)inHead;
}

EXPORT(lq_shapes_input_data)
u32 lq_shapes_input_data(void) { return (u32)inData; }

static void placeShapes(f32 t, i32 all);

EXPORT(lq_shapes_end)
void lq_shapes_end(void) {
    i32 count = shapes, verts = shapeVerts;
    pStart = NEW(i32, count + 1); sType = NEW(i32, count + 1); sBody = NEW(i32, count + 1);
    LX = NEW(f32, verts + 1); LY = NEW(f32, verts + 1); LNX = NEW(f32, verts + 1); LNY = NEW(f32, verts + 1);
    PX = NEW(f32, verts + 1); PY = NEW(f32, verts + 1); NX = NEW(f32, verts + 1); NY = NEW(f32, verts + 1); EL2 = NEW(f32, verts + 1);
    SR = NEW(f32, count + 1);
    minX = NEW(f32, count + 1); minY = NEW(f32, count + 1); maxX = NEW(f32, count + 1); maxY = NEW(f32, count + 1);
    i32 at = 0, src = 0;
    for (i32 p = 0; p < count; p++) {
        i32 type = inHead[p * 3], body = inHead[p * 3 + 1], m = inHead[p * 3 + 2];
        sType[p] = type; sBody[p] = body < MAXB ? body : -1;
        pStart[p] = at;
        f32 *v = inData + src;
        if (type == CIRCLE) {
            LX[at] = v[0]; LY[at] = v[1]; SR[p] = v[2];
            at++; src += 3;
            continue;
        }
        f32 area = 0;
        for (i32 i = 0; i < m; i++) {
            i32 j = i + 1 < m ? i + 1 : 0;
            area += v[i * 2] * v[j * 2 + 1] - v[j * 2] * v[i * 2 + 1];
        }
        i32 reverse = area < 0;   // area >= 0: clockwise on a screen with y down, as wanted
        for (i32 i = 0; i < m; i++) {
            i32 ia = reverse ? m - 1 - i : i, ib = reverse ? (ia > 0 ? ia - 1 : m - 1) : (i + 1 < m ? i + 1 : 0);
            f32 axv = v[ia * 2], ayv = v[ia * 2 + 1], bxv = v[ib * 2], byv = v[ib * 2 + 1];
            f32 ex = bxv - axv, ey = byv - ayv, len = sqrtf_(ex * ex + ey * ey);
            if (len == 0) len = 1;
            LX[at] = axv; LY[at] = ayv;
            LNX[at] = ey / len; LNY[at] = -ex / len;
            EL2[at] = ex * ex + ey * ey;
            at++;
        }
        src += m * 2;
    }
    pStart[count] = at;
    gItems = 0; gcap = 0; gridBuilt = 0; needPlace = 1;
}

static void setShapesEmpty(void) {
    lq_shapes_begin(0, 0);
    lq_shapes_end();
}

// Puts every shape whose body moves (all of them when `all`) where its body is a share t through the step
static void placeShapes(f32 t, i32 all) {
    for (i32 p = 0; p < shapes; p++) {
        i32 b = sBody[p];
        if (!all && (b < 0 || !bMoving[b])) continue;
        f32 bx = 0, by = 0, c = 1, s = 0;
        if (b >= 0 && b < bodies) poseAt(b, t, &bx, &by, &c, &s);
        for (i32 k = pStart[p], en = pStart[p + 1]; k < en; k++) {
            PX[k] = bx + c * LX[k] - s * LY[k]; PY[k] = by + s * LX[k] + c * LY[k];
            NX[k] = c * LNX[k] - s * LNY[k]; NY[k] = s * LNX[k] + c * LNY[k];
        }
    }
}

// The box a shape covers between the step's start and its end, into minX..maxY
static void sweptBox(i32 p) {
    f32 x0 = INF, y0 = INF, x1 = -INF, y1 = -INF;
    i32 b = sBody[p];
    i32 ends = (b >= 0 && b < bodies && bMoving[b]) ? 2 : 1;
    for (i32 e = 0; e < ends; e++) {
        f32 bx = 0, by = 0, c = 1, s = 0;
        if (b >= 0 && b < bodies) {
            if (e == 0) { bx = b1x[b]; by = b1y[b]; c = b1c[b]; s = b1s[b]; }
            else { bx = b0x[b]; by = b0y[b]; c = b0c[b]; s = b0s[b]; }
        }
        for (i32 k = pStart[p], en = pStart[p + 1]; k < en; k++) {
            f32 wx = bx + c * LX[k] - s * LY[k], wy = by + s * LX[k] + c * LY[k];
            f32 r = sType[p] == CIRCLE ? SR[p] : 0;
            x0 = minf(x0, wx - r); y0 = minf(y0, wy - r); x1 = maxf(x1, wx + r); y1 = maxf(y1, wy + r);
        }
    }
    minX[p] = x0; minY[p] = y0; maxX[p] = x1; maxY[p] = y1;
}

// The shapes near each cell of a coarse grid: those within two diameters of where they are during the step, as far
// as a drop can be from a shape it touches or reaches in a sub-step. Two passes: count each cell's shapes, then fill
// the cells in the order of the shapes. Built again only when a body moved.
static void buildShapeGrid(void) {
    if (gridBuilt && !anyMoving) return;
    gridBuilt = 1;
    for (i32 p = 0; p < shapes; p++) sweptBox(p);
    const f32 G = SHAPE_CELL, reach = D * 2;
    i32 gcells = gcols * grows;
    for (i32 c = 0; c <= gcells; c++) gFill[c] = 0;
    for (i32 pass = 0; pass < 2; pass++) {
        if (pass == 1) {
            i32 total = 0;
            for (i32 c = 0; c < gcells; c++) { i32 k = gFill[c]; gStart[c] = total; gFill[c] = total; total += k; }
            gStart[gcells] = total;
            if (total + 1 > gcap) {
                // Grows into fresh memory past the shapes' arrays (given back when the shapes are set again)
                gcap = (total + 1) * 2;
                gItems = NEW(i32, gcap);
            }
        }
        for (i32 p = 0; p < shapes; p++) {
            i32 cx0 = maxi(0, (i32)floorf_((minX[p] - reach - gox) / G)), cx1 = mini(gcols - 1, (i32)floorf_((maxX[p] + reach - gox) / G));
            i32 cy0 = maxi(0, (i32)floorf_((minY[p] - reach - goy) / G)), cy1 = mini(grows - 1, (i32)floorf_((maxY[p] + reach - goy) / G));
            for (i32 cy = cy0; cy <= cy1; cy++) for (i32 cx = cx0; cx <= cx1; cx++) {
                i32 c = cy * gcols + cx;
                if (pass == 0) gFill[c]++;
                else gItems[gFill[c]++] = p;
            }
        }
    }
}

// ---- Drops ------------------------------------------------------------------------------------------------------
// A drop's id never changes while it lives (the sort moves drops every sub-step): everything kept about a drop
// elsewhere is found by its id. Ids count up from 0 and are not reused.

// Adds a drop: its id, or -1 when the liquid is full
EXPORT(lq_add)
i32 lq_add(f32 px, f32 py, f32 pvx, f32 pvy, i32 k) {
    if (n >= maxDrops) return -1;
    i32 i = n++;
    x[i] = px; y[i] = py; vx[i] = pvx; vy[i] = pvy; kind[i] = (u8)k; sp[i] = 0; clk[i] = 1; om[i] = 0; dropId[i] = nextId++;
    return dropId[i];
}

EXPORT(lq_clear)
void lq_clear(void) { n = 0; steps = 0; nextId = 0; wsGen += 2; }   // (ids start again: no impulse carries over)

// Takes away the drop at index i (its place in the arrays now): the last drop takes its place
EXPORT(lq_remove_at)
void lq_remove_at(i32 i) {
    if (i < 0 || i >= n) return;
    i32 m = --n;
    x[i] = x[m]; y[i] = y[m]; vx[i] = vx[m]; vy[i] = vy[m]; sp[i] = sp[m]; kind[i] = kind[m]; clk[i] = clk[m]; om[i] = om[m]; dropId[i] = dropId[m];
}

// The next id lq_add gives (the game numbers its drops' objects by id), and setting it (a reload of saved drops)
EXPORT(lq_next_id)
i32 lq_next_id(void) { return nextId; }

// ---- A step's parts ---------------------------------------------------------------------------------------------

// Puts the drops in the order of their grid cells (a counting sort), so the drops of a cell lie together
EXPORT(lq_sort)
void lq_sort(void) {
    for (i32 c = 0; c <= cells; c++) cellStart[c] = 0;
    for (i32 i = 0; i < n; i++) {
        i32 cx = cellIndex((x[i] - ox) * inv, cols), cy = cellIndex((y[i] - oy) * inv, rows);
        i32 c = cy * cols + cx;
        cellOf[i] = c;
        cellStart[c + 1]++;
    }
    for (i32 c = 0; c < cells; c++) cellStart[c + 1] += cellStart[c];
    for (i32 c = 0; c <= cells; c++) cursor[c] = cellStart[c];
    for (i32 i = 0; i < n; i++) {
        i32 c = cellOf[i], k = cursor[c]++;
        sx[k] = x[i]; sy[k] = y[i]; svx[k] = vx[i]; svy[k] = vy[i]; ssp[k] = sp[i]; skind[k] = kind[i]; sclk[k] = clk[i]; som[k] = om[i]; sCell[k] = c;
        sDropId[k] = dropId[i];
    }
    f32 *t;
    t = x; x = sx; sx = t;   t = y; y = sy; sy = t;   t = vx; vx = svx; svx = t;   t = vy; vy = svy; svy = t;
    t = sp; sp = ssp; ssp = t;   t = clk; clk = sclk; sclk = t;   t = om; om = som; som = t;
    u8 *tk = kind; kind = skind; skind = tk;
    i32 *tc = cellOf; cellOf = sCell; sCell = tc;
    tc = dropId; dropId = sDropId; sDropId = tc;
}

EXPORT(lq_find_contacts)
void lq_find_contacts(void) {
    const f32 D2 = D * D;
    i32 m = 0;
    for (i32 i = 0; i < n; i++) {
        i32 c = cellOf[i], cx = c % cols;
        f32 xi = x[i], yi = y[i];
        // Two runs of later drops: the rest of this cell and the cell to the right, then the three cells below
        for (i32 pass = 0; pass < 2; pass++) {
            i32 j, end;
            if (pass == 0) {
                j = i + 1;
                end = cellStart[cx + 1 < cols ? c + 2 : c + 1];
            } else {
                i32 below = c + cols;
                if (below >= cells) break;
                j = cellStart[cx > 0 ? below - 1 : below];
                end = cellStart[cx + 1 < cols ? below + 2 : below + 1];
            }
            for (; j < end; j++) {
                f32 dx = x[j] - xi, dy = y[j] - yi, d2 = dx * dx + dy * dy;
                if (d2 >= D2 || m >= capC) continue;
                f32 d = sqrtf_(d2);
                ca[m] = i; cb[m] = j; cw[m] = 1 - d * inv;
                if (d > 1e-6f) { cnx[m] = dx / d; cny[m] = dy / d; } else { cnx[m] = 0; cny[m] = 1; }
                m++;
            }
        }
    }
    contacts = m;
    if (m >= capC) overflow = 1;
}

static i32 shapeCell(f32 xi, f32 yi) {
    const f32 invG = 1 / SHAPE_CELL;
    i32 gx = cellIndex((xi - gox) * invG, gcols), gy = cellIndex((yi - goy) * invG, grows);
    return gy * gcols + gx;
}

// Each drop against each shape near it, the shape where it is at the end of the sub-step (PX, PY, NX, NY)
EXPORT(lq_find_shape_contacts)
void lq_find_shape_contacts(void) {
    i32 m = 0;
    if (shapes > 0) {
        for (i32 i = 0; i < n; i++) {
            f32 xi = x[i], yi = y[i];
            i32 g = shapeCell(xi, yi);
            for (i32 q = gStart[g], qe = gStart[g + 1]; q < qe; q++) {
                i32 p = gItems[q];
                if (xi < minX[p] - D || xi > maxX[p] + D || yi < minY[p] - D || yi > maxY[p] + D) continue;
                i32 s = pStart[p], en = pStart[p + 1];
                f32 nx, ny, d;
                if (sType[p] == CIRCLE) {
                    f32 dx = xi - PX[s], dy = yi - PY[s], dist = sqrtf_(dx * dx + dy * dy);
                    d = dist - SR[p];
                    if (d >= D) continue;
                    if (dist > 1e-6f) { nx = dx / dist; ny = dy / dist; } else { nx = 0; ny = -1; }
                } else {
                    f32 best = -INF;
                    i32 e = s;
                    for (i32 k = s; k < en; k++) {
                        f32 sep = (xi - PX[k]) * NX[k] + (yi - PY[k]) * NY[k];
                        if (sep > best) { best = sep; e = k; }
                    }
                    if (best >= D) continue;
                    nx = NX[e]; ny = NY[e]; d = best;
                    if (best > 0) {
                        // Outside: nearest to the edge itself, or past one of its ends, to that corner
                        i32 e2 = e + 1 < en ? e + 1 : s;
                        f32 t = (xi - PX[e]) * (PX[e2] - PX[e]) + (yi - PY[e]) * (PY[e2] - PY[e]);
                        if (t < 0 || t > EL2[e]) {
                            i32 cc = t < 0 ? e : e2;
                            f32 dx = xi - PX[cc], dy = yi - PY[cc];
                            d = sqrtf_(dx * dx + dy * dy);
                            if (d >= D) continue;
                            if (d > 1e-6f) { nx = dx / d; ny = dy / d; }
                        }
                    }
                }
                if (m >= capB) continue;
                bi[m] = i; bbody[m] = sBody[p]; bshape[m] = p; bw[m] = minf(1 - d * inv, 2); bnx[m] = -nx; bny[m] = -ny;
                m++;
            }
        }
    }
    bodyContacts = m;
}

// ---- Drops and bodies: speeds and impulses ----------------------------------------------------------------------

// The speed of body b's surface at (px, py), as it is during the sub-step
static void surfaceSpeed(i32 b, f32 px, f32 py, f32 *ux, f32 *uy) {
    if (b < 0 || b >= bodies) { *ux = 0; *uy = 0; return; }
    *ux = bVx[b] - bAng[b] * (py - tcy[b]);
    *uy = bVy[b] + bAng[b] * (px - tcx[b]);
}

// 1 / the mass a push along (nx, ny) at (px, py) meets: the drop's and the body's together
static f32 invEffective(i32 b, f32 invDrop, f32 px, f32 py, f32 nx, f32 ny) {
    if (b < 0 || b >= bodies) return invDrop;
    f32 rn = (px - tcx[b]) * ny - (py - tcy[b]) * nx;
    return invDrop + bInvM[b] + bInvI[b] * rn * rn;
}

// Gives body b the impulse (jx, jy) at (px, py): its speed changes at once (later contacts in the sub-step see
// it) and the impulse is summed for the caller
static void pushBody(i32 b, f32 jx, f32 jy, f32 px, f32 py) {
    if (b < 0 || b >= bodies) return;
    f32 turn = (px - tcx[b]) * jy - (py - tcy[b]) * jx;
    bImpulse[b * 3] += jx; bImpulse[b * 3 + 1] += jy; bImpulse[b * 3 + 2] += turn;
    bVx[b] += bInvM[b] * jx; bVy[b] += bInvM[b] * jy; bAng[b] += bInvI[b] * turn;
}

// Grains: each pair of grains touching, and each grain touching a shape, is a contact that keeps them a grain's width
// apart and lets them slide on each other only past friction times how hard they press (Coulomb's). Gauss-Seidel
// passes over the sub-step's contacts, each with its impulses so far (normal at least 0, sliding within friction of
// it), so a heap's weight reaches the floor. A body takes the other side of every push, its turning counted.
static u32 wsHash(i32 a, i32 b) { return ((u32)a * 73856093u ^ (u32)b * 19349663u) & (u32)(wsSize - 1); }

// Last sub-step's impulse for the contact keyed (a, b): 1 and (px, py) if it had one
static i32 wsFind(i32 a, i32 b, f32 *px, f32 *py) {
    const i32 t = wsCur ^ 1, stamp = wsGen - 1;
    u32 h = wsHash(a, b);
    for (i32 k = 0; k < 16; k++, h = (h + 1) & (u32)(wsSize - 1)) {
        if (wsStamp[t][h] != stamp) return 0;
        if (wsKa[t][h] == a && wsKb[t][h] == b) { *px = wsPx[t][h]; *py = wsPy[t][h]; return 1; }
    }
    return 0;
}

static void wsKeep(i32 a, i32 b, f32 px, f32 py) {
    const i32 t = wsCur, stamp = wsGen;
    u32 h = wsHash(a, b);
    for (i32 k = 0; k < 16; k++, h = (h + 1) & (u32)(wsSize - 1)) {
        if (wsStamp[t][h] == stamp && !(wsKa[t][h] == a && wsKb[t][h] == b)) continue;
        wsStamp[t][h] = stamp; wsKa[t][h] = a; wsKb[t][h] = b; wsPx[t][h] = px; wsPy[t][h] = py;
        return;
    }
}

static f32 clampf(f32 v, f32 most) { return v > most ? most : v < -most ? -most : v; }

static void grainStep(f32 dt) {
    const i32 C = contacts, B = bodyContacts;
    const f32 invDt = 1 / dt;
    // Where the grains are now: each pair's normal and gap, and each grain's gap to a shape (moved along its normal
    // by how far the grain has come since the sub-step began: ax, ay)
    // Only those that may touch in this step go on: closer than they can close in it (at twice their speeds now,
    // and a pixel), as Box2D keeps only contacts within its speculative distance. A grain's neighbours within the
    // liquid's reach (a drop's diameter) are mostly not touching it.
    i32 G = 0, GB = 0;
    for (i32 c = 0; c < C; c++) {
        i32 a = ca[c], b = cb[c], ka = kind[a], kb = kind[b];
        if (!kGrain[ka] || !kGrain[kb]) continue;
        f32 dx = x[b] - x[a], dy = y[b] - y[a], d = sqrtf_(dx * dx + dy * dy);
        f32 gap = d - (kGrainR[ka] + kGrainR[kb]);
        f32 reach = 2 * dt * (sqrtf_(vx[a] * vx[a] + vy[a] * vy[a]) + sqrtf_(vx[b] * vx[b] + vy[b] * vy[b])) + 1;
        if (gap > reach) continue;
        if (d > 1e-6f) { gnx[c] = dx / d; gny[c] = dy / d; } else { gnx[c] = cnx[c]; gny[c] = cny[c]; }
        ggap[c] = gap;
        gList[G++] = c;
    }
    for (i32 c = 0; c < B; c++) {
        i32 a = bi[c], k = kind[a];
        if (!kGrain[k]) continue;
        f32 gap = (1 - bw[c]) * D - kGrainR[k] - ((x[a] - ax[a]) * bnx[c] + (y[a] - ay[a]) * bny[c]);
        // (and the body's speed, up to a drop's diameter a step)
        if (gap > 2 * dt * (sqrtf_(vx[a] * vx[a] + vy[a] * vy[a]) + D) + 1) continue;
        bgap[c] = gap;
        gbList[GB++] = c;
    }
    // (the air slows a grain's spin as it slows its speed: Box2D's angular damping, which body grains had)
    for (i32 i = 0; i < n; i++) {
        u8 k = kind[i];
        if (!kGrain[k]) continue;
        f32 air = kAir[k] >= 0 ? kAir[k] : airDrag;
        if (air > 0) om[i] *= 1 - air * dt;
    }
    // A grain is a disc: 1 / its turning inertia is 2 / (mass r²). Sliding at a contact is the two surfaces' speeds
    // there, spin included, so friction can be met by rolling; rolling is held only by the rolling resistance.
    // Warm starting: each contact begins with the impulse it ended last sub-step with (within friction of it).
    for (i32 q = 0; q < G; q++) {
        i32 c = gList[q];
        lamN[c] = 0; lamT[c] = 0; lamR[c] = 0;
        i32 a = ca[c], b = cb[c], ka = kind[a], kb = kind[b];
        if (grainWarm <= 0) continue;
        i32 ia_ = dropId[a], ib_ = dropId[b];
        f32 px, py;
        if (!wsFind(ia_ < ib_ ? ia_ : ib_, ia_ < ib_ ? ib_ : ia_, &px, &py)) continue;
        if (ia_ > ib_) { px = -px; py = -py; }   // (now the impulse on b)
        f32 nx = gnx[c], ny = gny[c], tx = -ny, ty = nx, ra = kGrainR[ka], rb = kGrainR[kb];
        f32 l = maxf((px * nx + py * ny) * grainWarm, 0);
        f32 lt = clampf((px * tx + py * ty) * grainWarm, 0.5f * (kGrainMu[ka] + kGrainMu[kb]) * l);
        lamN[c] = l; lamT[c] = lt;
        f32 jx = l * nx + lt * tx, jy = l * ny + lt * ty, ia = kInvMass[ka], ib = kInvMass[kb];
        vx[a] -= jx * ia; vy[a] -= jy * ia; vx[b] += jx * ib; vy[b] += jy * ib;
        om[a] -= 2 * ia * lt / ra; om[b] -= 2 * ib * lt / rb;
    }
    for (i32 q = 0; q < GB; q++) {
        i32 c = gbList[q];
        blamN[c] = 0; blamT[c] = 0; blamR[c] = 0;
        i32 a = bi[c], k = kind[a];
        if (grainWarm <= 0) continue;
        f32 px, py;
        if (!wsFind(dropId[a], -1 - bshape[c], &px, &py)) continue;
        f32 nx = -bnx[c], ny = -bny[c], tx = -ny, ty = nx, ra = kGrainR[k];
        f32 l = maxf((px * nx + py * ny) * grainWarm, 0), lt = clampf((px * tx + py * ty) * grainWarm, kGrainMu[k] * l);
        blamN[c] = l; blamT[c] = lt;
        f32 jx = l * nx + lt * tx, jy = l * ny + lt * ty, ia = kInvMass[k];
        vx[a] += jx * ia; vy[a] += jy * ia; om[a] -= 2 * ia * lt / ra;
        pushBody(bbody[c], -jx, -jy, x[a] - ra * nx, y[a] - ra * ny);
    }
    for (i32 it = 0; it < grainIterations; it++) {
        for (i32 q = 0; q < G; q++) {
            i32 c = gList[q], a = ca[c], b = cb[c], ka = kind[a], kb = kind[b];
            f32 ra = kGrainR[ka], rb = kGrainR[kb];
            f32 nx = gnx[c], ny = gny[c], gap = ggap[c];
            // (the speed they may close at: up to the gap in a sub-step, or apart by a share of an overlap)
            f32 want = gap < 0 ? (grainSplit ? 0 : -GRAIN_BETA * gap * invDt) : -gap * invDt;
            f32 ia = kInvMass[ka], ib = kInvMass[kb], m = 1 / (ia + ib);
            f32 vn = (vx[b] - vx[a]) * nx + (vy[b] - vy[a]) * ny;
            f32 old = lamN[c], l = maxf(old + (want - vn) * m, 0), dl = l - old;
            lamN[c] = l;
            vx[a] -= dl * ia * nx; vy[a] -= dl * ia * ny; vx[b] += dl * ib * nx; vy[b] += dl * ib * ny;
            // Sliding: the surfaces' speeds at the contact, a's at ra along n, b's at rb back along it
            f32 tx = -ny, ty = nx;
            f32 vt = (vx[b] - vx[a]) * tx + (vy[b] - vy[a]) * ty - om[a] * ra - om[b] * rb;
            f32 most = 0.5f * (kGrainMu[ka] + kGrainMu[kb]) * l;
            old = lamT[c];
            f32 lt = clampf(old - vt / (3 * (ia + ib)), most);
            dl = lt - old;
            lamT[c] = lt;
            vx[a] -= dl * ia * tx; vy[a] -= dl * ia * ty; vx[b] += dl * ib * tx; vy[b] += dl * ib * ty;
            om[a] -= 2 * ia * dl / ra; om[b] -= 2 * ib * dl / rb;
            // Rolling resistance: on their spins against each other
            f32 roll = 0.5f * (kGrainRoll[ka] + kGrainRoll[kb]);
            if (roll > 0) {
                f32 iia = 2 * ia / (ra * ra), iib = 2 * ib / (rb * rb);
                old = lamR[c];
                f32 lr = clampf(old - (om[b] - om[a]) / (iia + iib), roll * 0.5f * (ra + rb) * l);
                dl = lr - old;
                lamR[c] = lr;
                om[a] -= dl * iia; om[b] += dl * iib;
            }
        }
        for (i32 q = 0; q < GB; q++) {
            i32 c = gbList[q], a = bi[c], body = bbody[c], k = kind[a];
            f32 ra = kGrainR[k];
            f32 nx = -bnx[c], ny = -bny[c], gap = bgap[c];   // (n: out of the shape)
            f32 want = gap < 0 ? (grainSplit ? 0 : -GRAIN_BETA * gap * invDt) : -gap * invDt;
            f32 ia = kInvMass[k], ux, uy, px = x[a] - ra * nx, py = y[a] - ra * ny;
            surfaceSpeed(body, px, py, &ux, &uy);
            f32 vn = (vx[a] - ux) * nx + (vy[a] - uy) * ny;
            f32 old = blamN[c], l = maxf(old + (want - vn) / invEffective(body, ia, px, py, nx, ny), 0), dl = l - old;
            blamN[c] = l;
            vx[a] += dl * ia * nx; vy[a] += dl * ia * ny;
            pushBody(body, -dl * nx, -dl * ny, px, py);
            f32 tx = -ny, ty = nx;
            surfaceSpeed(body, px, py, &ux, &uy);
            f32 vt = (vx[a] - ux) * tx + (vy[a] - uy) * ty - om[a] * ra, most = kGrainMu[k] * l;
            old = blamT[c];
            f32 lt = clampf(old - vt / (invEffective(body, ia, px, py, tx, ty) + 2 * ia), most);
            dl = lt - old;
            blamT[c] = lt;
            vx[a] += dl * ia * tx; vy[a] += dl * ia * ty; om[a] -= 2 * ia * dl / ra;
            pushBody(body, -dl * tx, -dl * ty, px, py);
            if (kGrainRoll[k] > 0) {
                f32 iia = 2 * ia / (ra * ra), iib = body >= 0 && body < bodies ? bInvI[body] : 0;
                f32 wb = body >= 0 && body < bodies ? bAng[body] : 0;
                old = blamR[c];
                f32 lr = clampf(old - (om[a] - wb) / (iia + iib), kGrainRoll[k] * ra * l);
                dl = lr - old;
                blamR[c] = lr;
                om[a] += dl * iia;
                if (iib > 0) { bAng[body] -= dl * iib; bImpulse[body * 3 + 2] -= dl; }
            }
        }
    }
    // Overlaps: the grains moved apart by a share of them, sharing it by their masses, with no speed (split impulses)
    if (grainSplit) {
        for (i32 q = 0; q < G; q++) {
            i32 c = gList[q], a = ca[c], b = cb[c], ka = kind[a], kb = kind[b];
            f32 gap = ggap[c];
            if (gap >= 0) continue;
            f32 ia = kInvMass[ka], ib = kInvMass[kb], k = -GRAIN_BETA * gap / (ia + ib);
            x[a] -= k * ia * gnx[c]; y[a] -= k * ia * gny[c]; x[b] += k * ib * gnx[c]; y[b] += k * ib * gny[c];
        }
        for (i32 q = 0; q < GB; q++) {
            i32 c = gbList[q], a = bi[c];
            f32 gap = bgap[c];
            if (gap >= 0) continue;
            x[a] += GRAIN_BETA * gap * bnx[c]; y[a] += GRAIN_BETA * gap * bny[c];   // (out of the shape: along -bn)
        }
    }
    // Kept for the next sub-step
    for (i32 q = 0; q < G; q++) {
        i32 c = gList[q], a = ca[c], b = cb[c];
        if (lamN[c] == 0 && lamT[c] == 0) continue;
        f32 nx = gnx[c], ny = gny[c], jx = lamN[c] * nx - lamT[c] * ny, jy = lamN[c] * ny + lamT[c] * nx;
        i32 ia_ = dropId[a], ib_ = dropId[b];
        if (ia_ < ib_) wsKeep(ia_, ib_, jx, jy);
        else wsKeep(ib_, ia_, -jx, -jy);
    }
    for (i32 q = 0; q < GB; q++) {
        i32 c = gbList[q], a = bi[c];
        if (blamN[c] == 0 && blamT[c] == 0) continue;
        f32 nx = -bnx[c], ny = -bny[c];
        wsKeep(dropId[a], -1 - bshape[c], blamN[c] * nx - blamT[c] * ny, blamN[c] * ny + blamT[c] * nx);
    }
    wsGen++;
    wsCur ^= 1;
}

// The grains' part of a sub-step: grainSub steps of their own, each finding where they touch afresh, solving it and
// moving them (they leave lq_collide and lq_move out). Gravity, which lq_solve gave them for the whole sub-step, is
// given a share a step.
static void solveGrains(f32 dt, f32 g, f32 gx) {
    const i32 G = grainSub > 1 ? grainSub : 1;
    const f32 h = dt / (f32)G;
    for (i32 i = 0; i < n; i++) {
        u8 k = kind[i];
        if (!kGrain[k]) continue;
        f32 c = anyClock ? clk[i] : 1;
        ax[i] = x[i]; ay[i] = y[i];
        vx[i] -= gx * c; vy[i] -= g * c;
        // (a kind's own air in place of the liquid's, which lq_solve took: by the ratio of what each leaves)
        if (kAir[k] >= 0) {
            f32 was = 1 - airDrag * dt * c, keep = (1 - kAir[k] * dt * c) / (was > 0 ? was : 1);
            vx[i] *= keep; vy[i] *= keep;
        }
    }
    for (i32 s = 0; s < G; s++) {
        for (i32 i = 0; i < n; i++) {
            if (!kGrain[kind[i]]) continue;
            f32 c = anyClock ? clk[i] : 1;
            vx[i] += gx * c / (f32)G; vy[i] += g * c / (f32)G;
        }
        grainStep(h);
        for (i32 i = 0; i < n; i++) {
            if (!kGrain[kind[i]]) continue;
            f32 c = anyClock ? clk[i] : 1;
            x[i] += vx[i] * h * c; y[i] += vy[i] * h * c;
        }
    }
}

EXPORT(lq_solve)
void lq_solve(f32 dt) {
    const i32 C = contacts, B = bodyContacts;
    const f32 critical = D / dt;   // the speed at which a drop crosses its own diameter in a sub-step
    i32 anyViscous = 0, anyTensile = 0, anyPowder = 0, anyGrain = 0;
    for (i32 i = 0; i < n; i++) {
        weight[i] = 0;
        u8 k = kind[i];
        if (kGrain[k]) anyGrain = 1;
        if (kViscous[k] > 0 || kSticks[k] > 0) anyViscous = 1;
        if (kTensile[k]) anyTensile = 1;
        if (kPowder[k]) anyPowder = 1;
    }
    for (i32 c = 0; c < C; c++) { weight[ca[c]] += cw[c]; weight[cb[c]] += cw[c]; }
    for (i32 c = 0; c < B; c++) weight[bi[c]] += bw[c];

    if (anyViscous) {
        for (i32 c = 0; c < C; c++) {
            i32 a = ca[c], b = cb[c], ka = kind[a], kb = kind[b];
            f32 s = pairViscous[ka * MAXK + kb];
            if (s == 0) continue;
            f32 f = s * cw[c], fx = f * (vx[b] - vx[a]), fy = f * (vy[b] - vy[a]);
            f32 sa = share[ka * MAXK + kb], sb = share[kb * MAXK + ka];
            vx[a] += fx * sa; vy[a] += fy * sa; vx[b] -= fx * sb; vy[b] -= fy * sb;
        }
        for (i32 c = 0; c < B; c++) {
            i32 a = bi[c], body = bbody[c], k = kind[a];
            f32 s = kViscous[k] > kSticks[k] ? kViscous[k] : kSticks[k];
            if (s == 0) continue;
            f32 f = minf(s * bw[c], 1), ux, uy;
            surfaceSpeed(body, x[a], y[a], &ux, &uy);
            // (shared with the body by their masses, as the pressure is: a light body among heavy drops given the
            // drop's whole change at once was thrown faster each sub-step, lava with it. The body's share counts how
            // easily it turns about the drop as well, the most it can (along any way): a small piece in tar, given the
            // share its mass alone allowed, spun faster each sub-step until the drops round it flew off)
            f32 dvx = -f * (vx[a] - ux), dvy = -f * (vy[a] - uy), invBody = 0;
            if (body >= 0 && body < bodies && bInvM[body] > 0) {
                f32 rx = x[a] - tcx[body], ry = y[a] - tcy[body];
                invBody = bInvM[body] + bInvI[body] * (rx * rx + ry * ry);
            }
            if (invBody > 0) {
                f32 share = kInvMass[k] / (kInvMass[k] + invBody);
                dvx *= share; dvy *= share;
            }
            f32 m = kMass[k] * dropMass;
            vx[a] += dvx; vy[a] += dvy;
            pushBody(body, -m * dvx, -m * dvy, x[a], y[a]);
        }
    }
    if (anyPowder) {
        const f32 strength = powderStrength * critical;
        for (i32 c = 0; c < C; c++) {
            f32 w = cw[c];
            if (w <= POWDER_MIN) continue;
            i32 a = ca[c], b = cb[c], ka = kind[a], kb = kind[b];
            if (!kPowder[ka] && !kPowder[kb]) continue;
            f32 f = strength * (w - POWDER_MIN), sa = share[ka * MAXK + kb], sb = share[kb * MAXK + ka];
            vx[a] -= f * cnx[c] * sa; vy[a] -= f * cny[c] * sa; vx[b] += f * cnx[c] * sb; vy[b] += f * cny[c] * sb;
        }
    }
    if (anyTensile) {
        for (i32 i = 0; i < n; i++) { ax[i] = 0; ay[i] = 0; }
        for (i32 c = 0; c < C; c++) {
            i32 a = ca[c], b = cb[c];
            if (!kTensile[kind[a]] && !kTensile[kind[b]]) continue;
            f32 w = cw[c], f = (1 - w) * w;
            ax[a] -= f * cnx[c]; ay[a] -= f * cny[c]; ax[b] += f * cnx[c]; ay[b] += f * cny[c];
        }
        const f32 ps = tensionPressure * critical, ns = tensionNormal * critical, most = MAX_TENSION * critical;
        for (i32 c = 0; c < C; c++) {
            i32 a = ca[c], b = cb[c];
            if (!kTensile[kind[a]] && !kTensile[kind[b]]) continue;
            f32 h = weight[a] + weight[b], nx = cnx[c], ny = cny[c];
            f32 f = minf(ps * (h - 2) + ns * ((ax[b] - ax[a]) * nx + (ay[b] - ay[a]) * ny), most) * cw[c];
            vx[a] -= f * nx; vy[a] -= f * ny; vx[b] += f * nx; vy[b] += f * ny;
        }
    }

    const f32 g = gravity * dt, gx = gravityX * dt;
    if (anyClock) {
        // A slowed drop meets the air and gravity for only its part of the step (as a slowed body does)
        for (i32 i = 0; i < n; i++) {
            const f32 c = clk[i], keep = 1 - airDrag * dt * c;
            vx[i] = vx[i] * keep + gx * c;
            vy[i] = vy[i] * keep + g * c;
        }
    } else {
        if (airDrag > 0) {
            const f32 keep = 1 - airDrag * dt;
            for (i32 i = 0; i < n; i++) { vx[i] *= keep; vy[i] *= keep; }
        }
        if (gx != 0) for (i32 i = 0; i < n; i++) vx[i] += gx;
        for (i32 i = 0; i < n; i++) vy[i] += g;
    }

    // Static pressure (LiquidFun's b2_staticPressureParticle): a pressure each drop keeps from step to step and
    // relaxes toward the weighted mean of its neighbours' plus its own crowding, so the bottom of a pool bears the
    // pool's weight without being squeezed for it. Not for grains and beading drops.
    const f32 strength = pressure, most = maxPressure;
    if (staticIterations > 0) {
        for (i32 t = 0; t < staticIterations; t++) {
            for (i32 i = 0; i < n; i++) accum[i] = 0;
            for (i32 c = 0; c < C; c++) {
                i32 a = ca[c], b = cb[c];
                f32 w = cw[c];
                accum[a] += w * sp[b];
                accum[b] += w * sp[a];
            }
            for (i32 i = 0; i < n; i++) {
                if (kNoPressure[kind[i]]) { sp[i] = 0; continue; }
                f32 w = weight[i];
                f32 h = (accum[i] + staticStrength * (w - MIN_WEIGHT)) / (w + staticRelaxation);
                sp[i] = h < 0 ? 0 : h < maxStatic ? h : maxStatic;
            }
        }
    } else if (densityGain > 0) {
        // Kept pressure: grows while a drop is more crowded than at rest and shrinks while it is less, so at rest
        // every drop is as crowded as restWeight however deep it is, and its kept pressure carries the liquid above
        const f32 keep = 1 - densityLeak;
        for (i32 i = 0; i < n; i++) {
            if (kNoPressure[kind[i]]) { sp[i] = 0; continue; }
            f32 h = sp[i] * keep + densityGain * (weight[i] - restWeight);
            sp[i] = h < 0 ? 0 : h < maxStatic ? h : maxStatic;
        }
    } else {
        for (i32 i = 0; i < n; i++) sp[i] = 0;
    }

    // Pressure: crowding over the least weight, as a share of the most a sub-step can undo, plus the static pressure
    for (i32 i = 0; i < n; i++) {
        if (kNoPressure[kind[i]]) { accum[i] = 0; continue; }
        f32 w = weight[i];
        f32 h = strength * ((w < MAX_WEIGHT ? w : MAX_WEIGHT) - MIN_WEIGHT);
        accum[i] = (h <= 0 ? 0 : h < most ? h : most) + sp[i];
    }
    for (i32 c = 0; c < B; c++) {
        i32 a = bi[c], body = bbody[c], k = kind[a];
        if (kGrain[k]) continue;   // (grains rest on shapes by their own contacts: solveGrains)
        f32 w = bw[c], dv = critical * w * (accum[a] + strength * w);
        f32 nx = bnx[c], ny = bny[c], invDrop = kInvMass[k];
        // The impulse that would give the drop dv against a fixed shape, shared with the body by their masses
        f32 j = dv / invEffective(body, invDrop, x[a], y[a], nx, ny);
        vx[a] -= j * invDrop * nx; vy[a] -= j * invDrop * ny;
        pushBody(body, j * nx, j * ny, x[a], y[a]);
    }
    for (i32 c = 0; c < C; c++) {
        i32 a = ca[c], b = cb[c];
        f32 h = accum[a] + accum[b];
        if (h == 0) continue;
        f32 f = critical * cw[c] * h;
        i32 ka = kind[a], kb = kind[b];
        if (ka == kb) {
            vx[a] -= f * cnx[c]; vy[a] -= f * cny[c]; vx[b] += f * cnx[c]; vy[b] += f * cny[c];
        } else {
            f32 sa = share[ka * MAXK + kb], sb = share[kb * MAXK + ka];
            vx[a] -= f * cnx[c] * sa; vy[a] -= f * cny[c] * sa; vx[b] += f * cnx[c] * sb; vy[b] += f * cny[c] * sb;
        }
    }

    // Damping: the speed two drops (or a drop and a body's surface) close at, taken away by their weight or, when
    // fast, by up to half each
    const f32 linear = damping, quad = 1 / critical;
    for (i32 c = 0; c < B; c++) {
        i32 a = bi[c], body = bbody[c], k = kind[a];
        if (kGrain[k]) continue;
        f32 nx = bnx[c], ny = bny[c], ux, uy;
        surfaceSpeed(body, x[a], y[a], &ux, &uy);
        f32 vn = -((vx[a] - ux) * nx + (vy[a] - uy) * ny);
        if (vn >= 0) continue;
        f32 lin = linear * bw[c] < 1 ? linear * bw[c] : 1, q = -quad * vn, qq = q < 0.5f ? q : 0.5f;
        f32 dv = (lin > qq ? lin : qq) * vn, invDrop = kInvMass[k];
        f32 j = dv / invEffective(body, invDrop, x[a], y[a], nx, ny);
        vx[a] += j * invDrop * nx; vy[a] += j * invDrop * ny;
        pushBody(body, -j * nx, -j * ny, x[a], y[a]);
    }
    for (i32 c = 0; c < C; c++) {
        i32 a = ca[c], b = cb[c];
        if (kGrain[kind[a]] && kGrain[kind[b]]) continue;
        f32 nx = cnx[c], ny = cny[c];
        f32 vn = (vx[b] - vx[a]) * nx + (vy[b] - vy[a]) * ny;
        if (vn >= 0) continue;
        f32 lin = linear * cw[c], q = -quad * vn, qq = q < 0.5f ? q : 0.5f;
        f32 f = (lin > qq ? lin : qq) * vn;
        i32 ka = kind[a], kb = kind[b];
        if (ka == kb) {
            vx[a] += f * nx; vy[a] += f * ny; vx[b] -= f * nx; vy[b] -= f * ny;
        } else {
            f32 sa = share[ka * MAXK + kb], sb = share[kb * MAXK + ka];
            vx[a] += f * nx * sa; vy[a] += f * ny * sa; vx[b] -= f * nx * sb; vy[b] -= f * ny * sb;
        }
    }

    // Calmer splashes: a drop that has left the liquid (crowded less than a lone surface drop) loses a share of
    // its speed over calmSpeed, as spray loses speed to the air
    if (surfaceDamping > 0) {
        const f32 keep = 1 - surfaceDamping, calm2 = calmSpeed * calmSpeed;
        for (i32 i = 0; i < n; i++) {
            if (weight[i] >= surfaceWeight) continue;
            f32 v2 = vx[i] * vx[i] + vy[i] * vy[i];
            if (v2 <= calm2) continue;
            f32 v = sqrtf_(v2), s = (calmSpeed + (v - calmSpeed) * keep) / v;
            vx[i] *= s; vy[i] *= s;
        }
    }

    if (anyGrain) solveGrains(dt, g, gx);

    const f32 c2 = critical * critical;
    for (i32 i = 0; i < n; i++) {
        f32 v2 = vx[i] * vx[i] + vy[i] * vy[i];
        if (v2 > c2) { f32 s = critical / sqrtf_(v2); vx[i] *= s; vy[i] *= s; }
    }
}

// The density limit (after position-based fluids): where the drops are about to go, a drop crowded past
// limitWeight by the drops it touches is moved apart from them, in Jacobi passes over the sub-step's
// contacts, each pair sharing the correction by the two drops' excess. Speeds change to take the drops there.
// Only compression is undone, so it holds a deep pool up without pulling the surface in.
EXPORT(lq_limit_density)
void lq_limit_density(f32 dt) {
    if (limitIterations <= 0) return;
    const i32 C = contacts;
    const f32 D2 = D * D;
    // Where each drop would go, kept in the sort's spare arrays
    for (i32 i = 0; i < n; i++) { sx[i] = x[i] + vx[i] * dt; sy[i] = y[i] + vy[i] * dt; }
    for (i32 t = 0; t < limitIterations; t++) {
        for (i32 i = 0; i < n; i++) { weight[i] = 0; accum[i] = 0; }
        // Crowding where the drops would go, and the sum of squared gradients (each pair's is 1/D², so a count)
        for (i32 c = 0; c < C; c++) {
            i32 a = ca[c], b = cb[c];
            f32 dx = sx[b] - sx[a], dy = sy[b] - sy[a], d2 = dx * dx + dy * dy;
            if (d2 >= D2) { cw[c] = 0; continue; }
            f32 d = sqrtf_(d2), w = 1 - d * inv;
            cw[c] = w;
            if (d > 1e-6f) { cnx[c] = dx / d; cny[c] = dy / d; }
            weight[a] += w; weight[b] += w;
            accum[a] += 1; accum[b] += 1;
        }
        // lambda: how far (in units of D) the drop's neighbours must move apart for it to be at the limit
        for (i32 i = 0; i < n; i++) {
            f32 excess = weight[i] - limitWeight;
            accum[i] = (excess > 0 && !kNoPressure[kind[i]]) ? limitRelax * excess / (accum[i] + 1) : 0;
        }
        for (i32 c = 0; c < C; c++) {
            if (cw[c] == 0) continue;
            i32 a = ca[c], b = cb[c];
            f32 l = accum[a] + accum[b];
            if (l == 0) continue;
            f32 move = 0.5f * l * D;
            sx[a] -= move * cnx[c]; sy[a] -= move * cny[c]; sx[b] += move * cnx[c]; sy[b] += move * cny[c];
        }
    }
    // The correction, (s - (x + v dt)): a share limitSpeed of it as speed, the rest moving the drop now
    const f32 keep = 1 - limitSpeed;
    for (i32 i = 0; i < n; i++) {
        f32 cx = sx[i] - (x[i] + vx[i] * dt), cy = sy[i] - (y[i] + vy[i] * dt);
        vx[i] += limitSpeed * cx / dt; vy[i] += limitSpeed * cy / dt;
        x[i] += keep * cx; y[i] += keep * cy;
    }
}

// A drop's path this sub-step, seen from each shape near it as the shape moves (from its pose at the sub-step's
// start, a, to its end, b): if it enters the shape, the drop stops just outside the side it would cross, where that
// side is at the sub-step's end; if it is already inside, it goes back out by the nearest side. The drop's change of
// momentum goes to the body.
EXPORT(lq_collide)
void lq_collide(f32 dt) {
    hits = 0;
    if (shapes == 0) return;
    for (i32 i = 0; i < n; i++) {
        if (kGrain[kind[i]]) continue;   // (grains keep off shapes by their own contacts, and have moved)
        f32 xi = x[i], yi = y[i];
        i32 g = shapeCell(xi, yi);
        for (i32 q = gStart[g], qe = gStart[g + 1]; q < qe; q++) {
            i32 p = gItems[q];
            if (xi < minX[p] - D || xi > maxX[p] + D || yi < minY[p] - D || yi > maxY[p] + D) continue;
            i32 body = sBody[p], on = body >= 0 && body < bodies;
            f32 ex = xi + vx[i] * dt, ey = yi + vy[i] * dt;   // where the drop would end
            // The path in the shape's own frame: start against pose a, end against pose b
            f32 l0x = xi, l0y = yi, l1x = ex, l1y = ey;
            f32 Bx = 0, By = 0, Bc = 1, Bs = 0;
            if (on) {
                f32 dx = xi - tax[body], dy = yi - tay[body];
                l0x = tac[body] * dx + tas[body] * dy; l0y = -tas[body] * dx + tac[body] * dy;
                Bx = tbx[body]; By = tby[body]; Bc = tbc[body]; Bs = tbs[body];
                dx = ex - Bx; dy = ey - By;
                l1x = Bc * dx + Bs * dy; l1y = -Bs * dx + Bc * dy;
            }
            f32 dx = l1x - l0x, dy = l1y - l0y;
            f32 tx, ty, tnx, tny;   // where the drop goes, in the shape's frame, and the side's normal
            i32 s0 = pStart[p], started = 0;   // started: the drop began the sub-step inside the shape
            if (sType[p] == CIRCLE) {
                f32 fx = l0x - LX[s0], fy = l0y - LY[s0], R = SR[p];
                f32 cc = fx * fx + fy * fy - R * R;
                if (cc < 0) {
                    started = 1;
                    f32 len = sqrtf_(fx * fx + fy * fy);
                    if (len > 1e-6f) { tnx = fx / len; tny = fy / len; } else { tnx = 0; tny = -1; }
                    tx = LX[s0] + tnx * (R + SLOP); ty = LY[s0] + tny * (R + SLOP);
                } else {
                    f32 a = dx * dx + dy * dy, b = fx * dx + fy * dy;
                    if (a == 0 || b >= 0) continue;
                    f32 disc = b * b - a * cc;
                    if (disc < 0) continue;
                    f32 t = (-b - sqrtf_(disc)) / a;
                    if (t > 1) continue;
                    if (t < 0) t = 0;
                    f32 hx = fx + dx * t, hy = fy + dy * t, len = sqrtf_(hx * hx + hy * hy);
                    if (len > 1e-6f) { tnx = hx / len; tny = hy / len; } else { tnx = 0; tny = -1; }
                    tx = LX[s0] + hx + SLOP * tnx; ty = LY[s0] + hy + SLOP * tny;
                }
            } else {
                f32 enter = 0, exit = 1, inside = -INF;
                i32 edge = -1, miss = 0, nearest = s0;
                for (i32 k = s0, en = pStart[p + 1]; k < en; k++) {
                    f32 num = (LX[k] - l0x) * LNX[k] + (LY[k] - l0y) * LNY[k], den = dx * LNX[k] + dy * LNY[k];
                    if (-num > inside) { inside = -num; nearest = k; }   // -num: how far outside side k the start is
                    if (miss) continue;
                    if (den == 0) {
                        if (num < 0) miss = 1;
                    } else if (den < 0) {
                        f32 t = num / den;
                        if (t > enter) { enter = t; edge = k; }
                    } else {
                        f32 t = num / den;
                        if (t < exit) exit = t;
                    }
                    if (enter > exit) miss = 1;
                }
                if (inside < 0) {
                    // Starts inside: out by the nearest side
                    started = 1;
                    tnx = LNX[nearest]; tny = LNY[nearest];
                    tx = l0x + (SLOP - inside) * tnx; ty = l0y + (SLOP - inside) * tny;
                } else {
                    if (miss || edge < 0) continue;
                    tnx = LNX[edge]; tny = LNY[edge];
                    tx = l0x + dx * enter + SLOP * tnx; ty = l0y + dy * enter + SLOP * tny;
                }
            }
            // Back to the world, where the shape is at the sub-step's end
            f32 wx = on ? Bx + Bc * tx - Bs * ty : tx, wy = on ? By + Bs * tx + Bc * ty : ty;
            if (started) {
                // A drop found inside (a body made or moved onto it): put outside at once, moving with the shape's
                // surface, and no push either way: it brings the body no momentum
                f32 ux, uy;
                surfaceSpeed(on ? body : -1, wx, wy, &ux, &uy);
                x[i] = wx - ux * dt; y[i] = wy - uy * dt; vx[i] = ux; vy[i] = uy;
                xi = x[i]; yi = y[i];
                hits++;
                continue;
            }
            f32 nvx = (wx - xi) / dt, nvy = (wy - yi) / dt;
            if (on) {
                f32 m = kMass[kind[i]] * dropMass;
                pushBody(body, m * (vx[i] - nvx), m * (vy[i] - nvy), wx, wy);
            }
            vx[i] = nvx; vy[i] = nvy;
            hits++;
        }
    }
}

EXPORT(lq_move)
void lq_move(f32 dt) {
    if (anyClock) for (i32 i = 0; i < n; i++) { if (kGrain[kind[i]]) continue; x[i] += vx[i] * dt * clk[i]; y[i] += vy[i] * dt * clk[i]; }
    else for (i32 i = 0; i < n; i++) { if (kGrain[kind[i]]) continue; x[i] += vx[i] * dt; y[i] += vy[i] * dt; }
    // (grains have moved already: solveGrains)
}

// Drops that left the world for good
EXPORT(lq_cull)
void lq_cull(void) {
    const f32 left = -D * 3, right = width + D * 3, bottom = height + D * 3;
    i32 m = n;
    for (i32 i = 0; i < m; i++) {
        if (x[i] > left && x[i] < right && y[i] < bottom && y[i] == y[i]) continue;
        m--;
        x[i] = x[m]; y[i] = y[m]; vx[i] = vx[m]; vy[i] = vy[m]; sp[i] = sp[m]; kind[i] = kind[m]; clk[i] = clk[m]; om[i] = om[m]; dropId[i] = dropId[m];
        i--;
    }
    n = m;
}

// Sub-step s of a step of `count`: where every moving body is at its start and its end, and its shapes at the end
static void placeBodies(i32 s, i32 count) {
    f32 ta = (f32)s / (f32)count, tb = (f32)(s + 1) / (f32)count;
    for (i32 b = 0; b < bodies; b++) {
        poseAt(b, ta, &tax[b], &tay[b], &tac[b], &tas[b]);
        poseAt(b, tb, &tbx[b], &tby[b], &tbc[b], &tbs[b]);
        tcx[b] = tbx[b] + tbc[b] * bLcx[b] - tbs[b] * bLcy[b];
        tcy[b] = tby[b] + tbs[b] * bLcx[b] + tbc[b] * bLcy[b];
    }
    if (anyMoving) placeShapes(tb, 0);
}

// Puts every shape where its body is now (for a picture before the first step)
EXPORT(lq_place_shapes)
void lq_place_shapes(void) { placeShapes(1, 1); }

EXPORT(lq_place_bodies)
void lq_place_bodies(i32 s) { placeBodies(s, iterations); }

EXPORT(lq_begin_step)
void lq_begin_step(void) {
    for (i32 k = 0; k < bodies * 3; k++) bImpulse[k] = 0;
    if (needPlace) { placeShapes(1, 1); gridBuilt = 0; needPlace = 0; }
    buildShapeGrid();
}

EXPORT(lq_substep)
void lq_substep(i32 s) {
    const f32 dt = 1.0f / (f32)iterations;
    placeBodies(s, iterations);
    lq_sort();
    lq_find_contacts();
    lq_find_shape_contacts();
    lq_solve(dt);
    lq_limit_density(dt);
    lq_collide(dt);
    lq_move(dt);
}

// What ends a step, after its sub-steps (for a caller that runs the parts itself). Bodies that took part in this
// step are where it left them: the next step starts there unless lq_bodies says otherwise.
EXPORT(lq_finish_step)
void lq_finish_step(void) {
    lq_cull();
    for (i32 b = 0; b < bodies; b++) bMoving[b] = 0;
    anyMoving = 0;
    steps++;
}

// One physics step: `count` steps when count > 1, so a caller timing many steps crosses into the module once (the
// bodies stand still after the first of them)
EXPORT(lq_step)
void lq_step(i32 count) {
    for (i32 k = 0; k < count; k++) {
        lq_begin_step();
        for (i32 s = 0; s < iterations; s++) lq_substep(s);
        lq_finish_step();
    }
}

// ---- What script reads ------------------------------------------------------------------------------------------
// Where an array is now (sorting swaps the drops' arrays every sub-step): 0 x, 1 y, 2 vx, 3 vy, 4 kind (u8),
// 5 pStart (i32), 6 PX, 7 PY (the shapes in the world, as of the last sub-step), 8 the shapes' types (i32),
// 9 the bodies' input, 10 the impulses given to bodies in the last step (x, y, turning; mass·px a step),
// 11 the shapes' radii, 12 the drops' static pressure, 13 the shapes' bodies (i32), 14 the drops' ids (i32)
EXPORT(lq_ptr)
u32 lq_ptr(i32 which) {
    switch (which) {
        case 0: return (u32)x;
        case 1: return (u32)y;
        case 2: return (u32)vx;
        case 3: return (u32)vy;
        case 4: return (u32)kind;
        case 5: return (u32)pStart;
        case 6: return (u32)PX;
        case 7: return (u32)PY;
        case 8: return (u32)sType;
        case 9: return (u32)bodyIn;
        case 10: return (u32)bImpulse;
        case 11: return (u32)SR;
        case 12: return (u32)sp;
        case 13: return (u32)sBody;
        case 14: return (u32)dropId;
        case 15: return (u32)bi;      // the last sub-step's drop-on-shape touches: the drop's index,
        case 16: return (u32)bbody;   // the body (-1: a shape fixed in the world),
        case 17: return (u32)bnx;     // the normal from the drop into the shape,
        case 18: return (u32)bny;
        case 19: return (u32)bw;      // and how close (1 touching at the centre, 0 at a diameter)
        case 20: return (u32)ca;      // the last sub-step's drop pairs: one drop's index,
        case 21: return (u32)cb;      // the other's,
        case 22: return (u32)cw;      // and how close (1 at the same place, 0 a diameter apart)
        case 23: return (u32)clk;     // each drop's clock (lq_set 18 turns them on)
        default: return 0;
    }
}

// Counters: 0 drops, 1 steps, 2 contacts, 3 shape contacts, 4 overflow, 5 hits, 6 shapes, 7 bodies
EXPORT(lq_get)
i32 lq_get(i32 which) {
    switch (which) {
        case 0: return n;
        case 1: return steps;
        case 2: return contacts;
        case 3: return bodyContacts;
        case 4: return overflow;
        case 5: return hits;
        case 6: return shapes;
        case 7: return bodies;
        default: return 0;
    }
}
