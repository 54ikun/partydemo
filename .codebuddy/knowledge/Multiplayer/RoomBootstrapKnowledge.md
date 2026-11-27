# 联机模式：只在 projectMultiplayer.json 声明，其余交给平台

> 只在两个时机读：写多人玩法前定声明；`create` 失败要读错误码。

## TL;DR：模式是"声明出来的"，不是"申请出来的"

- 多人玩法由工程根的 **`projectMultiplayer.json`** 声明：有哪些模式、怎么分队、最多几人。**这是唯一入口。**
- 固定版本的联机就绪依赖 Craft 准备该作品的 Fleet 和版本对应的 InGame GameMode。通过目标版本的模式查询确认准备完成后再开放开房。
- 运行时只传**模式短名**：`createRoom("duel")`。`create` **不接受** `max_players` / `faction_set` / `room_type` / `fleet_name` / `build_version` / `build_id` / `native_game_mode`。
- 所以：**开发者不用写平台模式名、不用预建、不用回查；玩家也不会看到任何"模式不存在/未就绪"的提示。** 没有"模式配置"这个开发环节。

Agent 侧的动作只有一件事：**把声明写对**。不查目录、不建模式、不验证 InGame、不碰 Fleet / Build / 壳版本、不写作者待办。

> JS3D：模式只描述 InGame 的阵营与容量；3D 分队、出生点、相机仍由玩法代码决定。

## 唯一声明文件：工程根 `projectMultiplayer.json`

```text
工程根/
├── projectMultiplayer.json      ← 模式/分队/人数，只此一处
├── package.json
├── src/
│   ├── platform.js              # 唯一 runtime-init 监听 + Room HTTP 封装
│   └── multiplayer.js           # 连接、状态监听与玩法
└── ds/
    ├── main.mjs                 # export const rooms = { <roomType>: RoomClass }
    └── rooms/
```

完整示例（两人对战 `duel` + 最多四人合作 `coop`，共用一个 Room 类，由 `this.multiplayer.mode` 区分规则）：

```json
{
  "schemaVersion": 1,
  "factionSets": {
    "twoSingles": {
      "teams": [{ "team": "side", "minPlayers": 1, "maxPlayers": 1, "quantity": 2, "minQuantity": 1 }],
      "teamOverall": { "minTotalPlayers": 1, "totalPlayers": 2 },
      "desc": "两人分别占一队"
    },
    "party": {
      "teams": [{ "team": "players", "minPlayers": 1, "maxPlayers": 4, "quantity": 1 }],
      "teamOverall": { "minTotalPlayers": 1, "totalPlayers": 4 }
    }
  },
  "gameModes": {
    "duel": { "factionSet": "twoSingles", "roomType": "sync" },
    "coop": { "factionSet": "party",      "roomType": "sync" }
  }
}
```

三人同桌（斗地主一类）就这么写：

```json
{
  "schemaVersion": 1,
  "factionSets": {
    "table3": {
      "teams": [{ "team": "players", "minPlayers": 1, "maxPlayers": 3, "quantity": 1 }],
      "teamOverall": { "minTotalPlayers": 1, "totalPlayers": 3 },
      "desc": "三人同桌"
    }
  },
  "gameModes": { "ddz": { "factionSet": "table3", "roomType": "table" } }
}
```

三段各管什么：

| 位置 | 作用 | 约束 |
|---|---|---|
| `schemaVersion` | 固定 `1` | — |
| `factionSets` | 分队与容量模板，可被多个模式复用 | `teams` 不能为空 |
| `gameModes` | **键就是客户端短名** | 每项只能有 `factionSet` + `roomType`；`factionSet` 引用本文件键；`roomType` 必须等于 `ds/main.mjs` 的 `rooms` 键 |

`factionSets` 字段：

| 字段 | 含义 |
|---|---|
| `teams[].quantity` / `maxPlayers` / `minPlayers` / `minQuantity` | 这类队伍几个 / 每队人数上限 / 每队下限 / 最少几队（缺省 1） |
| `lobbyTeams` | 大厅分队，省略时按 `teams` 补齐 |
| `teamOverall.totalPlayers` | **整局人数上限**，省略时取队伍容量与大厅容量的较小值 |
| `teamOverall.minTotalPlayers` | 整局最低人数，缺省 1 |
| `autoMerging` / `fillingDuration` / `manualFillingDuration` / `manualFilling` | 补员参数，单位秒、0–3600；`autoMerging` 缺省 `true` |
| `desc` | 可选，≤1024 字节 |

硬限制：整局容量 **1–64**；单队 `maxPlayers` **≤ 50**；声明 **≤ 1 MiB**（完整快照 ≤ 64 MiB）；模式名/队伍安排名/队伍名/Room 名必须**字母开头、只用字母数字下划线、≤64 字符**；**不接受未知字段和重复 JSON 键**；顶层只能是 `schemaVersion` / `factionSets` / `gameModes`。

**不要写**：`fleets`、`fleet`、壳版本、`build_id`、`factionSetName`、平台模式路径、任何客户端人数副本。这些全部由 Craft 可信后台决定。

两条容易踩的语义：

- 手动开房是"第一个人先建"，所以 `minTotalPlayers` 一般填 1；**它只是开房门槛，不是"人齐了才开局"**。开局时机由 DS 判断。
- 当前声明**不支持自动匹配**：`list-gamemodes` 的 `matching_enabled` 恒 `false`，`match-start` 返回 `MATCH_UNAVAILABLE`。不要生成"自动匹配"按钮。

## 运行时怎么用（三行）

