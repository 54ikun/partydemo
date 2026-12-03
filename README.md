# Party Game · 独立维护版

基于原有派对游戏源码与素材的渐进式重构。原项目保持不变。保留 Three.js / TypeScript / Vite，去掉启动和构建对 Craft 工具链的要求。不是从零重写，也不是已完成全部遗留代码拆分的最终架构。

## 打开与运行

Windows 双击 `start.cmd`。它优先使用当前机器已安装的 WorkBuddy Node 22，否则使用 PATH 中的 Node。首次会安装锁定依赖，并在本机浏览器打开游戏。只监听 127.0.0.1，不向局域网暴露开发服务。

其他环境安装 Node.js >=22.12 后运行：

```sh
npm ci
npm start
```

默认端口 5174，被占用时 Vite 会选择下一个可用端口。关闭终端或按 Ctrl+C 停止。`dist/index.html` 不能直接双击运行，生产包也需要 HTTP 服务。

## 开发命令

- `npm run dev`：开发服务。
- `npm run check`：全部 Node 测试（含资源完整性、规则与网络集成）+ TypeScript 严格类型检查 + 生产构建。
- `npm run preview`：查看已经构建的 dist。
- `npm run test:smoke`：真实输入浏览器检查；先运行开发服务，默认本机 Edge、1280×720。支持 `GAME_URL`、`BROWSER_CHANNEL` 环境变量。截图保存到 test-results，不提交截图。
- `node tools/smoke-maps.mjs` 验证两张原版棋盘载入、掷骰分岔、大炮、血潮、沙虫、死亡复活和旧存档迁移。截图保存至 `test-results/`。
- `node tools/smoke-touch.mjs` 在手机尺寸下验证横竖屏、单指拖动、双指缩放、画质设置保存、触屏分岔和小游戏触控。

## 模块导航

- `src/main.ts`：仅启动应用和注册热更新清理。
- `src/app/`：应用生命周期、帧循环、场景环境、键盘与指针输入。
- `src/domain/`：不依赖 DOM / Three.js 的大厅参数、伤害、奖励与排名规则。`.mjs` 与相邻 `.d.mts` 是为了浏览器和现有 JavaScript DS 同时复用，不要求额外测试编译器。
- `src/game/`：已有棋盘、角色与 UI 实现；保留成熟视觉与交互，尚有大型控制器，不能视为完全纯净的领域分层。
- `src/minigames/`：小游戏插件框架。`sdk.ts` 是插件唯一契约，`registry.ts` 自动发现 `plugins/*/`，`host.ts` 负责生命周期、输入、计时、名次、镜头与资源释放，`kit/` 是可选的共用工具（如跑跳角色）。每款小游戏一个目录，互不引用，也不引用棋盘、UI 或联机代码。
- `src/infrastructure/assets/`：标准 GLTFLoader 适配；模型加载不再需要平台压缩纹理服务。
- `src/display/`：已有尺寸和 UI 层适配。
- `src/multiplayer/`：可选旧 Craft 联机适配，默认禁用。
- `ds/`：原联机服务源码与大厅规则兼容入口，仅作后续接线参考，不随本地 Vite 自动启动。
- `configs/game.json`：原基础玩法配置；大厅选定的回合/奖杯等规则在开始对局时覆盖这些默认值。
- `configs/assets.json`：四款角色模型与可选道具槽位。空道具槽采用程序生成的模型。
- `public/assets/characters/pummel-original/`：大眼、豆眼、纽扣眼和护目镜的蒙皮 GLB。替换文件时在 `configs/assets.json` 对应四个角色槽位维护路径。游戏通过 `src/game/lobbyCharacter.ts` 在大厅、棋盘和迷你游戏实例化同一套角色。
- `public/assets/maps/` 存放两张棋盘的场景 GLB 和大厅封面。`src/domain/maps/` 存放原场景的节点名称、坐标、邻接方向和机关绑定。`src/game/boardMaps.ts` 将导出数据接到单机棋盘。
- `vendor/lightgame/`：保留的原资源路径兼容工具，来源是原工程；不作为新增玩法依赖。
- `tests/`：不需要 WebGL 的 Node 内置测试。

