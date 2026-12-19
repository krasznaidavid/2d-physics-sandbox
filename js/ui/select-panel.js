// The Select tool's panel: what is selected, and its material, fixed or loose, bounce, friction, weight
// and colour. A setting the selected objects don't share shows "mixed" until it is set for all of them.
// With a hole selected it is that hole's panel instead: what the hole is now (holes grow), the controls
// the Black Hole tool has (ui/hole-panel.js builds both), set to this hole and changing it at once, and
// what it has eaten. Selected dispensers get their own controls (ui/dispenser-panel.js builds them) and a
// gauge of how full they are; a material and a colour are for the other things selected, not for dispensers,
// fans and magnets, which draw themselves.
import { state } from '../core/state.js';
import { FLUID_TYPES } from '../physics/fluids.js';
import { MATERIALS, MATERIAL_NAMES } from '../physics/materials.js';
import { setBounce, setColor, setFixed, setFriction, setMaterial, setWeight, toyOf, weightOf } from '../physics/body-props.js';
import { removeBodies } from '../scene/editing.js';
import { autoSaveScene } from '../scene/serialize.js';
import {
    beginEdit, beginHoleEdit, clearSelection, editable, deleteSelectedHole, editSelection, endEdit, endHoleEdit, selectAll,
    mirrorSelection, scaleSelection, selectedHole, selection, setHoleField, turnSelection
} from '../tools/select.js';
import { bellyOf, spitOut } from '../toys/holes/belly.js';
import { horizonOf, powerOf, spinOf } from '../toys/holes/size.js';
import { refillDispenser, setDispenserField } from '../toys/dispensers.js';
import { makeDispenserControls } from './dispenser-panel.js';
import { GADGET_SETTINGS, makeGadgetControls } from './gadget-panel.js';
import { makeHoleControls } from './hole-panel.js';
import { showToast } from './toast.js';
import { copySelection, cutSelection, duplicateSelection, hasClipboard, pasteClipboard } from '../tools/clipboard.js';
import { goalSelected } from '../tools/select-goal.js';

const EMPTY_TEXT = 'Nothing selected. Click an object or a hole, shift-click to add more objects, or drag a box across several.';
const GOAL_TEXT = 'The goal zone. Drag it to move it, or a handle on its corners and sides to resize it; Ctrl+Z undoes it.';

const CHIP_ON = 'select-chip flex items-center justify-center h-8 rounded-lg text-lg bg-indigo-500 cursor-pointer';
const CHIP_OFF = 'select-chip flex items-center justify-center h-8 rounded-lg text-lg bg-white/5 hover:bg-white/15 cursor-pointer';
const HOLE_REFRESH_MS = 300; // how often a selected hole's panel catches up with the simulation
const BELLY_ROWS = 6; // kinds of food listed before "and more"
const STEPS_PER_SECOND = 60;
const $ = id => document.getElementById(id);

// The one value every selected body shares, or undefined when they differ
function shared(bodies, fn) {
    const first = fn(bodies[0]);
    return bodies.every(b => fn(b) === first) ? first : undefined;
}

const near = (a, b) => Math.abs(a - b) < 0.005;

function sharedNumber(bodies, fn) {
    const first = fn(bodies[0]);
    return bodies.every(b => near(fn(b), first)) ? first : undefined;
}

const SLIDERS = [
    { key: 'Bounce', get: b => b.restitution, set: setBounce, show: v => v.toFixed(2), toSlider: v => v, fromSlider: v => v },
    { key: 'Friction', get: b => b.friction, set: setFriction, show: v => v.toFixed(2), toSlider: v => v, fromSlider: v => v },
    {
        // Weight on a log scale: 0.1x to 10x a plain object's
        key: 'Weight', get: weightOf, set: setWeight,
        show: v => `×${v < 1 ? v.toFixed(2) : v.toFixed(1)}`,
        toSlider: v => Math.log10(v), fromSlider: v => 10 ** v
    }
];

function show(el, on) {
    el.classList.toggle('hidden', !on);
    el.classList.toggle('flex', on);
}

// ---- A selected hole ------------------------------------------------------------------------------

let holeControls = null;
let holeTimer = null;
let shownNow = ''; // what the "now" rows and the food list were built from: rebuilt only when it changes
let shownBelly = '';

