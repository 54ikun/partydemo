# 多比例审计

在最终构建产物上运行 `node "${CRAFT_SKILL_DIR}/scripts/aspect_audit.mjs" --game <dist目录> --out <证据目录> --config <game.config.json> --steps <步骤JSON>`；Playwright 不在默认路径时传 `--package-root <包含playwright目录的node_modules>`。默认使用其Chromium；已有Chrome/Edge可传 `--browser-channel chrome` / `msedge`。

工具先逐尺寸冷启动，再在同一页面切换各档并返回首选尺寸（无配置时返回16:9）。包含800×360与360×800，以观察实际CSS尺度。报告的 `phase` 区分 `cold` / `live`，截图和面板名一一对应；同尺寸冷启动正常、切换异常时，先排查现有resize链，不立即另建布局系统。

## 进入玩法与面板

根据当前游戏正常界面填写步骤，不在游戏里添加审计专用状态开关。例：

```json
{
  "enter": [{"click": "#start-game"}, {"waitFor": "#battle-hud"}],
  "panels": [{
    "name": "inventory",
    "open": [{"click": "#open-inventory"}, {"waitFor": "#inventory"}],
    "close": [{"click": "#close-inventory"}]
  }]
}
```

每步仅支持一个 `click`（唯一CSS选择器）、`press`（如 `Escape`）或 `waitFor`（可见选择器）。面板名仅用字母/数字/下划线/短横线且不重复；必须提供关闭步骤，避免改变后续状态。需要暂停计时的游戏可用其正常暂停入口，仍须另查实际运行中的操作。步骤出错会标失败并停止该会话，不假定已成功进入玩法。`--click-center` 仅保留旧调用兼容，不能证明进入玩法。

## 判读边界

- `geometryPassed` / 退出码0只表示采集状态的几何检查通过；`visualReviewRequired` 始终为true。未配置enter时会提示可能停在标题。
- 打开截图检查当前角色、必要棋盘/轨道/工作台、文字阅读及关键入口，再实际操作核对命中。canvas铺满不证明画布内对象完整；纯DOM经营界面也不能因没有canvas就判失败。
- 隐藏层和滚动容器裁剪掉的内容不直接计UI越界；滚动到底、关闭/返回是否可达仍需操作验证。多层重叠、canvas控件、可读性不能只靠矩形计数判断。
- 最终修改后须复验受影响状态。视觉判读工具失败或额度不足时保留未验证结论，不以构建、截图生成或正常模型回复代替验收。
- 窄视口审计不自动触发移动端输入接入，也不写 `mobile_adapted`；移动端状态按 [支持范围与实现状态](../../mobile-adaptation/references/mobile-support.md) 的实际实现维护，审计结果单独说明，不以审计是否完成决定打标。
- 当前比例脚本不自动模拟真实宿主控件遮挡、宿主覆盖状态或音频权限。相关结果由目标宿主中的实际检查补充；不编造脚本参数，不以 `geometryPassed` 或截图生成代替这些验证。移动端补验沿 `${CRAFT_CONTEXT_DIR}/skills/mobile-adaptation/references/verification.md` 选择本次相关场景。
