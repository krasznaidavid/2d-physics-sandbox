// The level editor (#editor, #editor/<id>, #editor/new): build a level with every sandbox tool plus the
// level's own pieces, set its rules, and play-test it. Every change is kept in My Levels as you go.
// #editor/game:<id> opens a campaign level instead: every change is written back to levels/<id>.json through
// the dev server (dev/serve.py), and playing the level plays the change at once.
import { CHALLENGES, LEVEL_FILES, replaceLevelFile } from '../../challenges/levels.js';
import { state } from '../../core/state.js';
import { downloadLevelFile, formatLevelFile, saveLevelFile, toLevelFile } from '../../editor/level-file.js';
import {
    EDITOR_TOOLS, FEED_FOODS, FLUID_LIMIT_MAX, MAX_PIECES, PLAYER_TOOLS, SHAPE_TYPES, buildLevelDef, cleanFeed, levelProblems, loadLevelIntoEditor,
    sanitizeLevelDef, startNewLevel
} from '../../editor/level.js';
import { FLUID_TYPES } from '../../physics/fluids.js';
import {
    getLevel, isTested, lastEditedLevel, newLevelId, rememberLastEdited, saveLevel
} from '../../editor/store.js';
import { clearCanvas } from '../../scene/editing.js';
import { setEditorSaver } from '../../scene/serialize.js';
import { goTo, renameBase } from '../screens.js';
import { openLevelPlay } from './custom-play.js';
import { PLAIN_HOLE_SETTINGS, holeInWords, makeHoleControls, settingsSource } from '../hole-panel.js';
import { dispenserInWords, dispenserSettingsSource, makeDispenserControls } from '../dispenser-panel.js';
import { PLAIN_DISPENSER_SETTINGS } from '../../toys/dispensers.js';
import { SHAPE_CHOICES } from '../shape-picker.js';
import { showToast } from '../toast.js';
import { selectTool } from '../tools.js';
import { MATERIALS, MATERIAL_NAMES } from '../../physics/materials.js';
import { BREAK_LOAD, BREAK_LOAD_MAX, BREAK_LOAD_MIN, WHEEL_R, WHEEL_R_MAX, WHEEL_R_MIN } from '../../physics/pulley-joints.js';
import { BTN_PRIMARY, BTN_SMALL, drawIcons, escapeHtml, icon } from './kit.js';

const SAVE_DELAY_MS = 400;

// Short names and the toolbar's icons, for the allowed-tools grid
const TOOL_CHOICES = {
    freehand: ['Ink', 'pen-tool'],
    shape: ['Shape', 'square'],
    spray: ['Spray', 'shapes'],
    jelly: ['Jelly', 'box'],
    fluid: ['Liquid', 'droplets'],
    chain: ['Rope', 'link'],
    wall: ['Platform', 'minus'],
    joint: ['Joint', 'git-commit-horizontal'],
    thruster: ['Thruster', 'flame'],
    bomb: ['Bomb', 'bomb'],
    blackhole: ['Black hole', 'circle-dot'],
    holegun: ['Hole gun', 'crosshair'],
    laser: ['Laser', 'scissors-line-dashed'],
    blowtorch: ['Blowtorch', 'flame-kindling'],
    hammer: ['Hammer', 'hammer'],
    drill: ['Drill', 'drill'],
    welder: ['Welder', 'zap'],
    magnet: ['Magnet', 'magnet'],
    battery: ['Battery', 'battery-medium'],
    zap: ['Zap', 'zap'],
    lamp: ['Lamp', 'lightbulb'],
    pulley: ['Pulley', 'disc-3'],
    fan: ['Fan', 'fan'],
    springpad: ['Spring pad', 'chevrons-up'],
    bumper: ['Bumper', 'circle-dot'],
    conveyor: ['Conveyor', 'chevrons-right'],
    dispenser: ['Dispenser', 'fuel'],
    portal: ['Portals', 'aperture'],
    note: ['Note block', 'music'],
    car: ['Car', 'car']
};

// The shapes a level lets the player draw (its tool settings: shapeTypes, or the one singleShapeType)
function levelShapes(toolSettings) {
    const ts = toolSettings || {};
    return ts.shapeTypes ? [...ts.shapeTypes] : [ts.singleShapeType || 'rectangle'];
}

const GRAVITY_CHOICES = [['down', 'arrow-down', 'Down'], ['zero', 'orbit', 'Zero-G'], ['up', 'arrow-up', 'Up']];

// A feeding rule (challenges/feeding.js) as the settings show it: what kind, how much and which food
const FEED_KINDS = [
    ['', 'Nothing special'],
    ['atLeast', 'Eat at least'],
    ['atMost', 'Eat no more than'],
    ['never', 'Never eat'],
    ['starve', 'Be starved out']
];
const CRATE = 1600; // px² of a 40 x 40 crate: the unit the amount is set in
const FEED_CRATES_MAX = 60;
function foodLabel(name) {
    if (MATERIALS[name]) return `${MATERIALS[name].emoji} ${MATERIALS[name].label}`;
    if (FLUID_TYPES[name]) return `${FLUID_TYPES[name].emoji} ${FLUID_TYPES[name].label}`;
    return 'Plain things';
}

function feedKindOf(feed) {
    if (!feed) return '';
    if (feed.starve) return 'starve';
    if (feed.atMost === 0) return 'never';
    return feed.atLeast !== undefined ? 'atLeast' : 'atMost';
}

const FIELD = 'w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 focus:border-indigo-400/60 '
    + 'focus:outline-none text-sm text-zinc-100 placeholder:text-zinc-600';
