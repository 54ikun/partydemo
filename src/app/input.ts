import type { BoardController } from '../game/boardController';
import type { UiController } from '../game/uiController';
import type { ThirdPersonCamera } from '../minigames/kit/thirdPerson';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
}

const panKeys = {
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
} as const;
type PanKey = keyof typeof panKeys;

export function bindGameInput(canvas: HTMLCanvasElement, controller: BoardController, ui: UiController, blocked: () => boolean) {
  const pointers = new Map<number, { x: number; y: number; touch: boolean; orbit?: ThirdPersonCamera }>();
  const heldKeys = new Set<PanKey>();
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || blocked()) return;
    const phase = controller.getSnapshot().phase;
    const orbit = phase === 'minigame_play' ? controller.minigame.thirdPerson : undefined;
    if (!orbit && phase !== 'board_turn') return;
    const touch = event.pointerType === 'touch';
    if (pointers.size && (orbit || !touch || !controller.isOverviewCameraActive() || pointers.size >= 2)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, touch, orbit });
    canvas.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer || blocked()) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (pointer.orbit) {
      const edge = Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
      pointer.orbit.drag(dx / edge, dy / edge);
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      return;
    }
    const partner = [...pointers.values()].find((entry) => entry !== pointer && entry.touch && pointer.touch);
    const previousDistance = partner ? Math.hypot(pointer.x - partner.x, pointer.y - partner.y) : 0;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (controller.isOverviewCameraActive()) {
      const scale = controller.getOverviewWorldPerPixel(Math.max(1, canvas.clientHeight));
      if (partner) {
        const distance = Math.hypot(pointer.x - partner.x, pointer.y - partner.y);
        if (previousDistance > 8 && distance > 8) controller.scaleOverview(previousDistance / distance);
        controller.panOverview(-dx * scale / 2, -dy * scale / 2);
      } else {
        controller.panOverview(-dx * scale, -dy * scale);
      }
    } else {
      controller.adjustCameraYaw(-dx * 0.005);
    }
  };
  const onPointerUp = (event: PointerEvent) => { pointers.delete(event.pointerId); };
  const onBlur = () => {
    for (const id of pointers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    pointers.clear();
    heldKeys.clear();
  };
  const onWheel = (event: WheelEvent) => {
    if (blocked() || !controller.isOverviewCameraActive()) return;
    event.preventDefault();
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    controller.scaleOverview(Math.exp(event.deltaY * factor * 0.0016));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (blocked() || isEditableTarget(event.target)) return;
    const snapshot = controller.getSnapshot();
    if (snapshot.phase === 'board_turn' && snapshot.itemSelection) {
      if (['ArrowLeft','ArrowRight','KeyA','KeyD','Enter','Space','Escape'].includes(event.code)) {
        event.preventDefault();
        if (event.repeat) return;
        if (event.code === 'Escape') controller.cancelPrompt();
        else if (event.code === 'Enter' || event.code === 'Space') controller.confirmItem();
        else controller.cycleItemTarget(event.code === 'ArrowLeft' || event.code === 'KeyA' ? -1 : 1);
      }
      return;
    }
    if (controller.isOverviewCameraActive() && Object.hasOwn(panKeys, event.code)) {
      heldKeys.add(event.code as PanKey);
      event.preventDefault();
      return;
    }
    if (event.repeat || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    if (event.code === 'KeyA' && snapshot.phase === 'title' && ['local_lobby', 'multiplayer'].includes(snapshot.menuView)) {
      ui.joinLobbySeat();
    } else if (event.code === 'KeyE' && snapshot.phase === 'board_turn') {
      controller.toggleOverviewCamera();
    } else if (snapshot.phase === 'board_turn' && snapshot.turnStep === 'branch_choice' && /^[1-9]$/.test(event.key)) {
      controller.chooseBoardRoute(Number(event.key) - 1);
    } else if (event.code === 'Space') {
      if (snapshot.phase === 'loading') {
        event.preventDefault();
      } else if (snapshot.phase === 'board_turn' && snapshot.activePlayerId === snapshot.humanPlayerId && snapshot.turnStep === 'action_choice') {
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
  const onKeyUp = (event: KeyboardEvent) => { heldKeys.delete(event.code as PanKey); };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('lostpointercapture', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('blur', onBlur);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  return {
    reset: onBlur,
    update(dt: number) {
      for (const [id, pointer] of pointers) {
        if (pointer.orbit && pointer.orbit !== controller.minigame?.thirdPerson) {
          pointers.delete(id);
          if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
        }
      }
      const overview = controller.isOverviewCameraActive();
      const cursor = overview || controller.minigame?.thirdPerson ? pointers.size ? 'grabbing' : 'grab' : '';
      if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
      if (!overview || !heldKeys.size) return;
      let x = 0;
      let z = 0;
      for (const key of heldKeys) {
        x += panKeys[key][0];
        z += panKeys[key][1];
      }
      const speed = 20 * dt / Math.max(1, Math.hypot(x, z));
      controller.panOverview(x * speed, z * speed);
    },
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('lostpointercapture', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