## 新增和修改功能

1. 规则数值 / 伤害 / 奖励先在 domain 内实现，增加测试后由控制器调用；不要把 THREE、音效、DOM 引入 domain。
2. 新小游戏按下方「新增小游戏」做成独立插件，不修改宿主、棋盘或 UI。
3. 场景里的独占材质/几何体需要 dispose，共享角色网格、纹理不能由单局清理误释放。
4. UI 不要依靠每帧重建 DOM 展示计时；使用稳定节点和 textContent。
5. 新平台服务必须通过适配层，不向 domain 引入平台会话和网络请求。
6. 修改后先运行 check，再真实游玩受影响路径。CI 执行纯规则测试和构建，不代替 WebGL 和联机验收。

### 新增小游戏

新建 `src/minigames/plugins/<id>/`，目录名即 id（小写字母、数字、下划线），放两个文件：

- `manifest.ts`：`export default defineManifest({...})`，声明名称、图标、玩法目标、HUD 提示、`scoring`（`survival` 按淘汰先后，`score` 按分数）、时长、人数范围、轮换顺序 `order`、动作按钮 `actions`（如 `{ primary: '跳跃' }`）和默认镜头。只放数据，菜单阶段即被加载。
- `session.ts`：`export default defineSession((ctx) => ({ update, getPlayerPosition?, getCameraPose?, dispose? }))`。进局时才下载。

无需注册，开发服务热更新或重新构建后即进入轮换；`enabled: false` 可暂时下架。约定：

- 场景对象加到 `ctx.root`（场地本地坐标），其中网格自带的几何体与材质由宿主在局末释放；临时对象用 `ctx.disposeObject`。共享纹理从 `ctx.textures` 取用，勿释放。角色用 `ctx.spawnCharacter(id)`，由宿主释放。
- `update(dt, time, intents)` 中，`intents` 只含本机（将来含远端）玩家的移动方向与 `primary` / `secondary` 动作；`control === 'ai'` 的玩家由插件自己决策。键位：WASD/方向键移动，Space 为 primary，F/Shift 为 secondary；触屏按钮依 `actions` 自动生成。
- 淘汰调 `ctx.eliminate(id)`，计分调 `ctx.setScore(id, n)`，提前结束调 `ctx.finish()`。超时或生存模式只剩一人时宿主自动结算，名次规则在 `src/domain/minigame-ranking.mjs`，奖励仍由棋盘按名次发放。
- 随机数用 `ctx.random()`（每局种子），音效用 `ctx.sfx(name)`。不要导入 `src/game/` 下的控制器、UI 或 `sound`，否则失去独立性。
- 插件加载或运行出错时只记录错误并按当前状态结算本局，或移出轮换，不影响整场对局。

## 功能与限制

保留单机大厅、AI、棋盘道具与回合、两种 3D 小游戏、角色外观及动画检视、领奖台和浏览器本机存档。单机大厅可选原版海盗天堂和锈蚀废墟。

走到岔路时，点击棋盘上的数字标记，也可按对应数字键。金色虚线标出通向宝箱的推荐路线。点击「全局视角」或按 E 切换镜头。手机用单指拖动、双指缩放地图，小游戏使用左下角方向键和右下角跳跃键。电脑可拖动棋盘或用方向键、WASD 平移，滚轮缩放。

主菜单、棋盘和小游戏均可打开「设置」。画质控制 3D 渲染分辨率及实时阴影，自动模式在触屏设备上使用流畅画质。设置保存在当前浏览器。

