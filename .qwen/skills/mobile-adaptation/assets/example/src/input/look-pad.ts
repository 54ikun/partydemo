/**
 * 视角通道（look）：把指针位移累积成「本帧位移」，**消费型，读一次即清零**。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/input/look-pad.ts`
 *
 * 与轴的三个根本区别，写代码前必须先接受：
 *   1. 输出的是**位移量（像素量纲）**，不是归一化状态量 [-1,1]；
 *   2. 读一次即清零，**每帧只能读一次**（多个系统都要用时在帧开头读一次存成局部变量往下传）；
 *   3. 不需要排除按钮区域 —— 控件是独立的 DOM 元素，落在按钮上的触点命中的是按钮，
 *      浏览器命中测试天然不会分发到这里（对应「button > joystick > look」的仲裁语义）。
 *
 * 移动端把它挂在右半屏的滑动区元素上；PC 端可以挂在 canvas 上并指定 requireButton。
 *
 * PC 侧有**三条互斥的驱动路径**，按优先级排列，不要合并：
 *   1. **指针锁定态**（业务调过 `requestPointerLock()`）：浏览器把 `clientX/Y` **冻结**在
 *      锁定时的坐标，只有 `movementX/Y` 有效，且**不派发 pointerdown**。
 *      只读坐标差的实现会在这条路径上恒为 0 —— 「锁了之后视角完全不能转」。
 *   2. **悬停转向**（`requireButton: null`）：不按任何键，指针在元素上移动即转向（FPS 标准操作）。
 *      **不能要求先 pointerdown**，否则配了 `null` 也要先按一下才转。
 *   3. **拖拽转向**（`requireButton: 0 | 2`）：按住指定键拖动，走 pointerdown + capture。
 *
 * 移动端只有第 3 条（`pointerdown` 驱动的触点跟踪），且 `requireButton` 对 touch/pen 无约束。
 */
export interface LookPadOptions {
  /** 像素位移倍率，默认 1 */
  sensitivity?: number;
  /** 纵向反转 */
  invertY?: boolean;
  /** 起手死区（CSS 像素），位移未超过该值前不产生输出，默认 2 */
  deadZonePx?: number;
  /**
   * 允许的指针类型。移动端滑动区用 `['touch', 'pen']`（避免与 PC 调试时的鼠标冲突）；
   * PC 拖拽转向用 `['mouse']`。
   */
  pointerTypes?: readonly string[];
  /**
   * 仅当该鼠标键按下时才响应（0=左键 / 2=右键）。
   * **`null` = 不限制，此时进入「悬停转向」：不按键、指针移动即转向**（FPS 在 PC 上的标准操作）。
   * 只对鼠标生效；触摸与笔忽略此项。默认 `null`。
   * 指针锁定态下这一项仍生效（用 `event.buttons` 判断持续按下），但 FPS 一般配 `null`。
   */
  requireButton?: number | null;
}

export interface LookPad {
  /** 读取并清零本帧累计位移。每帧只能调一次，重复调用第二次起恒为 0 */
  consumeDelta(): { x: number; y: number };
  /** 外部注入位移（如「开火按钮按住拖拽也能控向」），业务侧仍只读一个 consumeDelta */
  feedDelta(dx: number, dy: number): void;
  /** 当前是否有指针正在滑动区内拖动 */
  isActive(): boolean;
  reset(): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

const DEFAULT_SENSITIVITY = 1;
const DEFAULT_DEAD_ZONE_PX = 2;

/**
 * `PointerEvent.button`（单个键，仅 down/up 有效）→ `PointerEvent.buttons`（位掩码，move 上也有效）。
 * 注意中键与右键的编号是**交叉**的：button 1=中键对应掩码 4，button 2=右键对应掩码 2。
 * move 事件的 `button` 恒为 -1，**判断「是否仍按住」只能用 `buttons`**。
 */
const BUTTON_TO_MASK: readonly number[] = [1, 4, 2, 8, 16];

export function createLookPad(element: HTMLElement, options: LookPadOptions = {}): LookPad {
  const sensitivity = options.sensitivity ?? DEFAULT_SENSITIVITY;
  const invertY = options.invertY ?? false;
  const deadZonePx = Math.max(0, options.deadZonePx ?? DEFAULT_DEAD_ZONE_PX);
  const pointerTypes = options.pointerTypes;
  const requireButton = options.requireButton ?? null;

  const previousTouchAction = element.style.touchAction;
  element.style.touchAction = 'none';

  let enabled = true;
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  /** 是否已越过起手死区 */
  let moved = false;
  let accumulatedX = 0;
  let accumulatedY = 0;
  /** 悬停转向（requireButton: null，未按键）的上一帧坐标基准。null = 尚无基准 */
  let hoverX: number | null = null;
  let hoverY: number | null = null;

  const typeAllowed = (event: PointerEvent): boolean =>
    !pointerTypes || pointerTypes.includes(event.pointerType);

  const allowed = (event: PointerEvent): boolean => {
    if (!typeAllowed(event)) return false;
    if (event.pointerType !== 'mouse') return true;
    return requireButton === null || event.button === requireButton;
  };

  /** 指针锁定态：`clientX/Y` 被浏览器冻结，必须改用 `movementX/Y` */
  const isLocked = (): boolean => document.pointerLockElement !== null;

  /** 锁定态下「要求的键是否仍按住」。move 的 `button` 恒为 -1，只能查 `buttons` 位掩码 */
  const buttonStillHeld = (event: PointerEvent): boolean => {
    if (requireButton === null) return true;
    const mask = BUTTON_TO_MASK[requireButton];
    return mask !== undefined && (event.buttons & mask) !== 0;
  };

  const onDown = (event: PointerEvent): void => {
    if (!enabled || pointerId !== null || !allowed(event)) return;
    pointerId = event.pointerId;
    // 切到拖拽路径，悬停基准作废（否则松手回到悬停态时会用上一段的旧基准）
    hoverX = null;
    hoverY = null;
    startX = event.clientX;
    startY = event.clientY;
    lastX = startX;
    lastY = startY;
    moved = false;
    // 与摇杆一致：把触点绑在滑动区元素上，后续 move 只发给它
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      /* 指针已失效时忽略；后续 move 由元素自身命中的事件兜底 */
    }
    event.preventDefault();
  };

