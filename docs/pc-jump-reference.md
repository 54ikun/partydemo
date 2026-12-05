# PC 版跳跃对照

本页记录历史对照版本。当前棋盘和小游戏的跳跃、下落、落地姿态由网页角色骨架生成；以下 PC 片段不再作为跳跃姿态播放。小游戏的输入、碰撞和运动参数仍沿用下述配置。

参考版本为本机 Pummel Party 安装中的 Unity Mono 程序。`Assembly-CSharp.dll` 的 SHA-256 为 `2f6f61f55374a7bc76130a0ee45b8ec97b9491e0bc027afabaedf896c434d48f`。本次重新从安装目录运行仓库的曲线导出器，输出与仓库角色动画 JSON 逐字节一致（SHA-256：`e52eae63eb12fb714a42088be4e88481a64d9f162405fe87db1157d63b4c8e6d`）。这验证的是骨骼重定向后的输入数据，不是画面像素。

- **棋盘**：`sharedassets0.assets` 的 BoardAC（282）引用 DiceJump（213）。播放速率 1.1；源事件 PlayerJumpPeek 位于 0.645652 秒，换算播放时间约 0.587 秒。正式对局和检视台均直接使用导出的片段，不经过此前的双臂修正和腿部 IK。棋盘位移不套用小游戏重力。
- **加农炮圈**：网页自制场地参照 Bullet Barrage 的 BulletDodgePlayer（resources.assets，CharacterMover 10832）与 BulletDodgeAC（896）。起跳速度 26，重力 90，最多两跳，离地宽限 0.3 秒。跳跃来自按下事件，长按不自动二跳。跑速 18，空中加速/制动 3000；保留网页场地的二维输入。垂直速度低于 -13 时进入下落动作。
- **碎裂方块**：网页自制场地参照 Acidic Atoll 的 VoxelTowerPlayer（CharacterMover 11452）与 VoxelTowerMinigameAC（905）的空手状态。起跳速度 13，重力 35，一次起跳；预制体配置的离地宽限为 10 秒，网页仍受原有坠落淘汰高度限制。跑速 6，地面加速/制动 40.5，空中加速 12.75、制动 0；垂直速度低于 -10 时进入下落动作。
- **小游戏动画**：两者空手 Jump 均为 resources.assets 的 775 号片段，状态速度 1.25。保留骨盆局部曲线。玩家碰撞体的位置由固定步长模拟推进；二段跳再次触发同一骨骼片段。键盘和触屏使用按下事件，单机与联机使用同一套跳跃计算。

验证覆盖：60 Hz 平地单跳的逐帧高度、空中再次按键、长按直到落地、再次起跳，以及真实浏览器内掷骰和两款小游戏的空格输入。PC 的 CharacterMover 原来按 Unity 的 deltaTime 推进；网页固定 60 Hz，并使用现有场地碰撞、镜头与网络投影。未用 PC 实机录像和网页逐帧配准，也没有移植原版两张完整场景及 Unity CharacterController。
