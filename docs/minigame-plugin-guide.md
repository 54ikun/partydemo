# 小游戏内核 V2 插件开发指南

适用范围：单机棋盘、单机纯小游戏、独立联机棋盘。下面的示例来自[星光争夺](../src/minigames/plugins/crystal_collect/)，不需要注册白名单或改棋盘。联机大厅目前不提供纯小游戏模式。

## 第四款游戏怎么接入

1. 新建 `src/minigames/plugins/<id>/`。先写下面三个入口；规则参数、AI、场地和用例按需拆分在同一目录。不要复制其他插件的测试截图或引用其他插件的代码。
2. 从[星光争夺清单](../src/minigames/plugins/crystal_collect/manifest.json)起步。换成自己的 ID、说明、人数、默认时长、计分和操作方式。若要排在现有三款之后，设 `order: 40`。开发中可先禁用，验证发现前设 `enabled: true`。
3. 写纯模拟和单机 AI，先用固定种子跑到结束；再写表现，把同一状态投影成角色、场地和反馈。不要自行启动游戏循环。
4. 重启 Vite 和独立服务端，刷新客户端。核对双端清单，再从单机大厅选「仅限迷你游戏」，局数至少 4、人数符合要求，确认第 4 局能操作、结算并切换。若要检查下一局，设为 5 局。按实际入选顺序计数，人数不符会跳过。
5. 为新玩法验证一次双人联机（若支持两人），核对两侧与服务端的结果和奖励。不要把旧游戏的测试通过当成新游戏已联调。改变轮换后也要核对旧测试对局号和下一局的预期。

| 文件 | 最小职责 | 对照 |
| --- | --- | --- |
| `manifest.json` | 唯一共享元数据，目录名与 ID 相同 | [校验器](../src/domain/minigame-manifest.mjs) |
| `simulation.mjs` | 具名导出 `createMinigame` 和 `stepMinigame`，Node 可直接导入 | [计分模拟](../src/minigames/plugins/crystal_collect/simulation.mjs) |
| `session.ts` | 默认导出 `definePresentation` 工厂，只负责客户端表现 | [表现与清理](../src/minigames/plugins/crystal_collect/session.ts) |

`bot.mjs`、`rules.json`、`arena.ts`、`dial.ts` 是示例自己的拆分，并非自动加载入口。AI 文件需要由模拟显式导入；要让单机 AI 参赛者主动操作，必须实现其决策。

## 清单与输入

ID 匹配 `^[a-z][a-z0-9_]{1,47}$`。必填非空 `name/icon/goal/hint`、正整数 `version`、整数 `minPlayers/maxPlayers`（2 至 8，含边界）、有限正数 `durationSec`、布尔值 `enabled`、整数 `order`、`scoring` 和 `inputLayout`。可选镜头 `camera` 同时给出 `height/depth/lookY`。先筛选可用插件和人数，再按 `order` 升序、相同按 ID 排序。

| 当前顺序 | 人数 | 默认时长 | 计分 | 操作 |
| --- | --- | --- | --- | --- |
| 10 加农炮圈 `cannon_circle` | 2–8 | 14 秒 | `survival` | `move_actions`，主动作跳跃，可二段跳 |
| 20 碎裂方块 `breaking_blocks` | 2–8 | 14 秒 | `survival` | `move_actions`，主动作跳跃 |
| 30 星光争夺 `crystal_collect` | 2–8 | 30 秒 | `score` | `move`，触碰拾取 |

- `move`：不声明动作。WASD、方向键或手机摇杆；`moveX/moveZ` 在单位圆内，正 Z 朝镜头。
- `move_actions`：移动加一到两个动作，例如 `"actions": { "primary": "跳跃" }`。主动作 Space，副动作 F 或 Shift；触屏按声明显示按钮。
- `action`：只声明一个动作，不显示摇杆。不能在清单中声明未实现的双摇杆等控件。
- [本地输入](../src/minigames/input.ts)中 `primary/secondary` 表示按住，`Pressed/Released` 后缀是本帧边沿。短按可能同帧按下又松开；单次触发看 `primaryPressed`。不要在表现层再监听键盘。
- 联机客户端约每 100 ms 在现有消息中提交四字段意图：`moveX/moveZ/primary/secondary`，其中主动作是按下脉冲，不是连续按住。不要依赖本地可选的 `aimX/aimZ`、逐帧边沿或客户端上报分数来实现联机规则。

## 模拟、AI 与结算

接口见 [SimulationRules](../src/domain/minigame-simulation.d.mts)。纯规则不依赖浏览器、Three.js、音效、棋盘、网络或真实时钟。状态只放可序列化数据，不放函数、随机流或场景对象。

