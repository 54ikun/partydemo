/**
 * 适配接线范式 —— 对照 `${CRAFT_PROJECT_DIR}/src/main.ts` 的模板结构改写。
 *
 * 落盘位置：`${CRAFT_PROJECT_DIR}/src/main.ts`（保留模板已有的 preview / HMR 约定，
 * 只替换「尺寸解算 → renderer / camera / UI 层」这一段）。
 *
 * 全流程只有三次同步，顺序固定：
 *   ① 容器实测尺寸 → computeLogicalSize     （唯一的尺寸事实源）
 *   ② 同一次回调里同步画面层（renderer + camera）
 *   ③ 同一次回调里同步 UI 层（ui.apply）
 * ②③ 必须成对出现。只做其中一半可能使 UI 与世界标签偏移（见 references/troubleshooting.md）。
 */
import * as THREE from 'three';
import game from '../configs/game.json';
import { connectPreview } from './platform';
import './style.css';
import { initUiStage } from './display/ui-stage';
import type { LogicalSize } from './display/viewport';

const container = document.querySelector<HTMLDivElement>('#game')!;
const canvas = document.createElement('canvas');
container.append(canvas);

/**
 * UI 层必须在业务 UI 与 preview 之前初始化：它建出 `#ui-root > #ui-stage`，
 * 而 `#ui-root` 是平台截图合成的 DOM 根（`connectPreview` 的 `uiRoot`）——
 * 等预览桥接建立后再建这一层，截图就会漏掉整层 UI。
 * 它同时持有当前逻辑尺寸与缩放系数（业务控件按设计像素摆放，缩放由 stage 承担）。
 */
const ui = initUiStage(container);

// 先监听初始化错误；下方同步提交首帧后，平台才会收到就绪通知。
const preview = connectPreview(canvas, {
  // 截图合成的 DOM 根 = UI 层；缺省也会发现 #ui-root，显式给出更稳。
  uiRoot: '#ui-root',
  renderForCapture: () => renderer.render(scene, camera),
});
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const scene = new THREE.Scene();
scene.background = new THREE.Color(game.background);
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
camera.position.z = 5;

/** 需要逻辑尺寸又不想依赖 ui 句柄的地方（相机取景、生成关卡）读这里 */
function logicalSize(): LogicalSize {
  return ui.logical;
}

/**
 * 单次尺寸同步。**必须由 ResizeObserver 触发，不要只听 window.resize** ——
 * 预览跑在 iframe 里，iframe 被撑开时不一定触发 window.resize。
 */
function applyViewSize(): void {
  const vw = container.clientWidth;
  const vh = container.clientHeight;
  // iframe 尚未布局（宽高为 0）：保持上一次有效解算，禁止 setSize(0, 0)
  if (!(vw > 0) || !(vh > 0)) return;

  // ② 画面层：canvas 按 CSS 像素铺满容器，相机 aspect 取实测比例。
  //    3D 不需要「逻辑分辨率」——透视相机看到的世界由 fov + aspect 决定，
  //    逻辑尺寸只用于 UI 层与玩法取景判断（见 SKILL.md「分层与可见范围」）。
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(vw, vh);
  camera.aspect = vw / vh;
  camera.updateProjectionMatrix();

  // ③ UI 层：与画面层在同一次回调内同步，否则 HUD 与世界标签会错位。
  ui.apply(vw, vh);

  // ④ 派生量重算：有界世界的取景框、关卡可用范围等。逻辑尺寸是运行时值，
  //    转屏或改窗口后旧值立即失效，禁止缓存成模块常量。
  applyWorldFraming();
}

/**
 * 世界取景。分两种相机，**不要混用**：
 *
 * A. 正交相机：按项目世界单位与既有取景方案更新 frustum。
 *    下方仅示范世界单位与设计像素 1:1 的项目，其他尺度不直接照搬逻辑宽高。
 * B. 透视相机（常规 3D）：同步 aspect 只是投影更新，不保证玩法区域完整。
 *    固定棋盘/轨道/工作台按必要区域调整距离或取景；跟随玩法保护角色、目标和反应空间，
 *    不为两侧装饰无限拉远。投影、取景及输入映射都须使用本次尺寸，不能缓存初始比例。
 */
function applyWorldFraming(): void {
  const { logicW, logicH } = logicalSize();

  // 仅用于上述 1:1 单位示例；其他项目沿用自己的世界尺度。
  if (camera instanceof THREE.OrthographicCamera) {
    const halfW = logicW / 2;
    const halfH = logicH / 2;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
  }

  // 以下同为 1:1 单位示例；有界世界的取景与世界单位保持一致。
  //   import { getCameraBounds } from './display/viewport';
  //   const bounds = getCameraBounds(WORLD_W, WORLD_H, logicW, logicH);
  //   → 世界居中放进逻辑区域；世界比逻辑区域小时两侧留白而不是贴左上角。
  //   ⚠️ 只用于相机 / 取景，**不要当成物理或碰撞边界**（物理边界恒为世界原尺寸）。
}

const resizeObserver = new ResizeObserver(applyViewSize);
resizeObserver.observe(container);
applyViewSize();

// 在这里使用 Three.js 与浏览器 API 添加场景、输入、资源和游戏逻辑。
let frame = 0;
function render(): void {
  renderer.render(scene, camera);
  preview.afterRender();
  frame = requestAnimationFrame(render);
}
render();
preview.markReady();

if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => {
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    ui.dispose();
    preview.dispose();
    renderer.dispose();
    canvas.remove();
  });
}
