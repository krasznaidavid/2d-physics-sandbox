// Tool descriptions and switching the active tool.
import { canvas } from '../core/canvas.js';
import { state } from '../core/state.js';
import { MATERIAL_TOOLS } from '../physics/materials.js';
import { clearSelection } from '../tools/select.js';
import { showPickedTool } from './toolbar.js';

export const TOOL_META = {
    freehand: {
        title: 'Freehand Rigid Ink',
        desc: 'Draws solid custom strokes that fall and collide as rigid bodies.',
        cursor: 'crosshair'
    },
    shape: {
        title: 'Single Shape (MS Paint)',
        desc: 'Drag out a clean rectangle; a circle, triangle, pentagon or star grows from where you press, to the circle you drag.',
        cursor: 'crosshair'
    },
    spray: {
        title: 'Multi-Shape Spray',
        desc: 'Scatters bouncy stars, pentagons, triangles, squares & circles as you drag.',
        cursor: 'crosshair'
    },
    jelly: {
        title: 'Soft-Body Jelly Brush',
        desc: 'Click for a bouncy 4×4 Jell-O cube or drag to draw a squishy gelatin ribbon that wobbles on impact.',
        cursor: 'crosshair'
    },
    fluid: {
        title: 'Liquid / Sand Particles',
        desc: 'Pours flowing water droplets or heavy sand grains through funnels and cups.',
        cursor: 'crosshair'
    },
    chain: {
        title: 'Rope / Chain Links',
        desc: 'Draws flexible linked beads that swing, drape, and tangle.',
        cursor: 'crosshair'
    },
    wall: {
        title: 'Static Platform / Ramp',
        desc: 'Click and drag a straight line to build immovable ramps and obstacles.',
        cursor: 'crosshair'
    },
    joint: {
        title: 'Joint / Spring / Motor Pin',
        desc: 'Drag between two objects to attach a rod or spring, or click to pin/motorize an axle.',
        cursor: 'crosshair'
    },
    thruster: {
        title: 'Rocket Thruster Attachment',
        desc: 'Click on a dynamic shape and drag in the thrust direction to mount a rocket.',
        cursor: 'crosshair'
    },
    terrain: {
        title: 'Terrain',
        desc: 'Drag across the world to lay down hills, dunes, a road, an ice lake, mountains, a bridge over a ravine, a volcano or a stunt park, or draw the ground line yourself. The earth fills in underneath.',
        cursor: 'crosshair'
    },
    car: {
        title: 'Car',
        desc: 'Click to drop a car, or drag to set which way it faces and how long it is. Drive with A / D, brake with S.',
        cursor: 'crosshair'
    },
    select: {
        title: 'Select',
        desc: 'Click an object or a black hole to change it. Shift-click adds or drops an object; drag across empty space to box-select many. Drag what is selected to move it (Alt-drag moves a copy), the round handle above it to turn it (Q and E turn 15°) a corner to scale it (F mirrors it); Delete removes it, Ctrl+A selects all, Ctrl+C, X, V and D copy, cut, paste and duplicate.',
        cursor: 'default'
    },
    grab: {
        title: 'Grab & Move / Fling',
        desc: 'Drag objects anywhere in 0G, or toss and fling them when gravity is active.',
        cursor: 'grab'
    },
    bomb: {
        title: 'Bomb',
        desc: 'Click to blast everything nearby outward. Brush Size sets the radius.',
        cursor: 'crosshair'
    },
    blackhole: {
        title: 'Black Hole / White Hole',
        desc: 'Click to place a gravity well that pulls (or pushes) everything around it. Shift-click for the opposite kind.',
        cursor: 'crosshair'
    },
    holegun: {
        title: 'Hole Gun',
        desc: 'Drag to aim and let go to shoot a tiny black hole that eats a tunnel through whatever it crosses.',
        cursor: 'crosshair'
    },
    laser: {
        title: 'Laser Cutter',
        desc: 'Drag a line and let go: the beam cuts whatever it goes all the way through in two (jellies too), with clean hot edges, and snaps the ropes, rods and springs it crosses.',
        cursor: 'crosshair'
    },
    blowtorch: {
        title: 'Blowtorch',
        desc: 'Hold it on something to heat it where the flame is: metal glows and sags, glass melts, wood and paper catch, ice melts, TNT lights. Brush Size sets the flame. Things heat while the world runs.',
        cursor: 'crosshair'
    },
    hammer: {
        title: 'Hammer',
        desc: 'Click something to hit it: glass shatters, wood splinters, stone and ice crumble. Metal rings, rubber bounces off, balloons pop.',
        cursor: 'crosshair'
    },
    drill: {
        title: 'Drill',
        desc: 'Click to bore a round hole, as big as the brush, through whatever is there: make rings, notches, cups and funnels.',
        cursor: 'crosshair'
    },
    welder: {
        title: 'Welder',
        desc: 'Drag across the place where two things meet to weld them together there.',
        cursor: 'crosshair'
    },
    lamp: {
        title: 'Lamp',
        desc: 'Click to place a bulb. Put it in a circuit (a battery, wires to the bulb and back) and it lights, brighter with more power.',
        cursor: 'crosshair'
    },
    zap: {
        title: 'Zap',
        desc: 'Click to strike with a bolt from the sky. Metal carries the jolt down to the ground and heats on the way (a thin wire melts through); paper and wood struck catch fire.',
        cursor: 'crosshair'
    },
    battery: {
        title: 'Battery',
        desc: 'Click to place a battery. Touch its + end and its − end with metal to close a circuit: the current heats the wire, a thin one glows and melts through like a fuse.',
        cursor: 'crosshair'
    },
    magnet: {
        title: 'Magnet',
        desc: 'Click to place a magnet that pulls metal, and only metal (Shift-click: one that pushes). A loose one on a rope or a car picks up scrap. Red-hot metal isn’t pulled.',
        cursor: 'crosshair'
    },
    fan: {
        title: 'Fan',
        desc: 'Drag to place a fan blowing the way you drag. Light things fly, smoke and steam drift, and a loose fan drives what it is on.',
        cursor: 'crosshair'
    },
    dispenser: {
        title: 'Liquid / Sand Dispenser',
        desc: 'Drag to place a dispenser pouring the way you drag (a click pours straight down). It pours water, sand, acid, lava, ash, oil or gunpowder; while physics runs it pours drops at the set rate, each the set volume, until the tank reaches its capacity.',
        cursor: 'crosshair'
    },
    springpad: {
        title: 'Spring pad',
        desc: 'Click to place a spring pad, or drag the way it should throw. Whatever lands on it is thrown to the set height, every time.',
        cursor: 'crosshair'
    },
    bumper: {
        title: 'Bumper',
        desc: 'Click to place a bumper. Whatever hits it is kicked away from its middle, at least as fast as it came in.',
        cursor: 'crosshair'
    },
    conveyor: {
        title: 'Conveyor',
        desc: 'Drag to lay a conveyor belt. What lies on top is carried the way of its arrow, what presses on its underside the other way: boxes, balls, cars, sand and water.',
        cursor: 'crosshair'
    },
    pulley: {
        title: 'Pulley',
        desc: 'Click to place a wheel: fixed in the air or on something fixed, riding on something loose. Drag from one thing (or empty space) to pull a rope out: pull it round a wheel and it wraps the way you go round, pull back and it comes off. Let go on another thing to tie it. Drag the end of a rope to tie it again, or a wheel to move it. A wheel riding on a load halves the pull it needs.',
        cursor: 'crosshair'
    },
    portal: {
        title: 'Portal Pair',
        desc: 'Click twice to place a linked orange and blue portal. Things keep their speed as they pass through.',
        cursor: 'crosshair'
    },
    note: {
        title: 'Note Block',
        desc: 'Drag to place a static bar that plays its note whenever something hits it.',
        cursor: 'crosshair'
    },
    // The level editor's own tools
    ball: {
        title: 'Golden Ball',
        desc: 'Click to place the ball the player must get into the goal. A level has one: clicking again moves it.',
        cursor: 'crosshair'
    },
    goal: {
        title: 'Goal Zone',
        desc: 'Drag a rectangle. The ball wins by resting inside it. Drawing a new one replaces the old.',
        cursor: 'crosshair'
    },
    pickup: {
        title: 'Star Pickup',
        desc: 'Click to place a star for the ball to collect (up to 3). Collecting them all earns a star.',
        cursor: 'crosshair'
    },
    spikes: {
        title: 'Spikes',
        desc: 'Drag a line of red spikes. They pop the ball.',
        cursor: 'crosshair'
    },
    crate: {
        title: 'Block',
        desc: 'Drag a loose block of the material picked below. Plain makes a wooden crate.',
        cursor: 'crosshair'
    },
    eraser: {
        title: 'Eraser',
        desc: 'Click or drag across objects, joints, thrusters, wells or portals to remove them.',
        cursor: 'cell'
    }
};

