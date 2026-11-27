# 工程内 Room SDK（11 月 10 日协议）

由「创建房间」「两人联机」等需求触发。先按[模式声明](../../Multiplayer/RoomBootstrapKnowledge.md)写根声明，再用以下工程内代码接通客户端与 DS。浏览器依赖固定为 @colyseus/sdk 0.17.43。业务只通过玩法 System 调用 Room SDK，Scene/UI 只发意图、展示状态。

## 启动接线

模板已有 src/platform.ts 作为预览桥。Room SDK 放在 src/multiplayer/platform.js，避免与预览桥同名。入口先导入 Room SDK，再启动预览桥并沿用现有 ready 信号。若工程没有预览桥，在注册监听之后向父页发送一次 { type: "ready" }。TypeScript 工程可把示例转为有类型的 .ts，并同步修改 import。

全工程只有一个 runtime-init 和 session-token-refresh 的接收者。若项目已装身份、排行或存档，先把下列版本固定、票据更新和旧房恢复逻辑合入现有接收者，Room SDK 复用它的状态；保留排行与存档的现有业务入口。联机模块不得再注册第二个监听。单机画面可照常启动，实时预览无固定版本时禁用联机。

## 联机就绪与刷新（生成时必须接线）

- 项目入口必须在预览桥首次发送 ready 前注册唯一的 Platform 消息处理器。首次打开、iframe 刷新、整页刷新都走同一启动路径；版本、票据和就绪状态只保存在当前页面内存。若工程已有身份模块，把版本、票据和通知逻辑合到它的 runtime-init 处理器，并让 Room SDK 读取同一份状态。禁止一边看旧身份模块的 active 状态，一边在另一个监听器等联机消息。
- 大厅挂载时调用下方 checkMultiplayer()，并订阅 onRuntimeChange，在迟到的 runtime-init 或同版本续签后重新检查。初始化、手动重试和自动恢复共用同一检查，合并进行中的检查，页面销毁时取消订阅、丢弃过时结果。仅身份 ready 不代表能开房。拿到固定版本后，先取得票据，再通过 listGameModes() 核对所用短名、Room 类型与人数；检查成功才启用创建、列表轮询和加入。
- 实时预览缺少固定版本时，显示「请打包并打开固定版本试玩」。若从固定版本进入却没有版本字段，平台父页需要修复；不得从 URL、缓存、最新版本或项目元数据补填。通用文案可用「联机暂不可用，请从版本列表重新打开试玩」。
- 平台明确返回准备中时，提供重试；准备失败、模式缺失或配置不符时，停止列表轮询，保留失败原因。显示单一状态，列表失败不渲染成「暂无房间」。可提供复制诊断信息，限接口名、HTTP 状态、result、request_id 和 version_id，禁止复制凭据。
- 交付前由 Agent 或测试人员验证同一固定版首次打开和刷新后都能开房，另一测试身份能从列表进入同一 DS Room。若目标环境不可用，说明未完成的联调项。不得把查 F12、查票或改配置列成玩家操作。

## Room HTTP