独立版已接入第一阶段 Colyseus 权威大厅：在两个终端分别运行 `npm run server` 和 `npm run dev`，用多个窗口打开 `http://127.0.0.1:5174`，点击「联机」，创建房间后在其他窗口刷新并加入。支持独立席位、准备、规则、AI、角色资料、聊天、离开与房主转移。完整联机比赛仍拒绝开局，但已提供独立的第二阶段「棋盘移动联机测试」按钮：至少两名真人入座，无 AI、无站立成员，模式选棋盘，由房主启动。所有窗口载入大厅选定的真实地图，按席位顺序第一名玩家掷骰（服务器读取与单机相同的 2–8 点配置），按数字键或路线标记选择服务器提供的分岔，其他窗口只观察。每 250ms 最多推进一条边，首次落点后停止，不轮转、不结算格子、道具或小游戏；当前起始钥匙为零，因此收费大炮不开放。退出按钮离开房间；任意真人断线会终止实验，仍连接的窗口返回大厅。位置直接投影快照，尚未加入平滑移动/骰子动画。单机玩法不受影响。服务端未启动时大厅会显示连接失败，不会伪造房间。

`npm run test:network` 启动临时服务并验证真实 WebSocket 双客户端；`npm run test:network-ui` 需要上述两个服务已运行，验证两个独立浏览器上下文的大厅操作；`npm run check` 包含规则、协议、网络集成测试及构建。开发服务器固定 5174，端口冲突直接报错，避免代理来源白名单与窗口地址不一致。

首阶段边界：`src/domain/network-lobby.mjs` 是无 DOM / Three.js / Colyseus 的纯大厅核心；`src/domain/network-protocol.mjs` 提供版本、序号、大小与限速校验；`ds/standalone.mjs` 只负责 Colyseus 接入与服务端身份绑定；`src/multiplayer/standaloneSession.ts` 封装连接及生命周期。当前大厅使用可靠消息全量快照，非高频战斗同步，不将 JSON 快照方案直接推广到实时小游戏。

未来部署沿用相同网络协议，可通过 `VITE_COLYSEUS_ENDPOINT` 配置 ws/wss 地址（构建时生效），或由反向代理将 `/network` 转发到服务端。当前服务端仅允许回环地址，采用临时访客身份，断线后席位不保留；公网启用前须在 `onAuth` 边界接入可信认证、房间访问控制，补齐 HTTP/WebSocket 来源策略、资源配额、TLS 和部署测试。`COLYSEUS_PORT` 可改服务端端口（需同步修改 Vite 代理），`COLYSEUS_ORIGINS` 配置允许的浏览器来源。客户端自报身份永远不作为可信玩家 ID。

旧 Craft 联机适配与 `ds/main.mjs` 仅保留参考；只有 `VITE_ENABLE_CRAFT_ONLINE=true` 才使用该链路，独立大厅不伪造 Craft runtime 或平台连接票。旧 DS 规则与当前棋盘和小游戏不一致，不作为当前玩法服务端。

第二阶段核心：`src/domain/network-board.mjs` 提供与 DOM/Three.js/Colyseus 无关的移动状态机和可注入随机/时钟，`network-session.mjs` 编排大厅及实验生命周期，`BoardController` 只投影快照并转发操作，不运行本地 AI/计时/格子结算。快照增加 `board.version=1`，旧大厅协议保持版本 1。`npm run test:network-board` 在服务已启动时验证两张地图双窗口掷骰、分岔和落点一致。

后续切片：将纯核心扩展为与单机共用的完整回合模型，再迁移格子、道具和机关，处理宝箱/死神/大炮等中途选择与落点结算；随后拆出加农炮圈与碎裂方块的纯模拟，接入服务端固定步长与客户端表现。每个切片保持原单机回归通过，再开放对应联机能力。

素材已经本地化；开发依赖首次安装需要联网。未验证所有浏览器、手机设备、每件道具及长时间显存稳定性。新增 KTX2/Draco 等压缩资源需要单独配置加载器，现有标准角色 GLB 不需要这些插件。

## 手机 H5 阶段 A

