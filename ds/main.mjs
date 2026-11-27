// ds/main.mjs — 揍击派对 3D 权威联机服务端 Room (Craft 11月10日协议)
import { DEFAULT_RULES, cleanName, normalizeRules, normalizeLook, roomCanStart } from "./lobby-rules.mjs"
import { Room } from "@colyseus/core"
import { Schema, MapSchema, defineTypes } from "@colyseus/schema"

const BOARD_NODES = [
  { id: 0, type: "start", next: 1, chest: false },
  { id: 1, type: "key", next: 2, chest: true },
  { id: 2, type: "item", next: 3, chest: true },
  { id: 3, type: "reaper", next: 4, chest: true },
  { id: 4, type: "reaper", next: 5, chest: true },
  { id: 5, type: "skull", next: 6, chest: true },
  { id: 6, type: "key", next: 7, chest: true },
  { id: 7, type: "heal", next: 8, chest: true },
  { id: 8, type: "item", next: 9, chest: true },
  { id: 9, type: "event", next: 10, chest: false },
  { id: 10, type: "key", next: 11, chest: true },
  { id: 11, type: "skull", next: 12, chest: true },
  { id: 12, type: "item", next: 13, chest: true },
  { id: 13, type: "key", next: 14, chest: true },
  { id: 14, type: "heal", next: 15, chest: true },
  { id: 15, type: "reaper", next: 16, chest: true },
  { id: 16, type: "reaper", next: 0, chest: true },
  { id: 17, type: "graveyard", next: 0, chest: false },
  { id: 18, type: "key", next: 19, chest: true },
  { id: 19, type: "event", next: 20, chest: false },
  { id: 20, type: "item", next: 21, chest: true },
  { id: 21, type: "key", next: 12, chest: true },
  { id: 22, type: "skull", next: 7, chest: true },
  { id: 23, type: "graveyard", next: 10, chest: false },
]

const CHEST_CANDIDATES = BOARD_NODES.filter((n) => n.chest).map((n) => n.id)
const DEFAULT_MAX_HP = 30
const DEFAULT_START_KEYS = 35
const CHEST_KEY_COST = 40
const TARGET_GOBLETS = 3
const MAX_ROUNDS = 5

class PartyPlayer extends Schema {
  constructor(uid, name, slot) {
    super()
    this.uid = String(uid || "")
    this.name = String(name || `海盗#${slot + 1}`)
    this.slot = slot
    this.ready = false
    this.bot = false
    this.difficulty = 0
    this.look = JSON.stringify(normalizeLook({},Math.max(0,slot)))
    this.online = true
    this.hp = DEFAULT_MAX_HP
    this.keys = DEFAULT_START_KEYS
    this.goblets = 0
    this.nodeId = 0
  }
}
defineTypes(PartyPlayer, {
  uid: "string",
  name: "string",
  slot: "number",
  ready: "boolean",
  bot: "boolean",
  difficulty: "number",
  look: "string",
  online: "boolean",
  hp: "number",
  keys: "number",
  goblets: "number",
  nodeId: "number",
})

class PartyState extends Schema {
  constructor() {
    super()
    this.players = new MapSchema()
    this.phase = "lobby"
    this.round = 1
    this.maxRounds = MAX_ROUNDS
    this.targetGoblets = TARGET_GOBLETS
    this.turnSessionId = ""
    this.chestNodeId = 10
    this.lastEvent = "等待海盗船员登船..."
    this.winnerSessionId = ""
    this.winnerName = ""
    this.finished = false
    this.seats = "{}"
    this.rules = JSON.stringify(DEFAULT_RULES)
    this.hostSessionId = ""
    this.chat = "[]"
    this.miniPhase = ""
    this.miniHits = "[]"
    this.miniKind = ""
    this.miniTarget = -1
  }
}
defineTypes(PartyState, {
  players: { map: PartyPlayer },
  phase: "string",
  round: "number",
  maxRounds: "number",
  targetGoblets: "number",
  turnSessionId: "string",
  chestNodeId: "number",
  lastEvent: "string",
  winnerSessionId: "string",
  winnerName: "string",
  finished: "boolean",
  seats: "string",
  rules: "string",
  hostSessionId: "string",
  chat: "string",
  miniPhase: "string",
  miniHits: "string",
  miniKind: "string",
  miniTarget: "number",
})

