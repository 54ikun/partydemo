# 输入映射配置

范式文件：[`../assets/example/src/input/input-config.json`](../assets/example/src/input/input-config.json)

## 放哪里

`${CRAFT_PROJECT_DIR}/src/input/input-config.json`，与输入层代码同层，由代码直接 `import`。

**不要放 `configs/`**：那里的 `*.json` 会被参数面板导出器扫描成可调参数
（`input.axes.move.pc.horizontal.negative` 这类路径既不可调也没有意义，还会污染玩家看到的面板）。
输入映射是**实现细节**，不是可调数值；可调的是速度、伤害、冷却这些放在 `configs/` 里的量。

## 结构

```jsonc
{
  "axes": {
    "<轴名>": {
      "pc": {
        "horizontal": { "negative": ["KeyA", "ArrowLeft"], "positive": ["KeyD", "ArrowRight"] },
        "vertical":   { "negative": ["KeyW", "ArrowUp"],   "positive": ["KeyS", "ArrowDown"] }
      },
      "mobile": { "type": "joystick", "radius": 150, "deadZone": 0.22 }
    }
  },
  "actions": {
    "<动作名>": {
      "pc": ["Space"],
      // 可选，默认 "hold"。"toggle" = 按一次翻转一次（瞄准镜、静步）
      "mode": "hold",
      "mobile": {
        "type": "button", "label": "跳", "x": -230, "y": -230, "radius": 60,
        // 可选：建出来就先隐藏，等业务调 setActionButtonVisible 放出来（上下文交互按钮）
        "hidden": false,
        // 可选：按住本按钮拖动时把位移并入 look 通道（「按下即开火 + 拖拽控向」）
        "drag": { "look": "look", "sensitivity": 0.6 }
      }
    }
  },
  "looks": {
    "<通道名>": {
      "pc": { "requireButton": 2, "sensitivity": 1 },
      "mobile": { "sensitivity": 1, "deadZonePx": 2 }
    }
  }
}
```

语法约定：

- **每个 `axes` / `actions` 条目必须同时给出 `pc` 与 `mobile`**。只写一边，另一边就玩不了，
  而且不会有任何报错。`looks` 是可选的整段（不需要主动控制镜头的品类直接不写）。
- `mobile.type` 只接受 `axes` → `"joystick"`、`actions` → `"button"`、`looks` → 无（滑动区无可视控件）。
  **写错会被跳过并打 warn，控件静默消失** —— 移动端排查「按钮不见了」先看这一条。
- `pc` 的键名就是浏览器 `KeyboardEvent.code`，**逐字比较，不做大小写与别名转换**；
  鼠标键例外，写 `Mouse0` / `Mouse1` / `Mouse2`（见下一节）。
- `mode` 写在 **action 级**（与 `pc` / `mobile` 平级），**不是** `mobile` 里 ——
  PC 与移动端必须同为 toggle，否则 `isDown()` 一边是瞬时、一边是锁存，业务被迫分平台。

## PC 触发源：键盘 code 与鼠标键 token

`actions.<name>.pc` 数组里可以混写两类 token：

| 类别 | 取值 | 说明 |
|---|---|---|
| 字母 | `KeyA` … `KeyZ` | `event.code` |
| 数字 | `Digit0` … `Digit9` | `event.code` |
| 方向 | `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` | `event.code` |
| 常用 | `Space` / `Enter` / `ShiftLeft` / `ControlLeft` / `AltLeft` / `Tab` / `Escape` | `event.code` |
| 小键盘 | `Numpad0` … `Numpad9` | `event.code` |
| **鼠标键** | **`Mouse0`（左）/ `Mouse1`（中）/ `Mouse2`（右）** | **不是 `event.code`**，见下 |

- **键盘 code 逐字比较，不做大小写与别名转换。** 写 `'A'` 而不是 `'KeyA'`、
  写 `'UP'` 而不是 `'ArrowUp'` 都**永远不会触发**；输入层启动时会对这类写法打一条
  `[input] 键名 "A" 不是 KeyboardEvent.code …` 的 warn（两个平台都校验）。
  **没有 warn 不等于键名一定对** —— 形态合法但不存在的 code（如 `KeyÖ`）无法穷举校验。
