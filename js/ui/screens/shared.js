// A shared level's card (#level=<code>, from a share link): what the level is, and Play, Save to My Levels
// (then Edit a copy) or the main menu.
import { levelProblems, sanitizeLevelDef } from '../../editor/level.js';
import { levelPreviewCanvas } from '../../editor/preview.js';
import { compactNumbers, decodeLevel } from '../../editor/share.js';
import { levelList, newLevelId, saveLevel } from '../../editor/store.js';
import { startMenuDemo, stopMenuDemo } from '../../scene/demo.js';
import { goTo } from '../screens.js';
import { showToast } from '../toast.js';
import { openLevelPlay } from './custom-play.js';
import { BTN, BTN_PRIMARY, drawIcons, escapeHtml, icon } from './kit.js';

const TOOL_NAMES = {
    freehand: 'Ink', shape: 'Shape', spray: 'Spray', jelly: 'Jelly', fluid: 'Liquid', chain: 'Rope', wall: 'Platform',
    joint: 'Joint', thruster: 'Thruster', bomb: 'Bomb', blackhole: 'Black hole', holegun: 'Hole gun', laser: 'Laser', blowtorch: 'Blowtorch', hammer: 'Hammer', drill: 'Drill', welder: 'Welder', magnet: 'Magnet', fan: 'Fan', springpad: 'Spring pad', bumper: 'Bumper', conveyor: 'Conveyor', dispenser: 'Dispenser', portal: 'Portals', note: 'Note block'
};
const GRAVITY_NAMES = { down: 'Gravity down', zero: 'Zero-G', up: 'Gravity up' };

function sameLevel(a, b) {
    return JSON.stringify(a, compactNumbers) === JSON.stringify(b, compactNumbers);
}

// The level already in My Levels, if this link is one of them
function findSaved(def) {
    return levelList().find(e => {
        const mine = sanitizeLevelDef(e.def);
        return mine && sameLevel(mine, def);
    }) || null;
}

function chip(text, ic) {
    return `<span class="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 border border-white/5 text-[11px] text-zinc-300">${icon(ic, 'w-3 h-3')}${escapeHtml(text)}</span>`;
}

export const sharedScreen = {
    mode: 'menu',
    blocksWorld: true,
    menuDemo: true,
    mount(layer, code) {
        startMenuDemo();
        let alive = true;
        const root = document.createElement('div');
        root.className = 'absolute inset-0 flex items-center justify-center p-4 pointer-events-auto';
        root.innerHTML = `<div class="glass-panel rounded-3xl px-6 py-5 text-sm text-zinc-300 screen-enter">Opening the shared level…</div>`;
        layer.appendChild(root);

        decodeLevel(code || '').then(def => {
            if (!alive) return;
            if (!def) {
                root.innerHTML = `
                <div class="glass-panel rounded-3xl w-[min(360px,100%)] p-6 flex flex-col items-center gap-4 text-center screen-pop">
                    ${icon('link-2-off', 'w-8 h-8 text-rose-300')}
                    <div class="flex flex-col gap-1">
                        <h2 class="text-lg font-semibold text-white">This link couldn't be read</h2>
                        <p class="text-xs text-zinc-400">It may have been cut short when it was copied.</p>
                    </div>
                    <button data-menu class="${BTN}">${icon('house', 'w-4 h-4')}Main menu</button>
                </div>`;
                drawIcons();
                root.querySelector('[data-menu]').addEventListener('click', () => goTo('menu', { replace: true }));
                return;
            }
            const L = def.level;
            const pickups = L.pickups.length;
            const playable = levelProblems(def).length === 0;
            const chips = [
                chip(`${L.pieces} piece${L.pieces === 1 ? '' : 's'} · par ${L.par}`, 'puzzle'),
                pickups ? chip(`${pickups} star pickup${pickups === 1 ? '' : 's'}`, 'star') : '',
                chip(L.tools && L.tools.length > 0 ? L.tools.map(t => TOOL_NAMES[t]).join(', ') : 'Any tool', 'wrench'),
                chip(GRAVITY_NAMES[L.gravityDir], L.gravityDir === 'up' ? 'arrow-up' : L.gravityDir === 'zero' ? 'orbit' : 'arrow-down')
            ].join('');
            root.innerHTML = `
            <div class="glass-panel rounded-3xl w-[min(460px,100%)] max-h-[94vh] overflow-y-auto no-scrollbar p-5 flex flex-col gap-4 screen-pop">
                <div class="flex flex-col gap-1">
                    <span class="text-xs font-semibold uppercase tracking-wider text-pink-300">Shared level</span>
                    <h2 class="text-2xl font-bold text-white">${escapeHtml(L.title)}</h2>
                    ${L.hint ? `<p class="text-sm text-zinc-400">${escapeHtml(L.hint)}</p>` : ''}
                </div>
                <span data-preview></span>
                <div class="flex flex-wrap gap-1.5">${chips}</div>
                <div class="flex flex-col gap-2.5">
                    <button data-act="play" class="${BTN_PRIMARY}">${icon('play', 'w-5 h-5')}Play</button>
                    <div class="grid grid-cols-2 gap-2.5">
                        <button data-act="save" class="${BTN}"></button>
                        <button data-act="menu" class="${BTN}">${icon('house', 'w-4 h-4')}Main menu</button>
                    </div>
                </div>
            </div>`;
            root.querySelector('[data-preview]').replaceWith(levelPreviewCanvas(def));
            let saved = findSaved(def);
            const saveBtn = root.querySelector('[data-act="save"]');
            const paintSave = () => {
                saveBtn.innerHTML = saved
                    ? `${icon('pencil-ruler', 'w-4 h-4')}Edit my copy`
                    : `${icon('folder-heart', 'w-4 h-4')}Save to My Levels`;
                saveBtn.title = saved ? 'It is in My Levels: open it in the editor' : 'Keep a copy you can play and edit';
                drawIcons();
            };
            paintSave();
            root.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', () => {
                const act = btn.dataset.act;
                if (act === 'play') {
                    if (playable) openLevelPlay(`playlevel=${code}`);
                    else showToast('This level is missing its ball or goal, so it cannot be played');
                } else if (act === 'menu') goTo('menu');
                else if (saved) goTo(`editor/${saved.id}`);
                else {
                    const id = newLevelId();
                    saved = saveLevel(id, def);
                    if (saved) showToast(`Saved "${L.title}" to My Levels`);
                    else showToast("Couldn't save: this browser's storage is full");
                    paintSave();
                }
            }));
        });

        return next => {
            alive = false;
            if (!next || !next.menuDemo) stopMenuDemo();
        };
    }
};