class PummelPartyRoom extends Room {
  onCreate() {
    this.setState(new PartyState())
    this._bindings = new Map()
    this._rateLimit = new Map()
    this._turnCountInRound = 0
    this._endTimer = null
    this._turnTimer = null
    this._miniTimer = null
    this._chatTimes = new Map()
    this._hitOrder = []
    this._rules = {...DEFAULT_RULES}

    this.onMessage("toggle_ready", (client) => {
      if (this.state.phase !== "lobby") return
      const p = this.state.players.get(client.sessionId)
      if (!p || p.slot < 0 || p.bot) return
      p.ready = !p.ready
      this._syncSeat(client.sessionId, p)
      this.state.lastEvent = `${p.name} ${p.ready ? "已准备起航" : "取消准备"}`
    })

    this.onMessage("lobby_rules", (client, raw) => {
      if (!this._isLobbyHost(client)) return
      const next = normalizeRules(raw)
      if ([...this.state.players.values()].some(p => p.slot >= next.maxPlayers)) return
      this._rules = next
      this.state.rules = JSON.stringify(next)
      this.state.maxRounds = next.rounds
      this.state.targetGoblets = next.trophies
    })
    this.onMessage("lobby_sit", (client, payload) => {
      if (this.state.phase !== "lobby") return
      const p = this.state.players.get(client.sessionId)
      const slot = payload?.slot
      if (!p || p.bot || !Number.isInteger(slot) || slot < -1 || slot >= this._rules.maxPlayers) return
      if (slot >= 0 && (p.slot >= 0 || this._playerAt(slot))) return
      p.slot=slot; p.ready=false
      this._syncSeat(client.sessionId,p)
    })
    this.onMessage("lobby_bot", (client, data) => {
      if (!this._isLobbyHost(client)) return
      if (data?.action === 'add') {
        const slot=this._freeSlot()
        if (slot<0) return
        const bot=new PartyPlayer('',`AI 海盗 ${slot+1}`,slot)
        bot.bot=true; bot.ready=true
        this.state.players.set(`bot-${slot}`,bot)
        return
      }
      if (!Number.isInteger(data?.slot)) return
      const sid=`bot-${data.slot}`, bot=this.state.players.get(sid)
      if(!bot?.bot) return
      if(data.action==='remove')this.state.players.delete(sid)
      if(data.action==='difficulty'&&Number.isInteger(data.difficulty)&&data.difficulty>=0&&data.difficulty<=2)bot.difficulty=data.difficulty
    })
    this.onMessage("lobby_profile", (client, data) => {
      if(this.state.phase!=="lobby" || !Number.isInteger(data?.slot) || data.slot<0) return
      const found=this._playerAt(data.slot)
      if(!found) return
      const [sid,p]=found
      if(sid!==client.sessionId && !(p.bot&&this._isLobbyHost(client))) return
      p.name=cleanName(data.name,p.name)
      p.look=JSON.stringify(normalizeLook(data.look,p.slot))
      this._syncSeat(sid,p)
    })
    this.onMessage("lobby_chat", (client,payload) => {
      const p=this.state.players.get(client.sessionId), now=Date.now()
      if(!p || p.bot || typeof payload?.text!=='string' || now-(this._chatTimes.get(client.sessionId)??0)<700) return
      const text=payload.text.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,160)
      if(!text)return
      this._chatTimes.set(client.sessionId,now)
      const log=JSON.parse(this.state.chat)
      this.state.chat=JSON.stringify([...log,{name:p.name,text}].slice(-24))
    })
    this.onMessage("mini_hit", (client,data) => this._miniHit(client.sessionId,data?.target))
    this.onMessage("start_match", (client) => {
      if (!this._isLobbyHost(client) || this.state.finished) return
      const slots=[...this.state.players.values()].filter(p=>p.slot>=0)
      if(!roomCanStart(slots,this._rules))return
      const ordered=this._getOrderedOnlineSessions()
      this.state.phase = "playing"
      this.state.round = 1
      this.state.chestNodeId = this._rules.map==='wreck'?21:10
      this._turnCountInRound = 0
      this.state.players.forEach((p,sid)=>{
        if(p.slot<0) return
        p.hp=DEFAULT_MAX_HP; p.keys=DEFAULT_START_KEYS; p.goblets=0; p.nodeId=0
        this._syncSeat(sid,p)
      })
      if(this._rules.mode==='mini') this._startMini()
      else this._setBoardTurn(ordered[0])
    })

    this.onMessage("roll_dice", (client) => {
      if (this.state.turnSessionId !== client.sessionId || !this._allowAction(client.sessionId,350)) return
      this._roll(client.sessionId)
    })

