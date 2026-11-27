# 联网玩法入口

> 本文是联网需求的 **L1 路由**，只回答“是否需要联网、平台边界是什么、下一步读哪份文档”。
> 它不是某个游戏的实现范例，也不规定具体玩法协议。每个项目仍须依据策划案设计自己的状态 owner、同步契约和服务端裁决。
> 本文适用 3D 产线；同步层与维度无关，3D 相对 2D 的唯一实质差异（位姿多带 z + 朝向、收端插值）见 [StateSyncKnowledge](StateSyncKnowledge.md)。

## 按需阅读

命中联网需求时先读本文，然后只按当前工作下钻一层：

| 当前任务 | 下一份文档 |
|---|---|
| 判断本引擎撑不撑得住这个联机玩法（射击 / 格斗 / MMO 等） | 本文「能力边界与降级路由」节 |
| 集成模板、调用大厅/连接/同步 API | [MultiplayerManagerKnowledge](../Subsystems/Optional/MultiplayerManagerKnowledge.md) |
| 决定状态 owner、同步通道、权威边界、后加入恢复、3D 位姿同步 | [StateSyncKnowledge](StateSyncKnowledge.md) |
| 设计玩法 System、接线和跨场景生命周期 | [GameplaySystemKnowledge](GameplaySystemKnowledge.md) |
| 3D 远端对象收端插值（lerp / slerp）方法论 | [PoseInterpolationKnowledge](../3D/PoseInterpolationKnowledge.md) |
| 多人模式声明（`projectMultiplayer.json`）、开房失败定位（`INVALID_ARGUMENT` / `DS_ALLOC_FAILED`） | [RoomBootstrapKnowledge](RoomBootstrapKnowledge.md) |
| 编写或修改服务端 Room / Schema | [DS 协议](../../skills/platform-services/references/SERVER_GUIDE.md) |

禁止为了“了解全貌”一次性读取以上全部文档；进入对应设计或编码步骤时再读。

## 何时接入联网

策划案出现以下任一诉求时接入：

- 多人同房，玩家之间需要实时或回合制地相互感知。
- 跨端共享局面、行动顺序、胜负或合作进度。
- 房间列表、邀请、断线重连。

只有排行榜、云存档、分享等离线异步能力时不接入，分别使用对应可选子系统。

## 能力边界与降级路由（决定接入前先分诊）

「要不要联网」判定为要之后，**先过这张表判断本引擎撑不撑得住**，再决定怎么做。三档：**✅ 直接支持 / ⚠️ 降级支持（先与用户对齐再做）/ ❌ 架构不支持（给替代方向，不硬撑）**。

> ⚠️ **本表是「当前能力的快照」，不是永久宣判**。每个 ⚠️/❌ 都对应「今天这套架构做不到」；一旦联机能力扩展（平台加持久化 / 支持 AOI / 接帧同步 / 人数上限提升 / DS 能拿可信身份等），**必须回头把对应行升级并改话术**，否则会出现「已经支持了却还在劝退」的荒唐。下面的判断依据全部是本引擎既有硬约束（见「跨玩法硬约束」节与 [DS 协议](../../skills/platform-services/references/SERVER_GUIDE.md)）：上行单包 4KB、上行 ≤20Hz、单房 ≤64 人、**一房一进程一局、无持久世界**、DS 使用平台提供的 Colyseus 依赖和 Node 标准库，物理需按玩法实现、无匹配 / 无密码。

