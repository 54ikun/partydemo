/**
 * 显示器适配：短边锁定 + 长边扩展，**方向无关**。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/display/viewport.ts`
 * 本文件是纯函数模块：不引用 three.js、不引用 runtime、不碰 DOM。渲染层、UI 层、
 * 玩法层都从同一份解算结果取值，因此三者的坐标系必然一致。
 *
 * 核心规则：
 *   - 哪条轴是短边由**运行时实测**决定：`vw >= vh` 即横向，反之纵向；
 *   - 短边逻辑长度恒为 shortEdge（默认 1080）；
 *   - 长边逻辑长度 = shortEdge × (viewport 长边 / viewport 短边)，clamp 到
 *     [minLong, maxLong]（默认 [1440, 2400]）。
 *
 * 由此：
 *   - 支持的比例范围内，横竖方向的逻辑区域都铺满容器；
 *   - 只有比 4:3 更方、或比 20:9 更长的极端比例才触发 clamp 并留边；
 *   - 逻辑像素乘返回的 scale 得到 CSS 像素；控件可读性按实际显示结果检查。
 *
 * `#ui-stage` 的 `data-orientation` 可用于 CSS 重排；需要业务坐标更新时沿现有 resize 链处理。
 */

/** 可选覆盖项。绝大多数项目不需要传 —— 默认值就是规范值 */
export interface ViewportOptions {
  /** 短边逻辑长度，默认 1080；不规定控件字号 */
  shortEdge?: number;
  /**
   * 长边 clamp 范围 [min, max]，单位为设计像素。
   * 缺省时**按 shortEdge 派生**：`[shortEdge × 4/3, shortEdge × 20/9]`
   * （默认 shortEdge 1080 → [1440, 2400]），即支持 4:3 ~ 20:9。
   * 这样改 shortEdge 不会意外触发 clamp。显式传值则完全按传入的绝对像素。
   */
  longEdgeClamp?: [number, number];
}

/** 运行时**实测**方向，不是配置声明 */
export type Orientation = 'landscape' | 'portrait';

/** 一次 resize 的解算结果，UI 层与相机层共用 */
export interface LogicalSize {
  /** 逻辑宽（设计像素） */
  logicW: number;
  /** 逻辑高（设计像素） */
  logicH: number;
  /** 逻辑像素 → CSS 像素的缩放系数 */
  scale: number;
  /** 居中偏移（CSS 像素）。未触发 clamp 时恒为 0 */
  offsetX: number;
  offsetY: number;
  /** 长边是否被 clamp。为 true 时才会出现留边 */
  clamped: boolean;
  /** 本次解算时 viewport 的实际方向 */
  orientation: Orientation;
}

/** 保守可见区（UI 逻辑坐标，居中），不作为世界或碰撞边界 */
export interface SafeFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_SHORT_EDGE = 1080;
/** 默认支持的长短边比例区间：4:3 ~ 20:9 */
const DEFAULT_MIN_RATIO = 4 / 3;
const DEFAULT_MAX_RATIO = 20 / 9;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function resolveParams(options?: ViewportOptions): {
  shortEdge: number;
  minLong: number;
  maxLong: number;
} {
  const rawShort = Number(options?.shortEdge);
  const shortEdge = rawShort > 0 ? rawShort : DEFAULT_SHORT_EDGE;
  // 缺省 clamp 按短边派生，保证换 shortEdge 时比例区间不变
  const [rawMin, rawMax] = options?.longEdgeClamp ?? [
    shortEdge * DEFAULT_MIN_RATIO,
    shortEdge * DEFAULT_MAX_RATIO,
  ];
  // 容错：配置写反或非法时退回派生默认，不让一处笔误把画面算崩
  const minLong = rawMin > 0 ? Math.min(rawMin, rawMax) : shortEdge * DEFAULT_MIN_RATIO;
  const maxLong = rawMax > 0 ? Math.max(rawMin, rawMax) : shortEdge * DEFAULT_MAX_RATIO;
  return { shortEdge, minLong, maxLong };
}

/**
 * 由 viewport 尺寸解算逻辑坐标系，运行时方向由入参实测得出。
 *
 * @param viewportW CSS 像素宽（用容器 clientWidth，不要用 window.innerWidth ——
 *                  iOS Safari 地址栏收起会改变后者，且预览跑在 iframe 里时它是宿主尺寸）
 * @param viewportH CSS 像素高
 * @param options   可选覆盖；缺省即规范值
 */
