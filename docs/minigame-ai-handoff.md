# Party Game｜新小游戏 AI 交接单（内核 V2）

**用法：把这一个文件发给新对话，附上下面的创意卡即可。** 不需要旧聊天记录或其他说明文档。只填一句创意也能开始。本文是项目背景和工作约定，不是自动开发授权。项目快照：2026-12-16；有仓库时，以实际代码和用户最新要求为准。

## 1. 我来填：这次想做什么

```text
请按这份交接单处理一款新小游戏。
本次任务：只出设计（默认） / 修改已有方案 / 按已确认方案开发
核心创意（必填）：玩家要做什么？怎样赢？只有主题也可以。
希望玩家感受到什么：例如预判、抢夺、合作干扰、冒险翻盘。
必须保留 / 绝对不要：
场景与美术：主题、镜头、已有素材或参考图；有指定源目录请附路径。
操作偏好：只移动 / 移动加动作 / 单动作 / 由 AI 建议。
人数与时长：默认 2 至 8 人；标准时长由 AI 建议，兼容 5.8 秒快速局。
其他要求或上次确认的完整方案：
没填的部分由 AI 提供建议并标明假设，别把建议当作我已确认的要求。
```

**最短示例**：「只做设计。舞台轮流亮灯，节拍落下时站在亮台上得分，独占比挤在一起分高。只用摇杆，不淘汰，最后一拍还能翻盘。」这是示例，不是本次要开发的游戏。

## 2. 新对话先判断做到哪一步

- **没有创意**：先问一句“你希望玩家在这一局里做什么？”不要拿示例开工。只有主题时，给 3 个玩法不同的一句话方向，推荐一个，等用户选择。
- **只做设计**：本文已足够。按第 3 节输出可独立转交的方案，不写入项目、不运行测试。若不能直接实现，标出具体缺口，给一个不改内核的替代方案。等用户确认。
- **明确要求开发**：需要已确认方案、项目源码、可写工作区和所需素材。没有仓库时，说明缺什么，不能声称已接入或验证。换对话开发时须附完整方案，不能只说“按上一版做”。
- **范围**：一次只做一款。默认只新增自己的插件目录；若须改公共内核、协议、棋盘、大厅、其他插件、外部文件或扩大测试，先列最小改动、原因和影响，等用户批准。保留已有改动；不自行部署、提交或推送 Git。

## 3. 设计 AI 应交付什么

输出一份完整方案，开头写清**用户硬要求、AI 建议、需要确认的取舍**。不要让用户填写技术字段。

| 部分 | 必须回答 |
| --- | --- |
| 玩法 | 中文名、唯一 ID 建议、一句目标。玩家每几秒做什么选择？为什么不能靠站着不动获胜？用一次具体对局说明乐趣。 |
| 单人练习（必做） | 一名真人、无 AI 时如何练习核心操作、得分或生存、结束？若正式玩法依赖对手，设计可独立完成的目标，例如限时命中靶子。 |
| 场地与操作 | 俯视草图、边界、出生点、人物比例、镜头、移动与碰撞。键盘和手机如何操作？动作有无前摇、持续、冷却、打断？ |
| 节奏与数值 | 分别给出标准局和 5.8 秒局的时间线。列出参数名、数值、单位、用途；用路程和速度验算首次机会是否来得及。 |
| 公平与结算 | 2 人不空、8 人不挤的办法。明确同帧冲突、等距、同时淘汰、无输入、最后一帧和超时。举一组分数或淘汰时间，算出名次和唯一行动顺序。 |
| 电脑对手 | 如何观察、选目标、调整、避险和脱困；只读公开状态，用同样的输入，不预知下一次随机事件。 |
| 画面与反馈 | 延续四季星岛 3D 风格，复用角色和动作。按“预告、判定、成功或失败”列出模型、贴图、动画、特效与音效，区分复用和新制。静音也能判断，手机横屏控件不遮挡目标。 |
| 开发规格 | 给有效清单草案、规则状态字段、单帧处理顺序、文件清单、实现难度与风险。写至少 5 条“条件、操作、预期结果”用例。最后只问影响玩法或范围的关键问题。 |

## 4. 当前项目能做什么

