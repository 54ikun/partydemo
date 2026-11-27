# 移动端验收

## 强制平台：`?launchPlatform=pc|mobile`

```
http://localhost:5173/?launchPlatform=mobile     # 本地强制移动端
http://localhost:5173/?launchPlatform=pc         # 本地强制 PC
```

判定优先级见 [`input-platform.ts`](../assets/example/src/input/input-platform.ts)：
显式注入 → `wx` → `?launchPlatform` → 触摸能力 + `(pointer: coarse)`。

**为什么必须有这个开关**：自动化验收与真机复现都要能**确定性地**进入移动端形态。
只靠设备检测，验证者只能在真机上试，无法在 CI 或桌面上回归；
而且一旦有人绕过它自行判定，验收门禁会直接失效（典型症状：铺了移动端 HUD 但没有摇杆）。

因此：

- **业务代码禁止自行判定平台**：不用 `navigator.maxTouchPoints` / `userAgent` / `ontouchstart`，
  不读 `window.matchMedia('(pointer: coarse)')` 做功能分支。
- **禁止在每帧里读平台**：`getInputPlatform()` 只在构建期调用一次并缓存结果
  （插拔鼠标、旋转设备都不重算）。逐帧读取一律走语义接口。
- 桌面浏览器用 DevTools 设备模拟时 `(pointer: coarse)` 会命中，多数情况下能自动判为 mobile；
  但只要结论会影响验收，就显式带参数，不要依赖隐式检测。

## 必查清单

改完移动端输入后逐条过：

1. `?launchPlatform=mobile` 打开，`#game` 上有 `data-platform="mobile"`。
2. 摇杆：按下左侧 50% 宽、下方 65% 高触发区内任意位置，底盘出现在手指落点；拖动可移动；抬手后摇杆归零、底盘隐藏。
3. 动作按钮：按下即响应，按下态有视觉反馈；一根手指按住按钮、另一根手指拖摇杆，两者互不干扰。
4. 触点仲裁：按住动作按钮拖动，视角**不转动**；拖摇杆时手指划过按钮，按钮**不触发**。
5. 视角滑动区（若配了 `looks`）：右半屏空白处拖动可转视角；空白处轻点不会莫名转视角（起手死区生效）。
6. 面板与控件：打开模态面板后虚拟控件不可点（被遮罩挡住或 `setControlsVisible(false)` 关掉），
   关掉面板后控件恢复；**没有按钮卡在按下态**。
