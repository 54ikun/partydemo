# 云排行接入规范（Craft + 手 Q）

装了 `leaderboard` 时必读。业务只调 `LeaderboardManager` 与 `PlatformServiceManager`。禁止手写 `/api/auth/*`、`/api/leaderboard/*`，禁止在 `index.html` 挂 QQ SDK。

## 接线

1. 入口、任何 `markReady()` 之前初始化身份。装了排行榜时加长等待（手 Q 要 login + 换票，默认 5s 不够）：

```ts
// 首次创建单例时就必须带超时；不要先 PlatformServiceManager.init() 再补参数（补不上）
void getPlatformService({ initTimeoutMs: 20000 }).init();
```

2. 先出画面并发 `ready`，禁止 `await whenReady()` 再 `markReady()`。
3. Craft / 手 Q 同一套业务代码。有无 `qq_test` 由 SDK 分流，业务不得 `if (qq)`。

## boardKey（最易错）

- 常量一处定义，例如 `const BOARD_KEY = 'highest_level'`。
- **始终显式传 `boardKey`**，不要依赖「单榜可省略 → default」。
- `configure` / `report` / `reportBatch` 每一项 / `query` / `updateDisplay` 必须同一 `BOARD_KEY`。漏传落到 `default`，表现为空榜或没上榜。

```ts
LeaderboardManager.configure('desc', 'BEST', [0, 999999], BOARD_KEY, { type: 'comprehensive' });
await LeaderboardManager.report(score, playerName, undefined, { boardKey: BOARD_KEY });
const ranking = await LeaderboardManager.query(undefined, {
  boardKey: BOARD_KEY, limit: 50, includeSelf: true,
});
```

## 上报

- 有游戏内昵称：`report(score, playerName, …)`（手 Q 尤其需要）。
- 无昵称可省略，用平台兜底。
- 看 `result`：`OK` 才算成功；其它失败不阻断通关。
- 不要用 `extra` 存玩法大数据；`query` 不保证回传 `extra`。

## 查榜 UI（手 Q 关键）

面板先显示 loading，再等身份，再查榜。恢复方式按身份状态区分：

- `whenReady()` 返回后仍未就绪：显示「平台连接失败」和【重新加载游戏】，按钮点击时执行 `window.location.reload()`，重新走初始化与换票。
- 身份已就绪、查榜失败：显示失败原因和【重试】，点击时重新执行查榜流程。

`whenReady()` 只等待首次初始化的结果，不保证身份可用；`noop` 下再次调用它或 `init()` 不会重新登录换票。不要把重复调用这两个方法当成身份重试，也不要自动循环刷新。

```ts
await PlatformServiceManager.whenReady();
if (!PlatformServiceManager.isReady()) {
  // 「平台连接失败」+【重新加载游戏】
  // 按钮点击时执行 window.location.reload()；不要在这里立即刷新
  return;
}
const ranking = await LeaderboardManager.query(undefined, {
  boardKey: BOARD_KEY, limit: 50, includeSelf: true,
});
if (ranking.result === 'OK' || ranking.result === 'BOARD_NOT_FOUND' || ranking.result === 'ARCHIVED') {
  // 空数组 → 「暂无数据」
} else if (ranking.result === 'PLATFORM_UNAVAILABLE') {
  // 「暂不可用」；重新检查 isReady()
  // 仍为 true →【重试】重新执行查榜流程；否则 →【重新加载游戏】
} else {
  // 「加载失败」+【重试】重新执行查榜流程
}
```

- 面板打开时监听 `state-change`：迟到的身份变为 `active` 后自动重查；只在面板仍打开时更新 UI，关闭面板时取消订阅。
- 高亮自己：`item.player_id === PlatformServiceManager.getPlayerId()`，禁止比昵称。
- 名字用 `textContent`，不要当 HTML。

## 结果码

| result | UI |
|---|---|
| `OK` / `BOARD_NOT_FOUND` / `ARCHIVED` | 正常或空榜 |
| `PLATFORM_UNAVAILABLE` | 暂不可用；身份仍就绪则重新查榜，否则重新加载游戏 |
| 其它 | 加载失败 + 重试查榜 |

禁止把所有非 `OK` 都显示成「暂不可用」。禁止造假在线榜。

## 手 Q 专项

- 业务零分支；同步 URL 由平台带 `api` / `app_id` / `qq_test`。
- `initTimeoutMs` ≥ 20000。
- 换票失败进入 `noop`：UI 提供【重新加载游戏】；重复 `whenReady()` 不会重新换票。mock / 缺参数需宿主修复后重新打开游戏。
- 本地与 Craft 预览不能代替手 Q 验收；手 Q 打开排行面板成功前标「未验证」。

## 验收清单

- [ ] 只装了 `leaderboard`，无手写鉴权
- [ ] `init` 早于 `markReady`，且未阻塞 `ready`；装排行时 `initTimeoutMs` ≥ 20000
- [ ] 所有 `report` / `query` 带同一 `boardKey`
- [ ] 排行面板：loading → 有数据或空榜；身份有效时请求失败可重查
- [ ] 首次换票网络失败后，恢复网络并点击【重新加载游戏】，能重新登录换票；迟到 `active` 时打开的面板自动重查
- [ ] 无宿主：不白屏、不造假榜
- [ ] 手 Q：真机打开排行面板（本地 / Craft 预览不算通过）
