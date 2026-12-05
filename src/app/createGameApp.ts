import { initUiStage } from '../display/ui-stage';
import { BoardController } from '../game/boardController';
import { LobbyCharacterImages } from '../game/lobbyCharacterImages';
import { getRealisticTextureBank } from '../game/pbrTextures';
import { sound } from '../game/sound';
import { UiController } from '../game/uiController';
import { OnlinePartySystem } from '../multiplayer/onlinePartySystem';
import { bindGameInput } from './input';
import { createGameScene } from './scene';
import { effectiveQuality, readGameSettings, writeGameSettings, type GameSettings } from './gameSettings';
import { createSettingsPanel } from './settingsPanel';

export interface GameApp {
  readonly canvas: HTMLCanvasElement;
  resize(): void;
  frame(now: number): void;
  getPlayers(): ReturnType<BoardController['getPlayers']>;
  dispose(): void;
}

export function createGameApp(container: HTMLElement): GameApp {
  const canvas = document.createElement('canvas');
  canvas.tabIndex = -1;
  container.append(canvas);
  const touch = matchMedia('(pointer: coarse)').matches;
  container.classList.toggle('touch-controls', touch);
  let settings = readGameSettings();
  sound.muted = settings.muted;
  let world: ReturnType<typeof createGameScene>;
  try {
    world = createGameScene(canvas, touch);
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
  let nextFrameAt = 0;
  let sampleStart = previousTime;
  let sampledFrames = 0;
  let fps = 0;
  let rafId = 0;
  const controller = new BoardController(scene, camera, world.prepareEnvironment, () => drawFrame(true));
  const onlineParty = new OnlinePartySystem();
  onlineParty.onToast = (text, tone) => controller.emitExternalToast(text, tone);
  onlineParty.onRoomStateSync = room => controller.applyOnlineRoom(room);
  onlineParty.onConnectionLost = () => controller.clearInput();
  controller.commandSink = (type, payload) => onlineParty.sendLobby(type, payload);
  controller.onLeaveBoardTrial = () => { void onlineParty.leaveCurrentOrConflictRoom(); };
  const characterImages = new LobbyCharacterImages(renderer);
  const settingsPanel = createSettingsPanel(container, settings, touch, applySettings, () => {
    if (controller.getSnapshot().phase === 'minigame_play') canvas.focus();
  });
  const uiController = new UiController(ui, controller, onlineParty, characterImages, () => settingsPanel.show(), (muted) => applySettings({ ...settings, muted }), touch);
  let inactive = document.hidden;
  let contextLost = false;
  let needsResume = false;
  const input = bindGameInput(canvas, controller, uiController, () => settingsPanel.open || inactive || contextLost || needsResume);
  const recovery = document.createElement('div');
  recovery.hidden = true;
  recovery.className = 'app-recovery';
  recovery.setAttribute('role', 'alert');
  const recoveryText = document.createElement('p');
  const recoveryButton = document.createElement('button');
  recovery.append(recoveryText, recoveryButton);
  container.append(recovery);
  function clearInput(): void {
    input.reset();
    uiController.releaseMinigameTouch();
    controller.clearInput();
  }
  function showRecovery(): void {
    recovery.hidden = !(contextLost || needsResume);
    recoveryText.textContent = contextLost ? '图形上下文已丢失。请重新加载恢复；未保存进度可能丢失，联机需重新进入房间。' : '已返回游戏。单机从暂停处继续；联机服务器不会暂停，本页不补步。';
    recoveryButton.textContent = contextLost ? '重新加载游戏' : '继续游戏';
  }
  recoveryButton.onclick = () => {
    if (contextLost) { location.reload(); return; }
    clearInput();
    needsResume = false;
    previousTime = performance.now();
    nextFrameAt = 0;
    sound.setInactive(false);
    showRecovery();
    resize();
  };
  function suspend(): void {
    inactive = true;
    needsResume = true;
    clearInput();
    sound.setInactive(true);
    showRecovery();
  }
  function resume(): void {
    inactive = document.hidden;
    previousTime = performance.now();
    nextFrameAt = 0;
    showRecovery();
    resize();
  }
  function visibility(): void { if (document.hidden) suspend(); else resume(); }
  function lost(event: Event): void {
    event.preventDefault();
    contextLost = true;
    suspend();
  }
  function restored(): void {
    recoveryText.textContent = '图形上下文已恢复。为避免残缺资源，请重新加载游戏。';
  }
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', resume);
  window.addEventListener('blur', suspend);
  window.addEventListener('focus', resume);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  sound.setInactive(inactive);
  let quality = effectiveQuality(settings, touch);
  world.setShadowSize(settings.shadows === 'off' ? 0 : quality.shadowSize);

  function applySettings(next: GameSettings): void {
    const qualityChanged = next.quality !== settings.quality;
    if (next.frameLimit !== settings.frameLimit) {
      nextFrameAt = 0;
      sampleStart = performance.now();
      sampledFrames = fps = 0;
    }
    settings = next;
    quality = effectiveQuality(settings, touch);
    world.setShadowSize(settings.shadows === 'off' ? 0 : quality.shadowSize);
    sound.muted = settings.muted;
    writeGameSettings(settings);
    settingsPanel.sync(settings);
    if (qualityChanged) resize();
    uiController.render();
  }

  function resize(): void {
    if (disposed) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!(width > 0) || !(height > 0)) return;
    viewWidth = width;
    viewHeight = height;
    const ratio = Math.min(window.devicePixelRatio || 1, quality.pixelRatio);
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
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
      lifecycle: { inactive, contextLost, needsResume },
      graphics: {
        ...settings, fps, pixelRatio: renderer.getPixelRatio(), realtimeShadows: renderer.shadowMap.enabled,
        triangles: renderer.info.render.triangles, drawCalls: renderer.info.render.calls,
        bufferWidth: canvas.width, bufferHeight: canvas.height,
      },
      viewport: { width: viewWidth, height: viewHeight, orientation: ui.logical.orientation },
      camera: {
        position: [camera.position.x, camera.position.y, camera.position.z].map((value) => Number(value.toFixed(2))),
        fov: camera.fov,
      },
      game: {
        ...game,
        boardPoses: controller.getBoardPlayerPoses(),
        minigameHumanPosition: game.phase === 'minigame_play' ? controller.minigame.getHumanPosition() : null,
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
    if (disposed || contextLost || inactive || needsResume) return;
    world.draw(showWorld, elapsedTime, controller.isBloodTideActive(), controller.isOverviewCameraActive());
    frameCount += 1;
  }

  function frame(now: number): void {
    if (disposed || inactive || contextLost || needsResume) { previousTime = now; return; }
    if (settings.frameLimit > 0) {
      const interval = 1000 / settings.frameLimit;
      if (now + 0.75 < nextFrameAt) return;
      nextFrameAt = !nextFrameAt || now > nextFrameAt + interval ? now + interval : nextFrameAt + interval;
    }
    const delta = Math.min(0.05, Math.max(0.001, (now - previousTime) / 1000));
    previousTime = now;
    if (!settingsPanel.open) {
      elapsedTime += delta;
      input.update(delta);
      controller.update(delta);
      uiController.updateBoardMarkers(camera, viewWidth, viewHeight);
    }
    drawFrame(controller.hasWorldView());
    sampledFrames += 1;
    if (now - sampleStart >= 750) {
      fps = Math.round(sampledFrames * 1000 / (now - sampleStart));
      sampledFrames = 0;
      sampleStart = now;
    }
    settingsPanel.showFps(fps);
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
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('blur', suspend);
      window.removeEventListener('focus', resume);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      sound.setInactive(true);
      recovery.remove();
      input.dispose();
      settingsPanel.dispose();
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