这是浏览器 3D 派对游戏，已有可用的小游戏内核 V2，不要从零搭框架。客户端是 TypeScript、Three.js、Vite；独立服务端是 Node.js、Colyseus。路径均相对项目根目录（含 `package.json`、`src/`、`tools/`、`ds/`）。

- **单机棋盘**：真人加 AI，全员各完成一次棋盘行动后进入小游戏，结束发奖并按结果决定下轮顺序。**单机纯小游戏**：按设置局数轮换。**独立联机**：真人棋盘比赛，服务端推进规则并发奖，客户端只发意图、显示快照；没有纯小游戏联机入口。
- **单人测试入口**：主页 → 小游戏练习。所有启用且有效的 V2 共享插件都会自动列出，不按正式局人数筛选。练习不进棋盘、不发奖、不写正式存档。
- **当前目录**：《跳跃尖刺》`spike_jump`（order 10）可参考双键操作，《往下就对了》`tower_drop`（order 40）可参考摇杆加跳跃。格式和接入流程见 [制作指南](minigame-plugin-guide.md)。
- **不能默认具备**：团队结算、多人共用一台设备、双摇杆瞄准、任意屏幕点选、复杂物理、回放或网络预测。能用现有输入近似时先提替代方案，例如按移动方向释放、两次点按替代长按蓄力。

## 5. 插件如何接入

新建 `src/minigames/plugins/<id>/`。**必需三个入口**：`manifest.json`（唯一共享清单）、`simulation.mjs`（纯规则）、`session.ts`（客户端表现）。可另放 `rules.json`、`bot.mjs`、`arena.ts`、素材及用例，由插件自行导入。单机 AI 不会自动学会新玩法。

每款新游戏都要提供 `practice.goal`、`practice.rules` 和同目录 `practice.webp`（建议 1200 × 500 实机截图）。缺省时选单仍会复用通用说明和图标，无需维护白名单。以下是示例清单，未安装；排最后可取当前最大 `order` 加 10。

```json
{
  "id": "glow_stage",
  "version": 1,
  "name": "追光舞台",
  "icon": "光",
  "goal": "节拍落下时站在亮台上，独占得分更高。",
  "hint": "移动到亮台，留意下一拍的灯光。",
  "practice": {
    "goal": "20 秒内尽量多踩中亮台。",
    "rules": "每拍结束时站在亮台上得 1 分，时间到练习结束。"
  },
  "minPlayers": 2,
  "maxPlayers": 8,
  "durationSec": 20,
  "enabled": true,
  "order": 50,
  "scoring": "score",
  "inputLayout": "move",
  "camera": { "height": 14, "depth": 12, "lookY": 0 }
}
```

ID 必须等于目录名，匹配 `^[a-z][a-z0-9_]{1,47}$`。版本正整数、时长有限且大于零、人数为 2 至 8 内的整数区间。镜头可选。按启用状态和人数筛选，按 `order`、ID 排序。Vite 和 Node 共用目录扫描器，不手改白名单。Node 只检查表现文件存在，**不执行表现**；客户端预载时才检查工厂能否加载。

## 6. 内核接口速查

### 输入

| 清单布局 | 控件和声明 |
| --- | --- |
| `move` | WASD / 方向键、手机移动摇杆，不写 `actions` |
| `move_actions` | 移动加一至两个动作。例如 `"actions": {"primary":"冲刺","secondary":"闪避"}` |
| `action` | 不显示摇杆，声明一至两个动作，例如 `"actions": {"primary":"跳跃","secondary":"蹲下"}`，双键默认左主右副，加 `"leftAction":"secondary"` 可左蹲右跳 |

屏幕控件在电脑和手机上都按声明生成，支持鼠标和触摸。键盘保留主动作 Space、副动作 F / Shift，不在游戏中显示键位说明。通过 `inputs.get(player.id)` 读取，不用数组下标代替 ID，不在插件重复监听键盘。

- 本地 `MinigameIntent`：`moveX, moveZ` 为单位圆内向量，正 Z 朝镜头；`primary, secondary` 为按住状态，各有 `Pressed`、`Released` 后缀的单帧边沿。短按可在同帧按下又松开；单次动作读 `primaryPressed`。
- 联机约每 100 毫秒发送 `{ generation, tick, intent }`，其中 `intent` **仅**有 `moveX, moveZ, primary, secondary`。主动作是按下脉冲，不保证持续按住或精确松手。可选本地 `aimX/aimZ` 不上网。不要把客户端分数、目标判定或额外字段塞进协议。

