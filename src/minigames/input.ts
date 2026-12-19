import type { MinigameAction, MinigameIntent, MinigameManifest, WireIntent } from './sdk';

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

const actions = ['primary', 'secondary'] as const;
const buttonState = () => ({ held: false, presses: 0, releases: 0 });

/** Combine sources before detecting edges. Each logical sample consumes at most one tap per action. */
export class LocalMinigameInput {
  private active = false;
  private movable = false;
  private readonly enabled = new Set<MinigameAction>();
  private readonly keysDown = new Set<string>();
  private readonly touchControls = new Set<MinigameTouchControl>();
  private readonly buttons = { primary: buttonState(), secondary: buttonState() };
  private stickX = 0;
  private stickZ = 0;
  private aim: { aimX: number; aimZ: number } | undefined;

  private readonly keyDownHandler = (e: KeyboardEvent) => {
    if (!this.active || e.defaultPrevented || hasControlFocus(e.target) || hasControlFocus(document.activeElement)) return;
    const movement = this.movable && Object.hasOwn(MOVE_KEYS, e.code);
    if (!movement && !actions.some(action => this.enabled.has(action) && ACTION_KEYS[action].includes(e.code))) return;
    e.preventDefault();
    if (e.repeat || this.keysDown.has(e.code)) return;
    this.keysDown.add(e.code);
    this.syncButtons();
  };
  private readonly keyUpHandler = (e: KeyboardEvent) => {
    if (this.keysDown.delete(e.code)) this.syncButtons();
  };
  private readonly focusHandler = (e: FocusEvent) => {
    if (hasControlFocus(e.target)) this.release();
  };

  private syncButtons(cancel?: MinigameAction): void {
    for (const action of this.enabled) {
      const held = this.touchControls.has(action) || ACTION_KEYS[action].some(code => this.keysDown.has(code));
      const button = this.buttons[action];
      if (held === button.held) continue;
      button.held = held;
      if (action === cancel) button.presses = button.releases = 0;
      else if (held) button.presses++;
      else button.releases++;
    }
  }

  public readonly release = () => {
    this.keysDown.clear();
    this.touchControls.clear();
    this.stickX = this.stickZ = 0;
    this.aim = undefined;
    for (const action of actions) this.buttons[action] = buttonState();
  };

  public setActive(active: boolean, manifest?: Pick<MinigameManifest, 'inputLayout' | 'actions'>): void {
    if (active && !this.active) {
      window.addEventListener('keydown', this.keyDownHandler);
      window.addEventListener('keyup', this.keyUpHandler);
      window.addEventListener('blur', this.release);
      window.addEventListener('focusin', this.focusHandler);
    } else if (!active && this.active) {
      window.removeEventListener('keydown', this.keyDownHandler);
      window.removeEventListener('keyup', this.keyUpHandler);
      window.removeEventListener('blur', this.release);
      window.removeEventListener('focusin', this.focusHandler);
    }
    this.active = active;
    this.movable = active && manifest?.inputLayout !== 'action';
    this.enabled.clear();
    if (active && manifest?.inputLayout !== 'move') {
      for (const action of actions) if (manifest?.actions?.[action]) this.enabled.add(action);
    }
    this.release();
  }

  public setTouchMove(x: number, z: number): void {
    if (!this.movable || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.stickX = x;
    this.stickZ = z;
  }

  /** Reserved for a future aim source; a neutral vector removes the optional aim. */
  public setAim(x: number, z: number): void {
    const length = Math.hypot(x, z);
    this.aim = this.active && Number.isFinite(length) && length > 0
      ? { aimX: x / Math.max(1, length), aimZ: z / Math.max(1, length) } : undefined;
  }

  public setTouchControl(control: MinigameTouchControl, held: boolean, cancelled = false): void {
    if (!this.active) return;
    if (control === 'primary' || control === 'secondary') {
      if (!this.enabled.has(control)) return;
    } else if (!this.movable) return;
    if (held) this.touchControls.add(control);
    else this.touchControls.delete(control);
    this.syncButtons(cancelled && (control === 'primary' || control === 'secondary') ? control : undefined);
  }

  public read(movementYaw = 0): MinigameIntent {
    let x = 0, z = 0;
    for (const code of this.keysDown) {
      const move = MOVE_KEYS[code];
      if (move) { x += move[0]; z += move[1]; }
    }
    for (const control of this.touchControls) {
      const move = TOUCH_MOVES[control];
      if (move) { x += move[0]; z += move[1]; }
    }
    x = Math.sign(x) + this.stickX;
    z = Math.sign(z) + this.stickZ;
    // Rotate only movement, before either the local or the four-field network sample.
    if (movementYaw) {
      const c = Math.cos(movementYaw), s = Math.sin(movementYaw);
      [x, z] = [c * x + s * z, c * z - s * x];
    }
    const len = Math.max(1, Math.hypot(x, z));
    const { primary, secondary } = this.buttons;
    const intent = {
      moveX: x / len, moveZ: z / len,
      ...this.aim,
      primary: primary.held, secondary: secondary.held,
      primaryPressed: primary.presses > 0, primaryReleased: primary.releases > 0,
      secondaryPressed: secondary.presses > 0, secondaryReleased: secondary.releases > 0,
    };
    for (const button of [primary, secondary]) {
      if (button.presses) button.presses--;
      if (button.releases) button.releases--;
    }
    return intent;
  }

  /** 旧协议只传四个字段；主动作每次按下只发一个脉冲。 */
  public readNetwork(movementYaw = 0): WireIntent {
    const frame = this.read(movementYaw);
    return { moveX: frame.moveX, moveZ: frame.moveZ, primary: frame.primaryPressed, secondary: frame.secondary || frame.secondaryPressed };
  }

  public dispose(): void {
    this.setActive(false);
  }
}
