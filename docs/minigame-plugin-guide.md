# 小游戏制作指南

当前首款插件是[跳跃尖刺](../src/minigames/plugins/spike_jump/)。单机可在大厅选择「仅限迷你游戏」，独立联机通过棋盘进入。每轮结束后，如果当前人数没有可用插件，沿用行动顺序进入下一轮，最后一轮直接结算。

### 单人练习

从主页进入「小游戏练习」，选择游戏后在准备页开始。练习只使用本地角色，不加 AI、不加载棋盘，不发奖、改行动顺序或写入存档。局中可以重新练习、返回选单或主页；成绩页可按空格再来一次。

**每款新小游戏必须支持单人练习。** 启用且有效的 V2 共享插件自动按 `order`、ID 排列，不需要另加白名单，也不要为练习修改正式局的 `minPlayers`。在 `manifest.json` 填写 `practice.goal` 与 `practice.rules`，并在插件目录提供 `practice.webp`（建议 1200 × 500 实机截图）。没有专属文案时复用 `goal` 和 `rules` 或 `hint`，缺图时展示 `icon`。

运行 `node --test tests/minigame-discovery.test.mjs` 检查选单和每款插件的单人模拟。再从「小游戏练习」验证封面、开局、核心操作、成绩、重试和返回选单。依赖对手的玩法需提供可独自完成的练习目标，不能因只剩一人而开局即结束。

练习时 `createMinigame` 收到 `practice: true` 和一名真人。`createRunnerState` 会保留该标记；自建状态也应传给 `finishMinigame`。确保一人时站位、镜头和结束判定有效。例如《跳跃尖刺》练习出局后播放一秒落浆动画即可结算，正式局始终等到倒计时归零。

### 跳跃尖刺：素材与验证

准备页与实战都从侧面向下看 25°。`getCameraPose` 返回 `orthographicHeight` 时使用正交镜头，退出后恢复棋盘的透视镜头。横屏实战以原六人局的取景高度 14 为基准，只按屏幕比例和说明栏留白调整，不随人数缩放角色。角色沿 X 轴排成一列，石台水平延伸至画面右侧之外。`sideView` 让台面、角色和每根滚筒共用一个排距方向，前后排在屏幕上也等大平行。

标准局第一组有四根滚筒，随后每组三或四根，沿 -Z 从右向左依次进场。首根在 4.7 秒经过起始线，之后速度逐根上升，组内间隔逐渐缩短，最短 54 帧。相同站位在同一帧判定；击退只改变个人 Z 位置。5.8 秒快速局的首根在 2.4 秒经过起始线。

屏幕左蹲右跳，点击和触摸通用。下蹲动画和金筒判定共用 `arena.json` 的 `crouch` 参数和 60 Hz 逻辑时钟。落地时按下副动作立即生效，低姿 28 帧，起身 8 帧，其中起身前 3 帧（50 毫秒）仍能躲过金筒。按住或动作中连点不续蹲，起跳立即取消保护。`crouch.py` 在 Blender 中用项目角色的骨骼制作屈膝、弯腰、低头动作，输出 `crouch.json`，运行时在原动画和低姿之间混合。`--` 后可选传入可编辑姿势的保存路径。

`sounds.ts` 定义这款游戏的短音效。`session.ts` 只对本机座位播放，按该玩家与下一根滚筒的距离和筒速提前约半秒提示。连续躲避时得分铃声随旋律变化，挨打重置。`ctx.sfx()` 既接受通用音效名，也接受可复用的 `SoundClip` 函数；宿主按函数缓存音频，退出或重开即停止本局声音。

`arena.json` 同时提供模拟与 Blender 的石台边界、滚筒轴心、尖刺半径和退步距离。`forge.blend` 是可编辑场景，`forge.glb` 是游戏加载的压缩模型。以下 Blender 5.2 命令会从脚本**重新生成并覆盖这两个文件**，手工修改过的源文件请先另存。

```sh
blender -b --factory-startup --python-exit-code 1 -P src/minigames/plugins/spike_jump/forge.py
blender -b --factory-startup --python-exit-code 1 -P src/minigames/plugins/spike_jump/crouch.py -- test-results/spike-mobile/crouch.blend
node --test src/minigames/plugins/spike_jump/spike.test.mjs
# 以下命令需先启动客户端；非默认端口可设置 GAME_URL
node tools/smoke-minigame-practice.mjs
node tools/smoke-minigame-practice.mjs --mobile
node src/minigames/plugins/spike_jump/smoke.mjs
node src/minigames/plugins/spike_jump/smoke.mjs --mobile
node tools/smoke-minigames.mjs
```