### 纯规则：simulation.mjs

具名导出以下两个函数。这里只是调用顺序，不是完整玩法。相对导入路径从插件目录开始。

```js
import manifest from './manifest.json' with { type: 'json' };
import { createRunnerState, finishMinigame } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer } from '../../../domain/minigame-gameplay.mjs';

export function createMinigame(options) {
  const state = createRunnerState(manifest, options);
  for (const p of state.players) p.score = 0;
  // 在此用 options.random() 初始化本局目标和插件自己的状态。
  return state;
}

export function stepMinigame(state, inputs, random) {
  if (state.ended) return false;
  const timedOut = advanceTimer(state);
  // 在此读取真人和 AI 输入，移动全员，统一裁决接触、得分或淘汰。
  // 最后一帧也要先完成判定。此例是限时计分，生存玩法还要判断提前结束。
  if (timedOut) finishMinigame(state, manifest.scoring);
  return true;
}
```

- `options = { id, players: [{ id, ai? }], durationSec, seed, random }`。状态含 `id, durationSec, tick, elapsed, ended, standings, players`。初始帧为 0；保留参赛顺序及数值 ID。玩家包含位置、速度、`alive, eliminatedAt, grounded, jumpSerial` 等。状态只存可序列化数据，不存函数、DOM、Three.js 对象或音效。
- 单人练习时另有 `options.practice === true`，只传一名真人。`createRunnerState` 会保留标记；自建状态也要保留 `state.practice` 供 `finishMinigame` 结算。不要把正式局 `minPlayers` 改为 1，也不要因只剩一人而在开局就判胜。
- 固定 60 Hz。每次步进只调用一次 `advanceTimer(state)`，它递增帧号并返回是否超时。用实际传入时长，不写死清单值；单机快速局 5.8 秒为 348 帧，服务端可用 `boardRules.minigame.durationSec` 覆盖。跳帧或超时未结束会被判异常。不要另启循环或用真实时间裁决。
- 初始化与步进共用宿主注入的随机流。规则不使用 `Math.random()`、系统时间或每帧重播种。保持相同版本、种子、参赛顺序、时长和逐帧输入可复现。
- `src/domain/minigame-gameplay.mjs` 提供 `frameIntent`、`moveRunner(p,input,profile,tick)`、`constrainPosition`、`resolveLanding`、`eliminateRunner`。只给 `p.ai` 调用自写策略，输出相同操作意图。生存类可直接用 `minigame-simulation.mjs` 的 `survivalStep({ profile, updateArena, botIntent, resolveContact })`，此时不要再自行计时。
- `finishMinigame` 写入 `ended` 和 `standings`。每人恰好一行，字段为 `playerId, rank, survivedSec, eliminated, score?, jumps?`。计分 `score` 降序，同分同奖，例如 100、100、80、50 排 1、1、3、4；生存 `survival` 存活者并列第一，越晚淘汰越靠前，同时淘汰按稳定顺序区分。宿主用 `createMinigameSettlement` 统一发奖一次并生成唯一行动顺序，插件不改棋盘钥匙、道具、统计或轮次。

### 客户端表现：session.ts

默认导出 `definePresentation` 工厂。下面是已有跑跳角色的最小投影方式，场地、特效和自定义状态类型由新插件补充。

```ts
import { definePresentation } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';

export default definePresentation(ctx => {
  const runners = spawnRunners(ctx);
  const pose = runnerPresentation(ctx.networked);
  return {
    present(dt, time, { state, events }) {
      for (const r of runners) {
        Object.assign(r, state.players.find(p => p.id === r.player.id));
        pose(r, state.tick, dt, time);
      }
      // 在此按只读状态和新增事件更新本局场景。
    },
    getPlayerPosition: id => runnerPosition(runners, id),
  };
});
```

