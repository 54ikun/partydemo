import { LobbyCharacterImages } from './game/lobbyCharacterImages';
import * as THREE from 'three';
import { initUiStage } from './display/ui-stage';
import { bindAssetRenderer } from './game/assetSlots';
import { BoardController } from './game/boardController';
import { GAME_CONFIG } from './game/config';
import { getRealisticTextureBank } from './game/pbrTextures';
import { setupGoldenHourEnvironment } from './game/realisticEnv';
import { UiController } from './game/uiController';
import { OnlinePartySystem } from './multiplayer/onlinePartySystem';
import { connectPreview } from './platform';
import './style.css';

const container = document.querySelector<HTMLDivElement>('#game')!;
const canvas = document.createElement('canvas');
container.append(canvas);

// UI 层必须在 connectPreview 之前初始化
const ui = initUiStage(container);

const preview = connectPreview(canvas, {
  uiRoot: '#ui-root',
  renderForCapture: () => renderer.render(controller.hasWorldView() ? scene : menuScene, camera),
});

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
bindAssetRenderer(renderer);

const scene = new THREE.Scene();
scene.background = new THREE.Color(GAME_CONFIG.background);
scene.fog = new THREE.FogExp2(0xcfa57b, 0.0082);

const camera = new THREE.PerspectiveCamera(46, 1, 0.2, 260);
camera.position.set(0, 15, 20);

// The title screen uses a lightweight, empty scene for the preview bridge.
const menuScene = new THREE.Scene();
menuScene.background = new THREE.Color(0x101c24);
let goldenEnv: ReturnType<typeof setupGoldenHourEnvironment> | null = null;

function prepareEnvironment(): THREE.Vector3 {
  if (goldenEnv) return goldenEnv.sunDirection;
  // Golden Hour Caribbean IBL + Realistic Sky Dome
  const env = setupGoldenHourEnvironment(renderer, scene);

  // Cinematic Three-Point Golden Hour Lighting Rig
  const hemiLight = new THREE.HemisphereLight(0x9bc4e8, 0x6b5138, 0.92);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffcf94, 3.35);
  sunLight.position.copy(env.sunDirection).multiplyScalar(38);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 96;
  sunLight.shadow.camera.left = -24;
  sunLight.shadow.camera.right = 24;
  sunLight.shadow.camera.top = 24;
  sunLight.shadow.camera.bottom = -24;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.03;
  scene.add(sunLight);

  // Cool marine bounce rim light from opposite side for realistic 3D relief
  const marineBounce = new THREE.DirectionalLight(0x6da4cc, 0.72);
  marineBounce.position.set(18, 9, -16);
  scene.add(marineBounce);

  goldenEnv = env;
  return env.sunDirection;
}

const controller = new BoardController(scene, camera, prepareEnvironment, () => drawFrame(true));
const onlineParty = new OnlinePartySystem();
onlineParty.onToast = (text, tone) => controller.emitExternalToast(text, tone);
onlineParty.onRoomStateSync = (view) => controller.applyOnlineRoomState(view);

const characterImages = new LobbyCharacterImages(renderer);
const uiController = new UiController(ui, controller, onlineParty, characterImages);

// Keyboard & Canvas Drag Controls
let dragging = false;
let lastPointerX = 0;