const STEPPER = 'w-8 h-8 flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/15 text-zinc-200 '
    + 'cursor-pointer active:scale-95';

function stepper(name, label, help) {
    return `<div class="flex flex-col gap-1.5">
        <span class="text-xs font-semibold text-zinc-300">${label}</span>
        <div class="flex items-center gap-2">
            <button type="button" data-step="${name}" data-by="-1" class="${STEPPER}">${icon('minus', 'w-3.5 h-3.5')}</button>
            <span data-value="${name}" class="w-6 text-center text-base font-bold font-mono-code text-white"></span>
            <button type="button" data-step="${name}" data-by="1" class="${STEPPER}">${icon('plus', 'w-3.5 h-3.5')}</button>
        </div>
        <span class="text-[10px] leading-snug text-zinc-500">${help}</span>
    </div>`;
}

function settingsHtml(game) {
    const tools = PLAYER_TOOLS.map(t => {
        const [name, ic] = TOOL_CHOICES[t];
        return `<label class="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-white/[0.03] border border-white/5 hover:border-white/15 cursor-pointer text-xs text-zinc-300 has-[:checked]:border-indigo-400/50 has-[:checked]:bg-indigo-500/10 has-[:checked]:text-white">
            <input type="checkbox" data-tool-choice="${t}" class="accent-indigo-500">
            ${icon(ic, 'w-3.5 h-3.5 shrink-0')}<span class="truncate">${name}</span>
        </label>`;
    }).join('');
    const shapes = SHAPE_TYPES.map(t => {
        const [glyph, name] = SHAPE_CHOICES[t];
        return `<button type="button" data-shape-choice="${t}" title="${name}" class="flex-1 py-1.5 rounded-lg text-sm cursor-pointer transition-colors border">${glyph}</button>`;
    }).join('');
    const gravity = GRAVITY_CHOICES.map(([dir, ic, name]) => `
        <button type="button" data-gravity="${dir}" class="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors">
            ${icon(ic, 'w-3.5 h-3.5')}${name}
        </button>`).join('');
    return `
    <div class="absolute inset-0 bg-black/55 backdrop-blur-sm pointer-events-auto" data-close></div>
    <div class="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
        <div class="pointer-events-auto glass-panel rounded-3xl w-[min(520px,100%)] max-h-[94vh] flex flex-col screen-pop">
            <header class="flex items-center gap-3 px-5 pt-5 pb-3">
                ${icon('sliders-horizontal', 'w-5 h-5 text-indigo-300')}
                <h2 class="flex-1 text-lg font-semibold text-white">Level settings</h2>
                <button data-close class="${BTN_SMALL}" title="Close (Esc)">${icon('x', 'w-4 h-4')}</button>
            </header>
            <div class="flex flex-col gap-4 px-5 pb-5 overflow-y-auto no-scrollbar">
                <label class="flex flex-col gap-1.5">
                    <span class="text-xs font-semibold text-zinc-300">Title</span>
                    <input data-field="title" maxlength="40" class="${FIELD}" placeholder="Untitled level">
                </label>
                <label class="flex flex-col gap-1.5">
                    <span class="text-xs font-semibold text-zinc-300">Hint <span class="font-normal text-zinc-500">shown under the title</span></span>
                    <input data-field="hint" maxlength="120" class="${FIELD}" placeholder="Get the ball into the goal.">
                </label>
                <div class="grid ${game ? 'grid-cols-3' : 'grid-cols-2'} gap-4">
                    ${stepper('pieces', 'Piece limit', 'The most pieces the player may draw.')}
                    ${stepper('par', 'Par', 'Use no more than this for a star.')}
                    ${game ? stepper('difficulty', 'Difficulty', 'The stars on its card, 1 to 5.') : ''}
                </div>
                <div class="flex flex-col gap-1.5">
                    <span class="text-xs font-semibold text-zinc-300">Gravity points</span>
                    <div class="flex gap-1 p-1 rounded-xl bg-black/35 border border-white/5">${gravity}</div>
                </div>
                <div class="grid grid-cols-2 gap-4">
                    <label class="flex flex-col gap-1.5">
                        <span class="text-xs font-semibold text-zinc-300">Pieces are made of</span>
                        <select data-setting="material" class="${FIELD}">
                            <option value="">Plain</option>
                            ${MATERIAL_NAMES.map(n => `<option value="${n}">${MATERIALS[n].emoji} ${MATERIALS[n].label}</option>`).join('')}
                        </select>
                        <span class="text-[10px] leading-snug text-zinc-500">For ink, shapes, spray and platforms.</span>
                    </label>
                    <label class="flex flex-col gap-1.5">
                        <span class="text-xs font-semibold text-zinc-300">Liquid is</span>
                        <select data-setting="fluidType" class="${FIELD}">
                            <option value="">💧 Water</option>
                            <option value="sand">⏳ Sand</option>
                            <option value="acid">🧪 Acid</option>
                            <option value="lava">🌋 Lava</option>
                            <option value="ash">🌫️ Ash</option>
                            <option value="oil">🛢️ Oil</option>
                            <option value="powder">💥 Gunpowder</option>
                        </select>
                        <span class="text-[10px] leading-snug text-zinc-500">What the liquid tool pours.</span>
                    </label>
                </div>
                <div data-liquid-section class="grid grid-cols-2 gap-4">
                    <div class="flex flex-col gap-1.5">
                        <div class="flex justify-between items-center">
                            <span class="text-xs font-semibold text-zinc-300">Liquid flow</span>
                            <span data-fluid-rate-value class="text-xs font-mono-code text-sky-300"></span>
                        </div>
                        <input data-fluid-rate type="range" min="0.25" max="3" step="0.25" aria-label="Liquid flow">
                        <span class="text-[10px] leading-snug text-zinc-500">How much pours at a time.</span>
                    </div>
                    <div class="flex flex-col gap-1.5">
                        <div class="flex justify-between items-center">
                            <span class="text-xs font-semibold text-zinc-300">Liquid per pour</span>
                            <span data-fluid-limit-value class="text-xs font-mono-code text-sky-300"></span>
                        </div>
                        <input data-fluid-limit type="range" min="0" max="${FLUID_LIMIT_MAX}" step="10" aria-label="Liquid per pour">
                        <span class="text-[10px] leading-snug text-zinc-500">The most drops one pour (one piece) holds.</span>
                    </div>
                </div>
                <div class="flex flex-col gap-2">
                    <div class="flex items-center justify-between gap-3">
                        <span class="text-xs font-semibold text-zinc-300">Tools the player may use</span>
                        <span class="flex items-center gap-1">
                            <button type="button" data-all-tools="all" class="${BTN_SMALL} !py-1 !px-2.5 text-xs" title="Allow every tool">All</button>
                            <button type="button" data-all-tools="none" class="${BTN_SMALL} !py-1 !px-2.5 text-xs" title="Allow none, then pick the ones you want">None</button>
                        </span>
                    </div>
                    <div data-tool-grid class="grid grid-cols-2 sm:grid-cols-3 gap-1.5">${tools}</div>
                    <span data-tools-help class="text-[10px] text-zinc-500"></span>
                </div>
                <div data-shape-section class="flex flex-col gap-1.5">
                    <span class="text-xs font-semibold text-zinc-300">Shapes the player may draw</span>
                    <div class="flex gap-1 p-1 rounded-xl bg-black/35 border border-white/5">${shapes}</div>
                    <span class="text-[10px] leading-snug text-zinc-500">Pick more than one and the player chooses between them while drawing with the Shape tool.</span>
                </div>
                <details data-hole-section class="group">
                    <summary class="flex items-center justify-between gap-3 list-none [&::-webkit-details-marker]:hidden cursor-pointer text-xs font-semibold text-zinc-300">
                        <span class="shrink-0">The player's black holes</span>
                        <span class="flex items-center gap-1 min-w-0 font-normal text-zinc-400">
                            <span data-hole-summary class="truncate"></span>${icon('chevron-down', 'w-3.5 h-3.5 shrink-0 transition-transform group-open:rotate-180')}
                        </span>
                    </summary>
                    <div data-hole-controls class="flex flex-col gap-2 mt-2 p-2.5 rounded-xl bg-black/30 border border-white/5"></div>
                    <label class="flex items-center gap-2 mt-2 text-xs text-zinc-300 cursor-pointer">
                        <input type="checkbox" data-hole-rails class="accent-purple-500">Rails: dragging on after placing a hole lays a track it patrols
                    </label>
                    <span class="block mt-1.5 text-[10px] leading-snug text-zinc-500">What the Black Hole tool makes for the player. The holes you place yourself keep what you gave them.</span>
                </details>
                <div class="flex flex-col gap-1.5">
                    <span class="text-xs font-semibold text-zinc-300">The black holes must</span>
                    <div class="grid grid-cols-2 gap-2">
                        <select data-feed-kind class="${FIELD}">
                            ${FEED_KINDS.map(([k, label]) => `<option value="${k}">${label}</option>`).join('')}
                        </select>
                        <select data-feed-food class="${FIELD}">
                            <option value="">Anything</option>
                            ${FEED_FOODS.map(n => `<option value="${n}">${foodLabel(n)}</option>`).join('')}
                        </select>
                    </div>
                    <div data-feed-amount class="flex items-center gap-3">
                        <input data-feed-crates type="range" min="1" max="${FEED_CRATES_MAX}" step="1" class="flex-1" aria-label="How much">
                        <span data-feed-value class="w-28 text-right text-xs font-mono-code text-purple-300"></span>
                    </div>
                    <span data-feed-help class="text-[10px] leading-snug text-zinc-500"></span>
                </div>
                <details data-dispenser-section class="group">
                    <summary class="flex items-center justify-between gap-3 list-none [&::-webkit-details-marker]:hidden cursor-pointer text-xs font-semibold text-zinc-300">
                        <span class="shrink-0">The player's dispenser</span>
                        <span class="flex items-center gap-1 min-w-0 font-normal text-zinc-400">
                            <span data-dispenser-summary class="truncate"></span>${icon('chevron-down', 'w-3.5 h-3.5 shrink-0 transition-transform group-open:rotate-180')}
                        </span>
                    </summary>
                    <div data-dispenser-controls class="flex flex-col gap-2 mt-2 p-2.5 rounded-xl bg-black/30 border border-white/5"></div>
                    <span class="block mt-1.5 text-[10px] leading-snug text-zinc-500">What the Dispenser tool makes for the player. The dispensers you place yourself keep what you gave them (select one to change it).</span>
                </details>
                <div data-pulley-section class="flex flex-col gap-1.5">
                    <span class="text-xs font-semibold text-zinc-300">The player's pulleys</span>
                    <label class="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                        <input type="checkbox" data-pulley-wheels class="accent-indigo-500">The player may place wheels
                    </label>
                    <div data-pulley-size class="flex items-center gap-3">
                        <span class="text-xs text-zinc-400 shrink-0">Wheel size</span>
                        <input data-pulley-r type="range" min="${WHEEL_R_MIN}" max="${WHEEL_R_MAX}" step="1" class="flex-1" aria-label="Wheel size">
                        <span data-pulley-r-value class="w-12 text-right text-xs font-mono-code text-slate-300"></span>
                    </div>
                    <label class="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                        <input type="checkbox" data-pulley-breakable class="accent-rose-500">The player's ropes are Breakable
                    </label>
                    <div data-pulley-load-row class="flex items-center gap-3">
                        <span class="text-xs text-zinc-400 shrink-0">Snaps over</span>
                        <input data-pulley-load type="range" min="${BREAK_LOAD_MIN}" max="${BREAK_LOAD_MAX}" step="1" class="flex-1" aria-label="Breakable rope's load">
                        <span data-pulley-load-value class="w-12 text-right text-xs font-mono-code text-rose-300"></span>
                    </div>
                    <label class="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                        <input type="checkbox" data-pulley-wood class="accent-amber-600">The player's ropes are wood (they burn)
                    </label>
                    <label class="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                        <input type="checkbox" data-pulley-metal class="accent-slate-400">The player's ropes are metal cables (they conduct)
                    </label>
                    <span data-pulley-help class="text-[10px] leading-snug text-zinc-500"></span>
                </div>
                <div data-gun-section class="flex flex-col gap-1.5">
                    <div class="flex justify-between items-center">
                        <span class="text-xs font-semibold text-zinc-300">The player's hole gun: power</span>
                        <span data-gun-value class="text-xs font-mono-code text-purple-300"></span>
                    </div>
                    <input data-gun-power type="range" min="0.4" max="3" step="0.1" aria-label="Hole gun power">
                </div>
                <button data-close class="${BTN_PRIMARY}">Done</button>
            </div>
        </div>
    </div>`;
}

