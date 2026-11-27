---
name: resolution-adaptation
description: 屏幕分辨率、宽高比与横竖屏适配。用于调整尺寸模型、画面与 UI 分层、相机取景及设备安全区；不规定控件样式或具体布局写法。
---

# 分辨率适配

通用分辨率适配不触发移动端接入，也不证明已完成移动端适配。默认不添加移动端专属能力；触发条件与状态更新见 `${CRAFT_CONTEXT_DIR}/skills/mobile-adaptation/references/mobile-support.md`。

## 尺寸模型

- 以游戏容器实际可绘制的 CSS 尺寸为准，显示偏好见 `${CRAFT_CONTEXT_DIR}/skills/resolution-adaptation/references/project-display-config.md`，不把首选分辨率当成固定运行尺寸。
- 沿用短边锁定、长边扩展：短边为 1080 逻辑像素，长边按实测比例计算并限制在 `[1440, 2400]`；横竖屏交换对应轴。
- 4:3～20:9 范围内铺满；超出范围时等比居中留边。缩放取 `min(容器宽/逻辑宽, 容器高/逻辑高)`，不拉伸画面。
- 长边和方向是运行时值。布局通过重排、锚定或内容延展吸收空间变化，不以固定 1920×1080 覆盖所有设备。

## 分层与可见范围

- **背景与遮罩**负责完整覆盖容器，包括极端比例的留边；**世界层**负责玩法与相机取景；**屏幕 UI 层**负责不随相机移动的界面。
- 世界坐标、UI 逻辑坐标与 CSS 像素分开使用，跨层投影和输入命中使用同一份缩放与偏移。
- `safeFrame` 是当前方向下的保守可见区（1440×1080 或 1080×1440）；`omniSafeFrame` 是跨方向的居中 1080×1080 区域。需要持续可见的核心内容以这些区域为基准，或随方向重新布局；扩展区域不承担不可替代的操作与判定。
- 比例安全框不包含刘海、手势区或宿主按钮。移动端按钮和展示型 HUD（血量、分数、计时、任务等）都须避让：竖屏避开顶部整带；横屏分别保留左上、右上的遮挡矩形，按各控件的完整范围求交，仅调整相交项。禁止把宿主角落的宽高用作全局 `padding`、共享 HUD 留边或缩小 `safeFrame`。顶部中间及角落下方仍可用，背景、世界与遮罩保持原覆盖范围。
- 首次制作或修改移动端功能 UI 时，先读 `${CRAFT_SKILL_DIR}/references/device-safe-area.md`，统一遮挡来源、横竖屏布局和 CSS→逻辑坐标换算；不等到出现点击故障再处理。
- 保护当前玩法必需区域：固定棋盘/轨道保留全部操作与判定位置，跟随玩法保留角色、当前目标及反应空间。控件写法由业务决定；在框内不等于可读、可操作。

## 统一适配链

- 复用 `${CRAFT_PROJECT_DIR}/src/display/`，由 `viewport.ts` 解算、`ui-stage.ts` 统一管理 UI 逻辑尺寸与全局变换；不重复初始化或叠加第二套全局缩放。
- 观测容器尺寸变化，在同一 resize 链同步画面、UI、取景和命中所依赖的坐标。容器尺寸无效时暂缓更新；转屏后重新计算，不缓存初始尺寸。
- stage 内沿用逻辑坐标，避免混入未经换算的视口尺寸而产生二次缩放；业务动效不覆盖 stage 的全局变换。
- 制作或调整移动端交互 UI 时，遵守 [显示尺寸与有效热区](../mobile-adaptation/references/input-config.md#显示尺寸与有效热区) 的缩放后 40 CSS px 下限；普通按钮、自定义控件及复制的样式示例都须按实际比例换算，并随 resize 更新布局与命中。
- Three.js 渲染尺寸使用容器 CSS 尺寸，UI 使用逻辑尺寸。透视相机同步 aspect，正交相机按取景方案更新投影范围；世界取景与碰撞边界分开。旧显示配置中的 scene / coordSpace 属于场景编辑器，应保留。

## 验证与按需参考

进入实际玩法并打开代表性面板，检查首选尺寸、4:3、20:9、小尺寸及超范围比例；同会话横竖切换后返回原尺寸，异常再以目标尺寸冷启动对照。核对关键区域、UI 可读/可达、输入命中与背景覆盖，不以标题正常或逻辑字号代替验证。

仅在需要时读取：

- 小屏缩水、面板裁切、切换错位或接线检查：[适配故障排查](references/troubleshooting.md)。

- 布局与取景方案：`${CRAFT_SKILL_DIR}/references/layout-rules.md`。
- 制作或修改 HUD、面板与控件布局：读 `${CRAFT_SKILL_DIR}/references/game-ui-occlusion.md`，分别检查视觉遮挡、输入拦截及关键玩法区域；位于安全框内不代表这些检查已通过。
- 移动端功能 UI 制作/修改必读；其它刘海、手势区或宿主遮挡问题按需读：`${CRAFT_SKILL_DIR}/references/device-safe-area.md`。
- 接入或维护解算模块：`${CRAFT_SKILL_DIR}/references/viewport-api.md`；`assets/display/` 提供实现，`assets/example/` 提供接线与样式示例，均不作为控件规范。
- 多比例自动审计：`${CRAFT_SKILL_DIR}/scripts/aspect_audit.mjs`，传 `--config "${CRAFT_PROJECT_DIR}/game.config.json"`；玩法/面板步骤与报告边界见 `${CRAFT_SKILL_DIR}/references/audit.md`。几何通过不代表玩法、取景或真机验收通过。