const onPointerDown = (e: PointerEvent) => {
  if (e.button !== 0 || !controller.hasWorldView()) return;
  dragging = true;
  lastPointerX = e.clientX;
};
const onPointerMove = (e: PointerEvent) => {
  if (!dragging) return;
  const dx = e.clientX - lastPointerX;
  lastPointerX = e.clientX;
  controller.adjustCameraYaw(-dx * 0.005);
};
const onPointerUp = () => {
  dragging = false;
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

const onKeyDown = (e: KeyboardEvent) => {
  if (e.repeat || isEditableTarget(e.target) || (e.code === 'Space' && e.target instanceof HTMLButtonElement)) return;
  const snap = controller.getSnapshot();
  if (e.code === 'KeyA' && snap.phase === 'title' && ['local_lobby','multiplayer'].includes(snap.menuView)) {
    uiController.joinLobbySeat();
  } else if (e.code === 'KeyE' && snap.phase === 'board_turn') {
    controller.toggleOverviewCamera();
  } else if (e.code === 'Space') {
    if (snap.phase === 'loading') {
      e.preventDefault();

    } else if (snap.phase === 'board_turn' && snap.activePlayerId === 0 && snap.turnStep === 'action_choice') {
      e.preventDefault();
      controller.rollDice();
    } else if (snap.phase === 'minigame_intro') {
      e.preventDefault();
      controller.beginMinigamePlay();
    } else if (snap.phase === 'minigame_play') {
      e.preventDefault();
      controller.minigame.triggerHumanJump();
    } else if (snap.phase === 'minigame_result') {
      e.preventDefault();
      controller.continueAfterMinigame();
    } else if (snap.phase === 'podium') {
      e.preventDefault();
      controller.restartMatch();
    }
  }
};

canvas.addEventListener('pointerdown', onPointerDown);
window.addEventListener('pointermove', onPointerMove);
window.addEventListener('pointerup', onPointerUp);
window.addEventListener('keydown', onKeyDown);

// Resize Synchronization
let viewWidth = 0;
let viewHeight = 0;
function applyViewSize(): void {
  const vw = container.clientWidth;
  const vh = container.clientHeight;
  if (!(vw > 0) || !(vh > 0)) return;
  viewWidth = vw;
  viewHeight = vh;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(vw, vh);
  camera.aspect = vw / vh;
  camera.updateProjectionMatrix();
  ui.apply(vw, vh);
}

const resizeObserver = new ResizeObserver(applyViewSize);
resizeObserver.observe(container);
applyViewSize();

// Real Gameplay & Visual Probe (per Craft js3d workflow)
let frameCount = 0;
let ready = false;

(globalThis as Record<string, unknown>).__GAME_PROBE__ = {
  snapshot() {
    const g = controller.getSnapshot();
    const mp = onlineParty.getSnapshot();
    return {
      engine: 'js3d',
      ready,
      frameCount,
      viewport: {
        width: viewWidth,
        height: viewHeight,
        orientation: ui.logical.orientation,
      },
      camera: {
        position: [
          Number(camera.position.x.toFixed(2)),
          Number(camera.position.y.toFixed(2)),
          Number(camera.position.z.toFixed(2)),
        ],
        fov: camera.fov,
      },
      game: {
        ...g,
        lobby: uiController.getLobbySnapshot(),
        multiplayerStatus: mp.checkStatus,
        onlineRoomCount: mp.rooms.length,
        inOnlineRoom: mp.connectedRoom !== null,
      },
    };
  },
};

// Main Render Loop driven by real time delta
let rafId = 0;
let prevTime = performance.now();
let elapsedTime = 0;
const normalFogColor = new THREE.Color(0xcfa57b);
const bloodFogColor = new THREE.Color(0x6e3136);

function drawFrame(showWorld: boolean): void {
  if (showWorld && goldenEnv) {
    const bloodTide = controller.isBloodTideActive();
    goldenEnv.update(elapsedTime, bloodTide);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.lerp(bloodTide ? bloodFogColor : normalFogColor, 0.05);
    }
    goldenEnv.skyDome.position.copy(camera.position);
  }
  renderer.render(showWorld ? scene : menuScene, camera);
  preview.afterRender();
  frameCount += 1;
}

function render(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
  prevTime = now;
  elapsedTime += dt;

  controller.update(dt);
  drawFrame(controller.hasWorldView());
  if (!ready && frameCount >= 2 && viewWidth > 0 && viewHeight > 0) {
    ready = true;
    preview.markReady();
  }

  rafId = requestAnimationFrame(render);
}

rafId = requestAnimationFrame(render);

if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => {
    cancelAnimationFrame(rafId);
    resizeObserver.disconnect();
    canvas.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('keydown', onKeyDown);
    uiController.dispose();
    characterImages.dispose();
    onlineParty.dispose();
    controller.dispose();
    goldenEnv?.dispose();
    if (controller.getSnapshot().boardInitialized) getRealisticTextureBank().dispose();
    ui.dispose();
    preview.dispose();
    renderer.dispose();
    canvas.remove();
  });
}