export function selectTool(toolName) {
    if (toolName !== 'select') clearSelection();
    state.activeTool = toolName;
    canvas.style.cursor = TOOL_META[toolName].cursor;

    document.querySelectorAll('.tool-btn').forEach(btn => {
        const isSelected = btn.dataset.tool === toolName;
        btn.className = isSelected
            ? 'tool-btn group relative flex items-center justify-center w-10 h-10 rounded-xl bg-indigo-500 text-white shadow-lg shadow-indigo-500/30 transition-all shrink-0 cursor-pointer'
            : 'tool-btn group relative flex items-center justify-center w-10 h-10 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 transition-all shrink-0 cursor-pointer';
    });
    showPickedTool();

    document.getElementById('activeToolTitle').textContent = TOOL_META[toolName].title;
    document.getElementById('activeToolDesc').textContent = TOOL_META[toolName].desc;

    // Toggle sub-option panels cleanly
    const togglePanel = (id, show) => {
        const el = document.getElementById(id);
        el.classList.toggle('hidden', !show);
        el.classList.toggle('flex', show);
    };
    togglePanel('shapeOptions', toolName === 'shape');
    togglePanel('sprayOptions', toolName === 'spray');
    togglePanel('jellyOptions', toolName === 'jelly');
    togglePanel('fluidOptions', toolName === 'fluid');
    togglePanel('materialOptions', MATERIAL_TOOLS.includes(toolName) || toolName === 'crate' || toolName === 'car');
    togglePanel('carOptions', toolName === 'car');
    togglePanel('terrainOptions', toolName === 'terrain');
    togglePanel('jointOptions', toolName === 'joint');
    togglePanel('thrusterOptions', toolName === 'thruster');
    togglePanel('chainOptions', toolName === 'chain');
    togglePanel('bombOptions', toolName === 'bomb');
    togglePanel('blackholeOptions', toolName === 'blackhole');
    togglePanel('holeGunOptions', toolName === 'holegun');
    togglePanel('portalOptions', toolName === 'portal');
    togglePanel('magnetOptions', toolName === 'magnet');
    togglePanel('batteryOptions', toolName === 'battery');
    togglePanel('lampOptions', toolName === 'lamp');
    togglePanel('fanOptions', toolName === 'fan');
    togglePanel('springpadOptions', toolName === 'springpad');
    togglePanel('bumperOptions', toolName === 'bumper');
    togglePanel('conveyorOptions', toolName === 'conveyor');
    togglePanel('pulleyOptions', toolName === 'pulley');
    togglePanel('dispenserOptions', toolName === 'dispenser');
    togglePanel('noteOptions', toolName === 'note');
    togglePanel('selectOptions', toolName === 'select');
    window.dispatchEvent(new CustomEvent('gravity-sketch:tool'));
}

// Kaleidoscope is a mode on top of the current brush, not a tool of its own
export function setKaleidoscope(on) {
    state.kaleidoscope = on;
    const btn = document.getElementById('kaleidoscopeBtn');
    btn.setAttribute('aria-pressed', String(on));
    btn.className = on
        ? 'group relative flex items-center justify-center w-10 h-10 rounded-xl bg-fuchsia-500/25 text-fuchsia-300 ring-1 ring-fuchsia-400/60 transition-all shrink-0 cursor-pointer'
        : 'group relative flex items-center justify-center w-10 h-10 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 transition-all shrink-0 cursor-pointer';
    const panel = document.getElementById('symmetryOptions');
    panel.classList.toggle('hidden', !on);
    panel.classList.toggle('flex', on);
}
