// Bodies drawn by the graphics card from kept pictures (docs/material-framework.md, stage 3, parts B and C).
//
// A body whose look doesn't change from frame to frame is painted once, by the same code that draws it on the canvas
// (render/bodies.js drawRigidBody, pointed at a small canvas with core/canvas.js drawingOn), into a picture of it at
// rest in its own frame, at the canvas's pixels to a world unit. The pictures are kept in an atlas: a few textures
// of the scene's WebGL context (scene-gl.js), packed in shelves. Each frame every kept body is one quad, turned and
// moved to where the body is, all of them drawn in one call a texture; render/bodies.js then copies that picture onto
// the canvas where it would have drawn them, and draws the bodies with a changing look itself, in their turn.
//
// A picture is painted again when anything its look depends on changes (sameLook). A fixed body is painted at
// its own fraction of a canvas pixel, so its picture lands on the canvas's pixels exactly; one that moves or turns is
// resampled (bilinear), which softens its edges a little.
//
// A body that is hot, wet, burning or has a lit fuse keeps three pictures side by side (render/materials.js
// changingLook): its inside, where the colours go, and its outline. The colours of the frame (worked out by the code
// that draws them on the canvas) go with its corners, and the shader lays them over its inside in the canvas's order.
import { ctx, drawingOn } from '../core/canvas.js';
import { lowGraphics } from '../core/settings.js';
import { state } from '../core/state.js';
import { WORLD, view } from '../core/view.js';
import { FLAG, has } from '../matter/registry.js';
import { surfaceSkin } from '../terrain/surfaces.js';
import { changingLook, paintingPart } from './materials.js';
import { fitScene, sceneGl } from './scene-gl.js';

const PAGE_MOST = 2048; // texels: an atlas page's side (less where the card's textures are smaller)
const PAGES_MOST = 2; // pages at most (16 MB each at 2048)
const BIGGEST = 1024; // texels: a body whose picture would be wider or taller is drawn on the canvas
const PAD = 3; // texels of clear room round a picture, inside its place in the atlas
const MARGIN = 4; // world units past a body's outline that its picture takes in (outline strokes, spikes' tips)
const NEW_MOST = 48; // pictures painted in one frame at most; the rest are drawn on the canvas until their turn
const RESET_EVERY = 30; // frames: a full atlas starts a page over at most this often
const FLOATS = 25; // a corner: x, y in the scene's pixels, u, v, alpha, then its colours (a_look, a_crack, a_glow, a_halo, a_tile)
const CELLS_MOST = 1024; // texels: the side of the picture this frame's cells are put in (part D)
const TILES_MOST = 1024; // texels: the side of the atlas of the burn look's crack tiles
const NO_LOOK = { layered: false, charIn: -1 }; // (a body without a material)
let fewest = 8; // a run of fewer queued bodies is drawn on the canvas instead: copying the picture costs more

