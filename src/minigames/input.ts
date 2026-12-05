import type { MinigameAction, MinigameIntent } from './sdk';

export type MinigameTouchControl = 'up' | 'left' | 'down' | 'right' | MinigameAction;

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const ACTION_KEYS: Record<MinigameAction, readonly string[]> = {
  primary: ['Space'],
  secondary: ['KeyF', 'ShiftLeft', 'ShiftRight'],
};
const TOUCH_MOVES: Partial<Record<MinigameTouchControl, [number, number]>> = {
  up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
};

function hasControlFocus(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest(
    'input, textarea, select, button, [role="button"], [contenteditable]:not([contenteditable="false"])',
  );
}

/** 本机键盘与触屏按键归并为一名本地玩家的意图。 */
export class LocalMinigameInput {
  private active = false;
  private captured = new Set<string>(Object.keys(MOVE_KEYS));
  private readonly keysDown = new Set<string>();
  private readonly touchControls = new Set<MinigameTouchControl>();
  private primaryPresses = 0;

  private readonly keyDownHandler = (e: KeyboardEvent) => {
    if (!this.active || e.defaultPrevented || hasControlFocus(e.target) || hasControlFocus(document.activeElement)) return;
    if (!this.captured.has(e.code)) return;
    e.preventDefault();
    if (!e.repeat && ACTION_KEYS.primary.includes(e.code) && !this.keysDown.has(e.code)) this.primaryPresses = Math.min(2, this.primaryPresses + 1);
    this.keysDown.add(e.code);
  };
  private readonly keyUpHandler = (e: KeyboardEvent) => {
    this.keysDown.delete(e.code);
  };
  private readonly focusHandler = (e: FocusEvent) => {
    if (hasControlFocus(e.target)) this.release();
  };
  public readonly release = () => {
    this.primaryPresses = 0;
    this.keysDown.clear();
    this.touchControls.clear();
  };

  constructor() {
    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
    window.addEventListener('blur', this.release);
    window.addEventListener('focusin', this.focusHandler);
  }

  /** 进入或离开游玩；只捕获本局声明的动作键，避免误吞其他快捷键。 */
  public setActive(active: boolean, actions: readonly MinigameAction[] = []): void {
    this.active = active;
    this.captured = new Set([...Object.keys(MOVE_KEYS), ...actions.flatMap((action) => ACTION_KEYS[action])]);
    this.release();
  }

  public setTouchControl(control: MinigameTouchControl, held: boolean): void {
    if (control === 'primary' && held && this.active && !this.touchControls.has(control)) this.primaryPresses = Math.min(2, this.primaryPresses + 1);
    if (held && this.active) this.touchControls.add(control);
    else this.touchControls.delete(control);
  }

  public read(jumpOnPress = false): MinigameIntent {
    let x = 0;
    let z = 0;
    for (const code of this.keysDown) {
      const move = MOVE_KEYS[code];
      if (move) { x += move[0]; z += move[1]; }
    }
    for (const control of this.touchControls) {
      const move = TOUCH_MOVES[control];
      if (move) { x += move[0]; z += move[1]; }
    }
    x = Math.sign(x);
    z = Math.sign(z);
    const len = Math.hypot(x, z) || 1;
    const held = (action: MinigameAction) =>
      this.touchControls.has(action) || ACTION_KEYS[action].some((code) => this.keysDown.has(code));
    const primary = jumpOnPress ? this.primaryPresses > 0 : held('primary');
    if (jumpOnPress && primary) this.primaryPresses--;
    return { moveX: x / len, moveZ: z / len, primary, secondary: held('secondary') };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.keyDownHandler);
    window.removeEventListener('keyup', this.keyUpHandler);
    window.removeEventListener('blur', this.release);
    window.removeEventListener('focusin', this.focusHandler);
    this.release();
  }
}