    this.onMessage("raid_opponent", (client, payload) => {
      if (this.state.phase !== "playing" || this.state.finished) return
      if (this.state.turnSessionId !== client.sessionId) return
      if (!this._allowAction(client.sessionId, 350)) return

      const attacker = this.state.players.get(client.sessionId)
      if (!attacker) return
      const targetSid = typeof payload?.targetSessionId === "string" ? payload.targetSessionId : ""
      if (!targetSid || targetSid === client.sessionId) return
      const target = this.state.players.get(targetSid)
      if (!target || !target.online) return

      const steal = Math.min(target.keys, 8)
      target.keys -= steal
      attacker.keys += steal
      target.hp = Math.max(0, target.hp - 10)
      if (target.hp <= 0) {
        target.hp = DEFAULT_MAX_HP
        target.nodeId = 17
      }
      this._syncSeat(client.sessionId, attacker)
      this._syncSeat(targetSid, target)

      this.state.lastEvent = `${attacker.name} 轰击 ${target.name}（-10❤️，抢夺 ${steal}🔑）`
      this.broadcast("evt", {
        type: "raid_hit",
        attackerSessionId: client.sessionId,
        targetSessionId: targetSid,
        steal,
      })
    })
  }

  _isLobbyHost(client) {
    return this.state.phase==='lobby' && client.sessionId===this.state.hostSessionId
  }
  _playerAt(slot) {
    for(const entry of this.state.players.entries()) if(entry[1].slot===slot)return entry
    return null
  }
  _freeSlot() {
    for(let i=0;i<this._rules.maxPlayers;i++)if(!this._playerAt(i))return i
    return -1
  }
  _setBoardTurn(sid) {
    this._turnTimer?.clear();this._turnTimer=null
    if(!sid) return
    this.state.turnSessionId=sid
    const p=this.state.players.get(sid)
    if(p?.bot || this._rules.turnSeconds>0) {
      this._turnTimer=this.clock.setTimeout(()=>this._roll(sid),p?.bot?[1050,795,540][p.difficulty]:this._rules.turnSeconds*1000)
    }
  }
  _roll(sid) {
    if(this.state.phase!=='playing'||this.state.finished||this.state.miniPhase||sid!==this.state.turnSessionId)return
      const player = this.state.players.get(sid)
      if (!player) return

      const steps = 2 + Math.floor(Math.random() * 7)
      let current = player.nodeId
      let boughtChest = false

      for (let i = 0; i < steps; i++) {
        const node = BOARD_NODES[current] || BOARD_NODES[0]
        current = node.next
        if (current === this.state.chestNodeId && player.keys >= CHEST_KEY_COST) {
          player.keys -= CHEST_KEY_COST
          player.goblets += 1
          boughtChest = true
          this.state.chestNodeId = this._pickNextChest(current)
        }
      }

      player.nodeId = current
      const baseLanded = BOARD_NODES[current] || BOARD_NODES[0]
      const alternate = {1:"skull",5:"key",7:"item",8:"heal",18:"skull",22:"key"}
      const landed = this._rules.map === "wreck" ? {...baseLanded,type:alternate[current] ?? baseLanded.type} : baseLanded
      let tileNote = ""

      if (landed.type === "key") {
        player.keys += 8
        tileNote = "踩中钥匙格 +8🔑"
      } else if (landed.type === "heal") {
        player.hp = Math.min(DEFAULT_MAX_HP, player.hp + 10)
        tileNote = "踩中治疗格 +10❤️"
      } else if (landed.type === "skull") {
        player.hp = Math.max(0, player.hp - 8)
        const lost = Math.min(player.keys, 6)
        player.keys -= lost
        tileNote = `触发骷髅陷阱 -8❤️ -${lost}🔑`
        if (player.hp <= 0) {
          player.hp = DEFAULT_MAX_HP
          player.nodeId = 17
          tileNote += "（复活至墓地）"
        }
      } else if (landed.type === "item") {
        player.keys += 5
        tileNote = "拾取补给奖励 +5🔑"
      } else if (landed.type === "event") {
        player.keys += 6
        tileNote = "触发海岛宝藏事件 +6🔑"
      } else {
        player.keys += 3
        tileNote = "安全停靠 +3🔑"
      }

      this._syncSeat(sid, player)

      const chestSuffix = boughtChest ? " · 🏆夺得圣杯！" : ""
      this.state.lastEvent = `${player.name} 掷出 ${steps} 点：${tileNote}${chestSuffix}`
      this.broadcast("evt", {
        type: "dice_rolled",
        sessionId: sid,
        steps,
        nodeId: player.nodeId,
        boughtChest,
        summary: this.state.lastEvent,
      })

      if (player.goblets >= this.state.targetGoblets) {
        this._finishMatch(sid, player.name, "goblets")
        return
      }

      this._advanceTurn()
  }
  _startMini() {
    if(this.state.phase!=='playing')return
    this.state.turnSessionId=''
    this.state.miniPhase='wait'
    this.state.miniKind=this.state.round%2===1?'cannon':'chest'
    this.state.miniTarget=-1
    this.state.miniHits='[]'
    this._hitOrder=[]
    this.state.lastEvent=this.state.miniKind==='chest'?'留意闪亮的宝箱……':'炮口正在装填……绿灯亮起再开炮！'
    this._miniTimer=this.clock.setTimeout(()=>{
      if(this.state.phase!=='playing'||this.state.miniPhase!=='wait')return
      this.state.miniPhase='fire'
      const chest=this.state.miniKind==='chest'
      this.state.miniTarget=chest?Math.floor(Math.random()*6):-1
      this.state.lastEvent=chest?'点亮的宝箱出现了，抢先打开它！':'开炮！'
      this.state.players.forEach((p,sid)=>{
        if(p.bot&&p.slot>=0)this.clock.setTimeout(()=>this._miniHit(sid,this.state.miniTarget),[660,460,280][p.difficulty]+Math.random()*420)
      })
      this._miniTimer=this.clock.setTimeout(()=>this._settleMini(),3400)
    },1600+Math.random()*2100)
  }
  _miniHit(sid,target) {
    const p=this.state.players.get(sid)
    if(this.state.miniPhase!=='fire'||!p?.online||p.slot<0||this._hitOrder.includes(sid))return
    if(this.state.miniKind==='chest'&&target!==this.state.miniTarget)return
    this._hitOrder.push(sid)
    this.state.miniHits=JSON.stringify(this._hitOrder)
    if(this._hitOrder.length>=this._getOrderedOnlineSessions().length)this._settleMini()
  }
  _settleMini() {
    if(this.state.miniPhase!=='fire')return
    this._miniTimer?.clear()
    this.state.miniPhase='result'
    const winner=this.state.players.get(this._hitOrder[0])
    if(winner){winner.goblets+=1;this._syncSeat(this._hitOrder[0],winner)}
    this.state.lastEvent=winner?`${winner.name} 抢先${this.state.miniKind==='chest'?'开箱':'开炮'}，获得 1 座奖杯！`:'本局无人命中。'
    this._miniTimer=this.clock.setTimeout(()=>{
      if(this.state.phase!=='playing')return
      if(this.state.round>=this._rules.minigames){this._finishByRanking();return}
      this.state.round+=1
      this._startMini()
    },2400)
  }

  onJoin(client, options, auth) {
    const trustedId = String(auth?.player_id || auth?.uid || client.sessionId)
    this._bindings.set(client.sessionId, trustedId)
    this._endTimer?.clear();this._endTimer=null
    if(!this.state.hostSessionId)this.state.hostSessionId=client.sessionId

    const seats = this._readSeats()
    const rawName = cleanName(auth?.player_name || options?.name, "")
    const existing = seats[trustedId]

    let player
    if (existing) {
      player = new PartyPlayer(trustedId, existing.name || rawName, existing.slot >= 0 && !this._playerAt(existing.slot) ? existing.slot : this.state.phase === "lobby" ? this._freeSlot() : -1)
      player.look=existing.look || player.look
      player.hp = existing.hp
      player.keys = existing.keys
      player.goblets = existing.goblets
      player.nodeId = existing.nodeId
      player.ready = Boolean(existing.ready)
      player.online = true
      seats[trustedId].sessionId = client.sessionId
      seats[trustedId].online = true
      this.state.lastEvent = `${player.name} 重连回到派对！`
    } else {
      const slot = this.state.phase === "lobby" ? this._freeSlot() : -1
      const displayName = rawName || `海盗船员${slot + 1}`
      player = new PartyPlayer(trustedId, displayName, slot)
      seats[trustedId] = {
        slot,
        name: displayName,
        hp: player.hp,
        keys: player.keys,
        goblets: player.goblets,
        nodeId: player.nodeId,
        ready: false,
        online: true,
        sessionId: client.sessionId,
      }
      this.state.lastEvent = `${displayName} 加入了海盗房间`
    }

    this.state.players.set(client.sessionId, player)
    this._writeSeats(seats)
    this._syncSeat(client.sessionId,player)
  }

  onLeave(client) {
    const player = this.state.players.get(client.sessionId)
    const trustedId = this._bindings.get(client.sessionId)
    if (player && trustedId) {
      const seats = this._readSeats()
      if (seats[trustedId]) {
        seats[trustedId].online = false
        this._writeSeats(seats)
      }
      this.state.lastEvent = `${player.name} 离开了房间`
    }

    this.state.players.delete(client.sessionId)
    this._bindings.delete(client.sessionId)
    this._rateLimit.delete(client.sessionId)
    this._chatTimes.delete(client.sessionId)
    const humans=[...this.state.players.entries()].filter(([,p])=>!p.bot)
    if(this.state.hostSessionId===client.sessionId)this.state.hostSessionId=humans[0]?.[0]??""

    const ordered = this._getOrderedOnlineSessions()
    if (humans.length === 0) {
      this._scheduleRoomEnd("empty")
      return
    }
    if (this.state.phase === "playing" && this.state.turnSessionId === client.sessionId) {
      this._setBoardTurn(ordered[0])
    }
  }

  _allowAction(sessionId, minMs) {
    const now = Date.now()
    const prev = this._rateLimit.get(sessionId) || 0
    if (now - prev < minMs) return false
    this._rateLimit.set(sessionId, now)
    return true
  }

  _getOrderedOnlineSessions() {
    const list = []
    this.state.players.forEach((p, sid) => {
      if (p.online && p.slot>=0) list.push({ sid, slot: p.slot })
    })
    list.sort((a, b) => a.slot - b.slot)
    return list.map((x) => x.sid)
  }

  _advanceTurn() {
    const ordered = this._getOrderedOnlineSessions()
    if (ordered.length === 0) return
    const idx = ordered.indexOf(this.state.turnSessionId)
    const nextIdx = idx >= 0 ? (idx + 1) % ordered.length : 0
    this._turnCountInRound += 1

    if (this._turnCountInRound >= ordered.length) {
      this._turnCountInRound = 0
      this.state.round += 1
      if (this.state.round > this.state.maxRounds) {
        this._finishByRanking()
        return
      }
    }

    this._setBoardTurn(ordered[nextIdx])
  }

  _finishByRanking() {
    let bestSid = ""
    let bestPlayer = null
    this.state.players.forEach((p, sid) => {
      if (p.slot<0)return
      if (
        !bestPlayer ||
        p.goblets > bestPlayer.goblets ||
        (p.goblets === bestPlayer.goblets && p.keys > bestPlayer.keys)
      ) {
        bestSid = sid
        bestPlayer = p
      }
    })
    this._finishMatch(bestSid, bestPlayer ? bestPlayer.name : "海盗船长", "rounds")
  }

  _finishMatch(winnerSid, winnerName, reason) {
    this._turnTimer?.clear();this._miniTimer?.clear()
    this.state.miniPhase=""
    this.state.turnSessionId=""
    this.state.phase = "finished"
    this.state.finished = true
    this.state.winnerSessionId = winnerSid
    this.state.winnerName = winnerName
    this.state.lastEvent = `👑 派对结束！总冠军：${winnerName}`
    this.broadcast("finished", { winnerSessionId: winnerSid, winnerName, reason })
    this._scheduleRoomEnd("finished")
  }

  _scheduleRoomEnd(reason) {
    if (this._endTimer) return
    this._endTimer = this.clock.setTimeout(() => {
      if (globalThis.DSAgentPipe && typeof globalThis.DSAgentPipe.end === "function") {
        globalThis.DSAgentPipe.end(reason)
      }
    }, 3500)
  }

  _pickNextChest(excludeId) {
    const pool = CHEST_CANDIDATES.filter((id) => id !== excludeId)
    return pool[Math.floor(Math.random() * pool.length)] ?? 10
  }

  _readSeats() {
    try {
      const parsed = JSON.parse(this.state.seats || "{}")
      return parsed && typeof parsed === "object" ? Object.assign(Object.create(null),parsed) : Object.create(null)
    } catch {
      return Object.create(null)
    }
  }

  _writeSeats(seats) {
    this.state.seats = JSON.stringify(seats)
  }

  _syncSeat(sessionId, player) {
    const trustedId = this._bindings.get(sessionId)
    if (!trustedId) return
    const seats = this._readSeats()
    seats[trustedId] = {
      slot: player.slot,
      name: player.name,
      hp: player.hp,
      keys: player.keys,
      goblets: player.goblets,
      nodeId: player.nodeId,
      look: player.look,
      ready: player.ready,
      online: player.online,
      sessionId,
    }
    this._writeSeats(seats)
  }
}

export const rooms = { pummel: PummelPartyRoom }