function barHtml(kicker) {
    return `
    <div class="pointer-events-auto glass-panel rounded-2xl flex items-center gap-1.5 p-1.5 screen-enter">
        <button data-act="menu" class="${BTN_SMALL}" title="Main menu">${icon('house', 'w-4 h-4')}</button>
        <button data-act="mylevels" class="${BTN_SMALL}" title="My Levels">${icon('folder-heart', 'w-4 h-4')}</button>
        <button data-act="settings" class="flex flex-col items-start min-w-0 max-w-[220px] px-2.5 py-1 rounded-xl hover:bg-white/10 cursor-pointer text-left" title="Level settings">
            <span class="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">${escapeHtml(kicker)}</span>
            <span data-title class="text-sm font-semibold text-white truncate max-w-full"></span>
        </button>
        <button data-act="settings" class="${BTN_SMALL}" title="Level settings">${icon('sliders-horizontal', 'w-4 h-4')}<span class="hidden sm:inline">Settings</span></button>
        <span data-status class="hidden md:flex items-center gap-1 px-2 text-[11px] text-zinc-400 whitespace-nowrap"></span>
        <button data-act="download" class="${BTN_SMALL} hidden" title="Download the level file, to put in levels/ by hand">${icon('download', 'w-4 h-4')}</button>
        <button data-act="test" class="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white text-xs font-semibold shadow-lg shadow-emerald-500/25 transition-all active:scale-95 cursor-pointer" title="Save and play the level">
            ${icon('play', 'w-4 h-4 fill-current')}Test
        </button>
        <button data-act="new" class="${BTN_SMALL}" title="Start a new level">${icon('file-plus-2', 'w-4 h-4')}<span class="hidden lg:inline">New</span></button>
    </div>
    <div data-problems class="flex flex-wrap gap-1.5"></div>`;
}