| 用户想做 | 核心诉求 | 判定 | 我们的正确形态 |
|---|---|---|---|
| 回合制 / 棋牌 / 桌游 / 军棋 | 状态权威 + 私密态 + 回合机 | ✅ 直接支持 | 最佳匹配，照 [StateSyncKnowledge](StateSyncKnowledge.md) 做 |
| 收集竞速 / 派对 / 合作解谜 | 连续态 + 弱裁决 | ✅ 直接支持 | 位姿走 `players[].data`，判定走根字段 |
| 小队实时对战（几人~几十人） | 高频位姿 + 权威判定 | ✅ 直接支持（贴上限） | 全房全量同步，实体数按压包取舍顺序压到几十以内 |
| **射击 / FPS / TPS** | 命中权威 + 延迟补偿 + 高频 | ⚠️ 降级支持 | **技能 / 投射物命中制**：客户端发「朝 X 方向开火」意图，DS 按**最小可验证约束**（射线起点+方向+目标可达性+射程 / CD，见 [StateSyncKnowledge](StateSyncKnowledge.md)）裁命中。**不做延迟补偿**（DS 无法回溯历史帧还原「打中那一刻」）。能做慢节奏 TPS / 技能命中 / 塔防射击，做不了 CS 级瞬狙手感——把这条风险写进策划案。 |
| **格斗 / 实时连招 / 动作对战** | 逐帧确定性 + 帧同步 + <50ms 手感 | ❌ 架构不支持 → 给替代 | 本引擎是**状态同步**架构，与帧同步 / rollback **互斥**，20Hz patch 给不了帧级手感。替代方向：**回合制 / ATB 指令战斗**——指令入队、DS 逐条裁决（复用 [StateSyncKnowledge](StateSyncKnowledge.md) 的回合状态机），把「实时连招」换成「策略 + 表现」。不硬撑实时格斗。 |
| **MMORPG / 开放大世界 / 万人同服** | 海量实体 + AOI + 持久世界 + 分服 | ❌ 架构不支持 → 给替代 | 平台是**单房单局、≤64 人、无持久世界**。替代方向：**大厅 + 小队副本 / 竞技场 / 分房玩法**——房间列表承载多房间，场景表现补「大世界感」，持久进度落到**云存档 / 排行榜**（局外异步子系统）。要真 MMO 需平台侧加持久化 + 分线分服，不在本引擎能力内。 |

**三档的处理动作：**

- **✅**：正常进开发编排。
- **⚠️**：**先与用户对齐降级形态**（说清「能做 X、做不到 Y」），把不做的那部分（如延迟补偿）作为**风险边界写进策划案**，再动手；不得默默按降级做而不告知。
- **❌**：**不生成硬撑的代码**；说明架构为何不匹配，**同时给替代方向**（不是单纯拒绝），引导到能做成的形态。用户坚持原形态时如实说明本引擎做不到、需要什么平台能力，不假装能做。

话术基调（**降级引导优先**）：先给「你想要的体验在我们这儿的正确形态」，再说「代价是放弃了什么」，把红线翻译成绿色通道。

## 平台边界

平台负责大厅与运行环境，项目只交付客户端 `src/` 和服端 `ds/`：

- 平台提供：InGame 大厅（创建/列表/加入/离开）、按本应用 GameMode 拉起 DS、端口分配、WebSocket 网关、Colyseus 运行时。`create` 必须带 `game_mode`——即工程根 `projectMultiplayer.json` 里 `gameModes` 的短名（如 `duel`），**不接受** `max_players` / `faction_set` / `room_type` / fleet / build。该字段只决定大厅容量和阵营，不决定 3D 场景里的队伍、相机或出生点。
- 项目实现：房间内玩法状态、规则、裁决、客户端表现与交互。
- 项目不得实现：独立服务监听、端口选择、房间列表存储、DS 鉴权或进程守护。

两条链路必须分开理解：

```text
Room HTTP：POST {api}/api/room/{create|list|join|leave|describe}
    create / join 返回 room_id 与 connect

DS 同步：wss://{gateway}/api/ds-proxy/{connect.port}?host={connect.host}
```

- HTTP 决定进入哪个平台房和 DS 进程；WebSocket 只负责进入后的玩法同步。
- `room_id` 是大厅 ID；连 DS 用 `connect.room_id`（`joinById`），不是 `room_id`，也不是 `game_mode`。
- 一个平台房对应一个 DS 进程。最后一人离开后由 DS 主动结束进程，原房号失效。

### 身份和联机票据

