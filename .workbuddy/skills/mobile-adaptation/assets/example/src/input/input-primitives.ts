/**
 * 输入采集原语：键盘状态、虚拟摇杆、语义动作合成。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/input/input-primitives.ts`
 *
 * 只负责采集与边沿计算，不做语义解释；键位映射、移动端控件构建与触点仲裁在 `input-layer.ts`。
 * 本文件属于业务工程，不从 `runtime/lightgame/` 导入任何模块。
 */

export interface Keyboard {
  isDown(code: string): boolean;
  wasPressed(code: string): boolean;
  wasReleased(code: string): boolean;
  axis(negative: readonly string[], positive: readonly string[]): number;
  endFrame(): void;
  clear(): void;
  dispose(): void;
}

export interface KeyboardOptions {
  /** 失焦时清空按键，默认与 target 相同 */
  blurTarget?: EventTarget;
  /** 页面隐藏时清空按键 */
  visibilityTarget?: Document;
  /** 需要阻止浏览器默认行为的 `event.code`（如方向键滚动、空格翻页） */
  preventDefault?: readonly string[];
  /** 焦点在输入框 / 按钮上时忽略按键，默认 true */
  ignoreEditable?: boolean;
}

const EDITABLE_TAG = /^(INPUT|TEXTAREA|SELECT|BUTTON)$/;

export function createKeyboard(target: EventTarget, options: KeyboardOptions = {}): Keyboard {
  const { blurTarget = target, visibilityTarget, preventDefault = [], ignoreEditable = true } = options;
  const held = new Set<string>();
  const pressed = new Set<string>();
  const released = new Set<string>();
  const blocked = new Set(preventDefault);
  const clear = (): void => {
    for (const code of held) released.add(code);
    held.clear();
    pressed.clear();
  };
  const onDown = (event: Event): void => {
    const { code } = event as KeyboardEvent;
    const node = event.target as HTMLElement | null;
    if (ignoreEditable && (node?.isContentEditable || EDITABLE_TAG.test(node?.tagName ?? ''))) return;
    if (blocked.has(code)) event.preventDefault();
    if (!held.has(code)) pressed.add(code);
    held.add(code);
  };
  const onUp = (event: Event): void => {
    const { code } = event as KeyboardEvent;
    if (held.delete(code)) released.add(code);
  };
  const onVisibility = (): void => {
    if (visibilityTarget?.hidden) clear();
  };
  target.addEventListener('keydown', onDown);
  target.addEventListener('keyup', onUp);
  blurTarget.addEventListener('blur', clear);
  visibilityTarget?.addEventListener('visibilitychange', onVisibility);
  let disposed = false;
  return {
    isDown: code => held.has(code),
    wasPressed: code => pressed.has(code),
    wasReleased: code => released.has(code),
    axis: (negative, positive) => Number(positive.some(code => held.has(code))) - Number(negative.some(code => held.has(code))),
    endFrame() {
      pressed.clear();
      released.clear();
    },
    clear,
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      target.removeEventListener('keydown', onDown);
      target.removeEventListener('keyup', onUp);
      blurTarget.removeEventListener('blur', clear);
      visibilityTarget?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}

export interface JoystickValue {
  x: number;
  y: number;
  active: boolean;
}

export interface JoystickOptions {
  /** 满偏半径（设计像素），默认 60 */
  radius?: number;
  /** 死区比例 [0, 1)，死区内位移输出 0，默认 0.12 */
  deadZone?: number;
  /** true：按下点为原点；false：元素中心为原点。默认 true */
  floating?: boolean;
  /** 设计像素 → CSS 像素的缩放系数，每次 move 时读取 */
  scale?: () => number;
  /** 仅接受新触点后调用；坐标为 CSS client 像素，与输入原点一致 */
  onStart?: (origin: { x: number; y: number }) => void;
  onChange?: (value: JoystickValue) => void;
  /** 失焦时复位 */
  blurTarget?: EventTarget;
}

export interface Joystick {
  value(): JoystickValue;
  reset(): void;
  dispose(): void;
}

const POINTER_END_EVENTS = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;

export function createJoystick(element: HTMLElement, options: JoystickOptions = {}): Joystick {
  const { radius = 60, deadZone = 0.12, floating = true, scale = () => 1, onStart, onChange, blurTarget } = options;
  if (!(radius > 0) || !Number.isFinite(radius) || deadZone < 0 || deadZone >= 1) {
    throw new RangeError('Joystick requires radius > 0 and deadZone in [0, 1)');
  }
  let pointerId: number | null = null;
  let originX = 0;
  let originY = 0;
  let x = 0;
  let y = 0;
  let disposed = false;
  const oldTouchAction = element.style.touchAction;
  element.style.touchAction = 'none';
  const emit = (): void => onChange?.({ x, y, active: pointerId !== null });
  const move = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    event.preventDefault();
    const scaledRadius = radius * scale();
    if (!(scaledRadius > 0) || !Number.isFinite(scaledRadius)) throw new RangeError('Joystick scale must be finite and positive');
    const dx = (event.clientX - originX) / scaledRadius;
    const dy = (event.clientY - originY) / scaledRadius;
    const length = Math.hypot(dx, dy);
    const magnitude = Math.min(1, Math.max(0, (length - deadZone) / (1 - deadZone)));
    x = length ? (dx / length) * magnitude : 0;
    y = length ? (dy / length) * magnitude : 0;
    emit();
  };
  // 统一接收触点与通知底盘定位，第二根手指不能重定位。
  const down = (event: PointerEvent): void => {
    if (pointerId !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const rect = element.getBoundingClientRect();
    originX = floating ? event.clientX : rect.left + rect.width / 2;
    originY = floating ? event.clientY : rect.top + rect.height / 2;
    pointerId = event.pointerId;
    try {
      element.setPointerCapture(pointerId);
    } catch {
      // 合成事件或指针已释放时捕获会失败，不影响后续 move。
    }
    onStart?.({ x: originX, y: originY });
    move(event);
  };
  const reset = (): void => {
    const id = pointerId;
    pointerId = null;
    x = 0;
    y = 0;
    if (id !== null) {
      try {
        element.releasePointerCapture(id);
      } catch {
        // 指针可能已被浏览器释放。
      }
    }
    emit();
  };
  const end = (event: PointerEvent): void => {
    if (event.pointerId === pointerId) reset();
  };
  element.addEventListener('pointerdown', down);
  element.addEventListener('pointermove', move);
  for (const name of POINTER_END_EVENTS) element.addEventListener(name, end);
  blurTarget?.addEventListener('blur', reset);
  return {
    value: () => ({ x, y, active: pointerId !== null }),
    reset,
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        reset();
      } finally {
        element.style.touchAction = oldTouchAction;
        element.removeEventListener('pointerdown', down);
        element.removeEventListener('pointermove', move);
        for (const name of POINTER_END_EVENTS) element.removeEventListener(name, end);
        blurTarget?.removeEventListener('blur', reset);
      }
    },
  };
}