// The hole controls show the selected hole and change it (tools/select.js keeps each change as an undo step)
const holeSource = {
    read() {
        const well = selectedHole();
        if (!well) return null;
        return {
            mode: well.mode, strength: well.strength, swallow: !!well.swallow, spin: spinOf(well),
            jetAngle: well.jetAngle === undefined ? state.wellJetAngle : well.jetAngle,
            traits: well // a hole carries its traits as fields of its own
        };
    },
    write: setHoleField,
    begin: () => beginHoleEdit(),
    end: () => {
        endHoleEdit();
        refreshHole();
    }
};

// A meal's material as the player knows it: [emoji, name]
function foodName(material) {
    if (MATERIALS[material]) return [MATERIALS[material].emoji, MATERIALS[material].label];
    if (FLUID_TYPES[material]) return [FLUID_TYPES[material].emoji, FLUID_TYPES[material].label];
    return ['✨', material === 'plain' ? 'Plain' : String(material)];
}

const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const round2 = v => String(Math.round(v * 100) / 100);
const area = v => `${Math.round(v).toLocaleString('en-US')} px²`;

// What the hole is now: its pull and core follow what it has grown to, not the strength it was made with
function nowRows(well) {
    const black = well.mode === 'pull';
    const power = powerOf(well);
    const grown = power - well.strength;
    const rows = [[
        black ? 'Pull now' : 'Push now',
        `${round2(power)}x${Math.abs(grown) > 0.005 ? ` (made ${round2(well.strength)}x, ${grown > 0 ? 'grown' : 'shrunk'} ${round2(Math.abs(grown))})` : ''}`
    ]];
    if (black) {
        rows.push(['Core', `${Math.round(horizonOf(well))} px radius`]);
        const meals = well.meals || 0;
        rows.push(['Eaten', meals > 0 ? `${meals} bite${meals === 1 ? '' : 's'}, ${area(well.eaten || 0)}` : 'nothing yet']);
    }
    const speed = Math.hypot(well.vx || 0, well.vy || 0) * STEPS_PER_SECOND;
    if (well.anchorBody) rows.push(['Rides on', 'an object: it goes where that goes']);
    else if (speed >= 1) rows.push(['Moving', `${Math.round(speed)} px a second`]);
    return rows;
}

function bellyRows(well) {
    if (well.mode !== 'pull') return '<li class="text-zinc-500">A white hole eats nothing.</li>';
    const belly = bellyOf(well) || [];
    // Empty after it has eaten: it was spat out, or what it ate was not the kind that can come back
    if (belly.length === 0) return `<li class="text-zinc-500">${(well.meals || 0) > 0 ? 'Nothing left to spit out.' : 'Nothing yet.'}</li>`;
    const total = belly.reduce((sum, food) => sum + (food.area || 0), 0);
    const rows = belly.slice(0, BELLY_ROWS).map(food => {
        const [emoji, name] = foodName(food.material);
        const share = total > 0 ? `${Math.round(((food.area || 0) / total) * 100)}%` : '';
        return `<li class="flex items-center gap-1.5" title="${escapeHtml(name)}: ${food.count} eaten, ${area(food.area || 0)}">
            <span class="w-4 text-center">${emoji}</span><span class="flex-1 truncate">${escapeHtml(name)}</span>
            <span class="font-mono-code text-zinc-400">×${food.count}</span>
            <span class="w-9 text-right font-mono-code text-purple-300">${share}</span></li>`;
    });
    if (belly.length > BELLY_ROWS) rows.push(`<li class="text-zinc-500">and ${belly.length - BELLY_ROWS} more</li>`);
    return rows.join('');
}

// The hole's part of the panel, as the hole is now. Runs on a timer while one is selected: the simulation
// feeds, grows and moves it, and Rewind or Retry put it back.
function refreshHole() {
    const well = selectedHole();
    if (!well) return;
    $('selectCount').textContent = well.mode === 'push' ? 'White hole' : 'Black hole';
    holeControls.sync();
    const now = nowRows(well).map(([name, value]) => `<dt class="text-zinc-500">${name}</dt><dd class="text-zinc-200">${escapeHtml(value)}</dd>`).join('');
    if (now !== shownNow) {
        shownNow = now;
        $('selectHoleNow').innerHTML = now;
    }
    const belly = bellyRows(well);
    if (belly !== shownBelly) {
        shownBelly = belly;
        $('selectHoleBelly').innerHTML = belly;
    }
    $('selectHoleSpitBtn').disabled = well.mode !== 'pull' || (bellyOf(well) || []).length === 0;
}