- **鼠标键走 `Mouse<button>` token**（数字就是 `PointerEvent.button`）。它由输入层单独接一层
  指针监听并转成 `createActionInput({ buttons })` 回调，与键盘是 **OR** 关系，
  `isDown` / `wasPressed` / `wasReleased` 完全一致 —— 业务读语义 key，不需要知道来源。
  已内置的三件事：抬起监听挂在 `window`（鼠标移出画布再松开不会卡住）、失焦与切标签页清空状态、
  用到右键时自动吃掉 `contextmenu`。
- 一些组合键会被浏览器/系统截获（`Cmd`/`Meta`、部分 `Ctrl` 组合），不要作为唯一键位。

### 右键冲突（FPS/TPS 必看）

`looks.<name>.pc.requireButton` **默认是 2（右键拖动转向）**。如果同时把右键给了某个动作
（如 `"aim": { "pc": ["Mouse2"] }`），一次右键按下会**同时**触发转向与该动作。

需求形态是「鼠标移动转向 + 左键开火 + 右键切瞄准镜」时，正确配法是让 look **不要求按键**：

```jsonc
{
  "actions": {
    "fire": { "pc": ["Mouse0"], "mobile": { "type": "button", "label": "射击", "x": -120, "y": -160, "radius": 78 } },
    "aim":  { "pc": ["Mouse2"], "mobile": { "type": "button", "label": "瞄准", "x": -120, "y": -320, "radius": 60 } }
  },
  "looks": {
    "look": {
      "pc": { "requireButton": null, "sensitivity": 0.25 },
      "mobile": { "sensitivity": 0.25, "deadZonePx": 2 }
    }
  }
}
```

`requireButton: null` = 指针在画布上移动即转向（不需要按住）。它**不依赖 pointer lock**，
但**与 pointer lock 完全兼容**：

| 业务是否 `requestPointerLock()` | 输入层走的路径 | 手感 |
|---|---|---|
| 否 | 悬停转向（坐标差） | 指针移出画布边界会停，移回来继续（不会累积成一次猛甩） |
| 是 | 锁定态（`movementX/Y`） | 无边界限制，标准 FPS 手感 |

两条路径的 `sensitivity` 量纲一致（同样 180px 位移产生相同转角），
所以业务中途开关锁定不会让灵敏度突变。**业务不要自己接 `mousemove` 读 `movementX`**
—— look 通道已经处理了，双份注入会让镜头速度翻倍。

**`null` 与「不写这个字段」不是一回事**：不写 = 默认右键，写 `null` = 不限制。
输入层读取时必须区分 `null` 与 `undefined`（范式里由 `pcLookRequireButton()` 统一处理），
**一旦写成 `look.pc?.requireButton ?? 2` 就会把 `null` 也吞掉**，配了 `null` 仍然要按右键 ——
表现为「FPS 在 PC 上视角根本转不动」，而配置看起来完全正确。
`Mouse2` 出现在任何位置都会自动抑制右键菜单，不需要业务自己写 `contextmenu` 处理。

> 「按下即开火」直接用 `isDown('fire')`（状态量，天然持续）；
> 「切换型」动作（瞄准镜开关）写 `"mode": "toggle"`，`isDown('aim')` 返回锁存态 ——
> **不要自己存 boolean 做翻转**（见下一节）。

## `mode`：hold 与 toggle

| 取值 | `isDown()` | `wasPressed()` / `wasReleased()` | 用在 |
|---|---|---|---|
| `"hold"`（默认） | 跟随**物理按下** | 手指 / 按键**按下、抬起**的那一帧 | 开火、加速、格挡、跳跃 |
| `"toggle"` | 返回**锁存态**（按一次开、再按一次关） | **锁存打开 / 关闭**的那一帧 | 瞄准镜、自动奔跑、静步、锁定目标 |

```jsonc
"aim": {
  "pc": ["Mouse2"],
  "mode": "toggle",
  "mobile": { "type": "button", "label": "瞄准", "x": -110, "y": -320, "radius": 56 }
}
```

```ts
// 业务侧：和 hold 型完全一样的读法，没有平台分支、也不用自己存状态
if (input.isDown('aim')) applyScope();
if (input.wasPressed('aim')) playScopeInSfx();     // 锁存打开的那一帧
if (input.wasReleased('aim')) playScopeOutSfx();   // 锁存关闭的那一帧
```