- 工程内 Room SDK 在预览桥首次发送 `ready` 前接入父页的 `runtime-init` 和 `session-token-refresh`。全工程共用一个消息接收者。工程已有身份监听时，把联机字段合入该接收者，由 Room SDK 读取同一份状态。初始化从父页取得 `api`、`app_id`、`player_id`、token、固定 `version_id` 和可选的 `room_context`。同版本续签更新 token 和随消息提供的新票据，版本与票据保存在页面内存中。
- Room SDK 使用固定 `version_id` 和 `room_context` 发起版本化的房间请求。有固定版本但缺票时调用 `/api/room/runtime-context` 补取。请求返回 `FORBIDDEN` 时在同版本补票重试一次。无固定版本时禁用联机，提示打包并打开固定版本试玩。联机身份和版本均取自父页，禁止从 URL 或缓存补填。大厅通过就绪检查后再开放创建、列表和加入，接线见 [工程内 Room SDK](../Subsystems/Optional/MultiplayerManagerKnowledge.md#启动接线)。

### 进入、重连和退出

- `createRoom(模式短名)` 或 `joinRoom(大厅 ID)` 成功后先记录返回的大厅 `room_id`。拿到有效连接票后调用 `connectDS(result)`，DS 连通才进入对局。
- HTTP 已占座但 DS 连接失败时留在大厅，显示原因并保留大厅 ID。对局中断线时也保留该 ID。普通重连在原固定版本调用 `joinRoom(room_id)` 取得新连接票，再调用 `connectDS(result)`。若玩法启用了 `allowReconnection`，保留窗口内使用 SDK 的 `reconnect`。
- 玩家放弃进房或主动退出时停止重连，先尝试关闭已有的 DS 连接，再调用 `leaveRoom(room_id)` 释放平台座位。DS 连接关闭失败时仍要调用平台退出。平台确认退出后清空大厅 ID，再允许开下一房。平台退出失败时保留 ID 并显示原因，供玩家重试。
- 收到 `ALREADY_IN_ROOM` 时在大厅提供「恢复原房」和「先退出」。恢复交给父页加载原房的固定版本，再由该版本加入。玩家选择先退出时，可直接使用响应中的原大厅 ID。操作细节见 [联机大厅规则](../../skills/platform-services/references/room-lobby.md)。

## 分层边界

```text
World / Object3D / UI 叠层：生命周期、输入、展示与装配
    ↓ 只调用玩法业务 System
玩法业务 System：本项目的状态、规则、联网契约与事件适配
    ↓ 只调用 Room SDK
Room SDK：跨玩法稳定的 Room HTTP 与 Colyseus 适配
```

- 世界装配层与 UI 不直接调用 `Room SDK`，不拼平台 URL，不接触 Colyseus。
- 玩法 System 不直接 import `@colyseus/sdk`，也不复制模板内部连接逻辑。
- `Room SDK` 不承载移动、命中、伤害、得分或胜负等项目规则。
- DS 与客户端不能共享源码模块；两端契约通过字段名和消息名一致维系。

## 项目联机契约

在对应玩法 System 或项目文档中明确本项目的联机约定：

1. 哪个 System 拥有本机状态与远端状态。
2. 每类数据属于本机即时状态、玩家连续态、房间权威状态还是一次性表现事件。
3. 哪些输入由客户端上报，DS 需要校验什么，最终结果由谁写入。
4. 后加入和重连如何获得当前完整局面。
5. 上报频率、字段精度、单包预算和人数上限。
6. 大厅、房间、对局、结算之间如何进入、退出和清理监听。
7. 大厅房间列表如何定时刷新（平台无推送，停留期间必须轮询）。

具体判定规则见 [StateSyncKnowledge](StateSyncKnowledge.md)；接线与生命周期见 [GameplaySystemKnowledge](GameplaySystemKnowledge.md)。

## 跨玩法硬约束

- 客户端固定使用模板锁定的 `@colyseus/sdk` 版本；禁止自行替换版本或使用原生 WebSocket。
- 使用工程已有包管理器安装固定版本 `@colyseus/sdk@0.17.43`。禁止写 stub/shim，也不要用 Vite alias 指向本地替身。
- DS 只能经网关连接，禁止直连 `connect.host:port`。
- 客户端到 DS 的上行单包上限为 4KB，按 UTF-8 **字节**计算，超限会以 code 1009 断连。下行大包应来自低频事件。
- 人数只有一个来源：声明的 `teamOverall.totalPlayers`（1–64，单队 ≤50）。客户端不传 `max_players`，DS 不写 `maxClients`；多留一份人数就会和声明打架。
- 大厅 `player_count` 按 InGame 账号计，同账号双开算 1。世界里的远端对象仍按 `sessionId` 各算一个，不要把双开合并成一个模型。
- DS 不信任客户端自报身份或结果；客户端只提交意图和自身连续态，权威结果由 DS 校验后产生。
- `evt` 是一次性消息，不能单独承载后加入或重连必须恢复的事实。

精确 API 行为由 [MultiplayerManagerKnowledge](../Subsystems/Optional/MultiplayerManagerKnowledge.md) 声明。DS 运行约束以 [DS 协议](../../skills/platform-services/references/SERVER_GUIDE.md) 为唯一事实源。