function watchHole(on) {
    if (on && !holeTimer) holeTimer = setInterval(refreshHole, HOLE_REFRESH_MS);
    else if (!on && holeTimer) {
        clearInterval(holeTimer);
        holeTimer = null;
    }
}

// ---- Selected dispensers ---------------------------------------------------------------------------

let dispenserControls = null;
let dispenserTimer = null;

const selectedDispensers = () => selection().filter(b => b.customMeta.dispenser);

// The controls show the selected dispensers (a setting they don't share shows "mixed") and change them all;
// tools/select.js keeps each change as one undo step
const dispenserSource = {
    read() {
        const list = selectedDispensers();
        if (list.length === 0) return null;
        const field = key => shared(list, b => b.customMeta.dispenser[key]);
        return { kind: field('kind'), volume: field('volume'), rate: field('rate'), capacity: field('capacity') };
    },
    write(field, value) {
        for (const b of selectedDispensers()) {
            setDispenserField(b.customMeta.dispenser, field, value);
            if (field === 'kind') b.customMeta.color = FLUID_TYPES[b.customMeta.dispenser.kind].color;
        }
    },
    begin: () => beginEdit(),
    end: () => {
        endEdit();
        refresh();
    }
};

// ---- Selected level elements (docs/level-elements.md) -----------------------------------------------------
// The controls of their kind, when the elements selected are all of one kind that has settings; built again when the
// kind changes. tools/select.js keeps each change as one undo step.
const GADGET_NAMES = { spring: 'Spring pad', bumper: 'Bumper', conveyor: 'Conveyor' };
let gadgetControls = null;
let gadgetKindShown = null;

const selectedGadgets = () => selection().filter(b => b.customMeta.gadget);

function gadgetKindOf(sel) {
    const list = sel.filter(b => b.customMeta.gadget);
    if (list.length === 0) return null;
    const kind = list[0].customMeta.gadget.kind;
    return list.every(b => b.customMeta.gadget.kind === kind) && (GADGET_SETTINGS[kind] || []).length > 0 ? kind : null;
}

function showGadgets(sel) {
    const kind = gadgetKindOf(sel);
    show($('selectGadget'), !!kind);
    if (!kind) return;
    if (kind !== gadgetKindShown) {
        gadgetKindShown = kind;
        $('selectGadgetName').textContent = GADGET_NAMES[kind] || kind;
        gadgetControls = makeGadgetControls($('selectGadgetControls'), kind, {
            read() {
                const list = selectedGadgets();
                if (list.length === 0) return null;
                const out = {};
                for (const s of GADGET_SETTINGS[kind]) out[s.field] = shared(list, b => b.customMeta.gadget[s.field]);
                return out;
            },
            write(field, value) {
                for (const b of selectedGadgets()) b.customMeta.gadget[field] = value;
            },
            begin: () => beginEdit(),
            end: () => {
                endEdit();
                refresh();
            }
        });
    }
    gadgetControls.sync();
}

// How full the selected tanks are, together. Runs on a timer while one is selected: they pour as physics runs.
function refreshDispenserGauge() {
    const list = selectedDispensers();
    if (list.length === 0) return;
    let left = 0;
    let full = 0;
    for (const b of list) {
        const d = b.customMeta.dispenser;
        left += Math.max(0, d.remaining || 0);
        full += Math.max(0, d.capacity || 0);
    }
    const share = full > 0 ? left / full : 0;
    const text = left <= 0 ? 'empty' : `${left} of ${full} drop${full === 1 ? '' : 's'} left`;
    if ($('selectDispenserLeft').textContent !== text) $('selectDispenserLeft').textContent = text;
    const kind = shared(list, b => b.customMeta.dispenser.kind);
    $('selectDispenserFill').style.width = `${Math.round(share * 100)}%`;
    $('selectDispenserFill').style.backgroundColor = kind && FLUID_TYPES[kind] ? FLUID_TYPES[kind].color : '#a1a1aa';
    $('selectDispenserMeter').setAttribute('aria-valuenow', String(Math.round(share * 100)));
    $('selectDispenserRefillBtn').disabled = left >= full;
}

function watchDispensers(on) {
    if (on && !dispenserTimer) dispenserTimer = setInterval(refreshDispenserGauge, HOLE_REFRESH_MS);
    else if (!on && dispenserTimer) {
        clearInterval(dispenserTimer);
        dispenserTimer = null;
    }
}

