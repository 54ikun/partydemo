// 联机接线示例。生成工程时把计分逻辑替换为当前玩法。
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
