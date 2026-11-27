# 联网玩法 System 接线

> 仅在架构阶段确定联网模块边界，或在 System / 场景装配阶段接线时读取。
> 本文约束职责和生命周期，不提供某个游戏的业务实现。适用 3D 产线；接线时序与维度无关。

## 职责分层

联网项目仍遵守普通项目的 System / UI / 场景装配分层：

```text
World / Object3D 装配 + UI 叠层
  ↓ 玩法业务 API 与业务事件
联网玩法 System
  ↓ Room SDK 公共 API
平台 Room HTTP + Colyseus
```

### 世界装配 / UI

- 场景装配层只装配玩法 System、UI、输入和生命周期，不直接 import `Room SDK`。
- UI 只调用架构登记的玩法 System API、监听登记的业务事件，不直接监听 Colyseus。
- 大厅列表、进入房间、准备、对局、结算等行为也应由业务 System 对平台结果做语义适配，再提供给世界装配层 / UI。

### 联网玩法 System

- 拥有本机业务状态、远端状态镜像、房间阶段和项目级联网契约。
- 调用 Room SDK 的大厅接口，并管理玩法消息和状态监听。
- 把 Room 消息和 Schema 字段变化转换为项目自己的业务事件。
- 对外隐藏 `room_id`、Colyseus Room、原始平台结果体和传输字段。
- 提供进入、退出、重绑、查询和玩法动作等公开能力；命名由当前策划与架构决定。

### Room SDK

- 只负责跨玩法稳定能力：Room HTTP、DS 连接、通道编解码与连接状态。
- 不增加当前项目的实体、规则、胜负、资源或表现逻辑。
- 模板 API 见 [Room SDK](../Subsystems/Optional/MultiplayerManagerKnowledge.md)。

## 进入房间的固定顺序

玩法 System 的进入流程必须遵守：

1. 清理旧连接的监听和临时状态。
2. 调用 createRoom(短名) 或 joinRoom(大厅 ID)，检查结果和连接票。HTTP 成功后调用 connectDS。
3. DS 连通后立即在新 Room 上安装消息、断线和 Schema 监听，从当前 state 回填。玩家容器用条目增删与字段监听，晚加入和重连也能从当前状态重建。
4. 两阶段任一步失败都留在大厅。已有占座时保留大厅 ID，重连同一房或由玩家明确放弃并调用 leaveRoom。退出失败要保留房号并显示原因。

JSON 字符串根字段里任一子值变化都会触发整字段的 `字段 listen`。由某个子值派生的一次性业务事件（换关、开门、重置位置）必须先比对旧值，只在变化时发；否则 Scene 会被反复重置，玩家表现为不停瞬回出生点。

大厅轮询同样由对应业务 System 管理（**必做，不是可选**）：

- 平台 `listRooms()` 只是快照、无推送；大厅停留期间必须定时轮询（建议 2~3 秒），不能只在进入时拉一次。
- 进入大厅立即拉一次，再启动定时器；离开大厅 / 销毁时必须停表并解绑，防泄漏。
- 轮询需防重入（上一拍未完成则跳过本拍）；失败显示原因并保留上一次列表，不把失败显示成空列表。
- 用稳定签名（如房号、标题、人数与状态拼接）比对，未变化则不重建 UI，避免闪烁和点击目标被销毁。
- 世界装配层只渲染 System 产出的列表结果，不自己直接 `listRooms()`。
- ROOM_FULL / NOT_FOUND 刷新列表。DS 连接失败按上述占座流程处理。无有效平台上下文时禁用联机入口并说明原因。
- ALREADY_IN_ROOM 时留在大厅，提供「恢复原房」和「先退出」。恢复由父页加载原版本后加入原房。
- `INVALID_ARGUMENT` 是短名不在本版本声明里（改声明，不要换名字试）；`DS_ALLOC_FAILED` 说明准备未完成或 DS 起不来，停在大厅叠层提示稍后重试；`DS_QUOTA_EXCEEDED` 引导加入列表里的房。
- 列表渲染全部房间，满员标「已满」。禁止滤掉满员房。空列表也要刷新 UI。

## 跨场景 生命周期

Room 监听由玩法 System 持有，Scene 只订阅业务事件并在销毁时对称解绑。跨场景保留房间时，复用同一 System 和 Room，避免重复订阅。

退出时停止轮询与重连，解绑 Room 和 Schema 监听，先关闭 Colyseus 连接，再调用平台 leaveRoom(大厅 ID)。平台退出确认后才允许开下一房。

## 架构与配置归属

在现有设计或实现中明确：

- 联网玩法 System 的职责、状态 owner、生命周期和配置文件；
- 世界装配层 / UI 对该 System 的能力依赖；
- System 对模板库 `Room SDK` 的依赖；
- 大厅、房间、对局、结算的场景切换；
- 客户端玩法 System 与 `ds/rooms/*` 的契约关系。

不要在架构设计文档写完整类型签名、消息 payload 或模板内部 API。精确同步字段放在玩法 System 与 Room 的契约注释，状态分类方法见 [状态同步](StateSyncKnowledge.md)。

玩法配置属于对应玩法 System 的 `configs/<owner>.json`。平台地址、token、app id、SDK 版本和 DS 端口不是玩法配置，不得暴露给 UI 或写入项目配置。

## 接线依赖

DS 的 Schema 与消息需和玩法 System 的状态契约对齐。System 负责连接和状态恢复，UI 消费业务事件，场景管理进入、退出和订阅。联调时核对两端字段、人数、包体和类型检查。

## 完成检查

- 世界装配层 / UI 没有直接 import `Room SDK` 或 `@colyseus/sdk`。
- 项目规则只存在于玩法 System 与 DS，不污染通用模板。
- 所有监听都有 owner 和对称解绑。
- 连通后从 Room 当前状态回填，后加入和重连可以恢复当前状态。
- 平台结果码已转换为明确业务路径，不把失败静默当作单机成功。
- 人数来自声明的 `teamOverall.totalPlayers`（代码里不写 `maxPlayers` / `maxClients`）；`roomType` 与 `ds/main.mjs` 的 rooms key 一致。
