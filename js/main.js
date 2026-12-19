// Entry point: starts everything in order, then the screen the address bar asks for.
import { renderLoop } from './loop.js';
import { initPerfMeter } from './core/perf.js';
import { initCellOverlay } from './render/cells.js';
import { initPointerInput } from './input/pointer.js';
import { initSolutionButton } from './challenges/solutions.js';
import { initPacks } from './challenges/packs.js';
import { initLoupe } from './ui/loupe.js';
import { initShapePicker } from './ui/shape-picker.js';
import { initClipboard } from './tools/clipboard.js';
import { initArena } from './physics/arena.js';
import { initCollisions } from './physics/collisions.js';
import { initGadgets } from './toys/gadgets/index.js';
import { initGadgetToolPanels } from './ui/gadget-panel.js';
import { initGas } from './physics/gas.js';
import { initFuels } from './physics/fuels.js';
import { initElectricity } from './physics/electricity.js';
import { initMaterials } from './physics/materials.js';
import { initMatter } from './matter/registry.js';
import { initLiquids } from './render/liquids.js';
import { blast } from './toys/bomb.js';
import { initHoles } from './toys/holes/features.js';
import { applyStartupSettings, initUiBindings } from './ui/bindings.js';
import { initScreens, registerScreen } from './ui/screens.js';
import { mineScreen, sharedPlayScreen, testScreen } from './ui/screens/custom-play.js';
import { editorScreen } from './ui/screens/editor.js';
import { myLevelsScreen } from './ui/screens/mylevels.js';
import { sharedScreen } from './ui/screens/shared.js';
import { levelsScreen } from './ui/screens/levels.js';
import { menuScreen } from './ui/screens/menu.js';
import { optionsScreen } from './ui/screens/options.js';
import { pauseScreen } from './ui/screens/pause.js';
import { playScreen } from './ui/screens/play.js';
import { sandboxScreen } from './ui/screens/sandbox.js';
import { initToolbar } from './ui/toolbar.js';
import { selectTool } from './ui/tools.js';
import { initTopBar } from './ui/topbar.js';

function bootstrap() {
    liftStartCover();
    lucide.createIcons();
    selectTool('freehand');
    applyStartupSettings();

    registerScreen('menu', menuScreen);
    registerScreen('levels', levelsScreen);
    registerScreen('play', playScreen);
    registerScreen('sandbox', sandboxScreen);
    registerScreen('editor', editorScreen);
    registerScreen('test', testScreen);
    registerScreen('mine', mineScreen);
    registerScreen('mylevels', myLevelsScreen);
    registerScreen('shared', sharedScreen);
    registerScreen('playlevel', sharedPlayScreen);
    registerScreen('options', optionsScreen);
    registerScreen('pause', pauseScreen);
    initScreens();
    initTopBar();
    initToolbar();
    requestAnimationFrame(renderLoop);
}

// The cover index.html shows while the page loads: it fades once the first screen is up
function liftStartCover() {
    const cover = document.getElementById('startCover');
    if (!cover) return;
    cover.style.opacity = '0';
    cover.style.pointerEvents = 'none';
    setTimeout(() => cover.remove(), 300);
}

// Wire everything up in the order the original single script ran it, then open the first screen. The registry of
// matter is checked first: a kind defined wrong stops the game here (js/matter/registry.js)
initMatter();
initMaterials();
initArena();
initHoles();
initPointerInput();
initLoupe();
initShapePicker();
initClipboard();
initCollisions();
initGadgets();
initGadgetToolPanels();
initGas(blast); // (hydrogen goes off with the bomb's blast, small)
initFuels();
initElectricity();
initUiBindings();
initSolutionButton();
initPacks();
initPerfMeter();
initCellOverlay();
initLiquids();
// This runs only once Box2D's WebAssembly has loaded (js/physics/box2d/load.js waits for it), which can be
// after the page's load event
if (document.readyState === 'complete') bootstrap();
else window.addEventListener('load', bootstrap);