```js
// src/multiplayer/platform.js
let ctx = null
let parentOrigin = null
const waiters = new Set()
const resumeFailures = new Set()
const runtimeListeners = new Set()

export function onRuntimeChange(listener) {
  runtimeListeners.add(listener)
  return () => runtimeListeners.delete(listener)
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return
  if (parentOrigin !== null && event.origin !== parentOrigin) return
  const message = event.data
  const d = message?.data
  if (message?.type === "runtime-init" && d) {
    if (![d.api, d.token, d.app_id, d.player_id].every(v => typeof v === "string" && v)) return
    // 同一页面的版本和身份必须固定；切换版本需要重新加载页面。
    if (ctx && (ctx.version_id !== d.version_id || ctx.player_id !== d.player_id || ctx.app_id !== d.app_id)) return
    parentOrigin = event.origin
    ctx = {
      api: d.api.replace(/\/+$/, ""), token: d.token,
      app_id: d.app_id, player_id: d.player_id,
      player_name: String(d.player_name || ""),
      version_id: String(d.version_id || ""),
      room_context: String(d.room_context || ""),
      resume_room_id: String(d.resume_room_id || "")
    }
    for (const notify of waiters) notify()
    waiters.clear()
    for (const notify of runtimeListeners) notify()
  } else if (message?.type === "session-token-refresh" && ctx &&
             d?.version_id === ctx.version_id && typeof d.token === "string" && d.token) {
    ctx.token = d.token
    if (typeof d.room_context === "string" && d.room_context) ctx.room_context = d.room_context
    for (const notify of runtimeListeners) notify()
  } else if (message?.type === "multiplayer-resume-failed") {
    for (const notify of resumeFailures) notify(String(d?.message || "无法恢复原房"))
  }
})

export async function getRuntime() {
  if (!ctx) await new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timer); resolve() }
    const timer = setTimeout(() => {
      waiters.delete(done)
      reject(new Error("平台连接未就绪，联机暂不可用"))
    }, 5000)
    waiters.add(done)
  })
  return ctx
}

export async function resumeOriginalRoom(original) {
  await getRuntime()
  if (!original?.version_id || !original?.room_id) throw new Error("无法确认原房版本，请先退出原房")
  window.parent.postMessage({
    type: "multiplayer-resume-version",
    data: { version_id: original.version_id, room_id: original.room_id }
  }, parentOrigin === "null" ? "*" : parentOrigin)
}

export function onResumeFailure(listener) {
  resumeFailures.add(listener)
  return () => resumeFailures.delete(listener)
}

async function post(action, body) {
  const c = await getRuntime()
  const response = await fetch(c.api + "/api/room/" + action, {
    method: "POST",
    headers: { Authorization: "Bearer " + c.token, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, app_id: c.app_id })
  })
  const envelope = await response.json().catch(() => null)
  if (!response.ok || !envelope || envelope.code !== 0) {
    throw Object.assign(new Error(envelope?.message || "平台请求失败：" + response.status), {
      data: envelope?.data, action, status: response.status,
      outerCode: envelope?.code, requestId: envelope?.request_id
    })
  }
  const data = envelope.data
  if (!data || data.result !== "OK") {
    throw Object.assign(new Error(data?.message || "房间请求失败"), {
      data, action, status: response.status, outerCode: envelope.code, requestId: envelope.request_id
    })
  }
  return data
}

let contextRequest = null
async function ensureRoomContext(force = false) {
  const c = await getRuntime()
  if (!c.version_id) throw new Error("请先打包固定版本，再使用联机")
  if (force) c.room_context = ""
  if (c.room_context) return c.room_context
  if (!contextRequest) {
    contextRequest = post("runtime-context", { version_id: c.version_id }).then(data => {
      if (data.version_id !== c.version_id || !data.room_context) throw new Error("联机版本凭据无效")
      c.room_context = data.room_context
      return c.room_context
    }).finally(() => { contextRequest = null })
  }
  return contextRequest
}

export async function roomCall(action, body = {}) {
  const c = await getRuntime()
  for (let attempt = 0; attempt < 2; attempt++) {
    const room_context = await ensureRoomContext(attempt === 1)
    try {
      return await post(action, { ...body, version_id: c.version_id, room_context })
    } catch (error) {
      // 缺失或过期上下文在执行开房前被拒绝；只补取一次，不更换版本。
      if (attempt !== 0 || error.data?.result !== "FORBIDDEN") throw error
    }
  }
}

export const createRoom = (game_mode, title) => roomCall("create", { game_mode, title })
export async function listRooms(game_mode) {
  const { items, total } = await roomCall("list", { game_mode })
  if (!Array.isArray(items) || items.some(item =>
    typeof item?.room_id !== "string" || !item.room_id
  )) {
    throw new Error("房间列表响应格式无效")
  }
  return { items, total }
}
export const joinRoom = (room_id) => roomCall("join", { room_id })
export const describeRoom = (room_id) => roomCall("describe", { room_id })
export const listGameModes = () => roomCall("list-gamemodes")

// roomType 与 maxPlayers 从根声明推导，只用于校验列表结果，不发给开房接口。
export async function checkMultiplayer(mode, roomType, maxPlayers) {
  const runtime = await getRuntime()
  if (!runtime.version_id) return { status: "no-fixed-version" }
  const { items } = await listGameModes()
  const entry = items?.find(item => item.game_mode === mode)
  if (entry?.room_type !== roomType || entry.max_players !== maxPlayers) {
    return { status: "mode-unavailable" }
  }
  return { status: "ready" }
}
// 退出与取消只清理身份占用，不要求当前版本等于旧房版本。
export const leaveRoom = (room_id) => post("leave", { room_id })
export const cancelMatch = (match_id) => post("match-cancel", { match_id })
```

## 房间列表接线

Room HTTP 外层有 code 和 request_id，内层 data 有 result、items 和 total。上述 roomCall 已解包，玩法层用 const { items } = await listRooms(mode)，按 items 渲染。保持 room_id 为字符串，显示 title、player_count / max_players 和状态。成功且 items 为空才显示「当前版本暂无房间」。缺失 items、非数组或请求失败走错误态。新协议只认 data.items，不用 rooms、list、room_list、映射或顶层数组兜底。

用符合协议的成功响应做回归检查：items 内放一个有效房间，确认大厅有对应房间行，并把该行的字符串 room_id 传给 joinRoom；再分别验证空数组、缺少 items 和接口失败。实际联调时，首个身份留在已开房间，另一身份从同一固定版本和同一模式的列表加入。

## 固定 Room 连接

在 src/multiplayer/multiplayer.js 中连接。大厅 ID 用于平台 join/leave，连接返回的 connect.room_id 用于 Colyseus。拿到 HTTP 成功和有效连接票之后才连 DS，DS 连通之后才进入对局。

```js
import { Client } from "@colyseus/sdk"
import { getRuntime } from "./platform.js"

export async function connectDS(result) {
  const c = await getRuntime()
  const connect = result.connect
  if (!c.version_id || result.version_id !== c.version_id || result.app_id !== c.app_id ||
      !connect?.host || !connect.room_id ||
      !Number.isInteger(connect.port) || connect.port < 1 || connect.port > 65535) {
    throw new Error("房间版本或连接信息不完整")
  }
  const endpoint = new URL(c.api + "/api/ds-proxy/" + connect.port)
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:"
  const client = new Client(endpoint.toString(), {
    urlBuilder(url) {
      url.searchParams.set("host", connect.host)
      return url.toString()
    }
  })
  return client.joinById(connect.room_id, { name: c.player_name })
}
```

在同一个玩法 System 中管理连接和订阅。普通断线时保留大厅 ID，重新 joinRoom 获取本局连接票再 connectDS。若玩法启用 allowReconnection，保留期间走 SDK reconnect 并实测。退出先 room.leave()，再调用 leaveRoom(大厅 ID)，完成后才切房。原房恢复见[联机大厅](../../../skills/platform-services/references/room-lobby.md)。