四条必须知道的性质：

- **锁存翻转发生在 `sample()` 里**，判据是物理按下沿。长按不会连续翻转。
- **`setControlsVisible(false)` 不会清掉锁存。** 打开暂停面板再关掉，瞄准状态还在 ——
  这是有意的（物理状态被清只会产生抬起沿，不会误翻转）。
- 需要强制退出（死亡 / 换弹 / 切武器）时调 **`input.setToggle('aim', false)`**，
  在 `sample()` 之后调用，本帧的 `wasReleased('aim')` 会随之为真。
- 移动端按钮的锁存视觉是 **`.is-latched`**（独立于「手指正按着」的 `.is-pressed`）。
  自定义样式时注意 `.is-latched` 必须写在 `.is-pressed` 之后，否则会被按下态盖掉。

**不要用 `mode: 'toggle'` 表达界面开关**（音效、暂停、设置面板）—— 那些是 UI 层的 DOM 按钮，
不进输入映射（见 SKILL.md「红线」）。

## 移动端控件字段

**摇杆**（挂在 `axes.<name>.mobile`）：

| 字段 | 说明 |
|---|---|
| `radius` | 有效拖动半径（设计像素）。**下限 40**，移动端常用 64~80 |
| `deadZone` | 死区比例 `[0,1)`，默认 `0.12`。太小会漂移，太大会推不动 |

范式实现为**浮动摇杆**（手指落点即圆心），命中区为左侧 50% 宽、下方 65% 高，可视底盘跟随落点出现。

**动作按钮**（挂在 `actions.<name>.mobile`）：

| 字段 | 说明 |
|---|---|
| `label` | 按钮文字。字号走 CSS（≥ 24 设计像素） |
| `x` | 中心 X（设计像素）。**负值从右边缘算起** |
| `y` | 中心 Y（设计像素）。**负值从下边缘算起** |
| `radius` | 触控半径（设计像素），至少 40，且须按缩放后直径 ≥ 40 CSS px 反推；见「显示尺寸与有效热区」 |
| `hidden` | 可选，默认 `false`。建好即隐藏，等业务放出来 —— 上下文交互按钮写 `true`，见下 |
| `drag` | 可选。按住本按钮拖动时把位移并入 look 通道，见下 |

负值从右 / 下算起的好处：左半屏控件写正数、右半屏写负数，转屏与改设备比例时不用重算
（范式代码把它落成 CSS 的 `right` / `bottom`）。

**`drag`：按住开火 + 拖拽控向**（`actions.<name>.mobile.drag`）

需求形态「右侧开火按钮按下即持续开火，拖拽可控制方向」就是这一项。

| 字段 | 说明 |
|---|---|
| `look` | 注入哪个 look 通道，默认 `"look"`。该通道**必须已在 `looks` 里声明**，否则打 warn 并忽略 |
| `sensitivity` | **相对该通道 `mobile.sensitivity` 的倍率**，默认 1。拇指还要兼顾按住，建议 0.5~0.8 |
| `deadZonePx` | 起手死区（CSS 像素），默认 0。按钮小、按下容易带位移时才调大 |

```jsonc
"fire": {
  "pc": ["Mouse0"],
  "mobile": {
    "type": "button", "label": "射击", "x": -110, "y": -150, "radius": 78,
    "drag": { "look": "look", "sensitivity": 0.6 }
  }
}
```

业务侧**不需要任何改动** —— 拖拽量并进同一个通道，仍然只读一个 `lookDelta()`：

```ts
const look = input.lookDelta();   // 已包含滑动区与开火按钮拖拽两路
```

三条已内置的行为，不要自己再实现一遍：

- **按住拖出按钮外仍然 `isDown('fire') === true`**（`setPointerCapture` 保证），
  所以「边跑边开火边转向」天然成立。
- **滑动区正在被另一根手指使用时，按钮拖拽自动让位**（不叠加）。
  两路相加会让按钮的微抖给镜头加噪；让位期间内部仍在跟踪位置，恢复时不会猛甩一下。
- **`sensitivity` 是倍率而非绝对值**，位移先乘它再进通道乘 `mobile.sensitivity`，
  所以 `invertY` 在两条路上天然一致，不会出现「滑动区正常、按钮拖拽上下相反」。