1. `createMinigame({ id, players, durationSec, seed, random })` 返回初始状态。沿用 [createRunnerState](../src/domain/minigame-simulation.mjs) 可得到角色、逻辑帧和空结果。保留参赛 ID 与顺序，初始 `tick = 0`、`ended = false`。星光争夺把每人 `score` 设为 0，初始化 `stars` 和 `pickups`。
2. `stepMinigame(state, inputs, random)` 每次只推进一帧。已结束直接返回 `false`。使用 [advanceTimer](../src/domain/minigame-gameplay.mjs) 一次，先记下是否超时，再处理这一帧的所有输入、移动、接触和计分；正常推进返回 `true`。每帧用 `inputs.get(player.id)`，不能假定 ID 等于数组下标。
3. 初始化和步进都用宿主传入的同一条 `random` 流，不要每帧重新播种。复现问题需记录插件版本、种子、实际时长、有序参赛者及 AI 标记、逐帧输入。星光的分值、权重、刷新帧数见 [rules.json](../src/minigames/plugins/crystal_collect/rules.json)。
4. 仅当 `player.ai` 时调用策略。[chaseIntent](../src/minigames/plugins/crystal_collect/bot.mjs) 从移动前的位置、星光价值和竞争情况计算目标，通过 `frameIntent` 返回和真人相同的操作。先为全员选好输入，再统一移动；同帧争抢时最近者获得，等距保留先出场者。独立联机只使用真人席位。
5. 最后一帧的拾取也要计分。调用 `finishMinigame(state, manifest.scoring)` 生成 `standings` 并置 `ended`。每位参赛者恰好一次；`score` 分数降序、同分同名次；`survival` 存活者并列第一，淘汰越晚排名越高，同时淘汰按稳定顺序区分。生存类可参考[碎裂方块的 survivalStep](../src/minigames/plugins/breaking_blocks/simulation.mjs)。
6. [结算器](../src/domain/minigame-rewards.mjs)由单机控制器或服务端每局创建一次，按实际名次发奖并生成唯一行动顺序。例如 100、100、80、50 分排 1、1、3、4 名，前两位同奖但行动顺序不重复。插件不直接修改钥匙、道具、棋盘、统计或下轮顺序。

**时间边界**：固定 60 Hz。单次单机最多补 3 步，服务端最多 15 步，丢弃超出部分。单机快速模式覆盖为 5.8 秒，独立服务端显式配置 `boardRules.minigame.durationSec` 才覆盖清单；联机客户端读快照。30 秒为 1800 帧，5.8 秒为 348 帧。到时仍未结束或帧号不对会被当作异常，不会补造名次。单机失焦、后台或设置暂停时不推进，联机服务端继续计时。

## 表现和资源归属

[SDK](../src/minigames/sdk.ts) 的 `definePresentation` 只提供表现上下文。单机宿主驱动本地模拟；联机经过 `loading → intro → playing → result`，客户端只报就绪、发意图和显示收到的权威快照。不要在 `present` 中再算一次拾取、淘汰或发奖，也不要使用旧版 `defineSession` 的写接口。

```ts
// session.ts 的角色投影部分。星光、场地及反馈另见示例。
import { definePresentation } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';

export default definePresentation(ctx => {
  const runners = spawnRunners(ctx);
  const pose = runnerPresentation(ctx.networked);
  return {
    present(dt, time, { state }) {
      for (const r of runners) {
        Object.assign(r, state.players.find(p => p.id === r.player.id));
        pose(r, state.tick, dt, time);
      }
    },
    getPlayerPosition: id => runnerPosition(runners, id),
  };
});
```

- `frame.state` 是只读快照，`frame.events` 只有新增的淘汰和结束事件。星光争夺把短期拾取记录保存在 `state.pickups`，按 `tick` 去重播放音效，避免同帧重复或跨快照漏掉反馈。表现使用 `ctx.random()` 和 `ctx.sfx()`，不消耗规则随机流。
- 场地挂到 `ctx.root`，宿主去重释放树内几何体和材质。角色用 `ctx.spawnCharacter` 或 `spawnRunners`，交给宿主释放。不要销毁 `ctx.textures` 中的共享贴图。
- 插件自建的 Canvas 纹理、实例缓冲、挂在角色上的附加物、定时器等用 `ctx.onDispose` 或 `dispose()` 清理。监听和异步任务绑定 `ctx.signal`。提前移除独占网格可用 `ctx.disposeObject`；多对象共享材质时不要随单个对象释放它。退出、失败和再次进入都应检查旧对象已脱离且资源只释放一次。

## 调试与双端确认

