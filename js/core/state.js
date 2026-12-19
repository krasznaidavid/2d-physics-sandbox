// The one mutable app state object shared by every module.

// Application State
export const state = {
    mode: null, // 'menu' | 'campaign' | 'sandbox' | 'editor' | 'test' | 'custom' (see ui/screens.js)
    menuPaused: false, // a pause or options screen is open over the game
    gravityEnabled: false,
    gravityDir: 'down', // 'down', 'zero', 'up'
    timeScale: 1.0,
    audioEnabled: false, // muted until the user turns sound on
    activeTool: 'freehand',
    brushSize: 14,
    palette: 'rainbow',
    customColor: '#38bdf8',
    hueCounter: 0,
    restitution: 0.65,
    friction: 0.15,
    floorEnabled: true,
    symmetryAxes: 4,
    singleShapeType: 'rectangle',
    shapeTypes: null, // the shapes a level lets the Shape tool draw, the player choosing between them (null: any)
    singleShapeStatic: false,
    sprayShape: 'mixed',
    jellyFirmness: 'classic', // 'jiggly', 'classic', 'firm'
    fluidType: 'water',
    fluidRate: 1, // how much the Liquid tool pours at a time: its drops each time, times this
    fluidLimit: null, // a level's most drops in one pour (null: no limit)
    pourLeft: null, // the drops left in the pour under way, under a level's limit (null: no limit)
    material: null, // what drawn bodies are made of (physics/materials.js); null: the usual plastic
    jointType: 'rod', // 'rod', 'spring', 'pin'
    motorEnabled: false,
    motorElectric: false,
    pinGenerator: false,
    magnetElectric: false,
    lampFixed: true,
    motorSpeed: 3.0,
    breakableJoint: false,
    thrustPower: 1.0,
    thrusterAuto: true,
    boostKeyHeld: false,
    // The Car tool's options (tools/car.js carDefaults) and the keys that drive cars
    car: {
        type: 'racer', rear: 14, front: 12, suspension: 'stiff', engine: 7, drive: 'keys', tyre: 'grippy',
        booster: false, trailer: false, plow: false, balloons: false
    },
    carStart: null,
    // The Terrain tool's options (tools/terrain.js, terrain/surfaces.js) and the drag in progress
    terrainKind: 'hills',
    terrainSurface: 'earth',
    terrainHeight: 160,
    terrainRoughness: 0.45,
    terrainSeed: 7,
    terrainPonds: true, // water in the dips
    terrainLoose: false, // loose sand grains on the crests
    terrainProps: true, // trees, rocks, crates and coal seams
    terrainLava: false, // ponds hold lava instead of water
    terrainTunnel: true, // mountains and a volcano get a tunnel through a peak

    terrainDrag: null,
    driveInput: 0, // -1 left (A / ←), 1 right (D / →)
    driveKeys: { left: false, right: false },
    brakeHeld: false, // S / ↓
    // Drawing & interaction tracking
    isDrawing: false,
    isQuickGrabbing: false,
    shiftHeld: false,
    activeStrokeColor: '#38bdf8',
    currentPoints: [],
    kaleidoscope: false, // mirror every brush around the centre
    chainBranches: [], // ropes being drawn, one per kaleidoscope mirror
    chainLastPt: null,
    chainAnchor: false, // Tie ends: a rope drawn from or to something is tied to it
    chainStartTies: [], // what each rope being drawn ties onto at its start
    chainTies: [], // the ties made for the ropes being drawn
    wallStart: null,
    shapeStart: null,
    jointStart: null,
    thrusterStart: null,
    grabbedBody: null,
    grabbedPickup: null, // a star pickup or the goal zone the Grab tool is moving in the level editor
    grabOffset: { x: 0, y: 0 },
    grabPrevPos: { x: 0, y: 0 },
    grabVelocity: { x: 0, y: 0 },
    grabbedToy: null, // a black/white hole or portal end being dragged
    selection: [], // the Select tool's selected bodies (tools/select.js)
    selectedHole: null, // ...or the one black or white hole it has selected instead
    goalSelected: false, // ...or, in the level editor, the goal zone (tools/select-goal.js)
    selectDrag: null, // { mode: 'move' | 'box' | 'hole' | 'goal' | ..., ... } while the Select tool drags
    pointerPos: { x: 0, y: 0 },
    // History & Entity registries
    actionHistory: [], // { bodies: [...], constraints: [...], jellyGroup?: obj, thruster?: obj }
    redoStack: [], // undone actions, newest last
    dragHistoryFrom: null, // how long actionHistory was when a pour or spray began: its drag is one undo step
    initialSnapshots: new Map(), // body.id -> { x, y, angle }
    jellyGroups: [], // { nodes: [...], perimeter: [...], nodeRadius, color }
    thrusters: [], // { body, localPos, localDir, power, autoFire, color }
    trails: new Map(), // body.id -> Array<{x, y}>
    particles: [],
    nextCollisionGroup: -1,
    // Bombs, gravity wells, portals & note blocks
    bombPower: 1.0,
    wellMode: 'pull',
    wellStrength: 1.0,
    wellSwallow: true,
    wellSpin: 1, // which way and how hard a black hole swirls what it pulls (-2 to 2)
    wellJetAngle: -90, // degrees: where a hole with jets fires (0 right, -90 up)
    wellTraits: { grows: true, reacts: true, whirls: true }, // the behaviours the next hole gets (toys/holes/core.js)
    wellPlacing: null, // the hole the tool has just placed, while the pointer is still down
    gunPower: 1.0, // the hole gun (toys/holes/gun.js)
    torchAt: null, // the points the blowtorch's flame is on, while it is held (tools/blowtorch.js)
    touchAim: null, // the finger aiming a one-tap tool, which acts where it lifts (input/pointer.js, ui/loupe.js)
    weldStart: null, // where the welder's drag began (tools/welder.js)
    fanStart: null, // where a fan is being placed (toys/fans.js)
    pulleyWheelR: 16, // the Pulley tool's wheel radius, px (physics/pulley-joints.js WHEEL_R_MIN to WHEEL_R_MAX)
    pulleyWheels: true, // whether the Pulley tool may place wheels (a level may allow ropes only)
    pulleyBreakable: false, // whether the Pulley tool's ropes are Breakable...
    pulleyLoad: 20, // ...and the pull they snap over (physics/pulley-joints.js BREAK_LOAD_MIN to BREAK_LOAD_MAX)
    pulleyWood: false, // whether the Pulley tool's ropes are wood (they burn: physics/rope-fire.js) or plain
    pulleyMetal: false, // whether they are metal cables (they carry a current: physics/rope-cable.js); over pulleyWood
    pulleyDrag: null, // the Pulley tool's press and drag, while the pointer is down (tools/pulley.js)
    magnetStrength: 1,
    batteryStrength: 1,
    batteryFixed: true,
    magnetFixed: true,
    fanPower: 1,
    fanFixed: true,
    // The Spring pad and Bumper tools' settings (toys/gadgets/pads.js) and a pad being aimed
    springHeight: 250, // px it throws to
    springFixed: true,
    bumperKick: 1,
    springStart: null,
    conveyorSpeed: 1.5, // px a step the Conveyor tool's belts run (toys/gadgets/conveyor.js), + carrying right on top
    conveyorStart: null,
    // The Liquid Dispenser's options (toys/dispensers.js) and the drag in progress
    dispenserKind: 'water',
    dispenserVolume: 1, // drop size, as a multiple of an ordinary water drop
    dispenserRate: 15, // drops a second while the simulation runs
    dispenserCapacity: 120, // drops in a full tank
    dispenserFixed: true,
    dispenserStart: null, // where a dispenser is being placed, while aiming
    laserStart: null, // where the laser cutter was pressed, while aiming (tools/laser.js)
    gunStart: null, // where the hole gun was pressed, while aiming
    notePitch: 'auto',
    noteStart: null,
    attractors: [], // black and white holes: { x, y, mode: 'pull' | 'push', strength, swallow, ... } (toys/holes/core.js)
    portals: [], // { id, a: {x, y}, b: {x, y}, r }
    portalPending: null,
    shockwaves: [], // { x, y, maxR, life }
    shake: 0,
    pointerInCanvas: false,
    pendingDissolve: new Set(),
    pendingShatter: new Map(), // glass to break after this step -> where it was hit
    pendingPop: new Set(), // balloons to pop after this step
    // Rewind
    history: [], // { bodies, data: Float32Array(6 per body) }
    timePaused: false,
    rewindHeld: false,
    replaying: false,
    rewindCursor: 0,
    stepCounter: 0,
    // Challenge mode
    challenge: null,
    challengeStroke: null,
    editorLevel: null, // the level editor's level: { meta, goal, pickups } (editor/level.js)
    editorDrag: null // { tool, start } while dragging out a goal zone, spikes or a crate
};
