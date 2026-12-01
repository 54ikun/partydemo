import { initUiStage } from '../display/ui-stage';
import { BoardController } from '../game/boardController';
import { LobbyCharacterImages } from '../game/lobbyCharacterImages';
import { getRealisticTextureBank } from '../game/pbrTextures';
import { UiController } from '../game/uiController';
import { OnlinePartySystem } from '../multiplayer/onlinePartySystem';
import { bindGameInput } from './input';
import { createGameScene } from './scene';

export interface GameApp {
  readonly canvas: HTMLCanvasElement;
  resize(): void;
  frame(now: number): void;
  getPlayers(): ReturnType<BoardController['getPlayers']>;
  dispose(): void;
}

export function createGameApp(container: HTMLElement): GameApp {
  const canvas = document.createElement('canvas');
  container.append(canvas);
  let world: ReturnType<typeof createGameScene>;
  try {
    world = createGameScene(canvas);
  } catch (error) {
    canvas.remove();
    const message = document.createElement('div');
    message.setAttribute('role', 'alert');
    message.textContent = '无法启动 3D 游戏：WebGL 不可用。请启用浏览器硬件加速，或更换支持 WebGL 2 的浏览器后重试。';
    Object.assign(message.style, { color: '#fff', background: '#101c24', padding: '24px', fontSize: '18px' });
    container.append(message);
    throw error;
  }
  const { renderer, scene, camera } = world;
  const ui = initUiStage(container);
  let disposed = false;
  let ready = false;
  let frameCount = 0;
  let viewWidth = 0;
  let viewHeight = 0;
  let elapsedTime = 0;
  let previousTime = performance.now();
  let rafId = 0;
  const controller = new BoardController(scene, camera, world.prepareEnvironment, () => drawFrame(true));
  const onlineParty = new OnlinePartySystem();
  onlineParty.onToast = (text, tone) => controller.emitExternalToast(text, tone);
  onlineParty.onRoomStateSync = (view) => controller.applyOnlineRoomState(view);
  const characterImages = new LobbyCharacterImages(renderer);
  const uiController = new UiController(ui, controller, onlineParty, characterImages);
  const unbindInput = bindGameInput(canvas, controller, uiController);

  function resize(): void {
    if (disposed) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!(width > 0) || !(height > 0)) return;
    viewWidth = width;
    viewHeight = height;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    ui.apply(width, height);
  }

  function snapshot() {
    const game = controller.getSnapshot();
    const multiplayer = onlineParty.getSnapshot();
    return {
      engine: 'js3d', ready, frameCount,
      viewport: { width: viewWidth, height: viewHeight, orientation: ui.logical.orientation },
      camera: {
        position: [camera.position.x, camera.position.y, camera.position.z].map((value) => Number(value.toFixed(2))),
        fov: camera.fov,
      },
      game: {
        ...game,
        lobby: uiController.getLobbySnapshot(),
        multiplayerStatus: multiplayer.checkStatus,
        onlineRoomCount: multiplayer.rooms.length,
        inOnlineRoom: multiplayer.connectedRoom !== null,
      },
    };
  }
  let finalSnapshot: ReturnType<typeof snapshot> | null = null;
  const probe = { snapshot: () => finalSnapshot ?? snapshot() };
  const globals = globalThis as Record<string, unknown>;
  globals.__GAME_PROBE__ = probe;

  function drawFrame(showWorld: boolean): void {
    if (disposed) return;
    world.draw(showWorld, elapsedTime, controller.isBloodTideActive());
    frameCount += 1;
  }

  function frame(now: number): void {
    if (disposed) return;
    const delta = Math.min(0.05, Math.max(0.001, (now - previousTime) / 1000));
    previousTime = now;
    elapsedTime += delta;
    controller.update(delta);
    drawFrame(controller.hasWorldView());
    if (!ready && frameCount >= 2 && viewWidth > 0 && viewHeight > 0) ready = true;
  }

  function render(now: number): void {
    frame(now);
    if (!disposed) rafId = requestAnimationFrame(render);
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();
  rafId = requestAnimationFrame(render);

  return {
    canvas, resize, frame,
    getPlayers: () => disposed ? [] : controller.getPlayers(),
    dispose(): void {
      if (disposed) return;
      // 在销毁控制器及订阅之前保存状态，避免销毁后探针触碰已释放对象。
      const boardInitialized = controller.getSnapshot().boardInitialized;
      ready = false;
      finalSnapshot = snapshot();
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      unbindInput();
      uiController.dispose();
      characterImages.dispose();
      onlineParty.dispose();
      controller.dispose();
      if (boardInitialized) getRealisticTextureBank().dispose();
      ui.dispose();
      world.dispose();
      canvas.remove();
      if (globals.__GAME_PROBE__ === probe) delete globals.__GAME_PROBE__;
    },
  };
}