最终目标为手机浏览器 H5 点击即玩，不默认安装包。当前只完成阶段 A，不扩展 P2P、完整网络玩法或云部署。

- 入口先显示轻 DOM，点击「进入游戏」才动态下载游戏、Three.js 和 CSS；小游戏引擎进局时加载，Meshopt 解码器仅移动地图需要时加载。启动代码 60 秒超时可重新加载；地图及角色准备 90 秒超时后可以重试或退出。加载显示真实地图下载字节（无总长时不虚构下载百分比），阶段百分比不代表下载百分比；下载完成仍需解码/角色准备。
- 两张原始 GLB 保留。触屏设备只请求当前地图的 `.mobile.glb`，不会并行下载另一张。使用 `npm run assets:mobile` 从原始文件生成无损 `EXT_meshopt_compression` 资源，无外部解码服务。`pirate` 为 38,846,492 → 16,930,504 字节，`rusty-ruins` 为 28,945,432 → 13,650,940 字节。所有场景、材质、贴图、顶点和索引保留；Node 测试解码后逐字节校验。**这减少传输体积，不减少三角形、解码后内存或 GPU 负担**，不等同于已做 LOD/真机性能达标。
- 退出中止地图请求、释放本次资源并使请求代号失效；旧解析即使返回也不得重新进局。失败页直接重试，亦可退出回菜单；不会以空地图充当成功。
- `viewport-fit=cover` 和安全区 inset 约束整个画布/UI 共用容器，保持棋盘标记坐标一致。隐藏、失焦和 pagehide 清理键盘/触摸捕获与音频，返回后显式点击继续、重置帧时钟而不补步。不会暂停服务器，也不添加断线保席/重连。WebGL context loss 停止绘制并提供重新加载；即使 restored 仍明确要求重载，不承诺无损恢复局面。
- `npm run test:stage-a`（先启动开发服务）验证轻入口、菜单不加载地图、503 重试、取消旧请求、两图移动加载、横竖屏、安全区容器尺寸、生命周期与 context loss。现有浏览器脚本已适配新增入口按钮。
- 验证仅为本机 Edge/Chromium 桌面与手机尺寸/触摸模拟，**没有 Android/iPhone 真机测试，也没有 30 分钟稳定性验收**。弱网峰值内存、iOS WebGL 恢复、刘海/浏览器工具栏和音频策略仍需真机验证；完整权威网络玩法及素材许可问题仍沿用原有限制。

## 后续重构重点

继续按行为测试保护下的垂直切片拆出棋盘回合状态机、道具系统、存档 schema 与视图投影；再决定独立联机的权威规则模型。不要在没有回归测试时一次性替换整个渲染器或 UI 框架。

## 素材来源

四款原版角色来自本机《揍击派对》`sharedassets0.assets`。大眼、豆眼、纽扣眼、护目镜的资源 ID 分别为 128、155、118、122。GLB 保留网格、UV、41 根骨骼和蒙皮。身体材质标为 `body`，方便独立换阵营色。原游戏的专用眼睛着色效果未转换。

### 原版角色动作

从原版导入的动作保存在同目录的 `motions.json`。导出工具读取 `IdleStandingAvatar` 的骨骼路径映射，以及 `AnimationClip` 的稀疏三次曲线和常量。它用蒙皮绑定矩阵转换 Unity 和 Blender GLB 的骨骼轴，四款角色共用一份动作。检视台可预览棋盘行走、掷骰跳、小游戏跑跳，以及原版持握与使用姿态。默认待机使用 `src/game/skeletonAnimations.ts` 中的呼吸动作。

