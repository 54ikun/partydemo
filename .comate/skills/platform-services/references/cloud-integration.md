
# 云存档与云排行榜接线

## 安装

在 `${CRAFT_PROJECT_DIR}` 中检查已使用的服务。已有 `1.0.0` 工程保持原服务，除非明确迁移；禁止同一工程混用新旧服务实现。同时需要联机时另读本技能 multiplayer.md，复用唯一身份接收者。

一次只传这次要用的模块名：

| `--modules` | 装什么 | 不装什么 |
|---|---|---|
| `identity` | 身份 | 排行榜、云存档、联机 |
| `leaderboard` | 排行榜，并带上身份文件 | 云存档、联机 |
| `save` | 云存档，并带上身份文件 | 排行榜、联机 |

身份文件是这三项的请求底座，所以后两个模块各自带上它。身份文件是 `platform-service.mjs`/`.d.mts` 和 `identity/`（含 QQ 轻游 SDK）。带上身份不等于把三项能力装在一起。不传 `--modules` 时只装 `identity`。

安装目录顶层的文件是业务 import 的入口；`identity/` 是内部实现，业务不要直接 import。

```
node "${CRAFT_SKILL_DIR}/scripts/install.mjs" --project "${CRAFT_PROJECT_DIR}" --modules leaderboard
```

把 `leaderboard` 换成实际需要的那一个名字。不要把用不到的名字写进同一次 `--modules`。

安装器复制 `assets/modules/` 到 `src/skill-modules/platform-services/`，在 `installed.json` 记录版本与已装模块。不要安装到 `runtime/`，不要直接 import Skill 目录。

## 修改与重装

安装后的文件归工程所有。保留身份、重试和请求封装的边界行为。

每次安装都会把已装模块连同本次模块一起覆盖为当前版本，哪怕这次只装 `save`。内容和当前版本不同的文件，安装器会先备份为同目录的 `<文件名>.previous`，并输出 `[skill] BACKUP <路径>`。看到这行后：

1. 读 `.previous`、新装的文件，以及业务里对它的调用，找出项目侧的改动。只是旧版本、没有项目改动时，直接删除备份。
2. 按项目实际代码把这些改动改进新版本文件。新版本接口变了就按新接口改，不要把旧文件整份换回去。
3. 构建通过后删除 `.previous`。

上次的 `.previous` 还在、本次又要覆盖同一文件时，安装器报 `Unmerged backup` 并且不写任何文件。先按上面三步处理完再重装，这不算安装失败。

## 接线

1.1.0 模板会在 QQ 轻游启动时初始化随包的身份服务，已安装的云服务共用该实例。

先读这次装出来的声明：身份、排行榜、云存档读对应 `.d.mts`。再读 `api_reference.md`。装了 `leaderboard` 时再读 `leaderboard_playbook.md`。

装上身份文件之后：

1. 从项目内 `platform-service.mjs` 导入 `getPlatformService` 或 `PlatformServiceManager`，使用同一服务实例。
2. 在任何可能触发 `markReady()` 的入口之前调用 `void service.init()`。**装了 `leaderboard` 或 `save` 时**用 `getPlatformService({ initTimeoutMs: 20000 }).init()`（手 Q 换票常超过默认 5s；身份未就绪时排行会不可用，存档会静默走本地）。它只挂身份监听或启动 QQ 换票，不向父页面发送消息。`ready` 只由预览桥在首帧后发送。
3. 不等待 `whenReady()`、云存档或建房结果才触发预览 `ready`。
4. 在游戏入口的 HMR 清理/页面销毁中处理服务生命周期。预览桥不负责服务初始化或释放。

QQ 轻游不需要另外接线。Craft 同步到 QQ 时在游戏 URL 上追加 `api`、`app_id`、`qq_test`（如 `index.html?api=https%3A%2F%2Fdev.craft.qq.com&app_id=<id>&qq_test=1`）。URL 带 `qq_test` 时，同一个 `init()` 从 URL 读这三项，按需加载随包的 QQ SDK，用 `login()` 拿到的 `game_token` 换平台 session（请求体带 `app_id` 和数字 `qq_test`，不带 `game_id`），过期前自动重新登录换票。`api` 只接受 `craft.qq.com` 及其子域。不要在 `index.html` 写运行时配置或加 SDK `<script>`，不要装 npm 包，不要自己调 `qqAiGameSdk.login()` 或 `/api/auth/qq-game-session`。QQ 下 `getPlayerId()` 是 gopenid；昵称默认 `用户` + gopenid 后 6 位，游戏内有自己的昵称时把它作为 `report(score, playerName)` 的第二个参数传入。榜单高亮自己用 `getPlayerId()` 比对，不要用昵称。

只在装了对应模块时继续：

- `leaderboard`：用 `createLeaderboard({ service })` 或 `LeaderboardManager`。参数以声明为准；写法与面板时序见 `leaderboard_playbook.md`。
- `save`：用 `createSaveManager({ service })` 或 `SaveManager`。保留存档键、冲突令牌、错误降级规则。首次云读档前先 `whenReady()` 并确认 `isReady()` 为真；身份稍后变为 `active` 时再读一次云端。用户要云存档时，`OK` + `source === 'local'` 不算成功；重试云读写前也要确认身份就绪，`noop` 下等待迟到身份或由玩家重新加载游戏。

不要为了接入某一项去安装或接线另外两项。不要为了接入服务覆盖玩法、场景、配置或预览桥。不记录身份 token。

## 验收

验证构建、宿主身份消息、token 刷新，以及这次实际安装的那一项调用和无宿主时降级。确认身份监听早于 ready，且退出/热更新后无重复监听。项目脱离 上下文目录 后应仍可构建。

装了 `save` 时必须再走一遍下面这条，验收终点是「玩家能接着玩」，不是日志里出现读取成功：

1. 入口 `initTimeoutMs` ≥ 20000；首次云 `load` 在 `whenReady` 后确认 `isReady()` 为真，或身份变 `active` 后再读；
2. 产生一段进度（通关、解锁、加分都算）；
3. 确认写入回 `result === 'OK'` 且 `source === 'cloud'`。`source === 'local'` 只是写进了本机，不算云存档通过；
4. 重新加载页面；
5. 确认读回同一份进度；
6. **点进这段进度解锁出来的内容**，确认按钮可点、星级/数值/「继续游戏」入口都用的是恢复后的值。

第 6 步是重点：读档成功但界面没跟着重建时，前面全绿，玩家仍然要从头玩。手 Q 真机跨设备同步成功前标「未验证」。

装了 `leaderboard` 时按 `leaderboard_playbook.md` 验收：

1. 入口 `initTimeoutMs` ≥ 20000，且未阻塞 `ready`；
2. `configure` / `report` / `query`（及用到的 `updateDisplay` / `reportBatch`）带**同一个** `boardKey`；
3. 通关或结算后上报，Craft 预览里查榜能看到刚上报的成绩（或空榜文案，不是假数据）；
4. 排行面板：先 loading；身份未就绪时提供【重新加载游戏】，身份有效时查榜失败可重查；迟到 `active` 后打开的面板自动重查。恢复方式见 `leaderboard_playbook.md`；
5. 手 Q：真机打开排行面板成功前标「未验证」（本地与 Craft 预览不算手 Q 通过）。

本地验证时云存储、云排行榜或联机不可用，是因为没有真实宿主下发身份。这种情况把对应检查项标记为「未验证」，不要当作已通过。QQ 轻游路径只能在手 Q 容器里验证，本地与 Craft 预览一律标记「未验证」。


仅更新项目既有进度与验证记录，不依赖网页功能版本脚本。
