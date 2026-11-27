# 视口解算契约

仅接入或维护显示模块时读取；实现见 `${CRAFT_SKILL_DIR}/assets/display/viewport.ts`。

| 接口 | 语义 |
|---|---|
| `computeLogicalSize(w, h, options?)` | 输入容器 CSS 尺寸，输出逻辑宽高、方向、缩放、居中偏移与 clamped 状态 |
| `getSafeFrame(logical, options?)` | 当前方向的居中保守可见区 |
| `getOmniSafeFrame(logical, options?)` | 跨方向的居中正方形可见区 |
| `getCameraBounds(worldW, worldH, logicW, logicH)` | 各轴独立计算取景边界；世界小于视口时居中，不作为物理边界 |

默认 `shortEdge=1080`；`longEdgeClamp` 默认按短边派生为 `[shortEdge×4/3, shortEdge×20/9]`。调用方使用容器实际尺寸，零尺寸或无效尺寸时暂缓布局，不使用解算兜底值更新画面。

有效尺寸下保持：

- 短边等于基准，长边在 clamp 区间内；正方形方向归为 landscape。
- `scale=min(w/logicW,h/logicH)`，偏移使逻辑区域居中；未 clamp 时无留边，逻辑比例与容器一致。
- 两类安全框均居中且位于逻辑区域内；omni 框为正方形。
- 尺寸变化后重新计算取景边界，世界碰撞范围保持自身语义。

维护数学时覆盖 4:3、16:9、20:9、竖屏、正方形、超长屏、无效输入及自定义短边；边界比较使用浮点容差。常规布局调整无需改写模块或展开其实现。

## 维护时的边界用例

以下使用默认参数；数值比较使用浮点容差。只在修改解算模块时核对，不作为日常控件规范。

| 输入CSS尺寸／选项 | 预期逻辑尺寸与结果 |
|---|---|
| 1920×1080 | 1920×1080，scale=1，无留边 |
| 1024×768（4:3下界） | 1440×1080，clamped=false，无留边 |
| 2400×1080（20:9上界） | 2400×1080，clamped=false，无留边 |
| 360×800 | 1080×2400，portrait，scale=1/3，无留边 |
| 768×768 | 1440×1080，landscape，clamped=true，offsetY=96 CSS像素 |
| 2520×1080（21:9） | 2400×1080，clamped=true，offsetX=60 CSS像素 |
| 0×0、负宽、NaN宽 | 默认兜底1440×1080、scale=1；调用方暂缓布局，不用兜底更新画面 |
| 1920×1080，shortEdge=720 | 1280×720，scale=1.5；默认clamp随短边派生为[960,1600] |

另检查 `getCameraBounds(1000,1000,1440,1080)` 返回 `x=-220,y=-40,width=1440,height=1080`，仅用于取景；碰撞边界仍由关卡定义。横竖交换时两类安全框应继续居中，不能复用旧方向坐标。