| 接口 | 用途与边界 |
| --- | --- |
| `definePresentation<Arena>`、`present(dt,time,frame)` | `Arena` 描述额外状态。只读 `frame.state`；`frame.events` 只有 `eliminated` 和 `ended`。自定义拾取等反馈可在状态里短暂保留事件，按帧和对象标识去重。不重新计算规则或调用旧版写接口。 |
| `ready`、`preview(dt,time)` | 可选的场地加载 Promise 与只读演示钩子；准备页从清单读取 `goal`、`rules`、`actions` 与 `actionHints`。演示不改变正式局。 |
| `ctx.players`、`ctx.spawnCharacter(id)` | 表现层玩家含 `id/name/control/color/slot`，控制类型为 `local/ai/remote`。角色由宿主释放。 |
| `ctx.root`、`ctx.textures`、`ctx.disposeObject(obj)` | 场景使用本地坐标。宿主释放根节点内几何体和材质。共享纹理不可销毁；仅提前释放独占临时对象。 |
| `ctx.durationSec`、`ctx.elapsed()`、`ctx.networked`、`ctx.random()`、`ctx.sfx(name)` | 查询时长和模式；随机只用于表现。音效名取自 SDK 的 `MinigameSfx`，例如 `keyPickup`、`jump`。 |
| `ctx.signal`、`ctx.onDispose(fn)`、可选 `dispose()` | 中止异步任务，清理监听、定时器、自建纹理、实例缓冲和附加物。每项只释放一次。 |
| 可选 `getCameraPose(aspect, preview)`、`getPlayerPosition(id)` | 返回本地坐标的 `{ position, lookAt, zoom? }`（两个 Three.js 向量和可选的镜头倍率）或角色 `[x,y,z]`；无结果可返回 `null`。离开小游戏后恢复默认倍率。 |
| 可选 `thirdPerson` | 需要个人自由视角时，在表现工厂内从 `../../kit/thirdPerson` 新建并返回 `thirdPerson: new ThirdPersonCamera()`，每帧对本机角色调用该实例的 `follow(x,y,z,basisYaw = 0,heading = basisYaw)`。基准及默认镜头角度单位为弧度，平地默认朝 -Z。宿主自动处理鼠标/触屏拖动、复位及单机和联机的方向转换，不再自行绑定输入或二次旋转。场地遮挡由插件处理，参考 `tower_drop`。 |

## 7. 确认开发后的执行顺序

1. **检查环境**：项目根目录运行 `git status --short`，读已有改动。Node.js 至少 22.12，使用锁定依赖；缺依赖时先确认安装条件。浏览器验收需要 WebGL 2 和可用的 Playwright 浏览器。没有相关权限或素材就说明，不假装做过。
2. **对照源码**：看 `src/minigames/sdk.ts`、`registry.ts`、`host.ts`，以及 `src/domain/minigame-manifest.mjs`、`minigame-simulation.mjs`、`minigame-gameplay.mjs`、`network-minigame.mjs`。若获准改 `ds/`，先读 `ds/AGENTS.md`。无需重做内核。
3. **开发**：先清单、参数、纯模拟和 AI，再场景与反馈。优先复用已有操控、计时和 HUD。新资源随插件管理；若用户指定外部源目录，按约定先制作源文件再同步，不覆盖原素材。
4. **定向验收**：固定种子复现、人数边界、同帧冲突、并列、最后一帧、标准和快速时长、只发奖一次。无图形用 `createMinigameRuntime(context, rules)` 和 `runtime.advance(1/60, intents)`。插件自己的测试可用 `node --test src/minigames/plugins/<id>/<用例名>.test.mjs`。
5. **实际接入**：重启 Vite 和独立服务端，刷新客户端。用 `node --test tests/minigame-discovery.test.mjs` 核对双端发现和单人结算。必须从「小游戏练习」选择新游戏，验证封面、开始、核心操作、成绩、再来一次、返回选单及正式存档不变。
6. **浏览器与联机**：单机纯小游戏局数设为入选序号加一，检查目标局、奖励、下一局和再次退出。桌面及手机横屏模拟检查操作、遮挡、资源释放并留图。支持双人时仅做一次最小双人真实联调，核对加载、输入、权威结果和发奖一次。检查旧脚本是否写死轮换，不擅自扩大修改范围。
7. **停止并汇报**：交付玩法、改动路径、截图、已通过、未验证、风险。区分逻辑测试、浏览器模拟、手机真机与真实联机。非必要不做全量回归，尤其不做联机全量测试；不运行 `npm run check` 或全量 `npm test`，除非用户另行批准。