## 先做一个能反复试玩的原型

先写一句话说明「玩家做什么、对手怎样影响这个选择、谁获胜」。首款建议只做一个小场地、一个主动作和一个明确胜负条件，用 **30–45 秒** 作为首轮试玩目标。例如「推箱擂台」：移动抢位置，按键把争夺中的箱子推向对手，倒计时结束时看谁把最多箱子推入计分区。先做灰盒，用颜色区分玩家、目标和危险区域；先验证规则，再投入正式模型和特效。

1. **可操作**：做出角色移动、核心动作和一次有效得分或淘汰；先用一名真人加一个 AI 完成一局。
2. **可读**：新玩家看完一行提示就知道如何尝试；危险或可得分时先给信号，动作成功后用音效、动画或短提示确认。横屏手机上检查摇杆和按钮不会挡住关键区域。
3. **有取舍**：连续试玩几局，确认有不同可行决策，领先者不会立刻锁定胜局，AI 会参与也会犯错。根据试玩再改速度、预警时间、镜头和得分节奏。
4. **可接入**：固定输入能复跑同一结果；确认结束、重开、退出和双人联机发奖一次，再替换正式资源。

## 三个插件入口

在 `src/minigames/plugins/<id>/` 写三个文件。玩法模型、音效参数、机器人与测试可放同目录，插件之间无需相互引用。

| 文件 | 职责 |
| --- | --- |
| `manifest.json` | 双端共享的 ID、人数、时长、目标、计分与输入说明。 |
| `simulation.mjs` | 导出 `createMinigame` 和 `stepMinigame`，负责移动、判定、AI、计分和结束。 |
| `session.ts` | 默认导出 `definePresentation(...)`。从状态渲染场地、角色和反馈，管理镜头和资源。 |

例如目录名为 `crate_ring`，第一款的清单可以从这里开始。三个文件都写好后把 `enabled` 改为 `true`。

```json
{
  "id": "crate_ring",
  "name": "推箱擂台",
  "icon": "📦",
  "goal": "把箱子推入计分区，得分最高者获胜。",
  "hint": "靠近箱子后使用推箱。",
  "practice": {
    "goal": "40 秒内将尽可能多的箱子推入计分区。",
    "rules": "每推入一个箱子得 1 分，时间到练习结束。"
  },
  "version": 1,
  "minPlayers": 2,
  "maxPlayers": 8,
  "durationSec": 40,
  "enabled": false,
  "order": 10,
  "scoring": "score",
  "inputLayout": "move_actions",
  "actions": { "primary": "推箱" }
}
```

只生存就用 `scoring: "survival"`；只移动用 `move`；无摇杆用 `action`。`action` 和 `move_actions` 都支持一到两个动作。手机和电脑均显示屏幕控件，准备页只说明屏幕操作。无摇杆双键默认左主右副；加 `"leftAction": "secondary"` 可交换左右，不改变键盘映射（主动作 Space，副动作 F 或 Shift）。[清单校验器](../src/domain/minigame-manifest.mjs)给出了完整字段。客户端与独立服务端启动时自动扫描，过滤人数后按 `order`、ID 排序；改目录或清单后重启两端，不需要改白名单。

每款游戏共用准备页。`goal` 是目标，`rules` 是规则文字（省略时显示 `hint`），`actionHints` 可按 `primary` / `secondary` 补充操作说明。场景可返回 `ready: Promise<void>` 和 `preview(dt,time)`；宿主等角色与场景都加载完成才允许开始，未声明演示时展示初始帧。`getCameraPose(aspect, preview)` 的第二个参数可用来给准备页留出文字空间。演示不能改动正式开局状态。

计分模式同分同名次，例如 8、8、7、6 分排 1、1、3、4。宿主按 `人数 - 名次 + 1` 发钥匙，除末名外每人一个道具；并列末名都不领道具，全员同分则按并列冠军发奖。并列者先排存活者，再按淘汰时间由晚到早，完全相同按初始席位排序，得到唯一的下一轮行动顺序。

### 编写模拟

