# Craft 项目进度

- 工程：`pummel-party-3d`
- 引擎：`js3d`（3D / Three.js `0.185.1`）
- 美术风格：`custom: realistic-golden-hour`（写实加勒比黄金日落 PBR + Craft 25 骨人形骨骼模型 + 骨骼动作与可选阵营着色）
- 上下文入口：`AGENTS.md`
- 最近通过的验收任务：`41b9f5cf-cf09-46e7-9ac2-677dd5584807`（全身、定制和披风背视图；构建、安全检查、真实操作和截图通过）。
- 交付快照：`c1c2200e92bff9bdb0e9955aebdbfe7bfce6706e430fe1825e460ce4d7a1ec79`
- 预览地址：`http://127.0.0.1:63032/_craft-preview/play`（2026-11-27 19:50:07 中国标准时间失效）。
- Craft 云端项目：`cxf24e0miv`（`v5` 私有草稿已就绪，版本 ID `deh17echkh`，[https://craft.qq.com/chat/cxf24e0miv](https://craft.qq.com/chat/cxf24e0miv)；未公开发布）。
- `v5` 上传任务：`64d29f7b-462e-4324-8e61-e127c7f84b17`（`draft_ready`，96 项静态安全检查通过）。

## 已完成事项

- [x] **25 根骨骼 Idle / Walk / Jump 动作资源系统**（`src/game/skeletonAnimations.ts`, `src/game/assetSlots.ts`, `configs/assets.json`, `src/game/realisticArt.ts`, `src/game/boardController.ts`, `src/game/minigameEngine.ts`）：
  - 精确读取 `基础模型.glb`（资源 ID `10000509`）的 25 根骨骼层级与局部静息四元数，通过世界轴增量四元数转换合成标准人形 **`Idle`**（2.2s 自然垂臂呼吸待机，告别僵硬 A-Pose）、**`Walk`**（0.72s 手脚对向摆臂迈步 + 屈膝 + 躯干扭转）与 **`Jump`**（0.76s 蓄力起跳 + 双臂高举 + 空中屈膝）三条 `THREE.AnimationClip`，经 `AnimationMixer` 实现 `0.15s` 平滑融合切换。
  - 同时在 `configs/assets.json` 与 `src/game/assetSlots.ts` 声明官方 `@slot animation` 槽位（`animIdle` / `animWalk` / `animJump`），支持后续直接填入 Craft 资源库 `AnimSequence` `.glb` 路径无缝覆写。
  - 棋盘待机/行进/高跳、领奖台冠军跃起欢呼，以及 3D 小游戏（加农炮圈 / 碎裂方块）跑动与 `Space` 跳跃全面接入对应骨骼动作。
  - 进入「骨骼模型检视台」自动加载 `基础模型.glb`，可直接一键点击 `▶ 待机 Idle` / `▶ 行走 Walk` / `▶ 跳跃 Jump` 试播 25 骨动画。
- [x] **可选角色不同颜色系统（逆桃色 PBR 补偿 + 8 色可选 + 原色素体切换）**（`src/game/assetSlots.ts`, `src/game/realisticArt.ts`, `src/game/boardController.ts`, `src/game/uiController.ts`, `src/style.css`）：
  - 每个角色克隆独立材质实例（互不污染，销毁时完整 `dispose`），针对 `基础模型.glb` 暖桃色底图进行逆桃色白平衡补偿，使深海蓝、翡翠绿、暗夜紫、碧海青瓷等冷色系同样饱和清晰且保留原有接缝与阴影质感。
  - 默认开启四色区分（海盗赤红 / 深海蔚蓝 / 皇家流金 / 翡翠苍绿），并可在 **「单人赛制与角色阵容」** 与 **「骨骼模型检视台」** 随时一键切换 **「原色素体（关闭染色）」**，或从 8 种预设色卡中为自己任选配色（重启对局自动保留）。
- [x] **独立主界面与按需开局加载**（`src/main.ts`、`src/game/boardController.ts`、`src/game/assetSlots.ts`、`src/game/uiController.ts`、`src/style.css`）：首屏只显示主菜单，尚未创建棋盘；点击「开始游戏」或按空格后，按实际完成的灯光、地图材质、角色/道具/动画和首帧阶段推进进度；模型不可用时使用内置模型。就绪后才启动回合，重开复用已准备好的资源。模型检视台有独立场景，不需要棋盘。
- [x] 本机浏览器观察到「加载角色、道具与动画…」真实提示，Craft 在 1280×720 验证首屏、开局、小游戏后颁奖及重开。该改动已随 v4 一并上传。

- [x] 八槽派对大厅：独立单机/联机、2×4 彩色席位、入座/离座、角色外观与改名、AI 难度及满员开局门槛。大厅使用原创粉色巨手与浮岛场景，同一场景在房间中压暗虚化。配置实际进入单机 3D 图板或迷你游戏，支持本机回合检查点恢复。
- [x] 联机 DS 接线：列表创建/加入、自动入座、房主规则、AI、聊天和两种在线迷你游戏。用本地 DS 消息处理测试验证权限、满座、两种迷你游戏和图板轮次；单机实测四人沉船图板起局、八人迷你游戏结算及读档。

- [x] 大厅角色卡改为使用对局实际低模角色的全身图，玩家与 AI 均可在卡片翻看背面，保留八槽布局。定制支持正面/侧面/背面和两款试穿披风；选择时自动转背面，应用后大厅图更新。本机实测更换、换视角、应用及重新打开确认选择；已上传 v5，商品、购买和权益校验未接入。

## 待验证项

- [ ] **双账号真实联机创建/加入房间**：在已上传的 Craft v5 固定版本试玩页双账号实测，包括设规则、座位变化、聊天、断线与重连；本机测试不能替代。
- [ ] **外部 `AnimSequence` 资源覆写测试**：若后续从资源库挑选独立 `Idle / Walk / Jump` 动画 `.glb`，填入 `configs/assets.json` 的 `animIdle` / `animWalk` / `animJump` 即可覆写内置 25 骨动作并验收。
