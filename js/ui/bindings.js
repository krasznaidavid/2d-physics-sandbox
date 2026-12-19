// Wiring the toolbar, inspector panels and keyboard shortcuts to the app.
import { applyMasterVolume, audioReady, playToneNote } from '../audio/audio.js';
import { restartChallenge, retryChallenge } from '../challenges/challenge.js';
import { Composite, world } from '../core/engine.js';
import { saveSettings, settings } from '../core/settings.js';
import { state } from '../core/state.js';
import { rebuildArenaBoundaries } from '../physics/arena.js';
import { wakeAllBodies } from '../physics/body-utils.js';
import { kindOf, kindsOf } from '../matter/registry.js';
import { FLUID_HINTS } from '../physics/fluids.js';
import { MATERIALS, MATERIAL_NAMES } from '../physics/materials.js';
import { applyGraphicsQuality } from '../render/resolution.js';
import { clearCanvas, redoLastAction, undoLastAction } from '../scene/editing.js';
import { autoSaveScene, deserializeScene, serializeScene } from '../scene/serialize.js';
import { applyGravityDirection, resetAllPoses, setGravityState, triggerPulseImpulse } from '../scene/simulation.js';
import {
    endRewindHold, pauseForRewind, restoreRewindSnapshot, resumeFromRewind, startReplay, startRewindHold,
    updateRewindUi
} from '../toys/rewind.js';
import { setIcon } from './icons.js';
import { goTo, screenOpen } from './screens.js';
import { showToast } from './toast.js';
import { initTimeBar } from './timebar.js';
import { honk, initCarPad, setDriveKey } from './car-pad.js';
import { initCarPanel } from './car-panel.js';
import { initDispenserPanel } from './dispenser-panel.js';
import { initHolePanel } from './hole-panel.js';
import { initTerrainPanel } from './terrain-panel.js';
import { deleteSelection, initSelectPanel, selectAll } from './select-panel.js';
import { mirrorSelection, turnSelection } from '../tools/select.js';
import { selectTool, setKaleidoscope } from './tools.js';
import { copySelection, cutSelection, duplicateSelection, hasClipboard, pasteClipboard } from '../tools/clipboard.js';

// Phones, and short windows: the panels fold up and move out of the way (css/styles.css matches this)
const SMALL_SCREEN = '(max-height: 520px), (max-width: 640px)';

// Sound on or off, with the toolbar icon to match
export function setAudioEnabled(on) {
    state.audioEnabled = on;
    setIcon('audioIcon', on ? 'volume-2' : 'volume-x', on ? 'w-4 h-4 text-emerald-400' : 'w-4 h-4 text-zinc-500');
    if (on) audioReady(); // a click turning sound on is the gesture browsers need to start it
}

export function setMasterVolume(volume) {
    applyMasterVolume(volume);
}

// The sandbox's physics from the saved settings, through the inspector's own controls so their labels
// and the bodies already in the world follow (not during a challenge: levels keep their own)
export function applySandboxPhysics() {
    if (state.challenge) return;
    const p = settings.physics;
    const setSlider = (id, value) => {
        const el = document.getElementById(id);
        el.value = value;
        el.dispatchEvent(new Event('input'));
    };
    setSlider('timeScaleSlider', p.timeScale);
    setSlider('restitutionSlider', p.restitution);
    setSlider('frictionSlider', p.friction);
    const floor = document.getElementById('floorToggle');
    if (floor.checked !== p.floor) {
        floor.checked = p.floor;
        floor.dispatchEvent(new Event('change'));
    }
}

// Settings that apply from the start: sound, the graphics quality and the sandbox's physics
export function applyStartupSettings() {
    setAudioEnabled(settings.audio.enabled);
    applyMasterVolume(settings.audio.volume);
    applyGraphicsQuality();
    applySandboxPhysics();
}

