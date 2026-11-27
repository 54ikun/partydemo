/**
 * 统一输入层：把 PC 键鼠与移动端虚拟控件收敛到**同一套语义接口**。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/input/input-layer.ts`
 *
 * 三层职责，不要混：
 *   ① 语义层（本文件的对外接口）：`isDown('jump')` / `horizontal()` / `lookDelta()`。
 *      **业务只认这一层**，因此 PC 与移动端是同一条代码路径，不需要 `if (mobile)`。
 *   ② 映射层：`input-config.json` 里每个条目同时给出 `pc`（按键名）与 `mobile`（控件描述）。
 *      两者映射到同一个语义 key；缺一边等于该平台玩不了。
 *   ③ 控件层：PC 用键盘事件；移动端用 DOM 虚拟控件（摇杆 / 动作按钮 / 视角滑动区）。
 *
 * 触点仲裁：**button > joystick > look**。这里靠 DOM 命中测试天然成立 ——
 * 动作按钮是滑动区**之后**插入的兄弟节点（同 z-index 下后插入者优先命中），
 * 摇杆区与滑动区是互不重叠的左下区域与右半屏。一次 pointerdown 只可能落在其中一个元素上，
 * 且 `setPointerCapture` 之后该指针的后续事件只发给它 —— 等价于「一根手指自 down 起归属唯一控件」。
 * 由此得到两条可以直接依赖的性质：
 *   - 落在动作按钮上的触点**不会**驱动视角，无需给滑动区配排除区；
 *   - 拖摇杆时手指划过按钮**不会**误触发按钮（触点已被摇杆捕获）。
 */
import {
  createActionInput,
  createJoystick,
  createKeyboard,
} from './input-primitives';
import { applyPlatformAttr } from './input-platform';
import type { InputPlatform } from './input-platform';
import { createLookPad } from './look-pad';
import type { LookPad } from './look-pad';
import type { UiStageHandle } from '../display/ui-stage';
import inputConfig from './input-config.json';

// ─────────────────────── 配置结构（与 input-config.json 一一对应） ───────────────────────

export interface InputAxisConfig {
  pc: {
    /** 键位名见 SKILL.md「PC 键位名」 */
    horizontal: { negative: readonly string[]; positive: readonly string[] };
    vertical: { negative: readonly string[]; positive: readonly string[] };
  };
  mobile: {
    type: 'joystick';
    /** 有效拖动半径（设计像素）。**不得小于 40** */
    radius: number;
    /** 死区比例 [0,1)，默认 0.12 */
    deadZone?: number;
    /**
     * 显示死区圆环：手指**越过死区后**才出现在底盘中心，直径 = 底盘直径 × `deadZone`，
     * 所以它是死区大小的**如实反映**，不是装饰。
     * `deadZone` 配得很小时环也会很小（0.12 → 只有底盘的 12%），
     * **设计稿实测的死区环占底盘 0.22**，照这个值配既贴视觉又不会让死区太钝。
     */
    deadZoneRing?: boolean;
    /**
     * 方向分档指示：底盘外圈的扇形，随摇杆方向吸附到 4 / 8 个档位。
     *   - `'quarter'`：90° 扇形，吸附到 上下左右 4 向；
     *   - `'eighth'`：45° 扇形，吸附到 8 向。
     *
     * **只是视觉指示，不改变 `axis()` 的输出** —— 轴依旧是连续值。
     * 玩法真要走 4 / 8 向离散移动，在业务侧自己对轴做吸附，不要依赖这里。
     */
    directionHint?: 'quarter' | 'eighth';
  };
}

export interface InputActionConfig {
  /**
   * PC 触发源。两类 token，可混写：
   *   - 键盘：逐字的 `KeyboardEvent.code`（`KeyJ` / `Space` / `ArrowUp`）；
   *   - 鼠标键：`Mouse0`（左）/ `Mouse1`（中）/ `Mouse2`（右）。
   * 鼠标键**不是** `event.code`，由本文件转成 `createActionInput({ buttons })` 回调，
   * 与键盘是 OR 关系、边沿检测同一条路径。写错的键名会打 warn（见 `warnSuspectKeyNames`）。
   */
  pc: readonly string[];
  /**
   * 触发语义，默认 `'hold'`。
   *   - `'hold'`：`isDown()` 跟随物理按下（开火、加速、格挡）；
   *   - `'toggle'`：**按一次翻转一次**，`isDown()` 返回锁存态（瞄准镜、自动奔跑、静步）。
   *     此时 `wasPressed()` / `wasReleased()` 报的是**锁存开 / 关**的那一帧，
   *     不是手指按下 / 抬起 —— 业务不需要自己存 boolean 做翻转。
   *
   * **写在 action 级而不是 `mobile` 里**：PC 与移动端必须同为 toggle，
   * 否则 `isDown()` 在一个平台是瞬时、另一个平台是锁存，业务被迫分平台写两套。
   */
  mode?: 'hold' | 'toggle';
  mobile: {
    type: 'button';
    /** 按钮文字（图标走 CSS background，见 touch-controls.css） */
    label: string;
    /** 中心 X。**负数从右边缘算起** */
    x: number;
    /** 中心 Y。**负数从下边缘算起** */
    y: number;
    /** 触控半径（设计像素）。**不得小于 40** */
    radius: number;
    /**
     * 建出来就先隐藏。**上下文交互按钮**（靠近才出现的「开门 / 拾取 / 对话」）写 `true`，
     * 之后由业务用 `setActionButtonVisible(action, true)` 放出来。
     * 不写的话开局会先闪一下按钮，再被业务第一帧的 `setActionButtonVisible(false)` 收掉。
     */
    hidden?: boolean;
    /**
     * 按住本按钮拖动时，把指针位移并入 look 通道 ——
     * 需求形态是「开火按钮按下即持续开火，拖拽可控制方向」。不写则拖动不影响视角。
     *
     * 前提是同名 look 通道已在 `looks` 里声明；缺失会打 warn 并忽略。
     */
    drag?: {
      /** 注入哪个 look 通道，默认 `'look'` */
      look?: string;
      /**
       * **相对该 look 通道 `mobile.sensitivity` 的倍率**，默认 1。
       * 位移先乘这里、再进 LookPad 乘通道灵敏度，所以两条路的 `invertY` 天然一致。
       * 按钮拖拽通常要比滑动区更钝（拇指还要兼顾按住），建议 0.5~0.8。
       */
      sensitivity?: number;
      /**
       * 起手死区（CSS 像素），默认 0。
       * 按钮本身已是明确的按下意图，一般不需要再过滤；只有按钮很小、按下时容易带位移才调大。
       */
      deadZonePx?: number;
    };
  };
}