export function computeLogicalSize(
  viewportW: number,
  viewportH: number,
  options?: ViewportOptions,
): LogicalSize {
  const { shortEdge, minLong, maxLong } = resolveParams(options);

  // iframe 尚未布局时宽高为 0，退回横向基准比例，避免除零产生 NaN 污染整条链路
  if (!(viewportW > 0) || !(viewportH > 0)) {
    return {
      logicW: minLong,
      logicH: shortEdge,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      clamped: false,
      orientation: 'landscape',
    };
  }

  // 方向来自实测。正方形（vw === vh）归为 landscape，避免边界抖动。
  const landscape = viewportW >= viewportH;
  const viewportShort = landscape ? viewportH : viewportW;
  const viewportLong = landscape ? viewportW : viewportH;

  const rawLong = shortEdge * (viewportLong / viewportShort);
  const logicLong = clamp(rawLong, minLong, maxLong);
  // 浮点比较用绝对误差：rawLong 来自除法，与 clamp 边界直接 !== 会误判
  const clamped = Math.abs(logicLong - rawLong) > 1e-6;

  const logicW = landscape ? logicLong : shortEdge;
  const logicH = landscape ? shortEdge : logicLong;

  // 未 clamp 时两轴比值相同，min 取到的就是短边比值，offset 自然为 0；
  // clamp 后逻辑比例与 viewport 不符，min 保证内容不被裁切，多出部分成为留边。
  const scale = Math.min(viewportW / logicW, viewportH / logicH);
  const offsetX = (viewportW - logicW * scale) / 2;
  const offsetY = (viewportH - logicH * scale) / 2;

  return {
    logicW,
    logicH,
    scale,
    offsetX,
    offsetY,
    clamped,
    orientation: landscape ? 'landscape' : 'portrait',
  };
}

/**
 * 当前方向下必须完整可见的居中区域（逻辑坐标）。
 *
 * 短边方向恒等于 shortEdge（全高/全宽可见），长边方向取 clamp 下限 minLong ——
 * 即最方的受支持比例。在当前方向下该区域完整落在画面内，因此：
 *   - 需要持续可见的屏幕内容可按此区域布局，或随方向重新布局；
 *   - 世界对象按相机取景保护当前玩法必需区域，不限制在此 UI 坐标框内。
 *
 * **注意 safe frame 随设备方向翻转**（横向 1440×1080 ↔ 纵向 1080×1440）。
 * 跨方向的屏幕布局参考见 `getOmniSafeFrame()`。
 */
export function getSafeFrame(logical: LogicalSize, options?: ViewportOptions): SafeFrame {
  const { shortEdge, minLong } = resolveParams(options);
  const landscape = logical.orientation === 'landscape';
  const width = landscape ? Math.min(minLong, logical.logicW) : shortEdge;
  const height = landscape ? shortEdge : Math.min(minLong, logical.logicH);
  return {
    x: (logical.logicW - width) / 2,
    y: (logical.logicH - height) / 2,
    width,
    height,
  };
}

/**
 * 横竖方向都保证可见的居中方形区域（逻辑坐标，边长 = shortEdge）。
 *
 * 用于需要跨方向持续可见的屏幕内容，例如暂停按钮与提示。
 * 世界对象按实际相机投影与玩法取景处理，不以此框限制世界坐标。
 */
export function getOmniSafeFrame(logical: LogicalSize, options?: ViewportOptions): SafeFrame {
  const { shortEdge } = resolveParams(options);
  const side = Math.min(shortEdge, logical.logicW, logical.logicH);
  return {
    x: (logical.logicW - side) / 2,
    y: (logical.logicH - side) / 2,
    width: side,
    height: side,
  };
}

/**
 * 有界世界的取景矩形（逻辑坐标）。世界**居中**放进逻辑区域，多出的空间向四周均匀延伸。
 *
 * 两条轴各自独立判断，一个表达式覆盖两种情形：
 *
 * | 情形 | 结果 | 表现 |
 * |---|---|---|
 * | 世界 **窄于** 该轴逻辑长度 | 起点取负、长度取逻辑长度 | 取景被钳在居中位，世界居中、两侧留白 |
 * | 世界 **不窄于** 该轴逻辑长度 | 等价于 `(0, 0, worldW, worldH)` | 相机正常跟随滚动 |
 *
 * 因此单轴滚动的横版世界会自动得到「滚动轴滚动 + 另一轴居中留白」，不需要按品类分支。
 *
 * **两个硬约束：**
 *
 * 1. **不要把返回值当作物理 / 碰撞边界。** 物理边界必须保持世界原尺寸
 *    `(0, 0, worldW, worldH)`，否则角色能走进留白区。
 *    取景矩形是「镜头能看到哪」，物理边界是「角色能走到哪」，改造后二者不再相等。
 * 2. **必须在 resize 回调里重算并重设。** `logical` 是运行时值，转屏或改窗口后
 *    旧值立即失效（世界会重新贴边）。
 *
 * 另外注意世界坐标会出现**负值区域**（屏幕左边缘可能对应世界 x < 0），
 * 所以出界判定一律用世界坐标与世界尺寸比较，写 `x < 0` 会误判。
 *
 * @param worldW 玩法世界宽（设计像素常量）；无界世界传世界包围盒或按需放大
 * @param worldH 玩法世界高
 * @param logicW 当前逻辑区域宽（取 `computeLogicalSize(...).logicW`，不要重算第二遍）
 * @param logicH 当前逻辑区域高
 */
export interface CameraBounds {
  /** 可能为负：世界窄于逻辑区域时，屏幕左/上边缘落在世界之外 */
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getCameraBounds(
  worldW: number,
  worldH: number,
  logicW: number,
  logicH: number,
): CameraBounds {
  // -(0) 会得到 -0：数值上等价，但 Object.is(-0, 0) 为 false、JSON 往返也会变号，
  // 对外暴露不干净。用 `|| 0` 把 ±0 一律归一到 +0。
  return {
    x: Math.min(0, -(logicW - worldW) / 2) || 0,
    y: Math.min(0, -(logicH - worldH) / 2) || 0,
    width: Math.max(worldW, logicW),
    height: Math.max(worldH, logicH),
  };
}