- **棋盘**使用 `sharedassets0.assets` 的 `BoardAC`（282）。其移动混合树包含前进 `JogForward`（201）和五个侧步、后退动作。普通前进用约 0.817 秒的 `JogForward`，状态倍率 1.1，两次 `PlayerStep` 事件位于源片段约 0.190 和 0.596 秒。原版 `BoardPlayer.StartMove` 聚合连续格子，按样条加速、沿切线转身，并用向下射线贴地。网页的世界位移继续由棋盘路径和避让负责。
- **跳跃**在原版棋盘上分为掷骰 `DiceJump`（213）和机关抛射。前者在 `PlayerJumpPeek` 事件显示点数，源片段事件约 0.646 秒。小游戏由 `CharacterMover` 负责速度、重力、起跳和碰撞，用 `resources.assets` 的 `Running`（759）及 `Jump`（775）。网页用小游戏位置计算起跳高度，骨骼片段负责身体姿态。
- **道具**的 `Item.Setup` 根据 `heldBone` 和局部偏移附加手持预制体，之后进入瞄准。确认使用时扣库存，取消会拆掉道具且不扣库存。释放与命中依道具区分，例如拳击手套脱离手部后飞至碰撞点，再结算伤害。破坏球在开始摆动约 0.70 秒时命中，约 1.47 秒时结束。网页检视台已能播放持道具和使用姿态，棋盘道具仍由现有的背包、选目标和特效逻辑驱动。

`sharedassets0.assets` 的 `ItemDetails` 保存各道具的实际挂点。拳套（1265）、磁铁（1268）、霰弹枪（1270）和破坏球（1273）挂右手，急救包（1267）和战术仙人掌（1272）挂左手。火箭（1269）用独立的骑乘对象，交换门（1271）用独立的场景效果。霰弹枪使用姿态和枪口效果由棋盘的使用逻辑一起启动，不能用同名动作上的小游戏事件代替棋盘结算。

使用 Python、UnityPy 和 NumPy 从已安装版本重新导出。

```sh
python tools/extract-pummel-animations.py "path/to/PummelParty_Data" .
```

### 原版棋盘

源文件来自本机《揍击派对》的 Unity 2017.4.0f1 安装。`globalgamemanagers` 中的 BuildSettings 将 `PirateMap_Scene` 映射到 `level5`，将 `PostApocMap_Scene` 映射到 `level4`。导出工具沿 `BoardWorld` 找到场景网格、材质和贴图，沿 `BoardSquares` 读取有效 `BoardNode`，并在两份数据中使用同一坐标变换。海盗图旧路径组 `OldSpaces` 中有 49 个停用节点。

- **海盗天堂**有 71 个有效节点、75 条步行连接、1 条大炮连接和 2 个墓地。大炮站支付 10 把钥匙，跨海传送不额外消耗骰点。吊机和炸药在落格时造成 7–8 点伤害。两个事件格触发血潮，持续到计数在整轮边界归零，低地玩家在回合开始时受到 5–6 点伤害。
- **锈蚀废墟**有 60 个有效节点、64 条步行连接和 2 个墓地。捕兽夹和长矛各绑定 4 个格子，落格造成 7–8 点伤害。3 个事件格会唤起沙虫，触发时及该轮剩余玩家回合开始时造成 5–6 点伤害。
- **通用规则**采用原版分岔、大奖格 10 钥匙、大治疗格 10 HP 和 40 钥匙换圣杯。宝箱从离全员较远的 15 个合法位置中选取，死亡从距宝箱较远的墓地复活。骰子、武器补给、小游戏、结算和 AI 使用项目现有系统。

可使用 Python 3.12、UnityPy 1.25.4、NumPy 和 Pillow 重新导出。第一项路径指向原版安装的 `PummelParty_Data`，第二项为当前项目根目录。

```sh
python tools/extract-pummel-maps.py "path/to/PummelParty_Data" .
```

Three.js 使用本项目灯光、格子图标和音效。水面着色、吊机和沙虫动作由浏览器重建，场景中动态角色采用静态姿态。原有 24 格存档会保留回合、角色、钥匙、道具和圣杯，棋子移到所选地图的原版起点，重新安排棋盘上的宝箱和补给。原项目程序化纹理、音效和 SVG 继续用于共用界面及小游戏。公开发布前请核对素材许可。
