# 3D 远端位姿收端插值（lerp / slerp）

> 何时读：玩法 System 已经能从 Room 状态收到远端物体的位姿，但直接套用后画面一格一格跳、抖动明显时。
> 前置：联网通道与 pose 字段范式见 [状态同步](../Multiplayer/StateSyncKnowledge.md) 的「3D 位姿与朝向同步」。

## 为什么收端必须插值

- 远端连续态上行上限 20Hz（约每 50ms 一跳），本地渲染 60fps（约每 16ms 一帧）。
- 每收到一次 pose 就把远端物体的 `position` / `quaternion` 硬 set 过去，物体会在两次网络更新之间**静止**、收到新值瞬间**瞬移**，肉眼是明显的顿挫。3D 下比 2D 更刺眼。
- 解法：不把网络值当「当前该在哪」，而当**「目标」**；每一渲染帧朝目标平滑逼近一点。代价是画面比真实状态**晚约 50~100ms**，这是可接受的、也是所有状态同步游戏的常态。

## 分层：插值是玩法层的活，不进模板

- `Room SDK` 只收发 `unknown`，**不做**插值 / 预测 / 回滚。
- 收端插值写在**联网玩法 System**（或它管理的远端镜像里）。System 维护每个远端 `sessionId` 的「目标位姿」和「当前显示位姿」，在游戏循环里推进。
- 本机玩家一般不插值（用本地即时状态直接驱动，见 StateSync 的 owner 表）；插值只用于**远端**物体。
- **本文只讲形态 A（收远端 pose→当目标→lerp/slerp 逼近，渲染在过去）。** 「本地跑与 DS 同款模拟、快照到达时向它收敛」的**本地模拟 + 快照纠偏（收端形态 C，含按快照年龄外推、时钟标定、DS 服务端时间戳）不属本文范畴**——它渲染在当下、要处理「权威态是旧的」，是另一套方法论，见 [状态同步](../Multiplayer/StateSyncKnowledge.md) 的「形态 C」。别把本文的 lerp/slerp 当成纠偏路径的全部。

## 最小范式

### 接收：把网络值存成「目标」，不直接改物体

```ts
import { Vector3, Quaternion } from 'three';

interface PeerView {
  targetPos: Vector3;
  targetQuat: Quaternion;
  object: /* 远端物体的 Object3D */ unknown;
}

// System 里维护 sessionId -> PeerView
function applyRemotePose(sid: string, pose: any) {
  const view = this._peers.get(sid);
  if (!view) return; // 物体尚未创建时先忽略或在玩家 Schema 条目加入时创建
  view.targetPos.set(Number(pose?.x) || 0, Number(pose?.y) || 0, Number(pose?.z) || 0);
  view.targetQuat.set(
    Number(pose?.qx) || 0, Number(pose?.qy) || 0,
    Number(pose?.qz) || 0, Number.isFinite(pose?.qw) ? pose.qw : 1,   // 缺失时补 1，保留有效的 0
  );
}
```

从 Colyseus 玩家条目和位姿字段的监听调用 applyRemotePose，解绑由玩法 System 管理。

### 每帧推进：位置 lerp、朝向 slerp

```ts
// 在游戏循环里每帧调用一次；dt 为帧间隔秒数
update(dt: number): void {
  // t 是本帧逼近比例：越大越跟手、越小越平滑。与帧率解耦的写法：
  const t = 1 - Math.pow(1 - SMOOTH /* 0~1，如 0.15 */, dt * 60);
  for (const view of this._peers.values()) {
    const obj = view.object as { position: Vector3; quaternion: Quaternion };
    obj.position.lerp(view.targetPos, t);
    obj.quaternion.slerp(view.targetQuat, t);
  }
}
```

## 关键取舍与踩坑

- **朝向一定用 `slerp`，不要对欧拉角分量做 lerp**：欧拉角跨 ±180° 会翻转乱转，四元数 `slerp` 走最短弧。
- **`t` 与帧率解耦**：直接写 `lerp(target, 0.15)` 在不同帧率下手感不同；用 `1 - pow(1 - k, dt*60)` 归一到 60fps 基准。
- **`qw` 默认 1 而不是 0**：全 0 不是合法旋转；缺字段兜底成单位四元数 `(0,0,0,1)`。
- **收端插值不改变权威**：插值只影响「画面好不好看」，不影响命中 / 得分 / 胜负——那些仍由 DS 根字段裁决（见 StateSync）。别用插值后的显示位置去做本地命中判定。
- **静止判定**：目标与当前足够接近时可停止 lerp（省算力），但阈值别太大，否则远端物体会「差一点点永远到不了」。
- **首次进房不要插值到零点**：玩家 Schema 条目加入时若还没收到第一帧 pose，物体先不显示或直接放到第一帧真实位置，别从原点 `(0,0,0)` 滑过去。
- **低频更新的物体**：远端物体两次更新间隔更长时，插值 `t` 要相应调小，避免「快速滑行后长时间静止」。
