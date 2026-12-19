// The pause menu over a level or the sandbox (Esc, or the menu button).
import { restartChallenge, retryChallenge } from '../../challenges/challenge.js';
import { feedingNote } from '../../challenges/feeding.js';
import { leaveLevel } from './custom-play.js';
import { state } from '../../core/state.js';
import { BREAK_LOAD } from '../../physics/pulley-joints.js';
import { PRESET_GROUPS, loadPresetContraption } from '../../scene/presets.js';
import { closeScreen, currentBase, goTo } from '../screens.js';
import { BTN, BTN_PRIMARY, BTN_SMALL, drawIcons, escapeHtml, icon } from './kit.js';

// The sandbox's presets: a button that opens a list of them, each one loading straight away
function presetPicker() {
    const groups = PRESET_GROUPS.map(g => `
        <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mt-1">${escapeHtml(g.title)}</p>
        <div class="grid grid-cols-2 gap-1.5">
            ${g.presets.map(([name, title]) => `<button data-preset="${name}" class="${BTN_SMALL} text-center">${escapeHtml(title)}</button>`).join('')}
        </div>`).join('');
    return `
        <button data-act="presets" class="${BTN}" aria-expanded="false">${icon('wand-2', 'w-4 h-4 text-amber-400')}Load a preset</button>
        <div data-presets class="hidden flex-col gap-1.5">${groups}</div>`;
}

// What is special about this level, one short line each: its gravity, its chimes, what its black holes may
// eat, rockets on W, tied ropes
function levelNotes(c) {
    const level = c.level;
    const set = level.toolSettings || {};
    const notes = [];
    if (level.gravityFlip) notes.push(`Gravity flips over every ${Math.round(level.gravityFlip / 60)} seconds`);
    else if (level.gravityDir === 'up') notes.push('Gravity points up in this level');
    else if (level.gravityDir === 'zero') notes.push('No gravity in this level: things keep going once pushed');
    if (c.chimes && c.chimes.length) {
        notes.push(c.chimesInOrder ? 'Ring the chimes in order (1, 2, 3...), then reach the goal'
            : 'Ring every chime (♪ on the bar), then reach the goal');
    }
    const feeding = feedingNote(c);
    if (feeding) notes.push(feeding);
    const rockets = (c.tools && c.tools.includes('thruster')) || (c.levelThrusters && c.levelThrusters.length);
    if (rockets && set.thrusterAuto === false) notes.push('Hold W: fire rockets');
    if (c.tools && c.tools.includes('chain') && set.chainAnchor) notes.push('Ropes tie on to whatever their ends touch');
    if (c.tools && c.tools.includes('pulley')) {
        notes.push(set.pulleyWheels === false
            ? 'Pulley: pull a rope round the level\'s own wheels (no new wheels in this level); drag a rope\'s end to tie it again'
            : 'Pulley: click places a wheel, a drag pulls a rope round wheels; drag a rope\'s end to tie it again, or a wheel of yours to move it (before Go)');
        if (set.pulleyBreakable) notes.push(`Your ropes are Breakable: one snaps when it pulls harder than ${set.pulleyLoad || BREAK_LOAD} (a jolt pulls far harder than a weight hanging still)`);
        if (set.pulleyMetal) notes.push('Your ropes are metal cables: one carries a current between the things it is tied to, and a short circuit through it melts it');
        else if (set.pulleyWood) notes.push('Your ropes are wood: fire, lava or the blowtorch lights one, and it parts where it caught a few seconds later');
    }
    return notes;
}