```js
createRoom("duel")         // 只传短名，可选 title
const { items } = await listRooms("duel") // Room HTTP 的 data.items，渲染房间列表
joinRoom(room_id)          // 拿到 connect 后 joinById(connect.room_id)
```

人数和阵营只在工程根声明，Fleet 与壳版本由平台选择，**客户端没有任何一份"人数设置"**；DS 也不写 `maxClients`（壳按声明容量固定）。

列表成功返回空 items 才显示暂无房间；缺字段或请求失败要显示错误。固定版本联调时由第二个身份在同版同模式下确认能看到房间、点列表加入同一 DS Room。

## 旧工程迁移提示

将旧工程的客户端与 DS 接入迁到本页协议，保留玩法规则，重新打包并打开新的固定版本。用 list-gamemodes 核对返回的短名、Room 类型和人数与本版声明一致。若仍显示旧模式（例如 `/{app_id}/xxx` 或 `PVE_*`），先停止测试并核对父页加载的 version_id。旧房通过原版本恢复，不把旧房配置带进新版本。

## 三个会被反复问的问题

**1）模式格式在哪？** 就在上面这张表和 §2.1 示例里。协议**没有**附 JSON Schema 文件，规则是文字约束 + 平台校验；写错的表现是打包准备失败或 `INVALID_ARGUMENT`，不会静默生效。

**2）模式"已经被创建过"怎么办？** 不用管。平台按**固定版本**幂等：按固定版本快照创建或核对 Fleet，再准备并绑定模式；重试沿用首次意图、读回确认、**不重复创建**；每个已发布版本的映射都保留，新版本不改旧房的配置或代码。同一版本重复打包不会再产生第二份。**改声明就要重新打包**（旧房仍跑旧版本）。"同名模式但声明内容变了怎么处理"协议未写明——**这不影响生成**，Agent 不需要知道，也不要据此设计任何分支。

**3）加在哪个文件？** 只有工程根 `projectMultiplayer.json`。`ds/` 里不复制一份（壳只物化 `ds/`，读不到根声明；DS 用 `this.multiplayer` 拿本局模式），`src/` 里也不放（客户端只用短名）。

## 失败怎么读

| 结果码 | 含义 | 该怎么做 |
|---|---|---|
| `INVALID_ARGUMENT` | 参数不合法，或 `game_mode` 不在**本版本声明**里 | 改声明或改调用，别换名字试 |
| `DS_ALLOC_FAILED` | 版本没声明联机、准备任务未完成、快照不可用、DS 起不来 | 显示 message；"准备中"是正常等待，稍后重试；持续失败报平台问题 |
| `FORBIDDEN` | 联机上下文缺失/不匹配 | SDK 只补取一次同版本 `room_context`，仍拒就显示原因 |
| `AUTH_FAILED` | 运行凭据失效 | 等父页续签或让玩家重新进入 |
| `ALREADY_IN_ROOM` | 该账号还有旧房，响应带原 `room_id/version_id` | 恢复原版本或先退出，不要直接新建 |
| `NOT_FOUND` | 房不存在，或不属于当前版本 | 刷新列表 |
| `ROOM_FULL` / `ROOM_CLOSED` | 满房 / 已结束 | 留在大厅刷新 |
| `DS_QUOTA_EXCEEDED` | 作品存活对局达上限 | 去列表加入已有房，别立刻重试创建 |
| `MATCH_UNAVAILABLE` | 当前声明不支持自动匹配 | 用创建 / 列表 / 加入 |
| `INTERNAL_ERROR` | 内部错误 | 显示 message，允许稍后重试 |

开房会等 DS 就绪（约 30s），**超时不等于没建房**：保留同一意图重试，不要换模式、换版本或反复新建。

## 作废清单（上一版协议的遗留，出现即错）

- ❌ 查 `/api/room/list-gamemodes` 来"选"模式、判 `route_configured`、认 `GAMEMODE_NOT_READY`
- ❌ 调 `/api/creatorroom/add-gamemode` / `add-factionset`，或在交付说明里让作者去 InGame 建模式
- ❌ 把 `/{app_id}/xxx`、`PVE_*`、`PVP_*`、`COMM_10x10` 写进 `gameMode` / 声明 / 文档
- ❌ 在 `init` / `create` 里传 `max_players`、`faction_set`、`room_type`、fleet、build
- ❌ 从 URL、编辑器当前版本或"最新版本"猜 `version_id`；无固定版本的实时预览必须禁用联机
- ❌ 在 DS 里写 `maxClients`、调 `setSessionsProvider`、`new Server()` / `listen()`

`list-gamemodes` 仍然存在，但它只回答"当前固定版本准备了哪些模式"，是**展示**用的，不是配置接口，更不是选模式的依据。

## 交付自检

- [ ] 工程根有 `projectMultiplayer.json`：`schemaVersion: 1`，顶层只有 `schemaVersion` / `factionSets` / `gameModes`。
- [ ] 每个 `gameMode` 的 `roomType` 都能在 `ds/main.mjs` 的 `rooms` 里找到同名 key。
- [ ] `teamOverall.totalPlayers` 等于玩法人数；单队 ≤50；整局 ≤64；名称全部字母开头、≤64 字符。
- [ ] 客户端只传短名，没有 `max_players` / `faction_set` / `room_type` / fleet / build。
- [ ] 全工程 grep 不到 `PVE_`、`PVP_`、`/{app_id}/`、`route_configured`、`add-gamemode`、`creatorroom`。
- [ ] 失败文案只区分"准备中/稍后重试"与真实错误，**不含任何"请作者配置模式"的指引**。
