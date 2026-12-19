// The level elements' controls (docs/level-elements.md): a slider for each setting a kind has (its list of settings:
// PAD_SETTINGS in toys/gadgets/pads.js, and the later stages' own). Built here once a place, as the dispenser's are
// (ui/dispenser-panel.js): in each tool's panel for the elements it will make (state, through TOOL_FIELDS), and in the
// Select tool's panel for elements already placed (ui/select-panel.js).
import { state } from '../core/state.js';
import { CONVEYOR_SETTINGS } from '../toys/gadgets/conveyor.js';
import { PAD_SETTINGS } from '../toys/gadgets/pads.js';

const LABEL = 'text-xs text-zinc-300';
const VALUE = 'text-xs font-mono-code text-sky-300';

// Every kind's settings, by kind
export const GADGET_SETTINGS = { ...PAD_SETTINGS, ...CONVEYOR_SETTINGS };

// The tools that make elements: the kind each makes and the state field that holds each of its settings
export const TOOL_FIELDS = {
    springpad: { kind: 'spring', fields: { height: 'springHeight' } },
    bumper: { kind: 'bumper', fields: { kick: 'bumperKick' } },
    conveyor: { kind: 'conveyor', fields: { speed: 'conveyorSpeed' } }
};

// A tool's settings for the next element it makes, from state
export function toolSettings(tool) {
    const t = TOOL_FIELDS[tool];
    const out = {};
    for (const [field, key] of Object.entries(t.fields)) out[field] = state[key];
    return out;
}

// Builds the controls for kind into root and ties them to a source, which says what they show and takes what the
// player changes:
//     read()                { field: value }: a field the elements shown don't share is undefined (it shows "mixed");
//                           null when there is nothing to show
//     write(field, value)   one change
//     begin(), end()        (optional) around each change: a slider's first move to its release
// Returns { sync }: call it when what the source reads has changed by other means.
export function makeGadgetControls(root, kind, source) {
    const list = GADGET_SETTINGS[kind] || [];
    root.innerHTML = list.map(s => `
    <div class="flex justify-between items-center">
        <span class="${LABEL}" title="${s.title}">${s.label}</span>
        <span data-part="${s.field}Val" class="${VALUE}"></span>
    </div>
    <input data-part="${s.field}" type="range" min="${s.min}" max="${s.max}" step="${s.step}" aria-label="${s.label}" title="${s.title}">`).join('');
    const part = name => root.querySelector(`[data-part="${name}"]`);
    const put = (el, key, value) => { if (el[key] !== value) el[key] = value; };

    function sync() {
        const now = source.read();
        if (!now) return;
        for (const s of list) {
            const v = now[s.field];
            if (v !== undefined) put(part(s.field), 'value', String(v));
            put(part(`${s.field}Val`), 'textContent', v !== undefined ? s.show(v) : 'mixed');
        }
    }

    for (const s of list) {
        const input = part(s.field);
        let editing = false;
        input.addEventListener('input', () => {
            if (!editing && source.begin) source.begin();
            editing = true;
            source.write(s.field, parseFloat(input.value));
            sync();
        });
        input.addEventListener('change', () => {
            if (editing && source.end) source.end();
            editing = false;
        });
    }
    sync();
    return { sync };
}

// The tools' own panels (index.html: springpadControls, bumperControls), bound to state; once, at start-up (main.js)
export function initGadgetToolPanels() {
    for (const [tool, t] of Object.entries(TOOL_FIELDS)) {
        const root = document.getElementById(`${tool}Controls`);
        if (!root) continue;
        makeGadgetControls(root, t.kind, {
            read: () => toolSettings(tool),
            write: (field, value) => { state[t.fields[field]] = value; }
        });
    }
    const fixed = document.getElementById('springpadFixedToggle');
    if (fixed) fixed.addEventListener('change', e => { state.springFixed = e.target.checked; });
}
