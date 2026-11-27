/**
 * 输入平台的**唯一事实源**。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/input/input-platform.ts`
 *
 * 命名：**不要叫 `platform.ts`** —— 项目根的 `src/platform.ts` 是预览/宿主桥接
 * （`connectPreview`），两者同名会让引用方分不清。本模块只管「输入形态」。
 *
 * 「输入平台」指**输入形态**（触摸 / 键鼠），不是宿主平台（浏览器 / 小游戏）。
 * 输入层用它决定装键盘映射还是虚拟控件；UI 层用它写 `#game[data-platform]` 供业务 CSS 选择。
 * 两者必须读同一个值 —— 若各自判定，会出现「铺了移动端 HUD 但没有摇杆」这类不一致。
 *
 * **业务代码禁止自行用 `navigator.maxTouchPoints` / `userAgent` / `ontouchstart` 判定平台**：
 * 那样会绕过 `?launchPlatform` 覆盖，使移动端验收门禁失效。
 */
export type InputPlatform = 'pc' | 'mobile';

let resolved: InputPlatform | null = null;

/**
 * 读取输入平台。首次调用时判定并缓存，之后恒定返回同一值
 * （插拔鼠标、旋转设备都不会重算）。
 *
 * 判定优先级：
 *   1. 显式注入（`overrideInputPlatform`：验收脚本、测试、宿主）
 *   2. `globalThis.wx` 存在（微信小游戏）→ `'mobile'`
 *   3. `?launchPlatform=pc|mobile` → 参数值（**移动端验收门禁走这条**）
 *   4. 有触摸能力 **且** `(pointer: coarse)` → `'mobile'`，否则 `'pc'`
 *
 * 第 4 级要求两个条件同时成立：只看 `maxTouchPoints` 会把触屏 Windows 笔记本判成
 * mobile（有触摸屏但用户在用键鼠），`(pointer: coarse)` 能区分「主要指针是手指」还是鼠标。
 *
 * **只在构建期调用**（建场景 / 装配 UI / 决定要不要建虚拟控件）。
 * 禁止在每帧的 update 里调用它做输入分支 —— 逐帧读取一律走平台无关的语义接口。
 */
export function getInputPlatform(): InputPlatform {
  if (resolved === null) resolved = detect();
  return resolved;
}

/** 显式覆盖。验收门禁、单测与宿主注入用；业务代码不要调用。 */
export function overrideInputPlatform(forced: InputPlatform): void {
  resolved = forced;
}

/** @internal 仅供测试重置缓存 */
export function resetInputPlatform(): void {
  resolved = null;
}

/**
 * 把平台写到容器属性上，业务 CSS 用 `#game[data-platform='mobile'] .xxx` 做样式分支。
 * **纯样式差异走 CSS、不走 JS 分支**；功能差异走语义接口，不走平台分支。
 */
export function applyPlatformAttr(container: HTMLElement): InputPlatform {
  const platform = getInputPlatform();
  container.dataset.platform = platform;
  return platform;
}

function detect(): InputPlatform {
  const scope = globalThis as unknown as {
    wx?: unknown;
    location?: { search?: string };
    navigator?: { maxTouchPoints?: number };
    matchMedia?: (query: string) => { matches: boolean };
  };

  // 微信小游戏没有完整的 window / location，必须先判，
  // 否则会落到第 4 级、因取不到触摸信号而误判成 pc。
  if (scope.wx) return 'mobile';

  try {
    const launch = new URLSearchParams(scope.location?.search ?? '')
      .get('launchPlatform')
      ?.toLowerCase();
    if (launch === 'pc' || launch === 'mobile') return launch;
  } catch {
    /* 无 location 的宿主忽略本级 */
  }

  const touchPoints = scope.navigator?.maxTouchPoints ?? 0;
  const hasTouch = 'ontouchstart' in globalThis || touchPoints > 0;
  if (!hasTouch) return 'pc';

  // matchMedia 不可用时退回「有触摸即 mobile」，与改造前行为一致。
  const coarse =
    typeof scope.matchMedia === 'function'
      ? scope.matchMedia('(pointer: coarse)').matches
      : true;
  return coarse ? 'mobile' : 'pc';
}
