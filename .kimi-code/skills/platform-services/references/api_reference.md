# 平台服务契约

权威类型随能力包发布：`assets/modules/platform-service.d.mts`、`leaderboard.d.mts`、`save.d.mts`。安装后读取项目内同名文件，先确认接口再接线。只读这次装上的文件。

- `identity`、`leaderboard`、`save` 分开安装。后两个各自附带身份实现，因为它们调用 `PlatformServiceManager`；附带身份不会把排行榜、云存档、联机装在一起。
- 初始化只挂监听，不向父页面发送消息。预览桥发出 `ready` 后，父页面回复 `{ type: 'runtime-init', data }`；token 更新是 `session-token-refresh`。只接受已确定的父页面来源，生产环境优先显式设置 `targetOrigin`。
- QQ 轻游：页面 URL 带 `qq_test` 时，`init()` 不听 `runtime-init`，从 URL 读 `api`（只接受 `https://craft.qq.com` 及其子域）、`app_id`、`qq_test`（`0` 正式 / `1` 测试），改为 `import()` `identity/qq-ai-game-sdk.min.js`（构建时单独成 chunk，非 QQ 环境不加载），`login()` 后 POST `{api}/api/auth/qq-game-session`，请求体 `{ app_id, qq_test: <数字>, game_token, gopenid }`，换 `session_token`，业务请求仍走 Bearer。`game_token` 只放请求体，不进 URL、不进日志。session 不能续期：过期前 2 分钟重新 `login()` 换票并发 `token-refreshed`；业务接口 401 时重新换票一次再重试，5 秒内不重复换。SDK 为 mock、URL 参数缺失或非法、换票 400/403/503 或失败时降级为 `noop`。
- 身份服务必须在预览 ready 前挂监听，不阻塞首帧和 ready。没有宿主或初始化超时时按原 API 降级。装了 `leaderboard` 或 `save` 时业务侧传 `initTimeoutMs: 20000`（SDK 默认 5s 对手 Q 偏紧）。排行面板：loading → `whenReady` → `isReady` 再 query；身份未就绪时提供【重新加载游戏】，身份有效时请求失败可重新查榜，见 `leaderboard_playbook.md`。`noop` 下重复 `whenReady()` / `init()` 不会重新换票。云存档：首次云读及重试云读写前确认身份就绪；`OK` + `source === 'local'` 不是云成功。
- `getApi()` 返回当前身份的网关地址（无尾斜杠），未就绪为 `''`。
- `getPlatformService()` 使用页面单例。这次装上的排行榜和存档共享该实例。不同版本的服务不能同时接入。
- 保留 `@lightgame/save/v1/` 本地存储命名空间、同槽位队列、防抖、冲突令牌、云/本地降级规则，避免把已有存档当新数据覆盖。
- 请求错误按返回的 `ok/code/message` 处理。禁止输出 Bearer token 或完整身份消息。通信状态用 `console.info`，前缀 `[platform-service]`、`[leaderboard]`、`[save]`，不记录 token、app_id、player_id。排行榜日志含 `result`、`message`、`board_key`；`report` 另含 `configured=yes/no`。存档日志含 `result`、`message`、`source`、`slot_key`。
- 排行榜 `configure` 按 `boardKey` 暂存建榜参数和 `period`（`all_time` / `weekly` / `monthly`；`season` 暂未开放，服务端拒绝）。`period` 之后 `report` / `query` / `updateDisplay` 自动带上，漏设落回 `all_time`；`boardKey` 不会被记住，**每次调用都显式传同一个**（新代码不要省略），漏传落到 `default` 榜（未 `configure` 时首报回 `INVALID_BOARD_CONFIG`，日志 `configured=no`）。`report` / `reportBatch` 不能传 `seasonNumber`。`query` 的 `aroundSelf` 本地钳到 25。`BOARD_NOT_FOUND` 与 `ARCHIVED` 按空榜。`reportBatch` 逐榜看 `boards[i].result`。不要传 `period: 'season'` / `periodConfig`，周期需求用 `weekly` / `monthly`。写法见 `leaderboard_playbook.md`。
- 云存档 `CONFLICT` 带回服务端 `fields`、`updated_at`、`blob_size`，默认不带回 blob；需要时写选项传 `conflictIncludeBlob: true`。SDK 不刷新冲突令牌，禁止盲目重试覆盖另一台设备。单玩家最多 32 个槽，只有新建超出才返回 `QUOTA_EXCEEDED_SLOT_COUNT`。
- 多人联机使用工程内 Room SDK，按 [联机接入](multiplayer.md) 接入。
- 预览桥的 `dispose()` 不销毁服务。项目入口负责 HMR 清理；存档管理器和身份服务按使用顺序释放。

资源包沿用既有服务实现及其行为；它不提供游戏玩法、UI 或自动登录界面。