export interface InputLookConfig {
  /**
   * PC：鼠标位移。`requireButton=2` 按住右键拖动转向（**字段缺省时的默认值**）；
   * `0`=左键；**显式写 `null` = 不限制**，移动鼠标即转向（FPS 标准操作）。
   * `null` 与「不写」语义不同，读取一律走 `pcLookRequireButton()`，不要用 `??`。
   */
  pc: { requireButton?: number | null; sensitivity?: number; invertY?: boolean };
  /** 移动端：滑动区几何由 CSS 决定（默认右半屏），不在配置里写坐标 */
  mobile: { sensitivity?: number; invertY?: boolean; deadZonePx?: number };
}

export interface InputConfigFile {
  axes: Record<string, InputAxisConfig>;
  actions: Record<string, InputActionConfig>;
  /** 视角通道：**只在玩家需要主动控制镜头（FPS/TPS）时声明**，其它品类整段不写 */
  looks?: Record<string, InputLookConfig>;
}

// ─────────────────────── 对外接口 ───────────────────────

/** 轴上两根键的极性统一为「右正 X、下正 Y」，与键盘一致；世界方向转换在消费侧统一做 */
export interface GameInput {
  readonly platform: InputPlatform;
  /** 每帧一次，**必须在所有消费者之前**调用 */
  sample(): void;
  /**
   * 直接读键盘边沿时需要，在所有消费者之后调用。
   * 只用本接口的 `wasPressed/wasReleased` 时，可在 `sample()` 之后立即调用。
   */
  endFrame(): void;
  /** `mode: 'toggle'` 的动作返回**锁存态**（按一次开、再按一次关），不是物理按下 */
  isDown(action: string): boolean;
  /** toggle 型动作报的是**锁存打开**的那一帧，不是手指按下 */
  wasPressed(action: string): boolean;
  /** toggle 型动作报的是**锁存关闭**的那一帧，不是手指抬起 */
  wasReleased(action: string): boolean;
  /**
   * 手动设置 `mode: 'toggle'` 动作的锁存态：死亡 / 换弹 / 切武器时强制退出瞄准。
   * 在 `sample()` 之后调用 —— 本帧的 `wasPressed` / `wasReleased` 会反映这次变化，
   * 下一次 `sample()` 清掉。对 `'hold'` 型动作调用会打 warn 并忽略。
   */
  setToggle(action: string, on: boolean): void;
  /** 语义轴（`move` / …）：右正 X、下正的 [-1,1] */
  horizontal(axis?: string): number;
  vertical(axis?: string): number;
  /** 消费型：读一次即清零，**每帧只能读一次** */
  lookDelta(look?: string): { x: number; y: number };
  isLookActive(look?: string): boolean;
  /** 把外部位移并入 look 通道（如「开火按钮按住拖拽也能控向」） */
  feedLookDelta(dx: number, dy: number, look?: string): void;
  /**
   * 显隐**单个**移动端虚拟按钮 —— 上下文交互按钮（靠近宝箱才出现的「开门 / 拾取」）用这个。
   * 可以每帧无脑调用，值没变时不做任何事。
   *
   * **只管移动端 UI，不屏蔽 PC 键位。** PC 上没有虚拟控件，这里是 no-op；
   * 业务照常自己判上下文 —— `if (target && input.wasPressed('interact'))` ——
   * 这一条判断两端共用，不构成平台分支。
   *
   * **不要自己去改 `.touch-btn` 的 DOM**：隐藏时必须同时清掉按钮上残留的触点，
   * 否则 `display: none` 不保证释放指针捕获（元素仍在文档里），`pointerup` 可能永远收不到，
   * `isDown()` 会永久为真（表现为「按钮消失了却一直在开火」）。
   *
   * 对 `mode: 'toggle'` 的按钮**不清锁存**：`latched` 是两端共享的语义状态，
   * 单端的 UI 可见性不该改它。需要退出锁存时显式调 `setToggle(action, false)`。
   */
  setActionButtonVisible(action: string, visible: boolean): void;
  /**
   * 改移动端按钮文案：同一个 `interact` 按钮在门前显示「开门」、在 NPC 前显示「对话」。
   * PC 上是 no-op —— PC 的操作提示（「按 E 开门」）属于业务 HUD，不在输入层。
   */
  setActionLabel(action: string, label: string): void;
  /** 模态面板打开 / 暂停时隐藏并复位**全部**虚拟控件，避免触点残留与按键卡住 */
  setControlsVisible(visible: boolean): void;
  dispose(): void;
}