7. 转屏：横竖屏切换后控件仍在可点区域，位置不跑到屏幕外。
8. 尺寸：按 [显示尺寸与有效热区](input-config.md#显示尺寸与有效热区) 验收所有移动端交互控件，覆盖玩法、菜单及弹窗。目标小屏横竖屏、转屏后均测最终可见区域与有效热区：宽高至少 40 CSS px，圆形直径至少 40 CSS px。DOM 读取 `getBoundingClientRect()`，Canvas 将控件与命中范围换算到显示 CSS 坐标；另计外层宿主变换，并排除裁切、遮挡，不能把包围盒直接当作完整可用热区。检查中心与靠近边缘处点击、相邻控件误触和多指操作，记录视口、尺寸及结果。不足必须修复后再交付；未测范围不标通过。文字可读性与摇杆可操作范围另查，不以设计值、DPR 或物理尺寸承诺代替验证。
9. PC 分支未被破坏：`?launchPlatform=pc` 下键鼠操作与改造前一致；虚拟控件完全不创建。
10. 无残留：切场景 / 重开一局后，`input.dispose()` 或 `setControlsVisible(false)` 已把
    按键、触点、摇杆读数清干净（否则新一局开局就在移动）。
11. 上下文交互按钮（若有）：靠近目标才出现、离开即消失，**开局不闪一下**；文案随目标切换；
    **按住按钮时让它消失（走出交互范围），松手后动作不会一直触发**；
    `?launchPlatform=pc` 下同一动作的键位照常可用，不受按钮显隐影响。
12. 摇杆底盘跟手：**在桌面浏览器用鼠标左键**按下左半屏（`?launchPlatform=mobile`），
    底盘必须出现在**落点**而不是屏幕角上 —— 这条要专门用鼠标测，
    因为真机（`pointerType='touch'`）走的是另一条判定分支，只在真机上看会漏掉。
    右键按下则**不应**出现底盘（与 `createJoystick` 的门槛一致）。

> **PC look 通道要测两种锁定状态。** 若业务调了 `requestPointerLock()`，
> 必须**分别**在「已锁定」与「未锁定」下各拖一次视角 —— 这是两条完全不同的代码路径
> （`movementX/Y` vs 坐标差），只测一种必然漏。
> 用合成 `PointerEvent` 做自动化时注意：**`movementX` 默认为 0**，
> 锁定态下会测出假的「无反应」，要么显式传 `movementX`，要么先 `exitPointerLock()`。

## 症状 → 根因

| 症状 | 根因 |
|---|---|
| 铺了移动端 HUD 但看不到摇杆 | 业务自判平台绕过了 `?launchPlatform`；或 `mobile.type` 写错被跳过（看 warn） |
| `?launchPlatform=mobile` 无效 | 参数在平台判定之前被别的代码消费/覆盖，或判定结果被缓存后又改写 |
| 能拖动但视角不转 | `look` 通道读了两遍（消费型，第二次恒为 0）；或 `getLookDelta` 放在了 `sample()` 之前/之外 |
| 拖摇杆时视角也转 | 滑动区与摇杆区重叠；或另挂了全屏的相机拖拽/`OrbitControls` 类逻辑 |
| 按按钮时视角也在转 | 按钮没有排在滑动区之后（DOM 顺序 = 命中优先级），触点到不了按钮 |
| 方向扇偏在底盘右下方、尖角跑到屏幕外 | CSS 里漏了初始 `transform: translate(-50%, -50%)`。JS 只在越过死区时才写内联 transform，在那之前元素以左上角对齐 `left/top: 50%` |
| 死区圆环从不出现 / 一按下就出现 | 判据用了 `value.active`（只表示有触点）。「越过死区」要判 `value.x !== 0 || value.y !== 0` |
| 方向扇转向与手指方向镜像（上下颠倒） | 对 `atan2` 的 y 取了负。CSS rotate 与屏幕 y 轴同为「顺时针 / 下为正」，直接用 `atan2(y, x)` |
| 控件变成看不见的透明区域 / 只剩文字（能点但看不到按钮） | 切图皮肤只写了 `background: url(...)` 没留兜底渐变，CDN 不可达时整层没了。皮肤规则一律写成「切图图层 + 渐变兜底」的多背景 |
| 按压态颜色和设计稿对不上（比如灰色变成纯蓝） | 切图是半透明的，兜底层的颜色透上来了。**兜底色必须与切图同色系** |
| PC 上视角完全转不动 —— 尤其是业务调了 `requestPointerLock()` 之后 | 指针锁定态下浏览器把 `clientX/Y` **冻结**在锁定时的坐标、且不再派发 `pointerdown`，只读坐标差的实现会恒得 0。LookPad 必须在锁定态改用 `movementX/Y`，并且 `requireButton: null` 时免 `pointerdown` 直接跟踪移动 |
| PC 上视角完全转不动，必须按住右键才转（配置明明写了 `requireButton: null`） | 输入层用 `look.pc?.requireButton ?? 2` 读默认值，`??` 把显式的 `null` 也吞掉了。必须显式判 `=== undefined`（范式里走 `pcLookRequireButton()`）|
| 桌面 `?launchPlatform=mobile` 下摇杆能推、按钮能按，唯独右半屏拖不动视角 | 移动端 `createLookPad` 的 `pointerTypes` 漏了 `'mouse'`。桌面验收时指针类型仍是 mouse，而摇杆认鼠标左键、按钮不筛类型，于是只有 look 区失灵。应配 `['touch', 'pen', 'mouse']` + `requireButton: 0`（真机不产生 mouse 事件，无副作用） |
| 摇杆底盘与手指落点不一致 | 检查是否通过 `createJoystick.onStart` 定位，是否使用 zone 的矩形与当前 UI 缩放换算；不要额外监听 pointerdown，否则第二指可能重定位。 |
| 摇杆推满却走得很慢 | 死区过大或 `radius` 的单位不是设计像素（`scale` 传了固定值） |
| 角色方向与推杆方向不一致 | 在移动端对轴单独取反了。极性在输入边界统一为「右正 / 下正」，世界方向转换只在消费侧做一次 |
| 触屏拖动被浏览器当成滚动 | 控件元素缺 `touch-action: none` |
| 控件挡住了 3D 点选 / 场景交互 | 控件容器写了 `pointer-events: auto`（应只在可操作元素上设 auto） |
| PC 上按键没反应 | 键名写了 `'A'` 而不是 `'KeyA'`（**控制台会有 `[input] 键名 …` 的 warn**）；键盘监听挂在了不可聚焦的 canvas 上（应挂 `window`） |
| PC 左键 / 右键没反应 | 鼠标键要写 `Mouse0` / `Mouse2` token，不是 `'MOUSE_LEFT'`，也不用自己接 `pointerdown` |
| 按右键先弹出浏览器菜单 | 右键没有被登记为输入（`"pc": ["Mouse2"]` 或 `requireButton: 2`），所以输入层没有抑制 `contextmenu` |
| 按一次右键既转向又触发了动作 | 右键同时给了 `looks.*.pc.requireButton: 2` 与某个 action 的 `Mouse2`，二选一 |
| 松开鼠标后按键仍按住 | `blur` / `visibilitychange` 未清理；或模态弹出时未 `clear()` |
| 松手后还在持续开火 | 鼠标抬起监听挂在了 canvas 上：按住后移出画布松手，canvas 收不到 `pointerup`（要挂 `window`） |
| 瞄准镜按一下就弹回 / 要一直按住 | 该动作没写 `"mode": "toggle"`，`isDown()` 返回的是物理按下 |
| 瞄准状态一帧内反复开关 | 业务自己又用 `wasPressed` 翻了一次 boolean，与框架锁存叠加 —— 删掉业务那份 |
| toggle 按钮亮不起来（或按住才亮） | 自定义 CSS 把 `.is-latched` 写在了 `.is-pressed` **之前**，同特异度被盖掉 |
| 开火按钮拖动不转视角 | 没配 `mobile.drag`；或 `drag.look` 指的通道没在 `looks` 里声明（控制台有 warn） |
| 按住开火拖动时镜头猛甩一下 | 业务自己接了 `pointermove` 调 `feedLookDelta`，与 `mobile.drag` 双份注入 |
| 交互按钮一直不出现 | 配了 `"hidden": true` 却没人调 `setActionButtonVisible(action, true)`；或动作名拼错（控制台有 `[input] setActionButtonVisible(…)` 的 warn） |
| 开局闪一下交互按钮 | 配置漏了 `"hidden": true`，按钮先建出来才被业务第一帧收掉 |
| 按钮消失后动作还在持续触发 | 业务自己改了 `.touch-btn` 的 `style.display`：`display:none` 不保证释放指针捕获，触点残留。改用 `setActionButtonVisible` |
| 关掉暂停面板后交互按钮全冒出来 | 用 `setControlsVisible(true)` 顶替了单按钮显隐，或自己改 DOM 盖掉了 `is-hidden` |
| 隐藏 toggle 按钮后锁存还开着 | 设计如此 —— `latched` 是两端共享的语义状态，UI 可见性不动它。要退出锁存调 `setToggle(action, false)` |
| PC 上按不动某个动作 | 误以为 `setActionButtonVisible(false)` 会屏蔽键位而没写上下文判断 —— 它只管移动端按钮，PC 侧要业务自己判 |
| 手机上点 3D 物体没反应 | 触点被滑动区/摇杆区消费（设计如此）。需要点选的玩法要把点选目标做成动作按钮，或限定未被消费的区域 |

## 反模式

- ❌ `if (isMobile) { ... } else { ... }` 出现在玩法逻辑里 —— 玩法只读语义接口，PC 与移动端走同一条路径。
- ❌ 为移动端单独写一套「移动速度更快 / 跳跃更高」的数值 —— 那是数值配置的事，不是输入分支。
- ❌ 把虚拟控件做成 DOM 面板的一部分（`createButton` 之类）再自己接事件 —— 会与触点仲裁抢所有权。
  玩法按钮属于输入层，界面按钮属于 UI 层，两者不要混。
- ❌ 用 `setTimeout` 给按钮做「长按连发」而不检查触点是否还在同一控件上 —— 触点抬起/滑走必须停。
- ❌ 把移动端控件写进 `configs/`，让它出现在玩家的参数面板里。
- ❌ `document.querySelector('.touch-btn[data-action=…]')` 自己改 `display` / `textContent` ——
  绕过了隐藏时的触点清理，也把内部 class 约定变成业务依赖。走 `setActionButtonVisible` / `setActionLabel`。

## 设备遮挡与回归补验

- `?launchPlatform=mobile` 仅强制输入分支，不模拟真实刘海、宿主操作区或老 WebView。设备遮挡按 `${CRAFT_CONTEXT_DIR}/skills/resolution-adaptation/references/device-safe-area.md` 处理。
- 适配位置改变后检查实际命中区：按钮中心/边缘可点，摇杆拖出后松手不残留；不要只核对图标位置。
- 同一会话中转屏/折叠、开关弹窗再操作，检查控件与玩法区域不被遮挡、触点仲裁和暂停恢复仍正常。沿用已有语义输入和显隐 API，不另建监听。
- 选中边框先区分调试热区、触摸高亮和键盘焦点；按控件定向处理，保留必要的 focus-visible 反馈。
- 收到 QA 回归异常时按 [移动端兼容性 QA](../../mobile-compat-qa/SKILL.md) 处理，按原问题 ID 与验证版本记录；本地输入验收通过不等于真机 QA 通过。

按本次支持渠道和改动选择以下相关场景，不因普通无关修改重跑全量矩阵。每项记录已执行、未执行或不适用及原因：

| 场景 | 补验对象与结论边界 |
|---|---|
| 宿主返回等控件覆盖 | 按钮完整热区、展示型 HUD 与 Canvas HUD 均不被挡，背景仍铺满；记录真实宿主及遮挡依据，依据缺失不写安全区全通过 |
| 方向提示、退出确认覆盖及返回 | 检查残留移动/开火、重复音频与异常计时；无可观察结果或缺少宿主活跃通知时保留未验证，不只看是否重载 |
| 小尺寸或父层变换 | 按 `input-config.md` 核对最终尺寸、边缘命中与相邻误触，最外层缩放/旋转未知时保留对应范围 |
| 浏览器手势 | 游戏拖动不被滚动/缩放抢占，正常滚动区域仍可用；pointer/touch/mouse 不重复触发，取消后输入归零 |
| 首次音频、静音与恢复 | 依据 `web-audio.md` 检查播放被拒、静音保持、重试与恢复，玩法/ready 不受阻；不将单设备结果扩大到全部 WebView |
| 内部 HUD、面板与动态控件 | 检查互压、关键玩法区域和透明区域抢触摸；弹窗开关、动态文字及面板打开时转屏后，视觉与输入均正常，不只靠截图 |
| 后台、锁屏、重入与资源失败 | 按 [生命周期](../../mobile-compat-qa/references/web-lifecycle.md) 核对输入释放、时间跳变、重复循环/音轨和失败重试；仅对可观察路径作结论 |
| WebGL 运行中断 | 适用项目核对引擎恢复或可读提示与可控重试，以及业务状态；未实际触发不写已通过 |
| 性能故障或目标 | 按 [性能](../../mobile-compat-qa/references/web-performance.md) 比较同场景指标及持续运行，不以平均 FPS 或代码改动推断已改善 |
| 合规表单与软键盘 | 仅在当前功能规则允许且实际存在时，按 [软键盘与表单](../../mobile-compat-qa/references/web-form-input.md) 检查组合输入、提交/取消、快捷键门控及收起后的状态恢复；无合规场景标不适用 |

证据写入已有问题记录或交付说明：注明游戏版本、实际机型/系统、浏览器或 App/宿主及可取得的内核版本、屏幕/容器尺寸和相关显示状态、覆盖页面与操作、观察结果及证据、未验证或受阻范围；未知项标未知。按实际渠道选择手机浏览器、App WebView 与 PC 回归。

与故障相关时补冷/热启动、网络/缓存、场景、逻辑/CSS/backing 尺寸、DPR、画质、重复次数与运行时长；持续和重复验证按问题安排，不统一要求固定次数或时长。最低支持版本、低端机范围及热区/性能阈值须有已确认目标。规则更新完成、游戏本地验证和目标宿主真机通过分别陈述，已有人工 QA 证据仅用于其实际版本与范围。

### 浮动摇杆回归

- 在触发区中心、边缘分别按下，底盘中心与落点重合，按下瞬间轴为零；顶部 35% 与右半屏按下不激活摇杆。
- 第一指拖动时第二指在区内按下、移动、抬起，原点和底盘均不跳动；右侧按钮仍可独立操作。
- 拖出区域后松手、pointercancel、lostpointercapture、失焦均归零；再次按下使用新的落点。
- 在带偏移、缩放的 UI 容器中检查落点对齐；底盘超出区域的装饰不可扩大触发范围。