`drag` 只在移动端生效（它挂在 `mobile` 下）。PC 侧「移动鼠标即转向」由
`looks.<name>.pc.requireButton: null` 覆盖，不需要也不要配 `drag`。

## 上下文交互按钮：靠近才出现

需求形态「PC 按 `E` 交互，移动端靠近宝箱 / NPC / 门时才浮出一个按钮」。
配置上就是**一个普通 hold 动作 + `hidden: true`**，运行时用两个 setter 驱动：

```jsonc
"interact": {
  "pc": ["KeyE"],
  "mobile": { "type": "button", "label": "交互", "x": -250, "y": -100, "radius": 56, "hidden": true }
}
```

```ts
// 每帧一次。值没变时两个 setter 不做任何事，可以无脑调
const target = findInteractable(player);
input.setActionButtonVisible('interact', target !== null);
if (target) input.setActionLabel('interact', target.verb);   // 开门 / 拾取 / 对话

if (target && input.wasPressed('interact')) interactWith(target);
```

**不需要 `tap` 之类的新语义**：`wasPressed()` 本来就是按下沿，点一下就是它。

四条必须知道的性质：

- **`setActionButtonVisible` 只管移动端按钮，不屏蔽 PC 键位。** PC 上没有虚拟控件，
  它是 no-op。所以业务照常自己判上下文（`if (target && ...)`）——
  **这一条判断两端共用，不是平台分支**，不违反「玩法里不出现平台分支」。
- **隐藏时输入层会自己清掉该按钮上残留的触点与拖拽状态。** 这就是为什么
  **禁止绕过它去改 `.touch-btn` 的 DOM**：`display: none` 的元素仍在文档里，
  规范不保证释放指针捕获，`pointerup` 可能永远收不到 —— 手指按着时被隐藏，
  `isDown()` 会永久为真（症状：按钮消失了却一直在开火 / 反复触发交互）。
- **`mode: 'toggle'` 的按钮被隐藏时不清锁存。** `latched` 是两端共享的语义状态，
  单端的 UI 可见性不该改它。要退出锁存仍然显式调 `setToggle(action, false)`。
- **与 `setControlsVisible` 互不干扰**：后者操作 `#touch-controls` 根节点（暂停 / 模态面板），
  恢复时不会把上下文按钮一起放出来。

`hidden: true` 是**初始态**，不写的话开局会先闪一下按钮，再被业务第一帧收掉。

动作名写错时两个 setter 会静默失效（PC 上本来就是 no-op，更难发现），输入层会打一条
`[input] setActionButtonVisible("xxx")：该动作不在 …` 的 warn，**每个错误名字只报一次**。

> 同时有多个可交互目标时，**不要为每个目标建一个按钮** —— 选中哪个是玩法逻辑
> （最近 / 朝向 / 优先级），选完只驱动这一个按钮的文案。
> 需要按钮浮在目标头顶（World UI）属于 UI 层的世界锚定，不在输入层。

## 控件选型与布局（业务经验）

### 显示尺寸与有效热区

- 所有移动端交互控件的可见区域与有效热区，完成 UI 与宿主全部缩放后，宽、高均须至少 40 CSS px；圆形控件按直径检查。内部图标可以更小，不能只靠透明扩展热区补足过小的可见控件。普通界面按钮与玩法按钮遵守同一要求，输入职责仍分属 UI 层与输入层。
- 设计像素用于配置，显示 CSS 像素用于验收，Canvas backing-store 像素与 DPR 不作为尺寸达标依据；CSS 尺寸也不保证不同设备的物理毫米数一致。
- 沿用现有 display/UI 链。在无额外宿主变换、均匀缩放比例为 `s > 0` 时，矩形设计宽高至少为 `40 / s`，动作按钮设计半径至少为 `max(40, 20 / s)`。半径仍以设计像素配置，保留原有设计下限；摇杆的拖动半径是输入参数，不等同于按钮热区半径，不用按钮公式改动其归一化语义。
- 例如短边 1080 显示为 360 CSS px、`s = 1/3` 时，矩形至少 120 × 120 设计像素，圆形按钮设计半径至少 60。该例不是固定尺寸方案；转屏或容器变化后沿同一 resize 链更新控件布局及命中。
- 复制配置或样式示例后仍须按实际缩放换算。`min-height: 80px` 和 `radius: 56` 等设计值不保证达标；在被缩放的父容器内直接写 `min-height: 40px` 也不代表最终有 40 CSS px。空间不足时放大控件并重排、换行或折叠次要内容，不靠整体缩小 UI 解决。
- 存在父 iframe 缩放、旋转或其他变换时，按完整变换确认最终显示尺寸，不能只用内部 `ui.scale`。无法确认的宿主范围保留未验证，不宣布达标。
- 热区须完整可用，不被裁切、遮挡或相邻控件抢占；检查中心与靠近边缘处可点、相邻控件不误触，以及按钮与摇杆能同时使用。透明滑动区按可操作范围检查，不要求将其绘制成可见按钮。