export interface InputLayerOptions {
  /** 游戏容器（模板 `#game`）；`data-platform` 写在它上面 */
  container: HTMLElement;
  /**
   * 分辨率适配 skill 的 UI stage 句柄（`src/display/ui-stage.ts`）。
   * 虚拟控件按设计像素摆放，尺寸换算取这里的 `scale`（= 短边锁定模型解出的
   * viewport 短边 / 1080），**不要按固定设计尺寸另算 contain 缩放** ——
   * 长边伸缩下会与 stage 实际缩放不一致。
   */
  ui: UiStageHandle;
  /** PC 鼠标视角的监听目标（canvas）；键盘监听目标是 window —— canvas 默认不可聚焦，收不到 keydown */
  canvas: HTMLCanvasElement;
  config?: InputConfigFile;
}

const DEFAULT_AXIS = 'move';
const DEFAULT_LOOK = 'look';

export function createInputLayer(options: InputLayerOptions): GameInput {
  const { container, ui, canvas } = options;
  const config = options.config ?? (inputConfig as unknown as InputConfigFile);
  const platform = applyPlatformAttr(container);

  // ── ② 映射层 ──
  const pcActions: Record<string, readonly string[]> = {};
  const pcAxes: Record<string, { negative?: readonly string[]; positive?: readonly string[] }> = {};
  const analog: Record<string, () => number> = {};
  /** 动作 → 「当前是否按下」。PC 鼠标键与移动端虚拟按钮都汇到这里，两个平台互斥不会打架 */
  const buttons: Record<string, () => boolean> = {};
  const heldPointers = new Map<string, Set<number>>();
  /** 动作 → 需要的鼠标键（`event.button` 值）。空数组表示该动作只用键盘 */
  const pcMouse = new Map<string, number[]>();
  /**
   * `mode: 'toggle'` 动作的**锁存态**。键的存在与否就是「这个动作是不是 toggle 型」的判据，
   * 所以 `latched.has(name)` 与 `latched.get(name)` 分别承担类型判定与取值，不要再存一份 Set。
   */
  const latched = new Map<string, boolean>();
  /** 本帧锁存的翻转方向（`true` = 刚打开）。用来合成 toggle 的 wasPressed / wasReleased */
  const latchEdge = new Map<string, boolean>();
  /** 动作 → 同步移动端按钮的锁存视觉。PC 无虚拟控件时为空 */
  const latchVisuals = new Map<string, (on: boolean) => void>();
  /** 按钮拖拽状态的复位钩子（隐藏控件 / dispose 时调用） */
  const dragResets: Array<() => void> = [];
  /** 动作 → 移动端按钮句柄。**PC 上为空**，所以两个 setter 在 PC 上天然是 no-op */
  const mobileButtons = new Map<string, MobileButtonHandle>();
  /** 已经报过的未知动作名。两个 setter 通常每帧调用，不去重会刷屏 */
  const warnedUnknownActions = new Set<string>();

  /** 动作名写错时两个 setter 会静默失效（PC 上本来就是 no-op，更难发现），这里报一次 */
  const isUnknownAction = (api: string, action: string): boolean => {
    if (config.actions?.[action]) return false;
    if (!warnedUnknownActions.has(action)) {
      warnedUnknownActions.add(action);
      console.warn(`[input] ${api}("${action}")：该动作不在 input-config.json 的 actions 里`);
    }
    return true;
  };

  for (const [name, action] of Object.entries(config.actions ?? {})) {
    // 鼠标键不能交给 keyboard（它只认 KeyboardEvent.code），必须在这里分流
    const split = splitPcBinding(action.pc);
    pcActions[name] = split.codes;
    if (split.mouseButtons.length > 0) pcMouse.set(name, split.mouseButtons);
    if (action.mode === 'toggle') latched.set(name, false);
  }

  for (const [name, axis] of Object.entries(config.axes ?? {})) {
    // createActionInput 的轴 key 是「一个轴一个条目」，与本配置的 h/v 双键结构对齐
    pcAxes[`${name}.h`] = axis.pc.horizontal;
    pcAxes[`${name}.v`] = axis.pc.vertical;
  }

  // 键名写错不会有任何运行时报错（isDown 恒 false），这里把它变成显式 warn。
  // **两个平台都校验**：移动端预览时也能发现 PC 配置的拼写错误。
  warnSuspectKeyNames(config);

  // ── ③ PC：键盘 + 鼠标视角 ──
  // 只在 PC 装配键盘；移动端不装，避免两套输入同时改同一份状态
  // （触屏笔记本按 (pointer: coarse) 判为 pc，用键鼠，符合「主要指针是鼠标」的直觉）。
  const keyboard =
    platform === 'pc'
      ? createKeyboard(window, {
          blurTarget: window,
          visibilityTarget: document,
          // 阻止方向键 / 空格滚动页面，否则浏览器会吃掉按键
          preventDefault: collectPreventDefault(config),
        })
      : null;

  /**
   * PC 鼠标键。**右键一旦参与输入就必须吃掉 contextmenu**，否则按下右键先弹出系统菜单
   * （`looks.*.pc.requireButton` 默认就是右键，所以有 look 通道时基本一定要吃）。
   */
  const needsRightButton =
    [...pcMouse.values()].some((list) => list.includes(2)) ||
    Object.values(config.looks ?? {}).some((look) => pcLookRequireButton(look) === 2);
  const mouse =
    platform === 'pc' && (pcMouse.size > 0 || needsRightButton)
      ? createMouseButtons(canvas, { suppressContextMenu: needsRightButton })
      : null;
  if (mouse) {
    for (const [action, list] of pcMouse) {
      buttons[action] = () => list.some((button) => mouse.isDown(button));
    }
  }

  const lookPads = new Map<string, LookPad>();
  if (platform === 'pc') {
    for (const [name, look] of Object.entries(config.looks ?? {})) {
      lookPads.set(
        name,
        createLookPad(canvas, {
          pointerTypes: ['mouse'],
          requireButton: pcLookRequireButton(look),
          sensitivity: look.pc?.sensitivity,
          invertY: look.pc?.invertY,
        }),
      );
    }
  }

  // ── ③ 移动端：虚拟控件 ──
  // 控件建在 UI stage 的 hud 层里：坐标即设计像素，缩放由 stage 的 transform 承担，
  // 因此「半径 72 设计像素」在任何设备上的物理大小都一致。
  let controls: HTMLElement | null = null;

  if (platform === 'mobile') {
    const root = document.createElement('div');
    root.id = 'touch-controls';

    // 视角滑动区先插入（先插入 = 命中优先级低）
    for (const [name, look] of Object.entries(config.looks ?? {})) {
      const zone = document.createElement('div');
      zone.className = 'touch-look-zone';
      zone.dataset.look = name;
      root.appendChild(zone);
      lookPads.set(
        name,
        createLookPad(zone, {
          /**
           * **必须带上 `'mouse'`**：桌面浏览器用 `?launchPlatform=mobile` 验收时，
           * 指针类型仍然是 mouse。只写 `['touch', 'pen']` 会让滑动区在验收环境里完全不响应 ——
           * 而同一形态下摇杆（`createJoystick` 认鼠标左键）和动作按钮（不筛 pointerType）都能用，
           * 于是表现为「摇杆能推、按钮能按，唯独视角拖不动」，很容易被误判成 look 区没实现。
           * 真机不会产生 mouse 事件，这一项对真机无影响。
           *
           * `requireButton: 0` 让鼠标只认左键，与 `createJoystick` 的门槛逐字一致；
           * touch / pen 不受它约束（见 look-pad.ts 的 `allowed()`：非 mouse 直接放行）。
           */
          pointerTypes: ['touch', 'pen', 'mouse'],
          requireButton: 0,
          sensitivity: look.mobile?.sensitivity,
          invertY: look.mobile?.invertY,
          deadZonePx: look.mobile?.deadZonePx,
        }),
      );
    }

    // 摇杆区（CSS 定为左侧 50% 宽、下方 65% 高）。范式实现为**浮动摇杆**（手指落点即圆心）：
    // 移动端推荐形态，不需要玩家去找固定摇杆的位置。
    for (const [name, axis] of Object.entries(config.axes ?? {})) {
      if (axis.mobile?.type !== 'joystick') {
        console.warn(`[input] 轴 ${name} 的 mobile.type 不是 'joystick'，已跳过`);
        continue;
      }
      const zone = document.createElement('div');
      zone.className = 'touch-stick-zone';
      zone.dataset.axis = name;
      const base = document.createElement('div');
      base.className = 'touch-stick__base';
      const thumb = document.createElement('div');
      thumb.className = 'touch-stick__thumb';

      const radius = axis.mobile.radius;
      const deadZone = axis.mobile.deadZone ?? 0.12;

      /**
       * 方向扇与死区环都插在 thumb **之前** —— 它们是底盘上的装饰层，
       * 必须压在摇杆头下面。两者都 `pointer-events: none`（见 CSS），不参与命中。
       */
      const directionHint = axis.mobile.directionHint;
      const dirSector = directionHint ? document.createElement('div') : null;
      if (dirSector) {
        dirSector.className = `touch-stick__dir is-${directionHint}`;
        // 切图比底盘大一圈（359 : 311），尖角要探出底盘边缘才是设计稿的样子
        const size = radius * 2 * (359 / 311);
        dirSector.style.width = `${size}px`;
        dirSector.style.height = `${size}px`;
        base.appendChild(dirSector);
      }

      const deadZoneRing = axis.mobile.deadZoneRing ? document.createElement('div') : null;
      if (deadZoneRing) {
        deadZoneRing.className = 'touch-stick__deadzone';
        // 如实反映死区：直径 = 底盘直径 × deadZone
        const size = radius * 2 * deadZone;
        deadZoneRing.style.width = `${size}px`;
        deadZoneRing.style.height = `${size}px`;
        base.appendChild(deadZoneRing);
      }

      base.appendChild(thumb);
      zone.appendChild(base);
      root.appendChild(zone);

      // 尺寸在配置里（设计像素），这里落到内联样式；CSS 只管居中与配色
      base.style.width = `${radius * 2}px`;
      base.style.height = `${radius * 2}px`;
      /**
       * 摇杆头与底盘的比例取自**设计稿实测**（110 : 303），不是切图原尺寸之比（139 : 311）——
       * 切图导出时留了余量，设计稿里是缩到 ~79% 使用的。
       * 按切图比例（0.447）做出来摇杆头明显偏大，还会把方向扇的根部整个盖住。
       */
      const thumbSize = radius * 2 * (110 / 303);
      thumb.style.width = `${thumbSize}px`;
      thumb.style.height = `${thumbSize}px`;
      const sectorStep = directionHint === 'eighth' ? 45 : 90;
      const joystick = createJoystick(zone, {
        radius,
        deadZone,
        floating: true,
        onStart: (origin) => {
          // base 相对 zone 定位；不能用 stage 原点，否则区域下移会产生偏移。
          const rect = zone.getBoundingClientRect();
          base.style.left = `${(origin.x - rect.left) / ui.scale}px`;
          base.style.top = `${(origin.y - rect.top) / ui.scale}px`;
        },
        // radius 按设计像素给，这里换算成实际 CSS 像素
        scale: () => ui.scale,
        blurTarget: window,
        onChange: (value) => {
          /**
           * 居中位移与摇杆位移写进同一个 transform，避免两处争抢（CSS 里不再写 thumb 的 transform）。
           * 位移系数 0.71 取自设计稿实测（推满时摇杆头中心到底盘中心 107，底盘半径 151.5）——
           * 加上摇杆头自身半径后最外缘约 1.07 × 底盘半径，**略微探出底盘边缘**，和设计稿一致。
           */
          thumb.style.transform =
            `translate(calc(-50% + ${value.x * radius * 0.71}px), calc(-50% + ${value.y * radius * 0.71}px))`;
          base.classList.toggle('is-active', value.active);

          /**
           * **「已越过死区」不等于 `value.active`。** `active` 只说明有触点在按着，
           * 而 `createJoystick` 把死区内的位移 clamp 成 0（`magnitude = (len - deadZone) / (1 - deadZone)`），
           * 所以「手指按下但还没出死区」这一态是 `active === true && x === y === 0`。
           * 设计稿正是靠这一态区分「未激活」与「已出死区」两张图。
           */
          const engaged = value.x !== 0 || value.y !== 0;
          deadZoneRing?.classList.toggle('is-visible', engaged);
          if (dirSector) {
            dirSector.classList.toggle('is-active', engaged);
            if (engaged) {
              /**
               * 切图默认指向右（0°），CSS `rotate` 与屏幕坐标同为顺时针，
               * 而摇杆的 y 也是**下为正** —— 所以 `atan2(y, x)` 可以直接用，**不要取负**。
               * 吸附到档位中心：90° 档 → 0/90/180/270，45° 档 → 45 的倍数。
               */
              const deg =
                Math.round((Math.atan2(value.y, value.x) * 180) / Math.PI / sectorStep) * sectorStep;
              dirSector.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`;
            }
          }
        },
      });


      analog[`${name}.h`] = () => joystick.value().x;
      // 摇杆「下正 Y」与键盘 vertical（负向=W/上）极性一致，**不要在移动端单独取反**
      analog[`${name}.v`] = () => joystick.value().y;
    }

    // 动作按钮最后插入：同 z-index 下后插入者优先命中 → **button > look** 成立
    for (const [action, definition] of Object.entries(config.actions ?? {})) {
      const mobile = definition.mobile;
      if (mobile?.type !== 'button') {
        console.warn(`[input] 动作 ${action} 的 mobile.type 不是 'button'，已跳过`);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'touch-btn';
      button.dataset.action = action;
      button.textContent = mobile.label;
      // 负值从右 / 下边缘算起：用 right / bottom 表达，转屏与改比例后**不需要重算**
      applyEdgeAnchors(button, mobile);
      root.appendChild(button);

      const pointers = new Set<number>();
      heldPointers.set(action, pointers);
      const sync = (): void => {
        button.classList.toggle('is-pressed', pointers.size > 0);
      };

      if (latched.has(action)) {
        // toggle 按钮的「亮」= 锁存开启，与手指是否还按着无关，所以是独立的 class。
        // `.is-latched` 在 CSS 里必须排在 `.is-pressed` 之后才能赢样式（同特异度后来者胜）。
        button.classList.add('is-toggle');
        latchVisuals.set(action, (on) => button.classList.toggle('is-latched', on));
      }

      // 「按住持续开火 + 拖拽控向」：拖拽量并入 look 通道，业务侧仍只读一个 lookDelta()
      const drag = mobile.drag
        ? createButtonDrag(button, action, mobile.drag, () =>
            lookPads.get(mobile.drag?.look ?? DEFAULT_LOOK),
          )
        : null;
      if (drag) dragResets.push(drag.reset);

      button.addEventListener('pointerdown', (event) => {
        // 捕获失败（指针已失效）不致命：后续 move 由元素自身命中的事件兜底
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
        pointers.add(event.pointerId);
        // 捕获之后手指拖出按钮外仍归属本按钮：这既让「按住不放继续开火」成立，
        // 也让 pointermove 继续发给按钮，拖拽控向才有事件可用
        drag?.begin(event);
        sync();
        event.preventDefault();
      });
      const release = (event: PointerEvent): void => {
        drag?.end(event);
        if (!pointers.delete(event.pointerId)) return;
        sync();
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);

      buttons[action] = () => pointers.size > 0;

      // 上下文交互按钮：建好即隐藏，等业务判定「够得着」时再放出来
      if (mobile.hidden) button.classList.add('is-hidden');
      mobileButtons.set(action, {
        setVisible(visible) {
          // toggle 的第二个参数是「是否加上」，返回值是加完之后 token 在不在 —— 即「现在是否隐藏」
          const nowHidden = button.classList.toggle('is-hidden', !visible);
          if (!nowHidden) return;
          // 隐藏瞬间必须自己清触点：`display: none` 的元素**仍在文档里**，
          // 规范不保证释放指针捕获，`pointerup` / `lostpointercapture` 可能永远收不到，
          // `pointers` 会残留 → `isDown()` 永久为真。
          pointers.clear();
          sync();
          drag?.reset();
        },
        setLabel(label) {
          button.textContent = label;
        },
      });
    }

    ui.layer('hud').appendChild(root);
    controls = root;
  }

  // ── ① 语义层：按键与控件的边沿统一由 createActionInput 维护 ──
  const actionInput = createActionInput({
    keyboard: keyboard ?? undefined,
    actions: pcActions,
    axes: pcAxes,
    buttons,
    analog,
  });

  return {
    platform,
    sample() {
      actionInput.sample();
      // toggle：用**物理按下沿**翻转锁存。合成的边沿只在本帧有效，下一次 sample 清掉。
      // 注意只改既有 key 的值，不新增 key，因此边遍历边 set 是安全的。
      latchEdge.clear();
      for (const [action, on] of latched) {
        if (!actionInput.wasPressed(action)) continue;
        const next = !on;
        latched.set(action, next);
        latchEdge.set(action, next);
        latchVisuals.get(action)?.(next);
      }
    },
    endFrame() {
      keyboard?.endFrame();
    },
    // toggle 型返回锁存态：`latched.get()` 为 false 时 `??` 不会退化到物理状态（只有 undefined 才会）
    isDown: (action) => latched.get(action) ?? actionInput.isDown(action),
    wasPressed: (action) =>
      latched.has(action) ? latchEdge.get(action) === true : actionInput.wasPressed(action),
    wasReleased: (action) =>
      latched.has(action) ? latchEdge.get(action) === false : actionInput.wasReleased(action),
    setToggle(action, on) {
      if (!latched.has(action)) {
        console.warn(`[input] 动作 ${action} 不是 mode: 'toggle'，setToggle 无效`);
        return;
      }
      if (latched.get(action) === on) return;
      latched.set(action, on);
      latchEdge.set(action, on);
      latchVisuals.get(action)?.(on);
    },
    horizontal: (axis = DEFAULT_AXIS) => actionInput.axis(`${axis}.h`),
    vertical: (axis = DEFAULT_AXIS) => actionInput.axis(`${axis}.v`),
    lookDelta: (look = DEFAULT_LOOK) => lookPads.get(look)?.consumeDelta() ?? { x: 0, y: 0 },
    isLookActive: (look = DEFAULT_LOOK) => lookPads.get(look)?.isActive() ?? false,
    feedLookDelta: (dx, dy, look = DEFAULT_LOOK) => lookPads.get(look)?.feedDelta(dx, dy),
    setActionButtonVisible(action, visible) {
      if (isUnknownAction('setActionButtonVisible', action)) return;
      mobileButtons.get(action)?.setVisible(visible);
    },
    setActionLabel(action, label) {
      if (isUnknownAction('setActionLabel', action)) return;
      mobileButtons.get(action)?.setLabel(label);
    },
    setControlsVisible(visible) {
      if (controls) {
        controls.style.display = visible ? '' : 'none';
        if (!visible) {
          // 关闭时复位：否则手指抬起前切走会留下「一直在按」的残留状态
          for (const pad of lookPads.values()) pad.reset();
          for (const reset of dragResets) reset();
          for (const pointers of heldPointers.values()) pointers.clear();
          for (const button of controls.querySelectorAll<HTMLElement>('.touch-btn')) {
            // 只清按下态：`is-hidden` 是单个按钮的**上下文可用性**，由业务用
            // `setActionButtonVisible` 维护，恢复控件时不能把它一起抹掉
            // （否则关掉暂停面板，所有上下文按钮会一起冒出来）
            button.classList.remove('is-pressed');
          }
        }
      }
      // PC 上没有虚拟控件，但同样要清掉按键与鼠标键状态：
      // 模态面板打开时不应该角色还在走，也不应该「一直在开火」
      if (!visible) {
        keyboard?.clear();
        mouse?.clear();
      }
    },
    dispose() {
      for (const reset of dragResets) reset();
      dragResets.length = 0;
      latched.clear();
      latchEdge.clear();
      latchVisuals.clear();
      mobileButtons.clear();
      warnedUnknownActions.clear();
      for (const pad of lookPads.values()) pad.dispose();
      lookPads.clear();
      keyboard?.dispose();
      mouse?.dispose();
      actionInput.reset();
      controls?.remove();
      controls = null;
    },
  };
}

// ─────────────────────── 内部工具 ───────────────────────

/** 单个移动端按钮的运行时句柄。只有移动端会建，PC 上这张表是空的 */
interface MobileButtonHandle {
  setVisible(visible: boolean): void;
  setLabel(label: string): void;
}

/**
 * PC look 通道的鼠标键门槛。**不要改成 `?? 2`** —— `??` 对 `null` 也生效，
 * 会把配置里显式写的 `"requireButton": null`（语义：不限制，移动鼠标即转向，
 * FPS/TPS 在 PC 上的标准操作）强制成右键，表现为「视角必须按住右键才能转」。
 * 只有「字段缺省」(`undefined`) 才落到默认的右键。
 * 这个函数是该语义的唯一出口，`needsRightButton` 的 contextmenu 判断也必须走它，
 * 否则配 `null` 时会误判成「用了右键」而多抑制一次右键菜单。
 */
function pcLookRequireButton(look: InputLookConfig): number | null {
  const required = look.pc?.requireButton;
  return required === undefined ? 2 : required;
}

/** 鼠标键 token：`Mouse0` = 左键、`Mouse1` = 中键、`Mouse2` = 右键（对应 `event.button`） */
const MOUSE_TOKEN = /^Mouse([0-4])$/;

/** 把 `pc` 数组拆成键盘 code 与鼠标键两组。鼠标键不能进 keyboard，它只认 `event.code` */
function splitPcBinding(names: readonly string[]): { codes: string[]; mouseButtons: number[] } {
  const codes: string[] = [];
  const mouseButtons: number[] = [];
  for (const name of names) {
    const matched = MOUSE_TOKEN.exec(name);
    if (matched) mouseButtons.push(Number(matched[1]));
    else codes.push(name);
  }
  return { codes, mouseButtons };
}

export interface MouseButtons {
  isDown(button: number): boolean;
  clear(): void;
  dispose(): void;
}

/**
 * PC 鼠标键状态。只产出**状态量**，边沿（`wasPressed` / `wasReleased`）仍由
 * `createActionInput` 统一算 —— 与键盘、移动端虚拟按钮走同一条路径，业务不需要区分来源。
 *
 * 两个必须这么写的点：
 *   1. **抬起监听挂在 window 上**：鼠标按住后移出 canvas 再松开，canvas 收不到 `pointerup`，
 *      状态会永久卡在「按下」（表现为松手后还在持续开火）。
 *   2. **失焦 / 切标签页一律清空**：期间的抬起事件收不到，回来时状态不可信。
 */
function createMouseButtons(
  canvas: HTMLElement,
  options: { suppressContextMenu: boolean },
): MouseButtons {
  const held = new Set<number>();

  const onDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    held.add(event.button);
  };
  const onUp = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    held.delete(event.button);
  };
  const clear = (): void => held.clear();
  const onContextMenu = (event: MouseEvent): void => event.preventDefault();

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  if (options.suppressContextMenu) canvas.addEventListener('contextmenu', onContextMenu);

  return {
    isDown: (button) => held.has(button),
    clear,
    dispose() {
      clear();
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
      canvas.removeEventListener('contextmenu', onContextMenu);
    },
  };
}

/** 旧键名 / 常见笔误 → 正确写法。**只用于 warn 文案，不参与实际匹配** */
const KEY_NAME_HINTS: Record<string, string> = {
  UP: 'ArrowUp',
  DOWN: 'ArrowDown',
  LEFT: 'ArrowLeft',
  RIGHT: 'ArrowRight',
  SPACE: 'Space',
  ENTER: 'Enter',
  SHIFT: 'ShiftLeft',
  CTRL: 'ControlLeft',
  ALT: 'AltLeft',
  TAB: 'Tab',
  ESC: 'Escape',
  MOUSE_LEFT: 'Mouse0',
  MOUSE_MIDDLE: 'Mouse1',
  MOUSE_RIGHT: 'Mouse2',
};

/** 能明确判定写错的给出建议；形态合法但不认识的名字放过（无法穷举所有 code） */
function keyNameHint(name: string): string | null {
  if (MOUSE_TOKEN.test(name)) return null;
  if (KEY_NAME_HINTS[name]) return KEY_NAME_HINTS[name];
  if (/^[A-Za-z]$/.test(name)) return `Key${name.toUpperCase()}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  if (name !== name.trim()) return `"${name.trim()}"（去掉首尾空格）`;
  if (/^[a-z]/.test(name)) return name.charAt(0).toUpperCase() + name.slice(1);
  return null;
}

/**
 * 键名写错不会有任何运行时报错 —— `keyboard.isDown()` 逐字比较，不匹配就恒为 `false`，
 * 表现是「这个键完全没反应」。这里把静默失效变成一条 warn。
 */
function warnSuspectKeyNames(config: InputConfigFile): void {
  const names = new Set<string>();
  for (const axis of Object.values(config.axes ?? {})) {
    for (const group of [axis.pc.horizontal, axis.pc.vertical]) {
      group.negative.forEach((name) => names.add(name));
      group.positive.forEach((name) => names.add(name));
    }
  }
  for (const action of Object.values(config.actions ?? {})) {
    action.pc.forEach((name) => names.add(name));
  }
  for (const name of names) {
    const hint = keyNameHint(name);
    if (hint) {
      console.warn(
        `[input] 键名 "${name}" 不是 KeyboardEvent.code，永远不会触发；应写成 ${hint}`,
      );
    }
  }
}

/**
 * 收集需要 preventDefault 的键，避免方向键滚动页面 / 空格滚动。
 *
 * **逐字使用配置里的名字，不做任何别名或大小写转换。** 这里转换过一次就会出现
 * 「preventDefault 生效、`isDown` 永假」的静默失效 —— `keyboard.isDown()` 用的是配置原值。
 * 写错的名字在 `warnSuspectKeyNames` 里报出来，不在这里悄悄纠正。
 */
function collectPreventDefault(config: InputConfigFile): string[] {
  const codes = new Set<string>();
  const add = (name: string): void => {
    // 鼠标键不走 keyboard，别塞进它的 preventDefault 名单
    if (!MOUSE_TOKEN.test(name)) codes.add(name);
  };
  for (const axis of Object.values(config.axes ?? {})) {
    axis.pc.horizontal.negative.forEach(add);
    axis.pc.horizontal.positive.forEach(add);
    axis.pc.vertical.negative.forEach(add);
    axis.pc.vertical.positive.forEach(add);
  }
  for (const action of Object.values(config.actions ?? {})) action.pc.forEach(add);
  for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']) codes.add(code);
  return [...codes];
}

interface ButtonDrag {
  /** pointerdown 时登记拖拽起点 */
  begin(event: PointerEvent): void;
  /** pointerup / cancel / lostcapture 时结束 */
  end(event: PointerEvent): void;
  reset(): void;
}

/**
 * 动作按钮的「按住拖拽 → 并入 look 通道」。
 *
 * 为什么能直接监听按钮自己的 `pointermove`：按钮在 pointerdown 时做了
 * `setPointerCapture`，该指针的后续事件**只**发给按钮，手指拖出按钮外仍然收得到。
 * 这同时保证了按住拖出去 `isDown` 不掉（需求里的「按下即持续开火」）。
 *
 * 三条不能省的性质：
 *   1. **只跟随第一根手指。** 同一按钮上的第二根手指不参与转向，否则两指微抖会互相叠加。
 *   2. **滑动区已有活跃指针时让位。** 玩家已经有专职转向手指时，按钮的抖动只会给镜头加噪。
 *      让位期间**仍然更新 last**，否则恢复瞬间会把攒下的位移一次性灌进去（镜头猛甩）。
 *   3. **传原始 CSS 像素位移，不按 `ui.scale` 换算。** LookPad 的量纲就是 CSS 像素
 *      （滑动区也是直接用 `clientX` 差值），换算会让两条路的速度不一致。
 */
function createButtonDrag(
  button: HTMLElement,
  action: string,
  config: NonNullable<InputActionConfig['mobile']['drag']>,
  getPad: () => LookPad | undefined,
): ButtonDrag {
  const factor = config.sensitivity ?? 1;
  const deadZonePx = Math.max(0, config.deadZonePx ?? 0);
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  /** 是否已越过起手死区 */
  let crossed = false;
  let warnedMissingLook = false;

  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    event.preventDefault();

    if (!crossed) {
      // 与 LookPad 一致：越界瞬间把基准挪到当前点，丢弃死区那一小段，避免起手时镜头跳一下
      if (Math.hypot(event.clientX - startX, event.clientY - startY) < deadZonePx) return;
      crossed = true;
      lastX = event.clientX;
      lastY = event.clientY;
      return;
    }

    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;

    const pad = getPad();
    if (!pad) {
      if (!warnedMissingLook) {
        warnedMissingLook = true;
        console.warn(
          `[input] 动作 ${action} 配了 mobile.drag 但 look 通道 ` +
            `"${config.look ?? 'look'}" 不存在（looks 里没声明），拖拽已忽略`,
        );
      }
      return;
    }
    // 让位判断放在更新 last 之后 —— 顺序反了会攒出一次猛甩
    if (pad.isActive()) return;
    pad.feedDelta(dx * factor, dy * factor);
  };

  button.addEventListener('pointermove', onMove);

  return {
    begin(event) {
      if (pointerId !== null) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      lastX = startX;
      lastY = startY;
      // 死区为 0 时不能走「丢弃首段」分支，否则第一次 move 的位移会被吞掉
      crossed = deadZonePx === 0;
    },
    end(event) {
      if (event.pointerId === pointerId) pointerId = null;
    },
    reset() {
      pointerId = null;
      crossed = deadZonePx === 0;
    },
  };
}

/** 负值 = 从右 / 下边缘算起。用 right / bottom 表达，尺寸变化时无需重算 */
function applyEdgeAnchors(
  element: HTMLElement,
  mobile: { x: number; y: number; radius: number },
): void {
  const size = mobile.radius * 2;
  element.style.position = 'absolute';
  element.style.width = `${size}px`;
  element.style.height = `${size}px`;
  if (mobile.x < 0) element.style.right = `${-mobile.x - mobile.radius}px`;
  else element.style.left = `${mobile.x - mobile.radius}px`;
  if (mobile.y < 0) element.style.bottom = `${-mobile.y - mobile.radius}px`;
  else element.style.top = `${mobile.y - mobile.radius}px`;
}
