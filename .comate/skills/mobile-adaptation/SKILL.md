---
name: mobile-adaptation
description: 用户要求手机或触屏支持，或维护已有移动端操作时使用。按需接入触控、摇杆、按钮与视角输入；普通桌面生成不自动启用。
---

# 移动端适配

先读 [支持范围与实现状态](references/mobile-support.md)，确认用户要求或已有支持范围。分辨率变化本身不触发移动端接入；只点选或拖拽的游戏不增加无用摇杆。

## 接入

- 复用当前输入与显示链，保留 PC 操作。已有有效模块只改相关部分，不整份覆盖项目代码。
- 需要双端语义输入时，按 [输入接线](references/input-integration.md) 的当前引擎章节，将本技能 assets/example/src/input/ 所需文件与 src/ui/touch-controls.css 放入工程同名路径。先检查项目改动；示例不是整个游戏入口，不覆盖 src/main.ts。
- 按 [输入配置](references/input-config.md) 选择实际需要的动作、轴或视角。sample 在消费者前、endFrame 在消费者后；lookDelta 每帧读一次。不要用另一套键鼠或相机监听重复处理同一动作。
- 平台检测用示例 input-platform.ts 的单点结果，保留 ?launchPlatform=mobile/pc 测试覆盖；窄窗口不是移动端支持的证据。
- 模态面板、暂停、切场景、失焦或取消触点时复位输入；销毁清理监听。控件显隐使用模块 API，不直接隐藏仍持有触点的按钮。
- 布局使用 [分辨率适配](../resolution-adaptation/SKILL.md) 与 [设备安全区](../resolution-adaptation/references/device-safe-area.md)。实际缩放后的可见控件与热区宽高均不小于 40 CSS px，不能只检查设计像素。摇杆、转向和动作触点各有归属。

## 按问题读取

- 首次音频、静音与恢复：[音频](references/web-audio.md)。
- 暂停、后台、重入与上下文丢失：[生命周期](../mobile-compat-qa/references/web-lifecycle.md)。
- 已有合规表单的键盘遮挡与焦点：[软键盘与表单](../mobile-compat-qa/references/web-form-input.md)。遵守联机进房限制。
- 移动端 QA 报告、故障定位与回归：[移动端兼容性 QA](../mobile-compat-qa/SKILL.md)。

## 完成状态

首轮生成与续作均适用。完成已确认范围的移动端输入、布局和核心操作接线后，在 `craft_game_check` 和上传版本快照前，读取 `SPEC/plan/dev-config.json`，仅合并写入布尔字段 `"mobile_adapted": true`，保留其他字段，写后读回确认。缺文件时创建，损坏或根值非对象时按 [状态规则](references/mobile-support.md) 处理。实现未完成或受阻时按该规则维护 `false`。真机与 QA 验证结果另记 `SPEC/PROGRESS.md`，尚未验收不延迟标记已完成的适配实现。

## 验证

按 [操作检查](references/verification.md) 选择本次相关场景，执行触摸与 PC 回归，记录所用设备/浏览器、实现与未测范围。桌面触屏模拟不等于手机或目标宿主真机通过。
继续遵循现有 MCP 玩法检查和截图审阅协议；专项检查补充证据，不替代或修改该协议。结果写入现有 SPEC/PROGRESS.md。