### 浏览器手势与坐标

- `touch-action` 配在游戏内实际需要独占拖动的元素或其交互区域上；父页面只给 iframe 设置该属性不能替代子页面配置。正常页面、说明列表、合规表单及可滚动区域保留自身交互，不全站禁用缩放、滚动或文本选择。
- 检查 pointer/touch/mouse 的旧监听是否重复处理同一次操作，复用现有触点归属、捕获与取消机制，不另造输入层。
- 绝对点选事件与命中矩形来自同一文档坐标体系，外层旋转按实际变换验证。look 保持现有 CSS 位移量，归一化轴保持原量纲；不额外把 look 除以 `ui.scale`，不给轴值乘 DPR。

### 选型与布局

涉及 HUD、面板和控件相互遮挡时，按 `${CRAFT_CONTEXT_DIR}/skills/resolution-adaptation/references/game-ui-occlusion.md` 分别处理视觉与输入；不要只看热区是否位于安全框内。

选控件看「谁在控制、控什么、多频繁」，排布局看「拇指够不够得到」。

**选型**

- 屏幕上**有玩家操控的角色** → 用**摇杆**控制（`axes`）。
- **不存在明显角色**（观赏 / 场景探索 / 卡牌 / 休闲）→ 常用**点击拖动 / 滑动**方式移动镜头和整体场景。
  这类「移动镜头与场景」用 `looks` 通道表达（输出的就是位移量），**不要造一根驱动假角色的轴**；
  只有确实要独立拖动某个具体组件（如拖一块拼图）时，才用 `scene.input` / 原生 pointer 事件。
- **动作按钮只给离散、可枚举的玩法动作**（跳跃、开火、技能、交互）。
  连续量（力度、方向、视野）走摇杆或 `looks`，不要用按钮连点模拟。
- 界面类操作（开始、暂停、设置、领奖）**不做成虚拟控件** —— 它们是 UI 层的 DOM 按钮，
  不参与触点仲裁（见 SKILL.md「红线」）。

**布局**

- 横屏下用户一般用**双手大拇指**游玩，常见分工是**左下放移动类功能、右下放高频操作类功能**。
- **高频操作靠近拇指自然落点，低频操作放得相对更远**；一般情况下**越靠近屏幕上沿的按钮使用频率越低**。先满足宿主遮挡避让，再在可用区域内按频率排布。
- 按 `${CRAFT_CONTEXT_DIR}/skills/resolution-adaptation/references/device-safe-area.md` 处理功能 UI：普通界面按钮、动作按钮和展示型 HUD 都须避让。竖屏顶部整带不放；横屏避开左上/右上宿主区域，保留顶部中间供 HUD 或低频按钮使用。完整信息和点击热区不得跨入遮挡，不能仅检查按钮中心。
- 示例 CSS 定义视角滑动和摇杆的**原始起手区域**。沿 display/UI 链更新遮挡矩形，在该区域内只排除实际受遮挡的起点。横屏保留角落下方和顶部中间原本可用的区域，禁止为躲角落统一增加 `top` 或压缩 `height`。控件位置仍沿原坐标系与锚点更新。
- 单手操作的休闲品类只放右下（或只在左半屏放一个摇杆），不要把按钮撒到两个半屏。
- **摇杆命中区为左侧 50% 宽、下方 65% 高**（浮动摇杆），因此左侧不要再叠别的可点元素，否则会被摇杆抢走触点。
- 按「显示尺寸与有效热区」反推控件尺寸；40 CSS px 是最终尺寸下限，高频按钮按需加大。
- 按钮**不要放进 safe frame 之外**：长边方向超出 safe frame 的空间在 4:3 设备上可能根本不存在，
  按钮会被静默裁掉且点不到。