在项目根目录使用 Node.js 22.12 或更高版本及已安装的锁定依赖。以下命令按问题选择，不要求全跑。浏览器脚本会自行启动临时服务，默认使用 Edge，可设置 `BROWSER_CHANNEL` 选择已安装的浏览器通道。

| 要确认的内容 | 定向命令或操作 |
| --- | --- |
| 双端清单与初始状态 | `node --test --test-name-pattern="正式插件" tests/minigame-discovery.test.mjs` |
| 第三款纯逻辑、固定种子、争抢、超时和并列 | `node --test src/minigames/plugins/crystal_collect/crystal.test.mjs` |
| 单机棋盘、纯小游戏、两轮退出清理 | `node tools/smoke-minigame-migration.mjs` |
| 第三款桌面与手机横屏模拟 | `node src/minigames/plugins/crystal_collect/smoke.mjs`，会更新插件内的验证截图 |
| 第三款最小双人 WebSocket 联调 | `node tools/smoke-minigame-network.mjs`，两个独立浏览器上下文，仅测这一局 |

**发现失败**：检查终端和浏览器中 `[minigames]` 诊断。[目录扫描器](../src/domain/minigame-discovery.mjs)供 Vite 虚拟清单和 Node 共用。Node 检查 `session.ts` 是否存在，但只加载模拟；[客户端注册表](../src/minigames/registry.ts)预载时才检查表现工厂。只有旧版 `manifest.ts` 的目录不能进共享轮换。若只在一端看到插件，先确认启用、人数、目录名、模拟导出、客户端预载和两端版本，重启后再查。

**运行时排查**：开发页控制台可用 `window.__GAME_PROBE__.snapshot().game` 查看 `phase`、`minigameId`、`minigameTimeLeft`、`minigameScore`、`minigameStandings` 和 `players`。单机选择棋盘时等所有玩家完成一轮，再比对结算前后钥匙、道具和下一轮行动顺序。纯小游戏按局数继续，不返回棋盘。

**新插件联调**：分别运行 `npm run server` 和 `npm run dev`，两个独立窗口进入本地联机大厅，创建并加入同一房间，两人入座、无 AI，由房主开始棋盘比赛。核对双方加载同一插件、各自操作有效、服务端结果一致、结果窗口结束后奖励只增加一次。若沿用[双人定向脚本](../tools/smoke-minigame-network.mjs)，要按目标玩法替换操作和断言：脚本定位的是第 3 款，服务端进小游戏前轮数已加一，因此第 4 款对应 `board.round = 5`（假设四款都支持两人）。局号定位只在隔离测试进程使用，不增加网络跳轮入口。

## 阶段 07 验收记录

- **已通过**：Vite 与 Node 的三款清单、2 至 8 人筛选及范围外排除、默认时长与输入声明、双人同种子初始状态一致。公共运行代码未发现按三款 ID 分派玩法的分支。
- **已通过**：单机桌面 1 真人加 1 AI，固定随机缩短行走，真实完成整轮、小游戏、发奖，核对第 2 轮存档顺序和首位玩家。手机横屏模拟 4 人纯小游戏前两局操作、奖励并进入第 3 局。第 3 局拾取、结算及轮回第 1 款复用阶段 06 的[桌面](../src/minigames/plugins/crystal_collect/verification/desktop.png)、[横屏](../src/minigames/plugins/crystal_collect/verification/landscape.png)和[结算](../src/minigames/plugins/crystal_collect/verification/result.png)记录。
- **已通过**：浏览器中同一隔离宿主按三款顺序各短跑 60 帧，循环两遍。每次退出后四类输入监听恢复基线、角色和场地脱离；每轮跟踪的几何体、材质和实例对象分别为 12、26、29 个，均只释放一次。该口径不含贴图。
- **已通过**：一次本机双浏览器、真实 Colyseus WebSocket 联调。仅在测试服务端定位到第 3 款开始前，时长覆盖为 8 秒。双方键盘操作均产生权威拾取，480 帧后得分 3、1，钥匙奖励 15、10，各得一件道具；两端结果与服务端一致，重发结果快照并返回棋盘后无重复奖励。
- **未验证**：手机真机、跨设备或弱网、3 至 8 人真实联机、联机完整比赛、生产构建及全量回归。双端清单检查、浏览器横屏模拟和真实双人联调是不同层次的证据。
- **仍有风险**：两轮资源计数不能排除长局内存或显存增长；联机定向用例跳过前两轮，不覆盖自然轮换至第 3 款的耗时、长局断线恢复和正式 30 秒联机表现。改变插件顺序或人数限制时，应复核依赖固定局号的测试。