export const pauseScreen = {
    overlay: true,
    mount(layer) {
        const where = currentBase();
        if (!['play', 'sandbox', 'test', 'editor', 'mine', 'playlevel'].includes(where)) {
            goTo('menu', { replace: true }); // nothing to pause
            return null;
        }
        const inLevel = where !== 'sandbox' && where !== 'editor' && state.challenge;
        const testing = inLevel && state.challenge.custom && leaveLevel;
        let subtitle = where === 'editor' ? 'Level editor' : 'Sandbox';
        if (testing) subtitle = escapeHtml(`${state.challenge.level.prefix || ''}${state.challenge.level.title}`);
        else if (inLevel) subtitle = `Level ${state.challenge.index + 1}: ${escapeHtml(state.challenge.level.title)}`;
        const c = state.challenge;
        const progress = inLevel ? [
            `${c.used} of ${c.maxPieces} piece${c.maxPieces === 1 ? '' : 's'} used`,
            `par ${c.par}`,
            c.pickups.length ? `${c.pickups.filter(p => p.taken).length} of ${c.pickups.length} stars picked up` : ''
        ].filter(Boolean).join(' · ') : '';
        layer.innerHTML = `
        <div class="absolute inset-0 bg-black/55 backdrop-blur-sm" data-act="resume"></div>
        <div class="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
            <div class="pointer-events-auto glass-panel rounded-3xl w-[min(320px,100%)] max-h-[94vh] overflow-y-auto no-scrollbar p-6 [@media(max-height:520px)]:p-4 flex flex-col gap-4 [@media(max-height:520px)]:gap-3 screen-pop">
                <div class="flex flex-col items-center gap-1 text-center">
                    <h2 class="text-2xl font-bold text-white">Paused</h2>
                    <p class="text-xs text-zinc-400">${subtitle}</p>
                    ${inLevel && c.level.hint ? `<p class="text-xs text-zinc-300 mt-1">${escapeHtml(c.level.hint)}</p>` : ''}
                    ${progress ? `<p class="text-[11px] text-indigo-300 mt-1">${progress}</p>` : ''}
                </div>
                <div class="flex flex-col gap-2.5">
                    <button data-act="resume" class="${BTN_PRIMARY}">${icon('play', 'w-5 h-5')}Resume</button>
                    ${where === 'sandbox' ? presetPicker() : ''}
                    ${inLevel ? `<button data-act="retry" class="${BTN}" title="Snap everything back and keep your pieces">${icon('rotate-ccw', 'w-4 h-4')}Retry</button>` : ''}
                    ${inLevel ? `<button data-act="restart" class="${BTN}" title="Start over without your pieces">${icon('refresh-ccw', 'w-4 h-4')}Restart level</button>` : ''}
                    <button data-act="options" class="${BTN}">${icon('settings', 'w-4 h-4')}Options</button>
                    ${inLevel && !testing ? `<button data-act="levels" class="${BTN}">${icon('layout-grid', 'w-4 h-4')}Level select</button>` : ''}
                    ${testing ? `<button data-act="leave" class="${BTN}">${icon(leaveLevel.icon, 'w-4 h-4')}${leaveLevel.label}</button>` : ''}
                    <button data-act="menu" class="${BTN}">${icon('house', 'w-4 h-4')}Main menu</button>
                </div>
                ${inLevel ? `<p class="text-[11px] text-zinc-500 text-center">Space: gravity · Ctrl+Z: undo a piece · R: restart level · Esc: pause</p>` : ''}
                ${inLevel ? levelNotes(c).map(n => `<p class="text-[11px] text-sky-300/80 text-center">${escapeHtml(n)}</p>`).join('') : ''}
                ${inLevel && c.tools && c.tools.includes('car') ? `<p class="text-[11px] text-zinc-500 text-center">A / D: drive · S: brake · W: booster · H: honk</p>` : ''}
                ${where === 'sandbox' ? `<p class="text-[11px] text-zinc-500 text-center">Space: gravity · right-drag: move · hold W: thrusters · A / D: drive cars · hold R: rewind · Esc: pause</p>` : ''}
            </div>
        </div>`;
        drawIcons();
        layer.querySelectorAll('[data-preset]').forEach(el => el.addEventListener('click', () => {
            closeScreen();
            loadPresetContraption(el.dataset.preset);
        }));
        layer.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
            const act = el.dataset.act;
            if (act === 'presets') {
                const list = layer.querySelector('[data-presets]');
                const open = list.classList.contains('hidden');
                list.classList.toggle('hidden', !open);
                list.classList.toggle('flex', open);
                el.setAttribute('aria-expanded', String(open));
            } else if (act === 'resume') closeScreen();
            else if (act === 'retry') {
                closeScreen();
                retryChallenge();
            } else if (act === 'restart') {
                closeScreen();
                restartChallenge();
            } else if (act === 'leave') goTo(leaveLevel.route, { replace: true });
            else if (act === 'options') goTo('options');
            else goTo(act, { replace: true });
        }));
        return null;
    }
};
