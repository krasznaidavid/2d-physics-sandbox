// Gravity on/off and direction, pulse, and resetting poses.
import { Body, Composite, REALISTIC_AIR_FRICTION, REALISTIC_GRAVITY_Y, engine, world } from '../core/engine.js';
import { state } from '../core/state.js';
import { wakeAllBodies } from '../physics/body-utils.js';
import { resetDispensers } from '../toys/dispensers.js';
import { resetWells } from '../toys/holes/core.js';
import { clearRewindHistory, resumeFromRewind } from '../toys/rewind.js';
import { setIcon } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';
import { bodiesAndDrops } from '../physics/drops/index.js';

// quiet: no toast (the menu's demo scene)
export function setGravityState(enabled, quiet = false) {
    state.gravityEnabled = enabled;
    if (enabled) resetDispensers(); // each run starts with a full tank
    clearRewindHistory();
    const btn = document.getElementById('gravityToggleBtn');
    const badge = document.getElementById('modeStatusBadge');

    // The level corner's Go button: Stop while gravity runs
    document.getElementById('levelGoBtn').classList.toggle('go-live', enabled);
    document.getElementById('levelGoText').textContent = enabled ? 'Stop' : 'Go';
    setIcon('levelGoIcon', enabled ? 'square' : 'play', 'w-4 h-4 fill-current');

    wakeAllBodies();
    const allBodies = bodiesAndDrops();
    allBodies.forEach(b => {
        if (b.isStatic) return;
        b.frictionAir = enabled ? ((b.customMeta && b.customMeta.airFriction) || REALISTIC_AIR_FRICTION) : 0.14;
        if (!enabled) {
            Body.setVelocity(b, { x: 0, y: 0 });
            Body.setAngularVelocity(b, 0);
        }
    });

    if (enabled) {
        applyGravityDirection(state.gravityDir, false);
        btn.classList.remove('bg-indigo-500', 'hover:bg-indigo-400', 'shadow-indigo-500/30');
        btn.classList.add('bg-emerald-500', 'hover:bg-emerald-400', 'shadow-emerald-500/30', 'gravity-active-glow');
        setIcon('gravityIcon', 'pause', 'w-7 h-7 fill-current');
        btn.title = 'Turn off gravity (Space)';
        btn.setAttribute('aria-label', 'Turn off gravity');
        badge.textContent = 'PHYSICS LIVE';
        badge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300';
        if (!quiet) showToast('Gravity Activated! Watch your creation come alive.');
    } else {
        engine.gravity.x = 0;
        engine.gravity.y = 0;
        btn.classList.remove('bg-emerald-500', 'hover:bg-emerald-400', 'shadow-emerald-500/30', 'gravity-active-glow');
        btn.classList.add('bg-indigo-500', 'hover:bg-indigo-400', 'shadow-indigo-500/30');
        setIcon('gravityIcon', 'play', 'w-7 h-7 fill-current translate-x-0.5');
        btn.title = 'Turn on gravity (Space)';
        btn.setAttribute('aria-label', 'Turn on gravity');
        badge.textContent = '0G DRAWING';
        badge.className = 'px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300';
        if (!quiet) showToast('0G Drawing Mode — Objects frozen in mid-air.');
    }
}

export function applyGravityDirection(dir, autoActivate = true, quiet = false) {
    state.gravityDir = dir;
    document.querySelectorAll('.grav-dir-btn').forEach(btn => {
        const active = btn.dataset.dir === dir;
        btn.className = active
            ? 'grav-dir-btn p-1.5 rounded-lg bg-white/15 text-emerald-400 transition-colors cursor-pointer'
            : 'grav-dir-btn p-1.5 rounded-lg text-zinc-400 hover:text-white transition-colors cursor-pointer';
    });

    if (autoActivate && !state.gravityEnabled) {
        setGravityState(true);
        return;
    }
    if (!state.gravityEnabled) return;
    wakeAllBodies();

    if (dir === 'down') {
        engine.gravity.x = 0;
        engine.gravity.y = REALISTIC_GRAVITY_Y;
    } else if (dir === 'zero') {
        engine.gravity.x = 0;
        engine.gravity.y = 0;
        if (!quiet) showToast('Zero-G Float Mode — Collisions active without gravity!');
    } else if (dir === 'up') {
        engine.gravity.x = 0;
        engine.gravity.y = -REALISTIC_GRAVITY_Y;
        if (!quiet) showToast('Inverted Ceiling Gravity!');
    }
}

export function triggerPulseImpulse() {
    if (state.timePaused) resumeFromRewind();
    if (!state.gravityEnabled) {
        setGravityState(true);
    }
    wakeAllBodies();
    const bodies = bodiesAndDrops().filter(b => !b.isStatic);
    bodies.forEach(b => {
        const vx = (Math.random() - 0.5) * 9;
        const vy = -(4.5 + Math.random() * 6.5);
        Body.setVelocity(b, { x: b.velocity.x + vx, y: b.velocity.y + vy });
        Body.setAngularVelocity(b, (Math.random() - 0.5) * 0.14);
    });
    showToast('Upward Pulse Applied!');
}

export function resetAllPoses() {
    setGravityState(false);
    state.trails.clear();
    const bodies = bodiesAndDrops();
    bodies.forEach(b => {
        if (b.isStatic) return;
        const snap = state.initialSnapshots.get(b.id);
        if (snap) {
            Body.setPosition(b, { x: snap.x, y: snap.y });
            Body.setAngle(b, snap.angle);
        }
        Body.setVelocity(b, { x: 0, y: 0 });
        Body.setAngularVelocity(b, 0);
    });
    resetWells();
    resetDispensers();
    showToast('Pose Reset — Snapped back to drawn coordinates!');
}