  const onMove = (event: PointerEvent): void => {
    if (!enabled) return;

    // ── 路径 1：指针锁定态。无 pointerdown，clientX/Y 冻结，只有 movementX/Y 有效 ──
    if (isLocked()) {
      if (!typeAllowed(event) || !buttonStillHeld(event)) return;
      hoverX = null;
      hoverY = null;
      // 锁定态没有「起手」概念，死区不适用（每个事件都是独立的原始位移增量）
      push(event.movementX, event.movementY);
      return;
    }

    // ── 路径 2：悬停转向。requireButton: null 且未进入拖拽跟踪时，移动即转向 ──
    if (requireButton === null && pointerId === null && event.pointerType === 'mouse') {
      if (!typeAllowed(event)) return;
      // 首次移动只建基准不产出，避免把「指针上次离开时的位置 → 现在」当成一次巨大位移
      if (hoverX !== null && hoverY !== null) {
        push(event.clientX - hoverX, event.clientY - hoverY);
      }
      hoverX = event.clientX;
      hoverY = event.clientY;
      return;
    }

    // ── 路径 3：拖拽转向 / 移动端触点跟踪 ──
    if (event.pointerId !== pointerId) return;
    event.preventDefault();

    if (!moved) {
      // 死区内不累加、也不更新 last；越界瞬间把基准挪到当前点，丢弃死区那一小段，
      // 避免起手时镜头跳一下。deadZonePx === 0 表示不过滤，此时不能丢弃首段位移。
      if (deadZonePx > 0) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < deadZonePx) return;
        moved = true;
        lastX = event.clientX;
        lastY = event.clientY;
        return;
      }
      moved = true;
    }

    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    push(dx, dy);
  };

  const onUp = (event: PointerEvent): void => {
    if (event.pointerId === pointerId) release();
  };

  const push = (dx: number, dy: number): void => {
    accumulatedX += dx * sensitivity;
    accumulatedY += dy * sensitivity * (invertY ? -1 : 1);
  };

  const release = (): void => {
    pointerId = null;
    moved = false;
  };

  /**
   * 指针离开元素时丢掉悬停基准。否则指针移出画布、在外面走一段再移回来，
   * 会把「离开点 → 重新进入点」这段憋成一次巨大位移，镜头猛甩一下。
   */
  const onLeave = (): void => {
    hoverX = null;
    hoverY = null;
  };

  const reset = (): void => {
    release();
    onLeave();
    accumulatedX = 0;
    accumulatedY = 0;
  };

  element.addEventListener('pointerdown', onDown);
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onUp);
  element.addEventListener('lostpointercapture', onUp);
  element.addEventListener('pointerleave', onLeave);

  return {
    consumeDelta() {
      const delta = { x: accumulatedX, y: accumulatedY };
      accumulatedX = 0;
      accumulatedY = 0;
      return delta;
    },
    feedDelta(dx, dy) {
      if (enabled) push(dx, dy);
    },
    isActive() {
      return pointerId !== null;
    },
    reset,
    setEnabled(value: boolean) {
      enabled = value;
      if (!value) reset();
    },
    dispose() {
      reset();
      element.style.touchAction = previousTouchAction;
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('lostpointercapture', onUp);
      element.removeEventListener('pointerleave', onLeave);
    },
  };
}