- `createMinigame({ id, players, durationSec, seed, random })` 返回可序列化的初始状态。可用 [createRunnerState](../src/domain/minigame-simulation.mjs) 初始化人物，再添场地数据与分数。保留参赛 ID 和顺序。
- `stepMinigame(state, inputs, random)` 每次只推进一个 **1/60 秒** 逻辑帧。用 [advanceTimer、moveRunner、frameIntent](../src/domain/minigame-gameplay.mjs) 处理时间、基本跑跳和输入；碰撞、地板与箱子规则由插件决定。先为全员决定输入，再更新场地或评估同帧争抢。不要依赖真实时钟、Three.js 或 `Math.random()`。有随机结果就使用宿主传入的流。
- AI 仅为 `player.ai` 座位生成和真人同样的意图。联机以服务端状态为准，每约 100 毫秒提交移动和两个动作字段，主动作是按下脉冲。新玩法优先选择能用这个协议表达的动作，避免依赖本地瞄准数据或精确逐帧点击。
- 先处理最后一帧的得分和淘汰，再调用 [finishMinigame(state, scoring)](../src/domain/minigame-simulation.mjs)。已结束再次步进返回 `false`。奖励、统计和下一轮顺序由宿主处理；插件只交付参赛者名次。

### 编写表现

在 [SDK](../src/minigames/sdk.ts) 的 `definePresentation(ctx => ...)` 中生成地面和角色。将场地挂到 `ctx.root`，角色用 `ctx.spawnCharacter(id)`。在 `present(dt, time, frame)` 中按 `frame.state` 更新角色、箱子和动画；需要显示本机玩家位置时提供 `getPlayerPosition`。也可以参照 [runnerPresentation](../src/minigames/kit/runnerPresentation.ts) 复用角色动作。

规则事件可以在模拟状态中保留有编号的短期记录，客户端按编号播放一次音效或特效。用 `ctx.sfx()` 播放音效、`ctx.random()` 做视觉变化。用 `ctx.signal` 和 `ctx.onDispose` 管理监听、异步工作和自建资源。共享角色、场地根节点内的几何体和材质由宿主释放，不要释放共享贴图。

### 个人第三人称镜头

需要自由观察的 3D 小游戏，在 `definePresentation` 内每局创建一个 [ThirdPersonCamera](../src/minigames/kit/thirdPerson.ts)，并作为 `thirdPerson` 返回。仅跟随 `control === 'local'` 的角色，不能固定选首位。固定侧视、俯视游戏仍使用原有 `getCameraPose`，不要同时设置两者。

```ts
import { ThirdPersonCamera } from '../../kit/thirdPerson';

// 在 definePresentation(ctx => ...) 内
const local = ctx.players.find(p => p.control === 'local')!;
const thirdPerson = new ThirdPersonCamera({ distance: 5.65, height: 1.1, pitch: .46 });
return {
  thirdPerson,
  present(dt, time, { state }) {
    const me = state.players.find(p => p.id === local.id)!;
    thirdPerson.follow(me.x, me.y, me.z);
    // 同步场景、角色和反馈。
  },
};
```

- `follow(x, y, z, basisYaw = 0, heading = basisYaw)` 接收场景本地坐标和弧度。角度零表示镜头在目标的 +Z 侧，正前方朝 -Z。普通 XZ 平地保留默认基准；需要自动跟随时可传第五个参数作为默认镜头朝向。不要用经镜头转换的移动方向反过来逐帧驱动镜头。
- 宿主接管画布拖动、俯仰、复位和键盘/摇杆方向转换。水平拖动后保持世界朝向，复位恢复默认跟随。单机和联机都只向规则发送转换后的移动量，不传镜头角度，不在模拟中再次旋转；AI 直接输出规则坐标系下的意图。
- 环形场地参考[往下就对了](../src/minigames/plugins/tower_drop/session.ts)：移动轴为径向与切向，`basisYaw = me.angle - Math.PI / 2`。遮挡由场地处理。检查镜头绕一圈、反向移动、拖动与跳跃同时操作、重开复位以及退出后不干扰其他视角。

## 在哪里试玩

1. 用 `npm run dev` 启动客户端，打开本机页面：单机 → 加一个 AI → 仅限迷你游戏 → 设为 1 局。这样可以跳过棋盘切换，集中看手感。之后用 2 局检查结算和下一局；再检查退出后能重新进入。
2. 在插件目录写纯规则测试，用 `node --test src/minigames/plugins/<id>/<测试文件>.test.mjs` 单独运行。覆盖固定种子、平局、最后一帧、超时和人数边界。运行 `npm run check` 检查内核回归和生产构建。
3. 再启动 `npm run server`，两个独立窗口加入同一个大厅、各自入座。由房主开棋盘比赛并玩完首轮，检查操作、双方看到的结果、奖励和下一轮顺序。移动端先用横屏模拟检查布局，再用真机验收。

只改画面时，先固定规则和种子，比较相同情境下的可读性、镜头和反馈；只调规则时，先在灰盒做验证。内核测试中的合成玩法不参与游戏轮换。旧玩法代码可从 Git 历史查看。