- 按钮之间留至少 `--ui-gap-sm` 的间距，避免一指双响。
- 纯样式差异（图标、配色、位置微调）写 CSS：`#game[data-platform='mobile'] .xxx { ... }`。

## 常见品类映射建议

| 玩法形态 | `axes` | `looks` | `actions` |
|---|---|---|---|
| 有角色 · 横版 / 俯视动作 | `move` | 不写 | 跳跃、攻击、冲刺 |
| 有角色 · 双摇杆射击 | `move` | `look`（右半屏滑动区） | 开火、换弹、技能 |
| 有角色 · FPS / TPS | `move` | `look` | 开火、瞄准、换弹、交互 |
| 有角色 · 赛车 | `move`（前后）+ `steer` | 可选（视角回正） | 漂移、加速 |
| **无角色 · 观赏 / 探索 / 卡牌** | 不写 | 拖动移动镜头与整体场景 | 少量（交互 / 推进） |
| 纯点击玩法（消除、放置） | 不写 | 不写 | 按界面需要，或直接用 UI 按钮 |

「不写」是**整段不写**，不要写一个空对象占位 —— 空 `axes` 会在移动端建出一个没有作用的摇杆区；
空 `looks` 会铺一层白白吃掉触点的滑动区。

### 宿主遮挡下的起手判定

起手判定使用**游戏容器本地 CSS 像素**。从现有布局入口取这个口径的遮挡矩形列表。在摇杆或视角滑动的现有 `pointerdown` 中，把 `event.clientX/Y` 从当前文档的视口坐标换到同一容器坐标。容器到视口只有平移时，分别减去容器在视口中的坐标原点（默认无边框容器为 `container.getBoundingClientRect()` 的 `left/top`）。若宿主缩放或旋转了游戏容器，使用实际变换的逆变换映射触点；舞台内部的设计像素缩放不参与这一步。

先判断起点，再认领指针、设置捕获或更新输入状态。同一判定处理横屏角落和竖屏顶部整带。

```js
function canStartGesture(point, exclusions) {
  return !exclusions.some(({ x, y, width, height }) =>
    point.x >= x && point.x < x + width && point.y >= y && point.y < y + height
  );
}
```

在现有起手处理里使用 `if (!canStartGesture(point, exclusions)) return;`。保留按钮与模态面板的优先级，纯展示 HUD 不抢触点。若透明滑动层覆盖其他需要接收触点的区域，还需从该层实际命中范围扣除交集；只在回调中返回不会把事件交给底下的元素。起手后仍走原有 pointer capture、松手和取消流程。

以 800×360 CSS px 横屏为例，右半屏的 `(500,40)`、`(600,110)` 均可起手，`(600,40)` 落在右上遮挡内。假设这些点没有更高优先级的控件，三者分别应为允许、允许、拒绝。

### 浮动摇杆触发区依据

默认触发区相对现有触控容器：`left: 0; top: 35%; width: 50%; height: 65%`。相比固定小圆区更容易盲触，相比整块左半屏减少顶部 HUD 误触；50% / 65% 是项目默认折中值。此区域与宿主遮挡不相交时，保持原范围。若实际游戏内控件互抢触点，沿已有层级和输入仲裁定位冲突。

按下点同时作为输入原点与底盘中心，按下瞬间输出零；本次拖动中原点固定，拖出触发区仍由原指针控制，松手隐藏并归零。底盘装饰不参与命中，不为了完整显示而钳制圆心。按钮与模态面板优先，第二指不能抢占当前摇杆。

参考：[Phaser 浮动摇杆案例](https://phaser.io/news/2025/12/i-built-the-best-virtual-joystick-for-phaserjs)采用首次触点定位与左侧区域限制；[Godot VirtualJoystick](https://docs.godotengine.org/en/stable/classes/class_virtualjoystick.html)区分初始触点定位与持续跟随模式。本模板采用初始触点定位。