export interface ActionInputOptions {
  keyboard?: Pick<Keyboard, 'isDown'>;
  /** 动作名 → 键位 `event.code` 列表 */
  actions?: Record<string, readonly string[]>;
  /** 轴名 → 正负键位 */
  axes?: Record<string, { negative?: readonly string[]; positive?: readonly string[] }>;
  /** 动作名 → 非键盘按下源（虚拟按钮、鼠标键） */
  buttons?: Record<string, () => boolean>;
  /** 轴名 → 模拟量来源（摇杆），与键盘数字量相加后 clamp 到 [-1, 1] */
  analog?: Record<string, () => number>;
}

export interface ActionInput {
  sample(): void;
  isDown(name: string): boolean;
  wasPressed(name: string): boolean;
  wasReleased(name: string): boolean;
  axis(name: string): number;
  reset(): void;
}

export function createActionInput(options: ActionInputOptions = {}): ActionInput {
  const { keyboard, actions = {}, axes = {}, buttons = {}, analog = {} } = options;
  let previous: Record<string, boolean> = {};
  let current: Record<string, boolean> = {};
  let pressed: Record<string, boolean> = {};
  let released: Record<string, boolean> = {};
  const anyKey = (keys?: readonly string[]): boolean => (keys ?? []).some(code => keyboard?.isDown(code) ?? false);
  return {
    sample() {
      previous = current;
      current = {};
      pressed = {};
      released = {};
      for (const name of new Set([...Object.keys(actions), ...Object.keys(buttons)])) {
        current[name] = anyKey(actions[name]) || Boolean(buttons[name]?.());
        pressed[name] = current[name] && !previous[name];
        released[name] = !current[name] && Boolean(previous[name]);
      }
    },
    isDown: name => Boolean(current[name]),
    wasPressed: name => Boolean(pressed[name]),
    wasReleased: name => Boolean(released[name]),
    axis(name) {
      const keys = axes[name] ?? {};
      const digital = Number(anyKey(keys.positive)) - Number(anyKey(keys.negative));
      const value = Number(analog[name]?.() ?? 0);
      return Math.max(-1, Math.min(1, digital + (Number.isFinite(value) ? value : 0)));
    },
    reset() {
      previous = {};
      current = {};
      pressed = {};
      released = {};
    },
  };
}