// ---- The panel ------------------------------------------------------------------------------------

function refresh() {
    const hole = selectedHole();
    const all = hole ? [] : selection();
    const drops = all.length - all.filter(editable).length;
    const sel = all.filter(editable); // the settings below are for objects: drops of liquid only move or go
    const none = !hole && all.length === 0;
    $('selectCount').textContent = none || hole ? '' : `${all.length} selected`;
    $('selectEmpty').classList.toggle('hidden', !none);
    $('selectEmpty').textContent = goalSelected() ? GOAL_TEXT : EMPTY_TEXT;
    const tanks = sel.filter(b => b.customMeta.dispenser);
    show($('selectProps'), sel.length > 0);
    show($('selectDispenser'), tanks.length > 0);
    showGadgets(sel);
    watchDispensers(tanks.length > 0);
    if (tanks.length > 0) {
        dispenserControls.sync();
        refreshDispenserGauge();
    }
    show($('selectHole'), !!hole);
    show($('selectActions'), !none);
    show($('selectTurn'), all.length > 0);
    show($('selectSize'), all.length > 0);
    show($('selectFlip'), all.length > 0);
    $('selectScale').value = '100';
    const angle = $('selectAngle');
    angle.disabled = all.length !== 1;
    angle.value = all.length === 1 ? String(shownAngle(all[0].angle)) : '';
    angle.placeholder = all.length > 1 ? '—' : '';
    $('selectCopyBtn').disabled = none;
    $('selectCutBtn').disabled = none;
    $('selectDuplicateBtn').disabled = none || !!state.challenge;
    $('selectPasteBtn').disabled = !hasClipboard() || !!state.challenge;
    watchHole(!!hole);
    if (hole) {
        refreshHole();
        $('selectHint').textContent = 'Changes apply at once. Drag the hole to move it; Ctrl+Z undoes a change.';
        return;
    }
    if (none) return;
    if (sel.length === 0) {
        $('selectHint').textContent = `${drops} drop${drops === 1 ? '' : 's'}. Drag them to move them; Delete removes them.`;
        return;
    }

    // Dispensers, fans and magnets draw themselves: the material is for the rest
    const materialed = sel.filter(b => !toyOf(b));
    show($('selectMaterialRow'), materialed.length > 0);
    const material = materialed.length > 0 ? shared(materialed, b => b.customMeta.material || null) : undefined;
    document.querySelectorAll('.select-chip').forEach(chip => {
        chip.className = material !== undefined && (chip.dataset.material || null) === material ? CHIP_ON : CHIP_OFF;
    });

    const fixed = shared(sel, b => b.isStatic);
    const toggle = $('selectFixedToggle');
    toggle.checked = fixed === true;
    toggle.indeterminate = fixed === undefined;

    for (const s of SLIDERS) {
        const v = sharedNumber(sel, s.get);
        $(`select${s.key}Slider`).value = s.toSlider(v !== undefined ? v : s.get(sel[0]));
        $(`select${s.key}Val`).textContent = v !== undefined ? s.show(v) : 'mixed';
    }
    const allFixed = sel.every(b => b.isStatic);
    $('selectWeightSlider').disabled = allFixed;
    if (allFixed) $('selectWeightVal').textContent = 'fixed';

    // A material draws in its own colours: the colour picker is for plain objects
    const plain = materialed.filter(b => !b.customMeta.material);
    $('selectColorRow').classList.toggle('hidden', materialed.length === 0);
    const color = $('selectColor');
    color.disabled = plain.length === 0;
    if (plain.length > 0 && /^#[0-9a-f]{6}$/i.test(plain[0].customMeta.color || '')) color.value = plain[0].customMeta.color;
    $('selectColorLabel').textContent = plain.length === 0 ? 'Colour (plain objects only)' : 'Colour';

    const loose = sel.filter(b => !b.isStatic).length;
    const parts = [loose && `${loose} loose`, sel.length - loose && `${sel.length - loose} fixed`,
        drops && `${drops} drop${drops === 1 ? '' : 's'}`].filter(Boolean);
    $('selectHint').textContent = `${parts.join(', ')}. Drag a selected object to move them all; Ctrl+Z undoes a change.`;
}

// An angle as -180° to 180°, whole degrees
function shownAngle(a) {
    const d = Math.round((a * 180) / Math.PI) % 360;
    return d > 180 ? d - 360 : d <= -180 ? d + 360 : d;
}

export function deleteSelection() {
    const hole = selectedHole();
    if (hole) {
        const name = hole.mode === 'push' ? 'white hole' : 'black hole';
        if (deleteSelectedHole()) showToast(`Deleted the ${name}`);
        return;
    }
    const sel = selection();
    if (sel.length === 0) return;
    const n = removeBodies(sel);
    clearSelection();
    showToast(`Deleted ${n} object${n === 1 ? '' : 's'}`);
}

export function initSelectPanel() {
    const box = $('selectMaterials');
    const chip = (name, emoji, label) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.material = name || '';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.textContent = emoji;
        btn.className = CHIP_OFF;
        btn.addEventListener('click', () => editSelection(b => { if (!toyOf(b)) setMaterial(b, name); }));
        box.appendChild(btn);
    };
    chip(null, '✨', 'Plain');
    MATERIAL_NAMES.forEach(n => chip(n, MATERIALS[n].emoji, MATERIALS[n].label));

    $('selectFixedToggle').addEventListener('change', e => editSelection(b => setFixed(b, e.target.checked)));

    for (const s of SLIDERS) {
        const slider = $(`select${s.key}Slider`);
        slider.addEventListener('input', () => {
            const v = s.fromSlider(parseFloat(slider.value));
            beginEdit();
            selection().filter(editable).forEach(b => s.set(b, v));
            $(`select${s.key}Val`).textContent = s.show(v);
        });
        slider.addEventListener('change', () => {
            endEdit();
            refresh();
        });
    }

    const color = $('selectColor');
    color.addEventListener('input', () => {
        beginEdit();
        selection().filter(b => editable(b) && !toyOf(b) && !b.customMeta.material).forEach(b => setColor(b, color.value));
    });
    color.addEventListener('change', () => endEdit());

    holeControls = makeHoleControls($('selectHoleControls'), holeSource);
    dispenserControls = makeDispenserControls($('selectDispenserControls'), dispenserSource);
    // Refilling is not an undo step: it is how far the run has got, as a hole's spitting out is
    $('selectDispenserRefillBtn').addEventListener('click', () => {
        selectedDispensers().forEach(b => refillDispenser(b.customMeta.dispenser));
        refreshDispenserGauge();
    });
    $('selectHoleSpitBtn').addEventListener('click', () => {
        const well = selectedHole();
        if (!well) return;
        const n = spitOut(well);
        showToast(n > 0 ? `Spat out ${n} thing${n === 1 ? '' : 's'}` : 'It has nothing to spit out');
        if (n > 0) autoSaveScene();
        refreshHole();
    });

    $('selectTurnLeftBtn').addEventListener('click', () => turnSelection(-90));
    $('selectTurnRightBtn').addEventListener('click', () => turnSelection(90));
    $('selectAngle').addEventListener('change', e => {
        const sel = selection();
        const want = parseFloat(e.target.value);
        if (sel.length !== 1 || !Number.isFinite(want)) return refresh();
        const turn = (((want - (sel[0].angle * 180) / Math.PI) % 360) + 540) % 360 - 180; // (the short way round)
        turnSelection(turn);
        e.target.blur();
    });
    $('selectFlipHBtn').addEventListener('click', () => mirrorSelection(false));
    $('selectFlipVBtn').addEventListener('click', () => mirrorSelection(true));
    $('selectShrinkBtn').addEventListener('click', () => scaleSelection(1 / 1.1));
    $('selectGrowBtn').addEventListener('click', () => scaleSelection(1.1));
    $('selectScale').addEventListener('change', e => {
        const pct = parseFloat(e.target.value);
        if (Number.isFinite(pct) && pct > 0) scaleSelection(pct / 100);
        e.target.value = '100';
        e.target.blur();
    });
    $('selectCopyBtn').addEventListener('click', copySelection);
    $('selectCutBtn').addEventListener('click', cutSelection);
    $('selectPasteBtn').addEventListener('click', pasteClipboard);
    $('selectDuplicateBtn').addEventListener('click', duplicateSelection);
    $('selectDeselectBtn').addEventListener('click', () => clearSelection());
    $('selectDeleteBtn').addEventListener('click', deleteSelection);
    window.addEventListener('gravity-sketch:selection', refresh);
    refresh();
}

export { selectAll };