export function initUiBindings() {
    document.querySelectorAll('.tool-btn').forEach(btn => {
        btn.addEventListener('click', () => selectTool(btn.dataset.tool));
    });

    const toggleKaleidoscope = () => {
        setKaleidoscope(!state.kaleidoscope);
        if (state.kaleidoscope && state.challenge) showToast('Kaleidoscope is off during challenges');
    };
    document.getElementById('kaleidoscopeBtn').addEventListener('click', toggleKaleidoscope);

    // Top Bar Actions
    document.getElementById('gravityToggleBtn').addEventListener('click', () => {
        setGravityState(!state.gravityEnabled);
    });
    document.querySelectorAll('.grav-dir-btn').forEach(btn => {
        btn.addEventListener('click', () => applyGravityDirection(btn.dataset.dir, true));
    });
    document.getElementById('pulseBtn').addEventListener('click', triggerPulseImpulse);
    document.getElementById('resetPoseBtn').addEventListener('click', resetAllPoses);
    document.getElementById('undoBtn').addEventListener('click', undoLastAction);
    document.getElementById('redoBtn').addEventListener('click', redoLastAction);
    document.getElementById('clearBtn').addEventListener('click', () => clearCanvas(false));

    // Audio toggle
    document.getElementById('audioToggleBtn').addEventListener('click', () => {
        setAudioEnabled(!state.audioEnabled);
        settings.audio.enabled = state.audioEnabled;
        saveSettings();
        showToast(state.audioEnabled ? 'Musical Collision Chimes Enabled' : 'Audio Muted');
    });
    document.getElementById('optionsBtn').addEventListener('click', () => goTo('options'));
    document.getElementById('menuBtn').addEventListener('click', () => goTo('pause'));
    document.getElementById('levelPauseBtn').addEventListener('click', () => goTo('pause'));
    document.getElementById('levelRestartBtn').addEventListener('click', restartChallenge);
    document.getElementById('levelGoBtn').addEventListener('click', () => setGravityState(!state.gravityEnabled));

    // Save JSON
    document.getElementById('exportBtn').addEventListener('click', () => {
        const dataStr = JSON.stringify(serializeScene(), null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `doodlefall-${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Creation Downloaded as JSON!');
    });

    // Load JSON: the button opens the hidden file picker
    document.getElementById('importBtn').addEventListener('click', () => document.getElementById('importFileInput').click());
    document.getElementById('importFileInput').addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = ev => {
            try {
                const parsed = JSON.parse(ev.target.result);
                if (deserializeScene(parsed)) {
                    showToast('Creation Loaded Successfully!');
                    autoSaveScene();
                }
            } catch (err) {
                showToast('Invalid JSON Scene File');
            }
        };
        reader.readAsText(file);
        e.target.value = '';
    });

    // Shareable URL Hash
    document.getElementById('shareLinkBtn').addEventListener('click', () => {
        try {
            const encoded = encodeURIComponent(JSON.stringify(serializeScene()));
            window.location.hash = `scene=${encoded}`;
            const tempInput = document.createElement('textarea');
            tempInput.value = window.location.href;
            document.body.appendChild(tempInput);
            tempInput.select();
            document.execCommand('copy');
            document.body.removeChild(tempInput);
            showToast('Shareable Scene Link Copied to Clipboard!');
        } catch (err) {
            showToast('Could not generate share link');
        }
    });


    // Inspector Collapse Toggle: it starts folded on small screens, where it would cover the world
    let inspectorExpanded = !window.matchMedia(SMALL_SCREEN).matches;
    const showInspector = () => {
        document.getElementById('inspectorContent').classList.toggle('hidden', !inspectorExpanded);
        document.getElementById('inspectorPanel').classList.toggle('inspector-collapsed', !inspectorExpanded);
        setIcon('inspectorChevron', inspectorExpanded ? 'chevron-down' : 'chevron-up', 'w-4 h-4');
    };
    showInspector();
    // The whole header folds it (the chevron button inside it too: its click bubbles up here)
    document.getElementById('inspectorHeader').addEventListener('click', () => {
        inspectorExpanded = !inspectorExpanded;
        showInspector();
    });

    // A phone held upright shows the world as a thin strip: suggest turning it, or carry on anyway
    document.getElementById('rotateAnywayBtn').addEventListener('click', () => {
        document.body.dataset.portraitOk = '1';
    });

    // Sub-options listeners
    document.querySelectorAll('.single-shape-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.singleShapeType = btn.dataset.sshape;
            document.querySelectorAll('.single-shape-btn').forEach(b => {
                b.className = b === btn
                    ? 'single-shape-btn py-1.5 rounded-lg text-xs bg-indigo-500 text-white cursor-pointer'
                    : 'single-shape-btn py-1.5 rounded-lg text-xs bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
            });
        });
    });
    document.getElementById('singleShapeStaticToggle').addEventListener('change', e => {
        state.singleShapeStatic = e.target.checked;
    });

    document.querySelectorAll('.spray-shape-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.sprayShape = btn.dataset.shape;
            document.querySelectorAll('.spray-shape-btn').forEach(b => {
                b.className = b === btn
                    ? 'spray-shape-btn py-1.5 rounded-lg text-xs font-medium bg-indigo-500 text-white cursor-pointer'
                    : 'spray-shape-btn py-1.5 rounded-lg text-xs bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
            });
        });
    });

    document.querySelectorAll('.sym-axis-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.symmetryAxes = parseInt(btn.dataset.axes, 10);
            document.querySelectorAll('.sym-axis-btn').forEach(b => {
                b.className = b === btn
                    ? 'sym-axis-btn py-1.5 rounded-lg text-xs font-semibold bg-indigo-500 text-white cursor-pointer'
                    : 'sym-axis-btn py-1.5 rounded-lg text-xs font-semibold bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
            });
        });
    });

    document.querySelectorAll('.jelly-firmness-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.jellyFirmness = btn.dataset.jfirm;
            document.querySelectorAll('.jelly-firmness-btn').forEach(b => {
                b.className = b === btn
                    ? 'jelly-firmness-btn py-1.5 rounded-lg text-xs font-semibold bg-indigo-500 text-white cursor-pointer'
                    : 'jelly-firmness-btn py-1.5 rounded-lg text-xs font-semibold bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
            });
        });
    });

    fillFluidTypes();
    document.querySelectorAll('.fluid-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.fluidType = btn.dataset.fluidtype;
            document.querySelectorAll('.fluid-type-btn').forEach(b => {
                b.className = b === btn ? FLUID_TYPE_ON : FLUID_TYPE_OFF;
            });
            showFluidHint();
        });
    });
    showFluidHint();
    // The Liquid tool's flow: how much pours at a time (a level may fix it, and leaving the level brings back this)
    const fluidRate = document.getElementById('fluidRateSlider');
    const showFluidRate = () => {
        fluidRate.value = String(state.fluidRate);
        document.getElementById('fluidRateVal').textContent = `${state.fluidRate.toFixed(2)}x`;
    };
    fluidRate.addEventListener('input', () => {
        state.fluidRate = parseFloat(fluidRate.value);
        showFluidRate();
    });
    window.addEventListener('gravity-sketch:tool-settings', showFluidRate);
    showFluidRate();

    initMaterialPicker();
    initCarPanel();
    initSelectPanel();
    initTerrainPanel();
    // A level sets the tools up, and leaving it brings back the sandbox's own choices
    window.addEventListener('gravity-sketch:tool-settings', syncMaterialPicker);

    document.querySelectorAll('.joint-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.jointType = btn.dataset.jtype;
            document.querySelectorAll('.joint-type-btn').forEach(b => {
                b.className = b === btn
                    ? 'joint-type-btn py-1.5 rounded-lg text-xs font-semibold bg-indigo-500 text-white cursor-pointer'
                    : 'joint-type-btn py-1.5 rounded-lg text-xs font-semibold bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
            });
            const motorPanel = document.getElementById('motorControls');
            motorPanel.classList.toggle('hidden', state.jointType !== 'pin');
            motorPanel.classList.toggle('flex', state.jointType === 'pin');
        });
    });

    document.getElementById('motorEnabledToggle').addEventListener('change', e => {
        state.motorEnabled = e.target.checked;
    });
    document.getElementById('motorSpeedSlider').addEventListener('input', e => {
        state.motorSpeed = parseFloat(e.target.value);
        const sign = state.motorSpeed > 0 ? '+' : '';
        document.getElementById('motorSpeedVal').textContent = `${sign}${state.motorSpeed.toFixed(1)}`;
    });
    document.getElementById('breakableJointToggle').addEventListener('change', e => {
        state.breakableJoint = e.target.checked;
    });

    document.getElementById('thrustPowerSlider').addEventListener('input', e => {
        state.thrustPower = parseFloat(e.target.value);
        document.getElementById('thrustPowerVal').textContent = `${state.thrustPower.toFixed(1)}x`;
    });
    document.getElementById('thrusterAutoToggle').addEventListener('change', e => {
        state.thrusterAuto = e.target.checked;
    });
    document.getElementById('magnetStrengthSlider').addEventListener('input', e => {
        state.magnetStrength = parseFloat(e.target.value);
        document.getElementById('magnetStrengthVal').textContent = `${state.magnetStrength.toFixed(1)}x`;
    });
    document.getElementById('magnetFixedToggle').addEventListener('change', e => {
        state.magnetFixed = e.target.checked;
    });
    document.getElementById('batteryStrengthSlider').addEventListener('input', e => {
        state.batteryStrength = parseFloat(e.target.value);
        document.getElementById('batteryStrengthVal').textContent = `${state.batteryStrength.toFixed(1)}x`;
    });
    document.getElementById('batteryFixedToggle').addEventListener('change', e => {
        state.batteryFixed = e.target.checked;
    });
    document.getElementById('lampFixedToggle').addEventListener('change', e => {
        state.lampFixed = e.target.checked;
    });
    document.getElementById('magnetElectricToggle').addEventListener('change', e => {
        state.magnetElectric = e.target.checked;
    });
    document.getElementById('motorElectricToggle').addEventListener('change', e => {
        state.motorElectric = e.target.checked;
    });
    document.getElementById('pinGeneratorToggle').addEventListener('change', e => {
        state.pinGenerator = e.target.checked;
    });
    document.getElementById('fanPowerSlider').addEventListener('input', e => {
        state.fanPower = parseFloat(e.target.value);
        document.getElementById('fanPowerVal').textContent = `${state.fanPower.toFixed(1)}x`;
    });
    document.getElementById('pulleyWheelSlider').addEventListener('input', e => {
        state.pulleyWheelR = parseInt(e.target.value, 10);
        document.getElementById('pulleyWheelVal').textContent = `${state.pulleyWheelR} px`;
    });
    document.getElementById('pulleyBreakableToggle').addEventListener('change', e => {
        state.pulleyBreakable = e.target.checked;
    });
    // (a rope is wood or metal, not both: turning one on turns the other off)
    const pulleyWoodToggle = document.getElementById('pulleyWoodToggle');
    const pulleyMetalToggle = document.getElementById('pulleyMetalToggle');
    pulleyWoodToggle.addEventListener('change', e => {
        state.pulleyWood = e.target.checked;
        if (state.pulleyWood && state.pulleyMetal) {
            state.pulleyMetal = false;
            pulleyMetalToggle.checked = false;
        }
    });
    pulleyMetalToggle.addEventListener('change', e => {
        state.pulleyMetal = e.target.checked;
        if (state.pulleyMetal && state.pulleyWood) {
            state.pulleyWood = false;
            pulleyWoodToggle.checked = false;
        }
    });
    document.getElementById('pulleyLoadSlider').addEventListener('input', e => {
        state.pulleyLoad = parseInt(e.target.value, 10);
        document.getElementById('pulleyLoadVal').textContent = `${state.pulleyLoad}`;
    });
    document.getElementById('fanFixedToggle').addEventListener('change', e => {
        state.fanFixed = e.target.checked;
    });
    document.getElementById('chainAnchorToggle').addEventListener('change', e => {
        state.chainAnchor = e.target.checked;
    });

    // Bomb, gravity well (hole-panel.js) & note block options
    const OPTION_ON = 'py-1.5 rounded-lg text-xs font-semibold bg-indigo-500 text-white cursor-pointer';
    const OPTION_OFF = 'py-1.5 rounded-lg text-xs font-semibold bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
    document.getElementById('bombPowerSlider').addEventListener('input', e => {
        state.bombPower = parseFloat(e.target.value);
        document.getElementById('bombPowerVal').textContent = `${state.bombPower.toFixed(1)}x`;
    });
    initHolePanel();
    initDispenserPanel();
    document.querySelectorAll('.note-pitch-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.notePitch = btn.dataset.note;
            document.querySelectorAll('.note-pitch-btn').forEach(b => {
                b.className = `note-pitch-btn ${b === btn ? OPTION_ON : OPTION_OFF}`;
            });
            if (state.notePitch !== 'auto') playToneNote(state.notePitch, 0.5, '16n');
        });
    });

    // Challenge HUD
    document.getElementById('challengeRetryBtn').addEventListener('click', retryChallenge);
    document.getElementById('challengeRestartBtn').addEventListener('click', restartChallenge);
    document.getElementById('challengeExitBtn').addEventListener('click', () => {
        const c = state.challenge;
        if (c && c.custom) window.dispatchEvent(new CustomEvent('gravity-sketch:leave-custom'));
        else goTo('levels');
    });

    // The time controls: the top bar's Time button and its row
    initTimeBar();
    // Touch screens: buttons for the driving keys while a car or a rocket is in the world
    initCarPad();
    const rewindHoldBtn = document.getElementById('rewindHoldBtn');
    rewindHoldBtn.addEventListener('pointerdown', e => {
        e.preventDefault();
        startRewindHold();
    });
    rewindHoldBtn.addEventListener('pointerup', endRewindHold);
    rewindHoldBtn.addEventListener('pointerleave', endRewindHold);
    document.getElementById('rewindSlider').addEventListener('input', e => {
        if (!state.timePaused && !pauseForRewind()) return;
        state.replaying = false;
        state.rewindHeld = false;
        restoreRewindSnapshot(parseInt(e.target.value, 10));
        updateRewindUi(true);
    });
    document.getElementById('rewindReplayBtn').addEventListener('click', startReplay);
    document.getElementById('rewindResumeBtn').addEventListener('click', resumeFromRewind);

    // Brush size, palette & physics sliders
    document.getElementById('brushSizeSlider').addEventListener('input', e => {
        state.brushSize = parseInt(e.target.value, 10);
        document.getElementById('brushSizeVal').textContent = `${state.brushSize}px`;
    });

    document.querySelectorAll('.palette-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.palette = btn.dataset.palette;
            document.querySelectorAll('.palette-btn').forEach(b => {
                b.classList.toggle('ring-2', b === btn);
                b.classList.toggle('ring-white', b === btn);
                b.classList.toggle('opacity-75', b !== btn);
            });
        });
    });

    document.getElementById('customColorPicker').addEventListener('input', e => {
        state.customColor = e.target.value;
        const swatch = document.getElementById('customPaletteSwatch');
        swatch.style.backgroundColor = state.customColor;
        swatch.click();
    });

    document.getElementById('timeScaleSlider').addEventListener('input', e => {
        state.timeScale = parseFloat(e.target.value);
        document.getElementById('timeScaleVal').textContent = `${state.timeScale.toFixed(2)}x`;
        wakeAllBodies();
    });

    document.getElementById('restitutionSlider').addEventListener('input', e => {
        state.restitution = parseFloat(e.target.value);
        document.getElementById('restitutionVal').textContent = state.restitution.toFixed(2);
        Composite.allBodies(world).forEach(b => {
            if (!(b.customMeta && (b.customMeta.isArenaBound || b.customMeta.isFluid))) {
                b.restitution = state.restitution;
            }
        });
        wakeAllBodies(); // resting things react to the new value straight away
    });

    document.getElementById('frictionSlider').addEventListener('input', e => {
        state.friction = parseFloat(e.target.value);
        document.getElementById('frictionVal').textContent = state.friction.toFixed(2);
        Composite.allBodies(world).forEach(b => {
            if (!(b.customMeta && (b.customMeta.isArenaBound || b.customMeta.isFluid))) {
                b.friction = state.friction;
            }
        });
        wakeAllBodies(); // resting things react to the new value straight away
    });

    document.getElementById('floorToggle').addEventListener('change', e => {
        state.floorEnabled = e.target.checked;
        rebuildArenaBoundaries();
        wakeAllBodies();
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', e => {
        if (screenOpen()) return; // a menu or the Options screen is in front of the world
        if (e.key === 'Shift') state.shiftHeld = true;
        if (e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
            state.boostKeyHeld = true;
        }
        // Cars: A / D (or ← / →) drive, S (or ↓) brakes, H honks
        if (!typingInField() && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (setDriveKey(e.key, true)) {
                e.preventDefault(); // the arrows would also move a focused slider
                if (document.activeElement && document.activeElement.type === 'range') document.activeElement.blur();
            }
            if ((e.key === 'h' || e.key === 'H') && !e.repeat) honk();
        }
        if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
            e.preventDefault();
            // The editor builds the level frozen; Test runs it
            if (state.mode !== 'editor') setGravityState(!state.gravityEnabled);
        }
        // The Select tool: Delete (or Backspace) removes the selection, Ctrl+A selects everything
        if (state.activeTool === 'select' && !typingInField()) {
            if ((e.key === 'Delete' || e.key === 'Backspace') && !e.repeat) {
                e.preventDefault();
                deleteSelection();
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
                e.preventDefault();
                selectAll();
            }
            // Q and E turn the selection 15° anticlockwise and clockwise (with Shift, 90°)
            if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key.toLowerCase() === 'q' || e.key.toLowerCase() === 'e')) {
                e.preventDefault();
                const step = e.shiftKey ? 90 : 15;
                turnSelection(e.key.toLowerCase() === 'q' ? -step : step);
            }
            // F mirrors the selection left to right, Shift+F top to bottom
            if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                mirrorSelection(e.shiftKey);
            }
            // The clipboard: Ctrl+C copies, Ctrl+X cuts, Ctrl+D duplicates
            const ctrl = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat;
            if (ctrl && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                copySelection();
            }
            if (ctrl && e.key.toLowerCase() === 'x') {
                e.preventDefault();
                cutSelection();
            }
            if (ctrl && e.key.toLowerCase() === 'd') {
                e.preventDefault();
                duplicateSelection();
            }
        }
        // Ctrl+V pastes, from any tool: it switches to Select, which the pasted things are selected in
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat && e.key.toLowerCase() === 'v'
            && !typingInField() && hasClipboard() && document.querySelector('[data-tool="select"]')) {
            e.preventDefault();
            if (state.activeTool !== 'select' && !state.challenge) selectTool('select');
            pasteClipboard();
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            if (e.shiftKey) redoLastAction();
            else undoLastAction();
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'y') {
            e.preventDefault();
            redoLastAction();
        }
        if ((e.key === 'k' || e.key === 'K') && !e.repeat && !e.ctrlKey && !e.metaKey
            && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
            toggleKaleidoscope();
        }
        // R: in a level, start it over (the Restart button); anywhere else, held, it runs time backwards
        if ((e.key === 'r' || e.key === 'R') && !e.repeat && !e.ctrlKey && !e.metaKey
            && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
            if (state.challenge) restartChallenge();
            else startRewindHold();
        }
    });

    window.addEventListener('keyup', e => {
        if (e.key === 'Shift') state.shiftHeld = false;
        if (e.key === 'r' || e.key === 'R') endRewindHold();
        if (e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
            state.boostKeyHeld = false;
        }
        setDriveKey(e.key, false);
    });
    // Letting go of everything when the window loses focus: no car keeps driving on its own
    window.addEventListener('blur', () => {
        state.driveKeys.left = state.driveKeys.right = false;
        state.driveInput = 0;
        state.brakeHeld = false;
        state.boostKeyHeld = false;
    });
}

// Typing into a text box (not a slider or a checkbox, which keep focus after a click)
function typingInField() {
    const el = document.activeElement;
    if (!el) return false;
    if (el.tagName === 'INPUT') return !['range', 'checkbox', 'radio', 'button', 'color'].includes(el.type);
    return el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
}

// The inspector's Material chips: Plain plus every material. Exported so a level's settings can show theirs.
const CHIP_ON = 'flex items-center justify-center h-8 rounded-lg text-lg bg-indigo-500 cursor-pointer';
const CHIP_OFF = 'flex items-center justify-center h-8 rounded-lg text-lg bg-white/5 hover:bg-white/15 cursor-pointer';
const PLAIN_HINT = 'bounce and friction come from the sliders.';

export function syncMaterialPicker() {
    document.querySelectorAll('#materialChips button').forEach(chip => {
        chip.className = (chip.dataset.material || null) === (state.material || null) ? CHIP_ON : CHIP_OFF;
    });
    const hint = document.getElementById('materialHint');
    if (!hint) return;
    const mat = state.material ? MATERIALS[state.material] : null;
    hint.innerHTML = mat ? `<b class="text-zinc-200">${mat.label}:</b> ${mat.hint}` : `<b class="text-zinc-200">Plain:</b> ${PLAIN_HINT}`;
}

function initMaterialPicker() {
    const box = document.getElementById('materialChips');
    if (!box) return;
    const chip = (name, emoji, label) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.material = name || '';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.textContent = emoji;
        btn.addEventListener('click', () => {
            state.material = name;
            syncMaterialPicker();
        });
        box.appendChild(btn);
    };
    chip(null, '✨', 'Plain');
    MATERIAL_NAMES.forEach(n => chip(n, MATERIALS[n].emoji, MATERIALS[n].label));
    syncMaterialPicker();
}

// The liquid brush's buttons: one for each drop with a brush (js/matter/drops.js), in the registry's order
const FLUID_TYPE_ON = 'fluid-type-btn py-1.5 rounded-lg text-xs font-semibold bg-indigo-500 text-white cursor-pointer';
const FLUID_TYPE_OFF = 'fluid-type-btn py-1.5 rounded-lg text-xs font-semibold bg-white/5 text-zinc-400 hover:text-white cursor-pointer';
function fillFluidTypes() {
    const box = document.getElementById('fluidTypes');
    if (!box) return;
    for (const name of kindsOf('drop')) {
        const kind = kindOf(name);
        if (!kind.brush) continue;
        const btn = document.createElement('button');
        btn.dataset.fluidtype = name;
        btn.className = name === state.fluidType ? FLUID_TYPE_ON : FLUID_TYPE_OFF;
        if (kind.brush.title) btn.title = kind.brush.title;
        btn.textContent = `${kind.emoji} ${kind.brush.label}`;
        box.appendChild(btn);
    }
}

// What the kind the liquid brush pours does
function showFluidHint() {
    const hint = document.getElementById('fluidHint');
    if (hint) hint.textContent = FLUID_HINTS[state.fluidType] || '';
}
