# DS Room 接入（11 月 10 日协议）

- Node ≥22，ESM .mjs。依赖由壳提供，不建 ds/package.json，不起 Server、不监听端口。DS 只加载 ds/，本局数据从 onCreate 起读 this.multiplayer。
- ds/main.mjs 导出 rooms，键须等于声明的 roomType。平台按本局模式预建唯一 Room，容量和真实在线名单由壳维护。
- onJoin(client, options, auth) 使用 auth.uid / auth.player_id，实体键用 client.sessionId。校验客户端输入的类型、数值、权限和频率。单条入站 WebSocket 消息（含编码）最多 4 KiB。
- 状态保留可重建的当前局面，事件表达瞬时变化。结束时 DSAgentPipe.end(reason)，心跳和空闲回收由壳处理。玩法消息名由两端约定。

## 最小可运行示例

按 Skill 的多人联机 DS 骨架命令安装后，工程根目录的 ds/main.mjs 就是下列示例。同步计分是接线示例；保留壳契约，替换成当前项目的玩法。示例导出 sync，对应根声明中的 roomType。

```js
// ds/main.mjs
import { Room } from "@colyseus/core"
import { Schema, MapSchema, defineTypes } from "@colyseus/schema"

class Player extends Schema {
  constructor(uid) {
    super()
    this.uid = uid
    this.score = 0
  }
}
defineTypes(Player, { uid: "number", score: "number" })

class State extends Schema {
  constructor() {
    super()
    this.players = new MapSchema()
    this.finished = false
  }
}
defineTypes(State, { players: { map: Player }, finished: "boolean" })

class SyncRoom extends Room {
  onCreate() {
    this.setState(new State())
    this.lastClick = new Map()
    this.onMessage("click", (client) => {
      if (this.state.finished) return
      if (this.multiplayer.mode === "duel" && this.state.players.size < 2) return
      const player = this.state.players.get(client.sessionId)
      if (!player) return
      const now = Date.now()
      if (now - (this.lastClick.get(client.sessionId) || 0) < 100) return
      this.lastClick.set(client.sessionId, now)
      player.score++
      const total = [...this.state.players.values()].reduce((n, p) => n + p.score, 0)
      const won = this.multiplayer.mode === "coop" ? total >= 20 : player.score >= 20
      if (won) {
        this.state.finished = true
        this.broadcast("finished", { winner: this.multiplayer.mode === "coop" ? "team" : client.sessionId })
        this.clock.setTimeout(() => globalThis.DSAgentPipe.end("finished"), 2000)
      }
    })
  }

  onJoin(client, _options, auth) {
    this.state.players.set(client.sessionId, new Player(auth.uid))
  }

  onLeave(client) {
    this.state.players.delete(client.sessionId)
    this.lastClick.delete(client.sessionId)
  }
}

export const rooms = { sync: SyncRoom }
```

## 客户端状态订阅

```js
import { getStateCallbacks } from "@colyseus/sdk"

const $ = getStateCallbacks(room)
$(room.state).players.onAdd((player, sessionId) => {
  // 建立该玩家的画面；当前玩家用 sessionId === room.sessionId 判断。
  $(player).listen("score", (score) => updateScore(sessionId, score))
})
$(room.state).players.onRemove((_player, sessionId) => removePlayer(sessionId))
room.onMessage("finished", ({ winner }) => showResult(winner))
room.send("click")
```

标量根字段用 listen。MapSchema / ArraySchema 用条目增删监听，再给条目注册字段监听。离开场景取消监听和定时器；晚加入直接从完整当前状态重建画面。
