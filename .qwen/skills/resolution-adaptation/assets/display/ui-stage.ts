/**
 * `#ui-root` / `#ui-stage` 的唯一 owner：把 `viewport.ts` 的解算结果落到 DOM 上。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/display/ui-stage.ts`
 *
 * 职责边界：
 *   - 层级骨架（root / stage / 层段）由本文件的 `createUiStage()` 创建；
 *   - stage 的**盒（width / height）与 transform（translate + scale）**在每次 `apply()` 时重设。
 *
 * 为什么每次重设：短边锁定模型下长边随设备比例变化（1440 ~ 2400），设计尺寸不是常量，
 * 不能用 contain 模型「构造期固定尺寸 + `min(cssW / width, cssH / height)` 缩放」。
 *
 * 为什么要 `id`：`#ui-root` 是平台截图合成（`connectPreview({ uiRoot })`）与视觉自检的
 * 锚点，`#ui-stage` 是业务 CSS 与方向钩子的锚点。同域重绘必须能按固定 id 定位这一层。
 */
import { computeLogicalSize, getOmniSafeFrame, getSafeFrame } from './viewport';
import type { LogicalSize, SafeFrame, ViewportOptions } from './viewport';

const UI_LAYERS: Record<string, number> = { background: 0, hud: 100, panel: 300, scrim: 600, modal: 650, toast: 900 };

function createUiStage(container: HTMLElement, options: { width: number; height: number }): {
  root: HTMLDivElement;
  stage: HTMLDivElement;
  layer(name: string): HTMLDivElement;
  dispose(): void;
} {
  const document = container.ownerDocument;
  const root = document.createElement('div');
  const stage = document.createElement('div');
  Object.assign(root.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', zIndex: '10' });
  Object.assign(stage.style, {
    position: 'absolute', left: '50%', top: '50%', width: `${options.width}px`, height: `${options.height}px`,
    transform: 'translate(-50%, -50%)', transformOrigin: 'center center', pointerEvents: 'none',
  });
  root.append(stage);
  const layers = new Map<string, HTMLDivElement>();
  for (const [name, order] of Object.entries(UI_LAYERS)) {
    const element = document.createElement('div');
    element.dataset.layer = name;
    Object.assign(element.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: String(order) });
    stage.append(element);
    layers.set(name, element);
  }
  container.append(root);
  return {
    root,
    stage,
    layer(name: string): HTMLDivElement {
      const element = layers.get(name);
      if (!element) throw new Error(`Unknown UI layer '${name}'`);
      return element;
    },
    dispose(): void {
      root.remove();
      layers.clear();
    },
  };
}

/** 稳定的 DOM 钩子，业务 CSS 与自检脚本依赖它们，不要改名 */
export const UI_ROOT_ID = 'ui-root';
export const UI_STAGE_ID = 'ui-stage';

export interface UiStageHandle {
  readonly root: HTMLDivElement;
  readonly stage: HTMLDivElement;
  /** 当前逻辑尺寸（设计像素）。**不是常量**：短边恒定、长边随 viewport 比例伸缩 */
  readonly logical: LogicalSize;
  /** 逻辑像素 → CSS 像素的缩放系数。控件半径 / 拖动阈值等设计像素尺寸都乘它 */
  readonly scale: number;
  /** 当前方向下必须完整可见的居中区域（逻辑坐标） */
  readonly safeFrame: SafeFrame;
  /** 横竖都可见的居中方形（逻辑坐标）。转屏后也必须还在的元素用它 */
  readonly omniSafeFrame: SafeFrame;
  /**
   * 取层段容器（`background` / `hud` / `panel` / `scrim` / `modal` / `toast`）。
   * 虚拟控件与业务 HUD 都挂进层段里，
   * **不要自己在 stage 下另建一层** —— 会绕过层序，且破坏触点仲裁所依赖的插入顺序。
   */
  layer(name: string): HTMLDivElement;
  /** 按 viewport（容器）CSS 尺寸重算并同步。入参必须是容器尺寸，不是 canvas 尺寸 */
  apply(viewportW: number, viewportH: number): void;
  /** 直接读容器实测尺寸再 apply；容器未布局（宽高为 0）时保持上一次的有效值 */
  applyFromContainer(): void;
  dispose(): void;
}

let current: UiStageHandle | null = null;

/** 入口 `initUiStage` 之后，虚拟控件与业务 HUD 共用这一层，不要再 `createUiStage`。 */
export function getUiStage(): UiStageHandle {
  if (!current) throw new Error('UI stage 尚未 initUiStage');
  return current;
}

export function initUiStage(container: HTMLElement, options?: ViewportOptions): UiStageHandle {
  // 容器未布局（iframe 首帧）时 clientWidth/Height 为 0。此时用兜底解算值建 stage，
  // 建完必须再走一次 applyFromContainer，等观测回调送来真实尺寸。
  let logical = computeLogicalSize(container.clientWidth, container.clientHeight, options);

  const ui = createUiStage(container, { width: logical.logicW, height: logical.logicH });
  const root: HTMLDivElement = ui.root;
  const stage: HTMLDivElement = ui.stage;
  root.id = UI_ROOT_ID;
  stage.id = UI_STAGE_ID;

  const handle: UiStageHandle = {
    root,
    stage,
    get logical() {
      return logical;
    },
    get scale() {
      return logical.scale;
    },
    get safeFrame() {
      return getSafeFrame(logical, options);
    },
    get omniSafeFrame() {
      return getOmniSafeFrame(logical, options);
    },
    layer(name: string): HTMLDivElement {
      return ui.layer(name);
    },
    apply(viewportW: number, viewportH: number): void {
      logical = computeLogicalSize(viewportW, viewportH, options);

      // translate(-50%, -50%) 是 createUiStage 设好的居中方式，必须原样保留。
      stage.style.width = `${logical.logicW}px`;
      stage.style.height = `${logical.logicH}px`;
      stage.style.transform = `translate(-50%, -50%) scale(${logical.scale})`;

      // 方向钩子（**实测值**，转屏实时翻转）。业务 CSS 用
      // `#ui-stage[data-orientation="portrait"] .xxx { ... }` 分支排布，
      // 业务坐标更新沿现有 resize 链处理。
      stage.dataset.orientation = logical.orientation;

      // 给「不在 stage 内」的元素（全屏视频层、canvas 内控件等）留一个换算入口：
      // 设计像素尺寸 × --ui-scale = 实际 CSS 像素。
      container.style.setProperty('--ui-scale', String(logical.scale));
    },
    applyFromContainer(): void {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) handle.apply(w, h);
    },
    dispose(): void {
      if (current === handle) current = null;
      ui.dispose();
    },
  };

  handle.applyFromContainer();
  current = handle;
  return handle;
}
