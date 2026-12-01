import type { BoardController } from '../game/boardController';
import type { UiController } from '../game/uiController';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
}

export function bindGameInput(canvas: HTMLCanvasElement, controller: BoardController, ui: UiController): () => void {
  let dragging = false;
  let lastPointerX = 0;
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !controller.hasWorldView()) return;
    dragging = true;
    lastPointerX = event.clientX;
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    const dx = event.clientX - lastPointerX;
    lastPointerX = event.clientX;
    controller.adjustCameraYaw(-dx * 0.005);
  };
  const onPointerUp = () => { dragging = false; };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || isEditableTarget(event.target) || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    const snapshot = controller.getSnapshot();
    if (event.code === 'KeyA' && snapshot.phase === 'title' && ['local_lobby', 'multiplayer'].includes(snapshot.menuView)) {
      ui.joinLobbySeat();
    } else if (event.code === 'KeyE' && snapshot.phase === 'board_turn') {
      controller.toggleOverviewCamera();
    } else if (event.code === 'Space') {
      if (snapshot.phase === 'loading' || snapshot.phase === 'minigame_play') {
        // 小游戏自己监听输入；这里只禁止空格滚动页面。
        event.preventDefault();
      } else if (snapshot.phase === 'board_turn' && snapshot.activePlayerId === 0 && snapshot.turnStep === 'action_choice') {
        event.preventDefault();
        controller.rollDice();
      } else if (snapshot.phase === 'minigame_intro') {
        event.preventDefault();
        controller.beginMinigamePlay();
      } else if (snapshot.phase === 'minigame_result') {
        event.preventDefault();
        controller.continueAfterMinigame();
      } else if (snapshot.phase === 'podium') {
        event.preventDefault();
        controller.restartMatch();
      }
    }
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('blur', onPointerUp);
  window.addEventListener('keydown', onKeyDown);
  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('blur', onPointerUp);
    window.removeEventListener('keydown', onKeyDown);
  };
}