export const editorScreen = {
    mode: 'editor',
    pausesWorld: true,
    mount(layer, arg) {
        if (!arg) {
            const last = lastEditedLevel();
            goTo(getLevel(last) ? `editor/${last}` : 'editor/new', { replace: true });
            return null;
        }
        let id = arg;
        let stored = false; // kept in My Levels yet
        // A campaign level: its place in the campaign, and how writing it to its file went
        const game = arg.startsWith('game:');
        const gameIndex = game ? CHALLENGES.findIndex(level => level.id === arg.slice(5)) : -1;
        let fileStatus = null; // null (untouched), 'saving', 'saved' or 'failed'
        if (game) {
            if (gameIndex < 0 || !loadLevelIntoEditor(structuredClone(LEVEL_FILES[gameIndex]), { game: true })) {
                showToast("There's no campaign level called that");
                goTo('levels', { replace: true });
                return null;
            }
            stored = true;
        } else if (arg === 'new') {
            id = newLevelId();
            startNewLevel();
        } else {
            const entry = getLevel(arg);
            if (!entry || !loadLevelIntoEditor(sanitizeLevelDef(entry.def))) {
                showToast("That level isn't in My Levels");
                goTo('editor/new', { replace: true });
                return null;
            }
            stored = true;
            rememberLastEdited(id);
        }

        const root = document.createElement('div');
        root.className = 'absolute left-4 bottom-4 flex flex-col-reverse items-start gap-2 max-w-[calc(100vw-2rem)]';
        root.innerHTML = barHtml(game ? `Campaign level ${gameIndex + 1}` : 'Level editor');
        const modal = document.createElement('div');
        modal.className = 'absolute inset-0 hidden';
        layer.append(root, modal);
        drawIcons();

        const currentDef = () => (game ? toLevelFile(buildLevelDef()) : buildLevelDef());
        let lastJson = JSON.stringify(currentDef()); // what is in My Levels or the file (or the untouched new level)
        let saveTimer = null;

        const refresh = () => {
            const def = buildLevelDef();
            const meta = state.editorLevel.meta;
            root.querySelector('[data-title]').textContent = meta.title || 'Untitled level';
            const problems = levelProblems(def);
            root.querySelector('[data-problems]').innerHTML = problems.map(p =>
                `<span class="flex items-center gap-1 px-2 py-1 rounded-lg glass-panel text-[11px] text-amber-200">${icon('circle-alert', 'w-3 h-3')}${escapeHtml(p)}</span>`
            ).join('');
            const entry = stored && !game ? getLevel(id) : null;
            let status = `${icon('circle-dashed', 'w-3 h-3')}Not saved yet`;
            if (entry && isTested(entry)) status = `${icon('badge-check', 'w-3 h-3 text-emerald-400')}Saved · tested`;
            else if (entry) status = `${icon('check', 'w-3 h-3')}Saved · not tested`;
            if (game) {
                const file = `levels/${meta.id}.json`;
                status = {
                    saving: `${icon('loader', 'w-3 h-3')}Saving…`,
                    saved: `${icon('check', 'w-3 h-3 text-emerald-400')}Saved to ${file}`,
                    failed: `${icon('circle-alert', 'w-3 h-3 text-amber-300')}Not saved: start the game with dev/serve.py`
                }[fileStatus] || `${icon('file-json', 'w-3 h-3')}${file}`;
                root.querySelector('[data-act="download"]').classList.toggle('hidden', fileStatus !== 'failed');
            }
            root.querySelector('[data-status]').innerHTML = status;
            const test = root.querySelector('[data-act="test"]');
            test.classList.toggle('opacity-50', problems.length > 0);
            test.title = problems.length > 0 ? problems.join('. ') : 'Save and play the level';
            drawIcons();
        };

        // force: keep it even if nothing changed (a new level about to be tested)
        const saveNow = (force = false) => {
            clearTimeout(saveTimer);
            saveTimer = null;
            if (!state.editorLevel) return true;
            if (game) return saveGameLevel();
            const def = buildLevelDef();
            const json = JSON.stringify(def);
            if (json === lastJson && (stored || !force)) return true;
            if (!saveLevel(id, def)) {
                showToast("Couldn't save: this browser's storage is full");
                return false;
            }
            lastJson = json;
            if (!stored) {
                stored = true;
                renameBase(`editor/${id}`);
            }
            rememberLastEdited(id);
            refresh();
            return true;
        };
        // A campaign level: playing it plays the change at once, and the file follows as soon as the server
        // has written it. A failed write is tried again with the next change.
        const saveGameLevel = () => {
            const def = toLevelFile(buildLevelDef());
            const json = JSON.stringify(def);
            if (json === lastJson) return true;
            lastJson = json;
            replaceLevelFile(gameIndex, JSON.parse(formatLevelFile(def)));
            fileStatus = 'saving';
            saveLevelFile(def).then(ok => {
                if (!ok && lastJson === json) lastJson = null;
                fileStatus = ok ? 'saved' : 'failed';
                if (root.isConnected) refresh();
            });
            refresh();
            return true;
        };
        const scheduleSave = () => {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
            refresh();
        };
        setEditorSaver(scheduleSave);

        // ---- Level settings ----
        const closeSettings = () => {
            modal.classList.add('hidden');
            modal.replaceChildren();
        };
        const openSettings = () => {
            const meta = state.editorLevel.meta;
            modal.innerHTML = settingsHtml(game);
            modal.classList.remove('hidden');
            drawIcons();
            const changed = () => {
                paint();
                scheduleSave();
            };
            const paint = () => {
                modal.querySelector('[data-value="pieces"]').textContent = meta.pieces;
                modal.querySelector('[data-value="par"]').textContent = meta.par;
                if (game) modal.querySelector('[data-value="difficulty"]').textContent = meta.difficulty || 1;
                modal.querySelectorAll('[data-gravity]').forEach(b => {
                    const on = b.dataset.gravity === meta.gravityDir;
                    b.classList.toggle('bg-white/15', on);
                    b.classList.toggle('text-emerald-300', on);
                    b.classList.toggle('text-zinc-400', !on);
                });
                const any = !meta.tools;
                modal.querySelectorAll('[data-tool-choice]').forEach(cb => {
                    cb.checked = any || meta.tools.includes(cb.dataset.toolChoice);
                });
                const count = any ? PLAYER_TOOLS.length : meta.tools.length;
                const help = modal.querySelector('[data-tools-help]');
                help.textContent = count === 0
                    ? 'Pick at least one tool.'
                    : `${any ? 'Any tool' : `${count} of ${PLAYER_TOOLS.length}`}. The eraser is always allowed and costs nothing; Grab never is.`;
                help.classList.toggle('text-amber-300', count === 0);
                help.classList.toggle('text-zinc-500', count > 0);
                // The settings for a tool show only while the player has it
                const has = tool => any || meta.tools.includes(tool);
                modal.querySelector('[data-hole-section]').classList.toggle('hidden', !has('blackhole'));
                modal.querySelector('[data-gun-section]').classList.toggle('hidden', !has('holegun'));
                modal.querySelector('[data-pulley-section]').classList.toggle('hidden', !has('pulley'));
                modal.querySelector('[data-dispenser-section]').classList.toggle('hidden', !has('dispenser'));
                modal.querySelector('[data-shape-section]').classList.toggle('hidden', !has('shape'));
                modal.querySelector('[data-liquid-section]').classList.toggle('hidden', !has('fluid'));
                const shapes = levelShapes(meta.toolSettings);
                modal.querySelectorAll('[data-shape-choice]').forEach(b => {
                    const on = shapes.includes(b.dataset.shapeChoice);
                    b.classList.toggle('bg-indigo-500/25', on);
                    b.classList.toggle('border-indigo-400/60', on);
                    b.classList.toggle('text-white', on);
                    b.classList.toggle('border-transparent', !on);
                    b.classList.toggle('text-zinc-500', !on);
                });
            };
            modal.querySelectorAll('[data-field]').forEach(input => {
                input.value = meta[input.dataset.field] || '';
                input.addEventListener('input', () => {
                    meta[input.dataset.field] = input.value.trim() || (input.dataset.field === 'title' ? 'Untitled level' : '');
                    scheduleSave();
                });
            });
            modal.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => {
                const by = Number(b.dataset.by);
                if (b.dataset.step === 'pieces') {
                    meta.pieces = Math.max(1, Math.min(MAX_PIECES, meta.pieces + by));
                    meta.par = Math.min(meta.par, meta.pieces);
                } else if (b.dataset.step === 'difficulty') {
                    meta.difficulty = Math.max(1, Math.min(5, (meta.difficulty || 1) + by));
                } else {
                    meta.par = Math.max(1, Math.min(meta.pieces, meta.par + by));
                }
                changed();
            }));
            modal.querySelectorAll('[data-setting]').forEach(sel => {
                const key = sel.dataset.setting;
                sel.value = (meta.toolSettings && meta.toolSettings[key]) || '';
                sel.addEventListener('change', () => {
                    const next = { ...(meta.toolSettings || {}) };
                    if (sel.value) next[key] = sel.value;
                    else delete next[key];
                    meta.toolSettings = Object.keys(next).length > 0 ? next : null;
                    scheduleSave();
                });
            });
            // The holes the player's Black Hole tool makes and the hole gun's power: the same controls as the
            // tool's own panel, kept in the level's tool settings. Only what differs from a plain hole is
            // kept, so a level that leaves them alone says nothing about holes, as levels always have.
            const holeSetting = key => (meta.toolSettings && key in meta.toolSettings ? meta.toolSettings[key] : PLAIN_HOLE_SETTINGS[key]);
            const keepHoleSetting = (key, value) => {
                const next = { ...(meta.toolSettings || {}) };
                if (JSON.stringify(value) === JSON.stringify(PLAIN_HOLE_SETTINGS[key])) delete next[key];
                else next[key] = value;
                meta.toolSettings = Object.keys(next).length > 0 ? next : null;
                showHoles();
                scheduleSave();
            };
            const holes = settingsSource(holeSetting, keepHoleSetting);
            const showHoles = () => {
                const rails = holeSetting('wellRails') ? ', rails' : '';
                modal.querySelector('[data-hole-summary]').textContent = holeInWords(holes.read()) + rails;
            };
            makeHoleControls(modal.querySelector('[data-hole-controls]'), holes);
            showHoles();
            const rails = modal.querySelector('[data-hole-rails]');
            rails.checked = holeSetting('wellRails');
            rails.addEventListener('change', () => keepHoleSetting('wellRails', rails.checked));
            // Folded away until asked for, unless this level has set its holes up
            modal.querySelector('[data-hole-section]').open = Object.keys(PLAIN_HOLE_SETTINGS)
                .some(key => key !== 'gunPower' && meta.toolSettings && key in meta.toolSettings);
            // The dispenser the player's Dispenser tool makes: the tool's own controls, kept in the level's tool
            // settings only where they differ from a plain one (water, 15 a second, 120 drops)
            const dispenserSetting = key => (meta.toolSettings && key in meta.toolSettings ? meta.toolSettings[key] : PLAIN_DISPENSER_SETTINGS[key]);
            const keepDispenserSetting = (key, value) => {
                const next = { ...(meta.toolSettings || {}) };
                if (value === PLAIN_DISPENSER_SETTINGS[key]) delete next[key];
                else next[key] = key === 'dispenserCapacity' ? Math.round(value) : value;
                meta.toolSettings = Object.keys(next).length > 0 ? next : null;
                showDispenser();
                scheduleSave();
            };
            const dispensers = dispenserSettingsSource(dispenserSetting, keepDispenserSetting);
            const showDispenser = () => {
                modal.querySelector('[data-dispenser-summary]').textContent = dispenserInWords(dispensers.read());
            };
            makeDispenserControls(modal.querySelector('[data-dispenser-controls]'), dispensers);
            showDispenser();
            modal.querySelector('[data-dispenser-section]').open = Object.keys(PLAIN_DISPENSER_SETTINGS)
                .some(key => meta.toolSettings && key in meta.toolSettings);
            // What the level's black holes (and the player's) must eat: kept in meta.feed, the way
            // challenges/feeding.js reads it, or left out for a level without a rule
            const feedKind = modal.querySelector('[data-feed-kind]');
            const feedFood = modal.querySelector('[data-feed-food]');
            const feedCrates = modal.querySelector('[data-feed-crates]');
            const feedNow = () => {
                const f = meta.feed;
                const amount = f ? (f.atLeast !== undefined ? f.atLeast : f.atMost) : undefined;
                return {
                    kind: feedKindOf(f),
                    food: (f && ((f.only && f.only[0]) || '')) || '',
                    crates: amount > 0 ? Math.round(amount / CRATE) : 6
                };
            };
            const showFeed = () => {
                const { kind, food, crates } = feedNow();
                feedKind.value = kind;
                feedFood.value = food;
                feedCrates.value = crates;
                const amounted = kind === 'atLeast' || kind === 'atMost';
                feedFood.disabled = !amounted && kind !== 'never';
                feedFood.classList.toggle('opacity-40', feedFood.disabled);
                modal.querySelector('[data-feed-amount]').classList.toggle('hidden', !amounted);
                modal.querySelector('[data-feed-value]').textContent = `${crates} crate${crates === 1 ? '' : 's'}' worth`;
                const what = food ? foodLabel(food).replace(/^\S+ /, '').toLowerCase() : '';
                modal.querySelector('[data-feed-help]').textContent = {
                    '': 'The goal counts however much the black holes eat.',
                    atLeast: `The goal counts only once the black holes have eaten this much${what ? ` ${what}` : ''}. A crate is 40 × 40 px.`,
                    atMost: `Eating more than this${what ? ` ${what}` : ''} loses the level, like a popped ball. A crate is 40 × 40 px.`,
                    never: `One bite of ${what || 'anything'} loses the level.`,
                    starve: 'The goal counts only once every black hole is gone: give them the Evaporates behaviour.'
                }[kind];
            };
            const keepFeed = () => {
                const kind = feedKind.value;
                const food = feedFood.value;
                const amount = Number(feedCrates.value) * CRATE;
                const raw = { atLeast: { atLeast: amount }, atMost: { atMost: amount }, never: { atMost: 0 }, starve: { starve: true } }[kind];
                if (raw && food && kind !== 'starve') raw.only = [food];
                const feed = cleanFeed(raw);
                if (feed) meta.feed = feed;
                else delete meta.feed;
                showFeed();
                scheduleSave();
            };
            [feedKind, feedFood].forEach(el => el.addEventListener('change', keepFeed));
            feedCrates.addEventListener('input', keepFeed);
            showFeed();
            const gun = modal.querySelector('[data-gun-power]');
            const showGun = () => { modal.querySelector('[data-gun-value]').textContent = `${holeSetting('gunPower').toFixed(1)}x`; };
            gun.value = holeSetting('gunPower');
            gun.addEventListener('input', () => {
                keepHoleSetting('gunPower', parseFloat(gun.value));
                showGun();
            });
            showGun();
            // The Liquid tool's flow and the most one pour holds, kept in the tool settings only when they differ from
            // a plain pour (flow 1, no limit)
            const keepToolSetting = (key, value, plain) => {
                const next = { ...(meta.toolSettings || {}) };
                if (value === plain) delete next[key];
                else next[key] = value;
                meta.toolSettings = Object.keys(next).length > 0 ? next : null;
                showLiquid();
                scheduleSave();
            };
            const fluidRate = modal.querySelector('[data-fluid-rate]');
            const fluidLimit = modal.querySelector('[data-fluid-limit]');
            const showLiquid = () => {
                const ts = meta.toolSettings || {};
                const rate = ts.fluidRate || 1;
                const limit = ts.fluidLimit || 0;
                fluidRate.value = String(rate);
                fluidLimit.value = String(limit);
                modal.querySelector('[data-fluid-rate-value]').textContent = `${rate.toFixed(2)}x`;
                modal.querySelector('[data-fluid-limit-value]').textContent = limit > 0 ? `${limit} drops` : 'Unlimited';
            };
            fluidRate.addEventListener('input', () => keepToolSetting('fluidRate', parseFloat(fluidRate.value), 1));
            fluidLimit.addEventListener('input', () => keepToolSetting('fluidLimit', parseInt(fluidLimit.value, 10), 0));
            showLiquid();
            // The Pulley tool: wheels allowed (left out: they are) or ropes only over the level's own wheels, the
            // wheels' size (left out at the tool's own 16 px), and whether the player's ropes are Breakable (left out:
            // they aren't) with their load (left out at the tool's own 20), and whether they are wood or metal (left out:
            // plain; one or the other)
            const pulleyWheels = modal.querySelector('[data-pulley-wheels]');
            const pulleyR = modal.querySelector('[data-pulley-r]');
            const pulleyBreakable = modal.querySelector('[data-pulley-breakable]');
            const pulleyLoad = modal.querySelector('[data-pulley-load]');
            const pulleyWood = modal.querySelector('[data-pulley-wood]');
            const pulleyMetal = modal.querySelector('[data-pulley-metal]');
            const showPulley = () => {
                const ts = meta.toolSettings || {};
                const may = ts.pulleyWheels !== false;
                const r = ts.pulleyWheelR || WHEEL_R;
                pulleyWheels.checked = may;
                pulleyR.value = String(r);
                modal.querySelector('[data-pulley-r-value]').textContent = `${r} px`;
                modal.querySelector('[data-pulley-size]').classList.toggle('hidden', !may);
                const breakable = ts.pulleyBreakable === true;
                const load = ts.pulleyLoad || BREAK_LOAD;
                pulleyBreakable.checked = breakable;
                pulleyLoad.value = String(load);
                modal.querySelector('[data-pulley-load-value]').textContent = String(load);
                modal.querySelector('[data-pulley-load-row]').classList.toggle('hidden', !breakable);
                const metal = ts.pulleyMetal === true;
                const wood = !metal && ts.pulleyWood === true;
                pulleyWood.checked = wood;
                pulleyMetal.checked = metal;
                modal.querySelector('[data-pulley-help]').textContent = (may
                    ? 'A click places a wheel (a piece), a drag across wheels threads a rope (a piece).'
                    : 'Ropes only, over the wheels you place in the level: place them with the Pulley tool. A rope is a piece.')
                    + (breakable ? ` The player's ropes snap when they pull harder than ${load} (a hanging weight of ${load}; a weight falling into a slack rope pulls far harder). The level's own ropes are Breakable if you made them so.` : '')
                    + (wood ? ' The player\'s ropes are wood: fire, lava or the blowtorch lights one, and it parts where it caught a few seconds later. The level\'s own ropes are wood if you made them so.' : '')
                    + (metal ? ' The player\'s ropes are metal cables: one carries a current between the things it is tied to, and a short circuit through it melts it. The level\'s own ropes are cables if you made them so.' : '');
            };
            // pairs: [key, value, plain] each, written in one update (showPulley sets the boxes from what is stored,
            // so a second call would read a box the first has just put back)
            const keepPulleys = pairs => {
                const next = { ...(meta.toolSettings || {}) };
                for (const [key, value, plain] of pairs) {
                    if (value === plain) delete next[key];
                    else next[key] = value;
                }
                meta.toolSettings = Object.keys(next).length > 0 ? next : null;
                showPulley();
                scheduleSave();
            };
            const keepPulley = (key, value, plain) => keepPulleys([[key, value, plain]]);
            pulleyWheels.addEventListener('change', () => keepPulley('pulleyWheels', pulleyWheels.checked, true));
            pulleyR.addEventListener('input', () => keepPulley('pulleyWheelR', parseInt(pulleyR.value, 10), WHEEL_R));
            pulleyBreakable.addEventListener('change', () => keepPulley('pulleyBreakable', pulleyBreakable.checked, false));
            pulleyLoad.addEventListener('input', () => keepPulley('pulleyLoad', parseInt(pulleyLoad.value, 10), BREAK_LOAD));
            // (wood or metal, not both: ticking one clears the other)
            pulleyWood.addEventListener('change', () => {
                const on = pulleyWood.checked;
                keepPulleys(on ? [['pulleyMetal', false, false], ['pulleyWood', true, false]] : [['pulleyWood', false, false]]);
            });
            pulleyMetal.addEventListener('change', () => {
                const on = pulleyMetal.checked;
                keepPulleys(on ? [['pulleyWood', false, false], ['pulleyMetal', true, false]] : [['pulleyMetal', false, false]]);
            });
            showPulley();
            modal.querySelectorAll('[data-gravity]').forEach(b => b.addEventListener('click', () => {
                meta.gravityDir = b.dataset.gravity;
                changed();
            }));
            // All: any tool (null). None: an empty list, which the level can't be tested with until a tool is picked.
            modal.querySelectorAll('[data-all-tools]').forEach(b => b.addEventListener('click', () => {
                meta.tools = b.dataset.allTools === 'all' ? null : [];
                changed();
            }));
            modal.querySelectorAll('[data-tool-choice]').forEach(cb => cb.addEventListener('change', () => {
                const picked = [...modal.querySelectorAll('[data-tool-choice]')].filter(x => x.checked)
                    .map(x => x.dataset.toolChoice);
                meta.tools = picked.length === PLAYER_TOOLS.length ? null : picked;
                changed();
            }));
            // The Shape tool's shapes: one is the shape it draws (singleShapeType, left out for a rectangle); with
            // more, shapeTypes lists them and the player picks between them, starting from singleShapeType
            modal.querySelectorAll('[data-shape-choice]').forEach(b => b.addEventListener('click', () => {
                const before = levelShapes(meta.toolSettings);
                const t = b.dataset.shapeChoice;
                const wanted = before.includes(t) ? before.filter(x => x !== t) : [...before, t];
                if (wanted.length === 0) {
                    showToast('Allow at least one shape');
                    return;
                }
                const list = SHAPE_TYPES.filter(x => wanted.includes(x));
                const next = { ...(meta.toolSettings || {}) };
                const first = list.includes(next.singleShapeType) ? next.singleShapeType : list[0];
                if (first === 'rectangle') delete next.singleShapeType;
                else next.singleShapeType = first;
                if (list.length > 1) next.shapeTypes = list;
                else delete next.shapeTypes;
                meta.toolSettings = Object.keys(next).length > 0 ? next : null;
                changed();
            }));
            modal.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', closeSettings));
            paint();
            modal.querySelector('[data-field="title"]').focus();
        };
        // Typing in the settings must not reach the world's shortcuts (Space, Ctrl+Z, K, R...)
        modal.addEventListener('keydown', e => {
            e.stopPropagation();
            if (e.key === 'Escape') closeSettings();
        });

        root.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', () => {
            const act = btn.dataset.act;
            if (act === 'menu') goTo('menu');
            else if (act === 'mylevels') goTo('mylevels');
            else if (act === 'settings') openSettings();
            else if (act === 'download') downloadLevelFile(toLevelFile(buildLevelDef()));
            else if (act === 'new') {
                saveNow();
                if (stored) goTo('editor/new');
                else {
                    startNewLevel(); // still the unsaved new level: start it over in place
                    lastJson = JSON.stringify(buildLevelDef());
                    refresh();
                    showToast('New level');
                }
            } else if (act === 'test') {
                const problems = levelProblems(buildLevelDef());
                if (problems.length > 0) {
                    showToast(`Not ready to test: ${problems.join(', ').toLowerCase()}`);
                    return;
                }
                if (!saveNow(true)) return;
                openLevelPlay(`test/${id}`);
            }
        }));

        refresh();
        return () => {
            saveNow(); // still in editor mode here
            setEditorSaver(null);
            state.editorLevel = null;
            state.editorDrag = null;
            if (EDITOR_TOOLS.includes(state.activeTool)) selectTool('freehand');
            clearCanvas(true);
        };
    }
};