const VERTEX = `
attribute vec2 a_pos;
attribute vec2 a_uv;
attribute float a_alpha;
attribute vec4 a_look;
attribute vec4 a_crack;
attribute vec4 a_glow;
attribute vec4 a_halo;
attribute vec4 a_tile;
uniform vec2 u_size;
varying vec2 v_uv;
varying float v_alpha;
varying vec4 v_look;
varying vec4 v_crack;
varying vec4 v_glow;
varying vec4 v_halo;
varying vec4 v_tile;
void main() {
    v_uv = a_uv;
    v_tile = a_tile;
    v_alpha = a_alpha;
    v_look = a_look;
    v_crack = a_crack;
    v_glow = a_glow;
    v_halo = a_halo;
    gl_Position = vec4(a_pos.x / u_size.x * 2. - 1., 1. - a_pos.y / u_size.y * 2., 0., 1.);
}`;

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float; // (a texel of a 2048 page needs more than mediump's 10 bits)
#else
precision mediump float;
#endif
uniform sampler2D u_page;
varying vec2 v_uv;
varying float v_alpha;
varying vec4 v_look; // the next picture's offset in u (0: one picture), the char's, the wet's and hot metal's dark's alpha
varying vec4 v_crack; // the glowing cracks' colour and alpha
varying vec4 v_glow; // heat's glow
varying vec4 v_halo; // hot metal's halo, as light added (rgb times its alpha, twice), and the fuse's white
// Cells (part D): v_tile.x < 0, their glow (render/cells.js); v_tile.z > 0, the burn look (render/burn-look.js), its
// crack tiles at v_tile.xy in u_tiles, v_tile.z by |v_tile.w| texels, the ash over it all when v_tile.w < 0. Then
// v_crack is (cell texels a unit of uv, where uv 0 falls among this frame's cells), v_glow (cell texels a texel of the
// burn look, its pictures' corner, the step from one of its four pictures to the next) and v_look.yw the tiles' shift
uniform sampler2D u_cells;
uniform sampler2D u_tiles;
uniform float u_cellSide;
uniform float u_tileSide;
varying vec4 v_tile;
vec4 over(vec4 top, vec4 under) {
    return top + (1. - top.a) * under;
}
void main() {
    vec4 c = texture2D(u_page, v_uv);
    if (v_look.x > 0.) {
        vec4 aux = texture2D(u_page, v_uv + vec2(v_look.x, 0.));
        vec4 edge = texture2D(u_page, v_uv + vec2(2. * v_look.x, 0.));
        float m = aux.r;
        bool cells = v_tile.x < 0. || v_tile.z > 0.;
        if (!cells) {
            c = over(vec4(vec3(22., 15., 11.) / 255., 1.) * (v_look.y * m), c);
            c = over(vec4(v_crack.rgb, 1.) * (v_crack.a * aux.b), c);
        }
        c = over(vec4(vec3(15., 23., 42.) / 255., 1.) * (v_look.z * m), c);
        if (cells) {
            vec2 cq = v_uv * v_crack.x + v_crack.yz;
            vec4 first = texture2D(u_cells, cq / u_cellSide);
            if (v_tile.z <= 0.) c = over(first * m, c);
            else {
                // The burn look: each of its cell pictures stretched to texels of v_glow.x cells, cut by the tiles,
                // then stretched to the screen (both smoothly, as the canvas draws it: four texels of it a pixel)
                bool ash = v_tile.w < 0.;
                vec2 tsize = vec2(v_tile.z, abs(v_tile.w));
                if (!ash) c = over(first * m, c);
                float rr = v_glow.x;
                vec2 wq = (cq - v_glow.yz) / rr - 0.5;
                vec2 t0 = floor(wq);
                vec2 f = wq - t0;
                vec4 ch = vec4(0.);
                vec4 fa = vec4(0.);
                vec4 cr = vec4(0.);
                for (int k = 0; k < 4; k++) {
                    vec2 o = vec2(float(k - 2 * (k / 2)), float(k / 2));
                    vec2 t = t0 + o;
                    float wgt = mix(1. - f.x, f.x, o.x) * mix(1. - f.y, f.y, o.y);
                    vec2 cc = (t + 0.5) * rr + v_glow.yz;
                    vec2 tt = floor(mod(t + v_look.yw, tsize)) + 0.5;
                    float charA = texture2D(u_cells, (cc + vec2(v_glow.w, 0.)) / u_cellSide).a;
                    vec4 face = texture2D(u_cells, (cc + vec2(2. * v_glow.w, 0.)) / u_cellSide);
                    vec4 crack = texture2D(u_cells, (cc + vec2(3. * v_glow.w, 0.)) / u_cellSide);
                    vec4 charTile = texture2D(u_tiles, (v_tile.xy + tt) / u_tileSide);
                    float faceCut = texture2D(u_tiles, (v_tile.xy + vec2(tsize.x, 0.) + tt) / u_tileSide).a;
                    float crackCut = texture2D(u_tiles, (v_tile.xy + vec2(2. * tsize.x, 0.) + tt) / u_tileSide).a;
                    ch += wgt * charTile * charA; // ('source-in': the tile where the char is)
                    fa += wgt * face * faceCut; // ('destination-in': the glow where the tile lets it through)
                    cr += wgt * crack * crackCut;
                }
                c = over(ch * m, c);
                c = min(c + (fa + cr) * m, 1.); // (added light, as 'lighter')
                if (ash) c = over(first * m, c);
            }
        } else {
            c = over(vec4(vec3(41., 37., 36.) / 255., 1.) * (v_look.w * m), c);
        }
        if (v_tile.x >= 0. && v_tile.z <= 0.) c = over(vec4(v_glow.rgb, 1.) * (v_glow.a * m), c);
        vec4 top = over(edge, vec4(v_halo.a * m));
        c = vec4(top.rgb + (1. - top.a) * (c.rgb + v_halo.rgb * aux.g), top.a + (1. - top.a) * c.a);
    }
    gl_FragColor = c * v_alpha;
}`;

let gl = null;
let built = -1; // the scene context's generation the program and pages were made in
let failed = -1;
let r = null; // { program, buffer, a_uv, a_alpha, u_size, u_page, side }
let pages = []; // { texture, shelves: [{ y, h, x }], top, used (frame) }
const kept = new Map(); // body id -> { key fields..., page, x, y, w, h, ox, oy, k, painted (frame) }
let frameNo = 0;
let lastReset = -Infinity;
let paintedNow = 0;
let scratch = null;
let scratchCtx = null;

const colours = new Float32Array(FLOATS - 5); // (a body's colours, the same at its four corners)

// This frame's batch: corners a page, the region of the canvas it covers, and the box the queued quads fill
const batch = { on: false, X0: 0, Y0: 0, w: 0, h: 0, m: null, verts: [], counts: [], minX: 0, minY: 0, maxX: 0, maxY: 0, queued: [] };
export const bodiesGlStats = { kept: 0, painted: 0, onCanvas: 0, runs: 0, resets: 0 };

function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    return shader;
}

function setUp() {
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.bindAttribLocation(program, 0, 'a_pos');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'program');
    r = {
        program,
        buffer: gl.createBuffer(),
        a_uv: gl.getAttribLocation(program, 'a_uv'),
        a_alpha: gl.getAttribLocation(program, 'a_alpha'),
        a_look: gl.getAttribLocation(program, 'a_look'),
        a_crack: gl.getAttribLocation(program, 'a_crack'),
        a_glow: gl.getAttribLocation(program, 'a_glow'),
        a_halo: gl.getAttribLocation(program, 'a_halo'),
        a_tile: gl.getAttribLocation(program, 'a_tile'),
        u_cells: gl.getUniformLocation(program, 'u_cells'),
        u_tiles: gl.getUniformLocation(program, 'u_tiles'),
        u_cellSide: gl.getUniformLocation(program, 'u_cellSide'),
        u_tileSide: gl.getUniformLocation(program, 'u_tileSide'),
        cells: null,
        tiles: null,
        u_size: gl.getUniformLocation(program, 'u_size'),
        u_page: gl.getUniformLocation(program, 'u_page'),
        side: Math.min(PAGE_MOST, gl.getParameter(gl.MAX_TEXTURE_SIZE))
    };
    pages = [];
    kept.clear();
    const side = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    r.cells = { texture: texture(gl.LINEAR), side: Math.min(CELLS_MOST, side), x: 0, y: 0, h: 0, stage: null, rows: 0 };
    r.cells.stage = new Uint8Array(r.cells.side * r.cells.side * 4);
    r.tiles = { texture: texture(gl.NEAREST), side: Math.min(TILES_MOST, side), x: 0, y: 0, h: 0, at: new Map() };
    for (const t of [r.cells, r.tiles]) {
        gl.bindTexture(gl.TEXTURE_2D, t.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t.side, t.side, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    if (gl.isContextLost()) throw new Error('context lost');
}

function ready() {
    const scene = sceneGl();
    if (!scene) return false;
    if (built !== scene.generation) {
        if (failed === scene.generation) return false;
        gl = scene.gl;
        try {
            setUp();
            built = scene.generation;
        } catch (e) {
            console.warn('Bodies are drawn on the canvas instead of with WebGL:', e.message);
            failed = scene.generation;
            r = null;
            return false;
        }
    }
    return true;
}

// ---- The atlas ---------------------------------------------------------------------------------------------------

function texture(filter) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
}

// Room for w x h texels in a texture filled in rows (this frame's cells, or the tiles): { x, y }, or null
function shelf(t, w, h) {
    if (t.x + w > t.side) {
        t.y += t.h;
        t.x = 0;
        t.h = 0;
    }
    if (w > t.side || t.y + h > t.side) return null;
    const at = { x: t.x, y: t.y };
    t.x += w;
    t.h = Math.max(t.h, h);
    return at;
}

function newPage() {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, r.side, r.side, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const page = { texture, shelves: [], top: 0, used: frameNo, index: pages.length };
    pages.push(page);
    return page;
}

// Empties a page (cleared too: a picture's edge is sampled half a texel past it, where an old picture would show)
function clearPage(page) {
    page.shelves = [];
    page.top = 0;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, page.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, r.side, r.side, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
}

// Room for w x h texels on a page: { page, x, y }, or null
function placeOn(page, w, h) {
    for (const s of page.shelves) {
        if (h <= s.h && h >= s.h * 0.6 && s.x + w <= r.side) {
            const at = { page, x: s.x, y: s.y };
            s.x += w;
            return at;
        }
    }
    if (page.top + h > r.side || w > r.side) return null;
    const s = { y: page.top, h, x: w };
    page.shelves.push(s);
    page.top += h;
    return { page, x: 0, y: s.y };
}

function place(w, h) {
    for (const page of pages) {
        const at = placeOn(page, w, h);
        if (at) return at;
    }
    if (pages.length < PAGES_MOST) return placeOn(newPage(), w, h);
    // Full: start over the page used longest ago, unless one was started over just now or every page has been used
    // this frame (its bodies queued this frame would show what is painted over them): then the canvas draws
    if (frameNo - lastReset < RESET_EVERY) return null;
    let oldest = pages[0];
    for (const page of pages) if (page.used < oldest.used) oldest = page;
    if (oldest.used === frameNo) return null;
    for (const [id, k] of kept) if (k.page === oldest) kept.delete(id);
    clearPage(oldest);
    lastReset = frameNo;
    bodiesGlStats.resets++;
    return placeOn(oldest, w, h);
}

// ---- Which bodies, and their keys --------------------------------------------------------------------------------

// Bodies the canvas draws nothing for (render/bodies.js drawRigidBody returns at once): ground with a surface skin
// and tunnel ceilings (render/terrain.js draws them)
export function drawsNothing(meta) {
    return !!(meta.terrain && meta.isStroke && (surfaceSkin(meta.terrain.surface) || meta.terrain.ceiling));
}

// How kept pictures can stand for b this frame (render/materials.js changingLook), or null: draw it on the canvas.
// Toys that move their parts, the car, melting, a fresh crack's or a note's flash (drawing them fades the flash) go to
// the canvas, and so does whatever changingLook can't lay over pictures.
function lookOf(b, meta) {
    if (meta.magnet || meta.battery || meta.lamp || meta.pulleyWheel || meta.fan || meta.dispenser || meta.gadget || meta.carWheel || meta.carLook || meta.isHero) return null;
    if (meta.melt > 0 || meta.crackFlash > 0 || meta.flash > 0) return null;
    if (!meta.material) return NO_LOOK;
    return changingLook(b, meta);
}

// What a kept picture depends on, compared field by field with what it was painted from
function sameLook(k, b, meta, scale, look) {
    return k.layered === look.layered && k.charIn === look.charIn && k.parts === b.parts && k.area === b.area && k.radius === b.circleRadius && k.scale === scale && k.color === meta.color &&
        k.material === meta.material && k.fixed === b.isStatic && k.low === lowGraphics() && k.points === meta.localPoints &&
        k.thickness === meta.thickness && k.rough === meta.rough && k.frayed0 === (meta.frayed && meta.frayed[0]) &&
        k.frayed1 === (meta.frayed && meta.frayed[1]) && k.cellShape === meta.cellShape && k.note === meta.note &&
        k.chime === (meta.chime && !!state.challenge) && k.chimeLit === meta.chimeLit && k.chimeOrder === meta.chimeOrder &&
        k.hazard === meta.hazard && k.leaf === meta.leaf && k.obsidian === meta.obsidian && k.nverts === vertexCount(b);
}

function vertexCount(b) {
    let n = 0;
    for (let i = 0; i < b.parts.length; i++) n += b.parts[i].vertices.length;
    return n;
}

// b's extent in its own frame (world units), with room for what is drawn past its outline
function extentOf(b, meta) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const px = b.position.x;
    const py = b.position.y;
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    for (const part of parts) {
        for (const v of part.vertices) {
            const dx = v.x - px;
            const dy = v.y - py;
            const x = dx * cos + dy * sin;
            const y = -dx * sin + dy * cos;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
    }
    if (b.circleRadius) {
        minX = Math.min(minX, -b.circleRadius);
        minY = Math.min(minY, -b.circleRadius);
        maxX = Math.max(maxX, b.circleRadius);
        maxY = Math.max(maxY, b.circleRadius);
    }
    let reach = MARGIN;
    if (meta.material && has(meta.material, FLAG.incandescent)) reach += 6; // (hot metal's halo)
    if (meta.isStroke && meta.localPoints) {
        const half = (meta.thickness || 0) / 2 + (meta.hazard ? meta.thickness * 0.85 : 0);
        for (const p of meta.localPoints) {
            if (p.x - half < minX) minX = p.x - half;
            if (p.x + half > maxX) maxX = p.x + half;
            if (p.y - half < minY) minY = p.y - half;
            if (p.y + half > maxY) maxY = p.y + half;
        }
        if (meta.chime) reach += 4; // (a rung chime's gold ring)
    }
    return { minX: minX - reach, minY: minY - reach, maxX: maxX + reach, maxY: maxY + reach };
}

// Paints b's picture into the atlas; returns its record, or null (too big, no room, or enough painted this frame)
function paint(b, meta, draw, scale, m, look) {
    if (paintedNow >= NEW_MOST) return null;
    const e = extentOf(b, meta);
    // Where its middle falls on the canvas, to the fraction of a pixel: a fixed body's picture is painted there
    const cx = m.a * b.position.x + m.c * b.position.y + m.e;
    const cy = m.b * b.position.x + m.d * b.position.y + m.f;
    const fx = cx - Math.floor(cx);
    const fy = cy - Math.floor(cy);
    const ox = PAD + Math.ceil(-e.minX * scale) + fx;
    const oy = PAD + Math.ceil(-e.minY * scale) + fy;
    const w = Math.ceil(ox + e.maxX * scale) + PAD;
    const h = Math.ceil(oy + e.maxY * scale) + PAD;
    if (w > BIGGEST || h > BIGGEST || !isFinite(w + h)) return null;
    const n = look.layered ? 3 : 1; // (pictures side by side)
    const at = place(w * n, h);
    if (!at) return null;
    paintedNow++;
    if (!scratch) {
        scratch = document.createElement('canvas');
        scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
    }
    scratch.width = w * n;
    scratch.height = h;
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const px = b.position.x;
    const py = b.position.y;
    // The world turned and moved so that b lies at rest with its middle at (ox, oy)
    const at0 = (x) => scratchCtx.setTransform(scale * cos, -scale * sin, scale * sin, scale * cos,
        x + ox - scale * (cos * px + sin * py), oy - scale * (-sin * px + cos * py));
    if (n === 1) {
        at0(0);
        drawingOn(scratchCtx, () => draw(b, meta));
    } else {
        ['inside', 'aux', 'edge'].forEach((which, i) => {
            scratchCtx.save();
            at0(i * w);
            drawingOn(scratchCtx, () => paintingPart(which, () => draw(b, meta)));
            scratchCtx.restore();
        });
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, at.page.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, at.x, at.y, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    bodiesGlStats.painted++;
    const k = {
        parts: b.parts, area: b.area, radius: b.circleRadius, scale, color: meta.color, material: meta.material, fixed: b.isStatic,
        low: lowGraphics(), points: meta.localPoints, thickness: meta.thickness, rough: meta.rough,
        frayed0: meta.frayed && meta.frayed[0], frayed1: meta.frayed && meta.frayed[1], cellShape: meta.cellShape, note: meta.note,
        chime: meta.chime && !!state.challenge, chimeLit: meta.chimeLit, chimeOrder: meta.chimeOrder, hazard: meta.hazard,
        leaf: meta.leaf, obsidian: meta.obsidian, nverts: vertexCount(b), layered: look.layered, charIn: look.charIn,
        page: at.page, x: at.x, y: at.y, w, h, ox, oy
    };
    kept.set(b.id, k);
    return k;
}

// ---- A frame -----------------------------------------------------------------------------------------------------

let on = true;
// For comparing (from the console): false draws every body on the canvas, the rest of the scene as it is. fewest: the
// fewest queued bodies a run is drawn with (1 makes a scene of a few bodies use WebGL, to compare its pictures)
export function setGlBodies(to, { fewest: least = 8 } = {}) {
    on = !!to;
    fewest = least;
}

// Starts a frame's bodies: true when WebGL draws kept bodies this frame (else every body goes to the canvas)
export function beginBodies() {
    batch.on = false;
    if (!on || !ready()) return false;
    frameNo++;
    paintedNow = 0;
    const cl = r.cells;
    cl.stage.fill(0, 0, cl.rows * cl.side * 4); // (last frame's cells)
    cl.x = cl.y = cl.h = cl.rows = 0;
    const m = ctx.getTransform();
    if (m.b !== 0 || m.c !== 0) return false; // (the world is never turned on the canvas)
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const X0 = Math.max(0, Math.floor(m.e));
    const Y0 = Math.max(0, Math.floor(m.f));
    const X1 = Math.min(cw, Math.ceil(m.a * WORLD.w + m.e));
    const Y1 = Math.min(ch, Math.ceil(m.d * WORLD.h + m.f));
    if (X1 - X0 < 1 || Y1 - Y0 < 1) return false;
    Object.assign(batch, { on: true, X0, Y0, w: X1 - X0, h: Y1 - Y0, m });
    startBatch();
    return true;
}

function startBatch() {
    batch.queued.length = 0;
    for (let p = 0; p < batch.counts.length; p++) batch.counts[p] = 0;
    batch.minX = batch.minY = Infinity;
    batch.maxX = batch.maxY = -Infinity;
}

// Queues b to be drawn from its kept picture (painted now if it has none, or an old one). False: draw it on the
// canvas. stretch: { s, angle } when a black hole draws it out (render/bodies.js stretchNearWell)
export function keepBody(b, meta, draw, stretch) {
    const look = batch.on ? lookOf(b, meta) : null;
    if (!look) {
        bodiesGlStats.onCanvas++;
        return false;
    }
    const scale = view.dpr * view.scale;
    let k = kept.get(b.id);
    if (!k || !sameLook(k, b, meta, scale, look)) k = paint(b, meta, draw, scale, batch.m, look);
    if (!k) {
        bodiesGlStats.onCanvas++;
        return false;
    }
    k.page.used = frameNo;
    bodiesGlStats.kept++;
    // The picture's corners in the world: b's frame, drawn out by a hole, then the canvas's transform
    const m = batch.m;
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const px = b.position.x;
    const py = b.position.y;
    let sa = 1, sb = 0, sc = 0, sd = 1; // (the stretch about b's middle)
    if (stretch) {
        const c = Math.cos(stretch.angle);
        const s = Math.sin(stretch.angle);
        const p = 1 + stretch.s;
        const q = 1 / (1 + stretch.s);
        sa = c * c * p + s * s * q;
        sb = c * s * (p - q);
        sc = sb;
        sd = s * s * p + c * c * q;
    }
    const pi = k.page.index;
    let verts = batch.verts[pi];
    const count = batch.counts[pi] || 0;
    if (!verts || verts.length < (count + 1) * 6 * FLOATS) {
        const grown = new Float32Array(Math.max(6 * FLOATS * 256, (count + 1) * 6 * FLOATS * 2));
        if (verts) grown.set(verts.subarray(0, count * 6 * FLOATS));
        verts = batch.verts[pi] = grown;
    }
    const side = r.side;
    const x0 = -k.ox / k.scale;
    const y0 = -k.oy / k.scale;
    const x1 = (k.w - k.ox) / k.scale;
    const y1 = (k.h - k.oy) / k.scale;
    const corner = (lx, ly, u, v, o) => {
        const tx = lx * cos - ly * sin;
        const ty = lx * sin + ly * cos;
        const wx = px + sa * tx + sc * ty;
        const wy = py + sb * tx + sd * ty;
        const x = m.a * wx + m.e - batch.X0;
        const y = m.d * wy + m.f - batch.Y0;
        if (x < batch.minX) batch.minX = x;
        if (x > batch.maxX) batch.maxX = x;
        if (y < batch.minY) batch.minY = y;
        if (y > batch.maxY) batch.maxY = y;
        verts[o] = x;
        verts[o + 1] = y;
        verts[o + 2] = u / side;
        verts[o + 3] = v / side;
        verts[o + 4] = 1;
        verts.set(colours, o + 5);
    };
    colours.fill(0);
    if (look.layered) {
        colours[0] = k.w / side;
        colours[1] = look.charA;
        colours[2] = look.wetA;
        colours[3] = look.darkA;
        if (look.crack) colours.set(look.crack, 4);
        if (look.glow) colours.set(look.glow, 8);
        const h = look.halo;
        if (h) {
            colours[12] = h[0] * h[3] * 2;
            colours[13] = h[1] * h[3] * 2;
            colours[14] = h[2] * h[3] * 2;
        }
        colours[15] = look.fuseA;
    }
    if (look.cells && !cellsOf(look.cells, k)) { // (no room for its cells this frame: on the canvas)
        bodiesGlStats.kept--;
        bodiesGlStats.onCanvas++;
        return false;
    }
    let o = count * 6 * FLOATS;
    corner(x0, y0, k.x, k.y, o);
    corner(x1, y0, k.x + k.w, k.y, o + FLOATS);
    corner(x0, y1, k.x, k.y + k.h, o + 2 * FLOATS);
    corner(x1, y1, k.x + k.w, k.y + k.h, o + 5 * FLOATS);
    verts.copyWithin(o + 3 * FLOATS, o + 2 * FLOATS, o + 3 * FLOATS); // (two triangles: 0 1 2, 2 1 3)
    verts.copyWithin(o + 4 * FLOATS, o + FLOATS, o + 2 * FLOATS);
    batch.counts[pi] = count + 1;
    batch.queued.push(b, meta, stretch);
    return true;
}

// Puts b's cells this frame (render/materials.js changingLook: look.cells) among the frame's cells and sets the colours
// that say where they are (the fragment shader: v_tile); false when there's no room
function cellsOf(cells, k) {
    const cl = r.cells;
    const side = r.side;
    const L = cells.burn || cells.glow;
    const n = cells.burn ? 4 : 1;
    const rw = cells.burn ? L.rw : L.w;
    const rh = cells.burn ? L.rh : L.h0;
    const step = rw + 2; // (a texel of nothing round each picture, as the canvas's pictures have past their edge)
    const at = shelf(cl, step * n, rh + 2);
    if (!at) return false;
    const imgs = cells.burn ? L.imgs : [L.img];
    for (let i = 0; i < n; i++) {
        const d = imgs[i].data;
        for (let j = 0; j < rh; j++) {
            cl.stage.set(d.subarray(j * rw * 4, (j + 1) * rw * 4), ((at.y + 1 + j) * cl.side + at.x + i * step + 1) * 4);
        }
    }
    cl.rows = Math.max(cl.rows, at.y + rh + 2);
    // A cell texel at uv: uv * side is the picture's texel, (that - its corner - b's middle in it) / scale is b's frame
    const a = side / (k.scale * L.cell);
    colours[4] = a;
    colours[5] = at.x + 1 - (k.x + k.ox) / (k.scale * L.cell) - L.x / L.cell;
    colours[6] = at.y + 1 - (k.y + k.oy) / (k.scale * L.cell) - L.y / L.cell;
    if (!cells.burn) {
        colours[16] = -1;
        return true;
    }
    const t = tileAt(L.k);
    if (!t) return false;
    colours[1] = ((L.i0 * L.cell) % L.k.wx) / L.px;
    colours[3] = ((L.j0 * L.cell) % L.k.wy) / L.px;
    colours[8] = L.px / L.cell;
    colours[9] = at.x + 1;
    colours[10] = at.y + 1;
    colours[11] = step;
    colours[16] = t.x;
    colours[17] = t.y;
    colours[18] = L.k.tw;
    colours[19] = L.look.ash ? -L.k.th : L.k.th;
    return true;
}

// Where the burn look's tiles (render/burn-look.js tileOf: the char, the faces' cut, the cracks' cut) lie in the tiles'
// texture, put there the first time; null when it's full
function tileAt(tile) {
    const ts = r.tiles;
    let t = ts.at.get(tile.key);
    if (t !== undefined) return t;
    t = shelf(ts, tile.tw * 3, tile.th);
    ts.at.set(tile.key, t);
    if (!t) return null;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, ts.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    tile.pics.forEach((p, i) => gl.texSubImage2D(gl.TEXTURE_2D, 0, t.x + i * tile.tw, t.y, gl.RGBA, gl.UNSIGNED_BYTE, p));
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    return t;
}

// Draws the queued bodies and copies them onto the canvas; false when there were none. A few are drawn on the canvas
// instead, with onCanvas(b, meta, stretch).
export function flushBodies(onCanvas) {
    if (!batch.on || !(batch.maxX > batch.minX)) return false;
    if (batch.queued.length < fewest * 3) {
        const q = batch.queued.slice();
        startBatch();
        for (let i = 0; i < q.length; i += 3) onCanvas(q[i], q[i + 1], q[i + 2]);
        return false;
    }
    const { w, h } = batch;
    const bx = Math.max(0, Math.floor(batch.minX));
    const by = Math.max(0, Math.floor(batch.minY));
    const bw = Math.min(w, Math.ceil(batch.maxX)) - bx;
    const bh = Math.min(h, Math.ceil(batch.maxY)) - by;
    if (bw > 0 && bh > 0) {
        const H = fitScene(w, h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, H - h, w, h);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(bx, H - by - bh, bw, bh);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(r.program);
        gl.uniform2f(r.u_size, w, h);
        gl.uniform1i(r.u_page, 0);
        gl.uniform1i(r.u_cells, 1);
        gl.uniform1i(r.u_tiles, 2);
        gl.uniform1f(r.u_cellSide, r.cells.side);
        gl.uniform1f(r.u_tileSide, r.tiles.side);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, r.cells.texture);
        if (r.cells.rows > 0) {
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, r.cells.side, r.cells.rows, gl.RGBA, gl.UNSIGNED_BYTE,
                r.cells.stage.subarray(0, r.cells.rows * r.cells.side * 4));
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, r.tiles.texture);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, r.buffer);
        gl.enableVertexAttribArray(0);
        gl.enableVertexAttribArray(r.a_uv);
        gl.enableVertexAttribArray(r.a_alpha);
        const looks = [r.a_look, r.a_crack, r.a_glow, r.a_halo, r.a_tile];
        for (const a of looks) gl.enableVertexAttribArray(a);
        gl.activeTexture(gl.TEXTURE0);
        for (let p = 0; p < pages.length; p++) {
            const n = batch.counts[p] || 0;
            if (n === 0) continue;
            gl.bufferData(gl.ARRAY_BUFFER, batch.verts[p].subarray(0, n * 6 * FLOATS), gl.STREAM_DRAW);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, FLOATS * 4, 0);
            gl.vertexAttribPointer(r.a_uv, 2, gl.FLOAT, false, FLOATS * 4, 8);
            gl.vertexAttribPointer(r.a_alpha, 1, gl.FLOAT, false, FLOATS * 4, 16);
            looks.forEach((a, i) => gl.vertexAttribPointer(a, 4, gl.FLOAT, false, FLOATS * 4, 20 + 16 * i));
            gl.bindTexture(gl.TEXTURE_2D, pages[p].texture);
            gl.drawArrays(gl.TRIANGLES, 0, n * 6);
        }
        gl.disableVertexAttribArray(r.a_uv);
        gl.disableVertexAttribArray(r.a_alpha);
        for (const a of looks) gl.disableVertexAttribArray(a);
        gl.disable(gl.BLEND);
        gl.disable(gl.SCISSOR_TEST);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(gl.canvas, bx, by, bw, bh, batch.X0 + bx, batch.Y0 + by, bw, bh);
        ctx.restore();
        bodiesGlStats.runs++;
    }
    startBatch();
    return true;
}

// For timing (js/dev/drawlab.js): forget every kept picture, so the next frames paint them again
export function forgetPictures() {
    kept.clear();
    if (r && sceneGl()) for (const page of pages) clearPage(page);
}

// Bodies gone from the world: their records go after a while (a removed body's place in the atlas is only freed when
// its page starts over)
export function forgetGone(alive) {
    for (const id of kept.keys()) if (!alive.has(id)) kept.delete(id);
}
